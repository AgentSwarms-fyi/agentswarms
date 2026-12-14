// Resolves the effective server-runtime configuration (the single settings row,
// with a few env overrides for deploy-time wiring) and the per-user capability
// check. Used by every /api/notebook/runtime/* route.
import os from "node:os";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { parseAllowedHost } from "@/lib/secretHosts";

import { runtimeSecretConfigured } from "./token.server";

export type RuntimeBackend = "docker" | "k8s" | "ecs" | "e2b";

export type RuntimeSettings = {
  enabled: boolean;
  requireGrant: boolean;
  backend: RuntimeBackend;
  image: string;
  maxSessionsPerUser: number;
  maxSessionsTotal: number;
  idleTtlMinutes: number;
  sessionMaxMinutes: number;
  cellTimeoutSeconds: number;
  cpuLimit: string;
  memLimitMb: number;
  batchCpuLimit: string;
  batchMemLimitMb: number;
  batchMaxMinutes: number;
  egressAllowlist: string[];
  /** Writable tmpfs per sandbox (~/.local and ~/work), in MB. */
  sandboxTmpfsMb: number;
};

// The Spark engine's own settings — provider, endpoint and image — live in
// @/utils/etl/sparkCluster.server, next to the code that acts on them. Its
// per-run cluster SIZES resolve here with the other numbers (R653), so the
// page says where each one comes from, as it does for the rest.

/**
 * Compute limits that are NOT about the notebook sandbox — the in-process
 * lakehouse engine and ETL throughput — resolved the same way: the settings
 * row wins, then the environment variable, then the built-in default.
 *
 * They live in the runtime settings row because that is the one place an
 * operator already goes to say how much of the host this deployment may use.
 */
export type PlatformResourceSettings = {
  lakehouseMemoryLimit: string;
  lakehouseThreads: number;
  /** Longest a SELECT run from the Lakehouse editor may take, in seconds (R699). */
  lakehouseQueryTimeoutSeconds: number;
  /** Longest a write run from the Lakehouse editor may take, in seconds (R699). */
  lakehouseWriteTimeoutSeconds: number;
  etlMaxConcurrentRunsPerUser: number;
  etlPipelinesPerSweep: number;
  /** Rows one training run reads; larger tables are reservoir-sampled. */
  mlTrainMaxRows: number;
  mlTrainTimeBudgetMinutes: number;
  mlTrainMemLimitMb: number;
  mlServeMemLimitMb: number;
  mlMaxConcurrentTrainingsPerUser: number;
  mlPredictMaxRows: number;
  /** GPUs requested per training sandbox; 0 = none. */
  mlTrainGpus: number;
  /**
   * Sandboxes one training job spreads its candidate search across. 1 is the
   * old behaviour. The runtime's own per-user session limit is the ceiling
   * that actually bites, so a job takes fewer workers rather than failing to
   * start them.
   */
  mlTrainWorkers: number;
  /** PSI above which a batch prediction raises a drift notification. */
  mlDriftAlertPsi: number;
  /**
   * How much worse than its training metric a model may score against real
   * outcomes before an evaluation raises one.
   *
   * A ratio, not a metric value, so one number reads the same for an f1 that
   * should go up and an RMSE that should go down.
   */
  mlDecayAlertRatio: number;
  mlCvMinHoldoutRows: number;
  /** Rows a worker must still get before a dataset is split across containers. */
  mlParallelMinRows: number;
  /**
   * Selection-rate ratio below which a fairness check asks for review.
   *
   * Four fifths is the US EEOC guideline's rule of thumb, not a law and not
   * the standard everywhere — a default, so a deployment may hold itself to
   * more.
   */
  mlFairnessMinRatio: number;
  /** Largest artifact (MB) a notebook run may upload into the lake bucket. */
  mlArtifactMaxMb: number;
  /** Warm inference endpoints one user may hold open. */
  mlMaxDeploymentsPerUser: number;
  /** Warm inference endpoints this instance may hold open. */
  mlMaxDeploymentsTotal: number;
  /** Calls a minute one ML API key may make (/api/ml/*). R550: settable on the page. */
  mlApiRateLimitPerMin: number;
  /** Prediction runs one accuracy sweep re-measures. */
  mlEvaluationsPerSweep: number;
  /** Rows one request may have explained, and the features listed for each. */
  mlExplainMaxRows: number;
  mlExplainTopK: number;
  /** Rows a batch may have reason codes written for, the codes per row, and rows explained together. */
  mlExplainBatchMaxRows: number;
  mlExplainBatchTopK: number;
  mlExplainChunkRows: number;
  /** Requests a minute one copy of a warm endpoint is sized for, and seconds between two resizes. */
  mlServeTargetRpmPerReplica: number;
  mlServeScaleCooldownSeconds: number;
  /** Largest MLflow model (MB) an import accepts, 1 to 4096. */
  mlImportMaxMb: number;
  /** Calls a minute one AI-gateway key may make unless it sets its own. */
  gatewayRateLimitPerMin: number;
  /** provider/model entries every gateway call may fall back to, after the key's chain. */
  gatewayFallbackModels: string[];
  /** Rows one metrics API query (/api/v1/metrics/query) may return. */
  gatewayMetricsMaxRows: number;
  /** Cosine similarity a cached question must reach before its answer is reused. */
  gatewayCacheSimilarity: number;
  /** Hours a cached gateway answer stays reusable. */
  gatewayCacheTtlHours: number;
  /** Above this temperature a turn is never served from, or written to, the cache. */
  gatewayCacheMaxTemperature: number;
  /** Due data monitors one scheduler sweep runs. */
  dataMonitorsPerSweep: number;
  /** Most non-empty cells one Sheets grid sheet may hold. */
  sheetsMaxCells: number;
  /** Rows a Sheets table sheet fetches from the lakehouse per page. */
  sheetsPageRows: number;
  /** Largest file (MB) a Sheets upload may bring into the lakehouse. */
  sheetsUploadMaxMb: number;
  /** Most sheets one Sheets file import brings in. */
  sheetsImportMaxSheets: number;
  /** Most rows of a table sheet written into a downloaded workbook. */
  sheetsExportMaxRows: number;
  /** The least time between two automatic versions of a Sheets workbook (taken as people save); named versions and the one before a restore are not limited. */
  sheetsVersionIntervalMinutes: number;
  /** Automatic versions kept per Sheets workbook; older ones are pruned first, named ones are kept. */
  sheetsVersionsMax: number;
  /** provider/model the Sheets assistant and Fill with AI call; null = the instance default model. */
  sheetsAssistModel: string | null;
  /** Model calls one person's Sheets assistant and Fill with AI may make in a minute. */
  sheetsAssistPerMinute: number;
  /** Most rows one Fill with AI in Sheets works through. */
  sheetsAiFillMaxRows: number;
  /** Standard deviations from the learned baseline beyond which a volume check alerts. */
  dataMonitorAnomalySigma: number;
  /** Model calls one SQL statement may make through ai_* functions. */
  aiSqlMaxCallsPerStatement: number;
  /** provider/model an ai_* function uses when the statement names none; null = the instance default model. */
  aiSqlDefaultModel: string | null;
  /** Days an ai_* answer is reused before the model is asked again. */
  aiSqlCacheTtlDays: number;
  /** Hosts remote functions may call (`*.example.com` for its subdomains); empty = the feature is off. */
  remoteFunctionHosts: string[];
  /** Values one SQL statement may send to remote functions (distinct inputs; cached answers are free). */
  remoteFunctionMaxRowsPerStatement: number;
  /** provider/model that reads scanned pages and images on knowledge-base upload; null = the instance default model. */
  documentVisionModel: string | null;
  /** Pages one uploaded document may have read by the vision model. */
  documentVisionMaxPages: number;
  /** Per-run Spark cluster on Kubernetes: executor pods, cores and memory each, and driver memory. */
  sparkExecutors: number;
  sparkExecutorCores: number;
  sparkExecutorMemMb: number;
  sparkDriverMemMb: number;
};

/** A stored override only counts when it is a usable positive number. */
function positive(v: number | null | undefined): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : undefined;
}

/** The remote function hosts as typed, each entry checked; one that is not a host is dropped. */
function remoteHosts(text: string): string[] {
  const out: string[] = [];
  for (const entry of text.split(/[\s,]+/)) {
    if (!entry) continue;
    const p = parseAllowedHost(entry);
    if (p.ok && !out.includes(p.host)) out.push(p.host);
  }
  return out;
}

function envInt(name: string): number | undefined {
  const n = Number(process.env[name]?.trim());
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined;
}

/**
 * The compute knobs, resolved. Deliberately NOT capped here: an operator who
 * has bought a 64-core machine is allowed to use it, and a ceiling written
 * into the code is a ceiling nobody can raise without a release. The admin UI
 * shows what the host actually has and warns when a value exceeds it, which
 * informs the decision instead of overriding it.
 */
const nonNegative = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
const positiveNum = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
/** A decimal knob (a PSI threshold), read like envInt but not truncated. */
function envNum(name: string): number | undefined {
  const raw = process.env[name];
  const n = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * A decimal knob whose zero is a real setting rather than an unset one.
 *
 * The cache's temperature ceiling is the case: 0 means only a fully
 * deterministic turn may be cached, which is the strictest an operator can
 * ask for, and reading it as "unset" would silently loosen it to the default.
 */
function envNumZeroOk(name: string): number | undefined {
  const raw = process.env[name];
  const n = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** An import cap is 1 to 4096 MB; anything else is unset. */
const importMb = (n: number | undefined) => (n !== undefined && n <= 4096 ? n : undefined);

/**
 * The settings above that an operator may set on the page OR in the
 * environment, by column (R550). The page shows each one's value in force and
 * where it came from, so a value set in .env is never shown as the built-in
 * default — and, because the page saves only what was changed, never written
 * over by a save that did not touch it.
 */
export const ENV_BACKED_SETTINGS = [
  "lakehouse_threads",
  "lakehouse_query_timeout_seconds",
  "lakehouse_write_timeout_seconds",
  "etl_max_concurrent_runs_per_user",
  "etl_pipelines_per_sweep",
  "ml_train_max_rows",
  "ml_train_time_budget_minutes",
  "ml_train_mem_limit_mb",
  "ml_serve_mem_limit_mb",
  "ml_max_concurrent_trainings_per_user",
  "ml_predict_max_rows",
  "ml_train_gpus",
  "ml_train_workers",
  "ml_drift_alert_psi",
  "ml_decay_alert_ratio",
  "ml_cv_min_holdout_rows",
  "ml_parallel_min_rows",
  "ml_fairness_min_ratio",
  "ml_artifact_max_mb",
  "ml_max_deployments_per_user",
  "ml_max_deployments_total",
  "ml_api_rate_limit_per_min",
  "ml_evaluations_per_sweep",
  "ml_explain_max_rows",
  "ml_explain_top_k",
  "ml_explain_batch_max_rows",
  "ml_explain_batch_top_k",
  "ml_explain_chunk_rows",
  "ml_serve_target_rpm_per_replica",
  "ml_serve_scale_cooldown_seconds",
  "ml_import_max_mb",
  "gateway_rate_limit_per_min",
  "gateway_metrics_max_rows",
  "gateway_cache_similarity",
  "gateway_cache_ttl_hours",
  "gateway_cache_max_temperature",
  "data_monitors_per_sweep",
  "data_monitor_anomaly_sigma",
  "sheets_max_cells",
  "sheets_page_rows",
  "sheets_upload_max_mb",
  "sheets_import_max_sheets",
  "sheets_export_max_rows",
  "sheets_version_interval_minutes",
  "sheets_versions_max",
  "sheets_assist_per_minute",
  "sheets_ai_fill_max_rows",
  "ai_sql_max_calls_per_statement",
  "ai_sql_cache_ttl_days",
  "remote_function_max_rows_per_statement",
  "document_vision_max_pages",
  // R653: the page showed their built-in values while SPARK_EXECUTORS and the
  // rest sized every run, with no way to tell, and no Reset once saved.
  "spark_executors",
  "spark_executor_cores",
  "spark_executor_mem_mb",
  "spark_driver_mem_mb",
] as const;
export type EnvBackedSetting = (typeof ENV_BACKED_SETTINGS)[number];

/**
 * Settings whose variable was renamed when what they limit grew (R690). The
 * old name is still read, after the new one, so an install that set it keeps
 * its value.
 */
const RENAMED_ENV: Partial<Record<EnvBackedSetting, { now: string; was: string }>> = {
  sheets_upload_max_mb: { now: "LAKEHOUSE_UPLOAD_MAX_MB", was: "SHEETS_UPLOAD_MAX_MB" },
};

/** The environment variable behind a setting: its column upper-cased, gateway ones prefixed AI_. */
export function settingEnvName(column: EnvBackedSetting): string {
  const renamed = RENAMED_ENV[column];
  if (renamed) return renamed.now;
  const name = column.toUpperCase();
  return name.startsWith("GATEWAY_") ? `AI_${name}` : name;
}

/** The resolved field a column feeds: its name in camelCase. */
export function settingKey(column: EnvBackedSetting): keyof PlatformResourceSettings {
  return column.replace(/_([a-z])/g, (_, c: string) =>
    c.toUpperCase(),
  ) as keyof PlatformResourceSettings;
}

export type SettingSource = "saved" | "env" | "default";

/** The one setting whose 0 in the environment is a value the resolver takes. */
const ZERO_IS_A_VALUE = new Set<EnvBackedSetting>(["gateway_cache_max_temperature"]);

/**
 * Where each setting's value in force comes from: saved on the page, the
 * environment, or the built-in default. An environment value only counts when
 * it is a number the resolver above would take.
 */
export function settingSources(
  row: Record<string, unknown> | null,
  env: NodeJS.ProcessEnv = process.env,
): Record<EnvBackedSetting, SettingSource> {
  const out = {} as Record<EnvBackedSetting, SettingSource>;
  for (const column of ENV_BACKED_SETTINGS) {
    const saved = row?.[column];
    const was = RENAMED_ENV[column]?.was;
    const raw = env[settingEnvName(column)]?.trim() || (was ? env[was]?.trim() : undefined);
    const n = raw ? Number(raw) : Number.NaN;
    out[column] =
      saved !== null && saved !== undefined
        ? "saved"
        : Number.isFinite(n) && (n > 0 || (n === 0 && ZERO_IS_A_VALUE.has(column)))
          ? "env"
          : "default";
  }
  return out;
}

export async function getPlatformResources(): Promise<PlatformResourceSettings> {
  // "*", not a column list (R550): a list naming a column a pending migration
  // adds fails the whole read, and every saved value then silently fell back
  // to the environment. "*" returns what exists; a missing column is unset.
  const { data } = await supabaseAdmin
    .from("notebook_runtime_settings")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  return resolvePlatformResources(data);
}

type SettingsRow = Database["public"]["Tables"]["notebook_runtime_settings"]["Row"];

/**
 * The settings in force for a stored row: saved, then the environment, then
 * built in. With no row, what they would be without anything saved on the
 * page, which the page shows beside a saved value it may reset (R550).
 */
export function resolvePlatformResources(
  data: Partial<SettingsRow> | null | undefined,
): PlatformResourceSettings {
  return {
    lakehouseMemoryLimit:
      data?.lakehouse_memory_limit?.trim() || process.env.LAKEHOUSE_MEMORY_LIMIT?.trim() || "2GB",
    lakehouseThreads: positive(data?.lakehouse_threads) ?? envInt("LAKEHOUSE_THREADS") ?? 4,
    // R699: the editor runs a statement on the server and checks on it, so
    // neither limit is bound by a request any more. Ten minutes covers a heavy
    // read over billions of rows; two hours covers building such a table.
    // Unlike the compute knobs these ARE capped, at a day, because a timer
    // past 2^31 ms (24.8 days) fires at once in Node: a huge value in .env
    // would have stopped every statement the moment it started.
    lakehouseQueryTimeoutSeconds: Math.min(
      positive(data?.lakehouse_query_timeout_seconds) ??
        envInt("LAKEHOUSE_QUERY_TIMEOUT_SECONDS") ??
        600,
      86_400,
    ),
    lakehouseWriteTimeoutSeconds: Math.min(
      positive(data?.lakehouse_write_timeout_seconds) ??
        envInt("LAKEHOUSE_WRITE_TIMEOUT_SECONDS") ??
        7200,
      86_400,
    ),
    etlMaxConcurrentRunsPerUser:
      positive(data?.etl_max_concurrent_runs_per_user) ??
      envInt("ETL_MAX_CONCURRENT_RUNS_PER_USER") ??
      3,
    etlPipelinesPerSweep:
      positive(data?.etl_pipelines_per_sweep) ?? envInt("ETL_PIPELINES_PER_SWEEP") ?? 3,
    // Machine learning. Generous by default and, like everything above,
    // uncapped: a large VM is allowed to train on all of its rows.
    mlTrainMaxRows: positive(data?.ml_train_max_rows) ?? envInt("ML_TRAIN_MAX_ROWS") ?? 2_000_000,
    mlTrainTimeBudgetMinutes:
      positive(data?.ml_train_time_budget_minutes) ?? envInt("ML_TRAIN_TIME_BUDGET_MINUTES") ?? 30,
    mlTrainMemLimitMb:
      positive(data?.ml_train_mem_limit_mb) ?? envInt("ML_TRAIN_MEM_LIMIT_MB") ?? 8192,
    // SERVING IS NOT TRAINING. A scorer holds one fitted model resident and
    // answers requests — measured at 169 MiB against the 8 GiB it used to
    // inherit from the training budget. The number matters on Kubernetes,
    // where a namespace ResourceQuota counts this per copy and therefore
    // decides how many copies fit. The default leaves room for the largest
    // artifact the platform accepts (ml_artifact_max_mb, 512 MB) unpickled.
    mlServeMemLimitMb:
      positive(data?.ml_serve_mem_limit_mb) ?? envInt("ML_SERVE_MEM_LIMIT_MB") ?? 2048,
    mlMaxConcurrentTrainingsPerUser:
      positive(data?.ml_max_concurrent_trainings_per_user) ??
      envInt("ML_MAX_CONCURRENT_TRAININGS_PER_USER") ??
      2,
    mlPredictMaxRows:
      positive(data?.ml_predict_max_rows) ?? envInt("ML_PREDICT_MAX_ROWS") ?? 5_000_000,
    mlTrainGpus: nonNegative(data?.ml_train_gpus) ?? envInt("ML_TRAIN_GPUS") ?? 0,
    mlTrainWorkers: positive(data?.ml_train_workers) ?? envInt("ML_TRAIN_WORKERS") ?? 1,
    mlDriftAlertPsi: positiveNum(data?.ml_drift_alert_psi) ?? envNum("ML_DRIFT_ALERT_PSI") ?? 0.25,
    // Ten per cent worse than the validation score. Uncapped like the rest:
    // what counts as "worse enough to tell somebody" belongs to the model's
    // job, not to this platform.
    mlDecayAlertRatio:
      positiveNum(data?.ml_decay_alert_ratio) ?? envNum("ML_DECAY_ALERT_RATIO") ?? 0.1,
    mlCvMinHoldoutRows:
      positive(data?.ml_cv_min_holdout_rows) ?? envInt("ML_CV_MIN_HOLDOUT_ROWS") ?? 2000,
    mlParallelMinRows:
      positive(data?.ml_parallel_min_rows) ?? envInt("ML_PARALLEL_MIN_ROWS") ?? 25_000,
    mlFairnessMinRatio:
      positiveNum(data?.ml_fairness_min_ratio) ?? envNum("ML_FAIRNESS_MIN_RATIO") ?? 0.8,
    // A notebook's model reaches the lake through the app, so this bounds one
    // upload. Uncapped like the rest: a large VM may keep a large model.
    mlArtifactMaxMb: positive(data?.ml_artifact_max_mb) ?? envInt("ML_ARTIFACT_MAX_MB") ?? 512,
    // A warm scorer costs its memory whether or not anyone is scoring, which
    // is why these are small by default and a per-endpoint idle timer takes
    // one down when it stops earning that memory.
    mlMaxDeploymentsPerUser:
      positive(data?.ml_max_deployments_per_user) ?? envInt("ML_MAX_DEPLOYMENTS_PER_USER") ?? 2,
    mlMaxDeploymentsTotal:
      positive(data?.ml_max_deployments_total) ?? envInt("ML_MAX_DEPLOYMENTS_TOTAL") ?? 10,
    // R550: these were read from the environment alone, so changing one meant
    // a redeploy. Saved on the page they win; unset, the environment, then the
    // built-in value, exactly as before.
    mlApiRateLimitPerMin:
      positive(data?.ml_api_rate_limit_per_min) ?? envInt("ML_API_RATE_LIMIT_PER_MIN") ?? 60,
    mlEvaluationsPerSweep:
      positive(data?.ml_evaluations_per_sweep) ?? envInt("ML_EVALUATIONS_PER_SWEEP") ?? 20,
    mlExplainMaxRows: positive(data?.ml_explain_max_rows) ?? envInt("ML_EXPLAIN_MAX_ROWS") ?? 20,
    mlExplainTopK: positive(data?.ml_explain_top_k) ?? envInt("ML_EXPLAIN_TOP_K") ?? 8,
    mlExplainBatchMaxRows:
      positive(data?.ml_explain_batch_max_rows) ?? envInt("ML_EXPLAIN_BATCH_MAX_ROWS") ?? 50_000,
    mlExplainBatchTopK:
      positive(data?.ml_explain_batch_top_k) ?? envInt("ML_EXPLAIN_BATCH_TOP_K") ?? 3,
    mlExplainChunkRows:
      positive(data?.ml_explain_chunk_rows) ?? envInt("ML_EXPLAIN_CHUNK_ROWS") ?? 2000,
    mlServeTargetRpmPerReplica:
      positive(data?.ml_serve_target_rpm_per_replica) ??
      envInt("ML_SERVE_TARGET_RPM_PER_REPLICA") ??
      120,
    mlServeScaleCooldownSeconds:
      positive(data?.ml_serve_scale_cooldown_seconds) ??
      envInt("ML_SERVE_SCALE_COOLDOWN_SECONDS") ??
      180,
    mlImportMaxMb:
      importMb(positive(data?.ml_import_max_mb)) ?? importMb(envInt("ML_IMPORT_MAX_MB")) ?? 500,
    gatewayRateLimitPerMin:
      positive(data?.gateway_rate_limit_per_min) ?? envInt("AI_GATEWAY_RATE_LIMIT_PER_MIN") ?? 60,
    gatewayMetricsMaxRows:
      positive(data?.gateway_metrics_max_rows) ?? envInt("AI_GATEWAY_METRICS_MAX_ROWS") ?? 10000,
    // 0.97 is deliberately high. Two questions a cosine hair apart can still
    // want different answers ("revenue in 2025" against "revenue in 2024"),
    // and a cache that answers the wrong one is worse than one that misses.
    gatewayCacheSimilarity:
      positiveNum(Number(data?.gateway_cache_similarity ?? Number.NaN)) ??
      envNum("AI_GATEWAY_CACHE_SIMILARITY") ??
      0.97,
    gatewayCacheTtlHours:
      positive(data?.gateway_cache_ttl_hours) ?? envInt("AI_GATEWAY_CACHE_TTL_HOURS") ?? 24,
    gatewayCacheMaxTemperature:
      nonNegative(Number(data?.gateway_cache_max_temperature ?? Number.NaN)) ??
      envNumZeroOk("AI_GATEWAY_CACHE_MAX_TEMPERATURE") ??
      0.3,
    gatewayFallbackModels: Array.isArray(data?.gateway_fallback_models)
      ? data.gateway_fallback_models.filter(
          (s): s is string => typeof s === "string" && s.trim() !== "",
        )
      : envGatewayFallbackModels(),
    dataMonitorsPerSweep:
      positive(data?.data_monitors_per_sweep) ?? envInt("DATA_MONITORS_PER_SWEEP") ?? 20,
    dataMonitorAnomalySigma:
      positiveNum(data?.data_monitor_anomaly_sigma) ?? envNum("DATA_MONITOR_ANOMALY_SIGMA") ?? 3,
    sheetsMaxCells: positive(data?.sheets_max_cells) ?? envInt("SHEETS_MAX_CELLS") ?? 200_000,
    sheetsPageRows: positive(data?.sheets_page_rows) ?? envInt("SHEETS_PAGE_ROWS") ?? 500,
    // R690: every upload into the lakehouse (Sheets, the Lakehouse page, the
    // Data Catalog), streamed to disk, so 1 GB costs no memory. The column and
    // the old variable keep the Sheets name the setting was born with.
    sheetsUploadMaxMb:
      positive(data?.sheets_upload_max_mb) ??
      envInt("LAKEHOUSE_UPLOAD_MAX_MB") ??
      envInt("SHEETS_UPLOAD_MAX_MB") ??
      1024,
    sheetsImportMaxSheets:
      positive(data?.sheets_import_max_sheets) ?? envInt("SHEETS_IMPORT_MAX_SHEETS") ?? 100,
    sheetsExportMaxRows:
      positive(data?.sheets_export_max_rows) ?? envInt("SHEETS_EXPORT_MAX_ROWS") ?? 100_000,
    sheetsVersionIntervalMinutes:
      positive(data?.sheets_version_interval_minutes) ??
      envInt("SHEETS_VERSION_INTERVAL_MINUTES") ??
      30,
    sheetsVersionsMax: positive(data?.sheets_versions_max) ?? envInt("SHEETS_VERSIONS_MAX") ?? 50,
    // Section models are set here or not at all: an unset one runs on the
    // instance default model (Admin → Developer runtime → AI services → Default model), which
    // replaced the env variables these used to fall back to.
    sheetsAssistModel:
      (typeof data?.sheets_assist_model === "string" && data.sheets_assist_model.trim()) || null,
    sheetsAssistPerMinute:
      positive(data?.sheets_assist_per_minute) ?? envInt("SHEETS_ASSIST_PER_MINUTE") ?? 30,
    sheetsAiFillMaxRows:
      positive(data?.sheets_ai_fill_max_rows) ?? envInt("SHEETS_AI_FILL_MAX_ROWS") ?? 2000,
    aiSqlMaxCallsPerStatement:
      positive(data?.ai_sql_max_calls_per_statement) ??
      envInt("AI_SQL_MAX_CALLS_PER_STATEMENT") ??
      200,
    aiSqlDefaultModel:
      (typeof data?.ai_sql_default_model === "string" && data.ai_sql_default_model.trim()) || null,
    aiSqlCacheTtlDays:
      positive(data?.ai_sql_cache_ttl_days) ?? envInt("AI_SQL_CACHE_TTL_DAYS") ?? 30,
    // A list saved on the page wins; none saved reads the environment
    // (SQL round 6). A bad entry is dropped, never widened.
    remoteFunctionHosts: remoteHosts(
      (typeof data?.remote_function_hosts === "string" && data.remote_function_hosts.trim()) ||
        (process.env.REMOTE_FUNCTION_HOSTS ?? ""),
    ),
    remoteFunctionMaxRowsPerStatement:
      positive(data?.remote_function_max_rows_per_statement) ??
      envInt("REMOTE_FUNCTION_MAX_ROWS_PER_STATEMENT") ??
      1000,
    documentVisionModel:
      (typeof data?.document_vision_model === "string" && data.document_vision_model.trim()) ||
      null,
    documentVisionMaxPages:
      positive(data?.document_vision_max_pages) ?? envInt("DOCUMENT_VISION_MAX_PAGES") ?? 200,
    sparkExecutors: positive(data?.spark_executors) ?? envInt("SPARK_EXECUTORS") ?? 2,
    sparkExecutorCores: positive(data?.spark_executor_cores) ?? envInt("SPARK_EXECUTOR_CORES") ?? 1,
    sparkExecutorMemMb:
      positive(data?.spark_executor_mem_mb) ?? envInt("SPARK_EXECUTOR_MEM_MB") ?? 2048,
    sparkDriverMemMb: positive(data?.spark_driver_mem_mb) ?? envInt("SPARK_DRIVER_MEM_MB") ?? 2048,
  };
}

/**
 * What this host actually has, so the admin UI can size against reality rather
 * than against a number someone guessed. In a container these report the
 * cgroup's view where the runtime exposes it, and the host's otherwise — which
 * is why the UI presents them as guidance, not as a limit.
 *
 * `cpus` uses availableParallelism rather than os.cpus().length: the latter
 * reports the MACHINE even under a CPU quota (measured: 8 inside a --cpus=2
 * container), which would have had the admin page sizing against cores this
 * deployment is not allowed to use.
 *
 * `workers` is how many app PROCESSES exist, published by server.mjs rather
 * than re-derived here so the two can never disagree. It matters because
 * per-process resources — the lakehouse engine above all — are charged once per
 * worker, not once per host. Absent under `vite dev`, where the answer is 1.
 */
export function hostResources(): { cpus: number; totalMemMb: number; workers: number } {
  const declared = Number(process.env.AGENTSWARMS_WORKERS);
  return {
    cpus: Math.max(1, os.availableParallelism?.() ?? os.cpus()?.length ?? 1),
    totalMemMb: Math.max(1, Math.round(os.totalmem() / (1024 * 1024))),
    workers: Number.isFinite(declared) && declared >= 1 ? Math.trunc(declared) : 1,
  };
}

function envBool(name: string, env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  // An empty value is no setting (R647). .env.example ships
  // NOTEBOOK_RUNTIME_ENABLED="" and every installer copies it; an empty value
  // read as "off" and beat the switch on Admin → Developer runtime.
  const v = env[name]?.trim();
  if (!v) return undefined;
  return v === "1" || v.toLowerCase() === "true";
}

/**
 * What the server's environment pins on the Runtime tab (R647). Each of these
 * wins over the value saved on the page, so the page has to say so: on
 * Compose, NOTEBOOK_RUNTIME_IMAGE is always set (to this release's kernel
 * image), and the Kernel image field was saved and never used.
 */
/**
 * AI_GATEWAY_FALLBACK_MODELS as a list. It applies until the Gateway fallback
 * chain under Admin -> Developer runtime is first saved; that box read empty,
 * with "Empty = none" under it, while this chain answered calls (R651).
 */
export function envGatewayFallbackModels(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.AI_GATEWAY_FALLBACK_MODELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function runtimeEnvOverrides(env: NodeJS.ProcessEnv = process.env): {
  enabled: boolean | null;
  backend: string | null;
  image: string | null;
} {
  return {
    enabled: envBool("NOTEBOOK_RUNTIME_ENABLED", env) ?? null,
    backend: env.NOTEBOOK_RUNTIME_BACKEND?.trim() || null,
    image: env.NOTEBOOK_RUNTIME_IMAGE?.trim() || null,
  };
}

/**
 * Effective settings = the DB row, with optional env overrides for the pieces an
 * operator may want to pin per-environment. The runtime is only truly usable
 * when a signing secret is also configured (so tokens can be minted).
 */
export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  const { data, error } = await supabaseAdmin
    .from("notebook_runtime_settings")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  // FOUND IN R249. Every field below falls back to a default when the row is
  // absent, which is right for a fresh install and wrong for a read that
  // failed: `require_grant ?? false` opened server kernels to EVERY user on a
  // deployment that requires a grant (whenever NOTEBOOK_RUNTIME_ENABLED keeps
  // the runtime on), and the session limits and idle TTL fell back to the
  // defaults - which the idle reaper then applied to live kernels. A settings
  // row that could not be read is not a missing one. Every caller already
  // handles a throw: session start refuses, and the reaper skips its pass.
  if (error) throw new Error(`Could not read the developer runtime settings: ${error.message}`);

  const envEnabled = envBool("NOTEBOOK_RUNTIME_ENABLED");
  const pinned = runtimeEnvOverrides();
  const backend = (pinned.backend || data?.backend || "docker") as RuntimeBackend;

  return {
    enabled:
      (envEnabled ?? data?.server_runtime_enabled ?? false) && (await runtimeSecretConfigured()),
    requireGrant: data?.require_grant ?? false,
    backend,
    image: pinned.image || data?.default_image || "ghcr.io/agentswarms-fyi/notebook-runtime:local",
    maxSessionsPerUser: data?.max_sessions_per_user ?? 3,
    maxSessionsTotal: data?.max_sessions_total ?? 50,
    idleTtlMinutes: data?.idle_ttl_minutes ?? 30,
    sessionMaxMinutes: data?.session_max_minutes ?? 480,
    cellTimeoutSeconds: data?.cell_timeout_seconds ?? 120,
    cpuLimit: data?.cpu_limit ?? "1",
    memLimitMb: data?.mem_limit_mb ?? 2048,
    batchCpuLimit: data?.batch_cpu_limit ?? "2",
    batchMemLimitMb: data?.batch_mem_limit_mb ?? 4096,
    batchMaxMinutes: data?.batch_max_minutes ?? 120,
    sandboxTmpfsMb: positive(data?.sandbox_tmpfs_mb) ?? 512,
    egressAllowlist: data?.egress_allowlist ?? [
      "pypi.org",
      "files.pythonhosted.org",
      "openrouter.ai",
      "api.openai.com",
    ],
  };
}

/**
 * May this user start a server kernel? Enabled + (open, superadmin, or granted).
 * Uses the SECURITY DEFINER helper so grant/settings reads don't depend on the
 * caller's own RLS.
 */
export async function canUseRuntime(userId: string): Promise<boolean> {
  const settings = await getRuntimeSettings();
  if (!settings.enabled) return false;
  if (!settings.requireGrant) return true;
  const { data, error } = await (
    supabaseAdmin as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: boolean | null; error: unknown }>;
    }
  ).rpc("can_use_notebook_runtime", { uid: userId });
  if (error) return false;
  return data === true;
}

/**
 * May this user run NOTEBOOK code on a server kernel, and if not, why.
 *
 * The one question every path that runs a user's notebook must ask (R96): the
 * interactive kernel route, a published notebook's API, a workflow's Notebook
 * step, and minting the key that publishes one. Platform sandboxes — ETL, ML
 * training and serving, Spark queries — are not notebooks and do not ask.
 */
export async function notebookRuntimeRefusal(userId: string) {
  const { runtimeRefusalFor } = await import("./refusal");
  const settings = await getRuntimeSettings();
  return runtimeRefusalFor({
    enabled: settings.enabled,
    permitted: settings.enabled && (await canUseRuntime(userId)),
  });
}

const LIVE_STATUSES = ["queued", "starting", "ready", "running", "stopping"];

/**
 * Count a user's live NOTEBOOK sessions (for the per-user concurrency cap).
 *
 * Published MCP servers are excluded on purpose: they are meant to sit there
 * for days, so counting them here would let one published server permanently
 * consume a notebook slot and lock the user out of the workspace.
 */
export async function countLiveSessions(userId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("kind", "service")
    .in("status", LIVE_STATUSES);
  return count ?? 0;
}

/** Count all live notebook sessions (for the instance-wide cap). */
export async function countLiveSessionsTotal(): Promise<number> {
  const { count } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id", { count: "exact", head: true })
    .neq("kind", "service")
    .in("status", LIVE_STATUSES);
  return count ?? 0;
}

/**
 * Caps for running MCP servers, which have their own budget.
 *
 * Env rather than columns on notebook_runtime_settings: these are a capacity
 * guard an operator sets once per deployment, not something worth another
 * settings migration and admin form.
 */
export function mcpServiceCaps(): { perUser: number; total: number } {
  // Read through envInt like every other knob here, so the settings checks
  // see them (both were missing from .env.example until the MCP docs pass).
  return {
    perUser: envInt("MCP_MAX_SERVERS_PER_USER") ?? 3,
    total: envInt("MCP_MAX_SERVERS_TOTAL") ?? 20,
  };
}

/** Count a user's running MCP servers. */
export async function countLiveServices(userId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", "service")
    // MCP servers only. A warm model scorer is also a service session, and
    // counting it here would spend an MCP slot on a model — and refuse an MCP
    // server because somebody deployed one.
    .not("mcp_app_id", "is", null)
    .in("status", LIVE_STATUSES);
  return count ?? 0;
}

/** Count all running MCP servers on the instance. */
export async function countLiveServicesTotal(): Promise<number> {
  const { count } = await supabaseAdmin
    .from("notebook_runtime_sessions")
    .select("id", { count: "exact", head: true })
    .eq("kind", "service")
    .not("mcp_app_id", "is", null)
    .in("status", LIVE_STATUSES);
  return count ?? 0;
}
