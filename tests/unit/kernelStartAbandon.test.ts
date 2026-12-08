// A notebook kernel that started and could not be reached is stopped (R650).
//
// FOUND IN R650, on 8080 after a rebuild: the gateway gave up creating the
// first kernel (28 s, the machine still busy after Docker restarted), the page
// said "Kernel connect timed out", and the next run started a second session.
// The first stayed "starting" with its container up, holding one of the
// owner's three session slots, until the idle reaper took it half an hour
// later. ServerRuntime.start() now stops the session it made when it fails.
import { afterEach, describe, expect, it, vi } from "vitest";

import { ServerRuntime } from "@/lib/serverRuntime";

afterEach(() => vi.unstubAllGlobals());

/** A websocket the test closes, as the gateway does when it refuses. */
class FakeSocket {
  static last: FakeSocket | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { reason: string; code: number }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  close() {
    this.closed = true;
  }
}

/** The runtime endpoint: start makes session-1, status says it is ready. */
function fakeServer(opts: { status?: string } = {}) {
  const calls: Record<string, unknown>[] = [];
  const fetchImpl = vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push(body);
    const reply =
      body.action === "start"
        ? { sessionId: "session-1", sessionToken: "tok", gatewayUrl: "ws://gateway" }
        : body.action === "status"
          ? { status: opts.status ?? "ready", sessionToken: "tok" }
          : { ok: true };
    return new Response(JSON.stringify(reply), { status: 200 });
  });
  return { calls, fetchImpl };
}

async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("a start that fails after the session exists", () => {
  it("stops that session when the gateway refuses the connection", async () => {
    const server = fakeServer();
    vi.stubGlobal("fetch", server.fetchImpl);
    vi.stubGlobal("WebSocket", FakeSocket);
    const statuses: { s: string; msg?: string }[] = [];
    const rt = new ServerRuntime(() => "user-token", "notebook-1");
    rt.onStatus = (s, msg) => statuses.push({ s, msg });

    const started = rt.start();
    // Let start reach connect(), then refuse as the gateway does.
    for (let i = 0; i < 20 && !FakeSocket.last; i++) await settle();
    const socket = FakeSocket.last!;
    socket.onclose!({
      reason:
        "kernel unavailable: http://172.18.0.6:8888 — The operation was aborted due to timeout",
      code: 4500,
    });
    await expect(started).rejects.toThrow(/kernel unavailable/);
    await settle();

    expect(server.calls.map((c) => c.action)).toEqual(["start", "status", "stop"]);
    expect(server.calls[2]).toEqual({ action: "stop", sessionId: "session-1" });
    expect(socket.closed).toBe(true);
    // The page is left with why the start failed. (A refusal closes the
    // socket first, which reports "stopped" as it always has.)
    expect(statuses.at(-1)?.s).toBe("error");
    expect(statuses.at(-1)?.msg).toMatch(/kernel unavailable/);
  });

  it("stops it when the session itself failed to start", async () => {
    const server = fakeServer({ status: "error" });
    vi.stubGlobal("fetch", server.fetchImpl);
    const rt = new ServerRuntime(() => "user-token", "notebook-1");
    await expect(rt.start()).rejects.toThrow("The runtime failed to start");
    await settle();
    expect(server.calls.at(-1)).toEqual({ action: "stop", sessionId: "session-1" });
  });

  it("stops nothing when the server never made a session", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        calls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ error: "user_limit", message: "limit" }), {
          status: 429,
        });
      }),
    );
    const rt = new ServerRuntime(() => "user-token", "notebook-1");
    await expect(rt.start()).rejects.toThrow("limit");
    await settle();
    expect(calls).toHaveLength(1);
  });

  it("does not stop it twice when the page stops the runtime afterwards", async () => {
    const server = fakeServer({ status: "error" });
    vi.stubGlobal("fetch", server.fetchImpl);
    const rt = new ServerRuntime(() => "user-token", "notebook-1");
    await rt.start().catch(() => {});
    await settle();
    await rt.stop();
    expect(server.calls.filter((c) => c.action === "stop")).toHaveLength(1);
  });
});
