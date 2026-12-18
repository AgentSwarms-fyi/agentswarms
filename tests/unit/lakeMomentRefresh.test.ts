// R578: the server's refresh reads every lake-backed widget at one moment,
// and the moments a statement cannot follow are said, not silently skipped.
import fs from "node:fs";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const CONNECTIONS: Record<string, { provider: string }> = {
  "lake-1": { provider: "lakehouse" },
  "lake-2": { provider: "lakehouse" },
  "pg-1": { provider: "postgres" },
};
const queries: { connection: string; sql: string; asOf?: string }[] = [];

vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));
vi.mock("@/integrations/supabase/client.server", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["insert", "select", "eq", "limit", "order", "update", "in", "maybeSingle"]) {
    chain[m] = () => chain;
  }
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
  return { supabaseAdmin: { rpc: async () => ({ data: [], error: null }), from: () => chain } };
});
vi.mock("@/utils/warehouse/connections.server", () => ({
  loadWarehouseConnectionForUser: async (_sb: unknown, ref: { connectionId: string }) => ({
    id: ref.connectionId,
    name: ref.connectionId,
    provider: CONNECTIONS[ref.connectionId].provider,
    config: { ...CONNECTIONS[ref.connectionId], id: ref.connectionId },
  }),
}));
vi.mock("@/utils/warehouse/drivers.server", async (orig) => ({
  ...(await orig<typeof import("@/utils/warehouse/drivers.server")>()),
  executeWarehouseQuery: async (
    config: { id: string },
    sql: string,
    _max: number,
    opts: { asOfSnapshot?: string },
  ) => {
    queries.push({ connection: config.id, sql, asOf: opts.asOfSnapshot });
    return { columns: [{ name: "n" }], rows: [{ n: 1 }], row_count: 1, truncated: false };
  },
}));

const { runDashboardWidgets } = await import("@/utils/bi/refresh.server");
const { lakeMoment } = await import("@/utils/lakehouse/lakeMoment.server");
const { namesLiveCatalog } = await import("@/utils/lakehouse/core.server");

const widget = (id: string, connection: string) => ({
  id,
  kind: "chart",
  title: id,
  sql: `SELECT n FROM sales.${id}`,
  source: { kind: "warehouse", connection_id: connection },
  chart: { type: "table" },
});

beforeEach(() => {
  queries.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a refresh on the server", () => {
  it("reads every lake-backed widget at one snapshot, read once", async () => {
    let reads = 0;
    const lake = lakeMoment(async () => String(41 + ++reads));
    const failures = await runDashboardWidgets({
      userId: "owner",
      widgets: [widget("a", "lake-1"), widget("b", "pg-1"), widget("c", "lake-2")] as never,
      filters: null,
      incremental: false,
      lake,
    });
    expect(failures).toEqual([]);
    expect(queries.map((q) => [q.connection, q.asOf])).toEqual([
      ["lake-1", "42"],
      // Another database keeps no snapshots and reads as it is.
      ["pg-1", undefined],
      ["lake-2", "42"],
    ]);
    expect(reads).toBe(1);
  });

  it("does not ask the lake when no widget reads it", async () => {
    const read = vi.fn(async () => "42");
    await runDashboardWidgets({
      userId: "owner",
      widgets: [widget("b", "pg-1")] as never,
      filters: null,
      incremental: false,
      lake: lakeMoment(read),
    });
    expect(read).not.toHaveBeenCalled();
    expect(queries[0].asOf).toBeUndefined();
  });

  it("reads as it is when the lake cannot say which snapshot is current", async () => {
    await runDashboardWidgets({
      userId: "owner",
      widgets: [widget("a", "lake-1"), widget("c", "lake-2")] as never,
      filters: null,
      incremental: false,
      lake: lakeMoment(async () => null),
    });
    expect(queries.map((q) => q.asOf)).toEqual([undefined, undefined]);
  });
});

describe("the wiring around it", () => {
  const refresh = fs.readFileSync("src/utils/bi/refresh.server.ts", "utf8");

  it("gives a runner without a moment one of its own (a delivery)", () => {
    expect(refresh).toContain("const lake = args.lake ?? lakeMoment();");
  });

  it("records the snapshot the widgets read as the refresh's decision", () => {
    const body = refresh.slice(refresh.indexOf("export async function refreshDashboardServer("));
    const made = body.indexOf("const lake = lakeMoment();");
    expect(made).toBeGreaterThan(0);
    expect(body.indexOf("snapshot: lake.snapshot,")).toBeGreaterThan(made);
    expect(body).toMatch(/incremental: true,\s*lake,\s*dashboardId: dash\.id,\s*\}\);/);
    expect(body).toMatch(/documentSkipped,\s*lake,\s*\};/);
  });

  it("totals an alert at the refresh's moment", () => {
    expect(refresh).toContain(
      "await evaluateAlerts(s.dashboard_id, res.name, res.userId, res.widgets, res.lake);",
    );
    expect(refresh).toContain(
      "await exactAlertValue(widget, userId, a.column_name, a.aggregation, lake, dashboardId)",
    );
    const exact = refresh.slice(refresh.indexOf("async function exactAlertValue("));
    expect(exact.slice(0, 1500)).toContain(
      'const asOf = lake && conn.config.provider === "lakehouse" ? await lake.snapshot() : null;',
    );
  });

  it("lets a decision record a snapshot it is handed", () => {
    const decision = fs.readFileSync("src/utils/provenance/decision.server.ts", "utf8");
    expect(decision).toContain("const snapshot = await (args.snapshot ?? lakehouseSnapshotId)();");
  });

  it("pins the editor's queries only through a signed pin", () => {
    const route = fs.readFileSync("src/routes/api/warehouse/query.ts", "utf8");
    expect(route).toContain(
      "const moment = await lakePinFor(body.lake_pin, conn.provider, userId);",
    );
    expect(route).toContain(
      "...(moment.asOfSnapshot ? { asOfSnapshot: moment.asOfSnapshot } : {}),",
    );
  });
});

describe("a database without snapshots", () => {
  it("refuses to read a moment rather than answer as it is", async () => {
    const { executeWarehouseQuery } = await vi.importActual<
      typeof import("@/utils/warehouse/drivers.server")
    >("@/utils/warehouse/drivers.server");
    await expect(
      executeWarehouseQuery(
        { provider: "postgres", host: "db.example.com", port: 5432 } as never,
        "SELECT 1",
        1,
        { asOfSnapshot: "42" },
      ),
    ).rejects.toThrow("postgres keeps no snapshots to read a moment from");
  });
});

describe("a statement that names the live lake", () => {
  let conn: Awaited<ReturnType<DuckDBInstance["connect"]>>;
  // The engine's first start can take a while on a loaded machine.
  beforeAll(async () => {
    conn = await (await DuckDBInstance.create(":memory:")).connect();
  }, 60_000);
  afterAll(() => conn?.closeSync());

  it("is told apart from one the snapshot can follow", async () => {
    const live = [
      "SELECT * FROM lake.sales.orders",
      'SELECT * FROM "lake".sales.orders',
      "SELECT * FROM LAKE.sales.orders",
      "SELECT * FROM sales.a JOIN lake.sales.b USING (id)",
      "SELECT * FROM sales.a WHERE id IN (SELECT id FROM lake.sales.b)",
      "WITH t AS (SELECT * FROM lake.sales.orders) SELECT * FROM t",
      "DESCRIBE SELECT * FROM lake.sales.orders",
      "SELECT * FROM lake.sales.orders;",
    ];
    const pinned = [
      "SELECT * FROM sales.orders",
      "SELECT 'lake.sales.orders' AS said FROM sales.orders",
      "SELECT lake.region FROM sales.orders AS lake",
      "-- lake.sales.orders\nSELECT * FROM sales.orders",
      "WITH lake AS (SELECT 1 AS n) SELECT * FROM lake",
      "SELECT * FROM other.sales.orders",
      "not sql at all",
    ];
    for (const sql of live) expect([sql, await namesLiveCatalog(conn, sql)]).toEqual([sql, true]);
    for (const sql of pinned) {
      expect([sql, await namesLiveCatalog(conn, sql)]).toEqual([sql, false]);
    }
  });

  it("is refused by a replay, and read as it is by a dashboard", () => {
    const core = fs.readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
    const run = core.slice(core.indexOf("export async function runLakehouseStatement("));
    const check = run.indexOf("if (asOf && (await namesLiveCatalog(c, sql))) {");
    const attach = run.indexOf("if (asOf) await attachAsOf(c, asOf);");
    expect(check).toBeGreaterThan(0);
    expect(attach).toBeGreaterThan(check);
    expect(run.slice(check, attach)).toContain('if (opts?.namedLive !== "live") {');
    expect(run.slice(check, attach)).toContain("asOf = null;");
    // The audit and the cache follow what the statement read, not what was asked.
    expect(run).toContain("as_of_snapshot: asOf ?? undefined,");
    expect(run).toMatch(/opts\?\.useCache !== false &&\s*!shared &&\s*!asOf &&/);
    const drivers = fs.readFileSync("src/utils/warehouse/drivers.server.ts", "utf8");
    expect(drivers).toMatch(/asOfSnapshot: asOfSnapshot \?\? null,\s*namedLive: "live",/);
    // The moment reaches the lakehouse from every warehouse query.
    expect(drivers).toMatch(
      /return lakehouseDriverQuery\(\s*config,\s*safeSql,\s*cappedRows,\s*opts\.log,\s*opts\.asOfSnapshot,/,
    );
  });
});
