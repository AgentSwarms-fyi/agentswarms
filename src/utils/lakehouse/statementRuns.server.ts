/**
 * Statements run from the Lakehouse editor, which may take as long as they
 * need (R699).
 *
 * The editor ran each statement inside the page's request and interrupted it
 * at 60 s. A CREATE TABLE ... AS or INSERT ... SELECT over a large table took
 * longer, so a table of billions of rows could not be built from the editor at
 * all; and a request held open for minutes is cut by a load balancer anyway
 * (120 s idle on the AWS deployments, 60 s to the first byte behind a CDN).
 *
 * Now the server runs the statement on its own. The first request waits a few
 * seconds and answers a quick statement exactly as before; a longer one is
 * handed back as a run the page checks on until it ends. The run's row in
 * lakehouse_statement_runs is how a page on any worker learns how it ended,
 * and how Cancel reaches the worker that holds it. That worker says it is
 * alive every few seconds; one that goes quiet (a restart) leaves a run the
 * next check reports as lost, never one that spins forever.
 *
 * The statement itself still runs through runLakehouseStatement, the one
 * chokepoint for access checks, policies, audit and history; only its time
 * limit is the editor's own, set under Admin → Developer runtime.
 */
import { hostname } from "node:os";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  EDITOR_LIMIT_WHERE,
  LOST_MESSAGE,
  STATEMENT_HANDBACK_MS,
  STATEMENT_HEARTBEAT_MS,
  STATEMENT_KEEP_DAYS,
  STATEMENT_LOST_AFTER_MS,
  STATEMENT_MAX_LIVE_PER_USER,
  isLost,
  type StatementRunStatus,
} from "@/lib/statementRun";
import {
  classifyStatement,
  runLakehouseStatement,
  type LakehouseResult,
  type StatementKind,
} from "@/utils/lakehouse/core.server";
import { capResultBytes } from "@/utils/lakehouse/sparkQuery.server";
import { getPlatformResources } from "@/utils/notebookRuntime/config.server";

const TABLE = "lakehouse_statement_runs";

export type StartedStatement =
  | { id: string; status: "succeeded"; result: LakehouseResult }
  | { id: string; status: "running"; limit_seconds: number };

export type StatementRunView = {
  id: string;
  status: StatementRunStatus;
  kind: StatementKind;
  result: LakehouseResult | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  limit_seconds: number;
};

/** Runs this worker holds, so a Cancel that lands here stops one at once. */
const live = new Map<string, { userId: string; controller: AbortController }>();

/** For tests: how many runs this worker holds. */
export function liveRunsHere(): number {
  return live.size;
}

type Outcome = { ok: true; result: LakehouseResult } | { ok: false; error: string };

/** A table this install has not created yet: the migration is still to be applied. */
function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /lakehouse_statement_runs/.test(error.message ?? "")
  );
}

/** The same for start_lakehouse_statement, which came in a later one. */
function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  return (
    !!error &&
    (error.code === "42883" ||
      error.code === "PGRST202" ||
      /start_lakehouse_statement/.test(error.message ?? ""))
  );
}

type Recorded = {
  /** How many were running when there was no room, or -1 when recorded. */
  running: number | null;
  error: { code?: string; message: string } | null;
};

/** Counting, then recording, on a database one migration behind. */
async function startByCounting(run: {
  id: string;
  userId: string;
  sql: string;
  kind: string;
  limitSeconds: number;
}): Promise<Recorded> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id, status, heartbeat_at")
    .eq("user_id", run.userId)
    .eq("status", "running");
  if (error) return { running: null, error };
  const alive = (data ?? []).filter(
    (r) => !isLost(r.status as StatementRunStatus, r.heartbeat_at),
  ).length;
  if (alive >= STATEMENT_MAX_LIVE_PER_USER) return { running: alive, error: null };
  const { error: insertError } = await supabaseAdmin.from(TABLE).insert({
    id: run.id,
    user_id: run.userId,
    sql: run.sql.slice(0, 50_000),
    kind: run.kind,
    status: "running",
    worker: `${hostname()}:${process.pid}`,
    heartbeat_at: new Date().toISOString(),
    limit_seconds: run.limitSeconds,
  });
  return { running: -1, error: insertError };
}

let warnedMissing = false;

/**
 * Run one statement for `userId` from the editor. Answers within
 * `handbackMs` when the statement is that quick, exactly as the editor always
 * did; otherwise hands back the run, which carries on here.
 */
export async function startStatementRun(
  userId: string,
  id: string,
  sql: string,
  opts?: { rowCap?: number; handbackMs?: number; timeZone?: string },
): Promise<StartedStatement> {
  // Refuses an empty statement or two statements before anything is written.
  const kind = classifyStatement(sql).kind;
  const resources = await getPlatformResources();
  const limitSeconds =
    kind === "select"
      ? resources.lakehouseQueryTimeoutSeconds
      : resources.lakehouseWriteTimeoutSeconds;
  const run = (signal?: AbortSignal) =>
    runLakehouseStatement(userId, sql, {
      rowCap: opts?.rowCap,
      timeZone: opts?.timeZone,
      auditVia: "ui",
      timeoutMs: limitSeconds * 1000,
      limitWhere: EDITOR_LIMIT_WHERE,
      signal,
    });

  // Finished runs are kept a week, for a page that comes back to one.
  const cutoff = new Date(Date.now() - STATEMENT_KEEP_DAYS * 86_400_000).toISOString();
  void supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("user_id", userId)
    .lt("created_at", cutoff)
    .then(
      () => {},
      () => {},
    );

  // Counted and recorded in one step, so statements sent together cannot all
  // count before any is there to be counted.
  const { data: running, error: startError } = await supabaseAdmin.rpc(
    "start_lakehouse_statement",
    {
      p_id: id,
      p_user_id: userId,
      p_sql: sql.slice(0, 50_000),
      p_kind: kind,
      p_worker: `${hostname()}:${process.pid}`,
      p_limit_seconds: limitSeconds,
      p_max_running: STATEMENT_MAX_LIVE_PER_USER,
      p_lost_after_seconds: STATEMENT_LOST_AFTER_MS / 1000,
    },
  );
  const recorded: Recorded = isMissingFunction(startError)
    ? await startByCounting({ id, userId, sql, kind, limitSeconds })
    : { running, error: startError };
  if (isMissingTable(recorded.error)) {
    // Not migrated yet: the statement runs in the request, as it did before,
    // with the editor's limit. A long one may still be cut by a proxy.
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn(
        "[lakehouse] lakehouse_statement_runs is missing; apply migration 20261220000000. Editor statements run in the request until then.",
      );
    }
    return { id, status: "succeeded", result: await run() };
  }
  if (recorded.error) {
    throw new Error(
      recorded.error.code === "23505"
        ? "That run was already started. Run the statement again."
        : `Could not start the statement: ${recorded.error.message}`,
    );
  }
  if (typeof recorded.running === "number" && recorded.running >= 0) {
    throw new Error(
      `You already have ${recorded.running} statements running, the most one person may run at once. Wait for one to finish or cancel it, then run this one.`,
    );
  }

  const controller = new AbortController();
  live.set(id, { userId, controller });
  const started = Date.now();

  // The worker says it is alive, and reads a Cancel made on another worker.
  let beating = false;
  const beat = setInterval(() => {
    if (beating) return;
    beating = true;
    void Promise.resolve(
      supabaseAdmin
        .from(TABLE)
        .update({ heartbeat_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "running")
        .select("cancel_requested")
        .maybeSingle(),
    )
      .then(
        ({ data }) => {
          if (data?.cancel_requested) controller.abort();
        },
        () => {},
      )
      .finally(() => {
        beating = false;
      });
  }, STATEMENT_HEARTBEAT_MS);
  beat.unref?.();

  const outcome: Promise<Outcome> = run(controller.signal).then(
    (result) => ({ ok: true as const, result }),
    (e) => ({ ok: false as const, error: (e as Error).message }),
  );

  /** Record how it ended. `keepRows`: the page stopped waiting, so it reads them from here. */
  const settle = async (o: Outcome, keepRows: boolean) => {
    clearInterval(beat);
    live.delete(id);
    const status: StatementRunStatus = o.ok
      ? "succeeded"
      : controller.signal.aborted
        ? "cancelled"
        : "failed";
    await supabaseAdmin
      .from(TABLE)
      .update({
        status,
        result: o.ok && keepRows ? capResultBytes(o.result) : null,
        error: o.ok ? null : o.error.slice(0, 4000),
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - started,
      })
      .eq("id", id)
      // A run a check took for lost while its worker was only slow still
      // gets its real ending.
      .in("status", ["running", "lost"])
      .then(
        () => {},
        (e: unknown) => console.warn("[lakehouse] recording a statement's end failed:", e),
      );
  };

  let wait: ReturnType<typeof setTimeout> | undefined;
  const quick = await Promise.race([
    outcome,
    new Promise<null>((resolve) => {
      wait = setTimeout(() => resolve(null), opts?.handbackMs ?? STATEMENT_HANDBACK_MS);
    }),
  ]);
  clearTimeout(wait);
  if (quick) {
    await settle(quick, false);
    if (quick.ok) return { id, status: "succeeded", result: quick.result };
    throw new Error(quick.error);
  }
  void outcome.then((o) => settle(o, true));
  return { id, status: "running", limit_seconds: limitSeconds };
}

/**
 * Where a run stands, for its owner. Throws when the row cannot be read, so
 * one failed check is never mistaken for the run having gone (R222).
 */
export async function getStatementRun(
  userId: string,
  id: string,
): Promise<StatementRunView | null> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(
      "id, status, kind, result, error, created_at, finished_at, duration_ms, limit_seconds, heartbeat_at",
    )
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not check on the statement: ${error.message}`);
  if (!data) return null;
  let status = data.status as StatementRunStatus;
  let message = data.error;
  let finishedAt = data.finished_at;
  if (isLost(status, data.heartbeat_at)) {
    finishedAt = new Date().toISOString();
    const quietSince = new Date(Date.now() - STATEMENT_LOST_AFTER_MS).toISOString();
    await supabaseAdmin
      .from(TABLE)
      .update({ status: "lost", error: LOST_MESSAGE, finished_at: finishedAt })
      .eq("id", id)
      .eq("status", "running")
      .lt("heartbeat_at", quietSince);
    status = "lost";
    message = LOST_MESSAGE;
  }
  return {
    id: data.id,
    status,
    kind: data.kind as StatementKind,
    result: (data.result as LakehouseResult | null) ?? null,
    error: message,
    created_at: data.created_at,
    finished_at: finishedAt,
    duration_ms: data.duration_ms,
    limit_seconds: data.limit_seconds,
  };
}

/**
 * Stop a run. On the worker that holds it the engine is interrupted at once;
 * elsewhere the request is left on the row, which that worker reads within a
 * few seconds. A write stopped either way rolls back.
 */
export async function cancelStatementRun(userId: string, id: string): Promise<boolean> {
  const here = live.get(id);
  if (here && here.userId === userId) {
    here.controller.abort();
    return true;
  }
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update({ cancel_requested: true })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "running")
    .select("id");
  if (error) throw new Error(`Could not cancel the statement: ${error.message}`);
  return (data?.length ?? 0) > 0;
}
