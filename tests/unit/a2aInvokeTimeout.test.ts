// An A2A node waits as long as its Timeout says (R652).
//
// FOUND READING THE A2A NODE'S DOCS AGAINST /api/a2a (R652). The node offers
// a Timeout (240 s by default, up to 600 s), and since R633 the canvas applies
// it to its own call. The proxy in between had a fixed 60 s of its own:
//
// - a remote agent that took longer than a minute failed at 60 s whatever the
//   node said, as "Failed to reach remote agent: This operation was aborted";
// - a streamed answer was cut at 60 s while it was still arriving, because the
//   timer was cleared on every path but the stream's;
// - a run stopped on the canvas left the remote call going for the full limit.
//
// The route is driven through its handler with the network faked.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-652" } }, error: null }) },
  }),
}));

/** What the remote agent does with the request, settable per test. */
let remote: (signal: AbortSignal) => Promise<Response>;
const remoteSignals: AbortSignal[] = [];

vi.mock("@/utils/ssrfGuard.server", () => ({
  assertPublicUrl: async (raw: string) => ({ ok: true, url: new URL(raw) }),
  safeFetch: async (_url: string, init: { signal: AbortSignal }) => {
    remoteSignals.push(init.signal);
    return remote(init.signal);
  },
}));

import { a2aInvokeLimitMs, a2aTimeoutMessage } from "@/routes/api/a2a";

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;

beforeEach(async () => {
  process.env.SUPABASE_URL = "http://supabase.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "anon";
  remoteSignals.length = 0;
  const mod = (await import("@/routes/api/a2a")) as unknown as {
    Route: { options: { server: { handlers: { POST: Handler } } } };
  };
  POST = mod.Route.options.server.handlers.POST;
});
afterEach(() => {
  vi.useRealTimers();
});

const invoke = (body: Record<string, unknown>, signal?: AbortSignal) =>
  POST({
    request: new Request("http://app.test/api/a2a?action=invoke", {
      method: "POST",
      headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: "https://agent.example.com/rpc",
        message: { role: "user", parts: [{ kind: "text", text: "hello" }], messageId: "m1" },
        ...body,
      }),
      signal,
    }),
  });

/** A remote agent that answers after `ms`, or is cut off by the signal. */
const answersAfter = (ms: number, response: () => Response) => (signal: AbortSignal) =>
  new Promise<Response>((resolve, reject) => {
    const t = setTimeout(() => resolve(response()), ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("This operation was aborted", "AbortError"));
    });
  });
const taskReply = () =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { kind: "task", id: "t1", status: { state: "completed" }, artifacts: [] },
  });

describe("how long the proxy waits", () => {
  it("is the node's Timeout, held to the inspector's range, 240 s when unsent", () => {
    expect(a2aInvokeLimitMs(undefined)).toBe(240_000);
    expect(a2aInvokeLimitMs(90_000)).toBe(90_000);
    expect(a2aInvokeLimitMs(5_000_000)).toBe(600_000);
    expect(a2aInvokeLimitMs(-1)).toBe(240_000);
    expect(a2aInvokeLimitMs("300000")).toBe(240_000);
    expect(a2aTimeoutMessage(90_000)).toBe(
      "The remote agent did not answer within 90 s, the node's Timeout.",
    );
  });

  it("lets a remote agent answer after the old 60 s when the node allows it", async () => {
    vi.useFakeTimers();
    remote = answersAfter(75_000, taskReply);
    const pending = invoke({ timeoutMs: 120_000 });
    await vi.advanceTimersByTimeAsync(75_000);
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ task: { id: "t1" } });
  });

  it("answers 504 naming the limit when the node's Timeout runs out", async () => {
    vi.useFakeTimers();
    remote = answersAfter(200_000, taskReply);
    const pending = invoke({ timeoutMs: 30_000 });
    await vi.advanceTimersByTimeAsync(30_000);
    const res = await pending;
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({
      error: "The remote agent did not answer within 30 s, the node's Timeout.",
    });
  });

  it("drops the remote call when its caller leaves", async () => {
    remote = answersAfter(60_000, taskReply);
    const caller = new AbortController();
    const pending = invoke({ timeoutMs: 120_000 }, caller.signal);
    await new Promise((r) => setTimeout(r, 20));
    caller.abort();
    const res = await pending;
    expect(res.status).toBe(502);
    expect(remoteSignals[0].aborted).toBe(true);
  });
});

describe("a streamed answer", () => {
  it("is not cut at 60 s while it is still arriving", async () => {
    vi.useFakeTimers();
    const enc = new TextEncoder();
    let push!: (s: string) => void;
    let end!: () => void;
    remote = async (signal) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          push = (s) => c.enqueue(enc.encode(s));
          end = () => c.close();
          signal.addEventListener("abort", () => c.error(new Error("aborted")));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
    const res = await invoke({ stream: true, timeoutMs: 300_000 });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let seen = "";
    const frame = (n: number) =>
      `data: ${JSON.stringify({ result: { kind: "artifact-update", artifact: { parts: [{ kind: "text", text: `part${n}` }] } } })}\n\n`;
    // A frame every 30 s for 120 s: four times past the old cut-off.
    for (let n = 1; n <= 4; n++) {
      await vi.advanceTimersByTimeAsync(30_000);
      push(frame(n));
      const { value } = await reader.read();
      seen += dec.decode(value);
    }
    end();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      seen += dec.decode(value);
    }
    expect(seen).toContain("part4");
    expect(remoteSignals[0].aborted).toBe(false);
  });
});

describe("the canvas sends the node's Timeout, and says a timeout in words", () => {
  it("passes the same limit it applies itself", () => {
    const runtime = readFileSync("src/lib/swarmRuntime.ts", "utf8");
    expect(runtime).toContain("const callLimitMs = nodeCallTimeoutMs(node.data);");
    expect(runtime).toContain("AbortSignal.timeout(callLimitMs)");
    expect(runtime).toContain("timeoutMs: callLimitMs,");
  });

  it("reports a timeout by the limit, not as a bare abort", async () => {
    const { invokeAgent } = await import("@/lib/a2aClient");
    const fetchSpy = vi.fn(async (_u: string, init: { signal: AbortSignal; body: string }) => {
      expect(JSON.parse(init.body)).toMatchObject({ timeoutMs: 45_000 });
      throw new DOMException("signal timed out", "TimeoutError");
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const r = await invokeAgent({
        endpoint: "https://agent.example.com/rpc",
        message: { role: "user", parts: [{ kind: "text", text: "hi" }], messageId: "m" } as never,
        timeoutMs: 45_000,
        signal: new AbortController().signal,
      });
      expect(r).toEqual({
        ok: false,
        error: "The remote agent did not answer within 45 s, the node's Timeout.",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
