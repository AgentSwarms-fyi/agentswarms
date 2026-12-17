// BI dashboards ("BI projects") — widget model, grid layout math, and
// Supabase CRUD. Dashboards are a 12-column grid of widgets; each chart
// widget stores its SQL, its source (local AlaSQL datasets or an external
// warehouse connection), and a capped snapshot of the last result so shared
// and published dashboards render without touching the owner's data sources.
import type { CSSProperties } from "react";

import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { BiTurn, ChartSpec } from "@/lib/biAgent";
import { isAggregatableChart } from "@/lib/biAggregate";
import { semanticChartSpec } from "@/lib/biSemanticCharts";
import { widgetQueryColumns, type QueryColumn } from "@/lib/biQueryColumns";
import { restateWidgetNarrative } from "@/lib/biNumericClaims";
import { restateWidgetNote } from "@/lib/biTitleClaims";
import type { ComparePeriod, SemanticFilter, SemanticQuery, TimeGrain } from "@/lib/semanticLayer";
import { publicConfig } from "@/lib/publicConfig";
import { isMissingFunction } from "@/lib/sharedDatasetList";

export const GRID_COLS = 12;
/**
 * One grid row and the gap between cards, in CSS pixels. The editor's grid
 * and the PDF of a dashboard sent on a schedule (R510) both read these, so a
 * card has the same shape in the inbox as on the screen.
 */
export const GRID_ROW_PX = 56;
export const GRID_GAP_PX = 12;

/** Fallback when nothing is configured. */
export const WIDGET_ROW_CAP_DEFAULT = 500;
/** Refuse absurd values rather than letting one widget carry a million rows. */
export const WIDGET_ROW_CAP_MAX = 100_000;

/**
 * Rows kept in a widget's snapshot.
 *
 * A snapshot is what shared links, public embeds and offline views render, and
 * it lives inside the dashboard row as JSONB — so this trades storage and load
 * time against how much raw data a browser-side sum can see. For an aggregated
 * widget (`agg_pushdown`, the default where the chart type allows it) 500 rows
 * is already far more than any readable chart needs. For a widget that sums RAW
 * rows, the cap is a correctness limit: hit it and the total is partial, which
 * is why such widgets get `truncated`.
 *
 * Set `PUBLIC_BI_SNAPSHOT_ROWS_CAP` (runtime) or `VITE_BI_SNAPSHOT_ROWS_CAP`
 * (build time) to raise it. One knob, read the same way on both sides: this
 * module runs in the browser (widgets are created there) and on the server
 * (scheduled refresh), and two constants that could disagree is exactly how
 * this codebase has been bitten before. publicConfig gives both sides the same
 * value: the server reads PUBLIC_* from its environment and renders it into
 * the page the browser reads (R464).
 */
export function widgetRowCap(): number {
  const raw = publicConfig().biSnapshotRowsCap;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return WIDGET_ROW_CAP_DEFAULT;
  return Math.min(Math.trunc(n), WIDGET_ROW_CAP_MAX);
}

export type BiWidgetSource =
  | { kind: "local" }
  | { kind: "warehouse"; connection_id: string; connection_name: string; provider: string }
  // Governed semantic-layer metric: the widget stores the metric query, and
  // refresh re-runs it against the CURRENT model definition.
  | {
      kind: "semantic";
      model: string;
      metrics: string[];
      dimensions?: string[];
      filters?: SemanticFilter[];
      /** Per-time-dimension rollup (e.g. { order_date: "month" }). */
      grains?: Record<string, TimeGrain>;
      /**
       * Period-over-period comparison, if the query had one.
       *
       * It has to be stored with the rest of the query: refresh recompiles from
       * this source, so a comparison left out here would quietly disappear on
       * the widget's next scheduled refresh — the chart keeps its columns and
       * loses its numbers.
       */
      compare?: ComparePeriod;
      /**
       * Parameter overrides pinned to THIS widget ({{name}} tokens in the
       * model's SQL). Same rule as `compare`: the widget was built from a
       * query with these values, so a refresh without them would answer the
       * model's DEFAULTS — a different question wearing the same title.
       * Absent/empty = the declared defaults, exactly as before.
       */
      params?: Record<string, string | number>;
      /**
       * The order the rows come back in (R507). A governed query has no
       * order of its own, so quarters reached a combo as 2024-10, 2024-04,
       * 2022-04. Stored for the same reason as `compare`: refresh recompiles
       * from this source.
       */
      orderBy?: SemanticOrder;
    };

/** How a governed query orders its rows. */
export type SemanticOrder = Array<{ field: string; dir?: "asc" | "desc" }>;

/**
 * The governed query a metric widget re-runs on refresh, with every part it
 * was built with (R579). The editor's Refresh used to run the SQL the query
 * was once compiled to, in the browser: a metric over a warehouse failed
 * there, and one whose definition had changed kept its old formula until the
 * next scheduled refresh.
 */
export function metricWidgetQuery(
  source: Extract<BiWidgetSource, { kind: "semantic" }>,
  limit: number,
): SemanticQuery {
  return {
    model: source.model,
    metrics: source.metrics ?? [],
    dimensions: source.dimensions ?? [],
    filters: source.filters,
    grains: source.grains,
    compare: source.compare,
    params: source.params,
    orderBy: source.orderBy,
    limit,
  };
}

/**
 * Oldest first on the first dimension rolled up by a time grain, which is the
 * order every time axis is read in; nothing when no dimension is a time.
 */
export function semanticTimeOrder(
  dimensions: string[],
  grains?: Record<string, string>,
): SemanticOrder | undefined {
  const time = dimensions.find((d) => grains?.[d]);
  return time ? [{ field: time, dir: "asc" }] : undefined;
}

/** Content of an image widget: an uploaded data-URI OR an external URL. */
export type BiImage = {
  /** data:image/... (uploaded) or an http(s) URL (e.g. a public S3 object). */
  src: string;
  /** How the image fills its card. Defaults to "contain". */
  fit?: "contain" | "cover";
  alt?: string;
  /** Optional link the image opens when clicked. */
  href?: string;
};

export type BiWidget = {
  id: string;
  kind: "chart" | "text" | "image";
  title: string;
  // chart widgets
  source?: BiWidgetSource;
  sql?: string;
  chart?: ChartSpec;
  columns?: string[];
  rows?: Record<string, unknown>[];
  /**
   * What `sql` says each column is, kept in its place on a public payload
   * (R573): "Life Expectancy" is computed with AVG, so it gets no total.
   * Only columns that do not add up are listed. Set by
   * sanitizePublicWidgets; a widget with its `sql` reads that instead.
   */
  query_columns?: Record<string, QueryColumn>;
  /**
   * Data mode (warehouse-backed widgets): "import" renders the cached `rows`
   * snapshot (fast, sampled); "direct" re-runs `sql` live against
   * the warehouse at view time for the full current truth. Default "import".
   * Public embeds/shares always render the snapshot regardless.
   */
  query_mode?: "import" | "direct";
  /**
   * Aggregate in SQL (GROUP BY on the category fields) instead of fetching raw
   * rows and summing the capped snapshot in the browser.
   *
   * Opt-in per widget, and deliberately NOT retro-enabled: switching it on can
   * change the number an existing widget displays, because that number was a
   * partial sum of however many rows fitted under the cap. New widgets default
   * to on; existing ones surface `truncated` instead so the owner can see the
   * problem and choose. See src/lib/biAggregate.ts.
   */
  agg_pushdown?: boolean;
  /**
   * The fields the widget was built from in the builder's Fields mode (R499),
   * so editing returns to them. Never on a public payload: the allow-list in
   * sanitizePublicWidgets leaves it out, as it leaves out `sql`.
   */
  field_query?: import("@/lib/biFieldQuery").FieldQuery;
  /**
   * Incremental refresh: re-query only rows whose `column` value falls inside
   * the last `days`, and keep the prior snapshot's rows outside that window.
   *
   * Whole time buckets are recomputed rather than partial aggregates merged,
   * which is what keeps every aggregate type correct (avg and count_distinct
   * cannot be merged from partials). The assumption the owner signs up for is
   * the standard one: history outside the window is immutable. A late-arriving
   * edit to an old row will not be seen until a full refresh.
   */
  incremental?: { column: string; days: number };
  /**
   * The count note currently at the END of `title`, stored verbatim.
   *
   * "Showing the top 5 of 36." is a claim about one query result, and refresh
   * replaces that result. Keeping the sentence here is what lets a refresh
   * find it again and restate it — matching on a separator would not, because
   * an owner may put an em dash in a title for their own reasons. See
   * `restateWidgetNote`.
   */
  reconcile_note?: string;
  /** Last refresh filled the snapshot to the row cap — totals may be partial. */
  truncated?: boolean;
  /**
   * Why this widget was NOT rendered to a per-viewer-scoped embed: its results
   * do not project the column the viewer is scoped by, so they cannot be
   * limited to that viewer. Set server-side by src/lib/embedViewerScope.ts; an
   * empty chart with no explanation reads as "no data", which is a different
   * and untrue statement.
   */
  withheld?: string;
  narrative?: string;
  /** Per-widget appearance (accent colour + card surface). */
  theme?: BiWidgetTheme;
  refreshed_at?: string;
  // text widgets (markdown)
  text?: string;
  /** How a text widget's markdown is set (R500); absent = the standard look. */
  textStyle?: BiTextStyle;
  // image widgets
  image?: BiImage;
  /**
   * What clicking a mark does (R503): open another page filtered to the
   * clicked value, or open a link built from it. Absent: the click filters
   * this page, as it always has. Set from the card's menu.
   */
  clickAction?: import("@/lib/biInteract").BiClickAction;
};

/**
 * What a widget's editor does not set, and so must carry from the widget it
 * edits: the appearance and the Import/Direct mode, both set from the card's
 * menu. Editors build the widget field by field, so anything left out is lost
 * — FOUND IN R500's UI test: saving an edit reset a red, large title to the
 * default look, and a Direct widget would have gone back to Import.
 */
export function editorCarried(
  initial: BiWidget | null | undefined,
): Pick<BiWidget, "theme" | "query_mode" | "clickAction"> {
  const out: Pick<BiWidget, "theme" | "query_mode" | "clickAction"> = {};
  if (initial?.theme) out.theme = initial.theme;
  if (initial?.query_mode) out.query_mode = initial.query_mode;
  if (initial?.clickAction) out.clickAction = initial.clickAction;
  return out;
}

// ── Public-surface sanitisation ──────────────────────────────────────────────
// A dashboard served to an ANONYMOUS viewer (embed iframe or published share
// link) needs enough to RENDER, not the query behind the render. `sql` is the
// raw query — internal table/column names, joins, filter values — and a
// warehouse `source` carries connection_id / connection_name / provider.
// Neither is used by the renderer (it draws from `rows` + `chart`), and both
// surfaces are world-readable by design, so allow-list the render fields.
const PUBLIC_WIDGET_FIELDS = [
  "id",
  "kind",
  "title",
  "chart",
  "columns",
  "rows",
  "narrative",
  // The reason a per-viewer embed withheld this widget. It must survive
  // sanitisation or the viewer sees an unexplained blank card.
  "withheld",
  "theme",
  "refreshed_at",
  "text",
  "textStyle",
  "image",
  // Where a click goes (R503): a page of the same dashboard or a link the
  // owner wrote. Readers of a shared dashboard follow it too.
  "clickAction",
] as const;

export function sanitizePublicWidgets(widgets: unknown): Record<string, unknown>[] {
  if (!Array.isArray(widgets)) return [];
  return (widgets as Record<string, unknown>[]).map((w) => {
    const safe: Record<string, unknown> = {};
    for (const f of PUBLIC_WIDGET_FIELDS) {
      if (w[f] !== undefined) safe[f] = w[f];
    }
    // The query stays behind; what it says about each column comes along
    // (R573), so a shared table leaves the same averages untotalled as the
    // owner's. Column names and function names only: both are on the page.
    if (typeof w.sql === "string") {
      const kinds = widgetQueryColumns({ sql: w.sql, columns: w.columns, rows: w.rows });
      if (kinds.size > 0) safe.query_columns = Object.fromEntries(kinds);
    }
    return safe;
  });
}

/** Pages carry their own widget arrays, so they need the same treatment. */
export function sanitizePublicPages(pages: unknown): unknown {
  if (!Array.isArray(pages)) return pages;
  return (pages as Record<string, unknown>[]).map((p) => ({
    ...p,
    widgets: sanitizePublicWidgets(p.widgets),
  }));
}

export type BiLayoutItem = { i: string; x: number; y: number; w: number; h: number };

export type BiDashboardRow = {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  widgets: Json;
  layout: Json;
  /** Ordered pages ({ id, name, widgets, layout }[]). Source of truth for the
   *  dashboard's content; top-level widgets/layout mirror page 1. */
  pages: Json;
  published: boolean;
  public_slug: string | null;
  published_at: string | null;
  /** Reader AI model (OpenRouter id); null = server default. */
  ai_model: string | null;
  /** Owner-defined dashboard filter definitions (BiFilterConfig[]). */
  filters: Json;
  /** Dashboard theme (background image, font) — see BiDashTheme. */
  theme: Json;
  /** Usage analytics: opens across editor, shares and embeds. */
  view_count: number;
  last_viewed_at: string | null;
  /** Optional placement: a shared workspace and/or a folder within it (or a
   *  personal folder when workspace_id is null). Both null = personal + ungrouped. */
  workspace_id: string | null;
  folder_id: string | null;
  /** Optimistic-concurrency counter — bumped on every editor content save. */
  version: number;
  created_at: string;
  updated_at: string;
};

// ── Dashboard filters & cross-filtering ────────────────────────────────
//
// Filter DEFINITIONS are persisted on the dashboard; SELECTIONS are runtime
// state. Both apply purely client-side to widget snapshots: a widget is
// affected only when it actually contains the filter's column (standard BI
// semantics), so unrelated widgets stay untouched.

export type BiFilterKind = "select" | "daterange" | "numrange";

/** Relative-date presets resolved to concrete ranges at load time. */
export type BiDatePreset = "last7" | "last30" | "last90" | "mtd" | "qtd" | "ytd";

/** A saved default selection, applied whenever a viewer opens the dashboard. */
export type BiFilterDefault = {
  values?: string[];
  from?: string;
  to?: string;
  min?: number;
  max?: number;
  /** Takes precedence over from/to — recomputed against "today" on load. */
  preset?: BiDatePreset;
};

export type BiFilterConfig = {
  id: string;
  label: string;
  column: string;
  kind: BiFilterKind;
  default?: BiFilterDefault;
};

/** Runtime selections, keyed by filter id. */
export type BiFilterState = Record<
  string,
  { values?: string[]; from?: string; to?: string; min?: number; max?: number }
>;

/** Click-to-filter: set by clicking a bar/slice; excludes its own widget. */
export type BiCrossFilter = { widgetId: string; column: string; value: string } | null;

export function parseFilters(v: Json): BiFilterConfig[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).filter(
    (f): f is BiFilterConfig =>
      !!f &&
      typeof f === "object" &&
      typeof (f as BiFilterConfig).id === "string" &&
      typeof (f as BiFilterConfig).column === "string" &&
      ((f as BiFilterConfig).kind === "select" ||
        (f as BiFilterConfig).kind === "daterange" ||
        (f as BiFilterConfig).kind === "numrange"),
  );
}

/** Concrete YYYY-MM-DD range for a relative-date preset (as of today). */
export function presetRange(preset: BiDatePreset): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = new Date();
  const to = iso(today);
  const back = (days: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - days);
    return iso(d);
  };
  switch (preset) {
    case "last7":
      return { from: back(6), to };
    case "last30":
      return { from: back(29), to };
    case "last90":
      return { from: back(89), to };
    case "mtd":
      return { from: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-01`, to };
    case "qtd": {
      const qm = Math.floor(today.getMonth() / 3) * 3 + 1;
      return { from: `${today.getFullYear()}-${pad(qm)}-01`, to };
    }
    case "ytd":
      return { from: `${today.getFullYear()}-01-01`, to };
  }
}

export const DATE_PRESETS: { id: BiDatePreset; label: string }[] = [
  { id: "last7", label: "Last 7 days" },
  { id: "last30", label: "Last 30 days" },
  { id: "last90", label: "Last 90 days" },
  { id: "mtd", label: "Month to date" },
  { id: "qtd", label: "Quarter to date" },
  { id: "ytd", label: "Year to date" },
];

/** Initial runtime state from each filter's saved default (presets resolve
 * against today, so "last 30 days" is always the CURRENT last 30 days). */
export function defaultFilterState(configs: BiFilterConfig[]): BiFilterState {
  const state: BiFilterState = {};
  for (const cfg of configs) {
    const d = cfg.default;
    if (!d) continue;
    if (cfg.kind === "select" && d.values && d.values.length > 0) {
      state[cfg.id] = { values: [...d.values] };
    } else if (cfg.kind === "daterange") {
      if (d.preset) state[cfg.id] = presetRange(d.preset);
      else if (d.from || d.to) state[cfg.id] = { from: d.from, to: d.to };
    } else if (cfg.kind === "numrange" && (d.min !== undefined || d.max !== undefined)) {
      state[cfg.id] = { min: d.min, max: d.max };
    }
  }
  return state;
}

/** Normalise any value to a comparable YYYY-MM-DD string (or null). */
export function toIsoDay(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Distinct values a "select" filter can offer, unioned across widgets. */
export function filterOptions(column: string, widgets: BiWidget[], cap = 100): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of widgets) {
    if (w.kind !== "chart" || !w.columns?.includes(column)) continue;
    for (const row of w.rows ?? []) {
      const v = row[column];
      if (v === null || v === undefined) continue;
      const s = String(v);
      if (!seen.has(s)) {
        seen.add(s);
        out.push(s);
        if (out.length >= cap) return out.sort();
      }
    }
  }
  return out.sort();
}

/** Apply dashboard filters + the cross-filter to one widget's snapshot. */
export function filterWidgetRows(
  widget: BiWidget,
  configs: BiFilterConfig[],
  state: BiFilterState,
  cross: BiCrossFilter,
): Record<string, unknown>[] {
  let rows = widget.rows ?? [];
  if (widget.kind !== "chart" || rows.length === 0) return rows;
  const cols = new Set(widget.columns ?? []);

  for (const cfg of configs) {
    if (!cols.has(cfg.column)) continue;
    const st = state[cfg.id];
    if (!st) continue;
    if (cfg.kind === "select" && st.values && st.values.length > 0) {
      const wanted = new Set(st.values);
      rows = rows.filter((r) => wanted.has(String(r[cfg.column])));
    } else if (cfg.kind === "numrange" && (st.min !== undefined || st.max !== undefined)) {
      rows = rows.filter((r) => {
        const raw = r[cfg.column];
        const n = typeof raw === "number" ? raw : raw != null ? Number(raw) : NaN;
        if (!Number.isFinite(n)) return false;
        if (st.min !== undefined && n < st.min) return false;
        if (st.max !== undefined && n > st.max) return false;
        return true;
      });
    } else if (cfg.kind === "daterange" && (st.from || st.to)) {
      rows = rows.filter((r) => {
        const day = toIsoDay(r[cfg.column]);
        if (!day) return false;
        if (st.from && day < st.from) return false;
        if (st.to && day > st.to) return false;
        return true;
      });
    }
  }

  if (cross && cross.widgetId !== widget.id && cols.has(cross.column)) {
    rows = rows.filter((r) => String(r[cross.column]) === cross.value);
  }
  return rows;
}

// ── Which charts a filter leaves as they are ─────────────────────────────
//
// FOUND IN R661. A filter narrows only the charts whose data has its column,
// which is the rule above, and nothing said so: picking Region = Europe on the
// Global Health Outcomes sample changed none of the charts on screen, and the
// page looked exactly as if the pick had done nothing. These say which charts
// a filter reaches, so the chip and each skipped card can say it.

/** Whether something is picked in this filter now. */
export function filterSelectionActive(
  cfg: BiFilterConfig,
  st: BiFilterState[string] | undefined,
): boolean {
  if (!st) return false;
  if (cfg.kind === "select") return (st.values?.length ?? 0) > 0;
  if (cfg.kind === "numrange") return st.min !== undefined || st.max !== undefined;
  return Boolean(st.from || st.to);
}

/**
 * A widget that draws rows a filter could narrow: a chart with data. Text,
 * images, Controls and ontology views hold no rows, and a chart with no
 * snapshot draws nothing, so none of them is "not filtered".
 */
function drawsRows(w: BiWidget): boolean {
  if (w.kind !== "chart") return false;
  const type = w.chart?.type;
  if (type === "ontology" || type === "controls") return false;
  return (w.rows?.length ?? 0) > 0;
}

/**
 * Whether a filter on `column` narrows this widget. The same test the two
 * paths make: filterWidgetRows matches the name exactly on a snapshot, and a
 * live Direct query widget is filtered by the server, which matches it in
 * any case (lib/biDirectQuery.ts).
 */
export function filterReachesWidget(widget: BiWidget, column: string): boolean {
  const cols = widget.columns ?? [];
  if (widget.query_mode === "direct" && widget.source?.kind === "warehouse" && widget.sql) {
    const want = column.toLowerCase();
    return cols.some((c) => c.toLowerCase() === want);
  }
  return cols.includes(column);
}

/** The charts on a page a filter on `column` narrows, and those it skips. */
export function filterReach(
  column: string,
  widgets: BiWidget[],
): { narrows: BiWidget[]; skips: BiWidget[] } {
  const narrows: BiWidget[] = [];
  const skips: BiWidget[] = [];
  for (const w of widgets) {
    if (!drawsRows(w)) continue;
    (filterReachesWidget(w, column) ? narrows : skips).push(w);
  }
  return { narrows, skips };
}

/** A filter picked now that leaves one chart as it is. */
export type BiFilterSkip = {
  /** What the filter is called on the bar. */
  label: string;
  /** The column the chart's data lacks. */
  column: string;
  /** For a click in another chart: what was clicked. */
  clicked?: string;
};

/**
 * The filters picked now, and the click filter, that leave this chart as it
 * is because its data has no column of theirs. Empty for a chart they all
 * narrow, and for anything that draws no rows.
 */
export function filtersSkipping(
  widget: BiWidget,
  configs: BiFilterConfig[],
  state: BiFilterState,
  cross: BiCrossFilter,
): BiFilterSkip[] {
  if (!drawsRows(widget)) return [];
  const out: BiFilterSkip[] = [];
  for (const cfg of configs) {
    if (!filterSelectionActive(cfg, state[cfg.id])) continue;
    if (filterReachesWidget(widget, cfg.column)) continue;
    out.push({ label: cfg.label || cfg.column, column: cfg.column });
  }
  // The chart that was clicked is the filter's source, not a chart it skips.
  if (cross && cross.widgetId !== widget.id && !filterReachesWidget(widget, cross.column)) {
    out.push({ label: cross.column, column: cross.column, clicked: cross.value });
  }
  return out;
}

/**
 * Whether the filters picked now left a chart with no rows, where it had some:
 * `before` is the chart as loaded, `after` as drawn. Only a picked filter that
 * reaches the chart counts, so a live query that came back empty on its own
 * is not blamed on a filter.
 */
export function filtersEmptied(
  before: BiWidget,
  after: BiWidget | undefined,
  configs: BiFilterConfig[],
  state: BiFilterState,
  cross: BiCrossFilter,
): boolean {
  if (!drawsRows(before) || (after?.rows?.length ?? 0) > 0) return false;
  const drawn = after ?? before;
  return (
    configs.some(
      (cfg) => filterSelectionActive(cfg, state[cfg.id]) && filterReachesWidget(drawn, cfg.column),
    ) ||
    (cross !== null && cross.widgetId !== before.id && filterReachesWidget(drawn, cross.column))
  );
}

/**
 * What a skipped chart's "Not filtered" chip says, and its tooltip: one
 * filter is named on the chip, more are counted; the tooltip says why for each.
 */
export function unfilteredNote(skips: BiFilterSkip[]): { chip: string; why: string } | null {
  if (skips.length === 0) return null;
  const names = [...new Set(skips.map((s) => s.label))];
  const chip =
    names.length === 1 ? `Not filtered by ${names[0]}` : `Not filtered by ${names.length} filters`;
  const why = skips
    .map((s) =>
      s.clicked !== undefined
        ? `Clicking ${s.clicked} in another chart does not narrow this one: its data has no ${s.column} column.`
        : `The ${s.label} filter does not narrow this chart: its data has no ${s.column} column.`,
    )
    .join("\n");
  return { chip, why };
}

/**
 * What a filter's chip says about its reach on this page: how many of the
 * charts it narrows, and which it leaves as they are. Null when the page has
 * no chart with data.
 */
export function filterReachNote(
  column: string,
  widgets: BiWidget[],
  titleOf: (w: BiWidget) => string = (w) => w.title,
): { line: string; skipped: string[] } | null {
  const { narrows, skips } = filterReach(column, widgets);
  const total = narrows.length + skips.length;
  if (total === 0) return null;
  const charts = total === 1 ? "chart" : "charts";
  const line =
    skips.length === 0
      ? `Narrows every ${total === 1 ? "chart" : `one of the ${total} charts`} on this page.`
      : narrows.length === 0
        ? `Narrows none of the ${total} ${charts} on this page: none has a ${column} column.`
        : `Narrows ${narrows.length} of the ${total} ${charts} on this page. Not these, which have no ${column} column:`;
  // Named only when some are narrowed: "none of the 5" needs no list of five.
  const skipped = narrows.length === 0 ? [] : skips.map((w) => titleOf(w) || "Untitled chart");
  return { line, skipped };
}

// ── Row-level security (grant row filters) ───────────────────────────────

/** A mandatory row scope attached to a dashboard share grant. */
export type BiRowFilter = { column: string; values: string[] };

/**
 * Merge the viewer's applicable grants into the row filters to enforce.
 * Returns null (unrestricted) when the viewer has no grants — the owner —
 * or when at least one applicable grant carries no filter: an unrestricted
 * grant always wins over a filtered one, matching permissive-union RLS.
 */
export function mergeGrantRowFilters(grants: { row_filter: Json | null }[]): BiRowFilter[] | null {
  if (grants.length === 0) return null;
  const filters: BiRowFilter[] = [];
  for (const g of grants) {
    const rf = g.row_filter as { column?: unknown; values?: unknown } | null;
    // No filter at all = a deliberately unrestricted grant, and one of those
    // makes every narrower grant moot. ONLY null/undefined counts as absent:
    // any other value is a filter that is present and unreadable, which falls
    // through to the unsatisfiable case below. (`typeof null === "object"`, so
    // the null check has to come first either way.)
    if (rf == null) return null;
    const column = typeof rf.column === "string" ? rf.column.trim() : "";
    const values = Array.isArray(rf.values)
      ? rf.values.map((v) => String(v)).filter((s) => s !== "")
      : [];
    // A filter that is PRESENT but unusable is a different thing, and reading
    // it as "unrestricted" would let a malformed row widen access. An empty
    // values list is the unsatisfiable filter both consumers already fail
    // closed on: applyRowFilters keeps no row, buildDirectQuerySql emits
    // WHERE 1=0. Unreachable through iamCreateGrant, which requires a non-empty
    // column and at least one value — but enforcement should not depend on the
    // writer having been careful.
    filters.push(column ? { column, values } : { column: "", values: [] });
  }
  return filters;
}

/**
 * The columns a viewer may NOT see, given every grant that applies to them.
 *
 * Union-of-access semantics, like the rest of IAM: a column is hidden only
 * when EVERY applicable grant hides it — one unrestricted grant (directly or
 * via any group) makes the whole dashboard visible, so masks on other grants
 * change nothing. Matching is case-insensitive because SQL result columns
 * arrive in whatever case the dialect produced.
 */
export function intersectColumnMasks(masks: unknown[]): string[] {
  let acc: Set<string> | null = null;
  for (const m of masks) {
    const mask = Array.isArray(m)
      ? m.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
      : [];
    if (mask.length === 0) return [];
    const set = new Set<string>(mask);
    if (acc === null) {
      acc = set;
    } else {
      const next = new Set<string>();
      for (const c of acc) if (set.has(c)) next.add(c);
      acc = next;
    }
    if (acc.size === 0) return [];
  }
  return acc ? [...acc] : [];
}

/** Drop masked columns from a result — both the column list and every row. */
export function applyColumnMask(
  columns: string[],
  rows: Record<string, unknown>[],
  mask: string[],
): { columns: string[]; rows: Record<string, unknown>[] } {
  if (mask.length === 0) return { columns, rows };
  const hidden = new Set(mask.map((c) => c.toLowerCase()));
  const keptColumns = columns.filter((c) => !hidden.has(c.toLowerCase()));
  const keptRows = rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      if (!hidden.has(k.toLowerCase())) out[k] = v;
    }
    return out;
  });
  return { columns: keptColumns, rows: keptRows };
}

/** applyColumnMask across a widgets array (pure; non-chart widgets untouched). */
export function maskWidgets(widgets: unknown, mask: string[]): unknown {
  if (!Array.isArray(widgets) || mask.length === 0) return widgets;
  return widgets.map((w) => {
    if (!w || typeof w !== "object" || (w as BiWidget).kind !== "chart") return w;
    const widget = w as BiWidget;
    const masked = applyColumnMask(
      widget.columns ?? [],
      Array.isArray(widget.rows) ? widget.rows : [],
      mask,
    );
    return { ...widget, columns: masked.columns, rows: masked.rows };
  });
}

/**
 * The terms of `mask` that a dashboard's own document names: a column of a
 * chart widget, or a key of a row stored in one, in any of `widgetLists` (the
 * dashboard's widgets and each page's). Matched without regard to case, as
 * maskWidgets matches.
 *
 * What the server may tell a restricted grantee about their mask (R492). Their
 * page needs the terms to run maskWidgets over the document, whose stored rows
 * predate bi_widget_results; and the grantee reads that document anyway, so a
 * term it names tells them nothing new. Every other term is a column name the
 * mask exists to hide, and biGetSharedWidgetResults sent them all.
 */
export function maskTermsNamedIn(mask: string[], widgetLists: unknown[]): string[] {
  if (mask.length === 0) return [];
  const named = new Set<string>();
  for (const list of widgetLists) {
    if (!Array.isArray(list)) continue;
    for (const w of list) {
      if (!w || typeof w !== "object" || (w as BiWidget).kind !== "chart") continue;
      const widget = w as { columns?: unknown; rows?: unknown };
      if (Array.isArray(widget.columns)) {
        for (const c of widget.columns) named.add(String(c).toLowerCase());
      }
      if (Array.isArray(widget.rows)) {
        for (const r of widget.rows) {
          if (r && typeof r === "object") {
            for (const k of Object.keys(r)) named.add(k.toLowerCase());
          }
        }
      }
    }
  }
  return mask.filter((m) => named.has(m.toLowerCase()));
}

/**
 * Apply mandatory grant row filters to a snapshot. A row passes when it
 * satisfies ANY grant's filter (union of scopes) — grants are additive, so
 * holding two must never admit fewer rows than holding either alone.
 *
 * FAILS CLOSED on a row that does not carry the filter column. This used to
 * pass such rows, reasoning that "a filter only constrains rows that actually
 * carry its column". That is backwards: the typical widget aggregates the
 * filter column away — `SELECT product, sum(revenue) FROM sales GROUP BY
 * product` has no `region` in its output — so a grantee restricted to EMEA
 * was handed the GLOBAL total, by the path that renders every public embed
 * and share link. A filter that cannot be checked has not been satisfied.
 *
 * Matches buildDirectQuerySql, which answers the same case with `WHERE 1=0`.
 * The remedy for an empty widget is to project the filter column, not to
 * assume the rows were fine.
 */
export function applyRowFilters(
  rows: Record<string, unknown>[],
  filters: BiRowFilter[] | null,
): Record<string, unknown>[] {
  if (!filters || filters.length === 0 || rows.length === 0) return rows;
  return rows.filter((r) => filters.some((f) => f.values.includes(String(r[f.column] ?? ""))));
}

// ── Layout math (pure, shared by editor + viewer) ────────────────────────

export function collides(a: BiLayoutItem, b: BiLayoutItem): boolean {
  return a.i !== b.i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Place `anchor` exactly where it is and push every overlapping widget down. */
export function pushDown(layout: BiLayoutItem[], anchor: BiLayoutItem): BiLayoutItem[] {
  const placed: BiLayoutItem[] = [{ ...anchor }];
  const others = layout.filter((l) => l.i !== anchor.i).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const o of others) {
    const item = { ...o };
    while (placed.some((p) => collides(p, item))) item.y += 1;
    placed.push(item);
  }
  return placed;
}

/** Pull every widget up as far as it can go (top gravity). */
export function compactLayout(layout: BiLayoutItem[]): BiLayoutItem[] {
  const sorted = [...layout].sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: BiLayoutItem[] = [];
  for (const o of sorted) {
    const item = { ...o };
    while (item.y > 0 && !placed.some((p) => collides(p, { ...item, y: item.y - 1 }))) {
      item.y -= 1;
    }
    placed.push(item);
  }
  return placed;
}

/** First free slot scanning left-to-right, top-to-bottom. */
export function findFreePosition(
  layout: BiLayoutItem[],
  w: number,
  h: number,
): { x: number; y: number } {
  const maxBottom = layout.reduce((m, l) => Math.max(m, l.y + l.h), 0);
  for (let y = 0; y < maxBottom; y++) {
    for (let x = 0; x <= GRID_COLS - w; x++) {
      const test: BiLayoutItem = { i: "__new__", x, y, w, h };
      if (!layout.some((l) => collides(l, test))) return { x, y };
    }
  }
  return { x: 0, y: maxBottom };
}

export function defaultWidgetSize(widget: BiWidget): { w: number; h: number } {
  if (widget.kind === "text") return { w: 6, h: 3 };
  if (widget.kind === "image") return { w: 4, h: 4 };
  const t = widget.chart?.type;
  if (t === "wordcloud") return { w: 5, h: 5 };
  // A period KPI carries its period, its change and a trend line (R498).
  if (t === "kpi")
    return widget.chart?.type === "kpi" && widget.chart.dateField ? { w: 3, h: 4 } : { w: 3, h: 3 };
  if (t === "insight") return { w: 6, h: 3 };
  if (t === "gauge") return { w: 4, h: 4 };
  if (t === "map" || t === "bubblemap") return { w: 8, h: 6 };
  if (t === "matrix") return { w: 8, h: 6 };
  if (t === "sankey") return { w: 8, h: 6 };
  if (t === "ontology") return { w: 12, h: 8 };
  if (t === "pointmap") return { w: 8, h: 7 };
  if (t === "journey") return { w: 7, h: 6 };
  if (t === "controls") return { w: 3, h: 5 };
  if (t === "calendar") return { w: 12, h: 4 };
  if (t === "smallmultiples") return { w: 8, h: 6 };
  if (t === "pareto") return { w: 8, h: 6 };
  if (t === "pictogram") return { w: 6, h: 5 };
  if (t === "radar" || t === "nightingale") return { w: 5, h: 5 };
  return { w: 6, h: 6 };
}

export function addWidgetToLayout(
  layout: BiLayoutItem[],
  widget: BiWidget,
  sizeOverride?: { w: number; h: number },
): BiLayoutItem[] {
  const { w, h } = sizeOverride ?? defaultWidgetSize(widget);
  const { x, y } = findFreePosition(layout, w, h);
  return [...layout, { i: widget.id, x, y, w, h }];
}

// ── Dashboard & widget theming ──────────────────────────────────────────

/** Dashboard-level theme, stored in bi_dashboards.theme (jsonb). */
export type BiDashTheme = {
  bg?: {
    /** Compressed data-URL image (kept in-row so public pages & PDF work). */
    url: string;
    fit: "cover" | "contain" | "tile";
    /** 0-0.8 dark overlay so widgets stay readable over busy images. */
    dim: number;
  };
  font?: string;
  /**
   * "dark" draws the canvas in the dark palette whatever the app's own theme
   * (R500): a dashboard designed on black stays black for every viewer.
   */
  mode?: "dark";
  /** Canvas colour (#rrggbb) behind the cards and any background image. */
  page?: string;
  /**
   * The colour single-measure charts, KPI sparklines and highlights draw in
   * (#rrggbb); unset keeps the app's own (2026-12-17).
   */
  accent?: string;
  /** Colours for charts with several series: an id from DASH_PALETTES. */
  palette?: string;
  /** How every tile looks; a widget's own appearance settings still win. */
  tiles?: BiTileTheme;
};

/** The dashboard-wide look of its tiles (2026-12-17). Unset fields keep the defaults. */
export type BiTileTheme = {
  /** Flat: a hairline and the faintest lift. Raised: a soft shadow, no line.
   *  Outlined: a line, no shadow. Borderless: the tile colour only. */
  style?: "flat" | "raised" | "outlined" | "borderless";
  corners?: "square" | "soft" | "round";
  spacing?: "compact" | "comfortable" | "roomy";
  /** The tiles' fill (#rrggbb). */
  color?: string;
  titleSize?: "sm" | "md" | "lg";
  titleWeight?: "regular" | "semibold" | "bold";
  titleAlign?: "left" | "center";
  /** The titles' colour (#rrggbb). */
  titleColor?: string;
  /** A hairline under each title. */
  divider?: boolean;
  /** Chart gridlines; on unless set false. */
  gridlines?: boolean;
  /** Where a KPI's figure sits in its tile. */
  kpiAlign?: "center" | "left";
};

/** Per-widget appearance, stored inside the widget json. */
export type BiWidgetTheme = {
  /** Accent: an id from WIDGET_ACCENTS or a colour (#rrggbb) — recolours the
   *  chart primary and the header icon. */
  accent?: string;
  /** Card surface: default, soft accent tint, glass (over backgrounds), or
   *  none — no border, fill or shadow, so the content sits on the canvas. */
  card?: "default" | "tint" | "glass" | "none";
  /** Hide the title bar; its menu still appears on hover (R500). */
  hideTitle?: boolean;
  /** The title's colour (#rrggbb) and size (R500). */
  titleColor?: string;
  titleSize?: "sm" | "md" | "lg" | "xl";
};

/** How a text widget's markdown is set (R500). */
export type BiTextStyle = {
  size?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl";
  align?: "left" | "center" | "right";
  /** Body text colour (#rrggbb). */
  color?: string;
  /** Headings' colour (#rrggbb). */
  headingColor?: string;
  italic?: boolean;
};

/**
 * A styled text widget's paragraph size in CSS px, by its size setting.
 * Shared by the card (BiTextBlock) and the dashboard's PDF, so a title set
 * large on screen is as large, for its card, on paper.
 */
export const TEXT_BASE_PX: Record<NonNullable<BiTextStyle["size"]>, number> = {
  sm: 12,
  md: 14,
  lg: 17,
  xl: 21,
  "2xl": 26,
  "3xl": 32,
};

/** A styled text widget's headings, as multiples of its paragraph size. */
export const TEXT_HEADING_SCALE = { h1: 2, h2: 1.55, h3: 1.25 } as const;

const HEX = /^#[0-9a-f]{6}$/i;
/** A #rrggbb colour, or undefined for anything else — styles take only these. */
export function hexColor(v: unknown): string | undefined {
  return typeof v === "string" && HEX.test(v.trim()) ? v.trim() : undefined;
}

/** A widget accent as a CSS colour: a preset id or a #rrggbb value. */
export function widgetAccentColor(accent: string | undefined): string {
  if (!accent) return "";
  return hexColor(accent) ?? WIDGET_ACCENTS[accent]?.color ?? "";
}

export const DASH_FONTS: Record<string, { label: string; stack: string }> = {
  default: { label: "Inter (default)", stack: "" },
  serif: { label: "Serif", stack: "Georgia, 'Times New Roman', serif" },
  humanist: { label: "Humanist", stack: "'Segoe UI', 'Trebuchet MS', Verdana, sans-serif" },
  mono: { label: "Mono", stack: "ui-monospace, 'Cascadia Code', Consolas, monospace" },
  rounded: { label: "Rounded", stack: "'Comfortaa', 'Trebuchet MS', 'Segoe UI', sans-serif" },
  // Handwriting the viewer's system already has (R501): Segoe Print and Ink
  // Free on Windows, Bradley Hand on macOS; nothing is downloaded.
  hand: {
    label: "Handwritten",
    stack: "'Segoe Print', 'Bradley Hand', 'Ink Free', 'Comic Sans MS', cursive",
  },
};

export const WIDGET_ACCENTS: Record<string, { label: string; color: string }> = {
  default: { label: "Default", color: "" },
  blue: { label: "Blue", color: "#4E79A7" },
  emerald: { label: "Emerald", color: "#59A14F" },
  amber: { label: "Amber", color: "#F28E2B" },
  violet: { label: "Violet", color: "#B07AA1" },
  rose: { label: "Rose", color: "#E15759" },
  teal: { label: "Teal", color: "#76B7B2" },
  slate: { label: "Slate", color: "#9c755f" },
};

/**
 * Colours for charts with several series. Every one passes the categorical
 * checks (lightness band, CVD separation between neighbours, normal-vision
 * floor) on light and dark tiles, except Classic, kept as it was so existing
 * dashboards do not change colour.
 */
export const DASH_PALETTES: Record<string, { label: string; colors: string[] }> = {
  classic: {
    label: "Classic",
    colors: [
      "#4E79A7",
      "#F28E2B",
      "#59A14F",
      "#E15759",
      "#76B7B2",
      "#EDC948",
      "#B07AA1",
      "#9DA79E",
    ],
  },
  clear: {
    label: "Colour-blind safe",
    colors: [
      "#257de0",
      "#f47230",
      "#00b894",
      "#f2a600",
      "#ee7fac",
      "#008a17",
      "#6a4ce2",
      "#ec4647",
    ],
  },
  vivid: {
    label: "Vivid",
    colors: [
      "#2563eb",
      "#ea580c",
      "#0d9488",
      "#d97706",
      "#db2777",
      "#16a34a",
      "#7c3aed",
      "#dc2626",
    ],
  },
  ocean: {
    label: "Ocean",
    colors: [
      "#0e6ba8",
      "#e0702c",
      "#0fa3a3",
      "#c08f00",
      "#b5579b",
      "#3a8d3a",
      "#5a55d6",
      "#d94848",
    ],
  },
};

const TILE_STYLES = ["flat", "raised", "outlined", "borderless"] as const;
const TILE_RADIUS = { square: "0.25rem", soft: "0.5rem", round: "1rem" } as const;
const TILE_GAP = { compact: 8, comfortable: GRID_GAP_PX, roomy: 20 } as const;
const TITLE_PX = { sm: "14px", md: "16px", lg: "18px" } as const;
const TITLE_WEIGHT = { regular: "400", semibold: "600", bold: "700" } as const;

function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

function parseTiles(v: unknown): BiTileTheme | undefined {
  if (!v || typeof v !== "object") return undefined;
  const t = v as Record<string, unknown>;
  const out: BiTileTheme = {};
  const style = oneOf(t.style, TILE_STYLES);
  if (style) out.style = style;
  const corners = oneOf(t.corners, ["square", "soft", "round"] as const);
  if (corners) out.corners = corners;
  const spacing = oneOf(t.spacing, ["compact", "comfortable", "roomy"] as const);
  if (spacing) out.spacing = spacing;
  const color = hexColor(t.color);
  if (color) out.color = color;
  const titleSize = oneOf(t.titleSize, ["sm", "md", "lg"] as const);
  if (titleSize) out.titleSize = titleSize;
  const titleWeight = oneOf(t.titleWeight, ["regular", "semibold", "bold"] as const);
  if (titleWeight) out.titleWeight = titleWeight;
  const titleAlign = oneOf(t.titleAlign, ["left", "center"] as const);
  if (titleAlign) out.titleAlign = titleAlign;
  const titleColor = hexColor(t.titleColor);
  if (titleColor) out.titleColor = titleColor;
  if (t.divider === true) out.divider = true;
  if (t.gridlines === false) out.gridlines = false;
  const kpiAlign = oneOf(t.kpiAlign, ["center", "left"] as const);
  if (kpiAlign) out.kpiAlign = kpiAlign;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Whether a #rrggbb colour is dark enough to want light text on it. */
export function isDarkColour(hex: string): boolean {
  const c = hexColor(hex);
  if (!c) return false;
  const lin = [1, 3, 5].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2] < 0.18;
}

/** The gap between tiles, in px, for the theme's spacing. */
export function dashGapPx(theme: BiDashTheme): number {
  return TILE_GAP[theme.tiles?.spacing ?? "comfortable"];
}

/**
 * Attributes for the canvas surface: how tiles are drawn and where a KPI's
 * figure sits are rules in styles.css keyed on these, so every surface (the
 * editor, shared and embedded views, the theme dialog's preview) agrees.
 */
export function dashSurfaceAttrs(theme: BiDashTheme): Record<string, string> {
  const out: Record<string, string> = {};
  if (theme.tiles?.style && theme.tiles.style !== "flat") out["data-bi-tiles"] = theme.tiles.style;
  if (theme.tiles?.kpiAlign === "left") out["data-bi-kpi"] = "left";
  // A tile colour picks its own ink: light text on a dark fill, dark text on
  // a light fill inside an always-dark canvas (styles.css "data-bi-tile-ink").
  const fill = theme.tiles?.color;
  if (fill) {
    if (isDarkColour(fill)) out["data-bi-tile-ink"] = "light";
    else if (theme.mode === "dark") out["data-bi-tile-ink"] = "dark";
  }
  return out;
}

export function parseDashTheme(v: Json | undefined): BiDashTheme {
  const t = (v ?? {}) as BiDashTheme;
  const out: BiDashTheme = {};
  if (t.bg && typeof t.bg.url === "string" && t.bg.url.length > 0) {
    out.bg = {
      url: t.bg.url,
      fit: t.bg.fit === "contain" || t.bg.fit === "tile" ? t.bg.fit : "cover",
      dim: Math.max(0, Math.min(0.8, Number(t.bg.dim) || 0)),
    };
  }
  if (typeof t.font === "string" && t.font in DASH_FONTS) out.font = t.font;
  if (t.mode === "dark") out.mode = "dark";
  const page = hexColor(t.page);
  if (page) out.page = page;
  const accent = hexColor(t.accent);
  if (accent) out.accent = accent;
  if (typeof t.palette === "string" && t.palette in DASH_PALETTES && t.palette !== "classic") {
    out.palette = t.palette;
  }
  const tiles = parseTiles(t.tiles);
  if (tiles) out.tiles = tiles;
  return out;
}

export type PatternKind = "grid" | "fine" | "diagonal";

/**
 * A tiled line pattern as an SVG data URL (R500), stored as the dashboard's
 * background image with fit "tile" — so public pages and PDF export draw it
 * with no extra field. The lines are faint by design: the pattern sits behind
 * charts and must not compete with them.
 */
export function patternUrl(kind: PatternKind, color: string): string {
  const c = hexColor(color) ?? "#e10600";
  const svg =
    kind === "diagonal"
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M-6 6L6-6M0 24L24 0M18 30L30 18" stroke="${c}" stroke-opacity="0.16" stroke-width="1"/></svg>`
      : kind === "fine"
        ? `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><path d="M12 0H0V12" fill="none" stroke="${c}" stroke-opacity="0.12" stroke-width="0.6"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><path d="M48 0H0V48" fill="none" stroke="${c}" stroke-opacity="0.18" stroke-width="0.8"/></svg>`;
  return `data:image/svg+xml;base64,${typeof btoa === "function" ? btoa(svg) : Buffer.from(svg).toString("base64")}`;
}

/**
 * Classes for the canvas surface: an always-dark dashboard scopes the dark
 * palette to the canvas (the `dark` class re-points every colour token inside
 * it), so its cards, text and charts are dark in a light app too.
 */
export function dashSurfaceClass(theme: BiDashTheme): string {
  return theme.mode === "dark" ? "dark bg-background text-foreground" : "";
}

/** Inline style for the dashboard canvas surface (editor, shared, public). */
export function dashSurfaceStyle(theme: BiDashTheme): CSSProperties {
  const style: CSSProperties = {};
  if (theme.page) style.backgroundColor = theme.page;
  if (theme.bg) {
    const dim =
      theme.bg.dim > 0
        ? `linear-gradient(rgb(0 0 0 / ${theme.bg.dim}), rgb(0 0 0 / ${theme.bg.dim})), `
        : "";
    style.backgroundImage = `${dim}url(${theme.bg.url})`;
    if (theme.bg.fit === "tile") {
      style.backgroundRepeat = "repeat";
    } else {
      style.backgroundSize = theme.bg.fit;
      style.backgroundPosition = "center";
      style.backgroundRepeat = "no-repeat";
      style.backgroundAttachment = "local";
    }
  }
  const font = theme.font ? DASH_FONTS[theme.font]?.stack : "";
  if (font) style.fontFamily = font;
  // The look of the tiles and charts, as custom properties the cards and
  // charts read (BiWidgetCard, BiChartRender, styles.css "bi-tile").
  const vars = style as Record<string, string>;
  if (theme.accent) vars["--primary"] = theme.accent;
  const palette = theme.palette ? DASH_PALETTES[theme.palette] : undefined;
  if (palette) palette.colors.forEach((c, i) => (vars[`--bi-s${i + 1}`] = c));
  const t = theme.tiles;
  if (t) {
    if (t.corners) vars["--bi-radius"] = TILE_RADIUS[t.corners];
    if (t.color) vars["--bi-tile-bg"] = t.color;
    if (t.titleSize) vars["--bi-title-size"] = TITLE_PX[t.titleSize];
    if (t.titleWeight) vars["--bi-title-weight"] = TITLE_WEIGHT[t.titleWeight];
    if (t.titleAlign) vars["--bi-title-align"] = t.titleAlign;
    if (t.titleColor) vars["--bi-title-color"] = t.titleColor;
    if (t.divider) vars["--bi-divider"] = "var(--border)";
    if (t.gridlines === false) vars["--bi-grid"] = "transparent";
  }
  return style;
}

// ── Row (de)serialisation ────────────────────────────────────────────────

export function parseWidgets(v: Json): BiWidget[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).filter(
    (w): w is BiWidget => !!w && typeof w === "object" && typeof (w as BiWidget).id === "string",
  );
}

export function parseLayout(v: Json, widgets: BiWidget[]): BiLayoutItem[] {
  const raw = Array.isArray(v) ? (v as unknown[]) : [];
  const items = raw.filter(
    (l): l is BiLayoutItem =>
      !!l &&
      typeof l === "object" &&
      typeof (l as BiLayoutItem).i === "string" &&
      [
        (l as BiLayoutItem).x,
        (l as BiLayoutItem).y,
        (l as BiLayoutItem).w,
        (l as BiLayoutItem).h,
      ].every((n) => typeof n === "number" && Number.isFinite(n)),
  );
  // Keep layout and widgets in sync: drop orphans, append missing.
  const ids = new Set(widgets.map((w) => w.id));
  let layout = items
    .filter((l) => ids.has(l.i))
    .map((l) => ({
      i: l.i,
      x: Math.max(0, Math.min(GRID_COLS - 1, Math.round(l.x))),
      y: Math.max(0, Math.round(l.y)),
      w: Math.max(1, Math.min(GRID_COLS, Math.round(l.w))),
      h: Math.max(1, Math.round(l.h)),
    }))
    .map((l) => (l.x + l.w > GRID_COLS ? { ...l, x: GRID_COLS - l.w } : l));
  const placed = new Set(layout.map((l) => l.i));
  for (const w of widgets) {
    if (!placed.has(w.id)) layout = addWidgetToLayout(layout, w);
  }
  return layout;
}

// ── Multi-page dashboards ────────────────────────────────────────────────────
// A dashboard is an ordered list of pages, each with its own widgets + layout.
// The dashboard-level theme and filters stay global (shared across pages).
export type BiPage = {
  id: string;
  name: string;
  widgets: BiWidget[];
  layout: BiLayoutItem[];
};

/**
 * Parse the `pages` column. Backward-compatible: dashboards saved before
 * multi-page support (empty/absent `pages`) collapse to a single "Page 1"
 * built from the top-level widgets/layout the caller already parsed.
 */
export function parsePages(
  rawPages: Json | undefined,
  fallbackWidgets: BiWidget[],
  fallbackLayout: BiLayoutItem[],
): BiPage[] {
  if (Array.isArray(rawPages) && rawPages.length > 0) {
    const pages: BiPage[] = [];
    for (const p of rawPages as unknown[]) {
      if (!p || typeof p !== "object") continue;
      const obj = p as { id?: unknown; name?: unknown; widgets?: Json; layout?: Json };
      const widgets = parseWidgets((obj.widgets ?? []) as Json);
      pages.push({
        id: typeof obj.id === "string" && obj.id ? obj.id : crypto.randomUUID(),
        name:
          typeof obj.name === "string" && obj.name.trim() ? obj.name : `Page ${pages.length + 1}`,
        widgets,
        layout: parseLayout((obj.layout ?? []) as Json, widgets),
      });
    }
    if (pages.length > 0) return pages;
  }
  return [
    { id: crypto.randomUUID(), name: "Page 1", widgets: fallbackWidgets, layout: fallbackLayout },
  ];
}

/**
 * How much is actually in a dashboard: widgets across EVERY page, and how many
 * pages there are.
 *
 * MEASURED. The BI Workspace card counted `parseWidgets(row.widgets)`, which is
 * the backward-compatibility MIRROR of page 1 — not the content. "Formula 1
 * Analytics" is a four-page dashboard holding 7 + 4 + 4 + 0 = 15 widgets, and
 * its card said "7 widgets". Every other project on that account has one page,
 * so the count was right by accident everywhere it was checked.
 *
 * The bias is the shape that matters: the number is never too high, always too
 * low, and it only goes wrong once someone adds pages — the very thing that
 * makes a dashboard substantial. A card exists to tell projects apart, and this
 * one understated the biggest by 53%.
 */
export function dashboardSize(row: { widgets: Json; layout: Json; pages?: Json }): {
  widgets: number;
  pages: number;
} {
  // Through parsePages, so a pre-multi-page dashboard collapses to its single
  // page exactly as the editor sees it, rather than being special-cased twice.
  const pages = parsePages(row.pages, parseWidgets(row.widgets), parseLayout(row.layout, []));
  return {
    widgets: pages.reduce((n, p) => n + p.widgets.length, 0),
    pages: pages.length,
  };
}

export function makeEmptyPage(name: string): BiPage {
  return { id: crypto.randomUUID(), name, widgets: [], layout: [] };
}

export function snapshotRows(
  rows: Record<string, unknown>[],
  cap: number = widgetRowCap(),
): Record<string, unknown>[] {
  return rows.slice(0, Math.max(1, cap));
}

/** Build a chart widget from a finished BI-agent turn. */
export function widgetFromBiTurn(
  turn: BiTurn,
  source: BiWidgetSource,
  rowCap: number = widgetRowCap(),
): BiWidget | null {
  if (!turn.sql || !turn.result || turn.status !== "done") return null;
  return {
    id: crypto.randomUUID(),
    kind: "chart",
    title: turn.question,
    source,
    sql: turn.sql,
    chart: turn.chart ?? { type: "table" },
    columns: turn.result.columns,
    rows: snapshotRows(turn.result.rows, rowCap),
    // Same reason as the manual builder: the turn's result carries `capped`,
    // and a widget pinned from an AI answer must not present a cut-short
    // result as the whole picture.
    truncated: turn.result.capped || turn.result.rows.length > rowCap,
    narrative: turn.narrative,
    // Same default as builder-created widgets: aggregate in SQL when the chart
    // type supports it, so an AI-added widget starts with complete totals.
    agg_pushdown: isAggregatableChart(turn.chart ?? undefined),
    refreshed_at: new Date().toISOString(),
  };
}

/**
 * Pin one AI Analyst step onto a dashboard.
 *
 * The step already holds everything a widget needs — the SQL it ran, the
 * columns, a row sample and the chart chosen for that result's shape — so
 * the widget IS the step, re-runnable: refresh re-executes the same SQL
 * against the same source the analyst used.
 *
 * The row sample is a SAMPLE (the analyst caps what it keeps), so the
 * widget is marked truncated whenever the true count exceeded it. A pinned
 * chart that quietly draws 50 of 900 rows is the failure mode this avoids;
 * the card shows "Partial" until the first refresh fills it in.
 */
export function widgetFromAnalystStep(
  step: {
    goal: string;
    sql?: string;
    columns?: string[];
    rows?: Record<string, unknown>[];
    rowCount?: number;
    chart?: ChartSpec;
  },
  source: BiWidgetSource,
  /** The question the step belongs to — context for the widget's title. */
  question?: string,
): BiWidget | null {
  if (!step.sql || !step.columns || !step.rows) return null;
  const chart = step.chart ?? { type: "table" };
  return {
    id: crypto.randomUUID(),
    kind: "chart",
    title: step.goal.length <= 80 ? step.goal : `${step.goal.slice(0, 77)}…`,
    source,
    sql: step.sql,
    chart,
    columns: step.columns,
    rows: snapshotRows(step.rows),
    truncated: (step.rowCount ?? step.rows.length) > step.rows.length,
    narrative: question,
    agg_pushdown: isAggregatableChart(chart),
    refreshed_at: new Date().toISOString(),
  };
}

/**
 * The chart shapes a governed (semantic-source) widget can take. The BI
 * builder's visual picker offers more; its governed-metric source coerces
 * anything outside this set to "table" and says so before inserting.
 *
 * R507 widened it from six to every shape a query of metrics by dimensions
 * can fill (lib/biSemanticCharts). Left out, because a governed query cannot
 * carry them: a box plot (needs the rows behind each total), a bar race,
 * rank over time and start-to-finish (need columns the compiler does not
 * produce), point maps (latitude and longitude are not metrics), pins on a
 * road, cards, controls and the ontology.
 */
export const SEMANTIC_CHART_KINDS = [
  "table",
  "bar",
  "line",
  "area",
  "kpi",
  "pie",
  "hbar",
  "scolumn",
  "shbar",
  "combo",
  "scatter",
  "gauge",
  "insight",
  "nightingale",
  "funnel",
  "radialbar",
  "treemap",
  "pareto",
  "pictogram",
  "waterfall",
  "wordcloud",
  "map",
  "bubblemap",
  "calendar",
  "radar",
  "heatmap",
  "sankey",
  "smallmultiples",
  "matrix",
] as const;

export type SemanticChartType = (typeof SEMANTIC_CHART_KINDS)[number];

/** The chart shape a governed widget takes for a picker chart type. */
export function coerceSemanticChart(chartType: string): SemanticChartType {
  return (SEMANTIC_CHART_KINDS as readonly string[]).includes(chartType)
    ? (chartType as SemanticChartType)
    : "table";
}

/** Build a dashboard widget backed by a governed semantic metric query. */
export function widgetFromSemantic(args: {
  title: string;
  model: string;
  metrics: string[];
  dimensions: string[];
  filters?: SemanticFilter[];
  grains?: Record<string, TimeGrain>;
  compare?: ComparePeriod;
  /** Parameter overrides the query ran with — pinned onto the widget. */
  params?: Record<string, string | number>;
  /** The order the query ran with — kept so a refresh returns the same order. */
  orderBy?: SemanticOrder;
  chartType: SemanticChartType;
  columns: string[];
  rows: Record<string, unknown>[];
  sql: string;
  /**
   * The lead metric's declared display format — authored on the semantic
   * model, carried onto the chart so a currency metric renders as currency
   * on the dashboard instead of a bare number. `currency` was authored,
   * validated, stored… and read by nothing until here.
   */
  format?: "number" | "currency" | "percent";
  currency?: string;
}): BiWidget {
  // Chart specs render "number" as the default; only the two real display
  // formats travel.
  const fmt: Pick<ChartSpec, "format" | "currency"> =
    args.format === "currency" || args.format === "percent"
      ? {
          format: args.format,
          ...(args.format === "currency" && args.currency ? { currency: args.currency } : {}),
        }
      : {};
  const shape = semanticChartSpec({
    chartType: args.chartType,
    metrics: args.metrics,
    dimensions: args.dimensions,
    columns: args.columns,
    rows: args.rows,
    grains: args.grains,
  });
  // A table formats per column, and always has: the lead metric's format is
  // for the charts.
  const chart: ChartSpec = shape.type === "table" ? shape : ({ ...shape, ...fmt } as ChartSpec);
  return {
    id: crypto.randomUUID(),
    kind: "chart",
    title: args.title,
    source: {
      kind: "semantic",
      model: args.model,
      metrics: args.metrics,
      dimensions: args.dimensions,
      filters: args.filters,
      grains: args.grains,
      compare: args.compare,
      ...(args.params && Object.keys(args.params).length > 0 ? { params: args.params } : {}),
      ...(args.orderBy && args.orderBy.length > 0 ? { orderBy: args.orderBy } : {}),
    },
    sql: args.sql,
    chart,
    columns: args.columns,
    rows: snapshotRows(args.rows),
    refreshed_at: new Date().toISOString(),
  };
}

export function makePublicSlug(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (b) => alphabet[b % 36]).join("");
}

// ── Supabase CRUD (RLS: owner full control, grantees read-only) ─────────

export async function listDashboards(): Promise<BiDashboardRow[]> {
  const { data, error } = await supabase
    .from("bi_dashboards")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as BiDashboardRow[];
}

export async function getDashboard(id: string): Promise<BiDashboardRow | null> {
  const { data, error } = await supabase
    .from("bi_dashboards")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) {
    // Hydrate row snapshots from the results store. Failure is non-fatal: the
    // document's own (possibly older or empty) rows still render, which beats
    // failing the whole load over the data sidecar.
    try {
      const results = await fetchWidgetResults(id);
      if (results.length > 0) {
        data.widgets = mergeWidgetResults(data.widgets, results) as Json;
        data.pages = mergePagesResults(data.pages, results) as Json;
      }
    } catch {
      /* fall back to document rows */
    }
  }
  return (data as BiDashboardRow | null) ?? null;
}

// ── Widget results: data split out of the dashboard document ───────────────
// The document stores the DEFINITION (sql, chart, layout, columns, metadata);
// row snapshots live in bi_widget_results, one row per (dashboard, widget).
// Readers merge them back in; writers strip them out. Everything falls back to
// rows still embedded in the document, so dashboards written before the split
// (and sample seeds, and promoted copies) keep rendering with no backfill.

export type WidgetResultRow = {
  widget_id: string;
  columns: Json;
  rows: Json;
  truncated: boolean;
  refreshed_at: string;
};

/**
 * Remove row snapshots from a widgets array (pure).
 *
 * Keeps `columns` — the filter UI, drill-through and the aggregation-pushdown
 * validator all read them — and keeps `refreshed_at`/`truncated` so staleness
 * comparisons work without the data present. Ontology widgets carry their map
 * in the chart spec and have empty rows anyway.
 */
export function stripWidgetData(widgets: unknown): unknown {
  if (!Array.isArray(widgets)) return widgets;
  return widgets.map((w) => {
    if (!w || typeof w !== "object" || (w as BiWidget).kind !== "chart") return w;
    const { rows: _rows, ...rest } = w as Record<string, unknown>;
    return { ...rest, rows: [] };
  });
}

/** stripWidgetData across the `pages` mirror (each page embeds its own widgets). */
export function stripPagesData(pages: unknown): unknown {
  if (!Array.isArray(pages)) return pages;
  return (pages as Record<string, unknown>[]).map((p) =>
    p && typeof p === "object" ? { ...p, widgets: stripWidgetData(p.widgets) } : p,
  );
}

/**
 * Merge stored results into a widgets array (pure).
 *
 * A result wins when the widget has no rows of its own, or when the result is
 * at least as fresh as the widget's — so a builder preview the user just ran
 * (newer refreshed_at, rows in memory) is never overwritten by an older stored
 * snapshot, while a scheduled refresh that ran after the document was saved
 * shows up without a reload.
 */
export function mergeWidgetResults(widgets: unknown, results: WidgetResultRow[]): unknown {
  if (!Array.isArray(widgets) || results.length === 0) return widgets;
  const byId = new Map(results.map((r) => [r.widget_id, r]));
  return widgets.map((w) => {
    if (!w || typeof w !== "object" || (w as BiWidget).kind !== "chart") return w;
    const widget = w as Record<string, unknown>;
    const r = byId.get(String(widget.id));
    if (!r || !Array.isArray(r.rows)) return w;
    const widgetRows = Array.isArray(widget.rows) ? (widget.rows as unknown[]) : [];
    const widgetAt = typeof widget.refreshed_at === "string" ? widget.refreshed_at : "";
    if (widgetRows.length > 0 && widgetAt > r.refreshed_at) return w;
    return {
      ...widget,
      columns: Array.isArray(r.columns) ? r.columns : widget.columns,
      rows: r.rows,
      truncated: r.truncated,
      refreshed_at: r.refreshed_at,
    };
  });
}

/** mergeWidgetResults across the `pages` mirror. */
export function mergePagesResults(pages: unknown, results: WidgetResultRow[]): unknown {
  if (!Array.isArray(pages) || results.length === 0) return pages;
  return (pages as Record<string, unknown>[]).map((p) =>
    p && typeof p === "object" ? { ...p, widgets: mergeWidgetResults(p.widgets, results) } : p,
  );
}

/** A page as the document stores it, its widgets as stored (R510). */
export type DocPage<W> = Record<string, unknown> & { id?: unknown; name?: unknown; widgets: W[] };

/**
 * Every widget a dashboard holds, as the document stores them, with the stored
 * results merged in (R510).
 *
 * `pages` is the content; the top-level `widgets` only mirrors page 1 (see
 * BiDashboardRow). The scheduled refresh read the mirror alone, so a widget
 * on any later page was never refreshed and its alerts never ran: on a
 * four-page dashboard, three pages went stale while the schedule said "ok".
 * Pages are walked here, and the mirror is page 1's own widget objects, so
 * whatever is done to a widget shows on both. A dashboard from before pages
 * has only the top level, and that is every widget it has.
 */
export function dashboardWidgetDoc<W>(
  rawPages: unknown,
  rawWidgets: unknown,
  results: WidgetResultRow[],
): { pages: DocPage<W>[] | null; mirror: W[]; all: W[] } {
  if (Array.isArray(rawPages) && rawPages.length > 0) {
    const merged = mergePagesResults(rawPages, results) as unknown[];
    const pages: DocPage<W>[] = merged
      .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
      .map((p) => ({ ...p, widgets: (Array.isArray(p.widgets) ? p.widgets : []) as W[] }));
    if (pages.length > 0) {
      return { pages, mirror: pages[0].widgets, all: pages.flatMap((p) => p.widgets) };
    }
  }
  const mirror = (
    Array.isArray(rawWidgets) ? (mergeWidgetResults(rawWidgets, results) as unknown[]) : []
  ) as W[];
  return { pages: null, mirror, all: mirror };
}

/**
 * Every widget on every page of a stored dashboard row, as stored (R510).
 *
 * For anything that asks "what does this dashboard use": lineage, the impact
 * check before a dataset or a semantic model is deleted, a metric's usage.
 * Those read the top-level `widgets`, which only mirrors page 1, so a dataset
 * used on page 2 alone read as unused — and the impact check is what stands
 * between a delete and a dashboard that silently breaks.
 */
export function allDashboardWidgets(row: { widgets?: unknown; pages?: unknown }): unknown[] {
  return dashboardWidgetDoc<unknown>(row.pages, row.widgets, []).all;
}

/**
 * The document write after a refresh: `pages` and the page-1 mirror together,
 * without their rows (they live in bi_widget_results). Writing the mirror
 * alone would leave `pages`, the content, as it was.
 */
export function refreshedDocument<W>(doc: { pages: DocPage<W>[] | null; mirror: W[] }): {
  widgets: unknown;
  pages?: unknown;
} {
  return doc.pages
    ? { pages: stripPagesData(doc.pages), widgets: stripWidgetData(doc.mirror) }
    : { widgets: stripWidgetData(doc.mirror) };
}

// ── Incremental refresh (pure) ──────────────────────────────────────────────

export const INCREMENTAL_MAX_DAYS = 3650;

/**
 * Decide whether a widget can refresh incrementally, and against what cutoff.
 *
 * Returns the ISO date (YYYY-MM-DD) marking the window start, or null for
 * "do a full refresh" — which is the answer whenever anything is off: no
 * config, no prior snapshot to keep rows from, the column missing from the
 * last result, or prior values that don't parse as dates (a date comparison
 * against a non-date column would silently filter wrongly; full refresh is
 * always correct).
 */
export function incrementalCutoffIso(
  cfg: { column?: string; days?: number } | undefined,
  priorRows: Record<string, unknown>[],
  priorColumns: string[],
  now: number = Date.now(),
): { column: string; fromIso: string } | null {
  if (!cfg || typeof cfg.column !== "string" || !cfg.column.trim()) return null;
  const days = Number(cfg.days);
  if (!Number.isInteger(days) || days < 1 || days > INCREMENTAL_MAX_DAYS) return null;
  if (priorRows.length === 0) return null;
  // Resolve to the RESULT's own spelling and return that: the SQL filter, the
  // row lookup during the merge, and this check must all agree on one name, or
  // a case difference would pass validation here and then read `undefined`
  // from every row downstream.
  const column = priorColumns.find((c) => c.toLowerCase() === cfg.column!.trim().toLowerCase());
  if (!column) return null;
  // The column must actually hold dates. Sample rather than scan: any single
  // parseable value proves the shape; all-unparseable means it isn't a date.
  const sample = priorRows.slice(0, 25);
  if (!sample.some((r) => Number.isFinite(Date.parse(String(r[column] ?? ""))))) return null;
  return { column, fromIso: new Date(now - days * 86_400_000).toISOString().slice(0, 10) };
}

/**
 * Merge an incremental result: prior rows strictly BEFORE the cutoff, then the
 * freshly queried rows (which the SQL already restricted to >= cutoff).
 *
 * Prior rows whose date does not parse are kept: the SQL comparison excluded
 * such rows from the fresh set (NULL/garbage never satisfies >=), so keeping
 * them cannot duplicate — but dropping them would silently lose data.
 */
export function mergeIncrementalRows(
  priorRows: Record<string, unknown>[],
  freshRows: Record<string, unknown>[],
  column: string,
  cutoffIso: string,
): Record<string, unknown>[] {
  const cutoff = Date.parse(cutoffIso);
  const kept = priorRows.filter((r) => {
    const t = Date.parse(String(r[column] ?? ""));
    return !Number.isFinite(t) || t < cutoff;
  });
  return [...kept, ...freshRows];
}

/**
 * Load a dashboard's stored widget results (owner or grantee, via RLS); only
 * the named widgets' when `widgetIds` is given, as a thumbnail of the first
 * page needs.
 */
export async function fetchWidgetResults(
  dashboardId: string,
  widgetIds?: string[],
): Promise<WidgetResultRow[]> {
  let q = supabase
    .from("bi_widget_results")
    .select("widget_id, columns, rows, truncated, refreshed_at")
    .eq("dashboard_id", dashboardId);
  if (widgetIds) q = q.in("widget_id", widgetIds);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as WidgetResultRow[];
}

// Last refreshed_at synced per widget, so autosaves (which fire on every
// debounced edit) only upload row snapshots that actually changed.
const syncedResultAt = new Map<string, string>();

/**
 * Persist the in-memory row snapshots of chart widgets (owner only — RLS
 * refuses anyone else). Best-effort by design: a failed sync leaves the stored
 * result stale, which the next refresh or save repairs; it must never block or
 * fail the document save it accompanies.
 */
export async function syncWidgetResults(dashboardId: string, widgets: BiWidget[]): Promise<void> {
  const dirty = widgets.filter(
    (w) =>
      w.kind === "chart" &&
      Array.isArray(w.rows) &&
      w.rows.length > 0 &&
      syncedResultAt.get(`${dashboardId}:${w.id}`) !== (w.refreshed_at ?? ""),
  );
  if (dirty.length === 0) return;
  // getSession reads the local token — no network round trip per autosave.
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return;
  const { error } = await supabase.from("bi_widget_results").upsert(
    dirty.map((w) => ({
      dashboard_id: dashboardId,
      widget_id: w.id,
      user_id: userId,
      columns: (w.columns ?? []) as unknown as Json,
      rows: (w.rows ?? []) as unknown as Json,
      truncated: Boolean(w.truncated),
      refreshed_at: w.refreshed_at ?? new Date().toISOString(),
    })),
    { onConflict: "dashboard_id,widget_id" },
  );
  if (error) throw new Error(error.message);
  for (const w of dirty) syncedResultAt.set(`${dashboardId}:${w.id}`, w.refreshed_at ?? "");
}

/**
 * Record rows that came FROM the store as already synced (R576): an open
 * dashboard that took a scheduled refresh's rows must not upload them back on
 * its next autosave.
 */
export function markResultsSynced(
  dashboardId: string,
  widgets: { id: string; kind?: string; refreshed_at?: string | null }[],
): void {
  for (const w of widgets) {
    if (w.kind === "chart" && w.refreshed_at) {
      syncedResultAt.set(`${dashboardId}:${w.id}`, w.refreshed_at);
    }
  }
}

export async function createDashboard(args: {
  userId: string;
  name: string;
  description?: string | null;
}): Promise<BiDashboardRow> {
  const { data, error } = await supabase
    .from("bi_dashboards")
    .insert({
      user_id: args.userId,
      name: args.name,
      description: args.description?.trim() || null,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create the BI project");
  return data as BiDashboardRow;
}

/** Thrown when an optimistic-concurrency save loses to a concurrent write. */
export class DashboardConflictError extends Error {
  constructor() {
    super("This dashboard was changed in another session.");
    this.name = "DashboardConflictError";
  }
}

export async function updateDashboard(
  id: string,
  patch: Partial<{
    name: string;
    description: string | null;
    widgets: Json;
    layout: Json;
    pages: Json;
    filters: Json;
    theme: Json;
    published: boolean;
    public_slug: string | null;
    published_at: string | null;
    workspace_id: string | null;
    folder_id: string | null;
  }>,
  opts?: { expectedVersion?: number },
): Promise<number | null> {
  // Row snapshots never enter the document, whoever calls this. Data lives in
  // bi_widget_results (see syncWidgetResults); the document stores definitions
  // plus small metadata. Stripping here, at the single write chokepoint, means
  // no future caller can quietly reintroduce document bloat.
  if (patch.widgets !== undefined)
    patch = { ...patch, widgets: stripWidgetData(patch.widgets) as Json };
  if (patch.pages !== undefined) patch = { ...patch, pages: stripPagesData(patch.pages) as Json };

  // Optimistic concurrency: only the editor's content saves pass an
  // expectedVersion. The update is guarded on the version it loaded and bumps
  // it atomically; zero rows back means someone else saved first — reject
  // instead of clobbering. Callers without a version keep last-write-wins,
  // which is correct for one-shot writes (publish, move, rename from lists).
  if (opts && typeof opts.expectedVersion === "number") {
    const expected = opts.expectedVersion;
    const { data, error } = await supabase
      .from("bi_dashboards")
      .update({ ...patch, version: expected + 1 })
      .eq("id", id)
      .eq("version", expected)
      .select("version")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new DashboardConflictError();
    return (data as { version: number }).version;
  }
  const { error } = await supabase.from("bi_dashboards").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  return null;
}

/** Re-reads and re-applies on a version conflict; bounded so a hot dashboard
 *  cannot spin forever. */
const APPEND_MAX_ATTEMPTS = 4;

/** Append a widget to a dashboard (used by "Add to dashboard" on /data-sql). */
/**
 * Place a widget on page 1 and return the three fields a dashboard write must
 * keep consistent: the updated `pages`, plus the top-level `widgets`/`layout`
 * that mirror page 1.
 *
 * Pure, and separate from the write, so the invariant can be tested without a
 * database — it was violated for as long as it was untested.
 */
export function appendWidgetToPages(
  pages: BiPage[],
  widget: BiWidget,
): { widgets: BiWidget[]; layout: BiLayoutItem[]; pages: BiPage[] } {
  const target = pages[0] ?? makeEmptyPage("Page 1");
  const widgets = [...target.widgets, widget];
  const layout = addWidgetToLayout(target.layout, widget);
  const next = pages.length > 0 ? [...pages] : [target];
  next[0] = { ...target, widgets, layout };
  return { widgets, layout, pages: next };
}

export async function appendWidgetToDashboard(
  dashboardId: string,
  widget: BiWidget,
): Promise<void> {
  // Read-modify-write over the whole dashboard document, so it is guarded by
  // the row version and RETRIED on conflict. Unguarded, adding a widget while
  // the dashboard was open in the builder overwrote whatever that session had
  // saved. Failing outright instead would be no better: "someone had it open"
  // is ordinary, and the caller has nothing useful to do with the error — so
  // re-read the current document and re-apply the append to it.
  for (let attempt = 1; ; attempt++) {
    const row = await getDashboard(dashboardId);
    if (!row) throw new Error("Dashboard not found");

    // `pages` is the source of truth; top-level widgets/layout only MIRROR
    // page 1 (see BiDashboardRow). Writing the mirror alone made the widget
    // invisible on any dashboard that had ever been saved with pages —
    // parsePages returns the stored pages and ignores the top level entirely —
    // and the builder's next save rebuilt the mirror from pages, silently
    // discarding it for good.
    const mirrorWidgets = parseWidgets(row.widgets);
    const pages = parsePages(row.pages, mirrorWidgets, parseLayout(row.layout, mirrorWidgets));
    const { widgets, layout, pages: nextPages } = appendWidgetToPages(pages, widget);

    // Store the data FIRST: updateDashboard strips rows from the document, so
    // without this the new widget would render empty until its first refresh.
    await syncWidgetResults(dashboardId, [widget]).catch(() => {});
    try {
      await updateDashboard(
        dashboardId,
        {
          widgets: widgets as unknown as Json,
          layout: layout as unknown as Json,
          pages: nextPages as unknown as Json,
        },
        { expectedVersion: row.version },
      );
      return;
    } catch (e) {
      if (e instanceof DashboardConflictError && attempt < APPEND_MAX_ATTEMPTS) continue;
      throw e;
    }
  }
}

export function publicDashboardUrl(slug: string): string {
  return `${window.location.origin}/share/bi/${slug}`;
}

/**
 * Row filters this viewer must respect for a dashboard: the filters of every
 * grant that applies to them (their user grants + their groups'), merged.
 * null = unrestricted (owner, or an unfiltered grant). What the page applies
 * is a second copy: the server already filtered what it served
 * (biGetSharedWidgetResults).
 *
 * Through my_resource_grants() (R492), which returns a grant's row filter but
 * never its mask's terms. Since migration 20261116000000 a grant with a mask
 * is not in the direct read, so reading the table here missed exactly those
 * grants' filters. A database without the function still serves every
 * applicable grant directly, and is read that way.
 */
export async function getMyDashboardRowFilters(dashboardId: string): Promise<BiRowFilter[] | null> {
  const viaFunction = await supabase.rpc("my_resource_grants", {
    _resource_type: "bi_dashboard",
    _resource_ids: [dashboardId],
  });
  const { data, error } = isMissingFunction(viaFunction.error)
    ? await supabase
        .from("iam_resource_grants")
        .select("row_filter")
        .eq("resource_type", "bi_dashboard")
        .eq("resource_id", dashboardId)
    : viaFunction;
  if (error || !data) return null;
  return mergeGrantRowFilters(data);
}

/** Count a dashboard view (owner or grantee); fire-and-forget, never throws. */
export function touchDashboardView(dashboardId: string): void {
  void supabase.rpc("bi_touch_view", { _dashboard_id: dashboardId }).then(
    () => {},
    () => {},
  );
}

// ── Version history ──────────────────────────────────────────────────────

export type BiVersionRow = {
  id: string;
  dashboard_id: string;
  label: string | null;
  name: string;
  widgets: Json;
  layout: Json;
  pages: Json;
  filters: Json;
  theme: Json;
  created_at: string;
};

/** Keep the newest N versions per dashboard; older ones are pruned on save. */
export const VERSION_KEEP = 30;
/** Minimum spacing between automatic snapshots. */
export const AUTO_SNAPSHOT_MS = 10 * 60 * 1000;

/** Epoch ms of the newest stored version (0 = none) — seeds the snapshot throttle. */
export async function latestDashboardVersionAt(dashboardId: string): Promise<number> {
  const { data } = await supabase
    .from("bi_dashboard_versions")
    .select("created_at")
    .eq("dashboard_id", dashboardId)
    .order("created_at", { ascending: false })
    .limit(1);
  return data?.[0] ? new Date(data[0].created_at).getTime() : 0;
}

export async function listDashboardVersions(dashboardId: string): Promise<BiVersionRow[]> {
  const { data, error } = await supabase
    .from("bi_dashboard_versions")
    .select("id, dashboard_id, label, name, widgets, layout, pages, filters, theme, created_at")
    .eq("dashboard_id", dashboardId)
    .order("created_at", { ascending: false })
    .limit(VERSION_KEEP);
  if (error) throw new Error(error.message);
  return (data ?? []) as BiVersionRow[];
}

/** Snapshot the dashboard's current persisted state into the history. */
export async function saveDashboardVersion(
  row: BiDashboardRow,
  label: string | null,
): Promise<void> {
  const { error } = await supabase.from("bi_dashboard_versions").insert({
    dashboard_id: row.id,
    user_id: row.user_id,
    label: label?.trim() || null,
    name: row.name,
    // Versions store the DEFINITION, not the data. Data is not versioned — it
    // is whatever the source says now — so keeping row snapshots here only
    // multiplied storage by the retention window. On restore, widgets hydrate
    // from the current bi_widget_results like any other load.
    widgets: stripWidgetData(row.widgets) as Json,
    layout: row.layout,
    pages: stripPagesData(row.pages) as Json,
    filters: row.filters,
    theme: row.theme,
  });
  if (error) throw new Error(error.message);
  // Prune beyond the retention window (best effort — RLS scopes to owner).
  const { data } = await supabase
    .from("bi_dashboard_versions")
    .select("id")
    .eq("dashboard_id", row.id)
    .order("created_at", { ascending: false })
    .range(VERSION_KEEP, VERSION_KEEP + 49);
  if (data && data.length > 0) {
    await supabase
      .from("bi_dashboard_versions")
      .delete()
      .in(
        "id",
        data.map((d) => d.id),
      );
  }
}

/** Restore a version onto the dashboard (does not delete newer versions). */
export async function restoreDashboardVersion(v: BiVersionRow): Promise<void> {
  await updateDashboard(v.dashboard_id, {
    name: v.name,
    widgets: v.widgets,
    layout: v.layout,
    pages: v.pages,
    filters: v.filters,
    theme: v.theme,
  });
}

/**
 * A direct-query widget as it should be DISPLAYED, given a live result.
 *
 * `query_mode: "direct"` re-runs the SQL at view time and draws the answer
 * instead of the stored snapshot. What it used to keep from the snapshot were
 * the two sentences: the title's reconciliation note and the narrative. Both
 * were computed against rows that are not the rows on screen, so a card could
 * read "The data has 3 rows, not 5." above five live bars, and its hover text
 * could quote a total from whenever the snapshot was last written.
 *
 * The refresh-time restatements cannot reach this: they rewrite the widget's
 * stored rows, and a direct widget's stored rows are not what it is drawing.
 *
 * Nothing here is persisted, and that is the point. A live result differs per
 * viewer and per filter, so the sentences have to be derived per view — which
 * also means they cannot go stale, because nothing keeps them.
 */
export function widgetForLiveResult(
  w: BiWidget,
  live: { columns: string[]; rows: Record<string, unknown>[]; truncated?: boolean },
): BiWidget {
  const merged: BiWidget = {
    ...w,
    columns: live.columns,
    rows: live.rows,
    truncated: live.truncated,
  };
  const restated = restateWidgetNote(merged);
  const withNote = restated
    ? { ...merged, title: restated.title, reconcile_note: restated.reconcile_note }
    : merged;
  return restateWidgetNarrative(withNote) ? { ...withNote, narrative: undefined } : withNote;
}
