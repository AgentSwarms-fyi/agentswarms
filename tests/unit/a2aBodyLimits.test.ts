// R671: the A2A proxy reads what a remote server sends with a size and a time.
//
// FOUND READING /api/a2a AGAINST THE a2a_remote GUIDE. Every body a remote
// server sent was read whole with .text() or .json(). Both agent-card reads
// and the refusal read cleared their timer before reading, so a server the
// caller names could send a card or an error that never ends, and the
// process kept reading and keeping it for as long as the caller stayed.
//
// The route is driven through its handler with the network faked.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-671" } }, error: null }) },
  }),
}));

let remote: (url: string, signal: AbortSignal) => Promise<Response>;
const asked: string[] = [];

vi.mock("@/utils/ssrfGuard.server", () => ({
  assertPublicUrl: async (raw: string) => ({ ok: true, url: new URL(raw) }),
  safeFetch: async (url: string, init: { signal: AbortSignal }) => {
    asked.push(url);
    return remote(url, init.signal);
  },
}));

import { readTextPrefix } from "@/utils/http/readTextPrefix";
import { A2A_CARD_MAX_CHARS } from "@/routes/api/a2a";

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;

beforeEach(async () => {
  process.env.SUPABASE_URL = "http://supabase.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "anon";
  asked.length = 0;
  const mod = (await import("@/routes/api/a2a")) as unknown as {
    Route: { options: { server: { handlers: { POST: Handler } } } };
  };
  POST = mod.Route.options.server.handlers.POST;
});
afterEach(() => {
  vi.useRealTimers();
});

const call = (action: string, body: Record<string, unknown>) =>
  POST({
    request: new Request(`http://app.test/api/a2a?action=${action}`, {
      method: "POST",
      headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
const invoke = (body: Record<string, unknown> = {}) =>
  call("invoke", {
    endpoint: "https://agent.example.com/rpc",
    message: { role: "user", parts: [{ kind: "text", text: "hello" }], messageId: "m1" },
    ...body,
  });

const enc = new TextEncoder();

/** A body that sends `chunk` for as long as it is read, and counts the reads. */
function endless(chunk: string, signal?: AbortSignal) {
  const state = { pulls: 0, cancelled: false };
  const bytes = enc.encode(chunk);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      signal?.addEventListener("abort", () => c.error(new Error("aborted")));
    },
    pull(c) {
      state.pulls++;
      c.enqueue(bytes);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

/** A body that sends nothing and never ends, until its signal aborts it. */
function stalled(signal: AbortSignal) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      signal.addEventListener("abort", () => c.error(new Error("aborted")));
    },
  });
}

describe("readTextPrefix", () => {
  it("stops past the cap on a body that never ends, and lets it go", async () => {
    const { stream, state } = endless("x".repeat(1000));
    const r = await readTextPrefix(new Response(stream), 2500);
    expect(r).toEqual({ text: "x".repeat(2500), complete: false });
    expect(state.pulls).toBeLessThan(6);
    expect(state.cancelled).toBe(true);
  });

  it("returns a body that ends within the cap whole", async () => {
    expect(await readTextPrefix(new Response("héllo"), 100)).toEqual({
      text: "héllo",
      complete: true,
    });
    expect(await readTextPrefix(new Response(null), 100)).toEqual({ text: "", complete: true });
  });

  it("returns what arrived when the body breaks off", async () => {
    let fail!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode("partial"));
        fail = () => c.error(new Error("reset"));
      },
    });
    const pending = readTextPrefix(new Response(stream), 100);
    await new Promise((r) => setTimeout(r, 5));
    fail();
    expect(await pending).toEqual({ text: "partial", complete: false });
  });
});

describe("a refusal from the remote agent", () => {
  it("quotes 400 characters of a body that never ends, and answers", async () => {
    const { stream, state } = endless("E".repeat(4096));
    remote = async () => new Response(stream, { status: 500 });
    const res = await invoke();
    expect(res.status).toBe(502);
    const { error } = (await res.json()) as { error: string };
    expect(error).toBe(`Remote agent returned 500: ${"E".repeat(400)}`);
    expect(state.cancelled).toBe(true);
  });

  it("is still under the node's Timeout while its body is read", async () => {
    vi.useFakeTimers();
    remote = async (_u, signal) => new Response(stalled(signal), { status: 503 });
    const pending = invoke({ timeoutMs: 30_000 });
    await vi.advanceTimersByTimeAsync(30_000);
    const res = await pending;
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Remote agent returned 503" });
  });
});

describe("an answer", () => {
  it("over 16 MB is refused rather than held", async () => {
    const { stream, state } = endless("y".repeat(1024 * 1024));
    remote = async () => new Response(stream, { headers: { "Content-Type": "application/json" } });
    const res = await invoke();
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /^The remote agent's answer is larger than 16 MB\. If its card says it streams, turn on Stream responses\.$/,
    );
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBeLessThan(20);
  });

  it("that stalls is late, by the node's Timeout", async () => {
    vi.useFakeTimers();
    remote = async (_u, signal) =>
      new Response(stalled(signal), { headers: { "Content-Type": "application/json" } });
    const pending = invoke({ timeoutMs: 30_000 });
    await vi.advanceTimersByTimeAsync(30_000);
    const res = await pending;
    expect(res.status).toBe(504);
  });

  it("that is whole still comes back as before", async () => {
    remote = async () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: { kind: "task", id: "t1", status: { state: "completed" }, artifacts: [] },
      });
    const res = await invoke();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ task: { id: "t1" } });
  });
});

describe("an agent card", () => {
  it("that never ends is refused at 256 KB at every address tried", async () => {
    const states: { cancelled: boolean }[] = [];
    remote = async () => {
      const { stream, state } = endless("{".repeat(64 * 1024));
      states.push(state);
      return new Response(stream);
    };
    const res = await call("discover", { endpoint: "https://agent.example.com" });
    expect(res.status).toBe(502);
    const { error } = (await res.json()) as { error: string };
    expect(error).toContain("is larger than an Agent Card can be (256 KB)");
    expect(asked.length).toBeGreaterThan(1);
    expect(states.every((s) => s.cancelled)).toBe(true);
    expect(A2A_CARD_MAX_CHARS).toBe(256 * 1024);
  });

  it("that stalls gives up at 10 s, as the guide says", async () => {
    vi.useFakeTimers();
    remote = async (_u, signal) => new Response(stalled(signal));
    const pending = call("discover", {
      endpoint: "https://agent.example.com/.well-known/agent.json",
    });
    await vi.advanceTimersByTimeAsync(10_000 * 4);
    const res = await pending;
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain("did not arrive within 10 s");
  });

  it("is read the same way when an invoke is given the card's address", async () => {
    const { stream } = endless("{".repeat(64 * 1024));
    remote = async () => new Response(stream);
    const res = await invoke({ endpoint: "https://agent.example.com/.well-known/agent-card.json" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain(
      "is larger than an Agent Card can be (256 KB)",
    );
  });

  it("that is valid still discovers as before", async () => {
    remote = async () =>
      Response.json({ name: "Echo", url: "https://agent.example.com/rpc", skills: [] });
    const res = await call("discover", { endpoint: "https://agent.example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ card: { name: "Echo" } });
  });
});

describe("the proxy's source", () => {
  it("reads no remote body whole", () => {
    const src = readFileSync("src/routes/api/a2a.ts", "utf8");
    expect(src).not.toMatch(/\b(r|upstream)\.(text|json)\(\)/);
    // Each timer is cleared after its read, not before it.
    expect(src).toMatch(
      /const card = await readCard\(r, candidate, ctrl\.signal\);\s+clearTimeout\(t\);/,
    );
    expect(src).toMatch(
      /const read = await readCard\(r, v\.url\.href, ctrl\.signal\);\s+clearTimeout\(t\);/,
    );
    expect(src).toMatch(
      /await readTextPrefix\(upstream, A2A_ERROR_QUOTE_CHARS\);\s+clearTimeout\(timeout\);/,
    );
    expect(src).toMatch(
      /await readTextPrefix\(upstream, A2A_RESULT_MAX_CHARS\);\s+clearTimeout\(timeout\);/,
    );
  });
});
