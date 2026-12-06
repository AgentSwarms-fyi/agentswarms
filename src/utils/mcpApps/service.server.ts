// Lifecycle for published MCP servers: cold start, deploy, stop, logs.
//
// A running MCP server is a `notebook_runtime_sessions` row of kind 'service',
// so it inherits the existing sandbox hardening, reconcile loop and reaper
// rather than growing a second copy of all of it. What lives here is only what
// is genuinely different: scale-to-zero cold starts, the start lease, and the
// deploy handshake that records what tools the server actually exposes.
import { recentlyServing, sawServing, touchDue } from "./warmPath";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  canUseRuntime,
  countLiveServices,
  countLiveServicesTotal,
  getRuntimeSettings,
  mcpServiceCaps,
} from "@/utils/notebookRuntime/config.server";
import {
  LIVE,
  refreshSession,
  startSession,
  stopSession,
  type SessionRow,
} from "@/utils/notebookRuntime/service.server";
import { getOrchestrator, MCP_SERVICE_PATH } from "@/utils/notebookRuntime/orchestrator";
import { sandboxAuthHeaders } from "@/utils/notebookRuntime/sandboxAuth.server";
import {
  MCP_PROTOCOL_VERSION,
  readRpcBody,
  rpcFailure,
  isLegacyFingerprint,
  toolsFingerprint,
  toolsFromListResult,
  type McpTool,
} from "./protocol";
import { MCP_COLD_START_MS } from "./budgets";

export type McpAppRow = Database["public"]["Tables"]["mcp_apps"]["Row"];

/**
 * How long we will wait for a sandbox to come up before giving the caller a 503.
 *
 * Measured, not guessed: on an idle developer machine with the image already
 * pulled, the container appears about 3s after the request and the session
 * reports ready at 23s. The previous 45s budget left barely one healthy start
 * of headroom, and anything that ate it — a busy host, a cold image layer, or
 * the `pip install` of the app's declared packages, which happens INSIDE this
 * window — pushed a working server over the line. The old failure path then
 * destroyed the container it had given up on, so the next attempt paid the
 * full cold start again instead of finding it seconds from ready.
 *
 * Shared, because every CLIENT of this endpoint has to wait at least this long
 * for a first answer (R100): see mcpApps/budgets.ts.
 */
const COLD_START_MS = MCP_COLD_START_MS;
const POLL_MS = 750;

/** How long each handshake request may take, headers and answer together. */
const HANDSHAKE_STEP_MS = 15_000;

/**
 * Staleness window on the start lease.
 *
 * The lease is the app row's own `status = 'deploying'`, so a process that dies
 * mid-start would wedge the app forever without a TTL. Must stay comfortably
 * longer than COLD_START_MS: if it expired first, a second caller could steal
 * the lease from a start that was still legitimately running and race it into
 * a duplicate container. Kept at twice the budget so the two move together.
 */
const LEASE_TTL_MS = COLD_START_MS * 2;

export type EnsureResult =
  | { ok: true; endpoint: string; session: SessionRow }
  | { ok: false; status: number; error: string; message: string };

function fail(status: number, error: string, message: string): EnsureResult {
  return { ok: false, status, error, message };
}

/** The newest live sandbox for this app, if any. */
async function liveSession(appId: string): Promise<SessionRow | null> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("*")
    .eq("mcp_app_id", appId)
    .eq("kind", "service")
    .in("status", [...LIVE])
    .order("created_at", { ascending: false })
    .limit(1);
  return data?.[0] ?? null;
}

/**
 * Claim the right to start this app's sandbox.
 *
 * A single conditional UPDATE on the app row: concurrent updates to one row
 * serialize in Postgres, so exactly one replica sees a matching row and the
 * rest see zero. Without this, two app instances taking a simultaneous first
 * request would each cold-start a container and one would be orphaned.
 */
async function acquireStartLease(appId: string): Promise<boolean> {
  const staleCutoff = new Date(Date.now() - LEASE_TTL_MS).toISOString();
  const { data } = await supabaseAdmin
    .from("mcp_apps")
    .update({ status: "deploying", deploy_error: null })
    .eq("id", appId)
    .or(`status.neq.deploying,updated_at.lt.${staleCutoff}`)
    .select("id");
  return Array.isArray(data) && data.length > 0;
}

/** What a deploy answers when the app was stopped while it started (R320). */
export const STOPPED_WHILE_DEPLOYING =
  "The MCP server was stopped while it was starting, so it is not running. Deploy it again to start it.";

/**
 * Write the status MCP Builder shows. With `heldTo`, only over that status,
 * and the answer says whether it landed.
 */
async function setAppStatus(
  appId: string,
  status: McpAppRow["status"],
  deployError?: string | null,
  heldTo?: McpAppRow["status"],
): Promise<boolean> {
  // FOUND FROM THE SURVEY (R89). This column is what MCP Builder shows, and
  // every path that ends a start writes it here. Dropped, the two failures
  // are opposite and both bad: a server that DIED left the app on "ready",
  // so the page said Running over nothing; a server that came up left it on
  // the previous status, so the page said Error over a server answering
  // requests.
  let q = supabaseAdmin
    .from("mcp_apps")
    .update({ status, deploy_error: deployError ?? null })
    .eq("id", appId);
  if (heldTo) q = q.eq("status", heldTo);
  const { data, error } = await q.select("id");
  if (error) {
    console.warn(
      `[mcp] app ${appId} is ${status} but its record could not be marked so: ${error.message}; MCP Builder will show what it showed before`,
    );
    return false;
  }
  return (data ?? []).length > 0;
}

/**
 * Outcome of waiting on a sandbox.
 *
 * These used to be one bare `null`, which is why an MCP server that crashed two
 * seconds in was reported to its owner as "did not start in time". A container
 * that died and a container that is merely slow need opposite fixes — read the
 * traceback, or wait longer — so the caller has to be able to tell them apart.
 */
type WaitOutcome =
  | { ready: true; row: SessionRow }
  /** The sandbox reached a terminal state on its own. `row` carries its error. */
  | { ready: false; why: "died"; row: SessionRow }
  /** Still coming up when the clock ran out. Nothing is known to be wrong. */
  | { ready: false; why: "deadline"; row: SessionRow };

/** Poll a session until it is serving, it dies, or we run out of patience. */
async function waitReady(session: SessionRow, deadline: number): Promise<WaitOutcome> {
  let row = session;
  while (Date.now() < deadline) {
    row = await refreshSession(row);
    if (row.status === "ready" && row.endpoint) return { ready: true, row };
    if (["stopped", "error", "succeeded"].includes(row.status))
      return { ready: false, why: "died", row };
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return { ready: false, why: "deadline", row };
}

/**
 * Return a live endpoint for this app, cold-starting the sandbox if needed.
 *
 * Scale-to-zero means the first call after an idle period pays the start cost.
 * A later call reads the settings, the owner's grant and the live session at
 * once, and takes a sandbox this process saw serving moments ago as serving
 * (R367, see warmPath.ts).
 */
export async function ensureRunning(app: McpAppRow): Promise<EnsureResult> {
  // Three round trips at once, not one after another (R367).
  const [settings, permitted, existing] = await Promise.all([
    getRuntimeSettings(),
    canUseRuntime(app.user_id),
    liveSession(app.id),
  ]);
  if (!settings.enabled) {
    return fail(
      503,
      "runtime_disabled",
      "The server runtime is not enabled on this instance, so MCP servers cannot run.",
    );
  }
  // Re-checked on every request, not only at deploy time: revoking an owner's
  // runtime grant has to actually stop their published servers, and this is
  // the one place every path (edge request, test console, deploy) funnels
  // through.
  if (!permitted) {
    return fail(
      403,
      "not_permitted",
      "The owner of this MCP server no longer has access to the server runtime.",
    );
  }

  // Seen serving moments ago: no re-probe, and its activity written only as
  // often as the idle reaper could need it.
  if (existing?.status === "ready" && existing.endpoint && recentlyServing(existing.id)) {
    if (touchDue(existing.last_active_at)) await touch(existing.id);
    return { ok: true, endpoint: existing.endpoint, session: existing };
  }

  const deadline = Date.now() + COLD_START_MS;

  if (existing) {
    const outcome = await waitReady(existing, deadline);
    if (outcome.ready && outcome.row.endpoint) {
      sawServing(outcome.row.id);
      await touch(outcome.row.id);
      return { ok: true, endpoint: outcome.row.endpoint, session: outcome.row };
    }
    // It died while we watched. Fall through and start a fresh one rather than
    // reporting a failure the next request would have fixed anyway.
  }

  if (!(await acquireStartLease(app.id))) {
    // Another replica is starting it. Wait for its session to appear rather
    // than racing it into a second container.
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const s = await liveSession(app.id);
      if (!s) continue;
      const outcome = await waitReady(s, deadline);
      if (outcome.ready && outcome.row.endpoint) {
        sawServing(outcome.row.id);
        await touch(outcome.row.id);
        return { ok: true, endpoint: outcome.row.endpoint, session: outcome.row };
      }
      break;
    }
    return fail(503, "starting", "The MCP server is still starting — retry in a few seconds.");
  }

  try {
    const caps = mcpServiceCaps();
    if ((await countLiveServices(app.user_id)) >= caps.perUser) {
      await setAppStatus(app.id, "error", `Per-user limit of ${caps.perUser} running MCP servers`);
      return fail(
        429,
        "user_limit",
        `You already have ${caps.perUser} MCP servers running (the per-user limit). Stop one and try again.`,
      );
    }
    if ((await countLiveServicesTotal()) >= caps.total) {
      await setAppStatus(app.id, "error", "Instance is at MCP server capacity");
      return fail(
        503,
        "at_capacity",
        "This instance is at MCP server capacity — try again shortly.",
      );
    }

    const { session } = await startSession({
      userId: app.user_id,
      mcpAppId: app.id,
      kind: "service",
      restartOnFailure: app.keep_warm,
    });

    const outcome = await waitReady(session, deadline);
    if (!outcome.ready) {
      // Read the logs BEFORE tearing the container down. They used to be
      // fetched here, scanned for one line, and dropped — and then the
      // container that held them was destroyed, so the Logs tab was empty
      // forever after while the message told the owner to go read it.
      const logs = await logsOf(app.id).catch(() => "");
      if (logs) await persistLogs(session.id, logs);
      await stopSession(session).catch(() => {});

      const detail = firstError(logs);
      const sessionError = outcome.row.error?.trim();

      if (outcome.why === "died") {
        const reason =
          detail ||
          sessionError ||
          (logs
            ? "the process exited without an error message"
            : "the process exited before writing any output");
        // FOUND IN R320: held to the deploy, so a Stop meanwhile stays "stopped".
        if (!(await setAppStatus(app.id, "error", reason.slice(0, 300), "deploying"))) {
          return fail(409, "stopped", STOPPED_WHILE_DEPLOYING);
        }
        return fail(503, "start_failed", `The MCP server started and then stopped: ${reason}`);
      }

      // Deadline. We know only that it had not finished starting — asserting a
      // crash here, or pointing at logs that may be empty, would be naming a
      // cause we cannot support. A healthy cold start on an idle machine takes
      // roughly half this budget, so the honest reading is usually "slow", not
      // "broken", and the owner's next move is to try again.
      const waited = Math.round(COLD_START_MS / 1000);
      const reason = detail
        ? `Still starting after ${waited}s. Last error in its log: ${detail}`
        : `Still starting after ${waited}s, with no error in its output.`;
      if (!(await setAppStatus(app.id, "error", reason.slice(0, 300), "deploying"))) {
        return fail(409, "stopped", STOPPED_WHILE_DEPLOYING);
      }
      return fail(
        503,
        "start_timeout",
        detail
          ? `The MCP server did not finish starting within ${waited}s. Its log ends with: ${detail}`
          : `The MCP server did not finish starting within ${waited}s. It logged no error, so it was most likely just slow — deploy again, and check Logs on the Deploy tab if it keeps happening.`,
      );
    }

    // FOUND IN R320. "Ready" was written over whatever the app held, so a
    // Stop that landed after the server answered and before this write was
    // undone: MCP Builder read Running over a server the Stop had removed.
    // Held to the deploy; one that lost to a Stop stops what it started.
    if (!(await setAppStatus(app.id, "ready", null, "deploying"))) {
      await stopSession(outcome.row).catch(() => {});
      return fail(409, "stopped", STOPPED_WHILE_DEPLOYING);
    }
    sawServing(outcome.row.id);
    return { ok: true, endpoint: outcome.row.endpoint!, session: outcome.row };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!(await setAppStatus(app.id, "error", message, "deploying"))) {
      return fail(409, "stopped", STOPPED_WHILE_DEPLOYING);
    }
    return fail(503, "start_failed", message);
  }
}

/**
 * Mark the sandbox as still wanted.
 *
 * Idle reaping reads `last_active_at`, so without this a busy MCP server would
 * be torn down mid-traffic simply because nothing had refreshed its row.
 */
async function touch(sessionId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", sessionId);
  if (error) {
    // The idle reaper reads what was recorded (R89, R80's shape): a server
    // answering requests can be taken for one nobody is using.
    console.warn(
      `[mcp] session ${sessionId}: use could not be recorded: ${error.message}; the idle reaper reads what was recorded`,
    );
  }
}

/**
 * Endpoint of an ALREADY-running sandbox, or null.
 *
 * Unlike ensureRunning() this never starts anything — for work that is only
 * worth doing if the server happens to be up (session teardown), cold-starting
 * a container to tell it about a session it has already forgotten is pure cost.
 */
export async function runningEndpoint(
  appId: string,
): Promise<{ endpoint: string; sessionId: string } | null> {
  const session = await liveSession(appId);
  if (!session || session.status !== "ready" || !session.endpoint) return null;
  // The session id too: every request to the sandbox carries its port token,
  // which is derived from it (R466).
  return { endpoint: session.endpoint, sessionId: session.id };
}

/** Stop whatever sandbox this app is running (no-op when already stopped). */
export async function stopApp(appId: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("*")
    .eq("mcp_app_id", appId)
    .in("status", [...LIVE]);
  for (const row of data ?? []) await stopSession(row).catch(() => {});
  await setAppStatus(appId, "stopped");
}

/** Container stdout/stderr for the owner's Logs tab. */
export async function logsOf(appId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("container_ref, logs")
    .eq("mcp_app_id", appId)
    .order("created_at", { ascending: false })
    .limit(1);
  const row = data?.[0];
  if (!row) return "";
  if (row.container_ref) {
    try {
      const orch = await getOrchestrator(await getRuntimeSettings());
      const live = await orch.logs(row.container_ref);
      if (live) return live;
    } catch {
      /* container already gone — fall back to whatever was captured at teardown */
    }
  }
  return row.logs ?? "";
}

/**
 * Write a container's output onto its session row before the container dies.
 *
 * `logsOf` prefers the live container and falls back to this column. Nothing
 * used to write the column on the failed-start path, so the fallback was always
 * "" — the owner was told to check logs that had already been destroyed along
 * with the container, which is the least useful moment to lose them.
 */
async function persistLogs(sessionId: string, logs: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .update({ logs: logs.slice(-20_000) })
    .eq("id", sessionId);
  if (error) {
    // These are the logs the start-timeout message tells the owner to read,
    // saved because the container is about to be destroyed (R89).
    console.warn(
      `[mcp] session ${sessionId}: its last logs could not be saved: ${error.message}; the Logs tab will be empty for this attempt`,
    );
  }
}

/** First Python error line in a log blob, for a one-line status message. */
function firstError(logs: string): string {
  const line = logs
    .split("\n")
    .reverse()
    .find((l) => /Error|Exception|Traceback/i.test(l));
  return line?.trim().slice(0, 300) ?? "";
}

// ── MCP handshake against our own sandbox ───────────────────────────────────

/**
 * initialize → notifications/initialized → tools/list.
 *
 * No SSRF guard: unlike /mcp's user-supplied endpoints, this URL comes from the
 * orchestrator's view of a container we started ourselves and is never
 * influenced by request input.
 */
export async function handshake(
  endpoint: string,
  sessionId: string,
): Promise<{ ok: true; tools: McpTool[] } | { ok: false; message: string }> {
  const url = `${endpoint}${MCP_SERVICE_PATH}`;
  const headers: Record<string, string> = {
    // The sandbox's port token (R466): without it the server answers 401.
    ...(await sandboxAuthHeaders(sessionId)),
    "Content-Type": "application/json",
    // The Streamable HTTP spec requires clients to accept BOTH.
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
  };

  const post = async (body: unknown, sessionId?: string | null) =>
    fetch(url, {
      method: "POST",
      headers: sessionId ? { ...headers, "Mcp-Session-Id": sessionId } : headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(HANDSHAKE_STEP_MS),
    });

  // Which request a failure belongs to. A bare "The operation was aborted due
  // to timeout" names neither the request nor the wait.
  let step = "initialize";
  try {
    const init = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "agentswarms-mcp-builder", version: "1.0.0" },
      },
    });
    if (!init.ok) return { ok: false, message: `initialize → HTTP ${init.status}` };
    const sessionId = init.headers.get("Mcp-Session-Id");
    // Read to the answer, not to the end of the stream: a server may keep it
    // open (R98). Waiting for the close here spent the whole step timer on
    // every deploy and then carried on as if nothing had happened.
    await readRpcBody(init).catch(() => null);

    await post(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      sessionId,
    ).catch(() => null);

    step = "tools/list";
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, sessionId);
    if (!list.ok) return { ok: false, message: `tools/list → HTTP ${list.status}` };
    const parsed = (await readRpcBody(list)).message;
    if (parsed?.error?.message)
      return { ok: false, message: `tools/list → ${parsed.error.message}` };
    // "I could not read the answer" is not "the answer was empty". Falling
    // through here recorded an unreadable response as a successful deploy
    // exposing zero tools, and wrote the empty-list hash to tools_hash — so the
    // next deploy that DID parse would look like the tools had changed. The
    // CRLF parser bug made that the outcome for every conformant server.
    if (!parsed) {
      return { ok: false, message: "tools/list → could not read the server's response" };
    }
    if (!Array.isArray(parsed?.result?.tools)) {
      return { ok: false, message: "tools/list → response carried no tools array" };
    }
    return { ok: true, tools: toolsFromListResult(parsed) };
  } catch (e) {
    return { ok: false, message: rpcFailure(step, e, HANDSHAKE_STEP_MS) };
  }
}

export type DeployResult =
  | { ok: true; tools: McpTool[]; toolsChanged: boolean }
  | { ok: false; error: string; logs: string };

/**
 * Restart an app on its current source and record what it exposes.
 *
 * Always tears the old sandbox down first: the source is baked into the process
 * at import time, so a running container would keep serving the previous code
 * and "Deploy" would appear to do nothing.
 */
export async function deploy(app: McpAppRow): Promise<DeployResult> {
  await stopApp(app.id);

  const started = await ensureRunning(app);
  if (!started.ok) {
    return { ok: false, error: started.message, logs: await logsOf(app.id).catch(() => "") };
  }

  const shook = await handshake(started.endpoint, started.session.id);
  if (!shook.ok) {
    // FOUND FROM THE UI (R366). The server came up but did not answer as an
    // MCP server, and its sandbox was left running under an app marked Error:
    // still holding its CPU and memory until the idle reaper came for it, and
    // listed nowhere an owner could see. Nothing can use it. As a failed start
    // does: its logs first, kept on the session row for the Logs tab, then
    // the sandbox.
    const logs = await logsOf(app.id).catch(() => "");
    if (logs) await persistLogs(started.session.id, logs);
    await stopSession(started.session).catch(() => {});
    await setAppStatus(app.id, "error", shook.message);
    return { ok: false, error: shook.message, logs };
  }

  const hash = toolsFingerprint(shook.tools);
  // Only a *change* counts — a first deploy has nothing to have drifted from,
  // so it must not open with a scary re-approval banner.
  //
  // A hash written by an older algorithm is not a change either: it cannot be
  // compared with a new one, and flagging every existing app at once would
  // train owners to click through the diff, which is the habit a real rug pull
  // relies on. It is upgraded in place instead. The one-deploy cost is that a
  // tool change made in the SAME deploy as the upgrade is not flagged.
  const toolsChanged =
    Boolean(app.tools_hash) && !isLegacyFingerprint(app.tools_hash) && app.tools_hash !== hash;
  const now = new Date().toISOString();

  // FOUND FROM THE SURVEY (R89). The server is up and its tools are known;
  // this is the only place they are written down. Dropped, the deploy
  // answered ok with the new tools while the app kept the PREVIOUS tool list
  // — the one agents call — and its status, so a deploy that changed what
  // the server exposes left every caller on the old contract.
  const { error: recordErr } = await supabaseAdmin
    .from("mcp_apps")
    .update({
      tools: shook.tools as unknown as Database["public"]["Tables"]["mcp_apps"]["Update"]["tools"],
      tools_hash: hash,
      status: "ready",
      deploy_error: null,
      last_deployed_at: now,
      ...(toolsChanged ? { tools_changed_at: now } : {}),
      // A first deploy is implicitly approved by the act of deploying it.
      ...(app.tools_hash ? {} : { tools_approved_at: now }),
    })
    .eq("id", app.id);
  if (recordErr) {
    const why = `The server is running, but its tools could not be recorded: ${recordErr.message}. Agents keep calling the previous tool list until they are — deploy again.`;
    console.warn(`[mcp] app ${app.id}: ${why}`);
    return { ok: false, error: why, logs: await logsOf(app.id).catch(() => "") };
  }

  await snapshotVersion(app, shook.tools);

  return { ok: true, tools: shook.tools, toolsChanged };
}

/** Append an immutable version row for this deploy. */
async function snapshotVersion(app: McpAppRow, tools: McpTool[]): Promise<void> {
  const { data: last } = await supabaseAdmin
    .from("mcp_app_versions")
    .select("version")
    .eq("app_id", app.id)
    .order("version", { ascending: false })
    .limit(1);
  const next = (last?.[0]?.version ?? 0) + 1;
  const { error } = await supabaseAdmin.from("mcp_app_versions").insert({
    app_id: app.id,
    user_id: app.user_id,
    version: next,
    source_code: app.source_code,
    requirements: app.requirements,
    tools: tools as unknown as Database["public"]["Tables"]["mcp_app_versions"]["Insert"]["tools"],
  });
  if (error) {
    // The version history is what a rollback reads; a deploy missing from it
    // cannot be gone back to (R89). The deploy itself stands.
    console.warn(
      `[mcp] app ${app.id}: v${next} could not be added to the version history: ${error.message}; this deploy cannot be rolled back to`,
    );
  }
}
