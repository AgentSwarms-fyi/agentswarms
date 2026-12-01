// How one measure's rows become one value wherever several of them meet: in a
// bar, a slice or a point that more than one row shares, and in a period of a
// period-over-period narrative or a KPI tile (R574).
//
// Charts and periods used to add those rows up whatever the column was. The
// Global Health sample's infant mortality is an average per region and year;
// charted by region it added twenty-three years of averages together, and its
// "change" narrative compared six regions' averages added up. The People
// sample's headcount by department added eighteen months of the same people.
//
// The answer is read the way a table's totals row reads a column (R567–R573):
// what the widget's own query computes it with first, then its name, then its
// values.
// - An average, a rate or a rating is averaged.
// - MIN and MAX keep the lowest and the highest.
// - A level (headcount, a balance) or a running total takes its latest date's
//   rows, added up: a department's headcount across its locations.
// - Everything else adds up exactly as before.
//
// Pure, so the dashboard, the public pages, the PDFs and the narratives share it.
import {
  isPreAggregated,
  isRunningTotal,
  latestPeriod,
  periodColumn,
  periodOrder,
  rateColumns,
  ratingColumns,
  stockColumns,
} from "@/lib/biColumnKinds";
import type { QueryColumns } from "@/lib/biQueryColumns";

export type Combine = "sum" | "mean" | "min" | "max" | "latest";

/** Each way, as the builder's "Combine rows" menu names it (R575). */
export const COMBINE_LABELS: Record<Combine, string> = {
  sum: "Add up",
  mean: "Average",
  min: "Lowest",
  max: "Highest",
  latest: "Latest date",
};

export function isCombine(v: unknown): v is Combine {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(COMBINE_LABELS, v);
}

export type CombineOptions = {
  /** What the widget's query says each column is (R573). */
  queryColumns?: QueryColumns;
  /** The measure is shown under a Percent format: a rate or a share. */
  percent?: boolean;
  /**
   * The chart's own "Combine rows" setting (R575). It outranks every rule:
   * a column of averages uploaded under a plain name says nothing to them.
   */
  fixed?: Combine;
  /**
   * Each measure's own setting, where a chart draws several (R577). It
   * outranks `fixed`: a combo of sales and a column of averages adds up one
   * and averages the other.
   */
  fixedBy?: ReadonlyMap<string, Combine>;
};

/**
 * One measure's own "Combine rows" (R577), as a chart stores it. A list, not
 * an object keyed by column: a column may be called "constructor".
 */
export type MeasureCombine = { field: string; combine: Combine };

/**
 * The measures' own settings from a stored spec, which may carry anything.
 * An entry without a column or a known way is left out; the first entry for
 * a column stands.
 */
export function combineByOf(v: unknown): Map<string, Combine> {
  const out = new Map<string, Combine>();
  if (!Array.isArray(v)) return out;
  for (const e of v) {
    if (!e || typeof e !== "object") continue;
    const { field, combine } = e as { field?: unknown; combine?: unknown };
    if (typeof field !== "string" || field === "" || !isCombine(combine)) continue;
    if (!out.has(field)) out.set(field, combine);
  }
  return out;
}

/**
 * The options a chart's own spec gives: its Percent format and its "Combine
 * rows" setting, which a stored spec may carry as anything (R575), for the
 * chart and for each of its measures (R577).
 */
export function chartCombine(
  chart: { format?: unknown; combine?: unknown; combineBy?: unknown } | null | undefined,
  queryColumns?: QueryColumns,
): CombineOptions {
  const opts: CombineOptions = {
    queryColumns,
    percent: chart?.format === "percent",
    fixed: isCombine(chart?.combine) ? chart.combine : undefined,
  };
  const by = combineByOf(chart?.combineBy);
  if (by.size > 0) opts.fixedBy = by;
  return opts;
}

/**
 * The measure a chart's "Combine rows" applies to first, for the builder to
 * say what Automatic reads it as (R575). The value comes before the y field:
 * a heatmap's y field is its rows, a dimension. FOUND IN R575's UI test: the
 * builder named a heatmap of infant mortality "Automatic · add up", reading
 * its region column, while the heatmap itself averaged.
 */
export function measureFieldOf(chart: Record<string, unknown> | null | undefined): string | null {
  if (!chart) return null;
  for (const key of ["valueField", "yField", "barField"]) {
    const f = chart[key];
    if (typeof f === "string" && f.length > 0) return f;
  }
  return null;
}

/**
 * Every measure whose rows a chart combines, in the order the builder lists
 * them (R577): the value, a combo's line, then the measures drawn beside
 * them. A spec carries `extraMeasures` only where they are drawn.
 */
export function measureFieldsOf(chart: Record<string, unknown> | null | undefined): string[] {
  if (!chart) return [];
  const out: string[] = [];
  const add = (f: unknown) => {
    if (typeof f === "string" && f !== "" && !out.includes(f)) out.push(f);
  };
  add(measureFieldOf(chart));
  if (chart.type === "combo") add(chart.lineField);
  if (Array.isArray(chart.extraMeasures)) chart.extraMeasures.forEach(add);
  return out;
}

/**
 * How a measure's rows combine: the measure's own setting, then the chart's,
 * then the query's aggregate, then the column's name, then its values. The
 * same order `measureKindFor` ranks a narrative by, so a chart and the
 * sentence under it cannot disagree about what the column is.
 */
export function combineOf(
  field: string,
  rows: Record<string, unknown>[],
  opts: CombineOptions = {},
): Combine {
  const own = opts.fixedBy?.get(field) ?? opts.fixed;
  if (own) return own;
  const q = opts.queryColumns?.get(field);
  if (q?.kind === "min") return "min";
  if (q?.kind === "max") return "max";
  if (q && q.kind !== "sum") return "mean";
  if (isRunningTotal(field)) return "latest";
  if (isPreAggregated(field) || opts.percent) return "mean";
  if (rateColumns(rows, [field]).size > 0) return "mean";
  if (ratingColumns(rows, [field]).size > 0) return "mean";
  if (stockColumns(rows, [field]).stocks.size > 0) return "latest";
  return "sum";
}

/**
 * Where a relabelled date keeps its original value. A chart grouped by month
 * or quarter relabels the rows' dates, and "latest" still needs to know which
 * day in the quarter came last.
 */
export const PERIOD_AT = "__at";

/**
 * Every measure of one chart's rows, each read once. `period` is the column
 * that dates the rows when its values sort (R571), or null; "latest" reads it.
 */
export type Combiner = {
  how: (field: string) => Combine;
  period: () => string | null;
};

/** Everything adds up: how charts combined rows before R574. */
export const ADD_UP: Combiner = { how: () => "sum", period: () => null };

export function measureCombiner(
  rows: Record<string, unknown>[],
  opts: CombineOptions = {},
): Combiner {
  const seen = new Map<string, Combine>();
  let period: string | null | undefined;
  return {
    how(field) {
      let c = seen.get(field);
      if (c === undefined) {
        c = combineOf(field, rows, opts);
        seen.set(field, c);
      }
      return c;
    },
    period() {
      if (period === undefined) {
        const p = periodColumn(rows);
        period = p !== null && latestPeriod(rows, p) !== undefined ? p : null;
      }
      return period;
    },
  };
}

/**
 * One group's values combined.
 *
 * "latest" with `dated` keeps the rows at the group's latest date and adds
 * them up; a row without a date is left out. Without a date column the last
 * row stands, in the query's order: what `totalsByCategory` does (R571).
 */
export class Combined {
  /** Values taken: every one, or those at the latest date. */
  n = 0;
  /** The latest date's value as written, for "latest". */
  atRaw: unknown = undefined;
  /** "latest" saw more than one date, so some rows were left out. */
  spanned = false;
  private total = 0;
  private at: number | string | null = null;

  constructor(
    readonly how: Combine,
    private readonly dated = false,
  ) {}

  add(v: number, when?: unknown): void {
    if (this.how === "latest") {
      if (!this.dated) {
        this.total = v;
        this.n = 1;
        return;
      }
      const at = periodOrder(when);
      if (at === null) return;
      if (this.at !== null && at !== this.at) this.spanned = true;
      if (this.at === null || at > this.at) {
        this.at = at;
        this.atRaw = when;
        this.total = v;
        this.n = 1;
      } else if (at === this.at) {
        this.total += v;
        this.n++;
      }
      return;
    }
    if (this.n === 0) this.total = v;
    else if (this.how === "min") this.total = Math.min(this.total, v);
    else if (this.how === "max") this.total = Math.max(this.total, v);
    else this.total += v;
    this.n++;
  }

  /** The combined value; null when no value was taken. */
  get value(): number | null {
    if (this.n === 0) return null;
    return this.how === "mean" ? this.total / this.n : this.total;
  }
}

/** The words a tooltip adds to a combined value, or "" when rows were added up. */
export function combinedNote(how: Combine, n: unknown, at?: unknown): string {
  const count = typeof n === "number" ? n : 0;
  if (how === "latest") {
    if (at === undefined || at === null || at === "") return "";
    const when = at instanceof Date ? at.toISOString().slice(0, 10) : String(at).slice(0, 10);
    return `latest, ${when}`;
  }
  if (count < 2) return "";
  if (how === "mean") return `average of ${count}`;
  if (how === "min") return `lowest of ${count}`;
  if (how === "max") return `highest of ${count}`;
  return "";
}
