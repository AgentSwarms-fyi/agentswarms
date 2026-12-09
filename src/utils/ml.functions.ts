// ML platform server functions: the registry, training, and what the wizard
// needs to know about a table before it trains on it.
//
// Auth is the caller's access token in the payload (the house pattern, see
// lakehouse.functions.ts). Ownership vs. share is decided by
// ml/access.server.ts; every mutation demands ownership, every read accepts a
// grant. CRUD on ml_models is audited by trigger; the explicit auditEvent
// calls here cover what a trigger cannot see (why a version was promoted,
// which job was cancelled).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { capList } from "@/lib/listCap";
import {
  agentsUsing,
  dashboardsDrawing,
  modelReads,
  pipelinesStarting,
  predictionWrites,
  type MlModelLineage,
  type PredictionRow,
} from "@/lib/mlLineage";
import type { Json } from "@/integrations/supabase/types";
import { auditEvent } from "@/utils/audit.server";
import { getPlatformResources } from "@/utils/notebookRuntime/config.server";
import { listLakehouseTablesForUser } from "@/utils/lakehouse/tables.server";
import {
  accessibleSchemas,
  lakehouseConnection,
  lakehouseEnabled,
  runLakehouseStatement,
} from "@/utils/lakehouse/core.server";
import {
  listModelsForUser,
  loadModelForUser,
  type MlJobRow,
  type MlModelRow,
  type MlVersionRow,
} from "./ml/access.server";
import { cancelMlJob, refreshMlJob } from "./ml/train.server";
import { createModelAndTrain, type MlCreateInput, type MlCreateResult } from "./ml/create.server";
import {
  ML_PROMOTE_ACTION,
  applyApprovedPromotion,
  applyPromotion,
  approverEmails,
  promotionGated,
  requestPromotion,
  resolveApprovers,
} from "./ml/promote.server";
import {
  ML_ROWS_PREDICT_CAP,
  awaitRowsPrediction,
  cancelPrediction,
  predictRowsSync,
  refreshPrediction,
  type MlPredictionRow,
  type MlRowsPredictResult,
} from "./ml/predict.server";
import {
  pickVersion,
  startBatchPrediction,
  trainNewVersion,
  validateMlPrep as validatePrep,
} from "./ml/api.server";
import {
  ML_JOB_LIVE,
  ML_PERIODS,
  ML_TASKS,
  ML_TUNINGS,
  ML_VERSION_STAGES,
  type MlPrepConfig,
  type MlSource,
  type MlTrainConfig,
} from "./ml/types";

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
const NAME = z.string().trim().min(1).max(120);
const IDENT = z.string().min(1).max(200);

export type MlLimits = {
  train_max_rows: number;
  train_time_budget_minutes: number;
  train_mem_limit_mb: number;
  max_concurrent_trainings_per_user: number;
  predict_max_rows: number;
};

async function limits(): Promise<MlLimits> {
  const r = await getPlatformResources();
  return {
    train_max_rows: r.mlTrainMaxRows,
    train_time_budget_minutes: r.mlTrainTimeBudgetMinutes,
    train_mem_limit_mb: r.mlTrainMemLimitMb,
    max_concurrent_trainings_per_user: r.mlMaxConcurrentTrainingsPerUser,
    predict_max_rows: r.mlPredictMaxRows,
  };
}

export type MlVersionSummary = Pick<
  MlVersionRow,
  | "id"
  | "version"
  | "status"
  | "stage"
  | "algorithm"
  | "metrics"
  | "trained_at"
  | "training_rows"
  | "created_at"
>;

export type MlModelSummary = MlModelRow & {
  shared: boolean;
  production: MlVersionSummary | null;
  latest: MlVersionSummary | null;
  versions_count: number;
  live_job: boolean;
};

const VERSION_SUMMARY =
  "id, model_id, version, status, stage, algorithm, metrics, trained_at, training_rows, created_at";

// ── Registry ─────────────────────────────────────────────────────────────────

export const mlListModels = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({ data }): Promise<{ enabled: boolean; models: MlModelSummary[]; limits: MlLimits }> => {
      const userId = await resolveCaller(data.access_token);
      const models = await listModelsForUser(userId);
      const lim = await limits();
      if (!models.length) return { enabled: lakehouseEnabled(), models: [], limits: lim };
      const ids = models.map((m) => m.id);
      const [{ data: versions }, { data: liveJobs }] = await Promise.all([
        supabaseAdmin
          .from("ml_model_versions")
          .select(VERSION_SUMMARY)
          .in("model_id", ids)
          .order("version", { ascending: false }),
        supabaseAdmin
          .from("ml_training_jobs")
          .select("model_id")
          .in("model_id", ids)
          .in("status", [...ML_JOB_LIVE]),
      ]);
      const byModel = new Map<string, MlVersionSummary[]>();
      for (const v of versions ?? []) {
        const list = byModel.get(v.model_id) ?? [];
        list.push(v);
        byModel.set(v.model_id, list);
      }
      const live = new Set((liveJobs ?? []).map((j) => j.model_id));
      return {
        enabled: lakehouseEnabled(),
        limits: lim,
        models: models.map((m) => {
          const list = byModel.get(m.id) ?? [];
          return {
            ...m,
            production: list.find((v) => v.id === m.production_version_id) ?? null,
            latest: list[0] ?? null,
            versions_count: list.length,
            live_job: live.has(m.id),
          };
        }),
      };
    },
  );

export type MlSourceTable = {
  schema: string;
  table: string;
  columns: { name: string; type: string }[];
};

/**
 * Lakehouse tables the caller may train on, with their columns, and the
 * schemas an output may be written to: owned, and not a mount of either
 * kind (R111: the output pickers offered every schema that had a table).
 */
export const mlListSources = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ enabled: boolean; tables: MlSourceTable[]; writableSchemas: string[] }> => {
      const userId = await resolveCaller(data.access_token);
      const r = await listLakehouseTablesForUser(userId);
      return {
        enabled: r.enabled,
        tables: r.tables,
        writableSchemas: r.schemas.filter((s) => s.writable).map((s) => s.name),
      };
    },
  );

export type MlColumnProfile = {
  name: string;
  type: string;
  approx_distinct: number | null;
  null_pct: number | null;
  min: string | null;
  max: string | null;
  samples: string[];
  /** What the column looks like to a trainer, for the wizard's suggestions. */
  kind: "numeric" | "categorical" | "datetime" | "boolean" | "text" | "identifier" | "constant";
  suggested_task: "classification" | "regression" | null;
};

const ID_NAME = /(^|_)(id|uuid|guid|key|code)$|^id$/i;

/**
 * What a column looks like to a trainer. Floats are never identifiers (a
 * price column is unique per row and still a fine target); integers and
 * strings are identifiers when named like one or near-unique; a constant
 * column cannot be predicted at all.
 */
function columnKind(
  name: string,
  type: string,
  distinct: number | null,
  rows: number,
): MlColumnProfile["kind"] {
  const t = type.toUpperCase();
  if (/BOOL/.test(t)) return "boolean";
  if (/DATE|TIME/.test(t)) return "datetime";
  const float = /FLOAT|DOUBLE|DECIMAL|NUMERIC|REAL/.test(t);
  const integer = !float && /INT/.test(t);
  if (distinct !== null && distinct <= 1 && rows > 1) return "constant";
  if (!float && distinct !== null && distinct > 20 && ID_NAME.test(name)) return "identifier";
  if (!float && distinct !== null && rows > 20 && distinct >= 0.9 * rows && distinct > 20) {
    return "identifier";
  }
  if (float || integer) return "numeric";
  if (distinct !== null && distinct <= 200) return "categorical";
  return "text";
}

/** Profile one table: per-column statistics, samples and a task suggestion. */
export const mlProfileSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), schema: IDENT, table: IDENT }).parse(input),
  )
  .handler(async ({ data }): Promise<{ row_count: number; columns: MlColumnProfile[] }> => {
    const userId = await resolveCaller(data.access_token);
    // SUMMARIZE carries no schema the statement guard can extract, so the
    // access check is explicit here rather than inherited.
    const allowed = new Set((await accessibleSchemas(userId)).map((sch) => sch.name));
    if (!allowed.has(data.schema)) {
      throw new Error(`No access to lakehouse schema "${data.schema}"`);
    }
    const rel = `${q(data.schema)}.${q(data.table)}`;
    const [count, summary, sample] = await Promise.all([
      runLakehouseStatement(userId, `SELECT count(*) AS n FROM ${rel}`, { auditVia: "ml-profile" }),
      runLakehouseStatement(userId, `SUMMARIZE SELECT * FROM ${rel}`, {
        auditVia: "ml-profile",
        rowCap: 5000,
        timeoutMs: 120_000,
      }),
      runLakehouseStatement(userId, `SELECT * FROM ${rel} LIMIT 8`, {
        auditVia: "ml-profile",
        rowCap: 8,
      }),
    ]);
    const rows = Number(count.rows[0]?.[0] ?? 0);
    const si = Object.fromEntries(summary.columns.map((c, i) => [c.name, i]));
    const sampleIdx = Object.fromEntries(sample.columns.map((c, i) => [c.name, i]));
    const columns: MlColumnProfile[] = summary.rows.map((r) => {
      const name = String(r[si.column_name]);
      const type = String(r[si.column_type]);
      const distinctRaw = r[si.approx_unique];
      const distinct =
        distinctRaw === null || distinctRaw === undefined ? null : Number(distinctRaw);
      const nullRaw = r[si.null_percentage];
      const nullPct =
        nullRaw === null || nullRaw === undefined ? null : Number(String(nullRaw).replace("%", ""));
      const kind = columnKind(name, type, distinct, rows);
      const samples = sample.rows
        .map((s) => s[sampleIdx[name]])
        .filter((v) => v !== null && v !== undefined)
        .map((v) => String(v))
        .slice(0, 5);
      const suggested =
        kind === "identifier" || kind === "datetime" || kind === "text" || kind === "constant"
          ? null
          : kind === "numeric" && distinct !== null && distinct > 20
            ? "regression"
            : "classification";
      return {
        name,
        type,
        approx_distinct: distinct,
        null_pct: nullPct,
        min: r[si.min] === null || r[si.min] === undefined ? null : String(r[si.min]),
        max: r[si.max] === null || r[si.max] === undefined ? null : String(r[si.max]),
        samples,
        kind,
        suggested_task: suggested,
      };
    });
    return { row_count: rows, columns };
  });

const prepSchema = z.object({
  where: z.string().max(2000).optional(),
  sql: z.string().max(20_000).optional(),
  impute: z
    .object({
      numeric: z.enum(["median", "mean", "constant"]).optional(),
      categorical: z.enum(["most_frequent", "constant"]).optional(),
    })
    .optional(),
  scale: z.boolean().optional(),
  encoding: z.enum(["onehot", "ordinal"]).optional(),
  class_weight: z.enum(["none", "balanced"]).optional(),
  target_clip: z
    .tuple([z.number().min(0).max(100), z.number().min(0).max(100)])
    .nullable()
    .optional(),
  drop_columns: z.array(IDENT).max(500).optional(),
});

export const mlValidatePrep = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        source: z.object({ kind: z.literal("lakehouse"), schema: IDENT, table: IDENT }),
        target_column: IDENT.optional(),
        prep: prepSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const userId = await resolveCaller(data.access_token);
    return validatePrep(userId, data.source, data.target_column, data.prep as MlPrepConfig);
  });

const createSchema = z.object({
  access_token: z.string().min(1),
  name: NAME,
  description: z.string().max(2000).optional(),
  task: z.enum(ML_TASKS),
  source: z.object({ kind: z.literal("lakehouse"), schema: IDENT, table: IDENT }),
  target_column: IDENT.optional(),
  time_column: IDENT.optional(),
  user_column: IDENT.optional(),
  item_column: IDENT.optional(),
  rating_column: IDENT.optional(),
  n_clusters: z.number().int().min(2).max(50).optional(),
  contamination: z.number().min(0.001).max(0.5).optional(),
  horizon: z.number().int().min(1).max(1000).optional(),
  aggregation: z.enum(["sum", "mean"]).optional(),
  period: z.enum(ML_PERIODS).optional(),
  /** Forecasting: one forecast per value of this column, beside the total (R526). */
  series_column: IDENT.optional(),
  feature_columns: z.array(IDENT).max(500).optional(),
  time_budget_minutes: z.number().int().min(1).optional(),
  max_rows: z.number().int().min(100).optional(),
  prep: prepSchema.optional(),
  tuning: z.enum(ML_TUNINGS).optional(),
});

/** Create a model and train its first version. */
export const mlCreateModel = createServerFn({ method: "POST" })
  .validator((input: unknown) => createSchema.parse(input))
  .handler(async ({ data }): Promise<MlCreateResult> => {
    const userId = await resolveCaller(data.access_token);
    const { access_token: _token, ...input } = data;
    void _token;
    // The one path, shared with a model proposed in chat and approved (R527).
    return createModelAndTrain(userId, input as MlCreateInput);
  });

/** Train a new version of an existing model (owner only). */
export const mlTrainVersion = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        time_budget_minutes: z.number().int().min(1).optional(),
        max_rows: z.number().int().min(100).optional(),
        feature_columns: z.array(IDENT).max(500).optional(),
        prep: prepSchema.optional(),
        tuning: z.enum(ML_TUNINGS).optional(),
        /** Forecasting: how many periods ahead this and later versions project (R526). */
        horizon: z.number().int().min(1).max(1000).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; job_id: string; version_id: string } | { ok: false; error: string }
    > => {
      const userId = await resolveCaller(data.access_token);
      const { model: loaded } = await loadModelForUser(data.model_id, userId, { write: true });
      let model = loaded;
      // FOUND IN R526. The app said "retrain with a different horizon" and a
      // retrain could not take one: the horizon was fixed when the model was
      // made. A retrain may now set it; the model keeps it for later versions.
      if (model.task === "forecast" && data.horizon && data.horizon !== model.horizon) {
        const { data: updated, error } = await supabaseAdmin
          .from("ml_models")
          .update({ horizon: data.horizon })
          .eq("id", model.id)
          .select("*")
          .single();
        if (error || !updated) {
          return { ok: false, error: error?.message ?? "The horizon could not be changed" };
        }
        model = updated as typeof model;
      }
      const started = await trainNewVersion(model, data, { userId });
      return started.ok
        ? { ok: true, job_id: started.jobId, version_id: started.versionId }
        : started;
    },
  );

/** How many training jobs the model page lists — the newest; older ones exist. */
export const JOBS_SHOWN = 20;
/** How many prediction runs the Predictions tab lists — the newest; older ones exist. */
export const PREDICTIONS_SHOWN = 50;

export type MlModelDetail = {
  model: MlModelRow;
  shared: boolean;
  versions: MlVersionRow[];
  /** The newest `jobs_shown` jobs. */
  jobs: MlJobRow[];
  /** True when the model has more jobs than are listed. */
  jobs_truncated: boolean;
  jobs_shown: number;
  limits: MlLimits;
};

export const mlGetModel = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<MlModelDetail> => {
    const userId = await resolveCaller(data.access_token);
    const { model, shared } = await loadModelForUser(data.model_id, userId);
    // Bring live jobs up to date before reading, so a finished sandbox whose
    // callback was missed resolves the moment someone looks.
    const { data: live, error: liveErr } = await supabaseAdmin
      .from("ml_training_jobs")
      .select("id")
      .eq("model_id", model.id)
      .in("status", [...ML_JOB_LIVE]);
    if (liveErr) {
      throw new Error(`could not read the model's live training jobs: ${liveErr.message}`);
    }
    for (const j of live ?? []) await refreshMlJob(j.id);
    // Every read here used to drop its error: a failed versions read was
    // "Versions (0)" and no production version, a failed jobs read "No jobs
    // yet." A read that fails throws, and the page shows the failure.
    const [versionsRead, jobsRead, freshRead] = await Promise.all([
      supabaseAdmin
        .from("ml_model_versions")
        .select("*")
        .eq("model_id", model.id)
        .order("version", { ascending: false }),
      supabaseAdmin
        .from("ml_training_jobs")
        .select("*")
        .eq("model_id", model.id)
        .order("created_at", { ascending: false })
        // One past what is shown, so the page can say the list goes on.
        .limit(JOBS_SHOWN + 1),
      supabaseAdmin.from("ml_models").select("*").eq("id", model.id).maybeSingle(),
    ]);
    if (versionsRead.error) {
      throw new Error(`could not read the model's versions: ${versionsRead.error.message}`);
    }
    if (jobsRead.error) {
      throw new Error(`could not read the model's training jobs: ${jobsRead.error.message}`);
    }
    if (freshRead.error) throw new Error(`could not read the model: ${freshRead.error.message}`);
    const jobs = capList(jobsRead.data ?? [], JOBS_SHOWN);
    return {
      model: freshRead.data ?? model,
      shared,
      versions: versionsRead.data ?? [],
      jobs: jobs.rows,
      jobs_truncated: jobs.truncated,
      jobs_shown: JOBS_SHOWN,
      limits: await limits(),
    };
  });

/**
 * Where a model's data comes from and where its answers go (R527): the
 * tables training reads, and the caller's own prediction outputs, dashboards,
 * agents, schedules and pipelines that use it. Read access to the model is
 * enough; everything downstream is the caller's own, never the owner's.
 */
export const mlModelLineage = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<MlModelLineage> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId);
    const [{ data: versions }, { data: predictions }, { data: agents }, { data: schedules }] =
      await Promise.all([
        supabaseAdmin.from("ml_model_versions").select("id").eq("model_id", model.id),
        supabaseAdmin
          .from("ml_predictions")
          .select("model_id, status, input, output, finished_at")
          .eq("model_id", model.id)
          .eq("user_id", userId)
          .eq("status", "succeeded")
          .not("output", "is", null)
          .order("finished_at", { ascending: false })
          .limit(500),
        supabaseAdmin.from("agents").select("id, name, tools").eq("user_id", userId),
        supabaseAdmin
          .from("ml_schedules")
          .select("id, name, kind, is_active")
          .eq("model_id", model.id)
          .eq("user_id", userId),
      ]);
    // Only a forecast is drawn on a chart; only a schedule is started by a pipeline.
    const [{ data: dashboards }, { data: pipelines }] = await Promise.all([
      model.task === "forecast"
        ? supabaseAdmin
            .from("bi_dashboards")
            .select("id, name, widgets, pages")
            .eq("user_id", userId)
        : Promise.resolve({
            data: [] as Array<{ id: string; name: string; widgets: Json; pages: Json }>,
          }),
      schedules?.length
        ? supabaseAdmin
            .from("etl_pipelines")
            .select("id, name, chain_ml_schedules")
            .eq("user_id", userId)
        : Promise.resolve({
            data: [] as Array<{ id: string; name: string; chain_ml_schedules: string[] }>,
          }),
    ]);
    return {
      reads: modelReads(model),
      writes: predictionWrites((predictions ?? []) as PredictionRow[]),
      dashboards: dashboardsDrawing(dashboards ?? [], new Set((versions ?? []).map((v) => v.id))),
      agents: agentsUsing(agents ?? [], model.name),
      schedules: (schedules ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        is_active: s.is_active,
      })),
      pipelines: pipelinesStarting(pipelines ?? [], new Set((schedules ?? []).map((s) => s.id))),
    };
  });

export const mlGetJob = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), job_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ job: MlJobRow; version: MlVersionRow | null }> => {
    const userId = await resolveCaller(data.access_token);
    const job = await refreshMlJob(data.job_id);
    if (!job) throw new Error("Job not found");
    await loadModelForUser(job.model_id, userId);
    const { data: version } = await supabaseAdmin
      .from("ml_model_versions")
      .select("*")
      .eq("id", job.version_id)
      // The job's own model's (R561).
      .eq("model_id", job.model_id)
      .maybeSingle();
    return { job, version: version ?? null };
  });

export const mlCancelJob = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), job_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    return { ok: await cancelMlJob(data.job_id, userId) };
  });

/** Move a version between stages; `production` is exclusive per model. */
export const mlPromoteVersion = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        version_id: z.string().uuid(),
        stage: z.enum(ML_VERSION_STAGES),
      })
      .parse(input),
  )
  .handler(
    async ({ data }): Promise<{ ok: true; pending?: boolean } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: version } = await supabaseAdmin
        .from("ml_model_versions")
        .select("*")
        .eq("id", data.version_id)
        .maybeSingle();
      if (!version) return { ok: false, error: "Version not found" };
      const { model } = await loadModelForUser(version.model_id, userId, { write: true });

      // Gated models ASK instead of doing. Only production is gated: moving a
      // version to staging or archiving it changes nothing a customer meets.
      if (promotionGated(model, data.stage)) {
        if (version.status !== "ready") {
          return { ok: false, error: "Only a trained version can serve production" };
        }
        const asked = await requestPromotion(model, version, userId);
        return asked.ok ? { ok: true, pending: true } : asked;
      }
      return await applyPromotion(model, version, data.stage, userId);
    },
  );

/** Who may approve this model's promotions. Empty means ungated. */
export const mlSetPromotionApprovers = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        approver_emails: z.array(z.string().trim().email()).max(10),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId, { write: true });
    const { ids, unknown } = await resolveApprovers(data.approver_emails);
    if (unknown.length) {
      return { ok: false, error: `No user here with the address ${unknown.join(", ")}` };
    }
    const others = ids.filter((id) => id !== userId);
    if (ids.length && !others.length) {
      // Naming only yourself is not a gate, and a gate that looks like one is
      // worse than none: the audit trail would record a review that was you.
      return {
        ok: false,
        error: "Name somebody other than yourself — nobody may approve their own promotion.",
      };
    }
    const { error } = await supabaseAdmin
      .from("ml_models")
      .update({ promotion_approvers: ids.length ? ids : null })
      .eq("id", model.id);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId,
      action: ids.length ? "ml.promotion.gate.on" : "ml.promotion.gate.off",
      resourceType: "ml_model",
      resourceId: model.id,
      resourceName: model.name,
      // The addresses, not only the ids: an audit entry a person can read
      // without a second query is one they will actually read.
      detail: { approvers: ids, approver_emails: data.approver_emails },
    });
    return { ok: true };
  });

/**
 * Carry out a promotion the inbox just approved.
 *
 * The inbox records the decision; this does the thing. Everything is
 * re-checked server-side, so a decision written straight into the row by a
 * client still cannot promote anything it should not.
 */
export const mlApplyApprovedPromotion = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), approval_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    return await applyApprovedPromotion(data.approval_id, userId);
  });

/** Versions of this model waiting on somebody's yes. */
export const mlPendingPromotions = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{
      pending: { version_id: string; requested_by: string }[];
      approvers: string[];
    }> => {
      const userId = await resolveCaller(data.access_token);
      const { model } = await loadModelForUser(data.model_id, userId);
      const { data: rows } = await supabaseAdmin
        .from("approvals")
        .select("payload")
        .eq("action_type", ML_PROMOTE_ACTION)
        .eq("status", "pending")
        .contains("payload", { model_id: model.id });
      const emails = await approverEmails(model.promotion_approvers ?? []);
      return {
        pending: (rows ?? []).map((r) => {
          const p = (r.payload ?? {}) as { version_id?: string; requested_by?: string };
          return { version_id: p.version_id ?? "", requested_by: p.requested_by ?? "" };
        }),
        approvers: Object.values(emails),
      };
    },
  );

export const mlUpdateModel = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        name: NAME.optional(),
        description: z.string().max(2000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId, { write: true });
    const { error } = await supabaseAdmin
      .from("ml_models")
      .update({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", model.id);
    if (error) {
      return {
        ok: false,
        error:
          error.code === "23505" ? `You already have a model called "${data.name}"` : error.message,
      };
    }
    return { ok: true };
  });

/** Delete a model, its versions and jobs. Live jobs are cancelled first. */
export const mlDeleteModel = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId, { write: true });
    const { data: live } = await supabaseAdmin
      .from("ml_training_jobs")
      .select("id")
      .eq("model_id", model.id)
      .in("status", [...ML_JOB_LIVE]);
    for (const j of live ?? []) await cancelMlJob(j.id, userId);
    const { error } = await supabaseAdmin.from("ml_models").delete().eq("id", model.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ── Predictions ──────────────────────────────────────────────────────────────

const TABLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/** Score a lakehouse table into a new lakehouse table the caller owns. */
export const mlPredictBatch = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        version_id: z.string().uuid().optional(),
        input: z.object({ schema: IDENT, table: IDENT, where: z.string().max(2000).optional() }),
        output: z.object({
          schema: IDENT,
          table: z.string().regex(TABLE_NAME, "lowercase letters, digits and _"),
        }),
        explain: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; prediction_id: string } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { model } = await loadModelForUser(data.model_id, userId);
      const version = await pickVersion(model.id, data.version_id, model.production_version_id);
      if (!version) return { ok: false, error: "No trained version to predict with" };
      const started = await startBatchPrediction({
        userId,
        model,
        version,
        input: data.input,
        output: data.output,
        via: "ui",
        explain: data.explain,
      });
      return started.ok ? { ok: true, prediction_id: started.predictionId } : started;
    },
  );

/** Score up to a few hundred rows and wait for the answer (the try-it form). */
export const mlPredictRows = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        version_id: z.string().uuid().optional(),
        rows: z.array(z.record(z.string(), z.unknown())).min(1).max(ML_ROWS_PREDICT_CAP),
        /** Also ask what moved each answer. Costs a prediction per feature. */
        explain: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<MlRowsPredictResult> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId);
    const version = await pickVersion(model.id, data.version_id, model.production_version_id);
    if (!version) return { ok: false as const, error: "No trained version to predict with" };
    return predictRowsSync({
      model,
      version,
      userId,
      rows: data.rows,
      via: "ui",
      explain: data.explain,
    });
  });

/**
 * Try it's run outlived mlPredictRows' wait (a cold sandbox after a restart):
 * wait on it some more, and answer in the same shape (R659).
 */
export const mlAwaitRowsPrediction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), prediction_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<MlRowsPredictResult> => {
    const userId = await resolveCaller(data.access_token);
    return awaitRowsPrediction(data.prediction_id, userId);
  });

export const mlListPredictions = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ predictions: MlPredictionRow[]; truncated: boolean; shown: number }> => {
      const userId = await resolveCaller(data.access_token);
      const { model, shared } = await loadModelForUser(data.model_id, userId);
      // A grantee sees their own runs; the owner sees every run made with the model.
      let query = supabaseAdmin.from("ml_predictions").select("*").eq("model_id", model.id);
      if (shared) query = query.eq("user_id", userId);
      const { data: live, error: liveErr } = await query.in("status", [...ML_JOB_LIVE]);
      if (liveErr) {
        throw new Error(`could not read the model's live prediction runs: ${liveErr.message}`);
      }
      for (const r of live ?? []) await refreshPrediction(r.id);
      let fresh = supabaseAdmin.from("ml_predictions").select("*").eq("model_id", model.id);
      if (shared) fresh = fresh.eq("user_id", userId);
      // A failed read used to come back as `[]` — "No predictions yet." over a
      // read that failed — and the newest fifty as every run there was. The
      // read throws, and one row past the cap is fetched so the tab can say
      // the list goes on.
      const { data: rows, error } = await fresh
        .order("created_at", { ascending: false })
        .limit(PREDICTIONS_SHOWN + 1);
      if (error) throw new Error(`could not read the model's prediction runs: ${error.message}`);
      const cut = capList(rows ?? [], PREDICTIONS_SHOWN);
      return { predictions: cut.rows, truncated: cut.truncated, shown: PREDICTIONS_SHOWN };
    },
  );

export const mlCancelPrediction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), prediction_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    return { ok: await cancelPrediction(data.prediction_id, userId) };
  });

// ── Ground truth ─────────────────────────────────────────────────────────────
// Drift says the rows LOOK different. These say whether the answers were
// right. See src/utils/ml/evaluate.server.ts for why that is a different
// question, and src/lib/mlEvaluation.ts for the arithmetic.
import { evaluatePrediction, readOutcomeSource, type MlEvaluationRow } from "./ml/evaluate.server";
import { validateOutcomeSource, type MlOutcomeSource } from "@/lib/mlEvaluation";
export type { MlEvaluationRow };

const outcomeSourceInput = z.object({
  schema: z.string().trim().min(1).max(128),
  table: z.string().trim().min(1).max(128),
  key_columns: z.array(z.string().trim().min(1).max(128)).min(1).max(8),
  outcome_column: z.string().trim().min(1).max(128),
});

/** Where this model's real outcomes land, or null to stop measuring it. */
export const mlSetOutcomeSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        source: outcomeSourceInput.nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    // write: true — configuring what a model is measured against is an owner's
    // decision, not a grantee's.
    const { model } = await loadModelForUser(data.model_id, userId, { write: true });

    if (data.source) {
      const problem = validateOutcomeSource(data.source as MlOutcomeSource);
      if (problem) return { ok: false, error: problem };
      // Checked against the lake now, as the owner, so a typo surfaces here
      // rather than behind a scheduled evaluation nobody is watching.
      const cols = [...data.source.key_columns, data.source.outcome_column]
        .map((c) => `"${c.replace(/"/g, '""')}"`)
        .join(", ");
      try {
        await runLakehouseStatement(
          model.user_id,
          `SELECT ${cols} FROM "${data.source.schema.replace(/"/g, '""')}"."${data.source.table.replace(/"/g, '""')}" LIMIT 0`,
          { auditVia: "ml.outcome_source" },
        );
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }

    const { error } = await supabaseAdmin
      .from("ml_models")
      .update({ outcome_source: (data.source ?? null) as Json })
      .eq("id", model.id);
    if (error) return { ok: false, error: error.message };

    auditEvent({
      userId,
      action: data.source ? "ml.outcome_source.set" : "ml.outcome_source.clear",
      resourceType: "ml_model",
      resourceId: model.id,
      resourceName: model.name,
      detail: data.source ? { ...data.source } : {},
    });
    return { ok: true };
  });

/** Every measurement of this model against reality, newest first. */
export const mlListEvaluations = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ evaluations: MlEvaluationRow[]; source: MlOutcomeSource | null }> => {
      const userId = await resolveCaller(data.access_token);
      const { model, shared } = await loadModelForUser(data.model_id, userId);
      let q = supabaseAdmin.from("ml_evaluations").select("*").eq("model_id", model.id);
      // Same rule as predictions: a grantee sees what they caused, the owner
      // sees everything measured with their model.
      if (shared) q = q.eq("user_id", userId);
      const { data: rows } = await q.order("created_at", { ascending: false }).limit(50);
      return { evaluations: rows ?? [], source: readOutcomeSource(model.outcome_source) };
    },
  );

/** Measure one prediction run now, rather than waiting for the sweep. */
export const mlEvaluatePrediction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), prediction_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; evaluation: MlEvaluationRow } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: prediction } = await supabaseAdmin
        .from("ml_predictions")
        .select("model_id")
        .eq("id", data.prediction_id)
        .maybeSingle();
      if (!prediction) return { ok: false, error: "Prediction not found" };
      // Reading the model is the access check: a caller who cannot see the
      // model cannot measure its runs.
      await loadModelForUser(prediction.model_id, userId);
      return await evaluatePrediction(data.prediction_id, userId, "ui");
    },
  );

// ── Online answers (R551) ────────────────────────────────────────────────────

export type MlOnlineAccuracyView = {
  /** The production version the answers are counted for, if there is one. */
  versionId: string | null;
  version: number | null;
  /** Answers reported in the window; null before migration 20261211000000. */
  answers: number | null;
  minAnswers: number;
  windowDays: number;
};

/**
 * How many answers callers reported for the production version's online
 * predictions. The owner's only: answers come from every key on the model.
 */
export const mlOnlineAccuracy = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ view: MlOnlineAccuracyView | null }> => {
    const userId = await resolveCaller(data.access_token);
    const { model, shared } = await loadModelForUser(data.model_id, userId);
    if (shared) return { view: null };
    const { ONLINE_MIN_ANSWERS, ONLINE_WINDOW_DAYS } = await import("@/lib/mlOnlineOutcomes");
    const { onlineAnswerCount } = await import("@/utils/ml/outcomes.server");
    const versionId = model.production_version_id ?? null;
    const { data: version } = versionId
      ? await supabaseAdmin
          .from("ml_model_versions")
          .select("version")
          .eq("id", versionId)
          .maybeSingle()
      : { data: null };
    return {
      view: {
        versionId,
        version: version?.version ?? null,
        answers: versionId ? await onlineAnswerCount(versionId) : 0,
        minAnswers: ONLINE_MIN_ANSWERS,
        windowDays: ONLINE_WINDOW_DAYS,
      },
    };
  });

/** Measure the production version's online answers now, rather than waiting for the hour. */
export const mlMeasureOnlineNow = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; evaluation: MlEvaluationRow } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { model, shared } = await loadModelForUser(data.model_id, userId);
      if (shared) return { ok: false, error: "Only the model's owner measures its online answers" };
      if (!model.production_version_id) {
        return { ok: false, error: "No version is in production to measure" };
      }
      const { evaluateOnline } = await import("@/utils/ml/outcomes.server");
      const res = await evaluateOnline(model, model.production_version_id, userId, "ui");
      return res.ok ? res : { ok: false, error: res.error };
    },
  );

// ── Where the line is drawn ──────────────────────────────────────────────────

/** The production version's calibration evidence and its operating point. */
export const mlDecisionSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{
      version_id: string | null;
      version: number | null;
      threshold: number | null;
      positive_label: string | null;
      metrics: Json | null;
      /**
       * A line an EARLIER version of this model was operating under.
       *
       * The threshold lives on the version, so a retrain — especially a
       * scheduled one that promotes when the metric improves — produces a
       * version with no line and quietly puts production back on argmax. That
       * is a change in what the business does, made by nobody, and the first
       * sign of it would be a shift in approval volume nobody could explain.
       *
       * It is NOT copied forward. A threshold is only portable between
       * versions whose probabilities mean the same thing, and deciding that on
       * the operator's behalf is exactly the kind of silent judgement this
       * panel exists to avoid. So the fact is surfaced and the choice is left.
       */
      inherited: { version: number; threshold: number; positive_label: string | null } | null;
    }> => {
      const userId = await resolveCaller(data.access_token);
      const { model } = await loadModelForUser(data.model_id, userId);
      const empty = {
        version_id: null,
        version: null,
        threshold: null,
        positive_label: null,
        metrics: null,
        inherited: null,
      };
      if (!model.production_version_id) return empty;
      const { data: v } = await supabaseAdmin
        .from("ml_model_versions")
        .select("id, version, decision_threshold, positive_label, metrics")
        .eq("id", model.production_version_id)
        .eq("model_id", model.id)
        .maybeSingle();
      if (!v) return empty;

      let inherited: { version: number; threshold: number; positive_label: string | null } | null =
        null;
      if (v.decision_threshold === null) {
        const { data: prior } = await supabaseAdmin
          .from("ml_model_versions")
          .select("version, decision_threshold, positive_label")
          .eq("model_id", data.model_id)
          .not("decision_threshold", "is", null)
          .lt("version", v.version)
          .order("version", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (prior?.decision_threshold !== null && prior?.decision_threshold !== undefined) {
          inherited = {
            version: prior.version,
            threshold: prior.decision_threshold,
            positive_label: prior.positive_label,
          };
        }
      }

      return {
        version_id: v.id,
        version: v.version,
        threshold: v.decision_threshold,
        positive_label: v.positive_label,
        metrics: v.metrics,
        inherited,
      };
    },
  );

/**
 * Move the line, without retraining.
 *
 * The artifact is untouched: the threshold is read from the version on every
 * prediction, so this takes effect on the next run rather than the next train.
 */
export const mlSetDecisionThreshold = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        version_id: z.string().uuid(),
        threshold: z.number().min(0).max(1).nullable(),
        positive_label: z.string().trim().max(200).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: version } = await supabaseAdmin
      .from("ml_model_versions")
      .select("id, model_id, version")
      .eq("id", data.version_id)
      .maybeSingle();
    if (!version) return { ok: false, error: "Version not found" };
    const { model } = await loadModelForUser(version.model_id, userId, { write: true });
    const { error } = await supabaseAdmin
      .from("ml_model_versions")
      .update({ decision_threshold: data.threshold, positive_label: data.positive_label })
      .eq("id", version.id);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId,
      action: "ml.threshold.set",
      resourceType: "ml_model",
      resourceId: model.id,
      resourceName: model.name,
      decisionId: version.id,
      // Which way the line moved is the whole content of this event.
      detail: {
        version: version.version,
        threshold: data.threshold,
        positive_label: data.positive_label,
      },
    });
    return { ok: true };
  });

// ── Fairness ─────────────────────────────────────────────────────────────────
// Measured in SQL; the model layer only suggests what to compare by and reads
// the result back in words. See src/utils/ml/fairness.server.ts for the rule.
import {
  narrateFairnessCheck,
  runFairnessCheck,
  suggestSensitiveColumns,
  type MlFairnessRow,
  type MlSensitiveSuggestion,
} from "./ml/fairness.server";
import { validateFairnessConfig } from "@/lib/mlFairness";
export type { MlFairnessRow, MlSensitiveSuggestion };

/** Which columns to compare groups by, and which answer is the good one. */
export const mlSetFairnessConfig = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        model_id: z.string().uuid(),
        sensitive_columns: z.array(z.string().trim().min(1).max(128)).max(8),
        favourable_label: z.string().trim().max(200).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const userId = await resolveCaller(data.access_token);
    const { model } = await loadModelForUser(data.model_id, userId, { write: true });
    if (data.sensitive_columns.length) {
      const problem = validateFairnessConfig({
        sensitive_columns: data.sensitive_columns,
        favourable_label: data.favourable_label,
      });
      if (problem) return { ok: false, error: problem };
    }
    const { error } = await supabaseAdmin
      .from("ml_models")
      .update({
        sensitive_columns: data.sensitive_columns.length ? data.sensitive_columns : null,
        favourable_label: data.favourable_label,
      })
      .eq("id", model.id);
    if (error) return { ok: false, error: error.message };
    auditEvent({
      userId,
      action: "ml.fairness.configure",
      resourceType: "ml_model",
      resourceId: model.id,
      resourceName: model.name,
      detail: {
        sensitive_columns: data.sensitive_columns,
        favourable_label: data.favourable_label,
      },
    });
    return { ok: true };
  });

/** Every fairness check of this model, newest first, with its configuration. */
export const mlListFairness = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{
      checks: MlFairnessRow[];
      sensitive_columns: string[];
      favourable_label: string | null;
      /** Columns this model could be compared by, for the picker. */
      candidates: string[];
    }> => {
      const userId = await resolveCaller(data.access_token);
      const { model, shared } = await loadModelForUser(data.model_id, userId);
      let q = supabaseAdmin.from("ml_fairness_checks").select("*").eq("model_id", model.id);
      if (shared) q = q.eq("user_id", userId);
      const { data: rows } = await q.order("created_at", { ascending: false }).limit(60);
      const { data: version } = await supabaseAdmin
        .from("ml_model_versions")
        .select("feature_schema")
        .eq("id", model.production_version_id ?? "")
        .eq("model_id", model.id)
        .maybeSingle();
      const schema = (version?.feature_schema ?? []) as { name?: string }[];
      return {
        checks: rows ?? [],
        sensitive_columns: model.sensitive_columns ?? [],
        favourable_label: model.favourable_label,
        candidates: schema.map((c) => c.name).filter((n): n is string => typeof n === "string"),
      };
    },
  );

/** Compare the most recent batch run's groups now. */
export const mlRunFairnessCheck = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), prediction_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; checks: MlFairnessRow[] } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: prediction } = await supabaseAdmin
        .from("ml_predictions")
        .select("model_id")
        .eq("id", data.prediction_id)
        .maybeSingle();
      if (!prediction) return { ok: false, error: "Prediction not found" };
      await loadModelForUser(prediction.model_id, userId);
      return await runFairnessCheck(data.prediction_id, userId, "ui");
    },
  );

/**
 * Ask the assistant which columns are worth comparing by.
 *
 * Owner-only, because it spends a model call against the owner's budget and
 * because acting on the answer is an owner's decision. The answer is a list to
 * tick, never a configuration.
 */
export const mlSuggestSensitiveColumns = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), model_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; suggestions: MlSensitiveSuggestion[] } | { ok: false; error: string }
    > => {
      const userId = await resolveCaller(data.access_token);
      await loadModelForUser(data.model_id, userId, { write: true });
      return await suggestSensitiveColumns(data.model_id, userId);
    },
  );

/** Read one measured check back in plain words. */
export const mlNarrateFairness = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), check_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({ data }): Promise<{ ok: true; narrative: string } | { ok: false; error: string }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: check } = await supabaseAdmin
        .from("ml_fairness_checks")
        .select("model_id")
        .eq("id", data.check_id)
        .maybeSingle();
      if (!check) return { ok: false, error: "Check not found" };
      await loadModelForUser(check.model_id, userId);
      return await narrateFairnessCheck(data.check_id, userId);
    },
  );

// ── Forecast versions for BI ─────────────────────────────────────────────────
import { listForecastVersionsForUser, type MlForecastVersionOption } from "./ml/forecast.server";
import { callerFailure } from "@/utils/callerLookup.server";
export type { MlForecastVersionOption };

/** Ready forecast versions the caller may attach to a BI chart. */
export const mlListForecastVersions = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<{ versions: MlForecastVersionOption[] }> => {
    const userId = await resolveCaller(data.access_token);
    return { versions: await listForecastVersionsForUser(userId) };
  });
