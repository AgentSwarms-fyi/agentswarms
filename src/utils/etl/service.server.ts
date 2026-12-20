// ETL pipeline execution service.
//
// A run is a batch kernel in the notebook runtime — the same sandbox, egress
// allow-list and reaper as every notebook and MCP server. Nothing here starts
// a new kind of process; it starts a batch session whose source bundle happens
// to be an ETL script.
//
// The credential path copies the MCP design decision verbatim: the sandbox
// fetches its resolved environment over HTTP with its session token (the
// "etl_env" part of the source route), so destination keys exist only in the
// sandbox process's memory — never in container env, never in the script text,
// and scrubbed from captured logs before they are persisted.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import { loadStorageConfig } from "@/utils/catalog/crawler.server";
import {
  analyzeGraph,
  previewRequirementsFor,
  compilePreview,
  nativeWarehouseTarget,
  dbFamily,
  envKey,
  normalizeGraph,
  type EtlNode,
  lineageSourceOf,
  PREVIEW_SAMPLE_ROWS,
} from "@/utils/etl/codegen";
import type { LakeManifest } from "@/utils/lakehouse/sandboxLake.server";
import { etlLakeManifest } from "@/utils/etl/lakeManifest";
import { etlErrorMessage } from "@/utils/etl/explainError";
import { compilePipeline, engineOf, pipelineRequirements } from "@/utils/etl/compile";
import { sparkRunToken } from "@/utils/etl/sparkConnectClient";
import { chainTargetsOf, hasChainTargets } from "@/lib/etlChain";
import {
  CONTINUOUS_SCHEDULE,
  continuousRolloverMinutes,
  exactlyOnceEligible,
  isAutoIngest,
} from "@/utils/etl/continuous";
import { internalAppUrl, noProxyList } from "@/utils/notebookRuntime/service.server";
import { isCatalogAsset, unwrapSourceConfig } from "@/utils/etl/catalogAsset";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import { warehouseHosts } from "@/utils/warehouse/destinations";
import { readerFor } from "@/utils/etl/readers";
import { pipelineCapability } from "@/lib/etlProviders";
import { sqlWriterFor } from "@/utils/etl/sqlWriters";
import type { WarehouseConfig } from "@/utils/warehouse/types";
import { auditEvent } from "@/utils/audit.server";
import { notifyUser } from "@/utils/notify.server";
import { startSession, stopSession, getSession } from "@/utils/notebookRuntime/service.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import {
  isStreamSource,
  streamEgressHosts,
  streamSecretEnv,
  usesRegistry,
  validateStreamSource,
} from "@/utils/etl/streaming";
import { egressPortRefusal, egressReaches, staticEgressHost } from "@/utils/notebookRuntime/egress";
import { egressPullMode, platformEgressHosts } from "@/utils/notebookRuntime/egressApply.server";
import { scanDatasetRows } from "@/utils/data/datasetRows.server";
import { logsWithAttempt } from "@/utils/etl/runLogs";

export type EtlPipelineRow = Database["public"]["Tables"]["etl_pipelines"]["Row"];
export type EtlRunRow = Database["public"]["Tables"]["etl_runs"]["Row"];

/** Same shape the MCP builder accepts: KEY={{secret:NAME}} lines only. */
const SECRET_BINDING_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(\{\{\s*secret:[A-Za-z][A-Za-z0-9_]*\s*\}\})$/;

/** Fallback only — the effective value comes from Admin -> Developer runtime. */
const DEFAULT_MAX_CONCURRENT_RUNS_PER_USER = 3;
const LOG_CAP = 200_000;

// ── Environment resolution ──────────────────────────────────────────────────

/**
 * SQLAlchemy URL for a wire-family connection, for use INSIDE the sandbox.
 *
 * Only the three families a plain URL can express are supported; everything
 * else (IAM-auth Redshift, token-only Snowflake, BigQuery service accounts,
 * Databricks, Trino, Athena, Oracle, ClickHouse) refuses here with a message
 * that names the alternative, rather than failing inside a container after a
 * cold start.
 */
/**
 * The dlt-native credential payload for a warehouse target, shaped per
 * destination. Everything sensitive is listed in `secrets` so the log
 * scrubber erases it.
 */
export function nativeDestCreds(cfg: WarehouseConfig): {
  credentials: Record<string, unknown>;
  kwargs: Record<string, unknown>;
  secrets: string[];
} {
  if (cfg.provider === "snowflake") {
    return {
      // Programmatic access token over the OAuth authenticator — the same
      // token the catalog/BI connection stores; no separate password needed.
      credentials: {
        host: cfg.account,
        database: cfg.database,
        warehouse: cfg.warehouse,
        ...(cfg.role ? { role: cfg.role } : {}),
        authenticator: "oauth",
        token: cfg.token,
      },
      kwargs: {},
      secrets: [cfg.token],
    };
  }
  if (cfg.provider === "bigquery") {
    const sa = JSON.parse(cfg.service_account_json) as Record<string, unknown>;
    return {
      credentials: sa,
      kwargs: cfg.location ? { location: cfg.location } : {},
      secrets: [String(sa.private_key ?? "")].filter(Boolean),
    };
  }
  if (cfg.provider === "databricks") {
    return {
      credentials: {
        server_hostname: cfg.host.replace(/^https?:\/\//, ""),
        http_path: `/sql/1.0/warehouses/${cfg.warehouse_id}`,
        access_token: cfg.token,
        catalog: cfg.catalog ?? "hive_metastore",
      },
      kwargs: {},
      secrets: [cfg.token],
    };
  }
  throw new Error(`No native pipeline destination for provider "${cfg.provider}"`);
}

/**
 * What a warehouse source's reader needs in the sandbox (src/utils/etl/readers.ts),
 * shaped for its client library, and the values to scrub from logs.
 */
export function readerCreds(cfg: WarehouseConfig): {
  credentials: Record<string, unknown>;
  secrets: string[];
} {
  const c = cfg as unknown as Record<string, string | undefined> & { provider: string };
  const keep = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ""));
  const secrets = (...v: (string | undefined)[]) => v.filter((x): x is string => !!x);
  switch (c.provider) {
    case "snowflake":
      return {
        credentials: keep({
          account: c.account,
          token: c.token,
          warehouse: c.warehouse,
          database: c.database,
          schema: c.schema,
          role: c.role,
        }),
        secrets: secrets(c.token),
      };
    case "bigquery": {
      const sa = JSON.parse(c.service_account_json ?? "{}") as Record<string, unknown>;
      return {
        credentials: keep({
          project_id: c.project_id,
          service_account: sa,
          location: c.location,
          endpoint: c.endpoint,
        }),
        secrets: secrets(String(sa.private_key ?? "")),
      };
    }
    case "databricks":
      return {
        credentials: keep({
          server_hostname: (c.host ?? "").replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
          http_path: `/sql/1.0/warehouses/${c.warehouse_id ?? ""}`,
          access_token: c.token,
          catalog: c.catalog,
          schema: c.schema,
        }),
        secrets: secrets(c.token),
      };
    case "redshift":
      return {
        credentials: keep({
          region: c.region,
          access_key_id: c.access_key_id,
          secret_access_key: c.secret_access_key,
          database: c.database,
          workgroup_name: c.workgroup_name,
          cluster_identifier: c.cluster_identifier,
          db_user: c.db_user,
          endpoint: c.endpoint,
        }),
        secrets: secrets(c.secret_access_key),
      };
    case "clickhouse":
      return {
        credentials: keep({
          url: c.url,
          username: c.username,
          password: c.password,
          database: c.database,
        }),
        secrets: secrets(c.password),
      };
    case "trino":
      return {
        credentials: keep({
          host: c.host,
          port: c.port,
          username: c.username,
          password: c.password,
          access_token: c.access_token,
          catalog: c.catalog,
          schema: c.schema,
          ssl: c.ssl,
        }),
        secrets: secrets(c.password, c.access_token),
      };
    case "athena":
      return {
        credentials: keep({
          region: c.region,
          access_key_id: c.access_key_id,
          secret_access_key: c.secret_access_key,
          session_token: c.session_token,
          database: c.database,
          catalog: c.catalog,
          workgroup: c.workgroup,
          output_location: c.output_location,
          endpoint: c.endpoint,
        }),
        secrets: secrets(c.secret_access_key, c.session_token),
      };
    case "oracle":
      if (!c.host?.trim() || !c.service_name?.trim()) {
        throw new Error(
          "This Oracle connection reaches the database through ORDS, and pipelines connect directly: add its host and service name to the connection.",
        );
      }
      return {
        credentials: keep({
          host: c.host.trim(),
          port: c.port,
          service_name: c.service_name.trim(),
          username: c.username,
          password: c.password,
        }),
        secrets: secrets(c.password),
      };
  }
  throw new Error(`Connections to ${c.provider} are not read by pipelines in this release.`);
}

/**
 * The hosts a warehouse reader reaches through the sandbox's egress proxy:
 * the connection's own, and for Athena the bucket it writes results to.
 */
export function readerHosts(cfg: WarehouseConfig): string[] {
  const c = cfg as unknown as Record<string, string | undefined> & { provider: string };
  const hosts = warehouseHosts(cfg).map((h) => {
    try {
      return new URL(/^[a-z]+:\/\//i.test(h) ? h : `https://${h}`).hostname;
    } catch {
      return h;
    }
  });
  if (c.provider === "athena" && c.output_location?.startsWith("s3://")) {
    const bucket = c.output_location.slice(5).split("/")[0];
    if (bucket) hosts.push(`${bucket}.s3.${c.region ?? "us-east-1"}.amazonaws.com`);
  }
  return hosts.filter(Boolean);
}

export function sqlalchemyUrlFor(cfg: WarehouseConfig): string {
  const fam = dbFamily(cfg.provider);
  if (!fam) {
    throw new Error(
      `Connections to ${cfg.provider} are not supported in pipelines this release. ` +
        `Supported: PostgreSQL, MySQL and SQL Server families. Stage through object storage instead.`,
    );
  }
  const c = cfg as unknown as {
    host: string;
    port?: string;
    database: string;
    username: string;
    password: string;
    ssl?: string;
  };
  const scheme =
    fam === "postgres"
      ? "postgresql+psycopg2"
      : fam === "mysql"
        ? "mysql+pymysql"
        : "mssql+pymssql";
  const defaultPort = fam === "postgres" ? 5432 : fam === "mysql" ? 3306 : 1433;
  const port = c.port?.trim() || String(defaultPort);
  const user = encodeURIComponent(c.username);
  const pass = encodeURIComponent(c.password);
  // Both encrypt without checking the certificate, as the app's own driver does.
  const sslQs =
    c.ssl !== "require"
      ? ""
      : fam === "postgres"
        ? "?sslmode=require"
        : fam === "mysql"
          ? "?ssl_check_hostname=false"
          : "";
  return `${scheme}://${user}:${pass}@${c.host}:${port}/${c.database}${sslQs}`;
}

/**
 * The env a run's sandbox receives, resolved fresh at fetch time (not at run
 * creation) so a rotated secret is picked up without editing the pipeline.
 * Returns the values alongside so the log scrubber knows what to erase.
 *
 * Per-node names: a visual graph's node n3 reads ETL_N3_* (envKey). Code-mode
 * pipelines keep the documented ETL_DEST_* contract from the pipeline-level
 * destination. Both paths resolve through the SAME connection stores the rest
 * of the product uses — catalog storage sources and warehouse connections —
 * so IAM-granted connections work here exactly as they do in BI.
 */
export async function resolveRunEnv(
  pipeline: EtlPipelineRow,
  opts?: {
    skipTargets?: boolean;
    /** The endpoint THIS run got — a per-run cluster's, when there is one. */
    sparkConnectUrl?: string | null;
    /** The sandbox is about to run: an absent endpoint is now an error. */
    requireSparkEndpoint?: boolean;
    /**
     * This run's id, when there is one.
     *
     * The Spark engine stages a lakehouse target's Parquet under a prefix
     * named after the run, so two runs of the same pipeline cannot write over
     * each other and a prefix left behind by a failure can be traced back to
     * the run that left it. A compile has no run, and falls back to a clock.
     */
    runId?: string | null;
    /**
     * The sandbox session this environment is for, when one exists. The Spark
     * engine's lakehouse target stages into that session's own prefix, and
     * its credentials are scoped to it (R230).
     */
    sessionId?: string | null;
  },
): Promise<{ env: Record<string, string>; secretValues: string[]; lake?: LakeManifest }> {
  const env: Record<string, string> = {};
  const secretValues: string[] = [];
  let lake: LakeManifest | undefined;
  if (opts?.runId) env.ETL_RUN_ID = opts.runId;

  const storageEnv = async (catalogSourceId: string, stem: string, shape: "source" | "target") => {
    const { data: src } = await supabaseAdmin
      .from("catalog_sources")
      .select("id, name, kind, credentials, user_id")
      .eq("id", catalogSourceId)
      .eq("user_id", pipeline.user_id)
      .maybeSingle();
    if (!src) throw new Error(`Catalog source ${catalogSourceId} not found for this user`);
    if (src.kind !== "object_storage") {
      throw new Error(`Catalog source "${src.name}" is not an object-storage source`);
    }
    // Into the run's environment, which the pipeline's own code reads: only
    // secrets the owner owns resolve there (R419, VA-2026-10-25-29).
    const cfg = await loadStorageConfig(pipeline.user_id, src, { into: "sandbox" });
    // A source that requires a private path is checked before the run starts,
    // from this server: the sandbox reaches it through the same network (R422).
    const { assertStoragePath } = await import("@/utils/catalog/objectStore.server");
    await assertStoragePath(cfg);
    const keyPrefix = (cfg.prefix ?? "").replace(/^\/+|\/+$/g, "");
    const scoped = `${cfg.bucket}${keyPrefix ? `/${keyPrefix}` : ""}`;
    // Targets take a bucket URL (what the loader wants); sources take the
    // bucket/prefix path (what globbing wants). Both stay scoped to the
    // source's configured prefix so a pipeline cannot reach outside the area
    // the operator pointed at.
    if (shape === "target") env[`${stem}_BUCKET_URL`] = `s3://${scoped}`;
    else env[`${stem}_BUCKET`] = scoped;
    if (cfg.endpoint) env[`${stem}_ENDPOINT_URL`] = cfg.endpoint;
    env[`${stem}_ACCESS_KEY_ID`] = cfg.access_key_id;
    env[`${stem}_SECRET_ACCESS_KEY`] = cfg.secret_access_key;
    secretValues.push(cfg.secret_access_key);
  };

  // Stream sources: the broker or service address, and the credentials the
  // owner bound by secret name, under the node's stem. Brokers are named in
  // the graph, so the run refuses unless every host is already on the egress
  // allow-list: a pipeline author cannot widen where the sandbox may reach.
  let allowedEgress: Set<string> | null = null;

  /**
   * Refuse a host the sandbox may not reach, BEFORE a container starts.
   *
   * Every node that names an address off this machine goes through here, so
   * the answer is one sentence naming the host and the page that fixes it.
   * Without it the run reaches the egress proxy and comes back as a forty-line
   * urllib3 ProxyError ending in `Tunnel connection failed: 403 Forbidden`,
   * which says nothing about an allow-list and reads like the endpoint is
   * down. Stream sources had this check from the start; HTTP API sources and
   * reverse-ETL HTTP targets did not, and they are the two most likely to
   * point at something new.
   */
  const assertEgress = async (node: EtlNode, hosts: string[], verb: string) => {
    if (!hosts.length) return;
    if (!allowedEgress) {
      const { data } = await supabaseAdmin
        .from("notebook_runtime_settings")
        .select("egress_allowlist")
        .eq("id", true)
        .maybeSingle();
      // THREE THINGS MAKE A HOST REACHABLE, and the check has to know all
      // three or it refuses something that works. The operator's allow-list
      // and the platform's own hosts go through the proxy; the NO_PROXY list
      // (the app itself, localhost, in-cluster suffixes) skips it entirely.
      // Patterns are kept RAW here — matching is the proxy's, done below — because
      // the ACL normaliser insists on a two-label domain and would drop
      // exactly the single-label names in that third group.
      allowedEgress = new Set([
        ...((data?.egress_allowlist ?? []) as string[]),
        ...platformEgressHosts(),
        ...noProxyList(internalAppUrl()).split(","),
      ]);
    }
    for (const host of hosts) {
      if (!egressReaches(allowedEgress, host)) {
        throw new Error(
          `Node "${node.label || node.id}" ${verb} ${host}, which is not on the sandbox egress allow-list. ` +
            `An administrator adds it under Admin → Developer runtime → Egress allow-list.`,
        );
      }
    }
  };

  const streamEnv = async (
    node: EtlNode,
    cfg: Parameters<typeof streamSecretEnv>[1],
    stem: string,
  ) => {
    const bad = validateStreamSource(cfg);
    if (bad) throw new Error(`Node "${node.label || node.id}": ${bad}`);
    await assertEgress(node, streamEgressHosts(cfg), "reads from");
    if (cfg.type === "kafka") {
      env[`${stem}_BROKERS`] = cfg.brokers.trim();
      env[`${stem}_TOPIC`] = cfg.topic.trim();
      if (usesRegistry(cfg) && cfg.registry_builtin) {
        // The app's own registry, reached as the app is: the run reads it with
        // its session token, as the pipeline's owner, who must be able to.
        const { registryAccess } = await import("@/utils/schemaRegistry/core.server");
        if (!(await registryAccess(pipeline.user_id, cfg.registry_builtin))) {
          throw new Error(
            `Node "${node.label || node.id}": the schema registry it reads is gone, or no longer shared with the pipeline's owner`,
          );
        }
        env[`${stem}_REGISTRY_URL`] =
          `${internalAppUrl()}/api/schema-registry/${cfg.registry_builtin}`;
      } else if (usesRegistry(cfg)) env[`${stem}_REGISTRY_URL`] = (cfg.registry_url ?? "").trim();
    }
    for (const { env: name, secret } of streamSecretEnv(stem, cfg)) {
      // The run's environment is readable by the pipeline's own code, so this
      // names no destination: only a secret the owner owns resolves (R419,
      // VA-2026-10-25-29; a shared one fails here, saying so).
      const value = await resolveSecretRefs(pipeline.user_id, `{{secret:${secret}}}`).catch(
        (e: Error) => {
          throw new Error(`Node "${node.label || node.id}": ${e.message}`);
        },
      );
      if (!value || value === `{{secret:${secret}}}`) {
        throw new Error(
          `Node "${node.label || node.id}": the secret "${secret}" is not set for this account (Settings → Secrets).`,
        );
      }
      env[name] = value;
      secretValues.push(value);
    }
  };

  const databaseEnv = async (
    connectionId: string,
    stem: string,
    isTarget: boolean,
    node: EtlNode,
  ) => {
    const conn = await loadWarehouseConnectionForUser(
      supabaseAdmin,
      { connectionId },
      pipeline.user_id,
      { into: "sandbox" },
    );
    // A shared connection runs as its owner and its grantee never receives
    // the credential (IAM.md) — but this puts the credential in the run's
    // environment, where the pipeline's code can print it. So a pipeline runs
    // only on connections its owner owns (R419, VA-2026-10-25-45).
    if (conn.shared) {
      throw new Error(
        `The connection "${conn.name}" is shared with you, and a pipeline's code receives ` +
          `the credential of every connection it uses, so pipelines run only on connections ` +
          `you own. Ask its owner to run this pipeline, or to give you a connection of your own.`,
      );
    }
    // The connection's network rules, checked from this server before the run
    // starts: the sandbox reaches it over the same network (R424).
    const { assertWarehouseNetwork } = await import("@/utils/warehouse/network.server");
    await assertWarehouseNetwork(conn.config);
    const reader = isTarget ? null : readerFor(conn.config.provider);
    if (reader) {
      // Its own client, over HTTPS through the egress proxy: the hosts must be
      // on the allow-list, said before the run starts rather than in it.
      await assertEgress(node, readerHosts(conn.config), "reads from");
      const payload = readerCreds(conn.config);
      env[`${stem}_CREDS`] = JSON.stringify(payload.credentials);
      for (const v of payload.secrets) secretValues.push(v);
      return;
    }
    const writer = isTarget ? sqlWriterFor(conn.config.provider) : null;
    if (writer) {
      // The pipeline's own writer (sqlWriters.ts), with the reader's client
      // and credentials, through the same egress proxy.
      await assertEgress(node, readerHosts(conn.config), "writes to");
      const payload = readerCreds(conn.config);
      env[`${stem}_DEST_CREDS`] = JSON.stringify(payload.credentials);
      for (const v of payload.secrets) secretValues.push(v);
      return;
    }
    const native = isTarget ? nativeWarehouseTarget(conn.config.provider) : null;
    if (native) {
      const payload = nativeDestCreds(conn.config);
      env[`${stem}_DEST_CREDS`] = JSON.stringify(payload);
      for (const v of payload.secrets) secretValues.push(v);
      return;
    }
    const url = sqlalchemyUrlFor(conn.config);
    env[`${stem}_URL`] = url;
    secretValues.push(url);
  };

  // Visual graphs: every node that names a connection resolves under its own
  // env stem. A storage target with no explicit source falls back to the
  // pipeline-level destination, so the common one-bucket case needs choosing
  // it exactly once (in Settings).
  const graph = normalizeGraph(pipeline.graph);
  for (const node of graph?.nodes ?? []) {
    const raw = (node as EtlNode).config as { type?: string };
    // A catalog asset resolves credentials as the source it stands for; an
    // asset that was never picked refuses here, in the picker's words.
    const c = (node.kind === "source" && isCatalogAsset(raw) ? unwrapSourceConfig(raw) : raw) as {
      type?: string;
      catalog_source_id?: string;
      connection_id?: string;
      auth_secret?: string;
    };
    const stem = envKey(node.id);
    if (opts?.skipTargets && node.kind === "target") continue;
    if (c.type === "object_storage") {
      const sourceId =
        c.catalog_source_id ??
        (node.kind === "target" ? (pipeline.dest_catalog_source_id ?? undefined) : undefined);
      if (!sourceId) {
        throw new Error(
          `Node "${(node as EtlNode).label || node.id}" has no bucket selected (and no pipeline destination to fall back to)`,
        );
      }
      await storageEnv(sourceId, stem, node.kind === "target" ? "target" : "source");
    }
    if (c.type === "database") {
      if (!c.connection_id) {
        throw new Error(`Node "${(node as EtlNode).label || node.id}" has no connection selected`);
      }
      await databaseEnv(c.connection_id, stem, node.kind === "target", node as EtlNode);
    }
    if (node.kind === "source" && isStreamSource(c)) {
      await streamEnv(node as EtlNode, c, stem);
    }
    // An HTTP node's own URL, held to the same rule as a broker's address —
    // and to the proxy's PORT rule, which is a separate denial with an
    // identical-looking symptom. Found live: a reverse-ETL target pointed at
    // an allow-listed host on :8099 failed with a bare
    // `403 Client Error: Forbidden for url: http://…:8099/hook`, which reads
    // as the endpoint refusing rather than the proxy refusing the port.
    if (c.type === "http_api") {
      const url = (c as { url?: string }).url;
      const portWhy = egressPortRefusal(url, { pullMode: egressPullMode() });
      if (portWhy) {
        throw new Error(
          `${node.kind === "target" ? "Target" : "Source"} "${node.label || node.id}": ${portWhy}`,
        );
      }
      await assertEgress(
        node as EtlNode,
        staticEgressHost(url),
        node.kind === "target" ? "writes to" : "reads from",
      );
    }
    // A named SaaS target writes through a connection that already exists, so
    // there is no second copy of the CRM's credential to manage. The row is
    // scoped by user_id: a stale connection id in a shared graph cannot reach
    // another tenant's CRM.
    if (node.kind === "target" && c.type === "saas") {
      if (!c.connection_id) {
        throw new Error(
          `Node "${(node as EtlNode).label || node.id}" has no SaaS connection selected`,
        );
      }
      const { loadWritableConnection, saasWriteAuth } = await import("@/utils/saas/write.server");
      let auth: { base: string; token: string; vendor: string };
      try {
        const conn = await loadWritableConnection(pipeline.user_id, c.connection_id);
        auth = await saasWriteAuth(conn.config);
      } catch (e) {
        throw new Error(`Node "${(node as EtlNode).label || node.id}": ${(e as Error).message}`);
      }
      env[`${stem}_BASE`] = auth.base;
      env[`${stem}_TOKEN`] = auth.token;
      secretValues.push(auth.token);
    }
    // A reverse-ETL target's bearer token, picked as a secret on the node.
    if (node.kind === "target" && c.type === "http_api" && c.auth_secret) {
      // Owner-only, like every value bound into the run's environment (R419).
      const value = await resolveSecretRefs(pipeline.user_id, `{{secret:${c.auth_secret}}}`).catch(
        (e: Error) => {
          throw new Error(`Node "${(node as EtlNode).label || node.id}": ${e.message}`);
        },
      );
      if (!value || value === `{{secret:${c.auth_secret}}}`) {
        throw new Error(
          `Node "${(node as EtlNode).label || node.id}": the secret "${c.auth_secret}" is not set for this account (Settings → Secrets).`,
        );
      }
      env[`${stem}_AUTH_TOKEN`] = value;
      secretValues.push(value);
    }
  }

  // Engine-managed incremental cursors: a source node marked incremental
  // reads its last high-water mark from ETL_<NODE>_CURSOR; the generated code
  // reports the new maximum in metrics.watermarks and finalizeEtlRun persists
  // it. Server-held state, so a pipeline cannot skip data by mis-editing a
  // bucket object — and an operator can inspect it in etl_pipeline_state.
  const incrementalNodes = (graph?.nodes ?? []).filter((n) => {
    const c = (n as EtlNode).config as {
      incremental?: { cursor_column?: string };
      mode?: string;
      type?: string;
    };
    return (
      Boolean(c.incremental?.cursor_column) ||
      c.mode === "cdc" ||
      c.type === "ingest" ||
      isAutoIngest(c) ||
      isStreamSource(c)
    );
  });
  if (incrementalNodes.length) {
    const { data: state, error: stateErr } = await supabaseAdmin
      .from("etl_pipeline_state")
      .select("node_id, cursor_value")
      .eq("pipeline_id", pipeline.id);
    // FOUND IN R253. A cursor that could not be read was a cursor that was
    // not there, so every incremental source started from the beginning: a
    // full re-read, appended again to targets that already held it. The run
    // goes through the retry ladder instead.
    if (stateErr) {
      throw new Error(
        `Could not read the pipeline's incremental cursors, so the run did not start (it would have read every source from the beginning): ${stateErr.message}`,
      );
    }
    const cursors = new Map((state ?? []).map((r) => [r.node_id, r.cursor_value]));
    for (const node of incrementalNodes) {
      const value = cursors.get(node.id);
      if (value) env[`${envKey(node.id)}_CURSOR`] = value;
    }
  }

  // A continuous pipeline is the same program told to loop. The poll
  // interval and the rollover budget ride in env, so changing the schedule
  // needs no recompile and a run never outlives its sandbox's own limit.
  if (pipeline.schedule === CONTINUOUS_SCHEDULE) {
    env.ETL_CONTINUOUS = "1";
    env.ETL_POLL_SECONDS = String(Math.max(1, pipeline.poll_seconds ?? 5));
    env.ETL_CONTINUOUS_MAX_SECONDS = String(continuousRolloverMinutes() * 60);
    // Every target a lakehouse table: the tick's loads and its positions
    // commit in one transaction, and a crash after the commit cannot replay.
    env.ETL_PIPELINE_ID = pipeline.id;
    if (exactlyOnceEligible(graph)) env.ETL_EXACTLY_ONCE = "1";
  }

  // Lakehouse nodes: the app reads and loads them for the sandbox, which holds
  // no lakehouse credential (sandboxLake.server). Access is checked HERE first,
  // as the pipeline's owner, so a graph that cannot run fails before a
  // container starts; the app checks again on every read and commit.
  // A catalog asset that resolved to a lakehouse table is a lakehouse node
  // for the access check: the schema it names must be one the owner reaches.
  const effective = (n: { kind: string; config: unknown }) => {
    const c = n.config as { type?: string };
    return (n.kind === "source" && isCatalogAsset(c) ? unwrapSourceConfig(c) : c) as {
      type?: string;
      schema?: string;
    };
  };
  const lakehouseNodes = (graph?.nodes ?? []).filter((n) => effective(n).type === "lakehouse");
  if (lakehouseNodes.length) {
    const { lakehouseConfig, accessibleSchemas, catalogUrlToLibpq } =
      await import("@/utils/lakehouse/core.server");
    const cfg = lakehouseConfig();
    if (!cfg) {
      throw new Error(
        "This pipeline uses the lakehouse, but the deployment has no lakehouse configured (LAKEHOUSE_CATALOG_URL).",
      );
    }
    const schemaRows = await accessibleSchemas(pipeline.user_id);
    const allowed = new Set(schemaRows.map((sch) => sch.name));
    const sheetTargets = lakehouseNodes
      .filter((n) => n.kind === "target")
      .map((n) => {
        const c = effective(n) as { schema?: string; table?: string };
        return { schema: c.schema ?? "", table: c.table ?? "" };
      })
      .filter((t) => t.schema && t.table);
    if (sheetTargets.length) {
      const { sheetOwnedRefusal } = await import("@/utils/sheets/owned.server");
      const why = await sheetOwnedRefusal(sheetTargets);
      if (why) throw new Error(why);
    }
    for (const node of lakehouseNodes) {
      const schema = effective(node).schema ?? "";
      if (!allowed.has(schema)) {
        throw new Error(
          `Node "${(node as EtlNode).label || node.id}": no access to lakehouse schema "${schema}" — ` +
            `it doesn't exist, or nobody shared it with this pipeline's owner`,
        );
      }
    }
    // A node's schema is only where it starts: its query can name others,
    // and a shared table can carry its owner's policy (R225).
    const { lakehouseNodesRefusal } = await import("@/utils/lakehouse/pipelineGuard.server");
    const refusal = await lakehouseNodesRefusal(
      pipeline.user_id,
      schemaRows,
      lakehouseNodes.map((node) => {
        const c = effective(node) as {
          schema?: string;
          table?: string;
          mode?: string;
          query?: string;
        };
        return {
          label: (node as EtlNode).label || node.id,
          kind: node.kind === "target" ? ("target" as const) : ("source" as const),
          schema: c.schema ?? "",
          table: c.table,
          mode: node.kind === "target" ? "table" : c.mode,
          query: c.query,
        };
      }),
    );
    if (refusal) throw new Error(refusal);
    // What this run may do in the lake, and nothing else (lakeManifest.ts).
    lake = etlLakeManifest(pipeline, graph, { skipTargets: opts?.skipTargets }) ?? undefined;
    // The Spark engine's lakehouse target is written by the CLUSTER: its
    // executors put Parquet in object storage themselves, so there is no app
    // in the middle the way there is for everything else a sandbox does. What
    // they get is a credential for this run's staging prefix and nothing else
    // (R230); the app still does the load, from the batch the sandbox names.
    //
    // Only for a real sandbox session. This function is also called to fail a
    // start fast and to collect the values a run's output must not carry, and
    // neither has a session: minting a credential for them would issue one per
    // log read and hand back one the sandbox never had.
    if (
      opts?.sessionId &&
      engineOf(pipeline.engine) === "spark" &&
      lake &&
      Object.keys(lake.writes).length
    ) {
      const { stagingPrefix } = await import("@/utils/lakehouse/sandboxLake.server");
      const { assumeScopedCredentials } = await import("@/utils/lakehouse/sts.server");
      const { lakeTarget } = await import("@/utils/ml/experimentArtifacts.server");
      const lt = await lakeTarget();
      if (!lt) throw new Error("The lakehouse's data path is not an s3:// URL.");
      const prefix = `${stagingPrefix(opts.sessionId)}out/`;
      const scoped = await assumeScopedCredentials({
        target: lt.target,
        scope: { write: [prefix] },
        label: `etl-${pipeline.id.slice(0, 8)}`,
      });
      env.ETL_LAKEHOUSE_STAGE_URL = `s3://${lt.bucket}/${prefix}`;
      // The rows it stages are the owner's: under their customer key (R442).
      // On S3 only: S3A names a key with SSE-KMS, which Cloud Storage does not
      // read, so there the cluster stages under the bucket's own (R443).
      const files = await import("@/utils/lakehouse/customerKeyFiles.server");
      const kms =
        files.lakehouseStore() === "s3" ? await files.lakeObjectKmsKey(pipeline.user_id) : null;
      if (kms) env.ETL_LAKEHOUSE_S3_KMS_KEY_ID = kms;
      env.ETL_LAKEHOUSE_S3_URL_STYLE = cfg.s3.urlStyle;
      env.ETL_LAKEHOUSE_S3_USE_SSL = cfg.s3.useSsl ? "true" : "false";
      if (cfg.s3.endpoint) env.ETL_LAKEHOUSE_S3_ENDPOINT = cfg.s3.endpoint;
      if (scoped) {
        env.ETL_LAKEHOUSE_S3_KEY_ID = scoped.accessKeyId;
        env.ETL_LAKEHOUSE_S3_SECRET = scoped.secretAccessKey;
        env.ETL_LAKEHOUSE_S3_SESSION_TOKEN = scoped.sessionToken;
        secretValues.push(scoped.secretAccessKey, scoped.sessionToken);
      } else {
        // No STS on this store: the cluster keeps the lake's own credentials,
        // and sts.server has said so once. The catalog is still not here —
        // the load is the app's either way. On the AWS chain those are
        // temporary (R465): the session token goes too, or S3A is refused,
        // and the job has until they expire (an hour, on a chained role).
        const { lakeCredentials } = await import("@/utils/lakehouse/lakeCredentials.server");
        const own = await lakeCredentials();
        env.ETL_LAKEHOUSE_S3_KEY_ID = own.accessKeyId;
        env.ETL_LAKEHOUSE_S3_SECRET = own.secretAccessKey;
        secretValues.push(own.secretAccessKey);
        if (own.sessionToken) {
          env.ETL_LAKEHOUSE_S3_SESSION_TOKEN = own.sessionToken;
          secretValues.push(own.sessionToken);
        }
      }
    }
  }

  // CDC slots are named server-side so two pipelines can never collide on one
  // slot by both defaulting a node id like "n1".
  for (const node of graph?.nodes ?? []) {
    if (((node as EtlNode).config as { mode?: string }).mode === "cdc") {
      env[`${envKey(node.id)}_SLOT`] = cdcSlotName(pipeline.id, node.id);
    }
  }

  // Schema-drift policies read last run's shape from ETL_<NODE>_SCHEMA; the
  // generated code reports the new shape in metrics.schemas and finalizeEtlRun
  // persists it under 'schema:<node>' rows in etl_pipeline_state.
  const driftNodes = (opts?.skipTargets ? [] : (graph?.nodes ?? [])).filter((n) => {
    const p = ((n as EtlNode).config as { schema_policy?: string }).schema_policy;
    return p === "warn" || p === "strict";
  });
  if (driftNodes.length) {
    const { data: state } = await supabaseAdmin
      .from("etl_pipeline_state")
      .select("node_id, cursor_value")
      .eq("pipeline_id", pipeline.id)
      .like("node_id", "schema:%");
    const schemas = new Map((state ?? []).map((r) => [r.node_id, r.cursor_value]));
    for (const node of driftNodes) {
      const value = schemas.get(`schema:${node.id}`);
      if (value) env[`${envKey(node.id)}_SCHEMA`] = value;
    }
  }

  // Code-mode contract (and a convenience for AI-generated scripts): the
  // pipeline-level destination is always exposed as ETL_DEST_*.
  if (pipeline.dest_catalog_source_id) {
    await storageEnv(pipeline.dest_catalog_source_id, "ETL_DEST", "target");
  }

  // User bindings: KEY={{secret:NAME}} lines, resolved as the owner and
  // owner-only: the pipeline's code reads its environment, so a secret merely
  // shared with the owner never resolves into it (R419, VA-2026-10-25-29; the
  // MCP sandbox has had the same rule since R382). A binding that fails to
  // resolve is dropped, not fatal — the run proceeds and the code that needed
  // it reports a missing variable (the MCP rule, for the same diagnosability
  // reason).
  for (const line of (pipeline.secret_refs ?? "").split("\n")) {
    const m = line.trim().match(SECRET_BINDING_RE);
    if (!m) continue;
    try {
      const value = await resolveSecretRefs(pipeline.user_id, m[2]);
      if (value && value !== m[2]) {
        env[m[1]] = value;
        secretValues.push(value);
      }
    } catch {
      /* dropped */
    }
  }

  // The Spark engine: where the sandbox's Spark Connect client dials. gRPC
  // cannot go through the HTTP egress proxy, so the endpoint's host joins the
  // no-proxy list — the prelude applies this env before the client connects.
  if (engineOf(pipeline.engine) === "spark") {
    const { sparkClusterSettings } = await import("@/utils/etl/sparkCluster.server");
    const { provider, staticUrl, token: connectToken } = await sparkClusterSettings();
    // Under `k8s` the endpoint belongs to the run, not to the deployment, and
    // it does not exist until the run's driver does — so a missing one is only
    // an error once the sandbox is actually asking for its environment.
    const sparkConnectUrl = provider === "k8s" ? (opts?.sparkConnectUrl ?? null) : staticUrl;
    if (!sparkConnectUrl) {
      if (provider === "static") {
        throw new Error(
          "This pipeline uses the Spark engine, but no Spark Connect endpoint is configured (Admin → Developer runtime → Spark engine).",
        );
      }
      if (opts?.requireSparkEndpoint) {
        throw new Error("This run's Spark cluster is not ready yet.");
      }
      return { env, secretValues, lake };
    }
    env.ETL_SPARK_CONNECT_URL = sparkConnectUrl;
    let host = "";
    try {
      host = new URL(sparkConnectUrl.replace(/^sc:\/\//i, "http://")).hostname;
    } catch {
      /* an unparseable URL fails in the sandbox with Spark's own message */
    }
    const noProxy = noProxyList(internalAppUrl(), host ? [host] : []);
    env.NO_PROXY = noProxy;
    env.no_proxy = noProxy;
    // A token riding in the URL must never reach the run's logs.
    const token = /[;?&]token=([^;&\s]+)/i.exec(sparkConnectUrl);
    if (token) secretValues.push(decodeURIComponent(token[1]));
    // The static endpoint's pre-shared token (SPARK_CONNECT_TOKEN), handed to the
    // run as its own variable so the URL stays clean. sparkRunToken returns null
    // when the URL already embeds one (it wins) or for a k8s run. The generated
    // client reads ETL_SPARK_CONNECT_TOKEN or a URL token, whichever it finds.
    const runToken = sparkRunToken(provider, connectToken, sparkConnectUrl);
    if (runToken) {
      env.ETL_SPARK_CONNECT_TOKEN = runToken;
      secretValues.push(runToken);
    }
  }
  return { env, secretValues, lake };
}

/**
 * Replace every secret value with *** before logs are persisted or shown.
 * Longest first: a value scrubbed after a shorter one it contains would be
 * left in pieces (R292).
 */
export function scrubSecrets(text: string, secretValues: string[]): string {
  let out = text;
  for (const v of [...secretValues].sort((a, b) => b.length - a.length)) {
    if (v && v.length >= 4) out = out.split(v).join("***");
  }
  return out;
}

// ── Bundle served to the sandbox ────────────────────────────────────────────

/**
 * Prelude prepended to every run's script. Fetches the resolved env over HTTP
 * (so secrets never appear in code), then pip-installs the pipeline's
 * requirements. Underscore-prefixed names keep the user's namespace clean.
 */
/** Deterministic, pipeline-scoped replication-slot name (Postgres: 63 chars, [a-z0-9_]). */
export function cdcSlotName(pipelineId: string, nodeId: string): string {
  const pid = pipelineId.replace(/-/g, "").slice(0, 10);
  const nid = nodeId.toLowerCase().replace(/[^a-z0-9_]/g, "");
  return `aswarm_${pid}_${nid}`.slice(0, 63);
}

/**
 * Best-effort drop of a pipeline's CDC replication slots. A leaked slot makes
 * the source Postgres retain WAL FOREVER, so deletion must at least try; a
 * dead or unreachable database only costs a warning, never blocks the delete.
 */
export async function dropCdcSlots(pipeline: EtlPipelineRow): Promise<void> {
  const graph = normalizeGraph(pipeline.graph);
  // Only PostgreSQL leaves one behind: every other log is read and nothing is
  // made (cdcReaders.ts). One read by column now may have had a slot before.
  const cdcNodes = (graph?.nodes ?? []).filter((n) => {
    const c = (n as EtlNode).config as { mode?: string; provider?: string; type?: string };
    return (
      c.mode === "cdc" &&
      c.type === "database" &&
      (!c.provider || pipelineCapability(c.provider)?.cdc === "wal2json")
    );
  });
  if (!cdcNodes.length) return;
  const { executeWarehouseQuery } = await import("@/utils/warehouse/drivers.server");
  const { loadWarehouseConnectionForUser } = await import("@/utils/warehouse/connections.server");
  for (const node of cdcNodes) {
    const connectionId = ((node as EtlNode).config as { connection_id?: string }).connection_id;
    if (!connectionId) continue;
    const slot = cdcSlotName(pipeline.id, node.id);
    try {
      const conn = await loadWarehouseConnectionForUser(
        supabaseAdmin,
        { connectionId },
        pipeline.user_id,
      );
      await executeWarehouseQuery(
        conn.config,
        `SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = '${slot.replace(/[^a-z0-9_]/g, "")}'`,
        10,
      );
      console.log(`[etl] cdc: dropped slot ${slot}`);
    } catch (e) {
      console.warn(`[etl] cdc: could not drop slot ${slot}: ${(e as Error).message}`);
    }
  }
}

export type EtlAlertPolicy = {
  on_failure: boolean;
  on_success: boolean;
  on_recovery: boolean;
  /** A new registry schema, drift a "warn" target logged, messages set aside. */
  on_data_issue: boolean;
};

/** The pipeline's alert policy, with pre-migration rows getting the defaults. */
export function etlAlertPolicy(pipeline: { alerts?: unknown }): EtlAlertPolicy {
  const raw = (pipeline.alerts ?? {}) as Partial<EtlAlertPolicy>;
  return {
    on_failure: raw.on_failure !== false,
    on_success: raw.on_success === true,
    on_recovery: raw.on_recovery !== false,
    on_data_issue: raw.on_data_issue !== false,
  };
}

export function etlPrelude(): string {
  return [
    `import json as _j, os as _os, subprocess as _sp, sys as _sys`,
    `import httpx as _hx`,
    `_r = _hx.post(`,
    `    _os.environ['AGENTSWARMS_ORIGIN'].rstrip('/') + '/api/notebook/runtime/source',`,
    `    json={'part': 'etl_env'},`,
    `    headers={'Authorization': 'Bearer ' + _os.environ.get('AGENTSWARMS_TOKEN', '')},`,
    `    timeout=60,`,
    `)`,
    `_r.raise_for_status()`,
    `_bundle = _r.json()`,
    `_os.environ.update({k: str(v) for k, v in (_bundle.get('env') or {}).items()})`,
    `# The secret values handed to this run, kept for as long as it runs: the`,
    `# batch runner scrubs what it posts with them, so a secret replaced or`,
    `# deleted mid-run is still scrubbed (R292).`,
    `_sys._agentswarms_scrub = list(getattr(_sys, '_agentswarms_scrub', None) or []) + [`,
    `    str(v) for v in (_bundle.get('scrub') or [])`,
    `]`,
    `_reqs = [r for r in (_bundle.get('requirements') or []) if r.strip()]`,
    `if _reqs:`,
    `    print('[etl] installing ' + str(len(_reqs)) + ' package(s)')`,
    `    # -q keeps a SUCCESSFUL install out of the logs, but check=True with -q`,
    `    # reports a failure as bare "non-zero exit status" and throws away the`,
    `    # one thing that explains it — a version conflict, an unreachable host,`,
    `    # or ~/.local's tmpfs filling up all look identical. Capture instead,`,
    `    # and print what pip said only when it matters.`,
    `    _p = _sp.run(`,
    `        [_sys.executable, '-m', 'pip', 'install', '--user', '--no-input', '-q', *_reqs],`,
    `        capture_output=True, text=True,`,
    `    )`,
    `    if _p.returncode != 0:`,
    `        print('[etl] pip install FAILED (exit ' + str(_p.returncode) + ') for: ' + ', '.join(_reqs))`,
    `        for _stream in (_p.stdout, _p.stderr):`,
    `            if _stream and _stream.strip():`,
    `                print(_stream[-4000:])`,
    `        raise RuntimeError('pip install failed — see the output above')`,
    `    # The sandbox mounts an EMPTY tmpfs at ~/.local, so the user site dir`,
    `    # did not exist when this interpreter started and is NOT on sys.path --`,
    `    # pip just created it, so add it now or every install is invisible.`,
    `    import site as _site`,
    `    _site.addsitedir(_site.getusersitepackages())`,
    `    import importlib as _il`,
    `    _il.invalidate_caches()`,
    ``,
    ``,
  ].join("\n");
}

/** The code bundle for an ETL batch session (source route, default part). */
export async function etlBundleFor(
  etlRunId: string,
  userId: string,
): Promise<{ code: string } | { error: string }> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, source_code, user_id")
    .eq("id", etlRunId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!run) return { error: "ETL run not found for this session" };
  return { code: etlPrelude() + run.source_code };
}

/** A preview session's stash inside notebook_runtime_sessions.inputs. */
export type EtlPreviewStash = { pipeline_id: string; node_id: string };

export function etlPreviewStashOf(inputs: unknown): EtlPreviewStash | null {
  const raw = (inputs as { __etl_preview?: unknown } | null)?.__etl_preview;
  if (!raw || typeof raw !== "object") return null;
  const p = raw as { pipeline_id?: unknown; node_id?: unknown };
  return typeof p.pipeline_id === "string" && typeof p.node_id === "string"
    ? { pipeline_id: p.pipeline_id, node_id: p.node_id }
    : null;
}

/** Preview bundle: freshly compiled sampled script for one node. */
export async function etlPreviewBundleFor(
  stash: EtlPreviewStash,
  userId: string,
): Promise<{ code: string } | { error: string }> {
  const { data: pipeline } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", stash.pipeline_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!pipeline) return { error: "Pipeline not found for this session" };
  const graph = normalizeGraph(pipeline.graph);
  if (!graph) return { error: "This pipeline has no visual graph to preview" };
  try {
    return { code: etlPrelude() + compilePreview(graph, stash.node_id) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Preview env: source credentials only — no destinations, no drift baselines. */
export async function etlPreviewEnvFor(
  stash: EtlPreviewStash,
  userId: string,
): Promise<
  | { env: Record<string, string>; requirements: string[]; scrub: string[]; lake?: LakeManifest }
  | { error: string }
> {
  const { data: pipeline } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", stash.pipeline_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!pipeline) return { error: "Pipeline not found for this session" };
  const graph = normalizeGraph(pipeline.graph);
  if (!graph) return { error: "This pipeline has no visual graph to preview" };
  const { env, secretValues, lake } = await resolveRunEnv(pipeline, { skipTargets: true });
  env.AGENTSWARMS_ETL_PREVIEW = "1";
  // A preview samples: the app reads no more than the preview shows.
  if (lake) lake.rowLimit = PREVIEW_SAMPLE_ROWS;
  const requirements = previewRequirementsFor(graph)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  // A preview's output is shown from its session row, which nothing on this
  // side scrubs, so the sandbox scrubs it before posting (R292).
  return { env, requirements, scrub: secretValues, lake };
}

/** Streamed-rows drain ceiling per run. */
const ETL_INGEST_MAX_ROWS = 100_000;

/**
 * The "etl_ingest" part: this pipeline's staged webhook rows. When consuming,
 * everything at or below the cursor — durably loaded by the previous run —
 * is deleted first; what remains (and anything newer) comes back with its
 * staging id so the run can report a new cursor. Previews read without
 * consuming.
 */
export async function etlIngestFor(
  pipelineId: string,
  userId: string,
  opts: { cursor?: string | null; consume?: boolean },
): Promise<
  { rows: Record<string, unknown>[]; max_id: number | null; truncated: boolean } | { error: string }
> {
  const { data: pipeline } = await supabaseAdmin
    .from("etl_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!pipeline) return { error: "Pipeline not found for this session" };

  const cursor = Number(opts.cursor);
  if (opts.consume && Number.isFinite(cursor) && cursor > 0) {
    const { error: consumeErr } = await supabaseAdmin
      .from("etl_ingest_events")
      .delete()
      .eq("pipeline_id", pipelineId)
      .lte("id", cursor);
    if (consumeErr) {
      console.warn(
        `[etl] pipeline ${pipelineId}: consumed events up to ${cursor} could not be deleted: ${consumeErr.message}; they will be offered again`,
      );
    }
  }

  const PAGE = 1000;
  const rows: Record<string, unknown>[] = [];
  let maxId: number | null = null;
  let truncated = false;
  for (let from = 0; ;) {
    const { data: chunk, error } = await supabaseAdmin
      .from("etl_ingest_events")
      .select("id, payload, received_at")
      .eq("pipeline_id", pipelineId)
      .gt("id", from)
      .order("id", { ascending: true })
      .limit(PAGE);
    if (error) return { error: error.message };
    if (!chunk?.length) break;
    for (const r of chunk) {
      rows.push({
        ...(r.payload as Record<string, unknown>),
        _ingest_id: r.id,
        _ingest_received_at: r.received_at,
      });
      maxId = r.id;
    }
    from = chunk[chunk.length - 1].id;
    if (rows.length >= ETL_INGEST_MAX_ROWS) {
      truncated = true;
      break;
    }
  }
  return { rows, max_id: maxId, truncated };
}

/** Row ceiling for datasets served into a pipeline — beyond it, truncate loudly. */
const ETL_DATASET_MAX_ROWS = 200_000;

/**
 * The "etl_dataset" part: rows of one platform dataset the session's OWNER
 * holds, paged out of the row store. Grantee masking never applies because
 * only the owner's own tables resolve — the query is scoped to the token's
 * subject, exactly like every other part.
 */
export async function etlDatasetFor(
  tableId: string,
  userId: string,
): Promise<{ rows: Record<string, unknown>[]; truncated: boolean } | { error: string }> {
  const { data: table } = await supabaseAdmin
    .from("user_data_tables")
    .select("id")
    .eq("id", tableId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!table) return { error: "Dataset not found for this session" };
  // Ordered and error-checked already; what it lacked was an offset that
  // advances by the response. Under a server cap below PAGE this read a scatter
  // and called it truncated, and an ETL step over a scatter produces output that
  // is wrong rather than short.
  let rows: Record<string, unknown>[];
  let truncated = false;
  try {
    const scan = await scanDatasetRows(tableId, ETL_DATASET_MAX_ROWS);
    rows = scan.rows;
    truncated = scan.truncated;
  } catch (err) {
    return { error: err instanceof Error ? err.message : "could not read the dataset" };
  }
  return { rows, truncated };
}

/** The "etl_env" part: resolved env, requirements list, and the values to scrub. */
export async function etlEnvFor(
  etlRunId: string,
  userId: string,
  sessionId?: string,
): Promise<
  | { env: Record<string, string>; requirements: string[]; scrub: string[]; lake?: LakeManifest }
  | { error: string }
> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, pipeline_id, user_id, spark_connect_url")
    .eq("id", etlRunId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!run) return { error: "ETL run not found for this session" };
  const { data: pipeline } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", run.pipeline_id)
    .maybeSingle();
  if (!pipeline) return { error: "Pipeline no longer exists" };
  const { env, secretValues, lake } = await resolveRunEnv(pipeline, {
    sessionId,
    sparkConnectUrl: run.spark_connect_url,
    requireSparkEndpoint: true,
    // This is the one call that is about to become a running sandbox, so it
    // is the one that knows which run the staged files belong to.
    runId: run.id,
  });
  // Same staleness, one layer down: the stored requirements were computed by
  // the compiler that ran at the last save. When the SQL step moved off ibis
  // the replacement package was in the new requirements and the old ones went
  // on installing ibis, so the fix could not take even where the program was
  // right. A visual pipeline's packages follow from its graph — the canvas
  // rewrites them on every edit and offers no field to hand-edit — so they are
  // derived here, for the engine this run uses. A code pipeline's list is
  // typed by a person and is left exactly alone.
  const graph = pipeline.mode === "visual" ? normalizeGraph(pipeline.graph) : null;
  const reqText = graph
    ? pipelineRequirements(graph, engineOf(pipeline.engine))
    : (pipeline.requirements ?? "");
  const requirements = reqText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  // FOUND IN R292. finalizeEtlRun and appendPartialLogs scrub against the
  // values current when the output arrives: a secret replaced or deleted
  // mid-run was not on that list, and the value the run printed was stored
  // in clear. Every value in here is already in env, so the sandbox learns
  // nothing new; it keeps them for the run's lifetime and scrubs before it
  // posts.
  return { env, requirements, scrub: secretValues, lake };
}

// ── Run lifecycle ───────────────────────────────────────────────────────────

export async function startEtlRun(
  pipeline: EtlPipelineRow,
  trigger: "manual" | "schedule" | "trigger" | "chain",
  params?: Record<string, unknown>,
): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  if (!pipeline.source_code.trim()) {
    // A VISUAL PIPELINE SAVES EVEN WHEN ITS GRAPH DOES NOT COMPILE. A draft is
    // allowed to be half-wired, and the save toast says exactly what is wrong
    // — but by the time anyone presses Run that toast is four seconds gone,
    // and an empty `source_code` is the SYMPTOM, not the reason. The graph is
    // still sitting in the row, so recompile it and say what the editor said.
    //
    // Found by pressing Run on a pipeline the editor had just refused: the
    // banner on the canvas named the node and the column, and the run refused
    // with a sentence that reads like the pipeline is empty.
    const graph = normalizeGraph(pipeline.graph);
    if (graph) {
      try {
        analyzeGraph(graph);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }
    return { ok: false, error: "Pipeline has no code to run" };
  }
  // THE GENERATED PROGRAM IS A CACHE, NOT THE DEFINITION.
  //
  // For a visual pipeline the GRAPH is what somebody built; `source_code` is
  // what the last save compiled it to. The two drift the moment the compiler
  // changes, and the editor only recompiles on save — where the button is
  // disabled when nothing has changed. So an upgraded deployment went on
  // running last release's program, per pipeline, until somebody happened to
  // edit that pipeline for some other reason.
  //
  // Found live, twice in one sitting: a fix to the SQL step (ibis → duckdb)
  // and a fix to the target fqn a run reports both failed to reach a pipeline
  // created twenty minutes earlier, and the second left a lineage edge
  // pointing at a filename that does not exist. Recompiling here costs
  // microseconds and makes "the fix shipped" mean the same thing for every
  // pipeline. A graph the CURRENT compiler refuses stops the run with the
  // compiler's own sentence, which is what the canvas would have said —
  // better than silently running a program built from rules it now fails.
  let sourceCode = pipeline.source_code;
  if (pipeline.mode === "visual") {
    const graph = normalizeGraph(pipeline.graph);
    if (graph) {
      try {
        sourceCode = compilePipeline(graph, engineOf(pipeline.engine));
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }
  }

  // Resolve the env now to fail fast on a missing destination — a run that
  // dies inside the sandbox on a config error costs a cold start to discover.
  try {
    await resolveRunEnv(pipeline);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  // Overlap policy. Append targets double-load under overlapping runs, so the
  // default refuses a second start while one is queued, running, or waiting
  // out a retry backoff — from ANY trigger, not just the schedule.
  if (!pipeline.allow_concurrent) {
    const { count: overlapping } = await supabaseAdmin
      .from("etl_runs")
      .select("id", { count: "exact", head: true })
      .eq("pipeline_id", pipeline.id)
      .in("status", ["queued", "running", "retrying"]);
    if ((overlapping ?? 0) > 0) {
      return {
        ok: false,
        error:
          "A run of this pipeline is already in progress. Enable “Allow concurrent runs” in Settings to permit overlap.",
      };
    }
  }

  const { count } = await supabaseAdmin
    .from("etl_runs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", pipeline.user_id)
    .in("status", ["queued", "running"]);
  const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
  const maxConcurrent =
    (await getPlatformResources()).etlMaxConcurrentRunsPerUser ||
    DEFAULT_MAX_CONCURRENT_RUNS_PER_USER;
  if ((count ?? 0) >= maxConcurrent) {
    return {
      ok: false,
      error:
        `Concurrent run limit reached (${maxConcurrent}). Wait for a running pipeline to ` +
        `finish, or raise the limit under Admin -> Developer runtime.`,
    };
  }

  // Per-run params override pipeline defaults key-by-key; the merged object is
  // pinned on the run row (forensics) and handed to entrypoint(inputs).
  const mergedParams = {
    ...((pipeline.default_params as Record<string, unknown> | null) ?? {}),
    ...(params ?? {}),
  };

  const { data: run, error: insErr } = await supabaseAdmin
    .from("etl_runs")
    .insert({
      pipeline_id: pipeline.id,
      user_id: pipeline.user_id,
      status: "queued",
      trigger,
      source_code: sourceCode,
      params: (Object.keys(mergedParams).length ? mergedParams : null) as Json,
      retries_remaining: pipeline.retry_count ?? 0,
      attempt: 1,
    })
    .select("*")
    .single();
  if (insErr || !run) return { ok: false, error: insErr?.message ?? "Failed to create run" };

  auditEvent({
    userId: pipeline.user_id,
    action: "etl.run.start",
    resourceType: "etl_pipeline",
    resourceId: pipeline.id,
    resourceName: pipeline.name,
    detail: {
      trigger,
      run_id: run.id,
      ...(Object.keys(mergedParams).length ? { params: mergedParams } : {}),
    },
  });

  // Lakehouse nodes read Parquet through the egress proxy; make sure it
  // admits the lake endpoint before the sandbox finds out it does not.
  await import("@/utils/notebookRuntime/egressApply.server")
    .then((m) => m.ensurePlatformEgress())
    .then((r) => {
      if (!r.applied) console.warn("[etl] egress allow-list:", r.reason);
    })
    .catch(() => {});
  const launched = await launchAttempt(run.id, pipeline, mergedParams, 1);
  return launched.ok ? { ok: true, runId: run.id } : launched;
}

/**
 * Start (or restart) the sandbox for one attempt of a run. A start failure —
 * runtime down, concurrency cap — flows through the same retry ladder as an
 * in-sandbox failure, because "the runtime was briefly unavailable" is
 * precisely the transient failure retries exist for.
 */
async function launchAttempt(
  runId: string,
  pipeline: EtlPipelineRow,
  params: Record<string, unknown>,
  attempt: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Record the attempt BEFORE trying to launch: a failed launch must count
  // against the ladder (and grow the backoff), which it silently did not when
  // the attempt number was only written on the success path.
  const { error: attemptErr } = await supabaseAdmin
    .from("etl_runs")
    .update({ attempt })
    .eq("id", runId);
  if (attemptErr) {
    console.warn(
      `[etl] run ${runId}: attempt ${attempt} could not be recorded: ${attemptErr.message}; a failed launch will not count against the retry ladder`,
    );
  }

  if (engineOf(pipeline.engine) === "spark") {
    const { sparkClusterSettings } = await import("@/utils/etl/sparkCluster.server");
    if ((await sparkClusterSettings()).provider === "k8s") {
      // A per-run cluster takes minutes to come up, which is far too long to
      // hold a "Run now" request or a scheduler sweep open. The run stays
      // queued while it does; the orphan reaper knows to wait, and the
      // driver's own deadline ends it even if this process dies here.
      // Detached, so an unhandled rejection here would take the process down
      // rather than the run: every failure inside becomes a failed attempt.
      void provisionThenLaunch(runId, pipeline, params, attempt).catch((e) =>
        console.warn("[etl] spark provisioning failed:", (e as Error).message),
      );
      return { ok: true };
    }
  }
  return startRunSandbox(runId, pipeline, params, attempt);
}

/**
 * Create this run's own Spark cluster, wait for it to answer, then start the
 * sandbox. The reference is recorded as soon as the objects exist — before the
 * slow wait — because a cluster nobody has written down is the one that leaks.
 */
async function provisionThenLaunch(
  runId: string,
  pipeline: EtlPipelineRow,
  params: Record<string, unknown>,
  attempt: number,
): Promise<void> {
  const { acquireSparkCluster, awaitSparkClusterReady, releaseSparkCluster } =
    await import("@/utils/etl/sparkCluster.server");
  let ref: string | null = null;
  try {
    // A previous attempt's cluster is dead weight the moment this one starts.
    const { data: prior } = await supabaseAdmin
      .from("etl_runs")
      .select("spark_cluster_ref")
      .eq("id", runId)
      .maybeSingle();
    await releaseSparkCluster(prior?.spark_cluster_ref);

    const cluster = await acquireSparkCluster({
      runId,
      userId: pipeline.user_id,
      timeoutMinutes: pipeline.timeout_minutes ?? 30,
    });
    ref = cluster.ref;
    await supabaseAdmin
      .from("etl_runs")
      .update({ spark_cluster_ref: cluster.ref, spark_connect_url: cluster.url })
      .eq("id", runId);
    await awaitSparkClusterReady(cluster.ref);
  } catch (e) {
    await releaseSparkCluster(ref).catch(() => {});
    await failOrRetry(
      runId,
      pipeline,
      `Attempt ${attempt} could not start: ${(e as Error).message}`,
    );
    return;
  }
  // The run may have been cancelled while its cluster was coming up.
  const { data: still } = await supabaseAdmin
    .from("etl_runs")
    .select("status")
    .eq("id", runId)
    .maybeSingle();
  if (!still || !["queued", "running", "retrying"].includes(still.status)) {
    await releaseSparkCluster(ref).catch(() => {});
    return;
  }
  const launched = await startRunSandbox(runId, pipeline, params, attempt);
  if (!launched.ok) await releaseSparkCluster(ref).catch(() => {});
}

/** Start the sandbox for one attempt. */
async function startRunSandbox(
  runId: string,
  pipeline: EtlPipelineRow,
  params: Record<string, unknown>,
  attempt: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { session } = await startSession({
      userId: pipeline.user_id,
      kind: "batch",
      etlRunId: runId,
      entrypoint: "entrypoint",
      inputs: params,
      // A continuous run ends itself at the rollover; the sandbox's own
      // limit sits past it so the run is never cut off mid-tick.
      maxMinutes:
        pipeline.schedule === CONTINUOUS_SCHEDULE ? continuousRolloverMinutes() + 10 : undefined,
    });
    // FOUND IN R307 (sweep 10). Starting a sandbox takes seconds - five to
    // ten on Docker Desktop - and a Cancel pressed meanwhile found no session
    // to stop and wrote "cancelled". This write then put "running" over it,
    // and the run went on to succeed, writing to its targets after the
    // person had cancelled it. The run takes the sandbox only while it is
    // still queued.
    const { data: took, error: recErr } = await supabaseAdmin
      .from("etl_runs")
      .update({
        status: "running",
        session_id: session.id,
        started_at: new Date().toISOString(),
      })
      .eq("id", runId)
      .eq("status", "queued")
      .select("id");
    if (!recErr && !took?.length) {
      await stopSession(session).catch((e) =>
        console.warn("[etl] could not stop a sandbox its run gave up:", (e as Error).message),
      );
      const { data: now } = await supabaseAdmin
        .from("etl_runs")
        .select("status")
        .eq("id", runId)
        .maybeSingle();
      return {
        ok: false,
        error: `The run was ${now?.status ?? "removed"} while its sandbox was starting, so the sandbox was stopped and nothing ran.`,
      };
    }
    if (recErr) {
      // FOUND FROM THE SURVEY (R78). The sandbox is running and the run row
      // does not know its session: nothing can cancel it, and the reconciler
      // sees a queued run with nothing behind it. Stopped now, while the id
      // is in hand, and the attempt fails as an attempt.
      await stopSession(session).catch((e) =>
        console.warn("[etl] could not stop an unrecorded run sandbox:", (e as Error).message),
      );
      await failOrRetry(
        runId,
        pipeline,
        `Attempt ${attempt} started but its session could not be recorded: ${recErr.message}; the sandbox was stopped again`,
      );
      return { ok: false, error: recErr.message };
    }
    return { ok: true };
  } catch (e) {
    const message = (e as Error).message;
    await failOrRetry(runId, pipeline, `Attempt ${attempt} could not start: ${message}`);
    return { ok: false, error: message };
  }
}

/** Backoff: 60s, 2m, 4m, 8m, 16m. */
function backoffMs(attempt: number): number {
  return 60_000 * 2 ** Math.max(0, attempt - 1);
}

/**
 * A failed attempt either schedules the next one or finalises the run as
 * failed. The single place both failure paths (start failure, sandbox error)
 * converge, so the Runs tab and audit trail cannot disagree about what
 * happened.
 */
async function failOrRetry(
  runId: string,
  pipeline: EtlPipelineRow,
  errorMessage: string,
  /** What the attempt printed, when it ran at all. */
  attemptLogs = "",
): Promise<void> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, attempt, retries_remaining, logs, status")
    .eq("id", runId)
    .maybeSingle();
  if (!run || run.status === "cancelled") return;

  const stamp = new Date().toISOString();
  const attemptHeader = `\n\n===== attempt ${run.attempt} failed at ${stamp} =====\n${errorMessage}\n`;
  // R607: the attempt's output replaces its own live tail; it is not appended to it.
  const logs = logsWithAttempt(run.logs, run.attempt ?? 1, attemptLogs, LOG_CAP, attemptHeader);

  if ((run.retries_remaining ?? 0) > 0) {
    const retryAt = new Date(Date.now() + backoffMs(run.attempt)).toISOString();
    const { data: claimed } = await supabaseAdmin
      .from("etl_runs")
      .update({
        status: "retrying",
        retries_remaining: run.retries_remaining - 1,
        retry_at: retryAt,
        error: errorMessage.slice(0, 4000),
        logs,
      })
      .eq("id", runId)
      .in("status", ["queued", "running", "retrying"])
      .select("id");
    if (!claimed?.length) return;
    // The backoff is up to sixteen minutes, and a per-run Spark cluster does
    // nothing during it but cost money. The next attempt creates a fresh one.
    await releaseRunCluster(runId);
    auditEvent({
      userId: pipeline.user_id,
      action: "etl.run.retry_scheduled",
      resourceType: "etl_pipeline",
      resourceId: pipeline.id,
      resourceName: pipeline.name,
      detail: { run_id: runId, attempt: run.attempt, retry_at: retryAt },
    });
    return;
  }

  const { data: claimedFail } = await supabaseAdmin
    .from("etl_runs")
    .update({
      status: "failed",
      error: errorMessage.slice(0, 4000),
      logs,
      finished_at: stamp,
    })
    .eq("id", runId)
    .in("status", ["queued", "running", "retrying"])
    .select("id");
  if (!claimedFail?.length) return;
  await releaseRunCluster(runId);
  const { error: stampErr } = await supabaseAdmin
    .from("etl_pipelines")
    .update({ last_run_at: stamp, last_run_status: "failed" })
    .eq("id", pipeline.id);
  if (stampErr) {
    // The run is failed; the pipeline's badge is not (R78).
    console.warn(
      `[etl] pipeline ${pipeline.id}: last status could not be stamped failed: ${stampErr.message}; the list shows the previous run's until it is`,
    );
  }
  auditEvent({
    userId: pipeline.user_id,
    action: "etl.run.failed",
    resourceType: "etl_pipeline",
    resourceId: pipeline.id,
    resourceName: pipeline.name,
    detail: { run_id: runId, attempts: run.attempt, error: errorMessage.slice(0, 500) },
  });
  if (etlAlertPolicy(pipeline).on_failure) {
    // The reason, not the traceback's first line: a run that failed in Python
    // read "Traceback (most recent call last): File …" in the bell.
    const { errorLead } = await import("@/lib/mlConsole");
    void notifyUser(pipeline.user_id, {
      title: `Pipeline "${pipeline.name}" failed`,
      body: `${errorLead(errorMessage, 450)} (after ${run.attempt} attempt${run.attempt > 1 ? "s" : ""})`,
      link: "/etl",
    }).catch(() => {});
  }
}

/**
 * Live log streaming: the batch runner posts its captured stdout periodically
 * while an ETL run executes; this replaces the running attempt's log tail so
 * the Logs dialog can follow along. Values that scrub at finalisation are
 * scrubbed here too — a secret must not be visible for twenty minutes and
 * redacted afterwards.
 */
export async function appendPartialLogs(etlRunId: string, logs: string): Promise<void> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, pipeline_id, status, logs, attempt")
    .eq("id", etlRunId)
    .maybeSingle();
  if (!run || run.status !== "running") return;
  const { data: pipeline, error: pipelineErr } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", run.pipeline_id)
    .maybeSingle();
  // FOUND IN R253. "Scrub what we can" scrubbed NOTHING whenever the secrets
  // could not be resolved - the pipeline unreadable, or one secret it uses
  // deleted mid-run, which makes resolveRunEnv throw - and the live log was
  // written with every other secret in it, in clear. A partial log is a
  // convenience; this tick is skipped, and the final log is scrubbed or
  // withheld in finalizeEtlRun.
  if (pipelineErr || !pipeline) return;
  let secretValues: string[];
  try {
    secretValues = (await resolveRunEnv(pipeline)).secretValues;
  } catch {
    return;
  }
  const { error: logErr } = await supabaseAdmin
    .from("etl_runs")
    // R607: replaces the running attempt's part only; earlier attempts stay.
    .update({
      logs: logsWithAttempt(run.logs, run.attempt ?? 1, scrubSecrets(logs, secretValues), LOG_CAP),
    })
    .eq("id", etlRunId)
    .eq("status", "running");
  if (logErr) {
    console.warn(`[etl] run ${etlRunId}: partial logs could not be written: ${logErr.message}`);
  }
}

/**
 * Finalise runs whose sandbox ended without a result callback — a crashed
 * container, a missed POST, or an app restart mid-run. Without this a run can
 * sit "running" forever while its session row plainly says error, which is
 * the one lie an observability surface must never tell. Success results are
 * recovered from the session row (the batch runner stores them there too);
 * anything else goes through the ordinary retry ladder.
 */
/**
 * Release a run's own Spark cluster, if it had one.
 *
 * Called from every terminal path — success, exhausted retries, cancellation —
 * because the replica that ends a run is rarely the one that started it, and
 * the only durable pointer to the cluster is the run row.
 */
async function releaseRunCluster(runId: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from("etl_runs")
    .select("spark_cluster_ref")
    .eq("id", runId)
    .maybeSingle();
  if (!data?.spark_cluster_ref) return;
  const { releaseSparkCluster } = await import("@/utils/etl/sparkCluster.server");
  await releaseSparkCluster(data.spark_cluster_ref).catch((e) =>
    console.warn("[etl] could not release the run's Spark cluster:", (e as Error).message),
  );
  const { error: clearErr } = await supabaseAdmin
    .from("etl_runs")
    .update({ spark_cluster_ref: null })
    .eq("id", runId);
  if (clearErr) {
    console.warn(
      `[etl] run ${runId}: the released cluster's ref could not be cleared: ${clearErr.message}; it will read as still held`,
    );
  }
}

export async function reconcileOrphanedEtlRuns(): Promise<number> {
  const graceAgo = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: liveRuns, error: liveErr } = await supabaseAdmin
    .from("etl_runs")
    .select("id, pipeline_id, session_id, status, created_at, spark_cluster_ref")
    .in("status", ["queued", "running"])
    .lt("created_at", graceAgo)
    .limit(20);
  if (liveErr) console.warn(`[etl] orphan pass skipped: live runs unreadable: ${liveErr.message}`);
  let reconciled = 0;
  for (const run of liveRuns ?? []) {
    let outcome: { status: string; result?: unknown; logs?: string; error?: string | null } | null =
      null;
    if (run.session_id) {
      const { data: session, error: sessionErr } = await supabaseAdmin
        .from("notebook_runtime_sessions")
        .select("status, result, logs, error")
        .eq("id", run.session_id)
        .maybeSingle();
      // FOUND IN R253. A session that could not be read was "no longer
      // exists", and a LIVE run was finalized as failed while its sandbox
      // kept working - then retried, so a second run started beside it.
      if (sessionErr) {
        console.warn(
          `[etl] run ${run.id}: left running, its session could not be read: ${sessionErr.message}`,
        );
        continue;
      }
      if (!session) {
        outcome = { status: "error", error: "The run's sandbox session no longer exists." };
      } else if (session.status === "succeeded") {
        outcome = {
          status: "succeeded",
          result: session.result ?? undefined,
          logs: session.logs ?? "",
        };
      } else if (["error", "stopped"].includes(session.status)) {
        outcome = {
          status: "error",
          logs: session.logs ?? "",
          // Same treatment the preview gets. A scheduled run that fails at 3am
          // is read from the run list hours later, with no chance to reproduce
          // it interactively — so the recorded error is the whole story, and
          // "PermissionError: Forbidden" is not a story.
          error: etlErrorMessage(
            [session.error, session.logs].filter(Boolean).join("\n") ||
              "The sandbox ended without reporting a result.",
          ),
        };
      } // starting/running/ready -> genuinely still going; leave it alone.
    } else if (run.status === "queued") {
      // A run whose own Spark cluster is still coming up has no session yet,
      // and that is not an orphan: provisioning one is minutes, not seconds.
      const { sparkStartupSeconds } = await import("@/utils/etl/sparkCluster.server");
      const provisioning =
        run.spark_cluster_ref &&
        Date.parse(run.created_at) > Date.now() - (sparkStartupSeconds() + 120) * 1000;
      if (!provisioning) {
        outcome = { status: "error", error: "The run never acquired a sandbox session." };
      }
    }
    if (outcome) {
      await finalizeEtlRun(run.id, outcome);
      reconciled++;
    }
  }
  return reconciled;
}

/**
 * Engine-managed positions, persisted AFTER a durable load: a crash between
 * the two re-reads rows, never skips them. Shared by a run's end and by a
 * continuous run's every tick.
 */
export async function persistEtlWatermarks(
  pipeline: { id: string; user_id: string },
  watermarks: Record<string, unknown>,
  now = new Date().toISOString(),
): Promise<string[]> {
  // FOUND FROM THE SURVEY (R78). A watermark that was not saved is a cursor
  // the next run does not have: it reads from the previous one and loads
  // the same rows again. The failures are returned, node by node, so the run
  // that succeeded can say what it could not keep.
  const failed: string[] = [];
  for (const [nodeId, value] of Object.entries(watermarks)) {
    if (value === null || value === undefined) continue;
    const { error } = await supabaseAdmin.from("etl_pipeline_state").upsert(
      {
        pipeline_id: pipeline.id,
        node_id: nodeId.slice(0, 64),
        user_id: pipeline.user_id,
        cursor_value: String(value).slice(0, 512),
        updated_at: now,
      },
      { onConflict: "pipeline_id,node_id" },
    );
    if (error) failed.push(`${nodeId}: ${error.message}`);
  }
  if (failed.length > 0) {
    console.warn(
      `[etl] pipeline ${pipeline.id}: watermark(s) could not be saved — ${failed.join("; ")}. The next run reads from the previous cursor.`,
    );
  }
  return failed;
}

/** How many messages a run's metrics say its stream sources set aside. */
export function quarantinedIn(metrics: unknown): number {
  const streams = (metrics as { streams?: Record<string, { quarantined?: unknown }> } | null)
    ?.streams;
  if (!streams || typeof streams !== "object") return 0;
  return Object.values(streams).reduce(
    (n, s) => n + (typeof s?.quarantined === "number" ? s.quarantined : 0),
    0,
  );
}

/**
 * A continuous run reports after every tick: positions to persist, counters
 * to show. Nothing here ends the run — the sandbox's final callback does.
 */
export async function recordEtlProgress(
  runId: string,
  progress: Record<string, unknown>,
): Promise<void> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, status, pipeline_id, user_id, metrics")
    .eq("id", runId)
    .maybeSingle();
  if (!run || run.status !== "running") return;
  if (progress.streams || progress.drift) {
    // A continuous run is told about as it goes, not twelve hours later at
    // its rollover; the run's previous report says what was already told.
    const { data: pipeline } = await supabaseAdmin
      .from("etl_pipelines")
      .select("id, user_id, name, alerts")
      .eq("id", run.pipeline_id)
      .maybeSingle();
    if (pipeline) {
      await import("@/utils/etl/streamFindings.server")
        .then((m) =>
          m.reportStreamFindings(pipeline, progress, {
            quarantineAlready: quarantinedIn(run.metrics),
          }),
        )
        .catch((e: Error) =>
          console.warn(`[etl] run ${runId}: stream findings not reported: ${e.message}`),
        );
    }
  }
  const watermarks = progress.watermarks;
  if (watermarks && typeof watermarks === "object") {
    await persistEtlWatermarks(
      { id: run.pipeline_id, user_id: run.user_id },
      watermarks as Record<string, unknown>,
    );
  }
  const { error: progressErr } = await supabaseAdmin
    .from("etl_runs")
    .update({ metrics: progress as Json })
    .eq("id", runId)
    .eq("status", "running");
  if (progressErr) {
    console.warn(`[etl] run ${runId}: progress could not be recorded: ${progressErr.message}`);
  }
}

/** The retry sweep's entry: begin the next attempt of a retrying run. */
export async function restartEtlAttempt(runId: string): Promise<boolean> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, pipeline_id, attempt, params, status")
    .eq("id", runId)
    .eq("status", "retrying")
    .maybeSingle();
  if (!run) return false;
  // Claim the retry: retrying -> queued, exactly one winner. Without this,
  // two app replicas sweeping the same due retry both launch an attempt.
  const { data: claimed } = await supabaseAdmin
    .from("etl_runs")
    .update({ status: "queued", retry_at: null })
    .eq("id", runId)
    .eq("status", "retrying")
    .select("id");
  if (!claimed?.length) return false;
  const { data: pipeline } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", run.pipeline_id)
    .maybeSingle();
  if (!pipeline) return false;
  const launched = await launchAttempt(
    run.id,
    pipeline,
    (run.params as Record<string, unknown> | null) ?? {},
    run.attempt + 1,
  );
  return launched.ok;
}

/**
 * Called from the batch result callback when the finished session belongs to
 * an ETL run. Persists outcome (logs scrubbed), updates the pipeline's
 * last-run summary, kicks a catalog crawl of the destination, and notifies on
 * failure — a scheduled pipeline that fails silently at 3am is the exact
 * failure mode the runs table exists to prevent.
 */
export async function finalizeEtlRun(
  etlRunId: string,
  body: { status: string; result?: unknown; logs?: string; error?: string | null },
): Promise<void> {
  const { data: run } = await supabaseAdmin
    .from("etl_runs")
    .select("id, pipeline_id, user_id, status, logs, attempt")
    .eq("id", etlRunId)
    .maybeSingle();
  if (!run || run.status === "cancelled") return;

  const { data: pipeline, error: pipelineErr } = await supabaseAdmin
    .from("etl_pipelines")
    .select("*")
    .eq("id", run.pipeline_id)
    .maybeSingle();
  // R253: not finalized on a guess. The run stays live, and the orphan
  // reconciler finalizes it from its session on a later pass.
  if (pipelineErr) {
    console.warn(
      `[etl] run ${etlRunId}: not finalized yet, the pipeline could not be read: ${pipelineErr.message}`,
    );
    return;
  }

  // FOUND IN R253. When the secrets could not be resolved (one the pipeline
  // uses was deleted while it ran) this "scrubbed what it could", which was
  // nothing, and stored the logs and the error with every other secret in
  // clear. What cannot be scrubbed is withheld, and says why.
  let secretValues: string[] | null = [];
  if (pipeline) {
    try {
      secretValues = (await resolveRunEnv(pipeline)).secretValues;
    } catch {
      secretValues = null;
    }
  }
  const WITHHELD =
    "[withheld: a secret this pipeline uses changed while it ran, so this output could not be checked for secrets]";

  const ok = body.status !== "error";
  const attemptLogs =
    secretValues === null
      ? body.logs
        ? WITHHELD
        : ""
      : scrubSecrets(body.logs ?? "", secretValues).slice(0, LOG_CAP);
  const error = body.error
    ? secretValues === null
      ? `The run ended with an error. ${WITHHELD}`
      : scrubSecrets(body.error, secretValues).slice(0, 4000)
    : null;
  const metrics = body.result && typeof body.result === "object" ? (body.result as Json) : null;
  const now = new Date().toISOString();

  // A sandbox failure goes through the same retry ladder as a start failure;
  // notifyUser fires only when the ladder is exhausted (inside failOrRetry).
  if (!ok) {
    if (pipeline) {
      await failOrRetry(etlRunId, pipeline, error ?? "The run ended with an error.", attemptLogs);
    }
    return;
  }

  // Success. Attempt logs follow any prior attempts' logs so the whole story
  // of a retried run reads top to bottom in one place. R607: they replace the
  // live tail of this attempt the stream left in the log, instead of being
  // appended to it, which repeated the opening lines of every streamed run.
  const logs = logsWithAttempt(run.logs, run.attempt ?? 1, attemptLogs, LOG_CAP);
  // The terminal write is also the CLAIM: only a run still in a live status
  // can be finalised, and exactly one caller wins it — so a duplicate result
  // callback (or an orphan-reaper race with the real callback, or two app
  // replicas) cannot double-fire chains, alerts, lineage or crawls.
  const { data: claimed } = await supabaseAdmin
    .from("etl_runs")
    .update({ status: "succeeded", logs, error: null, metrics, finished_at: now })
    .eq("id", etlRunId)
    .in("status", ["queued", "running", "retrying"])
    .select("id");
  if (!claimed?.length) return;
  await releaseRunCluster(etlRunId);

  if (pipeline) {
    // The row in hand still carries the PREVIOUS run's status — read the
    // recovery transition off it before stamping the new one.
    const wasFailing = pipeline.last_run_status === "failed";
    const { error: stampErr } = await supabaseAdmin
      .from("etl_pipelines")
      .update({ last_run_at: now, last_run_status: "succeeded" })
      .eq("id", pipeline.id);
    if (stampErr) {
      // The run is closed; the pipeline's badge is not (R78).
      console.warn(
        `[etl] pipeline ${pipeline.id}: last status could not be stamped succeeded: ${stampErr.message}; the list shows the previous run's until it is`,
      );
    }

    const alerts = etlAlertPolicy(pipeline);
    const rowsLoaded = (metrics as { rows_loaded?: number } | null)?.rows_loaded;
    if (alerts.on_recovery && wasFailing) {
      void notifyUser(pipeline.user_id, {
        title: `Pipeline "${pipeline.name}" recovered`,
        body: `Back to green${typeof rowsLoaded === "number" ? ` — ${rowsLoaded} row(s) loaded` : ""} after the previous run failed.`,
        link: "/etl",
      }).catch(() => {});
    } else if (alerts.on_success) {
      void notifyUser(pipeline.user_id, {
        title: `Pipeline "${pipeline.name}" succeeded`,
        body: typeof rowsLoaded === "number" ? `${rowsLoaded} row(s) loaded.` : "Run finished.",
        link: "/etl",
      }).catch(() => {});
    }

    auditEvent({
      userId: run.user_id,
      action: "etl.run.succeeded",
      resourceType: "etl_pipeline",
      resourceId: pipeline.id,
      resourceName: pipeline.name,
      detail: { run_id: etlRunId, metrics: metrics ?? undefined },
    });

    // Engine-managed incremental: the generated code reports the maximum
    // cursor it loaded per node under metrics.watermarks; persisting AFTER a
    // durable load is what makes a crash-between-the-two safe (rows re-read,
    // never skipped).
    const watermarks = (metrics as { watermarks?: Record<string, unknown> } | null)?.watermarks;
    if (watermarks && typeof watermarks === "object") {
      const lost = await persistEtlWatermarks(pipeline, watermarks, now);
      if (lost.length > 0) {
        // Succeeded, and said so; what it could not keep is on the run, where
        // the next run's duplicates will be looked for.
        const { error: noteErr } = await supabaseAdmin
          .from("etl_runs")
          .update({
            error: `Succeeded, but the watermark could not be saved for ${lost.join("; ")}. The next run reads from the previous cursor.`,
          })
          .eq("id", etlRunId);
        if (noteErr) {
          console.warn(
            `[etl] run ${etlRunId}: the lost-watermark note could not be written: ${noteErr.message}`,
          );
        }
      }
    }

    // Target schemas persist like watermarks: AFTER the durable load, keyed
    // 'schema:<node>' so cursors and shapes share the state table cleanly.
    const schemas = (metrics as { schemas?: Record<string, unknown> } | null)?.schemas;
    if (schemas && typeof schemas === "object") {
      for (const [nodeId, value] of Object.entries(schemas)) {
        if (!value || typeof value !== "object") continue;
        const { error: schemaErr } = await supabaseAdmin.from("etl_pipeline_state").upsert(
          {
            pipeline_id: pipeline.id,
            node_id: `schema:${nodeId}`.slice(0, 64),
            user_id: pipeline.user_id,
            cursor_value: JSON.stringify(value),
            updated_at: now,
          },
          { onConflict: "pipeline_id,node_id" },
        );
        if (schemaErr) {
          console.warn(
            `[etl] pipeline ${pipeline.id}: the schema seen at ${nodeId} could not be recorded: ${schemaErr.message}; drift will be judged against the previous one`,
          );
        }
      }
    }

    // What the stream sources and targets found. A continuous run told the
    // owner at each tick (recordEtlProgress), so its rollover says nothing new.
    if (!(metrics as { continuous?: boolean } | null)?.continuous) {
      await import("@/utils/etl/streamFindings.server")
        .then((m) => m.reportStreamFindings(pipeline, metrics))
        .catch((e: Error) =>
          console.warn(`[etl] run ${etlRunId}: stream findings not reported: ${e.message}`),
        );
    }

    if (pipeline.dest_catalog_source_id) {
      // Fire-and-forget: the load is already durable; a crawl failure should
      // show up on the catalog source, not fail a succeeded run.
      void crawlDestination(pipeline).catch((e) =>
        console.warn("[etl] post-run crawl failed:", (e as Error).message),
      );
    }

    // Lineage is recorded for EVERY target, not only crawlable ones. A pipeline
    // that lands in the built-in lakehouse has no destination catalog source —
    // the lakehouse browses itself — and gating lineage on one meant those
    // pipelines recorded no edges at all, so a number on a dashboard could not
    // be traced back to the files it came from. The edge is attached to the
    // catalog source that holds the UPSTREAM instead, which is the source whose
    // lineage view should show where its data went.
    {
      // Catalog lineage: each source descriptor feeds each produced asset.
      // Scoped to source_system 'etl' so crawler-derived lineage (Databricks
      // system tables) and pipeline-derived lineage coexist per source.
      const targets = ((metrics as { targets?: { fqn?: string }[] } | null)?.targets ?? [])
        .map((t) => t.fqn)
        .filter((f): f is string => Boolean(f));
      const sources = [
        ...new Set(
          ((metrics as { lineage_sources?: unknown[] } | null)?.lineage_sources ?? []).map(String),
        ),
      ];
      // source_id is NOT NULL, so an edge needs a catalog source to belong to:
      // the destination's when there is one, otherwise the first source node's.
      const graph = normalizeGraph(pipeline.graph);
      const graphNodes = (graph?.nodes ?? []) as EtlNode[];
      const upstreamSourceId = graphNodes
        .filter((n) => n.kind === "source")
        .map((n) => {
          const c = n.config as { type?: string; catalog_source_id?: string; source_id?: string };
          // A catalog asset belongs to its catalog source outright.
          return isCatalogAsset(c) ? c.source_id : c.catalog_source_id;
        })
        .find(Boolean);
      const lineageSourceId =
        (pipeline.dest_catalog_source_id as string | null) ?? upstreamSourceId ?? null;

      if (targets.length && lineageSourceId) {
        // Wholesale replace of THIS pipeline's edges: targets can be renamed
        // between runs, so a delete keyed on the new fqns would strand the old.
        const { error: clearErr } = await supabaseAdmin
          .from("catalog_lineage")
          .delete()
          .eq("pipeline_id", pipeline.id)
          .eq("source_system", "etl");
        type LineageRow = Database["public"]["Tables"]["catalog_lineage"]["Insert"];
        const edges: LineageRow[] = (sources.length ? sources : [`etl:${pipeline.name}`]).flatMap(
          (up) =>
            targets.map((down) => ({
              user_id: pipeline.user_id,
              source_id: lineageSourceId,
              pipeline_id: pipeline.id,
              upstream_fqn: up.slice(0, 512),
              downstream_fqn: down,
              source_system: "etl",
              // Explicit, not defaulted: a bulk insert sends null for a key
              // some rows carry and others omit, and null is not the default.
              exact: true,
            })),
        );
        // Column edges: the columns the run saw per node, traced through the
        // graph by what each transform does. Written beside the table edges so
        // the same wholesale replace keeps both honest; capped so one opaque
        // wide step cannot flood the table.
        const targetsByNode = new Map(
          ((metrics as { targets?: { node?: string; fqn?: string }[] } | null)?.targets ?? [])
            .filter((t) => t.node && t.fqn)
            .map((t) => [t.node as string, t.fqn as string]),
        );
        const columnsSeen = (metrics as { columns?: Record<string, string[]> } | null)?.columns;
        if (graph && columnsSeen && targetsByNode.size) {
          try {
            const { traceColumnLineage } = await import("@/lib/columnLineage");
            const labelOf = new Map(
              graphNodes.filter((n) => n.kind === "source").map((n) => [n.id, lineageSourceOf(n)]),
            );
            for (const e of traceColumnLineage(graph, columnsSeen).slice(0, 4000)) {
              const up = labelOf.get(e.sourceNode);
              const down = targetsByNode.get(e.targetNode);
              if (!up || !down) continue;
              edges.push({
                user_id: pipeline.user_id,
                source_id: lineageSourceId,
                pipeline_id: pipeline.id,
                upstream_fqn: up.slice(0, 512),
                downstream_fqn: down,
                upstream_column: e.sourceColumn.slice(0, 255),
                downstream_column: e.targetColumn.slice(0, 255),
                source_system: "etl",
                exact: e.exact,
              });
            }
          } catch (e) {
            console.warn("[etl] column lineage not recorded:", (e as Error).message);
          }
        }
        // A failed insert used to vanish: the run succeeded, the graph stayed
        // empty, and nothing said why. Lineage is a view of the run, never
        // part of it, but a silent gap is not the same as an honest one.
        if (clearErr) {
          // The old edges stand; writing the new ones beside them would draw a
          // graph that was never true (R82).
          console.warn(
            `[etl] lineage not refreshed for "${pipeline.name}": the previous edges could not be cleared: ${clearErr.message}; the new ones were not written, so the old ones stand`,
          );
        } else {
          const { error: lineageError } = await supabaseAdmin.from("catalog_lineage").insert(edges);
          if (lineageError) {
            console.warn(
              `[etl] lineage not recorded for "${pipeline.name}" (${edges.length} edge(s)):`,
              lineageError.message,
            );
          }
        }
      }
    }

    // Chaining: pipelines configured to run after this one. Their own overlap
    // guards apply, and cycles are refused at save time, so a completion can
    // start at most the direct children.
    const { data: children } = await supabaseAdmin
      .from("etl_pipelines")
      .select("*")
      .eq("run_after", pipeline.id)
      .eq("is_active", true);
    for (const child of (children ?? []) as EtlPipelineRow[]) {
      const res = await startEtlRun(child, "chain");
      if (!res.ok) {
        console.warn(`[etl-chain] "${child.name}" did not start: ${res.error}`);
      }
    }

    // Beyond pipelines: the SQL models to build and the ML schedules to run,
    // as the owner, the way their own schedules would. Each is its own run
    // with its own record, so a failure there is visible on its own page and
    // never rewrites this run's outcome — the pipeline did succeed.
    const targets = chainTargetsOf(pipeline);
    // A continuous run "succeeds" at every rollover, which is not the event
    // a chain means; models and schedules keep their own clocks.
    if (hasChainTargets(targets) && pipeline.schedule !== CONTINUOUS_SCHEDULE) {
      void runChainTargets(pipeline, targets).catch((e) =>
        console.warn(`[etl-chain] after "${pipeline.name}":`, (e as Error).message),
      );
    }
  }
}

/** Start what a succeeded pipeline chains to besides other pipelines. */
async function runChainTargets(
  pipeline: EtlPipelineRow,
  targets: ReturnType<typeof chainTargetsOf>,
): Promise<void> {
  if (targets.sqlModels !== null) {
    const { buildSqlModels } = await import("@/utils/sqlModels/run.server");
    const res = await buildSqlModels({
      userId: pipeline.user_id,
      selected: targets.sqlModels,
      trigger: "chain",
    });
    if (res.status !== "success") {
      console.warn(
        `[etl-chain] SQL models after "${pipeline.name}": ${res.status}`,
        res.error ?? "",
      );
    }
  }
  if (targets.mlSchedules.length) {
    const { runMlSchedule } = await import("@/utils/ml/schedule.server");
    const { data: schedules } = await supabaseAdmin
      .from("ml_schedules")
      .select("*")
      .in("id", targets.mlSchedules)
      .eq("user_id", pipeline.user_id)
      .eq("is_active", true);
    for (const s of schedules ?? []) {
      const res = await runMlSchedule(s, "chain");
      if (!res.ok) console.warn(`[etl-chain] ML schedule "${s.name}" did not start: ${res.error}`);
    }
  }
}

/** Re-crawl the destination so what this run loaded appears as catalog assets. */
async function crawlDestination(pipeline: EtlPipelineRow): Promise<void> {
  const { runCrawl } = await import("@/utils/catalog/crawler.server");
  const { loadWarehouseConnectionForUser } = await import("@/utils/warehouse/connections.server");
  const { data: src } = await supabaseAdmin
    .from("catalog_sources")
    .select("*")
    .eq("id", pipeline.dest_catalog_source_id as string)
    // The run already refused a destination its owner does not own
    // (storageEnv); this crawl, under the service role, holds to it too.
    .eq("user_id", pipeline.user_id)
    .maybeSingle();
  if (!src) return;
  await runCrawl(
    pipeline.user_id,
    src,
    async (connectionId) =>
      (await loadWarehouseConnectionForUser(supabaseAdmin, { connectionId }, pipeline.user_id))
        .config,
    (s) => loadStorageConfig(pipeline.user_id, s),
  );
}

/** Cancel a queued/running run and tear its sandbox down. */
export async function cancelEtlRun(
  runId: string,
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: run, error: readErr } = await supabaseAdmin
    .from("etl_runs")
    .select("id, user_id, status, session_id, pipeline_id")
    .eq("id", runId)
    .eq("user_id", userId)
    .maybeSingle();
  if (readErr) return { ok: false, error: `The run could not be read: ${readErr.message}` };
  if (!run || !["queued", "running", "retrying"].includes(run.status)) {
    return { ok: false, error: "That run is not running." };
  }
  // FOUND FROM THE SURVEY (R78). This dropped the cancel's error and returned
  // true, then stopped the sandbox: a row still "running" over nothing, and
  // the page saying "Stopping". The record is written first, and the
  // sandbox is stopped only once the record says so.
  //
  // FOUND IN R307 (sweep 10). The write was not held to the status read
  // above, so a run that finished in between was turned to "cancelled"; and
  // the session to stop was the one read above, so a sandbox whose start
  // landed in between was left running. The cancel lands only on a live
  // run, and stops the session the row holds as it lands.
  const { data: cancelled, error: cancelErr } = await supabaseAdmin
    .from("etl_runs")
    .update({ status: "cancelled", finished_at: new Date().toISOString() })
    .eq("id", runId)
    .in("status", ["queued", "running", "retrying"])
    .select("session_id");
  if (cancelErr) {
    return {
      ok: false,
      error: `The run could not be marked cancelled: ${cancelErr.message}. It is still running — try again.`,
    };
  }
  if (!cancelled?.length) return { ok: false, error: "That run is not running." };
  const sessionId = cancelled[0].session_id ?? run.session_id;
  // FOUND IN R241. Only the succeeded and failed paths stamped the pipeline,
  // and both of them return early for a cancelled run — correctly, since a
  // cancel is not a failure. So nothing wrote the pipeline's last run at all,
  // and a pipeline whose only runs were cancelled read "last run: —" and
  // "never ran" on the ETL list. It ran; the operator stopped it. The list's
  // own RUN_STATUS_STYLE has carried a `cancelled` style the whole time —
  // the chip was built to show this and was never given it.
  //
  // Best effort on purpose: the run IS cancelled by the write above, and
  // failing to update the summary must not report the cancel as failed.
  const { error: stampErr } = await supabaseAdmin
    .from("etl_pipelines")
    .update({ last_run_at: new Date().toISOString(), last_run_status: "cancelled" })
    .eq("id", run.pipeline_id);
  if (stampErr) {
    // The run is cancelled; the pipeline's badge is not (R78).
    console.warn(
      `[etl] pipeline ${run.pipeline_id}: last status could not be stamped cancelled: ${stampErr.message}; the list shows the previous run's until it is`,
    );
  }

  await releaseRunCluster(runId);
  if (sessionId) {
    const session = await getSession(userId, sessionId);
    if (session) await stopSession(session).catch(() => {});
  }
  return { ok: true };
}
