// R574: charts and period narratives combine a measure's rows as the measure
// says, not by adding them up.
//
// LEFT OPEN BY R573: tables, pivots and ranked narratives read the widget's
// own query, but a chart still SUMMED every row that shared a bar or a slice,
// and a period narrative summed every row of a period. On the Global Health
// sample, "Infant Mortality" (AVG per region and year) charted by region added
// six years of averages per region; its "change" narrative compared five
// regions' averages added up. On the People sample, headcount by department
// added eighteen months of the same people.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  aggregateByField,
  combinedNoteOf,
  measureSeries,
  pivotSeries,
} from "@/components/bi/biChartData";
import { calendarCells, smallMultipleGroups } from "@/components/bi/biDrawHelpers";
import { kpiFigures, type KpiSpec } from "@/components/bi/biKpiFigures";
import type { ChartSpec } from "@/lib/biAgent";
import { aggregationPlan, renderAggregateClauses } from "@/lib/biAggregate";
import {
  ADD_UP,
  Combined,
  PERIOD_AT,
  combineOf,
  combinedNote,
  measureCombiner,
} from "@/lib/biCombine";
import { formatCompact, insightBullets, kpiFromWidget } from "@/lib/biDeck";
import type { BiWidget } from "@/lib/biDashboards";
import { aggregateCappedWidget } from "@/lib/biGeneratedTotals";
import { computeInsight, measureKindFor, periodCombineFor } from "@/lib/biInsights";
import { kpiHeadlineValue, periodSeries } from "@/lib/biPeriods";
import { queryNotAdditive, widgetQueryColumns } from "@/lib/biQueryColumns";

type Row = Record<string, unknown>;

/** A sample CSV as the engine returns it: numbers as numbers, blanks as null. */
const readCsv = (file: string): Row[] => {
  const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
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
};

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

// ── The Global Health sample ────────────────────────────────────────────

const health = readCsv("src/assets/sample-data/world_health_indicators.csv");

/** "Infant mortality by region over time", as its query returns it. */
const MORT_SQL =
  'SELECT CAST(year AS STRING) AS "Year", region AS "Region", ROUND(AVG(infant_mortality_per_1k),1) AS "Infant Mortality" ' +
  "FROM world_health_indicators WHERE year IN (2000,2005,2010,2015,2020,2022) " +
  "GROUP BY CAST(year AS STRING), region";
const MORT_YEARS = [2000, 2005, 2010, 2015, 2020, 2022];
const M = "Infant Mortality";
const mort: Row[] = (() => {
  const acc = new Map<string, number[]>();
  for (const r of health) {
    if (!MORT_YEARS.includes(r.year as number) || typeof r.infant_mortality_per_1k !== "number")
      continue;
    const k = `${r.year}\0${r.region}`;
    acc.set(k, [...(acc.get(k) ?? []), r.infant_mortality_per_1k]);
  }
  return [...acc].map(([k, v]) => {
    const [Year, Region] = k.split("\0");
    return { Year, Region, [M]: Math.round(mean(v) * 10) / 10 };
  });
})();
const mortCols = ["Year", "Region", M];
/** The same query over every year, 2000 to 2022. */
const mortAll: Row[] = (() => {
  const acc = new Map<string, number[]>();
  for (const r of health) {
    if (typeof r.infant_mortality_per_1k !== "number") continue;
    const k = `${r.year}\0${r.region}`;
    acc.set(k, [...(acc.get(k) ?? []), r.infant_mortality_per_1k]);
  }
  return [...acc].map(([k, v]) => {
    const [Year, Region] = k.split("\0");
    return { Year, Region, [M]: Math.round(mean(v) * 10) / 10 };
  });
})();
const mortQuery = queryNotAdditive(MORT_SQL, mortCols);
const mortOf = (pick: (r: Row) => boolean) => mort.filter(pick).map((r) => r[M] as number);
const regions = [...new Set(mort.map((r) => r.Region as string))];

describe("the Global Health fixture", () => {
  it("is five regions over six years, as the widget's query returns it", () => {
    expect(mort).toHaveLength(30);
    expect(regions.sort()).toEqual(["Africa", "Americas", "Asia-Pacific", "Europe", "Middle East"]);
    expect(mort.find((r) => r.Region === "Africa" && r.Year === "2000")?.[M]).toBe(67.5);
  });
});

// ── The People sample's monthly rollup ──────────────────────────────────

const hr = readCsv("src/assets/sample-data/hr_dept_monthly.csv");
const latestMonth = "2026-06";
const hrOf = (pick: (r: Row) => boolean, field: string) =>
  hr.filter(pick).map((r) => r[field] as number);

describe("the People fixture", () => {
  it("is six departments over eighteen months, 344 people in June 2026", () => {
    expect(hr).toHaveLength(108);
    expect(sum(hrOf((r) => r.Month === latestMonth, "Headcount"))).toBe(344);
    // Added over eighteen months, Engineering alone was 2,371 "people".
    expect(sum(hrOf((r) => r.Department === "Engineering", "Headcount"))).toBe(2371);
    expect(sum(hrOf(() => true, "Hires"))).toBe(102);
  });
});

// ── What a column is ────────────────────────────────────────────────────

describe("combineOf", () => {
  it("averages what the query averages, whatever it is called", () => {
    expect(combineOf(M, mort, { queryColumns: mortQuery })).toBe("mean");
    // Without the query nothing says so: the name and the values read as amounts.
    expect(combineOf(M, mort)).toBe("sum");
  });

  it("keeps the lowest of a MIN and the highest of a MAX", () => {
    const sql =
      'SELECT region, MIN(life_expectancy) AS "Lowest", MAX(life_expectancy) AS "Highest", ' +
      'COUNT(DISTINCT country) AS "Countries", SUM(population_m) AS "People" FROM t GROUP BY region';
    const q = queryNotAdditive(sql, ["region", "Lowest", "Highest", "Countries", "People"]);
    expect(combineOf("Lowest", [], { queryColumns: q })).toBe("min");
    expect(combineOf("Highest", [], { queryColumns: q })).toBe("max");
    expect(combineOf("Countries", [], { queryColumns: q })).toBe("mean");
    expect(combineOf("People", [], { queryColumns: q })).toBe("sum");
  });

  it("reads the People rollup: a level, two flows and a rate", () => {
    expect(combineOf("Headcount", hr)).toBe("latest");
    expect(combineOf("Hires", hr)).toBe("sum");
    expect(combineOf("Exits", hr)).toBe("sum");
    expect(combineOf("Attrition Pct", hr)).toBe("mean");
  });

  it("reads the raw health table by its names", () => {
    expect(combineOf("life_expectancy", health)).toBe("mean");
    expect(combineOf("physicians_per_1k", health)).toBe("mean");
    expect(combineOf("health_spend_pct_gdp", health)).toBe("mean");
    // A country's population in each of 23 years is a level, not 23 amounts.
    expect(combineOf("population_m", health)).toBe("latest");
    expect(measureCombiner(health).period()).toBe("year");
  });

  it("takes a running total's latest value, and a percent format as a rate", () => {
    expect(combineOf("Cumulative Revenue", [])).toBe("latest");
    expect(combineOf("revenue_ytd", [])).toBe("latest");
    expect(combineOf("Conversions", [], { percent: true })).toBe("mean");
    expect(combineOf("Conversions", [])).toBe("sum");
  });

  it("reads a rate and a rating from their values as well as their names", () => {
    const rows = [
      { team: "A", discount: 0.1, engagement: 7.2 },
      { team: "A", discount: 0.3, engagement: 8.1 },
    ];
    expect(combineOf("discount", rows)).toBe("mean");
    expect(combineOf("engagement", rows)).toBe("mean");
  });

  it("agrees with the ranked narratives' reading of the same column", () => {
    const f = { value: String, queryColumns: mortQuery };
    expect(measureKindFor({ kind: "top", valueField: M }, f, mort)).toBe("average");
    expect(measureKindFor({ kind: "top", valueField: "Headcount" }, { value: String }, hr)).toBe(
      "running",
    );
    expect(measureKindFor({ kind: "top", valueField: "Hires" }, { value: String }, hr)).toBe("sum");
    // With no rows the value rules have nothing to read, as before.
    expect(measureKindFor({ kind: "top", valueField: "Headcount" }, { value: String })).toBe("sum");
  });
});

describe("measureCombiner", () => {
  it("reads each measure once and finds the column that dates the rows", () => {
    const c = measureCombiner(hr);
    expect(c.how("Headcount")).toBe("latest");
    expect(c.how("Hires")).toBe("sum");
    expect(c.period()).toBe("Month");
  });

  it("has no period when the dates do not sort", () => {
    const rows = [
      { month: "Jan", dept: "A", headcount: 10 },
      { month: "Feb", dept: "A", headcount: 12 },
    ];
    expect(measureCombiner(rows).period()).toBeNull();
  });

  it("adds everything up as ADD_UP", () => {
    expect(ADD_UP.how("Infant Mortality")).toBe("sum");
    expect(ADD_UP.period()).toBeNull();
  });
});

// ── The arithmetic ──────────────────────────────────────────────────────

describe("Combined", () => {
  const of = (how: Parameters<typeof combinedNote>[0], values: number[], dated = false) => {
    const c = new Combined(how, dated);
    for (const v of values) c.add(v);
    return c;
  };

  it("sums, averages, and keeps the lowest and highest", () => {
    expect(of("sum", [3, 4, 5]).value).toBe(12);
    expect(of("mean", [3, 4, 5]).value).toBe(4);
    expect(of("min", [4, 3, 5]).value).toBe(3);
    expect(of("max", [4, 5, 3]).value).toBe(5);
    expect(of("mean", []).value).toBeNull();
  });

  it("takes the last row for a latest value with no dates", () => {
    expect(of("latest", [10, 12, 11]).value).toBe(11);
  });

  it("adds up the rows at the latest date, and leaves undated rows out", () => {
    const c = new Combined("latest", true);
    c.add(100, "2026-05");
    c.add(30, "2026-06");
    c.add(5, null);
    c.add(40, "2026-06");
    c.add(90, "2026-04");
    expect(c.value).toBe(70);
    expect(c.n).toBe(2);
    expect(c.atRaw).toBe("2026-06");
    expect(c.spanned).toBe(true);
  });

  it("has spanned no dates when every row is at one", () => {
    const c = new Combined("latest", true);
    c.add(30, "2026-06");
    c.add(40, "2026-06");
    expect(c.value).toBe(70);
    expect(c.spanned).toBe(false);
  });

  it("says how in a tooltip, and nothing for a sum or a single row", () => {
    expect(combinedNote("mean", 6)).toBe("average of 6");
    expect(combinedNote("min", 3)).toBe("lowest of 3");
    expect(combinedNote("max", 3)).toBe("highest of 3");
    expect(combinedNote("latest", 1, "2026-06")).toBe("latest, 2026-06");
    expect(combinedNote("latest", 1, new Date("2026-06-01T00:00:00Z"))).toBe("latest, 2026-06-01");
    expect(combinedNote("latest", 1)).toBe("");
    expect(combinedNote("mean", 1)).toBe("");
    expect(combinedNote("sum", 6)).toBe("");
  });
});

// ── Charts ──────────────────────────────────────────────────────────────

describe("a chart of infant mortality by region", () => {
  const combiner = measureCombiner(mort, { queryColumns: mortQuery });
  const bars = aggregateByField(mort, "Region", [M], combiner);
  const bar = (region: string) => bars.find((r) => r.Region === region)!;

  it("draws each region's average over the six years", () => {
    expect(bars).toHaveLength(5);
    for (const region of regions) {
      expect(bar(region)[M]).toBeCloseTo(mean(mortOf((r) => r.Region === region)), 9);
    }
  });

  it("not the six years' averages added up, as it did", () => {
    const old = aggregateByField(mort, "Region", [M]);
    const africa = mortOf((r) => r.Region === "Africa");
    expect(old.find((r) => r.Region === "Africa")![M]).toBeCloseTo(sum(africa), 9);
    expect(bar("Africa")[M]).toBeCloseTo(sum(africa) / 6, 9);
  });

  it("says so in its tooltip", () => {
    expect(combinedNoteOf(bar("Africa"), M)).toBe("average of 6");
    // A pie's tooltip item carries the row one level down.
    expect(combinedNoteOf({ payload: bar("Africa") }, M)).toBe("average of 6");
  });

  it("is unchanged where each region is one row", () => {
    const y2022 = mort.filter((r) => r.Year === "2022");
    const one = aggregateByField(y2022, "Region", [M], combiner);
    expect(one.map((r) => r[M])).toEqual(y2022.map((r) => r[M]));
    expect(one.some((r) => combinedNoteOf(r, M))).toBe(false);
  });

  it("by year draws the average across the regions", () => {
    const years = aggregateByField(mort, "Year", [M], combiner);
    const y2000 = years.find((r) => r.Year === "2000")!;
    expect(y2000[M]).toBeCloseTo(mean(mortOf((r) => r.Year === "2000")), 9);
    expect(combinedNoteOf(y2000, M)).toBe("average of 5");
  });
});

describe("a chart of the raw health table by region and year", () => {
  // infant_mortality_per_1k is a rate by name: a country's, not an amount.
  const combiner = measureCombiner(health);
  const y = "infant_mortality_per_1k";
  const cells = pivotSeries(health, "region", y, "year", 30, combiner).data;
  const africa = cells.find((r) => r.region === "Africa")!;

  it("averages the countries in each region and year", () => {
    const countries = health
      .filter((r) => r.region === "Africa" && r.year === 2000 && typeof r[y] === "number")
      .map((r) => r[y] as number);
    expect(countries).toHaveLength(5);
    expect(africa["2000"]).toBeCloseTo(67.5, 9);
    expect(combinedNoteOf(africa, "2000")).toBe("average of 5");
    // It added them: 337.5 deaths per 1,000 births.
    const old = pivotSeries(health, "region", y, "year", 30).data;
    expect(old.find((r) => r.region === "Africa")!["2000"]).toBeCloseTo(337.5, 9);
  });

  it("leaves a cell with no value as a gap, not a zero to average in", () => {
    const rows = [
      { r: "A", s: "x", rate_pct: 0.2 },
      { r: "A", s: "y", rate_pct: null },
      { r: "B", s: "y", rate_pct: 0.4 },
    ];
    const p = pivotSeries(rows, "r", "rate_pct", "s", undefined, measureCombiner(rows));
    expect(p.series).toEqual(["x", "y"]);
    expect(p.data[0]).toEqual({ r: "A", x: 0.2 });
    // Added up, a missing value is a zero, as before.
    expect(pivotSeries(rows, "r", "rate_pct", "s").data[0]).toEqual({ r: "A", x: 0.2, y: 0 });
  });
});

describe("a chart of the People rollup by department", () => {
  const combiner = measureCombiner(hr);
  const bars = aggregateByField(
    hr,
    "Department",
    ["Headcount", "Hires", "Attrition Pct"],
    combiner,
  );
  const bar = (d: string) => bars.find((r) => r.Department === d)!;

  it("draws each department's latest headcount, and adds its hires", () => {
    expect(bar("Engineering").Headcount).toBe(135);
    expect(sum(bars.map((r) => r.Headcount as number))).toBe(344);
    expect(bar("Engineering").Hires).toBe(31);
    expect(sum(bars.map((r) => r.Hires as number))).toBe(102);
    expect(combinedNoteOf(bar("Engineering"), "Headcount")).toBe("latest, 2026-06");
    expect(combinedNoteOf(bar("Engineering"), "Hires")).toBe("");
  });

  it("averages its attrition rate over the months", () => {
    expect(bar("Marketing")["Attrition Pct"]).toBeCloseTo(
      mean(hrOf((r) => r.Department === "Marketing", "Attrition Pct")),
      9,
    );
  });

  it("by month adds the departments up: one month's headcounts make the company's", () => {
    const months = aggregateByField(hr, "Month", ["Headcount"], combiner);
    expect(months).toHaveLength(18);
    expect(months.at(-1)!.Headcount).toBe(344);
    // All six at one date: nothing left out, so nothing to say.
    expect(combinedNoteOf(months.at(-1), "Headcount")).toBe("");
  });

  it("by quarter takes the quarter's last month, from the date the axis relabelled", () => {
    // What BiChartRender does before it relabels a date axis (R574).
    const relabelled = hr.map((r) => ({
      ...r,
      [PERIOD_AT]: r.Month,
      Month: `${String(r.Month).slice(0, 4)}-Q${Math.ceil(Number(String(r.Month).slice(5)) / 3)}`,
    }));
    const q = aggregateByField(relabelled, "Month", ["Headcount", "Hires"], combiner);
    const q2 = q.find((r) => r.Month === "2026-Q2")!;
    expect(q2.Headcount).toBe(344);
    expect(q2.Hires).toBe(
      sum(hrOf((r) => ["2026-04", "2026-05", "2026-06"].includes(r.Month as string), "Hires")),
    );
    // Without the kept date the three months look alike, and all are added.
    const lost = aggregateByField(
      relabelled.map(({ [PERIOD_AT]: _drop, ...r }) => r),
      "Month",
      ["Headcount"],
      combiner,
    );
    expect(lost.find((r) => r.Month === "2026-Q2")!.Headcount).toBe(1037);
  });
});

describe("additive columns", () => {
  it("come out exactly as before, whatever else the combiner knows", () => {
    const combiner = measureCombiner(hr);
    for (const key of ["Department", "Month"]) {
      expect(aggregateByField(hr, key, ["Hires", "Exits"], combiner)).toEqual(
        aggregateByField(hr, key, ["Hires", "Exits"]),
      );
    }
    expect(pivotSeries(hr, "Month", "Hires", "Department", undefined, combiner)).toEqual(
      pivotSeries(hr, "Month", "Hires", "Department"),
    );
    expect(periodSeries(hr, "Month", "Hires", "quarter", "sum")).toEqual(
      periodSeries(hr, "Month", "Hires", "quarter"),
    );
  });

  it("keep a non-number's first value, as before", () => {
    const rows = [
      { k: "a", avg_v: "n/a" },
      { k: "a", avg_v: null },
    ];
    const out = aggregateByField(rows, "k", ["avg_v"], measureCombiner(rows));
    expect(out).toEqual([{ k: "a", avg_v: "n/a" }]);
  });
});

describe("several measures over one category", () => {
  it("combine each its own way", () => {
    const m = measureSeries(hr, "Department", ["Headcount", "Hires"], measureCombiner(hr));
    const eng = m.data.find((r) => r.Department === "Engineering")!;
    expect(eng.Headcount).toBe(135);
    expect(eng.Hires).toBe(31);
  });
});

describe("small multiples and the calendar", () => {
  it("average each panel's rows", () => {
    const combiner = measureCombiner(mort, { queryColumns: mortQuery });
    const { groups } = smallMultipleGroups(
      mort,
      { splitField: "Region", xField: "Region", yField: M },
      combiner,
    );
    const africa = groups.find((g) => g.key === "Africa")!;
    expect(africa.rows[0][M]).toBeCloseTo(mean(mortOf((r) => r.Region === "Africa")), 9);
  });

  it("average a day's rows", () => {
    const rows = [
      { day: "2026-06-01", store: "A", avg_basket: 40 },
      { day: "2026-06-01", store: "B", avg_basket: 60 },
      { day: "2026-06-02", store: "A", avg_basket: 50 },
    ];
    const cells = calendarCells(rows, "day", "avg_basket", 400, measureCombiner(rows)).cells;
    expect(cells.map((c) => c.value)).toEqual([50, 50]);
    expect(calendarCells(rows, "day", "avg_basket").cells.map((c) => c.value)).toEqual([100, 50]);
  });
});

describe("every place BiChartRender groups rows", () => {
  it("passes the widget's combiner", () => {
    const src = fs.readFileSync("src/components/bi/BiChartRender.tsx", "utf8");
    const calls = [...src.matchAll(/\b(aggregateByField|pivotSeries|measureSeries)\(([^;]*?)\)/gs)];
    expect(calls.length).toBeGreaterThanOrEqual(15);
    for (const [call, , args] of calls) {
      if (/^\s*long\b/.test(args)) continue;
      expect(call).toMatch(/combiner\s*,?\s*\)$/);
    }
    // Read from every row, so a drill into one region keeps its averages.
    expect(src).toContain("measureCombiner(rows, chartCombine(chart, queryColumns))");
  });
});

// ── Periods ─────────────────────────────────────────────────────────────

describe("periodSeries", () => {
  it("averages a year's regions for an average", () => {
    const s = periodSeries(mort, "Year", M, "auto", "mean");
    expect(s.grain).toBe("year");
    expect(s.points.map((p) => p.label)).toEqual(MORT_YEARS.map(String));
    const y2000 = mortOf((r) => r.Year === "2000");
    expect(s.points[0].value).toBeCloseTo(mean(y2000), 9);
    expect(s.points[0].value).toBeCloseTo(24.52, 9);
    expect(periodSeries(mort, "Year", M).points[0].value).toBeCloseTo(sum(y2000), 9);
  });

  it("takes a quarter's last month for a level, its departments added up", () => {
    const s = periodSeries(hr, "Month", "Headcount", "quarter", "latest");
    expect(s.points.at(-1)).toEqual({ label: "2026-Q2", value: 344 });
    expect(periodSeries(hr, "Month", "Headcount", "quarter").points.at(-1)!.value).toBe(1037);
  });

  it("keeps a month's departments added up for a level by month", () => {
    const s = periodSeries(hr, "Month", "Headcount", "auto", "latest");
    expect(s.points).toHaveLength(18);
    expect(s.points.at(-1)!.value).toBe(344);
  });

  it("keeps the lowest and highest", () => {
    expect(periodSeries(mort, "Year", M, "auto", "min").points[0].value).toBe(
      Math.min(...mortOf((r) => r.Year === "2000")),
    );
    expect(periodSeries(mort, "Year", M, "auto", "max").points[0].value).toBe(67.5);
  });
});

describe("a period narrative", () => {
  const f = { value: (n: number) => n.toFixed(2), queryColumns: mortQuery };
  const avg = (y: string) => mean(mortOf((r) => r.Year === y));
  const allAvg = (y: string) =>
    mean(mortAll.filter((r) => r.Year === y).map((r) => r[M] as number));
  const text = (parts: { text: string }[]) => parts.map((p) => p.text).join("");

  it("compares the years' averages across the regions", () => {
    expect(mortAll).toHaveLength(23 * 5);
    const r = computeInsight({ kind: "change", valueField: M, dateField: "Year" }, mortAll, f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tokens.current).toBe(allAvg("2022").toFixed(2));
    expect(r.tokens.previous).toBe(allAvg("2021").toFixed(2));
    expect(text(r.lead)).toContain(
      `from ${allAvg("2021").toFixed(2)} to ${allAvg("2022").toFixed(2)}`,
    );
  });

  it("compared their sums before the query was read", () => {
    const r = computeInsight({ kind: "change", valueField: M, dateField: "Year" }, mortAll, {
      value: f.value,
    });
    if (!r.ok) throw new Error(r.reason);
    const total = (y: string) =>
      sum(mortAll.filter((x) => x.Year === y).map((x) => x[M] as number));
    expect(r.tokens.current).toBe(total("2022").toFixed(2));
  });

  it("states the latest year's average where no year before it came back", () => {
    const r = computeInsight({ kind: "change", valueField: M, dateField: "Year" }, mort, f);
    if (!r.ok) throw new Error(r.reason);
    expect(r.tokens.current).toBe(avg("2022").toFixed(2));
  });

  it("reads a growth rate from the averages too", () => {
    const r = computeInsight({ kind: "growth", valueField: M, dateField: "Year" }, mort, f);
    if (!r.ok) throw new Error(r.reason);
    expect(r.tokens.from).toBe(avg("2000").toFixed(2));
  });

  it("names each region's move between the last two years", () => {
    const r = computeInsight(
      { kind: "movers", valueField: M, dateField: "Year", categoryField: "Region", topN: 5 },
      mort,
      f,
    );
    if (!r.ok) throw new Error(r.reason);
    const africa = mort.filter((x) => x.Region === "Africa");
    const at = (y: string) => africa.find((x) => x.Year === y)![M] as number;
    expect(r.tokens.list).toContain("Africa");
    expect(text(r.items!.flat())).toContain(f.value(at("2022")));
  });

  it("takes the headcount at each period's latest month", () => {
    const r = computeInsight(
      { kind: "change", valueField: "Headcount", dateField: "Month", dateGrain: "quarter" },
      hr,
      { value: String },
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.tokens.current).toBe("344");
  });

  it("follows the author's word over the column's", () => {
    const fmt = { value: String };
    expect(
      periodCombineFor({ kind: "change", valueField: "Hires", measureIs: "average" }, fmt, hr),
    ).toBe("mean");
    expect(
      periodCombineFor({ kind: "change", valueField: "Hires", measureIs: "running" }, fmt, hr),
    ).toBe("latest");
    expect(
      periodCombineFor({ kind: "change", valueField: "Headcount", measureIs: "sum" }, fmt, hr),
    ).toBe("sum");
    expect(periodCombineFor({ kind: "change", valueField: "Headcount" }, fmt, hr)).toBe("latest");
  });
});

// ── KPI tiles, the digest and the deck ──────────────────────────────────

describe("a KPI of infant mortality by year", () => {
  const spec = {
    type: "kpi",
    valueField: M,
    dateField: "Year",
    label: "Infant mortality",
    sparkline: true,
  } as KpiSpec;
  const avg = (y: string) => mean(mortOf((r) => r.Year === y));

  it("shows the latest year's average across the regions", () => {
    const k = kpiFigures(spec, mort, mortQuery);
    expect(k.raw).toBeCloseTo(avg("2022"), 9);
    expect(k.spark?.[0].value).toBeCloseTo(avg("2000"), 9);
    // It showed the five regions added up.
    expect(kpiFigures(spec, mort).raw).toBeCloseTo(sum(mortOf((r) => r.Year === "2022")), 9);
  });

  it("is the number the e-mailed digest and the deck print", () => {
    expect(kpiHeadlineValue(spec, mort, mortQuery)).toBeCloseTo(avg("2022"), 9);
    const widget = {
      id: "w",
      kind: "chart",
      title: "Infant mortality",
      sql: MORT_SQL,
      columns: mortCols,
      rows: mort,
      chart: spec as ChartSpec,
    } as unknown as BiWidget;
    expect(kpiFromWidget(widget)?.value).toBe(formatCompact(avg("2022")));
    expect(kpiFromWidget({ ...widget, sql: undefined })?.value).toBe(
      formatCompact(sum(mortOf((r) => r.Year === "2022"))),
    );
  });

  it("reads the query from a public payload too", () => {
    const shared = { columns: mortCols, rows: mort, query_columns: Object.fromEntries(mortQuery) };
    expect(kpiHeadlineValue(spec, mort, widgetQueryColumns(shared))).toBeCloseTo(avg("2022"), 9);
  });

  it("takes a level's latest month for a quarterly headcount KPI", () => {
    const hc = {
      type: "kpi",
      valueField: "Headcount",
      dateField: "Month",
      dateGrain: "quarter",
    } as KpiSpec;
    expect(kpiFigures(hc, hr).raw).toBe(344);
    expect(kpiHeadlineValue(hc, hr)).toBe(344);
  });
});

describe("a narrative in the deck", () => {
  it("reads the widget's query, as the card does", () => {
    const widget = {
      id: "n",
      kind: "chart",
      title: "Infant mortality",
      sql: MORT_SQL,
      columns: mortCols,
      rows: mort,
      chart: { type: "insight", kind: "change", valueField: M, dateField: "Year" } as ChartSpec,
    } as unknown as BiWidget;
    const bullets = insightBullets(widget)!;
    expect(bullets[0]).toContain(formatCompact(mean(mortOf((r) => r.Year === "2022"))));
    const unread = insightBullets({ ...widget, sql: undefined } as BiWidget)!;
    expect(unread[0]).toContain(formatCompact(sum(mortOf((r) => r.Year === "2022"))));
  });
});

// ── Found by mutation testing ───────────────────────────────────────────

describe("a level read at its latest date", () => {
  it("has no value when none of its rows is dated", () => {
    const c = new Combined("latest", true);
    c.add(5, null);
    c.add(7, undefined);
    expect(c.value).toBeNull();
  });

  it("is the latest date's, whatever order the rows come in", () => {
    const newestFirst = [...hr].reverse();
    const c = measureCombiner(newestFirst);
    const p = pivotSeries(newestFirst, "Department", "Headcount", "Department", undefined, c);
    const eng = p.data.find((r) => r.Department === "Engineering")!;
    expect(eng.Engineering).toBe(135);
    expect(combinedNoteOf(eng, "Engineering")).toBe("latest, 2026-06");
  });

  it("adds a day's stores up on a calendar", () => {
    const rows = [
      { day: "2026-06-01", store: "A", inventory: 40 },
      { day: "2026-06-01", store: "B", inventory: 60 },
      { day: "2026-06-02", store: "A", inventory: 35 },
      { day: "2026-06-02", store: "B", inventory: 50 },
    ];
    const c = measureCombiner(rows);
    expect(c.how("inventory")).toBe("latest");
    expect(c.period()).toBe("day");
    expect(calendarCells(rows, "day", "inventory", 400, c).cells.map((x) => x.value)).toEqual([
      100, 85,
    ]);
  });

  it("is each department's quarter-end figure when movers compare quarters", () => {
    const r = computeInsight(
      {
        kind: "movers",
        valueField: "Headcount",
        dateField: "Month",
        categoryField: "Department",
        dateGrain: "quarter",
        topN: 6,
      },
      hr,
      { value: String },
    );
    if (!r.ok) throw new Error(r.reason);
    const eng = r.items!.find((parts) => parts[0].text === "Engineering")!;
    expect(eng.map((p) => p.text).join("")).toContain(", to 135");
  });
});

// ── Aggregate in SQL ────────────────────────────────────────────────────

describe("a chart aggregated in SQL", () => {
  // Pushdown needs plain names; the sample's "Infant Mortality" never gets it.
  const SQL =
    "SELECT CAST(year AS VARCHAR) AS yr, region, ROUND(AVG(infant_mortality_per_1k), 1) AS mortality " +
    "FROM world_health_indicators GROUP BY 1, 2";
  const rows = mort.map((r) => ({ yr: r.Year, region: r.Region, mortality: r[M] }));
  const cols = ["yr", "region", "mortality"];
  const combiner = measureCombiner(rows, { queryColumns: queryNotAdditive(SQL, cols) });
  const bar = { type: "bar", xField: "region", yField: "mortality" } as ChartSpec;

  it("averages an average in the database, as the chart does", () => {
    const plan = aggregationPlan(bar, { combiner });
    expect(plan?.measures).toEqual([{ field: "mortality", agg: "avg" }]);
    const sql = renderAggregateClauses(plan!, cols, "duckdb");
    expect(sql?.select).toBe('"region", AVG("mortality") AS "mortality"');
    // It summed: six years' averages per region.
    expect(aggregationPlan(bar)?.measures).toEqual([{ field: "mortality", agg: "sum" }]);
  });

  it("keeps the lowest and the highest", () => {
    const q = queryNotAdditive("SELECT region, MIN(x) AS lo, MAX(x) AS hi FROM t GROUP BY 1", [
      "region",
      "lo",
      "hi",
    ]);
    const c = measureCombiner([], { queryColumns: q });
    const combo = {
      type: "combo",
      xField: "region",
      barField: "lo",
      lineField: "hi",
    } as ChartSpec;
    expect(aggregationPlan(combo, { combiner: c })?.measures).toEqual([
      { field: "lo", agg: "min" },
      { field: "hi", agg: "max" },
    ]);
  });

  it("leaves a level to the chart unless its date is on it", () => {
    const c = measureCombiner(hr);
    const byDept = { type: "bar", xField: "Department", yField: "Headcount" } as ChartSpec;
    expect(aggregationPlan(byDept, { combiner: c })).toBeNull();
    const byMonth = { type: "line", xField: "Month", yField: "Headcount" } as ChartSpec;
    expect(aggregationPlan(byMonth, { combiner: c })?.measures).toEqual([
      { field: "Headcount", agg: "sum" },
    ]);
    // A filter column kept as a dimension counts as on the chart.
    expect(aggregationPlan(byDept, { combiner: c, preserve: ["Month"] })?.measures).toEqual([
      { field: "Headcount", agg: "sum" },
    ]);
    // Hires add up either way.
    const hires = { type: "bar", xField: "Department", yField: "Hires" } as ChartSpec;
    expect(aggregationPlan(hires, { combiner: c })?.measures).toEqual([
      { field: "Hires", agg: "sum" },
    ]);
  });

  it("keeps a Pareto and a pictogram adding up, and an aggregate the spec names", () => {
    const pareto = {
      type: "pareto",
      categoryField: "region",
      valueField: "mortality",
    } as ChartSpec;
    expect(aggregationPlan(pareto, { combiner })?.measures).toEqual([
      { field: "mortality", agg: "sum" },
    ]);
    const pictogram = { ...pareto, type: "pictogram" } as ChartSpec;
    expect(aggregationPlan(pictogram, { combiner })?.measures).toEqual([
      { field: "mortality", agg: "sum" },
    ]);
    const named = { ...bar, measureAgg: "max" } as ChartSpec;
    expect(aggregationPlan(named, { combiner })?.measures).toEqual([
      { field: "mortality", agg: "max" },
    ]);
  });

  it("gives a generated widget over the cap the same aggregate", async () => {
    let ran = "";
    const widget = {
      id: "g",
      kind: "chart",
      title: "Mortality",
      sql: SQL,
      columns: cols,
      rows,
      truncated: true,
      agg_pushdown: true,
      chart: bar,
    } as unknown as BiWidget;
    const done = await aggregateCappedWidget({
      widget,
      dialect: "duckdb",
      cap: 500,
      run: async (sql) => {
        ran = sql;
        return { columns: ["region", "mortality"], rows: [{ region: "Africa", mortality: 48.6 }] };
      },
    });
    expect(done).toBe(true);
    expect(ran).toContain('AVG("mortality")');
  });
});
