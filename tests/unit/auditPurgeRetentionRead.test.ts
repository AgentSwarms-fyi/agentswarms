// A retention window that could not be read is not the default window.
//
// FOUND IN R252, from the sweep-7 "destructive on a blip" row: "the audit purge
// uses default retention". The purge read iam_settings and dropped the error,
// so a failed read was "no settings": both windows fell back to 365 days and
// the 183-day provenance floor, and every row older than that was deleted - on
// a deployment whose operator keeps years of trail for a regulator. A deleted
// audit row does not come back.
//
// Since migration 20261222000000 the purge removes each batch through
// audit_purge_events() (delete + a chained record of what went, in one
// transaction), so "deleted" here means "that function was called".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resp = { data: unknown; error: { message: string } | null };

const db = vi.hoisted(() => ({
  settings: { data: null, error: null } as Resp,
  /** What successive audit_events reads return; empty once drained. */
  batches: [] as unknown[][],
  purged: [] as string[][],
  reads: [] as string[],
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "limit", "lt", "gte", "is", "not", "neq", "eq", "order", "range"])
      b[m] = () => b;
    const answer = (): Resp => {
      if (table === "iam_settings") return db.settings;
      db.reads.push(table);
      return { data: db.batches.shift() ?? [], error: null };
    };
    b.maybeSingle = () =>
      Promise.resolve(table === "iam_settings" ? db.settings : { data: null, error: null });
    b.then = (res: (v: Resp) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(answer()).then(res, rej);
    return b;
  };
  return {
    supabaseAdmin: {
      from: (t: string) => chain(t),
      rpc: (fn: string, args: { _ids: string[] }) => {
        if (fn === "audit_purge_events") db.purged.push(args._ids);
        return Promise.resolve({ data: args._ids.length, error: null });
      },
    },
  };
});

beforeEach(() => {
  db.purged = [];
  db.reads = [];
  db.batches = [[{ id: "old-1", chain_seq: 1 }]];
  vi.stubEnv("AUDIT_ARCHIVE_ON_PURGE", "0");
});
afterEach(() => vi.unstubAllEnvs());

describe("purgeAuditEvents", () => {
  it("purges on the operator's window when it reads (the baseline)", async () => {
    db.settings = {
      data: {
        audit_retention_days: 365,
        provenance_retention_days: 2555,
        retention_rules_from: null,
        earlier_audit_retention_days: null,
      },
      error: null,
    };
    const { purgeAuditEvents } = await import("@/utils/audit.server");
    await purgeAuditEvents(true);
    expect(db.purged).toEqual([["old-1"]]);
  });

  it("deletes nothing when the retention settings cannot be read", async () => {
    db.settings = { data: null, error: { message: "connection reset" } };
    const { purgeAuditEvents } = await import("@/utils/audit.server");
    await purgeAuditEvents(true);
    // Before R252: two deletes, on the 365-day and 183-day defaults.
    expect(db.purged).toEqual([]);
    expect(db.reads).toEqual([]);
  });

  it("deletes nothing before the retention migration (its columns are missing)", async () => {
    db.settings = {
      data: null,
      error: { message: "column iam_settings.retention_rules_from does not exist" },
    };
    const { purgeAuditEvents } = await import("@/utils/audit.server");
    await purgeAuditEvents(true);
    expect(db.purged).toEqual([]);
  });

  it("still uses the defaults on a deployment that has never set them", async () => {
    db.settings = { data: null, error: null };
    const { purgeAuditEvents } = await import("@/utils/audit.server");
    await purgeAuditEvents(true);
    expect(db.purged).toEqual([["old-1"]]);
  });
});
