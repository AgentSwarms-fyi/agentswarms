// Server-side proxy for the A2A (Agent-to-Agent) protocol.
//
// Two actions:
//   - discover: GET <endpoint>/.well-known/agent-card.json, validates shape
//   - invoke:   POST JSON-RPC message/send (or message/stream) to the remote
//               A2A server, optionally forwarding the user-supplied auth header.
//
// Why a proxy:
//   1) Browser CORS — most A2A servers don't set permissive CORS headers.
//   2) SSRF protection — we block requests to private/internal hostnames.
//   3) Centralised auth — only signed-in users may invoke.

import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { AgentCard, A2AMessage, Task } from "@/lib/a2aClient";
import { assertPublicUrl, safeFetch } from "@/utils/ssrfGuard.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import { CallerCheckFailed, checkFailed } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { withSseHeartbeat } from "@/utils/sse.server";
import { nodeCallTimeoutMs } from "@/lib/swarmGraph";
import { readTextPrefix } from "@/utils/http/readTextPrefix";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

/**
 * How long one invoke may take: the node's Timeout, held to the inspector's
 * range, or the node default (240 s) when the caller sends none.
 *
 * R652: this was a fixed 60 s, under the node's own default of 240 s, so the
 * Timeout an A2A node offers never applied past a minute, and a streamed
 * answer was cut at 60 s however much it was still sending: the timer was
 * cleared on every path but the stream's.
 */
export function a2aInvokeLimitMs(timeoutMs: unknown): number {
  return nodeCallTimeoutMs({ nodeTimeoutMs: typeof timeoutMs === "number" ? timeoutMs : null });
}

/** What a caller is told when the remote agent outlasts the limit. */
export function a2aTimeoutMessage(limitMs: number): string {
  return `The remote agent did not answer within ${Math.round(limitMs / 1000)} s, the node's Timeout.`;
}

// R671 FOUND reading this proxy against the a2a_remote guide: every body a
// remote server sent was read with .text() or .json(), whole and in memory.
// The two agent-card reads and the error read also cleared their timer
// FIRST, so nothing bounded them at all: a server the caller names could send
// a card or an error that never ends, and this process kept reading and
// keeping it for as long as the caller stayed. Each read now has a size, and
// its timer runs until the read is done.
/** An agent card is a few kilobytes; nothing past this is one. */
export const A2A_CARD_MAX_CHARS = 256 * 1024;
/** A remote agent's whole answer, held here to pass back in one piece. */
export const A2A_RESULT_MAX_CHARS = 16 * 1024 * 1024;
/** What a refusal's message quotes of the remote's body. */
const A2A_ERROR_QUOTE_CHARS = 400;

/**
 * Read an agent card under the timer already running on `signal`: the parsed
 * JSON, or why there is none.
 */
async function readCard(
  r: Response,
  at: string,
  signal: AbortSignal,
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  const { text, complete } = await readTextPrefix(r, A2A_CARD_MAX_CHARS);
  if (!complete) {
    if (signal.aborted)
      return { ok: false, error: `Agent card at ${at} did not arrive within 10 s` };
    if (text.length >= A2A_CARD_MAX_CHARS) {
      return {
        ok: false,
        error: `Response from ${at} is larger than an Agent Card can be (256 KB)`,
      };
    }
    return { ok: false, error: `Agent card at ${at} broke off before it ended` };
  }
  try {
    return { ok: true, json: JSON.parse(text) };
  } catch {
    return { ok: true, json: null };
  }
}

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders, ...extraHeaders },
  });
}

async function getUserId(request: Request): Promise<string | null | CallerCheckFailed> {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const sb = createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    }),
  );
  const { data, error } = await sb.auth.getClaims(token);
  const failed = checkFailed(error);
  if (failed) return failed;
  return data?.claims?.sub ?? null;
}

// ───────────────────── SSRF guard ─────────────────────
// Delegated to utils/ssrfGuard.server. This file used to carry its own
// hostname check, and the copy had fallen behind the original in ways that
// mattered:
//
//   * NO DNS RESOLUTION. It matched on the literal hostname, so a name whose
//     A record points at 169.254.169.254 sailed through — and this endpoint
//     RETURNS the upstream body to the caller, making that a read of cloud
//     instance metadata, which hands out the host's IAM credentials.
//   * NO REDIRECT VALIDATION. All three fetches followed redirects by default,
//     so a public URL could 302 into the same place.
//   * ::ffff:a9fe:a9fe — the compressed IPv4-mapped spelling of
//     169.254.169.254 — was not recognised. The canonical guard documents this
//     exact case as a bug it already found and fixed; the copy never got it.
//   * Missing the unspecified address (::) and CGNAT (100.64.0.0/10).
//
// blockPrivate: true keeps THIS route's stricter policy. The shared guard
// permits ordinary private networks by default because self-hosted model
// servers and in-cluster MCP live there; a proxy that returns the response to
// a browser is a different proposition, and refusing them here is what the
// inline version did.
const A2A_FETCH = { blockPrivate: true, maxRedirects: 3 } as const;

async function validateRemoteUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const r = await assertPublicUrl(rawUrl, { blockPrivate: true });
  return r.ok ? r : { ok: false, error: r.error };
}

// ───────────────────── Discovery ─────────────────────
function looksLikeAgentCard(x: unknown): x is AgentCard {
  if (!x || typeof x !== "object") return false;
  const c = x as Record<string, unknown>;
  // Required by both legacy and current A2A spec: name + url + skills[].
  // version/capabilities are sometimes omitted by minimal servers — accept anyway.
  return typeof c.name === "string" && typeof c.url === "string" && Array.isArray(c.skills);
}

async function handleDiscover(payload: { endpoint?: string }): Promise<Response> {
  if (!payload.endpoint) return jsonResponse({ error: "endpoint is required" }, 400);
  const v = await validateRemoteUrl(payload.endpoint);
  if (!v.ok) return jsonResponse({ error: v.error }, 400);

  // The card may live at one of several well-known paths. The current A2A spec
  // uses /.well-known/agent-card.json, but many deployed servers (and the
  // a2aprotocol.ai validator) still use /.well-known/agent.json.
  // If the user pasted an exact card URL, try that exact URL first, then its
  // sibling filename in the same directory, then fall back to base/root paths.
  const candidates: string[] = [];
  const base = v.url;
  const baseHref = base.href.replace(/[?#].*$/, "").replace(/\/$/, "");
  const wellKnownNames = ["agent-card.json", "agent.json"];
  const pushCandidate = (candidate: string) => {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  };
  const exactCardMatch = base.pathname.match(/^(.*\/\.well-known\/)(agent(?:-card)?\.json)$/i);

  // 1) If the user pasted the full card URL, hit it directly first and then
  // try the sibling filename in the same directory.
  if (exactCardMatch) {
    pushCandidate(base.href);
    const siblingName = exactCardMatch[2] === "agent-card.json" ? "agent.json" : "agent-card.json";
    pushCandidate(new URL(`${exactCardMatch[1]}${siblingName}`, base.origin).href);
  }

  // 2) If the pasted URL was not an exact card URL, treat it as the agent base.
  if (!exactCardMatch) {
    for (const name of wellKnownNames) {
      pushCandidate(`${baseHref}/.well-known/${name}`);
    }
  }

  // 3) Fall back to the host root /.well-known/<name>.
  for (const name of wellKnownNames) {
    pushCandidate(`${base.origin}/.well-known/${name}`);
  }

  let lastError = "Agent card not found";
  for (const candidate of candidates) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const r = await safeFetch(candidate, {
        ...A2A_FETCH,
        method: "GET",
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
      if (!r.ok) {
        clearTimeout(t);
        r.body?.cancel().catch(() => {});
        lastError = `Agent card fetch failed at ${candidate} (${r.status})`;
        continue;
      }
      // R671: the 10 s and a size cover the body too.
      const card = await readCard(r, candidate, ctrl.signal);
      clearTimeout(t);
      if (!card.ok) {
        lastError = card.error;
        continue;
      }
      const json = card.json;
      if (!looksLikeAgentCard(json)) {
        lastError = `Response from ${candidate} is not a valid Agent Card (missing required fields)`;
        continue;
      }
      return jsonResponse({ card: json });
    } catch (e) {
      clearTimeout(t);
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return jsonResponse({ error: `${lastError}. Tried: ${candidates.join(", ")}` }, 502);
}

// ───────────────────── Invocation ─────────────────────
interface InvokePayload {
  endpoint?: string;
  message?: A2AMessage;
  skillId?: string;
  remoteAuthHeader?: string;
  stream?: boolean;
  /** The node's Timeout in milliseconds (R652). */
  timeoutMs?: number;
}

async function resolveRpcUrl(
  rawEndpoint: string,
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const v = await validateRemoteUrl(rawEndpoint);
  if (!v.ok) return v;

  // If the user pasted the agent-card URL itself, fetch it and use its `url`
  // field as the JSON-RPC endpoint (per A2A spec). Otherwise use the URL as-is.
  const isCardUrl = /\/\.well-known\/agent(?:-card)?\.json$/i.test(v.url.pathname);
  if (!isCardUrl) return { ok: true, url: v.url };

  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    const r = await safeFetch(v.url.href, {
      ...A2A_FETCH,
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!r.ok) {
      clearTimeout(t);
      r.body?.cancel().catch(() => {});
      return { ok: false, error: `Could not re-fetch agent card (${r.status})` };
    }
    // R671: the 10 s and a size cover the body too.
    const read = await readCard(r, v.url.href, ctrl.signal);
    clearTimeout(t);
    if (!read.ok) return read;
    const card = read.json as AgentCard | null;
    if (!card?.url || typeof card.url !== "string") {
      return { ok: false, error: "Agent card is missing a 'url' field for the RPC endpoint" };
    }
    const v2 = await validateRemoteUrl(card.url);
    if (!v2.ok) return v2;
    return { ok: true, url: v2.url };
  } catch (e) {
    return {
      ok: false,
      error: `Failed to resolve RPC URL: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

async function handleInvoke(
  payload: InvokePayload,
  userId: string,
  /** The caller's request: when it leaves, the remote call is dropped too. */
  callerSignal?: AbortSignal,
): Promise<Response> {
  if (!payload.endpoint) return jsonResponse({ error: "endpoint is required" }, 400);
  if (!payload.message || !Array.isArray(payload.message.parts)) {
    return jsonResponse({ error: "message with parts[] is required" }, 400);
  }
  const resolved = await resolveRpcUrl(payload.endpoint);
  if (!resolved.ok) return jsonResponse({ error: resolved.error }, 400);
  const v = { ok: true as const, url: resolved.url };

  const method = payload.stream ? "message/stream" : "message/send";
  const rpcBody = {
    jsonrpc: "2.0" as const,
    id: `rpc_${Date.now()}`,
    method,
    params: {
      message: payload.message,
      ...(payload.skillId ? { metadata: { skillId: payload.skillId } } : {}),
    },
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: payload.stream ? "text/event-stream" : "application/json",
  };
  if (payload.remoteAuthHeader) {
    // RESOLVE {{secret:NAME}} HERE.
    //
    // docs/swarms describes a2aAuthHeader as "Auth header value — use
    // {{secret:NAME}}", but nothing on this path resolved it: the literal
    // braces went out as the bearer token. Measured against the endpoint the
    // node inspector recommends — `Bearer {{secret:NO_SUCH_SECRET_XYZ}}` was
    // forwarded verbatim and the failure came back as the remote's own 404, so
    // the credential problem was invisible.
    //
    // The alternative the inspector's placeholder suggests ("Bearer sk-…") is
    // worse: a raw token typed into a node field is stored in plaintext in the
    // swarm's `nodes` JSON, readable by anyone who can open the graph, despite
    // the input being type="password". Resolution keeps it in the secrets
    // table and enforces per-user access on every call.
    //
    // Resolution failures are loud and name the secret — the same contract the
    // HTTP node has, and the reason this is not a silent empty string.
    //
    // The caller also supplies `endpoint`, so a secret merely shared with them
    // resolves only when its owner allowed that host (R419): otherwise it
    // could be forwarded to a server the caller controls and read back, and
    // sharing is meant to let a grantee USE a secret, never see it
    // (VA-2026-10-25-11). A secret they own resolves wherever they send it.
    let authValue: string;
    try {
      authValue = await resolveSecretRefs(userId, payload.remoteAuthHeader, {
        sendTo: [v.url.href],
      });
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : "Secret lookup failed" }, 400);
    }
    headers.Authorization =
      authValue.startsWith("Bearer ") || authValue.startsWith("Basic ")
        ? authValue
        : `Bearer ${authValue}`;
  }

  const ctrl = new AbortController();
  const limitMs = a2aInvokeLimitMs(payload.timeoutMs);
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, limitMs);
  // A caller that leaves (the run stopped) takes the remote call with it; it
  // used to go on for the full limit with nobody waiting.
  const signal = callerSignal ? AbortSignal.any([ctrl.signal, callerSignal]) : ctrl.signal;

  let upstream: Response;
  try {
    upstream = await safeFetch(v.url.href, {
      ...A2A_FETCH,
      method: "POST",
      headers,
      body: JSON.stringify(rpcBody),
      signal,
    });
  } catch (e) {
    clearTimeout(timeout);
    if (timedOut) return jsonResponse({ error: a2aTimeoutMessage(limitMs) }, 504);
    return jsonResponse(
      { error: `Failed to reach remote agent: ${e instanceof Error ? e.message : String(e)}` },
      502,
    );
  }

  if (!upstream.ok) {
    // R671: only what the message quotes, read while the limit still runs.
    const { text: txt } = await readTextPrefix(upstream, A2A_ERROR_QUOTE_CHARS);
    clearTimeout(timeout);
    return jsonResponse(
      { error: `Remote agent returned ${upstream.status}${txt ? `: ${txt}` : ""}` },
      502,
    );
  }

  // Streaming: pipe SSE through to the browser unchanged. The /lib/a2aClient
  // parser knows how to handle JSON-RPC framed events.
  if (payload.stream) {
    if (!upstream.body) {
      clearTimeout(timeout);
      return jsonResponse({ error: "Upstream stream had no body" }, 502);
    }
    // The limit covers the whole answer, as it does on the canvas, and is let
    // go when the answer ends rather than left to fire into a finished call.
    const body = upstream.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        flush() {
          clearTimeout(timeout);
        },
      }),
    );
    return new Response(withSseHeartbeat(body), {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        ...corsHeaders,
      },
    });
  }

  // Non-streaming: parse JSON-RPC envelope and forward the result. The A2A
  // spec allows the result to be either a Task object OR a direct Message
  // object (some agents like the Hello World sample reply with a Message).
  // We pass it through and let the client decode either shape.
  // R671: read with a size, as a stream is never held here whole.
  const body = await readTextPrefix(upstream, A2A_RESULT_MAX_CHARS);
  clearTimeout(timeout);
  // A body cut off by the limit is not "non-JSON": it is late.
  if (!body.complete && timedOut) return jsonResponse({ error: a2aTimeoutMessage(limitMs) }, 504);
  if (!body.complete && body.text.length >= A2A_RESULT_MAX_CHARS) {
    return jsonResponse(
      {
        error:
          "The remote agent's answer is larger than 16 MB. If its card says it streams, turn on Stream responses.",
      },
      502,
    );
  }
  if (!body.complete) {
    return jsonResponse({ error: "The remote agent's answer broke off before it ended" }, 502);
  }
  let j: {
    result?: Task | A2AMessage;
    error?: { message?: string; code?: number };
  } | null = null;
  try {
    j = JSON.parse(body.text);
  } catch {
    j = null;
  }
  if (!j || typeof j !== "object") {
    return jsonResponse({ error: "Upstream returned non-JSON response" }, 502);
  }
  if (j.error) {
    return jsonResponse({ error: j.error.message || `Remote JSON-RPC error ${j.error.code}` }, 502);
  }
  if (!j.result) return jsonResponse({ error: "Upstream returned no result" }, 502);
  // Detect Message vs Task by shape (kind="message" or has parts[] but no status).
  const r = j.result as { kind?: string; status?: unknown; parts?: unknown };
  const isMessage = r.kind === "message" || (Array.isArray(r.parts) && !r.status);
  if (isMessage) {
    return jsonResponse({ message: j.result });
  }
  return jsonResponse({ task: j.result });
}

// ───────────────────── Route ─────────────────────
export const Route = createFileRoute("/api/a2a")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),

      POST: async ({ request }) => {
        const userId = await getUserId(request);
        if (!userId) return jsonResponse({ error: "Unauthorized" }, 401);
        if (typeof userId !== "string") return jsonResponse({ error: userId.checkFailed }, 503);

        const url = new URL(request.url);
        const action = url.searchParams.get("action");
        let payload: Record<string, unknown> = {};
        try {
          payload = (await request.json()) as Record<string, unknown>;
        } catch {
          return jsonResponse({ error: "Invalid JSON body" }, 400);
        }

        if (action === "discover") {
          return handleDiscover(payload as { endpoint?: string });
        }
        if (action === "invoke") {
          return handleInvoke(payload as InvokePayload, userId, request.signal);
        }
        return jsonResponse({ error: "Unknown action. Use ?action=discover|invoke" }, 400);
      },
    },
  },
});
