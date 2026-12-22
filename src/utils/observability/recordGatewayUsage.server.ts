// Shared helper for recording server-side LLM usage into execution_traces
// from code that doesn't go through /api/chat (BI Agent, KB ingestion,
// memory work, embeddings, etc.). Uses supabaseAdmin so we can attribute
// rows to a user_id without needing the user's bearer token in scope, while
// still respecting the existing RLS read policy (auth.uid() = user_id) for
// the analytics dashboard.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { bodyJson, bodyText } from "@/utils/observability/redaction.server";
import { sealTraceRow } from "@/utils/observability/sealedTraces.server";
import { approxTokens, isImageModel } from "./pricing";
import { priceCall } from "./priceResolver";
import { providerReportedCost } from "./providerCost";

export type GatewayCallSurface =
  | "BI Agent: Plan"
  | "BI Agent: SQL"
  | "BI Agent: Chart"
  | "BI Agent: Narrative"
  | "BI Agent: Suggestions"
  | "BI Agent: Question"
  | "BI Agent: Generic"
  | "Memory: Summarize"
  | "Memory: Extract"
  | "KB: Embedding"
  | "KB: Graph Build"
  | "KB: Ingest URL"
  | "KB: Ingest GitHub"
  | "Skills: Generate"
  | "Tools: Generate"
  | "Exam: Evaluate"
  | "Exam: Generate Set"
  | "Templates: Provision"
  | "Chat: tool-round"
  | (string & {});

export type UsageKind = "text" | "embedding" | "image";

export type RecordGatewayCallArgs = {
  userId: string;
  surface: GatewayCallSurface;
  model: string;
  // Provide explicit token counts when the upstream returns them. If absent,
  // pass `promptText` / `responseText` and we'll approximate.
  tokensIn?: number;
  tokensOut?: number;
  promptText?: string;
  responseText?: string;
  // For image generations: number of images produced (used to compute cost).
  imageCount?: number;
  latencyMs?: number;
  status?: "success" | "error";
  errorMessage?: string | null;
  /**
   * The provider answered with an error before producing anything (a 429 for
   * exhausted credits, a 401, a 5xx): it billed nothing, so the row records
   * zero tokens and zero cost rather than the chars/4 estimate of a prompt
   * nobody ran. Set by the caller that saw the failed response, because a
   * failure AFTER output (unparseable JSON, a timeout mid-answer) was billed
   * and keeps its estimate. Same rule as the chat route's (traceUsage.ts).
   */
  notBilled?: boolean;
  kind?: UsageKind; // defaults: image if model is image; embedding via callers; else text
  parentTraceId?: string | null;
  requestPreview?: unknown;
  responsePreview?: unknown;
  agentId?: string | null;
  /**
   * Which credential this call was made through, when it wasn't a signed-in
   * user acting directly (embed key, swarm API key). Recorded on the trace so
   * per-credential budgets are computable — see budgetGuard.server.ts.
   */
  costScope?: { type: "embed_key" | "swarm_api_key" | "gateway_key"; id: string } | null;
  /**
   * Cost the PROVIDER reported for this call, from `extractUsage(...).costUsd`.
   *
   * Outranks the price table: it is what the billed account was charged, so it
   * is right for a model no catalog lists yet. null / undefined means the
   * provider reported none, which is not the same as it reporting zero.
   */
  providerCostUsd?: number | null;
  /**
   * The model the caller chose and why it could not run, when this call ran
   * on the instance default instead (providers/defaultModel.server).
   */
  modelFallback?: { from: string; reason: string } | null;
  // Which backend actually served the call. Without it the model's own prefix
  // says ("bedrock/…", servedBy), else "openrouter", the shared default
  // provider for internal and background calls. Pass the real provider id when
  // a caller knows it (e.g. "openai" for embeddings).
  provider?: string;
};

function tokensFromText(t?: string): number {
  return approxTokens(t);
}

/**
 * Providers whose id is never the publisher in an OpenRouter model id, so a
 * "provider/model" string that starts with one names who served the call.
 * "openai/gpt-4o" does not: that is OpenRouter's own name for it too.
 */
const NAMES_ITS_PROVIDER = new Set([
  "openrouter",
  "bedrock",
  "vertex",
  "azure_openai",
  "oci_genai",
  "claude_aws",
  "gemini",
  "grok",
  "groq",
  "ollama",
  "vllm",
]);

/**
 * Who served a call, and its model there.
 *
 * FOUND CONNECTING BEDROCK. Most surfaces hand over "provider/model" and no
 * provider, and the call was then recorded as OpenRouter's, whose prices know
 * no such model: it cost nothing on paper, and the monthly budget never saw it.
 */
export function servedBy(model: string, provider?: string): { provider: string; model: string } {
  if (provider) return { provider, model };
  const slash = model.indexOf("/");
  const prefix = slash > 0 ? model.slice(0, slash) : "";
  const rest = model.slice(slash + 1);
  // "openrouter/free" is a model of OpenRouter's; "openrouter/google/…" names it twice.
  if (!NAMES_ITS_PROVIDER.has(prefix) || (prefix === "openrouter" && !rest.includes("/")))
    return { provider: "openrouter", model };
  return { provider: prefix, model: rest };
}

export async function recordGatewayCall(args: RecordGatewayCallArgs): Promise<void> {
  try {
    if (!args.userId) return;
    const kind: UsageKind = args.kind ?? (isImageModel(args.model) ? "image" : "text");
    const notBilled = args.notBilled === true;
    const tokensIn = notBilled ? 0 : (args.tokensIn ?? tokensFromText(args.promptText));
    const tokensOut = notBilled ? 0 : (args.tokensOut ?? tokensFromText(args.responseText));
    const status = args.status ?? "success";

    // Priced through the resolver so the PROVIDER counts. The trace has always
    // recorded llm_provider and the price lookup ignored it, so the same model
    // cost the same on Bedrock, on Anthropic direct and through OpenRouter's
    // margin — three different numbers in reality.
    const { provider, model } = servedBy(args.model, args.provider);
    const priced = priceCall({
      provider,
      model,
      kind,
      tokensIn,
      tokensOut,
      imageCount: args.imageCount,
    });
    // `??` and not `||`: a reported 0 is a measurement (a free route really
    // charged nothing) and must not fall through to the table, which would
    // report it as unpriced.
    const costUsd = notBilled ? 0 : (args.providerCostUsd ?? priced.costUsd);

    const requestPayload: Record<string, unknown> = {
      surface: args.surface,
      kind,
    };
    // Same measured-vs-estimated marker as the chat path: absent explicit
    // token counts mean the chars/4 fallback produced these numbers.
    if (!notBilled && (args.tokensIn == null || args.tokensOut == null)) {
      requestPayload.tokens_estimated = true;
    }
    // A model with no entry in the price table costs 0, and 0 is
    // indistinguishable from "cheap" once it reaches a report or a budget
    // comparison. getBudgetDecision sums cost_usd, so an unpriced model never
    // accumulates, the monthly total stays under the limit for ever and the
    // hard stop never fires. Marked on the trace so the spend figure can say it
    // is incomplete rather than quietly being wrong.
    // A provider-reported figure wins outright, INCLUDING when it is 0 — a
    // free route really does charge nothing, and recording that as measured is
    // what stops it looking like a hole in the price table.
    // A not-billed row's $0 is a fact, not a pricing gap: never flag it for the
    // reprice sweep, and say why it reads $0.
    if (notBilled) requestPayload.not_billed = true;
    else if (args.providerCostUsd != null) requestPayload.price_source = "provider";
    else if (!priced.priced) requestPayload.pricing_missing = true;
    else requestPayload.price_source = priced.source;
    if (args.parentTraceId) requestPayload.parent_trace_id = args.parentTraceId;
    if (args.modelFallback) requestPayload.model_fallback = args.modelFallback;
    if (typeof args.imageCount === "number") requestPayload.image_count = args.imageCount;
    if (args.requestPreview !== undefined) requestPayload.preview = args.requestPreview;

    const responsePayload: Record<string, unknown> = {};
    if (args.responsePreview !== undefined) responsePayload.preview = args.responsePreview;

    // The bodies go under the owner's key, bound to this row's id (R448).
    // Never throws: a key that cannot be had costs the row its text, not the row.
    const insertRow = await sealTraceRow({
      id: crypto.randomUUID(),
      user_id: args.userId,
      agent_id: args.agentId ?? null,
      // Real column, not just jsonb: the /traces UI nests child rounds under
      // their parent turn and the OTel exporter joins them into one
      // distributed trace, both by indexed lookup.
      parent_trace_id: args.parentTraceId ?? null,
      agent_name: args.surface,
      llm_provider: provider,
      llm_model: model,
      prompt: bodyText(args.promptText ? args.promptText.slice(0, 4000) : null),
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      latency_ms: args.latencyMs ?? 0,
      cost_usd: costUsd,
      status,
      error_message: args.errorMessage ?? null,
      request_payload: bodyJson(requestPayload),
      response_payload: bodyJson(responsePayload),
      tool_calls: [],
      cost_scope_type: args.costScope?.type ?? null,
      cost_scope_id: args.costScope?.id ?? null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabaseAdmin.from("execution_traces") as any).insert(insertRow);
    if (error) {
      console.error("[recordGatewayCall] insert failed:", error.message, "surface:", args.surface);
    }

    // Fire-and-forget: check the user's monthly AI spend cap and email
    // them if they've crossed an alert threshold or hit the hard cap.
    // Must never block or throw — runs after every traced call.
    try {
      const { budgetAlertsSoon } = await import("@/lib/email/budgetAlertTrigger.server");
      budgetAlertsSoon(args.userId);
    } catch (e) {
      console.error("[recordGatewayCall] budget alert check failed to load:", e);
    }
  } catch (e) {
    console.error("[recordGatewayCall] exception:", e);
  }
}

// Helper: pull token usage from an OpenAI-compatible non-streaming response.
export function extractUsage(
  json: unknown,
): { tokensIn: number; tokensOut: number; costUsd: number | null } | null {
  if (!json || typeof json !== "object") return null;
  const u = (json as { usage?: Record<string, unknown> }).usage;
  if (!u || typeof u !== "object") return null;
  const tin = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const tout = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  if (!tin && !tout) return null;
  return {
    tokensIn: Math.max(0, tin | 0),
    tokensOut: Math.max(0, tout | 0),
    // The one place every non-/api/chat caller already reads the usage block,
    // so reading the provider's own cost here reaches all of them at once —
    // BI Agent, embedded analyst, memory, KB ingest. Most of this instance's
    // traffic is recorded through this path rather than through /api/chat, so
    // wiring only the chat route would have left the majority still priced
    // from a table. null when the provider reported none; see providerCost.ts
    // for why that is not the same as zero.
    costUsd: providerReportedCost(u),
  };
}
