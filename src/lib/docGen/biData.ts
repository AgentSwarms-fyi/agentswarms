// Fill a PPTX plan's charts and KPI cards with REAL data by running each
// planned analytical question through the BI analyst — the same proven
// plan → SQL → execute pipeline that powers Data & SQL and the dashboards.
//
// The document planner only writes *questions* ("top 8 products by revenue"),
// never numbers. Here we resolve them against the user's actual hydrated data,
// so charts are never empty and figures are never hand-guessed. Everything is
// best-effort: a failed question leaves the model's fallback in place (and an
// empty chart is dropped downstream by chartHasData), never throws.
import {
  generateSql,
  loadSavedMetrics,
  loadSemantics,
  planQuestion,
  type BiPlan,
} from "@/lib/biAgent";
import {
  listDatasets,
  runQuery,
  runQueryUnlimited,
  type DatasetMeta,
  type QueryResult,
} from "@/lib/sqlEngine";
import type { ChatBiWarehouse } from "@/lib/chatBiWarehouse";
import { datasetsNamedIn } from "@/lib/namedDatasets";
import { isRawError } from "@/lib/userError";
import type { DocChart, DocTable, PptxKpi, PptxPlan, PptxSlide } from "./types";

type BiCtx = {
  datasets: DatasetMeta[];
  semantics: Awaited<ReturnType<typeof loadSemantics>>;
  metrics: Awaited<ReturnType<typeof loadSavedMetrics>>;
  model?: string;
  /** Why each failed question failed, in the words the model or engine used. */
  failures: string[];
  /** Runs one statement over what the document may read, keeping `cap` rows when given. */
  run: (sql: string, cap?: number) => Promise<QueryResult>;
  /** The warehouse's SQL dialect, when the data is a connection's. */
  dialect?: string;
};

/**
 * The data a document may read: the agent's SQL pick (2026-12-17).
 *
 * The planner was told only the tables an agent may read, but what it wrote
 * ran over every dataset the user has: the local engine loads any dataset a
 * statement names, and the fallback analyst planned over all of them. Asked
 * for a workbook from saas_sales, the Orders analyst, whose pick is the
 * Lakehouse connection and no uploaded table, built one from saas_sales, and
 * its own connection was never read. Left out, nothing is restricted, as for
 * a document with no agent.
 */
export type DocDataScope = {
  /** The uploaded tables the pick allows; null for every one. */
  tables: string[] | null;
  /** The connection to answer from when the pick holds no uploaded table. */
  warehouse?: (question: string) => Promise<ChatBiWarehouse | null>;
};

/** The datasets a statement would load that the pick leaves out. */
export function outsidePick(sql: string, listed: DatasetMeta[], tables: string[] | null): string[] {
  if (tables === null) return [];
  const allowed = new Set(tables);
  return datasetsNamedIn(
    sql,
    listed.map((d) => d.name),
  ).filter((n) => !allowed.has(n));
}

/** True when the pick names connections and no uploaded table. */
export function pickIsConnectionsOnly(scope: DocDataScope | undefined): boolean {
  return scope?.tables !== null && scope?.tables !== undefined && scope.tables.length === 0;
}

function capped(r: QueryResult, cap?: number): QueryResult {
  if (cap === undefined || r.rows.length <= cap) return r;
  return { ...r, rows: r.rows.slice(0, cap), row_count: cap, capped: true };
}

/**
 * The analyst's context for a document: the datasets its agent may read, run
 * by the local engine, which refuses a statement that would load one the pick
 * leaves out; or, when the pick holds no uploaded table, the agent's
 * connection. Null when there is nothing to read.
 */
async function scopedCtx(
  listed: DatasetMeta[],
  question: string,
  opts: { model?: string; scope?: DocDataScope },
): Promise<(BiCtx & { connection?: string }) | null> {
  const tables = opts.scope?.tables ?? null;
  const allowed = tables ? new Set(tables) : null;
  const datasets = allowed ? listed.filter((d) => allowed.has(d.name)) : listed;
  if (datasets.length > 0) {
    const [semantics, metrics] = await Promise.all([
      loadSemantics(datasets.map((d) => d.id)),
      loadSavedMetrics(),
    ]);
    const run = async (sql: string, cap?: number): Promise<QueryResult> => {
      const outside = outsidePick(sql, listed, tables);
      if (outside.length > 0) {
        throw new Error(`${outside.join(", ")} is not among the tables this agent may read`);
      }
      if (cap === undefined) return runQuery(sql);
      const r = await runQueryUnlimited(sql, cap);
      return {
        columns: r.columns,
        rows: r.rows,
        row_count: r.rows.length,
        total_matched: r.total,
        capped: r.capped,
        duration_ms: 0,
      };
    };
    return { datasets, semantics, metrics, model: opts.model, failures: [], run };
  }
  const wh = opts.scope?.warehouse ? await opts.scope.warehouse(question) : null;
  if (!wh) return null;
  return {
    datasets: wh.datasets,
    // Saved semantics describe uploaded datasets by their ids; a warehouse
    // table has none here.
    semantics: new Map(),
    metrics: await loadSavedMetrics(),
    model: opts.model,
    failures: [],
    run: async (sql, cap) => capped(await wh.execute(sql), cap),
    dialect: wh.dialect,
    connection: wh.connection.name,
  };
}

/**
 * One failure, as the reader of a deck can act on it. The provider's own
 * message is a JSON body ("Gateway 402: {"error":{"message":"This request's
 * maximum cost exceeds your available credits…"); what matters is that the
 * account ran out of credits for this model, not the JSON.
 */
export function readableFailure(message: string): string {
  const m = message || "";
  if (/\b402\b/.test(m) || /credits?\b/i.test(m)) {
    return "the model provider refused the requests: not enough credits for this model (add credits, or choose a cheaper model)";
  }
  if (/\b429\b/.test(m) || /rate.?limit/i.test(m)) {
    return "the model provider limited how fast requests could be made; try again in a minute";
  }
  if (/\b(401|403)\b/.test(m) || /api key|unauthori[sz]ed/i.test(m)) {
    return "the model provider did not accept the credentials for this model";
  }
  if (/returned 0 rows/i.test(m)) return "the questions returned no rows from your data";
  if (/catalog error|does not exist|not found|binder error|parser error/i.test(m)) {
    return "the questions could not be answered from your datasets";
  }
  const first = m.split("\n")[0]!.trim();
  // A crash, a stack or a JSON body is not a reason anyone can act on: it
  // went onto the slide and the card as it was.
  if (!first || isRawError(first)) return "the questions could not be answered";
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

/** The reason most failures share, for one line on the slide and the card. */
function mainReason(failures: string[]): string | undefined {
  if (!failures.length) return undefined;
  const counts = new Map<string, number>();
  for (const f of failures) {
    const r = readableFailure(f);
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
}

type ResultLike = { columns: string[]; rows: Record<string, unknown>[] };

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  const n = Number(String(v ?? "").replace(/[$,%\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

/** Compact number formatting for KPI values (1_200_000 → "1.2M"). */
function compactNumber(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

/** "total_revenue" / "SUM(revenue)" / "avgOrderValue" → "Total Revenue" etc. */
function prettifyLabel(col: string): string {
  let s = String(col ?? "").trim();
  const fn = s.match(/^[a-z_]+\((?:distinct\s+)?(.+?)\)$/i);
  if (fn) s = fn[1];
  s = s
    .replace(/["'`]/g, "")
    .replace(/\./g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatKpiValue(label: string, v: unknown): string {
  const n = toNum(v);
  if (!Number.isFinite(n)) return String(v ?? "");
  if (/%|percent|rate|margin|ratio|share/i.test(label) && Math.abs(n) <= 100) {
    return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
  }
  return compactNumber(n);
}

/** Run one analytical question through the proven BI pipeline over real data. */
async function analyze(question: string, ctx: BiCtx): Promise<QueryResult | null> {
  let plan: BiPlan;
  try {
    plan = await planQuestion({
      question,
      datasets: ctx.datasets,
      semantics: ctx.semantics,
      metrics: ctx.metrics,
      model: ctx.model,
    });
  } catch {
    // Planning is an optimisation; SQL generation works from schema + question.
    plan = { intent: question, tables: [], metrics: [], breakdowns: [] };
  }
  // Two attempts. Nearly every empty visual in a deck traces back to SQL that
  // failed to execute — a column that doesn't exist, a quoting slip — and the
  // engine's error is usually enough for the model to fix it. Without this the
  // slide is simply blank and nothing anywhere says why.
  let lastSql = "";
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sql = await generateSql({
        question,
        plan,
        datasets: ctx.datasets,
        semantics: ctx.semantics,
        metrics: ctx.metrics,
        model: ctx.model,
        ...(ctx.dialect ? { dialect: ctx.dialect } : {}),
        ...(attempt > 0 && lastSql ? { repair: { sql: lastSql, error: lastErr } } : {}),
      });
      lastSql = firstStatement(sql);
      const res = await ctx.run(lastSql);
      if (res.row_count > 0) return res;
      // Ran, but returned nothing. A repair pass can still help (over-narrow
      // filter, wrong join), so let the second attempt see that.
      lastErr = "The statement ran but returned 0 rows.";
    } catch (e) {
      lastErr = (e as Error).message || "SQL execution failed";
    }
  }
  ctx.failures.push(lastErr || "The question could not be answered.");
  return null;
}

/**
 * The first statement of a possibly multi-statement string.
 *
 * Asked for two visuals at once the model answers with "SELECT …; SELECT …;",
 * which the engine rejects outright — so one over-broad question used to cost
 * the slide its chart entirely.
 */
function firstStatement(sql: string): string {
  const trimmed = (sql || "").trim().replace(/;\s*$/, "");
  const idx = trimmed.indexOf(";");
  return (idx === -1 ? trimmed : trimmed.slice(0, idx)).trim();
}

/**
 * result → { categories, series }, robust to column order: the CATEGORY is the
 * first non-numeric column (else the first column), and the SERIES are the
 * numeric columns. Returns null when there's nothing numeric to plot (the
 * caller then shows a table instead of an empty chart) — this also prevents the
 * "filled but flat" chart you get when a non-numeric column is charted as zeros.
 */
function chartDataFromResult(
  res: ResultLike,
): { categories: string[]; series: { name: string; values: number[] }[] } | null {
  if (res.columns.length < 2 || res.rows.length === 0) return null;
  const isNumericCol = (c: string) => res.rows.some((r) => Number.isFinite(toNum(r[c])));
  const numericCols = res.columns.filter(isNumericCol);
  if (numericCols.length === 0) return null;
  const catCol = res.columns.find((c) => !isNumericCol(c)) ?? res.columns[0];
  const measures = numericCols.filter((c) => c !== catCol).slice(0, 4);
  if (measures.length === 0) return null;
  const rows = res.rows.slice(0, 12);
  return {
    categories: rows.map((r) => String(r[catCol] ?? "")),
    series: measures.map((c) => ({
      name: prettifyLabel(c),
      values: rows.map((r) => {
        const n = toNum(r[c]);
        return Number.isFinite(n) ? n : 0;
      }),
    })),
  };
}

/** A one-row multi-metric result → one KPI card per column. */
function kpisFromResult(res: ResultLike): PptxKpi[] {
  if (res.rows.length !== 1) return [];
  const row = res.rows[0];
  return res.columns.slice(0, 5).map((c) => ({
    label: prettifyLabel(c),
    value: formatKpiValue(c, row[c]),
  }));
}

const TEMPORAL =
  /^\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]\b|fy|20\d\d|19\d\d|\d{4}-\d{2}|week|day|month|year)/i;

/** Do the categories look like a time axis (months / quarters / years / dates)? */
function looksTemporal(cats: string[]): boolean {
  if (cats.length < 3) return false;
  const hits = cats.filter((c) => TEMPORAL.test(String(c))).length;
  return hits >= Math.ceil(cats.length * 0.6);
}

/**
 * Pick a data-APPROPRIATE chart type from the real result shape, rotating for
 * VARIETY across the deck (so it isn't all the same visual): time series → line/
 * area; a few categories → column/pie/doughnut; many categories → horizontal
 * bar; multi-series → grouped column (or line over time).
 */
function chooseChartType(
  data: { categories: string[]; series: { name: string; values: number[] }[] },
  i: number,
): DocChart["type"] {
  const single = data.series.length === 1;
  const n = data.categories.length;
  const allPositive = data.series.every((s) => s.values.every((v) => v >= 0));
  if (looksTemporal(data.categories)) return single && i % 3 === 2 ? "area" : "line";
  if (!single) return "column";
  if (n <= 6 && allPositive) return i % 3 === 0 ? "column" : i % 3 === 1 ? "pie" : "doughnut";
  if (n >= 8) return "bar";
  return i % 2 === 0 ? "column" : "bar";
}

/** When the model gives a chart no query, derive one from the slide's own text
 * (title + subtitle + its bullets) so the analyst has enough to target the data. */
function deriveChartQuestion(slide: PptxSlide): string {
  const base = [slide.title, slide.subtitle]
    .map((p) => (p || "").trim())
    .filter(Boolean)
    .join(" — ");
  const hints = (slide.bullets ?? [])
    .map((b) => b.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ");
  return [base, hints].filter(Boolean).join(". ") || (slide.takeaway || "").trim() || "key metrics";
}

/** A small, display-ready table from a query result — the never-empty fallback. */
function resultToTable(res: ResultLike): DocTable {
  const cols = res.columns.slice(0, 6);
  const rows = res.rows.slice(0, 10).map((r) =>
    cols.map((c): string | number | null => {
      const v = r[c];
      if (v === null || v === undefined) return "";
      if (typeof v === "number") return v;
      const n = toNum(v);
      return Number.isFinite(n) && String(v).trim() !== "" && !/[a-z]/i.test(String(v))
        ? n
        : String(v);
    }),
  );
  return { columns: cols.map(prettifyLabel), rows };
}

/** Last-resort content so a slide is never blank: a peek at the primary table. */
/** A table is only worth putting on a slide if it has columns AND rows. */
function tableHasData(t: DocTable | null | undefined): boolean {
  return !!t && (t.columns?.length ?? 0) > 0 && (t.rows?.length ?? 0) > 0;
}

/** Bounded-concurrency runner so we don't fire 15 LLM calls at the provider at once. */
async function runPool(jobs: Array<() => Promise<void>>, limit: number): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      await job();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
}

/**
 * Resolve every chart/KPI in a PPTX plan against the user's real data. Prefers
 * the natural-language `query` (BI analyst); falls back to raw `dataSql`/`sql`
 * when the model supplied those instead. No-ops (and returns) when there's
 * nothing to compute or no connected data.
 */
/** How many visuals were asked for, and how many ended up carrying real data. */
export type BiFillReport = {
  /** Charts the plan asked for — counted before any data is read. */
  visuals: number;
  filled: number;
  /** Set when the datasets could not be READ. Not the same as none connected. */
  error?: string;
  /** Why visuals or figures could not be filled, as one readable line. */
  reason?: string;
  /** Titles of the slides whose chart or figures could not be read. */
  missing?: string[];
  /**
   * Titles of the slides left out: their figures could not be read and they
   * had nothing else to say (no bullets, text, table or diagram).
   */
  removed?: string[];
};

/**
 * One question answered from the person's datasets by the BI analyst, for a
 * caller outside a deck: a workbook sheet whose own query named a table that
 * does not exist. Null when it cannot be answered.
 */
export async function answerFromData(
  question: string,
  opts: { model?: string; scope?: DocDataScope } = {},
): Promise<(ResultLike & { connection?: string }) | null> {
  try {
    const ctx = await scopedCtx(await listDatasets(), question, opts);
    if (!ctx) return null;
    const res = await analyze(question, ctx);
    if (!res || !res.rows.length) return null;
    return {
      columns: res.columns,
      rows: res.rows,
      ...(ctx.connection ? { connection: ctx.connection } : {}),
    };
  } catch {
    return null;
  }
}

/** The fill's outcome as the card says it: which visuals are missing, and why. */
export function fillNotes(fill: BiFillReport): string[] {
  if (fill.error) return [`Charts could not be filled: ${fill.error}.`];
  const why = fill.reason ?? "the questions could not be answered from your data";
  const list = (titles: string[]) =>
    titles
      .slice(0, 3)
      .map((t) => `“${t}”`)
      .join(", ") + (titles.length > 3 ? ` and ${titles.length - 3} more` : "");
  const out: string[] = [];
  const missing = fill.missing ?? [];
  if (missing.length) {
    out.push(
      `${missing.length} ${missing.length === 1 ? "slide is" : "slides are"} missing ${
        missing.length === 1 ? "its figures" : "their figures"
      } (${list(missing)}): ${why}.`,
    );
  }
  const removed = fill.removed ?? [];
  if (removed.length) {
    out.push(
      `${removed.length} ${removed.length === 1 ? "slide was" : "slides were"} left out, ${
        removed.length === 1 ? "its figures were all it had" : "their figures were all they had"
      } (${list(removed)}): ${why}.`,
    );
  }
  return out;
}

export async function materializePptxWithBI(
  plan: PptxPlan,
  opts: { model?: string; scope?: DocDataScope } = {},
): Promise<BiFillReport> {
  const slides = plan.slides ?? [];
  const needs = slides.some((s) => s.chart || s.kpiQuery || s.kpis?.some((k) => k.sql));
  const report: BiFillReport = { visuals: slides.filter((sl) => sl.chart).length, filled: 0 };
  if (!needs) return report;

  let datasets: DatasetMeta[] = [];
  try {
    // The list only; each chart's query loads what it names (R566).
    datasets = await listDatasets();
  } catch (e) {
    // MEASURED with the table list rejected: this answered { visuals: 0,
    // filled: 0 } — the report a plan with no charts gets — and the deck
    // shipped with every chart silently replaced by bullets, because the
    // caller's warning needs visuals > 0 to fire at all. A failed read is
    // not "no data connected": the count stands and the reason travels.
    // The read's own text was the reason on the card ("could not read your
    // datasets: <database text>"). It goes to the console; the card says what
    // failed, and the toast says to check the data connection.
    console.warn("The datasets could not be listed", e);
    report.error = "could not read your datasets";
    return report;
  }
  // The deck's questions together, so a connection is chosen by the tables
  // they name, as one chart's question chooses it in chat.
  const deckQuestion = [
    plan.title,
    ...slides.map((sl) => sl.chart?.query ?? sl.kpiQuery ?? sl.chart?.dataSql ?? ""),
  ]
    .filter(Boolean)
    .join("\n");
  const ctx = await scopedCtx(datasets, deckQuestion, opts);
  if (!ctx) return report; // no data the deck may read — leave charts to be dropped
  const missing: PptxSlide[] = [];

  const jobs: Array<() => Promise<void>> = [];
  let chartIdx = 0; // drives chart-type variety across the deck

  for (const s of slides) {
    // ── Charts ── EVERY chart slide gets a real data attempt so visuals are
    // never empty. Use the model's NL query, else its raw dataSql, else a
    // question derived from the slide title. Real results overwrite any values
    // the model guessed; if the data can't be charted, fall back to a real
    // table (or a peek at the primary table) so the slide is never blank.
    if (s.chart) {
      const slide = s;
      const chart = s.chart;
      const ci = chartIdx++;
      const rawSql = !chart.query ? chart.dataSql?.trim() : undefined;
      const question = chart.query?.trim() || (rawSql ? "" : deriveChartQuestion(slide));
      jobs.push(async () => {
        let res: ResultLike | null = null;
        if (rawSql) {
          try {
            const r = await ctx.run(rawSql, 60);
            res = { columns: r.columns, rows: r.rows };
          } catch {
            res = null;
          }
        } else if (question) {
          res = await analyze(question, ctx);
        }
        const data = res ? chartDataFromResult(res) : null;
        if (data) {
          report.filled++;
          chart.categories = data.categories;
          chart.series = data.series;
          // Pick the visual type from the real data shape (with variety across
          // the deck) rather than trusting the model's guess.
          chart.type = chooseChartType(data, ci);
          return;
        }
        // No chartable data — drop the guessed/empty chart (chartHasData will
        // skip it). The answer itself, when there is one, stays as a table: it
        // is what the slide asked for, just not in a chartable shape.
        chart.categories = undefined;
        chart.series = undefined;
        if (!slide.table) {
          // Both checks matter. A result can have rows but NO columns (the
          // analyst occasionally returns positional arrays rather than keyed
          // objects), which produced a table of empty rows — and the renderer
          // counted that as a visual, so the slide shipped an empty grid where
          // a chart should have been.
          const t = res && res.rows.length ? resultToTable(res) : null;
          if (tableHasData(t)) {
            slide.table = t!;
            return;
          }
        }
        // Nothing answered the question. The slide keeps its text and says
        // its figure is missing. It used to show the first rows of the first
        // dataset instead ("a peek at the primary table"): measured on 8080
        // 2026-12-15, every chart slide of a sales deck showed GitHub release
        // records under titles like "Monthly revenue trend".
        if (!slide.table) missing.push(slide);
      });
    }

    // ── KPIs ── prefer one multi-metric question; else per-card scalar sql.
    if (s.kpiQuery) {
      const slide = s;
      const q = slide.kpiQuery;
      jobs.push(async () => {
        const res = await analyze(q ?? "", ctx);
        const cards = res ? kpisFromResult(res) : [];
        if (cards.length) {
          // Every figure from the data, and no change beside it: a "+12%" the
          // planner wrote (it had no data to read one from) used to be kept
          // next to the real value, an invented trend shown as fact.
          slide.kpis = cards;
        } else {
          // No figures: the cards go, rather than showing "-" under each label.
          slide.kpis = undefined;
          missing.push(slide);
        }
      });
    } else if (s.kpis?.some((k) => k.sql)) {
      for (const k of s.kpis) {
        if (!k.sql) continue;
        try {
          const r = await ctx.run(k.sql, 1);
          const v = r.rows[0]?.[r.columns[0]];
          if (v !== undefined && v !== null && v !== "") k.value = formatKpiValue(k.label, v);
        } catch {
          /* keep model-provided value */
        }
      }
    }
  }

  // Modest concurrency — enough to be quick, low enough to avoid provider
  // rate-limits that would fail individual chart queries.
  await runPool(jobs, 3);
  const reason = mainReason(ctx.failures);
  if (missing.length) {
    const why = reason ?? "the questions could not be answered from your data";
    // A slide whose figures were all it had is left out: a title over an empty
    // slide and a note says nothing (measured on 8080: "Key Performance
    // Indicators", a scorecard slide with no bullets). The rest keep their
    // text and say what is missing.
    const empty = (s: PptxSlide) =>
      !s.bullets?.length && !s.paragraph?.trim() && !s.table && !s.diagram && !s.kpis?.length;
    const removed = missing.filter(empty);
    const kept = missing.filter((s) => !empty(s));
    for (const slide of kept)
      slide.visualNote = `The figures for this slide could not be read: ${why}.`;
    if (kept.length) report.missing = kept.map((s) => s.title);
    if (removed.length) {
      report.removed = removed.map((s) => s.title);
      plan.slides = slides.filter((s) => !removed.includes(s));
    }
  }
  if (reason) report.reason = reason;
  return report;
}
