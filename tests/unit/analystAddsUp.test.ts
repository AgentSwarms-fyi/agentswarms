// R584: figures that add up are never flagged as disagreeing.
//
// R583's control run on the 8080 stack: a total of 555 and a count by site of
// 186 + 186 + 183. The review flagged the breakdown because "the total readings
// count does not match the sum of readings by site (555 vs 555)", and the
// write-up repeats a flagged note as a caveat. Adding a column up is
// arithmetic: it is now done from the rows, handed to the review and the
// write-up as a fact, and a "they do not add up" concern the sum disproves is
// overruled, as a needless LIMIT correction is by the row count.
import { describe, expect, it } from "vitest";

import {
  addsUpCheckNote,
  addsUpLine,
  buildCheckPrompt,
  buildSynthesisPrompt,
  claimsFiguresDisagree,
  resynthesizeTurn,
  runAnalystTurn,
  stepsThatAddUp,
  type AnalystTurn,
} from "@/lib/aiAnalyst";
import type { QueryResult } from "@/lib/sqlEngine";

function result(rows: Record<string, unknown>[], capped = false): QueryResult {
  return {
    columns: Object.keys(rows[0] ?? {}),
    rows,
    row_count: rows.length,
    total_matched: rows.length,
    capped,
    duration_ms: 0,
  };
}

const TOTAL = result([{ reading_rows: 555 }]);
const BY_SITE = result([
  { site: "East", reading_rows: 186 },
  { site: "South", reading_rows: 186 },
  { site: "North", reading_rows: 183 },
]);

describe("which steps add up", () => {
  it("a breakdown that sums exactly to the total", () => {
    expect(stepsThatAddUp([{ result: TOTAL }, { result: BY_SITE }])).toEqual([
      {
        total: 0,
        parts: 1,
        totalColumn: "reading_rows",
        partsColumn: "reading_rows",
        value: 555,
        rows: 3,
      },
    ]);
  });

  it("whichever step comes first", () => {
    expect(stepsThatAddUp([{ result: BY_SITE }, { result: TOTAL }])).toMatchObject([
      { total: 1, parts: 0, value: 555 },
    ]);
  });

  it("the same column whatever its case, or the one number each step has", () => {
    const upper = result([{ READING_ROWS: 555 }]);
    expect(stepsThatAddUp([{ result: upper }, { result: BY_SITE }])).toMatchObject([
      { totalColumn: "READING_ROWS", partsColumn: "reading_rows" },
    ]);
    const named = result([{ total_readings: 555 }]);
    expect(stepsThatAddUp([{ result: named }, { result: BY_SITE }])).toMatchObject([
      { totalColumn: "total_readings", partsColumn: "reading_rows" },
    ]);
  });

  it("each named column, whatever its case, when a step has several", () => {
    const totals = result([{ READINGS: 555, SITES: 3 }]);
    const parts = result([
      { site: "East", readings: 186, sites: 1 },
      { site: "South", readings: 186, sites: 1 },
      { site: "North", readings: 183, sites: 1 },
    ]);
    expect(stepsThatAddUp([{ result: totals }, { result: parts }])).toMatchObject([
      { totalColumn: "READINGS", partsColumn: "readings", value: 555 },
      { totalColumn: "SITES", partsColumn: "sites", value: 3 },
    ]);
  });

  it("not two numbers that only share a step: a year is not a count", () => {
    const named = result([{ total_readings: 555 }]);
    // The count comes first, and adds up: still not paired, as the step
    // has two numbers and neither is named like the total.
    const byYear = result([
      { readings: 300, year: 2024 },
      { readings: 255, year: 2025 },
    ]);
    expect(stepsThatAddUp([{ result: named }, { result: byYear }])).toEqual([]);
  });

  it("not a step of many rows as the total, though its first row matches", () => {
    const parts = result([
      { kind: "manual", reading_rows: 100 },
      { kind: "sensor", reading_rows: 86 },
    ]);
    expect(stepsThatAddUp([{ result: BY_SITE }, { result: parts }])).toEqual([]);
  });

  it("not a column with a gap: an unknown part is not zero", () => {
    const gap = result([
      { site: "East", reading_rows: 186 },
      { site: "South", reading_rows: null },
      { site: "North", reading_rows: 369 },
    ]);
    expect(stepsThatAddUp([{ result: TOTAL }, { result: gap }])).toEqual([]);
  });

  it("nothing when the sum misses: the steps may measure different things", () => {
    const short = result([
      { site: "East", reading_rows: 185 },
      { site: "South", reading_rows: 184 },
      { site: "North", reading_rows: 183 },
    ]);
    expect(stepsThatAddUp([{ result: TOTAL }, { result: short }])).toEqual([]);
  });

  it("decimals that add up within rounding", () => {
    const total = result([{ revenue: 0.3 }]);
    const parts = result([
      { region: "A", revenue: 0.1 },
      { region: "B", revenue: 0.2 },
    ]);
    expect(stepsThatAddUp([{ result: total }, { result: parts }])).toHaveLength(1);
  });

  it("whole numbers read as big integers", () => {
    const total = result([{ n: 5n }]);
    const parts = result([
      { k: "a", n: 2n },
      { k: "b", n: 3n },
    ]);
    expect(stepsThatAddUp([{ result: total }, { result: parts }])).toMatchObject([{ value: 5 }]);
  });

  it("only over every row: not a capped result, nor one a LIMIT may have cut", () => {
    expect(stepsThatAddUp([{ result: TOTAL }, { result: result(BY_SITE.rows, true) }])).toEqual([]);
    expect(stepsThatAddUp([{ result: result(TOTAL.rows, true) }, { result: BY_SITE }])).toEqual([]);
    const cut = "SELECT site, COUNT(*) AS reading_rows FROM r GROUP BY site LIMIT 3";
    expect(stepsThatAddUp([{ result: TOTAL }, { result: BY_SITE, sql: cut }])).toEqual([]);
    const loose = "SELECT site, COUNT(*) AS reading_rows FROM r GROUP BY site LIMIT 51";
    expect(stepsThatAddUp([{ result: TOTAL }, { result: BY_SITE, sql: loose }])).toHaveLength(1);
    const totalAtLimit = "SELECT COUNT(*) AS reading_rows FROM r LIMIT 1";
    expect(stepsThatAddUp([{ result: TOTAL, sql: totalAtLimit }, { result: BY_SITE }])).toEqual([]);
  });

  it("not a model's estimates, nor a zero, nor a breakdown of one row", () => {
    expect(
      stepsThatAddUp([{ result: TOTAL }, { result: BY_SITE, estimates: ["reading_rows"] }]),
    ).toEqual([]);
    const zero = result([{ reading_rows: 0 }]);
    const zeros = result([
      { site: "East", reading_rows: 0 },
      { site: "South", reading_rows: 0 },
    ]);
    expect(stepsThatAddUp([{ result: zero }, { result: zeros }])).toEqual([]);
    const one = result([{ site: "East", reading_rows: 555 }]);
    expect(stepsThatAddUp([{ result: TOTAL }, { result: one }])).toEqual([]);
    expect(stepsThatAddUp([{ result: null }, { result: BY_SITE }])).toEqual([]);
  });
});

describe("a note that says two figures disagree", () => {
  it.each([
    "The readings by site are split into three groups, but the total readings count does not match the sum of readings by site (555 vs 555).",
    "Stand-in reply for this test: the total does not match the sum by site.",
    "The breakdown doesn't add up to the total.",
    "The sum by site is inconsistent with the total.",
    "There is a discrepancy between the summed counts and step 1.",
  ])("%s", (note) => {
    expect(claimsFiguresDisagree(note)).toBe(true);
  });

  it.each([
    "The total does not match the expected date range.",
    "The counts for East and South are the same, which may be inconsistent.",
    "Total readings count is accurate and matches the goal.",
    "The sum of revenue excludes refunds.",
    "",
  ])("not: %s", (note) => {
    expect(claimsFiguresDisagree(note)).toBe(false);
  });

  it("not when there is no note", () => {
    expect(claimsFiguresDisagree(undefined)).toBe(false);
  });
});

describe("what the review, the write-up and the step are told", () => {
  const [sum] = stepsThatAddUp([{ result: TOTAL }, { result: BY_SITE }]);

  it("one line on the breakdown, naming the step it adds up to", () => {
    expect(addsUpLine(sum)).toBe(
      "ADDS UP: its 3 rows of reading_rows sum to 555, exactly step 1's reading_rows; computed from the rows, so these two steps agree.",
    );
  });

  it("the review reads it on the breakdown's step, with the rule", () => {
    const p = buildCheckPrompt({
      question: "q",
      steps: [
        { goal: "total readings", sql: "SELECT 1", facts: "555" },
        { goal: "readings by site", sql: "SELECT 2", facts: "3 rows" },
      ],
      addsUp: [sum],
    });
    expect(p.userPrompt).toMatch(/STEP 2: readings by site\nSQL: SELECT 2\nADDS UP: its 3 rows/);
    expect(p.userPrompt.match(/ADDS UP:/g)).toHaveLength(1);
    expect(p.systemPrompt).toMatch(/marked ADDS UP .* Never flag or correct those two steps/);
    const none = buildCheckPrompt({ question: "q", steps: [{ goal: "g", facts: "f" }] });
    expect(none.systemPrompt + none.userPrompt).not.toMatch(/ADDS UP/);
  });

  it("the write-up reads it too, and may not call those figures disagreeing", () => {
    const p = buildSynthesisPrompt({
      question: "q",
      approach: "a",
      prior: "",
      steps: [
        { goal: "total readings", facts: "555" },
        { goal: "readings by site", facts: "3 rows" },
      ],
      addsUp: [sum],
    });
    expect(p.userPrompt).toMatch(/STEP 2: readings by site\nADDS UP: its 3 rows/);
    expect(p.systemPrompt).toContain(
      " A step marked ADDS UP sums exactly to the figure of the step it names, computed from the rows: never write that those two figures disagree, whatever a CHECK note says.",
    );
    const none = buildSynthesisPrompt({ question: "q", approach: "a", prior: "", steps: [] });
    expect(none.systemPrompt).not.toMatch(/ADDS UP/);
  });

  it("the step keeps a note that says what the rows showed, from either side", () => {
    expect(addsUpCheckNote(sum, 1)).toBe(
      "This step's 3 rows of reading_rows add up to 555, exactly step 1's reading_rows, checked from the rows; the self-review's concern that they disagree does not hold.",
    );
    expect(addsUpCheckNote(sum, 0)).toBe(
      "Step 2's 3 rows of reading_rows add up to 555, exactly this step's reading_rows, checked from the rows; the self-review's concern that they disagree does not hold.",
    );
  });
});

describe("an answer whose review says figures that add up do not", () => {
  const TOTAL_SQL = "SELECT COUNT(*) AS reading_rows FROM live_test.readings";
  const BY_SITE_SQL =
    "SELECT site, COUNT(*) AS reading_rows FROM live_test.readings GROUP BY site ORDER BY reading_rows DESC";

  const prompts: { check?: string; synthesis?: string } = {};
  /** The breakdown's query as the model writes it for this answer. */
  let bySiteSql = BY_SITE_SQL;
  /** The analyst's model, scripted: a total and a breakdown, then a review. */
  function model(check: { verdict: string; note: string; refined_sql?: string }[]) {
    return async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
      const p = a.systemPrompt + a.userPrompt;
      if (/"approach"/.test(p) && /"steps"/.test(p)) {
        return {
          approach: "a total, then by site",
          steps: [
            /GOVERNED MODELS/.test(p)
              ? {
                  goal: "total readings",
                  semantic: { model: "live_readings", metrics: ["reading_rows"] },
                }
              : { goal: "total readings" },
            /SCORABLE MODELS|MODEL site_risk/.test(p)
              ? { goal: "readings by site", score: { model: "site_risk" } }
              : { goal: "readings by site" },
          ],
        } as T;
      }
      if (/writing up findings/.test(a.systemPrompt)) {
        prompts.synthesis = p;
        return { answer: "Counted (steps 1–2).", follow_ups: [] } as T;
      }
      if (/"sql"/.test(p))
        return { sql: /readings by site/.test(a.userPrompt) ? bySiteSql : TOTAL_SQL } as T;
      if (/checks/i.test(p) && /verdict/i.test(p)) {
        prompts.check = p;
        return { checks: check, headline: 0 } as T;
      }
      return {} as T;
    };
  }

  const ran: string[] = [];
  async function ask(
    check: Parameters<typeof model>[0],
    opts: { sites?: number[]; governedFails?: boolean; scored?: boolean; limit?: number } = {},
  ) {
    const sites = opts.sites ?? [186, 186, 183];
    bySiteSql = opts.limit ? `${BY_SITE_SQL} LIMIT ${opts.limit}` : BY_SITE_SQL;
    ran.length = 0;
    delete prompts.check;
    delete prompts.synthesis;
    return runAnalystTurn({
      question: "how many readings in total, and by site",
      datasets: [],
      semantics: new Map(),
      metrics: [],
      priorTurns: [],
      dialect: "Lakehouse",
      execute: async (sql: string): Promise<QueryResult> => {
        ran.push(sql);
        const rows = sql.includes("GROUP BY site")
          ? ["East", "South", "North"].map((site, k) => ({ site, reading_rows: sites[k] }))
          : sql.includes("<>")
            ? [{ reading_rows: 540 }]
            : [opts.scored ? { reading_rows: 555, risk: 3 } : { reading_rows: 555 }];
        return result(rows);
      },
      // A governed step the compiler cannot answer is written by hand, and
      // carries a note saying so before the check runs.
      ...(opts.governedFails
        ? {
            catalog: [
              {
                name: "live_readings",
                table: "live_test.readings",
                metrics: ["reading_rows"],
                dimensions: ["site"],
                timeDimensions: [],
              },
            ],
            runSemantic: async () => {
              throw new Error("the compiler is away");
            },
          }
        : {}),
      // A model scores the breakdown's rows: its column is an estimate.
      ...(opts.scored
        ? {
            models: [
              {
                name: "site_risk",
                task: "regression" as const,
                target: "risk",
                version: 1,
                algorithm: "linear_regression",
                metric: "rmse 1",
                keyColumns: null,
                features: ["site"],
                health: null,
              },
            ],
            scoreRows: async (req: { model: string; rows: Record<string, unknown>[] }) => ({
              ok: true as const,
              columns: ["site", "reading_rows", "risk"],
              rows: req.rows.map((r) => ({ ...r, risk: 1 })),
              scored: {
                model: req.model,
                version: 1,
                task: "regression",
                algorithm: "linear_regression",
                metric: "rmse 1",
                keys: false,
                featuresServedFrom: null,
                rowsScored: req.rows.length,
                keysNotFound: [],
                columns: ["risk"],
                health: null,
                notes: [],
              },
            }),
          }
        : {}),
      llm: model(check),
      onUpdate: () => {},
    });
  }

  const FALSE_ALARM =
    "The readings by site are split into three groups, but the total readings count does not match the sum of readings by site (555 vs 555).";

  it("passes the breakdown, and says what the rows showed", async () => {
    const turn = await ask([
      { verdict: "pass", note: "Total readings count is accurate." },
      { verdict: "suspect", note: FALSE_ALARM },
    ]);
    expect(turn.steps[1].check).toEqual({
      verdict: "pass",
      note: "This step's 3 rows of reading_rows add up to 555, exactly step 1's reading_rows, checked from the rows; the self-review's concern that they disagree does not hold.",
    });
    expect(turn.steps[0].check).toEqual({
      verdict: "pass",
      note: "Total readings count is accurate.",
    });
    expect(prompts.check).toMatch(/STEP 2: readings by site\nSQL: [^\n]*\nADDS UP: its 3 rows/);
    // The write-up reads the fact, and no longer the false alarm.
    expect(prompts.synthesis).toMatch(/ADDS UP: its 3 rows of reading_rows sum to 555/);
    expect(prompts.synthesis).not.toMatch(/555 vs 555/);
  });

  it("refuses a correction made for it, from the total's side too", async () => {
    const turn = await ask([
      {
        verdict: "suspect",
        note: "The total does not match the sum by site.",
        refined_sql: `${TOTAL_SQL} WHERE site <> ''`,
      },
      { verdict: "pass", note: "ok" },
    ]);
    expect(ran.some((s) => s.includes("<>"))).toBe(false);
    expect(turn.steps[0].rows).toEqual([{ reading_rows: 555 }]);
    expect(turn.steps[0].check).toEqual({
      verdict: "pass",
      note: "Step 2's 3 rows of reading_rows add up to 555, exactly this step's reading_rows, checked from the rows; the self-review's concern that they disagree does not hold.",
    });
  });

  it("keeps a note about how the step was made, and stays flagged for it", async () => {
    const turn = await ask(
      [
        { verdict: "suspect", note: "The total does not match the sum by site." },
        { verdict: "pass", note: "ok" },
      ],
      { governedFails: true },
    );
    expect(turn.steps[0].check?.verdict).toBe("suspect");
    expect(turn.steps[0].check?.note).toMatch(
      /^The governed model could not answer this step \(the compiler is away\), so the SQL below was written by the analyst instead of compiled\. Step 2's 3 rows of reading_rows add up to 555, exactly this step's reading_rows, checked from the rows; /,
    );
  });

  it("adds up what the query returned, never a model's estimates", async () => {
    const turn = await ask(
      [
        { verdict: "pass", note: "ok" },
        { verdict: "pass", note: "ok" },
      ],
      { scored: true },
    );
    expect(turn.steps[1].scored?.columns).toEqual(["risk"]);
    expect(turn.steps[1].rows?.reduce((a, r) => a + Number(r.risk), 0)).toBe(3);
    expect(prompts.check?.match(/ADDS UP: [^\n]*/g)).toEqual([
      "ADDS UP: its 3 rows of reading_rows sum to 555, exactly step 1's reading_rows; computed from the rows, so these two steps agree.",
    ]);
  });

  it("reads each step with its query: a LIMIT the rows reached may have cut some", async () => {
    const note = "The total does not match the sum by site.";
    const cut = await ask(
      [
        { verdict: "pass", note: "ok" },
        { verdict: "suspect", note },
      ],
      { limit: 3 },
    );
    expect(cut.steps[1].check).toEqual({ verdict: "suspect", note });
    expect(prompts.check).not.toMatch(/ADDS UP/);
    const loose = await ask(
      [
        { verdict: "pass", note: "ok" },
        { verdict: "suspect", note },
      ],
      { limit: 51 },
    );
    expect(loose.steps[1].check?.verdict).toBe("pass");
  });

  it("keeps the flag when the figures really disagree", async () => {
    const turn = await ask(
      [
        { verdict: "pass", note: "ok" },
        { verdict: "suspect", note: "The total does not match the sum by site (555 vs 552)." },
      ],
      { sites: [185, 184, 183] },
    );
    expect(turn.steps[1].check).toEqual({
      verdict: "suspect",
      note: "The total does not match the sum by site (555 vs 552).",
    });
    expect(prompts.check).not.toMatch(/ADDS UP/);
    expect(prompts.synthesis).not.toMatch(/ADDS UP/);
  });

  it("keeps any other concern about steps that add up", async () => {
    const turn = await ask([
      { verdict: "pass", note: "ok" },
      {
        verdict: "suspect",
        note: "The counts for East and South are the same, which may indicate a data issue.",
      },
    ]);
    expect(turn.steps[1].check).toEqual({
      verdict: "suspect",
      note: "The counts for East and South are the same, which may indicate a data issue.",
    });
  });
});

describe("findings rewritten after a step is re-run", () => {
  function turnWith(byRows: number): AnalystTurn {
    return {
      question: "how many readings in total, and by site",
      status: "done",
      steps: [
        {
          goal: "total readings",
          status: "done",
          sql: "SELECT COUNT(*) AS reading_rows FROM live_test.readings",
          columns: ["reading_rows"],
          rows: [{ reading_rows: 555 }],
          rowCount: 1,
        },
        {
          goal: "readings by site",
          status: "done",
          sql: "SELECT site, COUNT(*) AS reading_rows FROM live_test.readings GROUP BY site",
          columns: ["site", "reading_rows"],
          rows: BY_SITE.rows,
          rowCount: byRows,
        },
      ],
    };
  }

  async function synthesisFor(turn: AnalystTurn): Promise<string> {
    let seen = "";
    await resynthesizeTurn({
      turn,
      priorTurns: [],
      llm: async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
        if (/writing up findings/.test(a.systemPrompt)) seen = a.systemPrompt + a.userPrompt;
        return { answer: "Counted.", follow_ups: [] } as T;
      },
    });
    return seen;
  }

  it("reads the stored rows, and says they add up", async () => {
    expect(await synthesisFor(turnWith(3))).toMatch(
      /STEP 2: readings by site\nADDS UP: its 3 rows of reading_rows sum to 555/,
    );
  });

  it("not when the stored rows are a sample of more", async () => {
    expect(await synthesisFor(turnWith(10))).not.toMatch(/ADDS UP/);
  });
});
