// How much one chat turn asks of the database, and how long it waits for it.
//
// FOUND BY THE TEST TEAM ON AWS (2026-12-22): one turn made about 77 requests
// to the app's own database service, and a one-word reply took 14 seconds to
// begin and 8 more to end. Counted here through the real route, against a
// stand-in database: 41 requests for the plainest turn there is, and 19 waits
// one after another before the model was asked. The same checks each looked up
// the caller, their groups, the model rules and the provider's key again; every
// tool round waited for its usage row; and the reply was held open while its
// memory was written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Budget alerts are checked a moment after a turn, apart from it.
vi.mock("@/lib/email/budgetAlertTrigger.server", () => ({ budgetAlertsSoon: () => {} }));

import { nulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { Route } from "@/routes/api/chat";
import { readAhead, SHARED_FOR_MS, withSharedReads } from "@/utils/http/sharedReads.server";

const USER = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenOf = (user: string) =>
  [
    b64({ alg: "HS256", typ: "JWT" }),
    b64({ sub: user, exp: 4102444800, role: "authenticated", aud: "authenticated" }),
    Buffer.from("x".repeat(32)).toString("base64url"),
  ].join(".");

type Call = { method: string; url: string; body: string; step: number };
let calls: Call[] = [];
/** How many calls the longest chain of waits has had to sit through. */
let waited = 0;
let underWay = 0;
let caller = USER;
let agentTools: Record<string, unknown> = {};
let memory: Record<string, unknown> | null = null;
let slow: (url: string, body: string) => number = () => 4;
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  waited = 0;
  caller = USER;
  agentTools = {};
  memory = null;
  slow = () => 4;
  vi.stubEnv("SUPABASE_URL", "http://db.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "public");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  vi.stubEnv("OPENROUTER_API_KEY", "key");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = String(init?.body ?? "");
    const call = { method: init?.method ?? "GET", url, body, step: waited + 1 };
    calls.push(call);
    underWay++;
    await new Promise((r) => setTimeout(r, slow(url, body)));
    underWay--;
    waited = Math.max(waited, call.step);
    const one = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    const row = (r: unknown) =>
      r === null
        ? Response.json(
            { code: "PGRST116", details: "The result contains 0 rows" },
            { status: 406 },
          )
        : Response.json(one ? r : [r]);
    if (url.includes("/auth/v1/user")) return Response.json({ id: caller, aud: "authenticated" });
    if (url.includes("/rest/v1/agents?"))
      return row({
        name: "Friendly",
        tools: agentTools,
        n8n_webhook_url: null,
        temperature: 0.7,
        max_tokens: 500,
      });
    if (url.includes("/rest/v1/agent_memory_config")) return row(memory);
    if (url.includes("/rest/v1/")) return one ? row(null) : Response.json([]);
    if (url.includes("chat/completions") && JSON.parse(body).stream)
      return new Response(
        [
          'data: {"choices":[{"delta":{"content":"Hello."}}]}',
          'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}',
          "data: [DONE]",
          "",
        ].join("\n\n"),
      );
    if (url.includes("chat/completions"))
      return Response.json({
        choices: [{ message: { role: "assistant", content: "Hello." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      });
    return Response.json({ data: [] });
  }) as typeof fetch;
});
/** What runs on after a reply belongs to the turn that began it. */
async function settled() {
  for (let quiet = 0; quiet < 5; quiet = underWay ? 0 : quiet + 1)
    await new Promise((r) => setTimeout(r, 10));
}
afterEach(async () => {
  await settled();
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function turn(content: unknown = "Say hello"): Promise<Response> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { POST } = (Route as any).options.server.handlers;
  return POST({
    request: new Request("http://app.test/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tokenOf(caller)}` },
      body: JSON.stringify({
        agentId: AGENT,
        conversationId: "33333333-3333-4333-8333-333333333333",
        provider: "openrouter",
        model: "openai/gpt-4o-mini",
        askUser: true,
        messages: [{ role: "user", content }],
      }),
    }),
  });
}
const toDatabase = () => calls.filter((c) => c.url.startsWith("http://db.test"));
const toModel = () => calls.filter((c) => c.url.includes("chat/completions"));

describe("one plain chat turn", () => {
  it("asks for its settings once and at once, then asks the model", async () => {
    // Somebody else's turn first: the first one also loads the route's modules,
    // which on a busy machine spreads its calls out and counts as waiting.
    caller = "44444444-4444-4444-8444-444444444444";
    await (await turn()).text();
    await settled();
    caller = USER;
    calls = [];
    waited = 0;
    slow = () => 25;
    const res = await turn();
    expect(await res.text()).toContain("Hello.");
    // 19 before. Sign-in, the settings, two that need another's answer first,
    // the conversation's summary; a call that ends late can add one or two.
    expect(toModel()[0].step).toBeLessThanOrEqual(7);
    expect(toDatabase().length).toBeLessThanOrEqual(21);
    const reads = toDatabase()
      .filter((c) => c.method === "GET" && !/conversation_memory|messages/.test(c.url))
      .map((c) => c.url);
    // At most twice: as the caller, whom row-level security holds, and as the app.
    for (const url of new Set(reads))
      expect(reads.filter((u) => u === url).length, url).toBeLessThanOrEqual(2);
  });

  it("does not hold a reply from a tool round for that round's usage row", async () => {
    agentTools = { builtInTools: { calculator: true } };
    slow = (url, body) =>
      url.includes("execution_traces") && body.includes("tool-round") ? 1500 : 4;
    const started = Date.now();
    await (await turn()).text();
    expect(Date.now() - started).toBeLessThan(1400);
  });

  it("does not hold the reply open while its memory is written", async () => {
    memory = { ltm_enabled: true, ltm_auto_extract: true, stm_enabled: true, stm_summarize: true };
    slow = (url) => (url.includes("chat/completions") && toModel().length > 1 ? 1500 : 4);
    const started = Date.now();
    await (await turn()).text();
    expect(Date.now() - started).toBeLessThan(1400);
    // And it is still written.
    await vi.waitFor(() => expect(toModel().length).toBeGreaterThan(1), { timeout: 3000 });
  });

  it("says a guardrail's refusal without asking a model anything", async () => {
    agentTools = { guardrails: { allowedTopics: "zebra" } };
    const res = await turn();
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "GUARDRAIL_INPUT_BLOCKED" });
    expect(toModel()).toHaveLength(0);
    expect(waited).toBeLessThanOrEqual(8);
  });

  it("logs the wait before the model apart from the model's own", async () => {
    await (await turn()).text();
    const line = vi
      .mocked(console.log)
      .mock.calls.map((c) => String(c[0]))
      .find((l) => l.startsWith("[chat-turn] "))!;
    const logged = JSON.parse(line.slice("[chat-turn] ".length));
    expect(logged.before_model_ms).toBeGreaterThan(0);
    expect(logged.first_text_ms).toBeGreaterThanOrEqual(logged.before_model_ms);
  });

  // FOUND ON THE WAY: with personal data to redact, each part of a message with
  // documents was given the whole message.
  it("redacts a message's parts each for itself", async () => {
    agentTools = { guardrails: { piiMode: "redact" } };
    await (
      await turn([
        { type: "text", text: "File A: write to a@example.com" },
        { type: "text", text: "Summarise it" },
      ])
    ).text();
    const sent = JSON.parse(toModel()[0].body).messages.at(-1).content as string;
    expect(JSON.stringify(sent)).toContain("write to [REDACTED_EMAIL]");
    expect(JSON.stringify(sent).split("Summarise it")).toHaveLength(2);
  });
});

describe("what a request may share", () => {
  const get = (path: string, auth = "Bearer me", init: RequestInit = {}) =>
    nulSafeFetch(`http://db.test${path}`, { ...init, headers: { authorization: auth } });

  it("a settings read, whole, to each who asks", async () => {
    await withSharedReads(async () => {
      const [a, b] = await Promise.all([get("/rest/v1/user_roles"), get("/rest/v1/user_roles")]);
      expect([await a.json(), await b.json()]).toEqual([[], []]);
      expect(await (await get("/rest/v1/user_roles")).json()).toEqual([]);
    });
    expect(calls).toHaveLength(1);
  });

  it("never between two sign-ins, nor between two requests", async () => {
    await withSharedReads(async () => {
      await get("/rest/v1/user_roles", "Bearer me");
      await get("/rest/v1/user_roles", "Bearer you");
    });
    await withSharedReads(() => get("/rest/v1/user_roles"));
    await get("/rest/v1/user_roles");
    await get("/rest/v1/user_roles");
    expect(calls).toHaveLength(5);
  });

  it("never a person's data", async () => {
    await withSharedReads(async () => {
      for (const t of ["messages", "conversation_memory", "budget_settings", "user_dataset_rows"]) {
        await get(`/rest/v1/${t}`);
        await get(`/rest/v1/${t}`);
      }
    });
    expect(calls).toHaveLength(8);
  });

  it("not after a write, a failure or ten seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await withSharedReads(async () => {
        await get("/rest/v1/integrations");
        await get("/rest/v1/integrations", "Bearer me", { method: "PATCH", body: "{}" });
        await get("/rest/v1/integrations");
        expect(calls).toHaveLength(3);
        vi.setSystemTime(Date.now() + SHARED_FOR_MS);
        await get("/rest/v1/integrations");
        expect(calls).toHaveLength(4);
      });
    } finally {
      vi.useRealTimers();
    }
    const ok = globalThis.fetch;
    let n = 0;
    globalThis.fetch = (async () =>
      n++ === 0
        ? new Response("no", { status: 503 })
        : Response.json([1])) as unknown as typeof fetch;
    await withSharedReads(async () => {
      expect((await get("/rest/v1/agents")).status).toBe(503);
      expect((await get("/rest/v1/agents")).status).toBe(200);
    });
    globalThis.fetch = ok;
  });

  it("a read asked for ahead that fails is met by the code that needs it", async () => {
    await withSharedReads(async () => {
      readAhead(
        () => Promise.reject(new Error("gone")),
        () => {
          throw new Error("gone");
        },
        () => null,
      );
      expect((await get("/rest/v1/agents")).status).toBe(200);
    });
  });
});
