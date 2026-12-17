// Visual BI over a warehouse connection, for agents whose data is one.
//
// FOUND 2026-12-17 on 8080, taking README screenshots. "Orders analyst" may
// query the Lakehouse connection and no uploaded table (its SQL pick names one
// connection). Visual BI offered the analyst only uploaded datasets, so with
// that pick it had nothing to query: "[VisualBI] the agent's pick leaves no
// dataset to query", every time. The agent then answered from the warehouse
// itself and closed with "a chart could not be generated". An agent scoped to
// a warehouse could never get a chart.
//
// The analyst already plans and runs SQL against a warehouse elsewhere: the
// AI Analyst page and the dashboard generator pass its tables in dataset shape
// with an `execute` that runs on the connection. This gives Visual BI the same,
// for exactly the connections the agent's pick lets it read.
import { MAX_ENUM_VALUE_LEN, MAX_ENUM_VALUES, type ColumnDef } from "@/lib/datasetParse";
import type { DatasetMeta, QueryResult } from "@/lib/sqlEngine";
import {
  fetchWarehouseSchema,
  runWarehouseQuery,
  sharedLakePin,
  warehouseTablesAsDatasets,
} from "@/lib/warehouseClient";
import {
  WAREHOUSE_LABELS,
  type WarehouseConnectionSummary,
  type WarehouseProvider,
  type WarehouseTable,
} from "@/utils/warehouse/types";

/** A connection the analyst answers from, as Visual BI needs it. */
export type ChatBiWarehouse = {
  connection: { id: string; name: string; provider: WarehouseProvider };
  /** Its tables in the shape the analyst plans against. */
  datasets: DatasetMeta[];
  /** The SQL dialect's name, which the analyst writes for. */
  dialect: string;
  execute: (sql: string) => Promise<QueryResult>;
};

/** A table's name as a question would say it: "revenue_facts", or "analytics.revenue_facts". */
export function namesTable(question: string, qualified: string): boolean {
  const q = question.toLowerCase();
  const full = qualified.toLowerCase();
  const bare = full.includes(".") ? full.slice(full.lastIndexOf(".") + 1) : full;
  const word = (s: string) => new RegExp(`(^|[^a-z0-9_])${s.replace(/[.]/g, "\\.")}($|[^a-z0-9_])`);
  return word(full).test(q) || word(bare).test(q);
}

/**
 * The tables a question names, when it names any; otherwise every table.
 *
 * A warehouse can hold dozens of tables (the bundled lakehouse had 81), and
 * each one's columns go into the analyst's planning prompt. When the question
 * says which table it is about, the others are noise the model has to read
 * past, and the wrong table is easier to pick.
 */
export function tablesForQuestion(question: string, datasets: DatasetMeta[]): DatasetMeta[] {
  const named = datasets.filter((d) => namesTable(question, d.name));
  return named.length > 0 ? named : datasets;
}

/**
 * The connections an agent's pick allows, in the order it lists them: every
 * active one when nothing is picked. Names compare exactly first, then without
 * case, because the warehouse tools take the name a person typed.
 */
export function pickedConnections(
  all: WarehouseConnectionSummary[],
  names: string[] | null,
): WarehouseConnectionSummary[] {
  const active = all.filter((c) => c.is_active);
  if (names === null) return active;
  const out: WarehouseConnectionSummary[] = [];
  for (const n of names) {
    const hit =
      active.find((c) => c.name === n) ??
      active.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

// -- The values a text column holds ---------------------------------------
//
// FOUND 2026-12-17 on 8080, the first time the fix above ran. Asked for
// revenue by region from analytics.revenue_facts, the analyst wrote
// `WHERE status = 'completed'`, a value it guessed: the warehouse returned no
// rows, and Visual BI stood aside. An uploaded dataset's schema lists the
// values of each text column with few of them (`status (string)
// values=[...]`), which is what stops that guess; a warehouse table had only
// names and types. Now the tables a question names get the same list, read
// from a sample of their rows.

/**
 * Rows read to learn a table's text values: enough to see every category of a
 * coded column. Measured on 8080, 5.1 s for the first read of a cold lakehouse
 * and 0.6 s once it was warm, in a turn that takes 20 to 30 s.
 */
export const VALUE_SAMPLE_ROWS = 1000;
/** Tables read per question at most: the ones it names, when it names few. */
const MAX_VALUE_TABLES = 3;

/**
 * Where reading a sample costs nothing but the server's own moment, with the
 * identifier quote each one takes: the built-in lakehouse, and database
 * servers an organisation runs itself. Left out are the warehouses billed by
 * what a query scans or how long it runs (BigQuery, Snowflake, Databricks,
 * Redshift, Athena, Synapse, managed services billed per read), and those
 * whose SQL has no LIMIT (SQL Server, Oracle). Their tables are described by
 * name and type only, as before.
 */
const VALUE_SAMPLE_QUOTE: Partial<Record<WarehouseProvider, '"' | "`">> = {
  lakehouse: '"',
  postgres: '"',
  timescaledb: '"',
  greenplum: '"',
  yugabytedb: '"',
  clickhouse: '"',
  mysql: "`",
  mariadb: "`",
  starrocks: "`",
  doris: "`",
};

/** A text column, by the type its warehouse reports. */
function isTextType(type: string): boolean {
  return /CHAR|TEXT|STRING|ENUM|USER-DEFINED/i.test(type);
}

function quoteName(name: string, q: '"' | "`"): string {
  return q + name.split(q).join(q + q) + q;
}

/**
 * The query that reads a sample of a table's text columns, or null when this
 * warehouse is not read for samples or the table has no text column.
 */
export function valueSampleSql(provider: WarehouseProvider, table: WarehouseTable): string | null {
  const q = VALUE_SAMPLE_QUOTE[provider];
  if (!q) return null;
  const cols = table.columns.filter((c) => isTextType(c.type));
  if (cols.length === 0) return null;
  return (
    `SELECT ${cols.map((c) => quoteName(c.name, q)).join(", ")} ` +
    `FROM ${quoteName(table.schema, q)}.${quoteName(table.name, q)} LIMIT ${VALUE_SAMPLE_ROWS}`
  );
}

/**
 * A dataset's columns with the values a sample shows, by the rules an upload
 * uses: a text column lists its values when it has at most twelve, none longer
 * than forty characters, and says when it has blanks.
 */
export function withSampleValues(
  columns: ColumnDef[],
  rows: Record<string, unknown>[],
  sampled: Set<string>,
): ColumnDef[] {
  return columns.map((c) => {
    if (c.type !== "string" || !sampled.has(c.name)) return c;
    const isBlank = (v: unknown) => v === null || v === undefined || v === "";
    const blank = rows.some((r) => isBlank(r[c.name])) ? { hasBlanks: true as const } : {};
    const distinct = new Set<string>();
    for (const r of rows) {
      const v = r[c.name];
      if (isBlank(v)) continue;
      const str = String(v);
      if (str.length > MAX_ENUM_VALUE_LEN) return { ...c, ...blank };
      distinct.add(str);
      if (distinct.size > MAX_ENUM_VALUES) return { ...c, ...blank };
    }
    if (distinct.size === 0) return { ...c, ...blank };
    return { ...c, values: [...distinct].sort(), ...blank };
  });
}

/**
 * Run SQL on a connection through the governed query endpoint. On the
 * lakehouse every query of one answer reads one moment of the lake, the
 * sample of values included, as the AI Analyst's steps do (R581).
 */
export function warehouseExecutor(
  connectionId: string,
  provider: WarehouseProvider,
  token: () => Promise<string>,
): (sql: string) => Promise<QueryResult> {
  const moment = provider === "lakehouse" ? sharedLakePin() : null;
  return async (sql: string) => {
    const t = await token();
    const r = moment
      ? await moment.run((lake) => runWarehouseQuery(t, connectionId, sql, lake))
      : await runWarehouseQuery(t, connectionId, sql);
    // A warehouse stops at its limit without saying how many rows there were.
    return { ...r, total_known: !r.capped };
  };
}

/**
 * The connection Visual BI answers a question from, with its tables loaded:
 * the first picked connection whose tables the question names, else the first
 * picked connection that has any tables. Null when the pick allows none, or
 * none can be read. Never throws: Visual BI falls through to the agent.
 */
export async function resolveChatBiWarehouse(args: {
  question: string;
  connections: WarehouseConnectionSummary[];
  /** The agent's connection pick: null for every connection. */
  connectionNames: string[] | null;
  token: () => Promise<string>;
  userId: string | null;
}): Promise<ChatBiWarehouse | null> {
  const candidates = pickedConnections(args.connections, args.connectionNames);
  let fallback: ChatBiWarehouse | null = null;
  for (const c of candidates) {
    let tables: WarehouseTable[];
    try {
      tables = await fetchWarehouseSchema(await args.token(), c.id);
    } catch {
      continue;
    }
    if (tables.length === 0) continue;
    const all = warehouseTablesAsDatasets(c.id, tables, args.userId);
    const scoped = tablesForQuestion(args.question, all);
    const found: ChatBiWarehouse = {
      connection: { id: c.id, name: c.name, provider: c.provider },
      datasets: scoped,
      dialect: WAREHOUSE_LABELS[c.provider] ?? c.provider,
      execute: warehouseExecutor(c.id, c.provider, args.token),
    };
    if (scoped.length < all.length) {
      if (scoped.length <= MAX_VALUE_TABLES) {
        found.datasets = await withTableValues(found, tables);
      }
      return found;
    }
    fallback ??= found;
  }
  return fallback;
}

/**
 * The named tables with their text values read from a sample, where this
 * warehouse is read for samples. A table whose sample cannot be read keeps
 * names and types only: values help the analyst, and are never a reason to
 * give up on the question.
 */
async function withTableValues(
  wh: ChatBiWarehouse,
  tables: WarehouseTable[],
): Promise<DatasetMeta[]> {
  return Promise.all(
    wh.datasets.map(async (d) => {
      const table = tables.find((t) => `${t.schema}.${t.name}` === d.name);
      const sql = table ? valueSampleSql(wh.connection.provider, table) : null;
      if (!table || !sql) return d;
      try {
        const sample = await wh.execute(sql);
        const sampled = new Set(table.columns.filter((c) => isTextType(c.type)).map((c) => c.name));
        return { ...d, columns: withSampleValues(d.columns, sample.rows, sampled) };
      } catch {
        return d;
      }
    }),
  );
}
