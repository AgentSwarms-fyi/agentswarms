// The turn an agent's clarifying question ends (src/utils/tools/loop.server.ts).
//
// In tool rounds a question that passes its checks ends the turn at once; one
// that does not goes back to the model like any tool's failure. An agent whose
// only tool is the question has its answer streamed as written (tool rounds
// are not streamed), and the question, if it asks one, comes at the end. The
// gateway is a stand-in that records what it was sent.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_USER_RULE, ASK_USER_TOOL, askText, readAsk, type AskUser } from "@/lib/askUser";
import type { AgentToolContext, ToolDef, ToolHandler } from "@/utils/tools/registry.server";

const sent: Array<{
  tools?: unknown[];
  stream?: boolean;
  messages: { role: string; content: unknown }[];
}> = [];
let replies: Response[] = [];

vi.mock("@/utils/ssrfGuard.server", () => ({
  SsrfRefusedError: class SsrfRefusedError extends Error {},
  providerFetch: vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    const next = replies.shift();
    if (!next) throw new Error("no reply left for this call");
    return next;
  }),
}));

const { streamChatWithTools, refusesTools } = await import("@/utils/tools/loop.server");

const ask: AskUser = {
  question: "Which regions should the report cover?",
  options: ["EMEA", "Americas", "All regions"],
  assumption: "All regions, the last 12 months.",
};

const askTool: ToolDef = {
  type: "function",
  function: { name: ASK_USER_TOOL, description: "ask", parameters: { type: "object" } },
};
const calcTool: ToolDef = {
  type: "function",
  function: { name: "calculator", description: "calc", parameters: { type: "object" } },
};
const runAsk: ToolHandler = async (_ctx, args) => {
  const r = readAsk(args);
  return JSON.stringify(r.ok ? { asked: r.ask } : { error: r.error });
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
const round = (message: unknown) =>
  json({ choices: [{ message }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
const askCall = (args: unknown) => ({
  role: "assistant",
  content: "",
  tool_calls: [
    {
      id: "call_1",
      type: "function",
      function: { name: ASK_USER_TOOL, arguments: JSON.stringify(args) },
    },
  ],
});
const sse = (...frames: string[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        // Split mid-line, as a network does.
        const text = frames.join("");
        const cut = Math.floor(text.length / 2);
        c.enqueue(new TextEncoder().encode(text.slice(0, cut)));
        c.enqueue(new TextEncoder().encode(text.slice(cut)));
        c.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
const delta = (d: unknown) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`;

const ctx = { userId: "u1" } as unknown as AgentToolContext;
const events: { type: string; name: string; ok?: boolean }[] = [];

function run(tools: ToolDef[], handlers: [string, ToolHandler][]) {
  return streamChatWithTools({
    apiKey: "k",
    model: "m",
    systemPrompt: `Be helpful.\n\n${ASK_USER_RULE}`,
    userMessages: [{ role: "user", content: "Make me a sales report" }],
    tools,
    handlers: new Map(handlers),
    toolCtx: ctx,
    onToolEvent: (e) => events.push(e),
  });
}

/** The stream's text, and the question its `event: ask` frame carried. */
async function read(
  resp: Response,
): Promise<{ text: string; asked: AskUser[]; done: number; raw: string }> {
  const raw = await resp.text();
  let text = "";
  const asked: AskUser[] = [];
  let event = "message";
  for (const line of raw.split("\n")) {
    if (line === "") event = "message";
    else if (line.startsWith("event: ")) event = line.slice(7).trim();
    else if (line.startsWith("data: ")) {
      const data = line.slice(6).trim();
      if (data === "[DONE]") continue;
      const parsed = JSON.parse(data);
      if (event === "ask") asked.push(parsed);
      else if (event === "message") text += parsed.choices?.[0]?.delta?.content ?? "";
    }
  }
  return { text, asked, done: raw.split("data: [DONE]").length - 1, raw };
}

beforeEach(() => {
  sent.length = 0;
  events.length = 0;
  replies = [];
});

describe("in tool rounds", () => {
  const tools = [calcTool, askTool];
  const handlers: [string, ToolHandler][] = [
    ["calculator", async () => JSON.stringify({ result: 4 })],
    [ASK_USER_TOOL, runAsk],
  ];

  it("a question that passes its checks ends the turn, as a card and as words", async () => {
    replies = [round(askCall(ask))];
    const out = await read(await run(tools, handlers));
    expect(sent).toHaveLength(1);
    expect(out.asked).toEqual([ask]);
    expect(out.text).toBe(askText(ask));
    expect(out.done).toBe(1);
    expect(events.map((e) => `${e.type}:${e.name}:${e.ok ?? ""}`)).toEqual([
      "tool_call:ask_user:",
      "tool_result:ask_user:true",
    ]);
  });

  it("a refused one goes back to the model, which answers instead", async () => {
    replies = [
      round(askCall({ ...ask, options: ["EMEA"] })),
      round({ role: "assistant", content: "Here is the report for all regions." }),
    ];
    const out = await read(await run(tools, handlers));
    expect(sent).toHaveLength(2);
    const toolTurn = sent[1].messages.find((m) => m.role === "tool");
    expect(String(toolTurn?.content)).toMatch(/2 to 4 different suggested answers/);
    expect(out.asked).toEqual([]);
    expect(out.text).toBe("Here is the report for all regions.");
    expect(events.at(-1)).toMatchObject({ name: ASK_USER_TOOL, ok: false });
  });
});

describe("when the question is the only tool", () => {
  const tools = [askTool];
  const handlers: [string, ToolHandler][] = [[ASK_USER_TOOL, runAsk]];

  it("the answer streams through as written, offering the tool", async () => {
    replies = [
      sse(delta({ content: "Sales rose " }), delta({ content: "8%." }), "data: [DONE]\n\n"),
    ];
    const out = await read(await run(tools, handlers));
    expect(sent).toHaveLength(1);
    expect(sent[0].stream).toBe(true);
    expect(sent[0].tools).toHaveLength(1);
    expect(out).toMatchObject({ text: "Sales rose 8%.", asked: [], done: 1 });
    expect(events).toEqual([]);
  });

  it("a question streamed in pieces comes at the end, as a card and as words", async () => {
    const args = JSON.stringify(ask);
    replies = [
      sse(
        delta({
          tool_calls: [
            {
              index: 0,
              id: "call_9",
              function: { name: ASK_USER_TOOL, arguments: args.slice(0, 20) },
            },
          ],
        }),
        delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(20) } }] }),
        "data: [DONE]\n\n",
      ),
    ];
    const out = await read(await run(tools, handlers));
    expect(out.asked).toEqual([ask]);
    expect(out.text).toBe(askText(ask));
    expect(out.done).toBe(1);
    // The Inspector and the trace see the call, as for any tool.
    expect(out.raw).toContain('event: tool\ndata: {"type":"tool_call","name":"ask_user"');
    expect(events.map((e) => `${e.type}:${e.ok ?? ""}`)).toEqual([
      "tool_call:",
      "tool_result:true",
    ]);
    // No tool-call fragment reaches the page.
    expect(out.raw).not.toContain("tool_calls");
  });

  it("words written before the question stay, and the question follows them", async () => {
    replies = [
      sse(
        delta({ content: "I can build that." }),
        delta({
          tool_calls: [
            {
              index: 0,
              id: "c",
              function: { name: ASK_USER_TOOL, arguments: JSON.stringify(ask) },
            },
          ],
        }),
        "data: [DONE]\n\n",
      ),
    ];
    const out = await read(await run(tools, handlers));
    expect(out.text).toBe(`I can build that.\n\n${askText(ask)}`);
    expect(out.asked).toEqual([ask]);
  });

  it("a question that cannot be shown, and nothing else, is answered without the tool", async () => {
    replies = [
      sse(
        delta({
          tool_calls: [
            {
              index: 0,
              id: "c",
              function: { name: ASK_USER_TOOL, arguments: '{"question":"Which?"' },
            },
          ],
        }),
        "data: [DONE]\n\n",
      ),
      sse(delta({ content: "Here is the report; I assumed all regions." }), "data: [DONE]\n\n"),
    ];
    const out = await read(await run(tools, handlers));
    expect(sent).toHaveLength(2);
    expect(sent[1].tools).toBeUndefined();
    const system = sent[1].messages
      .filter((m) => m.role === "system")
      .map((m) => String(m.content));
    expect(system.join("\n")).not.toContain(ASK_USER_RULE);
    expect(system.at(-1)).toMatch(/Do not ask the person a question/);
    expect(out).toMatchObject({
      text: "Here is the report; I assumed all regions.",
      asked: [],
      done: 1,
    });
    expect(events.at(-1)).toMatchObject({ name: ASK_USER_TOOL, ok: false });
  });

  it("a model that takes no tool definitions answers as it always did", async () => {
    replies = [
      new Response(
        JSON.stringify({ error: { message: "No endpoints found that support tool use." } }),
        { status: 404 },
      ),
      sse(delta({ content: "Hello." }), "data: [DONE]\n\n"),
    ];
    const out = await read(await run(tools, handlers));
    expect(sent).toHaveLength(2);
    expect(sent[1].tools).toBeUndefined();
    expect(String(sent[1].messages[0].content)).not.toContain(ASK_USER_RULE);
    expect(out.text).toBe("Hello.");
  });

  it("any other refusal is the caller's to handle, its words intact", async () => {
    replies = [new Response('{"error":"model not found"}', { status: 404 })];
    const resp = await run(tools, handlers);
    expect(resp.status).toBe(404);
    expect(await resp.text()).toBe('{"error":"model not found"}');
    expect(sent).toHaveLength(1);
  });
});

// Measured on 8080 (2026-12-16): gpt-4o-mini wrote about half its clarifying
// questions as prose, once ending with the tool's name as a word. A short
// reply that reads as a question is read once more for its question.
describe("a question written in prose", () => {
  const reading = (body: unknown) => round({ role: "assistant", content: JSON.stringify(body) });

  it("in tool rounds is shown as the card, the tool's name gone", async () => {
    replies = [
      round({
        role: "assistant",
        content: "Could you please specify the time period for the sales report? \n\nask_user ",
      }),
      reading(ask),
    ];
    const out = await read(
      await run(
        [calcTool, askTool],
        [
          ["calculator", async () => "{}"],
          [ASK_USER_TOOL, runAsk],
        ],
      ),
    );
    expect(sent).toHaveLength(2);
    expect(sent[1].tools).toBeUndefined();
    expect(String(sent[1].messages[0].content)).toMatch(/clarifying question/);
    // The reply is read without the stray name.
    expect(String(sent[1].messages[1].content)).toBe(
      "Could you please specify the time period for the sales report?",
    );
    expect(out.asked).toEqual([ask]);
    expect(out.text).toBe(askText(ask));
  });

  it("when streamed, keeps its words and adds the card after them", async () => {
    const prose = "What type of launch are you referring to?\n\n- Product launch\n- Store opening";
    replies = [
      sse(
        delta({ content: prose.slice(0, 20) }),
        delta({ content: prose.slice(20) }),
        "data: [DONE]\n\n",
      ),
      reading(ask),
    ];
    const out = await read(await run([askTool], [[ASK_USER_TOOL, runAsk]]));
    expect(sent).toHaveLength(2);
    expect(String(sent[1].messages[1].content)).toBe(prose);
    expect(out.text).toBe(prose);
    expect(out.asked).toEqual([ask]);
    expect(out.done).toBe(1);
  });

  it("is left as written when the reading finds no question in it", async () => {
    replies = [
      sse(delta({ content: "Hello! How can I help you today?" }), "data: [DONE]\n\n"),
      reading({ none: true }),
    ];
    const out = await read(await run([askTool], [[ASK_USER_TOOL, runAsk]]));
    expect(sent).toHaveLength(2);
    expect(out).toMatchObject({ text: "Hello! How can I help you today?", asked: [], done: 1 });
  });

  it("is not read again when the reply is an answer", async () => {
    const long = `Here is the report.\n\n${"Revenue rose in every region. ".repeat(30)}`;
    replies = [round({ role: "assistant", content: long })];
    const out = await read(
      await run(
        [calcTool, askTool],
        [
          ["calculator", async () => "{}"],
          [ASK_USER_TOOL, runAsk],
        ],
      ),
    );
    expect(sent).toHaveLength(1);
    expect(out.text).toBe(long);
  });

  it("is never read on a turn that did not offer the question", async () => {
    replies = [round({ role: "assistant", content: "Which region do you mean?" })];
    const out = await read(await run([calcTool], [["calculator", async () => "{}"]]));
    expect(sent).toHaveLength(1);
    expect(out).toMatchObject({ text: "Which region do you mean?", asked: [] });
  });
});

describe("refusesTools", () => {
  it("knows the refusals of a model or server without tool calling", () => {
    expect(refusesTools(404, "No endpoints found that support tool use")).toBe(true);
    expect(refusesTools(400, "registry.ollama.ai/library/gemma:2b does not support tools")).toBe(
      true,
    );
    expect(refusesTools(400, '"auto" tool choice requires --enable-auto-tool-choice')).toBe(true);
    expect(refusesTools(404, "model not found")).toBe(false);
    expect(refusesTools(500, "tools exploded")).toBe(false);
  });
});

describe("who is offered the question", () => {
  const CHAT = readFileSync("src/routes/api/chat.ts", "utf8");
  const REGISTRY = readFileSync("src/utils/tools/registry.server.ts", "utf8");
  const PAGE = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("a signed-in person in Agent Chat, the agent's setting on; never the internal channel", () => {
    expect(CHAT).toContain("const personReading = !isInternalRun && !!authToken && agentAsks;");
    expect(CHAT).toContain("const offerAsk = personReading && body.askUser === true;");
    expect(CHAT).toContain("agentAsks = tools.clarifyingQuestions !== false;");
    expect(REGISTRY).toContain("if (overrides?.askUser && ctx.authToken && !ctx.scopeUserId) {");
    // Not a tool any caller can name: neither in the toggle list nor headless.
    const list = (src: string, start: string, end: string) => {
      const from = src.indexOf(start);
      const to = src.indexOf(end, from);
      expect(from).toBeGreaterThan(-1);
      expect(to).toBeGreaterThan(from);
      return src.slice(from, to);
    };
    const toolable = list(REGISTRY, "export const TOOLABLE_IDS", "] as const");
    expect(toolable).toContain('"calculator"');
    expect(toolable).not.toContain('"ask_user"');
    const headless = list(CHAT, "const HEADLESS_AGENT_TOOL_ALLOW", "]);");
    expect(headless).toContain('"calculator"');
    expect(headless).not.toContain("ask_user");
  });

  it("only Agent Chat asks for it, and not right after a question", () => {
    expect(PAGE).toContain("askUser: !askedLastTurn(opts.historySnapshot),");
    expect(CHAT).toContain("if (personReading && body.askUser === false) {");
  });
});
