// What the workbench's result header and its CSV / Excel buttons may claim
// (R599).
//
// FOUND IN R599: the buttons wrote `result.rows`, which is what the grid
// shows: 50 rows for the local engine, whose header said "50 rows ·
// truncated from 1,234". The file was named query-result.csv, held 50 rows
// and said nothing, so a download of a 1,234-row answer looked complete. And
// a warehouse result cut at its row limit read "1000 rows · truncated from
// 1000": the warehouse reports that it stopped, never how many rows there
// were, so the second number was the first one again, presented as a total.
//
// Now a local export runs the same SQL again without the display cap (it is
// free: the rows are in the browser), up to a ceiling that is named when it
// bites. A warehouse result is not run again, since every run of a warehouse
// query is billed; its file holds the rows that came back, and the file name
// and the message say they are the first ones.

import type { QueryResult } from "@/lib/sqlEngine";

/** The most rows one local export writes. Excel's own limit is 1,048,576. */
export const WORKBENCH_EXPORT_MAX_ROWS = 100_000;

/** The header over the results: how many rows, and of how many when that is known. */
export function resultCountLabel(r: QueryResult): string {
  const n = r.row_count.toLocaleString();
  if (!r.capped) return `${n} ${r.row_count === 1 ? "row" : "rows"}`;
  if (r.total_known === false) return `first ${n} rows · more not fetched`;
  return `first ${n} of ${r.total_matched.toLocaleString()} rows`;
}

export type ExportRows = {
  columns: string[];
  rows: Record<string, unknown>[];
  /** True when the file holds fewer rows than the query returned. */
  partial: boolean;
  /** How many rows the query returned, or null when nobody counted them. */
  total: number | null;
};

type RunAll = (
  sql: string,
  maxRows: number,
) => Promise<{
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  capped: boolean;
}>;

/**
 * The rows a download writes, for the query that produced `result` (not the
 * editor's current text, which may have changed since).
 */
export async function workbenchExportRows(
  result: QueryResult,
  ran: { sql: string; local: boolean },
  runAll: RunAll,
): Promise<ExportRows> {
  if (!result.capped) {
    return { columns: result.columns, rows: result.rows, partial: false, total: result.row_count };
  }
  if (ran.local) {
    const all = await runAll(ran.sql, WORKBENCH_EXPORT_MAX_ROWS);
    return { columns: all.columns, rows: all.rows, partial: all.capped, total: all.total };
  }
  return {
    columns: result.columns,
    rows: result.rows,
    partial: true,
    total: result.total_known === false ? null : result.total_matched,
  };
}

/** The file name: a partial download says so in its name, where it travels with the file. */
export function exportFileName(e: ExportRows): string {
  return e.partial ? `query-result-first-${e.rows.length}-rows` : "query-result";
}

/** What the page says once the file is written. */
export function exportMessage(e: ExportRows): { kind: "success" | "warning"; text: string } {
  const n = e.rows.length.toLocaleString();
  if (!e.partial) {
    return { kind: "success", text: `Downloaded ${n} ${e.rows.length === 1 ? "row" : "rows"}` };
  }
  if (e.total === null) {
    return {
      kind: "warning",
      text: `Downloaded the first ${n} rows: the warehouse stopped there, and the query has more. Narrow it with a WHERE or an aggregate to download all of it.`,
    };
  }
  return {
    kind: "warning",
    text: `Downloaded the first ${n} of ${e.total.toLocaleString()} rows, the most one download holds. Narrow the query to download the rest.`,
  };
}
