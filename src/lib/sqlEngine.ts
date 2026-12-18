// In-browser SQL engine, backed by DuckDB compiled to WebAssembly.
//
// Responsibilities:
//   - Parse uploaded CSV → JSON rows + inferred schema (PapaParse)
//   - Materialise those tables in a per-tab DuckDB-Wasm database
//   - Run only SELECT/WITH queries (read-only enforcement)
//   - Cap result row count at 50 for the playground
//   - Hydrate the engine from the user's persisted Supabase rows
//
// IT USED TO BE ALASQL, AND THE ENGINES DISAGREED. Local datasets execute in
// two places — here, and on the server for scheduled refreshes, prep flows,
// the semantic runner and the agents' sql_query tool. AlaSQL answered 56 of
// the 61 NL-to-SQL reference queries against DuckDB's 61, and three of the
// failures were SILENT: "share of total" dropped its computed column and a
// running total returned 0 for every row, so a cumulative chart rendered as a
// flat line with no error anywhere. `evals/nl2sql/engine-gap.ts` measures it.
//
// EVERY QUERY FUNCTION HERE IS ASYNC as a result. WebAssembly instantiation
// and the worker boundary cannot be made synchronous, and pretending otherwise
// (a busy-wait, a cached snapshot) would trade a correctness bug for a
// concurrency one.

import Papa from "papaparse";
import { supabase } from "@/integrations/supabase/client";
import {
  datasetWindow,
  savesGoThroughServer,
  sharedDatasetRows,
  writeRowsThroughServer,
} from "@/lib/datasetRowReads";
import type { Json } from "@/integrations/supabase/types";
import { sessionUser } from "@/lib/sessionUser";
import { selectAllWindows } from "@/lib/pagedSelect";
// Type inference and coercion are shared with the streaming server upload —
// two implementations would eventually disagree about what a date is.
import { safeTableName, STAGING_PREFIX, typedDataset, type ColumnDef } from "@/lib/datasetParse";
import { holdQueriesUntil } from "@/lib/queryGate";
import {
  isSharedWith,
  mergeSharedDatasets,
  readSharedDatasets,
  sharedColumns,
} from "@/lib/sharedDatasetList";
import { checkLocalReadOnlySql } from "@/lib/sqlSafety";
import { planTotalMs } from "@/lib/lakehouseProfile";
import { datasetsNamedIn } from "@/lib/namedDatasets";
import {
  dropBrowserTable,
  explainBrowserSql,
  isBrowserTableRegistered,
  prewarmBrowserEngine,
  registerBrowserTables,
  runBrowserSql,
} from "@/lib/browserDuckdb";

export const PLAYGROUND_ROW_CAP = 50;

export type { ColumnDef };

export type DatasetMeta = {
  id: string; // user_data_tables.id
  name: string; // SQL table name
  source_filename: string | null;
  is_sample: boolean;
  // Owner id — null on samples; differs from the viewer's id on tables an
  // administrator shared with them (read-only via IAM grants).
  user_id: string | null;
  columns: ColumnDef[];
  /**
   * How many rows it has, once they are loaded in this tab; null before
   * (R566). A page that only lists datasets has not read their rows.
   */
  row_count: number | null;
  /**
   * When this dataset's rows were last written.
   *
   * Carried so the catalog can say when the data arrived instead of inventing
   * a timestamp. The drawer used to render `new Date()` for every local table
   * and print "Crawled less than a minute ago" over datasets weeks old.
   */
  data_loaded_at: string | null;
  /** Parquet size when the dataset has been synced; null when unknown. */
  parquet_bytes: number | null;
};

export type QueryResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  row_count: number;
  total_matched: number; // before cap
  capped: boolean;
  /**
   * False when the source stopped at its row limit without saying how many
   * rows there were (a warehouse): total_matched is then only what came back,
   * not a total (R599). Left out, the total is known.
   */
  total_known?: boolean;
  duration_ms: number;
};

// THE ~120 LINES THAT USED TO LIVE HERE ARE GONE ON PURPOSE.
//
// They hand-implemented strftime, date, date_trunc, year, month, day and
// split_part in JavaScript, because AlaSQL has none of them and a model
// writing SQL reaches for them constantly. DuckDB ships all of them natively,
// so the shims are not merely unnecessary — keeping them would be a second
// definition competing with the engine's own.
//
// One of them was actively wrong in a way nobody could have noticed: the shim
// took strftime(format, value) while DuckDB (and Postgres, and SQLite) take
// strftime(value, format). SQL written against the shim ran here and failed on
// the server. That argument order now comes from the engine, once.

export { safeTableName };

export type ParsedCsv = {
  rows: Record<string, unknown>[];
  columns: ColumnDef[];
};

// Parse a CSV string OR File using PapaParse with header inference.
export function parseCsv(input: string | File): Promise<ParsedCsv> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, unknown>>(input as string, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false, // we coerce ourselves so date strings stay strings
      complete: (res) => resolve(typedDataset(res.data)),
      error: (err: Error) => reject(err),
    });
  });
}

/**
 * Materialise (or replace) a table in the browser database.
 *
 * DuckDB is typed, so this needs the COLUMNS as well as the rows — AlaSQL
 * accepted a bare array of objects and inferred nothing. Every caller already
 * had the inferred schema to hand.
 */
async function registerTable(
  name: string,
  rows: Record<string, unknown>[],
  columns: ColumnDef[],
): Promise<void> {
  // A shared dataset arrives column-masked, so the schema is narrowed to what
  // actually came back rather than what the catalog claims. Creating a column
  // the rows do not have would resurrect a masked column as all-NULL, which
  // reads as "no data" rather than "not permitted".
  const present = rows.length > 0 ? columns.filter((c) => Object.hasOwn(rows[0], c.name)) : columns;
  await registerBrowserTables([{ name, columns: present, rows }]);
}

export function isTableRegistered(name: string): boolean {
  return isBrowserTableRegistered(name);
}

/**
 * A dataset's rows come into this tab when a query names it (R566).
 *
 * MEASURED on the 8080 stack: opening the AI Analyst page, with nothing asked
 * yet, read every row of all 50 datasets the account can see into the
 * browser: 36,894 rows, 13 MB of row JSON, in 104 requests, the slowest 2.8 s.
 * The Data Catalog, the workbench, a dashboard and the report designer did the
 * same each time they opened. They show the LIST: names and columns. A query
 * needs the rows of the tables it names, and no others.
 *
 * So pages call listDatasets(), and runQuery and runQueryUnlimited load the
 * datasets their SQL names before they run. hydrateFromSupabase() still loads
 * every one, for a caller that wants them all.
 *
 * FRESHNESS. Each listDatasets() starts a new generation, and a dataset loaded
 * in an earlier one is read again the first time a query needs it after that.
 * Pages list when they open, so the rows a page queries are read no earlier
 * than it opened: as fresh as loading everything on open was. Not
 * `data_loaded_at`: no trigger sets it, and one server writer that forgot it
 * would leave old rows here for as long as the tab stayed open.
 *
 * ONE LOAD OF A TABLE AT A TIME. Each materialise() is DROP TABLE IF EXISTS
 * then CREATE TABLE, and two over one name collide (see hydrationInFlight).
 * A load of a table waits for the one before it, and does nothing more when
 * that one loaded it in this generation.
 */
type ListedDataset = {
  id: string;
  name: string;
  source_filename: string | null;
  columns: unknown;
  is_sample: boolean;
  user_id: string | null;
  data_loaded_at: string | null;
  parquet_bytes: number | null;
  rows_sealed?: boolean;
  columnsMasked?: true;
};

let generation = 0;
/** The last list read, by lower-cased name. Null until something lists. */
let listed: Map<string, ListedDataset> | null = null;
/** Who that list was read for: a dataset is shared with them or not. */
let listedFor: string | null = null;
const loaded = new Map<string, { generation: number; meta: DatasetMeta }>();
const loading = new Map<string, Promise<DatasetMeta>>();
const keyOf = (name: string) => name.toLowerCase();

async function readDatasetList(): Promise<ListedDataset[]> {
  const [{ data: direct, error }, shares] = await Promise.all([
    supabase
      .from("user_data_tables")
      // Every column, not a list: `rows_sealed` arrives with a migration, and naming
      // it here would fail this read, and every page on it, until that has run.
      .select("*")
      // An upload in flight owns a staging dataset until it is promoted; showing
      // it would put a half-written table in the picker.
      .not("name", "like", `${STAGING_PREFIX}%`)
      .order("created_at", { ascending: false }),
    // Shares, each with its columns through the grants' mask (R491). The direct
    // read above no longer returns a share with a mask, and before migration
    // 20261115000000 it returned every share with the OWNER's column list.
    readSharedDatasets(supabase),
  ]);
  // MEASURED by driving the workbench with every user_data_tables read
  // rejected: this returned [], the caller took [] for an empty account, the
  // sidebar replaced thirty real tables with "No tables yet", and the mount
  // path went on to seed the samples. A failed list is not an empty list.
  if (error) throw new Error(`could not list datasets: ${error.message}`);
  if (!direct) throw new Error("dataset list returned no rows array");
  // `columnsMasked` marks a row whose columns the database put through the
  // mask. A share without it came from the direct read of a database that
  // predates shared_datasets(), and its columns are the owner's.
  return mergeSharedDatasets(
    direct,
    shares
      ?.filter((s) => !s.name.startsWith(STAGING_PREFIX))
      .map((s) => ({ ...s, columnsMasked: true as const })) ?? null,
  ).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * A listed dataset as the pages show it. A list starts a new generation, so
 * none of its rows are loaded yet and the count is unknown.
 */
function listedMeta(t: ListedDataset): DatasetMeta {
  const cols = (Array.isArray(t.columns) ? t.columns : []) as ColumnDef[];
  return {
    id: t.id,
    name: t.name,
    source_filename: t.source_filename,
    is_sample: t.is_sample,
    user_id: t.user_id,
    // A share's columns are the ones its mask leaves, as the database listed
    // them. Without that (a database from before 20261115000000) none can be
    // named until its rows show which came back.
    columns: isSharedWith(t, listedFor) ? sharedColumns(cols, [], t.columnsMasked === true) : cols,
    row_count: null,
    data_loaded_at: t.data_loaded_at,
    parquet_bytes: t.parquet_bytes,
  };
}

/**
 * Every dataset this user can query, without their rows.
 *
 * What a page calls when it opens. A query that names one of them loads it.
 */
export async function listDatasets(): Promise<DatasetMeta[]> {
  // The engine starts as the page opens, so a first query does not wait for
  // its download (the docs promise this). It is one file the browser caches;
  // the rows were the cost, and they wait for a query.
  prewarmBrowserEngine();
  const tables = await readDatasetList();
  // Who we are decides HOW rows are read: own/sample tables come straight
  // from user_data_rows, while a dataset SHARED with us goes through the
  // shared_dataset_rows() function so the grant's row filter and column mask
  // are applied inside Postgres. RLS no longer serves those rows directly —
  // a mask enforced only in the browser would be no mask at all.
  // From the session (R298): asked of the auth server, a failed request made
  // this null, and a dataset shared with the caller was read as their own -
  // which RLS no longer serves - so it registered empty without a word.
  listedFor = (await sessionUser())?.id ?? null;
  generation += 1;
  listed = new Map(tables.map((t) => [keyOf(t.name), t]));
  return tables.map(listedMeta);
}

// Row pages in parallel within a table.
const PAGE = 1000;
const PARALLEL_PAGES = 5;

async function loadShared(tableId: string): Promise<Record<string, unknown>[]> {
  const { data, error: rpcErr } = await supabase.rpc("shared_dataset_rows", {
    _table_id: tableId,
  });
  // A failed read is not an empty dataset. Returning [] here registered the
  // table with no rows, so a query against it answered "no results" — which
  // is also exactly what an empty dataset answers, and nothing on screen
  // separated the two.
  if (rpcErr) throw new Error(`could not read shared dataset: ${rpcErr.message}`);
  if (!Array.isArray(data)) throw new Error("shared dataset returned no row array");
  return data as Record<string, unknown>[];
}

async function loadOne(t: ListedDataset, viewer: string | null): Promise<DatasetMeta> {
  const cols = (Array.isArray(t.columns) ? t.columns : []) as ColumnDef[];
  const shared = isSharedWith(t, viewer);
  // Rows of a user under a customer key come through the server, which holds
  // the key (R452). The browser holds none, so it cannot read them itself.
  const throughServer = t.rows_sealed === true;
  if (shared) {
    const rows = throughServer ? await sharedDatasetRows(t.id) : await loadShared(t.id);
    const visible = sharedColumns(cols, rows, t.columnsMasked === true);
    if (visible.length === 0) {
      // DuckDB has no table without a column, and nothing here may be
      // named. A query against it says the table does not exist.
      await dropBrowserTable(t.name);
    } else {
      await registerTable(t.name, rows, visible);
    }
    return {
      id: t.id,
      name: t.name,
      source_filename: t.source_filename,
      is_sample: t.is_sample,
      user_id: t.user_id,
      columns: visible,
      row_count: rows.length,
      data_loaded_at: t.data_loaded_at,
      parquet_bytes: t.parquet_bytes,
    };
  }
  // Windows in parallel, sized to what the server gives, checked at the end.
  // The loop this replaces is described in selectAllWindows' header; the
  // short version is that it read the rows a SQL query answers from, and a
  // single failed request out of five registered the table anyway.
  const allRows = await selectAllWindows<Record<string, unknown>>({
    label: t.name,
    concurrency: PARALLEL_PAGES,
    pageSize: PAGE,
    count: async () => {
      const { count, error } = await supabase
        .from("user_data_rows")
        .select("id", { count: "exact", head: true })
        .eq("table_id", t.id);
      if (error) throw new Error(`could not count rows of "${t.name}": ${error.message}`);
      return count ?? 0;
    },
    fetchWindow: async (from, size) => {
      if (throughServer) return datasetWindow(t.id, from, size);
      const { data, error } = await supabase
        .from("user_data_rows")
        .select("row")
        .eq("table_id", t.id)
        // Concurrent offset windows are a partition of nothing without a
        // unique order: two of them can return the same row and miss another.
        .order("id", { ascending: true })
        .range(from, from + size - 1);
      if (error) throw new Error(`could not read "${t.name}": ${error.message}`);
      return (data ?? []).map((c) => c.row as Record<string, unknown>);
    },
  });
  await registerTable(t.name, allRows, cols);
  return {
    id: t.id,
    name: t.name,
    source_filename: t.source_filename,
    is_sample: t.is_sample,
    user_id: t.user_id,
    columns: cols,
    row_count: allRows.length,
    data_loaded_at: t.data_loaded_at,
    parquet_bytes: t.parquet_bytes,
  };
}

/** Load one listed dataset, unless this generation has it already. */
function loadListed(key: string): Promise<DatasetMeta> {
  const gen = generation;
  const before = loading.get(key);
  const load = (async () => {
    if (before) await before.catch(() => undefined);
    const now = loaded.get(key);
    if (now && now.generation >= gen) return now.meta;
    const t = listed?.get(key);
    if (!t) throw new Error(`"${key}" is not among your datasets`);
    // Asked for here too, so the ~8 MB engine download overlaps the row reads
    // of a load that no page's list started.
    prewarmBrowserEngine();
    const meta = await loadOne(t, listedFor);
    loaded.set(key, { generation: gen, meta });
    return meta;
  })();
  loading.set(key, load);
  // The row reads, before the table exists, hold queries too (R210).
  holdQueriesUntil(load);
  const settle = () => {
    if (loading.get(key) === load) loading.delete(key);
  };
  load.then(settle, settle);
  return load;
}

/**
 * Load these datasets' rows into the tab, by name, and say what they hold.
 *
 * Names this user has no dataset by are left out. Lists first when nothing
 * has been listed yet.
 */
export async function loadDatasets(names: Iterable<string>): Promise<DatasetMeta[]> {
  if (!listed) await listDatasets();
  const keys = [...new Set([...names].map(keyOf))].filter((k) => listed?.has(k));
  return Promise.all(keys.map(loadListed));
}

/**
 * Load the datasets a statement names, before it runs.
 *
 * A list that cannot be read leaves the query to run on what is here: a
 * table that is missing then says so in DuckDB's words. A dataset that
 * cannot be read says why.
 */
async function loadNamedIn(sql: string): Promise<void> {
  if (!listed) {
    try {
      await listDatasets();
    } catch {
      return;
    }
  }
  const named = datasetsNamedIn(sql, listed?.keys() ?? []);
  if (named.length > 0) await loadDatasets(named);
}

/**
 * The hydration currently in flight, shared by every concurrent caller.
 *
 * DuckDB-Wasm's database lives for the whole TAB, and several surfaces
 * hydrate independently — the catalog, the workbench, Visual BI in chat — so
 * two of them mounting together ran two hydrations over one database. Each
 * materialise() is `DROP TABLE IF EXISTS` then `CREATE TABLE`, which is
 * idempotent alone but not against a second copy of itself: A's CREATE lands
 * between B's DROP and CREATE and DuckDB answers
 *   Catalog Error: Table with name "f1_world_champions" already exists!
 * That aborts the losing hydration midway, so tables after the collision are
 * never created — the catalog's own error was `saas_sales does not exist`
 * moments later. The Workbench looked fine because it had hydrated first and
 * won; the agent looked fine because it queries server-side.
 *
 * AlaSQL had no persistent per-tab database, so this could not happen before
 * 92686b1. Sharing the promise makes a concurrent call wait for the first
 * rather than fight it. Since R566 each table's load is also one at a time.
 */
let hydrationInFlight: Promise<DatasetMeta[]> | null = null;

// List the user's datasets and load every row of every one into the browser
// DuckDB. Safe to call from several surfaces at once — concurrent callers
// share one hydration. A page that only shows the list calls listDatasets().
export async function hydrateFromSupabase(): Promise<DatasetMeta[]> {
  if (hydrationInFlight) return hydrationInFlight;
  hydrationInFlight = hydrateFromSupabaseUncoordinated().finally(() => {
    hydrationInFlight = null;
  });
  // The whole hydration, the row fetches before any table exists included,
  // holds queries: one run meanwhile waits rather than finding no table (R210).
  holdQueriesUntil(hydrationInFlight);
  return hydrationInFlight;
}

async function hydrateFromSupabaseUncoordinated(): Promise<DatasetMeta[]> {
  // The list starts the engine download before any rows are asked for.
  const all = await listDatasets();
  await loadDatasets(all.map((d) => d.name));
  // In the list's order, each with what was loaded for it. Two datasets of
  // one name share one table, and only one of them is in it.
  return all.map(listedMetaById);
}

function listedMetaById(d: DatasetMeta): DatasetMeta {
  const done = loaded.get(keyOf(d.name));
  return done && done.meta.id === d.id ? done.meta : d;
}

// Persist a parsed dataset to Supabase AND register it in the engine.
// Always inserts as a PRIVATE user-owned table (is_sample = false). Public
// sample datasets are seeded on the server (sampleDatasets.server.ts)
// (see src/lib/sampleData.ts) and are read-only from the client.
/**
 * Ask the server to record the dataset's current contents as a restorable
 * version. Never throws — the caller is mid-save and a missing version is a
 * smaller problem than a failed upload.
 */
async function snapshotBeforeOverwrite(
  tableId: string,
  reason: "upload" | "prep_run" | "overwrite",
  sourceFilename: string | null,
): Promise<void> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    const { snapshotDatasetFn } = await import("@/utils/dataQuality.functions");
    await snapshotDatasetFn({
      data: {
        accessToken: session.access_token,
        tableId,
        reason,
        note: sourceFilename ? `Replaced by ${sourceFilename}` : undefined,
      },
    });
  } catch (e) {
    console.warn("[versions] pre-overwrite snapshot failed:", (e as Error).message);
  }
}

export async function saveDataset(args: {
  userId: string;
  tableName: string;
  sourceFilename: string | null;
  rows: Record<string, unknown>[];
  columns: ColumnDef[];
  /** What is doing the overwrite, recorded on the version. */
  versionReason?: "upload" | "prep_run" | "overwrite";
}): Promise<DatasetMeta & { row_count: number }> {
  const safeName = safeTableName(args.tableName);

  // Upsert by (user_id, name) for THIS user only — never touches shared samples.
  // An unreadable answer is not "no such dataset": treating it as one would
  // create a second dataset of the same name beside the first.
  const { data: existing, error: lookupErr } = await supabase
    .from("user_data_tables")
    .select("id")
    .eq("name", safeName)
    .eq("user_id", args.userId)
    .maybeSingle();
  if (lookupErr) {
    throw new Error(`Could not check whether "${safeName}" already exists: ${lookupErr.message}`);
  }

  let tableId: string;
  if (existing) {
    tableId = existing.id;
    // Overwriting an existing dataset destroys its previous contents, so ask
    // the server to snapshot them first — a re-upload of the wrong file is
    // otherwise unrecoverable. Best-effort by design: a versioning problem
    // must not block the save the user asked for.
    await snapshotBeforeOverwrite(tableId, args.versionReason ?? "overwrite", args.sourceFilename);
    // FOUND IN R106 — R87's bug, in the browser's copy of the same write. A
    // replace is a delete and an insert, and this delete's error was dropped:
    // the old rows stayed, the new ones were appended below them, and the
    // dataset came out doubled under a success toast. The insert must not run
    // unless the delete did.
    const { error: clearErr } = await supabase
      .from("user_data_rows")
      .delete()
      .eq("table_id", tableId);
    if (clearErr) {
      throw new Error(
        `The previous rows of "${safeName}" could not be cleared: ${clearErr.message}. Nothing was written, so it still holds the rows it had.`,
      );
    }
    const { error: metaErr } = await supabase
      .from("user_data_tables")
      .update({
        source_filename: args.sourceFilename,
        columns: args.columns,
        // Explicit: `updated_at` is trigger-stamped on any metadata edit, so
        // freshness checks need a timestamp that only moves when rows do.
        data_loaded_at: new Date().toISOString(),
      })
      .eq("id", tableId);
    if (metaErr) {
      throw new Error(`"${safeName}" could not be updated: ${metaErr.message}`);
    }
  } else {
    const { data: created, error } = await supabase
      .from("user_data_tables")
      .insert({
        user_id: args.userId,
        name: safeName,
        source_filename: args.sourceFilename,
        columns: args.columns,
        is_sample: false,
      })
      .select("id")
      .single();
    if (error || !created) throw new Error(error?.message || "Failed to create dataset");
    tableId = created.id;
  }

  // Insert rows in batches of 500 to stay under request size limits.
  const BATCH = 500;
  // The rows of a user under a customer key go through the server, which holds
  // the key (R452). Everyone else's are written here, as they always were.
  const throughServer = await savesGoThroughServer();
  for (let i = 0; i < args.rows.length; i += BATCH) {
    if (throughServer) {
      await writeRowsThroughServer(tableId, args.rows.slice(i, i + BATCH));
      continue;
    }
    const slice = args.rows.slice(i, i + BATCH).map((row) => ({
      table_id: tableId,
      // Parsed cells: text, numbers, booleans and nulls, JSON as they are.
      row: row as Json,
    }));
    const { error } = await supabase.from("user_data_rows").insert(slice);
    if (error) throw new Error(error.message);
  }

  await registerTable(safeName, args.rows, args.columns);

  const meta = {
    id: tableId,
    // The rows were written immediately above, so "now" is the truth here —
    // unlike the catalog, which was stamping now onto data it had only read.
    data_loaded_at: new Date().toISOString(),
    parquet_bytes: null,
    name: safeName,
    source_filename: args.sourceFilename,
    is_sample: false,
    user_id: args.userId,
    columns: args.columns,
    row_count: args.rows.length,
  };
  // The tab holds these rows already: a query that names it now runs on them
  // rather than reading them back (R566).
  listed?.set(keyOf(safeName), { ...meta, columns: args.columns });
  loaded.set(keyOf(safeName), { generation, meta });
  return meta;
}

/**
 * Delete a dataset, and say so only when it is gone.
 *
 * FOUND IN R106. The delete's answer was not read: a failed delete dropped the
 * table from the page's engine anyway, and both callers then toasted
 * `Deleted "<name>"` over a dataset the refreshed list still showed. A delete
 * that row-level security filters out is not an error either, just nothing
 * removed, so the deleted row is asked for back and counted.
 */
export async function deleteDataset(tableId: string, tableName: string): Promise<void> {
  const { data: gone, error } = await supabase
    .from("user_data_tables")
    .delete()
    .eq("id", tableId)
    .select("id");
  if (error) throw new Error(`"${tableName}" was not deleted: ${error.message}`);
  if (!gone?.length) {
    throw new Error(
      `"${tableName}" was not deleted: it is not yours to delete, or it was already gone. Reload to see the current list.`,
    );
  }
  listed?.delete(keyOf(tableName));
  loaded.delete(keyOf(tableName));
  await dropBrowserTable(tableName);
}

/** Refuse anything but one read, with the shared guard's reason (sqlSafety.ts). */
function assertReadForBrowser(sql: string): void {
  const verdict = checkLocalReadOnlySql(sql);
  // The guard's reason names what it found: a FROM-first query is a read, and
  // a keyword used as a name gets the hint to double-quote it. This used to
  // be a fixed sentence that named neither (found in the UI test, 2026-12-13).
  if (!verdict.ok) throw new Error(verdict.reason);
}

/**
 * Run a statement for the workbench, capped at PLAYGROUND_ROW_CAP.
 *
 * ASYNC because DuckDB-Wasm lives behind a worker. The read-only check is kept
 * here as well as inside the engine so the refusal comes before any table is
 * loaded; the engine's guard is the one that actually protects anything, and
 * both call the same check.
 */
export async function runQuery(sql: string): Promise<QueryResult> {
  assertReadForBrowser(sql);
  await loadNamedIn(sql);
  const t0 = performance.now();
  const result = await runBrowserSql(sql);
  const t1 = performance.now();
  const total = result.rows.length;
  const capped = total > PLAYGROUND_ROW_CAP;
  const limited = capped ? result.rows.slice(0, PLAYGROUND_ROW_CAP) : result.rows;
  return {
    // Taken from the RESULT SCHEMA rather than from the first row's keys.
    // DuckDB reports columns even when no rows come back, so an empty result
    // now keeps its headers instead of rendering as a blank table.
    columns: result.columns,
    rows: limited,
    row_count: limited.length,
    total_matched: total,
    capped,
    duration_ms: Math.round(t1 - t0),
  };
}

/**
 * The measured plan of a statement the workbench ran in the browser (Query
 * history's Plan tab): the datasets it names are loaded as for a run, and
 * it runs once more under EXPLAIN ANALYZE.
 */
export async function explainQuery(
  sql: string,
): Promise<{ plan: string; latency_ms: number | null; result_rows: number | null }> {
  assertReadForBrowser(sql);
  await loadNamedIn(sql);
  const plan = await explainBrowserSql(sql);
  // How many rows it returns, so a faster version that returns a different
  // number is caught (found on 8080: lower(region) = 'emea' rewritten as
  // region = 'EMEA'). The statement on its own lines: a trailing -- comment
  // would otherwise swallow the closing bracket.
  let rows: number | null = null;
  try {
    const clean = checkLocalReadOnlySql(sql);
    if (clean.ok) {
      const counted = await runBrowserSql(`SELECT count(*) AS n FROM (\n${clean.sql}\n) AS q`);
      const n = Number(counted.rows[0]?.n);
      rows = Number.isFinite(n) ? n : null;
    }
  } catch {
    // The plan alone is still worth showing.
  }
  return { plan, latency_ms: planTotalMs(plan), result_rows: rows };
}

// Read-only execution WITHOUT the playground row cap — used by the data-prep
// builder to materialise a full result before saving it as a dataset. The
// caller supplies its own cap to guard against runaway joins.
export async function runQueryUnlimited(
  sql: string,
  maxRows: number,
): Promise<{
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  capped: boolean;
}> {
  assertReadForBrowser(sql);
  await loadNamedIn(sql);
  const result = await runBrowserSql(sql);
  const capped = result.rows.length > maxRows;
  const rows = capped ? result.rows.slice(0, maxRows) : result.rows;
  return { columns: result.columns, rows, total: result.rows.length, capped };
}

// resultToCsv used to live here — "convert a query result to CSV text for the
// Export button". The Export button uses downloadCsv in lib/exportData; this
// had no callers left anywhere in src/ or tests/, and it carried the same
// three faults as the other orphaned copy: it did not escape the HEADER row,
// its test was /[",\n]/ so a bare carriage return broke the row structure, and
// it had no guard against spreadsheet formula injection.
//
// Deleted rather than fixed. A dead helper that looks like a ready-made
// utility is worse than no helper: the next person needing a CSV export finds
// it and inherits every fault, which is precisely how the dashboard route
// ended up with its own broken copy. Use downloadCsv.
