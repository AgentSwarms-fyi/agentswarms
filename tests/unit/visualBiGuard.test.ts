// R615: Visual BI answers within the agent's guardrails, and so does the embed.
//
// Visual BI answers a data question for the agent: in Agent Chat INSTEAD of
// it (before /api/chat, where the agent's guardrails live, is asked), in an
// embed beside it. Found reading the Agent Chat page's code for a tutorial:
// - Agent Chat sent the question to the analyst's model as typed, so a topic
//   the agent refuses was answered, an address the agent removes before the
//   model reached the model and the analyst's trace, and the answer and its
//   chart came back unmasked;
// - the embed asked its chart the visitor's original words, kept the original
//   prompt in its trace, and streamed an answer the personal-data guardrail
//   should have masked whenever "Enable output filtering" (a separate switch)
//   was off. The embed is public.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  guardRowsForAnswer,
  guardVisualBiAnswer,
  guardVisualBiQuestion,
} from "@/lib/visualBiGuard";
import { parseGuardrails } from "@/utils/guardrails";

const ADDRESS = "jane.doe@example.com";

const redactPrompts = parseGuardrails({ piiMode: "redact", piiApplyTo: "input" });
const redactAnswers = parseGuardrails({ piiMode: "redact", piiApplyTo: "output" });
const blockAnswers = parseGuardrails({ piiMode: "block", piiApplyTo: "output" });
const none = parseGuardrails(undefined);

describe("the question Visual BI may ask", () => {
  it("is refused when the agent refuses the topic", () => {
    const g = parseGuardrails({ topicRestrictions: "salaries" });
    const out = guardVisualBiQuestion("Average salaries by team as a bar chart", [], g);
    expect(out.run).toBe(false);
    if (!out.run) expect(out.reason).toMatch(/salaries/);
  });

  it("is refused outside the agent's allowed topics", () => {
    const g = parseGuardrails({ allowedTopics: "orders" });
    expect(guardVisualBiQuestion("Revenue by region", [], g).run).toBe(false);
    expect(guardVisualBiQuestion("Orders by region", [], g).run).toBe(true);
  });

  it("is refused when the policy blocks personal data in prompts", () => {
    const g = parseGuardrails({ piiMode: "block", piiApplyTo: "input" });
    expect(guardVisualBiQuestion(`Orders placed by ${ADDRESS}`, [], g).run).toBe(false);
  });

  it("reaches the model with the address removed, the conversation too", () => {
    const out = guardVisualBiQuestion(
      `Orders placed by ${ADDRESS} by month`,
      [
        { role: "user", content: `My address is ${ADDRESS}` },
        { role: "assistant", content: "Noted." },
      ],
      redactPrompts,
    );
    expect(out.run).toBe(true);
    if (!out.run) return;
    expect(out.question).toBe("Orders placed by [REDACTED_EMAIL] by month");
    expect(JSON.stringify(out.history)).not.toContain(ADDRESS);
    expect(out.redactions).toEqual({ email: 1 });
  });

  it("is the question as typed when the agent has no guardrails", () => {
    const history = [{ role: "user" as const, content: `Hi from ${ADDRESS}` }];
    const out = guardVisualBiQuestion(`Orders by ${ADDRESS}`, history, none);
    expect(out).toMatchObject({ run: true, question: `Orders by ${ADDRESS}`, history });
  });
});

describe("the answer Visual BI may give", () => {
  const chart = (rows: Record<string, unknown>[]) => ({ id: "w1", title: "Orders", rows });

  it("masks an address in the sentence and on the chart", () => {
    const out = guardVisualBiAnswer(
      `${ADDRESS} placed the most orders.`,
      [
        chart([
          { contact: ADDRESS, orders: 12 },
          { contact: "Acme", orders: 3 },
        ]),
      ],
      redactAnswers,
    );
    expect(out.blocked).toBe(false);
    expect(out.text).toBe("[REDACTED_EMAIL] placed the most orders.");
    expect(out.widgets[0].rows).toEqual([
      { contact: "[REDACTED_EMAIL]", orders: 12 },
      { contact: "Acme", orders: 3 },
    ]);
    expect(out.warnings).toEqual([
      "PII redacted (email: 1).",
      "PII redacted from the chart (email: 1).",
    ]);
  });

  it("withholds the chart with the sentence", () => {
    const out = guardVisualBiAnswer(
      `${ADDRESS} placed the most orders.`,
      [chart([{ contact: ADDRESS, orders: 12 }])],
      blockAnswers,
    );
    expect(out.blocked).toBe(true);
    expect(out.widgets).toEqual([]);
    expect(out.text).not.toContain(ADDRESS);
  });

  it("withholds the answer when only the chart holds the address", () => {
    // The sentence can be clean while the chart's labels are not: "the top
    // customer placed 12 orders" over a bar labelled with the address.
    const out = guardVisualBiAnswer(
      "The top customer placed 12 orders.",
      [chart([{ contact: ADDRESS, orders: 12 }])],
      blockAnswers,
    );
    expect(out.blocked).toBe(true);
    expect(out.widgets).toEqual([]);
    expect(out.text).toMatch(/withheld because its chart contained personal or sensitive data/);
    expect(out.text).not.toContain(ADDRESS);
  });

  it("is blocked by the content-safety level as an agent answer would be", () => {
    const g = parseGuardrails({ contentSafetyLevel: "high" });
    const out = guardVisualBiAnswer("Violence incidents by region rose 12%.", [chart([])], g);
    expect(out.blocked).toBe(true);
    expect(out.widgets).toEqual([]);
  });

  it("does not ask a data answer for knowledge-base citations", () => {
    // No knowledge base was searched: the citation and grounding checks would
    // warn on every answer with a number in it.
    const g = parseGuardrails({
      enableOutputFilters: true,
      enableCitationCheck: true,
      enableHallucinationFilter: true,
    });
    const out = guardVisualBiAnswer("EMEA sold $1,043,887 in 2024.", [], g);
    expect(out.warnings).toEqual([]);
  });

  it("leaves an answer and its charts untouched when nothing applies", () => {
    const w = chart([{ contact: ADDRESS, orders: 12 }]);
    const out = guardVisualBiAnswer(`${ADDRESS} placed the most orders.`, [w], none);
    expect(out).toEqual({
      text: `${ADDRESS} placed the most orders.`,
      widgets: [w],
      warnings: [],
      blocked: false,
    });
    expect(out.widgets[0]).toBe(w);
  });

  it("masks text cells only, leaving numbers and the policy on prompts alone", () => {
    const rows = [{ who: ADDRESS, n: 4, at: "2026-12-05" }];
    expect(guardRowsForAnswer(rows, redactAnswers).rows).toEqual([
      { who: "[REDACTED_EMAIL]", n: 4, at: "2026-12-05" },
    ]);
    // A policy on prompts only does not touch what comes back.
    expect(guardRowsForAnswer(rows, redactPrompts).rows).toEqual(rows);
  });
});

describe("Agent Chat runs Visual BI through them", () => {
  // Wiring only (the behaviour is above): the branch is inside a 3,700-line
  // component that needs a browser, a session and the BI engine to render.
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
  const branch = page.slice(
    page.indexOf("if (biVisualsRef.current) {"),
    page.indexOf('const resp = await fetch("/api/chat"'),
  );

  it("asks the analyst the guarded question, with the guarded conversation", () => {
    expect(branch).toContain("guardVisualBiQuestion(");
    expect(branch).toContain("generateChatWidget(guarded.question,");
    expect(branch).toContain("history: guarded.history");
    expect(branch, "a refused question must reach the agent").toContain("guarded.run");
    expect(branch, "the raw question is back").not.toContain("generateChatWidget(q,");
  });

  it("shows the analyst only the tables and connections the agent's pick allows", () => {
    expect(branch).toContain("const biScope = agentSqlScope(agent?.tools);");
    expect(branch).toContain("tables: biScope.tables,");
    // An agent whose data is a connection answers from it (2026-12-17), and
    // only from connections its pick names.
    expect(branch).toMatch(
      /warehouse: \(question\) =>\s+chatBiWarehouseFor\(question, biScope\.connections,/,
    );
    const helper = page.slice(page.indexOf("function agentSqlScope("));
    expect(helper.slice(0, 600)).toContain("connection_names");
    expect(helper.slice(0, 600)).toContain("sqlToolScope(");
  });

  it("reads the agent's own guardrails", () => {
    expect(branch).toMatch(/parseGuardrails\(\s*\(agent\?\.tools/);
  });

  it("shows the answer and charts as the guardrails let them out", () => {
    expect(branch).toContain("guardVisualBiAnswer(");
    expect(branch).toContain("const content = answer.text;");
    expect(branch).toContain("meta.widgets = answer.widgets");
    expect(branch).not.toContain("meta.widgets = bi.widgets");
    expect(branch).toContain("meta.guardrailWarnings = answer.warnings");
  });

  it("says on the Trace tab who answered, instead of 'No trace yet'", () => {
    expect(branch).toContain('answeredBy: "visual_bi"');
    expect(page).toContain("Answered by Visual BI");
  });

  it("shows what Visual BI was asked, not an /api/chat request never sent", () => {
    // Found on 8080: the Request tab read "POST /api/chat · 200" over the
    // agent's system prompt for a turn that never called /api/chat.
    expect(branch).toContain('answeredBy: "Visual BI",');
    expect(branch).toContain("question: guarded.question,");
    expect(page).toContain('"Visual BI · no /api/chat call"');
  });
});

// ─────────────────────────────── the embed, end to end ───────────────────

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));

const s = vi.hoisted(() => ({
  agent: {} as Record<string, unknown>,
  answer: "",
  widget: null as Record<string, unknown> | null,
  widgetQuestions: [] as string[],
  widgetTables: [] as unknown[],
  traced: [] as Array<Record<string, unknown>>,
  sentToModel: [] as unknown[],
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: s.agent, error: null });
      return chain;
    },
  },
}));
vi.mock("@/utils/embed.server", () => ({
  validateEmbedKey: async () => ({
    ok: true,
    row: { id: "key-1", user_id: "owner", resource_type: "agent", resource_id: "agent-1" },
  }),
  touchEmbedKey: () => {},
}));
vi.mock("@/utils/rateLimit.server", () => ({ rateLimitedGlobal: async () => false }));
vi.mock("@/utils/budgetGuard.server", () => ({
  getBudgetDecision: async () => ({ over: false }),
  budgetMessage: () => "over",
}));
vi.mock("@/utils/observability/recordGatewayUsage.server", () => ({
  recordGatewayCall: async (args: Record<string, unknown>) => {
    s.traced.push(args);
  },
}));
vi.mock("@/utils/providers/credentials.server", () => ({
  resolveOpenAICompatTransport: async () => ({ endpointUrl: "https://llm.test/v1", apiKey: "k" }),
}));
vi.mock("@/utils/providers/defaultModel.server", () => ({
  chooseModel: async () => ({ ok: true, provider: "openrouter", model: "test-model" }),
}));
vi.mock("@/utils/iam.server", () => ({
  getEffectiveModelRules: async () => ({}),
  isModelAllowed: () => true,
}));
vi.mock("@/utils/tools/kb.server", () => ({
  autoRagMinSimilarity: () => 0.5,
  buildGroundingPrompt: (_c: unknown, sp: string) => sp,
  retrieveCitationsServer: async () => [],
}));
vi.mock("@/utils/embedBi.server", () => ({
  generateEmbedWidget: async (opts: { question: string; sqlTableNames?: unknown }) => {
    s.widgetQuestions.push(opts.question);
    s.widgetTables.push(opts.sqlTableNames);
    return s.widget;
  },
}));
vi.mock("@/utils/ssrfGuard.server", () => ({
  providerFetch: async (_url: string, init: { body: string }) => {
    s.sentToModel.push(JSON.parse(init.body));
    // The model streams its answer in two pieces, the address split across
    // them: a check on each piece alone would miss it.
    const half = Math.floor(s.answer.length / 2);
    const sse =
      [s.answer.slice(0, half), s.answer.slice(half)]
        .map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`)
        .join("") + "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  },
}));

type Post = (ctx: { request: Request }) => Promise<Response>;
let POST: Post;

async function ask(question: string): Promise<string> {
  if (!POST) {
    const { Route } = (await import("@/routes/api/embed.chat")) as unknown as {
      Route: { options: { server: { handlers: { POST: Post } } } };
    };
    POST = Route.options.server.handlers.POST;
  }
  const res = await POST({
    request: new Request("http://app.test/api/embed/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embedKey: "pk_embed_test",
        parentOrigin: "https://host.test",
        messages: [{ role: "user", content: question }],
      }),
    }),
  });
  expect(res.status).toBe(200);
  return res.text();
}

function agentWith(tools: Record<string, unknown>) {
  s.agent = {
    id: "agent-1",
    user_id: "owner",
    name: "Support",
    system_prompt: "Answer briefly.",
    llm_provider: "openrouter",
    llm_model: "test-model",
    temperature: 0.2,
    max_tokens: 256,
    knowledge_base_id: null,
    tools,
  };
}

beforeEach(() => {
  s.answer = `Write to ${ADDRESS} for a refund.`;
  s.widget = null;
  s.widgetQuestions = [];
  s.widgetTables = [];
  s.traced = [];
  s.sentToModel = [];
});

describe("an embedded agent's answer", () => {
  it("is masked when only the personal-data guardrail is on", async () => {
    // THE PUBLIC ONE. "Personal data: Redact, Applies to: Answers" with
    // "Enable output filtering" off — the guardrail tutorial's setting —
    // streamed the address to the visitor as the model wrote it.
    agentWith({ guardrails: { piiMode: "redact", piiApplyTo: "output" } });
    const body = await ask("How do I get a refund?");
    expect(body).not.toContain(ADDRESS);
    expect(body).toContain("[REDACTED_EMAIL]");
  });

  it("is withheld under Block when only the personal-data guardrail is on", async () => {
    agentWith({ guardrails: { piiMode: "block", piiApplyTo: "output" } });
    const body = await ask("How do I get a refund?");
    expect(body).not.toContain(ADDRESS);
    expect(body).toContain("withheld by this agent's guardrails");
  });

  it("still streams as written when no guardrail could change it", async () => {
    agentWith({});
    const body = await ask("How do I get a refund?");
    expect(body).toContain(`data: {"choices":[{"delta":{"content":"Write to jane.d`);
  });
});

describe("an embedded agent's chart", () => {
  it("is asked the question as the guardrail let the model see it", async () => {
    agentWith({ biVisuals: true, guardrails: { piiMode: "redact", piiApplyTo: "input" } });
    s.answer = "Here are the orders.";
    await ask(`Orders placed by ${ADDRESS} by month`);
    // The answer's model was sent the redacted question already (R351)...
    expect(JSON.stringify(s.sentToModel)).not.toContain(ADDRESS);
    // ...and now the chart's model is too.
    expect(s.widgetQuestions).toEqual(["Orders placed by [REDACTED_EMAIL] by month"]);
  });

  it("leaves the visitor's prompt out of the trace as the guardrail does", async () => {
    agentWith({ guardrails: { piiMode: "redact", piiApplyTo: "input" } });
    s.answer = "Done.";
    await ask(`Orders placed by ${ADDRESS}`);
    expect(s.traced.length).toBeGreaterThan(0);
    expect(JSON.stringify(s.traced)).not.toContain(ADDRESS);
    expect(s.traced[0].promptText).toBe("Orders placed by [REDACTED_EMAIL]");
  });

  it("is masked like the answer above it", async () => {
    agentWith({ biVisuals: true, guardrails: { piiMode: "redact", piiApplyTo: "output" } });
    s.answer = "The top customer placed 12 orders.";
    s.widget = {
      id: "w1",
      kind: "chart",
      title: "Orders by contact",
      chart: { type: "bar", x: "contact", y: "orders" },
      columns: ["contact", "orders"],
      rows: [{ contact: ADDRESS, orders: 12 }],
    };
    const body = await ask("Who ordered most?");
    expect(body).toContain("event: widget");
    expect(body).not.toContain(ADDRESS);
    expect(body).toContain('"contact":"[REDACTED_EMAIL]"');
  });

  it("is left out when the policy withholds personal data", async () => {
    agentWith({ biVisuals: true, guardrails: { piiMode: "block", piiApplyTo: "output" } });
    s.answer = "The top customer placed 12 orders.";
    s.widget = {
      id: "w1",
      kind: "chart",
      title: "Orders by contact",
      chart: { type: "bar", x: "contact", y: "orders" },
      columns: ["contact", "orders"],
      rows: [{ contact: ADDRESS, orders: 12 }],
    };
    const body = await ask("Who ordered most?");
    expect(body).not.toContain("event: widget");
    expect(body).not.toContain(ADDRESS);
    expect(body).toContain("The top customer placed 12 orders.");
  });

  it("is asked the question as typed when the agent has no guardrails", async () => {
    agentWith({ biVisuals: true });
    s.answer = "Here.";
    await ask(`Orders placed by ${ADDRESS}`);
    expect(s.widgetQuestions).toEqual([`Orders placed by ${ADDRESS}`]);
  });
});

describe("an embedded agent's chart keeps to the agent's pick", () => {
  it("reads no uploaded table when only a connection is picked", async () => {
    agentWith({
      biVisuals: true,
      toolConfigs: { sql_query: { table_names: [], connection_names: ["Lakehouse"] } },
    });
    s.answer = "Here.";
    await ask("Orders by customer");
    expect(s.widgetTables).toEqual([[]]);
  });

  it("reads the picked tables", async () => {
    agentWith({
      biVisuals: true,
      toolConfigs: { sql_query: { table_names: ["saas_sales"] } },
    });
    s.answer = "Here.";
    await ask("Sales by region");
    expect(s.widgetTables).toEqual([["saas_sales"]]);
  });

  it("reads every table when nothing is picked", async () => {
    agentWith({ biVisuals: true });
    s.answer = "Here.";
    await ask("Sales by region");
    expect(s.widgetTables).toEqual([null]);
  });
});
