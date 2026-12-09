// The mcp-session-reap step of the scheduler pass (R666).
//
// Deletes the MCP endpoint sessions that are over (sessionExpiry.ts). Before
// this nothing deleted them but a client's own DELETE, though the table's
// migration named a reaper and indexed last_seen_at for it.
//
//  1. Unused for MCP_SESSION_IDLE_MS.
//  2. Opened on a container whose row is gone (the foreign key sets it null).
//  3. Opened on a container that stopped within that window. A container that
//     stopped before it is covered by 1: a session is only used, and its
//     last_seen_at moved, while its container runs.
//
// Bounded: 3 looks at REAP_BATCH stopped containers a pass. More than that in
// a day and the rest wait for 1. A failed read deletes nothing on its ground:
// the pass reports it and the next one tries again.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { LIVE } from "@/utils/notebookRuntime/service.server";
import { mcpSessionIdleCutoff } from "./sessionExpiry";

/** Stopped MCP server containers looked at per pass; the pass runs every minute. */
export const REAP_BATCH = 200;

/** Delete the endpoint sessions that are over. Returns how many went. */
export async function reapMcpEndpointSessions(now: number = Date.now()): Promise<number> {
  const cutoff = mcpSessionIdleCutoff(now);

  const idle = await supabaseAdmin
    .from("mcp_app_sessions")
    .delete({ count: "exact" })
    .lt("last_seen_at", cutoff);
  if (idle.error) throw new Error(`idle sessions not deleted: ${idle.error.message}`);

  const orphaned = await supabaseAdmin
    .from("mcp_app_sessions")
    .delete({ count: "exact" })
    .is("runtime_session_id", null);
  if (orphaned.error) throw new Error(`orphaned sessions not deleted: ${orphaned.error.message}`);

  const reaped = (idle.count ?? 0) + (orphaned.count ?? 0);

  const { data: stopped, error: stoppedErr } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id")
    .not("mcp_app_id", "is", null)
    .not("status", "in", `(${LIVE.join(",")})`)
    .gte("stopped_at", cutoff)
    .order("stopped_at", { ascending: false })
    .limit(REAP_BATCH);
  if (stoppedErr) throw new Error(`stopped MCP servers not read: ${stoppedErr.message}`);
  const ids = (stopped ?? []).map((r) => r.id);
  if (ids.length === 0) return reaped;

  const gone = await supabaseAdmin
    .from("mcp_app_sessions")
    .delete({ count: "exact" })
    .in("runtime_session_id", ids);
  if (gone.error) throw new Error(`sessions on stopped servers not deleted: ${gone.error.message}`);
  return reaped + (gone.count ?? 0);
}
