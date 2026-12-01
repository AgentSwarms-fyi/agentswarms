// R577: each measure's own "Combine rows", where a chart draws several.
//
// LEFT OPEN BY R575: the setting was one per chart. A combo of the People
// rollup drawing hires as bars beside average headcount as a line could not
// average the one and add up the other: Average averaged both, so
// Engineering's eighteen months of hires (31) read 1.72.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BiVisualOptions } from "@/components/bi/BiVisualOptions";
import { aggregateByField, combinedNoteKey } from "@/components/bi/biChartData";
import type { ChartSpec } from "@/lib/biAgent";
import { aggregationPlan } from "@/lib/biAggregate";
import {
  chartCombine,
  combineByOf,
  combineOf,
  measureCombiner,
  measureFieldsOf,
} from "@/lib/biCombine";
import { queryNotAdditive } from "@/lib/biQueryColumns";
import {
  VISUAL_OPTS_DEFAULT,
  chooseChartCombine,
  chooseMeasureCombine,
  combineChoice,
  measureCombineFields,
  visualOptsFrom,
  type VisualOpts,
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
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

const hr = readCsv("src/assets/sample-data/hr_dept_monthly.csv");
const eng = hr.filter((r) => r.Department === "Engineering");
const engHires = sum(eng.map((r) => r.Hires as number));
const engAvgHeadcount = sum(eng.map((r) => r.Headcount as number)) / eng.length;

/** Hires as bars beside headcount as a line, by department. */
const combo = {
  type: "combo",
  xField: "Department",
  barField: "Hires",
  lineField: "Headcount",
} as const;
const bars = (chart: Record<string, unknown>) => {
  const fields = measureFieldsOf(chart);
  const out = aggregateByField(hr, "Department", fields, measureCombiner(hr, chartCombine(chart)));
  return out.find((r) => r.Department === "Engineering")!;
};

describe("the measures a chart combines", () => {
  it("are its value, a combo's line, then the measures drawn beside them", () => {
    expect(measureFieldsOf(combo)).toEqual(["Hires", "Headcount"]);
    expect(measureFieldsOf({ ...combo, extraMeasures: ["Exits", "Hires"] })).toEqual([
      "Hires",
      "Headcount",
      "Exits",
    ]);
    expect(
      measureFieldsOf({ type: "bar", xField: "Month", yField: "Hires", extraMeasures: ["Exits"] }),
    ).toEqual(["Hires", "Exits"]);
    // A heatmap's y field is its rows; a KPI's target is not combined.
    expect(
      measureFieldsOf({ type: "heatmap", xField: "Month", yField: "Department", valueField: "X" }),
    ).toEqual(["X"]);
    expect(measureFieldsOf({ type: "kpi", valueField: "Hires", targetField: "Goal" })).toEqual([
      "Hires",
    ]);
    // A line field on anything but a combo is not a measure of it.
    expect(measureFieldsOf({ type: "bar", yField: "Hires", lineField: "Exits" })).toEqual([
      "Hires",
    ]);
    expect(measureFieldsOf({ type: "bar", yField: "", extraMeasures: [1, "", null] })).toEqual([]);
    expect(measureFieldsOf(null)).toEqual([]);
  });
});

describe("a stored chart's measures' own settings", () => {
  it("are read only where an entry names a column and a known way", () => {
    expect(
      combineByOf([
        { field: "Hires", combine: "sum" },
        { field: "Headcount", combine: "avg" },
        { field: "", combine: "mean" },
        { field: 3, combine: "mean" },
        { combine: "mean" },
        null,
        "Headcount",
        { field: "Exits", combine: "max" },
      ]),
    ).toEqual(
      new Map([
        ["Hires", "sum"],
        ["Exits", "max"],
      ]),
    );
    for (const junk of [undefined, null, "mean", { Hires: "sum" }, 4]) {
      expect(combineByOf(junk).size).toBe(0);
    }
  });

  it("keep the first entry for a column", () => {
    expect(
      combineByOf([
        { field: "Hires", combine: "mean" },
        { field: "Hires", combine: "sum" },
      ]).get("Hires"),
    ).toBe("mean");
  });

  it('take any column name, "constructor" too', () => {
    const by = combineByOf([
      { field: "constructor", combine: "mean" },
      { field: "__proto__", combine: "max" },
    ]);
    expect(by.get("constructor")).toBe("mean");
    expect(by.get("__proto__")).toBe("max");
    expect(combineOf("toString", [], { fixedBy: by })).toBe("sum");
  });

  it("are in the chart's options only when there is one", () => {
    expect(chartCombine({ combine: "mean" })).not.toHaveProperty("fixedBy");
    expect(chartCombine({ combineBy: [{ field: "x", combine: "avg" }] })).not.toHaveProperty(
      "fixedBy",
    );
    expect(chartCombine({ combineBy: [{ field: "x", combine: "min" }] }).fixedBy).toEqual(
      new Map([["x", "min"]]),
    );
  });
});

describe("which way a measure combines", () => {
  const sql = 'SELECT region, AVG(x) AS "Rate", SUM(y) AS "Total" FROM t GROUP BY 1';
  const q = queryNotAdditive(sql, ["region", "Rate", "Total"]);

  it("is its own setting first, then the chart's, then the rules", () => {
    const chart = { combine: "max", combineBy: [{ field: "Rate", combine: "min" }] };
    expect(combineOf("Rate", [], chartCombine(chart, q))).toBe("min");
    expect(combineOf("Total", [], chartCombine(chart, q))).toBe("max");
    expect(combineOf("Rate", [], chartCombine({ combineBy: chart.combineBy }, q))).toBe("min");
    expect(combineOf("Total", [], chartCombine({ combineBy: chart.combineBy }, q))).toBe("sum");
    expect(combineOf("Rate", [], chartCombine({}, q))).toBe("mean");
  });
});

describe("a combo of hires and headcount by department", () => {
  it("reads each on its own under Automatic", () => {
    const r = bars(combo);
    expect(r.Hires).toBe(engHires);
    expect(r.Headcount).toBe(135);
  });

  it("averaged both with one Average for the chart", () => {
    const r = bars({ ...combo, combine: "mean" });
    expect(r.Headcount).toBeCloseTo(engAvgHeadcount, 9);
    expect(r.Hires).toBeCloseTo(engHires / 18, 9);
  });

  it("averages headcount and adds up hires when each says so", () => {
    const r = bars({ ...combo, combineBy: [{ field: "Headcount", combine: "mean" }] });
    expect(engAvgHeadcount).toBeCloseTo(131.72, 2);
    expect(r.Headcount).toBeCloseTo(engAvgHeadcount, 9);
    expect(r.Hires).toBe(engHires);
    expect(String(r[combinedNoteKey("Headcount")])).toContain("average of 18");
    expect(r[combinedNoteKey("Hires")]).toBeUndefined();
  });

  it("lets a measure's own way outrank the chart's", () => {
    const r = bars({
      ...combo,
      combine: "mean",
      combineBy: [{ field: "Hires", combine: "sum" }],
    });
    expect(r.Hires).toBe(engHires);
    expect(r.Headcount).toBeCloseTo(engAvgHeadcount, 9);
  });

  it("pushes each down to SQL with its own aggregate", () => {
    const chart = {
      ...combo,
      combineBy: [{ field: "Headcount", combine: "mean" }],
    } as unknown as ChartSpec;
    const plan = aggregationPlan(chart, { combiner: measureCombiner(hr, chartCombine(chart)) });
    expect(plan?.measures).toEqual([
      { field: "Hires", agg: "sum" },
      { field: "Headcount", agg: "avg" },
    ]);
    // Automatic takes headcount's latest month, which needs the month as a
    // group, so the chart combines the rows itself.
    expect(
      aggregationPlan(combo as unknown as ChartSpec, {
        combiner: measureCombiner(hr, chartCombine(combo)),
      }),
    ).toBeNull();
  });
});

describe("the builder", () => {
  const opts = (patch: Partial<VisualOpts>): VisualOpts => ({ ...VISUAL_OPTS_DEFAULT, ...patch });
  const measures = ["Hires", "Headcount"];

  it("reads each measure's own way back from a saved chart", () => {
    const o = visualOptsFrom({
      ...combo,
      combineBy: [
        { field: "Headcount", combine: "mean" },
        { field: "Hires", combine: "bogus" },
      ],
    } as unknown as ChartSpec);
    expect(o.combineBy).toEqual([{ field: "Headcount", combine: "mean" }]);
    expect(o.combine).toBe("auto");
    expect(visualOptsFrom(combo as unknown as ChartSpec).combineBy).toEqual([]);
  });

  it("shows a measure its own way, else the chart's", () => {
    const o = opts({ combine: "max", combineBy: [{ field: "Headcount", combine: "mean" }] });
    expect(combineChoice(o, "Headcount")).toBe("mean");
    expect(combineChoice(o, "Hires")).toBe("max");
    expect(combineChoice(o, undefined)).toBe("max");
    expect(combineChoice(VISUAL_OPTS_DEFAULT, "Hires")).toBe("auto");
  });

  it("writes every measure's way when one of several is chosen", () => {
    // The chart said Average for both; Hires is set to Add up.
    const next = chooseMeasureCombine(opts({ combine: "mean" }), measures, "Hires", "sum");
    expect(next).toEqual({
      combine: "auto",
      combineBy: [
        { field: "Hires", combine: "sum" },
        { field: "Headcount", combine: "mean" },
      ],
    });
    // Back to Automatic for one leaves it out, and the other keeps its way.
    expect(chooseMeasureCombine(opts(next), measures, "Hires", "auto")).toEqual({
      combine: "auto",
      combineBy: [{ field: "Headcount", combine: "mean" }],
    });
  });

  it("clears a lone measure's own way when the chart's is chosen", () => {
    const o = opts({
      combineBy: [
        { field: "Headcount", combine: "mean" },
        { field: "Hires", combine: "sum" },
      ],
    });
    expect(chooseChartCombine(o, "Headcount", "max")).toEqual({
      combine: "max",
      combineBy: [{ field: "Hires", combine: "sum" }],
    });
    expect(combineChoice(opts(chooseChartCombine(o, "Headcount", "auto")), "Headcount")).toBe(
      "auto",
    );
  });

  it("saves each measure's way for the measures the chart draws", () => {
    const o = opts({
      combine: "max",
      combineBy: [
        { field: "Headcount", combine: "mean" },
        { field: "Exits", combine: "min" },
      ],
    });
    expect(measureCombineFields("combo", measures, o)).toEqual({
      combineBy: [{ field: "Headcount", combine: "mean" }],
    });
    expect(measureCombineFields("combo", measures, VISUAL_OPTS_DEFAULT)).toEqual({});
  });

  it("saves a lone measure's way as the chart's, so a combo turned into bars keeps it", () => {
    const o = opts({ combineBy: [{ field: "Headcount", combine: "mean" }] });
    expect(measureCombineFields("bar", ["Headcount"], o)).toEqual({ combine: "mean" });
    expect(measureCombineFields("bar", ["Hires"], o)).toEqual({});
    expect(measureCombineFields("bar", ["Hires"], opts({ combine: "max" }))).toEqual({
      combine: "max",
    });
  });

  it("saves nothing where rows are not combined, or no measure is chosen", () => {
    const o = opts({ combine: "mean", combineBy: [{ field: "Hires", combine: "sum" }] });
    expect(measureCombineFields("pareto", ["Hires"], o)).toEqual({});
    expect(measureCombineFields("scatter", measures, o)).toEqual({});
    expect(measureCombineFields("combo", [], o)).toEqual({});
  });

  it("offers one menu per measure where the chart draws several", () => {
    const html = (combineMeasures: { field: string; auto?: "sum" | "latest" }[]) =>
      renderToStaticMarkup(
        createElement(BiVisualOptions, {
          type: "combo",
          opts: VISUAL_OPTS_DEFAULT,
          setOpts: () => {},
          columns: [],
          combineMeasures,
        }),
      );
    const several = html([
      { field: "Hires", auto: "sum" },
      { field: "Headcount", auto: "latest" },
    ]);
    expect(several).toContain('aria-label="Combine rows: Hires"');
    expect(several).toContain('aria-label="Combine rows: Headcount"');
    expect(several).not.toContain('aria-label="Combine rows"');
    expect(several).toContain("Each measure on its own.");
    const one = html([{ field: "Hires", auto: "sum" }]);
    expect(one).toContain('aria-label="Combine rows"');
    expect(one).not.toContain("Combine rows: Hires");
    expect(one).not.toContain("Each measure on its own.");
    expect(html([])).toContain('aria-label="Combine rows"');
  });

  it("saves the measures' ways after the measures are known", () => {
    const src = fs.readFileSync("src/components/bi/BiBuilderPane.tsx", "utf8");
    const extras = src.indexOf("analytics.extraMeasures = extraMeasures;");
    const fields = src.indexOf("measureCombineFields(");
    expect(extras).toBeGreaterThan(0);
    expect(fields).toBeGreaterThan(extras);
    expect(src).toContain("measureFieldsOf({ ...spec, ...analytics } as Record<string, unknown>)");
    // Assigned to the chart being saved, not only worked out.
    expect(src).toMatch(/Object\.assign\(\s*analytics,\s*measureCombineFields\(/);
  });

  // FOUND IN R577's UI test: the preview kept "latest date" for headcount
  // after Average was chosen for it; the chart's combiner was kept while
  // only a measure's own way changed.
  it("redraws its preview when one measure's way changes", () => {
    const src = fs.readFileSync("src/components/bi/BiChartRender.tsx", "utf8");
    expect(src).toContain("const combineByKey = JSON.stringify(chart.combineBy ?? null);");
    const memo = src.slice(src.indexOf("const combiner = useMemo("));
    const deps = memo.slice(0, memo.indexOf(");")).match(/\[([^\]]*)\],?\s*$/);
    expect(deps?.[1].split(",").map((s) => s.trim())).toEqual([
      "rows",
      "queryColumns",
      "chart.format",
      "chart.combine",
      "combineByKey",
    ]);
  });
});
