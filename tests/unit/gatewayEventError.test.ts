// A gateway call whose model fails after the chat route's early headers says
// so, and falls back when nothing has reached the caller (R651).
//
// FOUND READING THE GATEWAY GUIDE AGAINST THE CODE (R651). With
// EARLY_HEADERS_AFTER_MS set (deploy/aws sets 45 s behind CloudFront), a chat
// turn not ready in time is answered 200 at once and its failure arrives as
// `event: error` with the status it would have had (R481). Every browser
// reader of /api/chat handles that event; the gateway, which reads the same
// stream on the internal channel, did not:
//
// - a collected (non-streamed) call answered 200 with empty content and
//   finish_reason "stop", and the key's fallback chain never ran;
// - a streamed call ended with an empty "stop" chunk and was audited as a
//   success.
//
// Also here: a conversation over the chat route's limits (413) answered 502,
// which OpenAI SDKs retry by themselves; a spent budget read as "the provider
// reports exhausted credits" and was retried on the next model; and an agent
// name went into ILIKE unescaped, so `_` and `%` were wildcards.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const audits: { action: string; detail?: Record<string, unknown> }[] = [];

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({
  auditEvent: (e: { action: string; detail?: Record<string, unknown> }) => audits.push(e),
}));
vi.mock("@/utils/budgetGuard.server", () => ({
  getBudgetDecision: async () => ({ over: false }),
  budgetMessage: () => "",
}));
vi.mock("@/utils/internalOrigin.server", () => ({
  internalRunSecret: () => "internal-secret",
  resolveInternalOrigin: () => "http://app.internal",
}));
vi.mock("@/utils/notebookRuntime/config.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/notebookRuntime/config.server")>()),
  getPlatformResources: async () => ({ gatewayFallbackModels: [], gatewayRateLimitPerMin: 60 }),
}));
vi.mock("@/utils/rateLimit.server", () => ({ rateLimitedGlobal: async () => false }));
vi.mock("@/utils/gateway/cache.server", () => ({
  cacheSettings: async () => ({ similarity: 0.97, ttlHours: 24, maxTemperature: 0.3 }),
  lookupCached: async () => ({ hit: null, embedding: null }),
  recordCacheHit: () => {},
  storeCached: () => {},
}));

import {
  UpstreamEventError,
  adaptUpstreamSse,
  collectUpstreamSse,
  mapUpstreamFailure,
  runGatewayCompletion,
  worthAnotherModel,
  type GatewayKeyRow,
} from "@/utils/gateway/api.server";
import { agentNamePattern } from "@/utils/gateway/keys";
import { envGatewayFallbackModels } from "@/utils/notebookRuntime/config.server";

const enc = new TextEncoder();
const streamOf = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
const text = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
/** What withEarlyHeaders sends for a turn that failed after its headers went. */
const lateFailure = (error: string, status: number) =>
  `: waiting\n\n: waiting\n\nevent: error\ndata: ${JSON.stringify({ error, status })}\n\n`;
const answer = (content: string) =>
  `${text(content)}event: cost\ndata: ${JSON.stringify({ tokensIn: 12, tokensOut: 3, costUsd: 0.0001 })}\n\ndata: [DONE]\n\n`;

const META = {
  id: "chatcmpl-r651",
  model: "openrouter/openai/gpt-4o-mini",
  created: 1,
  includeUsage: true,
  traceId: "t651",
  fallbackFrom: null,
};

async function drain(s: ReadableStream<Uint8Array>): Promise<string> {
  const reader = s.getReader();
  const dec = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out += dec.decode(value, { stream: true });
  }
}

describe("an error event in the platform's stream", () => {
  it("ends a streamed answer with an OpenAI error in the status's own code, not an empty stop", async () => {
    const summaries: { ended: string; error?: string }[] = [];
    const out = await drain(
      adaptUpstreamSse(streamOf(lateFailure("Provider is rate limiting", 429)), META, (s) =>
        summaries.push(s),
      ),
    );
    expect(out).toContain('"code":"rate_limit_exceeded"');
    expect(out).toContain("Provider is rate limiting");
    expect(out).not.toContain('"finish_reason":"stop"');
    expect(summaries).toEqual([
      expect.objectContaining({ ended: "failed", error: "Provider is rate limiting" }),
    ]);
  });

  it("fails a collected answer with the status, and says whether any text came first", async () => {
    const before = await collectUpstreamSse(streamOf(lateFailure("Bad gateway", 502)), META).catch(
      (e: unknown) => e,
    );
    expect(before).toBeInstanceOf(UpstreamEventError);
    expect(before).toMatchObject({ status: 502, afterText: false, message: "Bad gateway" });

    const after = await collectUpstreamSse(
      streamOf(text("Half an answer") + lateFailure("Stream broke", 502)),
      META,
    ).catch((e: unknown) => e);
    expect(after).toMatchObject({ status: 502, afterText: true });
  });

  it("keeps a default message and status when the event carries none", async () => {
    const e = await collectUpstreamSse(streamOf("event: error\ndata: {}\n\n"), META).catch(
      (x: unknown) => x,
    );
    expect(e).toMatchObject({ status: 502, message: "The model call failed" });
  });
});

describe("how a chat route failure reads to an OpenAI client", () => {
  it("answers a conversation over the limits as the caller's mistake, which SDKs do not retry", () => {
    const body = JSON.stringify({
      error: "conversation_too_large",
      message: "Conversations are limited to 200 messages and 500k characters.",
    });
    expect(mapUpstreamFailure(413, body)).toEqual({
      status: 400,
      code: "invalid_request_error",
      message: "Conversations are limited to 200 messages and 500k characters.",
    });
    expect(mapUpstreamFailure(422, "Unprocessable").status).toBe(400);
  });

  it("answers a spent budget as insufficient_quota, and never tries another model for it", () => {
    const mapped = mapUpstreamFailure(
      402,
      JSON.stringify({ error: "budget_exceeded", message: "Monthly budget reached." }),
    );
    expect(mapped).toMatchObject({ status: 429, code: "insufficient_quota" });
    expect(worthAnotherModel(402, mapped, 0)).toBe(false);
  });

  it("still tries the next model for a provider failure, and skips a forbidden fallback", () => {
    expect(worthAnotherModel(429, mapUpstreamFailure(429, ""), 0)).toBe(true);
    expect(worthAnotherModel(402, mapUpstreamFailure(402, "no credits"), 0)).toBe(true);
    const forbidden = mapUpstreamFailure(403, JSON.stringify({ error: "model_not_allowed" }));
    expect(worthAnotherModel(403, forbidden, 0)).toBe(false);
    expect(worthAnotherModel(403, forbidden, 1)).toBe(true);
  });
});

describe("agent:<name> finds that name, case ignored, with no wildcards", () => {
  it("escapes LIKE's own characters", () => {
    expect(agentNamePattern("support_bot")).toBe("support\\_bot");
    expect(agentNamePattern("50% off")).toBe("50\\% off");
    expect(agentNamePattern("a\\b")).toBe("a\\\\b");
    expect(agentNamePattern("Support triage")).toBe("Support triage");
  });

  it("is what the lookup uses", () => {
    const src = readFileSync("src/utils/gateway/api.server.ts", "utf8");
    expect(src).toContain('q.ilike("name", agentNamePattern(parsed.ref))');
  });
});

describe("a collected call through the gateway", () => {
  const KEY: GatewayKeyRow = {
    id: "00000000-0000-4000-8000-000000000651",
    user_id: "00000000-0000-4000-8000-0000000000aa",
    name: "R651 key",
    scopes: ["models"],
    agent_ids: [],
    model_allow: [],
    semantic_model_ids: [],
    fallback_models: ["openrouter/google/gemini-2.5-flash"],
    semantic_cache: false,
    rate_limit_per_min: null,
    is_active: true,
    expires_at: null,
    revoked_at: null,
    use_count: 0,
  };
  const asked: string[] = [];

  function serve(...bodies: string[]) {
    const queue = [...bodies];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const sent = JSON.parse(init.body) as { provider: string; model: string };
        asked.push(`${sent.provider}/${sent.model}`);
        return new Response(streamOf(queue.shift() ?? ""), {
          status: 200,
          headers: { "Content-Type": "text/event-stream", "X-Early-Headers": "1" },
        });
      }),
    );
  }

  const call = (key: GatewayKeyRow, stream = false) =>
    runGatewayCompletion({
      request: new Request("http://gw.test/api/v1/chat/completions", { method: "POST" }),
      key,
      body: {
        model: "openrouter/openai/gpt-4o-mini",
        stream,
        messages: [{ role: "user", content: "What is a lakehouse?" }],
      },
    });

  beforeEach(() => {
    audits.length = 0;
    asked.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back down the key's chain when the first model failed after the early headers", async () => {
    serve(lateFailure("Provider is rate limiting", 429), answer("A lake with tables."));
    const res = await call(KEY);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      model: string;
      choices: { message: { content: string } }[];
      agentswarms: { fallback_from: string | null };
    };
    expect(asked).toEqual(["openrouter/openai/gpt-4o-mini", "openrouter/google/gemini-2.5-flash"]);
    expect(body.model).toBe("openrouter/google/gemini-2.5-flash");
    expect(body.choices[0].message.content).toBe("A lake with tables.");
    expect(body.agentswarms.fallback_from).toBe("openrouter/openai/gpt-4o-mini");
    expect(res.headers.get("X-Gateway-Fallback")).toBe("true");
    expect(audits.find((a) => a.action === "gateway.fallback")?.detail).toMatchObject({
      from: "openrouter/openai/gpt-4o-mini",
      to: "openrouter/google/gemini-2.5-flash",
      status: "429",
    });
  });

  it("answers the failure in OpenAI's shape when nothing is left to try", async () => {
    serve(lateFailure("Provider is rate limiting", 429));
    const res = await call({ ...KEY, fallback_models: [] });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: { code: "rate_limit_exceeded", message: "Provider is rate limiting" },
    });
    const chat = audits.find((a) => a.action === "gateway.chat");
    expect(chat?.detail).toMatchObject({
      status: "error",
      candidates_tried: ["openrouter/openai/gpt-4o-mini"],
    });
  });

  it("does not ask another model once part of the answer had arrived", async () => {
    serve(text("Half") + lateFailure("Stream broke", 502), answer("unused"));
    const res = await call(KEY);
    expect(res.status).toBe(502);
    expect(asked).toEqual(["openrouter/openai/gpt-4o-mini"]);
  });

  it("audits a streamed call that failed after the early headers as an error, with why", async () => {
    serve(lateFailure("Provider is rate limiting", 429));
    const res = await call(KEY, true);
    const out = await drain(res.body!);
    expect(out).toContain('"code":"rate_limit_exceeded"');
    await new Promise((r) => setTimeout(r, 5));
    expect(audits.find((a) => a.action === "gateway.chat")?.detail).toMatchObject({
      status: "error",
      error: "Provider is rate limiting",
    });
  });
});

describe("the Admin fallback chain shows the one the server sets", () => {
  it("reads AI_GATEWAY_FALLBACK_MODELS as a list", () => {
    expect(
      envGatewayFallbackModels({
        AI_GATEWAY_FALLBACK_MODELS: " openrouter/a , ,openrouter/b ",
      } as NodeJS.ProcessEnv),
    ).toEqual(["openrouter/a", "openrouter/b"]);
    expect(envGatewayFallbackModels({} as NodeJS.ProcessEnv)).toEqual([]);
  });

  it("offers it only while no chain has been saved, and the box says so", () => {
    const admin = readFileSync("src/utils/notebookRuntimeAdmin.functions.ts", "utf8");
    expect(admin).toContain(
      "gatewayFallbackEnv: row?.gateway_fallback_models == null ? envGatewayFallbackModels() : []",
    );
    const tab = readFileSync("src/components/admin/RuntimeTab.tsx", "utf8");
    expect(tab).toContain("(AI_GATEWAY_FALLBACK_MODELS), which calls use until a chain is saved");
    expect(tab).toContain('{state?.gatewayFallbackEnv.length ? "" : " Empty = none."}');
  });
});

describe("the Create a gateway key form says what the server would refuse", () => {
  const ok = { name: "Support bot", rateLimit: "", budget: "", fallbacks: [], patterns: [] };

  it("passes a form within the limits, empty optional fields included", async () => {
    const { keyFormProblem } = await import("@/components/gateway/GatewayApiCard");
    expect(keyFormProblem(ok)).toBeNull();
    expect(keyFormProblem({ ...ok, rateLimit: "100000", budget: "0" })).toBeNull();
  });

  it("names each limit in words", async () => {
    const { keyFormProblem } = await import("@/components/gateway/GatewayApiCard");
    expect(keyFormProblem({ ...ok, name: "x".repeat(81) })).toMatch(/at most 80 characters/);
    expect(keyFormProblem({ ...ok, rateLimit: "0" })).toMatch(/whole number from 1 to 100,000/);
    expect(keyFormProblem({ ...ok, rateLimit: "1.5" })).toMatch(/whole number/);
    expect(keyFormProblem({ ...ok, budget: "-1" })).toMatch(/from 0 to 1,000,000 USD/);
    const eleven = Array.from({ length: 11 }, (_, i) => `openrouter/m${i}`);
    expect(keyFormProblem({ ...ok, fallbacks: eleven })).toBe(
      "The fallback chain takes up to 10 models; it lists 11.",
    );
    expect(keyFormProblem({ ...ok, patterns: [`openrouter/${"m".repeat(160)}`] })).toMatch(
      /at most 160 characters/,
    );
  });
});
