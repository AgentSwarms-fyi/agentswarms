// Probe an MCP server by performing the proper MCP Streamable HTTP handshake:
//   1) POST `initialize`         → capture `Mcp-Session-Id` (if any)
//   2) POST `notifications/initialized`
//   3) POST `tools/list`         → count tools
// Many spec-compliant MCP servers reject `tools/list` if you skip initialize,
// which is why the previous "one-shot" probe always returned 0 tools.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
// This file used to hand-write its own copy of the SSE parser, because
// protocol.ts pulls in node:crypto and this module is bundled into a client
// route. The copy carried the same CRLF bug, found only once it was measured
// against a real server. The shared implementation has no imports of its own
// precisely so this file can share it.
import { MCP_CONNECT_BUDGET_MS, MCP_PROBE_STEP_MS } from "@/utils/mcpApps/budgets";
import {
  readRpcBody,
  rpcFailure,
  rpcHttpFailure,
  toolsFromListResult,
  type McpTool,
} from "@/utils/mcpApps/sse";
import { mcpCallUrl } from "./callUrl";

type ProbeTool = McpTool;
type ProbeResult = {
  ok: boolean;
  toolsCount: number;
  tools: ProbeTool[];
  status: string;
  message?: string;
};

const PROTOCOL_VERSION = "2025-06-18";
/** The best-effort `notifications/initialized`, whose answer is not read. */
const MCP_NOTIFY_TIMEOUT_MS = 12_000;

// The MCP endpoint is user-supplied and fetched from inside the server's
// network, so it goes through the SSRF guard (with a bounded timeout). The guard
// refuses cloud-metadata / link-local targets; ordinary private/in-cluster MCP
// addresses are allowed by default. Dynamically imported because this module is
// bundled into the client route.
async function guardedFetch(
  url: string,
  init: RequestInit,
  timeoutMs = MCP_NOTIFY_TIMEOUT_MS,
): Promise<Response> {
  const { safeFetch } = await import("@/utils/ssrfGuard.server");
  // R674: every answer here is read whole or to its JSON-RPC reply.
  return safeFetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
    maxBodyBytes: 16 * 1024 * 1024,
  });
}

export const probeMcpServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }): Promise<ProbeResult> => {
    const { supabase } = context;
    const { data: row, error } = await supabase
      .from("mcp_servers")
      .select("id, user_id, endpoint, auth_type, auth_token, auth_token_enc, tools_count")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !row) {
      return { ok: false, toolsCount: 0, tools: [], status: "error", message: "Server not found" };
    }

    const endpoint = String(row.endpoint || "");
    // The same rule agents call by (R665), so the probe never passes an
    // address an agent then refuses.
    const probeUrl = mcpCallUrl(endpoint);

    if (!probeUrl) {
      // stdio:// (and other non-HTTP transports) run a local process and are
      // not reachable from the server, so we can't connect to them here.
      // Mark it honestly rather than showing a green "connected" for something
      // no agent can actually call.
      await supabase
        .from("mcp_servers")
        .update({ status: "error", last_ping: new Date().toISOString() })
        .eq("id", row.id);
      return {
        ok: false,
        toolsCount: row.tools_count ?? 0,
        tools: [],
        status: "error",
        message:
          "Only HTTP(S)/SSE MCP endpoints can be reached from the server. stdio servers run locally and aren't callable here.",
      };
    }

    const baseHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      // MCP Streamable HTTP spec requires the client to accept BOTH.
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL_VERSION,
    };
    if (row.auth_type === "token") {
      const { mcpBearerToken } = await import("./auth.server");
      let token: string | null;
      try {
        token = await mcpBearerToken(row);
      } catch (e) {
        // A token that names a secret which cannot be used here: say so,
        // rather than connect without it and report the server's 401.
        await supabase
          .from("mcp_servers")
          .update({ status: "error", last_ping: new Date().toISOString() })
          .eq("id", row.id);
        return {
          ok: false,
          toolsCount: row.tools_count ?? 0,
          tools: [],
          status: "error",
          message: (e as Error).message,
        };
      }
      if (token) baseHeaders.Authorization = `Bearer ${token}`;
    }

    const post = async (body: unknown, sessionId?: string | null, timeoutMs?: number) => {
      const headers = { ...baseHeaders };
      if (sessionId) headers["Mcp-Session-Id"] = sessionId;
      return guardedFetch(
        probeUrl,
        {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        },
        timeoutMs,
      );
    };

    // The session this probe opens, ended in `finally` (R360).
    let sessionId: string | null = null;
    // R667: which request a failure belongs to, and how long it had, so the
    // message can say so ("tools/list → no answer within 65s").
    let step: "initialize" | "tools/list" = "initialize";
    let stepBudget = MCP_CONNECT_BUDGET_MS;
    try {
      // 1) initialize
      // initialize is what finds a scaled-to-zero server asleep, so it gets a
      // cold start's worth of patience (R100). At 12 s it gave up on a healthy
      // Builder server mid-start and wrote it down as Error.
      const initRes = await post(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "agentswarms-probe", version: "1.0.0" },
          },
        },
        null,
        MCP_CONNECT_BUDGET_MS,
      );

      if (!initRes.ok) {
        // The reason, when the body gives one in JSON (R667): this instance's
        // endpoint says why it answered 503.
        // Up to the answer, never to the end of a stream (R98).
        const refusal = (await readRpcBody(initRes, 16_384).catch(() => null))?.text ?? "";
        await supabase
          .from("mcp_servers")
          .update({ status: "error", last_ping: new Date().toISOString() })
          .eq("id", row.id);
        return {
          ok: false,
          toolsCount: row.tools_count ?? 0,
          tools: [],
          status: "error",
          message: rpcHttpFailure("initialize", initRes.status, refusal),
        };
      }

      sessionId = initRes.headers.get("Mcp-Session-Id");
      // Drain the initialize response (some servers require it), up to the
      // answer only: a server may keep the stream open after replying (R98).
      await readRpcBody(initRes).catch(() => null);

      // 2) notifications/initialized — best-effort, ignore response.
      await post(
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        sessionId,
      ).catch(() => null);

      // 3) tools/list, with the endpoint's patience (R667): a server that has
      // just started can take longer than 12 s over its first list.
      step = "tools/list";
      stepBudget = MCP_PROBE_STEP_MS;
      const listRes = await post(
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        sessionId,
        MCP_PROBE_STEP_MS,
      );

      let toolsCount = 0;
      let tools: ProbeTool[] = [];
      let listMsg: string | undefined;
      // R665: an answer that is not a tool list is a failed probe. A JSON-RPC
      // error under HTTP 200 used to mark the server connected with 0 tools
      // and show the error text in a green "success" toast.
      let listed = false;
      if (listRes.ok) {
        const parsed = (await readRpcBody(listRes)).message;
        const arr = parsed?.result?.tools;
        if (Array.isArray(arr)) {
          listed = true;
          toolsCount = arr.length;
          tools = toolsFromListResult(parsed);
        } else if (parsed?.error?.message) {
          listMsg = `tools/list → ${parsed.error.message}`;
        } else {
          listMsg = "tools/list → the answer held no tool list";
        }
      } else {
        const refusal = (await readRpcBody(listRes, 16_384).catch(() => null))?.text ?? "";
        listMsg = rpcHttpFailure("tools/list", listRes.status, refusal);
      }

      const status = listed ? "connected" : "error";
      await supabase
        .from("mcp_servers")
        .update({
          status,
          tools_count: toolsCount,
          tools,
          last_ping: new Date().toISOString(),
        })
        .eq("id", row.id);

      return {
        ok: listed,
        toolsCount,
        tools,
        status,
        message: listMsg,
      };
    } catch (err) {
      await supabase
        .from("mcp_servers")
        .update({ status: "error", last_ping: new Date().toISOString() })
        .eq("id", row.id);
      return {
        ok: false,
        toolsCount: row.tools_count ?? 0,
        tools: [],
        status: "error",
        // R667: "The operation was aborted due to timeout" named neither the
        // request nor the wait.
        message: rpcFailure(step, err, stepBudget),
      };
    } finally {
      // End the session it opened (R360). Ending one is a SHOULD in the spec,
      // and a server keeps each session until then: this instance's own MCP
      // endpoint keeps a row per session, so every Test connection or Refresh
      // of a Builder server left one behind. The agents' client already ends
      // its sessions (mcpApps/session.ts); this was the other client.
      if (sessionId) {
        void guardedFetch(probeUrl, {
          method: "DELETE",
          headers: { ...baseHeaders, "Mcp-Session-Id": sessionId },
        })
          .then((r) => r.body?.cancel())
          .catch(() => {});
      }
    }
  });
