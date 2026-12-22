// POST /api/embed — resolve + BI "Ask AI" for iframe embeds.
//
// Actions (JSON body, action field):
//   resolve — validate an embed key against the embedding page's origin and
//     return a SANITIZED payload for the embedded resource. Agent and swarm
//     system prompts, tool configs, KB wiring etc. never leave the server;
//     /api/embed/chat re-derives them per call from the stored rows.
//   ask — BI dashboards only (and only when the key has allow_ai): answer a
//     viewer question over the dashboard's stored widget snapshots, using
//     the OWNER's provider credentials and the dashboard's reader model.
//   stamp — BI dashboards only: when the data last changed, and how often it
//     refreshes (R576). An open embed asks this once a minute and resolves
//     again, with `quiet`, only when it has moved. A quiet resolve is the same
//     view, not another, and both draw on their own rate-limit buckets, so
//     embeds left open never use up the first loads of new visitors.
//
// Auth is the embed key itself (a capability token scoped to one resource +
// domain allow-list) — see src/utils/embed.server.ts.
//
// A key may additionally require a SIGNED VIEWER: an HMAC token minted by the
// host's backend naming who is looking, which we turn into row filters over
// the stored results. Both actions go through the same decision, because the
// analyst reads the same rows the charts draw — scoping one and not the other
// would leak the whole dashboard in prose. See src/utils/embedViewer.server.ts.

import { createFileRoute } from "@tanstack/react-router";
import { chooseModel } from "@/utils/providers/defaultModel.server";
import { providerFetch } from "@/utils/ssrfGuard.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sanitizePublicPages, sanitizePublicWidgets } from "@/lib/biDashboards";
import {
  describeViewerScope,
  scopePages,
  scopeWidgets,
  scopeWidgetsForAi,
} from "@/lib/embedViewerScope";
import { resolveDeployedGraph } from "@/lib/swarmPublish";
import { decideViewerScope } from "@/utils/embedViewer.server";
import { touchEmbedKey, validateEmbedKey } from "@/utils/embed.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";
import { dashboardDataStamp } from "@/utils/bi/dataStamp.server";
import { budgetMessage, getBudgetDecision } from "@/utils/budgetGuard.server";
import { clientIp, clientUserAgent } from "@/utils/requestMeta.server";
import { recordGatewayCall, extractUsage } from "@/utils/observability/recordGatewayUsage.server";
import { resolveOpenAICompatTransport } from "@/utils/providers/credentials.server";
import { isBiCompatProvider, parseModelChoice } from "@/utils/providers/modelChoice";
import { earlyJson } from "@/utils/http/earlyHeaders.server";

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

// Node fields that are safe to ship to an anonymous embed viewer. System
// prompts, tools, tool configs, KB ids, rerankers, guardrails and memory
// settings stay server-side; /api/embed/chat re-loads them by node id.
const SAFE_NODE_FIELDS = [
  "label",
  "kind",
  "avatar",
  "provider",
  "model",
  "inputs",
  "outputVar",
  "routerPrompt",
  "conditionPrompt",
  "loopCount",
  "maxLoops",
] as const;

// Deliberately generic. The analyst's actual tables and columns stay
// server-side, so the starters cannot name them — a schema-shaped prompt list
// is a schema disclosure to anyone who loads the page.
const STARTER_QUESTIONS = [
  "What changed most recently, and why?",
  "Which segment is underperforming?",
  "Show me the trend over the last year.",
];

function sanitizeSwarmNodes(nodes: unknown): Record<string, unknown>[] {
  if (!Array.isArray(nodes)) return [];
  return (nodes as Record<string, unknown>[]).map((n) => {
    const data = (n.data ?? {}) as Record<string, unknown>;
    const safe: Record<string, unknown> = {};
    for (const f of SAFE_NODE_FIELDS) {
      if (data[f] !== undefined) safe[f] = data[f];
    }
    return { id: n.id, type: n.type, position: n.position ?? { x: 0, y: 0 }, data: safe };
  });
}

/**
 * Each action's rate-limit bucket per embed key, per minute. An open embed's
 * minute checks and quiet reloads count apart from first loads (R576): one
 * bucket for all three would let a page left open on many screens turn new
 * visitors away. A stamp is two small reads, so it is allowed the most.
 */
function embedRateLimit(
  action: "resolve" | "ask" | "stamp",
  quiet: boolean,
): { bucket: string; perMinute: number } {
  if (action === "ask") return { bucket: "ask", perMinute: 10 };
  if (action === "stamp") return { bucket: "stamp", perMinute: 600 };
  return quiet ? { bucket: "refetch", perMinute: 60 } : { bucket: "resolve", perMinute: 60 };
}

export const Route = createFileRoute("/api/embed")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: corsHeaders }),
      POST: earlyJson(corsHeaders, async ({ request }) => {
        const body = (await request.json().catch(() => ({}))) as {
          action?: string;
          key?: string;
          parentOrigin?: string;
          previewToken?: string;
          question?: string;
          /** Host-minted, HMAC-signed token naming the viewer. */
          viewerToken?: string;
          /** An open embed reloading new data: not another view (R576). */
          quiet?: boolean;
        };

        if (body.action !== "resolve" && body.action !== "ask" && body.action !== "stamp") {
          return json({ error: "Unknown action" }, 400);
        }
        const quiet = body.quiet === true;
        const limit = embedRateLimit(body.action, quiet);
        if (await rateLimitedGlobal(`${limit.bucket}:${body.key ?? "?"}`, limit.perMinute)) {
          return json({ error: "Rate limited — please slow down." }, 429);
        }

        const v = await validateEmbedKey({
          key: body.key,
          parentOrigin: body.parentOrigin,
          previewToken: body.previewToken,
          ip: clientIp(request),
          userAgent: clientUserAgent(request),
          request,
        });
        if (!v.ok) return json({ error: v.error }, v.status);
        const keyRow = v.row;

        // ── stamp (BI dashboards) ──────────────────────────────────────
        if (body.action === "stamp") {
          if (keyRow.resource_type !== "bi_dashboard") {
            return json({ error: "Only a dashboard embed has data to check." }, 400);
          }
          const { data: dash } = await supabaseAdmin
            .from("bi_dashboards")
            .select("id, updated_at, user_id")
            .eq("id", keyRow.resource_id)
            .maybeSingle();
          if (!dash || dash.user_id !== keyRow.user_id) {
            return json({ error: "The embedded dashboard no longer exists." }, 404);
          }
          // A viewer refused the dashboard is refused its timings too.
          const decision = await decideViewerScope(keyRow, body.viewerToken);
          if (decision.kind === "refused") return json({ error: decision.message }, 403);
          return json({ stamp: await dashboardDataStamp(dash.id, dash.updated_at) });
        }

        // ── resolve ────────────────────────────────────────────────────
        if (body.action === "resolve") {
          if (!quiet) touchEmbedKey(keyRow, clientIp(request));

          if (keyRow.resource_type === "agent") {
            const { data: agent } = await supabaseAdmin
              .from("agents")
              .select("id, name, description, user_id")
              .eq("id", keyRow.resource_id)
              .maybeSingle();
            if (!agent || agent.user_id !== keyRow.user_id) {
              return json({ error: "The embedded agent no longer exists." }, 404);
            }
            return json({
              type: "agent",
              name: agent.name,
              description: agent.description,
            });
          }

          if (keyRow.resource_type === "swarm") {
            const { data: swarm } = await supabaseAdmin
              .from("swarms")
              .select(
                "id, name, description, nodes, edges, user_id, published_nodes, published_edges, published_at",
              )
              .eq("id", keyRow.resource_id)
              .maybeSingle();
            if (!swarm || swarm.user_id !== keyRow.user_id) {
              return json({ error: "The embedded swarm no longer exists." }, 404);
            }
            // An embed on someone else's website is a deployed surface like any
            // other, so it serves the PUBLISHED graph. Embeds created before
            // publishing existed have no snapshot and keep serving the draft.
            const deployed = resolveDeployedGraph(swarm);
            const nodes = sanitizeSwarmNodes(deployed.nodes);
            if (nodes.some((n) => (n.data as { kind?: string }).kind === "approval")) {
              return json(
                {
                  error:
                    "This swarm contains a human-approval step and cannot run in an embed. Remove the approval gate or embed a different swarm.",
                },
                422,
              );
            }
            return json({
              type: "swarm",
              name: swarm.name,
              description: swarm.description,
              nodes,
              edges: Array.isArray(deployed.edges) ? deployed.edges : [],
            });
          }

          if (keyRow.resource_type === "ai_analyst") {
            const { loadEmbeddedAnalyst } = await import("@/utils/analyst/run.server");
            const analyst = await loadEmbeddedAnalyst(keyRow.resource_id, keyRow.user_id);
            if (!analyst) {
              return json({ error: "The embedded analyst no longer exists." }, 404);
            }
            // The analyst's MODEL and data scope stay server-side. A visitor
            // needs a name to see and questions to click; publishing which
            // tables it reads would hand a stranger the schema.
            return json({
              type: "ai_analyst",
              name: analyst.name,
              starters: STARTER_QUESTIONS,
            });
          }

          // bi_dashboard
          const { data: dash } = await supabaseAdmin
            .from("bi_dashboards")
            .select(
              "id, name, description, widgets, layout, pages, filters, theme, updated_at, ai_model, user_id",
            )
            .eq("id", keyRow.resource_id)
            .maybeSingle();
          if (!dash || dash.user_id !== keyRow.user_id) {
            return json({ error: "The embedded dashboard no longer exists." }, 404);
          }
          // Usage analytics: embed views are stamped with the service role.
          // An open embed taking new data is the same view (R576).
          if (!quiet) {
            void supabaseAdmin
              .rpc("bi_touch_view", { _dashboard_id: dash.id })
              .then(() => {})
              .then(undefined, () => {});
          }
          // Hydrate row snapshots from the results store (anonymous viewers
          // have no session for its RLS), then sanitise as before.
          const { hydrateDashboardAdmin } = await import("@/utils/bi/results.server");
          const hydratedDash = await hydrateDashboardAdmin(dash.id, dash);

          // Per-viewer scoping. A refusal is a 403 rather than an empty
          // dashboard: "you are not authorised" and "there is no data" look
          // the same on screen and mean opposite things.
          const decision = await decideViewerScope(keyRow, body.viewerToken);
          if (decision.kind === "refused") return json({ error: decision.message }, 403);
          const filters = decision.kind === "scoped" ? decision.filters : [];

          return json({
            type: "bi_dashboard",
            name: hydratedDash.name,
            description: hydratedDash.description,
            widgets: sanitizePublicWidgets(scopeWidgets(hydratedDash.widgets, filters)),
            layout: hydratedDash.layout,
            pages: sanitizePublicPages(scopePages(hydratedDash.pages, filters)),
            filters: dash.filters,
            theme: dash.theme,
            updated_at: dash.updated_at,
            allowAi: keyRow.allow_ai,
            // The viewer must be told the numbers are a subset. A subset shown
            // as a total is the same wrong answer whether policy or a bug
            // produced it.
            viewerScope: describeViewerScope(filters),
          });
        }

        // ── ask (BI dashboards with allow_ai) ──────────────────────────
        if (keyRow.resource_type !== "bi_dashboard" || !keyRow.allow_ai) {
          return json({ error: "AI analyst is not enabled for this embed." }, 403);
        }
        const question = (body.question ?? "").trim().slice(0, 2000);
        if (!question) return json({ error: "question required" }, 400);

        // Budget gate. This action makes a real model call and bills the OWNER
        // through recordGatewayCall with costScope { type: "embed_key" } — the
        // same scope /api/embed/chat meters against — but it never asked
        // whether that budget had anything left. So an owner who set a cap saw
        // it enforced on embedded CHAT and silently not on embedded ASK, on the
        // same key, spending from the same pot. Anonymous visitors are the ones
        // spending, which is exactly where a per-credential cap is supposed to
        // hold.
        const budget = await getBudgetDecision(keyRow.user_id, {
          type: "embed_key",
          id: keyRow.id,
        });
        if (budget.over) return json({ error: budgetMessage(budget) }, 402);

        // Context comes from the STORED dashboard — never from the client.
        const { data: dash } = await supabaseAdmin
          .from("bi_dashboards")
          .select("id, name, widgets, pages, ai_model, user_id")
          .eq("id", keyRow.resource_id)
          .maybeSingle();
        if (!dash || dash.user_id !== keyRow.user_id) {
          return json({ error: "The embedded dashboard no longer exists." }, 404);
        }
        // Hydrate, as `resolve` does. Row snapshots live in bi_widget_results,
        // not in the document — updateDashboard strips them at the single write
        // chokepoint — so reading dash.widgets directly handed the model
        // row-less stubs and it answered "the data cannot answer that" about
        // dashboards full of data.
        const { hydrateDashboardAdmin: hydrateForAsk } = await import("@/utils/bi/results.server");
        const askDash = await hydrateForAsk(dash.id, dash);
        // Same viewer decision as `resolve`. The analyst reads the rows the
        // charts draw, so scoping one path and not the other would answer a
        // tenant's question with every tenant's numbers — a leak in prose.
        const askDecision = await decideViewerScope(keyRow, body.viewerToken);
        if (askDecision.kind === "refused") return json({ error: askDecision.message }, 403);
        const widgets = scopeWidgetsForAi(
          askDash.widgets,
          askDecision.kind === "scoped" ? askDecision.filters : [],
        ) as {
          title?: string;
          kind?: string;
          columns?: string[];
          rows?: Record<string, unknown>[];
          text?: string;
        }[];
        const context = widgets
          .slice(0, 16)
          .map((w) => {
            if (w.kind === "text") return `NOTE "${w.title}":\n${(w.text ?? "").slice(0, 800)}`;
            const cols = (w.columns ?? []).join(", ");
            const sample = JSON.stringify((w.rows ?? []).slice(0, 15));
            return `WIDGET "${w.title}"\nCOLUMNS: ${cols}\nROWS (sample of ${w.rows?.length ?? 0}): ${sample}`;
          })
          .join("\n\n");

        // Reader model chosen by the publisher, when the owner (whose
        // credentials execute it) can use it; else the instance default.
        const choice = parseModelChoice(dash.ai_model);
        const chosen = await chooseModel(
          keyRow.user_id,
          choice && isBiCompatProvider(choice.provider) ? choice : null,
        );
        if (!chosen.ok || !isBiCompatProvider(chosen.provider)) {
          return json({ error: "The AI analyst is not configured for this dashboard." }, 503);
        }
        const provider = chosen.provider;
        const model = chosen.model;
        const transport = await resolveOpenAICompatTransport({ userId: keyRow.user_id, provider });
        if (!transport || (!transport.apiKey && provider !== "ollama")) {
          return json({ error: "The AI analyst is not configured for this dashboard." }, 503);
        }

        touchEmbedKey(keyRow, clientIp(request));
        const startedAt = Date.now();
        const upstreamCtrl = new AbortController();
        const timer = setTimeout(() => upstreamCtrl.abort(), 90_000);
        let r: Response;
        try {
          r = await providerFetch(transport.endpointUrl, {
            method: "POST",
            signal: upstreamCtrl.signal,
            headers: {
              "Content-Type": "application/json",
              ...(transport.apiKey ? { Authorization: `Bearer ${transport.apiKey}` } : {}),
              ...(transport.extraHeaders ?? {}),
            },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: "system",
                  content:
                    "You are a BI analyst answering questions about a published dashboard. " +
                    "Use ONLY the widget data provided — never invent numbers. If the data cannot answer the " +
                    "question, say so briefly and name what data would be needed. Answer in tight markdown " +
                    "with specific figures, rounded for readability. " +
                    'Output JSON only: { "answer": "<markdown>" }.',
                },
                {
                  role: "user",
                  content: `DASHBOARD DATA:\n${context}\n\nQUESTION: ${question}\n\nReturn JSON: { "answer": "..." }`,
                },
              ],
              response_format: { type: "json_object" },
              temperature: 0.1,
            }),
          });
        } catch (e) {
          if ((e as Error).name === "AbortError") {
            return json({ error: "The AI analyst timed out. Try again." }, 504);
          }
          throw e;
        } finally {
          clearTimeout(timer);
        }
        if (!r.ok) {
          const errText = await r.text().catch(() => "");
          console.warn(`[embed ask] upstream ${r.status}: ${errText.slice(0, 200)}`);
          return json({ error: `AI analyst error (${r.status}).` }, 502);
        }
        const data = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content ?? "{}";
        const usage = extractUsage(data);
        void recordGatewayCall({
          userId: keyRow.user_id,
          costScope: { type: "embed_key", id: keyRow.id },
          surface: `Embed Ask: ${dash.name}`,
          model: provider === "openrouter" ? model : `${provider}/${model}`,
          promptText: question,
          responseText: text,
          tokensIn: usage?.tokensIn,
          tokensOut: usage?.tokensOut,
          providerCostUsd: usage?.costUsd,
          latencyMs: Date.now() - startedAt,
          status: "success",
        });
        const cleaned = text
          .trim()
          .replace(/^```(?:json)?/i, "")
          .replace(/```$/, "")
          .trim();
        try {
          const parsed = JSON.parse(cleaned) as { answer?: string };
          return json({ answer: parsed.answer ?? cleaned });
        } catch {
          return json({ answer: cleaned.slice(0, 4000) });
        }
      }),
    },
  },
});
