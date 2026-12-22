// BI agent orchestrator: question → plan → SQL → chart → narrative.
//
// Runs entirely in the browser, calling our existing /api/chat endpoint with
// structured JSON-mode prompts. Pipeline:
//
//   1. PLAN — LLM reads the question + semantic layer → structured intent
//   2. SQL  — LLM writes a single SELECT constrained to known columns
//   3. EXEC — runs SQL through the in-browser DuckDB-Wasm engine (runQuery),
//      or an injected `execute` for warehouses and server-side callers
//   4. CHART — LLM picks chart type + axis fields
//   5. NARRATIVE — LLM writes a 2–3 sentence answer
//
// We keep the LLM calls small and JSON-only so they're fast and cheap.

import type { ForecastSetting } from "./mlForecast";
import type { Combine, MeasureCombine } from "./biCombine";
import { supabase } from "@/integrations/supabase/client";
// TYPE-ONLY, deliberately. sqlEngine pulls in lib/browserDuckdb, which imports
// `duckdb-mvp.wasm?url` — a Vite-only specifier. A value import here made this
// module unloadable outside a Vite build, and biAgent is mostly PROMPT
// CONSTRUCTION, which has no business needing a SQL engine to load.
//
// It broke the NL-to-SQL eval: it imports buildSqlPrompt from here, and Node
// resolved the .wasm as a package and died on its internal `env` import before
// a single question ran. The engine itself is reached dynamically below.
import type { ColumnDef, DatasetMeta, QueryResult } from "@/lib/sqlEngine";
import type { OntologySpec } from "@/lib/biOntology";
import {
  metricExpression,
  normaliseIdentQuotes,
  type SemanticDimension,
  type SemanticMetric,
} from "@/lib/semanticLayer";
import { parseModelChoice } from "@/utils/providers/modelChoice";
import { clientDeadlineMs } from "@/lib/llmDeadline";
import type { GovernedModelFields } from "@/lib/aiAnalyst";
import type { ScenarioParameter } from "@/lib/analystScenario";
import { computeInsightFacts, formatInsightFacts, queryRowLimit } from "@/lib/biInsightFacts";
import { unsupportedFigures, valuesStatedIn, verifyClaims } from "@/lib/biNumericClaims";
import { parseCompare, parseInsightKind } from "@/lib/biGeneratedShape";
import {
  isPreAggregated,
  latestPeriod,
  periodOrder,
  rateColumns,
  ratingColumns,
  stockColumns,
} from "@/lib/biColumnKinds";
import { queryNotAdditive, queryReason } from "@/lib/biQueryColumns";
import { humanizeField } from "@/lib/biInsights";
import {
  SHARED_OPTION_LINE,
  chartTypeFromWord,
  chartStepTypeLines,
  normalizeChartSpec,
  plannerTypeGuide,
  plannerTypeList,
} from "@/lib/biChartCatalog";

export type ColumnMeta = {
  description?: string;
  alias?: string;
  unit?: string;
  /** Semantic tag from the data-prep builder: location, category, currency… */
  semantic_type?: string;
};

export type SemanticEntry = {
  id: string;
  table_id: string;
  table_description: string | null;
  business_name: string | null;
  column_meta: Record<string, ColumnMeta>;
  primary_key: string | null;
  join_hints: { from: string; to: string; on: string }[];
  is_sample: boolean;
};

export type SavedMetric = {
  id: string;
  table_id: string | null;
  name: string;
  description: string | null;
  sql_expression: string;
  example_question: string | null;
};

/** Value formatting applied to a chart's numeric output. */
export type BiNumberFormat = "currency" | "percent";

/** One conditional-formatting rule (first match wins). */
export type BiCondRule = {
  /**
   * Numeric comparisons, or (table cells only, R498) a text match: "is"
   * equals `text` ignoring case, "contains" finds it anywhere — so a
   * sentiment column can read NEGATIVE in red without a number behind it.
   */
  op: "gt" | "gte" | "lt" | "lte" | "eq" | "neq" | "between" | "is" | "contains";
  value: number;
  /** The text an "is" / "contains" rule looks for. */
  text?: string;
  /** Upper bound for "between" (inclusive). */
  value2?: number;
  /** Colour key from COND_COLORS (biChartMath). */
  color: string;
  /** Table cells only: an icon drawn before the value (R498). */
  icon?: BiCondIcon;
};

export type BiCondIcon = "up" | "down" | "dot" | "flag" | "check" | "alert";

/** Conditional cell colouring for the pivot (matrix) widget. */
export type BiCondFormat =
  { mode: "scale"; color?: string } | { mode: "rules"; rules: BiCondRule[] };

/** Horizontal reference line on cartesian charts. */
export type BiRefLine = { mode: "avg" | "value"; value?: number; label?: string };

/** Analytics options shared by all chart specs (each renderer applies what it supports). */
export type BiChartAnalytics = {
  /** Category drill hierarchy (bar/hbar/pie); level 0 = the configured field. */
  drillFields?: string[];
  /** Default date bucketing for time series (line/area); viewers can toggle. */
  dateGrain?: "auto" | "day" | "week" | "month" | "quarter" | "year";
  /** Overlay of the previous bucket / same bucket last year (line/area, single series). */
  compare?: "prior_period" | "prior_year";
  /** Cumulative running total (line/area, single series). */
  running?: boolean;
  /** Linear trend line (line, single series). */
  trend?: boolean;
  /**
   * Forecast ahead (line, single series): a number of buckets for the built-in
   * forecaster, or an object attaching a registry forecast model's projection.
   */
  forecast?: ForecastSetting;
  refLine?: BiRefLine;
  /**
   * More measures, each drawn as its own series beside `yField` (R499):
   * bar, column, line and area draw one series per measure; a radar makes
   * each measure a spoke and draws one polygon per `xField` value. Ignored
   * when a `seriesField` splits the chart instead. A combo draws each as
   * bars or a line, and a pivot nests them under each column (R506).
   */
  extraMeasures?: string[];
  /**
   * A column holding each series' colour as #rrggbb (R500): a team's livery
   * on its line, whatever order the series come in. Line, area, bump and
   * radial bars read it; a value that is not a colour falls back to the
   * palette.
   */
  colorField?: string;
  /** Name each line at its last point, with its value (R500). */
  endLabels?: boolean;
  /**
   * Shaded spans along the x axis, each with a caption (R500): "Pit stops"
   * over laps 18–28. `from`/`to` are x values as they appear in the rows.
   */
  xBands?: { from: string | number; to: string | number; label?: string }[];
  /**
   * A line of the average over the last N points (R502), over a single
   * series: 7 smooths a daily series by the week.
   */
  movingAverage?: number;
  /** Log scale on the value axis (R502); values of zero or less are left out. */
  logScale?: boolean;
  /**
   * How rows that share a bar, a slice, a point or a period combine (R575):
   * added up, averaged, the lowest, the highest or the latest date's. Unset
   * reads the column (R574): the widget's query, its name, then its values.
   */
  combine?: Combine;
  /**
   * Each measure's own way, where a chart draws several (R577): a combo's
   * bars of sales added up beside a line of averages averaged. It outranks
   * `combine` for the measures it names.
   */
  combineBy?: MeasureCombine[];
  /** A range slider under the x axis to zoom into part of a long series (R502). */
  zoomBar?: boolean;
  /**
   * The parts of each column, bar or stacked area as shares of 100% (R505),
   * so the mix compares across categories of different sizes. Applies where
   * the parts stack; the tooltip still gives each part's value.
   */
  percentStack?: boolean;
  /** Where the legend sits (R505). Unset puts it under the chart. */
  legend?: BiLegendPlacement;
  /**
   * Notes pinned to the chart (R505), each at an x value as the chart shows
   * it: "Heatwave" over 2026-07-14. A note sits above the highest mark at its
   * x; a note whose x the chart does not show is not drawn.
   */
  annotations?: BiAnnotation[];
};

/** Where a chart's legend sits (R505); "none" leaves it out. */
export type BiLegendPlacement = "bottom" | "top" | "right" | "none";

/** A note pinned to a chart at one x value (R505). */
export type BiAnnotation = { x: string | number; text: string };

/** The pictures a pictogram counts in (R502). */
export type BiPictogramIcon = "person" | "bike" | "car" | "house" | "coin" | "box";

/** What a percent format's numbers are: 0.14 ("ratio") or 14 ("percent") for 14%. */
export type BiPercentOf = "ratio" | "percent";

/** Per-column display format for table widgets. */
export type BiColumnFormat = {
  format?: BiNumberFormat | "number";
  /** See ChartSpec.percentOf; unset is read from the column's values (R512). */
  percentOf?: BiPercentOf;
  currency?: string;
  decimals?: number;
  /**
   * How the cell is drawn (R498). Unset draws the value. "bar" draws a data
   * bar sized against the column's largest value; "image" and "link" read
   * the cell as a URL, and only http(s) (and data:image for pictures) are
   * ever rendered as one.
   */
  display?: "bar" | "image" | "link";
  /** Colour scale or first-match rules for this column's cells (R498). */
  cond?: BiCondFormat;
  /** A matching rule tints the whole row, not just this cell (R498). */
  rowHighlight?: boolean;
  /** The column's header as readers see it ("Sales (Sum)"), R499. */
  label?: string;
  /** Text around the formatted value: "25" with suffix " pts" reads "25 pts" (R500). */
  prefix?: string;
  suffix?: string;
};

/**
 * What a ranked narrative's measure is (R512): added up per item ("sum"), a
 * running total whose latest value is each item's ("running"), or an average
 * or rate, averaged ("average"). Unset is read from the column's name.
 */
export type BiMeasureIs = "sum" | "running" | "average";

/** What a KPI's latest period is compared with (R498). */
export type BiKpiCompare = "previous" | "year" | "none";

/**
 * Narratives computed from a widget's rows (R498). They are recomputed on
 * every render, so they follow the dashboard's filters like a chart does —
 * unlike "AI insight", which is prose written once about one snapshot.
 */
export type BiInsightKind =
  "top" | "bottom" | "change" | "forecast" | "anomaly" | "growth" | "movers" | "figures";

export type ChartSpec = {
  format?: BiNumberFormat;
  /**
   * What a "percent" format's numbers are (R512): "ratio" reads 0.14 as 14%,
   * "percent" reads 14 as 14%. Unset is read from the measures: all between
   * -1 and 1, with fractions among them, are ratios.
   */
  percentOf?: BiPercentOf;
  /** ISO 4217 code used when format is "currency" (default USD). */
  currency?: string;
  /** Fixed fraction digits (0-4); undefined = auto/compact. */
  decimals?: number;
  /** Tables, and a pivot's measures (R506): per-column formats keyed by column name. */
  columnFormats?: Record<string, BiColumnFormat>;
} & BiChartAnalytics &
  (
    | {
        type: "table";
        /** false hides the totals row (R499); a total is shown by default. */
        totals?: boolean;
        /** Alternate rows shaded, for long lists read across (R500). */
        striped?: boolean;
      }
    | {
        /**
         * One card per row (R500): a podium of three, a fastest lap, the
         * races left. Text comes from templates — "{{given_name}}
         * **{{family_name}}**" — so a card reads like a design, not a grid.
         * "tiles" stand side by side; "rows" are wide strips, one per row.
         */
        type: "cards";
        layout?: "tiles" | "rows";
        /** The big picture on each card (an http(s) or data:image value). */
        imageField?: string;
        /** Small pictures beside it — a flag, a team badge. */
        iconFields?: string[];
        /** Above the picture, e.g. "**{{finish_position|ordinal}}** Place". */
        heading?: string;
        /** The name line, in the accent colour. */
        title: string;
        /** Lines under the title, one per line of the template. */
        body?: string;
        /** "rows" layout: the number at the start and the value at the end. */
        lead?: string;
        value?: string;
        /** Cards shown (default 4 tiles, 6 rows). */
        max?: number;
      }
    | {
        /**
         * Where each row started and where it ended (R500): a bar from
         * `startField` to `endField` per `categoryField`, green where it
         * improved, red where it fell back, a dot where it held. Positions
         * improve downwards, so `lowerIsBetter` is the default.
         */
        type: "range";
        categoryField: string;
        startField: string;
        endField: string;
        higherIsBetter?: boolean;
        /** Text beside each bar, e.g. "Russell: +0 (1 → 1)". */
        labelField?: string;
      }
    | {
        /** Concentric arcs, one per name, longest for the largest (R500). */
        type: "radialbar";
        nameField: string;
        valueField: string;
      }
    | {
        /**
         * Rank over time (R500): one line per series, 1 at the top, named
         * at both ends — positions lap by lap, standings week by week.
         */
        type: "bump";
        xField: string;
        yField: string;
        seriesField: string;
      }
    | {
        /**
         * Points at a latitude and longitude (R501): stations, stores,
         * sensors. Coloured by a category (or a #rrggbb column), sized by a
         * measure, with zoom and pan. Street tiles are drawn only when the
         * deployment names a tile server (PUBLIC_MAP_TILES_URL).
         */
        type: "pointmap";
        latField: string;
        lngField: string;
        colorField?: string;
        sizeField?: string;
        labelField?: string;
      }
    | {
        /**
         * One pin per row along a winding road, in row order (R501): the days
         * of a week, the stages of a journey, each pin holding its value.
         */
        type: "journey";
        categoryField: string;
        valueField: string;
        colorField?: string;
      }
    | {
        /**
         * The dashboard's parameters as controls on the canvas (R501): radio
         * lists, dropdowns, dates. No query of its own.
         */
        type: "controls";
        /** Parameter names, in the order shown. */
        params: string[];
        /** A line or two above the controls, in Markdown. */
        intro?: string;
      }
    | {
        /**
         * Pareto (R502): the categories as bars, largest first, with the
         * running share of the total as a line on its own axis and a mark at
         * 80% — which few causes make most of the effect.
         */
        type: "pareto";
        categoryField: string;
        valueField: string;
      }
    | {
        /** One square per day, a column per week, coloured by the value (R502). */
        type: "calendar";
        dateField: string;
        valueField: string;
      }
    | {
        /**
         * The same small chart once per value of `splitField` (R502), on one
         * shared scale so the panels compare at a glance.
         */
        type: "smallmultiples";
        xField: string;
        yField: string;
        splitField: string;
        kind?: "line" | "bar";
      }
    | {
        /**
         * Rows of pictures, one per `unit` of the value (R502): "each bike is
         * a million rides".
         */
        type: "pictogram";
        categoryField: string;
        valueField: string;
        icon?: BiPictogramIcon;
        /** What one picture stands for; chosen from the data when unset. */
        unit?: number;
      }
    | {
        type: "kpi";
        valueField: string;
        label?: string;
        targetField?: string;
        /**
         * Rows are a series over this date column (R498): the tile shows the
         * latest period, its change against `compareTo` and, with
         * `sparkline`, the line of periods behind it. Bucketed by the shared
         * `dateGrain` ("auto" = the grain the rows are already at).
         */
        dateField?: string;
        compareTo?: BiKpiCompare;
        sparkline?: boolean;
        /** Costs, churn, defects: a fall is the good news, so green goes down. */
        lowerIsBetter?: boolean;
      }
    | {
        type: "insight";
        kind: BiInsightKind;
        /** The measure the sentence is about. */
        valueField: string;
        /** top / bottom / movers: what is ranked. */
        categoryField?: string;
        /** change / forecast / anomaly / growth / movers: the period column. */
        dateField?: string;
        /** How many items a ranking lists (1–10, default 3). */
        topN?: number;
        /** growth: how many periods the rate is compounded over. */
        periods?: number;
        /** The measure's name in the sentence (default: the column, humanised). */
        label?: string;
        /** The author's own sentence, with {{tokens}} filled from the data. */
        template?: string;
        lowerIsBetter?: boolean;
        /** top / bottom: what the measure is (R512); unset reads the column's name. */
        measureIs?: BiMeasureIs;
        /** The colour the sentence's figures are set in, #rrggbb (R501). */
        valueColor?: string;
        /** Leave out the lightbulb, for a sentence that is part of a design. */
        hideIcon?: boolean;
      }
    | { type: "bar"; xField: string; yField: string; seriesField?: string; stacked?: boolean }
    | { type: "hbar"; xField: string; yField: string }
    | { type: "line"; xField: string; yField: string; seriesField?: string }
    | { type: "area"; xField: string; yField: string; seriesField?: string }
    // Stacked column (vertical) — xField category, yField measure, split by seriesField.
    | { type: "scolumn"; xField: string; yField: string; seriesField: string }
    // Stacked horizontal bar — xField category, yField measure, split by seriesField.
    | { type: "shbar"; xField: string; yField: string; seriesField: string }
    // Animated bar-chart race — xField category (racing bars), yField measure, timeField frames.
    | {
        type: "barrace";
        xField: string;
        yField: string;
        timeField: string;
        /**
         * Rows per frame. Set from a title that promised a number, because
         * a race titled "Top 10 Customers" that draws twelve is a title
         * the chart does not keep. Undefined leaves the renderer's default.
         */
        topN?: number;
      }
    // Sankey flow — xField=source node, yField=target node, valueField=flow magnitude.
    | { type: "sankey"; xField: string; yField: string; valueField: string }
    // Nightingale / polar-area rose — one wedge per nameField, radius ∝ valueField.
    | { type: "nightingale"; nameField: string; valueField: string }
    // Radar / spider — one spoke per xField category, radius=yField, optional multi-series.
    | { type: "radar"; xField: string; yField: string; seriesField?: string }
    | { type: "pie"; nameField: string; valueField: string }
    | {
        /**
         * Bars and lines over one x axis. More measures (R506) come from
         * `extraMeasures`: each is drawn as bars unless `extraLines` names
         * it. Lines read the right-hand axis unless `lineAxis` is "left",
         * for measures in the bars' units (a target beside sales).
         */
        type: "combo";
        xField: string;
        barField: string;
        lineField: string;
        extraLines?: string[];
        /** The bars stack instead of standing side by side. */
        stackBars?: boolean;
        lineAxis?: "left" | "right";
      }
    | { type: "scatter"; xField: string; yField: string; sizeField?: string }
    | { type: "funnel"; nameField: string; valueField: string }
    | { type: "waterfall"; xField: string; yField: string }
    | { type: "gauge"; valueField: string; label?: string; targetField?: string; max?: number }
    | {
        type: "treemap";
        nameField: string;
        valueField: string;
        /**
         * A second measure that colours each tile (R505): sized by sales,
         * coloured by margin. Without it the tiles take the palette.
         */
        colorMeasure?: string;
        /**
         * How `colorMeasure` is coloured: "sequential" from pale to deep
         * across its range; "diverging" splits at zero, green above and red
         * below (the other way round with `lowerIsBetter`).
         */
        scale?: "sequential" | "diverging";
        lowerIsBetter?: boolean;
      }
    | {
        type: "heatmap";
        xField: string;
        yField: string;
        valueField: string;
        /**
         * "diverging" colours below zero green and above it red, white-free
         * so it reads on dark (R500): lap time against a driver's own median.
         * Rows keep the order the query returned them in.
         */
        scale?: "sequential" | "diverging";
      }
    // Word cloud — words sized by frequency of textField (optionally weighted by valueField).
    | { type: "wordcloud"; textField: string; valueField?: string }
    | { type: "boxplot"; xField: string; yField: string }
    | {
        /**
         * A pivot. With `extraMeasures` (R506) every column value heads one
         * column per measure, and `columnFormats` gives each measure its
         * header, number format, colours and icons. A measure that is an
         * average, a rate or a percentage gets no total: adding them up
         * means nothing.
         */
        type: "matrix";
        rowField: string;
        colField: string;
        valueField: string;
        /** Optional second row level — rows become expandable groups with subtotals. */
        rowSubField?: string;
        condFormat?: BiCondFormat;
      }
    | {
        /**
         * A filled map of countries or (R506) US states. `region` unset
         * chooses from the values: states when nearly all of them are states
         * and more are states than countries (postal codes are also country
         * codes: CO is Colombia), or when the column is named for states.
         */
        type: "map";
        locationField: string;
        valueField: string;
        region?: "world" | "us";
      }
    | { type: "bubblemap"; locationField: string; valueField: string; region?: "world" | "us" }
    | { type: "ontology"; spec: OntologySpec }
  );

export type BiPlan = {
  intent: string;
  tables: string[];
  metrics: string[];
  breakdowns: string[];
  time_grain?: "day" | "week" | "month" | "quarter" | "year" | null;
  filters?: string[];
};

export type BiTurn = {
  question: string;
  plan?: BiPlan;
  sql?: string;
  result?: QueryResult;
  chart?: ChartSpec;
  narrative?: string;
  /** Names of the knowledge documents the analyst was given for this turn. */
  docNames?: string[];
  error?: string;
  status: "planning" | "writing_sql" | "executing" | "charting" | "summarizing" | "done" | "error";
};

// ── LLM via /api/bi (JSON-mode) ──────────────────────────────────────────

export type LlmJsonOpts = {
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  temperature?: number;
  /** Completion-token cap; raise it for large structured outputs (deck plans). */
  maxTokens?: number;
  /**
   * Which step of the BI agent this is, so the trace says so.
   *
   * The server has always mapped this to a surface name; nothing sent it,
   * which left every BI call recorded as "BI Agent: Generic" and made plan,
   * SQL, chart and narrative spend indistinguishable in Traces.
   */
  stage?: "plan" | "sql" | "chart" | "narrative" | "suggestions" | "report" | "question";
};

/**
 * The shape of "ask a model for JSON", so callers can supply their own.
 *
 * `llmJson` below reads the BROWSER's session, which is right for every
 * in-app surface and impossible on two others: a public embed has no session,
 * and a cron pass has no browser. Those paths inject a server-side
 * implementation that authenticates as the resource's OWNER instead — see
 * src/utils/analyst/run.server.ts. Everything downstream stays identical, so
 * an embedded analyst and a signed-in one run the same reasoning code.
 */
export type LlmJsonFn = <T>(opts: LlmJsonOpts) => Promise<T>;

export async function llmJson<T>(opts: LlmJsonOpts): Promise<T> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Not signed in");

  // opts.model may be an encoded "provider::model" choice (see modelChoice).
  const choice = parseModelChoice(opts.model);
  // Hard deadline: without it a stalled provider leaves every AI spinner
  // (analyst, insights, ontology, generate) hanging forever.
  //
  // DERIVED from the server's, so it always outlasts it — at a flat 120s the
  // client gave up first on any large plan and the server's much more
  // specific message never reached the user. Reasoning models get a longer
  // clock on both sides; see src/lib/llmDeadline.ts.
  const ctrl = new AbortController();
  const clientTimeoutMs = clientDeadlineMs(opts.maxTokens, choice?.model ?? opts.model);
  const timer = setTimeout(() => ctrl.abort(), clientTimeoutMs);
  let resp: Response;
  let data: { result?: T; error?: string; raw?: string };
  try {
    resp = await fetch("/api/bi", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        systemPrompt: opts.systemPrompt,
        userPrompt: opts.userPrompt,
        provider: choice?.provider,
        model: choice?.model,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
        stage: opts.stage,
      }),
      signal: ctrl.signal,
    });
    // Read under the deadline too: a slow answer's headers come long before
    // its body (utils/http/earlyHeaders.server). What is not JSON is a
    // proxy's own page, or an answer cut off on the way.
    data = await resp.json().catch((e: unknown) => {
      if ((e as Error).name === "AbortError") throw e;
      return {};
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") {
      throw new Error(
        `The AI call timed out after ${Math.round(clientTimeoutMs / 1000)}s — the selected model/provider isn't responding. Check the model picker and your Integrations.`,
      );
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok || !data.result) {
    throw new Error(
      data.error ||
        `The model's answer did not arrive (HTTP ${resp.status}). Try again; if it keeps ` +
          "happening, pick a faster model or tell your administrator.",
    );
  }
  return data.result;
}

// ── Governed semantic models in the analyst's prompts ─────────────────────
//
// The semantic layer is only worth its name if EVERY AI surface computes
// "revenue" the same way. metric_query enforces that for agent chat; the BI
// analyst writes raw SQL, so it gets the governed definitions injected into
// its schema context with an instruction to use them verbatim. Loaded once
// per minute under RLS (own + IAM-shared models) and filtered to models over
// the tables actually in context.

export type GovernedModelRow = {
  name: string;
  label: string | null;
  source_kind: string;
  source_table: string;
  /** The local dataset a `data_table` model is built over. */
  table_id?: string | null;
  /** The connection a `warehouse` model reads. */
  connection_id?: string | null;
  dimensions: SemanticDimension[];
  metrics: SemanticMetric[];
  /** Declared assumptions — what a what-if scenario is allowed to vary. */
  parameters?: ScenarioParameter[];
};

/**
 * Whether a governed model is built over this dataset: the same table on the
 * same source (R582).
 *
 * Matching by table name alone let a model stand for any table that shared
 * its name. A warehouse model over `public.orders` on one connection was
 * offered for `public.orders` on another, and a model over one local
 * `saas_sales` for another dataset called `saas_sales`. Compiled, such a step
 * answered from the model's table, not the one the analyst was asked about.
 *
 * A warehouse table's dataset id is `connectionId:schema.table`
 * (warehouseTablesAsDatasets); a local dataset's is its row id, which has no
 * colon. A local model names its dataset by id; one that names none is
 * matched to a local dataset by name.
 */
export function governedModelIsOver(model: GovernedModelRow, dataset: DatasetMeta): boolean {
  if (model.source_kind === "warehouse") {
    return (
      dataset.id.toLowerCase() ===
      `${model.connection_id ?? ""}:${model.source_table}`.toLowerCase()
    );
  }
  if (dataset.id.includes(":")) return false;
  return model.table_id
    ? model.table_id === dataset.id
    : model.source_table.toLowerCase() === dataset.name.toLowerCase();
}

let governedCache: { at: number; rows: GovernedModelRow[] } | null = null;
const GOVERNED_TTL_MS = 60_000;

/** Refresh the governed-model cache; callers await this before prompting. */
export async function ensureGovernedCatalog(): Promise<void> {
  if (governedCache && Date.now() - governedCache.at < GOVERNED_TTL_MS) return;
  try {
    const { data } = await supabase
      .from("semantic_models")
      .select(
        "name, label, source_kind, source_table, table_id, connection_id, dimensions, metrics, parameters",
      );
    governedCache = {
      at: Date.now(),
      rows: (data ?? []).map((r) => ({
        name: r.name,
        label: r.label,
        source_kind: r.source_kind,
        source_table: r.source_table,
        table_id: r.table_id,
        connection_id: r.connection_id,
        dimensions: Array.isArray(r.dimensions) ? (r.dimensions as SemanticDimension[]) : [],
        metrics: Array.isArray(r.metrics) ? (r.metrics as SemanticMetric[]) : [],
        parameters: Array.isArray(r.parameters) ? (r.parameters as ScenarioParameter[]) : [],
      })),
    };
  } catch {
    // Prompts must never fail because the catalog didn't load.
    governedCache = { at: Date.now(), rows: [] };
  }
}

/**
 * Governed definitions for the tables in context. Exported for tests (the
 * cache-fed wrapper below is what prompts call).
 *
 * Matches warehouse-backed models as well as local ones — the old
 * `source_kind === "data_table"` filter meant WAREHOUSE-backed models
 * contributed nothing at all, so the analyst improvised formulas for exactly
 * the tables where a wrong formula is most expensive. Each model is matched to
 * the table it is built over on its own source (`governedModelIsOver`), not to
 * any table of the same name.
 *
 * Every cap DISCLOSES what it dropped: a silently truncated list of governed
 * definitions reads as a complete one, and the analyst then treats an omitted
 * metric as fair game to reinvent.
 */
export function governedLinesFor(datasets: DatasetMeta[], rows: GovernedModelRow[]): string[] {
  const matched = rows.filter((m) => datasets.some((d) => governedModelIsOver(m, d)));
  const lines: string[] = [];
  const MODEL_CAP = 8;
  const FIELD_CAP = 16;
  for (const m of matched.slice(0, MODEL_CAP)) {
    lines.push(`MODEL ${m.name}${m.label ? ` (${m.label})` : ""} over TABLE ${m.source_table}:`);
    for (const met of m.metrics.slice(0, FIELD_CAP)) {
      try {
        lines.push(
          `  ${met.name} = ${metricExpression(met, m.metrics)}${met.format ? `  [${met.format}]` : ""}` +
            (met.description ? `  -- ${met.description.slice(0, 100)}` : ""),
        );
      } catch {
        /* skip malformed metric rather than break the prompt */
      }
    }
    if (m.metrics.length > FIELD_CAP) {
      lines.push(`  … ${m.metrics.length - FIELD_CAP} more metric(s) not shown`);
    }
    for (const d of m.dimensions.slice(0, FIELD_CAP)) {
      lines.push(`  dim ${d.name} = ${d.sql}${d.type ? ` (${d.type})` : ""}`);
    }
    if (m.dimensions.length > FIELD_CAP) {
      lines.push(`  … ${m.dimensions.length - FIELD_CAP} more dimension(s) not shown`);
    }
  }
  if (matched.length > MODEL_CAP) {
    lines.push(`… ${matched.length - MODEL_CAP} more governed model(s) not shown`);
  }
  return lines;
}

function governedLines(datasets: DatasetMeta[]): string[] {
  return governedLinesFor(datasets, governedCache?.rows ?? []);
}

/**
 * The governed models over these tables, as plain field names.
 *
 * `governedLinesFor` renders definitions for a PROMPT; this returns the
 * vocabulary a caller can validate against — which the AI Analyst needs in
 * order to compile a step instead of describing one. Same cache, same
 * table-matching rule, so what the model is offered and what it is allowed
 * to name cannot drift apart.
 */
export function governedCatalogFrom(
  datasets: DatasetMeta[],
  rows: GovernedModelRow[],
): GovernedModelFields[] {
  // Scoped to the tables actually in play. A model over a table this analyst
  // cannot see must not appear in its vocabulary: the plan would name it, the
  // compile would run against data outside the analyst's scope, and the step
  // would answer from somewhere the reader never agreed to.
  return rows.filter((m) => datasets.some((d) => governedModelIsOver(m, d))).map(governedFields);
}

function governedFields(m: GovernedModelRow): GovernedModelFields {
  return {
    name: m.name,
    label: m.label ?? undefined,
    table: m.source_table,
    metrics: m.metrics.map((x) => x.name).filter(Boolean),
    dimensions: m.dimensions.map((x) => x.name).filter(Boolean),
    timeDimensions: m.dimensions.filter((x) => x.type === "time").map((x) => x.name),
    parameters: m.parameters ?? [],
  };
}

export function governedCatalogFor(datasets: DatasetMeta[]): GovernedModelFields[] {
  return governedCatalogFrom(datasets, governedCache?.rows ?? []);
}

/**
 * Every governed model this session can read, for looking one up by name
 * (a step's model, to read its declared parameters). Never a plan's
 * vocabulary: that is `governedCatalogFor` the tables in scope.
 */
export function governedModelsKnown(): GovernedModelFields[] {
  return (governedCache?.rows ?? []).map(governedFields);
}

// ── Schema description for the LLM ────────────────────────────────────────

// Exported for the dedicated AI Analyst (lib/aiAnalyst), whose plan and
// self-check prompts must describe the schema EXACTLY as SQL generation
// does — two schema texts drifting apart is how a plan asks for a column
// the SQL step cannot see.
export function describeSchema(
  datasets: DatasetMeta[],
  semantics: Map<string, SemanticEntry>,
  metrics: SavedMetric[],
): string {
  const tableLines = datasets.map((d) => {
    const sem = semantics.get(d.id);
    const cols = d.columns.map((c) => describeColumn(c, sem?.column_meta?.[c.name])).join(", ");
    const desc = sem?.table_description
      ? ` -- ${sem.table_description}`
      : d.is_sample
        ? " -- sample dataset"
        : "";
    return `TABLE ${d.name} (${cols})${desc}`;
  });

  const metricLines = metrics
    .filter((m) => m.sql_expression)
    .map((m) => `- ${m.name}: ${m.sql_expression}${m.description ? `  // ${m.description}` : ""}`);

  const joinLines: string[] = [];
  semantics.forEach((s) => {
    for (const h of s.join_hints || []) {
      joinLines.push(`- ${h.from} JOIN ${h.to} ON ${h.on}`);
    }
  });

  const govLines = governedLines(datasets);

  // A `date` column is PHYSICALLY TEXT, and the model has to be told.
  //
  // duckType maps date → VARCHAR in both engines, deliberately: values arrive
  // in mixed formats and a failed CAST would drop the row rather than the
  // value. But the schema above says "(date)", so a model reasonably writes
  // DATE_TRUNC('month', CloseDate) — and DuckDB answers
  //   Binder Error: No function matches date_trunc(STRING_LITERAL, VARCHAR)
  // which is a wall, not a hint.
  //
  // MEASURED across this account's 254 saved widget queries: 6 use a date
  // function, 4 cast and 2 do not. Nothing in the prompt said which was
  // required, so the model was coin-flipping on it.
  const dateColumns = datasets.some((d) => d.columns.some((c) => c.type === "date"));

  return [
    "AVAILABLE TABLES:",
    ...tableLines,
    dateColumns
      ? "\nDATE COLUMNS ARE STORED AS TEXT. A column marked (date) holds an ISO-like " +
        "string, not a DATE. Before any date function or date arithmetic, cast it: " +
        "DATE_TRUNC('month', CAST(col AS DATE)), EXTRACT(year FROM CAST(col AS DATE)). " +
        "For a non-ISO format use strptime(col, '%m/%d/%Y') instead of CAST. " +
        "Comparing or grouping the raw text is fine and needs no cast."
      : "",
    metricLines.length ? "\nSAVED METRICS (use these formulas verbatim):" : "",
    ...metricLines,
    govLines.length
      ? "\nGOVERNED SEMANTIC MODELS (authoritative business definitions — when the question " +
        "uses one of these metric or dimension names, compute it with EXACTLY this expression " +
        "over the model's table; never improvise a different formula):"
      : "",
    ...govLines,
    joinLines.length ? "\nJOIN HINTS:" : "",
    ...joinLines,
  ]
    .filter(Boolean)
    .join("\n");
}

export function describeColumn(c: ColumnDef, meta?: ColumnMeta): string {
  // THE TYPE IS PARENTHESISED SO IT CANNOT BE READ AS PART OF THE NAME.
  //
  // This used to be `${name} ${type}`, which renders a column named `season`
  // of type `number` as `season number` — indistinguishable from a column
  // genuinely called "season number". The model duly wrote "season number",
  // and the engine's own error ("a name containing a space must be quoted")
  // reinforced the misreading rather than correcting it.
  //
  // It accounted for FIVE of sixteen failures in the first DuckDB eval run,
  // across four different tables — every one of them a question about a
  // `season` column. Not an edge case: any single-word column name that reads
  // as a noun modifier collides with its own type.
  const parts = [`${c.name} (${c.type})`];
  // The values a low-cardinality string column actually holds. Without these
  // the model has to guess a literal — `= 'Yes'` against data holding `Y` —
  // and the query silently returns nothing. "Match literals exactly as they
  // appear in the schema" is only actionable once they appear in the schema.
  if (c.values?.length) parts.push(`values=[${c.values.join("|")}]`);
  // Blanks are invisible otherwise. `Region (string) values=[AMER|APAC|EMEA]`
  // reads as "every row has one of three regions" whether or not three rows
  // are empty — so asked for "each region that has one recorded", the model
  // had nothing to filter on and reported the blank group as a fourth region.
  if (c.hasBlanks) parts.push("has_blanks");
  if (meta?.semantic_type) parts.push(`semantic=${meta.semantic_type}`);
  if (meta?.alias) parts.push(`alias="${meta.alias}"`);
  if (meta?.unit) parts.push(`unit=${meta.unit}`);
  if (meta?.description) parts.push(`-- ${meta.description}`);
  return parts.join(" ");
}

// ── Unstructured context: knowledge-base documents ───────────────────────
//
// Selected documents are chunked and lexically scored against the question;
// the top chunks (or the opening, when nothing matches) go into the plan and
// narrative prompts so the analyst can cross-reference structured results
// with unstructured content — and honestly say when they don't relate.

export type BiDoc = { id: string; name: string; kbName: string; content: string };

export type BiDocExcerpt = {
  name: string;
  kbName: string;
  excerpts: string[];
  /** False when no chunk overlapped the question — the opening is shown instead. */
  matched: boolean;
};

const DOC_STOP = new Set(
  "the a an and or but of to in on for with is are was were be this that it as at by from what how why when which show me per top total average count sum".split(
    " ",
  ),
);
const DOC_CONTENT_CAP = 120_000; // chars scanned per document
const CHUNK_TARGET = 700; // chars per excerpt chunk
const MAX_CHUNKS_PER_DOC = 3;
const TOTAL_EXCERPT_BUDGET = 9_000; // chars across all documents

function chunkDocContent(content: string): string[] {
  const chunks: string[] = [];
  let buf = "";
  for (const p of content.slice(0, DOC_CONTENT_CAP).split(/\n{2,}/)) {
    const para = p.trim();
    if (!para) continue;
    if (buf && buf.length + para.length + 1 > CHUNK_TARGET) {
      chunks.push(buf);
      buf = "";
    }
    buf = buf ? `${buf}\n${para}` : para;
    while (buf.length > CHUNK_TARGET * 2) {
      chunks.push(buf.slice(0, CHUNK_TARGET * 2));
      buf = buf.slice(CHUNK_TARGET * 2);
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

export function extractDocExcerpts(question: string, docs: BiDoc[]): BiDocExcerpt[] {
  const terms = Array.from(
    new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !DOC_STOP.has(t)),
    ),
  );
  const perDocBudget = Math.max(1200, Math.floor(TOTAL_EXCERPT_BUDGET / Math.max(docs.length, 1)));
  return docs.map((doc) => {
    const scored = chunkDocContent(doc.content).map((chunk, idx) => {
      const lower = chunk.toLowerCase();
      let score = 0;
      for (const term of terms) {
        let from = 0;
        let count = 0;
        while (count < 4) {
          const at = lower.indexOf(term, from);
          if (at === -1) break;
          count += 1;
          from = at + term.length;
        }
        if (count > 0) score += 1 + (count - 1) * 0.25;
      }
      return { chunk, idx, score };
    });
    const hits = scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_CHUNKS_PER_DOC);
    const matched = hits.length > 0;
    // No overlap → hand the model the opening so it can judge (and honestly
    // report) whether the document relates to the data at all.
    const picked = matched ? hits.sort((a, b) => a.idx - b.idx) : scored.slice(0, 1);
    const excerpts: string[] = [];
    let used = 0;
    for (const p of picked) {
      const room = perDocBudget - used;
      if (room <= 0) break;
      const text = p.chunk.length > room ? `${p.chunk.slice(0, room)}…` : p.chunk;
      excerpts.push(text);
      used += text.length;
    }
    return { name: doc.name, kbName: doc.kbName, excerpts, matched };
  });
}

function describeDocs(docs: BiDocExcerpt[]): string {
  const blocks = docs.map((d) => {
    const note = d.matched ? "" : " [no keyword overlap with the question — opening shown]";
    const body = d.excerpts.map((e) => `> ${e.replace(/\n/g, "\n> ")}`).join("\n> […]\n");
    return `DOCUMENT "${d.name}" (knowledge base "${d.kbName}")${note}:\n${body}`;
  });
  return `SELECTED KNOWLEDGE DOCUMENTS (unstructured context):\n${blocks.join("\n\n")}`;
}

// ── Pipeline steps ───────────────────────────────────────────────────────

export async function planQuestion(args: {
  question: string;
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  docs?: BiDocExcerpt[];
  model?: string;
}): Promise<BiPlan> {
  await ensureGovernedCatalog();
  const schema = describeSchema(args.datasets, args.semantics, args.metrics);
  const docBlock = args.docs?.length
    ? `\n\n${describeDocs(args.docs)}\nThe documents are unstructured context only — SQL can ONLY query the tables above. ` +
      "If a document suggests a breakdown or filter that exists in the schema, prefer it."
    : "";
  const plan = await llmJson<BiPlan>({
    model: args.model,
    stage: "plan",
    systemPrompt:
      "You are a BI planning agent. Read the user's question and the schema, then output a structured plan as JSON. " +
      "Only use tables and columns that exist in the schema. Be precise.",
    userPrompt: `${schema}${docBlock}\n\nQUESTION: ${args.question}\n\nReturn JSON with this exact shape:\n{\n  "intent": "short description of what the user wants",\n  "tables": ["table_name"],\n  "metrics": ["metric or aggregation"],\n  "breakdowns": ["column to group by"],\n  "time_grain": "day|week|month|quarter|year|null",\n  "filters": ["plain-English filters"]\n}`,
  });
  return plan;
}

export async function generateSql(args: {
  question: string;
  plan: BiPlan;
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  /** e.g. "Snowflake" — switches the prompt from the local engine to warehouse SQL. */
  dialect?: string;
  /** Which local engine will run this, when no warehouse `dialect` is set. */
  localEngine?: "alasql" | "duckdb";
  model?: string;
  /**
   * A previous attempt that RAN but returned more rows than the caller can
   * keep. Distinct from `repair` because nothing failed — telling the model
   * its statement "FAILED" when it succeeded teaches it the wrong lesson.
   * The rewrite must return the COMPLETE answer in <= cap rows (aggregate,
   * bucket, or pivot the long dimension), not the same query with a LIMIT —
   * a LIMIT is exactly the truncation being repaired.
   */
  reshape?: { sql: string; rowCount: number; cap: number };
  /**
   * A previous attempt and the engine error it produced. Given these, the model
   * fixes that statement rather than generating from scratch — the second try
   * is otherwise likely to reproduce the same mistake.
   */
  repair?: { sql: string; error: string };
  /** Model transport; defaults to the browser session. See LlmJsonFn. */
  llm?: LlmJsonFn;
}): Promise<string> {
  await ensureGovernedCatalog();
  const schema = describeSchema(args.datasets, args.semantics, args.metrics);
  const { systemPrompt, userPrompt } = buildSqlPrompt({ ...args, schema });
  const ask = args.llm ?? llmJson;
  const out = await ask<{ sql: string }>({
    model: args.model,
    systemPrompt,
    userPrompt,
    stage: "sql",
  });
  return sqlForEngine(out.sql, args);
}

/**
 * Generated SQL in the quoting of the engine that runs it.
 *
 * The prompt says DuckDB takes double quotes, and a small model wrote
 * `Order Date` in backticks anyway — on its first attempt and again on the
 * repair pass shown DuckDB's own error (R512 UI test: two analyst steps, no
 * answer). Backticks are never valid DuckDB quoting, so they are rewritten
 * rather than sent. A warehouse dialect, or AlaSQL, keeps what was written.
 */
export function sqlForEngine(
  sql: string,
  target: { dialect?: string; localEngine?: "alasql" | "duckdb" },
): string {
  if (typeof sql !== "string" || target.dialect || target.localEngine === "alasql") return sql;
  return normaliseIdentQuotes(sql, "duckdb");
}

/**
 * What to report when a query failed, was retried with the engine's own error,
 * and failed again.
 *
 * SAY THAT TWO ATTEMPTS HAPPENED. Reporting only the retry's message reads as
 * one failed query, and hides that the model was already shown this mistake and
 * did not fix it — which is exactly what the reader needs in order to decide
 * whether to rephrase the question or give up on it. Both errors are kept
 * because they are often different: the retry can fail somewhere else entirely.
 */
export function repairFailureMessage(first: string, second: string): string {
  return `${first} — and the retry also failed: ${second}`;
}

/**
 * The SQL-generation prompt, as data.
 *
 * Split out so the NL-to-SQL evaluation harness scores the prompt this app
 * actually sends. An eval that re-creates the prompt measures a copy, and the
 * copy is exactly where a regression hides — the same reasoning that put the
 * real execution path behind the differential harness.
 */
export function buildSqlPrompt(args: {
  question: string;
  plan: BiPlan;
  /** Pre-rendered schema description — see describeSchema. */
  schema: string;
  /** See generateSql.reshape — ran fine, too many rows, rewrite smaller. */
  reshape?: { sql: string; rowCount: number; cap: number };
  dialect?: string;
  /**
   * Which LOCAL engine will execute this, when no warehouse `dialect` is set.
   *
   * IDENTIFIER QUOTING IS NOT PORTABLE between the two, and getting it wrong
   * fails every query that needs to quote anything: AlaSQL wants backticks,
   * DuckDB rejects them and wants double quotes. `saas_sales` alone has
   * `Order Date`, `Row ID` and `Customer ID`, so this is not an edge case.
   *
   * Defaults to `duckdb`, which is what actually runs BOTH local paths:
   * lib/sqlEngine has been DuckDB-Wasm in the browser since 92686b1, and
   * utils/data/localEngine.server is DuckDB by default too.
   *
   * It defaulted to `alasql` for three days after that commit, with a comment
   * asserting AlaSQL was what ran in production. The engine had been swapped
   * and this had not, so the prompt told the model to quote identifiers in
   * backticks and DuckDB rejected every query that quoted anything —
   * "Scalar Function with name `__postfix does not exist". Visual BI in chat
   * produced no chart at all for any question over a column with a space in
   * its name, and fell through to the plain agent, silently. The stale comment
   * is what made the wrong default look deliberate.
   *
   * AlaSQL remains selectable because localEngineName() can still return it
   * server-side, but nothing should assume it.
   */
  localEngine?: "alasql" | "duckdb";
  repair?: { sql: string; error: string };
}): { systemPrompt: string; userPrompt: string } {
  const engineLine = args.dialect
    ? `You are a SQL generation agent for ${args.dialect}. Use standard ANSI SQL for that warehouse; ` +
      "reference tables by their full schema-qualified names exactly as given, and quote unusual identifiers with double quotes. "
    : args.localEngine === "alasql"
      ? "You are a SQL generation agent for an in-browser AlaSQL engine. " +
        "Wrap identifiers with spaces or special chars in backticks. "
      : "You are a SQL generation agent for a DuckDB engine. " +
        'Quote identifiers with spaces or special chars in DOUBLE QUOTES ("Order Date"). ' +
        "Backticks are a syntax error in DuckDB — never use them. ";
  return {
    systemPrompt:
      engineLine +
      "Output a SINGLE SELECT statement only — no INSERT/UPDATE/DELETE/DDL. " +
      "Use only tables and columns from the provided schema. " +
      "Prefer aggregates (SUM/AVG/COUNT) for analytical questions. " +
      "Always add ORDER BY for rankings, and use LIMIT only when the question itself asks " +
      "for a top-N. Never add a defensive LIMIT just to keep a result small: the runtime " +
      "caps what is displayed and DISCLOSES the true row count, but it can only do that " +
      "when the query returns the real result — a LIMIT hides the truncation from " +
      "everyone downstream. When a complete answer would be tall (many rows), prefer a " +
      "shape whose complete answer is small instead: aggregate it, or bucket it into " +
      "coarser groups (weeks or months instead of days, the leading categories with the " +
      "rest together). Keep the result LONG — one row per group, each measure in its own " +
      "column — and never spread one dimension across columns (one column per day, month " +
      "or region): every chart is drawn from long rows, and a spread-out result can only " +
      "be shown as a table. " +
      // These three lines exist because the NL-to-SQL eval measured what was
      // actually going wrong: roughly half the failures were the right
      // analysis returned in the wrong SHAPE — extra columns nobody asked for,
      // or a superlative answered with a full ranking.
      "SELECT only the columns needed to answer the question — no extra context " +
      "columns, and no id columns unless the question asks for them. " +
      "If the question asks for a single best/worst/largest/top item, return exactly " +
      "one row with LIMIT 1. " +
      // What Query history's tips found in dashboard SQL (2026-12-18): a filter
      // written as a function of a date column makes the engine compute it for
      // every row and skip no file or partition. Grouping by one is fine.
      "To filter to a period, compare the date column itself with a range " +
      "(d >= '2026-03-01' AND d < '2026-04-01'), never year(d) = 2026 AND month(d) = 3 or " +
      "date_trunc(...) = ... in WHERE: a function around a filtered column makes the engine " +
      "read every row. Grouping by year(d) or date_trunc is fine. Write UNION ALL unless " +
      "duplicates must be removed. " +
      // Measured against a real Snowflake warehouse. "Which promotion has the
      // highest cost?" produced `ORDER BY p_cost DESC LIMIT 1`, which is
      // correct on DuckDB and returns an EMPTY ROW on Snowflake: 28 of 2,500
      // costs are null and Snowflake sorts nulls FIRST on DESC. Same question,
      // same prompt, same plausible SQL, different answer per warehouse — and
      // silent, because a row does come back.
      "When ORDER BY picks a top or bottom row, exclude nulls explicitly — warehouses " +
      "disagree on where nulls sort by default (Snowflake places them FIRST on DESC), so " +
      "ORDER BY x DESC LIMIT 1 can return an empty row. Write WHERE x IS NOT NULL, or " +
      "ORDER BY x DESC NULLS LAST. " +
      "Match string literals EXACTLY as they appear in the schema, including case. " +
      // Added for the same reason as the three lines above: the eval measured
      // it. Window scored 3/6, and all three failures were ONE mistake —
      // aggregating and windowing at the same SELECT level:
      //
      //   biggest-improvement  MAX(wins - LAG(wins) OVER (...))
      //                        -> "aggregate function calls cannot contain
      //                            window function calls"
      //   running-total        SUM(total_twh) OVER (ORDER BY year) alongside
      //                        a GROUP BY -> "column total_twh must appear in
      //                        the GROUP BY clause"
      //   top-product-per-region  no ranking at all, so two rows came back for
      //                        the same region
      //
      // A FIRST DRAFT OF THIS BANNED ALL THREE AT ONCE — "never combine an
      // aggregate and a window at the same SELECT level" — which is false, and
      // would have pushed the model AWAY from the expected answer for
      // top-product-per-region, whose reference SQL is exactly that:
      // ROW_NUMBER() OVER (ORDER BY SUM(Sales) DESC) alongside GROUP BY.
      // Windows evaluate AFTER grouping, so a window may reference an
      // aggregate. Caught by checking the rule against the reference queries
      // before spending a run on it.
      "Window functions run AFTER GROUP BY, so a window may reference an aggregate — " +
      "ROW_NUMBER() OVER (ORDER BY SUM(x) DESC) with GROUP BY is correct. But an " +
      "aggregate may never CONTAIN a window: MAX(x - LAG(x) OVER (...)) is invalid — " +
      "compute the windowed column in a WITH clause and aggregate it outside. And when " +
      "GROUP BY is present, a window's own argument must be aggregated too: write " +
      "SUM(SUM(x)) OVER (ORDER BY ...), or pre-aggregate in a WITH clause. " +
      "A window result cannot be used in WHERE, so for the best/top row PER GROUP, rank " +
      "with ROW_NUMBER() OVER (PARTITION BY <group> ORDER BY <measure> DESC) inside a " +
      "WITH clause and filter to rank 1 outside — several rows for one group is wrong. " +
      // Both measured on the dirty-data questions, which scored 3/5 while the
      // clean set scored 80%. The model could SEE the seven Status variants in
      // the schema and grouped on the raw column anyway, returning nine groups
      // for three real statuses. The blank-region case was the opposite — the
      // schema showed values=[AMER|APAC|EMEA] and said nothing about blanks,
      // so `has_blanks` was added to describeColumn to give this rule
      // something to act on.
      "If a column's listed values contain THE SAME WORD spelled two ways (Shipped, " +
      "shipped, SHIPPED), they are one category: group and filter on LOWER(column), or " +
      "the counts split across spellings and every one is wrong. Apply this ONLY to such " +
      "a column — never to one whose values are already distinct (AMER, APAC, EMEA), " +
      "because lowercasing those changes the labels in the answer. " +
      "A column marked has_blanks contains empty cells. When the question asks about rows " +
      "that HAVE a value recorded, exclude them with IS NOT NULL AND <> '' — a blank is not " +
      "a category and must not appear as its own group." +
      (args.repair
        ? " The previous statement FAILED. Return a corrected single statement that runs. " +
          "Check every table and column name against the schema — a name that is not listed " +
          "does not exist. Do not return more than one statement."
        : "") +
      (args.reshape
        ? ` The previous statement ran correctly but returned ${args.reshape.rowCount} rows, ` +
          `and only the first ${args.reshape.cap} can be kept — the analysis would run on a ` +
          "truncated result. Rewrite it so the COMPLETE answer fits in " +
          `${args.reshape.cap} rows or fewer while still answering the same goal: aggregate, ` +
          "or bucket into coarser groups (weeks or months instead of days). Keep it LONG, one " +
          "row per group: spreading a dimension across columns leaves a result no chart can " +
          "draw. Do NOT simply add a LIMIT — that reproduces the truncation instead of " +
          "fixing it."
        : ""),
    userPrompt:
      `${args.schema}\n\nPLAN: ${JSON.stringify(args.plan)}\nQUESTION: ${args.question}\n` +
      (args.repair
        ? `\nFAILED SQL: ${args.repair.sql}\nENGINE ERROR: ${args.repair.error}\n`
        : "") +
      (args.reshape
        ? `\nOVERSIZED SQL (ran fine, too many rows): ${args.reshape.sql}\n` +
          `ROWS RETURNED: ${args.reshape.rowCount} — cap is ${args.reshape.cap}\n`
        : "") +
      `\nReturn JSON: { "sql": "SELECT ..." }`,
  };
}

/**
 * A single-row result that carries exactly ONE number is a KPI, whatever
 * else is on the row.
 *
 * The old test was `columns.length === 1`, so `EMEA | 1,043,887` — one row,
 * one label, one measure — fell through to the model and came back a bar
 * chart containing a single bar. Correct, and useless: a bar exists to
 * compare, and there is nothing to compare it with. The label column
 * becomes the KPI's caption, which is the information the bar's lonely
 * x-axis tick was carrying.
 *
 * Two or more numbers on one row still go to the model — that can be a
 * legitimate combo or a small table, and guessing which would be worse
 * than asking.
 */
/**
 * A KPI's caption when its row has no label: the planner's intent when it is a
 * short name ("Revenue this year"), the measure's own name when the intent is
 * an instruction. "CALCULATE THE TOTAL SALES AMOUNT FROM THE SAAS SALES
 * DATASET" headed a chat KPI in R511's UI test; "Total sales" says it.
 */
export function kpiCaption(column: string, intent: string): string {
  const t = intent.trim();
  const instruction =
    /^(calculate|compute|count|find|get|show|list|determine|return|retrieve|sum|select|identify|measure|give|display|fetch|work out|what|how|which)\b/i;
  if (t && t.length <= 40 && !instruction.test(t)) return t;
  return humanizeField(column);
}

export function singleValueKpi(result: QueryResult, intent: string): ChartSpec | null {
  if (result.row_count !== 1 || result.rows.length !== 1) return null;
  const row = result.rows[0];
  const numeric = result.columns.filter(
    (c) => typeof row[c] === "number" && Number.isFinite(row[c] as number),
  );
  if (numeric.length !== 1) return null;
  const labels = result.columns.filter(
    (c) => c !== numeric[0] && typeof row[c] === "string" && (row[c] as string).trim().length > 0,
  );
  // At most one label reads as a caption ("EMEA"); several ("EMEA", "SMB",
  // "2026-01") describe a slice the caption cannot carry, so keep the
  // step's intent instead of picking one arbitrarily.
  const label = labels.length === 1 ? String(row[labels[0]]) : kpiCaption(numeric[0], intent);
  return { type: "kpi", valueField: numeric[0], label };
}

export async function suggestChart(args: {
  question: string;
  result: QueryResult;
  plan: BiPlan;
  model?: string;
  /** Chart type the planner asked for — honored when the result shape allows it. */
  preferChart?: string;
  /** Model transport; defaults to the browser session. See LlmJsonFn. */
  llm?: LlmJsonFn;
}): Promise<ChartSpec> {
  if (args.result.row_count === 0) return { type: "table" };
  const single = singleValueKpi(args.result, args.plan.intent);
  if (single && args.preferChart !== "gauge") return single;
  const sample = args.result.rows.slice(0, 5);
  const preferLine = args.preferChart
    ? `\n\nA '${args.preferChart}' chart was asked for this question — ` +
      "use it when the returned columns support it; otherwise pick the best fit."
    : "";
  // The types, their fields and when each fits come from one catalogue
  // (lib/biChartCatalog, R507), so a visual the builder gains is a visual the
  // dashboard generator, the AI Analyst and Visual BI in chat can choose.
  const out = await (args.llm ?? llmJson)<unknown>({
    model: args.model,
    stage: "chart",
    systemPrompt:
      "You pick the best chart for a SQL result. Output JSON only. " +
      "Allowed types, their fields and when each fits:\n" +
      chartStepTypeLines() +
      "\n" +
      SHARED_OPTION_LINE +
      "\nAll field values MUST be exact column names from the data. Leave an optional field " +
      "or setting out unless the data or the question calls for it. When the QUESTION asks " +
      "for a particular chart, use it if the columns support it.",
    userPrompt: `QUESTION: ${args.question}\nINTENT: ${args.plan.intent}\nCOLUMNS: ${args.result.columns.join(", ")}\nSAMPLE ROWS: ${JSON.stringify(sample)}\nROW COUNT: ${args.result.row_count}${preferLine}\n\nReturn JSON like { "type": "bar", "xField": "...", "yField": "..." }`,
  });
  // A model's word for a visual ("donut", "small_multiples") and the option
  // values it invents are read here; the columns it names are checked by
  // reconcileChartFields, which can say what it repaired.
  return normalizeChartSpec(out, args.result);
}

/**
 * Totals, extremes and the row that holds each extreme — computed in code.
 *
 * The narrative model used to derive these from a ten-row sample and state
 * them as fact. It got a total wrong by a factor of two and named the wrong
 * top product; both read as confident prose under a correct chart. Arithmetic
 * is not something to ask a language model for when the rows are right here.
 *
 * Computed over every row the result carries, and says so when that is itself
 * a truncated set — an honest "of the rows shown" beats a total presented as
 * complete.
 */
// isPreAggregated moved to lib/biColumnKinds (R498) so the table renderer,
// which public share pages load, can use it without pulling this module in.
export { isPreAggregated };

/**
 * A column that names things rather than measures them: ids, keys, codes.
 * Summing one is a number with no meaning, and measured live it was worse
 * than meaningless — the self-check read "order_id total=22104" for fifteen
 * orders as a sign the query had aggregated wrongly, "corrected" a correct
 * query, and the write-up built its findings table on the 22104.
 */
export function isIdentifierColumn(column: string): boolean {
  return /(^|_)(id|ids|key|code|uuid|guid|number|no|nr|num)$/i.test(column.trim());
}

export function describeResultFacts(
  result: QueryResult,
  /** The query that made the rows: a column it computes with AVG is not totalled (R573). */
  sql?: string,
): string {
  const rows = result.rows ?? [];
  if (rows.length === 0) return "";

  // Truncation is a fact about the result, and the most important one: every
  // figure below is computed from the sample, not the population. Stated
  // first so the self-check reads it before it reads any number.
  const truncated =
    result.capped && (result.total_matched ?? rows.length) > rows.length
      ? `NOTE: the engine returned only the first ${rows.length} of ` +
        `${result.total_matched} matching rows — every figure below is computed ` +
        `from that truncated sample, not the full result.\n\n`
      : "";

  const numeric: string[] = [];
  const labels: string[] = [];
  for (const c of result.columns) {
    const vals = rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined);
    if (vals.length && vals.every((v) => typeof v === "number" || !Number.isNaN(Number(v)))) {
      numeric.push(c);
    } else if (vals.length) {
      labels.push(c);
    }
  }
  const labelCol = labels[0];
  // What the query says each column is (R573): AVG(life_expectancy) AS
  // "Life Expectancy" is an average whatever the name or the values suggest.
  const fromQuery = queryNotAdditive(sql, result.columns);
  const rates = rateColumns(rows, numeric);
  const ratings = ratingColumns(rows, numeric);
  // A level repeated across dates (R571): its latest period's total is the
  // figure, the sum across periods counts the same people again.
  const { stocks, period } = stockColumns(rows, numeric);
  const latest = period && stocks.size > 0 ? latestPeriod(rows, period) : undefined;
  const latestAt = latest === undefined ? null : periodOrder(latest);

  const lines: string[] = [];
  if (truncated) lines.push(truncated.trim());
  for (const c of numeric) {
    if (isIdentifierColumn(c)) {
      const distinct = new Set(
        rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined && v !== ""),
      ).size;
      lines.push(
        `${c}: identifier column, ${distinct} distinct value${distinct === 1 ? "" : "s"} (not a quantity — no total)`,
      );
      continue;
    }
    let sum = 0;
    let count = 0;
    let max = -Infinity;
    let min = Infinity;
    let maxLabel = "";
    let minLabel = "";
    let latestSum = 0;
    for (const r of rows) {
      const raw = r[c];
      // Number(null) is 0 and Number("") is 0, both finite — so a finiteness
      // check alone counts every blank as a zero, dragging min to 0 and
      // labelling it with whichever row happened to be empty. Skip first.
      if (raw === null || raw === undefined || raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) continue;
      sum += n;
      count++;
      if (period && latestAt !== null && periodOrder(r[period]) === latestAt) latestSum += n;
      if (n > max) {
        max = n;
        maxLabel = labelCol ? String(r[labelCol] ?? "") : "";
      }
      if (n < min) {
        min = n;
        minLabel = labelCol ? String(r[labelCol] ?? "") : "";
      }
    }
    if (!Number.isFinite(max)) continue;
    const round = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
    const mean = count > 0 ? sum / count : 0;
    // A SUM OF AVERAGES IS NOT A NUMBER ANYONE WANTS.
    //
    // Asked "average salary by department", the query correctly returned six
    // per-department averages. This offered the model `total=790.65` — the sum
    // of six averages, a quantity with no meaning — and the model, holding the
    // only total it had been given for a column named avg_salary, wrote "the
    // average salary across all departments is approximately $790.6k". The
    // true figure is $131.8k. It was wrong by exactly the number of groups,
    // sat under a chart whose own axis stopped at 160k, and read as confident
    // prose because every other number in the sentence was right.
    //
    // Withholding the sum is the fix, not phrasing: a mean is what the column
    // supports, so that is what gets offered. Naming the omission matters too
    // — a fact block that silently lacks a total invites the model to derive
    // one.
    //
    // A rate the name alone cannot tell from an amount is read from its values
    // too (R570): 1,000 order lines' discounts, 0 to 0.8 each, offered as
    // "total=162.68".
    const q = fromQuery.get(c);
    const stats = q
      ? `avg=${round(mean)} (sum omitted — ${queryReason(q)}; adding it up across rows is not meaningful)`
      : isPreAggregated(c)
        ? `avg=${round(mean)} (sum omitted — adding up an average is not meaningful)`
        : rates.has(c)
          ? `avg=${round(mean)} (sum omitted — adding up a rate is not meaningful)`
          : ratings.has(c)
            ? `avg=${round(mean)} (sum omitted — adding up a rating is not meaningful)`
            : stocks.has(c)
              ? `${latestAt !== null ? `latest=${round(latestSum)} (${period} ${String(latest)}) ` : ""}` +
                `avg=${round(mean)} (sum omitted — a level at each ${period}; adding it up across ${period} values is not meaningful)`
              : `total=${round(sum)} avg=${round(mean)}`;
    lines.push(
      `${c}: ${stats} max=${round(max)}${maxLabel ? ` (${maxLabel})` : ""} ` +
        `min=${round(min)}${minLabel ? ` (${minLabel})` : ""}`,
    );
  }
  if (lines.length === 0) return "";

  const scope = result.capped
    ? `computed over the ${rows.length} rows returned, which are TRUNCATED — describe them as "of the rows shown", never as a complete total`
    : `computed over all ${rows.length} rows`;
  return `\nCOMPUTED FACTS (authoritative — ${scope}):\n${lines.join("\n")}`;
}

export async function summarizeResult(args: {
  question: string;
  result: QueryResult;
  plan: BiPlan;
  docs?: BiDocExcerpt[];
  model?: string;
  /** The query that made the result, read for its averages (R573). */
  sql?: string;
}): Promise<string> {
  const hasDocs = Boolean(args.docs?.length);
  if (args.result.row_count === 0 && !hasDocs) return "The query returned no rows.";
  const sample = args.result.rows.slice(0, 10);
  // Arithmetic done HERE, not by the model. Measured: given five products it
  // reported "approximately $1.4M" against a true total of $704,186 — double —
  // and named the wrong product as top by units. Both stated flatly, in prose,
  // under a chart that was correct.
  //
  // It could hardly do better: it was shown a TEN-ROW SAMPLE and the total row
  // count, and asked to "lead with the headline number". Any total it produced
  // was either invented or extrapolated from a prefix — the same shape as the
  // snapshot-cap bug, in words instead of a bar.
  const facts = describeResultFacts(args.result, args.sql);
  const docBlock = hasDocs ? `\n\n${describeDocs(args.docs!)}` : "";
  const out = await llmJson<{ summary: string }>({
    model: args.model,
    stage: "narrative",
    systemPrompt: hasDocs
      ? "You are a BI analyst combining a SQL query result (structured data) with knowledge-document " +
        "excerpts (unstructured data). Write 3–5 short sentences for a business user. Lead with the " +
        "headline number from the query result (if it returned no rows, say so). Then cross-reference " +
        "the documents: use them to explain, support or contradict the numbers, naming each document " +
        "you draw on. Only claim connections the excerpts actually support — if the documents contain " +
        "nothing relevant to this question or result, you MUST say plainly that you found no " +
        "correlation between the structured data and the selected documents, then summarize the data " +
        "alone. Never invent document content. Round large numbers (e.g. $1.2M, 3.4k). " +
        "Do NOT show SQL or column names verbatim — speak naturally."
      : "You summarize SQL query results in 2–3 short sentences for a business user. " +
        "Lead with the headline number. Round large numbers (e.g. $1.2M, 3.4k). " +
        "Do NOT show SQL or column names verbatim — speak naturally.",
    // COMPUTED FACTS is the only source for a total or a superlative. The rows
    // are a SAMPLE, so anything derived from them is derived from a prefix.
    userPrompt:
      `QUESTION: ${args.question}\nROWS (sample): ${JSON.stringify(sample)}\n` +
      `TOTAL ROWS: ${args.result.row_count}${args.result.capped ? " (truncated)" : ""}` +
      `${facts}${docBlock}\n\n` +
      `Use the COMPUTED FACTS for every total, maximum and minimum, and for which row holds ` +
      `them — do NOT add up the sample rows yourself, they are only a sample. If a figure you ` +
      `want is not in COMPUTED FACTS, describe the data without it rather than estimating.\n\n` +
      `Return JSON: { "summary": "..." }`,
  });
  // Same check the insight card gets, on the surface that carries far more of
  // the product's answers: every NL question produces one of these. The facts
  // above make an invented figure unlikely; this makes it visible.
  const measuredRows = args.result.rows ?? [];
  const measured0 = computeInsightFacts(args.result.columns ?? [], measuredRows);
  // A truncated result has no meaningful shares, for the same reason a capped
  // query has none: they would be shares of a prefix.
  const measured = measured0 && args.result.capped ? { ...measured0, shares: [] } : measured0;
  const stated = valuesStatedIn(facts);
  const check = (t: string) => unsupportedFigures(verifyClaims(t, measured, measuredRows, stated));

  let summary = out.summary;
  let bad = check(summary);
  if (bad.length > 0) {
    const retry = await llmJson<{ summary: string }>({
      model: args.model,
      stage: "narrative",
      systemPrompt:
        "You are correcting a short analytics answer. Keep its length and tone. " +
        `These figures do not appear in the data and must not appear: ${bad.join(", ")}. ` +
        "Replace each with a figure from COMPUTED FACTS, or drop the claim. " +
        'Output JSON only: { "summary": "..." }.',
      userPrompt:
        `QUESTION: ${args.question}\n${facts}\n\nANSWER TO CORRECT:\n${summary}\n\n` +
        'Return JSON: { "summary": "..." }',
    });
    const retryBad = check(retry.summary);
    if (retryBad.length < bad.length) {
      summary = retry.summary;
      bad = retryBad;
    }
    if (bad.length > 0) {
      summary += ` (Not checked against the data: ${bad.join(", ")}.)`;
    }
  }
  return summary;
}

// ── Suggested questions for a dataset ──────────────────────────────────

export async function generateSuggestedQuestions(args: {
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  model?: string;
}): Promise<string[]> {
  if (args.datasets.length === 0) return [];
  await ensureGovernedCatalog();
  const schema = describeSchema(args.datasets, args.semantics, args.metrics);
  const out = await llmJson<{ questions: string[] }>({
    stage: "suggestions",
    model: args.model,
    systemPrompt:
      "Suggest 4 specific, business-relevant questions a user could ask about this data. " +
      "Each question must be answerable with a single SQL query against the schema. " +
      "Mix question types: ranking, totals, time-comparison, breakdowns. Keep each ≤ 12 words.",
    userPrompt: `${schema}\n\nReturn JSON: { "questions": ["...", "...", "...", "..."] }`,
  });
  return (out.questions || []).slice(0, 4);
}

// ── Widget insight (BI dashboards) ─────────────────────────────────────

/**
 * Analyse a dashboard visual's data snapshot and produce a markdown insight
 * card: what the data shows, caveats, and suggested next steps.
 */
export async function generateWidgetInsight(args: {
  title: string;
  sql?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  /** True when `rows` is a capped snapshot and the query returned more. */
  truncated?: boolean;
  model?: string;
}): Promise<string> {
  const sample = args.rows.slice(0, 30);
  // Totals and shares are computed here, over every row THE CARD WAS GIVEN,
  // because a model asked to divide will divide wrongly and the card is headed
  // "What the data shows". Measured: it reported regional shares of
  // 48% / 39% / 19%, which sum to 106%.
  const rowLimit = queryRowLimit(args.sql);
  // ...and "every row it was given" is not "every row" when the snapshot hit
  // the row cap. Reading the SQL cannot tell you that — the query asked for
  // everything and the cap took the tail — so the widget has to say so. Without
  // this the card states a prefix's total as the total, and the numeric checker
  // GROUNDS it, because the figure really is derivable from the rows it holds.
  const cappedAt = args.truncated ? args.rows.length : null;
  const partial = rowLimit != null || cappedAt != null;
  const measured0 = computeInsightFacts(args.columns, args.rows);
  // A partial result has no meaningful shares, so they are removed from the
  // facts AND from what the checker will accept — a "100%" written against
  // one row of a LIMIT 1 result should be caught, not grounded.
  const measured = measured0 && partial ? { ...measured0, shares: [] } : measured0;
  const facts = measured ? formatInsightFacts(measured, rowLimit, cappedAt) : "";
  const out = await llmJson<{ insight: string }>({
    stage: "narrative",
    model: args.model,
    systemPrompt:
      "You are a BI analyst writing an insight card that sits next to a dashboard visual. " +
      'Output JSON only: { "insight": "<markdown>" }. Structure the markdown exactly as three ' +
      "bolded sections with tight bullets: '**What the data shows**' (2-3 bullets), " +
      "'**Watch out for**' (1-2 bullets on anomalies, gaps or caveats), and " +
      "'**Suggested next steps**' (1-2 actionable bullets). Be specific — quote real numbers " +
      "from the data, rounded for readability ($1.2M, 3.4k). No preamble, no headings beyond " +
      "the bolded labels. " +
      "FACTS is authoritative and already computed over every row: take every total, " +
      "share and percentage from it verbatim. Do NOT calculate a percentage, share, " +
      "ratio or total yourself, and do not state one FACTS does not give you — the " +
      "rows below may be a sample of a longer result, so anything derived from them " +
      "can be wrong.",
    userPrompt: `VISUAL: ${args.title}\nSQL: ${args.sql ?? "n/a"}\nCOLUMNS: ${args.columns.join(", ")}\nTOTAL ROWS: ${args.rows.length}\n${facts ? `FACTS (authoritative):\n${facts}\n` : ""}ROWS (sample): ${JSON.stringify(sample)}\n\nReturn JSON: { "insight": "..." }`,
  });

  // Write, then CHECK. The facts above make an invented figure less likely;
  // they cannot make it impossible, and a card headed "What the data shows"
  // has to be right rather than probably right. Every numeral is matched back
  // against the rows and the computed facts, and anything that matches nothing
  // gets one chance to be rewritten before the reader is told about it.
  const check = (text: string) => unsupportedFigures(verifyClaims(text, measured, args.rows));

  let insight = out.insight;
  let bad = check(insight);
  if (bad.length > 0) {
    // Naming the offending figures is the whole of the retry: a model told
    // only "try again" tends to produce the same number in a new sentence.
    const retry = await llmJson<{ insight: string }>({
      stage: "narrative",
      model: args.model,
      systemPrompt:
        "You are correcting a BI insight card. Keep the same three bolded " +
        "sections and the same structure. These figures do not appear in the " +
        `data and must not appear in the card: ${bad.join(", ")}. Replace each ` +
        "with a figure from FACTS, or remove the claim. Change nothing else. " +
        'Output JSON only: { "insight": "<markdown>" }.',
      userPrompt:
        `${facts ? `FACTS (authoritative):\n${facts}\n\n` : ""}` +
        `CARD TO CORRECT:\n${insight}\n\nReturn JSON: { "insight": "..." }`,
    });
    const retryBad = check(retry.insight);
    // Keep whichever version a reader can check more of — a retry that made
    // things worse is not an improvement just because it is newer.
    if (retryBad.length < bad.length) {
      insight = retry.insight;
      bad = retryBad;
    }
    if (bad.length > 0) {
      // Disclose rather than delete. Cutting the sentence would leave prose
      // that reads as if it were all verified, which is the failure this is
      // here to prevent.
      insight += `\n\n_Could not be checked against this visual's data: ${bad.join(", ")}._`;
    }
  }
  return insight;
}

// ── Orchestrator ───────────────────────────────────────────────────────

export async function runBiTurn(args: {
  question: string;
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  /** Knowledge documents to cross-reference with the query result. */
  documents?: BiDoc[];
  onUpdate: (turn: BiTurn) => void;
  /** Override SQL execution (e.g. run against an external warehouse). */
  execute?: (sql: string) => Promise<QueryResult>;
  /** Human name of the SQL engine when `execute` is provided. */
  dialect?: string;
  /**
   * Local engine behind an injected `execute`, when it is not a warehouse.
   * Ignored without `execute` — the built-in path is always DuckDB.
   */
  localEngine?: "alasql" | "duckdb";
  /** OpenRouter model id for every LLM step (server default when omitted). */
  model?: string;
  /** Chart type the dashboard planner proposed (honored when the shape allows). */
  preferChart?: string;
}): Promise<BiTurn> {
  const docExcerpts = args.documents?.length
    ? extractDocExcerpts(args.question, args.documents)
    : undefined;
  const turn: BiTurn = {
    question: args.question,
    status: "planning",
    docNames: args.documents?.length ? args.documents.map((d) => d.name) : undefined,
  };
  args.onUpdate({ ...turn });
  try {
    turn.plan = await planQuestion({
      question: args.question,
      datasets: args.datasets,
      semantics: args.semantics,
      metrics: args.metrics,
      docs: docExcerpts,
      model: args.model,
    });
    turn.status = "writing_sql";
    args.onUpdate({ ...turn });

    turn.sql = await generateSql({
      question: args.question,
      plan: turn.plan,
      datasets: args.datasets,
      semantics: args.semantics,
      metrics: args.metrics,
      dialect: args.dialect,
      // Name the engine that is ACTUALLY about to run this, keyed off the same
      // `args.execute` test the executor below uses. Injecting an executor and
      // generating SQL for a different engine is how this broke: the browser
      // path swapped to DuckDB while the prompt still described AlaSQL.
      localEngine: args.execute ? args.localEngine : "duckdb",
      model: args.model,
    });
    turn.status = "executing";
    args.onUpdate({ ...turn });

    // Dynamic so the browser engine is loaded only when it is actually used.
    // Callers that inject `execute` — the eval, and anything server-side —
    // never touch it, which is what keeps this module importable under Node.
    const runSql = async (sql: string) =>
      args.execute
        ? await args.execute(sql)
        : await (await import("@/lib/sqlEngine")).runQuery(sql);

    try {
      turn.result = await runSql(turn.sql);
    } catch (e) {
      // ONE REPAIR PASS with the engine's own error.
      //
      // buildSqlPrompt has supported this since it was written, and aiAnalyst
      // uses it — its comment even says "like the BI analyst". This path did
      // not, so a recoverable engine error ended the widget.
      //
      // MEASURED: generating a Salesforce dashboard, "Quarterly Win Rate by
      // Close Date" died on STRFTIME(..., '%Y-Q%q') — DuckDB has no %q. Eleven
      // widgets built, that one was dropped, for a mistake the model can fix
      // when it is shown the error. One pass, not a loop: a second failure
      // after seeing the engine's own message is not a typo.
      const failed = turn.sql;
      const firstError = (e as Error).message;
      try {
        turn.sql = await generateSql({
          question: args.question,
          plan: turn.plan,
          datasets: args.datasets,
          semantics: args.semantics,
          metrics: args.metrics,
          dialect: args.dialect,
          localEngine: args.execute ? args.localEngine : "duckdb",
          model: args.model,
          repair: { sql: failed, error: firstError },
        });
        args.onUpdate({ ...turn });
        turn.result = await runSql(turn.sql);
      } catch (e2) {
        throw new Error(repairFailureMessage(firstError, (e2 as Error).message));
      }
    }
    turn.status = "charting";
    args.onUpdate({ ...turn });

    const [chart, narrative] = await Promise.all([
      suggestChart({
        question: args.question,
        result: turn.result,
        plan: turn.plan,
        model: args.model,
        preferChart: args.preferChart,
      }),
      summarizeResult({
        question: args.question,
        result: turn.result,
        plan: turn.plan,
        docs: docExcerpts,
        model: args.model,
        sql: turn.sql,
      }),
    ]);
    turn.chart = chart;
    turn.narrative = narrative;
    turn.status = "done";
    args.onUpdate({ ...turn });
    return turn;
  } catch (e) {
    turn.error = (e as Error).message;
    turn.status = "error";
    args.onUpdate({ ...turn });
    return turn;
  }
}

// ── Reader Q&A over published dashboards ───────────────────────────────

/**
 * Answer a viewer's question using ONLY a dashboard's stored widget
 * snapshots — no data-source access needed, so shared (read-only) viewers
 * can use it with the model the publisher selected.
 */
export async function askDashboardQuestion(args: {
  question: string;
  model?: string;
  widgets: {
    title: string;
    kind: string;
    columns?: string[];
    rows?: Record<string, unknown>[];
    text?: string;
  }[];
}): Promise<string> {
  const context = args.widgets
    .slice(0, 16)
    .map((w) => {
      if (w.kind === "text") return `NOTE "${w.title}":\n${(w.text ?? "").slice(0, 800)}`;
      const cols = (w.columns ?? []).join(", ");
      const sample = JSON.stringify((w.rows ?? []).slice(0, 15));
      return `WIDGET "${w.title}"\nCOLUMNS: ${cols}\nROWS (sample of ${w.rows?.length ?? 0}): ${sample}`;
    })
    .join("\n\n");
  const out = await llmJson<{ answer: string }>({
    stage: "narrative",
    model: args.model,
    systemPrompt:
      "You are a BI analyst answering questions about a published dashboard. " +
      "Use ONLY the widget data provided — never invent numbers. If the data cannot answer the " +
      "question, say so briefly and name what data would be needed. Answer in tight markdown " +
      "with specific figures, rounded for readability. " +
      'Output JSON only: { "answer": "<markdown>" }.',
    userPrompt: `DASHBOARD DATA:\n${context}\n\nQUESTION: ${args.question}\n\nReturn JSON: { "answer": "..." }`,
  });
  return out.answer;
}

// ── Persistence helpers ─────────────────────────────────────────────────

export async function loadSemantics(tableIds: string[]): Promise<Map<string, SemanticEntry>> {
  const map = new Map<string, SemanticEntry>();
  if (tableIds.length === 0) return map;
  const { data } = await supabase
    .from("user_data_semantics")
    .select(
      "id, table_id, table_description, business_name, column_meta, primary_key, join_hints, is_sample",
    )
    .in("table_id", tableIds);
  for (const row of data ?? []) {
    map.set(row.table_id, {
      id: row.id,
      table_id: row.table_id,
      table_description: row.table_description,
      business_name: row.business_name,
      column_meta: (row.column_meta as Record<string, ColumnMeta>) ?? {},
      primary_key: row.primary_key,
      join_hints: (row.join_hints as { from: string; to: string; on: string }[]) ?? [],
      is_sample: row.is_sample,
    });
  }
  return map;
}

export async function saveSemantics(args: {
  userId: string;
  tableId: string;
  table_description: string | null;
  business_name: string | null;
  column_meta: Record<string, ColumnMeta>;
  primary_key: string | null;
}): Promise<void> {
  const { data: existing } = await supabase
    .from("user_data_semantics")
    .select("id")
    .eq("user_id", args.userId)
    .eq("table_id", args.tableId)
    .maybeSingle();
  if (existing) {
    const { error } = await supabase
      .from("user_data_semantics")
      .update({
        table_description: args.table_description,
        business_name: args.business_name,
        column_meta: args.column_meta,
        primary_key: args.primary_key,
      })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from("user_data_semantics").insert({
      user_id: args.userId,
      table_id: args.tableId,
      table_description: args.table_description,
      business_name: args.business_name,
      column_meta: args.column_meta,
      primary_key: args.primary_key,
      is_sample: false,
    });
    if (error) throw new Error(error.message);
  }
}

export async function loadSavedMetrics(): Promise<SavedMetric[]> {
  const { data } = await supabase
    .from("user_saved_metrics")
    .select("id, table_id, name, description, sql_expression, example_question")
    .order("created_at", { ascending: false });
  return (data ?? []) as SavedMetric[];
}

export async function saveMetric(args: {
  userId: string;
  tableId: string | null;
  name: string;
  description: string | null;
  sql_expression: string;
  example_question: string | null;
}): Promise<void> {
  const { error } = await supabase.from("user_saved_metrics").insert({
    user_id: args.userId,
    table_id: args.tableId,
    name: args.name,
    description: args.description,
    sql_expression: args.sql_expression,
    example_question: args.example_question,
  });
  if (error) throw new Error(error.message);
}

export async function deleteMetric(metricId: string): Promise<void> {
  const { error } = await supabase.from("user_saved_metrics").delete().eq("id", metricId);
  if (error) throw new Error(error.message);
}

// ── AI-generated dashboards ────────────────────────────────────────────

/** Turn a business goal into a dashboard title + analyst questions. */
export async function planDashboard(args: {
  goal: string;
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  model?: string;
}): Promise<{ title: string; questions: string[] }> {
  await ensureGovernedCatalog();
  const schema = describeSchema(args.datasets, args.semantics, args.metrics);
  const out = await llmJson<{ title?: string; questions?: string[] }>({
    stage: "plan",
    model: args.model,
    systemPrompt:
      "You design BI dashboards. Given a business goal and the available schema, plan a " +
      "dashboard as a set of 5-8 analyst questions, each answerable with ONE SQL query " +
      "against the schema. Mix widget shapes: start with 2-3 single-number KPI questions " +
      '("total X", "average Y"), then trends over time, rankings and breakdowns. ' +
      "Only reference tables and columns that exist. Output JSON only.",
    userPrompt:
      `${schema}\n\nGOAL: ${args.goal}\n\n` +
      'Return JSON: { "title": "short dashboard title", "questions": ["...", ...] }',
  });
  return {
    title: (out.title ?? "").trim().slice(0, 60) || args.goal.slice(0, 60),
    questions: (out.questions ?? [])
      .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
      .slice(0, 8),
  };
}

// ── Widget suggestion (analyze table → proposed visuals) ─────────────────

export type WidgetSuggestion = {
  id: string;
  title: string;
  /** "chart" (data-driven, default), "text" (markdown note) or "image" (URL). */
  kind: "chart" | "text" | "image";
  /** Proposed chart type (bar/line/kpi/pie/heatmap/scatter/…). chart kind only. */
  chartType: string;
  /** The analyst question that produces this widget. chart kind only. */
  question: string;
  /** One-line reason this visual is worth building. */
  rationale: string;
  /** Markdown content for a "text" widget. */
  content?: string;
  /** Image URL for an "image" widget. */
  imageUrl?: string;
  /**
   * kpi only (R498): compare the latest period with the one before or the
   * same period a year earlier. The question then asks for the measure PER
   * PERIOD, and the tile shows the latest one with its change and a line.
   */
  compare?: "previous" | "year";
  /** insight only (R498): which sentence the narrative computes. */
  insightKind?: BiInsightKind;
};

// Every visual a model may choose (lib/biChartCatalog). Until R507 this was a
// list of its own that had stopped at the word cloud.
const SUGGESTABLE_CHARTS = plannerTypeList();

/**
 * How the planner has to phrase a question for the visuals that need a
 * particular shape of result. The chart step can only draw what the query
 * returned: a calendar asked "Revenue by month" has twelve squares to fill.
 */
export const PLANNER_SHAPE_RULES =
  "Phrase each question so ONE query returns the shape its chart needs: 'calendar' asks " +
  "for the measure PER DAY over the last 12 months at most ('Daily rides over the last 12 " +
  "months'), one row per day; 'smallmultiples' asks for the measure over a " +
  "date or category FOR EACH value of a second category ('Monthly sales for each region', " +
  "3-12 regions); 'combo' names two or more measures ('Revenue and margin by month'); a " +
  "'matrix' may name several measures ('Sales and profit by region and category'); 'bump' " +
  "asks for each item's RANK per period; 'range' asks for a start and an end value per item " +
  "('First and last month's sales per store'); 'pareto', 'pictogram' and 'radialbar' ask " +
  "for a measure by ONE category; 'pointmap' ONLY when the table has latitude and longitude " +
  "columns; 'map'/'bubblemap' ONLY when a column holds countries or US states (names, ISO, " +
  "postal or FIPS codes); 'cards' for the top few named items ('Top 3 products by " +
  "revenue'). ";

/**
 * Analyze a table's structure + semantics and propose a set of dashboard
 * widgets (plus an executive summary), maximizing the variety of chart
 * types the data can support. The user then picks which to generate.
 */
export async function suggestDashboardWidgets(args: {
  datasets: DatasetMeta[];
  semantics: Map<string, SemanticEntry>;
  metrics: SavedMetric[];
  /** Optional focus/goal to steer the suggestions. */
  focus?: string;
  model?: string;
}): Promise<{ title: string; summary: string; suggestions: WidgetSuggestion[] }> {
  await ensureGovernedCatalog();
  const schema = describeSchema(args.datasets, args.semantics, args.metrics);
  const out = await llmJson<{
    title?: string;
    summary?: string;
    widgets?: Array<{
      title?: string;
      kind?: string;
      chartType?: string;
      question?: string;
      rationale?: string;
      content?: string;
      imageUrl?: string;
      compare?: string;
      insightKind?: string;
    }>;
  }>({
    model: args.model,
    stage: "suggestions",
    systemPrompt:
      "You are a senior BI analyst designing a dashboard from a single table. " +
      "First assess the columns: identify measures (numeric facts), dimensions " +
      "(categorical), dates, geographies and identifiers. Then propose 8-14 widgets " +
      "that together tell the story of this data, MAXIMIZING the variety of chart types " +
      "the columns can actually support — do not use the same type repeatedly when a " +
      `richer one fits. Available chart types: ${SUGGESTABLE_CHARTS}. Guidance: use 'kpi' ` +
      "for headline numbers (2-4 of them). When the table has a date, make a headline KPI " +
      'compare periods: set "compare": "previous" (or "year" for seasonal data) and ' +
      "phrase its question as the measure PER MONTH (e.g. 'Total revenue by month') — the " +
      "tile then shows the latest month, its change and a trend line; a KPI without compare " +
      "asks for one total. Use 'insight' for 1-3 narrative sentences computed from the data " +
      "and set \"insightKind\": 'top' or 'bottom' (question: the measure by a category, e.g. " +
      "'Revenue by region'), 'change', 'forecast', 'anomaly' or 'growth' (question: the " +
      "measure by month), or 'movers' (question: the measure by month and by a category). " +
      `Then: ${plannerTypeGuide()}. ` +
      PLANNER_SHAPE_RULES +
      "Chart widgets (kind 'chart', the default) need a concrete analyst question answerable with " +
      "ONE SQL query on this schema, using ONLY columns that exist. You MAY also add non-data " +
      "widgets: a 'text' widget (set kind:'text' and content: markdown, e.g. a section header or " +
      "note) — no question needed; and, ONLY if the FOCUS explicitly asks for a logo/banner/image " +
      "and gives a URL, an 'image' widget (kind:'image', imageUrl). Never invent image URLs. " +
      "Also write a 2-4 sentence executive summary of " +
      "what this dataset contains and the key things the dashboard reveals. Output JSON only.",
    userPrompt:
      `${schema}\n\n${args.focus ? `FOCUS: ${args.focus}\n\n` : ""}` +
      'Return JSON: { "title": "short dashboard title", "summary": "executive summary (markdown ok)", ' +
      '"widgets": [ { "title": "widget title", "chartType": "bar", "question": "analyst question", ' +
      '"rationale": "why this visual", "compare"?: "previous"|"year", ' +
      '"insightKind"?: "top"|"bottom"|"change"|"forecast"|"anomaly"|"growth"|"movers" }, ... ] }',
  });

  const suggestions: WidgetSuggestion[] = (out.widgets ?? [])
    .map((w) => {
      const kind: WidgetSuggestion["kind"] =
        w.kind === "text" ? "text" : w.kind === "image" ? "image" : "chart";
      return {
        id: crypto.randomUUID(),
        kind,
        title: (w.title ?? w.question ?? "").trim().slice(0, 80),
        // The planner's word for a visual, as a type the renderer draws; a
        // word for nothing it draws leaves the choice to the chart step.
        chartType: chartTypeFromWord(w.chartType) ?? "",
        question: (w.question ?? "").trim(),
        rationale: (w.rationale ?? "").trim().slice(0, 160),
        content: typeof w.content === "string" ? w.content.trim() : undefined,
        imageUrl: typeof w.imageUrl === "string" ? w.imageUrl.trim() : undefined,
        compare: parseCompare(w.compare),
        insightKind: parseInsightKind(w.insightKind),
      };
    })
    // Keep widgets that are actually buildable: charts need a question, text
    // needs content, image needs a real http(s) URL.
    .filter((w) =>
      w.kind === "chart"
        ? w.question.length > 0
        : w.kind === "text"
          ? (w.content ?? "").length > 0
          : /^https?:\/\//i.test(w.imageUrl ?? ""),
    )
    .slice(0, 14);

  return {
    title: (out.title ?? "").trim().slice(0, 60) || args.datasets[0]?.name || "Dashboard",
    summary: (out.summary ?? "").trim(),
    suggestions,
  };
}
