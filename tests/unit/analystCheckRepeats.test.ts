// R583: the self-check never turns one step into another.
//
// Shown on the 8080 stack before R581: three readings landed between an
// answer's total (543) and its breakdown by site (182 × 3 = 546). The review,
// facing two figures that could not both be true, "corrected" the total into
// the breakdown's own query. The step titled "total readings" then showed
// readings by site, marked "Self-corrected", the right total gone. R581 took
// away that trigger; any other disagreement could still provoke the same
// rewrite. A correction that is another step's query, or the step's own query
// unchanged, is now refused, and the original result stands with the concern.
import { describe, expect, it, vi } from "vitest";

// Local data runs in DuckDB, which refuses backticks: a step's SQL is stored
// as the engine runs it, with backtick names in double quotes.
vi.mock("@/lib/sqlEngine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sqlEngine")>()),
  runQueryUnlimited: async (sql: string) => {
    if (sql.includes("`")) throw new Error('Parser Error: syntax error at or near "Order"');
    const bySegment = /group by/i.test(sql);
    return {
      columns: bySegment ? ["segment", "sales"] : ["sales"],
      rows: bySegment
        ? [
            { segment: "SMB", sales: 10 },
            { segment: "Enterprise", sales: 12 },
          ]
        : [{ sales: 22 }],
      total: bySegment ? 2 : 1,
      capped: false,
    };
  },
}));

import {
  buildCheckPrompt,
  correctionRepeats,
  repeatedCorrectionNote,
  runAnalystTurn,
} from "@/lib/aiAnalyst";
import type { QueryResult } from "@/lib/sqlEngine";

const TOTAL = "SELECT COUNT(*) AS reading_rows FROM live_test.readings";
const BY_SITE =
  "SELECT site, COUNT(*) AS reading_rows FROM live_test.readings GROUP BY site ORDER BY reading_rows DESC";

describe("which step's query a correction repeats", () => {
  const steps = [{ sql: TOTAL }, { sql: BY_SITE }];

  it("another step's, written the same", () => {
    expect(correctionRepeats(BY_SITE, steps)).toBe(1);
  });

  it("another step's, written differently but run the same", () => {
    const respaced = `  select site,  count(*) as reading_rows\n FROM live_test.readings\n group by site order by reading_rows desc ;`;
    expect(correctionRepeats(respaced, steps)).toBe(1);
  });

  it("the step's own query, unchanged", () => {
    expect(correctionRepeats(`${TOTAL};`, steps)).toBe(0);
  });

  it("none, for a real correction", () => {
    expect(correctionRepeats(`${TOTAL} WHERE site <> ''`, steps)).toBeNull();
    // Raising a LIMIT that cut a ranking short is a correction, not a repeat.
    expect(correctionRepeats(`${BY_SITE} LIMIT 1000`, [{ sql: `${BY_SITE} LIMIT 5` }])).toBeNull();
  });

  it("none when only the quoted text differs", () => {
    const east = "SELECT COUNT(*) FROM live_test.readings WHERE site = 'East'";
    expect(correctionRepeats(east.replace("'East'", "'EAST'"), [{ sql: east }])).toBeNull();
    expect(correctionRepeats(east.replace("SELECT", "select"), [{ sql: east }])).toBe(0);
  });

  it("says which step, and that the result stands", () => {
    expect(repeatedCorrectionNote(1, 0, "readings by site")).toBe(
      `(the proposed correction is step 2's query, which answers "readings by site" rather than this step's goal; the original result above stands.)`,
    );
    expect(repeatedCorrectionNote(0, 0, "total readings")).toMatch(/this step's query as it ran/);
  });
});

describe("an answer whose review proposes another step's query", () => {
  /** The analyst's model, scripted: a total and a breakdown, then a review. */
  function model(check: { verdict: string; note: string; refined_sql?: string }[]) {
    return async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
      const p = a.systemPrompt + a.userPrompt;
      if (/"approach"/.test(p) && /"steps"/.test(p)) {
        return {
          approach: "a total, then by site",
          steps: [{ goal: "total readings" }, { goal: "readings by site" }],
        } as T;
      }
      if (/writing up findings/.test(a.systemPrompt)) {
        return { answer: "Counted (steps 1–2).", follow_ups: [] } as T;
      }
      if (/"sql"/.test(p))
        return { sql: /readings by site/.test(a.userPrompt) ? BY_SITE : TOTAL } as T;
      if (/checks/i.test(p) && /verdict/i.test(p)) return { checks: check, headline: 0 } as T;
      return {} as T;
    };
  }

  const ran: string[] = [];
  async function ask(check: Parameters<typeof model>[0]) {
    ran.length = 0;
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
          ? [
              { site: "East", reading_rows: 182 },
              { site: "North", reading_rows: 182 },
              { site: "South", reading_rows: 182 },
            ]
          : sql.includes("<>")
            ? [{ reading_rows: 540 }]
            : [{ reading_rows: 543 }];
        return { columns: Object.keys(rows[0]), rows, row_count: rows.length, duration_ms: 0 };
      },
      llm: model(check),
      onUpdate: () => {},
    });
  }

  it("keeps the total as it ran, and says the correction was another step's", async () => {
    const turn = await ask([
      {
        verdict: "suspect",
        note: "The total disagrees with the sum by site.",
        refined_sql: BY_SITE,
      },
      { verdict: "pass", note: "ok" },
    ]);
    const [total, bySite] = turn.steps;
    expect(total.sql).toBe(TOTAL);
    expect(total.rows).toEqual([{ reading_rows: 543 }]);
    expect(total.check?.verdict).toBe("suspect");
    expect(total.check?.note).toMatch(
      /^The total disagrees with the sum by site\. \(the proposed correction is step 2's query/,
    );
    expect(bySite.sql).toBe(BY_SITE);
  });

  it("does not call an unchanged query a correction", async () => {
    const turn = await ask([
      { verdict: "suspect", note: "Recount.", refined_sql: `${TOTAL};` },
      { verdict: "pass", note: "ok" },
    ]);
    expect(turn.steps[0].check?.verdict).toBe("suspect");
    expect(turn.steps[0].check?.note).toMatch(
      /this step's query as it ran, so nothing was changed/,
    );
  });

  it("still applies a real correction", async () => {
    const turn = await ask([
      {
        verdict: "suspect",
        note: "Leave out blank sites.",
        refined_sql: `${TOTAL} WHERE site <> ''`,
      },
      { verdict: "pass", note: "ok" },
    ]);
    expect(turn.steps[0].check?.verdict).toBe("refined");
    expect(turn.steps[0].sql).toBe(`${TOTAL} WHERE site <> ''`);
    expect(turn.steps[0].rows).toEqual([{ reading_rows: 540 }]);
    expect(ran).toContain(`${TOTAL} WHERE site <> ''`);
  });

  it("tells the review so, too", () => {
    const p = buildCheckPrompt({ question: "q", steps: [{ goal: "g", sql: TOTAL, facts: "" }] });
    expect(p.systemPrompt).toContain("A correction answers ITS OWN step's goal");
    expect(p.systemPrompt).toContain("never return another step's query");
  });
});

describe("over local data", () => {
  const SUM = "SELECT SUM(`Sales`) AS sales FROM saas_sales";
  const BY_SEGMENT =
    "SELECT `Segment` AS segment, SUM(`Sales`) AS sales FROM saas_sales GROUP BY `Segment`";

  it("knows another step's query in the model's backticks, though it ran in double quotes", async () => {
    const turn = await runAnalystTurn({
      question: "total sales, and by segment",
      datasets: [],
      semantics: new Map(),
      metrics: [],
      priorTurns: [],
      llm: async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
        const p = a.systemPrompt + a.userPrompt;
        if (/"approach"/.test(p) && /"steps"/.test(p)) {
          return {
            approach: "a total, then by segment",
            steps: [{ goal: "total sales" }, { goal: "sales by segment" }],
          } as T;
        }
        if (/writing up findings/.test(a.systemPrompt)) {
          return { answer: "Sales were 22 (step 1).", follow_ups: [] } as T;
        }
        if (/"sql"/.test(p)) {
          return { sql: /sales by segment/.test(a.userPrompt) ? BY_SEGMENT : SUM } as T;
        }
        if (/checks/i.test(p) && /verdict/i.test(p)) {
          return {
            checks: [
              { verdict: "suspect", note: "Show the parts.", refined_sql: BY_SEGMENT },
              { verdict: "pass", note: "ok" },
            ],
            headline: 0,
          } as T;
        }
        return {} as T;
      },
      onUpdate: () => {},
    });
    const [total, bySegment] = turn.steps;
    expect(bySegment.sql).toContain('"Segment"');
    expect(total.sql).toBe('SELECT SUM("Sales") AS sales FROM saas_sales');
    expect(total.rows).toEqual([{ sales: 22 }]);
    expect(total.check?.verdict).toBe("suspect");
    expect(total.check?.note).toMatch(/step 2's query/);
  });
});
