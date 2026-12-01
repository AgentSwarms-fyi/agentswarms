// R573: a column the widget's own query averages is not added up.
//
// LEFT OPEN BY R572: the sample dashboards run AVG(infant_mortality_per_1k) AS
// "Infant Mortality", AVG(health_spend_pct_gdp) AS "Health Spend" and
// AVG(pts_per_game) AS "League PPG". No name rule and no value rule can tell
// those from amounts; the query that made them says AVG.
//
// FOUND on 8080 starting this round: the same sample's "Country scorecard ·
// 2022" table selects physicians_per_1k AS [Physicians/1k] and three more
// renamed rates, and its totals row read PHYSICIANS/1K 112.04, INFANT
// MORTALITY/1K 444, SPEND/CAPITA USD 146.7k and LIFE EXPECTANCY 3.5k.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { sanitizePublicTurn, type AnalystTurn } from "@/lib/aiAnalyst";
import { describeResultFacts } from "@/lib/biAgent";
import { isPreAggregated } from "@/lib/biColumnKinds";
import { sanitizePublicWidgets } from "@/lib/biDashboards";
import { computeInsight, measureKindFor, suggestNarratives } from "@/lib/biInsights";
import { buildPivot } from "@/lib/biPivot";
import {
  queryColumnKinds,
  queryNotAdditive,
  queryWhyBlank,
  widgetQueryColumns,
  type QueryColumns,
} from "@/lib/biQueryColumns";

type Row = Record<string, unknown>;

describe("an expectancy", () => {
  it.each(["Life Expectancy", "life_expectancy", "lifeExpectancyYears"])(
    "%s is an average",
    (n) => {
      expect(isPreAggregated(n)).toBe(true);
    },
  );
});

/** The kind the query gives each named column; absent when it says nothing. */
const kinds = (sql: string, columns: string[]) =>
  Object.fromEntries([...queryColumnKinds(sql, columns)].map(([c, q]) => [c, q.kind]));

// ── The Global Health sample, from its CSV ──────────────────────────────

const health: Row[] = (() => {
  const [head, ...lines] = fs
    .readFileSync("src/assets/sample-data/world_health_indicators.csv", "utf8")
    .trim()
    .split(/\r?\n/);
  const cols = head.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(
      cols.map((c, i) => {
        const v = cells[i] ?? "";
        return [c, v === "" ? null : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v];
      }),
    );
  });
})();

/** "Regional gains · 2000 vs 2022", as its query returns it. */
const GAINS_SQL =
  'SELECT region AS "Region", CAST(year AS STRING) AS "Year", ROUND(AVG(life_expectancy),1) AS "Life Expectancy" ' +
  "FROM world_health_indicators WHERE year IN (2000, 2022) GROUP BY region, CAST(year AS STRING) " +
  'ORDER BY "Region"';
const gainsCols = ["Region", "Year", "Life Expectancy"];

/** "Infant mortality by region over time", as its query returns it. */
const MORT_SQL =
  'SELECT CAST(year AS STRING) AS "Year", region AS "Region", ROUND(AVG(infant_mortality_per_1k),1) AS "Infant Mortality" ' +
  "FROM world_health_indicators WHERE year IN (2000,2005,2010,2015,2020,2022) " +
  "GROUP BY CAST(year AS STRING), region";
const MORT_YEARS = [2000, 2005, 2010, 2015, 2020, 2022];
const mort: Row[] = (() => {
  const acc = new Map<string, { sum: number; n: number }>();
  for (const r of health) {
    if (!MORT_YEARS.includes(r.year as number) || typeof r.infant_mortality_per_1k !== "number")
      continue;
    const k = `${r.year}\0${r.region}`;
    const a = acc.get(k) ?? { sum: 0, n: 0 };
    acc.set(k, { sum: a.sum + r.infant_mortality_per_1k, n: a.n + 1 });
  }
  return [...acc].map(([k, a]) => {
    const [Year, Region] = k.split("\0");
    return { Year, Region, "Infant Mortality": Math.round((a.sum / a.n) * 10) / 10 };
  });
})();
const mortCols = ["Year", "Region", "Infant Mortality"];
const mortWidget = { sql: MORT_SQL, columns: mortCols, rows: mort };
const M = "Infant Mortality";
const regionAvg = (region: string) => {
  const v = mort.filter((r) => r.Region === region).map((r) => r[M] as number);
  return v.reduce((a, b) => a + b, 0) / v.length;
};
const mortTotal = mort.reduce((a, r) => a + (r[M] as number), 0);

/** "Country scorecard · 2022": plain columns, four of them renamed rates. */
const SCORECARD_SQL =
  "SELECT country AS [Country], region AS [Region], life_expectancy AS [Life Expectancy], " +
  "health_spend_pct_gdp AS [Spend % GDP], health_spend_per_capita_usd AS [Spend/Capita USD], " +
  "physicians_per_1k AS [Physicians/1k], infant_mortality_per_1k AS [Infant Mortality/1k], " +
  "population_m AS [Population M] FROM world_health_indicators WHERE year = 2022 " +
  "ORDER BY life_expectancy DESC";
const scoreCols = [
  "Country",
  "Region",
  "Life Expectancy",
  "Spend % GDP",
  "Spend/Capita USD",
  "Physicians/1k",
  "Infant Mortality/1k",
  "Population M",
];
const scorecard: Row[] = health
  .filter((r) => r.year === 2022)
  .map((r) => ({
    Country: r.country,
    Region: r.region,
    "Life Expectancy": r.life_expectancy,
    "Spend % GDP": r.health_spend_pct_gdp,
    "Spend/Capita USD": r.health_spend_per_capita_usd,
    "Physicians/1k": r.physicians_per_1k,
    "Infant Mortality/1k": r.infant_mortality_per_1k,
    "Population M": r.population_m,
  }));

const footOf = (columns: string[], rows: Row[], queryColumns?: QueryColumns) => {
  const html = renderToStaticMarkup(
    createElement(WidgetDataTable, { columns, rows, queryColumns }),
  );
  const foot = html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>"));
  const cells = [...foot.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  return (c: string) => cells[columns.indexOf(c)];
};

describe("the samples' rows, recomputed from the CSV", () => {
  it("match the widgets' stored snapshots", () => {
    expect(mort.length).toBe(30);
    const at = (y: string, r: string) => mort.find((x) => x.Year === y && x.Region === r)?.[M];
    expect(at("2000", "Africa")).toBe(67.5);
    expect(at("2022", "Africa")).toBe(40);
    expect(at("2000", "Americas")).toBe(16.1);
    expect(scorecard.length).toBe(45);
  });
});

// ── Reading the query ───────────────────────────────────────────────────

describe("the bundled samples' queries", () => {
  it.each([
    [
      'SELECT COUNT(DISTINCT "Order ID") AS "Orders" FROM saas_sales',
      ["Orders"],
      { Orders: "distinct" },
    ],
    [
      'SELECT Product, ROUND(AVG(Discount)*100,1) AS "Avg Discount %", ROUND(SUM(Profit),0) AS "Profit", ROUND(SUM(Sales),0) AS "Revenue" FROM saas_sales GROUP BY Product',
      ["Product", "Avg Discount %", "Profit", "Revenue"],
      { "Avg Discount %": "average", Profit: "sum", Revenue: "sum" },
    ],
    [
      'SELECT season AS "Season", ROUND(AVG(pts_per_game),1) AS "League PPG", ROUND(MAX(win_pct),1) AS "Best Win %" FROM nba_team_seasons GROUP BY season ORDER BY "Season"',
      ["Season", "League PPG", "Best Win %"],
      { "League PPG": "average", "Best Win %": "max" },
    ],
    [
      "SELECT CAST(FLOOR(season/10)*10 AS STRING) || 's' AS \"Decade\", franchise AS \"Franchise\", ROUND(AVG(win_pct),1) AS \"Win %\" FROM nba_team_seasons WHERE franchise IN ('Lakers','Celtics') GROUP BY CAST(FLOOR(season/10)*10 AS STRING) || 's', franchise",
      ["Decade", "Franchise", "Win %"],
      { "Win %": "average" },
    ],
    [
      'SELECT ROUND(AVG(life_expectancy),1) AS "Avg Life Expectancy" FROM world_health_indicators WHERE year = 2022',
      ["Avg Life Expectancy"],
      { "Avg Life Expectancy": "average" },
    ],
    [
      'SELECT ROUND(AVG(health_spend_pct_gdp),1) AS "Health Spend" FROM world_health_indicators WHERE year = 2021',
      ["Health Spend"],
      { "Health Spend": "average" },
    ],
    [
      'SELECT ROUND(AVG(CASE WHEN year = 2000 THEN infant_mortality_per_1k END) - AVG(CASE WHEN year = 2022 THEN infant_mortality_per_1k END),1) AS "Mortality Decline" FROM world_health_indicators',
      ["Mortality Decline"],
      { "Mortality Decline": "average" },
    ],
    [GAINS_SQL, gainsCols, { "Life Expectancy": "average" }],
    [
      'SELECT CAST(year AS STRING) AS "Year", region AS "Region", ROUND(AVG(infant_mortality_per_1k),1) AS "Infant Mortality" FROM world_health_indicators WHERE year IN (2000,2005,2010,2015,2020,2022) GROUP BY CAST(year AS STRING), region',
      ["Year", "Region", "Infant Mortality"],
      { "Infant Mortality": "average" },
    ],
    [
      'SELECT Carrier || \' · \' || Mode AS "Service", ROUND(AVG("Freight Cost"),0) AS "Avg Freight", ROUND(AVG("Transit Days"),1) AS "Avg Transit", COUNT(*) AS "Shipments" FROM supply_shipments GROUP BY Carrier, Mode ORDER BY Carrier',
      ["Service", "Avg Freight", "Avg Transit", "Shipments"],
      { "Avg Freight": "average", "Avg Transit": "average", Shipments: "sum" },
    ],
    [
      'SELECT ROUND(AVG("Tenure Months")/12.0,1) AS "Avg Tenure Years" FROM hr_roster WHERE Status = \'Active\'',
      ["Avg Tenure Years"],
      { "Avg Tenure Years": "average" },
    ],
    [
      "SELECT Department, Level, ROUND(AVG(Engagement),1) AS \"Engagement\" FROM hr_roster WHERE Status = 'Active' GROUP BY Department, Level ORDER BY Department, Level",
      ["Department", "Level", "Engagement"],
      { Engagement: "average" },
    ],
    [
      'SELECT Level, ROUND(AVG("Salary USD"),0) AS "Avg Salary", ROUND(AVG(Performance),2) AS "Avg Performance", COUNT(*) AS "People" FROM hr_roster WHERE Status = \'Active\' GROUP BY Level ORDER BY Level',
      ["Level", "Avg Salary", "Avg Performance", "People"],
      { "Avg Salary": "average", "Avg Performance": "average", People: "sum" },
    ],
  ])("%s", (sql, columns, expected) => {
    expect(kinds(sql, columns)).toEqual(expected);
  });

  it("read the older bracket quoting the same way", () => {
    expect(
      kinds(
        "SELECT region AS [Region], ROUND(AVG(life_expectancy),1) AS [Life Expectancy] FROM w GROUP BY region",
        ["Region", "Life Expectancy"],
      ),
    ).toEqual({ "Life Expectancy": "average" });
  });
});

describe("what an expression is", () => {
  const one = (expr: string, from = "FROM t") => kinds(`SELECT ${expr} AS v ${from}`, ["v"]).v;

  it.each([
    ["SUM(x)", "sum"],
    ["COUNT(*)", "sum"],
    ["ROUND(SUM(sales) / 1000, 1)", "sum"],
    ["SUM(a) - SUM(b)", "sum"],
    ["COUNT(*) FILTER (WHERE status = 'won')", "sum"],
    ["AVG(x)", "average"],
    ["avg(x)", "average"],
    ["MEDIAN(x)", "average"],
    ["STDDEV_SAMP(x)", "average"],
    ["PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY x)", "average"],
    ["AVG(x) FILTER (WHERE y > 0)", "average"],
    ["COUNT(DISTINCT customer_id)", "distinct"],
    ["APPROX_COUNT_DISTINCT(customer_id)", "distinct"],
    ["SUM(DISTINCT x)", "distinct"],
    ["MIN(price)", "min"],
    ["MAX(price)", "max"],
    ["MAX(price) - MIN(price)", "average"],
    ["SUM(profit) / NULLIF(SUM(sales), 0)", "ratio"],
    ["SUM(profit) * 1.0 / SUM(sales)", "ratio"],
    ["COUNT(*) * 100.0 / (SELECT COUNT(*) FROM t)", "ratio"],
    ["SUM(x) / COUNT(*)", "ratio"],
  ])("%s is %s", (expr, kind) => {
    expect(one(expr)).toBe(kind);
  });

  it.each([
    ["x", "a plain column"],
    ["amount / fx_rate", "a column divided by a column, row by row"],
    ["SUM(x) OVER (ORDER BY month)", "a running total"],
    ["AVG(x) OVER (PARTITION BY region)", "a window average"],
    ["ROW_NUMBER() OVER (ORDER BY x)", "a rank"],
    ["AVG(x) - AVG(x) OVER ()", "a distance from the overall average"],
    ["CAST(year AS STRING)", "a cast"],
    ["'AVG(x)'", "a string"],
  ])("%s is left to the other rules (%s)", (expr) => {
    expect(one(expr)).toBeUndefined();
  });

  it("names the function", () => {
    expect(queryColumnKinds('SELECT MEDIAN(x) AS "m" FROM t', ["m"]).get("m")).toEqual({
      kind: "average",
      fn: "MEDIAN",
    });
    expect(queryColumnKinds("SELECT COUNT(DISTINCT c) AS n FROM t", ["n"]).get("n")).toEqual({
      kind: "distinct",
      fn: "COUNT(DISTINCT)",
    });
    expect(queryColumnKinds("SELECT MAX(x) - MIN(x) AS r FROM t", ["r"]).get("r")).toEqual({
      kind: "average",
      fn: "MAX and MIN",
    });
  });
});

describe("which column is which", () => {
  it("matches names whatever the case or the quoting", () => {
    expect(kinds("SELECT AVG(x) AS LifeExp FROM t", ["lifeexp"])).toEqual({ lifeexp: "average" });
    expect(kinds("SELECT AVG(x) AS `Life Exp` FROM t", ["Life Exp"])).toEqual({
      "Life Exp": "average",
    });
    expect(kinds('SELECT AVG(x) AS "say ""hi""" FROM t', ['say "hi"'])).toEqual({
      'say "hi"': "average",
    });
  });

  it("reads an alias without AS", () => {
    expect(
      kinds('SELECT region, AVG(x) "Life", COUNT(*) n FROM t GROUP BY region', [
        "region",
        "Life",
        "n",
      ]),
    ).toEqual({
      Life: "average",
      n: "sum",
    });
  });

  it("matches an unnamed expression by its position", () => {
    expect(kinds("SELECT region, AVG(x) FROM t GROUP BY region", ["region", "avg(x)"])).toEqual({
      "avg(x)": "average",
    });
  });

  it("does not guess a position when the counts differ", () => {
    expect(kinds("SELECT region, AVG(x) FROM t GROUP BY region", ["avg(x)"])).toEqual({});
  });

  it("does not move a named column to another name by its position", () => {
    expect(kinds("SELECT AVG(x) AS m, SUM(y) AS s FROM t", ["s2", "m2"])).toEqual({});
  });

  it("reads an alias after AS even when it is a date word", () => {
    expect(kinds("SELECT AVG(x) AS day, SUM(y) AS total FROM t", ["total", "day"])).toEqual({
      total: "sum",
      day: "average",
    });
  });

  it("does not take the END of a CASE for an alias", () => {
    const sql = "SELECT g, CASE WHEN g = 'a' THEN AVG(x) ELSE 0 END FROM t GROUP BY g";
    expect(kinds(sql, ["g", "case_result"])).toEqual({ case_result: "average" });
  });

  it("does not read a FILTER's condition as part of the value", () => {
    const sql =
      "WITH c AS (SELECT g, AVG(v) AS a FROM t GROUP BY g) " +
      "SELECT COUNT(*) FILTER (WHERE a > 5) AS n FROM c";
    expect(kinds(sql, ["n"])).toEqual({ n: "sum" });
  });

  it("reads past comments and string literals", () => {
    const sql =
      "-- AVG(x) AS total\nSELECT /* , SUM(y) AS v */ region, SUM(sales) AS total, 'a, AVG(b) AS c' AS note FROM t GROUP BY region";
    expect(kinds(sql, ["region", "total", "note"])).toEqual({ total: "sum" });
  });

  it("follows a column through a CTE", () => {
    const sql =
      "WITH by_region AS (SELECT region, AVG(life_expectancy) AS le, COUNT(*) AS n FROM w GROUP BY region) " +
      'SELECT region, ROUND(le, 1) AS "Life expectancy", n FROM by_region ORDER BY 2 DESC';
    expect(kinds(sql, ["region", "Life expectancy", "n"])).toEqual({
      "Life expectancy": "average",
      n: "sum",
    });
  });

  it("follows a star, a qualified name and a renamed CTE", () => {
    const cte = "WITH b(r, v) AS (SELECT region, AVG(x) FROM w GROUP BY region) ";
    expect(kinds(`${cte}SELECT * FROM b`, ["r", "v"])).toEqual({ v: "average" });
    expect(kinds(`${cte}SELECT q.v AS shown FROM b AS q`, ["shown"])).toEqual({ shown: "average" });
    expect(kinds(`${cte}SELECT q.* FROM b q`, ["r", "v"])).toEqual({ v: "average" });
  });

  it("follows a subquery in FROM and a joined CTE", () => {
    expect(
      kinds("SELECT region, v FROM (SELECT region, AVG(x) AS v FROM w GROUP BY region) s", [
        "region",
        "v",
      ]),
    ).toEqual({ v: "average" });
    const joined =
      "WITH a AS (SELECT id, AVG(score) AS m FROM t GROUP BY id) " +
      "SELECT o.id, a.m, o.amount FROM orders o LEFT JOIN a ON a.id = o.id";
    expect(kinds(joined, ["id", "m", "amount"])).toEqual({ m: "average" });
  });

  it("reads a ratio of a CTE's sums, and leaves a sum of averages a sum", () => {
    const cte =
      "WITH s AS (SELECT region, SUM(p) AS profit, SUM(r) AS revenue FROM t GROUP BY region) ";
    expect(
      kinds(`${cte}SELECT region, profit / revenue AS margin FROM s`, ["region", "margin"]),
    ).toEqual({
      margin: "ratio",
    });
    expect(
      kinds("SELECT SUM(v) AS s FROM (SELECT AVG(x) AS v FROM t GROUP BY g) q", ["s"]),
    ).toEqual({ s: "sum" });
  });

  it("takes the averages of a UNION, its last statement, TOP and DuckDB's FROM first", () => {
    expect(
      kinds(
        "SELECT region, COUNT(*) AS v FROM t GROUP BY region UNION ALL SELECT 'All', AVG(x) FROM t",
        ["region", "v"],
      ),
    ).toEqual({ v: "average" });
    expect(kinds("SET threads = 4; SELECT AVG(y) AS a FROM t;", ["a"])).toEqual({ a: "average" });
    expect(
      kinds("SELECT TOP 10 region, AVG(x) AS v FROM t GROUP BY region", ["region", "v"]),
    ).toEqual({
      v: "average",
    });
    expect(kinds("FROM t SELECT region, AVG(x) AS v GROUP BY region", ["region", "v"])).toEqual({
      v: "average",
    });
  });

  it("says nothing about SQL it cannot read", () => {
    for (const sql of [
      null,
      undefined,
      "",
      "not sql at all",
      "SELECT ((( AVG(x",
      "VALUES (1, 2)",
    ]) {
      expect(() => queryColumnKinds(sql, ["a", "b"])).not.toThrow();
    }
    expect(kinds("not sql at all", ["a"])).toEqual({});
    expect(queryColumnKinds("SELECT AVG(x) AS a FROM t", []).size).toBe(0);
  });

  it("lists only what does not add up", () => {
    expect([
      ...queryNotAdditive("SELECT SUM(a) AS s, AVG(b) AS m FROM t", ["s", "m"]).keys(),
    ]).toEqual(["m"]);
  });
});

// ── Where it applies ────────────────────────────────────────────────────

describe("a table's totals row", () => {
  it("leaves the sample's infant mortality blank, as its query averages it", () => {
    expect(footOf(mortCols, mort)(M)).not.toBe("");
    expect(footOf(mortCols, mort, widgetQueryColumns(mortWidget))(M)).toBe("");
  });

  it("still totals what the query sums", () => {
    const rows = [
      { Service: "A", "Avg Freight": 120, Shipments: 40 },
      { Service: "B", "Avg Freight": 300, Shipments: 10 },
    ];
    const cols = ["Service", "Avg Freight", "Shipments"];
    const q = queryNotAdditive(
      'SELECT s AS "Service", AVG(f) AS "Freight", COUNT(*) AS "Shipments" FROM t GROUP BY s',
      cols,
    );
    const foot = footOf(cols, rows, q);
    expect(foot("Shipments")).toBe("50");
  });
});

describe("a renamed column", () => {
  const q = widgetQueryColumns({ sql: SCORECARD_SQL, columns: scoreCols, rows: scorecard });

  it("keeps what the column it came from was named", () => {
    expect(q.get("Physicians/1k")).toEqual({ kind: "average", from: "physicians_per_1k" });
    expect(q.get("Spend/Capita USD")).toEqual({
      kind: "average",
      from: "health_spend_per_capita_usd",
    });
    expect(q.get("Infant Mortality/1k")?.from).toBe("infant_mortality_per_1k");
    expect(q.get("Life Expectancy")?.from).toBe("life_expectancy");
    expect(q.has("Population M")).toBe(false);
    expect(q.has("Country")).toBe(false);
  });

  it("leaves the scorecard's rates blank and totals its population", () => {
    const blind = footOf(scoreCols, scorecard);
    expect(blind("Physicians/1k")).toBe("112.04");
    const foot = footOf(scoreCols, scorecard, q);
    for (const c of scoreCols.slice(2, 7)) expect(foot(c)).toBe("");
    expect(foot("Population M")).toBe("5.7k");
  });

  it("reads through ROUND and CAST, and not through other functions", () => {
    const sql =
      "SELECT ROUND(physicians_per_1k, 2) AS a, CAST(avg_price AS DOUBLE) AS b, UPPER(score_label) AS c, amount AS d FROM t";
    expect(kinds(sql, ["a", "b", "c", "d"])).toEqual({ a: "average", b: "average" });
  });

  it("explains itself", () => {
    expect(queryWhyBlank("Physicians/1k", q.get("Physicians/1k")!)).toBe(
      "Not totalled: Physicians/1k is physicians_per_1k in the query, an average or a rate, which does not add up across rows",
    );
  });
});

describe("a matrix", () => {
  const pv = buildPivot(mort, {
    rowField: "Region",
    colField: "Year",
    valueField: M,
    queryColumns: widgetQueryColumns(mortWidget),
  });

  it("shows each cell and totals no region, year or grand total", () => {
    expect(pv.cell("Africa", "2022", M)).toBe(40);
    expect(pv.rowTotal("Africa", M)).toBeNull();
    expect(pv.colTotal("2022", M)).toBeNull();
    expect(pv.grand(M)).toBeNull();
  });

  it("says the query averages it", () => {
    expect(pv.whyBlank(M)).toBe(
      "Not totalled: the query computes Infant Mortality with AVG, which does not add up across rows",
    );
  });

  it("would have added six years of averages together without the query", () => {
    const blind = buildPivot(mort, { rowField: "Region", colField: "Year", valueField: M });
    expect(blind.rowTotal("Africa", M)).toBeCloseTo(291.4, 5);
  });

  it("totals a MAX as the highest and a MIN as the lowest", () => {
    const rows = [
      { Decade: "1990s", Team: "Bulls", Best: 87.8, Low: 20 },
      { Decade: "1990s", Team: "Jazz", Best: 78.0, Low: 30 },
      { Decade: "2000s", Team: "Bulls", Best: 50.0, Low: 18 },
    ];
    const q = queryNotAdditive(
      "SELECT decade AS Decade, team AS Team, MAX(w) AS Best, MIN(w) AS Low FROM t GROUP BY 1, 2",
      ["Decade", "Team", "Best", "Low"],
    );
    const m = buildPivot(rows, {
      rowField: "Team",
      colField: "Decade",
      valueField: "Best",
      extraMeasures: ["Low"],
      queryColumns: q,
    });
    expect(m.rowTotal("Bulls", "Best")).toBe(87.8);
    expect(m.grand("Low")).toBe(18);
  });

  it("explains a distinct count and a ratio in their own words", () => {
    expect(queryWhyBlank("Customers", { kind: "distinct", fn: "COUNT(DISTINCT)" })).toBe(
      "Not totalled: the query computes Customers by counting distinct values, and one value can count in several rows",
    );
    expect(queryWhyBlank("Margin", { kind: "ratio" })).toBe(
      "Not totalled: the query computes Margin as a ratio, which does not add up across rows",
    );
  });
});

describe("a ranked narrative", () => {
  const spec = { kind: "top" as const, valueField: M, categoryField: "Region", topN: 2 };
  const f = { value: (n: number) => n.toFixed(1), queryColumns: widgetQueryColumns(mortWidget) };
  const top = [...new Set(mort.map((r) => r.Region as string))]
    .map((g) => ({ g, v: regionAvg(g) }))
    .sort((a, b) => b.v - a.v);

  it("ranks regions by their average over six years, with no share of a total", () => {
    expect(measureKindFor(spec, f, mort)).toBe("average");
    const r = computeInsight(spec, mort, f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const items = (r.items ?? []).map((p) => p.map((x) => x.text).join(""));
    expect(items).toEqual(top.slice(0, 2).map((t) => `${t.g} ${t.v.toFixed(1)}`));
  });

  it("lets the author's choice win, and adds up without the query", () => {
    expect(measureKindFor({ ...spec, measureIs: "sum" }, f, mort)).toBe("sum");
    expect(measureKindFor(spec, { value: f.value }, mort)).toBe("sum");
  });

  it("is suggested the same way in the builder", () => {
    const list = suggestNarratives(
      ["Region", "Year", M],
      mort,
      (n) => n.toFixed(1),
      {},
      10,
      { category: "Region" },
      f.queryColumns,
    );
    const ranked = list.find((s) => s.spec.kind === "top");
    expect(ranked?.text).toContain(`${top[0].g} ${top[0].v.toFixed(1)}`);
    expect(ranked?.text).not.toMatch(/%\)/);
  });
});

describe("the AI's facts", () => {
  const result = {
    columns: mortCols,
    rows: mort,
    row_count: mort.length,
    total_matched: mort.length,
    capped: false,
    duration_ms: 1,
  };
  const line = (facts: string, c = M) => facts.split("\n").find((l) => l.startsWith(`${c}:`)) ?? "";

  it("give the average and say the query computes it with AVG", () => {
    const l = line(describeResultFacts(result, MORT_SQL));
    expect(l).toContain(
      "(sum omitted — the query computes it with AVG; adding it up across rows is not meaningful)",
    );
    expect(l).not.toContain("total=");
  });

  it("offered a total of thirty regional averages without the query", () => {
    expect(line(describeResultFacts(result))).toContain(`total=${mortTotal.toFixed(2)}`);
  });

  it("name the column a renamed rate came from", () => {
    const facts = describeResultFacts(
      {
        columns: scoreCols,
        rows: scorecard,
        row_count: 45,
        total_matched: 45,
        capped: false,
        duration_ms: 1,
      },
      SCORECARD_SQL,
    );
    expect(line(facts, "Physicians/1k")).toContain(
      "(sum omitted — the query selects it from physicians_per_1k, an average or a rate;",
    );
    expect(line(facts, "Population M")).toContain("total=");
  });
});

describe("a shared dashboard and an embedded analysis", () => {
  it("carry what the query says, never the query", () => {
    const [w] = sanitizePublicWidgets([{ id: "w", kind: "chart", title: "M", ...mortWidget }]);
    expect(w.sql).toBeUndefined();
    expect(w.query_columns).toEqual({ [M]: { kind: "average", fn: "AVG" } });
    expect(footOf(mortCols, mort, widgetQueryColumns(w))(M)).toBe("");
  });

  it("carry a renamed column's source name", () => {
    const [w] = sanitizePublicWidgets([
      { id: "s", kind: "chart", title: "S", sql: SCORECARD_SQL, columns: scoreCols, rows: [] },
    ]);
    expect(widgetQueryColumns(w).get("Physicians/1k")).toEqual({
      kind: "average",
      from: "physicians_per_1k",
    });
  });

  it("add nothing for a query that only sums", () => {
    const [w] = sanitizePublicWidgets([
      {
        id: "w",
        kind: "chart",
        title: "T",
        sql: "SELECT SUM(x) AS s FROM t",
        columns: ["s"],
        rows: [],
      },
    ]);
    expect(w.query_columns).toBeUndefined();
  });

  it("keep a step's reading in an analysis embed", () => {
    const turn = {
      steps: [{ goal: "g", sql: MORT_SQL, columns: mortCols, rows: mort.slice(0, 2) }],
    } as unknown as AnalystTurn;
    const [step] = sanitizePublicTurn(turn).steps;
    expect(step.sql).toBeUndefined();
    expect(widgetQueryColumns(step).get(M)).toEqual({ kind: "average", fn: "AVG" });
  });

  it("ignore a payload's reading that is not one", () => {
    const q = widgetQueryColumns({
      columns: ["a", "b", "c"],
      query_columns: { a: { kind: "average", fn: "AVG" }, b: { kind: "everything" }, c: "AVG" },
    });
    expect([...q.keys()]).toEqual(["a"]);
  });
});
