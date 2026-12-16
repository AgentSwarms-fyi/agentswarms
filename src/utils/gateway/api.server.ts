// The AI gateway's server side: authenticate a gateway key, resolve what the
// `model` field names, run the turn through the platform's own chat route
// (so IAM model rules, guardrails, tools, knowledge, traces and audit all
// apply exactly as they do everywhere else), fall back down the key's chain
// when a provider fails, and answer in the OpenAI shape the caller expects.
//
// Nothing here calls a model provider directly. The one chokepoint for that
// is /api/chat's internal channel - the same one deployed swarms, schedules
// and evals use - reached with the internal run secret and the key owner's
// id, so a gateway turn is governed as that owner, never as the caller.
import type { StreamEnd } from "@/lib/tapStream";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { auditEvent } from "@/utils/audit.server";
import { budgetMessage, getBudgetDecision } from "@/utils/budgetGuard.server";
import { agentToNodePatch } from "@/lib/agentToSwarmNode";
import { builtInTogglesOf, enabledToolsFromToggles } from "@/utils/tools/agentToggles";
import { internalRunSecret, resolveInternalOrigin } from "@/utils/internalOrigin.server";
import { getPlatformResources } from "@/utils/notebookRuntime/config.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";
import { clientIp, clientUserAgent } from "@/utils/requestMeta.server";
import type { ProviderId } from "@/utils/providers/types";
import {
  cacheLookupDecision,
  cacheStoreDecision,
  promptHashOf,
  targetKeyFor,
  usedTools,
  type CacheScope,
} from "@/utils/gateway/cache";
import {
  cacheSettings,
  lookupCached,
  recordCacheHit,
  storeCached,
} from "@/utils/gateway/cache.server";
import {
  agentNamePattern,
  fallbackCandidates,
  hashGatewayKey,
  isRetryableFailure,
  looksLikeGatewayKey,
  modelAllowedByKey,
  openAiError,
  parseGatewayModel,
  splitConversation,
  type GatewayKeyScope,
  type GatewayTarget,
  type OpenAiErrorCode,
  type OpenAiMessage,
} from "@/utils/gateway/keys";

/** Every provider id the platform knows; pinned to the type so a new provider cannot be forgotten here. */
export { GATEWAY_PROVIDERS } from "@/utils/gateway/providers";
import { GATEWAY_PROVIDERS } from "@/utils/gateway/providers";
import { withSseHeartbeat } from "@/utils/sse.server";
import { licenseAllowsUser } from "@/utils/license.server";
type _Exhaustive =
  Exclude<ProviderId, (typeof GATEWAY_PROVIDERS)[number]> extends never ? true : never;
const _exhaustive: _Exhaustive = true;
void _exhaustive;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GatewayKeyRow = {
  id: string;
  user_id: string;
  name: string;
  scopes: GatewayKeyScope[];
  agent_ids: string[];
  model_allow: string[];
  /** With the metrics scope: semantic models the key may query; empty = every model the owner may read. */
  semantic_model_ids: string[];
  fallback_models: string[];
  /** Whether this key may answer from the semantic cache. Off unless asked for. */
  semantic_cache: boolean;
  rate_limit_per_min: number | null;
  is_active: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  use_count: number;
};

const KEY_COLUMNS =
  "id, user_id, name, scopes, agent_ids, model_allow, semantic_model_ids, fallback_models, semantic_cache, rate_limit_per_min, is_active, expires_at, revoked_at, use_count";

export type GatewayAuth =
  | { ok: true; key: GatewayKeyRow }
  | { ok: false; status: number; code: OpenAiErrorCode; error: string };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

export const gatewayJson = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...headers },
  });

export const gatewayFail = (
  status: number,
  code: OpenAiErrorCode,
  message: string,
  param?: string,
) => gatewayJson(openAiError(message, code, param ?? null), status);

export const gatewayOptions = () => new Response(null, { status: 204, headers: CORS });

/**
 * Authenticate `Authorization: Bearer gw_...`. Denials are audited against
 * the key's owner when the key is known - a revoked key being retried, or a
 * key used past its scope, is exactly what an owner wants to see - and rate
 * limited either way, so an unknown key cannot be guessed at speed.
 */
export async function authenticateGatewayKey(request: Request): Promise<GatewayAuth> {
  const auth = request.headers.get("authorization") || "";
  const raw = auth.replace(/^Bearer\s+/i, "").trim();
  const meta = { ip: clientIp(request), user_agent: clientUserAgent(request) };
  const deny = (
    reason: string,
    status: number,
    code: OpenAiErrorCode,
    error: string,
    key?: GatewayKeyRow | null,
  ): GatewayAuth => {
    if (key) {
      auditEvent({
        userId: key.user_id,
        action: "gateway.access.denied",
        resourceType: "gateway_key",
        resourceId: key.id,
        resourceName: key.name,
        detail: { reason, ...meta },
      });
    }
    return { ok: false, status, code, error };
  };
  if (!raw) return deny("missing", 401, "invalid_api_key", "Missing API key");
  if (!looksLikeGatewayKey(raw))
    return deny("malformed", 401, "invalid_api_key", "Invalid API key");

  const { data: key } = await supabaseAdmin
    .from("gateway_keys")
    .select(KEY_COLUMNS)
    .eq("key_hash", await hashGatewayKey(raw))
    .maybeSingle();
  if (!key) return deny("unknown", 401, "invalid_api_key", "Invalid API key");
  const row = key as GatewayKeyRow;
  if (!row.is_active || row.revoked_at) {
    return deny("revoked", 401, "invalid_api_key", "This API key has been revoked", row);
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return deny("expired", 401, "invalid_api_key", "This API key has expired", row);
  }
  // Seat licensing: the owner's keys follow the sign-in rules; refused, never revoked.
  const licensed = await licenseAllowsUser(row.user_id);
  if (!licensed.ok) return deny("license", 403, "license_required", licensed.error, row);
  const limit = row.rate_limit_per_min ?? (await getPlatformResources()).gatewayRateLimitPerMin;
  if (await rateLimitedGlobal(`gateway:${row.id}`, limit)) {
    return deny(
      "rate_limited",
      429,
      "rate_limit_exceeded",
      `Rate limit exceeded for this key (${limit} calls a minute); retry shortly`,
      row,
    );
  }

  void supabaseAdmin
    .from("gateway_keys")
    .update({
      use_count: (row.use_count ?? 0) + 1,
      last_used_at: new Date().toISOString(),
      last_used_ip: meta.ip ?? null,
    })
    .eq("id", row.id)
    .then(() => {});

  return { ok: true, key: row };
}

export type AgentRowForGateway = {
  id: string;
  name: string;
  system_prompt: string | null;
  llm_provider: string;
  llm_model: string;
  temperature: number;
  max_tokens: number;
  knowledge_base_id: string | null;
  tools: unknown;
  is_active: boolean;
};

export type ResolvedTarget =
  { kind: "agent"; agent: AgentRowForGateway } | { kind: "model"; provider: string; model: string };

/**
 * What the `model` field names, and whether this key may reach it. Agents
 * are looked up by id or by exact name among the OWNER's agents only - the
 * service-role client would otherwise happily return anyone's.
 */
export async function resolveGatewayTarget(
  key: GatewayKeyRow,
  model: unknown,
): Promise<
  | { ok: true; target: ResolvedTarget }
  | { ok: false; status: number; code: OpenAiErrorCode; error: string }
> {
  const parsed: GatewayTarget | null = parseGatewayModel(model, GATEWAY_PROVIDERS);
  if (!parsed) {
    return {
      ok: false,
      status: 404,
      code: "model_not_found",
      error:
        "Unknown model. Name a saved agent as agent:<id or name>, or a connected model as <provider>/<model> (for example openrouter/openai/gpt-4o-mini).",
    };
  }
  if (parsed.kind === "agent") {
    if (!key.scopes.includes("agents")) {
      return {
        ok: false,
        status: 403,
        code: "insufficient_scope",
        error: 'This key does not have the "agents" scope',
      };
    }
    let q = supabaseAdmin
      .from("agents")
      .select(
        "id, name, system_prompt, llm_provider, llm_model, temperature, max_tokens, knowledge_base_id, tools, is_active",
      )
      .eq("user_id", key.user_id);
    q = UUID.test(parsed.ref)
      ? q.eq("id", parsed.ref)
      : q.ilike("name", agentNamePattern(parsed.ref));
    const { data } = await q.limit(2);
    const rows = (data ?? []) as AgentRowForGateway[];
    if (rows.length === 0) {
      return {
        ok: false,
        status: 404,
        code: "model_not_found",
        error: `No agent named "${parsed.ref}"`,
      };
    }
    if (rows.length > 1) {
      return {
        ok: false,
        status: 404,
        code: "model_not_found",
        error: `More than one agent is named "${parsed.ref}"; use agent:<id>`,
      };
    }
    const agent = rows[0];
    if (!agent.is_active) {
      return {
        ok: false,
        status: 404,
        code: "model_not_found",
        error: `The agent "${agent.name}" is inactive`,
      };
    }
    if (key.agent_ids.length > 0 && !key.agent_ids.includes(agent.id)) {
      return {
        ok: false,
        status: 403,
        code: "insufficient_scope",
        error: `This key is not allowed to call the agent "${agent.name}"`,
      };
    }
    return { ok: true, target: { kind: "agent", agent } };
  }
  if (!key.scopes.includes("models")) {
    return {
      ok: false,
      status: 403,
      code: "insufficient_scope",
      error: 'This key does not have the "models" scope',
    };
  }
  if (!modelAllowedByKey(key.model_allow, parsed.provider, parsed.model)) {
    return {
      ok: false,
      status: 403,
      code: "model_not_allowed",
      error: `This key is not allowed to call ${parsed.provider}/${parsed.model}`,
    };
  }
  return { ok: true, target: { kind: "model", provider: parsed.provider, model: parsed.model } };
}

/** The models a key can name, in the shape GET /v1/models returns. */
export async function listGatewayModels(key: GatewayKeyRow): Promise<
  {
    id: string;
    object: "model";
    created: number;
    owned_by: string;
    agentswarms?: Record<string, unknown>;
  }[]
> {
  const out: {
    id: string;
    object: "model";
    created: number;
    owned_by: string;
    agentswarms?: Record<string, unknown>;
  }[] = [];
  if (key.scopes.includes("agents")) {
    let q = supabaseAdmin
      .from("agents")
      .select("id, name, description, llm_provider, llm_model, created_at")
      .eq("user_id", key.user_id)
      .eq("is_active", true)
      .order("name");
    if (key.agent_ids.length > 0) q = q.in("id", key.agent_ids);
    const { data } = await q;
    for (const a of data ?? []) {
      out.push({
        id: `agent:${a.id}`,
        object: "model",
        created: Math.floor(new Date(a.created_at).getTime() / 1000),
        owned_by: "agentswarms",
        agentswarms: {
          kind: "agent",
          name: a.name,
          alias: `agent:${a.name}`,
          description: a.description,
          model: `${a.llm_provider}/${a.llm_model}`,
        },
      });
    }
  }
  if (key.scopes.includes("models")) {
    // A connected model is any the owner's providers serve; the allow-list is
    // the only finite thing to show, so the patterns are listed as hints.
    const patterns = key.model_allow.length ? key.model_allow : ["<provider>/<model>"];
    for (const p of patterns) {
      out.push({
        id: p,
        object: "model",
        created: 0,
        owned_by: "provider",
        agentswarms: { kind: "model_pattern", providers: [...GATEWAY_PROVIDERS] },
      });
    }
  }
  return out;
}

// ── The turn itself ──────────────────────────────────────────────────────────

export type OpenAiChatRequest = {
  model?: unknown;
  messages?: unknown;
  stream?: unknown;
  temperature?: unknown;
  max_tokens?: unknown;
  max_completion_tokens?: unknown;
  stream_options?: { include_usage?: unknown } | null;
};

type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };

type UpstreamExtras = {
  citations?: unknown;
  sources?: unknown;
  tools?: unknown[];
  guardrail?: unknown;
  memory_used?: unknown;
  cost_usd?: number;
};

/** One SSE frame of the platform's own stream. */
async function* sseFrames(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "message";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        let line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") {
          event = "message";
          continue;
        }
        if (line.startsWith("event: ")) {
          event = line.slice(7).trim();
          continue;
        }
        if (!line.startsWith("data: ")) continue;
        yield { event, data: line.slice(6).trim() };
      }
    }
  } finally {
    // A reader that stopped early (its own caller left, R363) is not waiting
    // for the rest of the answer, so the upstream need not produce it.
    reader.cancel().catch(() => {});
  }
}

/**
 * A failure the platform's stream reported as an event rather than a status
 * (R651), with the status it would have had.
 *
 * With EARLY_HEADERS_AFTER_MS set (deploy/aws sets 45 s behind CloudFront),
 * a turn not ready in time is answered 200 at once and its failure arrives
 * later as `event: error`. The gateway read that event as nothing: the caller
 * got an empty answer with finish_reason "stop", a streamed call was audited
 * as a success, and the fallback chain never ran.
 */
export class UpstreamEventError extends Error {
  readonly status: number;
  /** Whether some of the answer had already arrived when it failed. */
  afterText = false;
  constructor(message: string, status: number) {
    super(message);
    this.name = "UpstreamEventError";
    this.status = status;
  }
}

/**
 * Fold one upstream frame into the running text, usage and extras. Returns
 * the text delta, if any; throws UpstreamEventError for an `error` event.
 */
function foldFrame(
  frame: { event: string; data: string },
  acc: { text: string; usage: Usage | null; extras: UpstreamExtras; done: boolean },
): string | null {
  if (frame.data === "[DONE]") {
    acc.done = true;
    return null;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(frame.data);
  } catch {
    if (frame.event !== "error") return null;
    payload = { error: frame.data };
  }
  const p = (payload ?? {}) as Record<string, unknown>;
  if (frame.event === "error") {
    const status = Number(p.status);
    throw new UpstreamEventError(
      typeof p.error === "string" && p.error.trim() ? p.error : "The model call failed",
      Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502,
    );
  }
  switch (frame.event) {
    case "cost": {
      const tokensIn = Number(p.tokensIn ?? 0);
      const tokensOut = Number(p.tokensOut ?? 0);
      acc.usage = {
        prompt_tokens: tokensIn,
        completion_tokens: tokensOut,
        total_tokens: tokensIn + tokensOut,
      };
      if (typeof p.costUsd === "number") acc.extras.cost_usd = p.costUsd;
      return null;
    }
    case "citations":
      acc.extras.citations = p.citations ?? payload;
      return null;
    case "sources":
      acc.extras.sources = p.sources ?? payload;
      return null;
    case "tool":
      (acc.extras.tools ??= []).push(payload);
      return null;
    case "guardrail_rewrite":
    case "guardrail_warning":
      acc.extras.guardrail = { event: frame.event, ...p };
      return null;
    case "memory_used":
      acc.extras.memory_used = payload;
      return null;
    default: {
      const choices = p.choices as
        { delta?: { content?: unknown }; message?: { content?: unknown } }[] | undefined;
      const piece = choices?.[0]?.delta?.content ?? choices?.[0]?.message?.content;
      if (typeof piece === "string" && piece.length > 0) {
        acc.text += piece;
        return piece;
      }
      return null;
    }
  }
}

export type CompletionMeta = {
  id: string;
  model: string;
  created: number;
  includeUsage: boolean;
  traceId: string | null;
  fallbackFrom: string | null;
  /**
   * Present only when this answer came out of the semantic cache. It rides in
   * the `agentswarms` field of both shapes, so a caller can tell a reused
   * answer from a fresh one without reading a header it may not have kept.
   */
  cached?: { similarity: number; asked: string; answered_at: string };
};

/**
 * Re-emit the platform's SSE as OpenAI chat.completion.chunk frames. Text
 * deltas pass through as they arrive; the platform's own events (citations,
 * tool calls, guardrail notes, usage) are folded into the final chunk under
 * an `agentswarms` field that OpenAI clients ignore and ours can read.
 */
export function adaptUpstreamSse(
  upstream: ReadableStream<Uint8Array>,
  meta: CompletionMeta,
  onDone?: (summary: {
    text: string;
    usage: Usage | null;
    extras: UpstreamExtras;
    ended: StreamEnd["how"];
    /** Why it failed, when it did. */
    error?: string;
  }) => void,
  /** The call's request: a failure after it aborted is its caller leaving. */
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const acc = { text: "", usage: null as Usage | null, extras: {} as UpstreamExtras, done: false };
  let sentRole = false;
  const chunk = (
    delta: Record<string, unknown>,
    finish: string | null,
    extra?: Record<string, unknown>,
  ) =>
    enc.encode(
      `data: ${JSON.stringify({
        id: meta.id,
        object: "chat.completion.chunk",
        created: meta.created,
        model: meta.model,
        choices: [{ index: 0, delta, finish_reason: finish }],
        ...(extra ?? {}),
      })}\n\n`,
    );
  // The caller can leave mid-answer (R363). The stream is then cancelled, and
  // writing to it throws: that used to throw from the failure path too, before
  // `onDone`, so a call whose caller hung up mid-answer was never audited.
  // `ended` tells the caller which way it went, once.
  let left = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (bytes: Uint8Array) => {
        if (!left) controller.enqueue(bytes);
      };
      let ended: StreamEnd["how"] = "complete";
      let error: string | undefined;
      try {
        for await (const frame of sseFrames(upstream)) {
          if (left) {
            ended = "left";
            break;
          }
          const piece = foldFrame(frame, acc);
          if (piece === null) continue;
          const delta: Record<string, unknown> = sentRole
            ? { content: piece }
            : { role: "assistant", content: piece };
          sentRole = true;
          send(chunk(delta, null));
        }
        if (ended === "left") return;
        const tail: Record<string, unknown> = {
          agentswarms: {
            trace_id: meta.traceId,
            fallback_from: meta.fallbackFrom,
            ...(meta.cached ? { cached: meta.cached } : {}),
            ...acc.extras,
          },
        };
        if (meta.includeUsage && acc.usage) tail.usage = acc.usage;
        send(chunk(sentRole ? {} : { role: "assistant", content: "" }, "stop", tail));
        send(enc.encode("data: [DONE]\n\n"));
      } catch (e) {
        ended = left || signal?.aborted ? "left" : "failed";
        // An error event keeps the status it would have had (R651): a
        // throttled model reads as rate_limit_exceeded, not a server error.
        const failure =
          e instanceof UpstreamEventError
            ? mapUpstreamFailure(e.status, e.message)
            : { code: "upstream_error" as const, message: (e as Error).message || "Stream failed" };
        error = failure.message;
        send(enc.encode(`data: ${JSON.stringify(openAiError(failure.message, failure.code))}\n\n`));
      } finally {
        onDone?.({ text: acc.text, usage: acc.usage, extras: acc.extras, ended, error });
        if (!left) controller.close();
      }
    },
    cancel() {
      left = true;
    },
  });
}

/** Drain the platform's SSE into one OpenAI chat.completion object. */
export async function collectUpstreamSse(
  upstream: ReadableStream<Uint8Array>,
  meta: CompletionMeta,
): Promise<{
  body: Record<string, unknown>;
  text: string;
  usage: Usage | null;
  extras: UpstreamExtras;
}> {
  const acc = { text: "", usage: null as Usage | null, extras: {} as UpstreamExtras, done: false };
  try {
    for await (const frame of sseFrames(upstream)) foldFrame(frame, acc);
  } catch (e) {
    // Whether any of the answer came first decides if another model may
    // still be asked (R651).
    if (e instanceof UpstreamEventError) e.afterText = acc.text !== "";
    throw e;
  }
  const body: Record<string, unknown> = {
    id: meta.id,
    object: "chat.completion",
    created: meta.created,
    model: meta.model,
    choices: [
      { index: 0, message: { role: "assistant", content: acc.text }, finish_reason: "stop" },
    ],
    usage: acc.usage ?? { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    agentswarms: {
      trace_id: meta.traceId,
      fallback_from: meta.fallbackFrom,
      ...(meta.cached ? { cached: meta.cached } : {}),
      ...acc.extras,
    },
  };
  return { body, text: acc.text, usage: acc.usage, extras: acc.extras };
}

/**
 * A cached answer dressed as one of the platform's own SSE streams, so both
 * shapes above produce it byte for byte the way a live turn does.
 *
 * Re-using the adapters rather than hand-rolling a second response shape is
 * the whole point: a cached completion that framed itself slightly
 * differently would be a bug nobody found until a client broke on it. The
 * cost frame reports zeros because a cache hit spends nothing, which is the
 * honest number rather than a copy of what the original turn cost.
 */
export function cachedUpstream(answer: string): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const frame = (payload: unknown, event?: string) =>
    enc.encode(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(payload)}\n\n`);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(frame({ choices: [{ delta: { content: answer } }] }));
      controller.enqueue(frame({ tokensIn: 0, tokensOut: 0, costUsd: 0 }, "cost"));
      controller.enqueue(enc.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

function num(v: unknown, lo: number, hi: number): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(hi, Math.max(lo, n));
}

/** The body /api/chat's internal channel takes for one candidate model. */
export function buildInternalChatBody(args: {
  ownerId: string;
  /**
   * Whose ceiling this turn is measured against, when something other than
   * the owner has one: a gateway key does, a chat channel does not. Omitted,
   * the turn is metered by the owner's own budgets alone.
   */
  costScope?: { type: string; id: string };
  target: ResolvedTarget;
  candidate: { provider: string; model: string };
  messages: OpenAiMessage[];
  temperature?: number;
  maxTokens?: number;
  /**
   * What a bare model's turn is called on Traces and in the audit log (R365).
   * An agent's turn carries the agent's name; a bare model has none, and the
   * chat route then calls it "Playground", like a turn typed in Agent Chat.
   */
  label?: string;
}): Record<string, unknown> {
  const { system, turns } = splitConversation(args.messages);
  const base: Record<string, unknown> = {
    internalUserId: args.ownerId,
    ...(args.costScope ? { costScope: args.costScope } : {}),
    provider: args.candidate.provider,
    model: args.candidate.model,
    messages: turns,
    // No memory on gateway turns: the caller keeps its own conversation and
    // replays it, the way the OpenAI API works, and a key is not a person.
    memoryOverrides: { stm_enabled: false, ltm_enabled: false, ltm_scope: "none" },
  };
  if (args.target.kind === "model") {
    return {
      ...base,
      ...(args.label ? { agentName: args.label } : {}),
      systemPrompt: system || undefined,
      temperature: args.temperature ?? 0.4,
      maxTokens: args.maxTokens ?? 8192,
      // A bare model has no tools: nothing was configured for it, and a key
      // must not be a way to run the owner's tool catalogue at large.
      enabledTools: [],
    };
  }
  const a = args.target.agent;
  const { patch } = agentToNodePatch({
    name: a.name,
    system_prompt: a.system_prompt,
    llm_provider: a.llm_provider,
    llm_model: a.llm_model,
    temperature: a.temperature,
    knowledge_base_id: a.knowledge_base_id,
    tools: a.tools,
  });
  const prompt = [patch.systemPrompt, system].filter((s) => s && s.trim()).join("\n\n");
  return {
    ...base,
    agentId: a.id,
    agentName: a.name,
    systemPrompt: prompt || undefined,
    temperature: args.temperature ?? patch.temperature ?? 0.4,
    maxTokens: args.maxTokens ?? a.max_tokens ?? 8192,
    // The agent's own toggles, through the mapping agent chat uses - not the
    // swarm-node subset, which has no ML, notification or skill tools. The
    // internal channel still caps the set to what is safe headless.
    enabledTools: enabledToolsFromToggles(builtInTogglesOf(a.tools)) ?? [],
    toolConfigs: patch.toolConfigs,
    guardrails: patch.guardrails,
    skillIds: patch.skillIds,
    knowledgeBaseIds: patch.knowledgeBaseId ? [patch.knowledgeBaseId] : undefined,
    reranker: patch.reranker ?? undefined,
  };
}

/** How /api/chat's failure reads to an OpenAI client. */
export function mapUpstreamFailure(
  status: number,
  text: string,
): { status: number; code: OpenAiErrorCode; message: string } {
  let message = text.slice(0, 300);
  try {
    const j = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (typeof j.message === "string") message = j.message;
    else if (typeof j.error === "string") message = j.error;
    if (j.error === "model_not_allowed") {
      return { status: 403, code: "model_not_allowed", message };
    }
    // The owner's budget, spent between the gateway's own check and the
    // chat route's: the gateway's answer for a spent budget, not "the
    // provider reports exhausted credits" (R651).
    if (j.error === "budget_exceeded") {
      return { status: 429, code: "insufficient_quota", message };
    }
  } catch {
    /* plain text */
  }
  // A conversation over the chat route's limits (413), or a body it could not
  // take (422), is the caller's to fix. As a 502 it read as a server fault,
  // and OpenAI SDKs retry a 5xx by themselves: the same doomed request sent
  // three times (R651).
  if (status === 413 || status === 422)
    return { status: 400, code: "invalid_request_error", message: message || "Bad request" };
  if (status === 429)
    return {
      status: 429,
      code: "rate_limit_exceeded",
      message: message || "The provider is rate limiting this model",
    };
  if (status === 402)
    return {
      status: 502,
      code: "upstream_error",
      message: message || "The provider reports exhausted credits",
    };
  if (status === 401 || status === 403)
    return { status: 403, code: "model_not_allowed", message: message || "Not allowed" };
  if (status === 400 || status === 404)
    return { status: 400, code: "invalid_request_error", message: message || "Bad request" };
  return {
    status: 502,
    code: "upstream_error",
    message: message || `The model call failed (${status})`,
  };
}

/**
 * Whether a failed candidate is worth the next model in the chain. A provider
 * failure is; a caller's own mistake is not. A fallback candidate the owner's
 * IAM rules forbid is skipped, not reported: the policy is the point. The
 * PRIMARY being forbidden is the caller's answer. A spent budget is the same
 * budget for every model.
 */
export function worthAnotherModel(
  status: number,
  mapped: { code: OpenAiErrorCode },
  index: number,
): boolean {
  if (mapped.code === "insufficient_quota") return false;
  const policyOnFallback = index > 0 && mapped.code === "model_not_allowed";
  return isRetryableFailure(status) || policyOnFallback;
}

/**
 * Run one chat completion for an authenticated key: budget, target, then the
 * candidates in turn. A fallback happens only BEFORE any token has reached
 * the caller - once a stream has started, its model answers it.
 */
export async function runGatewayCompletion(args: {
  request: Request;
  key: GatewayKeyRow;
  body: OpenAiChatRequest;
}): Promise<Response> {
  const { key, body } = args;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return gatewayFail(
      400,
      "invalid_request_error",
      "messages must be a non-empty array",
      "messages",
    );
  }
  const messages = body.messages as OpenAiMessage[];
  const resolved = await resolveGatewayTarget(key, body.model);
  if (!resolved.ok) return gatewayFail(resolved.status, resolved.code, resolved.error, "model");
  const target = resolved.target;

  const budget = await getBudgetDecision(key.user_id, { type: "gateway_key", id: key.id });
  if (budget.over) {
    auditEvent({
      userId: key.user_id,
      action: "gateway.access.denied",
      resourceType: "gateway_key",
      resourceId: key.id,
      resourceName: key.name,
      detail: { reason: "budget", scope: budget.scope, spend: budget.spend, cap: budget.cap },
    });
    return gatewayFail(429, "insufficient_quota", budgetMessage(budget));
  }

  const secret = internalRunSecret();
  if (!secret) {
    return gatewayFail(
      500,
      "upstream_error",
      "Server is missing INTERNAL_RUN_SECRET / SUPABASE_SERVICE_ROLE_KEY",
    );
  }
  const primary =
    target.kind === "agent"
      ? { provider: target.agent.llm_provider, model: target.agent.llm_model }
      : { provider: target.provider, model: target.model };
  const instance = await getPlatformResources();
  const candidates = [
    primary,
    ...fallbackCandidates(
      primary,
      [key.fallback_models, instance.gatewayFallbackModels],
      GATEWAY_PROVIDERS,
    ),
  ];
  const stream = body.stream === true;
  const includeUsage = body.stream_options?.include_usage === true || !stream;
  const temperature = num(body.temperature, 0, 2);
  const maxTokens = num(body.max_completion_tokens ?? body.max_tokens, 1, 200_000);
  const requestedModel =
    typeof body.model === "string" ? body.model : `${primary.provider}/${primary.model}`;
  const id = `chatcmpl-${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const created = Math.floor(Date.now() / 1000);
  const origin = resolveInternalOrigin();

  const internalFor = (candidate: { provider: string; model: string }) =>
    buildInternalChatBody({
      ownerId: key.user_id,
      costScope: { type: "gateway_key", id: key.id },
      target,
      candidate,
      messages,
      temperature,
      maxTokens,
      // A key's traffic, told apart from the owner's own (R365).
      label: `Gateway: ${key.name}`,
    });
  // Built once up front, for the primary, because the cache needs two things
  // out of it that only it can answer authoritatively: the system instruction
  // the model will actually be given, and the temperature that will actually
  // apply once the agent's own default has had its say. Deriving either of
  // them a second time here is how a cache ends up scoped by something subtly
  // different from what the model was told.
  const primaryBody = internalFor(primary);
  const systemPrompt = typeof primaryBody.systemPrompt === "string" ? primaryBody.systemPrompt : "";
  const effectiveTemperature =
    typeof primaryBody.temperature === "number" ? primaryBody.temperature : 0.4;

  // The cache sits AFTER every check that can refuse this request — inactive
  // key, wrong scope, forbidden model, exhausted budget — and before the first
  // provider call. A refused key stays refused whether or not the answer
  // happens to be sitting in a table.
  const scope: CacheScope = {
    userId: key.user_id,
    targetKey: targetKeyFor(target),
    promptHash: promptHashOf(systemPrompt),
  };
  const cacheRules = await cacheSettings();
  const lookup = cacheLookupDecision({
    keyCacheEnabled: key.semantic_cache === true,
    messages,
    temperature: effectiveTemperature,
    maxTemperature: cacheRules.maxTemperature,
  });
  /** The question's vector, kept so a miss does not pay to embed it twice. */
  let questionVector: number[] | null = null;
  if (lookup.cacheable) {
    const found = await lookupCached(scope, lookup.question, cacheRules.similarity);
    questionVector = found.embedding;
    if (found.hit) {
      recordCacheHit(found.hit.id);
      const meta: CompletionMeta = {
        id,
        // The model that WROTE the answer, not the one that would have been
        // asked: a caller comparing the two can see the answer is reused.
        model: found.hit.model,
        created,
        includeUsage,
        traceId: null,
        fallbackFrom: null,
        cached: {
          similarity: found.hit.similarity,
          asked: found.hit.question.slice(0, 500),
          answered_at: new Date().toISOString(),
        },
      };
      auditEvent({
        userId: key.user_id,
        action: "gateway.chat",
        resourceType: "gateway_key",
        resourceId: key.id,
        resourceName: key.name,
        detail: {
          target: target.kind === "agent" ? `agent:${target.agent.id}` : requestedModel,
          agent_name: target.kind === "agent" ? target.agent.name : null,
          model: found.hit.model,
          stream,
          status: "success",
          cache: "hit",
          cache_similarity: found.hit.similarity,
          // A hit spends nothing at the provider, and the row says so rather
          // than leaving the reader to infer it from a missing number.
          tokens_in: 0,
          tokens_out: 0,
        },
      });
      const cacheHeaders = { "X-Gateway-Model": found.hit.model, "X-Gateway-Cache": "hit" };
      if (stream) {
        return new Response(adaptUpstreamSse(cachedUpstream(found.hit.answer), meta), {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
            ...CORS,
            ...cacheHeaders,
          },
        });
      }
      const collected = await collectUpstreamSse(cachedUpstream(found.hit.answer), meta);
      return gatewayJson(collected.body, 200, cacheHeaders);
    }
  }
  /**
   * What the header and the audit row call this turn. "skip" is its own state
   * on purpose: a key with the cache on whose every call reads "skip" is
   * asking multi-turn questions or running hot, and that is a different
   * conversation from a cache that is simply cold.
   */
  const cacheState = !key.semantic_cache ? "off" : lookup.cacheable ? "miss" : "skip";

  let lastFailure: { status: number; code: OpenAiErrorCode; message: string } | null = null;
  /** How many candidates were asked: the audit names those, not the whole chain. */
  let tried = 0;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    tried = i + 1;
    const internal = i === 0 ? primaryBody : internalFor(candidate);
    let res: Response;
    try {
      res = await fetch(`${origin}/api/chat`, {
        method: "POST",
        signal: args.request.signal,
        headers: { "Content-Type": "application/json", "x-internal-run-secret": secret },
        body: JSON.stringify(internal),
      });
    } catch (e) {
      // The caller left before the answer started (R363): the call was
      // aborted by its own signal, so no model failed. It used to be taken for
      // a network failure: the next model in the chain was tried for nobody,
      // a `gateway.fallback` was audited for it, and the call was audited as
      // an error. It is audited once, as cancelled, and nothing else is tried.
      if (args.request.signal.aborted) {
        auditEvent({
          userId: key.user_id,
          action: "gateway.chat",
          resourceType: "gateway_key",
          resourceId: key.id,
          resourceName: key.name,
          detail: {
            target: target.kind === "agent" ? `agent:${target.agent.id}` : requestedModel,
            model: `${candidate.provider}/${candidate.model}`,
            stream,
            status: "cancelled",
            reason: "The caller left before the answer started",
          },
        });
        return new Response(null, { status: 499 });
      }
      lastFailure = {
        status: 502,
        code: "upstream_error",
        message: (e as Error).message || "The model call failed",
      };
      if (i < candidates.length - 1) {
        auditFallback(key, candidate, candidates[i + 1], "network", lastFailure.message);
        continue;
      }
      break;
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      const mapped = mapUpstreamFailure(res.status, text);
      lastFailure = mapped;
      if (worthAnotherModel(res.status, mapped, i) && i < candidates.length - 1) {
        auditFallback(key, candidate, candidates[i + 1], String(res.status), mapped.message);
        continue;
      }
      break;
    }
    const served = `${candidate.provider}/${candidate.model}`;
    // `model` names what answered, as the OpenAI API does; the requested
    // model is in agentswarms.fallback_from when they differ.
    const meta: CompletionMeta = {
      id,
      model: served,
      created,
      includeUsage,
      traceId: res.headers.get("X-Trace-Id"),
      fallbackFrom: i > 0 ? `${primary.provider}/${primary.model}` : null,
    };
    const headers: Record<string, string> = {
      "X-Gateway-Model": served,
      "X-Gateway-Cache": cacheState,
      ...(meta.traceId ? { "X-Trace-Id": meta.traceId } : {}),
      ...(i > 0 ? { "X-Gateway-Fallback": "true" } : {}),
    };
    const audit = (
      status: "success" | "error" | "cancelled",
      usage: Usage | null,
      error?: string,
    ) =>
      auditEvent({
        userId: key.user_id,
        action: "gateway.chat",
        resourceType: "gateway_key",
        resourceId: key.id,
        resourceName: key.name,
        decisionId: meta.traceId,
        detail: {
          target: target.kind === "agent" ? `agent:${target.agent.id}` : requestedModel,
          agent_name: target.kind === "agent" ? target.agent.name : null,
          model: served,
          fallback_from: meta.fallbackFrom,
          stream,
          status,
          cache: cacheState,
          tokens_in: usage?.prompt_tokens ?? null,
          tokens_out: usage?.completion_tokens ?? null,
          trace_id: meta.traceId,
          ...(error ? { error } : {}),
        },
      });
    /**
     * Store what just came back, if the rules still allow it. They are
     * re-checked here rather than assumed from the lookup because one of them
     * can only be decided now: an answer that reached for a tool read
     * something live, and freezing that for a day would serve yesterday's
     * number tomorrow.
     */
    const maybeStore = (text: string, extras: { tools?: unknown[] }) => {
      if (!lookup.cacheable || !questionVector) return;
      const decision = cacheStoreDecision({ lookup, usedTools: usedTools(extras), answer: text });
      if (!decision.cacheable) return;
      storeCached({
        scope,
        question: decision.question,
        answer: text,
        model: served,
        embedding: questionVector,
        ttlHours: cacheRules.ttlHours,
      });
    };
    if (stream) {
      const out = adaptUpstreamSse(
        res.body,
        meta,
        (s) => {
          audit(
            s.ended === "left" ? "cancelled" : s.ended === "complete" ? "success" : "error",
            s.usage,
            s.error,
          );
          // Only a whole answer is worth repeating to the next caller (R363).
          if (s.ended === "complete") maybeStore(s.text, s.extras);
        },
        args.request.signal,
      );
      return new Response(withSseHeartbeat(out), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          ...CORS,
          ...headers,
        },
      });
    }
    let collected: Awaited<ReturnType<typeof collectUpstreamSse>>;
    try {
      collected = await collectUpstreamSse(res.body, meta);
    } catch (e) {
      // The answer stopped while it was being collected: its caller left
      // (R363), or the upstream failed. Either way the call is audited, once.
      if (args.request.signal.aborted) {
        audit("cancelled", null);
        return new Response(null, { status: 499 });
      }
      // A failure the stream reported as an event (R651) is decided by the
      // status it would have had, like one that came as a status. Nothing has
      // reached the caller of a collected answer, so a call that failed before
      // any of its answer arrived falls back down the chain.
      if (e instanceof UpstreamEventError) {
        const mapped = mapUpstreamFailure(e.status, e.message);
        lastFailure = mapped;
        if (!e.afterText && worthAnotherModel(e.status, mapped, i) && i < candidates.length - 1) {
          auditFallback(key, candidate, candidates[i + 1], String(e.status), mapped.message);
          continue;
        }
        break;
      }
      audit("error", null);
      return gatewayFail(502, "upstream_error", (e as Error).message || "The model call failed");
    }
    audit(collected.text || collected.usage ? "success" : "error", collected.usage);
    maybeStore(collected.text, collected.extras);
    return gatewayJson(collected.body, 200, headers);
  }
  const f = lastFailure ?? {
    status: 502,
    code: "upstream_error" as const,
    message: "The model call failed",
  };
  auditEvent({
    userId: key.user_id,
    action: "gateway.chat",
    resourceType: "gateway_key",
    resourceId: key.id,
    resourceName: key.name,
    detail: {
      target: target.kind === "agent" ? `agent:${target.agent.id}` : requestedModel,
      status: "error",
      error: f.message,
      candidates_tried: candidates.slice(0, tried).map((c) => `${c.provider}/${c.model}`),
    },
  });
  return gatewayFail(f.status, f.code, f.message);
}

function auditFallback(
  key: GatewayKeyRow,
  from: { provider: string; model: string },
  to: { provider: string; model: string },
  status: string,
  reason: string,
): void {
  auditEvent({
    userId: key.user_id,
    action: "gateway.fallback",
    resourceType: "gateway_key",
    resourceId: key.id,
    resourceName: key.name,
    detail: {
      from: `${from.provider}/${from.model}`,
      to: `${to.provider}/${to.model}`,
      status,
      reason: reason.slice(0, 300),
    },
  });
}
