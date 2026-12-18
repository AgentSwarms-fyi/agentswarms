// A dashboard's Query performance (migration 20261231020000): which widget
// each query ran for, the check a faster version of a widget's SQL passes,
// and the guards around replacing it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { buildDirectQuerySql } from "@/lib/biDirectQuery";
import { adviseQuery } from "@/lib/queryAdvice";
import { queryLogRow, withoutSource } from "@/lib/queryLog";
import { refusalOf } from "@/lib/queryRewrite";
import { cellKey, compareResults, ordersItsResult } from "@/lib/sameResults";

const rd = (p: string) => readFileSync(p, "utf8");
const DASH = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const run = {
  userId: "11111111-2222-4333-8444-555555555555",
  engine: "local",
  sql: "SELECT 1",
  ok: true,
};

describe("what a query ran for", () => {
  it("records the dashboard and the widget, and nothing when there is none", () => {
    const row = queryLogRow({ ...run, via: "dashboard", source: { id: DASH, item: "w-1" } });
    expect(row).toMatchObject({ source_id: DASH, source_item: "w-1" });
    const plain = queryLogRow({ ...run, via: "workbench" });
    expect("source_id" in plain).toBe(false);
    expect("source_item" in plain).toBe(false);
  });

  it("drops a source the table would refuse rather than the row", () => {
    expect("source_id" in queryLogRow({ ...run, source: { id: "not-a-uuid", item: "w" } })).toBe(
      false,
    );
    const long = queryLogRow({ ...run, source: { id: DASH, item: "x".repeat(200) } });
    expect(long.source_item).toHaveLength(80);
    expect(queryLogRow({ ...run, source: { id: DASH } })).toMatchObject({ source_item: null });
  });

  it("lands without the source on a database that has no such columns", () => {
    const row = queryLogRow({ ...run, source: { id: DASH, item: "w" } });
    const bare = withoutSource(row);
    expect("source_id" in bare || "source_item" in bare).toBe(false);
    expect(bare.sql).toBe("SELECT 1");
    const record = rd("src/utils/queryLog/record.server.ts");
    expect(record).toContain('"source_id" in row && missingSourceColumns(error)');
    expect(record).toMatch(/code === "PGRST204" \|\| error\.code === "42703"/);
  });

  it("is said by every path a dashboard's query takes", () => {
    const refresh = rd("src/utils/bi/refresh.server.ts");
    const widgets = refresh.slice(
      refresh.indexOf("export async function runDashboardWidgets("),
      refresh.indexOf("export async function refreshDashboardServer("),
    );
    expect(widgets).toContain('log: { via: "dashboard", connection: conn, source }');
    expect(widgets).toContain('{ via: "dashboard", source }');
    expect(widgets).toContain("log: { source }");
    expect(refresh).toContain("dashboardId: dash.id,");
    expect(refresh).toMatch(
      /exactAlertValue\(widget, userId, a\.column_name, a\.aggregation, lake, dashboardId\)/,
    );
    expect(rd("src/utils/bi/dashboardSchedule.server.ts")).toContain(
      "dashboardId: opts.dashboardId,",
    );
    expect(rd("src/routes/api/bi.direct-query.ts")).toContain(
      "source: { id: body.dashboard_id, item: body.widget_id }",
    );
    const semantic = rd("src/utils/semantic/query.server.ts");
    expect(semantic).toContain("source: opts.log?.source");
    // The editor's runs: through the warehouse route, the browser and the metric runner.
    const page = rd("src/routes/_authenticated/bi_.$dashboardId.tsx");
    expect(page).toContain("runWarehouseQuery(token, source.connection_id, sql, lake, forWidget)");
    expect(page).toContain("for: forWidget,");
    expect(page).toContain("runMetric(metricWidgetQuery(w.source, widgetRowCap()), lake, w.id)");
  });

  it("is believed from the browser only for a dashboard the caller owns", () => {
    const own = rd("src/utils/bi/querySource.server.ts");
    expect(own).toMatch(/\.eq\("id", id\)\s*\.eq\("user_id", userId\)/);
    for (const f of [
      "src/routes/api/warehouse/query.ts",
      "src/utils/queryLog.functions.ts",
      "src/utils/semantic.functions.ts",
    ]) {
      expect(rd(f)).toContain("ownDashboardSource(userId,");
    }
  });

  it("is read by the owner alone, one dashboard at a time", () => {
    const m = rd("supabase/migrations/20261231020000_query_log_source.sql");
    expect(m).toContain("SECURITY INVOKER");
    expect(m).toMatch(/WHERE q\.user_id = auth\.uid\(\)\s+AND q\.source_id = p_source/);
    expect(m).toContain("must have no client write policy");
    expect(m).not.toMatch(/CREATE POLICY/);
    expect(m).toContain(
      "REVOKE EXECUTE ON FUNCTION public.query_log_by_source(uuid, timestamptz) FROM anon, PUBLIC",
    );
  });
});

describe("the same answer", () => {
  const cols = ["region", "revenue"];
  const a = {
    columns: cols,
    rows: [
      { region: "AMER", revenue: 10.1 },
      { region: "EMEA", revenue: 0.3 },
    ],
  };

  it("matches the same rows in any order when the query does not sort", () => {
    const b = { columns: cols, rows: [a.rows[1], a.rows[0]] };
    expect(compareResults(a, b, { cap: 100, ordered: false })).toEqual({
      same: true,
      rows: 2,
      ordered: false,
    });
  });

  it("holds the order when the widget's query sorts", () => {
    const b = { columns: cols, rows: [a.rows[1], a.rows[0]] };
    const r = compareResults(a, b, { cap: 100, ordered: true });
    expect(r.same).toBe(false);
    expect(r.same === false && r.why).toMatch(/same rows in another order/);
  });

  it("reads a sum added up in another order, or a decimal sent as text, as the same value", () => {
    const b = {
      columns: cols,
      rows: [
        { region: "AMER", revenue: "10.1" },
        { region: "EMEA", revenue: 0.1 + 0.2 },
      ],
    };
    expect(compareResults(a, b, { cap: 100, ordered: true }).same).toBe(true);
    expect(cellKey(null)).toBe(cellKey(undefined));
    expect(cellKey("AMER")).not.toBe(cellKey("amer"));
  });

  it("refuses renamed, missing or reordered columns: the chart reads them by name", () => {
    const renamed = { columns: ["region", "Revenue"], rows: a.rows };
    const r = compareResults(a, renamed, { cap: 100, ordered: false });
    expect(r.same === false && r.why).toMatch(/has no "revenue" and it adds "Revenue"/);
    const swapped = { columns: ["revenue", "region"], rows: a.rows };
    expect(compareResults(a, swapped, { cap: 100, ordered: false }).same).toBe(false);
  });

  it("refuses another number of rows, or other rows", () => {
    expect(
      compareResults(a, { columns: cols, rows: [a.rows[0]] }, { cap: 100, ordered: false }).same,
    ).toBe(false);
    const other = { columns: cols, rows: [a.rows[0], { region: "APAC", revenue: 0.3 }] };
    expect(compareResults(a, other, { cap: 100, ordered: false }).same).toBe(false);
  });

  it("does not claim an answer it could not see whole", () => {
    const big = { columns: ["n"], rows: Array.from({ length: 5 }, (_, n) => ({ n })) };
    expect(compareResults(big, big, { cap: 5, ordered: false }).same).toBeNull();
  });

  it("knows a sort of the result from one inside a subquery, a window or a string", () => {
    expect(ordersItsResult("SELECT a FROM t ORDER BY a DESC")).toBe(true);
    expect(ordersItsResult("SELECT * FROM (SELECT a FROM t ORDER BY a) s")).toBe(false);
    expect(ordersItsResult("SELECT a, row_number() OVER (ORDER BY a) FROM t")).toBe(false);
    expect(ordersItsResult("SELECT 'order by' AS x FROM t")).toBe(false);
    expect(ordersItsResult("SELECT a FROM t -- order by a")).toBe(false);
  });

  it("sends a rewrite back with why it answered differently", () => {
    expect(refusalOf({ status: "passed", how: "", same_results: true })).toBeNull();
    expect(
      refusalOf({ status: "passed", how: "", same_results: false, results_note: "Row 3 differs." }),
    ).toBe("Row 3 differs.");
    expect(refusalOf({ status: "failed", how: "Refused.", error: "no such column" })).toBe(
      "no such column",
    );
  });
});

describe("replacing a widget's SQL", () => {
  const detail = rd("src/components/queryHistory/QueryDetail.tsx");
  const page = rd("src/routes/_authenticated/bi_.$dashboardId.tsx");
  const widget = rd("src/utils/bi/widgetQuery.server.ts");

  it("is offered only after every row matched", () => {
    expect(detail).toContain(
      'Boolean(onUse) && s.check?.status === "passed" && s.check.same_results === true',
    );
  });

  it("lists the widgets only while drawing the panel (found on 8080: built earlier, the page crashed)", () => {
    // shownTitle reads viewCtx, declared further down the component.
    expect(page).toContain("const perfWidgets = (): PanelWidget[] =>");
    expect(page).toContain("widgets={perfOpen ? perfWidgets() : []}");
    expect(page.indexOf("const perfWidgets = ")).toBeLessThan(page.indexOf("const viewCtx = {"));
  });

  it("offers Undo once the widget has re-run, where the refresh's message cannot cover it (found on 8080)", () => {
    expect(page).toContain("void latestActions.current.refreshAll(f.widgetId).finally(f.then);");
    expect(page).toMatch(
      /now runs the faster query`, \{[\s\S]*?duration: 15_000,[\s\S]*?label: "Undo"/,
    );
  });

  it("saves a version of the dashboard first", () => {
    const adopt = page.slice(page.indexOf("const adoptFasterSql = async"));
    expect(adopt.indexOf("await saveDashboardVersion(live,")).toBeGreaterThan(-1);
    expect(adopt.indexOf("await saveDashboardVersion(live,")).toBeLessThan(
      adopt.indexOf("setWidgetSql(widgetId, sql,"),
    );
  });

  it("asks only of the dashboard's owner, and refuses what it cannot check", () => {
    expect(widget).toMatch(/\.eq\("id", dashboardId\)\s*\.eq\("user_id", userId\)/);
    expect(widget).toContain('w.source?.kind === "semantic"');
    expect(widget).toContain("paramNamesIn(w.sql)");
    expect(widget).toContain("compareResults(mine, theirs,");
  });

  it("runs its checks out of everyone's query history", () => {
    expect(widget).toContain("notInHistory: true");
    expect(widget).toContain("runLocalSqlUnrecorded(userId, sql)");
    const drivers = rd("src/utils/warehouse/drivers.server.ts");
    expect(drivers).toContain(
      'if (!opts.userId || opts.notInHistory || config.provider === "lakehouse") return;',
    );
    const lake = rd("src/utils/lakehouse/core.server.ts");
    expect(lake).toContain("if (!extra?.cached && !opts?.log?.notInHistory) {");
    expect(lake).toMatch(
      /if \(!opts\?\.log\?\.notInHistory\)\s*void supabaseAdmin\s*\.from\("lakehouse_query_history"\)/,
    );
  });
});

describe("the dashboard's own SQL around a widget's", () => {
  // A widget whose own SQL earns no tip must not earn one from what the
  // dashboard wraps around it: aggregation pushed into SQL, a filter, an
  // incremental window, the row cap of a live view.
  const base =
    "SELECT region, order_date, SUM(revenue) AS revenue FROM sales WHERE order_date >= '2026-01-01' GROUP BY region, order_date";
  const columns = ["region", "order_date", "revenue"];
  const wrapped = [
    buildDirectQuerySql({ baseSql: base, columns, rowCap: 100_000, dialect: "duckdb" }),
    buildDirectQuerySql({
      baseSql: base,
      columns,
      rowCap: 5_000,
      filters: [{ column: "region", kind: "select", values: ["EMEA", "APAC"] }],
      dialect: "duckdb",
    }),
    buildDirectQuerySql({
      baseSql: base,
      columns,
      rowCap: 500,
      filters: [{ column: "order_date", kind: "daterange", from: "2026-03-01" }],
      agg: { dims: ["region"], measures: [{ field: "revenue", agg: "sum" }] },
      dialect: "duckdb",
    }),
  ];

  it.each(["browser", "local", "lakehouse", "snowflake", "athena"])(
    "adds no tip on %s",
    (engine) => {
      expect(
        adviseQuery({ sql: base, engine, rowCount: 2_000, durationMs: 900, bytesScanned: null }),
      ).toEqual([]);
      for (const sql of wrapped) {
        expect(
          adviseQuery({ sql, engine, rowCount: 2_000, durationMs: 900, bytesScanned: null }).map(
            (a) => a.id,
          ),
        ).toEqual([]);
      }
    },
  );

  it("still tips the widget's own SELECT *, inside the wrapper or not", () => {
    const star = "SELECT * FROM sales";
    const live = buildDirectQuerySql({
      baseSql: star,
      columns: ["a"],
      rowCap: 5_000,
      dialect: "duckdb",
    });
    const ids = (sql: string) =>
      adviseQuery({
        sql,
        engine: "lakehouse",
        rowCount: 5_000,
        durationMs: 900,
        bytesScanned: null,
      }).map((a) => a.id);
    expect(ids(star)).toContain("select-star");
    expect(ids(live)).toContain("select-star");
  });
});

describe("what the panel says about how a query ran", () => {
  it("names what the dashboard did to the widget's SQL (found on 8080)", async () => {
    const { howItRan } = await import("@/lib/widgetQueryText");
    const own = "SELECT a FROM t WHERE d BETWEEN {{date_from}} AND {{date_to}}";
    expect(howItRan(own, own)).toBeNull();
    expect(howItRan("SELECT a FROM t WHERE d BETWEEN '2026-01-01' AND '2026-12-31'", own)).toBe(
      "the widget's SQL with the dashboard's parameters filled in",
    );
    expect(howItRan("SELECT * FROM (SELECT a FROM t) AS _dq LIMIT 500", "SELECT a FROM t")).toMatch(
      /^the widget's SQL inside the dashboard's aggregation/,
    );
    expect(howItRan("SELECT b FROM t", "SELECT a FROM t")).toMatch(/earlier version/);
  });
});
