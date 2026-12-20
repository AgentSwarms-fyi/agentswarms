// Server-side scheduled refresh + data alerts for BI dashboards.
//
// Runs with the service role on behalf of each dashboard's owner:
//   - warehouse widgets execute through the existing driver layer with the
//     owner's stored (encrypted) credentials;
//   - local widgets run through a per-call AlaSQL database hydrated from the
//     owner's stored dataset rows (plus shared samples) — the same data the
//     browser engine uses;
//   - after a refresh, active alert rules are evaluated against the fresh
//     snapshots; a rule notifies once when it trips and re-arms when the
//     condition clears. Refresh failures notify too.
//
// Triggering: `ensureScheduler()` starts a 60s interval inside the running
// node server. It is reached only through `/api/bi/cron` — NOT through any
// request that merely imports this module — and each worker calls that route
// for itself at boot (server.mjs, R95). Before R95 the only caller was the
// notification bell, so a restarted server ran no schedules until somebody
// signed in. `/api/bi/cron` also lets external cron services drive the passes
// on serverless hosts.
import { beginDecision } from "@/utils/provenance/decision.server";
import { createRequire } from "node:module";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import type { SemanticQuery, SqlDialect } from "@/lib/semanticLayer";
import type { ChartSpec } from "@/lib/biAgent";
import {
  forecastModelPoints,
  forecastPeriods,
  forecastValues,
  type ForecastSetting,
} from "@/lib/mlForecast";
import { syncForecastVersions } from "@/utils/ml/forecast.server";
import { aggregationPlan, isMeasureAgg, renderAggregateClauses } from "@/lib/biAggregate";
import { buildDirectQuerySql } from "@/lib/biDirectQuery";
import {
  dashboardWidgetDoc,
  incrementalCutoffIso,
  mergeIncrementalRows,
  parseFilters,
  refreshedDocument,
  widgetRowCap,
  type WidgetResultRow,
} from "@/lib/biDashboards";
import { defaultParamValues, parseParams, substituteParams } from "@/lib/biParams";
import { fillAtDefaults, withTokensFilled } from "@/lib/biInteract";
import { fetchWidgetResultsAdmin, upsertWidgetResultsAdmin } from "@/utils/bi/results.server";
import { sendMail } from "@/lib/email/mailer.server";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import { executeWarehouseQuery } from "@/utils/warehouse/drivers.server";
import { lakeMoment, type LakeMoment } from "@/utils/lakehouse/lakeMoment.server";
import { parsePrepConfig } from "@/lib/dataPrepCore";
import { assertLocalReadOnlySql } from "@/lib/sqlSafety";
import { namesMentioned } from "@/lib/sqlRefs";
import { restateWidgetNote } from "@/lib/biTitleClaims";
import { restateWidgetNarrative } from "@/lib/biNumericClaims";
import { STAGING_PREFIX } from "@/lib/datasetParse";
import { kpiHeadlineValue } from "@/lib/biPeriods";
import { widgetQueryColumns } from "@/lib/biQueryColumns";
import { isFrequentCadence, nextRunAfter } from "@/lib/biScheduleCadence";
import { chartCombine, measureCombiner } from "@/lib/biCombine";
import { localEngineName } from "@/utils/data/localEngine.server";
import { scanDatasetRows } from "@/utils/data/datasetRows.server";
import type { QuerySource, QueryVia } from "@/lib/queryLog";
import { recordQueryRun } from "@/utils/queryLog/record.server";
import { deletedOwnerIds, notDeletedOwners } from "@/utils/accountDeletion.server";
import { sandboxAlasql } from "@/utils/data/alasqlSandbox.server";

// One definition, shared with the client that creates the snapshot in the
// first place — a second copy here is how the two silently drift apart.
const WIDGET_ROW_CAP = widgetRowCap();
/**
 * Rows one un-mirrored dataset may contribute to a refresh.
 *
 * An env knob rather than a constant because reaching it is now a refusal
 * rather than a silent truncation, so an operator has to be able to move it.
 */
function localRowsPerTableCap(): number {
  const raw = (process.env.BI_LOCAL_ROWS_PER_TABLE_CAP ?? "").trim();
  if (!raw) return 20_000;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 20_000;
}
const MIN_PROCESS_INTERVAL_MS = 30_000;
const SCHEDULES_PER_RUN = 10;

/** Only a well-formed UUID may enter a PostgREST `.or()` filter string. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// AlaSQL ships a UMD build whose global-object dance breaks inside Vite's
// SSR module runner ("Cannot set properties of undefined"). Loading it
// lazily through Node's own CJS loader sidesteps the runner entirely, and
// keeps server boot free of the dependency.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let alasqlModule: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadAlasql(): any {
  if (!alasqlModule) {
    const require = createRequire(import.meta.url);
    // Its file and URL readers off (alasqlSandbox.server.ts).
    alasqlModule = sandboxAlasql(require("alasql"));
  }
  return alasqlModule;
}

export type WidgetJson = {
  id?: string;
  kind?: string;
  title?: string;
  sql?: string;
  source?: {
    kind?: string;
    connection_id?: string;
    // semantic-source widgets carry the governed query instead of raw SQL
    model?: string;
    metrics?: string[];
    dimensions?: string[];
    filters?: unknown[];
    grains?: Record<string, import("@/lib/semanticLayer").TimeGrain>;
    compare?: import("@/lib/semanticLayer").ComparePeriod;
    params?: Record<string, string | number>;
    /** The order a governed query was built with (R507), kept on refresh. */
    orderBy?: Array<{ field: string; dir?: "asc" | "desc" }>;
  };
  columns?: string[];
  rows?: Record<string, unknown>[];
  refreshed_at?: string;
  chart?: unknown;
  /** Aggregate in SQL rather than summing a capped snapshot in the browser. */
  agg_pushdown?: boolean;
  /** Re-query only the trailing window of `column`; keep older rows. */
  incremental?: { column?: string; days?: number };
  /** Set when a raw snapshot hit the row cap, so the UI can say so. */
  truncated?: boolean;
  [k: string]: unknown;
};

// ── Local SQL (server-side AlaSQL) ───────────────────────────────────────

// The read-only guard lives in lib/sqlSafety so the browser engine, this
// server path and the differential harness all enforce the identical rule.

type LocalTable = {
  name: string;
  columns: { name: string; type: "number" | "string" | "date" }[];
  rows: Record<string, unknown>[];
  /** Set when a current Parquet mirror was found; `rows` is then empty. */
  parquetPath?: string;
};

/**
 * The datasets this user's SQL may read: their own, public samples, and any
 * dataset shared with them by an IAM grant.
 *
 * Shared datasets used to be excluded here. That was fail-closed but wrong in
 * practice: a widget built on a shared dataset worked in the browser (which
 * reads through the shared_dataset_rows RPC) and then failed on every
 * scheduled refresh with "table not found". They are now loaded with the
 * grant's row filter and column mask re-applied in TypeScript — mandatory,
 * because this reads with the SERVICE ROLE and RLS is therefore off.
 *
 * This reads the list, not the rows: see loadTablesReadBy for which of them a
 * statement loads.
 */
async function visibleLocalDatasets(userId: string) {
  const { grantedDatasetIds } = await import("@/utils/data/sharedDatasets.server");
  const granted = await grantedDatasetIds(supabaseAdmin, userId);
  const grantedIds = [...granted].filter((id) => UUID_RE.test(id));

  const orParts = [`user_id.eq.${userId}`, "is_sample.eq.true"];
  if (grantedIds.length) orParts.push(`id.in.(${grantedIds.join(",")})`);

  const { data: tables, error } = await supabaseAdmin
    .from("user_data_tables")
    .select("id, name, columns, user_id, is_sample, data_loaded_at, parquet_synced_at")
    .not("name", "like", `${STAGING_PREFIX}%`)
    .or(orParts.join(","));
  if (error) throw new Error(error.message);
  return tables ?? [];
}

type LocalDataset = Awaited<ReturnType<typeof visibleLocalDatasets>>[number];

/**
 * The datasets of `visible` that `sql` reads, loaded by `load`, in list order.
 *
 * Every visible dataset used to be loaded for every statement, and one over
 * BI_LOCAL_ROWS_PER_TABLE_CAP refused the whole load. A shared dataset never
 * has a mirror, so a single shared table over 20,000 rows failed every widget
 * refresh, data alert and semantic query its grantee ran, including the ones
 * that never read it (R487). The refusal stays; its reach is now the
 * statements that name the dataset.
 *
 * namesMentioned leans towards loading: a column or alias that shares a
 * dataset's name loads that dataset too. That only ever costs a read, or
 * refuses a statement the old loader refused as well.
 */
async function loadTablesReadBy(
  sql: string,
  visible: LocalDataset[],
  load: (t: LocalDataset) => Promise<LocalTable>,
): Promise<LocalTable[]> {
  const named = namesMentioned(
    sql,
    visible.map((t) => t.name),
  );
  const out: LocalTable[] = [];
  for (const t of visible) if (named.has(t.name)) out.push(await load(t));
  return out;
}

/**
 * One dataset, ready for the engine: its current Parquet mirror when it has
 * one, otherwise its rows — refused rather than cut at the per-table cap, and
 * with a shared dataset's grant applied.
 */
async function loadLocalTable(t: LocalDataset, userId: string): Promise<LocalTable> {
  const { localParquetPath } = await import("@/utils/data/parquet.server");
  // A current columnar mirror replaces the whole paging loop below with a
  // single file read. Absent or stale, we fall through to the slow path —
  // the mirror is a cache and is never the source of truth.
  const isShared = !t.is_sample && t.user_id !== userId;
  // A mirror is the FULL table with no filter or mask applied, so it must
  // never back a shared dataset. Those go down the row path, where
  // restrictSharedDataset can act on the values.
  const parquetPath = isShared
    ? undefined
    : ((await localParquetPath({
        tableId: t.id,
        userId: t.user_id ?? userId,
        parquet_synced_at: t.parquet_synced_at,
        data_loaded_at: t.data_loaded_at,
      })) ?? undefined);
  if (parquetPath) {
    return {
      name: t.name,
      columns: Array.isArray(t.columns) ? (t.columns as LocalTable["columns"]) : [],
      rows: [],
      parquetPath,
    };
  }
  // Through selectAllPages. Three things were wrong here, on the path that
  // decides what a dashboard widget STORES as its answer.
  //
  // The page's own error used to be folded into the exhaustion test, which
  // made a failed page indistinguishable from the end of the data: a
  // statement timeout produced a smaller dataset and a confident number
  // computed over it. (Described rather than quoted — a test asserts that
  // expression is gone, and a comment carrying it would satisfy the
  // assertion forever.) The
  // exhaustion test was the short page. And the offsets had no ORDER BY at
  // all, so two pages could repeat a row and drop another — which does not
  // merely undercount, it changes the answer in either direction.
  const scanned = await scanDatasetRows(t.id, localRowsPerTableCap());
  if (scanned.truncated) {
    // Datasets this size normally have a Parquet mirror and never reach here
    // (PARQUET_MIN_ROWS defaults to 5,000). One that does — mirroring off, or
    // not yet synced — must fail its refresh rather than publish a figure
    // over the first N rows, because nothing downstream can tell a widget
    // computed from a prefix from one computed from the table.
    throw new Error(
      `"${t.name}" has more than ${localRowsPerTableCap().toLocaleString()} rows and no Parquet ` +
        `mirror — enable PARQUET_MIRROR or raise BI_LOCAL_ROWS_PER_TABLE_CAP; refusing to ` +
        `refresh from a prefix of it`,
    );
  }
  const rows = scanned.rows;
  let columns = Array.isArray(t.columns) ? (t.columns as LocalTable["columns"]) : [];
  let visibleRows = rows;
  if (isShared) {
    const { restrictSharedDataset } = await import("@/utils/data/sharedDatasets.server");
    const restricted = await restrictSharedDataset(t.id, userId, columns, rows);
    columns = restricted.columns as LocalTable["columns"];
    visibleRows = restricted.rows;
  }
  return { name: t.name, columns, rows: visibleRows };
}

/**
 * Run a widget's SQL against the owner's stored datasets, server-side.
 *
 * Two engines: DuckDB (the default) and AlaSQL (LOCAL_ENGINE=alasql, the
 * escape hatch for a deployment that cannot run the native module).
 * tests/differential records exactly how the two differ, and the only
 * differences are cases where DuckDB follows standard SQL. If DuckDB fails for
 * an environmental reason (a missing native binary on an unusual platform),
 * fall back rather than failing a scheduled refresh outright.
 *
 * Loads only the datasets the statement names (loadTablesReadBy), so a dataset
 * over the per-table cap fails the statements that read it and no others.
 */
export async function runLocalSqlForUser(
  userId: string,
  sql: string,
  /** What the query was for, and the dashboard widget it ran for, for the query log (R531). */
  log?: { via: QueryVia; source?: QuerySource },
): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  const started = Date.now();
  try {
    const res = await runLocalSqlUnrecorded(userId, sql);
    recordQueryRun({
      userId,
      via: log?.via,
      engine: "local",
      sql,
      ok: true,
      rowCount: res.rows.length,
      durationMs: Date.now() - started,
      source: log?.source,
    });
    return res;
  } catch (e) {
    recordQueryRun({
      userId,
      via: log?.via,
      engine: "local",
      sql,
      ok: false,
      error: (e as Error)?.message ?? String(e),
      durationMs: Date.now() - started,
      source: log?.source,
    });
    throw e;
  }
}

/**
 * The same run with no row in the query log: a check of a query already
 * there (a faster version compared with the widget's own), as a plan is.
 */
export async function runLocalSqlUnrecorded(
  userId: string,
  sql: string,
): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  const visible = await visibleLocalDatasets(userId);
  return runLocalSqlOnTables(
    sql,
    await loadTablesReadBy(sql, visible, (t) => loadLocalTable(t, userId)),
  );
}

/**
 * EXPLAIN ANALYZE of one statement over the caller's datasets, as the server
 * engine would run it (Query history's Plan tab): the plan text. Loads the
 * datasets the statement names exactly as a run does, shared-dataset rules
 * included, and measures it once. Not recorded in the query log: it is a look
 * at a query already there.
 */
export async function explainLocalSqlForUser(userId: string, sql: string): Promise<string> {
  const safeSql = assertLocalReadOnlySql(sql);
  const { duckdbEnabled, runLocalSqlDuckDB } = await import("@/utils/data/duckdb.server");
  if (!duckdbEnabled()) {
    throw new Error(
      "This server runs local SQL on AlaSQL (LOCAL_ENGINE=alasql), which gives no plan.",
    );
  }
  const visible = await visibleLocalDatasets(userId);
  const tables = await loadTablesReadBy(safeSql, visible, (t) => loadLocalTable(t, userId));
  const res = await runLocalSqlDuckDB(safeSql, tables, { explain: true });
  const key = res.columns[res.columns.length - 1];
  return res.rows.map((r) => String(r[key] ?? "")).join("\n");
}

/**
 * A runner that reads each of the caller's datasets at most ONCE across all
 * the statements it is given.
 *
 * For anything that issues several queries in a row. runLocalSqlForUser loads
 * the datasets each statement names on every call — every row, or a parquet
 * mirror read — which is right for a single query and quadratic for a batch.
 *
 * Semantic-model validation was the case that exposed it: it probes one query
 * per dimension and per metric, sequentially, so a 19-field model meant
 * NINETEEN full reloads of every dataset the user owns. In the browser that
 * showed up as a Validate button stuck on "Validating…" indefinitely.
 *
 * The list of datasets is read once, here; each dataset is loaded the first
 * time a statement names it, and the load is kept, refusal included, so an
 * oversized source fails every probe that reads it without being re-read for
 * each one.
 */
export async function localSqlRunnerForUser(
  userId: string,
): Promise<(sql: string) => Promise<{ columns: string[]; rows: Record<string, unknown>[] }>> {
  const visible = await visibleLocalDatasets(userId);
  const loaded = new Map<string, Promise<LocalTable>>();
  const loadOnce = (t: LocalDataset) => {
    let table = loaded.get(t.id);
    if (!table) {
      table = loadLocalTable(t, userId);
      loaded.set(t.id, table);
    }
    return table;
  };
  return async (sql: string) =>
    runLocalSqlOnTables(sql, await loadTablesReadBy(sql, visible, loadOnce));
}

async function runLocalSqlOnTables(
  sql: string,
  tables: LocalTable[],
): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  // Re-checked per statement, not per load: the tables are reusable, the
  // guard is not — each SQL string is separately untrusted.
  const safeSql = assertLocalReadOnlySql(sql);

  const { duckdbEnabled } = await import("@/utils/data/duckdb.server");
  if (duckdbEnabled()) {
    try {
      const { runLocalSqlDuckDB } = await import("@/utils/data/duckdb.server");
      const res = await runLocalSqlDuckDB(safeSql, tables, { rowCap: WIDGET_ROW_CAP });
      return { columns: res.columns, rows: res.rows };
    } catch (e) {
      const message = (e as Error).message;
      // A SQL error is the user's query being wrong and must surface as
      // itself; only an engine-level failure justifies falling back, and it
      // is logged loudly because it means the flag is not actually working.
      if (/cannot find module|native|binding|\.node\b/i.test(message)) {
        console.warn(`[local-engine] DuckDB unavailable, using AlaSQL: ${message}`);
      } else {
        throw e;
      }
    }
  }

  // Fresh database per call — never share state across users/runs.
  const alasql = loadAlasql();
  const db = new alasql.Database();
  for (const t of tables) {
    db.exec(`CREATE TABLE \`${t.name}\``);
    db.tables[t.name].data = t.rows;
  }

  const out = db.exec(safeSql) as Record<string, unknown>[];
  const rows = (Array.isArray(out) ? out : []).slice(0, WIDGET_ROW_CAP);
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  return { columns, rows };
}

/**
 * Rewrite a widget's SQL to aggregate in the database, when it opted in.
 *
 * Returns the ORIGINAL SQL whenever pushdown is off, the chart type needs raw
 * rows, or any field fails validation — so this can never make a widget worse
 * than it was. The widget's own stored `columns` (the result columns of the
 * last successful run) are what the plan is validated against; if they are
 * stale or absent the plan is refused and the raw path runs, which then
 * repopulates them for next time.
 */
function widgetQuerySql(
  w: WidgetJson,
  preserve: string[],
  dialect: SqlDialect,
  /** Incremental window: only rows at or after this ISO date. */
  incremental?: { column: string; fromIso: string },
): string {
  const sql = w.sql!;
  const chart = w.chart as ChartSpec | undefined;
  // The database combines each measure as the chart would (R574).
  const plan = w.agg_pushdown
    ? aggregationPlan(chart, { preserve, combiner: widgetCombiner(w, chart) })
    : null;
  if (!plan && !incremental) return sql;
  return buildDirectQuerySql({
    baseSql: sql,
    columns: w.columns ?? [],
    // The window rides the same validated daterange path as dashboard filters,
    // so with pushdown it lands BEFORE the GROUP BY (whole buckets recomputed)
    // and without it after — where the column is the bucket itself.
    filters: incremental
      ? [{ column: incremental.column, kind: "daterange", from: incremental.fromIso }]
      : undefined,
    agg: plan ?? undefined,
    dialect,
    rowCap: WIDGET_ROW_CAP,
  });
}

/**
 * How a widget's measures combine, read from its query and its last snapshot
 * (R574). The snapshot is what the rows looked like; the query is what they are.
 */
function widgetCombiner(w: WidgetJson, chart: ChartSpec | undefined) {
  return measureCombiner(
    Array.isArray(w.rows) ? w.rows : [],
    chartCombine(chart, widgetQueryColumns(w)),
  );
}

/** The incremental window for a widget, or undefined for a full refresh. */
function incrementalWindow(w: WidgetJson): { column: string; fromIso: string } | undefined {
  return (
    incrementalCutoffIso(w.incremental, Array.isArray(w.rows) ? w.rows : [], w.columns ?? []) ??
    undefined
  );
}

/**
 * Land a query result on the widget — merged with the prior snapshot when the
 * run was incremental, replacing it when it was full.
 */
function applyResult(
  w: WidgetJson,
  result: { columns: string[]; rows: Record<string, unknown>[]; truncated?: boolean },
  inc?: { column: string; fromIso: string },
): void {
  const prior = Array.isArray(w.rows) ? w.rows : [];
  // Schema drift (the query now returns different columns than the snapshot
  // we would merge into) makes a merge produce mixed-shape rows — treat it as
  // a full refresh instead. Next tick both sides agree again.
  const drifted = inc && JSON.stringify(result.columns) !== JSON.stringify(w.columns ?? []);
  if (inc && !drifted) {
    const merged = mergeIncrementalRows(prior, result.rows, inc.column, inc.fromIso);
    w.rows = merged.slice(0, WIDGET_ROW_CAP);
    // Partial either when the merge overflowed the cap (rows dropped) or when
    // the window itself came back capped.
    w.truncated =
      merged.length > WIDGET_ROW_CAP || (result.truncated ?? result.rows.length >= WIDGET_ROW_CAP);
  } else {
    w.rows = result.rows.slice(0, WIDGET_ROW_CAP);
    // The `!w.agg_pushdown` qualifier that used to be here was wrong. It read
    // "an aggregated result is complete by construction" — true of each row's
    // VALUE, false of the row LIST. A GROUP BY over 364 days still returns 364
    // rows, and a cap drops the tail of the series whether or not the sums
    // inside it were pushed down.
    w.truncated = result.truncated ?? result.rows.length >= WIDGET_ROW_CAP;
  }
  w.columns = result.columns;
  w.refreshed_at = new Date().toISOString();
  // The rows just changed, so any sentence counting them has to be re-checked
  // or withdrawn. Left alone, "The data has 3 rows, not 5." goes on being
  // displayed beside a chart drawing five bars.
  const restated = restateWidgetNote({
    title: w.title,
    sql: w.sql,
    chart: w.chart as { type?: string } | undefined,
    reconcile_note: typeof w.reconcile_note === "string" ? w.reconcile_note : undefined,
    rows: w.rows,
    truncated: w.truncated,
  });
  if (restated) {
    w.title = restated.title;
    w.reconcile_note = restated.reconcile_note;
  }
  // The stored narrative describes the rows that were just replaced. Its
  // figures are re-checked against the new ones and the prose is withdrawn if
  // they no longer hold — the same reasoning as the note above, applied to the
  // sentence that actually carries numbers.
  const staleProse = restateWidgetNarrative({
    narrative: typeof w.narrative === "string" ? w.narrative : undefined,
    columns: w.columns,
    rows: w.rows,
    truncated: w.truncated,
  });
  if (staleProse) w.narrative = undefined;
}

// ── Dashboard refresh ────────────────────────────────────────────────────

/**
 * Re-run every query-backed widget as the dashboard's owner, in place: a
 * widget that ran gets its fresh rows, one that failed keeps what it had and
 * is named in the returned list.
 *
 * One runner for the scheduled refresh and for a dashboard sent on a schedule
 * (R510), so a PDF in someone's inbox comes from the same queries the
 * dashboard runs. A refresh runs at the parameters' defaults and keeps the
 * rows outside an incremental window; a delivery runs at the schedule's
 * values, in full, and stores nothing.
 */
export async function runDashboardWidgets(args: {
  userId: string;
  widgets: WidgetJson[];
  /** The dashboard's `filters` column: its filters and its parameters. */
  filters: Json;
  /** Parameter values by name; unset = every parameter at its default. */
  values?: Record<string, string>;
  incremental: boolean;
  /** Told which widget failed and why, for a caller that shows it in place. */
  onFailure?: (widget: WidgetJson, message: string) => void;
  /**
   * The moment of the lake every lake-backed widget reads (R578); one of its
   * own when the caller has none to share.
   */
  lake?: LakeMoment;
  /** The dashboard, so each widget's query says what it ran for in the query log. */
  dashboardId?: string;
}): Promise<string[]> {
  const { userId, widgets } = args;
  const lake = args.lake ?? lakeMoment();
  // Columns aggregation must not collapse away: every dashboard filter narrows
  // widgets client-side by column name, and filterWidgetRows SKIPS a column it
  // cannot find — so grouping one away would silently stop that filter from
  // applying rather than raise anything.
  const preserve = parseFilters(args.filters).map((f) => f.column);
  // Parameters (R501): a refresh runs at their defaults, because the snapshot
  // is what a viewer sees before picking anything.
  const params = parseParams(args.filters);
  const values = args.values ?? defaultParamValues(params);
  const withParams = <T extends { sql?: string }>(w: T): T =>
    w.sql && params.length ? { ...w, sql: substituteParams(w.sql, params, values) } : w;
  const failures: string[] = [];

  for (const w of widgets) {
    if (w.kind !== "chart") continue;
    if (!w.sql && w.source?.kind !== "semantic") continue;
    const source: QuerySource | undefined = args.dashboardId
      ? { id: args.dashboardId, item: w.id ?? null }
      : undefined;
    try {
      let result: { columns: string[]; rows: Record<string, unknown>[]; truncated?: boolean };
      // Incremental only applies to SQL-backed widgets: a semantic widget
      // re-runs its governed metric query in full, so a metric-definition
      // change is always reflected immediately.
      const inc =
        !args.incremental || w.source?.kind === "semantic" ? undefined : incrementalWindow(w);
      if (w.source?.kind === "semantic") {
        // Re-run the GOVERNED metric query so the widget reflects the CURRENT
        // metric definition (not a frozen SQL snapshot). Dynamic import breaks a
        // cycle: query.server imports runLocalSqlForUser from this module.
        const { runSemanticQuery } = await import("@/utils/semantic/query.server");
        const { resolveGrantedResourceIds } = await import("@/utils/iam.server");
        const grantedModelIds = [
          ...(await resolveGrantedResourceIds(supabaseAdmin, userId, "semantic_model")),
        ];
        const r = await runSemanticQuery({
          sb: supabaseAdmin,
          userId,
          scopeUserId: userId,
          grantedModelIds,
          query: {
            model: w.source.model ?? "",
            metrics: w.source.metrics ?? [],
            dimensions: w.source.dimensions ?? [],
            filters: (w.source.filters ?? []) as SemanticQuery["filters"],
            grains: w.source.grains,
            // Every part of the stored query travels, or refresh answers a
            // different question from the one the widget was built to ask —
            // params included: without them a parameterised widget silently
            // reverts to the model's declared defaults.
            compare: w.source.compare,
            params: w.source.params,
            // R507: the order it was built with, or a time axis comes back
            // in whatever order the engine grouped it.
            orderBy: w.source.orderBy,
          },
          maxRows: WIDGET_ROW_CAP,
          // A metric over the lakehouse reads the refresh's moment too (R579).
          lake,
          log: { source },
        });
        // The runner knows whether it cut (it fetched one past the cap);
        // the SQL paths below still infer it from the row count.
        result = { columns: r.columns, rows: r.rows, truncated: r.truncated };
      } else if (w.source?.kind === "warehouse" && w.source.connection_id) {
        const conn = await loadWarehouseConnectionForUser(
          supabaseAdmin,
          { connectionId: w.source.connection_id },
          userId,
        );
        const sql = widgetQuerySql(
          withParams(w),
          preserve,
          conn.config.provider as SqlDialect,
          inc,
        );
        // Every lake-backed widget reads one snapshot (R578): rows landing
        // mid-refresh cannot be in one widget and not the next.
        const asOf = conn.config.provider === "lakehouse" ? await lake.snapshot() : null;
        const res = await executeWarehouseQuery(conn.config, sql, WIDGET_ROW_CAP, {
          userId,
          log: { via: "dashboard", connection: conn, source },
          ...(asOf ? { asOfSnapshot: asOf } : {}),
        });
        result = { columns: res.columns.map((c) => c.name), rows: res.rows };
      } else {
        // The dialect MUST match the engine that will run it. Pushdown and
        // incremental refresh wrap the widget's SQL with quoted identifiers,
        // and AlaSQL's backticks are a parser error in DuckDB — so hard-coding
        // "alasql" here silently broke every pushdown/incremental widget the
        // moment LOCAL_ENGINE=duckdb was set.
        const localDialect = await localEngineName();
        result = await runLocalSqlForUser(
          userId,
          widgetQuerySql(withParams(w), preserve, localDialect, inc),
          { via: "dashboard", source },
        );
      }
      applyResult(w, result, inc);
    } catch (e) {
      failures.push(`"${w.title ?? w.id}": ${(e as Error).message}`);
      args.onFailure?.(w, (e as Error).message);
    }
  }
  return failures;
}

export async function refreshDashboardServer(dashboardId: string): Promise<{
  userId: string;
  name: string;
  widgets: WidgetJson[];
  /** The same widgets with {{name}} titles filled at the defaults (R503), for messages. */
  shown: WidgetJson[];
  failures: string[];
  /** Human-readable "what changed vs the previous snapshots" lines. */
  changes: string[];
  /**
   * Someone saved the dashboard while it refreshed, so its document was left
   * alone (R576). The data still landed in the results store.
   */
  documentSkipped: boolean;
  /** The moment of the lake the widgets read (R578), for the alerts after. */
  lake: LakeMoment;
}> {
  // `updated_at` is read as an optimistic-concurrency token: the editor
  // autosaves the whole widgets array from browser state, so without a guard a
  // refresh landing mid-edit would silently overwrite the user's work. A
  // BEFORE UPDATE trigger maintains this column, so it changes on every save.
  const { data: dash, error } = await supabaseAdmin
    .from("bi_dashboards")
    .select("id, user_id, name, widgets, pages, filters, updated_at")
    .eq("id", dashboardId)
    .single();
  if (error || !dash) throw new Error(error?.message ?? "Dashboard not found");
  const readUpdatedAt = dash.updated_at;
  // A refresh is a decision: the numbers it lands are what people will later
  // ask "where did this come from?" about. Records which lakehouse snapshot was
  // current, which is the one fact that cannot be reconstructed afterwards.
  // Widget-level stamping follows once semantic queries write audit rows;
  // until then the refresh's own decision row (and its snapshot) is the record.
  // The decision records the snapshot the widgets read, not one read beside
  // them (R578): one moment, so a replay reads what the refresh read.
  const lake = lakeMoment();
  beginDecision({
    userId: dash.user_id,
    kind: "dashboard_refresh",
    rootRef: dash.id,
    snapshot: lake.snapshot,
  });

  // Parameters (R501): titles in the messages are filled at their defaults.
  const params = parseParams(dash.filters);

  // Every widget on EVERY page (R510), with the prior snapshots from the
  // results store merged in. The document's own rows are stripped after the
  // split, so without them (a) the "what changed" diff below would compare
  // everything against empty, firing alerts on every tick, and (b) incremental
  // refresh would have no prior rows to keep. Until R510 this read only the
  // top-level mirror of page 1, so later pages were never refreshed.
  let stored: WidgetResultRow[] = [];
  try {
    stored = await fetchWidgetResultsAdmin(dashboardId);
  } catch {
    /* full refresh against whatever the document carries */
  }
  const doc = dashboardWidgetDoc<WidgetJson>(dash.pages, dash.widgets, stored);
  const widgets = doc.all;
  // Shallow copies keep the pre-refresh row arrays (the runner REASSIGNS
  // w.rows, never mutates it), so we can diff snapshots afterwards.
  const before = widgets.map((w) => ({ ...w }));
  const failures = await runDashboardWidgets({
    userId: dash.user_id,
    widgets,
    filters: dash.filters,
    incremental: true,
    lake,
    dashboardId: dash.id,
  });

  // Data lands in the results store FIRST and unconditionally — per-widget
  // rows, so a concurrent edit cannot be clobbered by them, and hydration
  // shows the fresh numbers even when the document write below loses its race.
  try {
    await upsertWidgetResultsAdmin(dashboardId, dash.user_id, widgets);
  } catch (e) {
    failures.push(`storing results: ${(e as Error).message}`);
  }

  // Conditional write: only land if nobody saved the dashboard while we were
  // querying. If they did, drop this refresh rather than clobber their edit —
  // the next tick picks it up against the new baseline. Losing one refresh
  // cycle is recoverable; losing a user's edits is not. Only definition
  // metadata (columns, refreshed_at, truncated) is written — the row snapshots
  // live in bi_widget_results, which keeps this document write small and the
  // conflict window narrow. `pages` and its page-1 mirror are written
  // together (see bi-dashboard pages invariant).
  const { data: written, error: upErr } = await supabaseAdmin
    .from("bi_dashboards")
    .update({ ...refreshedDocument(doc), updated_at: new Date().toISOString() } as never)
    .eq("id", dashboardId)
    .eq("updated_at", readUpdatedAt)
    .select("id");
  if (upErr) throw new Error(upErr.message);
  // Lost the race to an edit: the edit is kept, and so is the data, which
  // landed above. Until R576 this failed the whole refresh with a
  // notification, though every number had already been stored; a schedule
  // every five minutes beside an open editor reported a failure each time.
  // Open views read the new rows from the results store (biDashboardDataStamp).
  const documentSkipped = !written || written.length === 0;
  if (documentSkipped) {
    console.info(
      `[bi-refresh] dashboard ${dashboardId} was saved while refreshing; its rows landed, its document was left as saved.`,
    );
  }

  // Messages name widgets as a reader first sees them (R503): {{rider}} in a
  // title at its default. Only copies are filled; the saved titles keep them.
  const atDefaults = { params, values: {}, selected: null };
  const shown = withTokensFilled(widgets, atDefaults);
  return {
    userId: dash.user_id,
    name: dash.name,
    widgets,
    /** The widgets with their titles filled in, for the e-mailed digest. */
    shown,
    failures,
    changes: computeSnapshotChanges(withTokensFilled(before, atDefaults), shown),
    documentSkipped,
    lake,
  };
}

// ── Insight digest: what changed between refreshes ───────────────────────

type ChartFields = {
  type?: string;
  valueField?: string;
  /** A period KPI (R498): its headline is the latest period, not row zero. */
  dateField?: string;
  dateGrain?: string;
  yField?: string;
  xField?: string;
  nameField?: string;
};

/**
 * Diff pre/post-refresh snapshots into short "what changed" lines. Pure.
 * KPIs report their value shift; categorical charts report the biggest
 * mover (by absolute delta of the per-category sum); other widgets fall
 * back to a row-count shift. Small moves are filtered out so the digest
 * only surfaces things worth reading.
 */
export function computeSnapshotChanges(before: WidgetJson[], after: WidgetJson[]): string[] {
  const out: string[] = [];
  const prevById = new Map(before.map((w) => [w.id, w]));
  const pctStr = (pct: number) =>
    ` (${pct > 0 ? "+" : ""}${Math.abs(pct) >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%)`;
  for (const w of after) {
    if (w.kind !== "chart" || !w.refreshed_at) continue;
    const prev = prevById.get(w.id);
    if (!prev) continue;
    const chart = (w.chart ?? {}) as ChartFields;
    const oldRows = prev.rows ?? [];
    const newRows = w.rows ?? [];
    if (oldRows.length === 0 && newRows.length === 0) continue;
    const title = w.title ?? "Widget";

    if (chart.type === "kpi" && chart.valueField) {
      // Both read by the current query (R574): what the column is did not change.
      const kinds = widgetQueryColumns(w);
      const a = Number(kpiHeadlineValue(chart, oldRows, kinds));
      const b = Number(kpiHeadlineValue(chart, newRows, kinds));
      if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
        const pct = a !== 0 ? ((b - a) / Math.abs(a)) * 100 : null;
        if (pct === null || Math.abs(pct) >= 2) {
          out.push(`${title}: ${fmtNum(a)} → ${fmtNum(b)}${pct !== null ? pctStr(pct) : ""}`);
        }
      }
      continue;
    }

    const cat = chart.xField ?? chart.nameField;
    const val = chart.yField ?? chart.valueField;
    if (cat && val) {
      const agg = (rows: Record<string, unknown>[]) => {
        const m = new Map<string, number>();
        for (const r of rows) {
          const v = Number(r[val]);
          if (!Number.isFinite(v)) continue;
          const k = String(r[cat] ?? "—");
          m.set(k, (m.get(k) ?? 0) + v);
        }
        return m;
      };
      const a = agg(oldRows);
      const b = agg(newRows);
      let best: { k: string; av: number; bv: number; delta: number } | null = null;
      for (const k of new Set([...a.keys(), ...b.keys()])) {
        const av = a.get(k) ?? 0;
        const bv = b.get(k) ?? 0;
        const delta = Math.abs(bv - av);
        if (delta > 0 && (!best || delta > best.delta)) best = { k, av, bv, delta };
      }
      if (best) {
        const pct =
          Math.abs(best.av) > 1e-9 ? ((best.bv - best.av) / Math.abs(best.av)) * 100 : null;
        if (pct === null || Math.abs(pct) >= 10) {
          out.push(
            `${title} — ${best.k}: ${fmtNum(best.av)} → ${fmtNum(best.bv)}${pct !== null ? pctStr(pct) : ""}`,
          );
        }
      }
      continue;
    }

    if (oldRows.length > 0 && Math.abs(newRows.length - oldRows.length) / oldRows.length >= 0.1) {
      out.push(
        `${title}: ${oldRows.length.toLocaleString()} rows → ${newRows.length.toLocaleString()} rows`,
      );
    }
  }
  return out.slice(0, 8);
}

// ── Alerts ───────────────────────────────────────────────────────────────

/** Compute an alert's metric from a widget's snapshot rows. Pure. */
/**
 * SQL NULL, as it arrives in a JSON snapshot row.
 *
 * Not a general emptiness test: `false` and `0` are real values and stay.
 * `[]` and `{}` are included because JS coerces both to 0 or NaN, and neither
 * is a number a user put in a cell.
 */
function isBlank(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  return typeof v === "object";
}

export function alertValue(
  rows: Record<string, unknown>[],
  columnName: string,
  aggregation: string,
): number | null {
  if (!columnName || aggregation === "count") return rows.length;
  // SQL aggregates IGNORE NULL, and so must these — an alert is compared
  // against a number a human read off a dashboard.
  //
  // `Number(null)` is 0 and 0 is finite, so a blank cell used to survive the
  // filter as a real zero. On a response-time column with one NULL row that
  // made avg 97.5 instead of 130 and min 0 instead of 120, so "alert when
  // min(ms) < 5" fired on a perfectly healthy service; on an all-negative
  // column it made max 0 instead of the real maximum. `""`, `"   "`, `[]` and
  // `false` coerce to 0 the same way.
  const nums = rows
    .filter((r) => !isBlank(r[columnName]))
    .map((r) => Number(r[columnName]))
    .filter((n) => Number.isFinite(n));
  if (aggregation === "first") {
    const raw = rows[0]?.[columnName];
    if (isBlank(raw)) return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  }
  if (nums.length === 0) return null;
  switch (aggregation) {
    case "sum":
      return nums.reduce((a, b) => a + b, 0);
    case "avg":
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    case "min":
      return Math.min(...nums);
    case "max":
      return Math.max(...nums);
    default:
      return null;
  }
}

/** Pure comparison used by the alert engine. */
export function alertFires(value: number, operator: string, threshold: number): boolean {
  switch (operator) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "eq":
      return value === threshold;
    case "neq":
      return value !== threshold;
    default:
      return false;
  }
}

const OP_LABEL: Record<string, string> = {
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  eq: "=",
  neq: "≠",
};

async function notify(userId: string, title: string, body: string, link: string, kind = "alert") {
  // In-app row + best-effort mirror to the user's connected notification
  // channels (Slack/Teams/Discord/webhook) — see notify.server.ts.
  const { notifyUser } = await import("@/utils/notify.server");
  await notifyUser(userId, { title, body, link, kind });
}

/** Owner's email address for alert/report delivery (null = none/unknown). */
async function ownerEmail(userId: string): Promise<string | null> {
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

// Exported: the analyst scheduler sends the same shape of digest, and two
// email shells drifting apart is two products.
export function siteUrl(): string {
  return (process.env.SITE_URL || "http://localhost:8080").replace(/\/+$/, "");
}

const EMAIL_STYLE =
  "font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;color:#1a1a2e;line-height:1.5";

export function emailShell(
  title: string,
  bodyHtml: string,
  link: string,
  linkLabel: string,
): string {
  return `<div style="${EMAIL_STYLE};max-width:560px;margin:0 auto;padding:24px">
  <p style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#6b7280;margin:0 0 4px">AgentSwarms BI</p>
  <h2 style="margin:0 0 12px;font-size:19px">${title}</h2>
  ${bodyHtml}
  ${
    // No button when there is nowhere for the reader to go: a scheduled
    // report's recipients cannot open the owner's report (R509).
    link
      ? `<p style="margin:20px 0 0"><a href="${link}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-size:14px">${linkLabel}</a></p>`
      : ""
  }
</div>`;
}

/** Compact numeric rendering for email digests. */
function fmtNum(v: unknown): string {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return String(v ?? "");
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** HTML digest of a dashboard's fresh snapshots: KPI strip + widget lines. */
export function buildReportDigest(
  dashboardName: string,
  widgets: WidgetJson[],
  changes: string[] = [],
): { html: string; text: string } {
  const charts = widgets.filter((w) => w.kind === "chart");
  const kpis = charts.filter(
    (w) => (w.chart as { type?: string } | undefined)?.type === "kpi" && (w.rows?.length ?? 0) > 0,
  );
  const kpiCells = kpis
    .slice(0, 6)
    .map((w) => {
      const v = kpiHeadlineValue(w.chart as ChartFields | undefined, w.rows, widgetQueryColumns(w));
      return `<td style="padding:10px 14px;border:1px solid #e5e7eb;border-radius:8px">
        <div style="font-size:11px;color:#6b7280">${w.title ?? ""}</div>
        <div style="font-size:20px;font-weight:600">${fmtNum(v)}</div></td>`;
    })
    .join('<td style="width:8px"></td>');
  const lines = charts
    .filter((w) => (w.chart as { type?: string } | undefined)?.type !== "kpi")
    .slice(0, 10)
    .map(
      (w) =>
        `<li style="margin:2px 0">${w.title ?? "Widget"} — ${(w.rows?.length ?? 0).toLocaleString()} rows${
          w.refreshed_at ? "" : " (not refreshed)"
        }</li>`,
    )
    .join("");
  const changeItems = changes.map((c) => `<li style="margin:2px 0">${c}</li>`).join("");
  const html =
    (changeItems
      ? `<p style="margin:0 0 4px;font-size:13px;font-weight:600;color:#111827">What changed</p><ul style="margin:0 0 14px;padding-left:18px;font-size:13px;color:#374151">${changeItems}</ul>`
      : "") +
    (kpiCells
      ? `<table role="presentation" style="border-collapse:separate;margin:0 0 14px"><tr>${kpiCells}</tr></table>`
      : "") +
    (lines
      ? `<p style="margin:0 0 4px;font-size:13px;color:#374151">Refreshed widgets:</p><ul style="margin:0;padding-left:18px;font-size:13px;color:#374151">${lines}</ul>`
      : "");
  const text =
    (changes.length ? `What changed:\n${changes.join("\n")}\n\n` : "") +
    kpis
      .map((w) => {
        const v = kpiHeadlineValue(
          w.chart as ChartFields | undefined,
          w.rows,
          widgetQueryColumns(w),
        );
        return `${w.title}: ${fmtNum(v)}`;
      })
      .join("\n") +
    (charts.length ? `\n${charts.length} widgets refreshed on "${dashboardName}".` : "");
  return { html, text };
}

/**
 * The aggregate a FORECAST-basis alert compares: the next `horizon`
 * projected periods of a single-series line/area widget — from the registry
 * model attached to the chart when there is one, else the shared forecaster
 * over the widget's stored rows. Null when the widget is not such a series,
 * or the rule counts rows (a projection has no row count).
 */
/**
 * One value per x bucket, summed, in first-seen order — the shape the line
 * renderer aggregates to before it forecasts, so a forecast alert projects
 * the same series the chart draws.
 */
function sumByBucket(
  rows: Record<string, unknown>[],
  xField: string,
  yField: string,
): Record<string, unknown>[] {
  const order: string[] = [];
  const sums = new Map<string, number>();
  for (const r of rows) {
    const x = String(r[xField] ?? "");
    const y = Number(r[yField]);
    if (!sums.has(x)) {
      order.push(x);
      sums.set(x, 0);
    }
    if (Number.isFinite(y)) sums.set(x, (sums.get(x) ?? 0) + y);
  }
  return order.map((x) => ({ [xField]: x, [yField]: sums.get(x) ?? 0 }));
}

export function forecastAlertValue(
  widget: WidgetJson,
  alert: { column_name: string; aggregation: string; horizon?: number | null },
): number | null {
  const chart = widget.chart as
    { type?: string; xField?: string; yField?: string; forecast?: ForecastSetting } | undefined;
  if (!chart || (chart.type !== "line" && chart.type !== "area")) return null;
  if (!chart.xField || !chart.yField || alert.aggregation === "count") return null;
  const horizon = Math.max(1, alert.horizon ?? forecastPeriods(chart.forecast) ?? 3);
  const model = forecastModelPoints(chart.forecast);
  let projected: number[];
  if (model) {
    projected = model.slice(0, horizon).map((p) => p.yhat);
  } else {
    const data = sumByBucket(widget.rows ?? [], chart.xField, chart.yField);
    const yField = chart.yField;
    const xField = chart.xField;
    const fc = forecastValues(
      data.map((d) => Number(d[yField])),
      horizon,
      { labelHint: String(data[data.length - 1]?.[xField] ?? "") },
    );
    if (!fc) return null;
    projected = fc.points.map((p) => p.value);
  }
  const col = alert.column_name || "value";
  return alertValue(
    projected.map((v) => ({ [col]: v })),
    col,
    alert.aggregation,
  );
}

/**
 * The SQL that answers an alert exactly, or null when it cannot be written.
 *
 * An alert's value is computed from the widget's stored rows, and those rows
 * are a PREFIX: `applyResult` slices to WIDGET_ROW_CAP and the engines cap at
 * the same number. On a table smaller than the cap the prefix IS the result and
 * nothing is wrong. On a warehouse table it is not, and the alert then compares
 * a threshold against the sum of the first N rows and emails the figure as
 * fact. `count` is the worst of them: it returns `rows.length`, which on a
 * capped snapshot is exactly the cap, so "row count above 1000" can never fire
 * and "row count below 600" always does.
 *
 * So when the snapshot is partial the aggregate is asked of the database
 * instead, through the same validated builder pushdown uses — identifiers
 * quoted per dialect, unknown columns refused — rather than hand-written SQL.
 *
 * Null for the cases that cannot be expressed as one scalar aggregate over the
 * widget's own query: a row count (COUNT(*) is not COUNT(col), which skips
 * nulls), `first` (an order-dependent pick, not an aggregate), and anything
 * whose column the widget's stored columns do not contain.
 */
export function alertAggregateSql(
  w: WidgetJson,
  columnName: string,
  aggregation: string,
  dialect: SqlDialect,
): string | null {
  if (!w.sql || !columnName) return null;
  if (!isMeasureAgg(aggregation)) return null;
  const columns = w.columns ?? [];
  const plan = { dims: [], measures: [{ field: columnName, agg: aggregation }] };
  // Ask the validator whether it will render this, rather than inferring from
  // what comes back. When it refuses, buildDirectQuerySql still wraps the query
  // as SELECT * — and running THAT would fetch raw rows for scalarFrom to read
  // a number out of, which is a wrong alert value dressed as an exact one.
  // Found by a mutant: comparing the result against the base SQL looked like it
  // caught this and did not.
  if (!renderAggregateClauses(plan, columns, dialect)) return null;
  return buildDirectQuerySql({ baseSql: w.sql, columns, agg: plan, dialect, rowCap: 1 });
}

/** Read the single number out of a one-row, one-measure aggregate result. */
function scalarFrom(rows: Record<string, unknown>[]): number | null {
  const row = rows[0];
  if (!row) return null;
  for (const v of Object.values(row)) {
    if (isBlank(v)) continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Ask the database for an alert's value, for a widget whose snapshot is a
 * prefix. Null whenever that cannot be done — the caller must then decline to
 * fire rather than fall back to the prefix.
 */
async function exactAlertValue(
  w: WidgetJson,
  userId: string,
  columnName: string,
  aggregation: string,
  lake?: LakeMoment,
  /** The dashboard, for the query log: the check runs for it as a whole. */
  dashboardId?: string,
): Promise<number | null> {
  const source: QuerySource | undefined = dashboardId ? { id: dashboardId } : undefined;
  try {
    if (w.source?.kind === "warehouse" && w.source.connection_id) {
      const conn = await loadWarehouseConnectionForUser(
        supabaseAdmin,
        { connectionId: w.source.connection_id },
        userId,
      );
      const sql = alertAggregateSql(w, columnName, aggregation, conn.config.provider as SqlDialect);
      if (!sql) return null;
      // At the moment the refresh read (R578): the alert's total is over the
      // rows the widget shows, not over rows that landed since.
      const asOf = lake && conn.config.provider === "lakehouse" ? await lake.snapshot() : null;
      const res = await executeWarehouseQuery(conn.config, sql, 1, {
        userId,
        log: { via: "dashboard", connection: conn, source },
        ...(asOf ? { asOfSnapshot: asOf } : {}),
      });
      return scalarFrom(res.rows);
    }
    // A semantic-source widget has no SQL of its own to aggregate over; it is
    // answered by the governed runner, which is a different question from this
    // one. Declining is correct — inventing a query would not be.
    if (w.source?.kind === "semantic") return null;
    const dialect = await localEngineName();
    const sql = alertAggregateSql(w, columnName, aggregation, dialect as SqlDialect);
    if (!sql) return null;
    const res = await runLocalSqlForUser(userId, sql, { via: "dashboard", source });
    return scalarFrom(res.rows);
  } catch (e) {
    console.warn(`[bi-alert] exact aggregate failed: ${(e as Error).message}`);
    return null;
  }
}

export async function evaluateAlerts(
  dashboardId: string,
  dashboardName: string,
  userId: string,
  widgets: WidgetJson[],
  /** The refresh's moment of the lake (R578), for a total asked of the database. */
  lake?: LakeMoment,
): Promise<void> {
  // Scoped to the dashboard's OWNER.
  //
  // This query returned every alert on the dashboard whoever wrote it, and then
  // notified `userId` — the owner — for all of them. The UI only offers the
  // dialog to the owner (the Schedule button sits behind `!readOnly`, and
  // `readOnly = !isOwner`), so this was not reachable by clicking. It is
  // reachable by inserting directly: RLS on bi_alerts is
  // `WITH CHECK (auth.uid() = user_id)`, which lets anyone who can read a
  // shared dashboard attach an alert to it under their own id. The owner would
  // then get notifications for a rule they never wrote.
  //
  // Routing to `a.user_id` instead would be worse, not better. The value is
  // computed from the widget's stored rows, which are the owner's UNMASKED
  // results — a viewer whose access to that data is masked would receive an
  // aggregate over rows they cannot see. Per-viewer alerting needs per-viewer
  // evaluation, not a different recipient on the same number.
  //
  // So alerts belong to the dashboard owner, and the query says so rather than
  // leaving it to the UI.
  const { data: alerts, error: alertsErr } = await supabaseAdmin
    .from("bi_alerts")
    .select("*")
    .eq("dashboard_id", dashboardId)
    .eq("user_id", userId)
    .eq("is_active", true);
  // A failed read is not "no alerts": evaluated as none, a refresh that
  // crossed a threshold notified nobody.
  if (alertsErr) throw new Error(`could not read alerts: ${alertsErr.message}`);
  const now = new Date().toISOString();
  // A widget's SQL with {{parameters}} (R501) re-runs at their defaults, as the
  // refresh does; the definitions are read only if some widget needs them.
  let paramDefs: Promise<ReturnType<typeof parseParams>> | null = null;
  // Its title too (R503), so an alert names the widget as a reader sees it.
  const withParamDefaults = async (w: WidgetJson): Promise<WidgetJson> => {
    if (!w.sql?.includes("{{") && !w.title?.includes("{{")) return w;
    paramDefs ??= Promise.resolve(
      supabaseAdmin.from("bi_dashboards").select("filters").eq("id", dashboardId).maybeSingle(),
    ).then((r) => parseParams(r.data?.filters));
    const ps = await paramDefs;
    const out = { ...w };
    if (w.title) out.title = fillAtDefaults(w.title, ps);
    if (w.sql && ps.length) out.sql = substituteParams(w.sql, ps, defaultParamValues(ps));
    return out;
  };
  for (const a of alerts ?? []) {
    const found = widgets.find((w) => w.id === a.widget_id);
    if (!found) continue;
    const widget = await withParamDefaults(found);
    const basis = (a as { basis?: string }).basis ?? "actual";
    const horizon = (a as { horizon?: number | null }).horizon ?? null;
    // A partial snapshot is not the data. Every aggregation over it is wrong
    // — and a forecast fitted to a prefix of the series is wrong too, which is
    // why this covers both bases rather than only the arithmetic one.
    const partial = widget.truncated === true;
    const value = partial
      ? basis === "forecast"
        ? null
        : await exactAlertValue(widget, userId, a.column_name, a.aggregation, lake, dashboardId)
      : basis === "forecast"
        ? forecastAlertValue(widget, {
            column_name: a.column_name,
            aggregation: a.aggregation,
            horizon,
          })
        : alertValue(widget.rows ?? [], a.column_name, a.aggregation);
    if (partial && value === null) {
      // Silence would be the same bug one layer down: the owner would think
      // the rule was watching. Said once, on the way into the state.
      if (a.last_state !== "partial") {
        await notify(
          a.user_id,
          a.label || `Alert on "${widget.title ?? "widget"}" could not be checked`,
          `This widget's snapshot hit the row cap, so ${
            a.column_name ? `${a.aggregation}(${a.column_name})` : "the row count"
          } over it would not be the real figure. The alert was not evaluated on "${dashboardName}".`,
          `/bi/${dashboardId}`,
        );
      }
      // FOUND FROM THE SURVEY (R85). `last_state` is not a display column:
      // it is the edge that decides whether a person is told. A write that
      // failed left it on its previous value, so the same alert was sent
      // again on the next check, and the one after that.
      const { error: partialErr } = await supabaseAdmin
        .from("bi_alerts")
        .update({ last_state: "partial", last_value: null, last_checked_at: now })
        .eq("id", a.id);
      if (partialErr) {
        console.warn(
          `[bi-alert] alert ${a.id} on "${dashboardName}" was not evaluated, but its state could not be recorded: ${partialErr.message}; the same notice will be sent again on the next check`,
        );
      }
      continue;
    }
    if (value === null) continue;
    const fires = alertFires(value, a.operator, Number(a.threshold));
    if (fires && a.last_state !== "triggered") {
      const metric =
        (basis === "forecast" ? `forecast (next ${horizon ?? 3}) ` : "") +
        (a.column_name ? `${a.aggregation}(${a.column_name})` : "row count");
      const title = a.label || `Alert on "${widget.title ?? "widget"}"`;
      const body = `${metric} is ${Math.round(value * 100) / 100} (${OP_LABEL[a.operator] ?? a.operator} ${a.threshold}) on "${dashboardName}".`;
      await notify(a.user_id, title, body, `/bi/${dashboardId}`);
      // Optional email delivery — never blocks the alert pipeline.
      if (a.email_enabled) {
        const to = await ownerEmail(a.user_id);
        if (to) {
          void sendMail({
            to,
            subject: `⚠ ${title} — ${dashboardName}`,
            html: emailShell(
              title,
              `<p style="font-size:14px;margin:0">${body}</p>`,
              `${siteUrl()}/bi/${dashboardId}`,
              "Open dashboard",
            ),
            text: body,
          }).catch((e) => console.warn("[bi-alert] email failed:", (e as Error).message));
        }
      }
    }
    const { error: stateErr } = await supabaseAdmin
      .from("bi_alerts")
      .update({ last_state: fires ? "triggered" : "ok", last_value: value, last_checked_at: now })
      .eq("id", a.id);
    if (stateErr) {
      // Told once, and the record of having told them did not land: the same
      // alert fires again on every check until it does (R85).
      console.warn(
        `[bi-alert] alert ${a.id} on "${dashboardName}" checked ${fires ? "triggered" : "ok"} but its state could not be recorded: ${stateErr.message}; ${
          fires
            ? "it will notify again on the next check"
            : "it will notify again when it next trips, even if it never cleared"
        }`,
      );
    }
  }
}

// ── Schedule processing ──────────────────────────────────────────────────

/**
 * Next run after `from`, in UTC. Pure — exported for tests. Since R576 a
 * schedule can run every 5, 15 or 30 minutes (lib/biScheduleCadence, which the
 * schedule dialog shares).
 */
export function computeNextRun(cadence: string, atHour: number, weekday: number, from: Date): Date {
  return nextRunAfter(cadence, atHour, weekday, from);
}

let lastProcessed = 0;
let processing = false;

/** Refresh every due schedule (idempotent, internally throttled). */
export async function processDueSchedules(force = false): Promise<number> {
  const now = Date.now();
  if (processing) return 0;
  if (!force && now - lastProcessed < MIN_PROCESS_INTERVAL_MS) return 0;
  processing = true;
  lastProcessed = now;
  try {
    const { data: due, error: dueErr } = await notDeletedOwners(
      supabaseAdmin
        .from("bi_schedules")
        .select("*")
        .eq("enabled", true)
        .lte("next_run_at", new Date().toISOString())
        .order("next_run_at")
        .limit(SCHEDULES_PER_RUN),
      await deletedOwnerIds(),
    );
    // A failed read is not "nothing due".
    if (dueErr) throw new Error(`could not read due schedules: ${dueErr.message}`);
    let ran = 0;
    // A deleted account's schedules wait: they run again if it is recovered.
    for (const s of due ?? []) {
      let status = "ok";
      let lastError: string | null = null;
      try {
        const res = await refreshDashboardServer(s.dashboard_id);
        // Alerts on an attached registry forecast evaluate its CURRENT
        // projection, as the owner, whatever the widget embedded when saved.
        await syncForecastVersions(res.widgets as Array<{ chart?: unknown }>, res.userId).catch(
          () => 0,
        );
        await evaluateAlerts(s.dashboard_id, res.name, res.userId, res.widgets, res.lake);
        // A schedule every few minutes (R576) keeps the data current and
        // still checks alerts, but a note or an e-mail per run would be a
        // message every five minutes.
        const frequent = isFrequentCadence(s.cadence);
        // Insight digest: notify what moved since the previous snapshots.
        if (!frequent && res.changes.length > 0) {
          await notify(
            res.userId,
            `What changed — "${res.name}"`,
            res.changes.join("\n").slice(0, 800),
            `/bi/${s.dashboard_id}`,
            "insight",
          );
        }
        // Scheduled email report: digest of the freshly refreshed snapshots.
        if (s.email_report && !frequent) {
          const to = await ownerEmail(res.userId);
          if (to) {
            const digest = buildReportDigest(res.name, res.shown, res.changes);
            void sendMail({
              to,
              subject: `📊 ${res.name} — scheduled report`,
              html: emailShell(
                res.name,
                digest.html ||
                  '<p style="font-size:14px;margin:0">Your dashboard was refreshed.</p>',
                `${siteUrl()}/bi/${s.dashboard_id}`,
                "Open dashboard",
              ),
              text: digest.text,
            }).catch((e) => console.warn("[bi-report] email failed:", (e as Error).message));
          }
        }
        if (res.failures.length > 0) {
          status = "partial";
          lastError = res.failures.join("; ").slice(0, 500);
          await notify(
            res.userId,
            `Scheduled refresh had failures — "${res.name}"`,
            res.failures.join("\n").slice(0, 500),
            `/bi/${s.dashboard_id}`,
            "warning",
          );
        }
      } catch (e) {
        status = "error";
        lastError = (e as Error).message.slice(0, 500);
        await notify(
          s.user_id,
          "Scheduled dashboard refresh failed",
          lastError,
          `/bi/${s.dashboard_id}`,
          "error",
        );
      }
      // FOUND FROM THE SURVEY (R85). This write carries the CLOCK. Dropped,
      // a refresh that ran left `next_run_at` in the past, so the next sweep
      // — a minute later — ran the whole dashboard again, and the one after
      // that: a refresh loop, paid for in queries, with nothing on the page
      // to say why. Retried once, then said with the schedule and the cost.
      const stamp = () =>
        supabaseAdmin
          .from("bi_schedules")
          .update({
            last_run_at: new Date().toISOString(),
            last_status: status,
            last_error: lastError,
            next_run_at: computeNextRun(s.cadence, s.at_hour, s.weekday, new Date()).toISOString(),
          })
          .eq("id", s.id);
      let { error: stampErr } = await stamp();
      if (stampErr) {
        await new Promise((r) => setTimeout(r, 1_000));
        ({ error: stampErr } = await stamp());
      }
      if (stampErr) {
        console.warn(
          `[bi-schedule] schedule ${s.id} ran ${status} but its next run could not be set after two attempts: ${stampErr.message}. It is still due, so the next sweep will refresh the dashboard again.`,
        );
        await notify(
          s.user_id,
          "Scheduled refresh could not record its next run",
          `The dashboard refreshed, but the schedule still says it is due: ${stampErr.message}. It will keep refreshing every sweep until the schedule can be written.`,
          `/bi/${s.dashboard_id}`,
          "warning",
        );
      }
      ran++;
    }
    return ran;
  } finally {
    processing = false;
  }
}

// ── Prep-flow scheduled refresh ──────────────────────────────────────────
// Re-runs a saved data-prep flow server-side (source + ordered transform
// steps) against the owner's stored datasets and overwrites the materialised
// output dataset. Shares the scheduler tick / cron path with dashboards.

/**
 * Re-run a saved prep flow and overwrite its output dataset.
 *
 * Delegates to the SHARED engine in prep.server.ts — the same code the
 * interactive "Run & save" uses — so a scheduled refresh can never produce a
 * different result than the button did.
 */
export async function refreshPrepFlowServer(
  flowId: string,
): Promise<{ userId: string; name: string; rowCount: number }> {
  const { data: flow, error } = await supabaseAdmin
    .from("user_prep_flows")
    .select("id, user_id, name, config, output_table_id, output_table_name")
    .eq("id", flowId)
    .single();
  if (error || !flow) throw new Error(error?.message ?? "Prep flow not found");
  const cfg = parsePrepConfig(flow.config);
  if (cfg.output?.kind === "lakehouse") {
    // A lakehouse output is a materialized view: one CREATE OR REPLACE TABLE
    // AS, committed atomically, rebuilt as the flow's owner on this schedule.
    const { refreshMaterializedView } = await import("@/utils/lakehouse/matviews.server");
    const { data: view } = await supabaseAdmin
      .from("lakehouse_materialized_views")
      .select("*")
      .eq("user_id", flow.user_id)
      .eq("schema_name", cfg.output.schema)
      .eq("table_name", cfg.output.table)
      .maybeSingle();
    if (!view) {
      throw new Error(
        "The flow's lakehouse table definition no longer exists — run the flow again",
      );
    }
    const res = await refreshMaterializedView(view as never, "prep_refresh");
    if (!res.ok) throw new Error(res.error ?? "Lakehouse refresh failed");
    return { userId: flow.user_id, name: flow.name, rowCount: res.rows ?? 0 };
  }
  if (!flow.output_table_id) throw new Error("Flow has never been run — nothing to refresh");

  const { executePrepFlow, materialisePrepOutput, refreshPrepIncremental } =
    await import("@/utils/bi/prep.server");

  // Incremental first: reprocess only the newest slice when the flow is
  // eligible and already has data. Returns null when a full rebuild is
  // required (no watermark, ineligible pipeline, or an empty output).
  const incremental = await refreshPrepIncremental({
    userId: flow.user_id,
    cfg,
    tableId: flow.output_table_id,
  }).catch((e) => {
    // An incremental failure must never leave the dataset half-written with
    // no fallback — fall through to the full rebuild below.
    console.warn(`[prep-refresh] incremental failed, rebuilding fully: ${(e as Error).message}`);
    return null;
  });
  if (incremental) {
    await checkQualityAfterRefresh(flow.user_id, flow.output_table_id);
    return { userId: flow.user_id, name: flow.name, rowCount: incremental.rowsReplaced };
  }

  const result = await executePrepFlow(flow.user_id, cfg);

  // Keep writing to the SAME dataset row so every model/widget pointing at it
  // survives the refresh; materialise resolves by (user_id, name).
  const { data: outTable } = await supabaseAdmin
    .from("user_data_tables")
    .select("name")
    .eq("id", flow.output_table_id)
    .maybeSingle();
  const tableName = outTable?.name ?? flow.output_table_name;
  if (!tableName) throw new Error("The flow's output dataset no longer exists");

  const saved = await materialisePrepOutput({
    userId: flow.user_id,
    tableName,
    flowName: flow.name,
    columns: result.columns,
    rows: result.rows,
    reason: "prep_refresh",
  });

  await checkQualityAfterRefresh(flow.user_id, saved.tableId);
  return { userId: flow.user_id, name: flow.name, rowCount: saved.rowCount };
}

/**
 * Re-run the dataset's quality tests immediately after a refresh rewrote it.
 *
 * This is the point where a bad upstream change becomes visible, so waiting
 * for the next hourly sweep would mean serving known-suspect data to
 * dashboards in the meantime. Never throws: the refresh itself succeeded, and
 * failing it here would trigger a pointless full rebuild on the next pass.
 */
async function checkQualityAfterRefresh(userId: string, tableId: string): Promise<void> {
  try {
    const { runQualityTestsForTable } = await import("@/utils/bi/quality.server");
    await runQualityTestsForTable({ userId, tableId });
  } catch (e) {
    console.warn("[data-quality] post-refresh check failed:", (e as Error).message);
  }
}

let lastPrepProcessed = 0;
export async function processDuePrepFlows(force = false): Promise<number> {
  const now = Date.now();
  if (!force && now - lastPrepProcessed < MIN_PROCESS_INTERVAL_MS) return 0;
  lastPrepProcessed = now;
  const { data: flows, error: flowsErr } = await notDeletedOwners(
    supabaseAdmin
      .from("user_prep_flows")
      .select("id, name, user_id, refresh_interval_minutes, last_refresh_at, output_table_id")
      .eq("refresh_enabled", true)
      .not("output_table_id", "is", null)
      .order("last_refresh_at", { ascending: true, nullsFirst: true })
      .limit(SCHEDULES_PER_RUN),
    await deletedOwnerIds(),
  );
  if (flowsErr) throw new Error(`could not read prep flows due: ${flowsErr.message}`);
  if (!flows || flows.length === 0) return 0;
  let ran = 0;
  for (const f of flows) {
    const intervalMs = (f.refresh_interval_minutes ?? 1440) * 60_000;
    const due =
      !f.last_refresh_at || now - new Date(f.last_refresh_at).getTime() >= intervalMs - 30_000;
    if (!due) continue;
    let lastError: string | null = null;
    try {
      await refreshPrepFlowServer(f.id);
    } catch (e) {
      lastError = (e as Error).message.slice(0, 500);
      await notify(
        f.user_id,
        `Scheduled prep refresh failed — "${f.name}"`,
        lastError,
        "/bi",
        "error",
      );
    }
    const { error: flowErr } = await supabaseAdmin
      .from("user_prep_flows")
      .update({ last_refresh_at: new Date().toISOString(), last_refresh_error: lastError })
      .eq("id", f.id);
    if (flowErr) {
      console.warn(
        `[bi-prep] flow ${f.id} refreshed but its record could not be stamped: ${flowErr.message}; the page shows the previous refresh until it is`,
      );
    }
    ran++;
  }
  return ran;
}

// ── Scheduled-work pass (shared by the interval and /api/bi/cron) ─────────

export type CronPassResult = {
  /** false when another instance/runner held the lease and we skipped. */
  ran: boolean;
  /**
   * Every step or read that failed this pass, as "step: reason". A pass that
   * could not read its schedule used to answer with zeros and no word; the
   * zeros are still here, and so is why.
   */
  errors: string[];
  processed: number;
  prep_flows: number;
  /** Saved analyses whose pinned SQL was re-run this pass. */
  analyses: number;
  /** Scheduled report PDFs sent (or skipped, or failed) this pass (R509). */
  report_deliveries: number;
  /** Datasets whose quality tests were re-evaluated this pass. */
  quality_checks: number;
  catalog_crawls: number;
  /** Scheduled ETL pipelines started this pass. */
  etl_runs: number;
  /** Materialized views refreshed this pass. */
  matview_refreshes: number;
  sql_model_builds: number;
  /** Scheduled workflow graphs started this pass. */
  workflow_runs: number;
  /** Live workflow runs advanced a step this pass. */
  workflow_steps: number;
  swarm_schedules: number;
  kernels_reaped: number;
  /** MCP endpoint sessions deleted as over (R666). */
  mcp_sessions_reaped: number;
  /** Prediction runs measured against real outcomes this pass. */
  ml_evaluations: number;
};

/**
 * Run one pass of ALL scheduled work — BI refreshes + data alerts, prep flows,
 * catalog crawls, audit purge, swarm schedules, notebook-kernel reaping — under
 * a cross-instance lease so that running many app instances behind a load
 * balancer (or an external cron alongside the in-process tick) never
 * double-fires. Every job is isolated so one failure never blocks the rest.
 *
 * Called from the in-process interval (`ensureScheduler`) and from
 * `/api/bi/cron`. Both share the "scheduler" lease, so at most one pass runs at
 * a time across the whole fleet, and an unforced one starts at most once a
 * minute however many workers and instances tick (R564, cronLock.server.ts).
 */
// The last pass THIS process ran, for the Monitoring page's scheduler probe.
// Process memory on purpose: it answers for the instance that served the
// request, and a multi-instance deployment reads the one that answered.
let lastCronPass: { at: string; result: CronPassResult } | null = null;
export function getLastCronPass(): { at: string; result: CronPassResult } | null {
  return lastCronPass;
}

export async function runCronPass(opts: { force?: boolean } = {}): Promise<CronPassResult> {
  const force = opts.force ?? false;
  const empty: CronPassResult = {
    ran: false,
    processed: 0,
    prep_flows: 0,
    analyses: 0,
    report_deliveries: 0,
    quality_checks: 0,
    catalog_crawls: 0,
    etl_runs: 0,
    matview_refreshes: 0,
    sql_model_builds: 0,
    workflow_runs: 0,
    workflow_steps: 0,
    swarm_schedules: 0,
    kernels_reaped: 0,
    mcp_sessions_reaped: 0,
    ml_evaluations: 0,
    errors: [],
  };

  const { claimCronLease, holdCronLease, releaseCronLease } =
    await import("@/utils/cronLock.server");
  // A forced pass (the operator's cron) may follow the last one sooner than an
  // ordinary one; the next ordinary claim counts from when this one began (R564).
  const began = Date.now();
  const claim = await claimCronLease("scheduler", undefined, { force });
  if (claim !== "held" && claim !== "unleased") return empty;
  // Renewed while the pass runs (R463). See cronLock.server.ts.
  const lease = holdCronLease("scheduler", claim);
  const { isDraining } = await import("@/utils/drain");
  // Every step goes through one guard: a failure is folded into the result
  // (one sweep never stops the others), and once the lease is lost or SIGTERM
  // arrives no further step starts. See passSteps.ts.
  const { createPassSteps } = await import("@/utils/bi/passSteps");
  const { step, errors, finish } = createPassSteps({
    lost: () => lease.lost(),
    draining: isDraining,
  });
  try {
    // The shared sample tables, before anybody opens a page that needs them.
    await step(
      "samples",
      () => import("@/utils/data/sampleDatasets.server").then((m) => m.seedSamplesOnce()),
      undefined,
    );
    // Seat licensing before the rest: pin the root admin, apply AGENTSWARMS_LICENSE_KEY
    // when it is newer than the stored key, put the fields GoTrue's hook reads
    // back to what the key says, and the weekly reminder to the admins.
    await step(
      "licensing",
      () =>
        import("@/utils/license.server").then(async (m) => {
          await m.reconcileLicense();
          await m.sendLicenseReminders();
        }),
      undefined,
    );
    const processed = await step("bi-schedules", () => processDueSchedules(force), 0);
    const prep_flows = await step("prep-flows", () => processDuePrepFlows(force), 0);
    // Scheduled analyses re-run their pinned SQL. Lazy import for the same
    // reason as the others: it keeps the module graph out of server boot.
    const analyses = await step(
      "analyst-schedule",
      () => import("@/utils/analyst/schedule.server").then((m) => m.processDueAnalyses(force)),
      0,
    );
    // Scheduled reports (R509): each due schedule runs its report as the
    // owner, lays the PDF out and mails it. Deliveries over a year old go.
    const report_deliveries = await step(
      "report-schedules",
      () =>
        import("@/utils/bi/reportSchedule.server").then(async (m) => {
          const n = await m.processDueReportSchedules(force);
          await m.purgeOldReportDeliveries();
          return n;
        }),
      0,
    );
    // Freshness SLAs only mean something if they fire when nothing happens —
    // a table that stopped refreshing raises no event of its own.
    const quality_checks = await step(
      "data-quality",
      () => import("@/utils/bi/quality.server").then((m) => m.processDueQualityChecks(force)),
      0,
    );
    // Lazy imports keep these module graphs out of server boot and avoid cycles.
    const catalog_crawls = await step(
      "catalog-scheduler",
      () => import("@/utils/catalog/schedule.server").then((m) => m.processDueCatalogCrawls(force)),
      0,
    );
    // After the crawls: what the catalog stores about personal data, judged
    // again when the rules have changed since, without reading the data (R559).
    await step(
      "catalog-personal-rules",
      () =>
        import("@/utils/catalog/personalDataRules.server").then((m) => m.sweepCatalogRules(force)),
      undefined,
    );
    // Scheduled ETL pipelines ride the same sweep and lease.
    const etl_runs = await step(
      "etl-scheduler",
      () => import("@/utils/etl/schedule.server").then((m) => m.processDueEtlPipelines(force)),
      0,
    );

    // Scheduled materialized-view refreshes ride the same sweep and the same
    // compare-and-set claim, so every replica can run this pass safely.
    const matview_refreshes = await step(
      "lakehouse-matview",
      () =>
        import("@/utils/lakehouse/matviews.server").then((m) =>
          m.processDueMaterializedViews(force),
        ),
      0,
    );

    // SQL models ride the same sweep. A due model builds itself AND its
    // ancestors, and several due models for one owner become one build, so a
    // shared staging table is built once rather than once per dependant.
    // Ground truth arrives late and on its own schedule, so this is driven
    // from the PREDICTIONS rather than from a schedule of its own: every pass
    // asks which recent runs have gone a day without being measured. On a
    // deployment where no model names an outcome source it is one indexed
    // query that returns nothing.
    const ml_evaluations = await step(
      "ml-evaluate",
      () =>
        import("@/utils/ml/evaluate.server").then((m) =>
          m.runDueEvaluations().then((r) => r.evaluated),
        ),
      0,
    );

    // Live traffic (R545): online requests answer one row at a time, so no
    // single request is enough to measure drift on. Hourly, each model's last
    // day of requests is summed and measured, and a drifted one alerts at most
    // once a day per version. Twice in the first two minutes is harmless: the
    // alert is claimed atomically.
    if (force || new Date().getMinutes() < 2) {
      await step(
        "ml-traffic",
        () =>
          import("@/utils/ml/traffic.server").then((m) =>
            m.runTrafficDriftChecks().then((r) => {
              if (r.checked) {
                console.log(`[ml-traffic] ${r.checked} version(s) checked, ${r.alerted} alerted`);
              }
            }),
          ),
        undefined,
      );
      // Online answers (R551): what callers reported actually happened to the
      // rows they were given, measured with the model's own metric, at most
      // once a day per version and only when new answers arrived. Twice in the
      // first two minutes is harmless: the second pass sees the first's
      // evaluation and skips.
      await step(
        "ml-online",
        () =>
          import("@/utils/ml/outcomes.server").then((m) =>
            m.runOnlineEvaluations().then((r) => {
              if (r.evaluated) {
                console.log(`[ml-online] ${r.evaluated} version(s) measured, ${r.alerted} alerted`);
              }
            }),
          ),
        undefined,
      );
    }

    const sql_model_builds = await step(
      "sql-models",
      () => import("@/utils/sqlModels/run.server").then((m) => m.processDueSqlModels(force)),
      0,
    );

    // Lakehouse maintenance rides the same pass, but hourly: compaction is
    // cheap on an idle catalog and pointless every minute. Any replica may run
    // it — the steps are idempotent and DuckLake serialises them through the
    // catalog — and a failure here never touches the rest of the sweep.
    if (force || new Date().getMinutes() < 2) {
      await step(
        "lakehouse-maintenance",
        async () => {
          const { runLakehouseMaintenance } = await import("@/utils/lakehouse/core.server");
          const res = await runLakehouseMaintenance();
          if (res.ran) {
            const failed = res.steps.filter((st) => !st.ok).length;
            console.log(
              `[lakehouse] maintenance: ${res.steps.length - failed}/${res.steps.length} steps ok`,
            );
          }
        },
        undefined,
      );
    }
    await step(
      "audit-purge",
      () => import("@/utils/audit.server").then((m) => m.purgeAuditEvents(force)),
      undefined,
    );
    await step(
      "trash-purge",
      () => import("@/utils/trash.server").then((m) => m.purgeExpiredTrash(force)),
      undefined,
    );
    // Stream messages a pipeline set aside are kept 30 days.
    await step(
      "quarantine-purge",
      () =>
        import("@/utils/etl/streamFindings.server").then((m) => m.purgeExpiredEtlQuarantine(force)),
      undefined,
    );
    // Deleted accounts whose recovery window has ended are deleted for good,
    // with everything they own, and leave Admin → IAM
    // (src/utils/accountDeletion.server.ts). Every pass, not throttled: the
    // window is a promise in both directions, and a few rows past due is the
    // whole query.
    await step(
      "account-purge",
      () => import("@/utils/accountDeletion.server").then((m) => m.purgeExpiredAccounts()),
      undefined,
    );
    // Shared datasets whose shares can read personal data: the owner is asked
    // in the approvals inbox, a few times a day at most (R521).
    await step(
      "sensitive-shares",
      () =>
        import("@/utils/data/sensitiveShares.server").then((m) => m.sweepSensitiveShares(force)),
      undefined,
    );
    // Lakehouse shares whose recipients can read personal data: the share's
    // owner is asked in the approvals inbox, a few times a day at most (R554).
    await step(
      "lake-share-masking",
      () =>
        import("@/utils/lakehouse/shareMasking.server").then((m) => m.sweepLakeShareMasking(force)),
      undefined,
    );
    // Checks and pipelines that keep failing the same way: the change that
    // would fix one is suggested to its owner in the approvals inbox (R525).
    await step(
      "run-fixes",
      () => import("@/utils/runFixes.server").then((m) => m.sweepRunFixes(force)),
      undefined,
    );
    await step(
      "chat-retention",
      () =>
        import("@/utils/chatRetention.server").then(async (m) => {
          await m.purgeExpiredChats(force);
          await m.purgeExpiredEmbedTranscripts(force);
        }),
      undefined,
    );
    await step(
      "idempotency-purge",
      () => import("@/utils/swarmWebhook.server").then((m) => m.purgeIdempotencyRecords()),
      undefined,
    );
    // A process killed mid-upload leaves a staging dataset nobody can see and
    // nothing else will ever delete.
    await step(
      "upload-sweep",
      () => import("@/utils/data/ingest.server").then((m) => m.sweepAbandonedUploads()),
      undefined,
    );
    // Rebuild columnar mirrors that browser-side saves left stale, and drop
    // objects whose dataset is gone.
    await step(
      "parquet-sweep",
      () => import("@/utils/data/parquet.server").then((m) => m.sweepDatasetMirrors()),
      undefined,
    );
    // Generated documents and dataset copies stored before R441, or under a
    // key other than their owner's: put under it, a bounded number an hour.
    await step(
      "stored-files",
      () => import("@/utils/storage/storedFiles.server").then((m) => m.sweepStoredFiles(force)),
      undefined,
    );
    await step(
      "integration-health",
      () =>
        import("@/utils/integrations/health.server").then(async (m) => {
          await m.checkIntegrationHealth(force);
          // Independent of health checks: retire legacy plaintext secrets.
          await m.sweepPlaintextSecrets();
        }),
      undefined,
    );
    // Data connections get the same treatment as LLM keys: a warehouse
    // password expires on the customer's rotation policy, and without this the
    // first sign is a dashboard erroring in front of someone.
    await step(
      "connection-health",
      () =>
        import("@/utils/integrations/connectionHealth.server").then((m) =>
          m.checkConnectionHealth(force),
        ),
      undefined,
    );
    await step(
      "trace-retention",
      () => import("@/utils/observability/retention.server").then((m) => m.purgeTraces(force)),
      undefined,
    );
    await step(
      "otel-export",
      () => import("@/utils/observability/otelExport.server").then((m) => m.exportOtelTraces()),
      undefined,
    );
    await step(
      "saas-sync",
      () => import("@/utils/saas/schedule.server").then((m) => m.processDueSaasSyncs(force)),
      undefined,
    );
    // KB connector sources (Drive / Notion / SharePoint / Dropbox) on the same
    // cadence and claim discipline as SaaS data sources.
    await step(
      "kb-sync",
      () => import("@/utils/kb/schedule.server").then((m) => m.processDueKbSyncs(force)),
      undefined,
    );
    // Documents whose indexing a restarted server left half way, and ones due
    // another try (src/utils/kb/indexJobs.server.ts). Not awaited to the end:
    // a large document takes minutes, and the rest of the pass is waiting.
    await step(
      "kb-index",
      () =>
        import("@/utils/kb/indexJobs.server").then((m) => {
          void m.sweepIndexJobs().catch((e) => console.error("[kb-index] sweep failed:", e));
        }),
      undefined,
    );
    // The external vector index, kept in step with Postgres (R417). Every
    // VECTOR_INDEX_SYNC_MINUTES each knowledge base on it is counted, and one
    // out of step gets its missing vectors copied from Postgres and its stale
    // ones removed: a lost volume, or an install just switched to Qdrant,
    // fills itself without anybody pressing Re-index.
    await step(
      "vector-index",
      () => import("@/utils/vector/sync.server").then((m) => m.syncVectorIndex({ force })),
      undefined,
    );
    // Traces recorded before their model had a known price re-resolve here —
    // an alias mapping or a price refresh corrects history, not just the
    // future, so budgets stop summing real spend as $0.
    await step(
      "trace-reprice",
      () =>
        import("@/utils/observability/reprice.server").then((m) => m.repriceUnpricedTraces(force)),
      undefined,
    );
    // Workflow graphs ride the same sweep, in two halves. Due workflows
    // start; runs already in flight take a step. The second half is what makes
    // a graph move at all — a step only begins once the step before it has
    // been seen to finish, and this is where that is noticed.
    const workflow_runs = await step(
      "workflow",
      () => import("@/utils/workflows/run.server").then((m) => m.processDueWorkflows(force)),
      0,
    );
    // Workflows started by a change feed with new rows (SQL round 4).
    await step(
      "workflow-feed",
      () =>
        import("@/utils/workflows/feedTriggers.server").then((m) =>
          m.processFeedTriggeredWorkflows(force),
        ),
      0,
    );
    const workflow_steps = await step(
      "workflow",
      () => import("@/utils/workflows/run.server").then((m) => m.advanceLiveWorkflowRuns()),
      0,
    );
    const swarm_schedules = await step(
      "swarm-scheduler",
      () => import("@/utils/swarmSchedules.server").then((m) => m.processDueSwarmSchedules(force)),
      0,
    );
    const kernels_reaped = await step(
      "kernel-reap",
      () => import("@/utils/notebookRuntime/service.server").then((m) => m.reapSessions()),
      0,
    );
    // R666: MCP endpoint sessions that are over (a day unused, or opened on
    // a server container that has stopped). Nothing removed them before, but
    // a client's own DELETE.
    const mcp_sessions_reaped = await step(
      "mcp-session-reap",
      () => import("@/utils/mcpApps/sessionReap.server").then((m) => m.reapMcpEndpointSessions()),
      0,
    );
    finish();
    const result: CronPassResult = {
      ran: true,
      processed,
      prep_flows,
      quality_checks,
      catalog_crawls,
      etl_runs,
      matview_refreshes,
      sql_model_builds,
      workflow_runs,
      workflow_steps,
      analyses,
      report_deliveries,
      swarm_schedules,
      kernels_reaped,
      mcp_sessions_reaped,
      ml_evaluations,
      errors,
    };
    lastCronPass = { at: new Date().toISOString(), result };
    return result;
  } finally {
    lease.stop();
    await releaseCronLease("scheduler", { passBegan: began });
  }
}

// ── In-process scheduler (long-running node server) ──────────────────────

declare global {
  var __biSchedulerStarted: boolean | undefined;
}

export function ensureScheduler(): void {
  if (globalThis.__biSchedulerStarted) return;
  // Opt out of the in-process tick — set on an autoscaled/multi-instance web
  // tier that is driven by ONE external cron hitting /api/bi/cron instead.
  // (The lease already prevents double-firing; this just avoids every replica
  // waking up every 60s to lose a race.) Accepts 1/true/yes.
  if (/^(1|true|yes)$/i.test(process.env.DISABLE_INPROCESS_SCHEDULER ?? "")) return;
  globalThis.__biSchedulerStarted = true;
  setInterval(() => {
    // A draining process starts no new pass; another replica's tick, or this
    // one's successor, picks the work up (R463).
    void import("@/utils/drain").then(({ isDraining }) => {
      if (isDraining()) return;
      runCronPass().catch((e) => console.warn("[scheduler] pass failed:", (e as Error).message));
    });
  }, 60_000).unref?.();
}
