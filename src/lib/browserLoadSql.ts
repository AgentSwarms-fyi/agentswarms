// The SQL that loads one dataset into the browser's DuckDB.
//
// Pure, and apart from lib/browserDuckdb, which reaches the WebAssembly build
// through bundler URLs: here a test can run the very statements the browser
// runs, on the same engine, beside the server's load of the same rows (R588).

import { cellNumber, isWholeNumberColumn } from "@/lib/duckdbValues";
import type { ColumnDef } from "@/lib/datasetParse";

export type BrowserLoadTable = {
  name: string;
  columns: ColumnDef[];
  rows: Record<string, unknown>[];
};

/** Rows per INSERT, so no one statement grows without bound. */
const BATCH = 500;

/** DuckDB column type for one of our inferred dataset types. */
function duckType(type: ColumnDef["type"], whole: boolean): string {
  // Mirrors the server's mapping in utils/data/duckdb.server: dates are held
  // as text because the values arrive as strings of varying formats, and a
  // failed CAST would drop the row rather than the value. A numeric column of
  // whole numbers only is BIGINT, by the server's rule (R588).
  if (type !== "number") return "VARCHAR";
  return whole ? "BIGINT" : "DOUBLE";
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined || v === "") return "NULL";
  return `'${String(v).replace(/'/g, "''")}'`;
}

function numericLiteral(v: unknown): string {
  const n = cellNumber(v);
  return n === null ? "NULL" : String(n);
}

/**
 * The statements that (re)create one table and fill it.
 *
 * Rows are inserted with multi-row VALUES statements in batches rather than
 * through Arrow: the app already holds plain JS objects, and converting them
 * to Arrow in the browser costs more than it saves at the sizes a browser can
 * hold anyway.
 */
export function browserLoadStatements(table: BrowserLoadTable): string[] {
  const cols = table.columns;
  const whole = cols.map((c) => c.type === "number" && isWholeNumberColumn(table.rows, c.name));
  const ddl = cols.map((c, i) => `${quoteIdent(c.name)} ${duckType(c.type, whole[i])}`).join(", ");
  const out = [
    `DROP TABLE IF EXISTS ${quoteIdent(table.name)}`,
    `CREATE TABLE ${quoteIdent(table.name)} (${ddl})`,
  ];
  for (let i = 0; i < table.rows.length; i += BATCH) {
    const values = table.rows
      .slice(i, i + BATCH)
      .map(
        (row) =>
          "(" +
          cols
            .map((c) =>
              c.type === "number" ? numericLiteral(row[c.name]) : sqlLiteral(row[c.name]),
            )
            .join(", ") +
          ")",
      )
      .join(", ");
    out.push(`INSERT INTO ${quoteIdent(table.name)} VALUES ${values}`);
  }
  return out;
}
