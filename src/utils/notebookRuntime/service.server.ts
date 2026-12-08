// Orchestration service for notebook runtime sessions: create, poll/reconcile,
// stop, and reap. Keeps the API routes thin and the lifecycle logic in one
// testable place. The DB row is the source of truth, so any app replica can
// reconcile any session (the orchestrators are stateless HTTP clients).
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { getOrchestrator, type KernelKind } from "./orchestrator";
import { getRuntimeSettings } from "./config.server";
import { sandboxToken } from "./sandboxAuth.server";
import { signSessionToken } from "./token.server";
import { appInContainer } from "./docker.server";
import { envInt } from "@/utils/rateLimit.server";

export type SessionRow = Database["public"]["Tables"]["notebook_runtime_sessions"]["Row"];

export const LIVE = ["queued", "starting", "ready", "running", "stopping"] as const;

/**
 * Which long-lived program a `service` session runs.
 *
 * "mcp" serves a user-authored FastMCP server; "score" holds one trained model
 * version in memory and answers predictions over HTTP. Both are services to
 * the orchestrator — no expiry, restart on failure — and differ only in the
 * image entrypoint they land on.
 */
export type ServiceMode = "mcp" | "score";

// Defaults adapt to how the app is deployed, so neither a compose install nor a
// local `npm run dev` needs env wiring. Override any of them for custom setups.
//
// Kernel → app callback URL: inside compose the app is a service on the kernel's
// network; on a dev host it is only reachable through the Docker host gateway.
export function internalAppUrl(): string {
  if (process.env.NOTEBOOK_APP_INTERNAL_URL) return process.env.NOTEBOOK_APP_INTERNAL_URL;
  if (process.env.APP_URL) return process.env.APP_URL;
  const port = process.env.PORT || "8080";
  return appInContainer() ? `http://agentswarms:${port}` : `http://host.docker.internal:${port}`;
}

/**
 * Websocket URL the BROWSER uses to reach the gateway. Empty means "derive from
 * the page's own origin" — that's what makes localhost, a cloud VM's IP, and a
 * custom domain all work without configuration. Set NOTEBOOK_GATEWAY_URL when
 * the gateway sits behind a reverse proxy on a different host/path.
 */
export function gatewayUrl(): string {
  return process.env.NOTEBOOK_GATEWAY_URL || "";
}
function egressProxy(): string {
  return process.env.NOTEBOOK_EGRESS_PROXY || "http://notebook-egress:3128";
}

/** Internal hosts that must bypass the egress proxy (callbacks to the app). */
export function noProxyList(appUrl: string, extraHosts: string[] = []): string {
  let host = "app";
  try {
    host = new URL(appUrl).hostname;
  } catch {
    /* keep default */
  }
  // `extraHosts`: a Spark Connect endpoint. gRPC cannot go through the HTTP
  // egress proxy, so the sandbox must dial it directly.
  return [host, "localhost", "127.0.0.1", ".svc", ".cluster.local", ...extraHosts].join(",");
}

function buildKernelEnv(opts: {
  sessionId: string;
  token: string;
  /** The sandbox's own port token (sandboxAuth.server, R466). */
  portToken: string;
  kind: KernelKind;
  serviceMode?: ServiceMode;
  entrypoint?: string | null;
  inputs?: unknown;
}): Record<string, string> {
  const appUrl = internalAppUrl();
  const env: Record<string, string> = {
    // The image's entrypoint names the programs; the session kind is "service"
    // because that is what it is to the orchestrator. Map here rather than
    // renaming either side. Two programs are long-lived services: an MCP
    // server and a warm model scorer.
    NB_MODE: opts.kind === "service" ? (opts.serviceMode ?? "mcp") : opts.kind,
    NB_SESSION_ID: opts.sessionId,
    // The in-container `agentswarms` helper calls back here for model/KB access.
    AGENTSWARMS_ORIGIN: appUrl,
    AGENTSWARMS_TOKEN: opts.token,
    KG_IP: "0.0.0.0",
    KG_PORT: "8888",
    // Who may use this sandbox's port (R466). Kernel Gateway reads it itself
    // and refuses any request without it (401); the MCP and score runners
    // check the same value. Only the platform can derive it, so a neighbouring
    // sandbox on the same network can no longer open this one's kernel.
    KG_AUTH_TOKEN: opts.portToken,
    // How long the helper's run_swarm waits for an answer (R646): the whole-run
    // budget swarmExecute gives a run (SWARM_RUN_TIMEOUT_MS, the same default),
    // in seconds. It waited 120 s, so a longer run failed the cell while it
    // kept going, and spending, here.
    AGENTSWARMS_SWARM_RUN_TIMEOUT_S: String(
      Math.ceil(envInt("SWARM_RUN_TIMEOUT_MS", 600_000) / 1000),
    ),
  };
  const proxy = egressProxy();
  if (proxy) {
    const noProxy = noProxyList(appUrl);
    Object.assign(env, {
      HTTP_PROXY: proxy,
      HTTPS_PROXY: proxy,
      http_proxy: proxy,
      https_proxy: proxy,
      NO_PROXY: noProxy,
      no_proxy: noProxy,
    });
  }
  if (opts.kind === "batch") {
    env.NB_ENTRYPOINT = opts.entrypoint || "";
    env.NB_INPUTS = JSON.stringify(opts.inputs ?? {});
    env.NB_RESULT_CALLBACK = `${appUrl}/api/notebook/runtime/result`;
  }
  return env;
}

export async function getSession(userId: string, sessionId: string): Promise<SessionRow | null> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

/** Create a session row + launch the kernel. Caller must have checked
 * enablement, permission, and concurrency caps. */
export async function startSession(opts: {
  userId: string;
  notebookId?: string | null;
  mcpAppId?: string | null;
  /** Batch only: this session executes an ETL run (source route serves its bundle). */
  etlRunId?: string | null;
  kind: KernelKind;
  /** Services only: which program runs. Defaults to the MCP server. */
  serviceMode?: ServiceMode;
  entrypoint?: string | null;
  inputs?: unknown;
  /** Services only: restart the sandbox if the user's process dies. */
  restartOnFailure?: boolean;
  /**
   * Override the default memory ceiling (MB), for a batch job or a service.
   *
   * A warm scorer holds a fitted sklearn pipeline and the ML stack resident,
   * which is the training budget's problem rather than the 2 GB an MCP server
   * gets — so a service may raise it too.
   */
  memLimitMb?: number;
  /** Batch only: override the runtime's default wall-clock limit (minutes). */
  maxMinutes?: number;
  /** Batch only: GPUs to request for the sandbox. */
  gpus?: number;
  /**
   * The published-notebook key that started this run. Written with the row
   * (R644): /api/notebook/run/status finds a run only by its key, and the
   * update that used to stamp it afterwards was not awaited, so a caller
   * polling straight after its 202 could be told "Run not found".
   */
  apiKeyId?: string | null;
}): Promise<{ session: SessionRow; token: string; gatewayUrl: string }> {
  const settings = await getRuntimeSettings();
  const batch = opts.kind === "batch";
  const service = opts.kind === "service";
  const cpu = batch ? settings.batchCpuLimit : settings.cpuLimit;
  const mem =
    ((batch || service) && opts.memLimitMb) ||
    (batch ? settings.batchMemLimitMb : settings.memLimitMb);
  const maxMin =
    (batch && opts.maxMinutes) || (batch ? settings.batchMaxMinutes : settings.sessionMaxMinutes);
  const nowIso = new Date().toISOString();
  // A published MCP server is supposed to stay up: a hard expiry would take it
  // offline on a timer for no reason. Idleness (or an explicit stop) ends it
  // instead — see reapSessions().
  const expiresAt = service ? null : new Date(Date.now() + maxMin * 60_000).toISOString();

  // `notebook_id` is a uuid FK to a saved notebook. Interactive kernels driven
  // over the websocket (e.g. running a bundled sample, which has a slug id like
  // "langchain", not a DB row) pass no real notebook — coerce anything that
  // isn't a uuid to null so the insert can't fail with
  // "invalid input syntax for type uuid".
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const notebookId = opts.notebookId && UUID_RE.test(opts.notebookId) ? opts.notebookId : null;

  const { data: row, error } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .insert({
      user_id: opts.userId,
      notebook_id: notebookId,
      mcp_app_id: opts.mcpAppId ?? null,
      etl_run_id: opts.etlRunId ?? null,
      api_key_id: opts.apiKeyId ?? null,
      kind: opts.kind,
      status: batch ? "running" : "starting",
      backend: settings.backend,
      image: settings.image,
      cpu_limit: cpu,
      mem_limit_mb: mem,
      entrypoint: opts.entrypoint ?? null,
      inputs: (opts.inputs ??
        null) as Database["public"]["Tables"]["notebook_runtime_sessions"]["Insert"]["inputs"],
      started_at: nowIso,
      last_active_at: nowIso,
      expires_at: expiresAt,
    })
    .select("*")
    .single();
  if (error || !row) throw new Error(error?.message ?? "Failed to create runtime session");

  const token = await signSessionToken({
    userId: opts.userId,
    sessionId: row.id,
    ttlSeconds: maxMin * 60,
  });
  if (!token) {
    const { error: markErr } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .update({ status: "error", error: "NOTEBOOK_RUNTIME_SECRET not configured" })
      .eq("id", row.id);
    if (markErr) {
      console.warn(
        `[runtime] session ${row.id}: could not be marked error: ${markErr.message}; it will show as starting until it is`,
      );
    }
    throw new Error("NOTEBOOK_RUNTIME_SECRET is not configured on the server");
  }

  const env = buildKernelEnv({
    sessionId: row.id,
    token,
    portToken: await sandboxToken(row.id),
    kind: opts.kind,
    serviceMode: opts.serviceMode,
    entrypoint: opts.entrypoint,
    inputs: opts.inputs,
  });
  const orch = await getOrchestrator(settings);
  try {
    const { ref } = await orch.create({
      sessionId: row.id,
      userId: opts.userId,
      kind: opts.kind,
      image: settings.image,
      cpuLimit: cpu,
      memLimitMb: mem,
      tmpfsMb: settings.sandboxTmpfsMb,
      gpus: batch ? opts.gpus || 0 : 0,
      // 0 = no wall-clock ceiling, which is what a long-lived service needs.
      timeoutSeconds: service ? 0 : maxMin * 60,
      env,
      restartOnFailure: service ? Boolean(opts.restartOnFailure) : false,
    });
    const { error: refErr } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .update({ container_ref: ref })
      .eq("id", row.id);
    if (refErr) {
      // FOUND FROM THE SURVEY (R80). The container is running and its row
      // does not know it: stopSession stops by the ref, refreshSession
      // returns early without one, and the reaper's stop is a no-op — a
      // sandbox nothing can reach, under a row that stays live. Stopped
      // now, while the ref is in hand, and the start fails as a start.
      const orphan = await orch
        .stop(ref)
        .catch((e) => ({ removed: false, error: (e as Error).message }));
      if (!orphan.removed) {
        console.warn(
          `[runtime] session ${row.id}: an unrecorded container could not be removed: ${orphan.error}; ${ref} is still on the host and no row points at it`,
        );
      }
      throw new Error(
        `The sandbox started but its session could not record it: ${refErr.message}; it was stopped again.`,
      );
    }
    return { session: { ...row, container_ref: ref }, token, gatewayUrl: gatewayUrl() };
  } catch (e) {
    const { error: markErr } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .update({ status: "error", error: e instanceof Error ? e.message : String(e) })
      .eq("id", row.id);
    if (markErr) {
      console.warn(
        `[runtime] session ${row.id}: could not be marked error: ${markErr.message}; it will show as starting until it is`,
      );
    }
    throw e;
  }
}

/** Poll the orchestrator and reconcile the DB row. Returns the updated row. */
export async function refreshSession(row: SessionRow): Promise<SessionRow> {
  const terminal = ["stopped", "error", "succeeded"];
  if (terminal.includes(row.status) || !row.container_ref) return row;

  const settings = await getRuntimeSettings();
  const orch = await getOrchestrator(settings);
  // The readiness probe carries the sandbox's token: without it the sandbox
  // answers 401, which must not read as ready (R466).
  const st = await orch.status(row.container_ref, row.kind as KernelKind, {
    token: await sandboxToken(row.id),
  });

  const patch: Database["public"]["Tables"]["notebook_runtime_sessions"]["Update"] = {
    last_active_at: new Date().toISOString(),
  };
  if (st.state === "running") {
    patch.status = row.kind === "batch" ? "running" : "ready";
    if (st.endpoint) patch.endpoint = st.endpoint;
    if (!row.started_at) patch.started_at = new Date().toISOString();
    // Whatever it was waiting for, it is not waiting any more, unless it is
    // a batch Job the cluster has not placed yet: running to Kubernetes,
    // waiting for a node in fact (R537).
    patch.pending_reason = st.message ?? null;
  } else if (st.state === "starting") {
    patch.status = "starting";
    // WHY it is still starting, when the runtime knows — an unschedulable pod
    // says so in a condition, and without carrying it here the wait ends in a
    // readiness timeout that blames the sandbox for the cluster being full.
    patch.pending_reason = st.message ?? null;
  } else if (st.state === "succeeded") {
    // A batch job finishing is success. A *service* process exiting means the
    // server is no longer listening, whatever its exit code — record it as
    // stopped so the next request cold-starts a fresh one instead of routing
    // to a dead container.
    patch.status = row.kind === "service" ? "stopped" : "succeeded";
    patch.stopped_at = new Date().toISOString();
    patch.logs = await orch.logs(row.container_ref).catch(() => "");
  } else if (st.state === "gone") {
    patch.status = row.status === "ready" || row.status === "running" ? "stopped" : "error";
    patch.stopped_at = new Date().toISOString();
  } else {
    patch.status = "error";
    patch.error = st.message ?? "kernel error";
    patch.stopped_at = new Date().toISOString();
    // Take the evidence before the sandbox goes: once it is removed there is
    // nowhere left to read why it failed.
    patch.logs = await orch.logs(row.container_ref).catch(() => "");
  }

  // FOUND FROM THE SURVEY (R93). A kernel that ends ON ITS OWN only ever comes
  // through here, and this function's whole job is to write the terminal
  // status. stopSession - the one path that removes the sandbox - is reached
  // from reapSessions, which reads rows that are still LIVE, so the moment
  // this update lands the container is invisible to every cleanup there is.
  // MEASURED on a two-week-old dev host: 139 leftover `nb-…` containers, 122
  // of them exit 0, the oldest thirteen days old, while the reaper had been
  // running every minute throughout.
  if (terminal.includes(String(patch.status ?? ""))) {
    const teardown = await orch
      .stop(row.container_ref)
      .catch((e) => ({ removed: false, error: (e as Error).message }));
    if (!teardown.removed) {
      console.warn(
        `[runtime] session ${row.id} ended as ${patch.status} but its sandbox ${row.container_ref} was not removed: ${teardown.error}; it will stay on this host until somebody removes it by hand`,
      );
    }
  }
  // FOUND IN R292, FIXED IN R295. This wrote over whatever the row said by
  // now. A preview's poller read the session as "running"; the sandbox then
  // posted its result, the callback stored it and removed the container; and
  // this refresh, still holding the row it read, heard "gone" from the
  // orchestrator and wrote "stopped", with no error, over the stored result.
  // The preview read only "Preview failed". The update now lands only on the
  // status it was decided from, and when the row has moved on, the caller
  // gets what is stored rather than this guess.
  const { data: written, error: patchErr } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .update(patch)
    .eq("id", row.id)
    .eq("status", row.status)
    .select("*")
    .maybeSingle();
  if (!patchErr && !written) {
    const { data: stored } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .select("*")
      .eq("id", row.id)
      .maybeSingle();
    if (stored) return stored as SessionRow;
  }
  if (patchErr) {
    // The caller is handed the reconciled row; the table keeps the old one,
    // and the caps and the reaper read the table (R80).
    console.warn(
      `[runtime] session ${row.id}: could not be reconciled to ${patch.status ?? row.status}: ${patchErr.message}; the table still says ${row.status}`,
    );
  }
  return { ...row, ...patch } as SessionRow;
}

export async function stopSession(row: SessionRow): Promise<void> {
  if (row.container_ref) {
    const settings = await getRuntimeSettings();
    const orch = await getOrchestrator(settings);
    // FOUND FROM THE SURVEY (R93). The row below is about to say "stopped".
    // It must not say that over a sandbox still running and still holding the
    // CPU and memory it reserved.
    const teardown = await orch
      .stop(row.container_ref)
      .catch((e) => ({ removed: false, error: (e as Error).message }));
    if (!teardown.removed) {
      console.warn(
        `[runtime] session ${row.id} is being recorded as stopped but its sandbox ${row.container_ref} was not removed: ${teardown.error}; it is still on the host, still holding its CPU and memory`,
      );
    }
  }
  // A session that reached the lake through the app leaves its staging behind
  // when it is stopped mid-run. Best effort: the reaper's sweep catches what
  // this misses.
  if ((row.inputs as { __lake?: unknown } | null)?.__lake) {
    const { dropSessionStaging } = await import("@/utils/lakehouse/sandboxLake.server");
    await dropSessionStaging(row.id).catch((e) =>
      console.warn(`[runtime] session ${row.id}: staging not deleted: ${(e as Error).message}`),
    );
  }
  // FOUND IN R320. Held to a live status: a session the callback already
  // ended ("succeeded", "failed") keeps the result it ended with, rather than
  // reading "stopped" because its sandbox was cleaned up afterwards.
  const { error: stopErr } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .update({ status: "stopped", stopped_at: new Date().toISOString() })
    .eq("id", row.id)
    .in("status", [...LIVE]);
  if (stopErr) {
    // FOUND FROM THE SURVEY (R80). The container is gone; a row still live
    // is counted against the caps, listed as running, and reaped again.
    console.warn(
      `[runtime] session ${row.id} is stopped but its record could not be marked so: ${stopErr.message}; it will show as ${row.status} until the next refresh marks it gone`,
    );
  }
}

/**
 * Refresh every live session for a user so vanished kernels are marked stopped.
 *
 * Without this, a container that crashed or was removed out-of-band keeps its
 * row in a live state forever and permanently consumes one of the user's
 * concurrency slots ("You already have the maximum of N live runtime sessions"),
 * with no way out. Called before the cap is enforced and before listing.
 */
export async function reconcileUserSessions(userId: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("*")
    .eq("user_id", userId)
    .in("status", [...LIVE]);
  for (const row of data ?? []) {
    await refreshSession(row).catch(() => {});
  }
}

/**
 * A user's live NOTEBOOK sessions, annotated with the notebook they belong to.
 *
 * Services are excluded: this feeds the workspace's "Running kernels" panel,
 * whose Stop button would otherwise take a published MCP server offline from a
 * place that gives no hint that is what it does. MCP servers are managed from
 * their own page.
 */
export async function listUserSessions(userId: string) {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id, kind, status, notebook_id, image, started_at, created_at, expires_at")
    .eq("user_id", userId)
    .neq("kind", "service")
    .in("status", [...LIVE])
    .order("created_at", { ascending: false });
  const rows = data ?? [];
  const ids = rows.map((r) => r.notebook_id).filter((v): v is string => !!v);
  const titles = new Map<string, string>();
  if (ids.length) {
    const { data: nbs } = await supabaseAdmin
      .from("user_python_notebooks")
      .select("id, title")
      .in("id", ids);
    for (const nb of nbs ?? []) titles.set(nb.id, nb.title);
  }
  return rows.map((r) => ({
    ...r,
    notebook_title: r.notebook_id ? (titles.get(r.notebook_id) ?? "(deleted notebook)") : null,
  }));
}

export async function touchSession(sessionId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", sessionId);
  if (error) {
    // A touch that was not recorded is a kernel the idle reaper takes for
    // idle (R80): it reads what was recorded.
    console.warn(
      `[runtime] session ${sessionId}: activity could not be recorded: ${error.message}; the idle reaper reads what was recorded`,
    );
  }
}

/** Reap idle interactive kernels, idle MCP servers, and anything past its hard expiry. */
export async function reapSessions(): Promise<number> {
  const settings = await getRuntimeSettings();
  const nowIso = new Date().toISOString();
  const idleCutoff = new Date(Date.now() - settings.idleTtlMinutes * 60_000).toISOString();

  const [{ data: idle, error: idleErr }, { data: expired, error: expiredErr }] = await Promise.all([
    supabaseAdmin
      .from("notebook_runtime_sessions")
      .select("*")
      .eq("kind", "interactive")
      .in("status", [...LIVE])
      .lt("last_active_at", idleCutoff),
    supabaseAdmin
      .from("notebook_runtime_sessions")
      .select("*")
      .in("status", [...LIVE])
      .lt("expires_at", nowIso),
  ]);

  // A list that could not be read reaps nothing from it; the next pass will.
  if (idleErr) console.warn(`[runtime] idle kernels not reaped: ${idleErr.message}`);
  if (expiredErr) console.warn(`[runtime] expired sessions not reaped: ${expiredErr.message}`);
  const byId = new Map<string, SessionRow>();
  for (const r of [...(idle ?? []), ...(expired ?? [])]) byId.set(r.id, r);
  for (const r of await idleServiceSessions()) byId.set(r.id, r);
  let reaped = 0;
  for (const row of byId.values()) {
    await stopSession(row).catch(() => {});
    // Keep the app's own status honest. Without this a scaled-to-zero MCP
    // server still reads "Running" in MCP Builder long after its container is
    // gone, which is exactly the sort of quiet lie that wastes an afternoon.
    if (row.kind === "service" && row.mcp_app_id) {
      const { error: appErr } = await supabaseAdmin
        .from("mcp_apps")
        .update({ status: "stopped" })
        .eq("id", row.mcp_app_id);
      if (appErr) {
        console.warn(
          `[runtime] app ${row.mcp_app_id}: could not be marked stopped after its session was reaped: ${appErr.message}; MCP Builder will show it running`,
        );
      }
    }
    reaped++;
  }
  await sweepLakeStaging();
  return reaped;
}

/**
 * Staging a sandbox left beside the lake (sandboxLake.server): a crashed
 * run's reads and loads. Only prefixes no live session owns, untouched for an
 * hour. A failed read of the live sessions skips the sweep: deleting on a
 * guess could take a running pipeline's staged rows.
 */
async function sweepLakeStaging(): Promise<void> {
  try {
    const { data: live, error } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .select("id")
      .in("status", [...LIVE]);
    if (error) {
      console.warn(`[runtime] lake staging not swept: live sessions unreadable: ${error.message}`);
      return;
    }
    const { sweepSandboxStaging } = await import("@/utils/lakehouse/sandboxLake.server");
    const n = await sweepSandboxStaging(
      new Set((live ?? []).map((r) => String(r.id).toLowerCase())),
    );
    if (n) console.log(`[runtime] lake staging: deleted ${n} file(s) no live session owns`);
  } catch (e) {
    console.warn(`[runtime] lake staging not swept: ${(e as Error).message}`);
  }
}

/**
 * MCP servers that have gone quiet for longer than their own idle TTL.
 *
 * Scale-to-zero is per app, not per instance: each one carries its own
 * idle_ttl_minutes, and `keep_warm` opts out entirely. That is why this cannot
 * reuse the single cutoff the notebook query above uses.
 */
async function idleServiceSessions(): Promise<SessionRow[]> {
  const { data, error } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("*")
    .eq("kind", "service")
    .in("status", [...LIVE]);
  if (error) {
    console.warn(`[runtime] idle MCP servers not reaped: sessions unreadable: ${error.message}`);
    return [];
  }
  const rows = (data ?? []).filter((r) => r.mcp_app_id);
  if (rows.length === 0) return [];

  const { data: apps, error: appsErr } = await supabaseAdmin
    .from("mcp_apps")
    .select("id, keep_warm, idle_ttl_minutes")
    .in("id", Array.from(new Set(rows.map((r) => r.mcp_app_id as string))));
  // FOUND IN R249. "No app row means the app was deleted" is the rule below,
  // and a failed read of mcp_apps made it true of EVERY app at once: each
  // published MCP server was taken for an orphan and stopped, keep_warm ones
  // included. Unreadable is not deleted; this pass reaps none of them.
  if (appsErr) {
    console.warn(`[runtime] idle MCP servers not reaped: apps unreadable: ${appsErr.message}`);
    return [];
  }
  const byApp = new Map((apps ?? []).map((a) => [a.id, a]));

  const now = Date.now();
  return rows.filter((r) => {
    const app = byApp.get(r.mcp_app_id as string);
    // No app row means the app was deleted out from under a running container:
    // reap it, otherwise it would linger with nothing able to address it.
    if (!app) return true;
    if (app.keep_warm) return false;
    const ttlMs = Math.max(1, app.idle_ttl_minutes) * 60_000;
    return now - new Date(r.last_active_at).getTime() > ttlMs;
  });
}
