// A faster version of a logged query: what a model suggested, and the check
// run on it before anyone sees it (Query history, Faster version tab).
//
// Pure: the server parses the model's answer with it, and the page reads the
// stored suggestion with the same types.
import type { PlanFigures } from "@/lib/queryPlan";

export type RewriteChange = { what: string; why: string };

/**
 * How a suggestion was checked.
 *   passed     the engine planned it (and, where it measures, measured it)
 *   failed     the engine refused it: it is shown, marked, with the reason
 *   browser    the query ran in the browser, which checks it there
 *   unchecked  the engine gives no plan to check against
 */
export type RewriteCheck = {
  status: "passed" | "failed" | "browser" | "unchecked";
  how: string;
  error?: string | null;
  before?: PlanFigures | null;
  after?: PlanFigures | null;
  /** Both runs returned the same number of rows; null when not measured. */
  same_rows?: boolean | null;
  /**
   * Both runs returned the same columns and the same rows, value for value
   * (a dashboard widget's check, which runs both and compares them); null
   * when there were too many rows to compare. Only `true` lets a faster
   * version replace a widget's SQL.
   */
  same_results?: boolean | null;
  /** How many rows were compared, when they all matched. */
  compared_rows?: number | null;
  /** Why the results were not the same, or why they were not compared. */
  results_note?: string | null;
};

export type Suggestion = {
  /** The faster statement, or null when the model found nothing worth changing. */
  sql: string | null;
  changes: RewriteChange[];
  /** What the model wants said alongside: a caveat, or why nothing changed. */
  note: string | null;
  model: string;
  cost_usd: number | null;
  at: string;
  check: RewriteCheck | null;
};

const MAX_SQL = 20_000;
const MAX_TEXT = 600;

const text = (v: unknown, max = MAX_TEXT): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null;

/** The SQL with comments, spacing and case out, to tell a real change from a reformat. */
export function sqlShape(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/;\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** A ```sql fence round the statement, as models like to add, taken off. */
function unfence(sql: string): string {
  const m = /^```[a-z]*\s*\n?([\s\S]*?)\n?```$/i.exec(sql.trim());
  return (m ? m[1] : sql).trim().replace(/;\s*$/, "");
}

export type ParsedRewrite = { sql: string | null; changes: RewriteChange[]; note: string | null };

/**
 * The model's answer, read: one JSON object, {sql, changes: [{what, why}],
 * note}. A rewrite that only reformats the original is no rewrite. Throws
 * with a sentence a person can act on when the answer cannot be read.
 */
export function parseRewriteReply(reply: string, original: string): ParsedRewrite {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  let obj: Record<string, unknown> | null = null;
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(reply.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  }
  if (!obj) {
    throw new Error(
      "The model's answer could not be read as a suggestion, so none is shown. Try again, or pick another default model.",
    );
  }
  const changes: RewriteChange[] = Array.isArray(obj.changes)
    ? (obj.changes as unknown[])
        .map((c) => {
          const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
          const what = text(o.what);
          const why = text(o.why);
          return what ? { what, why: why ?? "" } : null;
        })
        .filter((c): c is RewriteChange => c !== null)
        .slice(0, 8)
    : [];
  const note = text(obj.note, 1000);
  const raw = typeof obj.sql === "string" ? unfence(obj.sql) : "";
  const sql = raw && raw.length <= MAX_SQL ? raw : null;
  if (!sql || sqlShape(sql) === sqlShape(original)) {
    return {
      sql: null,
      changes: [],
      note: note ?? "The model found nothing in the statement worth changing.",
    };
  }
  return { sql, changes, note };
}

/**
 * Functions whose removal changes which rows match or what a value is:
 * lower(region) = 'emea' also matches 'Emea'; region = 'EMEA' does not. A
 * date function is not here, because its exact range is a true rewrite.
 */
const MEANING_FUNCTIONS = [
  "lower",
  "upper",
  "initcap",
  "trim",
  "ltrim",
  "rtrim",
  "coalesce",
  "ifnull",
  "nvl",
];

/** The SQL without comments or literals, lower case, for counting calls. */
function callShape(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase();
}

/**
 * The meaning-bearing functions a rewrite calls fewer times than the original
 * did, by name. A model told not to drop them still did (found on 8080:
 * lower(region) = 'emea' rewritten as region = 'EMEA', which matched the same
 * rows only because that sample stores regions in capitals), so this is
 * checked, not asked for.
 */
export function droppedMeaningFunctions(original: string, rewrite: string): string[] {
  const a = callShape(original);
  const b = callShape(rewrite);
  const calls = (s: string, fn: string) =>
    (s.match(new RegExp(`\\b${fn}\\s*\\(`, "g")) ?? []).length;
  return MEANING_FUNCTIONS.filter((fn) => calls(b, fn) < calls(a, fn));
}

/** Why a checked rewrite is no good, in words the model is sent back with; null when it is. */
export function refusalOf(check: RewriteCheck | null): string | null {
  if (!check) return null;
  if (check.status === "failed") return check.error ?? check.how;
  if (check.same_results === false) return check.results_note ?? "It returned different rows.";
  if (check.same_rows === false) {
    return `It returned ${check.after?.result_rows ?? "a different number of"} rows where the original returned ${check.before?.result_rows ?? "another number"}.`;
  }
  return null;
}
