// Server-only cores for the deterministic swarm nodes (HTTP + Tool). Kept in a
// dedicated .server.ts so client-reachable modules (swarmNodes.functions.ts,
// which the browser runtime imports for its RPC stubs) never pull in the
// service-role client or secrets resolver at the top level.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { resolveSecretRefs } from "@/utils/secrets.server";
import { safeFetch } from "@/utils/ssrfGuard.server";
import { readTextPrefix } from "@/utils/http/readTextPrefix";
import type { AgentToolContext } from "@/utils/tools/registry.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";

// RLS-scoped client (publishable key + the caller's JWT), matching the one the
// chat route builds for its tool context.
export function userScopedClient(authToken: string): SupabaseClient<Database> | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${authToken}` } },
    }),
  );
}

// ── HTTP node core ────────────────────────────────────────────────────────
export type HttpNodeParams = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: { key: string; value: string }[];
  body?: string;
  timeout_ms?: number;
};

export async function runHttpNodeCore(
  userId: string,
  p: HttpNodeParams,
): Promise<{ ok: false; error: string } | { ok: true; status: number; body: string }> {
  let url: string;
  const headers: Record<string, string> = {};
  let body: string | undefined;
  try {
    // Whoever builds the node writes the URL, so a secret shared with them
    // fills only a HEADER, and only toward a host its owner allowed (R419,
    // VA-2026-10-25-30). The URL and the body take secrets they own: a shared
    // one there would travel in a path, a query or a payload to wherever they
    // pointed it. A redirect to another origin keeps none of these headers
    // (safeFetch).
    url = await resolveSecretRefs(userId, p.url);
    for (const h of p.headers ?? []) {
      if (!h.key.trim()) continue;
      headers[h.key.trim()] = await resolveSecretRefs(userId, h.value, { sendTo: [url] });
    }
    body = p.body ? await resolveSecretRefs(userId, p.body) : undefined;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Secret resolution failed" };
  }
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: "URL must start with http:// or https://" };
  }
  const controller = AbortSignal.timeout(p.timeout_ms ?? 30_000);
  try {
    // safeFetch always blocks cloud-metadata / link-local targets and
    // re-validates every redirect hop. Private/internal targets are allowed by
    // default; set BLOCK_PRIVATE_NETWORK_FETCH=true to refuse those too.
    const res = await safeFetch(url, {
      method: p.method,
      headers,
      body: p.method === "GET" || p.method === "DELETE" ? undefined : body,
      signal: controller,
    });
    // R674: only what is kept is read; the rest of the body is let go.
    const read = await readTextPrefix(res, 200_000);
    if (!read.complete && read.text.length < 200_000) {
      // Not the cap: the body broke off (the node's timeout, or the line).
      return { ok: false, error: "The response broke off before it ended." };
    }
    return { ok: true, status: res.status, body: read.text };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Request failed" };
  }
}

// ── Tool node core ────────────────────────────────────────────────────────
export const TOOL_NODE_IDS = [
  "sql_query",
  "kb_search",
  "web_search",
  "web_browse",
  "calculator",
  "datetime",
  "weather",
  "mcp_call_tool",
  // "Score with model": the ML scoring the agent tool does, with no model
  // deciding to do it. Headless-safe because runMlPredict re-derives grants
  // from scopeUserId, exactly as the agent-node tool does.
  "ml_predict",
] as const;

// Tools that read user data through RLS — cannot run in a headless run without
// the owner's JWT.
export const RLS_TOOL_IDS = new Set<string>(["sql_query", "kb_search", "kb_graph_search"]);

export type ToolNodeParams = {
  tool_id: (typeof TOOL_NODE_IDS)[number];
  args: Record<string, string>;
  knowledge_base_id?: string | null;
  sql_tables?: string[];
  mcp_servers?: string[];
  web_config?: { provider?: string; api_key?: string };
  // The node's ML model allow-list — ABSENT means every model the owner can
  // use, the same rule the agent tool applies.
  ml_model_names?: string[];
};

export async function runToolNodeCore(
  ctx: AgentToolContext,
  p: ToolNodeParams,
): Promise<{ ok: false; error: string } | { ok: true; result: string }> {
  const a = p.args;
  try {
    const reg = await import("@/utils/tools/registry.server");
    const sql = await import("@/utils/tools/sql.server");
    let result: string;
    switch (p.tool_id) {
      case "sql_query": {
        const allow = p.sql_tables && p.sql_tables.length > 0 ? new Set(p.sql_tables) : null;
        result = await sql.runSqlQuery(ctx, { sql: a.sql ?? "" }, allow);
        break;
      }
      case "kb_search":
        result = await reg.runKbSearch(
          ctx,
          { query: a.query ?? "", top_k: a.top_k ? Number(a.top_k) : undefined },
          p.knowledge_base_id ? [p.knowledge_base_id] : undefined,
        );
        break;
      case "web_search":
        result = await reg.runWebSearch(
          ctx,
          { query: a.query ?? "", limit: a.limit ? Number(a.limit) : undefined },
          p.web_config,
        );
        break;
      case "web_browse":
        result = await reg.runWebBrowse(ctx, { url: a.url ?? "" }, p.web_config);
        break;
      case "calculator":
        result = await reg.runCalculator(ctx, { expression: a.expression ?? "" });
        break;
      case "datetime":
        result = await reg.runDatetime(ctx, { timezone: a.timezone });
        break;
      case "weather":
        result = await reg.runWeather(ctx, {
          location: a.location,
          latitude: a.latitude ? Number(a.latitude) : undefined,
          longitude: a.longitude ? Number(a.longitude) : undefined,
        });
        break;
      case "mcp_call_tool": {
        let args: Record<string, unknown> = {};
        if (a.arguments) {
          try {
            args = JSON.parse(a.arguments);
          } catch {
            return { ok: false, error: "MCP `arguments` must be valid JSON" };
          }
        }
        result = await reg.runMcpCallTool(
          ctx,
          { server_name: a.server_name ?? "", tool_name: a.tool_name ?? "", arguments: args },
          p.mcp_servers,
        );
        break;
      }
      case "ml_predict": {
        // The deterministic scoring node runs the SAME code as the agent tool
        // (runMlPredict) — but with no model in the loop to read an error and
        // try again, an {"error"} written quietly into the flow state would be
        // read downstream as a result. So the node FAILS on one instead.
        const parseList = (label: string, raw: string | undefined) => {
          if (!raw || !raw.trim()) return undefined;
          try {
            const v: unknown = JSON.parse(raw);
            if (!Array.isArray(v)) throw new Error("not an array");
            return v as Record<string, unknown>[];
          } catch {
            throw new Error(`\`${label}\` must be a JSON array of objects`);
          }
        };
        const keys = parseList("keys", a.keys);
        const rows = parseList("rows", a.rows);
        result = await reg.runMlPredict(
          ctx,
          { model: a.model ?? "", ...(keys ? { keys } : {}), ...(rows ? { rows } : {}) },
          p.ml_model_names,
          "swarm_tool_node",
        );
        const scored = JSON.parse(result) as { error?: unknown };
        if (typeof scored.error === "string") return { ok: false, error: scored.error };
        break;
      }
      default:
        return { ok: false, error: `Unsupported tool: ${p.tool_id}` };
    }
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Tool execution failed" };
  }
}
