// The built-in lakehouse: DuckDB attached to a DuckLake catalog.
//
// ARCHITECTURE. Table data is zstd Parquet in shared object storage; the
// transactional catalog (schemas, tables, file manifests, snapshots) is a
// Postgres the deployment provides (LAKEHOUSE_CATALOG_URL). Every app replica
// runs the same stateless attach, so the lakehouse scales exactly like the
// app: queries land on any replica, commits serialise through the catalog,
// and no replica owns files on disk. A single query's working set is still
// bounded by one replica — vectorised columnar execution is the speed story,
// not a cluster.
//
// GOVERNANCE. DuckDB has no per-user ACLs, so access control happens HERE,
// before any SQL reaches the engine:
//   * one statement per request, classified (select / dml / ddl) — anything
//     outside the classifier (ATTACH, COPY, SET, PRAGMA, INSTALL, …) is
//     refused by construction;
//   * SELECTs are parsed to an AST via json_serialize_sql and every base
//     table's schema is checked against the caller's owned + granted set;
//   * writes must be schema-qualified and hit an allowed schema;
//   * table functions (read_parquet et al) are refused — raw lake access
//     goes through governed lake views, not ad-hoc paths, because the S3
//     secret is engine-level and would otherwise let any user read any
//     bucket the deployment can.
// The audit trail and the query history are written for every statement.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { auditEvent } from "@/utils/audit.server";
import { applyTablePolicies, loadPolicies } from "@/utils/lakehouse/policies.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  blankLiterals,
  calledNames,
  callsVolatileFunction,
  qualifiedRefs,
  READ_STATEMENT_HEAD,
  sqlTextProblem,
  stripComments,
  tableReadRefusal,
  tableRefs,
  writeSubSelect,
} from "@/utils/lakehouse/sqlRefs";

import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { ENGINE_TIME_ZONE } from "@/lib/duckdbValues";
import { formatTimestampTz, isTimeZone } from "@/lib/timeZones";
import { registerFunctionsFor } from "@/utils/lakehouse/userFunctions.server";
import {
  changesErrorInWords,
  findChangesCalls,
  quoteChangesNames,
} from "@/utils/lakehouse/changesCall";
import type { FeedUse } from "@/utils/lakehouse/changeFeeds.server";
import {
  fittingTableName,
  LAKEHOUSE_TABLE_NAME,
  LAKEHOUSE_TABLE_RULE,
} from "@/lib/lakehousePolicyInput";
import { usesAiSqlFunctions } from "@/utils/aiSql/core";
import type { RemoteFunctionStats } from "@/lib/remoteFunctions";
import { runWithAiSql, type AiSqlStats } from "@/utils/aiSql/run.server";
import { queryStatusOf, viaFromAuditLabel, type QuerySource, type QueryVia } from "@/lib/queryLog";
import { recordQueryRun } from "@/utils/queryLog/record.server";
import { stoppedMessage } from "@/lib/statementRun";
import { loadDuckDbClient } from "@/utils/data/duckdbClient.server";
import {
  credentialStamp,
  knownLakeSecrets,
  lakeCredentials,
  type LakeCredentials,
} from "@/utils/lakehouse/lakeCredentials.server";

export type LakehouseConfig = {
  catalog: string;
  dataUrl: string;
  /**
   * Where the store is and how to address it. Not its credentials: those are
   * fixed keys or temporary ones from the AWS chain, and every signer asks
   * lakeCredentials() for them at the moment it signs (R465).
   */
  s3: {
    endpoint?: string;
    region?: string;
    useSsl: boolean;
    urlStyle: string;
  };
};

export function lakehouseConfig(): LakehouseConfig | null {
  const url = process.env.LAKEHOUSE_CATALOG_URL?.trim();
  const dataUrl = process.env.LAKEHOUSE_DATA_URL?.trim();
  if (!url || !dataUrl) return null;
  return {
    catalog: catalogUrlWithPassword(url, process.env.LAKEHOUSE_CATALOG_PASSWORD?.trim()),
    dataUrl,
    s3: {
      endpoint: process.env.LAKEHOUSE_S3_ENDPOINT?.trim() || undefined,
      region: process.env.LAKEHOUSE_S3_REGION?.trim() || undefined,
      useSsl: (process.env.LAKEHOUSE_S3_USE_SSL ?? "true").toLowerCase() !== "false",
      urlStyle: process.env.LAKEHOUSE_S3_URL_STYLE?.trim() || "vhost",
    },
  };
}

/**
 * The catalog URL with LAKEHOUSE_CATALOG_PASSWORD in it, when the URL carries
 * none (R479). A deploy keeps the password in a secret store and the address
 * in plain settings: ECS and Kubernetes hand a secret over as a whole
 * variable, so the two arrive apart. A URL that has a password keeps it, as
 * Compose's always did. Encoded here: the URL setter leaves a `%` as it is,
 * and catalogUrlToLibpq's decodeURIComponent would then refuse the URL.
 */
export function catalogUrlWithPassword(url: string, password: string | undefined): string {
  if (!password) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.password) return url;
  u.password = encodeURIComponent(password);
  return u.toString();
}

export function lakehouseEnabled(): boolean {
  return lakehouseConfig() !== null;
}

/** postgres:// URL → the libpq keyword string DuckLake's ATTACH wants. */
export function catalogUrlToLibpq(raw: string): string {
  const u = new URL(raw);
  const kv: string[] = [];
  kv.push(`dbname=${u.pathname.replace(/^\//, "") || "postgres"}`);
  kv.push(`host=${u.hostname}`);
  if (u.port) kv.push(`port=${u.port}`);
  if (u.username) kv.push(`user=${decodeURIComponent(u.username)}`);
  if (u.password) kv.push(`password=${decodeURIComponent(u.password)}`);
  for (const [k, v] of u.searchParams) kv.push(`${k}=${v}`);
  return kv.join(" ");
}

// ── Engine lifecycle ────────────────────────────────────────────────────────

let enginePromise: Promise<DuckDBInstance> | null = null;

/** SQL-string escape for values interpolated into setup DDL (secrets, attach). */
function sq(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

/**
 * The lakehouse store's S3 secret, without a scope: the engine's own, and the
 * base of every customer key's scoped one (customerKeyFiles.server), which
 * must reach the same store the same way and differ only in its key.
 *
 * `creds` from lakeCredentials(): temporary ones (the AWS chain) carry a
 * session token, without which the store refuses the key (R465).
 */
export function lakehouseS3SecretParts(cfg: LakehouseConfig, creds: LakeCredentials): string[] {
  return [
    "TYPE s3",
    `KEY_ID ${sq(creds.accessKeyId)}`,
    `SECRET ${sq(creds.secretAccessKey)}`,
    ...(creds.sessionToken ? [`SESSION_TOKEN ${sq(creds.sessionToken)}`] : []),
    ...(cfg.s3.endpoint ? [`ENDPOINT ${sq(cfg.s3.endpoint)}`] : []),
    ...(cfg.s3.region ? [`REGION ${sq(cfg.s3.region)}`] : []),
    `URL_STYLE ${sq(cfg.s3.urlStyle)}`,
    `USE_SSL ${cfg.s3.useSsl ? "true" : "false"}`,
  ];
}

async function createEngine(cfg: LakehouseConfig): Promise<DuckDBInstance> {
  const { DuckDBInstance } = await loadDuckDbClient();
  // Admin -> Developer runtime wins, then the env var, then the default. The
  // old form clamped threads to 2-8 regardless, which meant a 16-core host
  // could never be told to use more than half of itself.
  const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
  const resources = await getPlatformResources();
  const instance = await DuckDBInstance.create(":memory:", {
    threads: String(Math.max(1, resources.lakehouseThreads)),
  });
  const c = await instance.connect();
  // The same zone as the browser engine, for every connection on this
  // instance, so a day computed here is the day the Workbench shows (R195).
  // Not fatal: without ICU there is no TimeZone setting and it is UTC anyway.
  await c.run(`SET GLOBAL TimeZone='${ENGINE_TIME_ZONE}'`).catch(() => undefined);
  try {
    await c.run("INSTALL ducklake; INSTALL postgres; INSTALL httpfs; INSTALL azure;");
    // Iceberg (and avro, which it needs) are installed HERE, before httpfs
    // is loaded: once it is, DuckDB downloads extensions through it and the
    // container's CA store refuses ("Failed to download extension avro",
    // seen live twice; the same INSTALL succeeds before LOAD httpfs). A
    // download that fails once is retried once. Never fatal: a lakehouse
    // without Iceberg is still a lakehouse, and the catalog features say so.
    let icebergInstalled = false;
    for (let attempt = 0; attempt < 2 && !icebergInstalled; attempt++) {
      try {
        await c.run("INSTALL avro; INSTALL iceberg;");
        icebergInstalled = true;
      } catch (e) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        console.warn("[lakehouse] iceberg extension unavailable:", firstLine(e));
      }
    }
    // Excel, for uploads of .xlsx files into a new table (R690). Installed
    // before httpfs loads for the same reason as Iceberg; never fatal: an
    // engine without it refuses Excel uploads and says so.
    let excelInstalled = false;
    try {
      await c.run("INSTALL excel;");
      excelInstalled = true;
    } catch (e) {
      console.warn("[lakehouse] excel extension unavailable:", firstLine(e));
    }
    await c.run("LOAD ducklake; LOAD postgres; LOAD httpfs; LOAD azure;");
    icebergLoaded = false;
    if (icebergInstalled) {
      try {
        await c.run("LOAD avro; LOAD iceberg;");
        icebergLoaded = true;
      } catch (e) {
        console.warn("[lakehouse] iceberg extension did not load:", firstLine(e));
      }
    }
    excelLoaded = false;
    if (excelInstalled) {
      try {
        await c.run("LOAD excel;");
        excelLoaded = true;
      } catch (e) {
        console.warn("[lakehouse] excel extension did not load:", firstLine(e));
      }
    }
    const creds = await lakeCredentials();
    const s3parts = lakehouseS3SecretParts(cfg, creds);
    // MEMORY AND SPILL. Without these a query larger than RAM kills the
    // process — DuckDB's default is "fail rather than spill" when no temp
    // directory is set. A bounded memory limit plus a spill directory turns
    // that class of failure into a slower query, which is the only acceptable
    // behaviour for a shared engine.
    const spillDir = path.join(os.tmpdir(), "agentswarms-lakehouse-spill");
    await fs.mkdir(spillDir, { recursive: true }).catch(() => {});
    await c.run(`SET memory_limit=${sq(resources.lakehouseMemoryLimit)};`);
    await c.run(`SET temp_directory=${sq(spillDir.replace(/\\/g, "/"))};`);
    await c.run(
      `SET max_temp_directory_size=${sq(process.env.LAKEHOUSE_SPILL_LIMIT?.trim() || "20GB")};`,
    );
    // DuckLake retries a losing commit itself before giving up. Those knobs
    // ship at defaults (10 attempts / 100ms / 1.5x) and are invisible; expose
    // them so an operator facing heavy write contention can tune them without
    // patching us.
    const retryCount = Number(process.env.LAKEHOUSE_COMMIT_RETRIES ?? "") || 10;
    const retryWait = Number(process.env.LAKEHOUSE_COMMIT_RETRY_WAIT_MS ?? "") || 100;
    await c.run(`SET ducklake_max_retry_count=${Math.max(0, Math.min(50, retryCount))};`);
    await c.run(`SET ducklake_retry_wait_ms=${Math.max(10, Math.min(5_000, retryWait))};`);

    // PARQUET METADATA CACHE. Reading remote Parquet costs a footer round trip
    // per file per query; caching that on the shared engine measured ~20%
    // faster across DIFFERENT queries over the same files (231/233/239ms vs
    // 252/290/320ms), which is the case the result cache does not cover.
    //
    // It is safe because DuckLake never rewrites a data file: a write adds new
    // UUID-named paths and the catalog decides which are live, so content at a
    // cached path cannot change. Foreign files behind a lake mount CAN be
    // overwritten, and those were checked separately — DuckDB validated the
    // entry and returned the new content.
    //
    // Its siblings were measured and rejected: enable_http_metadata_cache was
    // slower and less consistent, prefetch_all_parquet_files bought nothing.
    if (process.env.LAKEHOUSE_METADATA_CACHE !== "false") {
      await c.run("SET parquet_metadata_cache=true;");
    }
    // CATALOG CONNECTIONS. The Postgres pool behind the DuckLake attachment
    // holds sessions per WORKER PROCESS, and its default acquire mode is
    // 'force' — "always connect, ignore the limit" — so without both of these
    // nothing bounds workers × replicas against the catalog's
    // max_connections. Measured on the compose catalog: 32 concurrent queries
    // over a 300-file table held 3 pool sessions unbounded, and stayed at the
    // limit once one was set (at the cost of queueing when it is tight). 8 is
    // above what a worker uses, and it is a ceiling an operator can size
    // against: LAKEHOUSE_CATALOG_CONNECTIONS × workers × replicas, plus one
    // session per worker for the attachment itself.
    const catalogConns = Number(process.env.LAKEHOUSE_CATALOG_CONNECTIONS ?? "") || 8;
    await c.run(`SET pg_pool_max_connections=${Math.max(1, Math.min(256, catalogConns))};`);
    await c.run("SET pg_pool_acquire_mode='wait';");
    await c.run(`CREATE OR REPLACE SECRET lakehouse_s3 (${s3parts.join(", ")});`);
    engineSecretStamp = credentialStamp(creds);
    await c.run(
      // The postgres: prefix is LOAD-BEARING: without it DuckLake treats the
      // libpq string as a FILE PATH and quietly creates a single-writer
      // duckdb-file catalog — the exact opposite of the multi-replica design.
      `ATTACH IF NOT EXISTS 'ducklake:postgres:${catalogUrlToLibpq(cfg.catalog).replace(/'/g, "''")}' AS lake (DATA_PATH ${sq(cfg.dataUrl)});`,
    );
    // zstd everywhere: the compression half of "warehouse-grade".
    await c.run("CALL lake.set_option('parquet_compression', 'zstd');").catch(() => {});
    // Data-lake mounts: each mounted storage source gets its own scoped
    // credential so a view can read ITS bucket and nothing else.
    await ensureLakeSecrets(c);
    // Customer keys: each schema of a customer's members gets the store's
    // credential again, scoped to its folder and carrying the customer's KMS
    // key, so its files are written under that key (R440). Never fatal.
    await import("@/utils/lakehouse/customerKeyFiles.server")
      .then((m) => {
        m.forgetEngineAttachment();
        return m.ensureCustomerKeySecrets(c, true);
      })
      .catch((e) => console.warn("[lakehouse] customer key files:", (e as Error).message));
    // Iceberg REST catalogs: attached on the shared instance so mount views
    // resolve; a catalog that fails to attach is noted on its row, not fatal.
    // On a connection of their own, so a dead endpoint never holds the first
    // request a worker serves (R562).
    if (icebergLoaded) {
      await import("@/utils/lakehouse/iceberg.server")
        .then((m) => m.syncIcebergCatalogs(() => instance.connect()))
        .catch((e) => console.warn("[lakehouse] iceberg catalogs:", (e as Error).message));
    }
    // NO EXTENSION LOADS ITSELF FROM HERE ON (R690). DuckDB installs and
    // loads a known extension the first time a statement calls one of its
    // functions, and that was on. The guard on write statements
    // (assertNoTableFunctions) refuses the table functions the engine has
    // LOADED, so a file reader from an extension installed but not yet
    // loaded (read_xlsx, before this round loaded excel here) would have
    // passed it and loaded on the spot. Everything the engine uses is loaded
    // above; nothing else may arrive later.
    await c.run("SET GLOBAL autoinstall_known_extensions = false;");
    await c.run("SET GLOBAL autoload_known_extensions = false;");
  } finally {
    c.closeSync();
  }
  return instance;
}

/**
 * Create one scoped S3 secret per mounted lake source. SCOPE confines each
 * credential to its own bucket/prefix, so a view over source A cannot read
 * source B's files even though both live in one engine.
 */
export async function ensureLakeSecrets(c: DuckDBConnection): Promise<void> {
  const { data: mounts } = await supabaseAdmin
    .from("lakehouse_schemas")
    .select("id, name, user_id, lake_source_id")
    .not("lake_source_id", "is", null);
  if (!mounts?.length) return;
  const { loadStorageConfig } = await import("@/utils/catalog/crawler.server");
  for (const mount of mounts) {
    try {
      const { data: src } = await supabaseAdmin
        .from("catalog_sources")
        .select("id, name, credentials, user_id")
        .eq("id", mount.lake_source_id as string)
        // Only the schema owner's own source: the one writer of lake_source_id
        // checks this, and the mount, under the service role, holds to it too.
        .eq("user_id", mount.user_id)
        .maybeSingle();
      if (!src) continue;
      const cfg = await loadStorageConfig(mount.user_id, src);
      // A mount whose source requires a private path, reached publicly, gets
      // no secret: its reads fail rather than travel over the internet (R422).
      const { assertStoragePath } = await import("@/utils/catalog/objectStore.server");
      await assertStoragePath(cfg);
      const cleanPrefix = cfg.prefix ? `/${cfg.prefix.replace(/^\/+|\/+$/g, "")}` : "";
      // SCOPE confines the credential to its own container/bucket and prefix,
      // whichever cloud it lives in. Azure mounts are read through the azure
      // extension (az://); everything else through httpfs (s3://).
      let parts: string[];
      if (cfg.provider === "azure") {
        const { azureConnectionString } = await import("@/utils/catalog/azureBlob.server");
        parts = [
          "TYPE azure",
          `CONNECTION_STRING ${sq(azureConnectionString(cfg))}`,
          `SCOPE ${sq(`az://${cfg.bucket}${cleanPrefix}`)}`,
        ];
      } else {
        parts = [
          "TYPE s3",
          `KEY_ID ${sq(cfg.access_key_id)}`,
          `SECRET ${sq(cfg.secret_access_key)}`,
          ...(cfg.endpoint ? [`ENDPOINT ${sq(cfg.endpoint.replace(/^https?:\/\//, ""))}`] : []),
          ...(cfg.region ? [`REGION ${sq(cfg.region)}`] : []),
          `URL_STYLE ${sq(cfg.path_style === false ? "vhost" : "path")}`,
          `USE_SSL ${cfg.endpoint?.startsWith("http://") ? "false" : "true"}`,
          `SCOPE ${sq(`s3://${cfg.bucket}${cleanPrefix}`)}`,
        ];
      }
      await c.run(
        `CREATE OR REPLACE SECRET lake_mount_${mount.id.replace(/-/g, "")} (${parts.join(", ")});`,
      );
    } catch (e) {
      console.warn(
        `[lakehouse] lake mount "${mount.name}" credential failed:`,
        (e as Error).message,
      );
    }
  }
}

/**
 * Strip credentials out of an engine error before it can reach a browser.
 *
 * FOUND FROM THE UI. The ATTACH embeds the catalog's whole libpq string, so
 * DuckDB's "connection refused" quotes it back verbatim — `password=...`
 * included — and that message was already being shown to any signed-in user as
 * a toast. The catalog password is deployment infrastructure; a workspace
 * member should not be able to read it off a page, transiently or otherwise.
 *
 * Belt and braces: the shapes a connection string takes, AND the configured
 * values themselves, in case a driver formats them some way not matched below.
 */
export function redactLakehouseSecrets(message: string): string {
  let out = message
    // libpq: password=secret / password='secret'
    .replace(/(password\s*=\s*)('[^']*'|"[^"]*"|\S+)/gi, "$1[redacted]")
    // URL: postgres://user:secret@host
    .replace(/(\b[a-z+]+:\/\/[^:@\s/]+:)[^@\s]+(@)/gi, "$1[redacted]$2");

  const cfg = lakehouseConfig();
  // The store's secret key and session tokens, every one this process has
  // signed with (fixed keys, or the chain's temporary ones), and the catalog's.
  for (const secret of [...knownLakeSecrets(), catalogPassword(cfg?.catalog)]) {
    // Short values would redact innocuous substrings and make the error
    // unreadable, which is its own kind of failure.
    if (secret && secret.length >= 6) out = out.split(secret).join("[redacted]");
  }
  return out;
}

/**
 * A data file the catalog still lists, that object storage no longer has.
 *
 * DuckDB reports this as a bare HTTP 404 quoting the full S3 URL — which names
 * the operator's endpoint and says nothing about what went wrong or what to do.
 * The condition is specific and worth naming: the DuckLake catalog and the
 * object store have diverged, which happens when a bucket is recreated or
 * emptied while the catalog database survives. The rows are gone; the catalog
 * is the only thing still claiming otherwise.
 *
 * Returns null for anything else, so ordinary errors pass through untouched.
 */
export function describeMissingDataFile(message: string): string | null {
  // Both signals required. A 404 alone could be any HTTP call; a .parquet
  // mention alone is most of the lakehouse's error surface.
  const missing = /NoSuchKey|specified key does not exist/i.test(message);
  const notFound = /\b404\b/.test(message);
  if (!(missing || notFound)) return null;
  const file = /([A-Za-z0-9._-]+\.parquet)/.exec(message);
  if (!file) return null;
  // The BASENAME only — the surrounding URL carries the endpoint host.
  return (
    `A data file this table refers to is missing from object storage (${file[1]}). ` +
    `The lakehouse catalog and the object store have diverged — usually because the ` +
    `bucket was recreated or emptied while the catalog database survived. Those rows ` +
    `cannot be read back from here: re-import the table, or drop it if it is no longer ` +
    `needed. Other tables are unaffected.`
  );
}

/** The password inside a libpq URL/keyword string, if it has one. */
function catalogPassword(catalog: string | undefined): string | null {
  if (!catalog) return null;
  const url = /\b[a-z+]+:\/\/[^:@\s/]+:([^@\s]+)@/i.exec(catalog);
  if (url) return decodeURIComponent(url[1]);
  const kw = /password\s*=\s*('([^']*)'|"([^"]*)"|(\S+))/i.exec(catalog);
  return kw ? (kw[2] ?? kw[3] ?? kw[4] ?? null) : null;
}

/** The shared engine: attached once per process, connections per request. */
export async function lakehouseEngine(): Promise<DuckDBInstance> {
  const cfg = lakehouseConfig();
  if (!cfg) throw new Error("The lakehouse is not configured (LAKEHOUSE_CATALOG_URL).");
  if (!enginePromise) {
    enginePromise = createEngine(cfg).catch((e: unknown) => {
      enginePromise = null; // a failed boot must not poison every later call
      // Re-thrown redacted: this is the error that carries the ATTACH string,
      // and it travels all the way to the browser.
      const err = e instanceof Error ? e : new Error(String(e));
      err.message = redactLakehouseSecrets(err.message);
      throw err;
    });
  }
  return enginePromise;
}

/**
 * Start this worker's engine before anyone asks for it (R698). Each server
 * worker boots its own engine, and it used to wait for that worker's first
 * lakehouse request: after every restart or deploy the first page on each
 * worker paid the boot (extensions, the catalog attach, a database read per
 * mounted lake source), measured at 4.8 s on the 8080 stack with nothing
 * else running. server.mjs calls this through /api/lakehouse/warm as each
 * worker starts listening, not awaited, so readiness never waits for it.
 *
 * The same engine a request would make: a request that arrives while this
 * runs awaits the same boot, and a boot that fails here leaves nothing behind,
 * so the next request tries again, as it always did. Never throws.
 */
export async function warmLakehouseEngine(): Promise<
  { state: "ready"; ms: number } | { state: "off" } | { state: "failed"; reason: string }
> {
  if (!lakehouseEnabled()) return { state: "off" };
  const started = Date.now();
  try {
    await lakehouseEngine();
    return { state: "ready", ms: Date.now() - started };
  } catch (e) {
    // Already redacted by lakehouseEngine: the boot error carries the ATTACH string.
    return { state: "failed", reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Whether the engine loaded the Iceberg extension at boot. */
let icebergLoaded = false;

/** The first line of an engine error: the part a person reads. */
function firstLine(e: unknown): string {
  return String((e as Error).message ?? e).split(String.fromCharCode(10))[0];
}
export function icebergExtensionAvailable(): boolean {
  return icebergLoaded;
}

/** Whether the engine loaded the Excel extension at boot (R690). */
let excelLoaded = false;
export function excelExtensionAvailable(): boolean {
  return excelLoaded;
}

/** What the engine's lakehouse_s3 secret was last built from (credentialStamp). */
let engineSecretStamp: string | null = null;

/**
 * Rebuild the engine's store secret when its credentials have changed (R465).
 *
 * Fixed keys never do, so this is one awaited, already-resolved promise per
 * connection. The AWS chain's are temporary: lakeCredentials() hands back new
 * ones five minutes before the old expire, the stamp changes, and the secret
 * and every customer key's copy of it (customerKeyFiles.server) are replaced
 * before this connection runs anything. A secret left as it was would start
 * failing every read the moment the old session token lapsed.
 */
export async function refreshEngineSecretIfDue(c: Pick<DuckDBConnection, "run">): Promise<void> {
  const cfg = lakehouseConfig();
  if (!cfg) return;
  const creds = await lakeCredentials();
  const stamp = credentialStamp(creds);
  if (stamp === engineSecretStamp) return;
  await c.run(
    `CREATE OR REPLACE SECRET lakehouse_s3 (${lakehouseS3SecretParts(cfg, creds).join(", ")});`,
  );
  engineSecretStamp = stamp;
  await import("@/utils/lakehouse/customerKeyFiles.server")
    .then((m) => m.ensureCustomerKeySecrets(c, true))
    .catch((e) => console.warn("[lakehouse] customer key files:", (e as Error).message));
}

export async function lakehouseConnection(): Promise<DuckDBConnection> {
  const engine = await lakehouseEngine();
  const c = await engine.connect();
  await c.run("USE lake;");
  await refreshEngineSecretIfDue(c);
  if (icebergLoaded) {
    // Catalogs registered on another worker reach this instance here (at
    // most one catalog read every few seconds; nothing per statement). The
    // sync runs on its own connection and this one waits only for catalogs
    // not known to be failing (R562).
    await import("@/utils/lakehouse/iceberg.server")
      .then((m) => m.syncIcebergCatalogs(() => engine.connect()))
      .catch((e) => console.warn("[lakehouse] iceberg catalogs:", (e as Error).message));
  }
  // Assignments made on another worker reach this one's secrets here, at most
  // every few seconds (customerKeyFiles.server); nothing per statement.
  await import("@/utils/lakehouse/customerKeyFiles.server")
    .then((m) => m.ensureCustomerKeySecrets(c))
    .catch((e) => console.warn("[lakehouse] customer key files:", (e as Error).message));
  return c;
}

/**
 * Is there a table at this name in the lakehouse catalog right now?
 *
 * For every write that CREATES a table by name but would build it with a
 * statement able to replace one (R101, R102). Compared without case, because
 * DuckDB resolves identifiers that way: a table created as `Orders` is the one
 * `CREATE OR REPLACE TABLE "orders"` would replace.
 */
export async function lakehouseTableExists(
  schema: string,
  table: string,
  connect: () => Promise<Pick<DuckDBConnection, "run" | "closeSync">> = lakehouseConnection,
): Promise<boolean> {
  const c = await connect();
  try {
    const rows = await (
      await c.run(
        `SELECT count(*) FROM information_schema.tables ` +
          `WHERE table_catalog = 'lake' AND lower(table_schema) = lower(${sq(schema)}) ` +
          `AND lower(table_name) = lower(${sq(table)})`,
      )
    ).getRows();
    return Number(rows[0][0]) > 0;
  } finally {
    c.closeSync();
  }
}

// ── Maintenance ─────────────────────────────────────────────────────────────

export type LakehouseMaintenanceResult = {
  ran: boolean;
  steps: { step: string; ok: boolean; ms: number; error?: string }[];
};

/** Snapshots older than this are expired; their files are then removable. */
const SNAPSHOT_RETENTION_DAYS = 7;

/**
 * Keep the lakehouse fast and small. Five steps, in the only order that is
 * safe: flush rows still inlined in the catalog into Parquet, merge the small
 * files that incremental loads produce (the single biggest lever on scan
 * speed) on every table that is not clustered, rewrite the clustered tables
 * that grew since their last rewrite (their own compaction, in key order),
 * expire snapshots past the retention window, then delete the files only
 * those snapshots referenced. Each step is independent — one failing never
 * blocks the rest, because a half-maintained lakehouse still serves queries
 * correctly.
 */
export async function runLakehouseMaintenance(): Promise<LakehouseMaintenanceResult> {
  if (!lakehouseEnabled()) return { ran: false, steps: [] };
  const steps: LakehouseMaintenanceResult["steps"] = [];
  const c = await lakehouseConnection();
  try {
    const layout = await import("@/utils/lakehouse/layout.server");
    const calls: [string, () => Promise<LakehouseMaintenanceResult["steps"] | void>][] = [
      ["flush_inlined", () => c.run("CALL ducklake_flush_inlined_data('lake')").then(() => {})],
      // Table by table: DuckLake's merge concatenates adjacent files up to a
      // size, which would fold a clustered table's ranged files back into
      // overlapping ones. Those tables compact through their own rewrite.
      ["merge_files", () => layout.mergeUnclusteredTables(c)],
      ["recluster", () => layout.reclusterDueTables(c)],
      [
        "expire_snapshots",
        () =>
          c
            .run(
              `CALL ducklake_expire_snapshots('lake', older_than => now() - INTERVAL ${SNAPSHOT_RETENTION_DAYS} DAY)`,
            )
            .then(() => {}),
      ],
      [
        "cleanup_files",
        () => c.run("CALL ducklake_cleanup_old_files('lake', cleanup_all => true)").then(() => {}),
      ],
    ];
    for (const [step, run] of calls) {
      const started = Date.now();
      try {
        const sub = await run();
        if (Array.isArray(sub)) {
          const failed = sub.filter((s) => !s.ok);
          steps.push({
            step,
            ok: failed.length === 0,
            ms: Date.now() - started,
            ...(failed.length
              ? { error: failed.map((f) => `${f.step}: ${f.error ?? ""}`).join("; ") }
              : {}),
          });
        } else {
          steps.push({ step, ok: true, ms: Date.now() - started });
        }
      } catch (e) {
        steps.push({ step, ok: false, ms: Date.now() - started, error: (e as Error).message });
      }
    }
  } finally {
    c.closeSync();
  }
  const failed = steps.filter((st) => !st.ok);
  if (failed.length) {
    console.warn(
      "[lakehouse] maintenance steps failed:",
      failed.map((f) => `${f.step}: ${f.error}`).join("; "),
    );
  }
  return { ran: true, steps };
}

// ── Statement classification ────────────────────────────────────────────────

export type StatementKind = "select" | "dml" | "ddl";
export type Classified = {
  kind: StatementKind;
  /** Schemas the statement writes to (empty for selects). */
  writeSchemas: string[];
  /** Tables the statement writes to, unqualified (empty for selects). */
  writeTables: string[];
  verb: string;
};

const IDENT = String.raw`(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QUALIFIED = new RegExp(`^(${IDENT})\\.(${IDENT})`);
/** A third part after a qualified name: `lake.schema.table`. */
const THIRD_PART = new RegExp(`^\\s*\\.\\s*(${IDENT})`);
/** The catalog the lakehouse is attached as (see ATTACH above). */
export const LAKE_CATALOG = "lake";

export function stripSqlComments(sql: string): string {
  // Delegates to the literal-aware scanner. The two regexes this replaced did
  // not know what a string was, and the STRIPPED text is what executes:
  //
  //   SELECT 'A--B'        ->  SELECT 'A            (unterminated, refused)
  //   SELECT '/*' , '*/'   ->  SELECT '  '          (one column, NO error)
  //
  // Found by running it rather than reading it: a literal-aware stripper was
  // written for the write-authorization work and then only used there, so
  // every SELECT kept the broken one. The first symptom was a parse error on
  // a perfectly valid statement typed into the editor.
  return stripComments(sql).trim();
}

/**
 * Refuse text that the ENGINE reads as more than one statement, on the
 * connection that is about to run it.
 *
 * Every check before this one reads the SQL as text, and the E'' report showed
 * what that costs when a text reader and the engine disagree about where a
 * string ends: `SELECT E'\''; <a second statement> --'` looked like one
 * statement to every guard and ran as two, and the second one had passed no
 * check at all. The text readers now follow the engine's rules
 * (src/lib/sqlLexer.ts), and this asks the engine itself, so a disagreement
 * that remains can make a statement fail, never run something unchecked.
 *
 * A text the parser cannot read fails here with the parser's own message;
 * running it would have failed the same way before anything ran.
 */
export async function assertOneStatement(c: DuckDBConnection, sql: string): Promise<void> {
  let count: number;
  try {
    count = (await c.extractStatements(sql)).count;
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    err.message = err.message.replace(/^Failed to extract statements:\s*/, "");
    throw err;
  }
  if (count !== 1) throw new Error("One statement per request — split multi-statement SQL");
}

function unquote(ident: string): string {
  return ident.startsWith('"') ? ident.slice(1, -1) : ident.toLowerCase();
}

/** `RENAME TO name` after an ALTER TABLE's target. */
const RENAME_TO = new RegExp(`^\\s*RENAME\\s+TO\\s+(${IDENT})`, "i");

/**
 * A name a new table or view may take (R679). The engine keeps a name as it
 * is written, quoted or not, so `CREATE TABLE sales.Orders` makes a table
 * named Orders, which the classifier above reads as orders. Every page that
 * opens a table takes a name in this app's own pattern, so a table named
 * outside it could be queried but never opened, secured or shared: its tab
 * stayed blank. It is refused here, with the name that would fit.
 */
function refuseUnopenableName(verb: string, schema: string, ident: string): void {
  const name = ident.startsWith('"') ? ident.slice(1, -1) : ident;
  if (LAKEHOUSE_TABLE_NAME.test(name)) return;
  throw new Error(
    `${verb} ${schema}.${name}: a table's name here is ${LAKEHOUSE_TABLE_RULE}, ` +
      `so every page can open it. Write ${schema}.${fittingTableName(name)}`,
  );
}

/**
 * Classify ONE statement. Throws for anything outside the allowed surface —
 * refusal is the default, allowance is the exception.
 */
export function classifyStatement(rawSql: string): Classified {
  // Read with the engine's own quoting rules first (sqlLexer.ts). Text that
  // cannot be read to the end — a string or comment that never closes — is
  // refused: no check below could know where its code starts again.
  const problem = sqlTextProblem(rawSql);
  if (problem) throw new Error(`This SQL has ${problem}, so it was not run`);
  const sql = stripSqlComments(rawSql).replace(/;\s*$/, "");
  if (!sql) throw new Error("Empty statement");
  // FOUND BUILDING SHEETS. This read the raw text, so a ";" inside a string
  // was a second statement: SELECT 'north; south' was refused, and so was a
  // sheet's TEXTJOIN("; ", …) column. Only a ";" outside literals and quoted
  // names separates statements.
  if (blankLiterals(sql).includes(";")) {
    throw new Error("One statement per request — split multi-statement SQL");
  }
  const head = sql.slice(0, 40).toUpperCase();

  if (READ_STATEMENT_HEAD.test(head)) {
    return { kind: "select", writeSchemas: [], writeTables: [], verb: head.split(/\s+/)[0] };
  }

  // CALL name(…): one of the caller's procedures (procedures.server.ts). Each
  // statement inside it is classified and checked on its own when it runs.
  if (/^CALL\s+[a-z][a-z0-9_]*\s*\(/i.test(sql)) {
    return { kind: "dml", writeSchemas: [], writeTables: [], verb: "CALL" };
  }

  const writeShapes: { re: RegExp; verb: string; kind: StatementKind }[] = [
    { re: /^INSERT\s+INTO\s+/i, verb: "INSERT", kind: "dml" },
    { re: /^UPDATE\s+/i, verb: "UPDATE", kind: "dml" },
    { re: /^DELETE\s+FROM\s+/i, verb: "DELETE", kind: "dml" },
    { re: /^MERGE\s+INTO\s+/i, verb: "MERGE", kind: "dml" },
    { re: /^TRUNCATE\s+(TABLE\s+)?/i, verb: "TRUNCATE", kind: "dml" },
    {
      re: /^CREATE\s+(OR\s+REPLACE\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\s+)?/i,
      verb: "CREATE TABLE",
      kind: "ddl",
    },
    { re: /^CREATE\s+(OR\s+REPLACE\s+)?VIEW\s+/i, verb: "CREATE VIEW", kind: "ddl" },
    { re: /^DROP\s+TABLE\s+(IF\s+EXISTS\s+)?/i, verb: "DROP TABLE", kind: "ddl" },
    { re: /^DROP\s+VIEW\s+(IF\s+EXISTS\s+)?/i, verb: "DROP VIEW", kind: "ddl" },
    { re: /^ALTER\s+TABLE\s+(IF\s+EXISTS\s+)?/i, verb: "ALTER TABLE", kind: "ddl" },
  ];
  for (const shape of writeShapes) {
    const m = shape.re.exec(sql);
    if (!m) continue;
    const rest = sql.slice(m[0].length).trim();
    const qm = QUALIFIED.exec(rest);
    if (!qm) {
      throw new Error(
        `${shape.verb} must target a schema-qualified table (schema.table) in the lakehouse`,
      );
    }
    // FOUND IN R126. A three-part name was read as its first two parts:
    // `lake.ice_sales.t` authorized schema "lake" and table "ice_sales",
    // while the engine wrote catalog lake, schema ice_sales. Anyone who
    // owned a schema named "lake" could write anywhere a check keyed on the
    // schema should have stopped them: read-only mounts, other people's
    // schemas, policies, tables Sheets holds. A third part now names the
    // table, and the first must be the lakehouse's own catalog.
    const third = THIRD_PART.exec(rest.slice(qm[0].length));
    const schemaName = third ? unquote(qm[2]) : unquote(qm[1]);
    const tableIdent = third ? third[1] : qm[2];
    if (third && unquote(qm[1]) !== LAKE_CATALOG) {
      throw new Error(
        `${shape.verb} names a table in "${unquote(qm[1])}", which is not the lakehouse — write schema.table`,
      );
    }
    // R679: a new table or view, or a new name for one, has to be one every
    // page can open.
    if (shape.verb === "CREATE TABLE" || shape.verb === "CREATE VIEW") {
      refuseUnopenableName(shape.verb, schemaName, tableIdent);
    } else if (shape.verb === "ALTER TABLE") {
      const after = rest.slice(qm[0].length + (third ? third[0].length : 0));
      const renamed = RENAME_TO.exec(after);
      if (renamed) refuseUnopenableName("RENAME TO", schemaName, renamed[1]);
    }
    if (third) {
      return {
        kind: shape.kind,
        writeSchemas: [unquote(qm[2])],
        writeTables: [unquote(third[1])],
        verb: shape.verb,
      };
    }
    return {
      kind: shape.kind,
      writeSchemas: [unquote(qm[1])],
      writeTables: [unquote(qm[2])],
      verb: shape.verb,
    };
  }

  const verb = head.split(/\s+/)[0] || "statement";
  throw new Error(
    `${verb} is not available here. The lakehouse accepts SELECT/WITH/DESCRIBE/SUMMARIZE/SHOW, ` +
      `INSERT/UPDATE/DELETE/MERGE/TRUNCATE, and CREATE/DROP/ALTER TABLE or VIEW. ` +
      `Schemas are managed from the sidebar; imports have their own action.`,
  );
}

// ── SELECT reference extraction (AST, not regex) ────────────────────────────

type AstRef = {
  catalog: string;
  schema: string;
  table: string;
  /** An unqualified name that is a CTE where it is written (see walkAst). */
  cte: boolean;
};

// Pure generators read nothing — refusing them buys no safety and breaks
// ordinary SQL. Everything that can touch files or foreign systems stays
// refused (read_parquet, read_csv, read_json, postgres_scan, glob, …).
// json_each / json_tree take a JSON VALUE, never a path, and turn it into rows
// (one per key or element, or per node): flattening a JSON column, refused
// until 2026-12-13 (SQL feature gap analysis).
const SAFE_TABLE_FUNCTIONS = new Set([
  "range",
  "generate_series",
  "unnest",
  "json_each",
  "json_tree",
]);

let tableFunctionNamesCache: Promise<Set<string>> | null = null;

/**
 * Every table function the engine knows, from the engine itself, so a
 * function an extension adds is covered the day it loads. The generators
 * above are left out. A failed read is not cached and is not "none".
 */
export async function readTableFunctionNames(c: DuckDBConnection): Promise<Set<string>> {
  const rows = await (
    await c.run(
      "SELECT DISTINCT lower(function_name) FROM duckdb_functions() WHERE function_type IN ('table', 'table_macro')",
    )
  ).getRows();
  const names = new Set(rows.map((r) => String(r[0])));
  if (!names.size) throw new Error("The engine listed no table functions");
  for (const safe of SAFE_TABLE_FUNCTIONS) names.delete(safe);
  return names;
}

async function tableFunctionNames(): Promise<Set<string>> {
  tableFunctionNamesCache ??= (async () => {
    const c = await lakehouseConnection();
    try {
      return await readTableFunctionNames(c);
    } finally {
      c.closeSync();
    }
  })().catch((e) => {
    tableFunctionNamesCache = null;
    throw e;
  });
  return tableFunctionNamesCache;
}

/**
 * Refuse a write statement that calls a table function anywhere in it.
 *
 * FOUND IN R226. A SELECT's table functions are found in DuckDB's own parse
 * and refused, but DuckDB will not serialize a write, so a write's reads were
 * checked by a text scan that only sees `schema.table` names. A table function
 * inside a CREATE TABLE … AS, an INSERT … SELECT or a subquery ran with the
 * engine's own access. Every name the statement calls is compared with every
 * table function the engine has, which fails closed: a table that happens to
 * share a table function's name is refused too.
 */
export async function assertNoTableFunctions(sql: string): Promise<void> {
  const called = calledNames(sql);
  if (!called.length) return;
  const fns = await tableFunctionNames();
  const hit = called.find((n) => fns.has(n));
  if (hit) {
    throw new Error(
      `${hit}() is not available here — query lakehouse tables, or use a lake view for raw files`,
    );
  }
}

/**
 * Collect the tables and table functions in a parsed statement.
 *
 * `visible` is the set of CTE names in scope where `nodeIn` sits. FOUND WITH
 * THE E'' REPORT: every CTE name anywhere in the statement used to excuse an
 * unqualified table of the same name anywhere else, but DuckDB does not
 * resolve names that way (checked against 1.5.5):
 *
 *   WITH v AS (SELECT * FROM v) …                  the inner v is the catalog's
 *   WITH a AS (SELECT * FROM v), v AS (…) …        so is this one
 *   FROM (WITH v AS (…) SELECT * FROM v) q, v      and the outer v here
 *
 * An unqualified name that is not a CTE resolves through the search path, and
 * there DuckDB's catalog views (duckdb_views, duckdb_tables, sqlite_master …)
 * list every schema, table and view definition in the engine. So a CTE now
 * covers only the CTEs written after it in its WITH and the query below them,
 * and its own body only when it is recursive.
 */
function walkAst(
  nodeIn: unknown,
  refs: AstRef[],
  ctes: Set<string>,
  tableFns: string[],
  visible: ReadonlySet<string> = new Set(),
): void {
  if (Array.isArray(nodeIn)) {
    for (const item of nodeIn) walkAst(item, refs, ctes, tableFns, visible);
    return;
  }
  if (!nodeIn || typeof nodeIn !== "object") return;
  const node = nodeIn as Record<string, unknown>;
  let scope = visible;
  if (node.cte_map && typeof node.cte_map === "object") {
    const map = (node.cte_map as { map?: { key?: string; value?: unknown }[] }).map ?? [];
    const before = new Set(visible);
    for (const entry of map) {
      const name = String(entry.key ?? "").toLowerCase();
      const body = entry.value as { query?: { node?: { type?: string } } } | undefined;
      const recursive = body?.query?.node?.type === "RECURSIVE_CTE_NODE";
      walkAst(
        entry.value,
        refs,
        ctes,
        tableFns,
        recursive ? new Set([...before, name]) : new Set(before),
      );
      if (name) {
        before.add(name);
        ctes.add(name);
      }
    }
    scope = before;
  }
  if (node.type === "BASE_TABLE") {
    const catalog = String(node.catalog_name ?? "").toLowerCase();
    const schema = String(node.schema_name ?? "").toLowerCase();
    const table = String(node.table_name ?? "").toLowerCase();
    refs.push({ catalog, schema, table, cte: !catalog && !schema && scope.has(table) });
  }
  if (node.type === "TABLE_FUNCTION") {
    const call = node.function as
      { function_name?: string; schema?: string; catalog?: string } | undefined;
    const fn = String(call?.function_name ?? "table function").toLowerCase();
    // changes(...) is the server's own (SQL round 2): runLakehouseStatement
    // checks the table it names and rewrites it before anything runs
    // (changeFeeds.server.ts). Only unqualified: `lake.changes(` is not it.
    const serverExpanded = fn === "changes" && !call?.schema && !call?.catalog;
    if (!SAFE_TABLE_FUNCTIONS.has(fn) && !serverExpanded) tableFns.push(fn);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== "cte_map") walkAst(value, refs, ctes, tableFns, scope);
  }
}

/**
 * Every real table a SELECT reads, schema-qualified. Same walk as
 * selectReferencedSchemas — security policies need the table names too, not
 * only the schemas.
 */
export async function selectReferencedTables(
  c: DuckDBConnection,
  sql: string,
): Promise<{ schema: string; table: string }[]> {
  const cleaned = stripSqlComments(sql).replace(/;\s*$/, "");
  // DESCRIBE and SHOW return a table's shape, never its rows. SUMMARIZE is
  // not one of them: it reports min, max, distinct counts and quartiles of
  // every column (R224). Skipped here, a reader's `SUMMARIZE theirs.t` named
  // no table, so no policy was loaded and it ran over the rows the filter
  // hides and the columns the masks hide. DuckDB parses it as a SELECT whose
  // SHOW_REF holds the table, which the walk below finds and the policy
  // rewrite replaces like any other reference.
  if (/^(DESCRIBE|SHOW)\b/.test(cleaned.slice(0, 20).toUpperCase())) return [];
  const rows = await (await c.run(`SELECT json_serialize_sql(${sq(cleaned)})`)).getRows();
  const parsed = JSON.parse(String(rows[0][0])) as { error?: boolean };
  if (parsed.error) return [];
  const refs: AstRef[] = [];
  const ctes = new Set<string>();
  walkAst(parsed, refs, ctes, []);
  const out: { schema: string; table: string }[] = [];
  for (const ref of refs) {
    if (ref.cte) continue;
    if (ref.schema) out.push({ schema: ref.schema, table: ref.table });
  }
  return out;
}

/**
 * Whether a SELECT names the live lake by its catalog: `lake.sales.orders`.
 *
 * A read at a snapshot attaches the past under a name of its own and makes
 * it the default, so `sales.orders` reads the past. A name that says `lake.`
 * still reads the lake as it is now. FOUND BUILDING R578: a replay "as of"
 * the snapshot a decision saw, of a query written `lake.sales.orders`, read
 * today's rows and compared them with the record.
 *
 * Read by DuckDB's own parser, so a string or a column that says "lake" is
 * not a catalog. Only a statement the parser reads is checked: one it cannot
 * read is refused further on.
 */
export async function namesLiveCatalog(c: DuckDBConnection, sql: string): Promise<boolean> {
  const cleaned = stripSqlComments(sql).replace(/;\s*$/, "");
  try {
    // A statement the parser cannot read comes back as an error with no
    // tables in it, and so names no catalog.
    const rows = await (await c.run(`SELECT json_serialize_sql(${sq(cleaned)})`)).getRows();
    const refs: AstRef[] = [];
    walkAst(JSON.parse(String(rows[0][0])), refs, new Set(), []);
    return refs.some((r) => r.catalog === LAKE_CATALOG);
  } catch {
    return false;
  }
}

/**
 * Every schema a SELECT reads, resolved through DuckDB's own parser. CTE
 * names are excluded; unqualified real tables and table functions are
 * refused — governance needs to know exactly what a query touches.
 */
export async function selectReferencedSchemas(c: DuckDBConnection, sql: string): Promise<string[]> {
  const cleaned = stripSqlComments(sql).replace(/;\s*$/, "");
  const head = cleaned.slice(0, 20).toUpperCase();
  // DESCRIBE/SUMMARIZE/SHOW.
  //
  // The old shortcut took the FIRST schema-qualified name it could regex out
  // and authorized only that. `SUMMARIZE SELECT * FROM mine.t JOIN
  // theirs.secret USING (id)` therefore checked "mine" and executed — and
  // SUMMARIZE reports min, max, approx-distinct and mean per column, which is
  // a rich leak. `SHOW ALL TABLES` matched no qualified name at all, returned
  // an empty read set, and listed every schema, table and column in the
  // catalog including other users' and every mounted lake.
  //
  // DESCRIBE/SUMMARIZE over a SELECT *do* serialize (checked against the
  // engine), so try the parser first and fall back only for the bare-target
  // forms. Anything with no qualified name left is refused rather than
  // treated as reading nothing.
  if (/^(DESCRIBE|SUMMARIZE|SHOW)\b/.test(head)) {
    const sub = cleaned.replace(/^(DESCRIBE|SUMMARIZE)\s+/i, "");
    if (/^(SELECT|WITH|FROM|\()/i.test(sub) && !/^SHOW\b/i.test(head)) {
      return selectReferencedSchemas(c, sub);
    }
    const refs = qualifiedRefs(cleaned);
    if (!refs.length) {
      throw new Error(
        `"${head.split(/\s+/)[0]}" needs a schema-qualified target here — ` +
          `catalog-wide listings are not available`,
      );
    }
    return [...new Set(refs.map((r) => r.schema))];
  }
  // json_serialize_sql needs a CONSTANT varchar — a bound parameter is
  // rejected — so the statement rides in as an escaped literal.
  const rows = await (await c.run(`SELECT json_serialize_sql(${sq(cleaned)})`)).getRows();
  const parsed = JSON.parse(String(rows[0][0])) as { error?: boolean; error_message?: string };
  if (parsed.error) throw new Error(`SQL parse error: ${parsed.error_message ?? "invalid SQL"}`);

  const refs: AstRef[] = [];
  const ctes = new Set<string>();
  const tableFns: string[] = [];
  walkAst(parsed, refs, ctes, tableFns);
  if (tableFns.length) {
    throw new Error(
      `${tableFns[0]}() is not available here — query lakehouse tables, or use a lake view for raw files`,
    );
  }
  const schemas = new Set<string>();
  for (const ref of refs) {
    if (ref.cte) continue;
    if (ref.catalog && ref.catalog !== "lake") {
      throw new Error(`Catalog "${ref.catalog}" is not accessible from the lakehouse`);
    }
    if (!ref.schema) {
      throw new Error(`Qualify "${ref.table}" as schema.table — unqualified names are ambiguous`);
    }
    schemas.add(ref.schema);
  }
  return [...schemas];
}

// ── Access ──────────────────────────────────────────────────────────────────

export type SchemaRow = {
  id: string;
  name: string;
  user_id: string;
  description: string | null;
  /** Set = this schema is a READ-ONLY mount of a catalog storage source. */
  lake_source_id?: string | null;
  /** Set = this schema is a READ-ONLY mount of one Iceberg namespace. */
  iceberg_catalog_id?: string | null;
  iceberg_namespace?: string | null;
};

/**
 * Schemas this user owns or holds a grant on.
 *
 * ONE ROUND TRIP, and it matters more than it looks. This runs ahead of every
 * governed statement — every dashboard, every agent query, every feature
 * lookup behind a live prediction — and the database is usually not local.
 * Measured from inside the app container, a round trip to a hosted Supabase is
 * 85 ms at the median, which is most of the 127 ms floor under every lakehouse
 * read on this deployment.
 *
 * It used to read every schema and then ask `has_resource_access` about each
 * one the user did not own, sequentially, in this loop. At one owner and two
 * schemas that is a single extra call and invisible. At twenty shared schemas
 * it is twenty-one sequential round trips — about 1.8 s before the query
 * starts — and it is a cliff rather than a slope, invisible to whoever writes
 * the code because they own their own schemas.
 *
 * The rule itself did not move. `accessible_lakehouse_schemas` calls the same
 * `has_resource_access` per row inside one statement rather than restating the
 * grant predicate, so the user, group and no-grant paths cannot drift apart
 * from the loop this replaces.
 */
export async function accessibleSchemas(userId: string): Promise<SchemaRow[]> {
  const { data, error } = await supabaseAdmin.rpc("accessible_lakehouse_schemas", { uid: userId });
  // A READ THAT FAILED IS NOT AN ANSWER ABOUT ACCESS.
  //
  // The error was dropped and `data ?? []` turned a database blip into "this
  // user can reach no schema at all" — which five callers then report as a
  // fact about the account: the ETL preflight says "no access to lakehouse
  // schema X — it doesn't exist, or nobody shared it", the SQL path says "No
  // access to schema X", and the materialized-view and Iceberg paths refuse
  // the same way. Each invites the reader to fix it by granting something
  // they already have.
  //
  // Caught on a live run: a Kafka pipeline wrote analytics.kafka_orders
  // successfully, and a later run of the SAME pipeline was refused for having
  // no access to `analytics` — while the same owner read that very table in
  // the SQL editor seconds afterwards.
  if (error) {
    throw new Error(
      `Could not read which lakehouse schemas this account may use (${error.message}). ` +
        `This is a failure to check access, not a refusal — nothing about the grants has changed.`,
    );
  }
  return (data ?? []) as SchemaRow[];
}

export function assertSchemasAllowed(schemas: string[], allowed: SchemaRow[]): void {
  const names = new Set(allowed.map((s) => s.name));
  for (const schema of schemas) {
    if (!names.has(schema)) {
      throw new Error(
        `No access to schema "${schema}" — it doesn't exist, or nobody shared it with you`,
      );
    }
  }
}

/** The reader's email, for `@me` in a policy filter. Cached per process. */
const EMAIL_CACHE = new Map<string, string | null>();

async function readerEmail(userId: string): Promise<string | null> {
  if (EMAIL_CACHE.has(userId)) return EMAIL_CACHE.get(userId) ?? null;
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  const email = data?.user?.email ?? null;
  EMAIL_CACHE.set(userId, email);
  return email;
}

// ── Result cache ────────────────────────────────────────────────────────────
//
// Keyed on (user, sql, catalog snapshot). The snapshot id is the whole trick:
// DuckLake bumps it on every commit, so a write invalidates cached results by
// making their key unreachable — no TTL guesswork, no stale answers.
//
// The cache is in-memory and per PROCESS, and the app forks one worker process
// per CPU, so a repeated query only hits when it lands on the same worker.
// That costs hit rate, never correctness: a miss re-runs the query. Restarting
// simply re-earns it.

type CacheEntry = { at: number; snapshot: string; result: LakehouseResult };

const RESULT_CACHE = new Map<string, CacheEntry>();
const CACHE_MAX_ENTRIES = 200;
const CACHE_TTL_MS = 10 * 60_000;
/** Results bigger than this are not worth the memory on a shared process. */
const CACHE_MAX_ROWS = 5_000;

export function lakehouseCacheSize(): number {
  return RESULT_CACHE.size;
}

/** Test seam: drop everything (a fresh process starts empty anyway). */
export function clearLakehouseCache(): void {
  RESULT_CACHE.clear();
}

/**
 * The lakehouse's current snapshot, for recording at the start of a decision.
 *
 * DuckLake can re-run a query AT a snapshot, so this one integer is what makes
 * an answer reproducible rather than merely recorded. Null when the lakehouse
 * is not configured or cannot be reached -- an honest "not reproducible", and
 * never an exception, because provenance must not fail the thing it describes.
 */
export async function lakehouseSnapshotId(): Promise<string | null> {
  if (!lakehouseConfig()) return null;
  let c: DuckDBConnection | null = null;
  try {
    c = await lakehouseConnection();
    const id = await currentSnapshotId(c);
    return id.startsWith("nosnap") ? null : id;
  } catch {
    return null;
  } finally {
    c?.closeSync();
  }
}

/**
 * Aliases currently attached at a pinned snapshot, oldest first.
 *
 * ATTACH is instance-wide while USE is connection-wide, so a pinned alias
 * outlives the query that made it and is safely shared by later ones. Left
 * attached deliberately -- a read-only catalog handle is cheap and re-attaching
 * per replay is not -- but capped, so a long-lived process replaying many
 * decisions does not accumulate them without bound.
 */
const pinnedAliases: string[] = [];
const PINNED_LIMIT = 8;

/**
 * Point this connection at the lake AS IT WAS at `snapshot`.
 *
 * Mechanism note, because the obvious one does not work: DuckLake documents a
 * per-table `FROM t AT (VERSION => n)`, and on this catalog that returns
 * "Catalog type does not support time travel". Pinning the whole attachment
 * works, and is the better shape regardless -- the recorded SQL runs
 * UNMODIFIED against the pinned alias, so a replay cannot differ from the
 * original by a rewrite we performed on its behalf.
 *
 * READ_ONLY is not decoration: it is verified to refuse writes, so replaying a
 * decision can never alter the data it is examining.
 */
async function attachAsOf(c: DuckDBConnection, snapshot: string): Promise<void> {
  const cfg = lakehouseConfig();
  if (!cfg) throw new Error("Lakehouse is not configured");
  // The snapshot id is interpolated into SQL as an identifier and a literal.
  // It comes from our own catalog, but a digits-only check is what makes that
  // safe to rely on rather than merely likely.
  if (!/^\d+$/.test(snapshot)) throw new Error(`Invalid snapshot id: ${snapshot}`);
  const alias = `lake_at_${snapshot}`;
  await c.run(
    `ATTACH IF NOT EXISTS 'ducklake:postgres:${catalogUrlToLibpq(cfg.catalog).replace(/'/g, "''")}' AS ${alias} (DATA_PATH ${sq(cfg.dataUrl)}, SNAPSHOT_VERSION ${snapshot}, READ_ONLY);`,
  );
  await c.run(`USE ${alias};`);
  const at = pinnedAliases.indexOf(alias);
  if (at !== -1) pinnedAliases.splice(at, 1);
  pinnedAliases.push(alias);
  while (pinnedAliases.length > PINNED_LIMIT) {
    const stale = pinnedAliases.shift();
    // Best-effort: another connection may still be reading through it, and the
    // engine may have been rebuilt since we recorded the name.
    await c.run(`DETACH ${stale};`).catch(() => {});
  }
}

async function currentSnapshotId(c: DuckDBConnection): Promise<string> {
  try {
    const rows = await (
      await c.run("SELECT coalesce(max(snapshot_id), 0)::VARCHAR FROM lake.snapshots()")
    ).getRows();
    return String(rows[0][0]);
  } catch {
    // No snapshot function (older catalog): behave as if every query missed.
    return `nosnap-${Date.now()}`;
  }
}

function cacheKey(userId: string, sql: string, snapshot: string): string {
  return `${userId}\u0000${snapshot}\u0000${stripSqlComments(sql).replace(/\s+/g, " ").trim()}`;
}

function cacheGet(key: string): LakehouseResult | null {
  const hit = RESULT_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    RESULT_CACHE.delete(key);
    return null;
  }
  return hit.result;
}

function cachePut(key: string, snapshot: string, result: LakehouseResult): void {
  if (result.rows.length > CACHE_MAX_ROWS) return;
  if (RESULT_CACHE.size >= CACHE_MAX_ENTRIES) {
    // Oldest-first eviction: insertion order is Map order.
    const oldest = RESULT_CACHE.keys().next().value;
    if (oldest) RESULT_CACHE.delete(oldest);
  }
  RESULT_CACHE.set(key, { at: Date.now(), snapshot, result });
}

// ── Write conflicts ─────────────────────────────────────────────────────────
//
// Two replicas writing the same rows is the one case DuckLake cannot merge.
// The loser's COMMIT fails and — verified live against two independent
// engines — applies NOTHING: a 500-row insert bundled into the losing
// transaction left zero rows behind. That atomicity is what makes a
// statement-level retry safe rather than a duplication risk: because this
// chokepoint runs exactly one autocommit statement per request, a failed
// commit means the statement did not happen, so running it again on a fresh
// snapshot applies it exactly once.
//
// DuckLake already retries internally, but only inside one attempt's
// transaction. A retry here re-reads the catalog first, which is what a stale
// read-modify-write actually needs.

/** Attempts BEYOND the first, for writes only. */
export const WRITE_RETRIES = Math.max(
  0,
  Math.min(10, Number(process.env.LAKEHOUSE_WRITE_RETRIES ?? "") || 3),
);

export function isWriteConflict(message: string): boolean {
  return /failed to commit ducklake transaction|transaction conflict|conflict detected|write-write conflict/i.test(
    message,
  );
}

export function retryDelayMs(attempt: number): number {
  // 120ms, 240ms, 480ms … plus jitter, so replicas that collided once do not
  // line up and collide again on the retry.
  const base = 120 * Math.pow(2, attempt - 1);
  return Math.round(base * (0.5 + Math.random()));
}

// ── Execution ───────────────────────────────────────────────────────────────

export type LakehouseCell = string | number | boolean | null;

export type LakehouseResult = {
  columns: { name: string; type: string }[];
  rows: LakehouseCell[][];
  row_count: number;
  truncated: boolean;
  duration_ms: number;
  kind: StatementKind;
  /** Served from the result cache rather than re-executed. */
  cached?: boolean;
  /** Times this write lost a commit race and was re-run. */
  retries?: number;
  /** Present when the statement called ai_* functions: what it cost to answer them. */
  ai?: AiSqlStats;
  /** Present when the statement called remote functions: the requests and values it took. */
  remote?: RemoteFunctionStats;
  /** Which engine answered; absent means the lakehouse engine on this worker. */
  engine?: "duckdb" | "spark";
  spark_version?: string;
  /** A CALL of a procedure: its name and what each of its statements did. */
  procedure?: { name: string; steps: { verb: string; rows: number | null }[] };
};

/**
 * A statement that calls ai_* functions waits on model calls between its
 * passes, so it gets this much longer before the engine is interrupted. The
 * per-statement call cap and the per-call timeout bound the wait themselves.
 */
const AI_SQL_EXTRA_TIMEOUT_MS = 10 * 60_000;

const ROW_CAP = 10_000;

/** The most rows one read hands the app, whatever its caller asks (rowCap). */
export const LAKEHOUSE_READ_ROW_CAP = 100_000;
const TIMEOUT_MS = 60_000;

function jsValue(v: unknown): LakehouseCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "bigint") {
    return v >= Number.MIN_SAFE_INTEGER && v <= Number.MAX_SAFE_INTEGER ? Number(v) : v.toString();
  }
  if (v instanceof Date) return v.toISOString();
  // DECIMAL, INTERVAL, LIST, STRUCT, … — every DuckDB value type prints.
  return String(v);
}

/**
 * How each column's cells become JSON. In UTC every cell prints as before; in
 * another zone a TIMESTAMPTZ column prints in that zone, since the engine's
 * own text ignores the session zone (the client library formats from a fixed,
 * process-wide offset, which must not be touched: statements run at once).
 */
function cellReader(
  types: unknown[],
  zone: string | null,
): (v: unknown, i: number) => LakehouseCell {
  if (!zone) return (v) => jsValue(v);
  const tz = types.map((t) => String(t) === "TIMESTAMP WITH TIME ZONE");
  return (v, i) => {
    // By shape: this module loads the client library lazily, types only.
    const micros = (v as { micros?: unknown; isFinite?: boolean } | null)?.micros;
    return tz[i] && typeof micros === "bigint" && (v as { isFinite?: boolean }).isFinite !== false
      ? formatTimestampTz(micros, zone)
      : jsValue(v);
  };
}

/**
 * A read the server writes itself because the statement guard cannot
 * express it (R457): time travel on an Iceberg mount, which names the
 * attached catalog the guard refuses in user SQL, and a table's change feed,
 * a table function. The CALLER decides that the user may read it, schema
 * access and policy included; this runs it the way a user's SELECT runs:
 * the same row cap and interrupt-based timeout, the same value conversion,
 * and errors redacted the same way, so the grid cannot tell the two apart.
 */
export async function runServerRead(
  c: DuckDBConnection,
  sql: string,
  opts?: { rowCap?: number; timeoutMs?: number },
): Promise<LakehouseResult> {
  const started = Date.now();
  const rowCap = Math.min(opts?.rowCap ?? ROW_CAP, LAKEHOUSE_READ_ROW_CAP);
  const limitMs = opts?.timeoutMs ?? TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      c.interrupt();
    } catch {
      /* already finished */
    }
  }, limitMs);
  try {
    const reader = await c.runAndReadUntil(sql, rowCap + 1);
    const names = reader.columnNames();
    const types = reader.columnTypes();
    const raw = reader.getRows();
    const truncated = raw.length > rowCap;
    const rows = (truncated ? raw.slice(0, rowCap) : raw).map((r) => r.map(jsValue));
    return {
      columns: names.map((name, i) => ({ name, type: String(types[i]) })),
      rows,
      row_count: rows.length,
      truncated,
      duration_ms: Date.now() - started,
      kind: "select",
    };
  } catch (e) {
    if (timedOut) throw new Error(stoppedMessage("timeout", "select", Math.round(limitMs / 1000)));
    throw new Error(
      redactLakehouseSecrets(describeMissingDataFile((e as Error).message) ?? (e as Error).message),
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run ONE governed statement for a user. Classification, access checks,
 * execution with a row cap and an interrupt-based timeout, audit and history
 * — the single chokepoint every caller (UI, BI, agents, NL2SQL) goes through.
 */
/**
 * A SELECT as `userId` may run it: every schema it reads is theirs or shared
 * with them, and every table it reads under another owner's policy is
 * rewritten through that policy. Returns the SQL to execute (the statement
 * itself when no policy applies) and the tables whose policy was applied.
 *
 * The one implementation of "what may this user read": the SQL editor runs
 * through it, and so does a sandbox's read (sandboxLake.server), so the two
 * cannot drift apart.
 */
export async function governSelect(
  c: DuckDBConnection,
  userId: string,
  sql: string,
  allowed: SchemaRow[],
): Promise<{ sql: string; policyTables: string[] }> {
  const schemas = await selectReferencedSchemas(c, sql);
  assertSchemasAllowed(schemas, allowed);

  // Owners see their own tables whole — a filter they cannot see through
  // would be impossible to debug. Everyone else reads through the owner's
  // policy.
  const foreign = allowed.filter((sch) => sch.user_id !== userId);
  if (!foreign.length) return { sql, policyTables: [] };
  const tables = (await selectReferencedTables(c, sql)).filter((t) =>
    foreign.some((sch) => sch.name.toLowerCase() === t.schema),
  );
  const policies = await loadPolicies([...new Set(foreign.map((f) => f.user_id))], tables);
  if (!policies.size) return { sql, policyTables: [] };
  const rewrite = await applyTablePolicies(
    c,
    stripSqlComments(sql).replace(/;\s*$/, ""),
    policies,
    {
      id: userId,
      email: await readerEmail(userId),
    },
  );
  // A policy covers a table this statement reads, so a rewrite that replaced
  // nothing is a statement running unfiltered (R224).
  if (!rewrite) {
    throw new Error(
      "A security policy covers a table this statement reads, but it could not be applied — refused",
    );
  }
  return { sql: rewrite.sql, policyTables: rewrite.applied };
}

/** The engine's refusal of a MERGE with two WHEN MATCHED actions, in words. */
export const MERGE_ONE_ACTION =
  "A MERGE into a lakehouse table takes one WHEN MATCHED action, an UPDATE or a DELETE, beside any WHEN NOT MATCHED … INSERT. To remove some rows and update others, mark the removed ones in the UPDATE (SET deleted = …), or run a DELETE and then the MERGE. Nothing was applied.";

export async function runLakehouseStatement(
  userId: string,
  written: string,
  opts?: {
    rowCap?: number;
    timeoutMs?: number;
    auditVia?: string;
    useCache?: boolean;
    /** Read the lake as it was at this snapshot instead of as it is now. */
    asOfSnapshot?: string | null;
    /**
     * What a read at a snapshot does with a statement that names the live
     * catalog (`lake.sales.orders`), which cannot follow the snapshot (R578):
     * "refuse", the default, for a replay that must not answer with today's
     * rows; "live" for a dashboard refresh, which read it as it is before
     * there was one moment to read, and still does.
     */
    namedLive?: "refuse" | "live";
    /**
     * For the query log (R531): what the statement was for, when the caller
     * knows better than its audit label, and who caused it when that is not
     * `userId`.
     */
    log?: {
      via?: QueryVia;
      actorUserId?: string;
      /** What it ran for: a dashboard and the widget on it. */
      source?: QuerySource;
      /**
       * A check of a query already in the history (a faster version run to
       * compare with the original): no row in the query log or the
       * Lakehouse's own history. The audit event is still written.
       */
      notInHistory?: boolean;
    };
    /**
     * Stops the statement when aborted (R699): Cancel on a statement the
     * Lakehouse editor runs in the background. A write stopped this way rolls
     * back, so nothing of it is applied.
     */
    signal?: AbortSignal;
    /** Appended to the message when the time limit stops it: where to change the limit. */
    limitWhere?: string;
    /**
     * The zone this one statement runs in (an IANA name; UTC when absent).
     * `current_date`, day boundaries of a TIMESTAMPTZ and how TIMESTAMPTZ
     * cells print follow it (src/lib/timeZones.ts).
     */
    timeZone?: string;
    /**
     * Run on a connection a procedure owns, inside its transaction
     * (procedures.server.ts). Every check still runs; but nothing is cached,
     * a lost commit race is the procedure's to retry, the connection is not
     * closed here, a change feed moves in the procedure's transaction, and
     * ai_* functions are refused (they need a transaction of their own).
     */
    shared?: { connection: DuckDBConnection };
  },
): Promise<LakehouseResult> {
  const started = Date.now();
  // `changes(table => …)`: the engine's parser reserves TABLE, so the name is
  // quoted before anything parses the statement (changesCall.ts).
  const sql = quoteChangesNames(written);
  const rowCap = Math.min(opts?.rowCap ?? ROW_CAP, LAKEHOUSE_READ_ROW_CAP);
  const zone = opts?.timeZone && opts.timeZone !== ENGINE_TIME_ZONE ? opts.timeZone : null;
  if (zone && !isTimeZone(zone)) throw new Error(`"${zone}" is not a time zone this server knows.`);
  const shared = opts?.shared ?? null;
  const classified = classifyStatement(sql);
  if (classified.verb === "CALL") {
    // A procedure: its statements run one by one through this function, on
    // one connection, in one transaction (procedures.server.ts).
    if (shared) throw new Error("A procedure cannot CALL another procedure yet.");
    const { runProcedureCall } = await import("@/utils/lakehouse/procedures.server");
    return runProcedureCall(userId, sql, opts ?? {});
  }
  // changes(...) calls, parsed now so a mistake in one is refused in words
  // before anything is opened (changesCall.ts).
  const usesChanges = findChangesCalls(sql).length > 0;
  /** Why the engine was interrupted, when it was: the reason is ours, not the engine's. */
  let stopped: "timeout" | "cancel" | null = null;
  if (opts?.asOfSnapshot && classified.kind !== "select") {
    // The past is not writable, and a "replay" that modified data would be a
    // contradiction. READ_ONLY on the attachment enforces this too; refusing
    // here makes the reason legible instead of surfacing a DuckDB error.
    throw new Error("Only a SELECT can be run as of a snapshot");
  }
  /** The snapshot this statement reads at: none when it names the live lake. */
  let asOf = opts?.asOfSnapshot ?? null;
  const allowed = await accessibleSchemas(userId);
  /** Tables whose security policy was applied to this statement. */
  let policyTables: string[] = [];

  const record = (
    status: string,
    rowCount: number | null,
    error?: string,
    extra?: { cached?: boolean; retries?: number; aiCostUsd?: number | null },
  ) => {
    // Every statement, whoever ran it, into its owner's query log (R531); a
    // cached answer ran nothing, so it is not a query.
    if (!extra?.cached && !opts?.log?.notInHistory) {
      recordQueryRun({
        userId,
        actorUserId: opts?.log?.actorUserId,
        via: opts?.log?.via ?? viaFromAuditLabel(opts?.auditVia),
        engine: "lakehouse",
        sql,
        ok: status === "ok",
        stopped: status === "cancelled" ? "cancel" : status === "timeout" ? "timeout" : null,
        error: error ?? null,
        rowCount,
        durationMs: Date.now() - started,
        aiCostUsd: extra?.aiCostUsd ?? null,
        source: opts?.log?.source,
      });
    }
    if (!opts?.log?.notInHistory)
      void supabaseAdmin
        .from("lakehouse_query_history")
        .insert({
          user_id: userId,
          sql: sql.slice(0, 8000),
          kind: classified.kind,
          status,
          row_count: rowCount,
          duration_ms: Date.now() - started,
          error: error?.slice(0, 2000) ?? null,
          cached: extra?.cached ?? false,
          retries: extra?.retries ?? 0,
        })
        .then(() => {});
    auditEvent({
      userId,
      action: `lakehouse.${classified.kind}`,
      resourceType: "lakehouse",
      resourceName: classified.verb,
      detail: {
        status,
        rows: rowCount ?? undefined,
        duration_ms: Date.now() - started,
        via: opts?.auditVia,
        as_of_snapshot: asOf ?? undefined,
        cached: extra?.cached ? true : undefined,
        retries: extra?.retries || undefined,
        policies_applied: policyTables.length ? policyTables : undefined,
        schemas: classified.writeSchemas.length ? classified.writeSchemas : undefined,
      },
    });
  };

  let c: DuckDBConnection | null = null;
  try {
    if (classified.kind !== "select") {
      assertSchemasAllowed(classified.writeSchemas, allowed);
      // A lake mount is a window onto someone else's files: the views are
      // server-authored and the bytes belong to the storage source, so the
      // lakehouse never writes through one.
      for (const schema of classified.writeSchemas) {
        const row = allowed.find((sch) => sch.name === schema);
        if (row?.lake_source_id) {
          throw new Error(
            `Schema "${schema}" is a read-only data-lake mount — query it, or write to a regular schema`,
          );
        }
        // FOUND IN R111. An Iceberg mount is read-only by the same rule, and
        // this guard only knew the data-lake kind. Driven: CREATE TABLE
        // ice_r111.r111_written from the Query editor succeeded in a schema
        // the mount dialog calls read-only, and removing the catalog then
        // dropped the table with the mount's views. The catalog's own tables
        // are written with Publish to Iceberg, never through a mount.
        if (row?.iceberg_catalog_id) {
          throw new Error(
            `Schema "${schema}" is a read-only Iceberg mount — query it, or write to a regular schema. Publish to Iceberg puts a table into the catalog.`,
          );
        }
        // A reader who only sees part of a table must not be able to write to
        // it: they could overwrite or delete rows the policy hides from them,
        // with no way to notice.
        if (row && row.user_id !== userId) {
          // Through loadPolicies, NOT a direct read of the policy table. The
          // direct read was a second implementation of "is this table policed"
          // and it had already drifted: a table protected only by a TAG rule
          // has no row here, so its grantee could UPDATE and DELETE rows the
          // policy hides from them. loadPolicies folds tag rules in, so the
          // two enforcement points now answer the same question.
          const policedMap = await loadPolicies(
            [row.user_id],
            (classified.writeTables ?? []).map((t) => ({
              schema: schema.toLowerCase(),
              table: t.toLowerCase(),
            })),
          );
          if (policedMap.size) {
            const names = new Set([...policedMap.keys()].map((k) => k.split(".")[1] ?? ""));
            const target = classified.writeTables?.find((t) => names.has(t.toLowerCase()));
            if (target) {
              throw new Error(
                `"${schema}.${target}" has a security policy, so it is read-only for you — ask its owner to make the change`,
              );
            }
          }
        }
      }
      // A table a Sheets workbook holds its rows in (a file uploaded into a
      // table sheet, rows imported from a connection) is changed only by
      // Sheets: it replaces the table when the import is refreshed, and the
      // sheet's calculated columns, pivots and formulas stand on its columns.
      // Read it here like any table; a change made here would break the
      // sheet or be overwritten by it.
      const targets = classified.writeSchemas
        .map((schema, i) => ({ schema, table: classified.writeTables?.[i] ?? "" }))
        .filter((t) => t.table);
      if (targets.length) {
        const { sheetOwnedRefusal } = await import("@/utils/sheets/owned.server");
        const why = await sheetOwnedRefusal(targets);
        if (why) throw new Error(why);
      }
      // WHAT THE STATEMENT READS, not only what it writes.
      //
      // This check did not exist, and its absence was the whole security
      // model's biggest hole: `CREATE TABLE mine.copy AS SELECT * FROM
      // theirs.customers` authorized "mine", never resolved "theirs", and
      // executed — DuckDB has no per-user ACLs and the engine holds one attach
      // over the entire catalog, so the read simply worked. The same shape
      // applies to INSERT…SELECT, MERGE…USING, UPDATE…FROM and DELETE…USING.
      //
      // It cannot reuse the SELECT path's AST walk, because DuckDB's
      // `json_serialize_sql` refuses every non-SELECT statement ("Only SELECT
      // statements can be serialized to json!") — verified against the engine
      // this app ships. So the read set comes from a text scan that fails
      // closed: every schema-qualified name in the statement must be one the
      // caller may touch. See src/utils/lakehouse/sqlRefs.ts.
      // Alias qualifiers are not schemas: `WHERE t.id = 5` mentions `t.id`,
      // and treating that as a schema refuses most real write SQL. tableRefs
      // takes the names in a TABLE POSITION instead, a comma join and a
      // bracketed join included.
      const mentioned = tableRefs(sql);
      assertSchemasAllowed([...new Set(mentioned.map((r) => r.schema))], allowed);
      // A file named where a table goes, or an unqualified name that is no
      // CTE (DuckDB's catalog views answer to those): both read outside every
      // schema check, so a write refuses them as a SELECT's parse does.
      const readRefusal = tableReadRefusal(sql);
      if (readRefusal) throw new Error(readRefusal);
      // A write that READS a table under someone else's policy is refused
      // rather than filtered. Filtering would silently produce a copy with
      // fewer rows than the source, which is a quieter wrong answer than a
      // refusal the user can ask about.
      const foreignRead = allowed.filter((sch) => sch.user_id !== userId);
      if (foreignRead.length) {
        const readTables = mentioned.filter((r) =>
          foreignRead.some((sch) => sch.name.toLowerCase() === r.schema.toLowerCase()),
        );
        const readPolicies = await loadPolicies(
          [...new Set(foreignRead.map((f) => f.user_id))],
          readTables.map((r) => ({ schema: r.schema.toLowerCase(), table: r.table.toLowerCase() })),
        );
        if (readPolicies.size) {
          const first = [...readPolicies.keys()][0];
          throw new Error(
            `This statement reads "${first}", which has a security policy — ` +
              `a policy can only be applied to a SELECT, so it cannot be copied or written through. ` +
              `Read it with SELECT, or ask its owner.`,
          );
        }
      }
      // Last, because it asks the engine for its function list: every
      // refusal above answers without one (R226).
      await assertNoTableFunctions(sql);
    }
    // Writes get a bounded retry; reads never need one. Each attempt opens a
    // fresh connection so it reads the catalog as it is NOW — retrying on the
    // stale snapshot that just lost would simply lose again.
    for (let attempt = 0; ; attempt++) {
      // Cancelled before it started, or while a lost commit race waited to retry.
      if (opts?.signal?.aborted) {
        throw new Error(stoppedMessage("cancel", classified.kind, 0));
      }
      c = shared ? shared.connection : await lakehouseConnection();
      // This statement's connection only, closed when it ends: the zone
      // cannot outlive the statement or reach anyone else's. A procedure's
      // connection has its zone set once, by the procedure.
      if (zone && !shared) await c.run(`SET TimeZone = '${zone}'`);
      // Your own SQL functions the statement calls, on this connection only
      // (userFunctions.server.ts); their definitions are part of the cache key.
      const fnUse = await registerFunctionsFor(c, userId, sql);
      if (fnUse.used.length && classified.verb === "CREATE VIEW") {
        // A view is read later, on other connections, where they do not exist.
        throw new Error(
          `A view cannot call your functions (${fnUse.used.map((f) => `${f.name}()`).join(", ")}): it is read later, where they do not exist. Create a table instead (CREATE TABLE … AS).`,
        );
      }
      // Remote functions the statement calls (SQL round 6): registered on this
      // connection, answered between passes with the ai_* functions.
      const { registerRemoteFunctionsFor } =
        await import("@/utils/lakehouse/remoteFunctions.server");
      const remote = await registerRemoteFunctionsFor(c, userId, sql, {
        skip: new Set(fnUse.used.map((f) => f.name)),
      });
      if (remote) {
        const named = remote.stats.functions.map((f) => `${f}()`).join(", ");
        if (classified.verb === "CREATE VIEW") {
          throw new Error(
            `A view cannot call remote functions (${named}): it is read later, where they do not exist, and would call the endpoint on every read. Create a table instead (CREATE TABLE … AS).`,
          );
        }
        if (shared) {
          throw new Error(
            `A procedure cannot call remote functions (${named}) yet: they run a statement more than once, each time in a transaction of its own. Call them in a statement of their own.`,
          );
        }
      }
      if (asOf && (await namesLiveCatalog(c, sql))) {
        if (opts?.namedLive !== "live") {
          throw new Error(
            "This statement names the live lake (lake.schema.table), so it cannot be read at an earlier snapshot. Write the table as schema.table.",
          );
        }
        asOf = null;
      }
      if (asOf) await attachAsOf(c, asOf);
      let cacheSlot: { key: string; snapshot: string } | null = null;
      // Security policies rewrite the statement; everything downstream must
      // run the rewritten text, while history and the cache key keep the SQL
      // the user actually wrote.
      let effectiveSql = sql;
      if (classified.kind === "select") {
        const governed = await governSelect(c, userId, sql, allowed);
        effectiveSql = governed.sql;
        policyTables = governed.policyTables;
        // Cache lookup happens AFTER the access check, never before: a cached
        // row must not be reachable by someone whose grant was revoked.
        // The result cache is keyed by the CURRENT snapshot, so a historical
        // read must not consult it: the same SQL as of snapshot 100 and as of
        // now are different questions with the same key.
        // FOUND BUILDING SHEETS. The key is the statement and the snapshot,
        // and neither changes when the clock does: SELECT now() answered with
        // the first run's time for ten minutes, and a TODAY() column would
        // have said yesterday. A statement that reads the clock or a random
        // source is run every time.
        // Nor one that reads changes: "up to now" and a feed's place move on.
        if (
          opts?.useCache !== false &&
          !shared &&
          !asOf &&
          !usesChanges &&
          // An endpoint's answer may change, and is kept for the function's
          // own hours, so a statement calling one is never served from here.
          !remote &&
          !callsVolatileFunction(effectiveSql)
        ) {
          const snapshot = await currentSnapshotId(c);
          // The key is per user already, so a policy rewrite cannot leak
          // across readers; including it keeps a policy edit from being
          // served a pre-policy result.
          // And the zone: the same statement in another zone is another answer.
          const key = cacheKey(
            userId,
            `${policyTables.join(",")}|${zone ?? ENGINE_TIME_ZONE}|${fnUse.tag}|${effectiveSql}`,
            snapshot,
          );
          const hit = cacheGet(key);
          if (hit) {
            const result = { ...hit, cached: true, duration_ms: Date.now() - started };
            record("ok", result.row_count, undefined, { cached: true });
            return result;
          }
          cacheSlot = { key, snapshot };
        }
      }

      // changes(...): checked and rewritten into the engine's change reader
      // here, inside the retry loop, so a write retried after a commit race
      // reads a feed from where the winner left it.
      let feedUses: FeedUse[] = [];
      if (usesChanges) {
        const { expandChanges } = await import("@/utils/lakehouse/changeFeeds.server");
        const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
        const expanded = await expandChanges(c, userId, effectiveSql, {
          accessibleSchemas,
          policedReadRefusal,
        });
        effectiveSql = expanded.sql;
        // A read only looks; a write moves the feeds it read, with itself.
        feedUses = classified.kind === "select" ? [] : expanded.feeds;
        if (feedUses.length && usesAiSqlFunctions(effectiveSql).length) {
          throw new Error(
            "A statement that reads a change feed cannot call ai_* functions yet. Read the feed into a table first, then run the ai_* statement over that table.",
          );
        }
        if (feedUses.length && remote) {
          throw new Error(
            "A statement that reads a change feed cannot call remote functions yet. Read the feed into a table first, then run the statement over that table.",
          );
        }
      }

      const conn = c;
      if (shared && usesAiSqlFunctions(effectiveSql).length) {
        throw new Error(
          "A procedure cannot call ai_* functions yet: they run a statement more than once, each time in a transaction of its own. Call them in a statement of their own.",
        );
      }
      const aiExtraMs =
        usesAiSqlFunctions(effectiveSql).length || remote ? AI_SQL_EXTRA_TIMEOUT_MS : 0;
      const limitMs = (opts?.timeoutMs ?? TIMEOUT_MS) + aiExtraMs;
      const stop = (why: "timeout" | "cancel") => {
        stopped ??= why;
        try {
          conn.interrupt();
        } catch {
          /* already finished */
        }
      };
      const timer = setTimeout(() => stop("timeout"), limitMs);
      const onAbort = () => stop("cancel");
      opts?.signal?.addEventListener("abort", onAbort, { once: true });
      // A listener added to a signal already aborted never hears it.
      if (opts?.signal?.aborted) stop("cancel");

      try {
        // ai_* functions, when the statement calls any: registered on this
        // connection, answered through the model channel between passes.
        // A stop that came while nothing ran on the engine (before the first
        // pass, or while an AI pass waited on the model) interrupted nothing:
        // it is honoured here, before the engine starts again (R700).
        const execute = () =>
          runWithAiSql(
            conn,
            userId,
            effectiveSql,
            async () => {
              if (stopped) throw new Error("Stopped before it ran.");
              const text = stripSqlComments(effectiveSql);
              await assertOneStatement(conn, text);
              if (!feedUses.length) return conn.runAndReadUntil(text, rowCap + 1);
              if (shared) {
                // Inside the procedure's transaction: the feed moves with it.
                const read = await conn.runAndReadUntil(text, rowCap + 1);
                const { advanceFeeds } = await import("@/utils/lakehouse/changeFeeds.server");
                await advanceFeeds(conn, feedUses);
                return read;
              }
              const { inFeedTransaction } = await import("@/utils/lakehouse/changeFeeds.server");
              return inFeedTransaction(conn, feedUses, () =>
                conn.runAndReadUntil(text, rowCap + 1),
              );
            },
            {
              auditVia: opts?.auditVia,
              write: classified.kind !== "select",
              stopped: () => stopped !== null,
              remote,
            },
          );
        const {
          result: reader,
          ai,
          remote: remoteStats,
        } = await execute().catch(async (e) => {
          // An Iceberg mount's view names a catalog this instance may have
          // attached seconds ago on another worker: sync and try once more.
          const ice = await import("@/utils/lakehouse/iceberg.server");
          if (!icebergLoaded || !ice.isMissingIcebergCatalogError((e as Error).message)) throw e;
          // That catalog alone: the statement waits for its own catalog, not
          // for every dead endpoint (R562).
          await ice.ensureIcebergCatalogs(
            conn,
            true,
            ice.missingIcebergAlias((e as Error).message),
          );
          return execute().catch((again) => {
            // Still missing after the sync: say which catalog, and why.
            const why = ice.explainMissingIcebergCatalog((again as Error).message, userId);
            throw why ? new Error(why) : again;
          });
        });
        const names = reader.columnNames();
        const types = reader.columnTypes();
        const raw = reader.getRows();
        const truncated = raw.length > rowCap;
        const cell = cellReader(types, zone);
        const rows = (truncated ? raw.slice(0, rowCap) : raw).map((r) => r.map(cell));
        const result: LakehouseResult = {
          columns: names.map((name, i) => ({ name, type: String(types[i]) })),
          rows,
          row_count: rows.length,
          truncated,
          duration_ms: Date.now() - started,
          kind: classified.kind,
          retries: attempt || undefined,
          ai: ai ?? undefined,
          remote: remoteStats ?? undefined,
        };
        if (cacheSlot) cachePut(cacheSlot.key, cacheSlot.snapshot, result);
        record("ok", rows.length, undefined, {
          retries: attempt,
          aiCostUsd: ai?.cost_usd ?? null,
        });
        if (classified.verb === "DROP TABLE") {
          // A dropped table's view definition goes with it (R458), or a
          // schedule rebuilds what was just dropped.
          const dropped = classified.writeSchemas
            .map((schema, i) => ({ schema, table: classified.writeTables?.[i] ?? "" }))
            .filter((t) => t.table);
          const { forgetMatviewsFor } = await import("@/utils/lakehouse/matviews.server");
          await forgetMatviewsFor(userId, dropped).catch((err) =>
            console.warn("[lakehouse-matview] forgetting a dropped table's view failed:", err),
          );
        }
        return result;
      } catch (e) {
        // The engine says only "Interrupted!". Which of the two stopped it,
        // and what that means for the data, is known here.
        if (stopped) {
          throw new Error(
            stoppedMessage(
              stopped,
              classified.kind,
              Math.round(limitMs / 1000),
              stopped === "timeout" ? opts?.limitWhere : undefined,
            ),
          );
        }
        const message = (e as Error).message;
        // A procedure retries itself, whole: one statement retried alone
        // would run on a transaction that already lost.
        const retryable =
          !shared &&
          classified.kind !== "select" &&
          isWriteConflict(message) &&
          attempt < WRITE_RETRIES;
        if (!retryable) {
          if (isWriteConflict(message)) {
            // The raw engine text ("Failed to commit DuckLake transaction")
            // tells a user nothing about what to do next.
            throw new Error(
              `Another write reached this table first, so your statement was rolled back — nothing was applied. Retried ${attempt} time(s); run it again.`,
            );
          }
          // A lakehouse table takes one WHEN MATCHED action per MERGE; the
          // engine's "Not implemented" reads like a missing feature of ours.
          if (
            /MERGE INTO with DuckLake only supports a single UPDATE\/DELETE action/i.test(message)
          ) {
            throw new Error(MERGE_ONE_ACTION);
          }
          // The engine quotes the statement it ran, which for changes(...) is
          // the rewrite: say it about what was written (changesCall.ts).
          if (usesChanges) throw new Error(changesErrorInWords(message));
          throw e;
        }
        c.closeSync();
        c = null;
        await new Promise((r) => setTimeout(r, retryDelayMs(attempt + 1)));
      } finally {
        clearTimeout(timer);
        opts?.signal?.removeEventListener("abort", onAbort);
      }
    }
  } catch (e) {
    // Redact HERE, not only on engine boot. Every query error travels to the
    // browser and into lakehouse_query_history, and object-store failures quote
    // the full endpoint URL — which is the operator's internal address.
    const raw = (e as Error).message;
    const keyRefusal = await import("@/utils/lakehouse/customerKeyFiles.server")
      .then((m) => m.customerKeyFileError(raw))
      .catch(() => null);
    const message = redactLakehouseSecrets(describeMissingDataFile(raw) ?? keyRefusal ?? raw);
    // A statement stopped on purpose ended as asked: History says which,
    // rather than "error" (the R699 UI test found a Cancel filed as one).
    record(queryStatusOf({ ok: false, stopped }), null, message);
    throw new Error(message);
  } finally {
    if (!shared) c?.closeSync();
  }
}
