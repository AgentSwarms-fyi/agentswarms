// R575: a chart's own "Combine rows" setting, and the visuals R574 missed.
//
// LEFT OPEN BY R574: where neither the query, the name nor the values say a
// column is an average (a file of averages uploaded under a plain name and
// charted with a plain SELECT), its rows were still added up, and nothing in
// the builder could say otherwise. FOUND while adding the setting: the
// heatmap, the filled and bubble maps, the bar race and the nightingale rose
// group rows themselves, and added up whatever the column was.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeatmapGrid, NightingaleChart } from "@/components/bi/BiChartParts";
import { placeValues } from "@/components/bi/biGeoValues";
import { COUNTRY_INDEX } from "@/components/bi/countryAtlas";
import { resolveCountry } from "@/lib/countryMatch";
import { BiVisualOptions } from "@/components/bi/BiVisualOptions";
import { aggregateByField, combinedByKey } from "@/components/bi/biChartData";
import { raceFrames } from "@/components/bi/biDrawHelpers";
import { kpiFigures, type KpiSpec } from "@/components/bi/biKpiFigures";
import type { ChartSpec } from "@/lib/biAgent";
import { aggregationPlan } from "@/lib/biAggregate";
import {
  COMBINE_LABELS,
  chartCombine,
  combineOf,
  isCombine,
  measureCombiner,
  measureFieldOf,
} from "@/lib/biCombine";
import { kpiHeadlineValue } from "@/lib/biPeriods";
import { queryNotAdditive } from "@/lib/biQueryColumns";
import {
  COMBINE_VISUALS,
  VISUAL_OPTS_DEFAULT,
  visualAnalytics,
  visualOptsFrom,
} from "@/lib/biVisualOpts";

type Row = Record<string, unknown>;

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

const health = readCsv("src/assets/sample-data/world_health_indicators.csv");
const hr = readCsv("src/assets/sample-data/hr_dept_monthly.csv");

/**
 * The Global Health sample's averages, as a file someone uploaded: each
 * region's infant mortality per year under a plain name, read with a plain
 * SELECT. Nothing says it is an average.
 */
const uploaded: Row[] = (() => {
  const acc = new Map<string, number[]>();
  for (const r of health) {
    if (typeof r.infant_mortality_per_1k !== "number") continue;
    if (![2000, 2010, 2020].includes(r.year as number)) continue;
    const k = `${r.region}|${r.year}`;
    acc.set(k, [...(acc.get(k) ?? []), r.infant_mortality_per_1k]);
  }
  return [...acc].map(([k, v]) => {
    const [Region, Year] = k.split("|");
    return { Region, Year: Number(Year), Mortality: Math.round(mean(v) * 10) / 10 };
  });
})();
const PLAIN_SQL = "SELECT Region, Year, Mortality FROM uploaded_mortality";
const plainQuery = queryNotAdditive(PLAIN_SQL, ["Region", "Year", "Mortality"]);
const africa = uploaded.filter((r) => r.Region === "Africa").map((r) => r.Mortality as number);

describe("the setting's values", () => {
  it("are five, each with its name in the builder", () => {
    expect(Object.keys(COMBINE_LABELS)).toEqual(["sum", "mean", "min", "max", "latest"]);
    expect(COMBINE_LABELS.mean).toBe("Average");
    expect(COMBINE_LABELS.latest).toBe("Latest date");
  });

  it("are read only when a stored spec holds one", () => {
    expect(isCombine("mean")).toBe(true);
    for (const junk of ["avg", "", "SUM", 1, null, undefined, "constructor", "toString"]) {
      expect(isCombine(junk)).toBe(false);
    }
    expect(chartCombine({ combine: "avg" }).fixed).toBeUndefined();
    expect(chartCombine({ combine: "max", format: "percent" })).toEqual({
      queryColumns: undefined,
      percent: true,
      fixed: "max",
    });
    expect(chartCombine(undefined).fixed).toBeUndefined();
  });
});

describe("a column of averages nothing marks as one", () => {
  it("is added up by the rules, as R574 left it", () => {
    expect(africa).toHaveLength(3);
    expect(combineOf("Mortality", uploaded, { queryColumns: plainQuery })).toBe("sum");
    const bars = aggregateByField(uploaded, "Region", ["Mortality"], measureCombiner(uploaded));
    expect(bars.find((r) => r.Region === "Africa")!.Mortality).toBeCloseTo(
      africa.reduce((a, b) => a + b, 0),
      9,
    );
  });

  it("is averaged once the chart says Average", () => {
    const chart = { type: "bar", xField: "Region", yField: "Mortality", combine: "mean" };
    const c = measureCombiner(uploaded, chartCombine(chart, plainQuery));
    const bars = aggregateByField(uploaded, "Region", ["Mortality"], c);
    expect(bars.find((r) => r.Region === "Africa")!.Mortality).toBeCloseTo(mean(africa), 9);
  });

  it("outranks the query and the name too", () => {
    const sql = 'SELECT region, AVG(x) AS "Rate" FROM t GROUP BY 1';
    const q = queryNotAdditive(sql, ["region", "Rate"]);
    expect(combineOf("Rate", [], chartCombine({ combine: "max" }, q))).toBe("max");
    expect(combineOf("Headcount", hr, chartCombine({ combine: "sum" }))).toBe("sum");
    expect(combineOf("Headcount", hr, chartCombine({}))).toBe("latest");
  });

  it("is honoured by Aggregate in SQL", () => {
    const rows = uploaded.map((r) => ({ region: r.Region, year: r.Year, mortality: r.Mortality }));
    const chart = {
      type: "bar",
      xField: "region",
      yField: "mortality",
      combine: "mean",
    } as ChartSpec;
    const plan = aggregationPlan(chart, { combiner: measureCombiner(rows, chartCombine(chart)) });
    expect(plan?.measures).toEqual([{ field: "mortality", agg: "avg" }]);
    // "Latest date" with no date among the groups goes to the chart instead.
    const latest = { ...chart, combine: "latest" } as ChartSpec;
    expect(
      aggregationPlan(latest, { combiner: measureCombiner(rows, chartCombine(latest)) }),
    ).toBeNull();
  });

  it("is honoured by a KPI tile and the digest", () => {
    const spec = {
      type: "kpi",
      valueField: "Mortality",
      dateField: "Year",
      combine: "mean",
    } as unknown as KpiSpec;
    const y2020 = mean(uploaded.filter((r) => r.Year === 2020).map((r) => r.Mortality as number));
    expect(kpiFigures(spec, uploaded).raw).toBeCloseTo(y2020, 9);
    expect(kpiHeadlineValue(spec, uploaded)).toBeCloseTo(y2020, 9);
    const { combine: _drop, ...auto } = spec as unknown as Record<string, unknown>;
    expect(kpiHeadlineValue(auto, uploaded)).toBeCloseTo(y2020 * 5, 9);
  });
});

describe("the builder", () => {
  it("keeps the setting with the chart and reads it back", () => {
    const opts = { ...VISUAL_OPTS_DEFAULT, combine: "mean" as const };
    expect(visualAnalytics("bar", opts).combine).toBe("mean");
    expect(visualAnalytics("kpi", opts).combine).toBe("mean");
    expect(visualOptsFrom({ type: "bar", xField: "a", yField: "b", combine: "max" }).combine).toBe(
      "max",
    );
    expect(visualOptsFrom({ type: "bar", xField: "a", yField: "b" }).combine).toBe("auto");
  });

  it("writes nothing for Automatic, or where rows are not combined", () => {
    expect(visualAnalytics("bar", VISUAL_OPTS_DEFAULT).combine).toBeUndefined();
    const opts = { ...VISUAL_OPTS_DEFAULT, combine: "mean" as const };
    for (const t of ["pareto", "pictogram", "table", "scatter", "insight", "matrix"]) {
      expect(COMBINE_VISUALS.has(t)).toBe(false);
      expect(visualAnalytics(t, opts).combine).toBeUndefined();
    }
  });

  it("offers it where rows are combined, saying what Automatic reads", () => {
    const html = (type: string) =>
      renderToStaticMarkup(
        createElement(BiVisualOptions, {
          type,
          opts: VISUAL_OPTS_DEFAULT,
          setOpts: () => {},
          columns: [],
          combineMeasures: [{ field: "Mortality", auto: "mean" }],
        }),
      );
    expect(html("bar")).toContain('aria-label="Combine rows"');
    expect(html("bar")).toContain("share a bar, a slice or a point");
    expect(html("kpi")).toContain("fall in one period");
    expect(html("pareto")).not.toContain("Combine rows");
  });

  it("says what Automatic reads the chart's value as, not its rows", () => {
    // FOUND IN R575's UI test: a heatmap's y field is its rows (region).
    expect(
      measureFieldOf({
        type: "heatmap",
        xField: "year",
        yField: "region",
        valueField: "infant_mortality_per_1k",
      }),
    ).toBe("infant_mortality_per_1k");
    expect(measureFieldOf({ type: "bar", xField: "Region", yField: "Mortality" })).toBe(
      "Mortality",
    );
    expect(
      measureFieldOf({ type: "combo", xField: "m", barField: "Sales", lineField: "Margin" }),
    ).toBe("Sales");
    expect(measureFieldOf({ type: "bar", yField: "" })).toBeNull();
    expect(measureFieldOf(null)).toBeNull();
    expect(fs.readFileSync("src/components/bi/BiBuilderPane.tsx", "utf8")).toContain(
      "return measureFieldsOf(c).map((field) => ({",
    );
  });

  it("asks the same rule the chart will for Automatic", () => {
    const src = fs.readFileSync("src/components/bi/BiBuilderPane.tsx", "utf8");
    expect(src).toContain(
      "chartCombine({ format: c.format }, queryNotAdditive(sql, preview.columns))",
    );
    expect(src).toContain("combineMeasures={combineMeasures}");
  });
});

// ── The visuals R574 missed ─────────────────────────────────────────────

describe("a heatmap of the raw health table", () => {
  const rows = health.filter((r) => r.year === 2000 || r.year === 2010);
  const cells = (combiner?: ReturnType<typeof measureCombiner>) =>
    renderToStaticMarkup(
      createElement(HeatmapGrid, {
        rows,
        xField: "year",
        yField: "region",
        valueField: "infant_mortality_per_1k",
        combiner,
      }),
    );

  it("averages each region's countries per year", () => {
    expect(cells(measureCombiner(rows))).toContain('title="Africa · 2000: 67.5"');
  });

  it("added them up before", () => {
    expect(cells()).toContain('title="Africa · 2000: 337.5"');
  });
});

describe("rows that share a key, for the visuals that group their own", () => {
  it("are left to the visual's own sum when they add up", () => {
    expect(combinedByKey(hr, (r) => String(r.Department), "Hires", measureCombiner(hr))).toBeNull();
    expect(combinedByKey(hr, (r) => String(r.Department), "Headcount")).toBeNull();
  });

  it("take the latest month for a level, and leave out a row with no key", () => {
    const m = combinedByKey(
      hr,
      (r) => (r.Department === "People" ? null : String(r.Department)),
      "Headcount",
      measureCombiner(hr),
    )!;
    expect(m.get("Engineering")).toBe(135);
    expect(m.has("People")).toBe(false);
    expect([...m.keys()]).toEqual(["Engineering", "Sales", "Marketing", "Support", "Finance"]);
  });

  it("take the latest month whatever order the rows come in", () => {
    const newestFirst = [...hr].reverse();
    const m = combinedByKey(
      newestFirst,
      (r) => String(r.Department),
      "Headcount",
      measureCombiner(newestFirst),
    )!;
    expect(m.get("Engineering")).toBe(135);
  });

  it("average a rate", () => {
    const m = combinedByKey(
      health,
      (r) => String(r.country),
      "life_expectancy",
      measureCombiner(health),
    )!;
    const arg = health
      .filter((r) => r.country === "Argentina" && typeof r.life_expectancy === "number")
      .map((r) => r.life_expectancy as number);
    expect(m.get("Argentina")).toBeCloseTo(mean(arg), 9);
  });
});

describe("a bar race of the People rollup by quarter", () => {
  const quarterly = hr.map((r) => ({
    ...r,
    Quarter: `${String(r.Month).slice(0, 4)}-Q${Math.ceil(Number(String(r.Month).slice(5)) / 3)}`,
  }));

  it("races each department's quarter-end headcount", () => {
    const frames = raceFrames(
      quarterly,
      "Department",
      "Headcount",
      "Quarter",
      6,
      measureCombiner(hr),
    );
    const q2 = frames.find((f) => f.frame === "2026-Q2")!;
    expect(new Map(q2.entries).get("Engineering")).toBe(135);
    // It raced three months added: 405-odd "people".
    const old = raceFrames(quarterly, "Department", "Headcount", "Quarter", 6);
    expect(new Map(old.find((f) => f.frame === "2026-Q2")!.entries).get("Engineering")).toBe(
      hr
        .filter((r) => r.Department === "Engineering" && String(r.Month) >= "2026-04")
        .reduce((a, r) => a + (r.Headcount as number), 0),
    );
  });
});

describe("BiChartRender", () => {
  const src = fs.readFileSync("src/components/bi/BiChartRender.tsx", "utf8");

  it("hands the combiner to every visual that groups its own rows", () => {
    for (const visual of ["HeatmapGrid", "BiGeoMap", "BarRace", "NightingaleChart"]) {
      const at = src.indexOf(`<${visual}`);
      expect(at, visual).toBeGreaterThan(-1);
      expect(src.slice(at, src.indexOf("/>", at)), visual).toContain("combiner={combiner}");
    }
  });

  it("builds it from the chart's own setting", () => {
    expect(src).toContain("measureCombiner(rows, chartCombine(chart, queryColumns))");
    expect(src).toMatch(/\[rows, queryColumns, chart\.format, chart\.combine, combineByKey\]/);
  });

  it("and so do the PDF's bar race and small multiples", () => {
    const print = fs.readFileSync("src/components/bi/biPrintVisuals.ts", "utf8");
    expect(
      print.match(/measureCombiner\(p\.rows, chartCombine\(chart, p\.queryColumns\)\)/g),
    ).toHaveLength(2);
  });
});

describe("a map of the raw health table", () => {
  const lookup = (raw: unknown) => resolveCountry(raw, COUNTRY_INDEX);
  const argentina = (field: string) =>
    health
      .filter((r) => r.country === "Argentina" && typeof r[field] === "number")
      .map((r) => r[field] as number);

  it("shades each country by its average life expectancy over the years", () => {
    const { values } = placeValues(
      health,
      lookup,
      "country",
      "life_expectancy",
      measureCombiner(health),
    );
    const arg = [...values.values()].find((e) => e.raw === "Argentina")!;
    expect(arg.value).toBeCloseTo(mean(argentina("life_expectancy")), 9);
    expect(argentina("life_expectancy").length).toBeGreaterThan(20);
  });

  it("and by its latest population, not 23 years of it", () => {
    const c = measureCombiner(health);
    const { values, max } = placeValues(health, lookup, "country", "population_m", c);
    const arg = [...values.values()].find((e) => e.raw === "Argentina")!;
    const latest = health.find((r) => r.country === "Argentina" && r.year === 2022)!;
    expect(arg.value).toBe(latest.population_m);
    expect(max).toBe(Math.max(...[...values.values()].map((e) => e.value)));
  });

  it("added them up before, and still counts the rows no country matches", () => {
    const rows = [...health, { country: "Atlantis", life_expectancy: 90 }];
    const { values, unmatched } = placeValues(rows, lookup, "country", "life_expectancy");
    const arg = [...values.values()].find((e) => e.raw === "Argentina")!;
    expect(arg.value).toBeCloseTo(
      argentina("life_expectancy").reduce((a, b) => a + b, 0),
      9,
    );
    expect(unmatched).toBeGreaterThanOrEqual(1);
  });
});

describe("a rose chart of the People rollup", () => {
  const html = (combiner?: ReturnType<typeof measureCombiner>) =>
    renderToStaticMarkup(
      createElement(NightingaleChart, {
        rows: hr,
        nameField: "Department",
        valueField: "Headcount",
        combiner,
      }),
    );

  it("draws each department's latest headcount", () => {
    expect(html(measureCombiner(hr))).toContain("Engineering: 135");
  });

  it("drew eighteen months added up before", () => {
    expect(html()).toContain("Engineering: 2.4k");
  });
});
