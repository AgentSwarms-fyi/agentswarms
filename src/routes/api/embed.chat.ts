// POST /api/embed/chat — streaming chat for embedded agents and swarm nodes.
//
// Design principle: the embed client sends ONLY conversation messages (plus
// the embed key and, for swarms, a node id). Every piece of behavioural
// config — system prompt, provider, model, temperature, knowledge bases,
// re-ranker, guardrails — is loaded server-side from the OWNER's stored
// rows and cannot be overridden by the visitor. Workspace tools (SQL, web,
// MCP, n8n…) are hard-disabled in embeds; retrieval (RAG) over the wired
// knowledge bases is the one capability that runs, scoped to the KB ids on
// the embedded resource.
//
// The response is OpenAI-style SSE (same contract as /api/chat), optionally
// prefixed with an `event: citations` preamble, so the embed chat UI and
// the swarm runtime parse it with their existing code.

import { createFileRoute } from "@tanstack/react-router";
import { providerFetch } from "@/utils/ssrfGuard.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { nodeTemperature } from "@/lib/swarmGraph";
import { resolveDeployedGraph } from "@/lib/swarmPublish";
import { embedSkillsBlock } from "@/utils/ownerSkills.server";
import { touchEmbedKey, validateEmbedKey } from "@/utils/embed.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";
import { clientIp, clientUserAgent } from "@/utils/requestMeta.server";
import { budgetMessage, getBudgetDecision } from "@/utils/budgetGuard.server";
import { recordGatewayCall } from "@/utils/observability/recordGatewayUsage.server";
import { resolveOpenAICompatTransport } from "@/utils/providers/credentials.server";
import { chooseModel } from "@/utils/providers/defaultModel.server";
import type { ProviderId } from "@/utils/providers/types";
import {
  autoRagMinSimilarity,
  buildGroundingPrompt,
  retrieveCitationsReport,
  type Citation,
} from "@/utils/tools/kb.server";
import { generateEmbedWidget, type EmbedWidget } from "@/utils/embedBi.server";
import { outputMayChange } from "@/utils/guardrailStream";
import { guardRowsForAnswer } from "@/lib/visualBiGuard";
import { sqlToolScope } from "@/lib/sqlToolScope";
import { EMBED_CONFIG_UNREADABLE } from "@/utils/agents/agentConfigGate";
import { withSseHeartbeat } from "@/utils/sse.server";
import {
  applyOutputGuardrails,
  evaluateInputGuardrails,
  redactHistoryPII,
  parseGuardrails,
  tightenGuardrails,
  piiPolicy,
  type Guardrails,
} from "@/utils/guardrails";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

// Constant judge prompts — must match src/lib/swarmRuntime.ts semantics for
// condition and router nodes (the runtime sends only the node id; we decide
// the system prompt from the stored node's kind).
const CONDITION_SYSTEM = "You are a strict binary classifier. Reply only YES or NO.";
const ROUTER_SYSTEM =
  "You are a strict routing classifier. Reply with exactly one route name from the provided list — no other text.";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string | Array<Record<string, unknown>>;
};

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    const textPart = m.content.find((p) => p.type === "text") as { text?: string } | undefined;
    return textPart?.text ?? "";
  }
  return "";
}

function sseOnce(text: string, status = 200): Response {
  const payload =
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n` + "data: [DONE]\n\n";
  return new Response(payload, {
    status,
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", ...corsHeaders },
  });
}

/**
 * The chart beside an answer, as the agent's personal-data guardrail lets it
 * out (R615): its rows are what the chart draws, so an address masked in the
 * answer is masked on the chart too, and a policy that withholds an answer
 * holding one withholds the chart.
 */
function guardedWidget(widget: EmbedWidget | null, g: Guardrails): EmbedWidget | null {
  if (!widget) return null;
  const r = guardRowsForAnswer(widget.rows, g);
  if (Object.keys(r.counts).length === 0) return widget;
  if (piiPolicy(g).mode === "block") return null;
  return { ...widget, rows: r.rows };
}

// buildGroundingPrompt is shared with /api/chat — see kb.server.ts. A local
// copy here dropped retrieved text into the system prompt without defanging
// the SOURCES delimiters, and this route is the public, unauthenticated one.

type ResolvedConfig = {
  label: string;
  systemPrompt: string;
  provider: ProviderId;
  model: string;
  temperature: number;
  maxTokens: number;
  kbIds: string[];
  reranker?: { provider: string; model: string };
  guardrails: Guardrails;
  /**
   * The skills the agent or node runs with, as /api/chat applies them: a
   * node's own, else its linked agent's. The embed read none, so an agent
   * that followed a playbook in Agent Chat dropped it on a website (R638).
   */
  skillIds: string[];
  /** Agent-only: generate a visual BI widget alongside the answer. */
  biVisuals: boolean;
  /**
   * The uploaded tables the agent's SQL pick lets it read, carried here
   * because the BI widget runs the owner's data for an ANONYMOUS visitor.
   * null when nothing is picked (every table), as for the chat tool; a list,
   * even an empty one, is exactly what is picked (sqlToolScope, R613/R615).
   */
  sqlTableNames: string[] | null;
};

/**
 * The tables an agent's pick lets it read. Saved as
 * tools.toolConfigs.sql_query.{table_names, connection_names} (see api/chat).
 * Read with the connections because one pick covers both: a pick of only a
 * connection is a pick of no uploaded table, not of every one.
 */
function readSqlTables(tools: unknown): string[] | null {
  const cfg = (
    tools as {
      toolConfigs?: { sql_query?: { table_names?: unknown; connection_names?: unknown } };
    } | null
  )?.toolConfigs?.sql_query;
  return sqlToolScope(
    Array.isArray(cfg?.table_names) ? cfg.table_names : null,
    Array.isArray(cfg?.connection_names) ? cfg.connection_names : null,
  ).tables;
}

/** The non-empty strings of a saved id list; anything else is no list. */
function idList(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((s): s is string => typeof s === "string" && s.length > 0)
    : [];
}

/** Load the effective config for this embed call from the owner's rows. */
async function resolveConfig(
  keyRow: { resource_type: string; resource_id: string; user_id: string },
  nodeId: string | undefined,
): Promise<{ ok: true; cfg: ResolvedConfig } | { ok: false; status: number; error: string }> {
  if (keyRow.resource_type === "agent") {
    const { data: agent, error: agentErr } = await supabaseAdmin
      .from("agents")
      .select(
        "id, user_id, name, system_prompt, llm_provider, llm_model, temperature, max_tokens, knowledge_base_id, tools",
      )
      .eq("id", keyRow.resource_id)
      .maybeSingle();
    // R234: a dropped error made this say the agent "no longer exists" when
    // the truth was that it could not be asked — a sentence the read does not
    // support, and the one thing an embed's owner would act on by rebuilding
    // something that was never gone.
    if (agentErr) return { ok: false, status: 503, error: EMBED_CONFIG_UNREADABLE };
    if (!agent || agent.user_id !== keyRow.user_id) {
      return { ok: false, status: 404, error: "The embedded agent no longer exists." };
    }
    const tools = (agent.tools ?? {}) as {
      knowledgeBaseIds?: unknown;
      reranker?: { provider?: string; model?: string };
      guardrails?: unknown;
      biVisuals?: unknown;
      skillIds?: unknown;
    };
    const kbIds = [
      ...(agent.knowledge_base_id ? [agent.knowledge_base_id] : []),
      ...(Array.isArray(tools.knowledgeBaseIds)
        ? tools.knowledgeBaseIds.filter((s): s is string => typeof s === "string")
        : []),
    ];
    return {
      ok: true,
      cfg: {
        label: agent.name,
        systemPrompt: agent.system_prompt ?? "",
        provider: (agent.llm_provider || "openrouter") as ProviderId,
        // Empty = no choice: the instance default runs it (resolved per request).
        model: agent.llm_model || "",
        temperature: typeof agent.temperature === "number" ? agent.temperature : 0.4,
        maxTokens: typeof agent.max_tokens === "number" ? agent.max_tokens : 4096,
        kbIds: [...new Set(kbIds)],
        reranker:
          tools.reranker?.provider && tools.reranker.model
            ? { provider: tools.reranker.provider, model: tools.reranker.model }
            : undefined,
        guardrails: parseGuardrails(tools.guardrails),
        skillIds: idList(tools.skillIds),
        biVisuals: !!tools.biVisuals,
        sqlTableNames: readSqlTables(agent.tools),
      },
    };
  }

  // swarm node
  if (!nodeId) return { ok: false, status: 400, error: "nodeId is required for swarm embeds." };
  const { data: swarm, error: swarmErr } = await supabaseAdmin
    .from("swarms")
    .select("id, user_id, name, nodes, edges, published_nodes, published_edges, published_at")
    .eq("id", keyRow.resource_id)
    .maybeSingle();
  if (swarmErr) return { ok: false, status: 503, error: EMBED_CONFIG_UNREADABLE };
  if (!swarm || swarm.user_id !== keyRow.user_id) {
    return { ok: false, status: 404, error: "The embedded swarm no longer exists." };
  }
  // The PUBLISHED graph, as /api/embed serves the page (R636). This read the
  // draft: the visitor ran the published shape with each node's prompt,
  // model, knowledge base and guardrails as last saved on the canvas, so an
  // unpublished edit reached a public site at once, and a node deleted on the
  // canvas broke the embed. A swarm never published keeps serving its draft.
  const deployed = resolveDeployedGraph(swarm);
  const nodes = (Array.isArray(deployed.nodes) ? deployed.nodes : []) as Array<{
    id?: string;
    data?: Record<string, unknown>;
  }>;
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, status: 404, error: "Swarm node not found." };
  const d = (node.data ?? {}) as {
    kind?: string;
    label?: string;
    systemPrompt?: string;
    provider?: string;
    model?: string;
    temperature?: number;
    knowledgeBaseId?: string | null;
    reranker?: { provider?: string; model?: string } | null;
    guardrails?: Record<string, unknown>;
    agentId?: string;
    skillIds?: unknown;
  };

  // Judge nodes use fixed classifier prompts; agent nodes their saved prompt.
  let systemPrompt = d.systemPrompt ?? "";
  if (d.kind === "condition") systemPrompt = CONDITION_SYSTEM;
  else if (d.kind === "router") systemPrompt = ROUTER_SYSTEM;

  // A node linked to a saved agent inherits its KB + guardrails baseline.
  let agentKbId: string | null = null;
  let agentGuardrailsRaw: unknown;
  let agentReranker: { provider?: string; model?: string } | undefined;
  let agentSkillIds: string[] = [];
  if (d.agentId) {
    const { data: linked, error: linkedErr } = await supabaseAdmin
      .from("agents")
      .select("user_id, knowledge_base_id, tools")
      .eq("id", d.agentId)
      .maybeSingle();
    // R234: this one failed OPEN. The node inherits its knowledge base and its
    // guardrails baseline from the linked agent, so a failed read answered the
    // public without the grounding it is meant to cite and without the filters
    // its publisher set — and said nothing. A row that is genuinely absent, or
    // owned by someone else, is still a real answer and still skipped below.
    if (linkedErr) return { ok: false, status: 503, error: EMBED_CONFIG_UNREADABLE };
    if (linked && linked.user_id === keyRow.user_id) {
      agentKbId = linked.knowledge_base_id;
      const t = (linked.tools ?? {}) as {
        guardrails?: unknown;
        reranker?: { provider?: string; model?: string };
        skillIds?: unknown;
      };
      agentGuardrailsRaw = t.guardrails;
      agentReranker = t.reranker;
      agentSkillIds = idList(t.skillIds);
    }
  }

  const kbIds = [
    ...(d.knowledgeBaseId ? [d.knowledgeBaseId] : []),
    ...(agentKbId ? [agentKbId] : []),
  ];
  const reranker = d.reranker?.provider && d.reranker.model ? d.reranker : agentReranker;
  // The node's guardrails are added to the linked agent's, and loosen none of
  // them — same as /api/chat.
  const mergedGuardrails = tightenGuardrails(parseGuardrails(agentGuardrailsRaw), d.guardrails);

  return {
    ok: true,
    cfg: {
      label: `${swarm.name} · ${d.label ?? nodeId}`,
      systemPrompt,
      provider: (d.provider || "openrouter") as ProviderId,
      model: d.model || "",
      // The canvas's rule (R635): 0.1 for an evaluate or extract node left unset.
      temperature: nodeTemperature(d),
      maxTokens: 8192,
      kbIds: [...new Set(kbIds)],
      reranker:
        reranker?.provider && reranker.model
          ? { provider: reranker.provider, model: reranker.model }
          : undefined,
      guardrails: mergedGuardrails,
      // The node's own when it has any, else the linked agent's: the canvas
      // sends a node's list only when it is not empty, and /api/chat then
      // falls back to the agent's saved one.
      skillIds: idList(d.skillIds).length > 0 ? idList(d.skillIds) : agentSkillIds,
      biVisuals: false,
      // Swarm nodes never generate a widget (biVisuals is false above), but the
      // node's own allow-list is carried anyway so enabling it later cannot
      // reintroduce the bypass by forgetting this line.
      sqlTableNames: (() => {
        const t = (
          d as { toolConfigs?: { sql_table_names?: unknown; sql_connection_names?: unknown } }
        ).toolConfigs;
        return sqlToolScope(
          Array.isArray(t?.sql_table_names) ? t.sql_table_names : null,
          Array.isArray(t?.sql_connection_names) ? t.sql_connection_names : null,
        ).tables;
      })(),
    },
  };
}

export const Route = createFileRoute("/api/embed/chat")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: corsHeaders }),
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => ({}))) as {
          embedKey?: string;
          parentOrigin?: string;
          previewToken?: string;
          nodeId?: string;
          messages?: ChatMessage[];
        };
        if (!Array.isArray(body.messages) || body.messages.length === 0) {
          return json({ error: "messages array is required" }, 400);
        }
        if (body.messages.length > 60 || JSON.stringify(body.messages).length > 200_000) {
          return json({ error: "Conversation too large for an embed." }, 413);
        }
        if (await rateLimitedGlobal(`chat:${body.embedKey ?? "?"}`, 30)) {
          return json({ error: "Rate limited — please slow down." }, 429);
        }

        const v = await validateEmbedKey({
          key: body.embedKey,
          parentOrigin: body.parentOrigin,
          previewToken: body.previewToken,
          ip: clientIp(request),
          userAgent: clientUserAgent(request),
          request,
        });
        if (!v.ok) return json({ error: v.error }, v.status);
        const keyRow = v.row;
        if (keyRow.resource_type === "bi_dashboard") {
          return json({ error: "This embed key is for a dashboard, not a chat." }, 400);
        }

        const resolved = await resolveConfig(keyRow, body.nodeId);
        if (!resolved.ok) return json({ error: resolved.error }, resolved.status);
        const cfg = resolved.cfg;
        // The agent's or node's model when its owner can use it, else the
        // instance default (providers/defaultModel.server).
        {
          const chosen = await chooseModel(keyRow.user_id, {
            provider: cfg.provider,
            model: cfg.model || null,
          });
          if (!chosen.ok) {
            return json(
              {
                error:
                  "This assistant is temporarily unavailable — neither its model nor the workspace default can run.",
              },
              503,
            );
          }
          cfg.provider = chosen.provider;
          cfg.model = chosen.model;
        }

        // Model governance applies to embeds too. This surface executes the
        // OWNER's stored model on behalf of anonymous strangers, and it was
        // the one LLM gateway with no rules check at all — so an owner whose
        // access an admin had revoked (or who never had any, under deny-by-
        // default) kept a public endpoint running that model indefinitely.
        {
          const { getEffectiveModelRules, isModelAllowed } = await import("@/utils/iam.server");
          const rules = await getEffectiveModelRules(supabaseAdmin, keyRow.user_id);
          if (!isModelAllowed(rules, cfg.provider, cfg.model)) {
            return json(
              {
                error:
                  "This assistant is temporarily unavailable — its model is not permitted by the workspace's policy.",
              },
              403,
            );
          }
        }

        // Visitors keep only user/assistant roles — system is server-owned.
        const history: ChatMessage[] = body.messages.filter(
          (m) => m && (m.role === "user" || m.role === "assistant"),
        );
        const userText = lastUserText(history);

        // Input guardrails (the owner's policy applies to strangers first).
        const inputDecision = evaluateInputGuardrails(userText, cfg.guardrails);
        if (!inputDecision.allowed) {
          return sseOnce(
            inputDecision.reason ?? "Your message was blocked by this agent's policy.",
          );
        }
        if (inputDecision.outboundText !== userText) {
          for (let i = history.length - 1; i >= 0; i--) {
            if (history[i].role === "user" && typeof history[i].content === "string") {
              history[i] = { ...history[i], content: inputDecision.outboundText };
              break;
            }
          }
        }
        // And every earlier message (R351): the widget sends the visitor's
        // whole conversation with each turn, so a value redacted when it was
        // typed went back to the model raw on every turn after.
        const guardedHistory = redactHistoryPII(history, cfg.guardrails).messages;
        guardedHistory.forEach((m, i) => (history[i] = m));

        // RAG over the resource's wired knowledge bases.
        let citations: Citation[] = [];
        // A search that fell short is told to the model as that, not as "the
        // documents had no match".
        let searchShort: string[] = [];
        if (cfg.kbIds.length > 0 && userText) {
          try {
            const report = await retrieveCitationsReport({
              sb: supabaseAdmin,
              extraKbIds: cfg.kbIds,
              query: inputDecision.outboundText,
              topK: 5,
              userId: keyRow.user_id,
              // scopeUserId bounds the KBs this call will read to the embed
              // owner's own, their IAM-granted ones, and samples — so a wired
              // id for a knowledge base the owner does not own (one they merely
              // learned) is dropped, not retrieved (VA-2026-10-25-10). The
              // chunk RPCs run as the service role with RLS off, so this scope
              // is the boundary; without it a configured foreign KB was read.
              scopeUserId: keyRow.user_id,
              reranker: cfg.reranker,
              minSimilarity: autoRagMinSimilarity(),
              // userId above is the KEY OWNER (it resolves embedding
              // credentials); the person asking is an anonymous visitor.
              // Without this flag, connector documents scoped 'private' or
              // 'source_acl' would be retrievable by anyone with the embed URL.
              principal: { anonymous: true },
            });
            citations = report.citations;
            searchShort = report.degraded;
          } catch (e) {
            console.warn("[embed chat] RAG failed:", (e as Error).message);
            searchShort = ["the search could not be run"];
          }
        }
        // Skills go in front of the prompt, and grounding builds on both, as
        // in /api/chat (R634, R638). Every skill inline: the embed has no
        // tool loop to serve use_skill. A failed read answers 503 like the
        // rest of the config (R234) rather than run without the playbook.
        let basePrompt = cfg.systemPrompt;
        if (cfg.skillIds.length > 0) {
          const skills = await embedSkillsBlock(keyRow.user_id, cfg.skillIds);
          if (!skills.ok) return json({ error: EMBED_CONFIG_UNREADABLE }, 503);
          if (skills.block) {
            basePrompt = basePrompt ? `${skills.block}\n\n${basePrompt}` : skills.block;
          }
        }
        // `searched` is the same condition that gated retrieval above — a
        // widget with no knowledge base wired must not claim one was consulted.
        const systemPrompt = buildGroundingPrompt(citations, basePrompt, {
          searched: cfg.kbIds.length > 0 && !!userText,
          degraded: searchShort,
        });

        // Budget gate. Anonymous visitors spend the OWNER's credits here, so
        // this is the surface where a per-credential cap matters most. Refuse
        // in-band (SSE) so the embedded chat shows the message instead of a
        // silent failure.
        const budget = await getBudgetDecision(keyRow.user_id, {
          type: "embed_key",
          id: keyRow.id,
        });
        if (budget.over) return sseOnce(budgetMessage(budget));

        const transport = await resolveOpenAICompatTransport({
          userId: keyRow.user_id,
          provider: cfg.provider,
        });
        if (!transport || (!transport.apiKey && cfg.provider !== "ollama")) {
          return json({ error: "This embed's AI provider is not configured." }, 503);
        }

        touchEmbedKey(keyRow, clientIp(request));
        const startedAt = Date.now();
        const upstreamCtrl = new AbortController();
        const timer = setTimeout(() => upstreamCtrl.abort(), 180_000);
        let upstream: Response;
        try {
          upstream = await providerFetch(transport.endpointUrl, {
            method: "POST",
            signal: upstreamCtrl.signal,
            headers: {
              "Content-Type": "application/json",
              ...(transport.apiKey ? { Authorization: `Bearer ${transport.apiKey}` } : {}),
              ...(transport.extraHeaders ?? {}),
            },
            body: JSON.stringify({
              model: cfg.model,
              messages: [
                ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
                ...history,
              ],
              temperature: cfg.temperature,
              max_tokens: cfg.maxTokens,
              stream: true,
            }),
          });
        } catch (e) {
          clearTimeout(timer);
          if ((e as Error).name === "AbortError") {
            return json({ error: "The model provider did not respond." }, 504);
          }
          throw e;
        }
        if (!upstream.ok || !upstream.body) {
          clearTimeout(timer);
          const errText = await upstream.text().catch(() => "");
          void recordGatewayCall({
            userId: keyRow.user_id,
            costScope: { type: "embed_key", id: keyRow.id },
            surface: `Embed: ${cfg.label}`,
            model: cfg.provider === "openrouter" ? cfg.model : `${cfg.provider}/${cfg.model}`,
            promptText: inputDecision.safeText,
            latencyMs: Date.now() - startedAt,
            status: "error",
            errorMessage: `Upstream ${upstream.status}: ${errText.slice(0, 200)}`,
            // An error status billed nothing; an OK answer with no body may have.
            notBilled: !upstream.ok,
          });
          return json({ error: `Model provider error (${upstream.status}).` }, 502);
        }

        const gatewayModel =
          cfg.provider === "openrouter" ? cfg.model : `${cfg.provider}/${cfg.model}`;
        // Held and checked whenever a guardrail could change the text, as
        // /api/chat does (guardrailStream.ts). Holding it only for "Enable
        // output filtering" streamed an answer the personal-data guardrail
        // should have masked, as the model wrote it, to anonymous visitors
        // (R615): that setting is its own switch, on whether filtering is.
        const bufferOutput = outputMayChange(cfg.guardrails) || cfg.guardrails.enableOutputFilters;
        const encoder = new TextEncoder();
        const decoder = new TextDecoder();

        // Accumulate assistant text (for the trace and, when output filters
        // are on, for post-hoc guardrail application before anything is
        // surfaced to the visitor).
        let assistantText = "";
        let sseBuffer = "";

        const consumeChunk = (chunkText: string) => {
          sseBuffer += chunkText;
          let idx: number;
          while ((idx = sseBuffer.indexOf("\n")) !== -1) {
            const line = sseBuffer.slice(0, idx).trim();
            sseBuffer = sseBuffer.slice(idx + 1);
            if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
            try {
              const p = JSON.parse(line.slice(6)) as {
                choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
              };
              const delta =
                p.choices?.[0]?.delta?.content ?? p.choices?.[0]?.message?.content ?? "";
              if (typeof delta === "string") assistantText += delta;
            } catch {
              /* keep-alives / comments */
            }
          }
        };

        const finishTrace = (status: "success" | "error") => {
          clearTimeout(timer);
          void recordGatewayCall({
            userId: keyRow.user_id,
            costScope: { type: "embed_key", id: keyRow.id },
            surface: `Embed: ${cfg.label}`,
            model: gatewayModel,
            promptText: inputDecision.safeText,
            responseText: assistantText,
            latencyMs: Date.now() - startedAt,
            status,
          });
        };

        const reader = upstream.body.getReader();

        if (bufferOutput) {
          // Guardrailed: consume fully, filter, then emit once.
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) consumeChunk(decoder.decode(value, { stream: true }));
            }
          } catch (e) {
            finishTrace("error");
            return json({ error: `Stream error: ${(e as Error).message}` }, 502);
          }
          finishTrace("success");
          const decision = applyOutputGuardrails(assistantText, cfg.guardrails, {
            hadCitations: citations.length > 0,
          });
          const finalText = decision.blocked
            ? "The response was withheld by this agent's guardrails."
            : decision.text;
          let payload = "";
          if (citations.length > 0) {
            payload += `event: citations\ndata: ${JSON.stringify({ citations })}\n\n`;
          }
          payload += `data: ${JSON.stringify({ choices: [{ delta: { content: finalText } }] })}\n\n`;
          if (cfg.biVisuals && !decision.blocked) {
            // The question as the guardrail let the model see it (R615): the
            // chart's model is a model too, and its trace keeps the prompt.
            const widget = guardedWidget(
              await generateEmbedWidget({
                ownerId: keyRow.user_id,
                provider: cfg.provider,
                model: cfg.model,
                question: inputDecision.outboundText,
                sqlTableNames: cfg.sqlTableNames,
              }),
              cfg.guardrails,
            );
            if (widget) payload += `event: widget\ndata: ${JSON.stringify({ widget })}\n\n`;
          }
          payload += "data: [DONE]\n\n";
          return new Response(payload, {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              ...corsHeaders,
            },
          });
        }

        // Streaming passthrough with a citations preamble + trace tee.
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            if (citations.length > 0) {
              controller.enqueue(
                encoder.encode(`event: citations\ndata: ${JSON.stringify({ citations })}\n\n`),
              );
            }
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  consumeChunk(decoder.decode(value, { stream: true }));
                  controller.enqueue(value);
                }
              }
              // Visual BI answer: after the text, append a widget generated from
              // the owner's data (best-effort, never breaks the answer stream).
              if (cfg.biVisuals) {
                try {
                  const widget = guardedWidget(
                    await generateEmbedWidget({
                      ownerId: keyRow.user_id,
                      provider: cfg.provider,
                      model: cfg.model,
                      question: inputDecision.outboundText,
                      sqlTableNames: cfg.sqlTableNames,
                    }),
                    cfg.guardrails,
                  );
                  if (widget) {
                    controller.enqueue(
                      encoder.encode(`event: widget\ndata: ${JSON.stringify({ widget })}\n\n`),
                    );
                  }
                } catch {
                  /* widget is optional */
                }
              }
              finishTrace("success");
              controller.close();
            } catch (e) {
              finishTrace("error");
              controller.error(e);
            }
          },
          cancel() {
            finishTrace("success");
            void reader.cancel();
          },
        });
        return new Response(withSseHeartbeat(stream), {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            ...corsHeaders,
          },
        });
      },
    },
  },
});
