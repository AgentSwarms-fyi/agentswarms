import { auditEvent } from "@/utils/audit.server";
import { canCallModel, modelFetch } from "@/utils/providers/modelFetch.server";
import { beginDecision } from "@/utils/provenance/decision.server";
import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  IMAGE_PROVIDERS,
  streamWithProvider,
  resolveOpenAICompatTransport,
  type GatewayOverride,
} from "@/utils/providers/credentials.server";
import { PROVIDER_LABELS, type ProviderId, type RichChatMessage } from "@/utils/providers/types";
import { imagePartCount, textOnly } from "@/utils/providers/imageParts";
import { imageSupport } from "@/utils/providers/visionSupport.server";
import { notifyN8nWebhook } from "@/utils/integrations.functions";
import { resolveAgentTools, TOOLABLE_IDS, type ToolableId } from "@/utils/tools/registry.server";
import { enabledToolsFromToggles } from "@/utils/tools/agentToggles";
import { streamChatWithTools, type ToolEvent } from "@/utils/tools/loop.server";
import { buildSources, type RawSource, type Source } from "@/utils/tools/sources";
import { mergeExtraTools } from "@/lib/adhocTools";
import { NO_SECOND_ASK_RULE } from "@/lib/askUser";
import { providerErrorText, thrownProviderText } from "@/lib/providerErrorText";
import {
  type Guardrails,
  parseGuardrails,
  isAnyGuardrailActive,
  evaluateInputGuardrails,
  piiRedactorFor,
  redactHistoryPII,
  answerForRecords,
  tightenGuardrails,
} from "@/utils/guardrails";
import {
  agentConfigRefusal,
  failedRead,
  type AgentConfigRead,
} from "@/utils/agents/agentConfigGate";
import { effectiveSampling } from "@/utils/agents/agentSampling";
import { withOutputGuardrails } from "@/utils/guardrailStream";
import { budgetMessage, getBudgetDecision } from "@/utils/budgetGuard.server";
import { internalSecretMatches } from "@/utils/internalOrigin.server";
import { withSseHeartbeat } from "@/utils/sse.server";
import {
  resolveMemoryConfig,
  loadMemoryContext,
  composeSystemPrompt,
  withMemoryOverrides,
  type MemoryOverrides,
} from "@/utils/memory/memory.server";
import { summarizeIfNeeded } from "@/utils/memory/summarize.server";
import { extractMemoriesFromTurn } from "@/utils/memory/extract.server";
import type { RecalledItem } from "@/utils/memory/types";
import { isImageModelId } from "@/lib/providerSupport";
import { swarmTraceNameFor } from "@/lib/swarmTraceName";
import { getEffectiveModelRules, isModelAllowed } from "@/utils/iam.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  chooseModel,
  fallbackFromCaller,
  instanceDefaultModel,
  isUnknownModelError,
  type IamClient,
} from "@/utils/providers/defaultModel.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  // Allow the browser to read X-Trace-Id from the response so the Playground
  // can deep-link the user to the real execution_traces row.
  "Access-Control-Expose-Headers": "X-Trace-Id, X-Images-Not-Sent, X-Rerank-Off, X-Model-Fallback",
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  // Allow string OR multi-part content so vision-capable models can receive
  // image_url parts from the playground attachment flow.
  content:
    | string
    | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
};

// Extract a plain-text version of a message's content. Used wherever we need
// to log, score, or pass the prompt to a non-vision-aware code path.
function messageText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .map((p) => (p.type === "text" ? p.text : `[image: ${p.image_url.url.slice(0, 60)}…]`))
    .join("\n");
}

type Citation = {
  index: number;
  documentId: string;
  documentName: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
  snippet: string;
};

const VALID_PROVIDERS: ProviderId[] = [
  "bedrock",
  "vertex",
  "anthropic",
  "azure_openai",
  "oci_genai",
  "qwen",
  "grok",
  "openai",
  "gemini",
  "ollama",
  "openrouter",
  "groq",
  "vllm",
  "nvidia",
  "claude_aws",
];

function getServerSupabase(authToken?: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : undefined,
    }),
  );
}

type ServerSupabase = NonNullable<ReturnType<typeof getServerSupabase>>;

// The reads a turn makes twice: ahead, and where they are used. One function
// each, so both ask in the same words and the second finds the first's answer.
const agentSettings = (sb: ServerSupabase, id: string) =>
  sb
    .from("agents")
    .select("name, tools, n8n_webhook_url, temperature, max_tokens")
    .eq("id", id)
    .maybeSingle();
const activeIntegration = (sb: ServerSupabase, type: "llm_gateway" | "n8n") =>
  sb
    .from("integrations")
    .select("config, is_active")
    .eq("type", type)
    .eq("is_active", true)
    .maybeSingle();
const gatewayIntegration = (sb: ServerSupabase) => activeIntegration(sb, "llm_gateway");
const n8nIntegration = (sb: ServerSupabase) => activeIntegration(sb, "n8n");

/** A token was sent and it is not good: expired, revoked or not ours. */
type CallerRefused = { refused: true };

async function getUserIdFromRequest(
  request: Request,
): Promise<string | null | CallerCheckFailed | CallerRefused> {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  const sb = getServerSupabase();
  if (!sb) return null;
  const { data, error } = await sb.auth.getClaims(token);
  // R297: a check that failed is not "nobody". A null user skips the IAM
  // model rules and the budget cap below, so this turn would have run
  // ungoverned on a token that is good.
  const failed = checkFailed(error);
  if (failed) return failed;
  // Nor is a refused token "nobody". Testers saw an expired one answered with
  // 503 "this agent's configuration could not be read": the turn went on with
  // no user, and the agent was then read with the same expired token.
  if (error) return { refused: true };
  return data?.claims?.sub ?? null;
}

// A ~170-line keyword-based `retrieveCitations` used to sit here. It was dead:
// the live auto-RAG path calls retrieveCitationsServer from
// @/utils/tools/kb.server (see below), which is also what embed.chat.ts uses.
// Two functions with nearly the same name, one of them unreachable, in the
// file where you least want to wonder which one runs.

/** Auto-RAG hits as sources, keeping the numbers the model was shown. */
function citationSources(citations: Citation[]): Source[] {
  return citations.map((c) => ({
    index: c.index,
    kind: "kb" as const,
    title: c.documentName,
    detail: c.knowledgeBaseName,
    snippet: c.snippet,
  }));
}

// buildGroundingPrompt is shared with the embed widget — see kb.server.ts. It
// defangs SOURCES delimiters out of retrieved text, which a local copy here
// did not do.

// Emit the answer's SOURCES as a TRAILING event, once the text is known.
//
// It has to be a trailer, not a preamble: whether the auto-RAG knowledge-base
// hits count as sources depends on whether the finished answer actually cited
// them. Retrieval happens before the model runs, so a preamble could only ever
// report "documents we looked up", which is how a web-search answer ended up
// listing knowledge base documents underneath it.
function withSourcesTrailer(
  upstream: ReadableStream<Uint8Array> | null,
  kbSources: Source[],
  toolSources: RawSource[],
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (kbSources.length === 0 && toolSources.length === 0) return upstream;

  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let answer = "";

  const consumeLine = (line: string) => {
    if (!line.startsWith("data: ")) return;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: { delta?: { content?: string }; message?: { content?: string } }[];
      };
      const delta =
        parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? "";
      if (typeof delta === "string") answer += delta;
    } catch {
      /* ignore */
    }
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          controller.enqueue(value);
          buffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buffer.indexOf("\n")) !== -1) {
            let line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            consumeLine(line);
          }
        }
        if (buffer.trim()) consumeLine(buffer.trim());
        const sources = buildSources(kbSources, toolSources, answer);
        if (sources.length > 0) {
          controller.enqueue(
            encoder.encode(`event: sources\ndata: ${JSON.stringify({ sources })}\n\n`),
          );
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}

// Prefix an SSE stream with a single custom citations event so the client
// can render them alongside the streamed answer.
function withCitationsPreamble(
  upstream: ReadableStream<Uint8Array> | null,
  citations: Citation[],
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (citations.length === 0) return upstream;
  const encoder = new TextEncoder();
  const preamble = encoder.encode(`event: citations\ndata: ${JSON.stringify({ citations })}\n\n`);
  const reader = upstream.getReader();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(preamble);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.close();
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}

// Prefix an SSE stream with one or more custom `tool` events so the
// playground inspector can show which tools the model invoked.
function withToolEventsPreamble(
  upstream: ReadableStream<Uint8Array> | null,
  events: ToolEvent[],
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (events.length === 0) return upstream;
  const encoder = new TextEncoder();
  const preamble = events.map((e) => `event: tool\ndata: ${JSON.stringify(e)}\n\n`).join("");
  const reader = upstream.getReader();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(preamble));
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.close();
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}

// Prefix an SSE stream with a single `memory_used` event so the playground
// can render a "Memory: N items recalled" chip under the assistant message.
function withMemoryUsedPreamble(
  upstream: ReadableStream<Uint8Array> | null,
  recalled: RecalledItem[],
  summaryUsed: boolean,
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (recalled.length === 0 && !summaryUsed) return upstream;
  const encoder = new TextEncoder();
  const payload = {
    recalled: recalled.map((r) => ({ id: r.id, kind: r.kind, content: r.content })),
    summaryUsed,
  };
  const preamble = encoder.encode(`event: memory_used\ndata: ${JSON.stringify(payload)}\n\n`);
  const reader = upstream.getReader();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(preamble);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.close();
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}

/** Memory being written, by conversation. */
const writingMemory = new Map<string, Promise<void>>();

/**
 * Write a turn's memory after the turn before it: two quick turns would
 * otherwise fold the same messages into the summary at the same time.
 */
async function afterTurn(key: string, work: () => Promise<void>): Promise<void> {
  const before = writingMemory.get(key) ?? Promise.resolve();
  const mine = before.then(work).catch((e) => {
    console.warn("[memory.post] failed:", e instanceof Error ? e.message : e);
  });
  writingMemory.set(key, mine);
  await mine;
  if (writingMemory.get(key) === mine) writingMemory.delete(key);
}

// Wrap the SSE stream so the assistant's accumulated text is fed into the
// memory subsystem on completion: rolling-summary update (STM) + LTM
// extraction. Best-effort — failures are logged, never surfaced to the user.
function withPostTurnMemory(
  upstream: ReadableStream<Uint8Array> | null,
  ctx: {
    userId: string;
    agentId: string | undefined;
    conversationId: string | undefined;
    authToken: string | undefined;
    config: import("@/utils/memory/types").MemoryConfig;
    userMessage: string;
    /** The agent's PII policy, applied to what memory stores (R351). */
    redact: (text: string, side: "input" | "output") => string;
  },
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (!ctx.userId || !ctx.authToken) return upstream;
  const wantsSTM = ctx.config.stm_enabled && ctx.config.stm_summarize && ctx.conversationId;
  const wantsLTM = ctx.config.ltm_enabled && ctx.config.ltm_auto_extract && ctx.agentId;
  if (!wantsSTM && !wantsLTM) return upstream;

  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let assistantText = "";

  const consumeLine = (line: string) => {
    if (!line.startsWith("data: ")) return;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: { delta?: { content?: string }; message?: { content?: string } }[];
      };
      const delta =
        parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? "";
      if (typeof delta === "string") assistantText += delta;
    } catch {
      /* ignore */
    }
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          controller.enqueue(value);
          textBuffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = textBuffer.indexOf("\n")) !== -1) {
            let line = textBuffer.slice(0, idx);
            textBuffer = textBuffer.slice(idx + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            consumeLine(line);
          }
        }
        if (textBuffer.trim()) consumeLine(textBuffer.trim());
      } catch (err) {
        controller.error(err);
        return;
      }
      // The answer is whole, so the turn is over for the person reading it.
      // FOUND BY THE TEST TEAM ON AWS: a one-word reply took eight seconds to
      // end after its last word. Writing memory asks a model, and the stream
      // was held open for it. It runs on after the stream has closed: the app
      // is a server of its own, and nothing stops the work when a reply ends.
      controller.close();
      await afterTurn(ctx.conversationId ?? ctx.agentId ?? ctx.userId, async () => {
        const sb = getServerSupabase(ctx.authToken);
        if (sb && assistantText.trim()) {
          if (wantsSTM && ctx.conversationId) {
            try {
              await summarizeIfNeeded({
                sb,
                userId: ctx.userId,
                conversationId: ctx.conversationId,
                windowMessages: ctx.config.stm_window_messages,
                summaryModel: ctx.config.stm_summary_model,
                redact: ctx.redact,
              });
            } catch (e) {
              console.warn("[memory.post] summarize failed:", (e as Error).message);
            }
          }
          if (wantsLTM && ctx.agentId) {
            try {
              await extractMemoriesFromTurn({
                sb,
                userId: ctx.userId,
                agentId: ctx.agentId,
                conversationId: ctx.conversationId ?? null,
                userMessage: ctx.redact(ctx.userMessage, "input"),
                assistantMessage: ctx.redact(assistantText, "output"),
                maxItems: ctx.config.ltm_max_items,
              });
            } catch (e) {
              console.warn("[memory.post] extract failed:", (e as Error).message);
            }
          }
        }
      });
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}

// Wrap the SSE stream so we can observe the assistant's tokens as they arrive
// and record one execution_traces row per chat request. This is what makes
// the Traces / Analytics / Budgets pages light up for real chat runs (not
// just demo seeded rows).
type TraceContext = {
  traceId: string;
  /** The decision this turn belongs to: its own trace id, or the swarm run's. */
  decisionId: string;
  userId: string | null;
  authToken?: string;
  /**
   * True when this turn was authenticated by the internal run secret rather
   * than a user JWT — deployed API keys, schedules, evals and public embeds.
   * Such a request has a SERVER-RESOLVED userId and no `auth.uid()`, so the
   * trace has to be written with the service role or RLS refuses it.
   */
  internalRun?: boolean;
  /** The gateway key this turn is billed to (internal runs only). */
  costScope?: { type: "gateway_key"; id: string };
  agentId?: string;
  agentName: string;
  provider: string;
  model: string;
  promptText: string;
  promptTokensApprox: number;
  startedAt: number;
  /** When the request arrived, the model was first asked, and text first came. */
  receivedAt: number;
  modelAskedAt?: number;
  firstTextAt?: number;
  requestPayload?: Record<string, unknown>;
  /**
   * The answer as the trace row and the n8n webhook may keep it: with the
   * personal data the agent's answer guardrail removes, removed
   * (answerForRecords). Set once the turn's guardrails are known; usage is
   * still estimated from the raw text, which is what the model produced.
   */
  redactAnswer?: (text: string) => string;
  // Optional post-turn n8n notify config. Fires once after the assistant
  // reply finishes streaming, so workflows can log/route/react to the turn.
  n8nNotify?: {
    webhookUrl: string;
    authHeader?: string;
  };
};

// Token approximation + cost estimation live in a shared module so swarm
// runtime, BI Agent, KB ingestion, memory work, etc. all price the same
// model the same way.
import { bodyJson, bodyText } from "@/utils/observability/redaction.server";
import { sealTraceRow } from "@/utils/observability/sealedTraces.server";
import { traceToolCalls } from "@/lib/traceToolCalls";
import { tapStream } from "@/lib/tapStream";
import {
  conversationLimitMessage,
  conversationOverLimit,
  sanitizeTraceValue,
} from "@/utils/observability/traceSanitize";

import { approxTokens, estimateImageCost, isImageModel } from "@/utils/observability/pricing";
import { traceUsage } from "@/utils/observability/traceUsage";
import { priceCall } from "@/utils/observability/priceResolver";
import { providerReportedCost } from "@/utils/observability/providerCost";
import { CallerCheckFailed, checkFailed } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { earlyHeadersAfterMs, withEarlyHeaders } from "@/utils/http/earlyHeaders.server";
import { readAhead, withSharedReads } from "@/utils/http/sharedReads.server";

const DECISION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function estimateCost(
  provider: string,
  model: string,
  tokensIn: number,
  tokensOut: number,
): number {
  // The full resolver, not the small bundled table: this writer produces most
  // execution_traces rows, and the table-only estimateTextCost silently wrote
  // $0 for anything it didn't list — gateway-decorated ids
  // (~anthropic/claude-haiku-latest), "-latest" aliases, every gemini model —
  // with no pricing_missing marker, so the reprice sweep couldn't find them
  // and budgets summed real spend as free.
  const priced = priceCall({ provider, model, kind: "text", tokensIn, tokensOut });
  return priced.costUsd;
}

/** True when nothing knows this model's rate — recorded so $0 is explainable. */
function costUnpriced(provider: string, model: string): boolean {
  return !priceCall({ provider, model, kind: "text", tokensIn: 0, tokensOut: 0 }).priced;
}

async function recordTrace(opts: {
  trace: TraceContext;
  status: "success" | "error" | "cancelled";
  errorMessage?: string;
  assistantText: string;
  skipResponsePayload?: boolean;
  // Optional upstream-reported usage. When set, used in preference to the
  // chars/4 approximation for far more accurate analytics + budgets.
  upstreamTokensIn?: number;
  upstreamTokensOut?: number;
  /**
   * Cost the PROVIDER reported for this call, if it reported one.
   *
   * Outranks every price table. Those answer "what is the published rate for
   * this model"; this answers "what was this call charged", computed by the
   * provider against the billed account. It is therefore correct for models no
   * catalog lists yet — which is the whole reason kimi-k3 recorded $0.00 for
   * 116 calls — and it distinguishes a genuinely free call from an unpriced
   * one, because 0 reported is a measurement.
   */
  upstreamCostUsd?: number;
  // Number of generated images detected in the assembled response. Used to
  // price image models per-image instead of as text tokens.
  imageCount?: number;
  /**
   * The final answer was REPLAYED from the last tool round rather than
   * generated by a separate provider call. The tool-round child trace already
   * carries that call's real usage and cost, so this parent row must record
   * zero — otherwise the final answer is billed twice (the child's measured
   * usage plus this row's chars/4 estimate of a call that never happened).
   */
  replayedFinal?: boolean;
  /**
   * The provider produced nothing for this turn and billed nothing: a
   * guardrail refused it before any call, or the provider answered with an
   * error before a single token. The row records zero tokens and zero cost.
   * Without it, a refused call (a 429 for exhausted credits, say) recorded the
   * chars/4 estimate of its prompt and that estimate's price — spend that
   * budget_spend() then counted, though the provider charged nothing.
   */
  notBilled?: boolean;
  /**
   * Aggregate usage across the turn's tool rounds (from the loop's
   * x-agentswarms-loop-usage-* headers). Never added to this row's BILLING
   * columns — the child traces already carry it — but stored in the payload
   * as turn_* so the trace inspector can show what the whole turn consumed.
   */
  loopUsage?: { tokensIn: number; tokensOut: number };
}) {
  const { trace, status, errorMessage, assistantText, skipResponsePayload } = opts;
  // Redacted before it is cut to the preview's length, so a cut cannot leave
  // half an address the detector no longer recognises.
  const keptAnswer = trace.redactAnswer ? trace.redactAnswer(assistantText) : assistantText;
  const userId = trace.userId;
  if (!userId) {
    console.log("[trace] skipped — no userId (anonymous request)");
    return;
  }
  // WHICH CLIENT WRITES THE TRACE DECIDES WHETHER SPEND IS COUNTED AT ALL.
  //
  // execution_traces is RLS'd to `auth.uid() = user_id`, and this used to
  // always write through the anon key carrying the caller's JWT. A headless
  // turn has no JWT — a deployed API key, a schedule, an eval or a public
  // embed authenticates with the internal run secret and a server-resolved
  // internalUserId — so `auth.uid()` was null, every insert was refused, and
  // the only trace of it was a console line.
  //
  // The consequence was not just a missing row. budget_spend_since() sums
  // execution_traces, so spend that never lands there is spend the monthly
  // hard cap cannot see. Measured on this instance: four headless runs cost
  // $0.0181 while budget_spend_since() reported $0.0000 for the same day — an
  // API key or a public embed could run without ever moving the number that is
  // supposed to stop it.
  //
  // Writing as the service role is safe here precisely because internalUserId
  // is only honoured after a constant-time match on the internal run secret
  // (see isInternalRun at the request handler), so the id is established by
  // this server rather than supplied by whoever called it. The IAM model-rule
  // lookup on the same request already uses supabaseAdmin for the same reason.
  const sb =
    trace.internalRun && !trace.authToken ? supabaseAdmin : getServerSupabase(trace.authToken);
  if (!sb) {
    console.warn("[trace] skipped — no supabase client");
    return;
  }
  const isImg = isImageModel(trace.model) || (opts.imageCount ?? 0) > 0;
  // Tokens and cost, by one rule (src/utils/observability/traceUsage.ts):
  // provider-reported first, zero for a turn that was not billed or whose
  // final answer was replayed, else the chars/4 estimate and the price table.
  // tokensEstimated says which, so spend precision is knowable after the fact
  // instead of every row looking equally authoritative.
  const { tokensIn, tokensOut, tokensEstimated, providerCost, costUsd } = traceUsage({
    provider: trace.provider,
    model: trace.model,
    isImage: isImg,
    imageCount: opts.imageCount,
    promptTokensApprox: trace.promptTokensApprox,
    assistantText,
    upstreamTokensIn: opts.upstreamTokensIn,
    upstreamTokensOut: opts.upstreamTokensOut,
    upstreamCostUsd: opts.upstreamCostUsd,
    replayedFinal: opts.replayedFinal,
    notBilled: opts.notBilled,
  });
  const latencyMs = Date.now() - trace.startedAt;

  // Build request_payload defensively. Some keys (like full message arrays)
  // can be very large — truncate per-message content so we don't blow up
  // the row, but ALWAYS include the structure so the trace inspector has
  // something to render.
  const rawPayload = trace.requestPayload ?? {};
  const safePayload = sanitizeTraceValue(rawPayload) as Record<string, unknown>;
  if (tokensEstimated) safePayload.tokens_estimated = true;
  if (opts.replayedFinal) safePayload.replayed_final = true;
  // Says why a failed turn reads $0, so it is not mistaken for a pricing gap.
  if (opts.notBilled) safePayload.not_billed = true;
  // Same marker recordGatewayCall stamps: a $0 that means "no known rate" must
  // be distinguishable from a real zero, and the reprice sweep finds rows by
  // exactly this flag once a rate exists. Replayed finals are $0 by design.
  //
  // A provider-reported cost clears the marker outright: the figure came from
  // the party doing the billing, so "nothing knows this rate" is no longer
  // true even when no table lists the model. Recorded as price_source so a
  // number in a spend report can be traced back to how it was arrived at.
  if (providerCost !== null) {
    safePayload.price_source = "provider";
  } else if (
    !opts.replayedFinal &&
    !opts.notBilled &&
    !isImg &&
    costUnpriced(trace.provider, trace.model)
  ) {
    safePayload.pricing_missing = true;
  }
  // Whole-turn totals (this row + the tool-round children), for display.
  const loopIn = opts.loopUsage?.tokensIn ?? 0;
  const loopOut = opts.loopUsage?.tokensOut ?? 0;
  if (loopIn > 0 || loopOut > 0) {
    safePayload.turn_tokens_in = tokensIn + loopIn;
    safePayload.turn_tokens_out = tokensOut + loopOut;
    // Twelve significant digits, not six places: a turn of sub-millionth
    // calls would otherwise round to a figure no call cost (R318).
    safePayload.turn_cost_usd = Number(
      (costUsd + estimateCost(trace.provider, trace.model, loopIn, loopOut)).toPrecision(12),
    );
  }
  if (Array.isArray(safePayload.messages)) {
    safePayload.messages = (
      safePayload.messages as Array<{ role?: string; content?: unknown }>
    ).map((m) => ({
      role: m.role,
      content: typeof m.content === "string" ? m.content.slice(0, 4000) : m.content,
    }));
  }
  if (typeof safePayload.systemPrompt === "string") {
    safePayload.systemPrompt = (safePayload.systemPrompt as string).slice(0, 4000);
  }
  if (typeof safePayload.effectiveSystemPrompt === "string") {
    safePayload.effectiveSystemPrompt = (safePayload.effectiveSystemPrompt as string).slice(
      0,
      4000,
    );
  }

  console.log(
    "[trace] inserting payload keys:",
    Object.keys(safePayload),
    "msg count:",
    Array.isArray(safePayload.messages) ? (safePayload.messages as unknown[]).length : 0,
  );

  try {
    // The bodies go under the owner's key (R448). Never throws: a key that
    // cannot be had costs the row its text, not the row.
    const insertRow = await sealTraceRow({
      id: trace.traceId,
      decision_id: trace.decisionId,
      user_id: userId,
      agent_id: trace.agentId ?? null,
      agent_name: trace.agentName,
      cost_scope_type: trace.costScope?.type ?? null,
      cost_scope_id: trace.costScope?.id ?? null,
      llm_provider: trace.provider,
      llm_model: trace.model,
      prompt: bodyText(trace.promptText.slice(0, 4000)),
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      latency_ms: latencyMs,
      cost_usd: costUsd,
      status,
      error_message: errorMessage ?? null,
      request_payload: bodyJson(safePayload),
      // {} and not null: the column is NOT NULL, so a null refused the whole
      // row, and with it the cost of a generated image.
      response_payload: bodyJson(
        skipResponsePayload ? {} : { preview: sanitizeTraceValue(keptAnswer.slice(0, 2000)) },
      ),
      // The turn's tool calls, where the Traces page reads them (R354).
      tool_calls: bodyJson(traceToolCalls(safePayload.toolEvents)),
    });
    // VA-2026-10-25-13: the cost record is written as the service role, never
    // the caller's client. execution_traces is now owner-SELECT with no client
    // write policy, so a user cannot DELETE or zero their own rows to defeat the
    // budget cap; `sb` above is kept only to decide whether to trace at all.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabaseAdmin.from("execution_traces") as any).upsert(insertRow);
    if (error) {
      console.error("[trace] insert failed:", error.message, error.details);
    } else {
      // One structured line per completed turn — the greppable/shippable
      // correlation point between user reports, logs and the trace row.
      console.log(
        `[chat-turn] ${JSON.stringify({
          trace_id: trace.traceId,
          agent: trace.agentName,
          model: trace.model,
          status,
          latency_ms: latencyMs,
          // Both from the request's arrival. The first is this app's own
          // work, the rest of the second the model's (and its tools').
          before_model_ms: trace.modelAskedAt && trace.modelAskedAt - trace.receivedAt,
          first_text_ms: trace.firstTextAt && trace.firstTextAt - trace.receivedAt,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_usd: costUsd,
          estimated: tokensEstimated || undefined,
        })}`,
      );
      // Audit: chats against a SAVED agent get an explicit agent.chat event
      // (the underlying model call already shows up via execution_traces).
      if (trace.agentId) {
        const { auditEvent } = await import("@/utils/audit.server");
        auditEvent({
          userId,
          action: "agent.chat",
          resourceType: "agent",
          resourceName: trace.agentName,
          resourceId: trace.agentId,
          decisionId: trace.decisionId,
          detail: { model: `${trace.provider}/${trace.model}`, status },
        });
      }
    }
  } catch (e) {
    console.error("[trace] exception:", e);
  }

  // Fire-and-forget: alert the user by email if they've crossed an alert
  // threshold or hit their monthly spend cap. Never throws.
  try {
    // BOTH call sites, deliberately. There are two places that fire budget
    // alerts — here and recordGatewayUsage — and wiring only one is the exact
    // mistake made when the fail-open spend bug was fixed in budgetGuard and
    // left in this file.
    const { budgetAlertsSoon } = await import("@/lib/email/budgetAlertTrigger.server");
    budgetAlertsSoon(userId);
  } catch (e) {
    console.error("[trace] budget alert check failed to load:", e);
  }
}

function withTraceTap(
  upstream: ReadableStream<Uint8Array> | null,
  trace: TraceContext,
  opts?: {
    replayedFinal?: boolean;
    loopUsage?: { tokensIn: number; tokensOut: number };
    /** The turn's request: its caller leaving is not the turn failing (R363). */
    signal?: AbortSignal;
  },
): ReadableStream<Uint8Array> | null {
  if (!upstream) {
    void recordTrace({ trace, status: "error", errorMessage: "Empty upstream", assistantText: "" });
    return upstream;
  }
  const decoder = new TextDecoder();
  let textBuffer = "";
  let assistantText = "";
  // Captured from upstream SSE chunks when available. Most OpenAI-compatible
  // providers forward a `usage` block on the final chunk; when present these
  // are MUCH more accurate than our chars/4
  // approximation, so prefer them in recordTrace below.
  let upstreamTokensIn: number | null = null;
  let upstreamTokensOut: number | null = null;
  // The amount the PROVIDER says this call cost, when it reports one. Beats
  // every table below: it is computed against the account that gets billed, so
  // it is right for a model released this morning and right for a free router
  // that genuinely charged nothing. null means it told us nothing, which is
  // not the same as it telling us zero.
  let upstreamCostUsd: number | null = null;
  // For image generations: count assistant data:image/... payloads so we can
  // price the trace per-image instead of treating image bytes as text tokens.
  let imageCount = 0;
  const IMAGE_MD_RE = /!\[[^\]]*\]\(data:image\//g;

  const consumeLine = (line: string) => {
    if (!line.startsWith("data: ")) return;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: { delta?: { content?: string }; message?: { content?: string } }[];
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          input_tokens?: number;
          output_tokens?: number;
          cost?: number | string;
        };
      };
      const delta =
        parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? "";
      if (typeof delta === "string") assistantText += delta;
      if (delta) trace.firstTextAt ??= Date.now();
      const u = parsed.usage;
      if (u) {
        const tin = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
        const tout = Number(u.completion_tokens ?? u.output_tokens ?? 0);
        if (tin > 0) upstreamTokensIn = tin;
        if (tout > 0) upstreamTokensOut = tout;
        // Assigned only when a value was actually reported, so a later chunk
        // without the field cannot erase one an earlier chunk carried.
        const reported = providerReportedCost(u);
        if (reported !== null) upstreamCostUsd = reported;
      }
    } catch {
      /* ignore keep-alives / non-JSON */
    }
  };

  // One record per turn, however the stream ends (R363). Its status, and the
  // spend it carries, are decided once: see tapStream.
  const record = (status: "success" | "error" | "cancelled", errorMessage?: string) => {
    imageCount = assistantText.match(IMAGE_MD_RE)?.length ?? 0;
    return recordTrace({
      trace,
      status,
      errorMessage,
      assistantText,
      upstreamCostUsd: upstreamCostUsd ?? undefined,
      upstreamTokensIn: upstreamTokensIn ?? undefined,
      upstreamTokensOut: upstreamTokensOut ?? undefined,
      imageCount,
      replayedFinal: opts?.replayedFinal,
      loopUsage: opts?.loopUsage,
    });
  };

  return tapStream(upstream, {
    signal: opts?.signal,
    onChunk(value) {
      textBuffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = textBuffer.indexOf("\n")) !== -1) {
        let line = textBuffer.slice(0, idx);
        textBuffer = textBuffer.slice(idx + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        consumeLine(line);
      }
    },
    async onEnd(end, send) {
      if (end.how === "left") {
        // Stop, a closed tab, an API caller that hung up: the turn was
        // stopped, not failed, and what it spent until then still counts.
        await record("cancelled", "The caller left before the answer ended");
        return;
      }
      if (end.how === "failed") {
        await record("error", end.error instanceof Error ? end.error.message : "Stream error");
        return;
      }
      if (textBuffer.trim()) consumeLine(textBuffer.trim());
      // Count generated images in the assembled assistant payload.
      const imgMatches = assistantText.match(IMAGE_MD_RE);
      if (imgMatches) imageCount = imgMatches.length;
      // Emit a final cost event so observability tracers (which don't know
      // the per-model price table or the resolved agent model) can record
      // accurate per-node cost without a second DB lookup.
      //
      // This event reports the WHOLE TURN: the tool rounds' aggregate usage
      // (loopUsage, from the loop's headers) plus the final call — or, when
      // the final was replayed from the last tool round, the loop aggregate
      // alone (which already includes that round). Without the loop part,
      // agent turns showed latency but zero tokens/cost in the chat UI: the
      // parent's billing columns are deliberately zero for replayed finals
      // (children carry the cost), and this event used to mirror that.
      try {
        const isImg = isImageModel(trace.model) || imageCount > 0;
        const loopIn = opts?.loopUsage?.tokensIn ?? 0;
        const loopOut = opts?.loopUsage?.tokensOut ?? 0;
        const finalIn = opts?.replayedFinal ? 0 : (upstreamTokensIn ?? trace.promptTokensApprox);
        const finalOut =
          isImg || opts?.replayedFinal ? 0 : (upstreamTokensOut ?? approxTokens(assistantText));
        const tIn = loopIn + finalIn;
        const tOut = loopOut + finalOut;
        // The provider's own figure covers the FINAL call only; the tool
        // rounds are separate upstream calls whose costs live on the child
        // traces, so their share is still estimated here.
        const cUsd =
          upstreamCostUsd !== null
            ? upstreamCostUsd + estimateCost(trace.provider, trace.model, loopIn, loopOut)
            : isImg
              ? estimateImageCost(trace.model, Math.max(1, imageCount)) +
                estimateCost(trace.provider, trace.model, loopIn, loopOut)
              : estimateCost(trace.provider, trace.model, tIn, tOut);
        send(
          new TextEncoder().encode(
            `event: cost\ndata: ${JSON.stringify({ model: trace.model, costUsd: cUsd, tokensIn: tIn, tokensOut: tOut })}\n\n`,
          ),
        );
      } catch {
        /* never break the stream over telemetry */
      }
      // CRITICAL: await the trace insert BEFORE closing the controller.
      // In Cloudflare Workers / serverless runtimes, fire-and-forget promises
      // after the response stream closes are killed when the request ends —
      // which silently drops every trace. Awaiting here keeps the insert
      // inside the request lifetime so it actually persists.
      await record("success");
      // Fire post-turn n8n notification (also inside request lifetime).
      if (trace.n8nNotify?.webhookUrl) {
        const result = await notifyN8nWebhook({
          webhookUrl: trace.n8nNotify.webhookUrl,
          authHeader: trace.n8nNotify.authHeader,
          payload: {
            event: "agent.turn.completed",
            traceId: trace.traceId,
            agentId: trace.agentId ?? null,
            agentName: trace.agentName,
            provider: trace.provider,
            model: trace.model,
            userId: trace.userId,
            prompt: trace.promptText.slice(0, 4000),
            response: (trace.redactAnswer
              ? trace.redactAnswer(assistantText)
              : assistantText
            ).slice(0, 8000),
            latencyMs: Date.now() - trace.startedAt,
            timestamp: new Date().toISOString(),
          },
        });
        if (!result.ok) {
          console.warn("[n8n notify] failed:", result.detail || result.status);
        }
      }
    },
  });
}

/** The chat turn itself; POST below may send its headers early (R481). */
async function chatPost(request: Request): Promise<Response> {
  const receivedAt = Date.now();
  try {
    const body = (await request.json()) as {
      messages: ChatMessage[];
      provider?: string;
      model?: string;
      systemPrompt?: string;
      temperature?: number;
      maxTokens?: number;
      agentId?: string;
      // Headless swarm runs (API key / cron) authenticate with the
      // service secret and name the owner here (see the internal-auth
      // block below). Ignored for normal browser requests.
      internalUserId?: string;
      // An internal caller that already fell back from the model it was
      // asked for (AI in SQL, document reading, the Sheets assistant)
      // says so, for the trace. Ignored for normal browser requests.
      modelFallback?: unknown;
      // A swarm run passes its run id so every node turn is correlated
      // to the same decision. A standalone chat turn omits it and
      // becomes a decision of its own (see provenance/decision.server).
      decisionId?: string;
      // Per-call tool allow-list (used by the swarm runtime to pick
      // which tools each node exposes). When omitted, the registry
      // returns every capability the user is configured for.
      enabledTools?: string[];
      // Session-scoped additions from the playground's Tools menu.
      // Unlike enabledTools (which REPLACES the agent's saved toggles),
      // these are unioned on top of whatever resolves, and only the
      // curated ad-hoc set in lib/adhocTools is accepted — anything
      // else in the array is dropped server-side.
      extraTools?: string[];
      // Per-call tool configs (provider+key for web_search/web_browse,
      // workflow allow-list for n8n, server allow-list for MCP). Used
      // by the swarm runtime; when omitted, the agent's saved configs
      // are used.
      toolConfigs?: {
        web_search?: { provider?: string; api_key?: string };
        web_browse?: { provider?: string; api_key?: string };
        n8n_workflow_ids?: string[];
        mcp_server_names?: string[];
        sql_table_names?: string[];
        sql_connection_names?: string[];
        metric_model_names?: string[];
        ontology_names?: string[];
        ml_model_names?: string[];
      };
      // Per-call guardrails (a swarm step's own). Added to the agent's
      // saved ones, when there is an agent: they never loosen them.
      guardrails?: Partial<Guardrails>;
      // Conversation id — when provided, STM (rolling summary +
      // sliding window) is loaded and post-turn summarization runs.
      // The playground passes the user's conversation row id; the
      // swarm runtime passes the swarm_run_id so STM persists across
      // nodes within one execution.
      conversationId?: string;
      // Per-call memory overrides (used by swarm nodes to set
      // ltm_scope = "agent" | "swarm" | "none"). Merged over the
      // agent's saved memory config.
      memoryOverrides?: {
        stm_enabled?: boolean;
        stm_window_messages?: number;
        stm_summarize?: boolean;
        ltm_enabled?: boolean;
        ltm_auto_extract?: boolean;
        ltm_recall_top_k?: number;
        ltm_scope?: "agent" | "swarm" | "none";
      };
      // Per-call extra KB ids — used by swarm nodes that reference a
      // shared/sample knowledge base without having a saved agent.
      knowledgeBaseIds?: string[];
      reranker?: { provider?: string; model?: string };
      // Per-call skill ids — used by swarm nodes to override the linked
      // agent's saved skill list. When omitted, the agent's saved
      // tools.skillIds are used.
      skillIds?: string[];
      // AI gateway (inbound API) only, honoured on internal runs: the
      // key that pays for this turn, so its budget is measured from the
      // trace, and the agent's name for the trace and audit row - the
      // internal channel does not load the agent itself.
      costScope?: { type: "gateway_key"; id: string };
      agentName?: string;
      // Which of the app's own surfaces is asking, from a fixed list, so a
      // browser call is named honestly on its trace without naming it freely.
      surface?: "assistant" | "swarm";
      // surface "swarm" only: the canvas swarm the node belongs to. Its name
      // is read here, as the caller, never taken from the request.
      swarmId?: string;
      // Internal channel only: keep image_url parts for a vision-capable
      // model (document OCR). Everything else flattens them to text.
      vision?: boolean;
      // Agent Chat only, where a person reads the reply and can answer a
      // question card: true offers ask_user this turn; false says the last
      // reply was a question, so this one must not ask again. Any other
      // caller leaves it out and is never offered the tool
      // (src/lib/askUser.ts).
      askUser?: boolean;
    };

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return new Response(JSON.stringify({ error: "messages array is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    // SAME CEILING THE PUBLIC EMBED ALREADY ENFORCED. /api/embed/chat has
    // capped conversation size since it shipped; this endpoint — the one
    // that spends the operator's provider credits — had no cap at all.
    // The asymmetry was backwards: an embed visitor is anonymous but
    // rate-limited and reading a fixed agent, while any signed-in account
    // could post an unbounded body straight to the model. Attached images
    // have a ceiling of their own, which Agent Chat checks at attach time.
    const overLimit = conversationOverLimit(body.messages);
    if (overLimit) {
      return new Response(
        JSON.stringify({
          error: "conversation_too_large",
          message: conversationLimitMessage(overLimit),
        }),
        { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    // The caller's choice (an agent's model, a swarm node's, the
    // playground's); resolved below, once the user is known, against what
    // they can use — the instance default stands in for no choice and for
    // one they cannot use (providers/defaultModel.server).
    let provider = (body.provider || "openrouter") as ProviderId;
    if (body.provider && !VALID_PROVIDERS.includes(provider)) {
      return new Response(JSON.stringify({ error: `Unsupported provider: ${provider}` }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    let model = body.model || "";
    let modelFallback: { from: string; reason: string } | null = null;

    // ===== Auth + trace context =====
    // Resolve userId up-front so every provider path can record
    // execution_traces. All providers (including the operator's
    // OPENROUTER_API_KEY default) require auth — see the "External
    // providers" check below.
    const authHeader = request.headers.get("authorization");
    const authToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
    // Internal server-to-server calls (headless swarm runs): authenticated
    // by the service-role secret, they name the swarm owner in the body.
    // Memory is disabled and the toolset is capped to the headless-safe
    // set; the data tools (kb_search/sql_query) run under the service role
    // but with scopeUserId set, so they only read the owner's own +
    // sample + IAM-shared data (never another tenant's).
    // Constant-time compare against INTERNAL_RUN_SECRET (falling back to
    // the service-role key) so the secret can't be probed by timing.
    const isInternalRun = internalSecretMatches(request.headers.get("x-internal-run-secret"));
    const caller = isInternalRun
      ? (body.internalUserId ?? null)
      : await getUserIdFromRequest(request);
    if (caller !== null && typeof caller === "object" && "refused" in caller) {
      return new Response(
        JSON.stringify({
          error: "Your session has ended. Sign in again, then send the message again.",
        }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
    if (caller !== null && typeof caller === "object") {
      return new Response(JSON.stringify({ error: caller.checkFailed }), {
        status: 503,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    const userId = caller;

    // Everything below reads what it needs when it needs it, and most of it
    // needs nothing but the caller and the agent. Asked for here, all at once,
    // it is there when its turn comes; one after another these reads were most
    // of the wait before a chat's first word (and before a guardrail's refusal).
    if (userId && authToken) {
      const sb = getServerSupabase(authToken);
      const { agentId } = body;
      readAhead(
        () => sb && getEffectiveModelRules(sb, userId),
        () =>
          resolveOpenAICompatTransport({
            userId,
            provider: (body.provider || "openrouter") as ProviderId,
          }),
        () => sb && gatewayIntegration(sb),
        () => sb && n8nIntegration(sb),
        () => (sb && agentId ? agentSettings(sb, agentId) : null),
        () => (sb && agentId ? resolveMemoryConfig({ sb, agentId }) : null),
        async () => {
          if (!sb || !agentId) return;
          const { agentKnowledge } = await import("@/utils/tools/kb.server");
          await agentKnowledge(sb, agentId);
        },
        async () =>
          (await import("@/utils/kms/keyStore.server")).supabaseKeyStore().memberships(userId),
      );
    }

    // A server-side run (scheduled swarm, workflow, embed, chat app) for an
    // account that is deleted but still recoverable spends nothing on its
    // behalf. A browser call cannot get here for one: its sessions were ended
    // and its sign-in is refused (src/utils/accountDeletion.server.ts).
    if (isInternalRun && userId) {
      const { deletedOwnerRefusal } = await import("@/utils/accountDeletion.server");
      const ownerGone = await deletedOwnerRefusal(userId);
      if (ownerGone) {
        return new Response(
          JSON.stringify({
            error: ownerGone.status === 403 ? "account_deleted" : "owner_check_failed",
            message: ownerGone.error,
          }),
          {
            status: ownerGone.status,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          },
        );
      }
    }

    if (userId) {
      const chosen = await chooseModel(
        userId,
        { provider: body.provider ?? null, model: body.model ?? null },
        {
          iamClient: ((authToken ? getServerSupabase(authToken) : null) ??
            supabaseAdmin) as unknown as IamClient,
        },
      );
      if (!chosen.ok) {
        return new Response(
          JSON.stringify({
            error: chosen.status === 403 ? "model_not_allowed" : "model_unavailable",
            message: chosen.error,
          }),
          {
            status: chosen.status,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          },
        );
      }
      provider = chosen.provider;
      model = chosen.model;
      modelFallback =
        chosen.fellBack ?? (isInternalRun ? fallbackFromCaller(body.modelFallback) : null);
    } else if (!model) {
      // No user means the auth check below refuses the call; name a
      // model only so nothing before it reads an empty one.
      const d = await instanceDefaultModel();
      provider = d.provider;
      model = d.model;
    }

    // IAM model governance: a user subject to model rules (their own or
    // any of their groups') may only call allowed provider/model
    // combinations. Users with no applicable rules are unrestricted.
    if (userId) {
      const iamSb = authToken ? getServerSupabase(authToken) : isInternalRun ? supabaseAdmin : null;
      if (iamSb) {
        const modelRules = await getEffectiveModelRules(iamSb, userId);
        if (modelRules && !isModelAllowed(modelRules, provider, model)) {
          return new Response(
            JSON.stringify({
              error: "model_not_allowed",
              message: `Your administrator has not allowed ${provider}/${model} for your account. Ask a superadmin to adjust your model access.`,
            }),
            { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } },
          );
        }
      }

      // Hard budget cap. Opt-in (ENFORCE_BUDGET_CAP) — see budgetGuard —
      // and a no-op when no cap is set. Same chokepoint as the model gate,
      // so it covers playground, saved agents and every swarm node.
      // Checks the user's own cap AND every IAM group they belong to.
      const budget = await getBudgetDecision(userId);
      if (budget.over) {
        return new Response(
          JSON.stringify({
            error: "budget_exceeded",
            message:
              `${budgetMessage(budget)} ` +
              `(spent $${budget.spend.toFixed(2)} of $${budget.cap.toFixed(2)} this month.)`,
          }),
          { status: 402, headers: { "Content-Type": "application/json", ...corsHeaders } },
        );
      }
    }

    // Look up the agent for trace label, gateway flag, n8n webhook,
    // saved built-in tool toggles, AND saved tool-configs (per-tool
    // alt-provider keys, n8n workflow allow-list, MCP server allow-list)
    // — and the guardrails.
    //
    // R234: this read used to drop its error, under a comment saying the
    // trace label is non-critical. That was true when the label was all
    // it fetched. It has not been true since the allow-lists and the
    // guardrails moved here, and nothing updated the handling: a read
    // that failed left every default in place, which is the registry's
    // default tool set (enabledToolsFromToggles returns undefined for an
    // empty toggle record, and callers read that as "the default set")
    // and DEFAULT_GUARDRAILS, where every filter is off. An agent whose
    // owner had set a PII policy, a blocked-pattern list and a narrow
    // tool allow-list ran as an unguarded assistant, and the turn looked
    // entirely normal.
    //
    // So the configuration is established or the turn does not run. A
    // missing row refuses too: the delete dialog promises that "API calls
    // that reference it will stop working", and before this it kept
    // answering, minus the guardrails it was deleted with.
    let agentName = "Playground";
    if (isInternalRun && typeof body.agentName === "string" && body.agentName.trim()) {
      agentName = body.agentName.trim().slice(0, 120);
    } else if (!body.agentId && body.surface === "assistant") {
      // A browser may not name its own trace (the name reaches the audit
      // log), but it may say which of the app's own surfaces it is, from a
      // fixed list: the assistant's answers read "Assistant" in Analytics
      // rather than passing for Agent Chat.
      agentName = "Assistant";
    } else if (!body.agentId && body.surface === "swarm") {
      // A canvas swarm's node: named after its swarm, read as the caller
      // (src/lib/swarmTraceName.ts). It used to read "Playground", like Agent Chat.
      const sb = authToken ? getServerSupabase(authToken) : null;
      agentName = await swarmTraceNameFor(
        body.swarmId,
        sb &&
          (async (id) =>
            (await sb.from("swarms").select("name").eq("id", id).maybeSingle()).data?.name),
      );
    }
    let agentRouteThroughGateway = false;
    let agentN8nWebhookUrl: string | null = null;
    const agentBuiltInToggles: Record<string, boolean> = {};
    const agentToolConfigs: {
      web_search?: { provider?: string; api_key?: string };
      web_browse?: { provider?: string; api_key?: string };
      n8n_workflow_ids?: string[];
      mcp_server_names?: string[];
      sql_table_names?: string[];
      sql_connection_names?: string[];
      metric_model_names?: string[];
      ontology_names?: string[];
      ml_model_names?: string[];
    } = {};
    let agentSkillIds: string[] = [];
    let agentGuardrails: Guardrails = parseGuardrails(undefined);
    // The agent's saved Temperature and Max tokens; the request's own values
    // win over them (see effectiveSampling).
    let agentSampling: { temperature?: unknown; max_tokens?: unknown } | null = null;
    // Agent Builder → Clarifying questions; on unless the owner turned it off.
    let agentAsks = true;
    if (body.agentId && authToken) {
      const sb = getServerSupabase(authToken);
      let read: AgentConfigRead = null;
      if (sb) {
        try {
          read = await agentSettings(sb, body.agentId);
        } catch (e) {
          read = failedRead(e);
        }
      }
      const refusal = agentConfigRefusal(read);
      if (refusal) {
        return new Response(JSON.stringify({ error: refusal.code, message: refusal.message }), {
          status: refusal.status,
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }
      const a = read!.data as {
        name?: string | null;
        tools?: unknown;
        n8n_webhook_url?: string | null;
        temperature?: unknown;
        max_tokens?: unknown;
      };
      if (a?.name) agentName = a.name;
      agentSampling = { temperature: a?.temperature, max_tokens: a?.max_tokens };
      const tools = (a?.tools ?? {}) as {
        routeThroughGateway?: unknown;
        builtInTools?: Record<string, unknown>;
        toolConfigs?: Record<string, Record<string, unknown>>;
        workflows?: Record<string, Record<string, unknown>>;
        activeWorkflows?: Record<string, unknown>;
        mcpServerNames?: unknown;
        guardrails?: unknown;
        skillIds?: unknown;
        clarifyingQuestions?: unknown;
      };
      agentAsks = tools.clarifyingQuestions !== false;
      if (Array.isArray(tools.skillIds)) {
        agentSkillIds = tools.skillIds.filter(
          (s): s is string => typeof s === "string" && s.length > 0,
        );
      }
      agentGuardrails = parseGuardrails(tools.guardrails);
      agentRouteThroughGateway = tools.routeThroughGateway === true;
      agentN8nWebhookUrl = a?.n8n_webhook_url ?? null;
      if (tools.builtInTools && typeof tools.builtInTools === "object") {
        for (const [k, v] of Object.entries(tools.builtInTools)) {
          if (typeof v === "boolean") agentBuiltInToggles[k] = v;
        }
      }
      // toolConfigs.web_search / web_browse — provider + api_key
      const ws = tools.toolConfigs?.web_search;
      if (ws && typeof ws === "object") {
        agentToolConfigs.web_search = {
          provider: typeof ws.provider === "string" ? ws.provider : undefined,
          api_key: typeof ws.api_key === "string" ? ws.api_key : undefined,
        };
      }
      const wb = tools.toolConfigs?.web_browse;
      if (wb && typeof wb === "object") {
        agentToolConfigs.web_browse = {
          provider: typeof wb.provider === "string" ? wb.provider : undefined,
          api_key: typeof wb.api_key === "string" ? wb.api_key : undefined,
        };
      }
      // n8n workflow allow-list — comma-separated string in the
      // form's workflow config OR an array under the new field.
      const n8nWf = tools.workflows?.n8n;
      if (n8nWf && typeof n8nWf === "object") {
        const raw = (n8nWf as { workflow_ids?: unknown }).workflow_ids;
        if (typeof raw === "string") {
          agentToolConfigs.n8n_workflow_ids = raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        } else if (Array.isArray(raw)) {
          agentToolConfigs.n8n_workflow_ids = raw.filter((s): s is string => typeof s === "string");
        }
      }
      // MCP server allow-list
      if (Array.isArray(tools.mcpServerNames)) {
        agentToolConfigs.mcp_server_names = tools.mcpServerNames.filter(
          (s): s is string => typeof s === "string" && s.trim().length > 0,
        );
      }
      // SQL table allow-list — saved on the agent under
      // tools.toolConfigs.sql_query.table_names as a string array.
      const sqlCfg = tools.toolConfigs?.sql_query;
      if (sqlCfg && typeof sqlCfg === "object") {
        const raw = (sqlCfg as { table_names?: unknown }).table_names;
        if (Array.isArray(raw)) {
          agentToolConfigs.sql_table_names = raw.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          );
        }
        // The connections the same pick allows (R613), under
        // tools.toolConfigs.sql_query.connection_names.
        const conns = (sqlCfg as { connection_names?: unknown }).connection_names;
        if (Array.isArray(conns)) {
          agentToolConfigs.sql_connection_names = conns.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          );
        }
      }
      // Semantic model allow-list — saved under
      // tools.toolConfigs.metric_query.model_names. Unlike the SQL
      // list this is deny-by-default, so an absent config correctly
      // leaves the tool with nothing and it is not registered.
      const metricCfg = tools.toolConfigs?.metric_query;
      if (metricCfg && typeof metricCfg === "object") {
        const raw = (metricCfg as { model_names?: unknown }).model_names;
        if (Array.isArray(raw)) {
          agentToolConfigs.metric_model_names = raw.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          );
        }
      }
      // Ontologies — saved under tools.toolConfigs.ontology_query
      // .ontology_names; deny-by-default like the semantic models.
      const ontologyCfg = tools.toolConfigs?.ontology_query;
      if (ontologyCfg && typeof ontologyCfg === "object") {
        const raw = (ontologyCfg as { ontology_names?: unknown }).ontology_names;
        if (Array.isArray(raw)) {
          agentToolConfigs.ontology_names = raw.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          );
        }
      }
      // ML models. An ABSENT list means every model (the pre-list
      // behaviour every existing agent relies on); a present one,
      // even empty, means exactly what it says.
      const mlCfg = tools.toolConfigs?.ml_predict;
      if (mlCfg && typeof mlCfg === "object") {
        const raw = (mlCfg as { model_names?: unknown }).model_names;
        if (Array.isArray(raw)) {
          agentToolConfigs.ml_model_names = raw.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          );
        }
      }
    }

    // Map the agent's saved web_search/web_browse switches into the
    // curated TOOLABLE_IDS. Used when the request didn't pass an
    // explicit `enabledTools` allow-list (the swarm runtime always does).
    // The toggle-to-tool mapping is shared with the AI gateway (and any
    // other surface that runs a saved agent headlessly) in
    // utils/tools/agentToggles: it twice omitted a toggle while it lived
    // here, and a second copy would drift the same way.
    function deriveEnabledToolsFromAgent(): ToolableId[] | undefined {
      return enabledToolsFromToggles(agentBuiltInToggles);
    }

    // Merge per-call toolConfigs (from swarm) over the agent's saved
    // configs. Per-call wins because the swarm node may want to
    // override the agent for this specific run.
    function resolveToolConfigs() {
      const merged: typeof agentToolConfigs = { ...agentToolConfigs };
      const c = body.toolConfigs;
      if (c) {
        if (c.web_search) merged.web_search = { ...merged.web_search, ...c.web_search };
        if (c.web_browse) merged.web_browse = { ...merged.web_browse, ...c.web_browse };
        if (Array.isArray(c.n8n_workflow_ids) && c.n8n_workflow_ids.length > 0) {
          merged.n8n_workflow_ids = c.n8n_workflow_ids;
        }
        if (Array.isArray(c.mcp_server_names) && c.mcp_server_names.length > 0) {
          merged.mcp_server_names = c.mcp_server_names;
        }
        // Tables and connections are ONE pick (R613): a node that names either
        // replaces both, so the agent's saved connections cannot widen a node
        // narrowed to tables.
        const callTables = Array.isArray(c.sql_table_names) ? c.sql_table_names : [];
        const callConns = Array.isArray(c.sql_connection_names) ? c.sql_connection_names : [];
        if (callTables.length > 0 || callConns.length > 0) {
          merged.sql_table_names = callTables;
          merged.sql_connection_names = callConns;
        }
        if (Array.isArray(c.metric_model_names) && c.metric_model_names.length > 0) {
          merged.metric_model_names = c.metric_model_names;
        }
        if (Array.isArray(c.ontology_names) && c.ontology_names.length > 0) {
          merged.ontology_names = c.ontology_names;
        }
        // Copied when PRESENT, including empty: for this list an empty
        // array is a decision ("none"), not an absence.
        if (Array.isArray(c.ml_model_names)) {
          merged.ml_model_names = c.ml_model_names;
        }
      }
      return merged;
    }

    // Resolve gateway override + n8n notify config (best-effort).
    let gatewayOverride: GatewayOverride | undefined;
    let n8nGlobal: {
      instance_url?: string;
      webhook_token?: string;
      auth_type?: string;
    } | null = null;
    if (userId && authToken) {
      try {
        const sb = getServerSupabase(authToken);
        if (sb) {
          // Secrets (gateway api_key / n8n webhook_token) are encrypted at
          // rest in integrations.config — decrypt them server-side here.
          const { resolveIntegrationConfig } =
            await import("@/utils/providers/integrationConfig.server");
          const { data: gw } = await gatewayIntegration(sb);
          if (gw?.is_active && gw.config) {
            const { integrationHosts } = await import("@/utils/providers/integrationHosts");
            const cfg = (await resolveIntegrationConfig(
              userId,
              "llm_gateway",
              gw.config as Record<string, unknown>,
              { sendTo: integrationHosts("llm_gateway") },
            )) as {
              base_url?: string;
              api_key?: string;
              provider?: string;
              route_all?: unknown;
            };
            // Route when the agent opted in OR the gateway is set to
            // route ALL traffic (the switch on the Integrations page).
            const shouldRoute = agentRouteThroughGateway || cfg.route_all === true;
            if (shouldRoute && cfg.base_url && cfg.api_key) {
              gatewayOverride = {
                baseUrl: cfg.base_url.replace(/\/+$/, ""),
                apiKey: cfg.api_key,
                provider: cfg.provider,
              };
            }
          }
          const { data: n8n } = await n8nIntegration(sb);
          if (n8n?.is_active && n8n.config) {
            // In a chat the token goes only to this agent's webhook
            // (n8nNotify below), so that is its destination (R420).
            const webhook = agentN8nWebhookUrl;
            n8nGlobal = (await resolveIntegrationConfig(
              userId,
              "n8n",
              n8n.config as Record<string, unknown>,
              { sendTo: () => (webhook ? [webhook] : undefined) },
            )) as unknown as typeof n8nGlobal;
          }
        }
      } catch {
        /* ignore — non-critical */
      }
    }

    // The temperature and reply length this turn runs with: the request's,
    // else the agent's saved settings (Agent Chat sends neither).
    const sampling = effectiveSampling(body, agentSampling);

    const lastUserForTrace = [...body.messages].reverse().find((m) => m.role === "user");
    const promptText = lastUserForTrace ? messageText(lastUserForTrace.content).trim() : "";
    const traceId = crypto.randomUUID();
    // A swarm node turn adopts the run's decision id; the run began the
    // decision. A standalone turn IS a decision, keyed by its trace id.
    const decisionId =
      body.decisionId && DECISION_ID_RE.test(body.decisionId)
        ? body.decisionId
        : userId
          ? beginDecision({ userId, kind: "chat_turn", id: traceId, rootRef: traceId })
          : traceId;
    const trace: TraceContext = {
      traceId,
      decisionId,
      userId,
      authToken,
      internalRun: isInternalRun,
      costScope:
        isInternalRun &&
        body.costScope?.type === "gateway_key" &&
        typeof body.costScope.id === "string"
          ? { type: "gateway_key", id: body.costScope.id }
          : undefined,
      agentId: body.agentId,
      agentName,
      provider,
      model,
      promptText,
      promptTokensApprox: approxTokens(
        (body.systemPrompt || "") +
          "\n" +
          body.messages.map((m) => messageText(m.content)).join("\n"),
      ),
      startedAt: Date.now(),
      receivedAt,
      requestPayload: {
        provider,
        model,
        ...(modelFallback ? { model_fallback: modelFallback } : {}),
        agentId: body.agentId ?? null,
        temperature: sampling.temperature ?? null,
        maxTokens: sampling.maxTokens ?? null,
        systemPrompt: body.systemPrompt ?? null,
        messages: body.messages,
        gatewayRouted: !!gatewayOverride,
      },
      n8nNotify: agentN8nWebhookUrl
        ? (() => {
            const g = n8nGlobal as { auth_type?: string; webhook_token?: string } | null;
            let authHeader: string | undefined;
            if (g?.auth_type === "header" && g.webhook_token) {
              authHeader = g.webhook_token.startsWith("Bearer ")
                ? g.webhook_token
                : `Bearer ${g.webhook_token}`;
            } else if (g?.auth_type === "basic" && g.webhook_token) {
              authHeader = `Basic ${btoa(g.webhook_token)}`;
            }
            return { webhookUrl: agentN8nWebhookUrl, authHeader };
          })()
        : undefined,
    };

    // ===== Guardrails — input enforcement (real, not mock) =====
    // A swarm step links no agent, and its own guardrails are the ones in
    // force. A request to an agent may add to the agent's, and take nothing
    // away from them: its owner set them for every way in.
    const effectiveGuardrails: Guardrails = tightenGuardrails(agentGuardrails, body.guardrails);
    // The trace and the n8n webhook keep a copy of the answer; they keep it
    // as the answer's personal-data guardrail lets it out (R593).
    trace.redactAnswer = (text) => answerForRecords(text, effectiveGuardrails);

    // The prompt as the guardrail lets it leave this server: the
    // knowledge-base search, the memory recall and the memory written
    // after the turn all read this, not the raw text (R351).
    let guardedPrompt = promptText;
    if (isAnyGuardrailActive(effectiveGuardrails) && promptText) {
      const decision = evaluateInputGuardrails(promptText, effectiveGuardrails);
      // THE TRACE IS STORAGE, AND STORAGE IS TRANSIT.
      //
      // trace.promptText was captured from the raw request before any of
      // this ran, and the trace row is written on BOTH paths — including
      // the refusal below. So a card number blocked with "this agent is
      // configured not to send that to the model" was landing, in full,
      // in execution_traces.prompt: queryable in Postgres, rendered on
      // Traces & Logs, and shipped by the OTEL exporter to wherever that
      // points. Measured on this instance, in both block and redact mode.
      //
      // The redacted text already existed; nothing was using it for the
      // one job where it matters most.
      if (Object.keys(decision.redactions).length > 0) {
        trace.promptText = decision.safeText;
      }
      if (!decision.allowed) {
        await recordTrace({
          trace,
          status: "error",
          errorMessage:
            `Guardrail: ${decision.reason}` +
            (decision.matched?.length ? ` Matched: ${decision.matched.join(", ")}.` : ""),
          assistantText: "",
          // Refused before any model call: nothing ran, nothing was billed.
          notBilled: true,
        });
        return new Response(
          JSON.stringify({
            error: decision.reason,
            code: "GUARDRAIL_INPUT_BLOCKED",
          }),
          {
            status: 422,
            headers: {
              "Content-Type": "application/json",
              "X-Trace-Id": trace.traceId,
              ...corsHeaders,
            },
          },
        );
      }
      if (Object.keys(decision.redactions).length > 0) {
        guardedPrompt = decision.outboundText;
        // The message itself is redacted with the rest of the conversation,
        // below, part by part. Here each of a message's parts was given the
        // whole of it, so one with two documents went out as three copies.
        if (trace.requestPayload) {
          trace.requestPayload.guardrailRedactions = decision.redactions;
        }
      }
    }
    // The rest of the conversation is held to the same PII policy (R351).
    // The check above rewrites only the newest user message, so a value
    // it redacted on the turn it was typed went to the model, raw, in
    // the history of every turn after. In place: the trace holds this
    // same array, and the trace is storage too.
    if (isAnyGuardrailActive(effectiveGuardrails)) {
      const history = redactHistoryPII(body.messages, effectiveGuardrails);
      history.messages.forEach((m, i) => {
        body.messages[i].content = m.content;
      });
      if (Object.keys(history.counts).length > 0 && trace.requestPayload) {
        trace.requestPayload.historyRedactions = history.counts;
      }
    }
    // Record the resolved guardrails on the trace for transparency.
    if (trace.requestPayload && isAnyGuardrailActive(effectiveGuardrails)) {
      trace.requestPayload.guardrails = {
        enableInputFilters: effectiveGuardrails.enableInputFilters,
        enableOutputFilters: effectiveGuardrails.enableOutputFilters,
        blockPII: effectiveGuardrails.blockPII,
        blockProfanity: effectiveGuardrails.blockProfanity,
        contentSafetyLevel: effectiveGuardrails.contentSafetyLevel,
        enableCitationCheck: effectiveGuardrails.enableCitationCheck,
        enableHallucinationFilter: effectiveGuardrails.enableHallucinationFilter,
      };
    }
    let citations: Citation[] = [];
    // Why the agent's re-ranker did not run, for the page to say (X-Rerank-Off).
    let rerankOff: string | undefined;
    let effectiveSystemPrompt = body.systemPrompt;
    // Skills whose bodies stay out of the prompt this turn — see the
    // deferral branch below. Consumed when the tool registry is built.
    let deferredSkills: Array<{ name: string; body: string }> = [];

    // ===== Skills injection =====
    // Resolve effective skill ids: per-call body.skillIds wins over the
    // agent's saved tools.skillIds. Sample skills come from in-code
    // map; user skills are fetched from agent_skills (RLS-scoped).
    {
      const effectiveSkillIds = Array.isArray(body.skillIds)
        ? body.skillIds.filter((s): s is string => typeof s === "string" && s.length > 0)
        : agentSkillIds;
      if (effectiveSkillIds.length > 0) {
        try {
          const { resolveSkills, buildSkillsPromptBlock, isSampleSkillId } =
            await import("@/lib/skills");
          const dbIds = effectiveSkillIds.filter((id) => !isSampleSkillId(id));
          let userSkillRows: Array<{
            id: string;
            name: string;
            description: string | null;
            body: string;
            tags: string[];
          }> = [];
          if (dbIds.length > 0 && authToken) {
            const sb = getServerSupabase(authToken);
            if (sb) {
              const { data } = await sb
                .from("agent_skills")
                .select("id, name, description, body, tags")
                .in("id", dbIds);
              userSkillRows = (data ?? []) as typeof userSkillRows;
            }
          } else if (dbIds.length > 0 && isInternalRun && userId) {
            // A deployed swarm's node (R634): no user token, so the service
            // role reads, held to the owner's own skills — the owner-only
            // RLS on agent_skills, said here because RLS is off.
            const { data } = await supabaseAdmin
              .from("agent_skills")
              .select("id, name, description, body, tags")
              .in("id", dbIds)
              .eq("user_id", userId);
            userSkillRows = (data ?? []) as typeof userSkillRows;
          }
          const resolved = resolveSkills(effectiveSkillIds, userSkillRows);
          if (resolved.length > 0) {
            // Small skill sets are inlined whole — one round trip, and
            // the behaviour every existing agent already has. Past the
            // budget, resending every body on every turn is mostly
            // resending playbooks for situations that are not happening
            // this turn: the prompt carries an index instead, and the
            // use_skill tool serves a body when the model decides a
            // skill applies.
            const { skillsPromptMode, buildSkillsIndexBlock, SKILLS_INLINE_MAX_CHARS_DEFAULT } =
              await import("@/lib/skills");
            const inlineMax = (() => {
              const n = Number(process.env.SKILLS_INLINE_MAX_CHARS);
              return Number.isFinite(n) && n > 0 ? n : SKILLS_INLINE_MAX_CHARS_DEFAULT;
            })();
            const mode = skillsPromptMode(resolved, inlineMax);
            const block =
              mode === "inline"
                ? buildSkillsPromptBlock(resolved)
                : buildSkillsIndexBlock(resolved);
            if (mode === "deferred") {
              deferredSkills = resolved.map((s) => ({ name: s.name, body: s.body }));
            }
            effectiveSystemPrompt = effectiveSystemPrompt
              ? `${block}\n\n${effectiveSystemPrompt}`
              : block;
          }
        } catch (err) {
          console.error("Skill resolution failed:", err);
        }
      }
    }

    const extraKbIds = Array.isArray(body.knowledgeBaseIds)
      ? body.knowledgeBaseIds.filter((s): s is string => typeof s === "string" && s.length > 0)
      : [];

    // Explicit re-ranker from the request body (swarm nodes send it
    // inline; standalone agents carry it in tools.reranker instead).
    const bodyReranker =
      body.reranker &&
      typeof body.reranker.provider === "string" &&
      typeof body.reranker.model === "string"
        ? { provider: body.reranker.provider, model: body.reranker.model }
        : undefined;

    // Skip auto-RAG (kb_search preamble) when the caller explicitly
    // passed an enabledTools allow-list that does NOT include kb_search.
    // This prevents swarm nodes that only enable kb_graph_search from
    // being polluted with kb_search citations + a "answer only from
    // sources" grounding prompt that suppresses the real tool call.
    const explicitAllowList = Array.isArray(body.enabledTools) ? body.enabledTools : null;
    const autoRagAllowed = !explicitAllowList || explicitAllowList.includes("kb_search");

    // A deployed swarm's node comes in as an internal run with no user token
    // (R634). It used to skip this block, so a node grounded in its knowledge
    // base on the canvas answered from memory once deployed. It now searches
    // on the service-role client with scopeUserId, as the embed widget and the
    // headless kb_search tool do: only the owner's own, sample and IAM-shared
    // collections, whatever ids the graph names.
    if (
      autoRagAllowed &&
      (body.agentId || extraKbIds.length > 0) &&
      (authToken || (isInternalRun && userId))
    ) {
      const query = guardedPrompt;
      if (query) {
        try {
          const sbAuto = authToken ? getServerSupabase(authToken) : supabaseAdmin;
          if (sbAuto) {
            const { retrieveCitationsReport, buildGroundingPrompt, autoRagMinSimilarity } =
              await import("@/utils/tools/kb.server");
            // The asker's email, for matching provider-mirrored ACLs on
            // connector documents (source_acl scope). Absent claim →
            // restricted docs stay owner-only, which is the safe side.
            let principalEmail: string | null = null;
            if (authToken) {
              try {
                // caller-lookup: a failed check leaves the email unknown, and
                // restricted documents owner-only - the safe side (above).
                const { data: claimsRes } = await sbAuto.auth.getClaims(authToken);
                principalEmail =
                  (claimsRes?.claims as { email?: string } | undefined)?.email ?? null;
              } catch {
                principalEmail = null;
              }
            }
            const report = await retrieveCitationsReport({
              sb: sbAuto,
              agentId: body.agentId,
              extraKbIds,
              query,
              topK: 5,
              userId,
              reranker: bodyReranker,
              principal: { email: principalEmail },
              minSimilarity: autoRagMinSimilarity(),
              // The tenant guard while RLS is off (the service-role client).
              scopeUserId: isInternalRun && userId ? userId : undefined,
            });
            citations = report.citations;
            rerankOff = report.rerankOff;
            // Audited when a search happened: a provenance record that
            // omits it would say the answer consulted nothing. This is
            // the path a grounded agent actually takes -- retrieval here
            // is automatic, so the kb_search TOOL (and its audit) never
            // runs. An agent with no knowledge base searched nothing
            // (R348), and its turn records no search.
            // userId is nullable on this branch; an audit row with no
            // actor is not worth writing, and RLS would refuse it anyway.
            if (userId && report.searched > 0)
              auditEvent({
                userId,
                action: "kb.search",
                resourceType: "knowledge_base",
                resourceName:
                  [...new Set(citations.map((c) => c.knowledgeBaseName))]
                    .join(", ")
                    .slice(0, 200) || undefined,
                decisionId: trace.decisionId,
                detail: {
                  via: "auto_rag",
                  agent_id: body.agentId ?? null,
                  query: query.slice(0, 500),
                  results: citations.length,
                  ...(report.rerankOff ? { rerank_off: report.rerankOff } : {}),
                  documents: [...new Set(citations.map((c) => c.documentName))].slice(0, 20),
                },
              });
            // Called even when nothing came back: an empty result is a
            // fact about the knowledge base, and the model has to be told
            // it searched rather than left to answer from memory. But only
            // when there was one to search. Every agent turn comes through
            // here, and an agent with no knowledge base was told "A
            // knowledge base is attached ... It returned no matching
            // passages", and declined to answer from what it knew (R348).
            // Built on the prompt so far, not the request's own: from the
            // request's, the skills block put in front of it above was
            // dropped for every agent with skills and a knowledge base (R634).
            effectiveSystemPrompt = buildGroundingPrompt(citations, effectiveSystemPrompt, {
              searched: report.searched > 0,
              degraded: report.degraded,
            });
          }
        } catch (err) {
          console.error("RAG retrieval failed:", err);
          // Don't block the chat — but do not continue as if nothing was
          // searched either: the model answered from memory over a failed
          // retrieval, with no word that it had. Tell it.
          const { buildGroundingPrompt } = await import("@/utils/tools/kb.server");
          effectiveSystemPrompt = buildGroundingPrompt([], effectiveSystemPrompt, {
            searched: true,
            degraded: [`retrieval failed: ${err instanceof Error ? err.message : String(err)}`],
          });
        }
      }
    }

    // ===== Memory (STM + LTM) =====
    // Load per-agent memory config, then fetch the conversation's
    // rolling summary (STM) and recall top-K LTM items keyed off the
    // current user prompt. Both blocks are folded into the system
    // prompt; the sliding window is applied to body.messages below.
    let recalledItems: RecalledItem[] = [];
    const memoryConfig = await (async () => {
      const sb = authToken ? getServerSupabase(authToken) : null;
      if (!sb) {
        const { DEFAULT_MEMORY_CONFIG } = await import("@/utils/memory/types");
        return withMemoryOverrides(
          DEFAULT_MEMORY_CONFIG,
          body.memoryOverrides as MemoryOverrides | undefined,
        );
      }
      return resolveMemoryConfig({
        sb,
        agentId: body.agentId,
        overrides: body.memoryOverrides as MemoryOverrides | undefined,
      });
    })();
    let memorySummaryUsed = false;
    if (userId && authToken) {
      try {
        const sbMem = getServerSupabase(authToken);
        if (sbMem) {
          const loaded = await loadMemoryContext({
            sb: sbMem,
            userId,
            agentId: body.agentId,
            conversationId: body.conversationId ?? null,
            userPrompt: guardedPrompt,
            config: memoryConfig,
          });
          recalledItems = loaded.recalled;
          memorySummaryUsed = !!loaded.summaryBlock;
          // The summary and the recalled memories were written from what
          // the person typed, and may hold what this policy redacts: a
          // summary folded before R351 read "User's email address is …".
          const redactMemory = piiRedactorFor(effectiveGuardrails);
          effectiveSystemPrompt = composeSystemPrompt({
            basePrompt: effectiveSystemPrompt,
            ltmBlock: redactMemory(loaded.ltmBlock, "input").text,
            summaryBlock: redactMemory(loaded.summaryBlock, "input").text,
          });
        }
      } catch (e) {
        console.warn("[memory] load failed:", (e as Error).message);
      }
    }

    // Apply STM sliding window: only the last N messages are sent to
    // the model. The rolling summary already captures everything older.
    if (memoryConfig.stm_enabled && body.messages.length > memoryConfig.stm_window_messages) {
      body.messages = body.messages.slice(-memoryConfig.stm_window_messages);
    }

    // Persist effective system prompt + citations on the trace payload.
    if (trace.requestPayload) {
      trace.requestPayload.effectiveSystemPrompt = effectiveSystemPrompt ?? null;
      trace.requestPayload.citations = citations.map((c) => ({
        index: c.index,
        documentName: c.documentName,
        knowledgeBaseName: c.knowledgeBaseName,
      }));
      trace.requestPayload.memory = {
        stm_enabled: memoryConfig.stm_enabled,
        stm_window_messages: memoryConfig.stm_window_messages,
        ltm_enabled: memoryConfig.ltm_enabled,
        ltm_recalled: recalledItems.length,
        summary_used: memorySummaryUsed,
        conversationId: body.conversationId ?? null,
      };
    }

    // ===== External providers — require auth + per-user credentials =====
    if (!userId) {
      return new Response(
        JSON.stringify({ error: "Authentication required for external providers" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    try {
      // ATTACHED IMAGES reach the model only when its provider's adapter can
      // send one (IMAGE_PROVIDERS) and the model reads them (visionSupport):
      // a model that cannot fails the whole turn at most providers. Otherwise
      // each image becomes a note saying why, which the model can relay, and
      // the response says so too (X-Images-Not-Sent) for the page to show.
      // FOUND 2026-12-15: every chat model was sent the image flattened to
      // sixty characters of base64, so a photo asked about was never seen.
      // A vision run on the internal channel (document OCR) chose its model
      // for reading pages, and is not second-guessed.
      let sendImages = false;
      let imagesNotSent: string | null = null;
      if (imagePartCount(body.messages) > 0) {
        const label = PROVIDER_LABELS[provider as ProviderId] ?? provider;
        if (!IMAGE_PROVIDERS.has(provider as ProviderId)) {
          imagesNotSent = `this app does not send images to ${label}`;
        } else if (isInternalRun && body.vision === true) {
          sendImages = true;
        } else {
          const reads = await imageSupport({ userId, provider: provider as ProviderId, model });
          if (reads === true) sendImages = true;
          else
            imagesNotSent =
              reads === false
                ? `${model} does not read images`
                : `this app cannot tell whether ${model} reads images`;
        }
      }
      const flatMessages = textOnly(
        body.messages,
        imagesNotSent
          ? `An image was attached here; it was not sent: ${imagesNotSent}.`
          : undefined,
      );
      const providerMessages: RichChatMessage[] = sendImages ? body.messages : flatMessages;
      const noteHeaders: Record<string, string> = {
        ...(imagesNotSent ? { "X-Images-Not-Sent": encodeURIComponent(imagesNotSent) } : {}),
        ...(rerankOff ? { "X-Rerank-Off": encodeURIComponent(rerankOff) } : {}),
      };
      // Another model than the chosen one answered. Read when the reply is made:
      // the provider may refuse the model only once it is called.
      const modelNote = (): Record<string, string> =>
        modelFallback
          ? {
              "X-Model-Fallback": encodeURIComponent(
                JSON.stringify({ ...modelFallback, to: `${provider}/${model}` }),
              ),
            }
          : {};

      // If the agent asked for tools (web_search/web_browse/kb_search/
      // n8n/mcp) AND the provider speaks OpenAI Chat Completions, run
      // the shared tool-calling loop. This is what makes "I enabled
      // web_search on a Gemini/OpenAI/Grok agent and it can't search"
      // finally work.
      // Headless (internal) runs have no user JWT, so tools run under the
      // service-role client — but ONLY the data tools that honour
      // scopeUserId (below) may do so safely. Cap the allow-list to that
      // set server-side so an unscoped tool (kb_graph_search, memory, …)
      // can never be wired on a headless run, whatever the caller sent.
      const HEADLESS_AGENT_TOOL_ALLOW = new Set<ToolableId>([
        "web_search",
        "web_browse",
        "calculator",
        "datetime",
        "weather",
        "mcp_call_tool",
        "sql_query",
        "kb_search",
        // Safe here for the same reason sql_query is: runMetricQuery
        // forwards scopeUserId and the IAM-resolved grantedModelIds into
        // runSemanticQuery, so a service-role run still only ever reads
        // the swarm owner's own + shared models. Its per-agent allow-list
        // narrows it further and is deny-by-default.
        "metric_query",
        // Safe for the same reason: the ontology tool loads ontologies
        // for scopeUserId (own, or shared AND published to them), runs
        // every query as that user through the governed lakehouse path
        // with their share's masks and row filters, and an agent's
        // action request is only ever a proposal unless the action type
        // allows agents to execute. Deny-by-default allow-list.
        "ontology_query",
        // Data health reads the owner's own monitors and incidents by
        // scopeUserId; nothing else, so it is safe headless.
        "data_health",
        // Safe for the same reason again: the ML tools re-derive grants
        // from scopeUserId (the run's owner) and every prediction is
        // audited with the run's decision id. Without this entry a
        // deployed swarm or a schedule silently lost the tool the agent
        // was given in the builder.
        "ml_predict",
        // A proposal is filed for scopeUserId, the run's owner, and trains
        // nothing until that owner approves it; the table is read as them.
        "ml_train",
      ]);
      const sbForTools = authToken
        ? getServerSupabase(authToken)
        : isInternalRun
          ? supabaseAdmin
          : null;
      const explicitAllow = Array.isArray(body.enabledTools)
        ? (body.enabledTools.filter((t) =>
            (TOOLABLE_IDS as readonly string[]).includes(t),
          ) as ToolableId[])
        : undefined;
      const rawAllowList = mergeExtraTools(
        explicitAllow ?? deriveEnabledToolsFromAgent(),
        body.extraTools,
      );
      const allowList = isInternalRun
        ? (rawAllowList ?? []).filter((t) => HEADLESS_AGENT_TOOL_ALLOW.has(t))
        : rawAllowList;
      // A question for the person reading: Agent Chat, signed in, the
      // agent's setting on. Never on the internal channel, whatever it sends.
      const personReading = !isInternalRun && !!authToken && agentAsks;
      const offerAsk = personReading && body.askUser === true;
      if (personReading && body.askUser === false) {
        effectiveSystemPrompt = [effectiveSystemPrompt, NO_SECOND_ASK_RULE]
          .filter((s): s is string => Boolean(s && s.trim()))
          .join("\n\n");
      }
      // Owner-scope tool data access on headless runs (RLS is off there).
      const toolScopeUserId = isInternalRun && userId ? userId : undefined;
      const transport = await resolveOpenAICompatTransport({
        userId,
        provider,
        gateway: gatewayOverride,
      }).catch(() => null);

      // ===== Image-generation models (Gemini "Nano Banana" family, etc.) =====
      // These models don't speak chat-completion-with-tools — they
      // return a base64 data URL on `choices[0].message.images[0]`.
      // Route them through a single non-streaming call and emit one
      // synthetic SSE chunk that contains markdown referencing the
      // returned image, so the existing client parser, the playground
      // markdown renderer, and the swarm RunPanel image gallery all
      // light up without bespoke transport code.
      if (isImageModelId(model)) {
        if (!transport || !transport.apiKey) {
          return new Response(
            JSON.stringify({
              error: `No ${provider} credentials configured for image generation. Add them in Integrations.`,
            }),
            {
              status: 500,
              headers: {
                "Content-Type": "application/json",
                "X-Trace-Id": trace.traceId,
                ...corsHeaders,
              },
            },
          );
        }
        try {
          // Take the latest user message and split it into a text
          // prompt + any attached image_url parts (used for editing).
          const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
          let promptForImage = "";
          const imageInputs: Array<{ url: string }> = [];
          if (lastUser) {
            if (typeof lastUser.content === "string") {
              promptForImage = lastUser.content;
            } else {
              for (const part of lastUser.content) {
                if (part.type === "text")
                  promptForImage += (promptForImage ? "\n" : "") + part.text;
                else if (part.type === "image_url") imageInputs.push({ url: part.image_url.url });
              }
            }
          }
          if (!promptForImage.trim() && imageInputs.length === 0) {
            promptForImage = "Generate an image.";
          }

          // Build a request with multi-part content so the model can
          // both read the prompt and edit any input images.
          const userParts: Array<
            { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
          > = [];
          if (promptForImage.trim()) userParts.push({ type: "text", text: promptForImage });
          for (const img of imageInputs)
            userParts.push({ type: "image_url", image_url: { url: img.url } });

          const sysMessages = effectiveSystemPrompt
            ? [{ role: "system" as const, content: effectiveSystemPrompt }]
            : [];

          const upstream = await modelFetch(transport, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${transport.apiKey}`,
              "Content-Type": "application/json",
              ...transport.extraHeaders,
            },
            body: JSON.stringify({
              model,
              messages: [...sysMessages, { role: "user", content: userParts }],
              modalities: ["image", "text"],
            }),
            signal: request.signal,
          });

          if (!upstream.ok) {
            const errText = await upstream.text().catch(() => "");
            console.error(`Image generation on ${model}:`, upstream.status, errText.slice(0, 500));
            const errorMessage = providerErrorText(provider, model, upstream.status, errText);
            // The gateway answered with an error: no image, nothing billed.
            await recordTrace({
              trace,
              status: "error",
              errorMessage,
              assistantText: "",
              notBilled: true,
            });
            const status =
              upstream.status === 429 || upstream.status === 402 ? upstream.status : 500;
            return new Response(JSON.stringify({ error: errorMessage }), {
              status,
              headers: {
                "Content-Type": "application/json",
                "X-Trace-Id": trace.traceId,
                ...corsHeaders,
              },
            });
          }

          type ImageJson = {
            choices?: Array<{
              finish_reason?: string;
              message?: {
                content?: string;
                images?: Array<{ image_url?: { url?: string } }>;
              };
            }>;
            usage?: Record<string, unknown>;
          };
          let json = (await upstream.json()) as ImageJson;
          let msg = json.choices?.[0]?.message;
          let caption = (msg?.content || "").trim();
          let dataUrl = msg?.images?.[0]?.image_url?.url || "";
          let finishReason = json.choices?.[0]?.finish_reason || "";

          // Retry once with a stronger directive prefix when the model
          // returned text-only or hit MAX_TOKENS without producing an
          // image. This recovers from the common case where the model
          // "answers" instead of generating after a few back-and-forth
          // turns.
          if (!dataUrl) {
            console.log("[image] no image on first attempt", {
              finishReason,
              captionLen: caption.length,
              captionSnippet: caption.slice(0, 200),
              usage: json.usage,
              inputImages: imageInputs.length,
            });
            const retryUserParts: Array<
              { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
            > = [
              {
                type: "text",
                text: `Generate an image. Respond with the image only, no commentary.\n\nImage description: ${promptForImage || "a creative scene"}`,
              },
            ];
            for (const img of imageInputs) {
              retryUserParts.push({ type: "image_url", image_url: { url: img.url } });
            }
            const retry = await modelFetch(transport, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${transport.apiKey}`,
                "Content-Type": "application/json",
                ...transport.extraHeaders,
              },
              body: JSON.stringify({
                model,
                messages: [{ role: "user", content: retryUserParts }],
                modalities: ["image", "text"],
              }),
            });
            if (retry.ok) {
              json = (await retry.json()) as ImageJson;
              msg = json.choices?.[0]?.message;
              caption = (msg?.content || "").trim();
              dataUrl = msg?.images?.[0]?.image_url?.url || "";
              finishReason = json.choices?.[0]?.finish_reason || "";
            }
          }

          if (!dataUrl) {
            console.log("[image] no image after retry", {
              finishReason,
              captionLen: caption.length,
              captionSnippet: caption.slice(0, 200),
              usage: json.usage,
            });
            const reasonHint =
              finishReason === "MAX_TOKENS" || finishReason === "length"
                ? " The model hit its output limit — try a shorter, more focused prompt or remove input images."
                : caption
                  ? ` The model replied with text instead: "${caption.slice(0, 160)}${caption.length > 160 ? "…" : ""}". Try rephrasing as a direct image request (e.g. "Generate an image of …").`
                  : ' Try a more descriptive, direct image request (e.g. "Generate an image of …").';
            const errorMessage = `Image model returned no image.${reasonHint}`;
            await recordTrace({
              trace,
              status: "error",
              errorMessage,
              assistantText: caption,
            });
            return new Response(JSON.stringify({ error: errorMessage }), {
              status: 502,
              headers: {
                "Content-Type": "application/json",
                "X-Trace-Id": trace.traceId,
                ...corsHeaders,
              },
            });
          }

          // Compose the assistant payload. The data URL itself goes
          // into a markdown image so MarkdownMessage renders it and
          // the swarm RunPanel URL_RE picks it up for the gallery.
          const assistantPayload = `${caption ? caption + "\n\n" : ""}![generated image](${dataUrl})`;

          if (trace.requestPayload) {
            trace.requestPayload.modality = "image";
            trace.requestPayload.imagePromptLength = promptForImage.length;
            trace.requestPayload.imageInputCount = imageInputs.length;
          }
          // Record the trace synchronously so the inspector has it
          // before the client even reads the response. We pass a
          // short caption-only assistantText so it isn't bloated by
          // the base64 data URL (which can be hundreds of KB).
          await recordTrace({
            trace,
            status: "success",
            assistantText: caption || "[image generated]",
            skipResponsePayload: true,
          });

          // Stream as a single SSE chunk + [DONE] so the existing
          // client parser ingests it the same way it handles text.
          const sseStream = new ReadableStream<Uint8Array>({
            start(controller) {
              const enc = new TextEncoder();
              const chunk = {
                choices: [{ delta: { content: assistantPayload } }],
              };
              controller.enqueue(enc.encode(`data: ${JSON.stringify(chunk)}\n\n`));
              controller.enqueue(enc.encode("data: [DONE]\n\n"));
              controller.close();
            },
          });
          return new Response(sseStream, {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
              "X-Trace-Id": trace.traceId,
              ...corsHeaders,
            },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Image generation error";
          console.error("Image gen error:", err);
          await recordTrace({
            trace,
            status: "error",
            errorMessage: message,
            assistantText: "",
          });
          return new Response(JSON.stringify({ error: message }), {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "X-Trace-Id": trace.traceId,
              ...corsHeaders,
            },
          });
        }
      }

      // Deferred skills need the tool loop even when the agent has no
      // other tools: the prompt's skill index promises use_skill, and
      // the only way to keep that promise is to run the loop that can
      // serve it.
      const wantsToolLoop =
        (allowList && allowList.length > 0) || deferredSkills.length > 0 || offerAsk;
      if (transport && (transport.apiKey || transport.send) && sbForTools && wantsToolLoop) {
        const mergedConfigs = resolveToolConfigs();
        const resolved = await resolveAgentTools(
          {
            userId,
            agentId: body.agentId,
            authToken,
            sb: sbForTools,
            scopeUserId: toolScopeUserId,
            decisionId: trace.decisionId,
          },
          {
            enabledTools: allowList ?? [],
            toolConfigs: mergedConfigs,
            extraKbIds,
            deferredSkills,
            askUser: offerAsk,
          },
        );
        // With no tool left the loop does not run, and the model still has to
        // know which of its switches have nothing behind them.
        if (resolved.tools.length === 0 && resolved.inactive.length > 0)
          effectiveSystemPrompt = [effectiveSystemPrompt, resolved.guidance]
            .filter((s): s is string => Boolean(s && s.trim()))
            .join("\n\n");
        if (resolved.tools.length > 0) {
          const toolEvents: ToolEvent[] = [];
          // Append the registry's source-routing guidance so the model
          // picks the right tool when several data sources are attached
          // (tables vs KB vs web) instead of defaulting to sql_query.
          const systemWithRouting = [effectiveSystemPrompt, resolved.guidance]
            .filter((s): s is string => Boolean(s && s.trim()))
            .join("\n\n");
          const callModel = (m: string, tr: NonNullable<typeof transport>) =>
            streamChatWithTools({
              apiKey: tr.apiKey,
              model: m,
              provider,
              systemPrompt: systemWithRouting || undefined,
              userMessages: providerMessages,
              tools: resolved.tools,
              handlers: resolved.handlers,
              toolCtx: {
                userId,
                agentId: body.agentId,
                authToken,
                sb: sbForTools,
                conversationId: body.conversationId ?? null,
                reranker: bodyReranker,
                scopeUserId: toolScopeUserId,
                decisionId: trace.decisionId,
              },
              temperature: sampling.temperature,
              maxTokens: sampling.maxTokens,
              endpointUrl: tr.endpointUrl,
              extraHeaders: tr.extraHeaders,
              organizationId: tr.organizationId,
              send: tr.send,
              onToolEvent: (e) => {
                toolEvents.push(e);
                if (trace.requestPayload) trace.requestPayload.toolEvents = toolEvents;
              },
              userId: userId ?? null,
              parentTraceId: trace?.traceId ?? null,
              // Client abort must stop the loop server-side too — without
              // this, Stop closed the browser connection while tool rounds
              // kept running (and billing) to the last iteration.
              signal: request.signal,
            });
          trace.modelAskedAt = Date.now();
          let upstreamWithTools = await callModel(model, transport);
          if (!upstreamWithTools.ok) {
            let t = await upstreamWithTools.text().catch(() => "");
            // The provider does not know the chosen model: run the turn
            // on the instance default instead, once, before anything
            // has streamed (providers/defaultModel.server).
            if (userId && !modelFallback && isUnknownModelError(upstreamWithTools.status, t)) {
              const d = await chooseModel(userId, null);
              const dTransport =
                d.ok && (d.provider !== provider || d.model !== model)
                  ? await resolveOpenAICompatTransport({
                      userId,
                      provider: d.provider,
                      gateway: gatewayOverride,
                    }).catch(() => null)
                  : null;
              if (d.ok && canCallModel(dTransport, d.provider)) {
                modelFallback = {
                  from: `${provider}/${model}`,
                  reason: `${provider} does not know the model ${model}`,
                };
                provider = d.provider;
                model = d.model;
                trace.provider = provider;
                trace.model = model;
                if (trace.requestPayload) {
                  trace.requestPayload.provider = provider;
                  trace.requestPayload.model = model;
                  trace.requestPayload.model_fallback = modelFallback;
                }
                upstreamWithTools = await callModel(model, dTransport);
                if (!upstreamWithTools.ok) {
                  t = await upstreamWithTools.text().catch(() => "");
                }
              }
            }
            if (!upstreamWithTools.ok) {
              throw new Error(`${provider} [${upstreamWithTools.status}]: ${t.slice(0, 300)}`);
            }
          }
          if (trace.requestPayload && toolEvents.length > 0) {
            trace.requestPayload.toolEvents = toolEvents;
          }
          // The loop reports the turn's aggregate tool-round usage in
          // headers; thread it through so the cost event and the trace
          // payload show whole-turn numbers instead of zeros.
          const loopIn =
            Number(upstreamWithTools.headers.get("x-agentswarms-loop-usage-in") ?? 0) || 0;
          const loopOut =
            Number(upstreamWithTools.headers.get("x-agentswarms-loop-usage-out") ?? 0) || 0;
          const tapped = withTraceTap(upstreamWithTools.body, trace, {
            signal: request.signal,
            replayedFinal: upstreamWithTools.headers.get("x-agentswarms-replayed") === "1",
            loopUsage:
              loopIn > 0 || loopOut > 0 ? { tokensIn: loopIn, tokensOut: loopOut } : undefined,
          });
          const withCits = withCitationsPreamble(tapped, citations);
          const withTools = withToolEventsPreamble(withCits, toolEvents);
          // Attribution comes from what the tools RETURNED, so a web
          // answer lists links and a table answer lists tables — the
          // knowledge base only joins them when the answer cites it.
          const withSrc = withSourcesTrailer(
            withTools,
            citationSources(citations),
            toolEvents.flatMap((e) => (e.type === "tool_result" ? (e.sources ?? []) : [])),
          );
          const withMem = withMemoryUsedPreamble(withSrc, recalledItems, memorySummaryUsed);
          // Memory runs on the agent's summary model or the instance default,
          // resolved per turn (providers/defaultModel.server).
          const withPostMem = withPostTurnMemory(withMem, {
            userId,
            agentId: body.agentId,
            conversationId: body.conversationId,
            authToken,
            config: memoryConfig,
            userMessage: guardedPrompt,
            redact: (text, side) => piiRedactorFor(effectiveGuardrails)(text, side).text,
          });
          const guarded = withOutputGuardrails(
            withPostMem,
            effectiveGuardrails,
            citations.length > 0,
          );
          return new Response(withSseHeartbeat(guarded), {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
              "X-Trace-Id": trace.traceId,
              ...noteHeaders,
              ...modelNote(),
              ...corsHeaders,
            },
          });
        }
      }

      // No tools (or unsupported provider for tools) — plain stream.
      trace.modelAskedAt = Date.now();
      const upstream = await streamWithProvider({
        userId,
        provider,
        modelId: model,
        systemPrompt: effectiveSystemPrompt,
        messages: providerMessages,
        temperature: sampling.temperature,
        maxTokens: sampling.maxTokens,
        gateway: gatewayOverride,
      });
      const tapped = withTraceTap(upstream.body, trace, { signal: request.signal });
      const withCits = withCitationsPreamble(tapped, citations);
      const withSrc = withSourcesTrailer(withCits, citationSources(citations), []);
      const withMem = withMemoryUsedPreamble(withSrc, recalledItems, memorySummaryUsed);
      // Memory runs on the agent's summary model or the instance default,
      // resolved per turn (providers/defaultModel.server).
      const withPostMem = withPostTurnMemory(withMem, {
        userId,
        agentId: body.agentId,
        conversationId: body.conversationId,
        authToken,
        config: memoryConfig,
        userMessage: guardedPrompt,
        redact: (text, side) => piiRedactorFor(effectiveGuardrails)(text, side).text,
      });
      const guarded = withOutputGuardrails(withPostMem, effectiveGuardrails, citations.length > 0);
      return new Response(withSseHeartbeat(guarded), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-Trace-Id": trace.traceId,
          ...noteHeaders,
          ...modelNote(),
          ...corsHeaders,
        },
      });
    } catch (err) {
      // A client abort is the user hitting Stop, not a provider fault:
      // nobody is listening for this response, so record the turn as
      // cancelled rather than as a scary provider error in Traces.
      if (err instanceof Error && err.name === "AbortError") {
        await recordTrace({
          trace,
          status: "cancelled",
          errorMessage: "Cancelled by the user",
          assistantText: "",
        }).catch(() => {});
        return new Response(null, { status: 499 });
      }
      const message = err instanceof Error ? err.message : "Provider error";
      console.error(`Provider ${provider} error:`, err);
      // Everything that reaches here failed before an answer streamed: the
      // provider refused the request (a 429 for exhausted credits, a 401, a
      // 5xx) or never answered. It billed nothing for this row; a tool round
      // that did run carries its own cost on its own row.
      await recordTrace({
        trace,
        status: "error",
        errorMessage: message,
        assistantText: "",
        notBilled: true,
      });
      // The provider's own answer is in the trace and the log; the person
      // gets what it means (providerErrorText).
      const said = thrownProviderText(provider, model, message) ?? message;
      return new Response(JSON.stringify({ error: said }), {
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "X-Trace-Id": trace.traceId,
          ...corsHeaders,
        },
      });
    }
  } catch (e) {
    console.error("chat route error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } },
    );
  }
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      OPTIONS: async () => {
        return new Response(null, { status: 204, headers: corsHeaders });
      },

      POST: async ({ request }) => {
        // Behind CloudFront, a turn not answered by EARLY_HEADERS_AFTER_MS gets
        // its headers first, and its answer (or its error) as events (R481).
        const after = earlyHeadersAfterMs();
        // What the turn's checks each look up (who is asking, their groups,
        // the model rules, the provider's key) is read once between them.
        const turn = withSharedReads(() => chatPost(request));
        return after === null
          ? turn
          : withEarlyHeaders(turn, { afterMs: after, headers: corsHeaders });
      },
    },
  },
});
