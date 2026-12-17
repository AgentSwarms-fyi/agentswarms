// Visual BI for an agent whose data is a warehouse connection.
//
// FOUND 2026-12-17 on 8080: "Orders analyst" may query the Lakehouse
// connection and no uploaded table. Visual BI offered the analyst only
// uploaded datasets, logged "[VisualBI] the agent's pick leaves no dataset to
// query" on every question, and the agent then answered from the warehouse
// and closed with "a chart could not be generated". It now answers from the
// connection the pick allows, as the AI Analyst page does for a warehouse.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WarehouseConnectionSummary, WarehouseTable } from "@/utils/warehouse/types";

const listDatasets = vi.fn();
const runBiTurn = vi.fn();
const loadSemantics = vi.fn();

vi.mock("@/lib/sqlEngine", () => ({ listDatasets: () => listDatasets() }));
vi.mock("@/lib/biAgent", () => ({
  runBiTurn: (a: unknown) => runBiTurn(a),
  loadSemantics: (ids: string[]) => loadSemantics(ids),
  loadSavedMetrics: async () => [],
  llmJson: async () => ({}),
}));
vi.mock("@/lib/biDashboards", () => ({
  widgetRowCap: () => 500,
  widgetFromBiTurn: (turn: { sql: string; chart: unknown }, source: unknown) => ({
    id: "w1",
    kind: "chart",
    sql: turn.sql,
    chart: turn.chart,
    source,
  }),
}));

const {
  pickedConnections,
  resolveChatBiWarehouse,
  tablesForQuestion,
  valueSampleSql,
  warehouseExecutor,
  withSampleValues,
} = await import("@/lib/chatBiWarehouse");
const { warehouseTablesAsDatasets } = await import("@/lib/warehouseClient");

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answer the app's own endpoints from `handler`, recording each call. */
function stubFetch(
  handler: (url: string, body: Record<string, unknown>) => { ok: boolean; json: unknown },
) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body });
    const r = handler(url, body);
    return { ok: r.ok, json: async () => r.json };
  });
  return calls;
}
const { generateChatWidget } = await import("@/lib/chatBi");

const conn = (
  id: string,
  name: string,
  extra: Partial<WarehouseConnectionSummary> = {},
): WarehouseConnectionSummary => ({
  id,
  name,
  provider: "lakehouse",
  is_active: true,
  last_test_status: null,
  last_test_error: null,
  last_tested_at: null,
  created_at: "2026-12-01T00:00:00Z",
  ...extra,
});

const TABLES: WarehouseTable[] = [
  {
    schema: "analytics",
    name: "revenue_facts",
    columns: [
      { name: "region", type: "VARCHAR" },
      { name: "net_usd", type: "DOUBLE" },
      { name: "placed_at", type: "DATE" },
    ],
  },
  { schema: "analytics", name: "orders_rollup", columns: [{ name: "n", type: "BIGINT" }] },
];

/** A server that answers the schema and query endpoints per connection. */
function fakeServer(schemas: Record<string, WarehouseTable[] | "fail">) {
  const calls = stubFetch((url, body) => {
    if (url === "/api/warehouse/schema") {
      const sc = schemas[body.connection_id as string];
      if (sc === "fail") return { ok: false, json: { error: "nope" } };
      return { ok: true, json: { tables: sc ?? [] } };
    }
    if (url === "/api/warehouse/query") {
      return {
        ok: true,
        json: {
          columns: [{ name: "region" }, { name: "total" }],
          rows: [
            { region: "EMEA", total: 3 },
            { region: "AMER", total: 2 },
          ],
          row_count: 2,
          truncated: false,
          duration_ms: 7,
        },
      };
    }
    throw new Error(`unexpected ${url}`);
  });
  return { calls };
}

describe("warehouse tables in the shape the analyst plans against", () => {
  it("names each table schema.table and types its columns", () => {
    const [facts] = warehouseTablesAsDatasets("c1", TABLES, "u1");
    expect(facts.id).toBe("c1:analytics.revenue_facts");
    expect(facts.name).toBe("analytics.revenue_facts");
    expect(facts.user_id).toBe("u1");
    expect(facts.columns.map((c) => c.type)).toEqual(["string", "number", "date"]);
    // Queried live: nothing was loaded, so no load time or size is claimed.
    expect(facts.data_loaded_at).toBeNull();
    expect(facts.parquet_bytes).toBeNull();
  });

  it("keeps the tables a question names, or all of them when it names none", () => {
    const ds = warehouseTablesAsDatasets("c1", TABLES, null);
    expect(tablesForQuestion("Revenue by region in revenue_facts", ds).map((d) => d.name)).toEqual([
      "analytics.revenue_facts",
    ]);
    expect(tablesForQuestion("totals from analytics.orders_rollup", ds)).toHaveLength(1);
    // "revenue" is a word inside a table name, not the table's name.
    expect(tablesForQuestion("Show revenue by region", ds)).toHaveLength(2);
  });
});

describe("the connections an agent's pick allows", () => {
  const all = [conn("a", "Lakehouse"), conn("b", "Orders"), conn("c", "Old", { is_active: false })];

  it("is every active connection when nothing is picked", () => {
    expect(pickedConnections(all, null).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("is exactly the picked ones, in the pick's order, matching case when it must", () => {
    expect(pickedConnections(all, ["orders", "Lakehouse"]).map((c) => c.id)).toEqual(["b", "a"]);
    expect(pickedConnections(all, ["Old", "Missing"])).toEqual([]);
    expect(pickedConnections(all, [])).toEqual([]);
  });
});

describe("the connection Visual BI answers from", () => {
  it("is the picked connection whose tables the question names", async () => {
    fakeServer({
      a: [{ schema: "s", name: "other", columns: [] }],
      b: TABLES,
    });
    const wh = await resolveChatBiWarehouse({
      question: "profit by region in revenue_facts",
      connections: [conn("a", "First"), conn("b", "Second")],
      connectionNames: null,
      token: async () => "t",
      userId: "u1",
    });
    expect(wh?.connection).toEqual({ id: "b", name: "Second", provider: "lakehouse" });
    expect(wh?.datasets.map((d) => d.name)).toEqual(["analytics.revenue_facts"]);
    expect(wh?.dialect).toBeTruthy();
  });

  it("falls back to the first picked connection that has tables", async () => {
    fakeServer({ a: "fail", b: TABLES });
    const wh = await resolveChatBiWarehouse({
      question: "revenue by region",
      connections: [conn("a", "Broken"), conn("b", "Lakehouse")],
      connectionNames: ["Broken", "Lakehouse"],
      token: async () => "t",
      userId: null,
    });
    expect(wh?.connection.id).toBe("b");
    expect(wh?.datasets).toHaveLength(2);
  });

  it("is none when the pick allows no connection the user can read", async () => {
    const { calls } = fakeServer({ a: TABLES });
    const wh = await resolveChatBiWarehouse({
      question: "revenue by region",
      connections: [conn("a", "Lakehouse")],
      connectionNames: [],
      token: async () => "t",
      userId: null,
    });
    expect(wh).toBeNull();
    expect(calls).toEqual([]);
  });

  it("runs its SQL on that connection, through the governed endpoint", async () => {
    const { calls } = fakeServer({});
    const r = await warehouseExecutor("b", "postgres", async () => "tok")("SELECT 1");
    expect(calls[0]).toEqual({
      url: "/api/warehouse/query",
      body: { connection_id: "b", sql: "SELECT 1" },
    });
    expect(r.columns).toEqual(["region", "total"]);
    expect(r.row_count).toBe(2);
    expect(r.capped).toBe(false);
  });

  it("reads the lakehouse at one moment for the whole answer", async () => {
    const { calls } = fakeServer({});
    const run = warehouseExecutor("a", "lakehouse", async () => "tok");
    await run("SELECT 1");
    await run("SELECT 2");
    expect(calls.map((c) => c.body.lake_pin)).toEqual(["new", "new"]);
  });
});

describe("the values a named table's text columns hold", () => {
  // FOUND 2026-12-17: with names and types only, the analyst wrote
  // `WHERE status = 'completed'`, a value it guessed, and got no rows.
  const orders: WarehouseTable = {
    schema: "analytics",
    name: "revenue_facts",
    columns: [
      { name: "region", type: "VARCHAR" },
      { name: "net_usd", type: "DOUBLE" },
      { name: 'odd"name', type: "TEXT" },
    ],
  };

  it("reads a sample of the text columns, quoted the way the warehouse quotes", () => {
    expect(valueSampleSql("lakehouse", orders)).toBe(
      'SELECT "region", "odd""name" FROM "analytics"."revenue_facts" LIMIT 1000',
    );
    expect(valueSampleSql("mysql", orders)).toBe(
      'SELECT `region`, `odd"name` FROM `analytics`.`revenue_facts` LIMIT 1000',
    );
  });

  it("never reads a warehouse billed by what it scans, or one without LIMIT", () => {
    for (const p of [
      "bigquery",
      "snowflake",
      "databricks",
      "redshift",
      "athena",
      "sqlserver",
      "oracle",
    ] as const) {
      expect(valueSampleSql(p, orders), p).toBeNull();
    }
    expect(
      valueSampleSql("lakehouse", { ...orders, columns: [{ name: "n", type: "BIGINT" }] }),
    ).toBeNull();
  });

  it("lists a column's values by the rules an upload uses", () => {
    const cols = [
      { name: "status", type: "string" as const },
      { name: "note", type: "string" as const },
      { name: "code", type: "string" as const },
      { name: "net_usd", type: "number" as const },
      { name: "plan", type: "string" as const },
    ];
    const rows = Array.from({ length: 20 }, (_, i) => ({
      status: i % 3 === 0 ? "paid" : i === 7 ? null : "refunded",
      note: "x".repeat(41),
      code: `C${i}`,
      net_usd: i,
      plan: "pro",
    }));
    const out = withSampleValues(cols, rows, new Set(["status", "note", "code"]));
    expect(out[0]).toEqual({
      name: "status",
      type: "string",
      values: ["paid", "refunded"],
      hasBlanks: true,
    });
    // Prose is not a category, and twenty codes are not an enumeration.
    expect(out[1]).toEqual({ name: "note", type: "string" });
    expect(out[2]).toEqual({ name: "code", type: "string" });
    expect(out[3]).toBe(cols[3]);
    // A column the sample did not read is left as it was.
    expect(out[4]).toBe(cols[4]);
  });

  it("goes into the planner's schema for the tables a question names", async () => {
    const calls = stubFetch((url) =>
      url === "/api/warehouse/schema"
        ? { ok: true, json: { tables: TABLES } }
        : {
            ok: true,
            json: {
              columns: [{ name: "region" }],
              rows: [{ region: "EMEA" }, { region: "APAC" }, { region: "EMEA" }],
              row_count: 3,
              truncated: false,
            },
          },
    );
    const wh = await resolveChatBiWarehouse({
      question: "revenue by region in revenue_facts",
      connections: [conn("a", "Lakehouse")],
      connectionNames: ["Lakehouse"],
      token: async () => "t",
      userId: null,
    });
    expect(wh?.datasets[0].columns[0]).toEqual({
      name: "region",
      type: "string",
      values: ["APAC", "EMEA"],
    });
    const read = calls.find((c) => c.url === "/api/warehouse/query");
    expect(read?.body).toEqual({
      connection_id: "a",
      sql: 'SELECT "region" FROM "analytics"."revenue_facts" LIMIT 1000',
      lake_pin: "new",
    });
  });

  it("is not read when the question names no table", async () => {
    const { calls } = fakeServer({ a: TABLES });
    await resolveChatBiWarehouse({
      question: "revenue by region",
      connections: [conn("a", "Lakehouse")],
      connectionNames: null,
      token: async () => "t",
      userId: null,
    });
    expect(calls.map((c) => c.url)).toEqual(["/api/warehouse/schema"]);
  });

  it("is left out, and the question still answered, when the sample cannot be read", async () => {
    stubFetch((url) =>
      url === "/api/warehouse/schema"
        ? { ok: true, json: { tables: TABLES } }
        : { ok: false, json: { error: "denied" } },
    );
    const wh = await resolveChatBiWarehouse({
      question: "revenue by region in revenue_facts",
      connections: [conn("a", "Lakehouse")],
      connectionNames: null,
      token: async () => "t",
      userId: null,
    });
    expect(wh?.datasets[0].columns[0]).toEqual({ name: "region", type: "string" });
  });
});

describe("Visual BI with a connection-only pick", () => {
  const SQL = "SELECT region, SUM(net_usd) AS total FROM analytics.revenue_facts GROUP BY region";
  beforeEach(() => {
    listDatasets
      .mockReset()
      .mockResolvedValue([
        { id: "d1", name: "saas_sales", columns: [], user_id: null, is_sample: true },
      ]);
    loadSemantics.mockReset().mockResolvedValue(new Map());
    runBiTurn.mockReset().mockImplementation(async (a: { question: string }) => ({
      question: a.question,
      status: "done",
      sql: SQL,
      chart: { type: "bar", x: "region", y: ["total"] },
      narrative: "EMEA leads.",
      result: {
        columns: ["region", "total"],
        rows: [
          { region: "EMEA", total: 3 },
          { region: "AMER", total: 2 },
        ],
        row_count: 2,
        total_matched: 2,
        capped: false,
        duration_ms: 1,
      },
    }));
  });

  it("answers from the connection, and the chart names it", async () => {
    const execute = vi.fn();
    const wh = {
      connection: { id: "b", name: "Lakehouse", provider: "lakehouse" as const },
      datasets: warehouseTablesAsDatasets("b", TABLES, null),
      dialect: "Lakehouse",
      execute,
    };
    const out = await generateChatWidget("Show revenue by region as a bar chart", {
      tables: [],
      warehouse: async () => wh,
    });
    const args = runBiTurn.mock.calls[0][0] as {
      datasets: unknown;
      execute: unknown;
      dialect: string;
    };
    expect(args.datasets).toBe(wh.datasets);
    expect(args.execute).toBe(execute);
    expect(args.dialect).toBe("Lakehouse");
    // No saved semantics are looked up for tables that are not uploaded ones.
    expect(loadSemantics).not.toHaveBeenCalled();
    expect(out.widgets).toHaveLength(1);
    expect(out.widgets[0].source).toEqual({
      kind: "warehouse",
      connection_id: "b",
      connection_name: "Lakehouse",
      provider: "lakehouse",
    });
    expect(out.narrative).toBe("EMEA leads.");
  });

  it("stands aside when the question names a dataset the pick leaves out", async () => {
    // FOUND 2026-12-17: asked about saas_sales, the Lakehouse-only analyst
    // charted another table under the title "... in saas_sales".
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const warehouse = vi.fn();
    const out = await generateChatWidget("Total sales by region in saas_sales as a bar chart", {
      tables: [],
      warehouse,
    });
    expect(out.widgets).toEqual([]);
    expect(warehouse).not.toHaveBeenCalled();
    expect(runBiTurn).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).toContain("names saas_sales");
    warn.mockRestore();
  });

  it("still gives up, and says so, when there is no connection either", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await generateChatWidget("Show revenue by region", {
      tables: [],
      warehouse: async () => null,
    });
    expect(out.widgets).toEqual([]);
    expect(out.narrative).toBeNull();
    expect(runBiTurn).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).toContain("no dataset or connection");
    warn.mockRestore();
  });

  it("never asks for a connection when the pick holds datasets", async () => {
    const warehouse = vi.fn();
    await generateChatWidget("Show sales by region", { tables: null, warehouse });
    expect(warehouse).not.toHaveBeenCalled();
    const args = runBiTurn.mock.calls[0][0] as { execute?: unknown };
    expect(args.execute).toBeUndefined();
  });
});
