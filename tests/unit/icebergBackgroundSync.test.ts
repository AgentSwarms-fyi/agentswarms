// R562: the routine Iceberg catalog sync runs off the caller's path. FOUND IN
// R561's UI round: the feature views list took 18.5 s on every open, because
// a worker whose backoff had run out retried two dead endpoints (8.7 s each)
// inside the connection the page asked for. The caller now waits only for
// catalogs not known to be failing; those are tried after it has gone on, on
// a connection of the sync's own, one sync at a time, and a statement that
// meets a missing catalog retries that catalog alone.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let rows: Array<Record<string, unknown>> = [];
const updates: Array<{ patch: Record<string, unknown>; id: unknown }> = [];

/** A thenable query builder: select/eq/update chain, then resolves. */
function builder() {
  let patch: Record<string, unknown> | null = null;
  const b = {
    select: () => b,
    update: (p: Record<string, unknown>) => {
      patch = p;
      return b;
    },
    eq: (_col: string, value: unknown) => {
      if (patch) updates.push({ patch, id: value });
      return b;
    },
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: patch ? null : rows, error: null }).then(resolve, reject),
  };
  return b;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => builder() },
}));
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "10.0.0.9", family: 4 }],
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: vi.fn() }));
vi.mock("@/utils/secrets.server", () => ({ resolveSecretRefs: vi.fn() }));

const { syncIcebergCatalogs, ensureIcebergCatalogs, missingIcebergAlias } =
  await import("@/utils/lakehouse/iceberg.server");
const { icebergAlias } = await import("@/utils/lakehouse/iceberg");

function catalog(id: string, name: string, lastError: string | null) {
  return {
    id,
    user_id: "u1",
    name,
    endpoint: `http://${name}.example.com`,
    warehouse: "s3://iceberg/",
    auth_type: "none",
    token_secret: null,
    client_id_secret: null,
    client_secret_secret: null,
    oauth2_server_uri: null,
    storage: "lakehouse",
    is_active: true,
    last_error: lastError,
  };
}

/** A deferred: an attach that answers only when the test says so. */
function later() {
  let settle: (fail?: boolean) => void = () => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    settle = (fail) => (fail ? reject(new Error("IO Error: Could not connect")) : resolve());
  });
  return { promise, settle };
}

/**
 * An engine whose connections record each statement. Attaches to catalogs in
 * `hold` wait for the test; the rest answer at once.
 */
function engine(hold: Map<string, ReturnType<typeof later>>) {
  const log: string[] = [];
  let connects = 0;
  let closes = 0;
  const connect = async () => {
    connects++;
    return {
      run: vi.fn(async (sql: string) => {
        log.push(sql);
        for (const [alias, d] of hold) if (sql.includes(`"${alias}"`)) return d.promise;
      }),
      closeSync: () => {
        closes++;
      },
    } as never;
  };
  return {
    connect,
    log,
    connects: () => connects,
    closes: () => closes,
  };
}

const flush = () => new Promise<void>((r) => setImmediate(r));
const attachesOf = (log: string[], alias: string) =>
  log.filter((s) => s.startsWith("ATTACH") && s.includes(`"${alias}"`)).length;

describe("the routine sync (R562)", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  let clock = Date.parse("2026-11-29T10:00:00Z");
  const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
  beforeEach(async () => {
    // The previous test's sync has finished, and this one starts past its
    // sync interval.
    await flush();
    clock += 60 * 60_000;
    updates.length = 0;
  });
  afterEach(() => {
    warn.mockClear();
  });
  afterAll(() => {
    now.mockRestore();
    warn.mockRestore();
  });

  it("releases the caller before a known-failing catalog is tried, after every other one", async () => {
    const healthy = catalog("aaaaaaaa-0000-4000-8000-000000000001", "healthy", null);
    const dead = catalog("aaaaaaaa-0000-4000-8000-000000000002", "dead", "IO Error: earlier");
    // The dead one is listed first: the order must not hold the caller.
    rows = [dead, healthy];
    const deadAttach = later();
    const e = engine(new Map([[icebergAlias(dead.id), deadAttach]]));

    await syncIcebergCatalogs(e.connect);
    await flush();

    // The caller is on its way: the healthy catalog is attached, the dead one
    // is being tried on the sync's own connection, which is still open.
    expect(attachesOf(e.log, icebergAlias(healthy.id))).toBe(1);
    expect(attachesOf(e.log, icebergAlias(dead.id))).toBe(1);
    expect(e.log.findIndex((s) => s.includes(icebergAlias(healthy.id)))).toBeLessThan(
      e.log.findIndex((s) => s.includes(icebergAlias(dead.id))),
    );
    expect(e.closes()).toBe(0);

    // While it is in flight, a later caller due a sync starts none: one
    // routine sync at a time.
    clock += 60_000;
    await syncIcebergCatalogs(e.connect);
    expect(e.connects()).toBe(1);

    // The dead endpoint fails: noted on the row, and the connection closed.
    deadAttach.settle(true);
    await flush();
    expect(e.closes()).toBe(1);
    expect(updates).toContainEqual({
      patch: { last_error: "IO Error: Could not connect" },
      id: dead.id,
    });
  });

  it("waits for a catalog not known to be failing, even one that turns out dead", async () => {
    const fresh = catalog("aaaaaaaa-0000-4000-8000-000000000003", "fresh", null);
    rows = [fresh];
    const attach = later();
    const e = engine(new Map([[icebergAlias(fresh.id), attach]]));

    let released = false;
    const caller = syncIcebergCatalogs(e.connect).then(() => {
      released = true;
    });
    await flush();
    // Nothing says it is failing, so the caller waits, as before R562: a
    // catalog that answers is attached before the caller's first statement.
    expect(released).toBe(false);
    attach.settle(true);
    await caller;
    expect(released).toBe(true);
  });

  it("does nothing at all inside the sync interval", async () => {
    rows = [];
    const e = engine(new Map());
    await syncIcebergCatalogs(e.connect);
    await flush();
    expect(e.connects()).toBe(1);
    clock += 5_000;
    await syncIcebergCatalogs(e.connect);
    expect(e.connects()).toBe(1);
  });

  it("a statement's forced sync tries its own catalog alone, and waits for an attach in flight", async () => {
    const wanted = catalog("aaaaaaaa-0000-4000-8000-000000000004", "wanted", "IO Error: earlier");
    const other = catalog("aaaaaaaa-0000-4000-8000-000000000005", "other", "IO Error: earlier");
    rows = [other, wanted];

    // Forced, for `wanted`: the other dead catalog is not touched.
    const e = engine(new Map());
    const conn = await e.connect();
    await ensureIcebergCatalogs(conn, true, icebergAlias(wanted.id));
    expect(attachesOf(e.log, icebergAlias(wanted.id))).toBe(1);
    expect(attachesOf(e.log, icebergAlias(other.id))).toBe(0);

    // `other` is being attached by the routine sync; a statement that meets
    // it waits for that attempt and does not start a second.
    const otherAttach = later();
    const bg = engine(new Map([[icebergAlias(other.id), otherAttach]]));
    await syncIcebergCatalogs(bg.connect);
    await flush();
    expect(attachesOf(bg.log, icebergAlias(other.id))).toBe(1);

    const stmt = engine(new Map());
    const stmtConn = await stmt.connect();
    let done = false;
    const forced = ensureIcebergCatalogs(stmtConn, true, icebergAlias(other.id)).then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);
    otherAttach.settle();
    await forced;
    expect(attachesOf(stmt.log, icebergAlias(other.id))).toBe(0);
  });

  it("reads the alias from the engine's words", () => {
    expect(
      missingIcebergAlias(
        'Catalog Error: Catalog "ice_0123456789abcdef0123456789abcdef" does not exist!',
      ),
    ).toBe("ice_0123456789abcdef0123456789abcdef");
    expect(missingIcebergAlias("Catalog Error: Table with name x does not exist!")).toBeNull();
  });
});

describe("the wiring (R562)", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
  it("boot and every connection sync on a connection of their own", () => {
    expect(core).toContain("m.syncIcebergCatalogs(() => instance.connect())");
    expect(core).toContain("m.syncIcebergCatalogs(() => engine.connect())");
    expect(core).not.toContain("m.ensureIcebergCatalogs(c)");
  });
  it("a statement that meets a missing catalog retries that catalog alone", () => {
    // Whitespace-free, so a formatter's line breaks do not matter.
    expect(core.replace(/\s+/g, "")).toContain(
      "awaitice.ensureIcebergCatalogs(conn,true,ice.missingIcebergAlias((easError).message),);",
    );
  });
});
