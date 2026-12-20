// Server-side tool registry for the agent's tool-calling loop.
//
// We expose four classes of tools to the LLM (via OpenAI-compatible
// function calling):
//
//   1. kb_search          — keyword RAG over the user's knowledge_documents
//   2. web_search         — DuckDuckGo Instant Answer (no key needed)
//   3. n8n_run_workflow   — executes a workflow on the user's connected n8n
//   4. mcp_call_tool      — calls a tool on a connected MCP server (Streamable HTTP)
//
// Each tool runs server-side with the user's auth token / env so we never
// trust the model with raw credentials. All errors are caught and returned
// as JSON strings so the model can read them and recover.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  listDataTablesTool,
  runListDataTables,
  runSqlQuery,
  scopeToVisibleTables,
  sqlQueryTool,
} from "./sql.server";
import { SQL_SCHEMA_SUMMARY_MAX_CHARS, summarizeTablesForPrompt } from "@/lib/sqlSchemaSummary";
import { columnsVisibleTo } from "@/utils/data/sharedDatasets.server";
import { metricQueryTool, runMetricQuery, semanticCatalogForCtx } from "./metric.server";
import { ontologyCatalogForCtx, ontologyQueryTool, runOntologyTool } from "./ontology.server";
import { auditEvent } from "@/utils/audit.server";
import { resultDigest } from "@/utils/provenance/canonical";
import { ASK_LIMITS, ASK_USER_RULE, ASK_USER_TOOL, readAsk } from "@/lib/askUser";

/**
 * Rows the warehouse tool retrieves per query. Named because the result digest
 * recorded for provenance is taken over exactly this many rows, and replay
 * must re-run under the same cap to compare like with like.
 */
const WAREHOUSE_TOOL_ROW_CAP = 200;
import { assertPublicUrl, safeFetch } from "@/utils/ssrfGuard.server";
import { mcpBearerToken } from "@/lib/mcp/auth.server";
import { MCP_CONNECT_BUDGET_MS } from "@/utils/mcpApps/budgets";
import { requestInSession, type McpSend } from "@/utils/mcpApps/session";
import { parseJsonOrSse } from "@/utils/mcpApps/sse";
import { resolveIntegrationConfig } from "@/utils/providers/integrationConfig.server";
import { integrationHosts } from "@/utils/providers/integrationHosts";
import { containsSecretRef, resolveSecretRefs } from "@/utils/secrets.server";
import { sqlToolScope } from "@/lib/sqlToolScope";
import { webToolKeyHost } from "@/lib/webToolProviders";
import {
  docsSearchTool,
  findMyWorkTool,
  runDocsSearch,
  runFindMyWork,
} from "@/utils/assistant/tools.server";
import { type InactiveTool, inactiveTools, inactiveToolsNote } from "@/lib/inactiveTools";
import { matchName } from "@/lib/matchName";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import { executeWarehouseQuery, listWarehouseTables } from "@/utils/warehouse/drivers.server";
import {
  memoryRememberTool,
  memoryRecallTool,
  memoryForgetTool,
  memorySetTool,
  memoryGetTool,
  runMemoryRemember,
  runMemoryRecall,
  runMemoryForget,
  runMemorySet,
  runMemoryGet,
  type MemoryToolContext,
} from "@/utils/memory/tools.server";
import { mcpCallUrl } from "@/lib/mcp/callUrl";
import { planN8nWebhookRun, workflowFromApi } from "@/utils/n8nWebhookRun";
import { readTextPrefix } from "@/utils/http/readTextPrefix";

/** n8n's description of one workflow: nodes, parameters, pinned data. */
const N8N_WORKFLOW_MAX_CHARS = 8 * 1024 * 1024;
/** n8n's list of up to 50 workflows, each with its nodes. */
const N8N_LIST_MAX_CHARS = 16 * 1024 * 1024;
/** What a webhook's answer may bring back into the agent's turn. */
const N8N_RESULT_MAX_CHARS = 256 * 1024;
/** How long a trigger that answers at the workflow's end is waited for. */
const N8N_RESULT_WAIT_MS = 60_000;

export type ToolDef = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type AgentToolContext = {
  userId: string;
  agentId?: string;
  authToken?: string;
  sb: SupabaseClient<Database>;
  // Optional — present when the chat route is handling a real conversation
  // (playground or swarm node). Required for memory_set/memory_get scratchpad.
  conversationId?: string | null;
  // Optional — explicit retrieval re-ranker from the request body (swarm
  // nodes); standalone agents carry theirs in tools.reranker instead.
  reranker?: { provider: string; model: string };
  // Set ONLY on headless (API-key / scheduled) runs, where `sb` is the
  // service-role client (RLS disabled). Data loaders MUST then explicitly
  // restrict results to this owner's rows + public samples — the sole tenant
  // guard in the absence of a user JWT. Never set on the normal RLS path.
  scopeUserId?: string;
  /**
   * The decision this tool call serves (see provenance/decision.server.ts).
   * Stamped on every audit row a tool writes, so the data an answer read can be
   * assembled from the answer's id rather than guessed at from timestamps.
   */
  decisionId?: string;
};

/**
 * Restrict a read of a user-owned table to the run's owner.
 *
 * THE HOLE THIS CLOSES. On the normal path `ctx.sb` is an anon-key client
 * carrying the user's JWT, so RLS (`auth.uid() = user_id`) does the scoping and
 * these queries need no filter of their own. On a HEADLESS run — deployed
 * swarms, schedules, API-key calls — there is no JWT, so `ctx.sb` is the
 * service-role client and RLS is OFF. Every such read then saw every tenant.
 *
 * That was not theoretical for MCP. `mcp_call_tool` is in HEADLESS_SAFE_TOOLS,
 * and the server lookup matched on name alone — so a swarm owned by one tenant
 * could resolve another tenant's MCP server, and the row carries that server's
 * auth_token, meaning it could then call it as them. A server name is a weak
 * secret: "github" or "jira" is a guess, not a search.
 *
 * kb_search and sql_query already threaded scopeUserId through for exactly this
 * reason. This gives the rest one guard in one place.
 *
 * ONLY for tables whose sole visibility rule is ownership. Tables with sharing
 * (user_data_tables: own + public samples + IAM-granted) must use their own
 * loader instead — narrowing those to user_id would hide rows the agent is
 * entitled to read, turning a security fix into a silent feature regression.
 */
function ownedBy<T>(ctx: AgentToolContext, q: T): T {
  if (!ctx.scopeUserId) return q;
  return (q as unknown as { eq: (c: string, v: string) => T }).eq("user_id", ctx.scopeUserId);
}

// ============================================================================
// kb_search
// ============================================================================
export const kbSearchTool: ToolDef = {
  type: "function",
  function: {
    name: "kb_search",
    description:
      "Search the agent's connected knowledge bases for documents relevant to a question. " +
      "Returns up to top_k snippets with citation metadata. Use when the user's question may be answered by stored documents.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language search query" },
        top_k: { type: "number", description: "Max results to return (1-8)", default: 5 },
      },
      required: ["query"],
    },
  },
};

export async function runKbSearch(
  ctx: AgentToolContext,
  args: { query: string; top_k?: number },
  extraKbIds?: string[],
): Promise<string> {
  const hasAnyKb = !!ctx.agentId || (extraKbIds && extraKbIds.length > 0);
  if (!hasAnyKb)
    return JSON.stringify({ error: "No knowledge base wired — kb_search unavailable" });
  // Reuse the same retrieval the chat route uses for auto-RAG.
  const { retrieveCitationsReport } = await import("./kb.server");
  const {
    citations: cits,
    degraded,
    searched,
  } = await retrieveCitationsReport({
    sb: ctx.sb,
    agentId: ctx.agentId,
    extraKbIds,
    query: args.query,
    topK: Math.max(1, Math.min(args.top_k ?? 5, 8)),
    userId: ctx.userId,
    reranker: ctx.reranker,
    scopeUserId: ctx.scopeUserId,
  });
  // An agent id is not a knowledge base: an agent with none (or none its owner
  // may read) searched nothing, and is told so rather than that its knowledge
  // bases had no match (R348).
  if (searched === 0)
    return JSON.stringify({ error: "No knowledge base wired — kb_search unavailable" });
  // A knowledge-base retrieval is a data read, and until now the only one of
  // the agent's data tools that left no audit row at all. Without this an
  // answer grounded in documents showed "no data reads recorded" -- exactly
  // the silent hole a provenance record must not have.
  auditEvent({
    userId: ctx.userId,
    action: "kb.search",
    resourceType: "knowledge_base",
    resourceName: [...new Set(cits.map((c) => c.knowledgeBaseName))].join(", ").slice(0, 200),
    decisionId: ctx.decisionId,
    detail: {
      via: "agent_tool",
      agent_id: ctx.agentId ?? null,
      query: String(args.query ?? "").slice(0, 500),
      results: cits.length,
      documents: [...new Set(cits.map((c) => c.documentName))].slice(0, 20),
    },
  });
  if (cits.length === 0) {
    return JSON.stringify({
      results: [],
      // An empty result with a reason is not "no documents": the model was
      // told the latter over a search that could not be completed.
      note: degraded.length
        ? `The search could not be completed — ${degraded.join("; ")}. Documents may exist that this search could not reach.`
        : "No matching documents in any connected knowledge base.",
      degraded,
    });
  }
  return JSON.stringify({
    degraded,
    results: cits.map((c) => ({
      document: c.documentName,
      knowledge_base: c.knowledgeBaseName,
      snippet: c.snippet,
    })),
  });
}

// ============================================================================
// kb_graph_search — Graph RAG retrieval (1-2 hop neighbourhood)
// ============================================================================
export const kbGraphSearchTool: ToolDef = {
  type: "function",
  function: {
    name: "kb_graph_search",
    description:
      "Search the knowledge graph built from your knowledge base. Returns a subgraph of entity " +
      "relationships (triples like 'Billing depends_on Auth') plus supporting snippets. " +
      "PREFER THIS over kb_search for relational/multi-hop questions: 'who works on X?', " +
      "'what depends on Y?', 'who owns Z?', 'if we change A, who is affected?'. " +
      "The graph is built once via the Knowledge → Graph tab; if no graph exists this returns an empty result.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language question — entity names matter" },
      },
      required: ["query"],
    },
  },
};

export async function runKbGraphSearch(
  ctx: AgentToolContext,
  args: { query: string },
  extraKbIds?: string[],
): Promise<string> {
  const hasAnyKb = !!ctx.agentId || (extraKbIds && extraKbIds.length > 0);
  if (!hasAnyKb)
    return JSON.stringify({ error: "No knowledge base wired — kb_graph_search unavailable" });
  const { retrieveGraphContextServer } = await import("./kb-graph.server");
  const gc = await retrieveGraphContextServer({
    sb: ctx.sb,
    agentId: ctx.agentId,
    extraKbIds,
    query: args.query,
  });
  if (gc.subgraph.length === 0 && gc.entityFacts.length === 0) {
    return JSON.stringify({
      subgraph: [],
      entity_facts: [],
      note:
        "No graph match. Either no graph has been built for this KB yet (Knowledge → Graph → Build), " +
        "or the query mentions no entities present in the graph.",
    });
  }
  return JSON.stringify({
    subgraph: gc.subgraph,
    entity_facts: gc.entityFacts,
    note: "Triples are 'source predicate target'. Use them to answer multi-hop questions; cite snippets for grounding.",
  });
}

// web_search: the agent's own provider, else the app's (defaultWebSearch):
// Bedrock AgentCore on AWS, Firecrawl, Tavily; with none of them, DuckDuckGo's
// instant answers, which say what they are.
// ============================================================================
export const webSearchTool: ToolDef = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Search the public web for up-to-date information. Use when the user asks about current events, " +
      "recent news, prices, market data, or any fact you don't reliably know. Returns a list of result " +
      "snippets with URLs. For full page content, follow up with web_browse on the most relevant URL.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        limit: { type: "number", description: "Max results to return (1-10)", default: 5 },
      },
      required: ["query"],
    },
  },
};

export const webBrowseTool: ToolDef = {
  type: "function",
  function: {
    name: "web_browse",
    description:
      "Fetch and read a single web page as clean markdown. Use after web_search when you need the " +
      "full text of a specific result (e.g. an article, filing, blog post). Uses Firecrawl when a " +
      "key is configured; otherwise a built-in fetcher that reads server-rendered pages but does not " +
      "run JavaScript — such a page comes back marked `thin` with a note saying so.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute https:// URL to scrape" },
      },
      required: ["url"],
    },
  },
};

async function firecrawlSearch(
  query: string,
  limit: number,
  overrideKey?: string,
): Promise<string | null> {
  const key = overrideKey?.trim() || process.env.FIRECRAWL_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, limit: Math.max(1, Math.min(limit, 10)) }),
    });
    if (!r.ok) {
      // Don't trap the loop with a Firecrawl-only error — let the caller
      // fall back to DuckDuckGo so the agent still gets *some* result.
      const t = await r.text().catch(() => "");
      console.warn(
        `[web_search] Firecrawl ${r.status}: ${t.slice(0, 200)} — falling back to DuckDuckGo`,
      );
      return null;
    }
    const j = (await r.json()) as {
      data?:
        | { web?: Array<{ url?: string; title?: string; description?: string }> }
        | Array<{ url?: string; title?: string; description?: string }>;
    };
    // v2 returns { data: { web: [...] } } typically; older shape returns { data: [...] }.
    let items: Array<{ url?: string; title?: string; description?: string }> = [];
    if (Array.isArray(j.data)) items = j.data;
    else if (j.data && Array.isArray(j.data.web)) items = j.data.web;
    return JSON.stringify({
      provider: "firecrawl",
      query,
      results: items.slice(0, limit).map((it) => ({
        title: it.title || null,
        url: it.url || null,
        snippet: it.description || null,
      })),
    });
  } catch (e) {
    console.warn(
      `[web_search] Firecrawl exception: ${(e as Error).message} — falling back to DuckDuckGo`,
    );
    return null;
  }
}

/** What an empty built-in lookup says: to the model, and through it to the person. */
export const WEB_SEARCH_NOT_SET_UP =
  "Web search is not set up on this app: it has no search provider key. The built-in lookup only " +
  "knows encyclopedia entries and has none for this. Tell the user that web search is not " +
  "configured, and that a Firecrawl or Tavily key can be added under Integrations, or this agent " +
  "can be given a Brave, Tavily or SerpAPI key in its settings under Tools. Do not answer from " +
  "memory as if it had been looked up.";

async function duckDuckGoSearch(query: string): Promise<string> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const r = await fetch(url, { headers: { "User-Agent": "AgentSwarm/1.0" } });
    if (!r.ok) return JSON.stringify({ error: `DuckDuckGo ${r.status}`, provider: "duckduckgo" });
    const j = (await r.json()) as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      RelatedTopics?: { Text?: string; FirstURL?: string }[];
      Answer?: string;
    };
    const related = (j.RelatedTopics ?? [])
      .filter((t) => t.Text)
      .slice(0, 6)
      .map((t) => ({ text: t.Text, url: t.FirstURL }));
    // Nothing found here is not "nothing on the web". It was a note beside
    // empty fields, and the agent told its user there were no results.
    if (!j.AbstractText && !j.Answer && related.length === 0)
      return JSON.stringify({ error: WEB_SEARCH_NOT_SET_UP, provider: "duckduckgo", query });
    return JSON.stringify({
      provider: "duckduckgo",
      query,
      heading: j.Heading || null,
      abstract: j.AbstractText || null,
      abstract_url: j.AbstractURL || null,
      direct_answer: j.Answer || null,
      related,
      note: "An encyclopedia entry from the built-in lookup, not a web search: no search provider key is set up.",
    });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message, provider: "duckduckgo" });
  }
}

// Per-call configuration that the chat route forwards from the agent's
// saved tool configs OR from the swarm node's `toolConfigs`. All fields
// are optional — when missing we fall back to the workspace-wide setup
// (e.g. process.env.FIRECRAWL_API_KEY).
export type ToolConfigs = {
  web_search?: { provider?: string; api_key?: string };
  web_browse?: { provider?: string; api_key?: string };
  // Allow-list of n8n workflow ids the model is permitted to invoke. When
  // present, the tool description steers the model to only those ids and
  // the handler refuses anything outside the list.
  n8n_workflow_ids?: string[];
  // Allow-list of MCP server names. Same idea — narrows the surface area.
  mcp_server_names?: string[];
  // Allow-list of data table names that the sql_query tool may read. When
  // present, the registry filters the schema summary AND the runtime table
  // catalog so the model sees ONLY those tables. Empty / undefined = every
  // table the user can read (own + public samples).
  sql_table_names?: string[];
  // Allow-list of warehouse connection NAMES (the lakehouse among them) the
  // same SQL query toggle may reach through warehouse_query. One pick with the
  // tables above (src/lib/sqlToolScope.ts, R613): neither set = every table and
  // every connection; either set = exactly what is listed in both.
  sql_connection_names?: string[];
  // Allow-list of semantic model NAMES the metric_query tool may read.
  // DENY BY DEFAULT: unlike sql_table_names, absent or empty means NOTHING,
  // and the tool is not registered at all. The catalog is injected into the
  // system prompt on every call, so an agent that was given no models should
  // cost nothing rather than advertise the whole account's metrics.
  metric_model_names?: string[];
  // Allow-list of Enterprise Ontology NAMES the ontology_query tool may
  // read. DENY BY DEFAULT, as for semantic models: absent or empty means
  // none, and the tool is not registered, so an unconfigured agent pays no
  // tokens for a catalog it cannot use.
  ontology_names?: string[];
  // Allow-list of ML model NAMES the ml_predict tool may score with.
  //
  // ABSENT MEANS EVERY MODEL THE CALLER CAN USE, the opposite of the metric
  // list above, and deliberately: ML predictions were allow-all before this
  // list existed, so an agent saved without one must keep working exactly as
  // it did. PRESENT means exactly those names — and an empty array, written
  // once somebody has touched the picker, means none. Two representations on
  // purpose: "never configured" and "configured to nothing" are different
  // facts, and the first is the compatibility case. See ADVERSARIAL_LOG on
  // sql_table_names for what happens when an empty list quietly means all.
  ml_model_names?: string[];
};

/** The models an agent may predict with, given its allow-list. */
export function mlModelsAllowed<T extends { name: string }>(
  models: T[],
  allow: string[] | undefined,
): T[] {
  if (!Array.isArray(allow)) return models;
  const names = new Set(allow.map((n) => n.trim()).filter((n) => n.length > 0));
  return models.filter((m) => names.has(m.name));
}

/**
 * Score with a registry model — the one implementation behind the agent tool
 * AND the canvas's deterministic "Score with model" node. `allow` is the
 * caller's model allow-list (absent = every model the owner can use); `via`
 * names the caller in the audit trail and on the prediction row.
 */
export async function runMlPredict(
  ctx: AgentToolContext,
  a: Record<string, unknown>,
  allow: string[] | undefined,
  via: "agent_tool" | "swarm_tool_node" | "ai_analyst" = "agent_tool",
): Promise<string> {
  const who =
    via === "agent_tool" ? "this agent" : via === "ai_analyst" ? "this analyst" : "this node";
  try {
    const owner = ctx.scopeUserId ?? ctx.userId;
    const { listModelsForUser } = await import("@/utils/ml/access.server");
    const models = await listModelsForUser(owner);
    const name = String(a.model ?? "").trim();
    const model =
      models.find((m) => m.name === name) ??
      models.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (!model) return JSON.stringify({ error: `No model named "${name}". Call ml_list_models.` });
    // Enforced HERE, not only in what was advertised: a model can be
    // named from memory, or from a previous turn before the list was
    // narrowed, and the list is the owner's decision.
    if (mlModelsAllowed([model], allow).length === 0)
      return JSON.stringify({
        error: `"${model.name}" is not enabled for ${who}. Call ml_list_models for the models it may use.`,
      });
    if (!model.production_version_id)
      return JSON.stringify({ error: `"${model.name}" has no production version yet.` });
    const { data: version, error: versionErr } = await ctx.sb
      .from("ml_model_versions")
      .select("*")
      .eq("id", model.production_version_id)
      .maybeSingle();
    // A failed read is not a missing version: the model was told the
    // production version did not exist, and answered on that.
    if (versionErr)
      return JSON.stringify({
        error: `Could not read the production version: ${versionErr.message}`,
      });
    if (!version) return JSON.stringify({ error: "Production version not found" });
    // A prediction never arrives without the model's health beside it: the
    // latest drift reading and evaluation, as the owner already heard them.
    const { modelHealthFor } = await import("@/utils/ml/health.server");
    const { healthLine } = await import("@/lib/mlHealth");
    const healthNote = healthLine((await modelHealthFor([model])).get(model.id));
    const healthNotes = healthNote ? [healthNote] : [];
    if (model.task === "forecast") {
      // The total, or one series of it (R526).
      const { pickForecastSeries } = await import("@/utils/ml/types");
      const picked = pickForecastSeries(
        version.forecast,
        typeof a.series === "string" ? a.series : null,
      );
      if (!picked.ok) return JSON.stringify({ error: picked.error, series: picked.available });
      const f = { points: picked.points as unknown[] };
      auditEvent({
        userId: ctx.userId,
        action: "ml.predict_query",
        resourceType: "ml_model",
        resourceId: model.id,
        resourceName: model.name,
        decisionId: ctx.decisionId,
        detail: {
          via,
          agent_id: ctx.agentId ?? null,
          kind: "forecast",
          version: version.version,
          row_count: f?.points?.length ?? 0,
          result_digest: resultDigest(
            ["period", "yhat", "lo", "hi"],
            ((f?.points ?? []) as { period: string; yhat: number; lo: number; hi: number }[]).map(
              (p) => [p.period, p.yhat, p.lo, p.hi],
            ) as never[],
          ),
        },
      });
      const meta =
        (version.forecast as { meta?: Record<string, unknown> | null } | null)?.meta ?? null;
      return JSON.stringify({
        model: model.name,
        version: version.version,
        task: "forecast",
        algorithm: version.algorithm,
        period: meta?.period ?? null,
        aggregation: meta?.aggregation ?? null,
        last_observed_period: meta?.last_period ?? null,
        ...(picked.available.length
          ? { series: picked.series ?? "total", series_available: picked.available }
          : {}),
        forecast: f?.points ?? [],
        notes: [
          ...forecastNotes(version.algorithm, meta),
          ...versionCaveats(version.warnings),
          ...healthNotes,
        ],
      });
    }
    // Two ways in, the same two the REST route has. `rows` means the
    // agent computed the features and owns being right about them.
    // `keys` means it did not: the platform reads them from the model's
    // feature view — the table training read — so there is nothing left
    // for the agent to compute differently, which is the whole point.
    const wantsKeys = a.keys !== undefined;
    let rows = Array.isArray(a.rows) ? (a.rows as Record<string, unknown>[]).slice(0, 50) : [];
    let resolved: {
      viewName: string;
      keyColumns: string[];
      missing: string[];
      servedFrom: string;
    } | null = null;
    if (wantsKeys) {
      if (rows.length) return JSON.stringify({ error: "Send rows or keys, not both." });
      if (!model.feature_view_id)
        return JSON.stringify({
          error: `"${model.name}" has no feature view, so it cannot be scored by key. Send rows with its feature values (see ml_list_models), or attach a feature view to the model.`,
        });
      const keys = Array.isArray(a.keys) ? (a.keys as Record<string, unknown>[]) : [];
      // Refused rather than trimmed: a key silently dropped is an entity
      // silently unscored, and the agent would report it as done.
      if (keys.length > 50)
        return JSON.stringify({ error: `At most 50 keys per call (got ${keys.length}).` });
      const { loadFeatureView, lookupFeatures } =
        await import("@/utils/featureViews/lookup.server");
      // The view belongs to the model's OWNER, as does the table it
      // reads — so it is loaded and read as the owner, exactly as the
      // REST route does for an API-key caller of a shared model.
      const view = await loadFeatureView(model.feature_view_id, model.user_id);
      if (!view) return JSON.stringify({ error: "The model's feature view is missing." });
      const looked = await lookupFeatures({
        view,
        keys: keys as never,
        userId: model.user_id,
        via,
      });
      // A key set that matches NOTHING is refused here by the lookup itself
      // ("No features found for … in <view>"): an all-miss is an error, for
      // the agent and for the canvas node alike. A partial miss is not — the
      // rows that matched are scored and the rest are named in keys_not_found.
      // (A first version carried its own all-miss answer after this line; the
      // canvas round showed it could never run.)
      if (!looked.ok) return JSON.stringify({ error: looked.error });
      rows = looked.resolution.rows;
      resolved = {
        viewName: view.name,
        keyColumns: view.key_columns,
        missing: looked.resolution.missing,
        servedFrom: looked.servedFrom,
      };
    }
    if (!rows.length)
      return JSON.stringify({
        error:
          "Pass rows to score (objects keyed by feature column), or keys for a model with a feature view.",
      });
    const { predictRowsSync } = await import("@/utils/ml/predict.server");
    const r = await predictRowsSync({
      model,
      version,
      userId: ctx.userId,
      rows,
      via,
      decisionId: ctx.decisionId ?? null,
      waitMs: 120_000,
    });
    if (!r.ok) return JSON.stringify({ error: r.error, prediction_id: r.predictionId ?? null });
    // Everything the trainer wrote that a person would ask about — not
    // just the label. Dropping anomaly_score once left an agent saying
    // "not an anomaly" with nothing to back it.
    const keep = [
      // Scored by key: each prediction carries its key column(s), so the
      // agent can say WHICH entity got which answer without trusting
      // the order it asked in.
      ...(resolved ? resolved.keyColumns : []),
      "prediction",
      "probability",
      "anomaly_score",
      "distance",
      "scores",
      "cold_start",
      ...r.columns.filter((col) => col.startsWith("proba_")),
    ];
    const idx = r.columns.map((col, i) => [col, i] as const).filter(([col]) => keep.includes(col));
    const predictions = r.rows.map((row) =>
      Object.fromEntries(idx.map(([col, i]) => [col, row[i]])),
    );
    return JSON.stringify({
      model: model.name,
      version: version.version,
      task: model.task,
      algorithm: r.algorithm,
      predictions,
      row_count: r.rows.length,
      // Named whenever keys were used, EVEN WHEN EMPTY: an agent that
      // asked for three keys and got two predictions must see the third
      // as "not found", never as a row that scored quietly.
      ...(resolved
        ? {
            feature_view: resolved.viewName,
            keys_not_found: resolved.missing,
            features_served_from: resolved.servedFrom,
          }
        : {}),
      warnings: r.warnings,
      notes: [
        ...mlPredictionNotes(model.task, version.metrics, predictions),
        ...versionCaveats(version.warnings),
        ...healthNotes,
      ],
    });
  } catch (e) {
    return JSON.stringify({ error: e instanceof Error ? e.message : "Prediction failed" });
  }
}

async function braveSearch(query: string, limit: number, key: string): Promise<string> {
  try {
    const u = new URL("https://api.search.brave.com/res/v1/web/search");
    u.searchParams.set("q", query);
    u.searchParams.set("count", String(Math.max(1, Math.min(limit, 10))));
    const r = await fetch(u, {
      headers: { "X-Subscription-Token": key, Accept: "application/json" },
    });
    if (!r.ok)
      return JSON.stringify({
        provider: "brave",
        error: `${r.status}: ${(await r.text()).slice(0, 200)}`,
      });
    const j = (await r.json()) as {
      web?: { results?: Array<{ url?: string; title?: string; description?: string }> };
    };
    const items = j.web?.results ?? [];
    return JSON.stringify({
      provider: "brave",
      query,
      results: items.slice(0, limit).map((it) => ({
        title: it.title || null,
        url: it.url || null,
        snippet: it.description || null,
      })),
    });
  } catch (e) {
    return JSON.stringify({ provider: "brave", error: (e as Error).message });
  }
}

async function tavilySearch(query: string, limit: number, key: string): Promise<string> {
  try {
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, query, max_results: Math.max(1, Math.min(limit, 10)) }),
    });
    if (!r.ok)
      return JSON.stringify({
        provider: "tavily",
        error: `${r.status}: ${(await r.text()).slice(0, 200)}`,
      });
    const j = (await r.json()) as {
      results?: Array<{ url?: string; title?: string; content?: string }>;
    };
    return JSON.stringify({
      provider: "tavily",
      query,
      results: (j.results ?? []).slice(0, limit).map((it) => ({
        title: it.title || null,
        url: it.url || null,
        snippet: it.content || null,
      })),
    });
  } catch (e) {
    return JSON.stringify({ provider: "tavily", error: (e as Error).message });
  }
}

async function serpapiSearch(query: string, limit: number, key: string): Promise<string> {
  try {
    const u = new URL("https://serpapi.com/search.json");
    u.searchParams.set("q", query);
    u.searchParams.set("engine", "google");
    u.searchParams.set("api_key", key);
    u.searchParams.set("num", String(Math.max(1, Math.min(limit, 10))));
    const r = await fetch(u);
    if (!r.ok)
      return JSON.stringify({
        provider: "serpapi",
        error: `${r.status}: ${(await r.text()).slice(0, 200)}`,
      });
    const j = (await r.json()) as {
      organic_results?: Array<{ link?: string; title?: string; snippet?: string }>;
    };
    return JSON.stringify({
      provider: "serpapi",
      query,
      results: (j.organic_results ?? []).slice(0, limit).map((it) => ({
        title: it.title || null,
        url: it.link || null,
        snippet: it.snippet || null,
      })),
    });
  } catch (e) {
    return JSON.stringify({ provider: "serpapi", error: (e as Error).message });
  }
}

/**
 * A web search provider this person connected under Integrations: its key
 * (encrypted at rest), and whether they asked for it to be used first.
 * Best-effort: never throws, and an unreadable one is as good as none.
 */
async function savedSearchProvider(
  ctx: AgentToolContext,
  type: "firecrawl" | "tavily",
): Promise<{ key: string; first: boolean } | null> {
  try {
    const { data } = await ownedBy(
      ctx,
      ctx.sb
        .from("integrations")
        .select("config, is_active")
        .eq("type", type)
        .eq("is_active", true),
    ).maybeSingle();
    if (!data?.is_active) return null;
    const cfg = (await resolveIntegrationConfig(
      ctx.userId,
      type,
      (data.config || {}) as Record<string, unknown>,
      { sendTo: integrationHosts(type) },
    )) as { api_key?: string; use_first?: unknown };
    const key = (cfg.api_key || "").trim();
    return key ? { key, first: cfg.use_first === true } : null;
  } catch {
    return null;
  }
}

/** Effective Firecrawl key: per-agent custom → workspace env → Integrations. */
async function resolveFirecrawlKey(
  ctx: AgentToolContext,
  customKey?: string,
): Promise<string | undefined> {
  const custom = (customKey || "").trim();
  if (custom) return custom;
  if (process.env.FIRECRAWL_API_KEY) return process.env.FIRECRAWL_API_KEY;
  return (await savedSearchProvider(ctx, "firecrawl"))?.key;
}

/**
 * The key a web tool's config holds (R494). A `{{secret:NAME}}` resolves for
 * the run's user toward the one host the provider sends it to, so a secret
 * shared with them works where its owner allowed that host; a key typed in
 * before works as it is. A reference that cannot resolve is reported, rather
 * than quietly searching some other way without the key the agent was given.
 */
async function webToolKey(
  ctx: AgentToolContext,
  provider: string,
  raw: string | undefined,
): Promise<{ key: string } | { error: string }> {
  const key = (raw || "").trim();
  if (!key || !containsSecretRef(key)) return { key };
  const host = webToolKeyHost(provider);
  if (!host) return { key: "" }; // Built-in Firecrawl takes no key of its own.
  try {
    return { key: (await resolveSecretRefs(ctx.userId, key, { sendTo: [host] })).trim() };
  } catch (e) {
    return { error: `The ${provider} key could not be read: ${(e as Error).message}` };
  }
}

/** Whether web search has a provider behind it, or only the built-in lookup. */
export async function webSearchIsSetUp(
  ctx: AgentToolContext,
  provider: string | undefined,
): Promise<boolean> {
  // An agent with a provider of its own carries its own key.
  if (provider && provider !== "firecrawl_builtin") return true;
  if (process.env.AGENTCORE_SEARCH_REGION?.trim()) return true;
  if (await resolveFirecrawlKey(ctx)) return true;
  return Boolean(await savedSearchProvider(ctx, "tavily"));
}

/**
 * The search an agent makes when it names no provider of its own.
 *
 * On an AWS deployment Bedrock AgentCore comes first: it needs no key and is
 * paid with the rest of the install (agentcoreSearch.server.ts). Firecrawl and
 * Tavily follow, each with the server's key or the one this person saved under
 * Integrations, and either goes first for a person who said so there. One that
 * fails hands over to the next; when all that are set up fail, what the first
 * one said is the answer, since the encyclopedia lookup would read as a result.
 */
async function defaultWebSearch(ctx: AgentToolContext, q: string, limit: number): Promise<string> {
  const [firecrawl, tavily] = await Promise.all([
    savedSearchProvider(ctx, "firecrawl"),
    savedSearchProvider(ctx, "tavily"),
  ]);
  const ways: { first: boolean; search: () => Promise<{ out: string; failed: boolean } | null> }[] =
    [];
  if (process.env.AGENTCORE_SEARCH_REGION?.trim()) {
    ways.push({
      first: false,
      search: async () => {
        const found = await (async () => {
          try {
            const { agentcoreSearch, agentcoreSearchRegion } =
              await import("./agentcoreSearch.server");
            return await agentcoreSearch(q, limit, agentcoreSearchRegion()!);
          } catch (e) {
            return { ok: false as const, error: (e as Error).message };
          }
        })();
        if (!found.ok) console.warn(`[web_search] ${found.error}`);
        return {
          failed: !found.ok,
          out: JSON.stringify(
            found.ok
              ? { provider: "bedrock-agentcore", query: q, results: found.results }
              : { provider: "bedrock-agentcore", error: found.error },
          ),
        };
      },
    });
  }
  const fcKey = process.env.FIRECRAWL_API_KEY || firecrawl?.key;
  if (fcKey) {
    ways.push({
      first: firecrawl?.first === true,
      search: async () => {
        const out = await firecrawlSearch(q, limit, fcKey);
        return out ? { out, failed: false } : null;
      },
    });
  }
  if (tavily) {
    ways.push({
      first: tavily.first,
      search: async () => {
        const out = await tavilySearch(q, limit, tavily.key);
        return { out, failed: "error" in (JSON.parse(out) as object) };
      },
    });
  }
  ways.sort((a, b) => Number(b.first) - Number(a.first));
  let refused: string | null = null;
  for (const way of ways) {
    const tried = await way.search();
    if (tried && !tried.failed) return tried.out;
    refused ??= tried?.out ?? null;
  }
  return refused ?? duckDuckGoSearch(q);
}

export async function runWebSearch(
  ctx: AgentToolContext,
  args: { query: string; limit?: number },
  cfg?: ToolConfigs["web_search"],
): Promise<string> {
  const q = (args.query || "").trim();
  if (!q) return JSON.stringify({ error: "Empty query" });
  const limit = args.limit ?? 5;
  const provider = (cfg?.provider || "firecrawl_builtin").toLowerCase();
  const resolved = await webToolKey(ctx, provider, cfg?.api_key);
  if ("error" in resolved) return JSON.stringify({ provider, error: resolved.error });
  const key = resolved.key;

  if (provider === "brave" && key) return braveSearch(q, limit, key);
  if (provider === "tavily" && key) return tavilySearch(q, limit, key);
  if (provider === "serpapi" && key) return serpapiSearch(q, limit, key);

  // Firecrawl with a key of this agent's own. Everything else, a provider
  // picked with no key included, is the app's own choice.
  if (provider === "firecrawl_custom" && key) {
    const fc = await firecrawlSearch(q, limit, key);
    if (fc) return fc;
  }
  return defaultWebSearch(ctx, q, limit);
}

/**
 * web_browse via the built-in fetcher. Shapes its result like the Firecrawl
 * branch so the model sees one contract regardless of which path ran.
 */
async function nativeBrowse(url: string, upstreamError?: string): Promise<string> {
  try {
    const { nativeScrape } = await import("@/utils/nativeScrape.server");
    const r = await nativeScrape(url, { maxChars: 12000 });
    return JSON.stringify({
      provider: "native",
      url: r.finalUrl || r.url,
      title: r.title,
      markdown: r.markdown,
      thin: r.thin || undefined,
      note: r.note,
      upstream_error: upstreamError,
    });
  } catch (e) {
    return JSON.stringify({
      provider: "native",
      error: (e as Error).message,
      upstream_error: upstreamError,
    });
  }
}

export async function runWebBrowse(
  ctx: AgentToolContext,
  args: { url: string },
  cfg?: ToolConfigs["web_browse"],
): Promise<string> {
  const url = (args.url || "").trim();
  if (!/^https?:\/\//i.test(url))
    return JSON.stringify({ error: "Invalid URL — must start with http(s)://" });
  // This URL is chosen by the MODEL, so it is reachable by prompt injection
  // (including from a public embed). Refuse private/internal targets — notably
  // cloud metadata — before any provider path, direct or proxied.
  const safe = await assertPublicUrl(url);
  if (!safe.ok) return JSON.stringify({ error: safe.error });
  const provider = (cfg?.provider || "firecrawl_builtin").toLowerCase();
  const resolved = await webToolKey(ctx, provider, cfg?.api_key);
  if ("error" in resolved) return JSON.stringify({ provider, error: resolved.error });
  const userKey = resolved.key;

  // ScrapingBee alternative — requires a per-agent/per-node key.
  if (provider === "scrapingbee" && userKey) {
    try {
      const u = new URL("https://app.scrapingbee.com/api/v1/");
      u.searchParams.set("api_key", userKey);
      u.searchParams.set("url", url);
      u.searchParams.set("render_js", "true");
      const r = await fetch(u);
      const text = await r.text();
      if (!r.ok)
        return JSON.stringify({
          provider: "scrapingbee",
          error: `${r.status}: ${text.slice(0, 200)}`,
        });
      // Strip tags crudely so the model gets readable text. Caller typically wants markdown-ish.
      const stripped = text
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return JSON.stringify({
        provider: "scrapingbee",
        url,
        text: stripped.slice(0, 12000) + (stripped.length > 12000 ? "\n\n…(truncated)" : ""),
      });
    } catch (e) {
      return JSON.stringify({ provider: "scrapingbee", error: (e as Error).message });
    }
  }

  // Firecrawl path (default). Per-agent custom key → workspace env → the user's
  // Firecrawl integration (Integrations page).
  const key = await resolveFirecrawlKey(ctx, provider === "firecrawl_custom" ? userKey : undefined);
  if (!key) {
    // No key anywhere: fall back to the built-in fetcher rather than refusing.
    // web_search already degrades to a free provider instead of disappearing;
    // this makes web_browse behave the same way. It cannot run JavaScript, so
    // the result says so when a page comes back empty.
    return await nativeBrowse(url);
  }
  try {
    const r = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      // A key that is present but rejected (exhausted credits, 5xx) used to end
      // the call. The built-in fetcher can still read a server-rendered page,
      // so try it before giving up and keep the upstream reason in the result.
      const fallback = await nativeBrowse(url, `Firecrawl scrape ${r.status}: ${t.slice(0, 200)}`);
      return fallback;
    }
    const j = (await r.json()) as {
      data?: { markdown?: string; metadata?: { title?: string; sourceURL?: string } };
    };
    const md = j.data?.markdown || "";
    return JSON.stringify({
      provider: "firecrawl",
      url,
      title: j.data?.metadata?.title || null,
      // Cap at ~12k chars so the model can ingest without blowing context.
      markdown: md.length > 12000 ? md.slice(0, 12000) + "\n\n…(truncated)" : md,
    });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

// ============================================================================
// calculator — safe math expression evaluator (no eval, no network)
// ============================================================================
export const calculatorTool: ToolDef = {
  type: "function",
  function: {
    name: "calculator",
    description:
      "Evaluate a math expression. Supports +, -, *, /, %, **, parentheses, and the constants pi and e. " +
      "Use for any arithmetic, percentages, or unit conversions you can express as a formula. Always prefer this over guessing.",
    parameters: {
      type: "object",
      properties: {
        expression: { type: "string", description: "Math expression, e.g. '(1234 * 1.085) / 12'" },
      },
      required: ["expression"],
    },
  },
};

/**
 * One clarifying question for the person reading Agent Chat. The handler only
 * checks the question; the loop ends the turn on a question that passed
 * (loop.server.ts) and the page shows it as a card with the answers.
 */
export const askUserTool: ToolDef = {
  type: "function",
  function: {
    name: ASK_USER_TOOL,
    description:
      "Ask the person reading this chat ONE clarifying question and wait for their answer; " +
      "the only way to ask them anything, so never write a question in your reply. " +
      "Only when the request could reasonably mean different things and the answer changes " +
      "the result, or before costly or hard-to-undo work — never for what the conversation, " +
      "memory or your tools can tell you. Your turn ends with the question.",
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: `The question, short and specific (at most ${ASK_LIMITS.question} characters).`,
        },
        options: {
          type: "array",
          items: { type: "string" },
          minItems: ASK_LIMITS.minOptions,
          maxItems: ASK_LIMITS.maxOptions,
          description: `${ASK_LIMITS.minOptions} to ${ASK_LIMITS.maxOptions} suggested answers, a few words each, that the person can pick.`,
        },
        assumption: {
          type: "string",
          description:
            "The concrete reading you will act on if the person tells you to go ahead, usually " +
            "one of the suggested answers, as one plain statement; never the question restated.",
        },
      },
      required: ["question", "options", "assumption"],
    },
  },
};

export async function runAskUser(_ctx: AgentToolContext, args: unknown): Promise<string> {
  const read = readAsk(args);
  return JSON.stringify(read.ok ? { asked: read.ask } : { error: read.error });
}

export async function runCalculator(
  _ctx: AgentToolContext,
  args: { expression: string },
): Promise<string> {
  const raw = String(args.expression ?? "").trim();
  if (!raw) return JSON.stringify({ error: "Empty expression" });
  // Whitelist: digits, math ops, parens, dot, whitespace, and the words pi/e.
  const sanitized = raw.replace(/\bpi\b/gi, "Math.PI").replace(/\be\b/g, "Math.E");
  if (!/^[\sMath.PIE0-9+\-*/%().,]*$/.test(sanitized)) {
    return JSON.stringify({
      error:
        "Expression contains disallowed characters. Only numbers, + - * / % ** ( ) . pi e are allowed.",
    });
  }
  try {
    const value = Function(`"use strict"; return (${sanitized});`)();
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return JSON.stringify({ error: "Result is not a finite number" });
    }
    return JSON.stringify({ expression: raw, result: value });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

// ============================================================================
// datetime — current time + timezone math (keyless)
// ============================================================================
export const datetimeTool: ToolDef = {
  type: "function",
  function: {
    name: "datetime",
    description:
      "Get the current date/time, optionally in a specific IANA timezone (e.g. 'America/New_York', 'Asia/Tokyo'). " +
      "Use whenever you need 'now', or to convert between timezones. Returns ISO and human-readable formats.",
    parameters: {
      type: "object",
      properties: {
        timezone: { type: "string", description: "IANA timezone, defaults to UTC" },
      },
    },
  },
};

export async function runDatetime(
  _ctx: AgentToolContext,
  args: { timezone?: string },
): Promise<string> {
  const tz = (args.timezone || "UTC").trim();
  const now = new Date();
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      dateStyle: "full",
      timeStyle: "long",
    });
    const offsetFmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "longOffset",
    }).formatToParts(now);
    const offset = offsetFmt.find((p) => p.type === "timeZoneName")?.value ?? "";
    return JSON.stringify({
      timezone: tz,
      iso_utc: now.toISOString(),
      epoch_ms: now.getTime(),
      human: fmt.format(now),
      utc_offset: offset,
    });
  } catch (e) {
    return JSON.stringify({ error: `Invalid timezone '${tz}': ${(e as Error).message}` });
  }
}

// ============================================================================
// weather — Open-Meteo (keyless, no signup)
// ============================================================================
export const weatherTool: ToolDef = {
  type: "function",
  function: {
    name: "weather",
    description:
      "Get current weather + 3-day forecast for a place. Pass either a free-text location ('Berlin', 'Sydney CBD') " +
      "or explicit lat/lon. Powered by Open-Meteo (no key needed). Returns temperature, conditions, wind, humidity.",
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", description: "City or place name (geocoded automatically)" },
        latitude: {
          type: "number",
          description: "Latitude in decimal degrees (skip location if set)",
        },
        longitude: {
          type: "number",
          description: "Longitude in decimal degrees (skip location if set)",
        },
      },
    },
  },
};

const WEATHER_CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  71: "Slight snow",
  73: "Moderate snow",
  75: "Heavy snow",
  80: "Rain showers",
  81: "Heavy rain showers",
  82: "Violent rain showers",
  95: "Thunderstorm",
  96: "Thunderstorm w/ slight hail",
  99: "Thunderstorm w/ heavy hail",
};

// Open-Meteo's keyless tier rate-limits per IP. On a shared server egress IP
// (e.g. Lovable's), that limit is consumed across all users, so transient 429
// (and occasional 503) responses are common. Retry a couple of times with
// exponential backoff + jitter before giving up — most limits are per-minute
// bursts that clear within a second or two.
async function fetchOpenMeteo(url: string | URL, retries = 2): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url);
    if ((r.status !== 429 && r.status !== 503) || attempt >= retries) return r;
    const delay = 400 * 2 ** attempt + Math.random() * 200;
    await new Promise((res) => setTimeout(res, delay));
  }
}

function weatherHttpError(status: number, service: string): string {
  if (status === 429 || status === 503) {
    return `The weather service (${service}) is temporarily busy. Please ask again in a few seconds.`;
  }
  return `${service} request failed (HTTP ${status}).`;
}

export async function runWeather(
  _ctx: AgentToolContext,
  args: { location?: string; latitude?: number; longitude?: number },
): Promise<string> {
  let lat = args.latitude;
  let lon = args.longitude;
  let resolvedName: string | undefined;
  if ((lat == null || lon == null) && args.location) {
    try {
      const g = await fetchOpenMeteo(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(args.location)}&count=1`,
      );
      if (!g.ok)
        return JSON.stringify({ error: weatherHttpError(g.status, "Open-Meteo geocoding") });
      const gj = (await g.json()) as {
        results?: Array<{ latitude: number; longitude: number; name: string; country?: string }>;
      };
      const hit = gj.results?.[0];
      if (!hit)
        return JSON.stringify({ error: `Could not find a location matching '${args.location}'` });
      lat = hit.latitude;
      lon = hit.longitude;
      resolvedName = `${hit.name}${hit.country ? ", " + hit.country : ""}`;
    } catch (e) {
      return JSON.stringify({ error: `Geocoding failed: ${(e as Error).message}` });
    }
  }
  if (lat == null || lon == null)
    return JSON.stringify({ error: "Provide either a location or both latitude and longitude" });
  try {
    const u = new URL("https://api.open-meteo.com/v1/forecast");
    u.searchParams.set("latitude", String(lat));
    u.searchParams.set("longitude", String(lon));
    u.searchParams.set(
      "current",
      "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m",
    );
    u.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min");
    u.searchParams.set("forecast_days", "3");
    u.searchParams.set("timezone", "auto");
    const r = await fetchOpenMeteo(u);
    if (!r.ok) return JSON.stringify({ error: weatherHttpError(r.status, "Open-Meteo") });
    const j = (await r.json()) as {
      current?: {
        temperature_2m: number;
        relative_humidity_2m: number;
        weather_code: number;
        wind_speed_10m: number;
      };
      daily?: {
        time: string[];
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
      };
    };
    return JSON.stringify({
      location: resolvedName,
      latitude: lat,
      longitude: lon,
      current: j.current
        ? {
            temperature_c: j.current.temperature_2m,
            humidity_pct: j.current.relative_humidity_2m,
            wind_kmh: j.current.wind_speed_10m,
            conditions: WEATHER_CODES[j.current.weather_code] ?? `code ${j.current.weather_code}`,
          }
        : null,
      forecast: (j.daily?.time ?? []).map((d, i) => ({
        date: d,
        high_c: j.daily!.temperature_2m_max[i],
        low_c: j.daily!.temperature_2m_min[i],
        conditions: WEATHER_CODES[j.daily!.weather_code[i]] ?? `code ${j.daily!.weather_code[i]}`,
      })),
    });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

// ============================================================================
// n8n_run_workflow
// ============================================================================
export const n8nRunWorkflowTool: ToolDef = {
  type: "function",
  function: {
    name: "n8n_run_workflow",
    description:
      "Start one of the user's n8n workflows by ID, through its Webhook trigger: the workflow must be " +
      "active in n8n and start with a Webhook node. `input` is sent as the request's JSON body (or as " +
      "query parameters to a GET webhook). Returns what the webhook answers: by default only that the " +
      "workflow started; a webhook set to respond when the last node finishes returns that node's data. " +
      "Use when the user asks to trigger an automation, send a notification, sync data, or run a saved workflow.",
    parameters: {
      type: "object",
      properties: {
        workflow_id: {
          type: "string",
          description: "The n8n workflow ID. Use list_n8n_workflows first if you don't know it.",
        },
        input: {
          type: "object",
          description:
            "JSON object sent to the workflow's Webhook trigger, which hands it on as its output.",
          additionalProperties: true,
        },
      },
      required: ["workflow_id"],
    },
  },
};

export const n8nListWorkflowsTool: ToolDef = {
  type: "function",
  function: {
    name: "list_n8n_workflows",
    description:
      "List the user's available n8n workflows (id, name, active flag). " +
      "Call this first when the user asks to run a workflow but doesn't specify the ID.",
    parameters: { type: "object", properties: {} },
  },
};

// ============================================================================
// send_notification — post to the user's connected notification channels
// ============================================================================
export const sendNotificationTool: ToolDef = {
  type: "function",
  function: {
    name: "send_notification",
    description:
      "Send a message to one of the user's connected notification channels (Slack, Microsoft Teams, " +
      "Discord, or a custom webhook — configured under Integrations → Notifications). " +
      "Use when the user asks to notify, alert, ping, or post an update to their team.",
    parameters: {
      type: "object",
      properties: {
        message: { type: "string", description: "The message body to send." },
        title: { type: "string", description: "Optional short title/headline." },
        channel: {
          type: "string",
          enum: ["slack", "teams", "discord", "webhook"],
          description: "Which connected channel to use. Omit to use the first connected one.",
        },
      },
      required: ["message"],
    },
  },
};

export async function runSendNotification(
  ctx: AgentToolContext,
  args: { message: string; title?: string; channel?: string },
): Promise<string> {
  const message = (args.message || "").trim();
  if (!message) return JSON.stringify({ error: "message is required" });
  // Explicit user scoping on top of RLS: on headless runs ctx.sb can be a
  // service-role client, and a notification must only ever leave through the
  // OWNER's channels.
  let q = ctx.sb
    .from("integrations")
    .select("provider, config, is_active")
    .eq("type", "notification")
    .eq("is_active", true);
  if (ctx.userId) q = q.eq("user_id", ctx.userId);
  const { data: channels } = await q;
  const list = channels ?? [];
  if (list.length === 0) {
    return JSON.stringify({
      error:
        "No notification channel connected. Tell the user to add one under Integrations → Notifications.",
    });
  }
  const pick = args.channel ? list.find((c) => c.provider === args.channel) : list[0];
  if (!pick) {
    return JSON.stringify({
      error: `Channel '${args.channel}' is not connected. Connected: ${list.map((c) => c.provider).join(", ")}`,
    });
  }
  try {
    const cfg = (await resolveIntegrationConfig(
      ctx.userId,
      "notification",
      (pick.config ?? {}) as Record<string, unknown>,
    )) as { webhook_url?: string };
    if (!cfg.webhook_url) return JSON.stringify({ error: "The channel has no webhook URL saved." });
    const { postNotification } = await import("@/utils/integrations/testAdapters.server");
    const res = await postNotification(pick.provider ?? "webhook", cfg.webhook_url, {
      title: (args.title || "Agent notification").slice(0, 200),
      body: message.slice(0, 2000),
    });
    return JSON.stringify(
      res.ok ? { sent: true, channel: pick.provider, detail: res.detail } : { error: res.detail },
    );
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

async function loadN8nIntegration(ctx: AgentToolContext) {
  const { data } = await ownedBy(
    ctx,
    ctx.sb.from("integrations").select("config, is_active").eq("type", "n8n").eq("is_active", true),
  ).maybeSingle();
  if (!data?.is_active) return null;
  // Decrypt webhook_token (webhook_token_enc) + resolve {{secret:}} refs.
  const cfg = (await resolveIntegrationConfig(
    ctx.userId,
    "n8n",
    (data.config || {}) as Record<string, unknown>,
    { sendTo: integrationHosts("n8n") },
  )) as {
    instance_url?: string;
    webhook_token?: string;
    auth_type?: string;
  };
  if (!cfg.instance_url) return null;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const token = (cfg.webhook_token || "").trim();
  if (cfg.auth_type === "header" && token) headers["X-N8N-API-KEY"] = token;
  else if (cfg.auth_type === "basic" && token) headers.Authorization = `Basic ${btoa(token)}`;
  return { baseUrl: cfg.instance_url.replace(/\/+$/, ""), headers };
}

export async function runListN8nWorkflows(
  ctx: AgentToolContext,
  _args: Record<string, never>,
  allowList?: string[],
): Promise<string> {
  const cfg = await loadN8nIntegration(ctx);
  if (!cfg)
    return JSON.stringify({
      error: "n8n is not connected. Tell the user to add it in Integrations.",
    });
  try {
    const r = await safeFetch(`${cfg.baseUrl}/api/v1/workflows?limit=50`, {
      headers: cfg.headers,
      signal: AbortSignal.timeout(15_000),
    });
    // R673: the list carries every workflow's nodes; read it with a size.
    const body = await readTextPrefix(r, N8N_LIST_MAX_CHARS);
    if (!r.ok) return JSON.stringify({ error: `n8n ${r.status}: ${body.text.slice(0, 200)}` });
    if (!body.complete) {
      return JSON.stringify({
        error: "n8n's workflow list did not arrive whole (over 16 MB, or cut off).",
      });
    }
    const j = JSON.parse(body.text) as { data?: { id: string; name: string; active: boolean }[] };
    let items = (j.data || []).map((w) => ({ id: w.id, name: w.name, active: w.active }));
    if (allowList && allowList.length > 0) {
      const allow = new Set(allowList.map((s) => s.trim()).filter(Boolean));
      items = items.filter((w) => allow.has(w.id));
    }
    return JSON.stringify({ workflows: items, count: items.length });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

export async function runN8nWorkflow(
  ctx: AgentToolContext,
  args: { workflow_id: string; input?: Record<string, unknown> },
  allowList?: string[],
): Promise<string> {
  const cfg = await loadN8nIntegration(ctx);
  if (!cfg) return JSON.stringify({ error: "n8n is not connected." });
  const id = (args.workflow_id || "").trim();
  if (!id) return JSON.stringify({ error: "workflow_id is required" });
  if (allowList && allowList.length > 0) {
    const allow = new Set(allowList.map((s) => s.trim()).filter(Boolean));
    if (!allow.has(id)) {
      return JSON.stringify({
        error: `Workflow '${id}' is not in this agent's allow-list. Permitted ids: ${Array.from(allow).join(", ")}`,
      });
    }
  }
  // R673: n8n's API has no endpoint that starts a workflow with input (this
  // posted to a /execute it does not have, so every run was n8n's 404). Read
  // the workflow through the API, then call its Webhook trigger, the way n8n
  // is started from outside. See utils/n8nWebhookRun.
  try {
    const wfRes = await safeFetch(`${cfg.baseUrl}/api/v1/workflows/${encodeURIComponent(id)}`, {
      headers: cfg.headers,
      signal: AbortSignal.timeout(15_000),
    });
    const wfBody = await readTextPrefix(wfRes, N8N_WORKFLOW_MAX_CHARS);
    if (!wfRes.ok) {
      return JSON.stringify({
        error: `n8n ${wfRes.status} reading workflow '${id}': ${wfBody.text.slice(0, 400)}`,
      });
    }
    if (!wfBody.complete) {
      return JSON.stringify({
        error: `n8n's description of workflow '${id}' did not arrive whole (over 8 MB, or cut off).`,
      });
    }
    let wfJson: unknown = null;
    try {
      wfJson = JSON.parse(wfBody.text);
    } catch {
      /* answered below */
    }
    const wf = workflowFromApi(wfJson);
    if (!wf) return JSON.stringify({ error: `n8n did not describe workflow '${id}' as JSON.` });

    const plan = planN8nWebhookRun(cfg.baseUrl, wf, args.input ?? {});
    if (!plan.ok) return JSON.stringify({ error: plan.error });
    // The API key is for n8n's API: a webhook gets no credential of ours.
    const r = await safeFetch(plan.url, {
      method: plan.method,
      headers: {
        Accept: "application/json",
        ...(plan.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: plan.body,
      // A trigger set to answer when the workflow ends holds the call open.
      signal: AbortSignal.timeout(plan.waitsForResult ? N8N_RESULT_WAIT_MS : 15_000),
    });
    const body = await readTextPrefix(r, N8N_RESULT_MAX_CHARS);
    if (!r.ok) {
      const hint =
        r.status === 404
          ? " n8n has no live webhook there: check that the workflow is published, and that this instance serves production webhooks under /webhook on its own address."
          : "";
      return JSON.stringify({
        error: `n8n ${r.status} from the webhook of '${plan.workflowName}': ${body.text.slice(0, 400)}${hint}`,
      });
    }
    let parsed: unknown = body.text;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      /* keep as text */
    }
    return JSON.stringify({
      ok: true,
      workflow: plan.workflowName,
      started_via: `${plan.method} to its Webhook trigger "${plan.nodeName}"`,
      response: parsed,
      ...(body.complete ? {} : { truncated: true }),
      ...(plan.waitsForResult
        ? {}
        : {
            note: "The webhook answers as soon as the workflow starts, so this is not the workflow's result.",
          }),
    });
  } catch (e) {
    const err = e as Error;
    if (err.name === "TimeoutError") {
      return JSON.stringify({ error: "n8n did not answer in time." });
    }
    return JSON.stringify({ error: err.message });
  }
}

// ============================================================================
// mcp_call_tool — Streamable HTTP MCP client
// ============================================================================
export const mcpListServersTool: ToolDef = {
  type: "function",
  function: {
    name: "list_mcp_servers",
    description:
      "List the user's connected MCP servers (name, status, endpoint). " +
      "Call before mcp_call_tool if you don't know what's available.",
    parameters: { type: "object", properties: {} },
  },
};

export const mcpCallToolTool: ToolDef = {
  type: "function",
  function: {
    name: "mcp_call_tool",
    description:
      "Invoke a tool on one of the user's connected MCP (Model Context Protocol) servers. " +
      "Use list_mcp_servers + mcp_list_tools first to discover what's available.",
    parameters: {
      type: "object",
      properties: {
        server_name: {
          type: "string",
          description: "Name of the MCP server (from list_mcp_servers)",
        },
        tool_name: { type: "string", description: "The MCP tool to invoke" },
        arguments: {
          type: "object",
          description: "Arguments object for the tool",
          additionalProperties: true,
        },
      },
      required: ["server_name", "tool_name"],
    },
  },
};

export const mcpListToolsTool: ToolDef = {
  type: "function",
  function: {
    name: "mcp_list_tools",
    description: "List the tools exposed by one connected MCP server.",
    parameters: {
      type: "object",
      properties: {
        server_name: { type: "string", description: "Name of the MCP server" },
      },
      required: ["server_name"],
    },
  },
};

type McpServerRow = Pick<
  Database["public"]["Tables"]["mcp_servers"]["Row"],
  "name" | "endpoint" | "auth_type" | "auth_token" | "auth_token_enc" | "status" | "user_id"
>;

/**
 * The caller's connected server of this name, or why there is not exactly one.
 *
 * FOUND IN R617. An agent names a server, and nothing kept names unique: a
 * second server registered under a name already in use (two MCP Builder
 * servers called the same, or one connected by hand) made `.maybeSingle()`
 * fail, which read as no row, so every call to EITHER server answered
 * "Unknown MCP server" while list_mcp_servers listed both. Several matches
 * are refused by name rather than resolved: picking one would call a server
 * the agent's owner may not have meant.
 */
async function loadMcpServer(
  ctx: AgentToolContext,
  name: string,
): Promise<{ server: McpServerRow } | { error: string }> {
  const { data, error } = await ownedBy(
    ctx,
    ctx.sb
      .from("mcp_servers")
      .select("name, endpoint, auth_type, auth_token, auth_token_enc, status, user_id")
      .eq("name", name)
      .limit(2),
  );
  if (error) return { error: `MCP server '${name}' could not be read: ${error.message}` };
  if (!data || data.length === 0) return { error: `Unknown MCP server: ${name}` };
  if (data.length > 1) {
    return {
      error:
        `More than one of your connected MCP servers is named '${name}', and an agent calls a ` +
        `server by its name, so it cannot tell which one to call. Rename or remove one under MCP ` +
        `servers.`,
    };
  }
  // R665: Disconnect set this status and nothing read it, so a server its
  // owner had switched off stayed callable by every agent that had MCP tools
  // (they are offered while ANY server is connected). An "error" status is a
  // probe that failed, possibly a passing outage, and is not refused.
  if (data[0].status === "disconnected") {
    return {
      error:
        `MCP server '${name}' is disconnected, so agents may not call it. Connect it again under ` +
        `Integrations → MCP Servers.`,
    };
  }
  return { server: data[0] };
}

// One MCP request over Streamable HTTP, in a session of its own (R99: it used
// to go out cold, and a stateful server refused it — see mcpApps/session.ts).
// The MCP spec requires the client to accept BOTH application/json and
// text/event-stream — without it many servers return 406.
async function mcpRequest(
  endpoint: string,
  authType: string,
  authToken: string | null,
  body: Record<string, unknown>,
): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (authType === "token" && authToken) headers.Authorization = `Bearer ${authToken}`;
  // The endpoint is user-registered but fetched from inside the server's
  // network, so every request goes through the SSRF guard with a bounded
  // timeout. initialize is the request that finds a scaled-to-zero server
  // asleep, so it waits as long as a cold start may take (R100); the rest keep
  // the ordinary budget.
  const timeoutFor = (method: "POST" | "DELETE", payload?: Record<string, unknown>) =>
    method === "DELETE" ? 5_000 : payload?.method === "initialize" ? MCP_CONNECT_BUDGET_MS : 15_000;
  const send: McpSend = (method, extra, payload) =>
    safeFetch(endpoint, {
      method,
      headers: { ...headers, ...extra },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(timeoutFor(method, payload)),
    });
  try {
    const { res: r, read } = await requestInSession(send, body);
    if (!r.ok) return { ok: false, error: `${r.status}: ${read.text.slice(0, 300)}` };
    // A stream sent under the wrong content type still gets read as one, as
    // the sniffing this replaced did.
    const message = read.message ?? parseJsonOrSse(read.text, "text/event-stream");
    return { ok: true, result: message ?? read.text };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function runListMcpServers(
  ctx: AgentToolContext,
  _args: Record<string, never>,
  allowList?: string[],
): Promise<string> {
  const { data } = await ownedBy(
    ctx,
    ctx.sb.from("mcp_servers").select("name, endpoint, status, tools_count"),
  );
  // R665: a disconnected server is not offered; loadMcpServer refuses it.
  let servers = (data ?? []).filter((s) => s.status !== "disconnected");
  if (allowList && allowList.length > 0) {
    const allow = new Set(allowList.map((s) => s.trim()).filter(Boolean));
    servers = servers.filter((s) => allow.has(s.name));
  }
  return JSON.stringify({ servers });
}

export async function runMcpListTools(
  ctx: AgentToolContext,
  args: { server_name: string },
  allowList?: string[],
): Promise<string> {
  if (allowList && allowList.length > 0) {
    const allow = new Set(allowList.map((s) => s.trim()).filter(Boolean));
    if (!allow.has(args.server_name)) {
      return JSON.stringify({
        error: `MCP server '${args.server_name}' is not in this agent's allow-list. Permitted: ${Array.from(allow).join(", ")}`,
      });
    }
  }
  const found = await loadMcpServer(ctx, args.server_name);
  if ("error" in found) return JSON.stringify({ error: found.error });
  const srv = found.server;
  // stdio:// and the like run on someone's machine: not callable from here.
  const url = mcpCallUrl(srv.endpoint);
  if (!url) {
    return JSON.stringify({
      error: `Endpoint ${srv.endpoint} is not callable from a server runtime. Only http(s):// MCP endpoints work here.`,
    });
  }
  let token: string | null;
  try {
    token = await mcpBearerToken(srv);
  } catch (e) {
    return JSON.stringify({ error: `MCP server '${args.server_name}': ${(e as Error).message}` });
  }
  const r = await mcpRequest(url, srv.auth_type, token, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  });
  if (!r.ok) return JSON.stringify({ error: r.error });
  return JSON.stringify(r.result);
}

export async function runMcpCallTool(
  ctx: AgentToolContext,
  args: { server_name: string; tool_name: string; arguments?: Record<string, unknown> },
  allowList?: string[],
): Promise<string> {
  if (allowList && allowList.length > 0) {
    const allow = new Set(allowList.map((s) => s.trim()).filter(Boolean));
    if (!allow.has(args.server_name)) {
      return JSON.stringify({
        error: `MCP server '${args.server_name}' is not in this agent's allow-list. Permitted: ${Array.from(allow).join(", ")}`,
      });
    }
  }
  const found = await loadMcpServer(ctx, args.server_name);
  if ("error" in found) return JSON.stringify({ error: found.error });
  const srv = found.server;
  const url = mcpCallUrl(srv.endpoint);
  if (!url) {
    return JSON.stringify({
      error: `Endpoint ${srv.endpoint} is not callable from a server runtime.`,
    });
  }
  let token: string | null;
  try {
    token = await mcpBearerToken(srv);
  } catch (e) {
    return JSON.stringify({ error: `MCP server '${args.server_name}': ${(e as Error).message}` });
  }
  const r = await mcpRequest(url, srv.auth_type, token, {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: { name: args.tool_name, arguments: args.arguments ?? {} },
  });
  if (!r.ok) return JSON.stringify({ error: r.error });
  return JSON.stringify(r.result);
}

// ============================================================================
// Registry assembly — checks DB so we only advertise tools that are actually
// reachable for this user/agent. The model lists fewer hallucinated tools.
// ============================================================================
// `args` is the model's JSON arguments, which each handler declares in its own
// signature (`{ query: string; top_k?: number }`…) and checks as it reads them.
// `unknown` here would make every one of those signatures a type error
// (parameters are contravariant), so this is the one place the registry says
// "whatever the model sent" (R355).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ToolHandler = (ctx: AgentToolContext, args: any) => Promise<string>;

export type ResolvedTools = {
  tools: ToolDef[];
  /** Switched on, with nothing behind them (lib/inactiveTools). */
  inactive: InactiveTool[];
  handlers: Map<string, ToolHandler>;
  enabled: {
    kb: boolean;
    web: boolean;
    web_browse: boolean;
    n8n: boolean;
    mcp: boolean;
    calculator: boolean;
    datetime: boolean;
    weather: boolean;
    sql: boolean;
    notify: boolean;
    ml: boolean;
  };
  /**
   * Source-routing guidance built from what is ACTUALLY enabled, appended to
   * the system prompt by the chat route. Without it, a model facing several
   * data sources (tables + KB + web) tends to grab whichever tool has the
   * richest description — typically sql_query with its embedded schema — even
   * when the question is about external information the tables can't answer.
   */
  guidance: string;
};

// Curated tool ids that swarm nodes / agents can toggle individually. Anything
// not in this list is ignored — keeps the API honest and prevents the model
// from advertising tools that don't actually run.
export const TOOLABLE_IDS = [
  "kb_search",
  "kb_graph_search",
  "web_search",
  "web_browse",
  "n8n_run_workflow",
  "mcp_call_tool",
  "send_notification",
  "calculator",
  "datetime",
  "weather",
  "sql_query",
  "metric_query",
  "ontology_query",
  "data_health",
  // Proposes a model; training waits for the owner's yes (R527).
  "ml_train",
  "ml_predict",
  "memory_remember",
  "memory_recall",
  "memory_forget",
  "memory_set",
  "memory_get",
  // The assistant's: the handbook, and the reader's own things by name.
  // Registered only when a request names them (see resolveAgentTools).
  "docs_search",
  "find_my_work",
  // And one of those things read for its facts (R552), with the same rule.
  "describe_my_thing",
  // And a change to one of them proposed for its owner's approval (R553).
  "propose_action",
] as const;
export type ToolableId = (typeof TOOLABLE_IDS)[number];

/**
 * How to read a prediction, in words a model will repeat: what the columns
 * mean for this task and, for a clustering, what the predicted groups look
 * like. A bare label ("Group 0", "0") is a number without a meaning.
 */
/** What a forecast's numbers are, in words: the period, the totals, the method. */
export function forecastNotes(
  algorithm: string | null,
  meta: Record<string, unknown> | null,
): string[] {
  const period = typeof meta?.period === "string" ? meta.period : "period";
  const agg = meta?.aggregation === "mean" ? "average" : "total";
  const notes = [
    `Each period is one ${period}; yhat is the projected ${agg} of the target for that ${period}, lo and hi the band it is expected to stay within. The history ended with ${typeof meta?.last_period === "string" ? meta.last_period : "the last observed period"}${typeof meta?.periods === "number" ? ` after ${meta.periods} ${period}s` : ""}.`,
  ];
  const how: Record<string, string> = {
    naive_last_value:
      "naive last value: every projected period repeats the last observed one, so the line is flat at that value - it won the holdout, which means nothing else beat 'tomorrow looks like today' on this series.",
    moving_average:
      "moving average: every projected period is the mean of the most recent periods, so the line is flat at a typical recent level.",
    seasonal_naive: "seasonal naive: each projected period repeats the value one season earlier.",
    holt_winters:
      "Holt-Winters exponential smoothing with a damped trend (and a season when one was detected).",
    gradient_boosting_lags:
      "gradient boosting on lagged values, stepping forward one period at a time.",
  };
  if (algorithm && how[algorithm]) notes.push(`Method - ${how[algorithm]}`);
  return notes;
}

// The trainer's warnings that change how a prediction should be read - a
// leaked feature, a lopsided target, a rate that is a setting - as opposed
// to the mechanical ones (dropped columns, time budget), so an agent
// caveats its answer the way the model page does.
const ML_CAVEAT_MARKERS = [
  "Possible leakage",
  "do-nothing baseline",
  "predicting the mean would do about as well",
  "The anomaly rate is the setting",
  "is used as interaction strength",
  "will tend to fall into the same group",
  "will tend to group together",
  "left out as incomplete",
  "count as 0",
  "floored at 0",
];

export function versionCaveats(warnings: unknown): string[] {
  if (!Array.isArray(warnings)) return [];
  return warnings
    .filter(
      (w): w is string => typeof w === "string" && ML_CAVEAT_MARKERS.some((m) => w.includes(m)),
    )
    .map((w) => `The trainer warned: ${w}`);
}

export function mlPredictionNotes(
  task: string,
  metrics: unknown,
  predictions: Record<string, unknown>[],
): string[] {
  const notes: string[] = [];
  if (task === "classification") {
    notes.push(
      "prediction is the predicted class; probability is the model's confidence in it; proba_<class> are the probabilities of every class.",
    );
  } else if (task === "regression") {
    notes.push("prediction is the predicted value of the target column.");
  } else if (task === "anomaly") {
    notes.push(
      "prediction 1 means the row is an anomaly, 0 means normal. anomaly_score is the isolation score: above 0 is flagged, and the larger it is the more unusual the row; a negative score is an ordinary row.",
    );
  } else if (task === "clustering") {
    notes.push(
      "prediction is the group number; distance is how far the row sits from that group's centre (smaller = more typical).",
    );
    const clusters = (
      metrics as {
        clusters?: {
          cluster: number;
          size: number;
          share: number;
          profile: Record<string, unknown>;
        }[];
      } | null
    )?.clusters;
    if (Array.isArray(clusters)) {
      const used = new Set(predictions.map((p) => Number(p.prediction)));
      for (const c of clusters) {
        if (!used.has(Number(c.cluster))) continue;
        const profile = Object.entries(c.profile ?? {})
          .slice(0, 6)
          .map(
            ([k, v]) =>
              `${k} ${typeof v === "number" ? (Number.isInteger(v) ? v : v.toFixed(2)) : String(v)}`,
          )
          .join(", ");
        notes.push(
          `Group ${c.cluster}: ${c.size} training rows (${(c.share * 100).toFixed(1)}%); typical row: ${profile}.`,
        );
      }
    }
  } else if (task === "recommendation") {
    notes.push(
      "prediction is the ranked list of recommended items, scores their similarity weights; cold_start true means the user had no history and received the most popular items.",
    );
  }
  return notes;
}

// `overrides.enabledTools` — when provided, only the listed tool ids are
// considered for inclusion (subject to the underlying capability being
// available — e.g. an n8n integration must still exist).
//
// `overrides.toolConfigs` — per-call config overrides applied at runtime:
//   • web_search / web_browse: alternative provider + API key
//   • n8n_workflow_ids: allow-list of permitted workflow ids
//   • mcp_server_names: allow-list of permitted MCP server names
//
// All overrides are forwarded into closures around the corresponding
// handler so the existing tool-loop in loop.server.ts doesn't need to
// know about them.
export async function resolveAgentTools(
  ctx: AgentToolContext,
  overrides?: {
    enabledTools?: ToolableId[] | null;
    toolConfigs?: ToolConfigs | null;
    // Per-call KB id allow-list (used by swarm nodes that reference a
    // sample/shared KB without having an agent record). When provided,
    // kb_search is wired up even if the agent itself has no KB.
    extraKbIds?: string[] | null;
    // Skills whose bodies were left OUT of the system prompt because their
    // combined size crossed the inline budget (see skillsPromptMode). The
    // prompt carries only an index of names and summaries; this registers the
    // use_skill tool that serves a body on demand. Purely request-scoped —
    // the handler closes over these objects and touches no storage, which is
    // also why it is safe on headless runs.
    deferredSkills?: Array<{ name: string; body: string }> | null;
    /**
     * Offer ask_user: one clarifying question, after which the turn waits on
     * the person (src/lib/askUser.ts). Only Agent Chat asks for it, for a
     * signed-in person reading the chat; never a headless run.
     */
    askUser?: boolean;
  },
): Promise<ResolvedTools> {
  const tools: ToolDef[] = [];
  const handlers = new Map<string, ToolHandler>();

  // ── Deferred skill bodies ─────────────────────────────────────────────
  // Registered first and unconditionally when present: the system prompt has
  // already promised the model that use_skill exists, and a prompt that names
  // a tool the request does not carry trains the model to stop trusting the
  // prompt.
  {
    const deferred = (overrides?.deferredSkills ?? []).filter(
      (s) => s && typeof s.name === "string" && s.name && typeof s.body === "string",
    );
    if (deferred.length > 0) {
      const byName = new Map(deferred.map((s) => [s.name, s.body]));
      tools.push({
        type: "function",
        function: {
          name: "use_skill",
          description:
            "Load the full instructions for one of the skills listed in your skill index. " +
            "Call this before applying a skill — the index carries only summaries.",
          parameters: {
            type: "object",
            properties: {
              skill: {
                type: "string",
                description: "Exact skill name from the index.",
                enum: deferred.map((s) => s.name),
              },
            },
            required: ["skill"],
          },
        },
      });
      handlers.set("use_skill", async (_c, args) => {
        const name = typeof args?.skill === "string" ? args.skill : "";
        const skillBody = byName.get(name);
        if (!skillBody) {
          return JSON.stringify({
            error: `Unknown skill "${name}". Available: ${[...byName.keys()].join(", ")}`,
          });
        }
        return JSON.stringify({ skill: name, instructions: skillBody });
      });
    }
  }
  const enabled = {
    kb: false,
    web: false,
    web_browse: false,
    n8n: false,
    mcp: false,
    calculator: false,
    datetime: false,
    weather: false,
    sql: false,
    notify: false,
    ml: false,
  };

  const allow = overrides?.enabledTools;
  const allows = (id: ToolableId) => !allow || allow.includes(id);
  const cfg = overrides?.toolConfigs ?? {};
  const extraKbIds = (overrides?.extraKbIds ?? []).filter(
    (s): s is string => typeof s === "string" && s.length > 0,
  );

  // KB — wire up if the agent has a KB OR the caller passed extra KB ids.
  if (allows("kb_search")) {
    let agentHasKb = false;
    if (ctx.agentId) {
      const { data: agent } = await ctx.sb
        .from("agents")
        .select("knowledge_base_id, tools")
        .eq("id", ctx.agentId)
        .maybeSingle();
      const t = (agent?.tools ?? {}) as { knowledgeBaseIds?: unknown };
      const extra = Array.isArray(t.knowledgeBaseIds)
        ? (t.knowledgeBaseIds as unknown[]).length
        : 0;
      agentHasKb = !!agent?.knowledge_base_id || extra > 0;
    }
    if (agentHasKb || extraKbIds.length > 0) {
      tools.push(kbSearchTool);
      handlers.set("kb_search", (c, a) => runKbSearch(c, a, extraKbIds));
      enabled.kb = true;
    }
  }

  // Graph RAG search — only attached if a graph-enabled KB is wired AND the
  // tool is allow-listed. Mirrors the kb_search check so the model isn't
  // tempted to call a tool that returns nothing.
  if (allows("kb_graph_search")) {
    const kbIds = new Set(extraKbIds);
    if (ctx.agentId) {
      const { data: agent } = await ctx.sb
        .from("agents")
        .select("knowledge_base_id, tools")
        .eq("id", ctx.agentId)
        .maybeSingle();
      const t = (agent?.tools ?? {}) as { knowledgeBaseIds?: unknown };
      if (agent?.knowledge_base_id) kbIds.add(agent.knowledge_base_id);
      for (const id of Array.isArray(t.knowledgeBaseIds) ? t.knowledgeBaseIds : [])
        if (typeof id === "string") kbIds.add(id);
    }
    if (kbIds.size > 0) {
      // A linked knowledge base is not a built graph: without an entity in one
      // of them every search comes back empty. A read that fails is not "none".
      const { data: built, error } = await ctx.sb
        .from("kb_graph_entities")
        .select("id")
        .in("knowledge_base_id", [...kbIds])
        .limit(1);
      if (error || (built?.length ?? 0) > 0) {
        tools.push(kbGraphSearchTool);
        handlers.set("kb_graph_search", (c, a) => runKbGraphSearch(c, a, extraKbIds));
      }
    }
  }

  // Calculator / datetime / weather — always-on utilities (no key required).
  if (allows("calculator")) {
    tools.push(calculatorTool);
    handlers.set("calculator", runCalculator);
    enabled.calculator = true;
  }
  if (allows("datetime")) {
    tools.push(datetimeTool);
    handlers.set("datetime", runDatetime);
    enabled.datetime = true;
  }

  // The assistant's tools, only when the request names them: `allows` says
  // yes to everything when no list is given, which is right for an agent's
  // always-on utilities and wrong for these. find_my_work reads with the
  // reader's own token, so a run without one (headless, service role) never
  // gets it.
  if (allow?.includes("docs_search")) {
    tools.push(docsSearchTool);
    handlers.set("docs_search", runDocsSearch);
  }
  if (allow?.includes("find_my_work") && ctx.authToken && !ctx.scopeUserId) {
    tools.push(findMyWorkTool);
    handlers.set("find_my_work", runFindMyWork);
  }
  if (allow?.includes("describe_my_thing") && ctx.authToken && !ctx.scopeUserId) {
    const { describeMyThingTool, runDescribeMyThing } =
      await import("@/utils/assistant/describe.server");
    tools.push(describeMyThingTool);
    handlers.set("describe_my_thing", runDescribeMyThing);
  }
  // A question for the person reading: the loop ends the turn on it.
  if (overrides?.askUser && ctx.authToken && !ctx.scopeUserId) {
    tools.push(askUserTool);
    handlers.set(ASK_USER_TOOL, runAskUser);
  }
  // Proposes only: what it files waits in the reader's own approvals inbox.
  if (allow?.includes("propose_action") && ctx.authToken && !ctx.scopeUserId) {
    const { proposeActionTool, runProposeAction } =
      await import("@/utils/assistant/actions.server");
    tools.push(proposeActionTool);
    handlers.set("propose_action", runProposeAction);
  }
  if (allows("weather")) {
    tools.push(weatherTool);
    handlers.set("weather", runWeather);
    enabled.weather = true;
  }

  // Memory tools — always advertised when allow-listed. Bound with the
  // conversationId from the tool context so memory_set/memory_get can read
  // and write the per-conversation scratchpad.
  // The memory handlers take the model's arguments as ToolHandler does.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const memCtxify = (h: (mctx: MemoryToolContext, a: any) => Promise<string>): ToolHandler =>
    ((c, a) => h(c as MemoryToolContext, a)) as ToolHandler;
  if (allows("memory_remember")) {
    tools.push(memoryRememberTool);
    handlers.set("memory_remember", memCtxify(runMemoryRemember));
  }
  if (allows("memory_recall")) {
    tools.push(memoryRecallTool);
    handlers.set("memory_recall", memCtxify(runMemoryRecall));
  }
  if (allows("memory_forget")) {
    tools.push(memoryForgetTool);
    handlers.set("memory_forget", memCtxify(runMemoryForget));
  }
  if (allows("memory_set")) {
    tools.push(memorySetTool);
    handlers.set("memory_set", memCtxify(runMemorySet));
  }
  if (allows("memory_get")) {
    tools.push(memoryGetTool);
    handlers.set("memory_get", memCtxify(runMemoryGet));
  }
  if (allows("web_search")) {
    tools.push(webSearchTool);
    handlers.set("web_search", (c, a) => runWebSearch(c, a, cfg.web_search));
    enabled.web = true;
  }

  // Web browse — advertise when a Firecrawl/ScrapingBee key is available from
  // ANY source: the workspace env var, a per-agent key (custom Firecrawl /
  // ScrapingBee), or the user's Firecrawl integration on the Integrations page.
  // Without this widening, agents that only connected Firecrawl in the UI (or
  // pasted their own key) wouldn't see the tool.
  // web_browse is no longer gated on a key. Without one it runs the built-in
  // fetcher, which reads server-rendered pages and reports when a page needs
  // JavaScript. Hiding the tool entirely meant an agent could not read a URL
  // it had just found with web_search, which degrades rather than disappears.
  if (allows("web_browse")) {
    tools.push(webBrowseTool);
    handlers.set("web_browse", (c, a) => runWebBrowse(c, a, cfg.web_browse));
    enabled.web_browse = true;
  }

  // n8n — only if user has an active n8n integration. Allow-list narrows what
  // the model can call AND is reflected in the tool description so the model
  // picks from a known set.
  if (allows("n8n_run_workflow")) {
    const { data: n8n } = await ownedBy(
      ctx,
      ctx.sb.from("integrations").select("id").eq("type", "n8n").eq("is_active", true),
    ).maybeSingle();
    if (n8n) {
      const allowList = cfg.n8n_workflow_ids?.filter((s) => s && s.trim()) ?? [];
      const runDesc =
        allowList.length > 0
          ? `${n8nRunWorkflowTool.function.description} ALLOWED workflow_ids for this agent: ${allowList.join(", ")}.`
          : n8nRunWorkflowTool.function.description;
      const runTool: ToolDef = {
        ...n8nRunWorkflowTool,
        function: { ...n8nRunWorkflowTool.function, description: runDesc },
      };
      tools.push(n8nListWorkflowsTool, runTool);
      handlers.set("list_n8n_workflows", (c, a) => runListN8nWorkflows(c, a, allowList));
      handlers.set("n8n_run_workflow", (c, a) => runN8nWorkflow(c, a, allowList));
      enabled.n8n = true;
    }
  }

  // Notifications — only if the user has at least one connected channel, so
  // the model never advertises a send it cannot deliver.
  if (allows("send_notification")) {
    let nq = ctx.sb
      .from("integrations")
      .select("id")
      .eq("type", "notification")
      .eq("is_active", true);
    if (ctx.userId) nq = nq.eq("user_id", ctx.userId);
    const { data: channels } = await nq.limit(1);
    if (channels && channels.length > 0) {
      tools.push(sendNotificationTool);
      handlers.set("send_notification", (c, a) =>
        runSendNotification(c, a as { message: string; title?: string; channel?: string }),
      );
      enabled.notify = true;
    }
  }

  // MCP — only if user has at least one MCP server with an http(s) endpoint.
  // Allow-list applies the same way.
  if (allows("mcp_call_tool")) {
    // The enumeration half of the MCP problem: this names connected servers and
    // their endpoints into the tool description, and mcp_call_tool then resolves
    // them by name. Unscoped, a headless run learned another tenant's server
    // names right here and could then call them.
    const { data: mcps } = await ownedBy(
      ctx,
      ctx.sb.from("mcp_servers").select("endpoint, name").eq("status", "connected"),
    );
    const httpMcps = (mcps ?? []).filter((m) => mcpCallUrl(m.endpoint) !== null);
    if (httpMcps.length > 0) {
      const allowList = cfg.mcp_server_names?.filter((s) => s && s.trim()) ?? [];
      const callDesc =
        allowList.length > 0
          ? `${mcpCallToolTool.function.description} ALLOWED server_names for this agent: ${allowList.join(", ")}.`
          : mcpCallToolTool.function.description;
      const callTool: ToolDef = {
        ...mcpCallToolTool,
        function: { ...mcpCallToolTool.function, description: callDesc },
      };
      tools.push(mcpListServersTool, mcpListToolsTool, callTool);
      handlers.set("list_mcp_servers", ((c, a) =>
        runListMcpServers(c, a, allowList)) as ToolHandler);
      handlers.set("mcp_list_tools", ((c, a) => runMcpListTools(c, a, allowList)) as ToolHandler);
      handlers.set("mcp_call_tool", ((c, a) => runMcpCallTool(c, a, allowList)) as ToolHandler);
      enabled.mcp = true;
    }
  }

  // sql_query — only if the user has at least one data table. We attach a
  // schema summary to the tool description so the LLM can write correct SQL
  // without first calling list_data_tables.
  if (allows("sql_query")) {
    // The SAME visibility rule the sql_query loader uses, not a fresh one. With
    // no filter at all this listed every tenant's tables and columns into the
    // tool description on a headless run — the data path refused to read them,
    // but the schemas were already in the prompt.
    const dtBase = ctx.sb
      .from("user_data_tables")
      .select("id, name, columns, user_id, is_sample")
      .not("name", "like", "__upload_%");
    const dtQuery = await scopeToVisibleTables(ctx, dtBase);
    const dt = dtQuery ? (await dtQuery).data : null;
    // Per-call allow-list, shared with the warehouse tools below: a pick of
    // tables, connections or both means exactly what is picked (R613).
    const allowedTableNames = sqlToolScope(cfg.sql_table_names, cfg.sql_connection_names).tables;
    const visible =
      allowedTableNames !== null
        ? (dt ?? []).filter((t) => allowedTableNames.includes(t.name))
        : (dt ?? []);
    if (visible.length > 0) {
      // The columns as THIS caller may see them (R489). `columns` is the
      // owner's list, so for a dataset shared under a column mask it named the
      // masked columns in the prompt on every turn, while readUserTable
      // refused to serve them. Same grants and mask as the data path; a
      // shared table whose grant cannot be read is listed without columns.
      const seen = await columnsVisibleTo(
        ctx.scopeUserId ?? ctx.userId,
        visible.map((t) => ({
          id: t.id,
          user_id: t.user_id,
          is_sample: t.is_sample,
          columns: Array.isArray(t.columns)
            ? (t.columns as Array<{ name: string; type: string }>)
            : [],
        })),
      );
      // Budgeted (R12): fifteen tables of forty columns were 4,300 prompt
      // tokens on every turn. Columns while the budget lasts, names after,
      // list_data_tables for the rest — sqlSchemaSummary.ts says why.
      const summary = summarizeTablesForPrompt(
        visible.map((t) => ({ name: t.name, columns: seen.get(t.id) ?? [] })),
        intFrom(process.env.SQL_TOOL_SCHEMA_MAX_CHARS, SQL_SCHEMA_SUMMARY_MAX_CHARS),
      );
      const sqlTool: ToolDef = {
        ...sqlQueryTool,
        function: {
          ...sqlQueryTool.function,
          description: `${sqlQueryTool.function.description}\n\nAvailable tables: ${summary.text}`,
        },
      };
      const allowSet = allowedTableNames !== null ? new Set(allowedTableNames) : null;
      tools.push(listDataTablesTool, sqlTool);
      handlers.set("list_data_tables", (c, a) => runListDataTables(c, a, allowSet));
      handlers.set("sql_query", (c, a) => runSqlQuery(c, a, allowSet));
      enabled.sql = true;
    }
  }

  // Governed semantic metrics — the metric_query tool. The catalog (models +
  // metric / dimension names) is injected into the tool description so the
  // model picks names instead of writing SQL; the compiler guarantees the
  // definition.
  //
  // DENY BY DEFAULT. The agent must name the models it may read; enabling the
  // toggle alone does nothing. Registration is skipped entirely when the
  // allow-list is empty, so an unconfigured agent pays no tokens for a tool
  // description and a catalog it cannot use.
  if (allows("metric_query")) {
    const allowedModelNames = cfg.metric_model_names ?? [];
    const catalog = await semanticCatalogForCtx(ctx, allowedModelNames);
    if (catalog.count > 0) {
      const metricTool: ToolDef = {
        ...metricQueryTool,
        function: {
          ...metricQueryTool.function,
          description: `${metricQueryTool.function.description}\n\nSemantic catalog:\n${catalog.text}`,
        },
      };
      tools.push(metricTool);
      // The same list guards the handler. The catalog only shapes the prompt;
      // this is what actually refuses a model the agent was not given.
      handlers.set("metric_query", (c, a) => runMetricQuery(c, a, allowedModelNames));
    }
  }

  // Enterprise Ontology — business objects, links, governed metrics and
  // actions. Deny by default; the catalog of each allowed ontology goes into
  // the description, the handler re-checks the allow-list, and every query
  // runs as the caller (scopeUserId on a headless run) with their share's
  // masks and row filters applied (src/utils/tools/ontology.server.ts).
  if (allows("ontology_query")) {
    const allowedOntologies = cfg.ontology_names ?? [];
    const catalog = await ontologyCatalogForCtx(ctx, allowedOntologies);
    if (catalog.count > 0) {
      tools.push({
        ...ontologyQueryTool,
        function: {
          ...ontologyQueryTool.function,
          description: `${ontologyQueryTool.function.description}\n\nOntology catalog:\n${catalog.text}`,
        },
      });
      handlers.set("ontology_query", (c, a) => runOntologyTool(c, a, allowedOntologies));
    }
  }

  // ML models — score rows with a trained version from the registry. Offered
  // only when the caller can use at least one model with a production
  // version, so the LLM never sees a tool that has nothing to predict with.
  // On headless runs the caller is scopeUserId; grants are re-derived there.
  if (allows("data_health")) {
    // Data monitors and their incidents, for "is the revenue table fresh?".
    // Owner-scoped: on a headless run scopeUserId is the owner, and the
    // loaders below read that user's monitors only.
    const monitorOwner = ctx.scopeUserId ?? ctx.userId;
    tools.push({
      type: "function",
      function: {
        name: "data_health",
        description:
          "Report the health of the user's data tables from their data monitors: every monitor " +
          "(freshness, volume, schema, null rate, uniqueness, custom SQL) with its table, last " +
          "status, last value and message, plus the open incidents. Call it before answering " +
          "whether a table is fresh, complete or trustworthy. Optionally filter by table name.",
        parameters: {
          type: "object",
          properties: {
            table: {
              type: "string",
              description: "Optional: only monitors whose schema.table contains this text",
            },
          },
        },
      },
    });
    handlers.set("data_health", async (c, a) => {
      // The caller's client: RLS-scoped for a person, the run owner's scope on a headless run.
      const sb = c.sb;
      const filter = typeof a?.table === "string" ? a.table.trim().toLowerCase() : "";
      const [{ data: monitors }, { data: incidents }] = await Promise.all([
        sb
          .from("data_monitors")
          .select(
            "id, name, source_kind, schema_name, table_name, kind, schedule, is_active, last_run_at, last_status, last_value, last_message",
          )
          .eq("user_id", monitorOwner)
          .order("last_run_at", { ascending: false }),
        sb
          .from("data_incidents")
          .select("monitor_id, status, severity, title, opened_at, last_seen_at, occurrences")
          .eq("user_id", monitorOwner)
          .neq("status", "resolved")
          .order("opened_at", { ascending: false }),
      ]);
      const rows = (monitors ?? []).filter(
        (m) => !filter || `${m.schema_name}.${m.table_name}`.toLowerCase().includes(filter),
      );
      const ids = new Set(rows.map((m) => m.id));
      return JSON.stringify({
        monitors: rows.map((m) => ({
          name: m.name,
          table: `${m.schema_name}.${m.table_name}`,
          source: m.source_kind,
          check: m.kind,
          schedule: m.schedule,
          active: m.is_active,
          last_run_at: m.last_run_at,
          last_status: m.last_status,
          last_value: m.last_value,
          last_message: m.last_message,
        })),
        open_incidents: (incidents ?? [])
          .filter((i) => ids.has(i.monitor_id))
          .map((i) => ({
            status: i.status,
            severity: i.severity,
            title: i.title,
            opened_at: i.opened_at,
            last_seen_at: i.last_seen_at,
            occurrences: i.occurrences,
          })),
        notes: [
          "last_status ok means the last check passed; alert means it failed and an incident is open unless resolved; error means the check could not run.",
          rows.length === 0
            ? "No monitors match; the user can create one under Data engineering -> Data monitors."
            : "A table with no monitor has no health record; say so rather than assuming it is fine.",
        ],
      });
    });
  }
  if (allows("ml_predict")) {
    const mlOwner = ctx.scopeUserId ?? ctx.userId;
    const { listModelsForUser } = await import("@/utils/ml/access.server");
    const mlModels = mlModelsAllowed(
      (await listModelsForUser(mlOwner).catch(() => [])).filter((m) => m.production_version_id),
      cfg.ml_model_names,
    );
    if (mlModels.length > 0) {
      enabled.ml = true;
      // Which models can be scored by KEY: those bound to a feature view. Read
      // as the platform, not the caller — a shared model's view belongs to the
      // model's owner, and the REST route resolves it the same way.
      const { keyedModelViews } = await import("@/utils/featureViews/keyed.server");
      const keyed = await keyedModelViews(mlModels);
      const mlList = mlModels
        .map((m) => {
          const view = keyed.get(m.id);
          const byKey = view ? `, by key: ${view.key_columns.join(" + ")}` : "";
          return `"${m.name}" (${m.task} → ${m.target_column}${byKey})`;
        })
        .join(", ");
      const keysHint =
        keyed.size > 0
          ? `Models marked "by key" are bound to a feature view: pass keys (objects with the ` +
            `named key column(s)) instead of rows and the platform reads the features from the ` +
            `same table training read — prefer keys for those models, and never send both. `
          : "";
      tools.push(
        {
          type: "function",
          function: {
            name: "ml_list_models",
            description:
              `List the trained ML models available to predict with, with their task ` +
              `(classification, regression, forecast, clustering, anomaly, recommendation), ` +
              `target or user/item columns, feature columns (and the categories each accepts), ` +
              `headline metric and, for clusterings, the profile of every group. ` +
              `Call this before ml_predict. Models: ${mlList}.`,
            parameters: { type: "object", properties: {} },
          },
        },
        {
          type: "function",
          function: {
            name: "ml_predict",
            description:
              `Score rows with a trained ML model from the registry (its production version). ` +
              `Pass real feature values from ml_list_models — never guessed ones. ${keysHint}` +
              `Returns a prediction per row (and class probabilities for classifiers); forecast ` +
              `models return their projected periods; clusterings return the group and its ` +
              `distance; anomaly detectors return 1/0 with an anomaly_score; recommenders take ` +
              `rows with the user column and return each user's top items. Models: ${mlList}.`,
            parameters: {
              type: "object",
              properties: {
                model: { type: "string", description: "Model name (exact) from ml_list_models" },
                rows: {
                  type: "array",
                  description: "Rows to score: objects keyed by feature column name (max 50)",
                  items: { type: "object" },
                },
                keys: {
                  type: "array",
                  description:
                    "For a model with a feature view: the rows to score named by their key " +
                    'column(s), e.g. [{"customer_id": "c-1"}] (max 50). The features are read ' +
                    "from the view; do not send rows as well.",
                  items: { type: "object" },
                },
                series: {
                  type: "string",
                  description:
                    "For a forecast model with a series column: the series to return (e.g. a " +
                    "region). Leave out for the total; the answer lists the series there are.",
                },
              },
              required: ["model"],
            },
          },
        },
      );
      handlers.set("ml_list_models", async (c) => {
        try {
          const { listModelsForUser } = await import("@/utils/ml/access.server");
          const models = mlModelsAllowed(
            (await listModelsForUser(c.scopeUserId ?? c.userId)).filter(
              (m) => m.production_version_id,
            ),
            cfg.ml_model_names,
          );
          const ids = models.map((m) => m.production_version_id as string);
          const { data: versions } = await c.sb
            .from("ml_model_versions")
            .select("id, version, algorithm, metrics, feature_schema")
            .in("id", ids);
          const byId = new Map((versions ?? []).map((v) => [v.id, v]));
          const { keyedModelViews } = await import("@/utils/featureViews/keyed.server");
          const keyed = await keyedModelViews(models);
          // The latest drift reading and evaluation per model, as the one
          // sentence the agent should repeat beside any prediction it reports.
          const { modelHealthFor } = await import("@/utils/ml/health.server");
          const { healthLine } = await import("@/lib/mlHealth");
          const health = await modelHealthFor(models);
          return JSON.stringify({
            models: models.map((m) => {
              const v = byId.get(m.production_version_id as string);
              const view = keyed.get(m.id) ?? null;
              const h = health.get(m.id) ?? null;
              const healthNote = h ? healthLine(h) : null;
              const schema = (v?.feature_schema ?? []) as {
                name: string;
                dtype: string;
                role: string;
                categories?: string[];
              }[];
              return {
                name: m.name,
                task: m.task,
                target: m.target_column,
                user_column: m.user_column,
                item_column: m.item_column,
                returns:
                  m.task === "clustering"
                    ? "prediction (group number) and distance to its centre"
                    : m.task === "anomaly"
                      ? "prediction (1 = anomaly, 0 = normal) and anomaly_score"
                      : m.task === "recommendation"
                        ? `prediction (top ${m.item_column} for the ${m.user_column} in each row) with scores`
                        : m.task === "forecast"
                          ? "the projected periods"
                          : "prediction per row",
                version: v?.version ?? null,
                algorithm: v?.algorithm ?? null,
                metrics: v?.metrics ?? null,
                features: schema
                  .filter((e) => e.role === "feature")
                  .map((e) => ({
                    name: e.name,
                    type: e.dtype,
                    // A sample, not the vocabulary: a model that saw twenty of
                    // sixty customers must not replace the sixty-first with
                    // "unknown". Rare and unseen values are handled by the
                    // trained encoder.
                    categories: e.categories?.slice(0, 20),
                    category_count: e.categories?.length,
                  })),
                // A model bound to a feature view can be scored by KEY: the
                // platform reads the features from the table training read,
                // so the agent has nothing to compute — and nothing to get
                // subtly wrong. Named here so the agent knows which column(s)
                // identify a row.
                feature_view: view ? { name: view.name, key_columns: view.key_columns } : null,
                // The model's latest drift reading and evaluation, as the
                // owner already heard them — so an answer resting on this
                // model can say what its owner was told.
                health: h ? { alerts: h.alerts, summary: h.summary } : null,
                notes: [
                  "categories lists a sample of the values seen in training (category_count is the total); pass the real value for any categorical feature, including one not listed - unseen values are handled.",
                  ...(view
                    ? [
                        `Prefer scoring by key: call ml_predict with keys=[{${view.key_columns.map((k) => `"${k}": …`).join(", ")}}] and the features are read from the feature view "${view.name}"; send rows only when a row is not in that table.`,
                      ]
                    : []),
                  ...(h && h.alerts.length && healthNote
                    ? [`${healthNote} Say so beside any prediction you report from this model.`]
                    : []),
                ],
              };
            }),
          });
        } catch (e) {
          return JSON.stringify({ error: e instanceof Error ? e.message : "Failed" });
        }
      });
      handlers.set("ml_predict", (c, a) => runMlPredict(c, a, cfg.ml_model_names));
    }
  }

  // Propose a model (R527). The agent suggests; its owner trains it with a yes
  // in the approvals inbox. The proposal is checked against the table's real
  // columns as the owner before it is filed, and again when approved. On a
  // headless run the owner is scopeUserId, so a run can only ever ask them.
  if (allows("ml_train")) {
    const { lakehouseEnabled } = await import("@/utils/lakehouse/core.server");
    if (lakehouseEnabled()) {
      tools.push({
        type: "function",
        function: {
          name: "ml_propose_model",
          description:
            "Propose training a new ML model on a lakehouse table. Nothing is trained by this " +
            "call: the proposal waits in the user's approvals inbox, and training starts only " +
            "when they approve it. Use it when the user asks to train, build or make a model. " +
            "Name the table as schema.table and the columns exactly as the table has them; if a " +
            "name is wrong the answer lists the table's columns, so correct it and call again. " +
            "Tasks: classification (predict a category), regression (predict a number), " +
            "forecast (a number per period along a date column), clustering (group rows), " +
            "anomaly (find unusual rows), recommendation (items for each user).",
          parameters: {
            type: "object",
            properties: {
              task: {
                type: "string",
                enum: [
                  "classification",
                  "regression",
                  "forecast",
                  "clustering",
                  "anomaly",
                  "recommendation",
                ],
              },
              table: { type: "string", description: "The lakehouse table, as schema.table" },
              name: {
                type: "string",
                description: "A name for the model (optional; one is made from what it does)",
              },
              target_column: {
                type: "string",
                description: "classification, regression, forecast: the column to predict",
              },
              time_column: {
                type: "string",
                description:
                  "forecast: the date column to forecast along (required). classification, " +
                  "regression: optional, when rows are in time order",
              },
              series_column: {
                type: "string",
                description: "forecast, optional: one forecast per value of this category column",
              },
              period: {
                type: "string",
                enum: ["auto", "hour", "day", "week", "month", "quarter"],
                description: "forecast, optional: the period to forecast per",
              },
              horizon: {
                type: "number",
                description: "forecast, optional: how many periods ahead (default 12)",
              },
              user_column: { type: "string", description: "recommendation: the user column" },
              item_column: { type: "string", description: "recommendation: the item column" },
              rating_column: {
                type: "string",
                description: "recommendation, optional: a numeric rating column",
              },
              n_clusters: {
                type: "number",
                description: "clustering, optional: how many groups (2 to 50)",
              },
              feature_columns: {
                type: "array",
                items: { type: "string" },
                description:
                  "Optional. classification, regression, clustering, anomaly: only these columns as " +
                  "inputs (default: every other column). forecast: number columns known ahead " +
                  "(a planned price, a promotion flag), whose planned values are in rows past the " +
                  "last actual with the target empty; at most 10",
              },
            },
            required: ["task", "table"],
          },
        },
      });
      handlers.set("ml_propose_model", async (c, a) => {
        try {
          const owner = c.scopeUserId ?? c.userId;
          let agentName = "Chat";
          if (c.agentId) {
            // Only the owner's own agent names the proposal: on a headless run
            // c.sb is the service role, so the read is pinned to the owner.
            const { data: agent } = await c.sb
              .from("agents")
              .select("name")
              .eq("id", c.agentId)
              .eq("user_id", owner)
              .maybeSingle();
            if (agent?.name) agentName = agent.name;
          }
          const { proposeTraining } = await import("@/utils/ml/proposeTraining.server");
          const res = await proposeTraining(owner, a, { agentName });
          if (!res.ok) return JSON.stringify({ proposed: false, error: res.error });
          return JSON.stringify({
            proposed: true,
            approval_id: res.approvalId,
            already_waiting: res.alreadyWaiting,
            proposal: res.title,
            what_approving_does: res.lines,
            notes: [
              res.alreadyWaiting
                ? "This model was already proposed and is still waiting; nothing new was filed."
                : // FOUND IN THE UI TEST: the agent read an earlier proposal's
                  // id in the conversation and told the user it was "also still
                  // waiting" when it had been rejected. The answer says.
                  "Filed in the user's approvals inbox (the tray icon at the top of every page). No other proposal for this model is waiting: any earlier one in this conversation has been decided.",
              "Nothing is trained yet. Tell the user it waits for their approval, and that approving starts training; never say it is training or trained.",
            ],
          });
        } catch (e) {
          return JSON.stringify({
            proposed: false,
            error: e instanceof Error ? e.message : "The proposal could not be made",
          });
        }
      });
    }
  }

  // External warehouse tools — same toggle as sql_query, available when the
  // user has connected at least one warehouse under /integrations. Queries
  // run server-side against the vendor API with decrypted credentials; the
  // model only ever sees result rows.
  //
  // BOUNDED BY THE SAME PICK (R613). These tools ignored the table pick: an
  // agent narrowed to one uploaded table could query every warehouse and the
  // lakehouse its owner had connected. A pick now names connections too, and
  // the handlers refuse any other name, since the model can type one it was
  // not offered.
  if (allows("sql_query")) {
    const allowedConns = sqlToolScope(cfg.sql_table_names, cfg.sql_connection_names).connections;
    const { data: allConns } = await ownedBy(
      ctx,
      ctx.sb.from("data_warehouse_connections").select("name, provider").eq("is_active", true),
    );
    const whConns = (allConns ?? []).filter(
      (c) => allowedConns === null || allowedConns.includes(c.name),
    );
    // The connection a written name means, among the ones this agent may use.
    // A model writes "lakehouse" for "Lakehouse" often enough that three of
    // eleven test questions failed on it; one that fits no name, or a
    // connection outside the pick, is refused in words the model can relay.
    const named = (written: unknown): { name: string } | { refused: string } => {
      const name = String(written ?? "");
      const hit = matchName(whConns, name);
      return hit
        ? { name: hit.name }
        : {
            refused: JSON.stringify({
              error: `This agent may not use the connection "${name}". It may use: ${whConns.map((c) => c.name).join(", ")}.`,
            }),
          };
    };
    if (whConns.length > 0) {
      const connection = {
        type: "string",
        enum: whConns.map((c) => c.name),
        description: "Connection name, exactly as listed",
      };
      const connList = whConns.map((c) => `"${c.name}" (${c.provider})`).join(", ");
      tools.push(
        {
          type: "function",
          function: {
            name: "list_warehouse_tables",
            description:
              `List tables and columns in a connected external data warehouse. ` +
              `Available connections: ${connList}. Call this before writing warehouse SQL.`,
            parameters: {
              type: "object",
              properties: { connection },
              required: ["connection"],
            },
          },
        },
        {
          type: "function",
          function: {
            name: "warehouse_query",
            description:
              `Run a read-only SQL query (single SELECT/WITH statement) against a connected ` +
              `external data warehouse. Use fully-qualified schema.table names from ` +
              `list_warehouse_tables. Available connections: ${connList}.`,
            parameters: {
              type: "object",
              properties: {
                connection,
                sql: { type: "string", description: "A single SELECT statement" },
              },
              required: ["connection", "sql"],
            },
          },
        },
      );
      handlers.set("list_warehouse_tables", async (c, a) => {
        const conned = named(a.connection);
        if ("refused" in conned) return conned.refused;
        try {
          const conn = await loadWarehouseConnectionForUser(c.sb, { name: conned.name }, c.userId);
          const whTables = await listWarehouseTables(conn.config);
          return JSON.stringify({
            connection: conn.name,
            provider: conn.provider,
            tables: whTables.map((t) => ({
              table: `${t.schema}.${t.name}`,
              columns: t.columns.map((col) => `${col.name} ${col.type}`),
            })),
          });
        } catch (e) {
          return JSON.stringify({ error: e instanceof Error ? e.message : "Failed" });
        }
      });
      handlers.set("warehouse_query", async (c, a) => {
        const conned = named(a.connection);
        if ("refused" in conned) return conned.refused;
        try {
          const conn = await loadWarehouseConnectionForUser(c.sb, { name: conned.name }, c.userId);
          const sqlText = String(a.sql ?? "");
          // `userId` is the tenant this query is billed to. Without it the
          // per-user concurrency gate does not apply at all (see governor:
          // `userId ? gateFor(userId) : null`), so an agent — including a
          // scheduled swarm looping over rows — could consume the whole global
          // budget while every interactive user waited.
          const result = await executeWarehouseQuery(conn.config, sqlText, WAREHOUSE_TOOL_ROW_CAP, {
            userId: c.userId,
            log: { via: "agent", connection: conn },
          });
          // The UI path records every warehouse query. This one did not, which
          // left the automated queries — the ones nobody is watching as they
          // happen — as the only reads with no trail.
          auditEvent({
            userId: c.userId,
            action: "warehouse.query",
            resourceType: "warehouse",
            resourceName: conn.name,
            decisionId: c.decisionId,
            detail: {
              provider: conn.provider,
              via: "agent_tool",
              agent_id: c.agentId ?? null,
              row_count: result.row_count,
              truncated: result.truncated,
              // Recorded so the read can be REPLAYED: the query text, and a
              // fingerprint of what it returned. Re-running a query later only
              // proves the query runs; comparing today's result against the
              // digest taken at the time is what shows whether the answer's
              // data was what the record says it was.
              sql: sqlText.slice(0, 4000),
              result_digest: resultDigest(
                result.columns.map((col) => col.name),
                result.rows,
              ),
              // The cap the digest was taken under. A replay that re-ran with a
              // different cap would report a mismatch caused by truncation
              // rather than by the data.
              row_cap: WAREHOUSE_TOOL_ROW_CAP,
            },
          });
          const LLM_ROW_CAP = 50;
          return JSON.stringify({
            connection: conn.name,
            columns: result.columns.map((col) => col.name),
            rows: result.rows.slice(0, LLM_ROW_CAP),
            row_count: result.row_count,
            truncated: result.truncated || result.row_count > LLM_ROW_CAP,
          });
        } catch (e) {
          return JSON.stringify({ error: e instanceof Error ? e.message : "Query failed" });
        }
      });
      enabled.sql = true;
    }
  }

  const inactive = inactiveTools(
    allow ?? undefined,
    tools.map((t) => t.function.name),
  );
  return {
    tools,
    handlers,
    enabled,
    inactive,
    guidance: [buildRoutingGuidance(enabled, tools), inactiveToolsNote(inactive)]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/**
 * WHEN-to-use rules for the enabled sources. Kept short (a few lines) so it
 * steers routing without crowding out the agent's own system prompt.
 */
/** An integer operator setting, or the fallback when unset or unparsable. */
function intFrom(raw: string | undefined, fallback: number): number {
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function buildRoutingGuidance(enabled: ResolvedTools["enabled"], tools: ToolDef[]): string {
  const routing = buildSourceRouting(enabled, tools);
  const asking = tools.some((t) => t.function.name === ASK_USER_TOOL) ? ASK_USER_RULE : "";
  return [routing, asking].filter(Boolean).join("\n\n");
}

function buildSourceRouting(enabled: ResolvedTools["enabled"], tools: ToolDef[]): string {
  const has = (name: string) => tools.some((t) => t.function.name === name);
  const lines: string[] = [];
  if (enabled.sql) {
    lines.push(
      "- sql_query reads ONLY the user's own data tables listed in its description. " +
        "If the question needs information that is NOT in those tables (external products, " +
        "vendor pricing, market data, anything from the internet), do NOT write SQL against " +
        "imagined tables — use web_search instead, or say the data isn't connected.",
    );
  }
  if (enabled.web) {
    lines.push(
      "- web_search is for external, current, or public information (news, prices, product specs, " +
        "companies, docs). Prefer it whenever the answer isn't in the user's own tables/documents." +
        (enabled.web_browse
          ? " Follow up with web_browse to read the full text of the best result."
          : ""),
    );
  }
  if (enabled.kb) {
    lines.push(
      "- kb_search is for the user's uploaded documents (policies, reports, manuals). Use it for " +
        "questions about their own material — not for general or current-events questions.",
    );
  }
  if (has("metric_query")) {
    lines.push(
      "- metric_query answers governed business-metric questions from the semantic catalog — prefer " +
        "it over raw SQL when a listed metric matches.",
    );
  }
  if (has("ontology_query")) {
    lines.push(
      "- ontology_query answers questions about business objects (customers, orders…), what links " +
        "them and their certified metrics, and requests changes through approved actions — prefer it " +
        "over raw SQL for anything its catalog names, and quote its trust notes when it reports any.",
    );
  }
  if (has("ml_predict")) {
    lines.push(
      "- ml_predict scores rows with a trained model from the registry; call ml_list_models first " +
        "for each model's feature columns and accepted categories, and pass real values, never guessed ones.",
    );
  }
  if (has("ml_propose_model")) {
    lines.push(
      "- ml_propose_model proposes training a model on a lakehouse table; it trains nothing until the user approves it in their approvals inbox, so say it waits for their yes, never that it is training.",
    );
  }
  if (has("data_health")) {
    lines.push(
      "- data_health reports the tables' monitors and open incidents; call it before saying a table is fresh, complete or trustworthy, and say when a table has no monitor.",
    );
  }
  if (has("list_warehouse_tables")) {
    lines.push(
      "- warehouse_query is for the connected external databases/warehouses — call " +
        "list_warehouse_tables first to see real table names; never guess them.",
    );
  }
  if (lines.length === 0) return "";
  return (
    "TOOL ROUTING — choose the source that actually holds the answer:\n" +
    lines.join("\n") +
    "\n- Combine sources when a task needs it (e.g. web research for figures, then calculator for " +
    "totals). If no tool fits, answer from general knowledge and say which data source would help."
  );
}
