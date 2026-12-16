// A notebook's data calls (nb_*), answered as the notebook's owner
// (src/utils/notebookRuntime/notebookData.server.ts, 2026-12-16).
//
// What each call may do is decided here: a one-off manifest holding exactly
// the read or the write asked for, the owner's own connections for a
// credential, never a shared one's. sandboxLake applies the lake's rules
// (governSelect, writeRefusal) and has its own tests (sandboxLake.test.ts);
// here it is stubbed, to see what it is asked.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  lakeRead: [] as Record<string, unknown>[],
  lakeStage: [] as Record<string, unknown>[],
  lakeCommit: [] as Record<string, unknown>[],
  statements: [] as { userId: string; sql: string; opts: Record<string, unknown> }[],
  loaded: [] as { ref: unknown; owner: unknown; opts: Record<string, unknown> }[],
  audits: [] as Record<string, unknown>[],
  connection: null as null | { id: string; name: string; provider: string; config: unknown },
}));

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({
  auditEvent: (e: Record<string, unknown>) => calls.audits.push(e),
}));
vi.mock("@/utils/lakehouse/sandboxLake.server", () => ({
  lakeRead: async (a: Record<string, unknown>) => {
    calls.lakeRead.push(a);
    return { rows: 2, total: 2, sampled: false, files: [{ get: "g", delete: "d" }] };
  },
  lakeStage: async (a: Record<string, unknown>) => {
    calls.lakeStage.push(a);
    return { batch: "b", puts: ["p"], headers: {} };
  },
  lakeCommit: async (a: Record<string, unknown>) => {
    calls.lakeCommit.push(a);
    return { loads: [{ id: "w", rows: 7 }] };
  },
}));
vi.mock("@/utils/lakehouse/core.server", async (orig) => {
  const real = await orig<typeof import("@/utils/lakehouse/core.server")>();
  return {
    classifyStatement: real.classifyStatement,
    stripSqlComments: real.stripSqlComments,
    redactLakehouseSecrets: (m: string) => m,
    runLakehouseStatement: async (userId: string, sql: string, opts: Record<string, unknown>) => {
      calls.statements.push({ userId, sql, opts });
      return {
        kind: "dml",
        columns: [{ name: "Count", type: "BIGINT" }],
        rows: [[3]],
        row_count: 1,
        truncated: false,
      };
    },
  };
});
vi.mock("@/utils/notebookRuntime/config.server", () => ({
  getPlatformResources: async () => ({
    lakehouseQueryTimeoutSeconds: 60,
    lakehouseWriteTimeoutSeconds: 900,
  }),
}));
vi.mock("@/utils/iam.server", () => ({
  resolveGrantedResourceIds: async () => new Set(["11111111-1111-1111-1111-111111111111"]),
}));
vi.mock("@/utils/warehouse/connections.server", () => ({
  loadWarehouseConnection: async (
    _sb: unknown,
    ref: unknown,
    owner: unknown,
    opts: Record<string, unknown> = {},
  ) => {
    calls.loaded.push({ ref, owner, opts });
    if (!calls.connection) throw new Error("Warehouse connection not found");
    return calls.connection;
  },
}));
vi.mock("@/utils/warehouse/drivers.server", () => ({
  executeWarehouseQuery: async () => ({
    columns: [{ name: "n", type: "int" }],
    rows: [{ n: 1 }],
    row_count: 1,
    truncated: false,
    duration_ms: 3,
  }),
}));
vi.mock("@/utils/etl/service.server", () => ({
  sqlalchemyUrlFor: () => "postgresql+psycopg2://u:p@db:5432/sales",
}));

const nb = await import("@/utils/notebookRuntime/notebookData.server");
const S = { sessionId: "sess-1", userId: "owner-1" };

beforeEach(() => {
  for (const k of [
    "lakeRead",
    "lakeStage",
    "lakeCommit",
    "statements",
    "loaded",
    "audits",
  ] as const) {
    calls[k].length = 0;
  }
  calls.connection = null;
});

describe("lakehouse reads", () => {
  it("reads a SELECT through the sandbox read, holding exactly that query", async () => {
    const out = await nb.notebookDataPart(
      "nb_lake_query",
      { sql: "SELECT * FROM sales.orders" },
      S,
    );
    expect(out.status).toBe(200);
    const [read] = calls.lakeRead;
    expect(read).toMatchObject({ userId: "owner-1", sessionId: "sess-1", id: "q" });
    expect(read.manifest).toEqual({
      reads: { q: { label: "notebook query", sql: "SELECT * FROM sales.orders" } },
      writes: {},
      rowLimit: nb.NOTEBOOK_LAKE_DEFAULT_ROWS,
    });
  });

  it("reads all rows when asked for None, and a bound when given one", async () => {
    await nb.notebookDataPart("nb_lake_query", { sql: "SELECT 1", max_rows: null }, S);
    await nb.notebookDataPart(
      "nb_lake_query",
      { sql: "WITH a AS (SELECT 1) SELECT * FROM a", max_rows: 50 },
      S,
    );
    expect(calls.lakeRead[0].manifest).not.toHaveProperty("rowLimit");
    expect((calls.lakeRead[1].manifest as { rowLimit: number }).rowLimit).toBe(50);
    const bad = await nb.notebookDataPart("nb_lake_query", { sql: "SELECT 1", max_rows: -3 }, S);
    expect(bad.status).toBe(400);
  });

  it("runs any other statement as the Lakehouse editor does, under its write limit", async () => {
    const out = await nb.notebookDataPart(
      "nb_lake_query",
      { sql: "CREATE TABLE sandbox.t AS SELECT 1 AS n" },
      S,
    );
    expect(out.status).toBe(200);
    expect(calls.lakeRead).toHaveLength(0);
    expect(calls.statements[0]).toMatchObject({
      userId: "owner-1",
      sql: "CREATE TABLE sandbox.t AS SELECT 1 AS n",
      opts: { timeoutMs: 900_000, auditVia: "notebook:sess-1", log: { via: "notebook" } },
    });
    expect(out.body).toMatchObject({ kind: "statement", statement: "dml", rows: [[3]] });
  });
});

describe("lakehouse writes", () => {
  it("stages and commits one write, as the owner, to the table named", async () => {
    const body = { table: "analytics.daily", mode: "upsert", key: ["day"], batch: "b", parts: 1 };
    await nb.notebookDataPart("nb_lake_stage", body, S);
    const out = await nb.notebookDataPart("nb_lake_commit", body, S);
    const write = {
      label: "analytics.daily",
      schema: "analytics",
      table: "daily",
      mode: "upsert",
      primaryKey: ["day"],
    };
    expect(calls.lakeStage[0]).toMatchObject({
      id: "w",
      manifest: { reads: {}, writes: { w: write } },
    });
    expect(calls.lakeCommit[0]).toMatchObject({
      userId: "owner-1",
      manifest: { reads: {}, writes: { w: write } },
      loads: [{ id: "w", batch: "b", parts: 1 }],
    });
    expect(out.body).toEqual({ table: "analytics.daily", mode: "upsert", rows: 7 });
  });

  it("refuses a write it cannot describe, before asking the lake", async () => {
    for (const body of [
      { table: "daily" },
      { table: "a.b.c" },
      { table: "a.b; DROP TABLE x" },
      { table: "a.b", mode: "truncate" },
      { table: "a.b", mode: "upsert" },
    ]) {
      const out = await nb.notebookDataPart("nb_lake_stage", body, S);
      expect(out.status, JSON.stringify(body)).toBe(400);
    }
    expect(calls.lakeStage).toHaveLength(0);
  });

  it("reads quoted names as the lakehouse writes them", () => {
    expect(nb.parseTableName('"My Schema"."Daily ""v2"""')).toEqual({
      schema: "My Schema",
      table: 'Daily "v2"',
    });
  });
});

describe("connections", () => {
  it("queries one the owner may use, shared ones included, with the credential kept here", async () => {
    calls.connection = { id: "c1", name: "Sales", provider: "postgres", config: {} };
    const out = await nb.notebookDataPart(
      "nb_conn_query",
      { connection: "Sales", sql: "SELECT 1" },
      S,
    );
    expect(out.status).toBe(200);
    expect(calls.loaded[0]).toMatchObject({ ref: { name: "Sales" }, owner: "owner-1" });
    expect([...(calls.loaded[0].opts.grantedIds as Set<string>)]).toHaveLength(1);
    expect(JSON.stringify(out.body)).not.toContain("psycopg2");
  });

  it("hands a URL only for a connection the owner owns: no grant is consulted", async () => {
    calls.connection = { id: "c1", name: "Sales", provider: "postgres", config: {} };
    const out = await nb.notebookDataPart("nb_conn_url", { connection: "Sales" }, S);
    expect(out.status).toBe(200);
    expect(calls.loaded[0].opts).toEqual({ into: "sandbox" });
    expect(out.body).toMatchObject({ family: "postgres", driver: "psycopg2-binary" });
    expect(calls.audits.at(-1)).toMatchObject({ action: "warehouse.credential_to_sandbox" });
  });

  it("says why a shared connection cannot be written, and refuses one a URL cannot carry", async () => {
    calls.connection = null;
    const shared = await nb.notebookDataPart("nb_conn_url", { connection: "Theirs" }, S);
    expect(shared.status).toBe(403);
    expect(JSON.stringify(shared.body)).toMatch(/connection you own/);
    calls.connection = { id: "c2", name: "WH", provider: "trino", config: {} };
    const native = await nb.notebookDataPart("nb_conn_url", { connection: "WH" }, S);
    expect(native.status).toBe(400);
    expect(JSON.stringify(native.body)).toMatch(/Postgres, MySQL and SQL Server/);
  });
});

describe("who may ask", () => {
  it("is only a notebook's kernel: the route serves nb_* after every other kind of sandbox", () => {
    const route = readFileSync("src/routes/api/notebook.runtime.source.ts", "utf8");
    const gate = route.indexOf('part.startsWith("nb_")');
    expect(gate).toBeGreaterThan(0);
    // After the ETL, ML, scorer and Spark-query branches, each of which returns.
    for (const earlier of [
      "session?.etl_run_id",
      "mlScoreStashOf",
      "mlJobStashOf",
      "sparkQueryStashOf",
    ]) {
      expect(route.indexOf(earlier), earlier).toBeLessThan(gate);
    }
    expect(route.replace(/\s+/g, " ")).toContain(
      '!session.mcp_app_id && (session.kind === "interactive" || session.kind === "batch")',
    );
  });

  it("refuses a part it does not know", async () => {
    expect((await nb.notebookDataPart("nb_drop_everything", {}, S)).status).toBe(400);
  });
});
