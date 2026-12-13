// R701: a statement stopped on purpose is recorded as stopped, not failed.
//
// FOUND IN THE R699 UI TEST: a CREATE TABLE … AS cancelled from the Lakehouse
// Query tab showed in History as a red "error", and the Query history page
// counted it under Failed. A Cancel, or a stop at the time limit, ended the
// way it was asked to.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  STOPPED_LABELS,
  STOPPED_TITLES,
  isStoppedStatus,
  queryLogRow,
  queryStatusOf,
} from "@/lib/queryLog";

const inserts: Record<string, unknown>[] = [];
let refuseStopped = false;

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        // A database without migration 20261221000000 knows only ok and error.
        if (refuseStopped && (row.status === "cancelled" || row.status === "timeout")) {
          return Promise.resolve({
            error: { code: "23514", message: 'violates check constraint "query_log_status_check"' },
          });
        }
        return Promise.resolve({ error: null });
      },
    }),
  },
}));

const { recordQueryRun } = await import("@/utils/queryLog/record.server");

const settle = () => new Promise((r) => setTimeout(r, 0));
const base = { userId: "u1", engine: "lakehouse", sql: "CREATE TABLE a.b AS SELECT 1" };

afterEach(() => {
  inserts.length = 0;
  refuseStopped = false;
});

describe("how a query ended", () => {
  it("is ok, error, cancelled or timeout", () => {
    expect(queryStatusOf({ ok: true })).toBe("ok");
    expect(queryStatusOf({ ok: false })).toBe("error");
    expect(queryStatusOf({ ok: false, stopped: "cancel" })).toBe("cancelled");
    expect(queryStatusOf({ ok: false, stopped: "timeout" })).toBe("timeout");
    // A query that finished is ok, whatever else is said about it.
    expect(queryStatusOf({ ok: true, stopped: "cancel" })).toBe("ok");
  });

  it("keeps the message a stopped statement gave", () => {
    const row = queryLogRow({
      ...base,
      ok: false,
      stopped: "cancel",
      error: "Cancelled. Nothing from this statement was applied.",
    });
    expect(row.status).toBe("cancelled");
    expect(row.error).toBe("Cancelled. Nothing from this statement was applied.");
  });

  it("says stopped statements in words a person reads", () => {
    expect(isStoppedStatus("cancelled")).toBe(true);
    expect(isStoppedStatus("timeout")).toBe(true);
    expect(isStoppedStatus("error")).toBe(false);
    expect(isStoppedStatus("ok")).toBe(false);
    expect(STOPPED_LABELS).toEqual({ cancelled: "cancelled", timeout: "stopped" });
    expect(STOPPED_TITLES.timeout).toBe("Stopped at its time limit");
  });
});

describe("the record", () => {
  it("lands as cancelled where the database knows the word", async () => {
    recordQueryRun({ ...base, ok: false, stopped: "cancel", error: "Cancelled." });
    await settle();
    expect(inserts.map((r) => r.status)).toEqual(["cancelled"]);
  });

  it("lands as an error, as before, where the migration is not applied yet", async () => {
    refuseStopped = true;
    recordQueryRun({ ...base, ok: false, stopped: "timeout", error: "Stopped after 15 seconds" });
    await settle();
    await settle();
    expect(inserts.map((r) => r.status)).toEqual(["timeout", "error"]);
    expect(inserts[1].error).toBe("Stopped after 15 seconds");
  });

  it("does not retry a real error that the database refused", async () => {
    refuseStopped = true;
    recordQueryRun({ ...base, ok: false, error: "Catalog Error" });
    await settle();
    expect(inserts.map((r) => r.status)).toEqual(["error"]);
  });
});

describe("where statements are recorded", () => {
  it("the lakehouse runner records its stop reason in both histories", () => {
    const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
    expect(core).toContain("record(queryStatusOf({ ok: false, stopped }), null, message);");
    expect(core).toMatch(
      /stopped: status === "cancelled" \? "cancel" : status === "timeout" \? "timeout" : null,/,
    );
  });

  it("a cancelled Spark statement is cancelled, not an error", () => {
    const spark = readFileSync("src/utils/lakehouse/sparkQuery.server.ts", "utf8");
    expect(spark).toContain(
      'await recordHistory(row, "cancelled", null, elapsedSince(row.created_at), "Cancelled.");',
    );
    expect(spark).not.toContain(
      'recordHistory(row, "error", null, elapsedSince(row.created_at), "cancelled")',
    );
    expect(spark).toContain('stopped: status === "cancelled" ? "cancel" : null,');
  });

  it("the migration allows the two new endings and nothing else", () => {
    const mig = readFileSync("supabase/migrations/20261221000000_query_log_stopped.sql", "utf8");
    expect(mig).toContain("DROP CONSTRAINT IF EXISTS query_log_status_check;");
    expect(mig).toContain("CHECK (status IN ('ok', 'error', 'cancelled', 'timeout'))");
  });
});

describe("what the pages show", () => {
  it("the Lakehouse History tab gives a stopped statement a quiet badge", () => {
    const page = readFileSync("src/routes/_authenticated/lakehouse.tsx", "utf8");
    const tab = page.slice(page.indexOf("function HistoryTab("));
    expect(tab).toMatch(/isStoppedStatus\(h\.status\)\s*\? "outline"\s*: "destructive"/);
    expect(tab).toContain("STOPPED_LABELS[h.status]");
    // Hovering a row that did not finish says what it said.
    expect(tab).toContain('title={h.status === "ok" ? undefined : (h.error ?? undefined)}');
    const fns = readFileSync("src/utils/lakehouse.functions.ts", "utf8");
    expect(fns).toContain(
      '"id, sql, kind, status, row_count, duration_ms, cached, retries, created_at, engine, error"',
    );
  });

  it("Query history shows the message quietly, and Failed stays errors only", () => {
    const page = readFileSync("src/routes/_authenticated/query-history.tsx", "utf8");
    expect(page).toContain("const stopped = isStoppedStatus(r.status);");
    expect(page).toMatch(
      /data-testid="query-stopped"\s+className="block truncate text-\[11px\] text-muted-foreground"/,
    );
    expect(page).toContain('if (search.failed) q = q.eq("status", "error");');
    const summary = readFileSync("supabase/migrations/20261127000000_query_log.sql", "utf8");
    expect(summary).toContain("count(*) FILTER (WHERE q.status = 'error')");
  });
});
