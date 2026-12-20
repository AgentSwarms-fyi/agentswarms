// What an agent is told when a tool cannot help.
//
// FOUND BY TESTERS, four ways of the same silence: web search with no key came
// back empty and the agent said nothing was found; an invalid ontology query
// named no field, and the model sent it seven times; ML predictions with no
// model was withheld without a word, and the reply implied one was possible;
// and an expired sign-in was answered as an agent that could not be read.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { inactiveTools, inactiveToolsNote, TOOL_NEEDS } from "@/lib/inactiveTools";
import { askPlanSchema } from "@/lib/ontology/catalog";
import { repeatedCalls } from "@/lib/repeatedCalls";
import { toolResultFailed } from "@/lib/toolResultFailed";
import type { AgentToolContext, ToolDef } from "@/utils/tools/registry.server";

const sent: { tools?: unknown[]; messages: { role: string; content: unknown }[] }[] = [];
let reply: (n: number) => Response = () => new Response("{}");

vi.mock("@/utils/ssrfGuard.server", () => ({
  SsrfRefusedError: class SsrfRefusedError extends Error {},
  providerFetch: vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return reply(sent.length);
  }),
}));

const { streamChatWithTools } = await import("@/utils/tools/loop.server");
const { queryProblems } = await import("@/utils/tools/ontology.server");
const { resolveAgentTools } = await import("@/utils/tools/registry.server");

beforeEach(() => {
  sent.length = 0;
});

describe("the same failing call, word for word", () => {
  const tool: ToolDef = {
    type: "function",
    function: { name: "ontology_query", description: "q", parameters: { type: "object" } },
  };
  const call = (args: string) =>
    Response.json({
      choices: [
        {
          message: {
            content: "",
            tool_calls: [
              { id: "c", type: "function", function: { name: "ontology_query", arguments: args } },
            ],
          },
        },
      ],
    });

  it("runs twice, is refused twice, and then the turn answers", async () => {
    const ran = vi.fn(async () => JSON.stringify({ error: "query.metric: Required." }));
    // The same arguments in another order are the same call.
    reply = (n) =>
      n <= 8 && sent.at(-1)?.tools
        ? call(n % 2 ? '{"a":1,"b":2}' : '{ "b": 2, "a": 1 }')
        : new Response("data: [DONE]\n\n");
    await streamChatWithTools({
      apiKey: "k",
      model: "m",
      userMessages: [{ role: "user", content: "How many customers?" }],
      tools: [tool],
      handlers: new Map([["ontology_query", ran]]),
      toolCtx: {} as AgentToolContext,
    });
    expect(ran).toHaveBeenCalledTimes(2);
    // Four rounds and the answer, not the eight rounds there are.
    expect(sent).toHaveLength(5);
    expect(JSON.stringify(sent[4].messages)).toMatch(/this exact call already failed 2 times/);
    expect(sent[4].tools).toBeUndefined();
  });

  it("is not refused when it is different, or worked", () => {
    const r = repeatedCalls();
    for (let i = 0; i < 5; i++) r.ran("t", "{}", true, "ok");
    expect(r.refusal("t", "{}")).toBeNull();
    r.ran("t", '{"a":1}', false, "no");
    r.ran("t", '{"a":1}', false, "no");
    expect(r.refusal("t", '{"a":2}')).toBeNull();
    expect(r.refusal("t", '{"a":1}')).toMatch(/Not run/);
    expect(r.stuck()).toBe(false);
  });
});

describe("an ontology query that is not valid", () => {
  it("names the field, and where in the query it is", () => {
    const p = askPlanSchema.safeParse({
      kind: "metric",
      explanation: "x",
      query: { objectType: "Customer", groupBy: [{ grain: "month" }] },
    });
    expect(p.success).toBe(false);
    const said = queryProblems(p.error!.issues);
    expect(said).toMatch(/query\.metric: /);
    expect(said).toMatch(/query\.groupBy\[0\]\.property: /);
  });
});

describe("a tool that is switched on with nothing behind it", () => {
  it("is named, with what it needs", () => {
    const asked = ["ml_predict", "sql_query", "calculator", "web_search"];
    const none = inactiveTools(asked, ["calculator", "web_search"]);
    expect(none.map((t) => t.id)).toEqual(["ml_predict", "sql_query"]);
    // A connected warehouse is enough for the SQL switch.
    expect(inactiveTools(["sql_query"], ["warehouse_query"])).toEqual([]);
    // Nothing was asked for by name, so nothing is missing.
    expect(inactiveTools(undefined, [])).toEqual([]);
    const note = inactiveToolsNote(none);
    expect(note).toMatch(/ML predictions: needs a trained model/);
    expect(note).toMatch(/Do not estimate, predict or answer from memory/);
    expect(inactiveToolsNote([])).toBe("");
  });

  it("counts a knowledge base with no graph as nothing to search a graph in", async () => {
    // FOUND IN A UI TEST: the switch said "with its graph built", and nothing
    // looked whether it was. The agent was given a search that finds nothing.
    const offered = async (entities: unknown, error: unknown = null) => {
      const answer = (table: string) =>
        table === "kb_graph_entities" ? { data: entities, error } : { data: [], error: null };
      const sb = {
        from: (table: string) => {
          const q: Record<string, unknown> = {
            maybeSingle: async () => ({ data: null, error: null }),
            then: (ok: (v: unknown) => unknown) => Promise.resolve(answer(table)).then(ok),
          };
          for (const m of ["select", "eq", "in", "is", "or", "limit", "order"]) q[m] = () => q;
          return q;
        },
      };
      const r = await resolveAgentTools({ sb, userId: "u" } as unknown as AgentToolContext, {
        enabledTools: ["kb_graph_search"],
        extraKbIds: ["6a0f7c0e-0000-4000-8000-000000000001"],
      });
      return { given: r.handlers.has("kb_graph_search"), missing: r.inactive.map((i) => i.id) };
    };
    expect(await offered([])).toEqual({ given: false, missing: ["kb_graph_search"] });
    expect(await offered([{ id: "e" }])).toEqual({ given: true, missing: [] });
    // Not being able to look is not the same as there being none.
    expect(await offered(null, { message: "down" })).toEqual({ given: true, missing: [] });
  });

  it("covers every switch whose tool the registry may withhold", () => {
    const reg = readFileSync("src/utils/tools/registry.server.ts", "utf8");
    const always = ["calculator", "datetime", "weather", "web_search", "web_browse"];
    const ids = [...reg.matchAll(/if \(allows\("([a-z0-9_]+)"\)\)/g)].map((m) => m[1]);
    for (const id of new Set(ids)) {
      if (always.includes(id) || id.startsWith("memory_")) continue;
      expect(Object.keys(TOOL_NEEDS), id).toContain(id);
      for (const f of TOOL_NEEDS[id].functions) expect(reg, f).toContain(f);
    }
  });

  it("is said beside its switch in the agent builder, by the same rules as a turn", () => {
    const fn = readFileSync("src/utils/agents/toolReadiness.functions.ts", "utf8");
    expect(fn).toContain("await resolveAgentTools(ctx, {");
    const form = readFileSync("src/components/agents/AgentForm.tsx", "utf8");
    expect(form).toMatch(/isEnabled && missingFor\.has\(tool\.id\) && \(\s*<ToolMissing/);
  });

  it("reaches a turn left with no tool at all", () => {
    const chat = readFileSync("src/routes/api/chat.ts", "utf8");
    expect(chat).toMatch(
      /resolved\.tools\.length === 0 && resolved\.inactive\.length > 0\)\s*effectiveSystemPrompt = \[effectiveSystemPrompt, resolved\.guidance\]/,
    );
  });
});

describe("web search with no provider key", () => {
  it("is not configured, which is not the same as nothing found", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ AbstractText: "", RelatedTopics: [] }));
    const { runWebSearch } = await import("@/utils/tools/registry.server");
    const was = process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    const none = { data: null, error: null };
    const q: Record<string, unknown> = { maybeSingle: async () => none };
    for (const m of ["select", "eq", "limit", "order", "or", "in"]) q[m] = () => q;
    const out = await runWebSearch(
      { sb: { from: () => q }, userId: "u" } as unknown as AgentToolContext,
      { query: "latest wheat prices" },
    );
    if (was !== undefined) process.env.FIRECRAWL_API_KEY = was;
    vi.unstubAllGlobals();
    expect(toolResultFailed(out)).toBe(true);
    expect(out).toMatch(/web search is not\s*configured/);
    expect(out).toMatch(/Firecrawl or Tavily key can be added under Integrations/);
  });
});

describe("an expired sign-in in Agent Chat", () => {
  it("is a 401 before anything is read for nobody", () => {
    const chat = readFileSync("src/routes/api/chat.ts", "utf8");
    expect(chat).toMatch(
      /if \(failed\) return failed;[\s\S]{0,400}if \(error\) return \{ refused: true \};/,
    );
    const at = chat.indexOf('"refused" in caller');
    expect(chat.slice(at, at + 500)).toMatch(/status: 401/);
    expect(at).toBeLessThan(chat.indexOf("const refusal = agentConfigRefusal(read);"));
  });
});
