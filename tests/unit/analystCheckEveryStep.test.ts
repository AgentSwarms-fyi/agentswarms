// R585: a step the self-check gave no verdict for never shows "Check passed".
//
// R584's UI test on the 8080 stack: asked for a total and a count by site,
// the review (gpt-4o-mini) answered ONE entry for the two steps, twice. The
// parser filled the missing entry with "pass", so the by-site step showed a
// green "Check passed" that nothing had checked, and the R584 record first
// read that as the model passing it. The review is now asked for one
// numbered entry per step, entries are placed by the step they name, and a
// step left without a verdict says so.
import { describe, expect, it } from "vitest";

import {
  buildCheckPrompt,
  parseCheckResponse,
  runAnalystTurn,
  UNREVIEWED_NOTE,
} from "@/lib/aiAnalyst";
import type { QueryResult } from "@/lib/sqlEngine";

const NO_VERDICT = "The self-check gave no verdict for this step — not self-checked.";

describe("reading the self-check's reply", () => {
  it("a step the reply skips is unreviewed, not passed", () => {
    const { checks } = parseCheckResponse({ checks: [{ verdict: "pass", note: "ok" }] }, 2);
    expect(checks[0]).toEqual({ verdict: "pass", note: "ok" });
    expect(checks[1]).toEqual({ verdict: "suspect", note: "", unreviewed: true });
  });

  it("an empty or missing reply leaves every step unreviewed", () => {
    for (const raw of [{}, { checks: [] }, null, { checks: "pass" }]) {
      const { checks } = parseCheckResponse(raw, 2);
      expect(checks.every((c) => c.unreviewed === true && c.verdict === "suspect")).toBe(true);
    }
  });

  it("places an entry by the step it names, not by where it sits", () => {
    const { checks } = parseCheckResponse(
      { checks: [{ step: 2, verdict: "suspect", note: "only East and South" }] },
      2,
    );
    expect(checks[0].unreviewed).toBe(true);
    expect(checks[1]).toEqual({ verdict: "suspect", note: "only East and South" });
  });

  it("reads entries out of order by their step numbers", () => {
    const { checks } = parseCheckResponse(
      {
        checks: [
          { step: 3, verdict: "suspect", note: "third" },
          { step: 1, verdict: "pass", note: "first" },
          { step: "2", verdict: "pass", note: "second" },
        ],
      },
      3,
    );
    expect(checks.map((c) => c.note)).toEqual(["first", "second", "third"]);
    expect(checks.map((c) => c.verdict)).toEqual(["pass", "pass", "suspect"]);
  });

  it("reads steps numbered from 0, as the reply's headline is", () => {
    const { checks } = parseCheckResponse(
      {
        checks: [
          { step: 0, verdict: "pass", note: "first" },
          { step: 1, verdict: "suspect", note: "second" },
        ],
      },
      2,
    );
    expect(checks.map((c) => c.note)).toEqual(["first", "second"]);
    expect(checks.some((c) => c.unreviewed)).toBe(false);
  });

  it("drops an entry for a step that does not exist, or a second one for a step", () => {
    const { checks } = parseCheckResponse(
      {
        checks: [
          { step: 1, verdict: "pass", note: "first" },
          { step: 1, verdict: "suspect", note: "again" },
          { step: 7, verdict: "suspect", note: "nowhere" },
        ],
      },
      2,
    );
    expect(checks).toHaveLength(2);
    expect(checks[0]).toEqual({ verdict: "pass", note: "first" });
    expect(checks[1].unreviewed).toBe(true);
  });

  it("an entry without a step number is read by its position", () => {
    const { checks } = parseCheckResponse(
      { checks: ["pass", { verdict: "suspect", note: "second" }] },
      2,
    );
    expect(checks[0].unreviewed).toBe(true);
    expect(checks[1]).toEqual({ verdict: "suspect", note: "second" });
  });

  it("reads a verdict in any case, and nothing else as one", () => {
    const { checks } = parseCheckResponse(
      {
        checks: [
          { verdict: "PASS", note: "a" },
          { verdict: " Suspect ", note: "b" },
          { verdict: "looks fine", note: "c" },
          { note: "d" },
        ],
      },
      4,
    );
    expect(checks[0]).toEqual({ verdict: "pass", note: "a" });
    expect(checks[1]).toEqual({ verdict: "suspect", note: "b" });
    expect(checks[2]).toEqual({ verdict: "suspect", note: "c", unreviewed: true });
    expect(checks[3]).toEqual({ verdict: "suspect", note: "d", unreviewed: true });
  });

  it("a correction without a verdict is a concern, not a missing review", () => {
    const { checks } = parseCheckResponse(
      { checks: [{ note: "cut short", refined_sql: "SELECT 1" }] },
      1,
    );
    expect(checks[0]).toEqual({ verdict: "suspect", note: "cut short", refined_sql: "SELECT 1" });
  });

  it("says what was missing", () => {
    expect(UNREVIEWED_NOTE).toBe(NO_VERDICT);
  });
});

describe("asking for every step", () => {
  it("asks for one numbered entry per step, and says how many", () => {
    const p = buildCheckPrompt({
      question: "q",
      steps: [
        { goal: "a", sql: "SELECT 1", facts: "1" },
        { goal: "b", sql: "SELECT 2", facts: "2" },
        { goal: "c", sql: "SELECT 3", facts: "3" },
      ],
    });
    expect(p.userPrompt).toContain('{ "step": 1, "verdict": "pass|suspect"');
    expect(p.userPrompt).toContain(
      '"checks" has one entry for EVERY step, 3 in all, in step order, each with its step number; a step that passes still gets its entry.',
    );
  });
});

describe("an answer whose review skips a step", () => {
  function result(rows: Record<string, unknown>[]): QueryResult {
    return {
      columns: Object.keys(rows[0] ?? {}),
      rows,
      row_count: rows.length,
      total_matched: rows.length,
      capped: false,
      duration_ms: 0,
    };
  }

  const prompts: { synthesis?: string } = {};
  async function ask(reply: unknown, opts: { governedFails?: boolean } = {}) {
    delete prompts.synthesis;
    return runAnalystTurn({
      question: "how many readings in total, and by site",
      datasets: [],
      semantics: new Map(),
      metrics: [],
      priorTurns: [],
      dialect: "Lakehouse",
      execute: async (sql: string) =>
        sql.includes("GROUP BY")
          ? result([
              { site: "East", reading_rows: 186 },
              { site: "South", reading_rows: 186 },
              { site: "North", reading_rows: 183 },
            ])
          : result([{ reading_rows: 555 }]),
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
      llm: async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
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
              { goal: "readings by site" },
            ],
          } as T;
        }
        if (/writing up findings/.test(a.systemPrompt)) {
          prompts.synthesis = p;
          return { answer: "Counted (steps 1–2).", follow_ups: [] } as T;
        }
        if (/"sql"/.test(p)) {
          return {
            sql: /readings by site/.test(a.userPrompt)
              ? "SELECT site, COUNT(*) AS reading_rows FROM live_test.readings GROUP BY site"
              : "SELECT COUNT(*) AS reading_rows FROM live_test.readings",
          } as T;
        }
        if (/REVIEWING YOUR OWN WORK/.test(a.systemPrompt)) return reply as T;
        return {} as T;
      },
      onUpdate: () => {},
    });
  }

  it("the step left out is flagged as not self-checked, and the write-up is told", async () => {
    // The reply measured on the 8080 stack: one entry for two steps.
    const turn = await ask({
      checks: [{ note: "", refined_sql: "", verdict: "pass" }],
      headline: 0,
    });
    expect(turn.steps[0].check).toEqual({ verdict: "pass", note: "" });
    expect(turn.steps[1].check).toEqual({ verdict: "suspect", note: NO_VERDICT });
    expect(turn.steps[1].rows).toHaveLength(3);
    expect(prompts.synthesis).toContain(`CHECK: suspect — ${NO_VERDICT}`);
  });

  it("a reply that names its steps lands on them", async () => {
    const turn = await ask({
      checks: [{ step: 2, verdict: "suspect", note: "North is short by 3." }],
    });
    expect(turn.steps[0].check).toEqual({ verdict: "suspect", note: NO_VERDICT });
    expect(turn.steps[1].check).toEqual({ verdict: "suspect", note: "North is short by 3." });
  });

  it("keeps a note about how the step was made beside the missing verdict", async () => {
    const turn = await ask({ checks: [] }, { governedFails: true });
    const note = turn.steps[0].check?.note ?? "";
    expect(turn.steps[0].check?.verdict).toBe("suspect");
    expect(note).toMatch(/the compiler is away/);
    expect(note.endsWith(` ${NO_VERDICT}`)).toBe(true);
  });

  it("a note without a verdict is neither passed by the sum nor repeated", async () => {
    const turn = await ask({
      checks: [
        { verdict: "pass", note: "ok" },
        { note: "The total does not match the sum by site." },
      ],
    });
    expect(turn.steps[1].check).toEqual({ verdict: "suspect", note: NO_VERDICT });
    // The write-up still gets the computed sum, never the unjudged claim.
    expect(prompts.synthesis).toMatch(/ADDS UP: its 3 rows of reading_rows sum to 555/);
    expect(prompts.synthesis).not.toMatch(/does not match/);
  });

  it("every step answered: nothing changes", async () => {
    const turn = await ask({
      checks: [
        { step: 1, verdict: "pass", note: "ok" },
        { step: 2, verdict: "pass", note: "fine" },
      ],
    });
    expect(turn.steps.map((s) => s.check)).toEqual([
      { verdict: "pass", note: "ok" },
      { verdict: "pass", note: "fine" },
    ]);
  });
});
