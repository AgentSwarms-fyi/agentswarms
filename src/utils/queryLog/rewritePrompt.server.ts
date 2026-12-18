// What the model is told when asked for a faster version of a logged query.
import { engineLabel } from "@/lib/queryLog";
import type { Advice } from "@/lib/queryAdvice";
import type { PlanFigures } from "@/lib/queryPlan";

export const REWRITE_SYSTEM = `You make SQL queries cheaper and faster without changing their answer.

You are given one statement that already ran, the engine and SQL dialect it ran on, what it read and returned, and, when there is one, the plan the engine gave for it. Suggest ONE rewrite that returns exactly the same rows (the same values, the same number of rows, the same order when it has an ORDER BY), and reads or computes less.

Good rewrites:
- A date or time function around a filtered column (year(d) = 2026, month(d) = 3, CAST(ts AS DATE) = '2026-03-01', date_trunc('month', d) = '2026-03-01') rewritten as the exact range on the column itself (d >= '2026-01-01' AND d < '2027-01-01'), so files, partitions or indexes can be skipped.
- A filter pushed into a subquery or CTE, before a join or aggregation, rather than after it.
- NOT IN (SELECT ...) as NOT EXISTS, when the subquery's column can be NULL say so in the note.
- UNION as UNION ALL when the parts plainly cannot overlap (different literal labels, disjoint filters).
- A correlated subquery run per row as one join or one aggregation.
- A join that multiplies rows and a DISTINCT that removes them again as a semi-join (EXISTS).
- Repeated scans of the same table as one scan with conditional aggregation.

Rules:
- Never change what the statement returns. Do not add LIMIT, drop columns, change a filter's meaning, or replace an exact figure with an estimate. Those belong in the note as advice, not in the SQL.
- Never remove a function the comparison depends on for its meaning: lower(), upper(), trim(), a cast to another type, coalesce(). lower(region) = 'emea' also matches 'Emea' and 'EMEA'; region = 'EMEA' does not. You cannot see the data, so a rewrite that holds only if the values happen to be stored one way is not a rewrite. Mention it in the note instead.
- Never replace SELECT * with a list of columns: you do not know which ones the person uses. Mention it in the note if it matters.
- Use only tables and columns that appear in the statement or its plan. Invent nothing.
- Write in the engine's own dialect. Keep it a single read statement (SELECT, or WITH ... SELECT).
- If nothing would make a real difference, say so: "sql": null, and the note says why.

Reply with ONE JSON object and nothing else:
{"sql": "<the rewritten statement, or null>", "changes": [{"what": "<what you changed, one short sentence>", "why": "<why it reads or computes less, one short sentence>"}], "note": "<anything the person should check, or why nothing changed, or null>"}`;

export function rewriteRequest(args: {
  engine: string;
  sql: string;
  plan: string | null;
  figures: PlanFigures | null;
  measured: { rows: number | null; durationMs: number | null; bytesScanned: number | null };
  advice: Advice[];
  /** Why a previous answer was refused, when this is a second try. */
  refusal?: { sql: string; error: string } | null;
  /** The statement is a dashboard widget's query: its chart reads its columns by name. */
  forWidget?: boolean;
}): string {
  const parts = [
    `ENGINE: ${engineLabel(args.engine)} (${args.engine})`,
    `STATEMENT:\n${args.sql}`,
    `WHAT IT DID: ${JSON.stringify({
      rows_returned: args.measured.rows,
      duration_ms: args.measured.durationMs,
      bytes_read: args.measured.bytesScanned,
    })}`,
  ];
  if (args.plan) {
    parts.push(
      `THE ENGINE'S PLAN${args.figures ? ` (figures: ${JSON.stringify(args.figures)})` : ""}:\n${args.plan.slice(0, 12_000)}`,
    );
  }
  if (args.advice.length) {
    parts.push(
      `WHAT A CHECK OF THE STATEMENT FOUND:\n${args.advice.map((a) => `- ${a.title}: ${a.detail}`).join("\n")}`,
    );
  }
  if (args.forWidget) {
    parts.push(
      "THIS STATEMENT FEEDS A DASHBOARD CHART, which reads its columns by name and position: keep every output column, its exact name (alias) and its order. Both versions will be run and every row compared.",
    );
  }
  if (args.refusal) {
    parts.push(
      `YOUR PREVIOUS ANSWER WAS REFUSED.\nIt was:\n${args.refusal.sql}\nWhy: ${args.refusal.error}\nFix it, keeping to the rules.`,
    );
  }
  parts.push("Reply now with ONE JSON object, as the instructions say.");
  return parts.join("\n\n");
}
