// When an MCP endpoint session is over (R666).
//
// An external client's `initialize` on /api/mcp/s/<slug> creates a row in
// mcp_app_sessions mapping our session id to the one the server's container
// issued. Nothing ever removed those rows but a client's own DELETE, and few
// clients send one, so the table only grew; and a session was honoured however
// old it was, although the upstream half of it lives in the memory of one
// container and is gone once that container stops.
//
// A session is over when either is true:
//  - it has gone unused for MCP_SESSION_IDLE_MS, the longest Idle timeout the
//    Builder allows (1,440 minutes). A server that is not kept warm stops
//    sooner than that anyway; a kept-warm one never stops, and this is what
//    keeps its abandoned sessions from being kept for ever.
//  - the container it was opened on is no longer the one running the server
//    (it stopped, or was replaced after a crash or an idle stop): the server
//    has forgotten the session, whatever our row says.
// Either way the client is told 404 with -32001, which the MCP specification
// says means: start a new session with initialize.

/** The longest an endpoint session may go unused: the Builder's longest Idle timeout. */
export const MCP_SESSION_IDLE_MS = 1440 * 60_000;

/** The last_seen_at before which a session is over. */
export function mcpSessionIdleCutoff(now: number = Date.now()): string {
  return new Date(now - MCP_SESSION_IDLE_MS).toISOString();
}

/**
 * Whether a session last used at `lastSeenAt` is over by idleness. A time that
 * cannot be read counts as over: honouring a session nobody can date is how the
 * table came to keep everything.
 */
export function mcpSessionIdle(lastSeenAt: string | null | undefined, now: number = Date.now()) {
  const t = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  return !Number.isFinite(t) || now - t > MCP_SESSION_IDLE_MS;
}

/**
 * Whether a session opened on container `openedOn` is still served by the
 * container now running the server. A session whose container row is gone
 * (null) is not.
 */
export function mcpSessionOnRunningContainer(
  openedOn: string | null | undefined,
  runningSessionId: string,
): boolean {
  return Boolean(openedOn) && openedOn === runningSessionId;
}
