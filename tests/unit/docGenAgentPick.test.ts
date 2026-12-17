// A document reads what its agent may read.
//
// FOUND 2026-12-17 on 8080. The document planner was told only the tables an
// agent's SQL pick allows, but what it wrote ran over every dataset the user
// has: the browser engine loads any dataset a statement names, and the
// fallback analyst planned over all of them. Asked for a workbook from
// saas_sales, the Orders analyst, whose pick is the Lakehouse connection and
// no uploaded table, built one from saas_sales, and its own connection was
// never read.
//
// Behavioural: the real workbook and deck fillers, with the engine and the
// analyst's model calls stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatBiWarehouse } from "@/lib/chatBiWarehouse";
import type { DatasetMeta, QueryResult } from "@/lib/sqlEngine";

const engine = vi.hoisted(() => ({
  listDatasets: vi.fn<() => Promise<unknown[]>>(),
  runQuery: vi.fn(),
  runQueryUnlimited: vi.fn(),
}));
const bi = vi.hoisted(() => ({
  generateSql: vi.fn(),
  planQuestion: vi.fn(),
}));

vi.mock("@/lib/sqlEngine", () => ({
  listDatasets: () => engine.listDatasets(),
  runQuery: (sql: string) => engine.runQuery(sql),
  runQueryUnlimited: (sql: string, cap: number) => engine.runQueryUnlimited(sql, cap),
}));
vi.mock("@/lib/biAgent", () => ({
  generateSql: (a: unknown) => bi.generateSql(a),
  planQuestion: (a: unknown) => bi.planQuestion(a),
  loadSavedMetrics: async () => [],
  loadSemantics: async () => new Map(),
  llmJson: vi.fn(),
}));

const { materializeXlsxPlan } = await import("@/lib/docGen/build");
const { answerFromData, materializePptxWithBI, outsidePick } = await import("@/lib/docGen/biData");

const ds = (name: string): DatasetMeta =>
  ({ id: `id-${name}`, name, columns: [{ name: "Region", type: "string" }] }) as DatasetMeta;
const LISTED = [ds("saas_sales"), ds("f1_world_champions")];

const result = (rows: Record<string, unknown>[]): QueryResult => ({
  columns: Object.keys(rows[0] ?? {}),
  rows,
  row_count: rows.length,
  total_matched: rows.length,
  capped: false,
  duration_ms: 1,
});

const SHEET_PLAN = {
  sheets: [
    {
      name: "Sales by Region",
      sourceSql: "SELECT Region, SUM(Sales) AS Total FROM saas_sales GROUP BY Region",
    },
  ],
} as never;

/** A sheet over a lakehouse table: it names no uploaded dataset. */
const LAKE_PLAN = {
  sheets: [
    {
      name: "Revenue",
      sourceSql: "SELECT region, SUM(net_usd) FROM analytics.revenue_facts GROUP BY region",
    },
  ],
} as never;

beforeEach(() => {
  engine.listDatasets.mockReset().mockResolvedValue(LISTED);
  engine.runQuery.mockReset();
  engine.runQueryUnlimited.mockReset().mockResolvedValue({
    columns: ["Region", "Total"],
    rows: [{ Region: "EMEA", Total: 5 }],
    total: 1,
    capped: false,
  });
  bi.planQuestion
    .mockReset()
    .mockResolvedValue({ intent: "", tables: [], metrics: [], breakdowns: [] });
  bi.generateSql.mockReset();
});

describe("the datasets a statement reads outside the pick", () => {
  it("is every dataset it names that the pick leaves out, by the rule the engine loads by", () => {
    const sql = "SELECT * FROM saas_sales JOIN f1_world_champions USING (Region)";
    expect(outsidePick(sql, LISTED, ["saas_sales"])).toEqual(["f1_world_champions"]);
    expect(outsidePick(sql, LISTED, [])).toEqual(["saas_sales", "f1_world_champions"]);
    // Nothing picked: nothing is outside.
    expect(outsidePick(sql, LISTED, null)).toEqual([]);
  });
});

describe("a workbook sheet", () => {
  it("is not read from a dataset the pick leaves out, nor from a stand-in", async () => {
    const out = await materializeXlsxPlan(SHEET_PLAN, "sample", {
      data: { tables: ["f1_world_champions"] },
    });
    expect(engine.runQueryUnlimited).not.toHaveBeenCalled();
    expect(bi.generateSql).not.toHaveBeenCalled();
    expect(out.sheets[0].headers).toEqual(["Note"]);
    expect(String(out.sheets[0].rows[0][0])).toContain(
      "reads saas_sales, which this agent may not read",
    );
    // In full on the card, where the thumbnail has room for a few words.
    expect(out.notes).toEqual([
      "Sales by Region: This sheet's query reads saas_sales, which this agent may not read. Ask an agent whose SQL tables include it, or add it to this agent's tables in Agent Builder.",
    ]);
  });

  it("is answered from the agent's connection when its pick holds no uploaded table", async () => {
    const execute = vi.fn(async () =>
      result([
        { region: "APAC", revenue: 123 },
        { region: "EMEA", revenue: 110 },
      ]),
    );
    const wh: ChatBiWarehouse = {
      connection: { id: "c1", name: "Lakehouse", provider: "lakehouse" },
      datasets: [ds("analytics.revenue_facts")],
      dialect: "AgentSwarms Lakehouse (built-in)",
      execute,
    };
    const warehouse = vi.fn(async () => wh);
    bi.generateSql.mockResolvedValue(
      "SELECT region, SUM(net_usd) AS revenue FROM analytics.revenue_facts GROUP BY region",
    );
    const plan = {
      sheets: [
        {
          name: "Revenue",
          sourceSql: "SELECT region, SUM(net_usd) FROM analytics.revenue_facts GROUP BY region",
        },
      ],
    } as never;
    const out = await materializeXlsxPlan(plan, "sample", { data: { tables: [], warehouse } });
    // The browser engine has no table of this agent's to run the plan over.
    expect(engine.runQueryUnlimited).not.toHaveBeenCalled();
    expect(warehouse).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    const sqlArgs = bi.generateSql.mock.calls[0][0] as { dialect?: string; datasets: unknown };
    expect(sqlArgs.dialect).toBe("AgentSwarms Lakehouse (built-in)");
    expect(sqlArgs.datasets).toBe(wh.datasets);
    expect(out.sheets[0].headers.slice(0, 2)).toEqual(["region", "revenue"]);
    expect(out.sheets[0].rows).toHaveLength(2);
    // Answering from the connection is this agent's normal path, not a repair.
    expect(out.repairs).toEqual([]);
  });

  it("says why, when the connection cannot answer it", async () => {
    const out = await materializeXlsxPlan(LAKE_PLAN, "sample", {
      data: { tables: [], warehouse: async () => null },
    });
    expect(String(out.sheets[0].rows[0][0])).toContain(
      "This agent reads its warehouse connection, and this sheet could not be answered from it",
    );
  });

  it("runs as before for an agent whose pick includes the dataset", async () => {
    const out = await materializeXlsxPlan(SHEET_PLAN, "sample", {
      data: { tables: ["saas_sales"] },
    });
    expect(engine.runQueryUnlimited).toHaveBeenCalledTimes(1);
    expect(out.sheets[0].rows[0].slice(0, 2)).toEqual(["EMEA", 5]);
  });
});

describe("the analyst a document falls back to", () => {
  it("plans over the picked datasets only, and refuses SQL that would load another", async () => {
    bi.generateSql.mockResolvedValue("SELECT * FROM saas_sales");
    const res = await answerFromData("sales by region", {
      scope: { tables: ["f1_world_champions"] },
    });
    expect(res).toBeNull();
    const planned = bi.planQuestion.mock.calls[0][0] as { datasets: DatasetMeta[] };
    expect(planned.datasets.map((d) => d.name)).toEqual(["f1_world_champions"]);
    // Two attempts, and neither reached the engine.
    expect(bi.generateSql).toHaveBeenCalledTimes(2);
    expect(engine.runQuery).not.toHaveBeenCalled();
    const repair = bi.generateSql.mock.calls[1][0] as { repair?: { error: string } };
    expect(repair.repair?.error).toBe("saas_sales is not among the tables this agent may read");
  });
});

describe("a deck's charts", () => {
  it("read the agent's connection when its pick holds no uploaded table", async () => {
    const execute = vi.fn(async () =>
      result([
        { region: "APAC", revenue: 123 },
        { region: "EMEA", revenue: 110 },
      ]),
    );
    const warehouse = vi.fn(async (): Promise<ChatBiWarehouse> => ({
      connection: { id: "c1", name: "Lakehouse", provider: "lakehouse" },
      datasets: [ds("analytics.revenue_facts")],
      dialect: "AgentSwarms Lakehouse (built-in)",
      execute,
    }));
    bi.generateSql.mockResolvedValue("SELECT region, revenue FROM analytics.revenue_facts");
    const plan = {
      title: "Revenue review",
      slides: [{ title: "By region", chart: { query: "revenue by region in revenue_facts" } }],
    } as never;
    const report = await materializePptxWithBI(plan, { scope: { tables: [], warehouse } });
    expect(report.filled).toBe(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(engine.runQuery).not.toHaveBeenCalled();
    // One connection for the deck, chosen by the tables its questions name.
    expect(warehouse).toHaveBeenCalledTimes(1);
    expect(String(warehouse.mock.calls[0][0])).toContain("revenue by region in revenue_facts");
  });

  it("never run a chart's own SQL over a dataset the pick leaves out", async () => {
    const plan = {
      slides: [{ title: "By region", chart: { dataSql: "SELECT Region, Sales FROM saas_sales" } }],
    } as never;
    const report = await materializePptxWithBI(plan, { scope: { tables: ["f1_world_champions"] } });
    expect(engine.runQueryUnlimited).not.toHaveBeenCalled();
    expect(report.filled).toBe(0);
  });
});
