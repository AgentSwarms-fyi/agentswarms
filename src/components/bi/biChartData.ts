import type { BiNumberFormat } from "@/lib/biAgent";
import { Combined, PERIOD_AT, combinedNote, type Combine, type Combiner } from "@/lib/biCombine";

/**
 * XAxis props for a CATEGORY axis, so labels are never silently dropped.
 *
 * Recharts defaults to `interval="preserveEnd"`, which hides ticks that would
 * overlap. On a chart of eight return reasons that rendered SIX labels and two
 * unlabelled bars — and nothing on screen said a label was missing, so the
 * reader cannot tell which bar is which and has no reason to suspect it.
 * Crowding is a visible problem; a dropped label is an invisible one.
 *
 * So `interval={0}` always, and when the labels cannot fit flat, angle them
 * and give the axis the height to hold them. Truncation is the last resort —
 * the full value is still in the tooltip.
 *
 * Exported for tests: the thresholds are the whole behaviour, and they are not
 * observable from a rendered chart without measuring pixels.
 */
export function categoryAxis(
  values: unknown[],
  tickSize: number,
  /**
   * The plot's width in px, when the chart has measured it (R505). Without
   * it, 640px — a typical widget. A third-width card is about 300px, and
   * judged at 640 its five labels were left flat and printed over each other.
   */
  plotWidth = 640,
): {
  interval: 0;
  angle?: number;
  textAnchor?: "end";
  height?: number;
  tickFormatter?: (v: unknown) => string;
  /**
   * Extra left margin the CHART needs, in px — not an XAxis prop.
   *
   * An angled label is anchored at its end and runs up and to the LEFT, so the
   * first one overhangs the plot area. With margin.left of 0 it was clipped:
   * measured 12px of "Wrong item shipped" cut off, which rendered as
   * "rong item shipped" — a label that is present, wrong, and looks
   * deliberate. Spread the axis props onto XAxis and pass this to the chart's
   * margin.
   */
  leftMargin: number;
} {
  const labels = values.map((v) => (v == null ? "" : String(v)));
  const longest = labels.reduce((m, l) => Math.max(m, l.length), 0);
  // Rough advance width for the tick font — enough to decide "does this fit",
  // which is all that is needed. Measuring text properly would mean a canvas
  // and a layout pass for a decision with two outcomes.
  const approxCharPx = tickSize * 0.62;
  // Recharts gives each category an equal slice; a label fits flat when it is
  // narrower than its slice. 640px is the typical widget width — deliberately
  // pessimistic, because guessing "it fits" is what produced the bug — unless
  // the chart has measured its own.
  const sliceWidth = Math.max(40, plotWidth) / Math.max(1, labels.length);
  const fitsFlat = longest * approxCharPx <= sliceWidth;

  const truncate =
    longest > MAX_TICK_CHARS
      ? (v: unknown) => {
          const s = v == null ? "" : String(v);
          return s.length > MAX_TICK_CHARS ? `${s.slice(0, MAX_TICK_CHARS - 1)}…` : s;
        }
      : undefined;

  if (fitsFlat)
    return { interval: 0, leftMargin: 0, ...(truncate ? { tickFormatter: truncate } : {}) };

  // Angled. Height has to cover the label's vertical extent at 35°, or the
  // axis clips them instead — which is the same invisible failure in a new
  // costume.
  const shown = Math.min(longest, MAX_TICK_CHARS);
  const labelPx = shown * approxCharPx;
  const height = Math.min(110, Math.round(labelPx * Math.sin(Math.PI / 5)) + 24);

  // How far the FIRST label reaches left of its tick, minus the room already
  // there: the Y axis (48px) plus half a category slice. Derived rather than
  // guessed — with eight categories this yields 12px, which is exactly what
  // was measured as clipped.
  const reach = labelPx * Math.cos(Math.PI / 5);
  const roomBeforeFirstTick = 48 + sliceWidth / 2;
  const leftMargin = Math.min(48, Math.max(0, Math.round(reach - roomBeforeFirstTick)));

  return {
    interval: 0,
    angle: -35,
    textAnchor: "end",
    height,
    leftMargin,
    ...(truncate ? { tickFormatter: truncate } : {}),
  };
}

/** Categorical palette — calm, print-safe, colorblind-aware. */
export const PIE_COLORS = [
  "#4E79A7",
  "#F28E2B",
  "#59A14F",
  "#E15759",
  "#76B7B2",
  "#EDC948",
  "#B07AA1",
  "#9DA79E",
];

/**
 * The palette as the screen draws it: each slot a custom property a
 * dashboard's theme can set (biDashboards DASH_PALETTES), falling back to the
 * Classic colour. The PDF keeps PIE_COLORS: it draws outside the canvas.
 */
export const SERIES_COLORS = PIE_COLORS.map((c, i) => `var(--bi-s${i + 1}, ${c})`);

/** Coerce a value to a finite number — SQL results often carry numerics as
 * strings (warehouse drivers, CSV columns), which must still format/plot. */
export function toBiNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function fmtBiNumber(v: unknown): string {
  const n = toBiNumber(v);
  if (n === null) return String(v ?? "");
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  if (Number.isInteger(n)) return n.toString();
  return n.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * fmtBiNumber plus the chart's value format:
 *   currency → locale-aware with the widget's currency code ("€1.2M", "¥5万"…)
 *   percent  → "12.3%": 12.3 formats as 12.3%, and with percentOf "ratio"
 *              (R512) 0.123 does too. BiChartRender resolves percentOf from
 *              the rows when a chart does not say, so a margin returned as a
 *              ratio no longer prints "0.12%".
 * `decimals` pins the fraction digits; otherwise large values use compact
 * notation and small ones show up to two trimmed decimals.
 */
export function fmtBiValue(v: unknown, opts?: BiNumberFormat | BiFormatOptions): string {
  const o: BiFormatOptions = typeof opts === "string" ? { format: opts } : (opts ?? {});
  const n = toBiNumber(v);
  if (n === null) return fmtBiNumber(v);
  const decimals =
    typeof o.decimals === "number" && o.decimals >= 0
      ? Math.min(4, Math.round(o.decimals))
      : undefined;
  if (o.format === "currency") {
    const compact = decimals === undefined && Math.abs(n) >= 10_000;
    return intlNumber(n, {
      style: "currency",
      currency: (o.currency || "USD").toUpperCase(),
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: decimals ?? (compact ? 2 : 2),
      minimumFractionDigits: decimals ?? 0,
    });
  }
  if (o.format === "percent") {
    const p = o.percentOf === "ratio" ? n * 100 : n;
    const body =
      decimals === undefined
        ? fmtBiNumber(p)
        : intlNumber(p, { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
    return `${body}%`;
  }
  if (decimals !== undefined) {
    return intlNumber(n, { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
  }
  return fmtBiNumber(n);
}

/**
 * Group rows by a category field, combining the given value fields — so a
 * result with repeated categories (e.g. two "EU" rows) renders one slice /
 * bar / stage per category instead of duplicates. Value fields are coerced
 * to numbers; first-seen category order is preserved.
 *
 * Rows are ADDED UP unless the combiner says a measure is something else
 * (R574): an average is averaged, a MIN or MAX keeps the lowest or highest,
 * and a level takes its latest date. Infant mortality by region, an average
 * per region and year, added twenty-three years of averages together.
 */
export function aggregateByField(
  rows: Record<string, unknown>[],
  keyField: string,
  valueFields: string[],
  combiner?: Combiner,
): Record<string, unknown>[] {
  const hows = valueFields.map((f) => combiner?.how(f) ?? "sum");
  if (combiner && hows.some((h) => h !== "sum")) {
    return combineRows(rows, (r) => String(r[keyField]), valueFields, hows, combiner);
  }
  const order: string[] = [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const k = String(r[keyField]);
    const existing = byKey.get(k);
    if (!existing) {
      const copy: Record<string, unknown> = { ...r };
      for (const f of valueFields) {
        const n = toBiNumber(r[f]);
        if (n !== null) copy[f] = n;
      }
      byKey.set(k, copy);
      order.push(k);
      continue;
    }
    for (const f of valueFields) {
      const add = toBiNumber(r[f]);
      if (add === null) continue;
      existing[f] = (toBiNumber(existing[f]) ?? 0) + add;
    }
  }
  return order.map((k) => byKey.get(k)!);
}

/**
 * The key a combined value's note is kept under, for the tooltip: "average of
 * 23", "latest, 2025-06-01". Added-up values have none.
 */
export const combinedNoteKey = (key: string) => `__how:${key}`;

/** The note a tooltip shows beside a value, read from its chart row. */
export function combinedNoteOf(row: unknown, key: string): string {
  if (!row || typeof row !== "object") return "";
  const r = row as Record<string, unknown>;
  const note =
    r[combinedNoteKey(key)] ??
    (r.payload as Record<string, unknown> | undefined)?.[combinedNoteKey(key)];
  return typeof note === "string" ? note : "";
}

/**
 * The rows a "latest" measure is ordered by: the date a relabelled axis kept
 * (PERIOD_AT), else the column that dates the rows.
 */
export function whenOf(r: Record<string, unknown>, period: string | null): unknown {
  if (period === null) return undefined;
  return PERIOD_AT in r ? r[PERIOD_AT] : r[period];
}

function combineRows(
  rows: Record<string, unknown>[],
  keyOf: (r: Record<string, unknown>) => string,
  valueFields: string[],
  hows: Combine[],
  combiner: Combiner,
): Record<string, unknown>[] {
  const period = hows.includes("latest") ? combiner.period() : null;
  const order: string[] = [];
  const byKey = new Map<string, { row: Record<string, unknown>; acc: Combined[] }>();
  for (const r of rows) {
    const k = keyOf(r);
    let g = byKey.get(k);
    if (!g) {
      g = { row: { ...r }, acc: hows.map((h) => new Combined(h, period !== null)) };
      byKey.set(k, g);
      order.push(k);
    }
    const when = whenOf(r, period);
    for (let i = 0; i < valueFields.length; i++) {
      const v = toBiNumber(r[valueFields[i]]);
      if (v !== null) g.acc[i].add(v, when);
    }
  }
  return order.map((k) => {
    const { row, acc } = byKey.get(k)!;
    valueFields.forEach((f, i) => writeCombined(row, f, acc[i]));
    return row;
  });
}

/** A combined value onto its row, with what the tooltip says about it. */
function writeCombined(row: Record<string, unknown>, key: string, acc: Combined): void {
  const v = acc.value;
  if (v === null) return;
  row[key] = v;
  const note = combinedNote(acc.how, acc.n, acc.spanned ? acc.atRaw : undefined);
  if (note) row[combinedNoteKey(key)] = note;
}

/**
 * One value per key for a measure that does not add up (R575): a heatmap's
 * cells, a map's places, a race's frames, a rose's petals. These visuals
 * group rows themselves; null when the combiner adds the measure up, so each
 * keeps its own sum exactly as it was.
 */
export function combinedByKey(
  rows: Record<string, unknown>[],
  keyOf: (r: Record<string, unknown>) => string | null,
  valueField: string,
  combiner?: Combiner,
): Map<string, number> | null {
  const how = combiner?.how(valueField) ?? "sum";
  if (how === "sum") return null;
  const period = how === "latest" ? combiner!.period() : null;
  const acc = new Map<string, Combined>();
  for (const r of rows) {
    const k = keyOf(r);
    const v = toBiNumber(r[valueField]);
    if (k === null || v === null) continue;
    let a = acc.get(k);
    if (!a) acc.set(k, (a = new Combined(how, period !== null)));
    a.add(v, whenOf(r, period));
  }
  const out = new Map<string, number>();
  for (const [k, a] of acc) {
    const v = a.value;
    if (v !== null) out.set(k, v);
  }
  return out;
}

/**
 * Pivot long-format rows (x, series, value) into recharts' wide format:
 * one object per x with a numeric key per series (values summed, or combined
 * as the measure says: R574).
 */
export function pivotSeries(
  rows: Record<string, unknown>[],
  xField: string,
  yField: string,
  seriesField: string,
  /** More than the default 12 where each series is told apart by its own
   *  colour (R500): a race's twenty drivers, a season's teams. */
  maxSeries = MAX_SERIES,
  combiner?: Combiner,
): { data: Record<string, unknown>[]; series: string[] } {
  const how = combiner?.how(yField) ?? "sum";
  const period = how === "latest" ? combiner!.period() : null;
  const series: string[] = [];
  const byX = new Map<string, Record<string, unknown>>();
  const cells = new Map<Record<string, unknown>, Map<string, Combined>>();
  const xOrder: string[] = [];
  for (const r of rows) {
    const s = String(r[seriesField] ?? "—");
    if (!series.includes(s)) {
      if (series.length >= maxSeries) continue;
      series.push(s);
    }
    const xKey = String(r[xField]);
    if (!byX.has(xKey)) {
      byX.set(xKey, { [xField]: r[xField] });
      xOrder.push(xKey);
    }
    const entry = byX.get(xKey)!;
    if (how === "sum") {
      const v = Number(r[yField]);
      entry[s] = (Number(entry[s]) || 0) + (Number.isFinite(v) ? v : 0);
      continue;
    }
    // Combined: a missing value is a gap, not a zero to average in.
    let byS = cells.get(entry);
    if (!byS) cells.set(entry, (byS = new Map()));
    let acc = byS.get(s);
    if (!acc) byS.set(s, (acc = new Combined(how, period !== null)));
    const v = toBiNumber(r[yField]);
    if (v !== null) acc.add(v, whenOf(r, period));
  }
  for (const [entry, byS] of cells) for (const [s, acc] of byS) writeCombined(entry, s, acc);
  return { data: xOrder.map((x) => byX.get(x)!), series };
}

/**
 * Several measures over one category, each drawn as its own series (R499):
 * "Sales and Profit by month" as two lines, the way a visual takes two
 * fields in its Value slot. The rows are already wide, so the measures are
 * the series; duplicate categories combine like every other chart here.
 * Measures the rows do not carry are left out rather than drawn as zeros.
 */
export function measureSeries(
  rows: Record<string, unknown>[],
  xField: string,
  measures: string[],
  combiner?: Combiner,
): { data: Record<string, unknown>[]; series: string[] } {
  const present = measures.filter(
    (m, i) => measures.indexOf(m) === i && rows.some((r) => r && m in r),
  );
  return {
    data: aggregateByField(rows, xField, present, combiner),
    series: present.slice(0, MAX_SERIES),
  };
}

/**
 * Measures as the SPOKES of a radar, one polygon per category (R499): seven
 * skill ratings around the wheel, a polygon per player. Wide rows become long
 * ones and go through the ordinary pivot, so the radar draws them as series.
 */
export function measuresAsSpokes(
  rows: Record<string, unknown>[],
  categoryField: string,
  measures: string[],
  spokeLabel: (m: string) => string = (m) => m,
): { data: Record<string, unknown>[]; series: string[]; spokeKey: string } {
  const spokeKey = "__spoke";
  const long: Record<string, unknown>[] = [];
  for (const m of measures) {
    for (const r of rows) {
      if (!r || !(m in r)) continue;
      long.push({ [spokeKey]: spokeLabel(m), __series: r[categoryField], __value: r[m] });
    }
  }
  const p = pivotSeries(long, spokeKey, "__value", "__series");
  return { ...p, spokeKey };
}

/**
 * Each series' colour from a column of #rrggbb values (R500) — the first
 * colour seen for a series wins. A series with no usable colour is absent,
 * and draws in the palette.
 */
export function seriesColors(
  rows: Record<string, unknown>[],
  seriesField: string,
  colorField: string | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!colorField) return out;
  for (const r of rows) {
    const s = String(r[seriesField] ?? "—");
    if (out.has(s)) continue;
    const c = typeof r[colorField] === "string" ? (r[colorField] as string).trim() : "";
    if (/^#[0-9a-f]{6}$/i.test(c)) out.set(s, c);
  }
  return out;
}

/**
 * Each spoke on its own scale (R499): a spoke's values as a percentage of its
 * largest, the actual value kept under `__raw:<series>` for the tooltip.
 *
 * FOUND IN R499's UI test: on one scale, average sales (~230) next to average
 * profit (~28) and quantity (~4) drew every segment as the same thin sliver
 * along the sales spoke. Measures as spokes are different units by nature, so
 * each is read against its own maximum: the largest category reaches the rim.
 */
export function scaleSpokes(
  data: Record<string, unknown>[],
  series: string[],
): Record<string, unknown>[] {
  return data.map((row) => {
    const vals = series.map((s) => toBiNumber(row[s]));
    const max = Math.max(0, ...vals.map((v) => v ?? 0));
    const out: Record<string, unknown> = { ...row };
    series.forEach((s, i) => {
      const v = vals[i];
      out[`__raw:${s}`] = v;
      // A radar has no negative side: a loss sits at the centre, and the
      // tooltip still says what it was.
      out[s] = v === null ? null : max > 0 && v > 0 ? (v / max) * 100 : 0;
    });
    return out;
  });
}

/** Longest label we will print before truncating with an ellipsis. */
const MAX_TICK_CHARS = 18;

const MAX_SERIES = 12;

/** Options accepted by fmtBiValue — ChartSpec is structurally compatible,
 * so call sites can pass the chart itself. */
export type BiFormatOptions = {
  format?: BiNumberFormat | "number";
  /** "ratio": a percent format reads 0.14 as 14% (R512). */
  percentOf?: "ratio" | "percent";
  /** ISO 4217 code for currency (default USD). */
  currency?: string;
  /** Fixed fraction digits (0-4); undefined = auto/compact. */
  decimals?: number;
};

function intlNumber(n: number, opts: Intl.NumberFormatOptions): string {
  try {
    // Viewer's browser locale drives separators and currency symbols.
    return new Intl.NumberFormat(undefined, opts).format(n);
  } catch {
    // Bad currency codes etc. — fall back to the plain compact formatter.
    return fmtBiNumber(n);
  }
}
