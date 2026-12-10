// What a table's Security dialog may send (R677), and how any dialog names a
// column (R678: Partition and Layout), one definition for the server
// functions that check them and the tests that hold them.
//
// FOUND READING THE DIALOG AGAINST THE SERVER. "Columns they can't read" lists
// every column the table has, and the server checked each name it was sent
// against the lower-case pattern for names this app creates
// (^[a-z][a-z0-9_]{0,62}$). A column named CustomerID, Email or _loaded_at,
// which a pipeline or a quoted CREATE TABLE keeps as it is, was listed and
// could never be hidden: Apply security was refused. A hidden column's name is
// now any name, checked against the table's own columns when it is saved;
// enforcement quotes the table's names and only compares these with them.
import { z } from "zod";

/** A schema or table name this app creates: lower case, a letter first. */
export const LAKEHOUSE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * The nearest name in that pattern: lower case, _ for anything else, a letter
 * first (R679). What a refused CREATE suggests, and what a table named outside
 * the pattern is offered as its new name.
 */
export function fittingTableName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!base) return "new_table";
  const lettered = /^[a-z]/.test(base) ? base : `t_${base}`;
  return lettered.slice(0, 63).replace(/_+$/, "");
}

export const POLICY_FILTER_MAX = 4000;
export const POLICY_MASKED_MAX = 64;
export const COLUMN_NAME_MAX = 255;

/**
 * A column of a lakehouse table, named as the table names it (R677, R678).
 * Unlike a schema or a table, which this app creates, a column keeps whatever
 * name a pipeline, an import or a quoted CREATE TABLE gave it: CustomerID and
 * "Order Date" included. Every use checks it against the table's own columns
 * before any SQL is built, and quotes it with its quotes doubled.
 */
export function columnName(label: string) {
  return z
    .string()
    .min(1, `${label}: pick a column`)
    .max(COLUMN_NAME_MAX, `${label}: a name is up to ${COLUMN_NAME_MAX} characters`);
}

export const TablePolicyInput = z.object({
  access_token: z.string().min(1),
  schema: z.string().regex(LAKEHOUSE_NAME),
  table: z.string().regex(LAKEHOUSE_NAME),
  row_filter: z
    .string()
    .max(
      POLICY_FILTER_MAX,
      `Rows they can see: up to ${POLICY_FILTER_MAX.toLocaleString("en-US")} characters`,
    )
    .nullable(),
  masked_columns: z
    .array(columnName("Columns they can't read"))
    .max(POLICY_MASKED_MAX, `Columns they can't read: up to ${POLICY_MASKED_MAX}`),
  mask_style: z.enum(["null", "hash"]),
});

/** A tag a rule may name, as the Data Catalog stores tags. */
export const POLICY_TAG = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,63}$/;
export const POLICY_TAG_RULE =
  "Tag: letters, digits, _ : . and -, up to 64 characters, starting with a letter or digit";

/**
 * The masked names in the table's own spelling, once each, and the names the
 * table does not have, in the order they were sent. A name matches case-blind,
 * as the engine resolves it and the masking compares it; it is kept as the
 * table spells it, because the dialog marks a column hidden by that name.
 */
export function matchColumns(
  masked: string[],
  columns: Iterable<string>,
): { names: string[]; unknown: string[] } {
  const byLower = new Map<string, string>();
  for (const c of columns) byLower.set(c.toLowerCase(), c);
  const names: string[] = [];
  const unknown: string[] = [];
  for (const m of masked) {
    const hit = byLower.get(m.toLowerCase());
    if (hit === undefined) unknown.push(m);
    else if (!names.includes(hit)) names.push(hit);
  }
  return { names, unknown };
}
