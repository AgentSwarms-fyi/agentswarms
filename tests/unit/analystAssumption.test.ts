// R586: an analysis answered on an assumption says so.
//
// On the 8080 stack the saas_sales analyst was asked for "the headcount in
// each department". It asked what departments meant, offering "If told to
// proceed, I would assume 'departments' refers to the 'Segment' dimension in
// the schema."; the user went ahead on it. The findings then read "The
// headcount in each department is as follows: SMB has 52 unique customers…",
// with "Check passed. The result correctly provides the headcount in each
// department", and nothing a reader of the findings could see said that
// departments had been assumed, or that headcount was customers.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import {
  ASSUMPTION_MARK,
  plainAssumption,
  splitAssumption,
  withAcceptedAssumption,
} from "@/lib/analystAssumption";
import {
  buildAnalysisPlanPrompt,
  buildCheckPrompt,
  buildSynthesisPrompt,
  parseAnalysisPlan,
  resynthesizeTurn,
  runAnalystTurn,
  type AnalystTurn,
} from "@/lib/aiAnalyst";
import { summarySheet } from "@/lib/analystExport";
import type { QueryResult } from "@/lib/sqlEngine";

const MEASURED_ECHO =
  "If told to proceed, I would assume 'departments' refers to the 'Segment' dimension in the schema.";
const PLAIN = "'departments' refers to the 'Segment' dimension in the schema.";
const ASKED = "What is the headcount in each department, for all departments?";
// The question the page sent on R585's build, stored on the measured turn.
const STORED = `${ASKED}\n\nProceed with this assumption: ${MEASURED_ECHO}`;

describe("the assumption, as a statement", () => {
  it("drops the echo of the request the measured reply carried", () => {
    expect(plainAssumption(MEASURED_ECHO)).toBe(PLAIN);
  });

  it("drops the usual lead-ins, and only them", () => {
    expect(plainAssumption("I'd assume that churn means no order in 90 days")).toBe(
      "Churn means no order in 90 days",
    );
    expect(plainAssumption("If asked to go ahead anyway, I will assume the last 12 months")).toBe(
      "The last 12 months",
    );
    expect(plainAssumption("Assuming active means logged in this month")).toBe(
      "Active means logged in this month",
    );
    expect(plainAssumption("I’d take it that revenue is the Sales column")).toBe(
      "Revenue is the Sales column",
    );
    // Measured on R586's own build, asked for "one plain statement".
    expect(
      plainAssumption("The assumption is that 'department' corresponds to the 'Segment' column."),
    ).toBe("'department' corresponds to the 'Segment' column.");
    expect(plainAssumption("My assumption would be: the fiscal year")).toBe("The fiscal year");
    // A statement is left as it was.
    expect(plainAssumption("Answer from the data alone, without a trained model")).toBe(
      "Answer from the data alone, without a trained model",
    );
    expect(plainAssumption("  ")).toBe("");
  });
});

describe("the question and the assumption, kept apart", () => {
  it("builds the question the planner reads as answered", () => {
    const q = withAcceptedAssumption(ASKED, MEASURED_ECHO);
    expect(q).toBe(`${ASKED}\n\n${ASSUMPTION_MARK} ${PLAIN}`);
    const plan = buildAnalysisPlanPrompt({ schema: "", question: q, prior: "" });
    expect(plan.systemPrompt).toContain("THE USER HAS ANSWERED.");
  });

  it("splits a stored question into what was asked and what was assumed", () => {
    expect(splitAssumption(STORED)).toEqual({ asked: ASKED, assumed: PLAIN });
    expect(splitAssumption(ASKED)).toEqual({ asked: ASKED, assumed: null });
  });

  it("keeps a clarification typed before it, and every assumption accepted", () => {
    const twice = withAcceptedAssumption(
      withAcceptedAssumption(`${ASKED}\n\nTo clarify: all regions`, "segments"),
      "I would assume the latest year",
    );
    expect(splitAssumption(twice)).toEqual({
      asked: `${ASKED}\n\nTo clarify: all regions`,
      assumed: "segments; The latest year",
    });
  });

  it("leaves what the model wrote as written", () => {
    expect(plainAssumption("the current calendar quarter")).toBe("the current calendar quarter");
  });
});

describe("the planner", () => {
  it("asks for the assumption as a statement", () => {
    const p = buildAnalysisPlanPrompt({ schema: "", question: ASKED, prior: "" });
    expect(p.systemPrompt).toContain(
      '"assumption": "the assumption you would make if told to go ahead, as one plain ' +
        'statement (departments are the Segment column)" }',
    );
    expect(p.systemPrompt).not.toContain("what you would assume if told to proceed");
  });

  it("once answered, names goals by what the data measures", () => {
    const p = buildAnalysisPlanPrompt({ schema: "", question: STORED, prior: "" });
    expect(p.systemPrompt).toContain(
      "Name each goal by what the data measures (its columns), never by a word of the " +
        "question the data does not hold.",
    );
    const plain = buildAnalysisPlanPrompt({ schema: "", question: ASKED, prior: "" });
    expect(plain.systemPrompt).not.toContain("Name each goal by what the data measures");
  });

  it("stores the offered assumption as a statement", () => {
    const plan = parseAnalysisPlan(
      { clarify: "What do you mean by departments?", assumption: MEASURED_ECHO },
      [],
      [],
      ASKED,
    );
    expect(plan.assumption).toBe(PLAIN);
  });
});

describe("the review and the write-up are told", () => {
  const steps = [{ goal: "unique customers by Segment", sql: "SELECT 1", facts: "SMB 52" }];

  it("the review reads the question and the assumption apart, and words notes in the data's terms", () => {
    const p = buildCheckPrompt({ question: STORED, steps });
    expect(p.userPrompt).toContain(`QUESTION: ${ASKED}\nASSUMED: ${PLAIN}\n\nSTEP 1:`);
    expect(p.userPrompt).not.toContain(ASSUMPTION_MARK);
    expect(p.systemPrompt).toContain(
      "Write every note in the data's own terms (the result's column names), never with a " +
        "word of the question the data does not hold.",
    );
  });

  it("the write-up opens with the assumption and names figures by what was measured", () => {
    const p = buildSynthesisPrompt({ question: STORED, approach: "a", prior: "", steps });
    expect(p.userPrompt).toContain(`QUESTION: ${ASKED}\nASSUMED: ${PLAIN}\nAPPROACH: a`);
    expect(p.userPrompt).not.toContain(ASSUMPTION_MARK);
    expect(p.systemPrompt).toContain(
      "Open the answer by stating that assumption in one plain sentence.",
    );
    expect(p.systemPrompt).toContain("a count of customers is customers");
  });

  it("nothing changes for a question asked plainly", () => {
    const check = buildCheckPrompt({ question: ASKED, steps });
    expect(check.userPrompt).toContain(`QUESTION: ${ASKED}\n\nSTEP 1:`);
    expect(check.systemPrompt).not.toContain("ASSUMED");
    const synth = buildSynthesisPrompt({ question: ASKED, approach: "a", prior: "", steps });
    expect(synth.userPrompt).toContain(`QUESTION: ${ASKED}\nAPPROACH: a`);
    expect(synth.systemPrompt).not.toContain("ASSUMED");
  });
});

describe("an analysis run on an accepted assumption", () => {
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
  const BY_SEGMENT = [
    { segment: "SMB", unique_customers: 52 },
    { segment: "Strategic", unique_customers: 29 },
    { segment: "Enterprise", unique_customers: 18 },
  ];

  const seen: { plan?: string; review?: string; reviewSys?: string; synthesis?: string } = {};
  const llm = async <T>(a: { systemPrompt: string; userPrompt: string }): Promise<T> => {
    const p = a.systemPrompt + a.userPrompt;
    if (/"approach"/.test(p) && /"steps"/.test(p)) {
      seen.plan = p;
      return /Proceed with this assumption/.test(a.userPrompt)
        ? ({
            approach: "Count customers per segment.",
            steps: [{ goal: "customers by Segment" }],
          } as T)
        : ({ clarify: "What do you mean by 'departments'?", assumption: MEASURED_ECHO } as T);
    }
    if (/writing up findings/.test(a.systemPrompt)) {
      seen.synthesis = a.userPrompt;
      return {
        answer: "Taking departments as segments: SMB has 52 customers (step 1).",
        follow_ups: [],
      } as T;
    }
    if (/REVIEWING YOUR OWN WORK/.test(a.systemPrompt)) {
      seen.review = a.userPrompt;
      seen.reviewSys = a.systemPrompt;
      return { checks: [{ step: 1, verdict: "pass", note: "52 customers in SMB." }] } as T;
    }
    if (/"sql"/.test(p)) {
      return {
        sql: 'SELECT "Segment" AS segment, COUNT(DISTINCT "Customer ID") AS unique_customers FROM saas_sales GROUP BY 1',
      } as T;
    }
    return {} as T;
  };
  const ask = (question: string) =>
    runAnalystTurn({
      question,
      datasets: [],
      semantics: new Map(),
      metrics: [],
      priorTurns: [],
      dialect: "Lakehouse",
      execute: async () => result(BY_SEGMENT),
      llm,
      onUpdate: () => {},
    });

  it("the question it asks offers the assumption as a statement", async () => {
    const turn = await ask(ASKED);
    expect(turn.status).toBe("clarifying");
    expect(turn.assumption).toBe(PLAIN);
  });

  it("going ahead on it: the review and the write-up both see what was assumed", async () => {
    const asked = await ask(ASKED);
    const turn = await ask(withAcceptedAssumption(asked.question, asked.assumption!));
    expect(turn.status).toBe("done");
    // Stored as sent: every surface reads the assumption back from it.
    expect(splitAssumption(turn.question)).toEqual({ asked: ASKED, assumed: PLAIN });
    expect(seen.plan).toContain("THE USER HAS ANSWERED.");
    expect(seen.review).toContain(`QUESTION: ${ASKED}\nASSUMED: ${PLAIN}`);
    expect(seen.reviewSys).toContain("Judge each step under it.");
    expect(seen.synthesis).toContain(`QUESTION: ${ASKED}\nASSUMED: ${PLAIN}\nAPPROACH:`);
    expect(turn.answer).toContain("Taking departments as segments");
  });

  it("rewriting the findings of a stored analysis keeps the assumption", async () => {
    const stored: AnalystTurn = {
      question: STORED,
      approach: "Count customers per segment.",
      status: "done",
      steps: [
        {
          goal: "customers by Segment",
          sql: "SELECT 1",
          status: "done",
          columns: ["segment", "unique_customers"],
          rows: BY_SEGMENT,
          rowCount: 3,
        },
      ],
      answer: "old",
    };
    delete seen.synthesis;
    await resynthesizeTurn({ turn: stored, priorTurns: [], llm });
    expect(seen.synthesis).toContain(`QUESTION: ${ASKED}\nASSUMED: ${PLAIN}\nAPPROACH:`);
  });
});

describe("what a reader of the findings is shown", () => {
  it("the workbook gives the question as asked and the assumption on its own row", () => {
    const s = summarySheet({
      analystName: "saas_sales analyst",
      model: "gpt-4o-mini",
      sourceText: "saas_sales",
      turns: [{ question: STORED, status: "done", steps: [], answer: "SMB 52 (step 1)." }],
    });
    expect(s.rows.find((r) => r.Field === "Q1")?.Value).toBe(ASKED);
    expect(s.rows.find((r) => r.Field === "Assumed")?.Value).toBe(PLAIN);
    const plain = summarySheet({
      analystName: "a",
      model: "m",
      sourceText: "s",
      turns: [{ question: ASKED, status: "done", steps: [], answer: "x" }],
    });
    expect(plain.rows.some((r) => r.Field === "Assumed")).toBe(false);
  });

  it("the page and the embed send the same words, and show the assumption by the findings", () => {
    const page = readFileSync("src/routes/_authenticated/ai-analyst.tsx", "utf8");
    const embed = readFileSync("src/routes/embed.analyst.$key.tsx", "utf8");
    for (const src of [page, embed]) {
      expect(src).toContain("withAcceptedAssumption(turn.question, turn.assumption!)");
      expect(src).toContain("Answered on an assumption: {assumed}");
      expect(src).toContain("Going with the assumption: {assumed}");
      expect(src).not.toContain("Proceed with this assumption:");
    }
    // The question shown is the question asked, without the appended phrase.
    expect(page).toContain('<p className="text-sm font-medium">{asked}</p>');
    expect(embed).toMatch(/text-sm">\s*\{asked\}/);
    // The embed's own phrasing was never read as an answer.
    expect(embed).not.toContain("— assume ${turn.assumption}");
  });
});

describe("the report (PDF)", () => {
  beforeAll(async () => {
    await import("@/lib/biPdf");
    await import("pdf-lib");
  }, 120_000);

  async function textOf(bytes: Uint8Array): Promise<string> {
    const { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes);
    const runs: string[] = [];
    for (const page of doc.getPages()) {
      const contents = page.node.Contents();
      const streams: InstanceType<typeof PDFRawStream>[] = [];
      if (contents instanceof PDFArray) {
        for (let i = 0; i < contents.size(); i++) {
          const s = doc.context.lookup(contents.get(i));
          if (s instanceof PDFRawStream) streams.push(s);
        }
      } else if (contents instanceof PDFRawStream) streams.push(contents);
      for (const s of streams) {
        const decoded = Buffer.from(decodePDFRawStream(s).decode()).toString("latin1");
        for (const m of decoded.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
          runs.push(Buffer.from(m[1], "hex").toString("latin1"));
        }
      }
    }
    return runs.join(" ");
  }

  it("prints the question as asked and the assumption beside the findings", async () => {
    const { buildAnalysisPdfBytes } = await import("@/lib/biPdf");
    const steps = [
      {
        goal: "customers by Segment",
        sql: "SELECT 1",
        status: "done" as const,
        columns: ["segment", "unique_customers"],
        rows: [{ segment: "SMB", unique_customers: 52 }],
        rowCount: 1,
      },
    ];
    const text = await textOf(
      await buildAnalysisPdfBytes({
        title: "Headcount",
        analystName: "saas_sales analyst",
        model: "gpt-4o-mini",
        sourceText: "saas_sales",
        turns: [
          { question: "Which segment is largest?", status: "done", steps, answer: "SMB (step 1)." },
          { question: STORED, status: "done", steps, answer: "SMB has 52 customers (step 1)." },
        ],
      }),
    );
    expect(text).toContain(ASKED);
    expect(text).not.toContain(ASSUMPTION_MARK);
    expect(text).toContain("Answered on an assumption:");
    expect(text).toContain("'Segment' dimension");
    // Only the turn answered on it says so.
    expect(text.split("Answered on an assumption:")).toHaveLength(2);
  });
});
