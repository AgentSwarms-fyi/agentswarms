// Starting and watching one step, whatever kind it is.
//
// The subsystems a workflow orchestrates do not agree on words. An ETL run is
// `succeeded | failed | cancelled`; a SQL model build is
// `success | partial | error`; a notebook sandbox is `succeeded | error |
// stopped`; a swarm is `success | error | suspended`. Left alone, that
// disagreement would leak into the runner as a dozen branches of
// `if (status === ...)` and one of them would eventually be wrong in a way
// nobody notices, because a step that never resolves looks exactly like a step
// that is still working.
//
// So one adapter per kind, each answering two questions and nothing else:
// "start this, and give me something I can look it up by" and "given that
// something, is it done, and did it work?". The vocabulary is normalised here,
// once, where the mapping sits next to the reason for it.
//
// Three shapes of work, and the difference matters:
//
//   POLLED    the subsystem records its own run row; we store its id and read
//             it back. ETL, ML, notebooks, sub-workflows, approvals.
//   IMMEDIATE the work is over before the call returns. Conditions, waits,
//             notifications, HTTP.
//   DETACHED  the call resolves only when the whole job is done, which can be
//             minutes. We start it without awaiting and it settles its own
//             step. SQL, swarms, prep flows, dashboard refreshes, monitors.
//
// A detached step is the one that needs the run's timeout: if the process
// holding that promise dies, nothing will ever settle it, and the timeout is
// what turns "hung forever" into "failed, and here is why".
import { createHash, randomBytes } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ML_CANARY_MAX_PERCENT, substituteParams, type WorkflowNode } from "@/lib/workflows";
import { resolveInternalOrigin } from "@/utils/internalOrigin.server";

/** What a step's underlying work has come to. */
export type StepOutcome =
  | { done: false }
  | { done: true; ok: true; output?: Record<string, unknown> }
  | { done: true; ok: false; error: string };

export type Settled = { done: true; ok: true } | { done: true; ok: false; error: string };

export type StartResult =
  | {
      ok: true;
      /** Poll this id later. Absent for immediate and detached work. */
      targetRunId?: string;
      /** The step is already over. */
      settled?: Settled;
      /** A condition's decision. */
      branch?: "true" | "false";
      /** A wait's own clock. */
      waitUntil?: string;
      /** Anything worth showing beside the step. */
      output?: Record<string, unknown>;
    }
  | { ok: false; error: string };

export type StartArgs = {
  userId: string;
  node: WorkflowNode;
  /** The run's resolved parameters, for `{{ params.x }}`. */
  params: Record<string, string>;
  runId: string;
  nodeRunId: string;
  /**
   * Write this step's terminal state, later, from a detached promise.
   * Conditional on the step still being `running`, so a timeout that already
   * failed it wins and a late promise cannot resurrect a closed run.
   */
  settle: (outcome: Settled, output?: Record<string, unknown>) => Promise<void>;
};

/** One of the caller's own ML models, whole (R542). */
async function ownModel(
  id: string | undefined,
  userId: string,
): Promise<import("@/utils/ml/access.server").MlModelRow | null> {
  if (!id) return null;
  const { data } = await supabaseAdmin
    .from("ml_models")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as import("@/utils/ml/access.server").MlModelRow | null) ?? null;
}

async function versionRow(
  id: string,
): Promise<import("@/utils/ml/access.server").MlVersionRow | null> {
  const { data } = await supabaseAdmin
    .from("ml_model_versions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as import("@/utils/ml/access.server").MlVersionRow | null) ?? null;
}

async function versionNumber(id: string | null): Promise<number | null> {
  return id ? ((await versionRow(id))?.version ?? null) : null;
}

/** The newest version that finished training, production or not. */
async function newestReadyVersion(
  modelId: string,
): Promise<import("@/utils/ml/access.server").MlVersionRow | null> {
  const { data } = await supabaseAdmin
    .from("ml_model_versions")
    .select("*")
    .eq("model_id", modelId)
    .eq("status", "ready")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as import("@/utils/ml/access.server").MlVersionRow | null) ?? null;
}

/** The marker a detached step carries so the poller knows to leave it alone. */
export const DETACHED = "detached";

const text = (n: WorkflowNode, params: Record<string, string>) =>
  substituteParams(n.text ?? "", params);

/**
 * A SQL model build that skipped some models is a `partial`.
 *
 * Treated as a FAILURE, deliberately. A partial means at least one model
 * failed and everything downstream of it was skipped, so the tables a later
 * step is about to train on are stale. Calling that green is exactly the
 * silent-staleness bug a workflow exists to prevent — and the run detail names
 * which models, so the operator is not left guessing.
 */
function sqlBuildOutcome(status: string, error: string | null): StepOutcome {
  if (status === "running") return { done: false };
  if (status === "success") return { done: true, ok: true };
  return {
    done: true,
    ok: false,
    error:
      error ??
      (status === "partial"
        ? "Some models failed, so everything downstream of them was skipped"
        : "The build failed"),
  };
}

/** Run a long job without holding the caller, and let it settle its own step. */
function detach(
  args: StartArgs,
  job: () => Promise<{ ok: true; output?: Record<string, unknown> } | { ok: false; error: string }>,
): StartResult {
  void (async () => {
    try {
      const res = await job();
      await args.settle(
        res.ok ? { done: true, ok: true } : { done: true, ok: false, error: res.error },
        res.ok ? res.output : undefined,
      );
    } catch (e) {
      await args.settle({ done: true, ok: false, error: (e as Error).message });
    }
  })();
  return { ok: true, targetRunId: DETACHED };
}

/**
 * Does this row belong to the caller? Checked at run time, not only at save.
 *
 * The table name is a literal union rather than a string so the typed client
 * keeps checking it — a typo here would silently make every ownership check
 * pass, which is the one bug this function exists to prevent.
 */
type OwnedTable = "user_python_notebooks" | "user_prep_flows" | "bi_dashboards";

async function owned(table: OwnedTable, id: string | undefined, userId: string): Promise<boolean> {
  if (!id) return false;
  const { data } = await supabaseAdmin
    .from(table)
    .select("id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(data);
}

// ── Starting ────────────────────────────────────────────────────────────────

export async function startNode(args: StartArgs): Promise<StartResult> {
  const { userId, node, params } = args;
  try {
    switch (node.kind) {
      // ── Polled ──────────────────────────────────────────────────────────
      case "pipeline": {
        const { data: pipeline } = await supabaseAdmin
          .from("etl_pipelines")
          .select("*")
          .eq("id", node.targetId ?? "")
          .eq("user_id", userId)
          .maybeSingle();
        if (!pipeline) return { ok: false, error: "That pipeline no longer exists" };
        const { startEtlRun } = await import("@/utils/etl/service.server");
        // The workflow's parameters are handed on: a pipeline that takes a
        // date window should get the run's window, not its own default.
        const res = await startEtlRun(pipeline, "chain", params);
        return res.ok ? { ok: true, targetRunId: res.runId } : res;
      }
      case "sql_models": {
        const { buildSqlModels } = await import("@/utils/sqlModels/run.server");
        const res = await buildSqlModels({
          userId,
          selected: node.models ?? [],
          trigger: "chain",
        });
        return { ok: true, targetRunId: res.runId };
      }
      case "ml_schedule": {
        const { data: schedule } = await supabaseAdmin
          .from("ml_schedules")
          .select("*")
          .eq("id", node.targetId ?? "")
          .eq("user_id", userId)
          .maybeSingle();
        if (!schedule) return { ok: false, error: "That ML schedule no longer exists" };
        if (!schedule.is_active) return { ok: false, error: "That ML schedule is paused" };
        const { runMlSchedule } = await import("@/utils/ml/schedule.server");
        const res = await runMlSchedule(schedule, "workflow");
        // The id is polymorphic: a training job for a retrain, a prediction
        // for a batch predict. The kind travels with it so the poller does not
        // have to re-read a schedule row that may be gone.
        return res.ok ? { ok: true, targetRunId: `${schedule.kind}:${res.refId}` } : res;
      }
      case "ml_promote": {
        // R542. The newest version this model has trained, into production:
        // through the model's own approval gate, never around it. On a model
        // with approvers the step ASKS, and waits for one of them.
        const model = await ownModel(node.targetId, userId);
        if (!model) return { ok: false, error: "That model no longer exists, or is not yours" };
        const newest = await newestReadyVersion(model.id);
        if (!newest || newest.id === model.production_version_id) {
          return {
            ok: true,
            settled: { done: true, ok: true },
            output: {
              outcome: "nothing newer",
              production: await versionNumber(model.production_version_id),
            },
          };
        }
        if (node.ml?.onlyIfBetter !== false) {
          const incumbent = model.production_version_id
            ? await versionRow(model.production_version_id)
            : null;
          const { beatsProduction } = await import("@/utils/ml/schedule.server");
          if (!beatsProduction(model.task, newest, incumbent)) {
            // Kept is a success: the pipeline did what it was told, and the
            // next step (a deploy of production) has nothing new to roll.
            return {
              ok: true,
              settled: { done: true, ok: true },
              output: {
                outcome: "kept production",
                version: newest.version,
                production: incumbent?.version ?? null,
              },
            };
          }
        }
        const { promotionGated, requestPromotion, applyPromotion } =
          await import("@/utils/ml/promote.server");
        if (promotionGated(model, "production")) {
          const asked = await requestPromotion(model, newest, userId);
          if (!asked.ok) return asked;
          return {
            ok: true,
            targetRunId: `mlpromote:${asked.approvalId}:${newest.id}`,
            output: { outcome: "asked the approvers", version: newest.version },
          };
        }
        const done = await applyPromotion(model, newest, "production", userId);
        if (!done.ok) return done;
        return {
          ok: true,
          settled: { done: true, ok: true },
          output: { outcome: "promoted", version: newest.version },
        };
      }
      case "ml_deploy": {
        // R542. A running endpoint does not follow production by itself (ML
        // operations calls that "behind production"); this step rolls it, or
        // tries the newest version beside production.
        const model = await ownModel(node.targetId, userId);
        if (!model) return { ok: false, error: "That model no longer exists, or is not yours" };
        const mode = node.ml?.mode ?? "production";
        const serve = await import("@/utils/ml/serve.server");
        if (mode === "production") {
          if (!model.production_version_id) {
            return { ok: false, error: "The model has no production version to serve" };
          }
          const version = await versionRow(model.production_version_id);
          if (!version) return { ok: false, error: "The production version could not be read" };
          // Starting a copy can take a minute; the step settles itself when
          // the endpoint can actually score.
          return detach(args, async () => {
            const res = await serve.ensureDeployment({ model, version, userId });
            return res.ok
              ? { ok: true, output: { mode, version: version.version } }
              : { ok: false, error: res.error };
          });
        }
        const newest = await newestReadyVersion(model.id);
        if (!newest || newest.id === model.production_version_id) {
          return {
            ok: true,
            settled: { done: true, ok: true },
            output: { mode, outcome: "nothing newer than production to try" },
          };
        }
        const dep = await serve.getDeployment(model.id);
        if (!dep || dep.status !== "ready") {
          return {
            ok: false,
            error:
              "The model's endpoint is not running. Put a Deploy step that serves production before this one.",
          };
        }
        // The save already holds a canary to 1-50%; held again here, because a
        // graph written straight to the table never met the save's check.
        const percent = mode === "canary" ? (node.ml?.percent ?? 0) : 0;
        if (
          mode === "canary" &&
          (!Number.isInteger(percent) || percent < 1 || percent > ML_CANARY_MAX_PERCENT)
        ) {
          return {
            ok: false,
            error: `A canary sends 1% to ${ML_CANARY_MAX_PERCENT}% of requests to the new version; promote it to send more`,
          };
        }
        return detach(args, async () => {
          const res = await serve.setCandidate({ model, userId, version: newest, mode, percent });
          return res.ok
            ? {
                ok: true,
                output: {
                  mode,
                  version: newest.version,
                  ...(mode === "canary" ? { percent } : {}),
                },
              }
            : { ok: false, error: res.error };
        });
      }
      case "notebook": {
        if (!(await owned("user_python_notebooks", node.targetId, userId))) {
          return { ok: false, error: "That notebook no longer exists" };
        }
        // FOUND FROM THE SURVEY (R96). A Notebook step runs the owner's code on
        // a server kernel exactly as the Developer workspace would, so it asks
        // the same question the workspace asks. MEASURED before: with "Enable
        // server runtime" off, the workspace said "Server runtime required"
        // and this step started a kernel and ran the notebook anyway.
        const {
          notebookRuntimeRefusal,
          getRuntimeSettings,
          countLiveSessions,
          countLiveSessionsTotal,
        } = await import("@/utils/notebookRuntime/config.server");
        const refused = await notebookRuntimeRefusal(userId);
        if (refused)
          return { ok: false, error: `The notebook step cannot run: ${refused.message}` };
        const { startSession, reconcileUserSessions } =
          await import("@/utils/notebookRuntime/service.server");
        // And the same session limits (R648). This step started a sandbox past
        // the owner's Max sessions / user and the instance's total, as a
        // published notebook's runs did before R644. Reconcile first, as the
        // workspace does, so a kernel that died out of band frees its slot.
        await reconcileUserSessions(userId);
        const limits = await getRuntimeSettings();
        const { sessionCapRefusal } = await import("@/utils/notebookRuntime/sessionCaps");
        const capped = sessionCapRefusal(
          {
            live: await countLiveSessions(userId),
            liveTotal: await countLiveSessionsTotal(),
            maxSessionsPerUser: limits.maxSessionsPerUser,
            maxSessionsTotal: limits.maxSessionsTotal,
          },
          "workspace",
        );
        if (capped) return { ok: false, error: `The notebook step cannot run: ${capped.message}` };
        const { session } = await startSession({
          userId,
          notebookId: node.targetId,
          kind: "batch",
          inputs: { trigger: "workflow", params },
        });
        return { ok: true, targetRunId: session.id };
      }
      case "sub_workflow": {
        if (node.targetId === args.runId) {
          return { ok: false, error: "A workflow cannot run itself" };
        }
        const { data: child } = await supabaseAdmin
          .from("workflows")
          .select("*")
          .eq("id", node.targetId ?? "")
          .eq("user_id", userId)
          .maybeSingle();
        if (!child) return { ok: false, error: "That workflow no longer exists" };
        const { startWorkflowRun } = await import("./run.server");
        const res = await startWorkflowRun(
          child as unknown as import("./run.server").WorkflowRow,
          "workflow",
          { params, parentRunId: args.runId },
        );
        return res.ok ? { ok: true, targetRunId: res.runId } : res;
      }
      case "approval": {
        // The same table the approvals inbox already reads, so a workflow's
        // question arrives where a swarm's does rather than in a new place
        // nobody has learned to check.
        // Its message is sealed under the owner's key, bound to this id (R450).
        const approvalId = crypto.randomUUID();
        const { sealApprovalBody } = await import("@/utils/sealedInbox.server");
        const body = await sealApprovalBody(userId, approvalId, "workflow_step", {
          description: text(node, params).slice(0, 1000) || null,
          payload: { workflow_run_id: args.runId, node_run_id: args.nodeRunId },
        });
        const { data: approval, error } = await supabaseAdmin
          .from("approvals")
          .insert({
            id: approvalId,
            user_id: userId,
            agent_name: "Workflow",
            action_type: "workflow_step",
            action_title: node.label || "A workflow is waiting for approval",
            description: body.description,
            risk_level: "medium",
            payload: body.payload,
            approver_user_ids: [userId],
            approver_group_ids: [],
          } as never)
          .select("id")
          .single();
        if (error || !approval) {
          return { ok: false, error: error?.message ?? "Could not raise the approval" };
        }
        const { notifyUser } = await import("@/utils/notify.server");
        await notifyUser(userId, {
          kind: "approval",
          title: "A workflow is waiting for you",
          body: node.label || "A step needs approval before the run can continue.",
          link: "/workflows",
        });
        return { ok: true, targetRunId: `approval:${approval.id}` };
      }

      // ── Detached ────────────────────────────────────────────────────────
      case "sql": {
        const statement = text(node, params);
        if (!statement.trim()) return { ok: false, error: "The SQL step has no statement" };
        return detach(args, async () => {
          const [
            { runLakehouseStatement, classifyStatement },
            { getPlatformResources },
            sr,
            { procedureStepsInWords },
          ] = await Promise.all([
            import("@/utils/lakehouse/core.server"),
            import("@/utils/notebookRuntime/config.server"),
            import("@/lib/statementRun"),
            import("@/lib/sqlProcedures"),
          ]);
          // The Query tab's limits (Longest read / Longest write), not the 60 s
          // a dashboard waits: a scheduled MERGE over a large table, or one
          // consuming a change feed, runs as long as it would from the editor
          // (SQL round 4, 2026-12-13).
          const resources = await getPlatformResources();
          const limitSeconds =
            classifyStatement(statement).kind === "select"
              ? resources.lakehouseQueryTimeoutSeconds
              : resources.lakehouseWriteTimeoutSeconds;
          const res = await runLakehouseStatement(userId, statement, {
            auditVia: "workflow",
            timeoutMs: limitSeconds * 1000,
            limitWhere: sr.EDITOR_LIMIT_WHERE,
          });
          // FOUND IN THE UI TEST: a CALL recorded only "kind=dml row_count=1",
          // its last statement's one count row, and not what the procedure did.
          // And a write recorded row_count=1 whatever it wrote (SQL round 6):
          // a write answers one row holding its count, read as the procedures
          // read it (lakehouse/procedures.server.ts).
          const written = res.kind === "select" ? NaN : Number(res.rows[0]?.[0] ?? NaN);
          return {
            ok: true,
            output: {
              kind: res.kind,
              ...(res.procedure
                ? {}
                : res.kind === "select"
                  ? { row_count: res.row_count }
                  : Number.isFinite(written)
                    ? { rows_written: written }
                    : {}),
              ...(res.procedure
                ? {
                    procedure: `${res.procedure.name}()`,
                    steps: procedureStepsInWords(res.procedure.steps),
                  }
                : {}),
              ...(res.remote
                ? { remote_calls: res.remote.requests, remote_values: res.remote.rows }
                : {}),
            },
          };
        });
      }
      case "swarm": {
        const { data: swarm } = await supabaseAdmin
          .from("swarms")
          .select("id, name, nodes, edges, published_nodes, published_edges")
          .eq("id", node.targetId ?? "")
          .eq("user_id", userId)
          .maybeSingle();
        if (!swarm) return { ok: false, error: "That swarm no longer exists" };
        return detach(args, async () => {
          const [{ executeSwarmServer }, { resolveDeployedGraph }] = await Promise.all([
            import("@/utils/swarmExecute.server"),
            import("@/lib/swarmPublish"),
          ]);
          // The PUBLISHED graph, as a scheduled run gets: an unattended run
          // must not pick up whatever is half-edited in the canvas.
          const pinned = resolveDeployedGraph(swarm as never);
          const res = await executeSwarmServer({
            swarm: { id: String(swarm.id), name: String(swarm.name), ...pinned },
            userId,
            // The origin every other headless swarm run calls /api/chat on,
            // from configuration only: the internal secret goes with it.
            // Until R486 this step read its own APP_ORIGIN, which ignored
            // PUBLIC_APP_URL and SITE_URL and, when empty, was used as is.
            origin: resolveInternalOrigin(),
            input: text(node, params) || "Run this swarm.",
            // A workflow is unattended, so an approval node inside the swarm
            // would park it forever. Rejecting is the honest answer.
            rejectApprovals: true,
            // Named "(workflow)" on the run, not "(schedule)" (R639).
            source: "workflow",
          });
          if (res.status === "success") {
            return { ok: true, output: { run_id: res.runId, output: res.output?.slice(0, 500) } };
          }
          return {
            ok: false,
            error:
              res.error ??
              (res.status === "suspended"
                ? "The swarm stopped at an approval, which an unattended run cannot answer"
                : "The swarm failed"),
          };
        });
      }
      case "prep_flow": {
        if (!(await owned("user_prep_flows", node.targetId, userId))) {
          return { ok: false, error: "That prep flow no longer exists" };
        }
        const flowId = node.targetId as string;
        return detach(args, async () => {
          const { refreshPrepFlowServer } = await import("@/utils/bi/refresh.server");
          const res = await refreshPrepFlowServer(flowId);
          return { ok: true, output: { rows: res.rowCount } };
        });
      }
      case "dashboard_refresh": {
        if (!(await owned("bi_dashboards", node.targetId, userId))) {
          return { ok: false, error: "That dashboard no longer exists" };
        }
        const dashboardId = node.targetId as string;
        return detach(args, async () => {
          const { refreshDashboardServer } = await import("@/utils/bi/refresh.server");
          const res = await refreshDashboardServer(dashboardId);
          // A per-widget failure is not a failed refresh — the dashboard did
          // update — but it must be visible rather than swallowed.
          return {
            ok: true,
            output: { widgets: res.widgets.length, failures: res.failures.slice(0, 5) },
          };
        });
      }
      case "data_monitor": {
        const { data: monitor } = await supabaseAdmin
          .from("data_monitors")
          .select("*")
          .eq("id", node.targetId ?? "")
          .eq("user_id", userId)
          .maybeSingle();
        if (!monitor) return { ok: false, error: "That data monitor no longer exists" };
        return detach(args, async () => {
          const { runDataMonitor } = await import("@/utils/dataMonitors/run.server");
          const res = await runDataMonitor(monitor as never, "pipeline");
          // An ALERT is the monitor doing its job and finding something. It
          // fails the step, because the whole point of putting a monitor in a
          // workflow is to stop what comes after it.
          if (res.status === "ok") return { ok: true, output: { message: res.message } };
          return { ok: false, error: res.message || `The monitor reported ${res.status}` };
        });
      }

      // ── Immediate ───────────────────────────────────────────────────────
      case "condition": {
        const { evaluateCondition } = await import("@/lib/workflows");
        const res = evaluateCondition(node.text ?? "", params);
        if (!res.ok) return { ok: false, error: res.error };
        return {
          ok: true,
          settled: { done: true, ok: true },
          branch: res.value ? "true" : "false",
          output: { expression: text(node, params), result: res.value },
        };
      }
      case "wait": {
        const until = new Date(Date.now() + (node.waitSeconds ?? 0) * 1000).toISOString();
        return { ok: true, targetRunId: `wait:${until}`, waitUntil: until };
      }
      case "notify": {
        const { notifyUser } = await import("@/utils/notify.server");
        await notifyUser(userId, {
          kind: "workflow",
          title: node.label || "Workflow",
          body: text(node, params),
          link: "/workflows",
        });
        return { ok: true, settled: { done: true, ok: true } };
      }
      case "http": {
        const spec = node.http;
        if (!spec) return { ok: false, error: "The HTTP step has no request" };
        const { runHttpNodeCore } = await import("@/utils/swarmNodes.server");
        // Parameters first, then secrets: `interpolate` leaves an unresolved
        // {{secret:NAME}} verbatim, which is what lets the two coexist.
        const res = await runHttpNodeCore(userId, {
          method: spec.method,
          url: substituteParams(spec.url, params),
          headers: Object.entries(spec.headers ?? {}).map(([key, value]) => ({
            key,
            value: substituteParams(value, params),
          })),
          body: spec.body ? substituteParams(spec.body, params) : undefined,
          timeout_ms: (node.timeoutMinutes ?? 1) * 60_000,
        });
        if (!res.ok) return { ok: false, error: res.error };
        const okStatuses = spec.okStatuses ?? [];
        const good = okStatuses.length
          ? okStatuses.includes(res.status)
          : res.status >= 200 && res.status < 300;
        return {
          ok: true,
          settled: good
            ? { done: true, ok: true }
            : { done: true, ok: false, error: `The endpoint answered ${res.status}` },
          output: { status: res.status, body: res.body.slice(0, 500) },
        };
      }
      case "kubeflow_run": {
        // A pipeline on the owner's own Kubeflow Pipelines server (R540),
        // started here and polled like any run the platform starts.
        const k = node.kubeflow;
        if (!k?.integrationId || !k.pipelineId) {
          return { ok: false, error: "The Kubeflow step has no pipeline chosen" };
        }
        const { kubeflowConnectionOf } = await import("@/utils/ml/kubeflow.server");
        const c = await kubeflowConnectionOf(userId, k.integrationId);
        if (!c.ok) return { ok: false, error: c.error };
        const kf = await import("@/utils/ml/kubeflowClient.server");
        // The version is read now: "newest" means newest when the step runs,
        // and the parameters are typed against that version's own inputs.
        const versions = await kf.kubeflowVersions(c.conn, k.pipelineId);
        const version = k.versionId ? versions.find((v) => v.id === k.versionId) : versions[0];
        if (!version) {
          return {
            ok: false,
            error: k.versionId
              ? "That pipeline version is no longer on the Kubeflow server"
              : "The pipeline has no versions on the Kubeflow server",
          };
        }
        const values = Object.fromEntries(
          Object.entries(k.parameters ?? {}).map(([name, v]) => [
            name,
            substituteParams(v, params),
          ]),
        );
        const runParams = kf.runParameters(values, version.parameters);
        const kfRunId = await kf.kubeflowStartRun(c.conn, {
          pipelineId: k.pipelineId,
          versionId: version.id,
          displayName: `${node.label || k.pipelineName || "pipeline"} · workflow run ${args.runId.slice(0, 8)}`,
          parameters: runParams,
          experimentId: k.experimentId || null,
        });
        return {
          ok: true,
          // The connection travels with the run id: the poller reads no node.
          targetRunId: `kubeflow:${k.integrationId}:${kfRunId}`,
          output: {
            kubeflow_run_id: kfRunId,
            url: kf.kubeflowRunUrl(c.conn, kfRunId),
            pipeline: k.pipelineName ?? k.pipelineId,
            version: version.name,
          },
        };
      }
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ── Watching ────────────────────────────────────────────────────────────────

/**
 * Has this step's work finished, and did it work?
 *
 * A row that has vanished is reported as failed rather than as still running.
 * The alternative — treating "no row" as "not done yet" — is how a workflow
 * waits forever on something that was deleted under it.
 */
export async function pollNode(args: {
  userId: string;
  kind: WorkflowNode["kind"];
  targetRunId: string;
}): Promise<StepOutcome> {
  const { userId, kind, targetRunId } = args;
  const gone = (what: string): StepOutcome => ({
    done: true,
    ok: false,
    error: `The ${what} it started is no longer there`,
  });
  // FOUND IN R255. Every case below answered a failed read with gone(): the
  // step finished FAILED, the workflow's retry started its target again while
  // the first run was still going (a second pipeline run into the same
  // target), and a pending approval read as "no longer there". A status that
  // could not be read is not settled; the next poll asks again, and the run's
  // own timeout is the backstop, as it is for a detached step.
  const unsettled = (e: { message: string }): StepOutcome => {
    console.warn(
      `[workflow] ${kind} ${targetRunId}: status could not be read, polling again: ${e.message}`,
    );
    return { done: false };
  };
  // A detached step settles itself; the run's timeout is its backstop.
  if (targetRunId === DETACHED) return { done: false };

  switch (kind) {
    case "pipeline": {
      const { data, error } = await supabaseAdmin
        .from("etl_runs")
        .select("status, error")
        .eq("id", targetRunId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone("pipeline run");
      if (["queued", "running", "retrying"].includes(data.status)) return { done: false };
      if (data.status === "succeeded") return { done: true, ok: true };
      return { done: true, ok: false, error: data.error ?? `The run ${data.status}` };
    }
    case "sql_models": {
      const { data, error } = await supabaseAdmin
        .from("sql_model_runs")
        .select("status, error")
        .eq("id", targetRunId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone("model build");
      return sqlBuildOutcome(data.status, data.error);
    }
    case "ml_schedule": {
      // `retrain:<job id>` or `batch_predict:<prediction id>` — see startNode.
      const sep = targetRunId.indexOf(":");
      const mlKind = sep > 0 ? targetRunId.slice(0, sep) : "retrain";
      const refId = sep > 0 ? targetRunId.slice(sep + 1) : targetRunId;
      const table = mlKind === "batch_predict" ? "ml_predictions" : "ml_training_jobs";
      const { data, error } = await supabaseAdmin
        .from(table)
        .select("status, error")
        .eq("id", refId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone(mlKind === "batch_predict" ? "prediction" : "training job");
      if (["queued", "running"].includes(data.status)) return { done: false };
      if (data.status === "succeeded") return { done: true, ok: true };
      return { done: true, ok: false, error: data.error ?? `The job ${data.status}` };
    }
    case "ml_promote": {
      // `mlpromote:<approval id>:<version id>`, see startNode. Done when the
      // version IS production: the approver's own signed-in call applies it
      // (applyApprovedPromotion), never this poller. The approval row is
      // writable by a client, so a row that merely SAYS approved promotes
      // nothing (VA-2026-10-25-04); the step waits for the model to change.
      const m = /^mlpromote:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(targetRunId);
      if (!m) return { done: true, ok: false, error: "The promotion's reference is malformed" };
      const { data: approval, error } = await supabaseAdmin
        .from("approvals")
        .select("status, payload")
        .eq("id", m[1])
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!approval) return gone("promotion request");
      const modelId = String((approval.payload as { model_id?: unknown } | null)?.model_id ?? "");
      if (approval.status === "pending") return { done: false };
      if (approval.status !== "approved") {
        return { done: true, ok: false, error: `The promotion was ${approval.status}` };
      }
      const { data: model, error: modelError } = await supabaseAdmin
        .from("ml_models")
        .select("production_version_id")
        .eq("id", modelId)
        .eq("user_id", userId)
        .maybeSingle();
      if (modelError) return unsettled(modelError);
      if (!model) return gone("model");
      return model.production_version_id === m[2] ? { done: true, ok: true } : { done: false };
    }
    case "notebook": {
      const { data, error } = await supabaseAdmin
        .from("notebook_runtime_sessions")
        .select("status, error, result")
        .eq("id", targetRunId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone("notebook run");
      // The sandbox's own vocabulary: `error`, not `failed`, and `stopped`
      // for a session that was reaped or killed.
      if (["queued", "starting", "ready", "running"].includes(data.status)) return { done: false };
      // What the notebook recorded with agentswarms.output(...), or its
      // entrypoint's return, beside the step (2026-12-16).
      if (data.status === "succeeded") {
        return data.result === null || data.result === undefined
          ? { done: true, ok: true }
          : { done: true, ok: true, output: { result: data.result } };
      }
      return {
        done: true,
        ok: false,
        error: data.error ?? (data.status === "stopped" ? "The run was stopped" : "The run failed"),
      };
    }
    case "sub_workflow": {
      const { data, error } = await supabaseAdmin
        .from("workflow_runs")
        .select("state, error")
        .eq("id", targetRunId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone("workflow run");
      if (data.state === "running") return { done: false };
      if (data.state === "succeeded") return { done: true, ok: true };
      return { done: true, ok: false, error: data.error ?? `The workflow ${data.state}` };
    }
    case "approval": {
      const id = targetRunId.replace(/^approval:/, "");
      const { data, error } = await supabaseAdmin
        .from("approvals")
        .select("status, decided_by")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return unsettled(error);
      if (!data) return gone("approval");
      if (data.status === "pending") return { done: false };
      if (data.status === "approved") return { done: true, ok: true };
      return { done: true, ok: false, error: "The approval was rejected" };
    }
    case "wait": {
      const until = targetRunId.replace(/^wait:/, "");
      return Date.parse(until) <= Date.now() ? { done: true, ok: true } : { done: false };
    }
    case "kubeflow_run": {
      // `kubeflow:<connection id>:<run id>`, see startNode.
      const m = /^kubeflow:([0-9a-f-]{36}):([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/i.exec(targetRunId);
      if (!m) return { done: true, ok: false, error: "The Kubeflow run's reference is malformed" };
      const { kubeflowConnectionOf } = await import("@/utils/ml/kubeflow.server");
      const c = await kubeflowConnectionOf(userId, m[1]);
      if (!c.ok) {
        // A connection that could not be READ is asked again next poll; one
        // that was removed or turned off ends the step, with the reason.
        return c.transient
          ? unsettled({ message: c.error })
          : { done: true, ok: false, error: c.error };
      }
      const kf = await import("@/utils/ml/kubeflowClient.server");
      try {
        const st = await kf.kubeflowRun(c.conn, m[2]);
        if (!st.done) return { done: false };
        return st.ok ? { done: true, ok: true } : { done: true, ok: false, error: st.error };
      } catch (e) {
        if ((e as { status?: number }).status === 404) return gone("Kubeflow run");
        // Kubeflow unreachable for a moment is not the run failing.
        return unsettled(e as Error);
      }
    }
    default:
      // Immediate kinds settle at start and never reach the poller.
      return { done: false };
  }
}

// ── The external trigger token ──────────────────────────────────────────────
//
// Copied from an ETL pipeline's, deliberately: an operator who has wired one
// into their CI should find the second one identical. The plaintext is
// returned once and never stored.

export function mintTriggerToken(): { token: string; hash: string } {
  const token = `wfk_${randomBytes(24).toString("base64url")}`;
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

export function hashToken(presented: string): string {
  return createHash("sha256").update(presented).digest("hex");
}
