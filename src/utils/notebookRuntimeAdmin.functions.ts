// Server functions backing the Developer-runtime admin tab (/admin/iam →
// Runtime). Superadmin-gated; lets an operator enable the server runtime,
// tune limits and the egress allowlist, and manage who may use it — all from
// the UI instead of environment variables.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { EgressApplyResult } from "./notebookRuntime/egressApply.server";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSuperadmin } from "@/utils/iam.server";
import { parseModelSpec } from "@/utils/providers/defaultModel.server";
import { ensureRuntimeSecret, runtimeSecretConfigured } from "@/utils/notebookRuntime/token.server";
import { appInContainer, dockerBase, kernelNetwork } from "@/utils/notebookRuntime/docker.server";
import {
  ENV_BACKED_SETTINGS,
  envGatewayFallbackModels,
  resolvePlatformResources,
  runtimeEnvOverrides,
  settingEnvName,
  settingKey,
  settingSources,
  type EnvBackedSetting,
  type SettingSource,
} from "@/utils/notebookRuntime/config.server";
import { servingEnvView, type ServingEnvView } from "@/lib/servingEnv";
import { auditEvent } from "@/utils/audit.server";
import { settingsAuditChanges } from "@/lib/runtimeSettingsPatch";
import { sparkEnvView, type SparkProvider } from "@/utils/etl/sparkCluster.server";

export type NbRuntimeError = { ok: false; error: string };
export type { EnvBackedSetting, SettingSource } from "@/utils/notebookRuntime/config.server";
export type { ServingEnvView } from "@/lib/servingEnv";

export type NbRuntimeSettings = {
  server_runtime_enabled: boolean;
  require_grant: boolean;
  backend: string;
  default_image: string;
  max_sessions_per_user: number;
  max_sessions_total: number;
  idle_ttl_minutes: number;
  session_max_minutes: number;
  cell_timeout_seconds: number;
  cpu_limit: string;
  mem_limit_mb: number;
  batch_cpu_limit: string;
  batch_mem_limit_mb: number;
  lakehouse_memory_limit: string;
  lakehouse_threads: number;
  lakehouse_query_timeout_seconds: number;
  lakehouse_write_timeout_seconds: number;
  etl_max_concurrent_runs_per_user: number;
  etl_pipelines_per_sweep: number;
  ml_train_max_rows: number;
  ml_train_time_budget_minutes: number;
  ml_train_mem_limit_mb: number;
  ml_serve_mem_limit_mb: number;
  ml_max_concurrent_trainings_per_user: number;
  ml_predict_max_rows: number;
  ml_train_gpus: number;
  ml_train_workers: number;
  ml_drift_alert_psi: number;
  ml_decay_alert_ratio: number;
  ml_cv_min_holdout_rows: number;
  ml_parallel_min_rows: number;
  ml_fairness_min_ratio: number;
  ml_artifact_max_mb: number;
  ml_max_deployments_per_user: number;
  ml_max_deployments_total: number;
  ml_api_rate_limit_per_min: number;
  ml_evaluations_per_sweep: number;
  ml_explain_max_rows: number;
  ml_explain_top_k: number;
  ml_explain_batch_max_rows: number;
  ml_explain_batch_top_k: number;
  ml_explain_chunk_rows: number;
  ml_serve_target_rpm_per_replica: number;
  ml_serve_scale_cooldown_seconds: number;
  ml_import_max_mb: number;
  gateway_rate_limit_per_min: number;
  gateway_fallback_models: string[];
  gateway_metrics_max_rows: number;
  gateway_cache_similarity: number;
  gateway_cache_ttl_hours: number;
  gateway_cache_max_temperature: number;
  data_monitors_per_sweep: number;
  data_monitor_anomaly_sigma: number;
  sheets_max_cells: number;
  sheets_page_rows: number;
  sheets_upload_max_mb: number;
  sheets_import_max_sheets: number;
  sheets_export_max_rows: number;
  sheets_version_interval_minutes: number;
  sheets_versions_max: number;
  sheets_assist_model: string;
  sheets_assist_per_minute: number;
  sheets_ai_fill_max_rows: number;
  ai_sql_max_calls_per_statement: number;
  ai_sql_default_model: string;
  ai_sql_cache_ttl_days: number;
  /** Hosts remote functions may call, as saved ("" = the environment's list, then none). */
  remote_function_hosts: string;
  remote_function_max_rows_per_statement: number;
  document_vision_model: string;
  document_vision_max_pages: number;
  sandbox_tmpfs_mb: number;
  batch_max_minutes: number;
  egress_allowlist: string[];
  pip_allowed: boolean;
  spark_connect_url: string;
  /** Where a Spark-engine run's cluster comes from: shared, or one per run. */
  spark_provider: "static" | "k8s";
  spark_image: string;
  spark_executors: number;
  spark_executor_cores: number;
  spark_executor_mem_mb: number;
  spark_driver_mem_mb: number;
};

export type NbRuntimeGrant = {
  id: string;
  principal_type: string;
  principal_id: string;
  name: string;
};

export type NbRuntimeState = {
  ok: true;
  /** true when NOTEBOOK_RUNTIME_SECRET is set — required for the runtime to work */
  secretConfigured: boolean;
  settings: NbRuntimeSettings;
  grants: NbRuntimeGrant[];
  users: { id: string; email: string | null }[];
  groups: { id: string; name: string }[];
  /**
   * What THIS host reports. Shown beside the sizing fields so an operator sizes
   * against the machine they actually have — the point of removing the caps was
   * to let a big box be used, not to make the numbers meaningless.
   *
   * `workers` is how many app processes are running. Per-process settings (the
   * lakehouse engine especially) are charged once per worker, so without it the
   * page shows a per-machine budget for a per-process number.
   */
  host: { cpus: number; totalMemMb: number; workers: number };
  /**
   * NOTEBOOK_CELL_TIMEOUT_SECONDS as this server sees it, or null when unset.
   * When set, the gateway enforces it instead of the saved Cell timeout (R645),
   * so the field has to say so.
   */
  cellTimeoutEnvSeconds: number | null;
  /**
   * What the server's environment pins on the Runtime tab: NOTEBOOK_RUNTIME_ENABLED,
   * _BACKEND and _IMAGE, each null when unset. Each wins over the saved value
   * (R647), so the field under it says so.
   */
  runtimeEnv: { enabled: boolean | null; backend: string | null; image: string | null };
  /**
   * The chain AI_GATEWAY_FALLBACK_MODELS gives, while it is the one calls use:
   * the Gateway fallback chain has never been saved. Empty otherwise. The box
   * read empty, with "Empty = none" under it, while this chain answered (R651).
   */
  gatewayFallbackEnv: string[];
  /**
   * What the server's environment decides for the Spark engine where nothing
   * is saved here: SPARK_PROVIDER, SPARK_CONNECT_URL (a token in it masked)
   * and SPARK_IMAGE, each null where the page's value is in force or the
   * variable is unset (R653).
   */
  sparkEnv: { provider: SparkProvider | null; connectUrl: string | null; image: string | null };
  /**
   * Where each setting that may come from the page OR the environment takes
   * its value from (R550), the environment variable behind it, and what it
   * would be without the value saved here: what Reset puts back.
   */
  sources: Record<EnvBackedSetting, SettingSource>;
  /** Where each would come from without a value saved here: the environment, or built in. */
  fallbackSources: Record<EnvBackedSetting, SettingSource>;
  envNames: Record<EnvBackedSetting, string>;
  fallbacks: Record<EnvBackedSetting, number>;
  /** Serving and cluster settings only the server's environment sets, read-only here. */
  serving: ServingEnvView;
};

/**
 * A CPU allowance like "2", "0.5" or "12". The previous rule was
 * `z.string().min(1).max(16)` — a STRING LENGTH check, which accepted "banana"
 * and rejected nothing an operator would plausibly type. It never bounded the
 * value at all.
 */
/** LAKEHOUSE_THREADS as a usable number, or undefined when unset/garbage. */
function envThreads(): number | undefined {
  const n = Number(process.env.LAKEHOUSE_THREADS?.trim());
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined;
}

const positiveNumericString = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "Enter a number of cores, e.g. 4 or 0.5")
  .refine((v) => Number(v) > 0, "Must be greater than zero")
  .optional();

const DEFAULTS: NbRuntimeSettings = {
  server_runtime_enabled: false,
  require_grant: false,
  backend: "docker",
  default_image: "ghcr.io/agentswarms-fyi/notebook-runtime:local",
  max_sessions_per_user: 3,
  max_sessions_total: 50,
  idle_ttl_minutes: 30,
  session_max_minutes: 480,
  cell_timeout_seconds: 120,
  cpu_limit: "1",
  mem_limit_mb: 2048,
  batch_cpu_limit: "2",
  batch_mem_limit_mb: 4096,
  lakehouse_memory_limit: "2GB",
  lakehouse_threads: 4,
  lakehouse_query_timeout_seconds: 600,
  lakehouse_write_timeout_seconds: 7200,
  etl_max_concurrent_runs_per_user: 3,
  etl_pipelines_per_sweep: 3,
  ml_train_max_rows: 2000000,
  ml_train_time_budget_minutes: 30,
  ml_train_mem_limit_mb: 8192,
  ml_serve_mem_limit_mb: 2048,
  ml_max_concurrent_trainings_per_user: 2,
  ml_predict_max_rows: 5000000,
  ml_train_gpus: 0,
  ml_train_workers: 1,
  ml_drift_alert_psi: 0.25,
  ml_decay_alert_ratio: 0.1,
  ml_cv_min_holdout_rows: 2000,
  ml_parallel_min_rows: 25000,
  ml_fairness_min_ratio: 0.8,
  ml_artifact_max_mb: 512,
  ml_max_deployments_per_user: 2,
  ml_max_deployments_total: 10,
  ml_api_rate_limit_per_min: 60,
  ml_evaluations_per_sweep: 20,
  ml_explain_max_rows: 20,
  ml_explain_top_k: 8,
  ml_explain_batch_max_rows: 50000,
  ml_explain_batch_top_k: 3,
  ml_explain_chunk_rows: 2000,
  ml_serve_target_rpm_per_replica: 120,
  ml_serve_scale_cooldown_seconds: 180,
  ml_import_max_mb: 500,
  gateway_rate_limit_per_min: 60,
  gateway_fallback_models: [],
  gateway_metrics_max_rows: 10000,
  gateway_cache_similarity: 0.97,
  gateway_cache_ttl_hours: 24,
  gateway_cache_max_temperature: 0.3,
  data_monitors_per_sweep: 20,
  data_monitor_anomaly_sigma: 3,
  sheets_max_cells: 200_000,
  sheets_page_rows: 500,
  sheets_upload_max_mb: 1024,
  sheets_import_max_sheets: 100,
  sheets_export_max_rows: 100_000,
  sheets_version_interval_minutes: 30,
  sheets_versions_max: 50,
  sheets_assist_model: "",
  sheets_assist_per_minute: 30,
  sheets_ai_fill_max_rows: 2000,
  ai_sql_max_calls_per_statement: 200,
  ai_sql_default_model: "",
  ai_sql_cache_ttl_days: 30,
  remote_function_hosts: "",
  remote_function_max_rows_per_statement: 1000,
  document_vision_model: "",
  document_vision_max_pages: 200,
  sandbox_tmpfs_mb: 512,
  batch_max_minutes: 120,
  egress_allowlist: ["pypi.org", "files.pythonhosted.org", "openrouter.ai", "api.openai.com"],
  pip_allowed: true,
  spark_connect_url: "",
  spark_provider: "static",
  spark_image: "",
  spark_executors: 2,
  spark_executor_cores: 1,
  spark_executor_mem_mb: 2048,
  spark_driver_mem_mb: 2048,
};

export const nbRuntimeGetState = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<NbRuntimeError | NbRuntimeState> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    const { hostResources } = await import("@/utils/notebookRuntime/config.server");
    const [settingsRes, grantsRes, groupsRes, usersRes] = await Promise.all([
      supabaseAdmin.from("notebook_runtime_settings").select("*").eq("id", true).maybeSingle(),
      supabaseAdmin.from("notebook_runtime_grants").select("id, principal_type, principal_id"),
      supabaseAdmin.from("iam_groups").select("id, name"),
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
    ]);

    const row = settingsRes.data;
    const settings: NbRuntimeSettings = row
      ? {
          server_runtime_enabled: row.server_runtime_enabled,
          require_grant: row.require_grant,
          backend: row.backend,
          default_image: row.default_image,
          max_sessions_per_user: row.max_sessions_per_user,
          max_sessions_total: row.max_sessions_total,
          idle_ttl_minutes: row.idle_ttl_minutes,
          session_max_minutes: row.session_max_minutes,
          cell_timeout_seconds: row.cell_timeout_seconds,
          cpu_limit: row.cpu_limit,
          mem_limit_mb: row.mem_limit_mb,
          batch_cpu_limit: row.batch_cpu_limit,
          batch_mem_limit_mb: row.batch_mem_limit_mb,
          // NULL means "not overridden" — show the value actually in force so
          // the field is never blank and never lies about what is running.
          lakehouse_memory_limit:
            row.lakehouse_memory_limit ?? process.env.LAKEHOUSE_MEMORY_LIMIT?.trim() ?? "2GB",
          lakehouse_threads: row.lakehouse_threads ?? envThreads() ?? 4,
          lakehouse_query_timeout_seconds: row.lakehouse_query_timeout_seconds ?? 600,
          lakehouse_write_timeout_seconds: row.lakehouse_write_timeout_seconds ?? 7200,
          etl_max_concurrent_runs_per_user: row.etl_max_concurrent_runs_per_user ?? 3,
          etl_pipelines_per_sweep: row.etl_pipelines_per_sweep ?? 3,
          ml_train_max_rows: row.ml_train_max_rows ?? 2000000,
          ml_train_time_budget_minutes: row.ml_train_time_budget_minutes ?? 30,
          ml_train_mem_limit_mb: row.ml_train_mem_limit_mb ?? 8192,
          ml_serve_mem_limit_mb: row.ml_serve_mem_limit_mb ?? 2048,
          ml_max_concurrent_trainings_per_user: row.ml_max_concurrent_trainings_per_user ?? 2,
          ml_predict_max_rows: row.ml_predict_max_rows ?? 5000000,
          ml_train_gpus: row.ml_train_gpus ?? 0,
          ml_train_workers: row.ml_train_workers ?? 1,
          ml_drift_alert_psi: row.ml_drift_alert_psi ?? 0.25,
          ml_decay_alert_ratio: row.ml_decay_alert_ratio ?? 0.1,
          ml_cv_min_holdout_rows: row.ml_cv_min_holdout_rows ?? 2000,
          ml_parallel_min_rows: row.ml_parallel_min_rows ?? 25000,
          ml_fairness_min_ratio: row.ml_fairness_min_ratio ?? 0.8,
          ml_artifact_max_mb: row.ml_artifact_max_mb ?? 512,
          ml_max_deployments_per_user: row.ml_max_deployments_per_user ?? 2,
          ml_max_deployments_total: row.ml_max_deployments_total ?? 10,
          ml_api_rate_limit_per_min: row.ml_api_rate_limit_per_min ?? 60,
          ml_evaluations_per_sweep: row.ml_evaluations_per_sweep ?? 20,
          ml_explain_max_rows: row.ml_explain_max_rows ?? 20,
          ml_explain_top_k: row.ml_explain_top_k ?? 8,
          ml_explain_batch_max_rows: row.ml_explain_batch_max_rows ?? 50000,
          ml_explain_batch_top_k: row.ml_explain_batch_top_k ?? 3,
          ml_explain_chunk_rows: row.ml_explain_chunk_rows ?? 2000,
          ml_serve_target_rpm_per_replica: row.ml_serve_target_rpm_per_replica ?? 120,
          ml_serve_scale_cooldown_seconds: row.ml_serve_scale_cooldown_seconds ?? 180,
          ml_import_max_mb: row.ml_import_max_mb ?? 500,
          gateway_rate_limit_per_min: row.gateway_rate_limit_per_min ?? 60,
          gateway_fallback_models: row.gateway_fallback_models ?? [],
          gateway_metrics_max_rows: row.gateway_metrics_max_rows ?? 10000,
          gateway_cache_similarity: row.gateway_cache_similarity ?? 0.97,
          gateway_cache_ttl_hours: row.gateway_cache_ttl_hours ?? 24,
          gateway_cache_max_temperature: row.gateway_cache_max_temperature ?? 0.3,
          data_monitors_per_sweep: row.data_monitors_per_sweep ?? 20,
          data_monitor_anomaly_sigma: row.data_monitor_anomaly_sigma ?? 3,
          sheets_max_cells: row.sheets_max_cells ?? 200_000,
          sheets_page_rows: row.sheets_page_rows ?? 500,
          sheets_upload_max_mb: row.sheets_upload_max_mb ?? 1024,
          sheets_import_max_sheets: row.sheets_import_max_sheets ?? 100,
          sheets_export_max_rows: row.sheets_export_max_rows ?? 100_000,
          sheets_version_interval_minutes: row.sheets_version_interval_minutes ?? 30,
          sheets_versions_max: row.sheets_versions_max ?? 50,
          sheets_assist_model: row.sheets_assist_model ?? "",
          sheets_assist_per_minute: row.sheets_assist_per_minute ?? 30,
          sheets_ai_fill_max_rows: row.sheets_ai_fill_max_rows ?? 2000,
          ai_sql_max_calls_per_statement: row.ai_sql_max_calls_per_statement ?? 200,
          ai_sql_default_model: row.ai_sql_default_model ?? "",
          ai_sql_cache_ttl_days: row.ai_sql_cache_ttl_days ?? 30,
          remote_function_hosts: row.remote_function_hosts ?? "",
          remote_function_max_rows_per_statement:
            row.remote_function_max_rows_per_statement ?? 1000,
          document_vision_model: row.document_vision_model ?? "",
          document_vision_max_pages: row.document_vision_max_pages ?? 200,
          sandbox_tmpfs_mb: row.sandbox_tmpfs_mb ?? 512,
          batch_max_minutes: row.batch_max_minutes,
          egress_allowlist: row.egress_allowlist,
          pip_allowed: row.pip_allowed,
          spark_connect_url: row.spark_connect_url ?? "",
          // NULL (migration 20261217000000) = not chosen here: show the
          // provider in force, SPARK_PROVIDER's or the built-in (R653).
          spark_provider:
            row.spark_provider === "k8s" || row.spark_provider === "static"
              ? row.spark_provider
              : (sparkEnvView(row).provider ?? "static"),
          spark_image: row.spark_image ?? "",
          spark_executors: row.spark_executors ?? 2,
          spark_executor_cores: row.spark_executor_cores ?? 1,
          spark_executor_mem_mb: row.spark_executor_mem_mb ?? 2048,
          spark_driver_mem_mb: row.spark_driver_mem_mb ?? 2048,
        }
      : { ...DEFAULTS, spark_provider: sparkEnvView(null).provider ?? "static" };

    // FOUND IN R550: a setting not saved here showed its BUILT-IN default,
    // even when the environment set another value that was in force, and the
    // page then saved that default over it. Each one shows the value in force
    // and where it comes from; the page saves only what was changed.
    const inForce = resolvePlatformResources(row);
    const withoutPage = resolvePlatformResources(null);
    const sources = settingSources(row as Record<string, unknown> | null);
    const envNames = {} as Record<EnvBackedSetting, string>;
    const fallbacks = {} as Record<EnvBackedSetting, number>;
    for (const column of ENV_BACKED_SETTINGS) {
      (settings as Record<string, unknown>)[column] = inForce[settingKey(column)];
      envNames[column] = settingEnvName(column);
      fallbacks[column] = withoutPage[settingKey(column)] as number;
    }

    const groups = (groupsRes.data ?? []).map((g) => ({ id: g.id, name: g.name }));
    const users = (usersRes.data?.users ?? []).map((u) => ({ id: u.id, email: u.email ?? null }));
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const userEmail = new Map(users.map((u) => [u.id, u.email]));
    const grants: NbRuntimeGrant[] = (grantsRes.data ?? []).map((g) => ({
      id: g.id,
      principal_type: g.principal_type,
      principal_id: g.principal_id,
      name:
        g.principal_type === "group"
          ? (groupName.get(g.principal_id) ?? "(deleted group)")
          : (userEmail.get(g.principal_id) ?? "(unknown user)"),
    }));

    return {
      ok: true,
      secretConfigured: await runtimeSecretConfigured(),
      settings,
      grants,
      users,
      groups,
      host: hostResources(),
      cellTimeoutEnvSeconds: envCellTimeoutSeconds(),
      runtimeEnv: runtimeEnvOverrides(),
      gatewayFallbackEnv: row?.gateway_fallback_models == null ? envGatewayFallbackModels() : [],
      sparkEnv: sparkEnvView(row),
      sources,
      fallbackSources: settingSources(null),
      envNames,
      fallbacks,
      serving: servingEnvView(process.env),
    };
  });

export const nbRuntimeUpdateSettings = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        server_runtime_enabled: z.boolean().optional(),
        require_grant: z.boolean().optional(),
        backend: z.enum(["docker", "k8s", "ecs", "e2b"]).optional(),
        default_image: z.string().min(1).max(300).optional(),
        // These are SIZING knobs, so the only real rule is "a usable positive
        // number". The former ceilings (64 GB interactive, 128 GB batch, 8
        // lakehouse threads) were invented, not derived from anything — and on
        // a large host they capped the machine below what its owner had paid
        // for, with no way to raise them short of a release. The admin UI shows
        // the host's actual CPU and memory and warns when a value exceeds it,
        // which informs the operator instead of overruling them.
        max_sessions_per_user: z.number().int().min(1).optional(),
        max_sessions_total: z.number().int().min(1).optional(),
        idle_ttl_minutes: z.number().int().min(1).max(10080).optional(),
        session_max_minutes: z.number().int().min(1).max(10080).optional(),
        cell_timeout_seconds: z.number().int().min(5).max(86400).optional(),
        cpu_limit: positiveNumericString,
        mem_limit_mb: z.number().int().min(256).optional(),
        batch_cpu_limit: positiveNumericString,
        batch_mem_limit_mb: z.number().int().min(256).optional(),
        batch_max_minutes: z.number().int().min(1).max(10080).optional(),
        // Lakehouse engine (in this process, not a sandbox).
        lakehouse_memory_limit: z
          .string()
          .trim()
          .regex(/^\d+(\.\d+)?\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/i, "Use a size like 48GB")
          .max(32)
          .optional(),
        lakehouse_threads: z.number().int().min(1).nullable().optional(),
        // A day at most: a timer past 24.8 days fires at once in Node, and a
        // statement longer than a day belongs in a pipeline (R699).
        lakehouse_query_timeout_seconds: z
          .number()
          .int()
          .min(1, "The longest read must be at least 1 second")
          .max(86_400, "The longest read is at most 86,400 seconds (a day)")
          .nullable()
          .optional(),
        lakehouse_write_timeout_seconds: z
          .number()
          .int()
          .min(1, "The longest write must be at least 1 second")
          .max(86_400, "The longest write is at most 86,400 seconds (a day)")
          .nullable()
          .optional(),
        // ETL throughput.
        etl_max_concurrent_runs_per_user: z.number().int().min(1).nullable().optional(),
        etl_pipelines_per_sweep: z.number().int().min(1).nullable().optional(),
        ml_train_max_rows: z.number().int().min(1).nullable().optional(),
        ml_train_time_budget_minutes: z.number().int().min(1).nullable().optional(),
        ml_train_mem_limit_mb: z.number().int().min(1).nullable().optional(),
        ml_serve_mem_limit_mb: z.number().int().min(1).nullable().optional(),
        ml_max_concurrent_trainings_per_user: z.number().int().min(1).nullable().optional(),
        ml_predict_max_rows: z.number().int().min(1).nullable().optional(),
        ml_train_gpus: z.number().int().min(0).max(64).nullable().optional(),
        ml_train_workers: z.number().int().min(1).max(64).nullable().optional(),
        ml_drift_alert_psi: z.number().min(0.01).max(5).nullable().optional(),
        ml_decay_alert_ratio: z.number().min(0.01).max(10).nullable().optional(),
        ml_cv_min_holdout_rows: z.number().int().min(50).max(10_000_000).nullable().optional(),
        ml_parallel_min_rows: z.number().int().min(50).max(100_000_000).nullable().optional(),
        ml_fairness_min_ratio: z.number().min(0.01).max(1).nullable().optional(),
        ml_artifact_max_mb: z.number().int().min(1).nullable().optional(),
        ml_max_deployments_per_user: z.number().int().min(1).max(10_000).nullable().optional(),
        ml_max_deployments_total: z.number().int().min(1).max(100_000).nullable().optional(),
        ml_api_rate_limit_per_min: z.number().int().min(1).max(1_000_000).nullable().optional(),
        ml_evaluations_per_sweep: z.number().int().min(1).max(10_000).nullable().optional(),
        ml_explain_max_rows: z.number().int().min(1).max(100_000).nullable().optional(),
        ml_explain_top_k: z.number().int().min(1).max(500).nullable().optional(),
        ml_explain_batch_max_rows: z.number().int().min(1).max(100_000_000).nullable().optional(),
        ml_explain_batch_top_k: z.number().int().min(1).max(50).nullable().optional(),
        ml_explain_chunk_rows: z.number().int().min(1).max(1_000_000).nullable().optional(),
        ml_serve_target_rpm_per_replica: z
          .number()
          .int()
          .min(1)
          .max(1_000_000)
          .nullable()
          .optional(),
        ml_serve_scale_cooldown_seconds: z.number().int().min(1).max(86_400).nullable().optional(),
        ml_import_max_mb: z.number().int().min(1).max(4096).nullable().optional(),
        gateway_rate_limit_per_min: z.number().int().min(1).max(100000).nullable().optional(),
        gateway_fallback_models: z.array(z.string().min(1).max(160)).max(10).optional(),
        gateway_metrics_max_rows: z.number().int().min(1).max(100_000_000).nullable().optional(),
        // A floor below 0.8 stops being a cache and starts being a coin toss;
        // 1 is an exact-meaning match, which is the strictest setting that is
        // still a semantic cache rather than a disabled one.
        gateway_cache_similarity: z.number().min(0.8).max(1).nullable().optional(),
        gateway_cache_ttl_hours: z.number().int().min(1).max(8760).nullable().optional(),
        gateway_cache_max_temperature: z.number().min(0).max(2).nullable().optional(),
        data_monitors_per_sweep: z.number().int().min(1).max(10000).nullable().optional(),
        data_monitor_anomaly_sigma: z.number().min(0.5).max(20).nullable().optional(),
        sheets_max_cells: z.number().int().min(1000).max(100_000_000).nullable().optional(),
        sheets_page_rows: z.number().int().min(50).max(100_000).nullable().optional(),
        sheets_upload_max_mb: z.number().int().min(1).max(100_000).nullable().optional(),
        sheets_import_max_sheets: z.number().int().min(1).max(10_000).nullable().optional(),
        sheets_export_max_rows: z.number().int().min(100).max(100_000_000).nullable().optional(),
        sheets_version_interval_minutes: z.number().int().min(1).max(10_080).nullable().optional(),
        sheets_versions_max: z.number().int().min(1).max(100_000).nullable().optional(),
        // Empty = no model of its own: the instance default model runs it.
        sheets_assist_model: z.string().trim().max(160).optional(),
        sheets_assist_per_minute: z.number().int().min(1).max(100_000).nullable().optional(),
        sheets_ai_fill_max_rows: z.number().int().min(1).max(10_000_000).nullable().optional(),
        ai_sql_max_calls_per_statement: z.number().int().min(1).max(1000000).nullable().optional(),
        // Empty = no model of its own: the instance default model runs it.
        ai_sql_default_model: z.string().trim().max(160).optional(),
        ai_sql_cache_ttl_days: z.number().int().min(1).max(3650).nullable().optional(),
        // Empty = the environment's list (REMOTE_FUNCTION_HOSTS), then none.
        remote_function_hosts: z
          .string()
          .trim()
          .max(4000, { message: "Remote function hosts: at most 4,000 characters." })
          .optional(),
        remote_function_max_rows_per_statement: z
          .number()
          .int()
          .min(1)
          .max(1_000_000)
          .nullable()
          .optional(),
        // Empty = no model of its own: the instance default model runs it.
        document_vision_model: z.string().trim().max(160).optional(),
        document_vision_max_pages: z.number().int().min(1).max(100000).nullable().optional(),
        sandbox_tmpfs_mb: z.number().int().min(64).optional(),
        egress_allowlist: z.array(z.string().min(1).max(255)).max(200).optional(),
        pip_allowed: z.boolean().optional(),
        spark_connect_url: z.string().trim().max(500).optional(),
        spark_provider: z.enum(["static", "k8s"]).optional(),
        spark_image: z.string().trim().max(300).optional(),
        // Nullable: Reset puts the environment's or the built-in size back (R653).
        spark_executors: z.number().int().min(1).max(1000).nullable().optional(),
        spark_executor_cores: z.number().int().min(1).max(256).nullable().optional(),
        spark_executor_mem_mb: z.number().int().min(512).max(2_000_000).nullable().optional(),
        spark_driver_mem_mb: z.number().int().min(512).max(2_000_000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<NbRuntimeError | { ok: true; egress?: EgressApplyResult }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { access_token: _t, ...fields } = data;
    // Turning the runtime on mints a signing secret if none exists, so operators
    // never have to invent one by hand.
    if (fields.server_runtime_enabled === true) {
      try {
        await ensureRuntimeSecret();
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : "Could not create signing secret",
        };
      }
    }
    // A section model must be provider/model, or empty. Empty is stored as
    // NULL: that section runs on the instance default model (Admin ->
    // Developer runtime -> AI services).
    for (const k of [
      "sheets_assist_model",
      "ai_sql_default_model",
      "document_vision_model",
    ] as const) {
      const v = fields[k];
      if (v && !parseModelSpec(v)) {
        return {
          ok: false,
          error: `"${v}" is not provider/model (${k}) — for example openrouter/anthropic/claude-haiku-5.5, or leave it empty for the default model.`,
        };
      }
    }
    for (const k of [
      "sheets_assist_model",
      "ai_sql_default_model",
      "document_vision_model",
    ] as const) {
      if (fields[k] !== undefined && !fields[k]) (fields as Record<string, unknown>)[k] = null;
    }
    // Remote function hosts (SQL round 6): every entry a host or *.domain,
    // kept as one tidy list; empty is NULL, which reads the environment.
    if (fields.remote_function_hosts !== undefined) {
      const { parseRemoteHosts } = await import("@/lib/remoteFunctions");
      const parsed = parseRemoteHosts(fields.remote_function_hosts);
      if (!parsed.ok) {
        return { ok: false, error: `Remote function hosts: ${parsed.error}.` };
      }
      (fields as Record<string, unknown>).remote_function_hosts = parsed.hosts.length
        ? parsed.hosts.join(", ")
        : null;
    }
    const { data: before } = await supabaseAdmin
      .from("notebook_runtime_settings")
      .select("*")
      .eq("id", true)
      .maybeSingle();
    const patch = { ...fields, updated_at: new Date().toISOString() };
    const { error } = await supabaseAdmin
      .from("notebook_runtime_settings")
      .update(patch)
      .eq("id", true);
    if (error) {
      // PGRST204: a column the database does not have yet. Only the settings
      // R550 made editable can hit it, and only when a save changes one.
      // FOUND IN THE UI TEST: the refusal led with the database's own words.
      const column = /'([a-z0-9_]+)' column/.exec(error.message)?.[1];
      // R699's two statement limits came in a later migration than R550's.
      const migration = column?.startsWith("remote_function_")
        ? "20261229000000"
        : column?.startsWith("lakehouse_")
          ? "20261220000000"
          : "20261210000000";
      return {
        ok: false,
        error:
          error.code === "PGRST204"
            ? `Nothing was saved: ${column ?? "this setting"} needs migration ${migration}. Apply the latest migrations (npx supabase db push --remote), then save again.`
            : error.message,
      };
    }
    // A setting saved on this page used to leave no trace, where the same
    // value in the environment at least has its deploy's history (R550).
    const changes = settingsAuditChanges(
      (before ?? {}) as Record<string, unknown>,
      fields as Record<string, unknown>,
    );
    if (changes.length) {
      auditEvent({
        userId: guard.userId,
        action: "runtime.settings.update",
        resourceType: "runtime_settings",
        resourceName: "Developer runtime",
        detail: { changes },
      });
    }

    // The allow-list is only meaningful once it reaches the proxy. Report what
    // actually happened rather than implying success — this field used to be
    // stored and never applied, so silence here is exactly the old bug.
    let egress: EgressApplyResult | undefined;
    if (fields.egress_allowlist) {
      const { applyEgressAllowlist } = await import("./notebookRuntime/egressApply.server");
      egress = await applyEgressAllowlist(fields.egress_allowlist);
    }
    return { ok: true, egress };
  });

export type PreflightCheck = { name: string; status: "pass" | "fail" | "warn"; detail: string };

/**
 * Actually probe whether the selected backend can run kernels here. The backend
 * selector only chooses which API the orchestrator talks to — it never installs
 * Docker or Kubernetes — so this reports exactly what's missing instead of
 * letting a session fail later with an opaque error.
 */
export const nbRuntimePreflight = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        backend: z.enum(["docker", "k8s", "ecs", "e2b"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<NbRuntimeError | { ok: true; checks: PreflightCheck[] }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;

    const { data: row } = await supabaseAdmin
      .from("notebook_runtime_settings")
      .select("backend, default_image")
      .eq("id", true)
      .maybeSingle();
    // The backend and image kernels will actually use (R647): the server's
    // variables win over the field, so checking the field's choice could pass
    // a backend no kernel starts on.
    const pinned = runtimeEnvOverrides();
    const backend = pinned.backend ?? data.backend ?? row?.backend ?? "docker";
    const image =
      pinned.image || row?.default_image || "ghcr.io/agentswarms-fyi/notebook-runtime:local";
    const checks: PreflightCheck[] = [];

    checks.push(
      (await runtimeSecretConfigured())
        ? { name: "Signing secret", status: "pass", detail: "configured" }
        : {
            name: "Signing secret",
            status: "warn",
            detail: "not generated yet — created automatically when you enable the runtime",
          },
    );

    const gw = process.env.NOTEBOOK_GATEWAY_URL;
    checks.push({
      name: "Gateway URL",
      status: "pass",
      detail: gw ? `${gw} (from env)` : "ws://localhost:8090 (default)",
    });

    if (backend === "docker") {
      {
        // Use the same candidate probing the orchestrator does, so preflight can
        // never disagree with what actually happens at launch time.
        let base = "";
        try {
          base = await dockerBase();
          checks.push({
            name: "Docker socket-proxy",
            status: "pass",
            detail: `reachable at ${base}`,
          });
        } catch (e) {
          checks.push({
            name: "Docker socket-proxy",
            status: "fail",
            detail: e instanceof Error ? e.message : String(e),
          });
        }
        if (base) {
          try {
            const img = await fetch(`${base}/images/${encodeURIComponent(image)}/json`);
            checks.push({
              name: "Kernel image",
              status: img.ok ? "pass" : "fail",
              detail: img.ok
                ? `${image} present`
                : `${image} not found — build it: docker compose up -d --build`,
            });
          } catch {
            checks.push({
              name: "Kernel image",
              status: "warn",
              detail: `could not check ${image}`,
            });
          }
          // The orchestrator's own resolution (R488): this used to fall back
          // to `bridge` for a host-run app while kernels joined
          // agentswarms_nb-dev, so it checked a network nothing used.
          const net = kernelNetwork();
          const chosen = process.env.NOTEBOOK_NETWORK ? " (from NOTEBOOK_NETWORK)" : "";
          try {
            const n = await fetch(`${base}/networks/${encodeURIComponent(net)}`);
            checks.push({
              name: "Kernel network",
              status: n.ok ? "pass" : "fail",
              detail: n.ok
                ? chosen
                  ? `${net}${chosen}`
                  : appInContainer()
                    ? `${net} (isolated — kernels have no direct internet)`
                    : `${net} (dev mode: the app runs on the host, so kernels join a network with a route out; egress control is proxy-only)`
                : chosen
                  ? `${net}${chosen} not found`
                  : `${net} not found — docker-compose.yml creates it: docker compose up -d`,
            });
          } catch {
            checks.push({
              name: "Kernel network",
              status: "warn",
              detail: `could not check ${net}`,
            });
          }
        }
      }
      checks.push({
        name: "Egress proxy",
        status: "pass",
        detail: process.env.NOTEBOOK_EGRESS_PROXY
          ? `${process.env.NOTEBOOK_EGRESS_PROXY} (from env)`
          : "http://notebook-egress:3128 (default)",
      });
    }

    if (backend === "k8s") {
      // The orchestrator's own token, namespace and API client (R488): the
      // preflight used to resolve the namespace without the app pod's own
      // namespace step, so it could pass on agentswarms-notebooks while every
      // sandbox was created somewhere else.
      const { k8sFetch, k8sSandboxNamespace, k8sServiceAccountToken } =
        await import("./notebookRuntime/k8s.server");
      if (!k8sServiceAccountToken()) {
        checks.push({
          name: "In-cluster credentials",
          status: "fail",
          detail:
            "No ServiceAccount token. The Kubernetes backend does NOT install or connect to a cluster by URL — it requires the AgentSwarms app itself to run as a pod inside your cluster, as a ServiceAccount whose token is mounted, with the RBAC from deploy/k8s/notebooks/ applied.",
        });
      } else {
        checks.push({
          name: "In-cluster credentials",
          status: "pass",
          detail: "ServiceAccount token present",
        });
        const sandboxNs = k8sSandboxNamespace();
        const ns = sandboxNs.name;
        // Beside the app is a working place for a pod, and usually the wrong
        // one for users' code: the sandbox namespace's NetworkPolicy and
        // quota are somewhere else. Only an unset NOTEBOOK_K8S_NAMESPACE
        // lands here.
        if (sandboxNs.source !== "env") {
          checks.push({
            name: "Sandbox namespace",
            status: "warn",
            detail:
              sandboxNs.source === "pod"
                ? `NOTEBOOK_K8S_NAMESPACE is not set, so sandboxes are created in the app's own namespace, ${ns}. Unless that is where the sandboxes' NetworkPolicy and quota are, set it to the sandbox namespace (deploy/k8s/notebooks/ creates agentswarms-notebooks).`
                : `NOTEBOOK_K8S_NAMESPACE is not set and the app pod's namespace is unknown, so sandboxes go to ${ns}`,
          });
        }
        try {
          const res = await k8sFetch(`/api/v1/namespaces/${ns}/pods?limit=1`);
          checks.push({
            name: "Kubernetes API",
            status: res.ok ? "pass" : "fail",
            detail: res.ok
              ? `can list pods in ${ns}`
              : `HTTP ${res.status} listing pods in ${ns} (check RBAC / NODE_EXTRA_CA_CERTS)`,
          });
        } catch (e) {
          checks.push({
            name: "Kubernetes API",
            status: "fail",
            detail: `unreachable: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
    }

    if (backend === "ecs") {
      const { ecsConfigFromEnv, createEcsOrchestrator } =
        await import("./notebookRuntime/ecs.server");
      let cfg: ReturnType<typeof ecsConfigFromEnv> | null = null;
      try {
        cfg = ecsConfigFromEnv();
        checks.push({
          name: "ECS settings",
          status: "pass",
          detail: `cluster ${cfg.cluster} in ${cfg.region}, task definition ${cfg.taskDefinition.interactive}, ${cfg.subnets.length} subnets`,
        });
      } catch (e) {
        checks.push({ name: "ECS settings", status: "fail", detail: (e as Error).message });
      }
      if (cfg) {
        try {
          const c = await createEcsOrchestrator(cfg).describeCluster();
          checks.push({
            name: "ECS API",
            status: c.status === "ACTIVE" ? "pass" : "fail",
            detail: `cluster ${cfg.cluster} is ${c.status}, ${c.running} tasks running`,
          });
        } catch (e) {
          checks.push({ name: "ECS API", status: "fail", detail: (e as Error).message });
        }
        checks.push(
          cfg.logGroup
            ? { name: "Sandbox logs", status: "pass", detail: `CloudWatch Logs ${cfg.logGroup}` }
            : {
                name: "Sandbox logs",
                status: "warn",
                detail:
                  "NOTEBOOK_ECS_LOG_GROUP is not set: a failed job's output cannot be read back",
              },
        );
      }
      // A Fargate sandbox reaches the app by this URL, for its environment and
      // every callback; without it the default (a Compose name) resolves nowhere.
      const internal = process.env.NOTEBOOK_APP_INTERNAL_URL || process.env.APP_URL;
      checks.push(
        internal
          ? { name: "App URL for sandboxes", status: "pass", detail: internal }
          : {
              name: "App URL for sandboxes",
              status: "fail",
              detail:
                "NOTEBOOK_APP_INTERNAL_URL is not set: a sandbox could not fetch its environment or report back",
            },
      );
      checks.push({
        name: "Image",
        status: "pass",
        detail: "the task definition's (RunTask cannot change it); the image setting is not used",
      });
    }

    {
      const { egressPullMode, EGRESS_PULL_TOKEN_MIN } =
        await import("./notebookRuntime/egressApply.server");
      if (egressPullMode()) {
        const token = (process.env.NOTEBOOK_EGRESS_PULL_TOKEN ?? "").trim();
        checks.push(
          token.length >= EGRESS_PULL_TOKEN_MIN
            ? {
                name: "Egress allow-list",
                status: "pass",
                detail: "pulled by the egress proxy from /api/notebook/runtime/egress",
              }
            : {
                name: "Egress allow-list",
                status: "fail",
                detail: `NOTEBOOK_EGRESS_MODE is pull but NOTEBOOK_EGRESS_PULL_TOKEN is ${token ? `shorter than ${EGRESS_PULL_TOKEN_MIN} characters` : "not set"}: the proxy gets no list and refuses everything`,
              },
        );
      }
    }

    if (backend === "e2b") {
      checks.push({
        name: "E2B backend",
        status: "fail",
        detail:
          "Not implemented — this backend is a stub and will throw on use. Choose Docker or Kubernetes.",
      });
    }

    return { ok: true, checks };
  });

export const nbRuntimeAddGrant = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        principal_type: z.enum(["user", "group"]),
        principal_id: z.string().uuid(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<NbRuntimeError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin.from("notebook_runtime_grants").upsert(
      {
        principal_type: data.principal_type,
        principal_id: data.principal_id,
        created_by: guard.userId,
      },
      { onConflict: "principal_type,principal_id", ignoreDuplicates: true },
    );
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  });

export const nbRuntimeRemoveGrant = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<NbRuntimeError | { ok: true }> => {
    const guard = await requireSuperadmin(data.access_token);
    if (!guard.ok) return guard;
    const { error } = await supabaseAdmin
      .from("notebook_runtime_grants")
      .delete()
      .eq("id", data.id);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  });

/** The gateway's reading of NOTEBOOK_CELL_TIMEOUT_SECONDS (services/notebook-gateway/cellTimeout.mjs). */
function envCellTimeoutSeconds(): number | null {
  const text = (process.env.NOTEBOOK_CELL_TIMEOUT_SECONDS ?? "").trim();
  if (text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}
