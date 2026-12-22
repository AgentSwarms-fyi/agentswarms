// A step that holds rows is never called empty.
//
// Found on the page (2026-12-22): asked for the top 5 customers, a step listed
// 2,788 orders. The review doubted it, rightly, but wrote "the result for top
// customers is empty", and the findings told the reader the customers "could
// not be identified due to an empty result". Whether a step returned rows is a
// fact, so it is read from the rows, as a sum or a LIMIT is.
import { expect, it } from "vitest";

import { claimsNoRows, notEmptyNote, runAnalystTurn } from "@/lib/aiAnalyst";
import type { QueryResult } from "@/lib/sqlEngine";

const result = (rows: Record<string, unknown>[], total = rows.length): QueryResult => ({
  columns: Object.keys(rows[0] ?? { id: 0 }),
  rows,
  row_count: rows.length,
  total_matched: total,
  capped: false,
  duration_ms: 0,
});

const CLAIM =
  "The result for top customers is empty, which should not be the case given the largest segment has sales data.";

it("knows a claim that nothing came back from one about a part of the result", () => {
  for (const note of [
    CLAIM,
    "Empty result for a question that should have data",
    "The query returned no rows.",
    "Step returned 0 rows, which is unexpected",
    "The table came back empty",
  ])
    expect(claimsNoRows(note), note).toBe(true);
  for (const note of [
    undefined,
    "It returned no rows for APJ, though the region has sales",
    "Order IDs, not customers",
    "Several empty values in the region column",
    "The total is ten times what the segments sum to",
  ])
    expect(claimsNoRows(note), String(note)).toBe(false);
});

it("is silent when there really is nothing", () => {
  expect(notEmptyNote(result([]))).toBeNull();
  expect(notEmptyNote(null, 5)).toBeNull();
  expect(notEmptyNote(result([{ total: null }]))).toBeNull();
  expect(notEmptyNote(result([{ total: 0 }]))).toContain("holds 1 row.");
});

let written = "";
async function ask(check: { verdict: string; note: string }, rows: QueryResult) {
  const turn = await runAnalystTurn({
    question: "who are the top customers",
    datasets: [],
    semantics: new Map(),
    metrics: [],
    priorTurns: [],
    dialect: "DuckDB",
    execute: async () => rows,
    onUpdate: () => {},
    llm: (async (a: { systemPrompt: string; userPrompt: string }) => {
      const p = a.systemPrompt + a.userPrompt;
      if (/writing up findings/.test(a.systemPrompt)) {
        written = a.userPrompt;
        return { answer: "Done (step 1).", follow_ups: [] };
      }
      if (/REVIEWING YOUR OWN WORK/.test(a.systemPrompt)) return { checks: [check], headline: 0 };
      if (/"approach"/.test(p) && /"steps"/.test(p))
        return { approach: "one step", steps: [{ goal: "top customers" }] };
      if (/"sql"/.test(p)) return { sql: "SELECT order_id FROM saas_sales" };
      return {};
    }) as never,
  } as Parameters<typeof runAnalystTurn>[0]);
  return turn.steps[0];
}

const ORDERS = result(
  Array.from({ length: 50 }, (_, i) => ({ order_id: `O-${i}` })),
  2788,
);

it("says what the step holds, still doubted, and the write-up reads that", async () => {
  const step = await ask({ verdict: "suspect", note: CLAIM }, ORDERS);
  expect(step.check).toEqual({
    verdict: "suspect",
    note:
      "The self-review was not satisfied with this step and called it empty, but it holds " +
      "2,788 rows. Check that they are what the step asked for.",
  });
  expect(written).toContain("it holds 2,788 rows");
  expect(written).not.toContain("top customers is empty");
});

it("leaves every other note, and a result with no rows, as the review wrote them", async () => {
  const other = { verdict: "suspect", note: "These are orders, not customers." };
  expect((await ask(other, ORDERS)).check).toEqual(other);
  expect((await ask({ verdict: "suspect", note: CLAIM }, result([]))).check?.note).toBe(CLAIM);
});
