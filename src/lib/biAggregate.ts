// Aggregation pushdown: compile a chart spec into a GROUP BY query so the
// DATABASE aggregates instead of the browser.
//
// WHY THIS EXISTS. A widget's snapshot is capped (WIDGET_ROW_CAP), and the
// renderer sums duplicate categories client-side (aggregateByField /
// pivotSeries in BiChartRender). Together those mean a chart over a table
// larger than the cap silently shows the sum of an ARBITRARY subset and
// presents it as the total — no error, just a wrong number. Pushing the
// GROUP BY into SQL returns one row per category instead of N raw rows, so the
// totals are complete and the cap stops mattering.
//
// WHY IT IS SAFE TO WRAP. `SUM(x) ... GROUP BY k` over rows whose `k` is
// already unique returns exactly the input, so wrapping SQL that already
// aggregates is a no-op. And because the default aggregate (`sum`) is the same
// one the renderer applies to duplicates, a pushed-down chart agrees with the
// pre-pushdown chart wherever the old one was reading complete data. The
// renderer needs no changes: aggregating already-unique keys is idempotent.
//
// SECURITY. Field names arrive from a stored chart spec, which may have been
// authored by a model. Every dimension and measure must (a) match a strict
// identifier pattern and (b) appear in the base query's result columns —
// otherwise the whole plan is refused (`null`) and the caller falls back to the
// existing un-aggregated path. Nothing is ever interpolated unchecked, and the
// aggregate function comes from a fixed map, never from input.
import type { ChartSpec } from "@/lib/biAgent";
import type { Combiner } from "@/lib/biCombine";
import type { SqlDialect } from "@/lib/semanticLayer";

export type MeasureAgg = "sum" | "avg" | "min" | "max" | "count" | "count_distinct";

export type AggPlan = {
  /** GROUP BY columns, in output order. */
  dims: string[];
  measures: { field: string; agg: MeasureAgg }[];
};

/** SQL template per aggregate. The only place an aggregate name is produced. */
const AGG_SQL: Record<MeasureAgg, (col: string) => string> = {
  sum: (c) => `SUM(${c})`,
  avg: (c) => `AVG(${c})`,
  min: (c) => `MIN(${c})`,
  max: (c) => `MAX(${c})`,
  count: (c) => `COUNT(${c})`,
  count_distinct: (c) => `COUNT(DISTINCT ${c})`,
};

export function isMeasureAgg(v: unknown): v is MeasureAgg {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(AGG_SQL, v);
}

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const BACKTICK_DIALECTS = new Set<SqlDialect>(["alasql", "bigquery", "mysql", "databricks"]);

/** Quote an identifier that has ALREADY been validated against IDENT_RE. */
export function quoteIdent(name: string, dialect: SqlDialect): string {
  return BACKTICK_DIALECTS.has(dialect) ? `\`${name}\`` : `"${name}"`;
}

/**
 * Chart types whose renderer sums duplicate category keys.
 *
 * Deliberately derived from what BiChartRender actually does (the call sites of
 * `aggregateByField` / `pivotSeries`), not from what seems aggregatable. Types
 * that need raw rows — table, scatter, boxplot, wordcloud — or that aggregate
 * inside their own sub-renderer are absent, so they keep today's behaviour
 * untouched.
 *
 * `kpi` and `gauge` are deliberately EXCLUDED even though they look like the
 * obvious case: they read `rows[0]`, so pushing down a SUM would change the
 * number an existing dashboard displays. That is a semantic change, not a
 * truncation fix, and belongs in its own opt-in.
 */
const AGGREGATABLE = new Set([
  "bar",
  "scolumn",
  "hbar",
  "line",
  "area",
  "shbar",
  "radar",
  "pie",
  "funnel",
  "waterfall",
  "treemap",
  "combo",
  // R502 visuals whose renderers add up duplicate keys (paretoRows,
  // calendarCells, the pictogram's sums, each small multiple's panel since
  // R507), added in R507 so their totals are complete under the snapshot cap.
  // Radial bars and pins on a road draw row by row and stay out.
  "pareto",
  "calendar",
  "pictogram",
  "smallmultiples",
]);

export function isAggregatableChart(chart: ChartSpec | null | undefined): boolean {
  return !!chart && AGGREGATABLE.has(chart.type);
}

/**
 * Derive the GROUP BY plan for a chart, or null when it must see raw rows.
 *
 * `preserve` lists columns that must survive aggregation because something
 * downstream filters on them client-side — dashboard filter columns, and the
 * drill hierarchy. Dropping one of those would not error: `filterWidgetRows`
 * skips columns it cannot find, so the filter would silently stop narrowing the
 * widget. Keeping them as dimensions is what makes pushdown invisible to the
 * rest of the dashboard.
 */
export function aggregationPlan(
  chart: ChartSpec | null | undefined,
  opts?: {
    preserve?: string[];
    /**
     * How each measure's rows combine (R574), so the database does what the
     * chart would: AVG for an average, MIN and MAX for those. Without it,
     * everything is summed, as before.
     */
    combiner?: Combiner;
  },
): AggPlan | null {
  if (!chart || !AGGREGATABLE.has(chart.type)) return null;

  const c = chart as ChartSpec & Record<string, unknown>;
  const agg: MeasureAgg = isMeasureAgg(c.measureAgg) ? c.measureAgg : "sum";

  const dims: string[] = [];
  const measures: { field: string; agg: MeasureAgg }[] = [];
  const addDim = (v: unknown) => {
    if (typeof v === "string" && v && !dims.includes(v)) dims.push(v);
  };

  const addMeasure = (f: unknown) => {
    if (typeof f === "string" && f && !measures.some((m) => m.field === f)) {
      measures.push({ field: f, agg });
    }
  };

  if (chart.type === "combo") {
    addDim(chart.xField);
    // Independent measures share one category axis. The ones beyond the
    // first bar and line (R506) were left out of the GROUP BY until R507, so
    // a refresh dropped their columns and the combo lost those series.
    for (const f of [chart.barField, chart.lineField, ...(chart.extraMeasures ?? [])]) {
      addMeasure(f);
    }
  } else if (chart.type === "pie" || chart.type === "funnel") {
    addDim(chart.nameField);
    addMeasure(chart.valueField);
  } else if (chart.type === "treemap") {
    addDim(chart.nameField);
    addMeasure(chart.valueField);
    // The tile colour (R505) is summed per tile by the renderer too; without
    // it in the GROUP BY a refresh dropped the column and the colour with it.
    addMeasure(chart.colorMeasure);
  } else if (chart.type === "pareto" || chart.type === "pictogram") {
    addDim(chart.categoryField);
    addMeasure(chart.valueField);
  } else if (chart.type === "calendar") {
    addDim(chart.dateField);
    addMeasure(chart.valueField);
  } else if (chart.type === "smallmultiples") {
    addDim(chart.xField);
    addDim(chart.splitField);
    addMeasure(chart.yField);
  } else {
    // bar / scolumn / hbar / line / area / shbar / radar
    addDim((c as { xField?: string }).xField);
    addDim((c as { seriesField?: string }).seriesField);
    measures.push({ field: (c as { yField: string }).yField, agg });
    // More measures drawn beside it (R499) must survive the GROUP BY, or the
    // wrapped query drops their columns and the chart loses its series.
    if (!(c as { seriesField?: string }).seriesField) {
      for (const f of chart.extraMeasures ?? []) {
        if (typeof f === "string" && f && !measures.some((m) => m.field === f)) {
          measures.push({ field: f, agg });
        }
      }
    }
  }

  // The drill hierarchy swaps which field is the category, so every level has
  // to be in the result or drilling down lands on a missing column.
  for (const f of chart.drillFields ?? []) addDim(f);
  for (const f of opts?.preserve ?? []) addDim(f);

  if (measures.length === 0 || dims.length === 0) return null;
  // A field used as both a dimension and a measure cannot be both grouped and
  // aggregated; refuse rather than emit SQL the database will reject.
  if (measures.some((m) => dims.includes(m.field))) return null;
  return combinePlan({ dims, measures }, chart, isMeasureAgg(c.measureAgg), opts?.combiner);
}

/**
 * The aggregate each measure takes in SQL, as the chart would combine it
 * (R574). Over `AVG(infant_mortality_per_1k) AS mortality` per region and
 * year, a bar per region summed the years in the database: the builder's
 * preview averaged them, and the widget showed them added up once refreshed.
 *
 * A level such as headcount needs its latest date's rows, which a GROUP BY
 * cannot pick. With the date among the groups every group has one date and
 * adds up; without it the plan is refused and the chart combines the rows.
 *
 * A Pareto chart and a pictogram show parts of a whole and keep adding up, as
 * they do on screen. An aggregate the spec names itself is left as it is.
 */
function combinePlan(
  plan: AggPlan,
  chart: ChartSpec,
  named: boolean,
  combiner: Combiner | undefined,
): AggPlan | null {
  if (!combiner || named || chart.type === "pareto" || chart.type === "pictogram") return plan;
  const measures: AggPlan["measures"] = [];
  for (const m of plan.measures) {
    const how = combiner.how(m.field);
    if (how === "latest") {
      const period = combiner.period();
      if (period === null || !plan.dims.includes(period)) return null;
      measures.push(m);
    } else {
      measures.push({ field: m.field, agg: how === "mean" ? "avg" : how });
    }
  }
  return { dims: plan.dims, measures };
}

/**
 * Render the aggregate SELECT list + GROUP BY for a plan, or null if any field
 * fails validation.
 *
 * Measures are aliased back to their ORIGINAL names so the chart spec — which
 * refers to `yField: "revenue"` — keeps working without rewriting the spec.
 */
export function renderAggregateClauses(
  plan: AggPlan,
  columns: string[],
  dialect: SqlDialect,
): { select: string; groupBy: string } | null {
  // Case-insensitive membership: warehouses fold case differently, and the
  // stored spec may not match the result column's casing exactly.
  const byLower = new Map<string, string>();
  for (const c of columns) {
    if (typeof c === "string") byLower.set(c.toLowerCase(), c);
  }
  const resolve = (field: string): string | null => {
    if (!IDENT_RE.test(field)) return null;
    return byLower.get(field.toLowerCase()) ?? null;
  };

  const dimSql: string[] = [];
  for (const d of plan.dims) {
    const actual = resolve(d);
    // Unknown or unsafe column → refuse the whole plan. Emitting a partial
    // GROUP BY would change the grain and quietly alter the numbers.
    if (!actual || !IDENT_RE.test(actual)) return null;
    dimSql.push(quoteIdent(actual, dialect));
  }

  const selectParts = [...dimSql];
  for (const m of plan.measures) {
    const actual = resolve(m.field);
    if (!actual || !IDENT_RE.test(actual)) return null;
    if (!isMeasureAgg(m.agg)) return null;
    const col = quoteIdent(actual, dialect);
    selectParts.push(`${AGG_SQL[m.agg](col)} AS ${quoteIdent(actual, dialect)}`);
  }

  return { select: selectParts.join(", "), groupBy: dimSql.join(", ") };
}
