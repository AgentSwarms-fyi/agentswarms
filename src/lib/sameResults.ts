// Whether two runs returned the same answer: the same columns, in the same
// order, and the same rows, value for value.
//
// The check a faster version of a dashboard widget's query has to pass before
// it may replace the widget's own SQL. A widget draws its chart by column
// name, so a renamed or reordered column is a different answer even when
// every value matches; and a count of rows alone would pass a rewrite that
// returns the same number of different rows.
//
// Pure, so the rule is tested without an engine.
import { withoutComments } from "@/lib/queryAdvice";

export type ResultSet = { columns: string[]; rows: Record<string, unknown>[] };

export type SameResults =
  | { same: true; rows: number; ordered: boolean }
  | { same: false; why: string }
  /** Too many rows to compare every one: neither same nor different. */
  | { same: null; why: string };

/**
 * One cell as text that two engines' answers can be compared by: numbers to
 * 12 significant digits, so a sum added up in another order (and off in its
 * last bits) still matches; dates as ISO; NULL and undefined alike.
 */
export function cellKey(v: unknown): string {
  if (v === null || v === undefined) return "∅";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return `n:${v}`;
    return `n:${Number.isInteger(v) ? v : Number(v.toPrecision(12))}`;
  }
  if (typeof v === "bigint") return `n:${v.toString()}`;
  if (v instanceof Date) return `d:${v.toISOString()}`;
  if (typeof v === "boolean") return `b:${v}`;
  if (typeof v === "string") {
    // A decimal that came back as text on one side (a DECIMAL from some
    // drivers) and as a number on the other.
    const t = v.trim();
    if (t !== "" && /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(t)) {
      const n = Number(t);
      if (Number.isFinite(n)) return `n:${Number.isInteger(n) ? n : Number(n.toPrecision(12))}`;
    }
    return `s:${v}`;
  }
  return `j:${JSON.stringify(v)}`;
}

const rowKey = (row: Record<string, unknown>, columns: string[]) =>
  columns.map((c) => cellKey(row[c])).join("\u0001");

/**
 * Whether the statement orders its result at the top level: an ORDER BY
 * after the last closing parenthesis (one inside a subquery or a window does
 * not order what comes back).
 */
export function ordersItsResult(sql: string): boolean {
  const s = withoutComments(sql)
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/;\s*$/, "");
  const tail = s.slice(s.lastIndexOf(")") + 1);
  return /\border\s+by\b/i.test(tail);
}

/**
 * Compare `after` with `before`. `cap` is the most rows either run was asked
 * for: a run that reached it may have been cut, and two cut answers cannot be
 * compared row for row. When `ordered`, the rows must also come back in the
 * same order (the original sorted them, and a chart draws them in order).
 */
export function compareResults(
  before: ResultSet,
  after: ResultSet,
  opts: { cap: number; ordered: boolean },
): SameResults {
  if (before.rows.length >= opts.cap || after.rows.length >= opts.cap) {
    return {
      same: null,
      why: `It returns ${opts.cap.toLocaleString("en-US")} rows or more, too many to compare every one.`,
    };
  }
  const a = before.columns;
  const b = after.columns;
  if (a.length !== b.length || a.some((c, i) => c !== b[i])) {
    const missing = a.filter((c) => !b.includes(c));
    const added = b.filter((c) => !a.includes(c));
    const parts = [
      missing.length ? `it has no ${missing.map((c) => `"${c}"`).join(", ")}` : "",
      added.length ? `it adds ${added.map((c) => `"${c}"`).join(", ")}` : "",
    ].filter(Boolean);
    return {
      same: false,
      why: parts.length
        ? `Its columns differ from the widget's: ${parts.join(" and ")}. The chart reads its columns by name.`
        : "Its columns come back in another order. The chart reads its columns by name and position.",
    };
  }
  if (before.rows.length !== after.rows.length) {
    return {
      same: false,
      why: `It returns ${after.rows.length.toLocaleString("en-US")} rows where the widget's query returns ${before.rows.length.toLocaleString("en-US")}.`,
    };
  }
  const keysA = before.rows.map((r) => rowKey(r, a));
  const keysB = after.rows.map((r) => rowKey(r, a));
  if (opts.ordered) {
    const at = keysA.findIndex((k, i) => k !== keysB[i]);
    if (at === -1) return { same: true, rows: keysA.length, ordered: true };
    // Same rows in another order, or other rows: say which.
    const sortedSame = [...keysA].sort().join("\n") === [...keysB].sort().join("\n");
    return {
      same: false,
      why: sortedSame
        ? `It returns the same rows in another order, from row ${at + 1}. The widget's query sorts them, and the chart draws them in that order.`
        : `Row ${at + 1} differs from the widget's.`,
    };
  }
  const count = new Map<string, number>();
  for (const k of keysA) count.set(k, (count.get(k) ?? 0) + 1);
  for (const k of keysB) {
    const n = count.get(k);
    if (!n) return { same: false, why: "It returns rows the widget's query does not." };
    count.set(k, n - 1);
  }
  return { same: true, rows: keysA.length, ordered: false };
}
