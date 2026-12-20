// The lakehouse, for a sandbox that holds no lakehouse credential.
//
// A sandbox (an ETL run or node preview, an ML training or prediction) used
// to be handed the catalog's connection string and the object store's key,
// and its generated code attached DuckLake with them. Whatever the server
// checked beforehand, code in the sandbox could then reach every table's
// metadata and files. Now the sandbox holds neither. It asks the app, over
// its own session channel, for what its run DECLARED, and nothing else:
//
//   read    the server runs the declared SELECT as the run's owner through
//           governSelect (the SQL editor's schema check and the owners'
//           policies), writes the rows as Parquet under the session's staging
//           prefix, and returns a presigned GET and DELETE for that one file;
//   stage   presigned PUTs under the session's staging prefix, for one
//           declared target;
//   commit  the server loads staged Parquet into the declared targets, and
//           the run's cursors with them, in one transaction.
//
// A presigned URL carries its method and key inside the signature, so a URL
// to put one staging file cannot read it, write another, or list anything.
// Staging lives beside the lake, never inside its data path:
// s3://<bucket>/_sandbox_staging/<session-id>/.
//
// Under the owner's customer key (R442), where one covers them: a URL to put
// a model or a staged load signs the key's headers too, so the store refuses
// the upload unless it arrives under that key, and the rows a read stages are
// written by the engine under it.
import { randomUUID } from "node:crypto";

import { DuckDBTypeId, type DuckDBConnection, type DuckDBType } from "@duckdb/node-api";

import { auditEvent } from "@/utils/audit.server";
import {
  accessibleSchemas,
  assertSchemasAllowed,
  classifyStatement,
  governSelect,
  isWriteConflict,
  lakehouseConfig,
  lakehouseConnection,
  lakehouseS3SecretParts,
  redactLakehouseSecrets,
  stripSqlComments,
  type SchemaRow,
} from "@/utils/lakehouse/core.server";
import { loadPolicies } from "@/utils/lakehouse/policies.server";
import { lakeCredentials } from "@/utils/lakehouse/lakeCredentials.server";
import {
  presignS3,
  keyHeadersFor,
  s3DeleteObject,
  s3DeletePrefix,
  s3ListKeys,
  type S3Target,
} from "@/utils/lakehouse/presign.server";
import { lakeTarget } from "@/utils/ml/experimentArtifacts.server";

export const STAGING_ROOT = "_sandbox_staging/";

/**
 * Where the engine reads and writes a staging key. The lake's own bucket in
 * production; a test passes a local directory so the real engine can run.
 */
export type StagingIo = {
  url: (key: string) => string;
  remove?: (key: string) => Promise<void>;
  list?: (prefix: string) => Promise<string[]>;
};
/** How long a presigned URL lives. A read is fetched at once; a stage is put within a tick. */
const URL_TTL_SECONDS = 3600;
/** Parts one stage may hand out. A sandbox frame fits in one; Spark writes several. */
export const MAX_STAGE_PARTS = 256;

export type LakeRead = {
  label: string;
  sql: string;
  /**
   * Read a random sample of this many rows when the source has more.
   *
   * ML trains on a sample of a large table, and which rows it got has to be
   * the same on a re-run, so this is DuckDB's repeatable reservoir sample
   * rather than a LIMIT. The app counts and decides: the sandbox is told what
   * it got, and cannot ask for the whole table instead.
   */
  sampleTo?: number;
  /**
   * Refuse rather than read, when the source has more rows than this. A
   * forecast's series and a prediction's batch are bounded by a limit the
   * operator sets, and neither has a meaningful sample.
   */
  refuseOver?: { rows: number; message: string };
  /**
   * Read what changed in this table since the snapshot the sandbox names, as
   * change events (lakeChanges.server.ts), rather than run \`sql\`. The table is
   * declared here; the sandbox only says how far it has got.
   */
  changes?: { schema: string; table: string; snapshot: boolean };
};
export type LakeWriteMode = "append" | "replace" | "upsert";
export type LakeWrite = {
  label: string;
  schema: string;
  table: string;
  mode: LakeWriteMode;
  primaryKey: string[];
  /**
   * Add the columns a load brings that the table lacks, before it lands: a
   * pipeline target's "evolve" and "warn" policies, which load whatever
   * arrives. Unset (a notebook's write, a "strict" target, a session started
   * before 2026-12-19), a new column fails the load as it did before.
   */
  addColumns?: boolean;
  /**
   * A merge by key's two actions (src/lib/etlMerge.ts). Unset: update the
   * matching rows and insert the new ones, as before.
   */
  whenMatched?: "update" | "delete" | "nothing";
  whenNotMatched?: "insert" | "nothing";
  /**
   * A merge the pipeline's owner wrote: MERGE INTO {{target}} … USING
   * {{source}} …, run as the owner, with the SQL editor's rights, against a
   * staging table holding this run's rows. Checked for its shape at save.
   */
  customMerge?: string;
  /**
   * The rows are change events (a CDC source, through row-wise steps): the
   * latest per key by _cdc_seq wins, a delete deletes (or flags, or closes),
   * and no _cdc_ column lands in the table.
   */
  cdc?: boolean;
  /** A merge strategy past update-and-insert (src/lib/etlMerge.ts). */
  strategy?: "newer" | "replace_by" | "soft_delete" | "scd2";
  /** newer: a matching row is replaced only when this column is greater in the run's row. */
  newerColumn?: string;
  /** replace_by: every row whose values in these columns arrive is replaced. */
  replaceBy?: string[];
  /** soft_delete: the run's column marking a row deleted; the flag set; the time set. */
  deletedWhen?: string;
  deletedFlag?: string;
  deletedAt?: string;
  /** scd2: the validity columns; close rows a run does not bring. */
  validFrom?: string;
  validTo?: string;
  closeMissing?: boolean;
};
/** What one sandbox session may do in the lake, fixed when its environment is resolved. */
export type LakeManifest = {
  reads: Record<string, LakeRead>;
  writes: Record<string, LakeWrite>;
  /** Exactly-once: the pipeline whose cursors commit with its loads, and the nodes that have one. */
  cursors?: { pipelineId: string; nodes: string[] };
  /**
   * The model artifacts this run may write and read, as bucket-relative keys.
   *
   * A trainer writes one blob and reads none; an assemble step reads its
   * workers' and writes the whole; a prediction reads the version it was
   * asked for. Naming them here is what keeps a sandbox from reaching another
   * model's artifact with a URL it made up.
   */
  artifacts?: { put?: string; get?: string[] };
  /** A preview reads at most this many rows from each source. */
  rowLimit?: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sq(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}
function qi(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

/** The lake bucket and a signing target with the credentials in force now (R465). */
async function storage(): Promise<{ target: S3Target; bucket: string }> {
  const t = await lakeTarget();
  if (!t) {
    throw new Error(
      "The lakehouse is not configured on this deployment, or its data path is not an s3:// URL.",
    );
  }
  return { target: t.target, bucket: t.bucket };
}

export function stagingPrefix(sessionId: string): string {
  if (!UUID_RE.test(sessionId)) throw new Error("Not a session id");
  return `${STAGING_ROOT}${sessionId.toLowerCase()}/`;
}

/** The manifest a session stored, or null when it has none. Shape-checked, never trusted blindly. */
export function lakeManifestOf(inputs: unknown): LakeManifest | null {
  const raw = (inputs as { __lake?: unknown } | null)?.__lake;
  if (!raw || typeof raw !== "object") return null;
  const m = raw as LakeManifest;
  if (!m.reads || typeof m.reads !== "object" || !m.writes || typeof m.writes !== "object") {
    return null;
  }
  return m;
}

function ioTimeoutMs(): number {
  const n = Number(process.env.LAKEHOUSE_SANDBOX_IO_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 30 * 60_000;
}

async function withTimeout<T>(c: DuckDBConnection, work: () => Promise<T>): Promise<T> {
  const timer = setTimeout(() => {
    try {
      c.interrupt();
    } catch {
      /* already finished */
    }
  }, ioTimeoutMs());
  try {
    return await work();
  } finally {
    clearTimeout(timer);
  }
}

/** The owner's customer key for what this run writes beside the lake, or null. */
async function ownerKmsKey(userId: string): Promise<string | null> {
  const { lakeObjectKmsKey } = await import("@/utils/lakehouse/customerKeyFiles.server");
  return lakeObjectKmsKey(userId);
}

/** How the engine's secret names that key on this store, or null when it must not (R443). */
async function engineKeyPart(keyRef: string): Promise<string | null> {
  const files = await import("@/utils/lakehouse/customerKeyFiles.server");
  return files.engineKeyPart(keyRef);
}

/**
 * Run one declared read as the run's owner and hand back the rows as one
 * staged Parquet file.
 */
export async function lakeRead(args: {
  userId: string;
  sessionId: string;
  manifest: LakeManifest;
  id: string;
  via: string;
  /** A source of changes: the snapshot its last loaded run ended at. */
  since?: number | null;
  io?: StagingIo;
}): Promise<{
  rows: number;
  /** Rows the source held before any sampling — what the sandbox reports. */
  total: number;
  sampled: boolean;
  /** A source of changes: the snapshot these end at, and whether they are the table's first read. */
  until?: number;
  snapshot?: boolean;
  files: { get: string; delete: string }[];
}> {
  const spec = Object.hasOwn(args.manifest.reads, args.id) ? args.manifest.reads[args.id] : null;
  if (!spec) throw new Error(`This run declared no lakehouse read "${args.id}"`);
  const body = stripSqlComments(spec.sql).replace(/;\s*$/, "");
  // A read is a query: DESCRIBE, SHOW and SUMMARIZE classify as reads but
  // cannot be wrapped in COPY, and nothing else may run here at all.
  if (classifyStatement(body).kind !== "select" || !/^(SELECT|WITH|FROM|\()/i.test(body)) {
    throw new Error(`Lakehouse source "${spec.label}": only a SELECT can be read into a pipeline`);
  }
  const { target, bucket } = await storage();
  const url = args.io?.url ?? ((key: string) => `s3://${bucket}/${key}`);
  const allowed = await accessibleSchemas(args.userId);
  const c = await lakehouseConnection();
  try {
    // The owner's own SQL functions the declared read calls (SQL round 5).
    const { registerFunctionsFor } = await import("@/utils/lakehouse/userFunctions.server");
    await registerFunctionsFor(c, args.userId, body);
    const { refuseRemoteFunctionsIn } = await import("@/utils/lakehouse/remoteFunctions.server");
    await refuseRemoteFunctionsIn(
      c,
      args.userId,
      body,
      (named) =>
        `This read calls remote functions (${named}), which a sandbox's read cannot. Write their answers into a table with a SQL statement first, then read that table.`,
    );
    let changed: { until: number; snapshot: boolean } | null = null;
    let policyTables: string[] = [];
    let sql: string;
    if (spec.changes) {
      const { lakeChangesSql } = await import("@/utils/lakehouse/lakeChanges.server");
      const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
      const read = await lakeChangesSql(
        c,
        args.userId,
        { label: spec.label, ...spec.changes },
        args.since ?? null,
        { accessibleSchemas, policedReadRefusal },
        args.manifest.rowLimit,
      );
      sql = read.sql;
      changed = { until: read.until, snapshot: read.snapshot };
    } else {
      const governed = await governSelect(c, args.userId, body, allowed);
      sql = stripSqlComments(governed.sql).replace(/;\s*$/, "");
      policyTables = governed.policyTables;
    }
    // A read that is bounded, or sampled, is counted first: both decisions are
    // the app's, over the governed statement, so a reader sees them applied to
    // the rows a policy left them rather than to the table.
    let total = -1;
    const needsCount = Boolean(spec.refuseOver || (spec.sampleTo && spec.sampleTo > 0));
    if (needsCount) {
      total = await withTimeout(c, async () =>
        Number((await (await c.run(`SELECT count(*) FROM (${sql}) AS _n`)).getRows())[0]?.[0] ?? 0),
      );
      if (spec.refuseOver && total > spec.refuseOver.rows) {
        throw new Error(spec.refuseOver.message.replace("%d", String(total)));
      }
    }
    const sampled = Boolean(spec.sampleTo && spec.sampleTo > 0 && total > spec.sampleTo);
    const limit = args.manifest.rowLimit;
    const shaped = sampled
      ? `SELECT * FROM (${sql}) AS _q USING SAMPLE reservoir(${Math.floor(spec.sampleTo!)} ROWS) REPEATABLE (42)`
      : limit && limit > 0
        ? `SELECT * FROM (${sql}) AS _q LIMIT ${Math.floor(limit)}`
        : sql;
    const key = `${stagingPrefix(args.sessionId)}in/${randomUUID()}.parquet`;
    // The rows are the owner's: under their customer key, by a secret scoped
    // to this one file, on this worker's engine, for as long as the copy runs.
    // Not named lake_ck_*, which the engine's sync drops when it is not one
    // of the schemas' (R440). How the secret names the key is the store's
    // (R443): on Cloud Storage only once the store has taken the header on
    // the engine's reads, and otherwise the copy is under its own encryption.
    const kms = await ownerKmsKey(args.userId);
    const part = kms ? await engineKeyPart(kms) : null;
    const secret = part ? `stage_ck_${randomUUID().replace(/-/g, "")}` : null;
    if (secret) {
      const cfg = lakehouseConfig();
      if (!cfg) throw new Error("The lakehouse is not configured on this deployment.");
      await c.run(
        `CREATE SECRET ${secret} (${[
          ...lakehouseS3SecretParts(cfg, await lakeCredentials()),
          part!,
          `SCOPE ${sq(`s3://${bucket}/${key}`)}`,
        ].join(", ")});`,
      );
    }
    const rows = await withTimeout(c, async () => {
      try {
        const res = await c.run(
          `COPY (${shaped}) TO ${sq(url(key))} (FORMAT parquet, COMPRESSION zstd)`,
        );
        return Number((await res.getRows())[0]?.[0] ?? 0);
      } finally {
        if (secret) await c.run(`DROP SECRET IF EXISTS ${secret};`).catch(() => undefined);
      }
    });
    auditEvent({
      userId: args.userId,
      action: "lakehouse.sandbox_read",
      resourceType: "lakehouse",
      resourceName: spec.label,
      detail: {
        via: args.via,
        rows,
        policies_applied: policyTables.length ? policyTables : undefined,
        changes_until: changed?.until,
        // Which key the staged copy was written under, when it was a customer's.
        staged_under_kms_key: kms ?? undefined,
      },
    });
    return {
      rows,
      total: total < 0 ? rows : total,
      sampled,
      ...(changed ?? {}),
      files: [
        {
          get: presignS3({
            target,
            key,
            method: "GET",
            expiresSeconds: URL_TTL_SECONDS,
            which: "app",
          }),
          delete: presignS3({
            target,
            key,
            method: "DELETE",
            expiresSeconds: URL_TTL_SECONDS,
            which: "app",
          }),
        },
      ],
    };
  } catch (e) {
    throw new Error(redactLakehouseSecrets((e as Error).message));
  } finally {
    c.closeSync();
  }
}

/** Where one load's files live. The batch is the sandbox's, so it is checked. */
function batchPrefix(sessionId: string, batch: string): string {
  if (!UUID_RE.test(batch)) throw new Error("Not a staging batch");
  return `${stagingPrefix(sessionId)}out/${batch.toLowerCase()}/`;
}

function stagedKeys(sessionId: string, batch: string, parts: number): string[] {
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_STAGE_PARTS) {
    throw new Error(`A load is 1 to ${MAX_STAGE_PARTS} staged parts`);
  }
  const base = batchPrefix(sessionId, batch);
  return Array.from({ length: parts }, (_, k) => `${base}${k}.parquet`);
}

/**
 * The files of a load the SANDBOX did not name one by one.
 *
 * Spark's executors write a directory of part files whose names and number
 * are the cluster's business, so that load says "the batch" and the app lists
 * it. The prefix is still the app's: the session is the token's and the batch
 * must be a UUID, so a listing cannot reach another run's staging.
 */
async function listedKeys(
  target: S3Target,
  sessionId: string,
  batch: string,
  io?: StagingIo,
): Promise<string[]> {
  const prefix = batchPrefix(sessionId, batch);
  const keys = io?.list
    ? await io.list(prefix)
    : (await s3ListKeys(target, prefix)).map((k) => k.key);
  // Spark writes _SUCCESS and, on some stores, hidden checksum files beside
  // the parts; only the Parquet is data.
  return keys.filter((k) => k.endsWith(".parquet") && !k.slice(prefix.length).startsWith("."));
}

/** A model artifact's key, as this run declared it, from the URI it asked for. */
function artifactKey(bucket: string, uri: string): string {
  const m = /^s3a?:\/\/([^/]+)\/(.+)$/.exec(uri);
  return m && m[1] === bucket ? m[2]! : uri.replace(/^\/+/, "");
}

/**
 * A URL for one model artifact this run declared, and nothing else.
 *
 * Asked for when it is needed rather than handed out with the environment: a
 * training job can run for hours, and a URL minted at the start would have
 * expired by the time there is a model to write.
 */
export async function lakeArtifact(args: {
  manifest: LakeManifest;
  which: "put" | "get";
  uri: string;
  /** The run's owner, whose customer key a model is written under (R442). */
  userId: string;
}): Promise<{ url: string; headers?: Record<string, string> }> {
  const { target, bucket } = await storage();
  const a = args.manifest.artifacts;
  if (!a) throw new Error("This run declared no model artifacts");
  const key = artifactKey(bucket, args.uri);
  const allowed = args.which === "put" ? (a.put ? [a.put] : []) : (a.get ?? []);
  if (!allowed.includes(key)) {
    throw new Error(`This run may not ${args.which} the artifact "${key}"`);
  }
  // A read needs nothing: the store decrypts for whoever signed the URL.
  const kms = args.which === "put" ? await ownerKmsKey(args.userId) : null;
  const headers = kms ? keyHeadersFor(target, kms) : undefined;
  return {
    url: presignS3({
      target,
      key,
      method: args.which === "put" ? "PUT" : "GET",
      expiresSeconds: URL_TTL_SECONDS,
      which: "app",
      amzHeaders: headers,
    }),
    ...(headers ? { headers } : {}),
  };
}

/**
 * Presigned PUTs for one declared target's next load.
 *
 * Under the owner's customer key when the caller says it sends the headers it
 * is given (`sendsHeaders`): the code this app generates does, since R442. A
 * pipeline ejected to code before then does not, and a URL whose signature
 * names headers it never sends would fail every load; its rows are staged
 * under the store's own encryption, as before, until it is ejected again.
 */
export async function lakeStage(args: {
  sessionId: string;
  manifest: LakeManifest;
  id: string;
  parts: number;
  userId: string;
  sendsHeaders?: boolean;
}): Promise<{ batch: string; puts: string[]; headers?: Record<string, string> }> {
  if (!Object.hasOwn(args.manifest.writes, args.id)) {
    throw new Error(`This run declared no lakehouse target "${args.id}"`);
  }
  const { target } = await storage();
  const batch = randomUUID();
  const keys = stagedKeys(args.sessionId, batch, args.parts);
  const kms = args.sendsHeaders ? await ownerKmsKey(args.userId) : null;
  const headers = kms ? keyHeadersFor(target, kms) : undefined;
  return {
    batch,
    puts: keys.map((key) =>
      presignS3({
        target,
        key,
        method: "PUT",
        expiresSeconds: URL_TTL_SECONDS,
        which: "app",
        amzHeaders: headers,
      }),
    ),
    ...(headers ? { headers } : {}),
  };
}

/**
 * Why `userId` may not write this table now, or null. Asked again at commit
 * time, because a grant can be revoked, or a policy set, while a run is live.
 * The same rules as the SQL editor's writes: an accessible schema, never a
 * mount, never a table under another owner's policy, never a table a Sheets
 * workbook holds.
 */
async function writeRefusal(
  userId: string,
  allowed: SchemaRow[],
  w: LakeWrite,
): Promise<string | null> {
  try {
    assertSchemasAllowed([w.schema], allowed);
  } catch (e) {
    return `Target "${w.label}": ${(e as Error).message}`;
  }
  const row = allowed.find((s) => s.name.toLowerCase() === w.schema.toLowerCase());
  if (row?.lake_source_id || row?.iceberg_catalog_id) {
    return `Target "${w.label}": "${w.schema}" is a read-only mount`;
  }
  if (row && row.user_id !== userId) {
    const policies = await loadPolicies(
      [row.user_id],
      [{ schema: w.schema.toLowerCase(), table: w.table.toLowerCase() }],
    );
    if (policies.size) {
      return `Target "${w.label}": ${w.schema}.${w.table} has a security policy set by its owner, so it is read-only for anyone else — a pipeline cannot write it.`;
    }
  }
  const { sheetOwnedRefusal } = await import("@/utils/sheets/owned.server");
  return sheetOwnedRefusal([{ schema: w.schema, table: w.table }]);
}

/**
 * One load's statements: `create` makes the table when there is none yet, and
 * `load` puts the rows in. Columns the table lacks are added between the two
 * (addedColumns), so the table they are compared with always exists.
 */
export function loadStatements(
  w: LakeWrite,
  src: string,
  rows: number,
  cols: string[] = [],
  now: Date = new Date(),
): { create: string | null; load: string[]; shape?: string } {
  const fq = `${qi(w.schema)}.${qi(w.table)}`;
  if (w.mode === "upsert" && rows && (w.cdc || w.strategy)) {
    return strategyStatements(w, fq, src, cols, now);
  }
  if (w.mode === "replace") {
    return { create: null, load: [`CREATE OR REPLACE TABLE ${fq} AS SELECT * FROM ${src}`] };
  }
  // An empty batch loads nothing and must not shape the table.
  if (!rows) return { create: null, load: [] };
  const create = `CREATE TABLE IF NOT EXISTS ${fq} AS SELECT * FROM ${src} WHERE false`;
  const insert = `INSERT INTO ${fq} BY NAME SELECT * FROM ${src}`;
  if (w.mode === "append") return { create, load: [insert] };
  if (!w.primaryKey.length) throw new Error(`Target "${w.label}": an upsert needs a primary key`);
  const keys = w.primaryKey.map(qi).join(", ");
  // The incoming keys are QUALIFIED. Bare, a key column the rows lack binds
  // to the target's own column instead, the subquery turns correlated, and
  // the DELETE matches every row (found building the gateway: a merge whose
  // frame had lost its key emptied the table). Qualified, it fails to bind.
  const incoming = w.primaryKey.map((k) => `_in.${qi(k)}`).join(", ");
  const matched = w.whenMatched ?? "update";
  const notMatched = w.whenNotMatched ?? "insert";
  const removeMatching = `DELETE FROM ${fq} WHERE (${keys}) IN (SELECT ${incoming} FROM ${src} AS _in)`;
  // Update and insert: as it always ran, so a pipeline loads as it did.
  if (matched === "update" && notMatched === "insert")
    return { create, load: [removeMatching, insert] };
  if (matched === "delete" && notMatched === "nothing") return { create, load: [removeMatching] };
  if (matched === "nothing" && notMatched === "nothing") {
    throw new Error(`Target "${w.label}": a merge that leaves and skips every row changes nothing`);
  }
  // The other pairs are one MERGE each; columns by name, never by position.
  const on = w.primaryKey.map((k) => `_t.${qi(k)} = _in.${qi(k)}`).join(" AND ");
  const whenMatched =
    matched === "update"
      ? " WHEN MATCHED THEN UPDATE BY NAME"
      : matched === "delete"
        ? " WHEN MATCHED THEN DELETE"
        : "";
  const whenNew = notMatched === "insert" ? " WHEN NOT MATCHED THEN INSERT BY NAME" : "";
  return {
    create,
    load: [
      `MERGE INTO ${fq} AS _t USING (SELECT * FROM ${src}) AS _in ON (${on})${whenMatched}${whenNew}`,
    ],
  };
}

/** Columns that carry change events; none of them lands in a table. */
const isCdcColumn = (c: string) => c.toLowerCase().startsWith("_cdc_");

/** Where a run column marking a row deleted reads as deleted: true, 1, yes, y, t, deleted. */
function truthySql(col: string): string {
  return `lower(trim(CAST(${qi(col)} AS VARCHAR))) IN ('1', '1.0', 'true', 't', 'yes', 'y', 'deleted', 'd')`;
}

/**
 * A merge by strategy, or of change events, as statements over the run's own
 * columns. Deletes first (a delete, a flag, or a closed version), then the
 * live rows by the strategy. Plain statements rather than MERGE where one
 * can do: the lakehouse takes one WHEN MATCHED action per MERGE.
 */
function strategyStatements(
  w: LakeWrite,
  fq: string,
  src: string,
  cols: string[],
  now: Date,
): { create: string; load: string[]; shape: string } {
  const lower = cols.map((c) => c.toLowerCase());
  const has = (c: string) => lower.includes(c.toLowerCase());
  const keys = w.primaryKey;
  const flag = w.deletedFlag || "is_deleted";
  const at = w.deletedAt || "";
  const vf = w.validFrom || "valid_from";
  const vt = w.validTo || "valid_to";
  const extra =
    w.strategy === "soft_delete"
      ? [flag, ...(at ? [at] : [])]
      : w.strategy === "scd2"
        ? [vf, vt]
        : [];
  const extraLower = extra.map((c) => c.toLowerCase());
  const data = cols.filter((c) => !isCdcColumn(c) && !extraLower.includes(c.toLowerCase()));
  if (!data.length)
    throw new Error(`Target "${w.label}": the rows to merge have no columns to load`);
  const list = (prefix = "") => data.map((c) => `${prefix}${qi(c)}`).join(", ");
  const keyList = (prefix = "") => keys.map((k) => `${prefix}${qi(k)}`).join(", ");

  let rel = src;
  let deleted: string | null = null;
  if (w.cdc) {
    for (const c of ["_cdc_deleted", "_cdc_seq"]) {
      if (!has(c)) {
        throw new Error(
          `Target "${w.label}": the change events lost their ${c} column on the way here (a SQL or Python step can drop it), so deletes and their order are unknown — nothing was loaded`,
        );
      }
    }
    // The latest event per key, in the order the source read them.
    rel = `(SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY ${keyList()} ORDER BY "_cdc_seq" DESC) AS "_cdc_rn" FROM ${src}) WHERE "_cdc_rn" = 1)`;
    deleted = `coalesce("_cdc_deleted", false)`;
  } else if (w.strategy === "soft_delete" && w.deletedWhen) {
    if (!has(w.deletedWhen)) {
      throw new Error(
        `Target "${w.label}": the rows have no "${w.deletedWhen}" column, which marks a row deleted — nothing was loaded`,
      );
    }
    deleted = `coalesce(${truthySql(w.deletedWhen)}, false)`;
  }
  const live = `(SELECT ${list()} FROM ${rel} WHERE ${deleted ? `NOT ${deleted}` : "true"})`;
  const gone = deleted ? `(SELECT ${keyList()} FROM ${rel} WHERE ${deleted})` : null;
  const ts = `TIMESTAMP '${now.toISOString().replace("T", " ").replace("Z", "")}'`;
  const inKeys = (relation: string) =>
    `(${keyList()}) IN (SELECT ${keyList("_k.")} FROM ${relation} AS _k)`;
  const on = keys.map((k) => `_t.${qi(k)} = _in.${qi(k)}`).join(" AND ");

  const extraSelect =
    w.strategy === "soft_delete"
      ? `, false AS ${qi(flag)}${at ? `, NULL::TIMESTAMP AS ${qi(at)}` : ""}`
      : w.strategy === "scd2"
        ? `, NULL::TIMESTAMP AS ${qi(vf)}, NULL::TIMESTAMP AS ${qi(vt)}`
        : "";
  const create = `CREATE TABLE IF NOT EXISTS ${fq} AS SELECT ${list()}${extraSelect} FROM ${src} WHERE false`;
  const load: string[] = [];
  if (w.strategy === "soft_delete") {
    load.push(`ALTER TABLE ${fq} ADD COLUMN IF NOT EXISTS ${qi(flag)} BOOLEAN`);
    if (at) load.push(`ALTER TABLE ${fq} ADD COLUMN IF NOT EXISTS ${qi(at)} TIMESTAMP`);
  }
  if (w.strategy === "scd2") {
    load.push(`ALTER TABLE ${fq} ADD COLUMN IF NOT EXISTS ${qi(vf)} TIMESTAMP`);
    load.push(`ALTER TABLE ${fq} ADD COLUMN IF NOT EXISTS ${qi(vt)} TIMESTAMP`);
  }

  // The rows that delete.
  if (gone) {
    if (w.strategy === "soft_delete") {
      load.push(
        `UPDATE ${fq} SET ${qi(flag)} = true${at ? `, ${qi(at)} = ${ts}` : ""} WHERE ${inKeys(gone)}`,
      );
    } else if (w.strategy === "scd2") {
      load.push(`UPDATE ${fq} SET ${qi(vt)} = ${ts} WHERE ${qi(vt)} IS NULL AND ${inKeys(gone)}`);
    } else {
      load.push(`DELETE FROM ${fq} WHERE ${inKeys(gone)}`);
    }
  }

  // The live rows, by the strategy.
  const insertAll = `INSERT INTO ${fq} BY NAME SELECT * FROM ${live}`;
  const replaceMatching = `DELETE FROM ${fq} WHERE ${inKeys(live)}`;
  switch (w.strategy) {
    case "newer": {
      const n = qi(w.newerColumn ?? "");
      load.push(
        `DELETE FROM ${fq} WHERE (${keyList()}) IN (SELECT ${keyList("_in.")} FROM ${live} AS _in JOIN ${fq} AS _t ON ${on} WHERE _in.${n} > _t.${n} OR _t.${n} IS NULL)`,
        `INSERT INTO ${fq} BY NAME SELECT _in.* FROM ${live} AS _in WHERE NOT EXISTS (SELECT 1 FROM ${fq} AS _t WHERE ${on})`,
      );
      break;
    }
    case "replace_by": {
      const by = (w.replaceBy ?? []).map(qi).join(", ");
      const byIn = (w.replaceBy ?? []).map((c) => `_k.${qi(c)}`).join(", ");
      load.push(
        `DELETE FROM ${fq} WHERE (${by}) IN (SELECT DISTINCT ${byIn} FROM ${live} AS _k)`,
        insertAll,
      );
      break;
    }
    case "soft_delete":
      load.push(
        replaceMatching,
        `INSERT INTO ${fq} BY NAME SELECT *, false AS ${qi(flag)} FROM ${live}`,
      );
      break;
    case "scd2": {
      const compare = data.filter((c) => !keys.some((k) => k.toLowerCase() === c.toLowerCase()));
      const changed = compare.length
        ? compare.map((c) => `_in.${qi(c)} IS DISTINCT FROM _t.${qi(c)}`).join(" OR ")
        : "false";
      // A changed row closes; then every key without a current version gets one.
      load.push(
        `UPDATE ${fq} SET ${qi(vt)} = ${ts} WHERE ${qi(vt)} IS NULL AND (${keyList()}) IN (SELECT ${keyList("_in.")} FROM ${live} AS _in JOIN ${fq} AS _t ON ${on} AND _t.${qi(vt)} IS NULL WHERE ${changed})`,
        `INSERT INTO ${fq} BY NAME SELECT _in.*, ${ts} AS ${qi(vf)}, NULL::TIMESTAMP AS ${qi(vt)} FROM ${live} AS _in WHERE NOT EXISTS (SELECT 1 FROM ${fq} AS _t WHERE ${on} AND _t.${qi(vt)} IS NULL)`,
      );
      if (w.closeMissing) {
        load.push(
          `UPDATE ${fq} SET ${qi(vt)} = ${ts} WHERE ${qi(vt)} IS NULL AND (${keyList()}) NOT IN (SELECT ${keyList("_k.")} FROM ${live} AS _k)`,
        );
      }
      break;
    }
    default: {
      // Change events with the actions a merge by key takes (update and insert unless chosen).
      const matched = w.whenMatched ?? "update";
      const notMatched = w.whenNotMatched ?? "insert";
      if (matched === "update" && notMatched === "insert") load.push(replaceMatching, insertAll);
      else if (matched === "delete" && notMatched === "nothing") load.push(replaceMatching);
      else if (matched === "nothing" && notMatched === "nothing") {
        throw new Error(
          `Target "${w.label}": a merge that leaves and skips every row changes nothing`,
        );
      } else {
        const whenMatched =
          matched === "update"
            ? " WHEN MATCHED THEN UPDATE BY NAME"
            : matched === "delete"
              ? " WHEN MATCHED THEN DELETE"
              : "";
        const whenNew = notMatched === "insert" ? " WHEN NOT MATCHED THEN INSERT BY NAME" : "";
        load.push(`MERGE INTO ${fq} AS _t USING ${live} AS _in ON (${on})${whenMatched}${whenNew}`);
      }
    }
  }
  return { create, load, shape: `(SELECT ${list()} FROM ${src})` };
}

/** Scalar type names as the engine prints them: words, digits, underscores and spaces only. */
const PLAIN_TYPE_RE = /^[A-Z][A-Z0-9_]*(?: [A-Z][A-Z0-9_]*)*$/;

/**
 * A column type as DDL, rebuilt from the engine's own description of it.
 *
 * The type comes from Parquet the sandbox wrote, so a STRUCT's field names and
 * an ENUM's values are the sandbox's text. The engine's printed form of a
 * nested type is not quoted for DDL, so it is never pasted in: names are
 * quoted here, an ENUM lands as VARCHAR, and anything else must be a plain
 * type name.
 */
export function columnTypeSql(t: DuckDBType): string {
  switch (t.typeId) {
    case DuckDBTypeId.DECIMAL: {
      const d = t as unknown as { width: number; scale: number };
      return `DECIMAL(${Math.trunc(Number(d.width))}, ${Math.trunc(Number(d.scale))})`;
    }
    case DuckDBTypeId.LIST:
      return `${columnTypeSql((t as unknown as { valueType: DuckDBType }).valueType)}[]`;
    case DuckDBTypeId.ARRAY: {
      const a = t as unknown as { valueType: DuckDBType; length: number };
      return `${columnTypeSql(a.valueType)}[${Math.trunc(Number(a.length))}]`;
    }
    case DuckDBTypeId.MAP: {
      const m = t as unknown as { keyType: DuckDBType; valueType: DuckDBType };
      return `MAP(${columnTypeSql(m.keyType)}, ${columnTypeSql(m.valueType)})`;
    }
    case DuckDBTypeId.STRUCT: {
      const s = t as unknown as {
        entryNames: readonly string[];
        entryTypes: readonly DuckDBType[];
      };
      const fields = s.entryNames.map((n, i) => `${qi(n)} ${columnTypeSql(s.entryTypes[i]!)}`);
      return `STRUCT(${fields.join(", ")})`;
    }
    case DuckDBTypeId.UNION: {
      const u = t as unknown as {
        memberTags: readonly string[];
        memberTypes: readonly DuckDBType[];
      };
      const members = u.memberTags.map((n, i) => `${qi(n)} ${columnTypeSql(u.memberTypes[i]!)}`);
      return `UNION(${members.join(", ")})`;
    }
    // An ENUM's values are the sandbox's text; a column of nothing but NULLs
    // has no type yet. Both land as text, which any later batch can fill.
    case DuckDBTypeId.ENUM:
    case DuckDBTypeId.SQLNULL:
      return "VARCHAR";
    default: {
      const name = String(t.toString()).toUpperCase();
      if (!PLAIN_TYPE_RE.test(name))
        throw new Error(`a column type the lakehouse cannot add: ${name}`);
      return name;
    }
  }
}

/**
 * The columns a load brings that its table does not have, as ALTER TABLE
 * statements, in the order the load has them. Names compare as the engine
 * compares them, without case. A stream whose registry schema gained an
 * optional field failed here with `Table "…" does not have a column with name
 * "coupon"`, under the "evolve" policy that promises to load whatever arrives
 * (found in the schema registry's UI test, 2026-12-19).
 */
async function addedColumns(c: DuckDBConnection, w: LakeWrite, src: string): Promise<string[]> {
  const fq = `${qi(w.schema)}.${qi(w.table)}`;
  const have = new Set(
    (await c.run(`SELECT * FROM ${fq} LIMIT 0`)).columnNames().map((n) => n.toLowerCase()),
  );
  const staged = await c.run(`SELECT * FROM ${src} LIMIT 0`);
  const types = staged.columnTypes();
  const out: string[] = [];
  for (const [i, name] of staged.columnNames().entries()) {
    if (have.has(name.toLowerCase())) continue;
    let type: string;
    try {
      type = columnTypeSql(types[i]!);
    } catch (e) {
      throw new Error(
        `Target "${w.label}": the rows bring a new column "${name}", and ${(e as Error).message}; add it to the table first`,
      );
    }
    out.push(`ALTER TABLE ${fq} ADD COLUMN ${qi(name)} ${type}`);
  }
  return out;
}

/** At most this many document columns per load; more is not a frame, it is a mistake. */
const MAX_DOCUMENTS = 256;

/**
 * The rows of one load, with its document columns turned back into what they
 * were (R458).
 *
 * A VARIANT column reaches Python as dicts, and a frame of dicts staged as
 * Parquet becomes a STRUCT, or a MAP of strings when the payloads differ in
 * shape, so a VARIANT read by a pipeline came back as something else. The
 * sandbox now stages the columns it read as VARIANT as JSON text and names
 * them; here each becomes the type its target column already has, or VARIANT
 * for a table this load creates or replaces. JSON parses into a VARIANT's own
 * objects, arrays and scalars (measured on DuckDB 1.5.5; an integer comes back
 * as UINT64). A column the sandbox named but did not stage as text is left as
 * it is, and so is every column of a load that names none, as before.
 */
async function documentSource(
  c: DuckDBConnection,
  p: { w: LakeWrite; src: string; documents?: string[] },
): Promise<string> {
  const named = [...new Set((p.documents ?? []).map((d) => d.toLowerCase()))];
  if (!named.length) return p.src;
  if (named.length > MAX_DOCUMENTS) {
    throw new Error(`Target "${p.w.label}": more than ${MAX_DOCUMENTS} document columns`);
  }
  const staged = new Map(
    (await (await c.run(`DESCRIBE SELECT * FROM ${p.src}`)).getRows()).map((r) => [
      String(r[0]).toLowerCase(),
      { name: String(r[0]), type: String(r[1]) },
    ]),
  );
  const target =
    p.w.mode === "replace"
      ? new Map<string, string>()
      : new Map(
          (
            await (
              await c.run(
                `SELECT column_name, data_type FROM information_schema.columns
                 WHERE table_catalog = current_database()
                   AND lower(table_schema) = lower(${sq(p.w.schema)})
                   AND lower(table_name) = lower(${sq(p.w.table)})`,
              )
            ).getRows()
          ).map((r) => [String(r[0]).toLowerCase(), String(r[1])]),
        );
  const casts: string[] = [];
  for (const d of named) {
    const col = staged.get(d);
    if (!col || !/^(VARCHAR|JSON)$/i.test(col.type)) continue;
    // The type comes from this catalog's own information_schema, written the
    // way DuckDB spells types, never from the request.
    const to = target.get(d) ?? "VARIANT";
    // A missing value stays missing: cast straight, SQL NULL becomes a
    // VARIANT holding null, and `payload IS NULL` stops finding it (the test
    // caught it).
    const name = qi(col.name);
    casts.push(
      `CASE WHEN ${name} IS NULL THEN NULL ELSE CAST(CAST(${name} AS JSON) AS ${to}) END AS ${name}`,
    );
  }
  if (!casts.length) return p.src;
  return `(SELECT * REPLACE (${casts.join(", ")}) FROM ${p.src})`;
}

const CURSOR_TABLE = '"_agentswarms"."etl_cursors"';

/**
 * Load staged batches into their declared targets, and the run's cursors
 * with them, in one transaction. A write conflict is retried on a fresh
 * connection: the staged files are still there, and nothing has committed.
 */
/**
 * One load through the owner's own MERGE statement: the rows go into a
 * staging table in the target's schema, the statement runs with {{target}}
 * and {{source}} filled in, as the owner, through runLakehouseStatement
 * (their schemas, the policies, no mounts), and the staging table goes.
 */
async function customMerge(
  userId: string,
  via: string,
  p: { id: string; w: LakeWrite; keys: string[]; src: string; documents?: string[] },
): Promise<number> {
  const fq = `${qi(p.w.schema)}.${qi(p.w.table)}`;
  const stageName = `_etl_stage_${p.id.toLowerCase().replace(/[^a-z0-9_]/g, "_")}_${randomUUID().slice(0, 8)}`;
  const stage = `${qi(p.w.schema)}.${qi(stageName)}`;
  let rows = 0;
  const c = await lakehouseConnection();
  try {
    await withTimeout(c, async () => {
      const src = await documentSource(c, p);
      rows = Number((await (await c.run(`SELECT count(*) FROM ${src}`)).getRows())[0]?.[0] ?? 0);
      if (!rows) return;
      // The target as any merge has it: made when there is none, given new columns.
      await c.run(`CREATE TABLE IF NOT EXISTS ${fq} AS SELECT * FROM ${src} WHERE false`);
      if (p.w.addColumns) for (const add of await addedColumns(c, p.w, src)) await c.run(add);
      await c.run(`CREATE TABLE ${stage} AS SELECT * FROM ${src}`);
    });
  } finally {
    c.closeSync();
  }
  if (!rows) return 0;
  const { fillMerge } = await import("@/lib/etlMerge");
  const { runLakehouseStatement } = await import("@/utils/lakehouse/core.server");
  try {
    await runLakehouseStatement(userId, fillMerge(p.w.customMerge ?? "", fq, stage), {
      auditVia: via,
      useCache: false,
    });
  } catch (e) {
    throw new Error(
      `Target "${p.w.label}": its MERGE statement: ${redactLakehouseSecrets((e as Error).message)}`,
    );
  } finally {
    const d = await lakehouseConnection();
    try {
      await d.run(`DROP TABLE IF EXISTS ${stage}`);
    } catch (e) {
      console.warn(`[lakehouse] staging table ${stage} was not dropped: ${(e as Error).message}`);
    } finally {
      d.closeSync();
    }
  }
  return rows;
}

export async function lakeCommit(args: {
  userId: string;
  sessionId: string;
  manifest: LakeManifest;
  loads: {
    id: string;
    batch: string;
    parts?: number;
    prefix?: boolean;
    /** Columns staged as JSON text because they were read as VARIANT (R458). */
    documents?: string[];
  }[];
  cursors?: Record<string, string>;
  via: string;
  io?: StagingIo;
}): Promise<{ loads: { id: string; rows: number }[] }> {
  const { target, bucket } = await storage();
  const url = args.io?.url ?? ((key: string) => `s3://${bucket}/${key}`);
  const plan: { id: string; w: LakeWrite; keys: string[]; src: string; documents?: string[] }[] =
    [];
  for (const l of args.loads) {
    const w = Object.hasOwn(args.manifest.writes, l.id) ? args.manifest.writes[l.id] : null;
    if (!w) throw new Error(`This run declared no lakehouse target "${l.id}"`);
    const keys = l.prefix
      ? await listedKeys(target, args.sessionId, l.batch, args.io)
      : stagedKeys(args.sessionId, l.batch, l.parts ?? 0);
    // A cluster that wrote no part files has nothing to load; the empty-batch
    // rule is the same one the staged-parts path follows.
    if (!keys.length) continue;
    plan.push({
      id: l.id,
      w,
      keys,
      src: `read_parquet([${keys.map((k) => sq(url(k))).join(", ")}])`,
      documents: l.documents,
    });
  }
  const cursorEntries = Object.entries(args.cursors ?? {}).filter(([, v]) => v != null);
  if (cursorEntries.length) {
    const c = args.manifest.cursors;
    if (!c) throw new Error("This run commits no cursors");
    for (const [node] of cursorEntries) {
      if (!c.nodes.includes(node)) throw new Error(`This run declared no cursor for "${node}"`);
    }
  }

  // Nothing to load and no position to move: no transaction, no audit event.
  if (!plan.length && !cursorEntries.length) return { loads: [] };

  const allowed = await accessibleSchemas(args.userId);
  for (const p of plan) {
    const why = await writeRefusal(args.userId, allowed, p.w);
    if (why) throw new Error(why);
  }

  // A merge the owner wrote runs first, on its own: through the SQL editor's
  // path, as the owner, so it reads and writes only what they may. It is not
  // in the transaction below; a run that stops after it merges the same rows
  // again next time, which a MERGE written as an upsert takes in its stride.
  const customs = plan.filter((p) => p.w.mode === "upsert" && p.w.customMerge);
  const merged: { id: string; rows: number }[] = [];
  for (const p of customs)
    merged.push({ id: p.id, rows: await customMerge(args.userId, args.via, p) });
  plan.splice(0, plan.length, ...plan.filter((p) => !customs.includes(p)));

  let done: { id: string; rows: number }[] = [];
  for (let attempt = 0; ; attempt++) {
    const c = await lakehouseConnection();
    try {
      done = await withTimeout(c, async () => {
        const counted: { id: string; rows: number }[] = [];
        const sources: string[] = [];
        const columns: string[][] = [];
        for (const p of plan) {
          const src = await documentSource(c, p);
          sources.push(src);
          const r = await (await c.run(`SELECT count(*) FROM ${src}`)).getRows();
          const rows = Number(r[0]?.[0] ?? 0);
          let names: string[] = [];
          if (p.w.mode === "upsert" && rows) {
            names = (await (await c.run(`DESCRIBE SELECT * FROM ${src}`)).getRows()).map((row) =>
              String(row[0]),
            );
            const cols = names.map((n) => n.toLowerCase());
            const needed = p.w.strategy === "replace_by" ? (p.w.replaceBy ?? []) : p.w.primaryKey;
            const missing = needed.filter((k) => !cols.includes(k.toLowerCase()));
            if (missing.length) {
              throw new Error(
                `Target "${p.w.label}": the rows to merge have no ${missing.map((m) => `"${m}"`).join(", ")} column, which ${p.w.strategy === "replace_by" ? "it replaces rows by" : "its primary key needs"} — nothing was loaded`,
              );
            }
          }
          columns.push(names);
          counted.push({ id: p.id, rows });
        }
        await c.run("BEGIN TRANSACTION");
        try {
          for (const [i, p] of plan.entries()) {
            const s = loadStatements(p.w, sources[i]!, counted[i]!.rows, columns[i]);
            if (s.create) {
              await c.run(s.create);
              if (p.w.addColumns) {
                // A strategy's shape: the run's columns without change-event ones.
                for (const add of await addedColumns(c, p.w, s.shape ?? sources[i]!))
                  await c.run(add);
              }
            }
            for (const stmt of s.load) await c.run(stmt);
          }
          if (cursorEntries.length && args.manifest.cursors) {
            await c.run('CREATE SCHEMA IF NOT EXISTS "_agentswarms"');
            await c.run(
              `CREATE TABLE IF NOT EXISTS ${CURSOR_TABLE} (pipeline_id VARCHAR, node_id VARCHAR, cursor VARCHAR, updated_at TIMESTAMP)`,
            );
            const pid = args.manifest.cursors.pipelineId;
            for (const [node, value] of cursorEntries) {
              await c.run(
                `DELETE FROM ${CURSOR_TABLE} WHERE pipeline_id = ${sq(pid)} AND node_id = ${sq(node)}`,
              );
              await c.run(
                `INSERT INTO ${CURSOR_TABLE} VALUES (${sq(pid)}, ${sq(node)}, ${sq(String(value))}, now())`,
              );
            }
          }
          await c.run("COMMIT");
        } catch (e) {
          await c.run("ROLLBACK").catch(() => undefined);
          throw e;
        }
        return counted;
      });
      break;
    } catch (e) {
      const msg = redactLakehouseSecrets((e as Error).message);
      if (isWriteConflict(msg) && attempt < 4) continue;
      throw new Error(msg);
    } finally {
      c.closeSync();
    }
  }
  done = [...merged, ...done];
  plan.push(...customs);

  // The rows are committed; the staged copies have served their purpose. A
  // failed delete leaves rubbish for the sweep, never damage — but it is said
  // out loud, because a cleanup that fails quietly is a bucket that grows by
  // every run and nothing to read about why (R230: it did, and the catch hid
  // the reason).
  for (const p of plan) {
    for (const k of p.keys) {
      try {
        await (args.io?.remove ? args.io.remove(k) : s3DeleteObject(target, k));
      } catch (e) {
        console.warn(
          `[lakehouse] staged file ${k} was loaded but not deleted: ${(e as Error).message}; the session sweep will take it`,
        );
      }
    }
  }
  auditEvent({
    userId: args.userId,
    action: "lakehouse.sandbox_commit",
    resourceType: "lakehouse",
    resourceName: plan.map((p) => `${p.w.schema}.${p.w.table}`).join(", "),
    detail: {
      via: args.via,
      loads: done.map((d) => ({ id: d.id, rows: d.rows })),
      cursors: cursorEntries.length || undefined,
    },
  });
  return { loads: done };
}

/** The cursors that committed with this pipeline's last exactly-once load. */
export async function lakeCursors(manifest: LakeManifest): Promise<Record<string, string>> {
  if (!manifest.cursors) throw new Error("This run commits no cursors");
  const c = await lakehouseConnection();
  try {
    await c.run('CREATE SCHEMA IF NOT EXISTS "_agentswarms"');
    await c.run(
      `CREATE TABLE IF NOT EXISTS ${CURSOR_TABLE} (pipeline_id VARCHAR, node_id VARCHAR, cursor VARCHAR, updated_at TIMESTAMP)`,
    );
    const rows = await (
      await c.run(
        `SELECT node_id, cursor FROM ${CURSOR_TABLE} WHERE pipeline_id = ${sq(manifest.cursors.pipelineId)}`,
      )
    ).getRows();
    const out: Record<string, string> = {};
    for (const [node, cur] of rows) {
      if (node != null && cur != null && manifest.cursors.nodes.includes(String(node))) {
        out[String(node)] = String(cur);
      }
    }
    return out;
  } finally {
    c.closeSync();
  }
}

/** Delete a session's staging, when it ends. */
export async function dropSessionStaging(sessionId: string): Promise<number> {
  const t = await lakeTarget();
  if (!t) return 0;
  return s3DeletePrefix(t.target, stagingPrefix(sessionId));
}

/**
 * Delete staging no live session owns and nothing has touched for an hour:
 * what a crashed sandbox, or a delete that failed, left behind.
 */
export async function sweepSandboxStaging(liveSessionIds: Set<string>): Promise<number> {
  const t = await lakeTarget();
  if (!t) return 0;
  const cutoff = Date.now() - 60 * 60_000;
  let n = 0;
  for (const obj of await s3ListKeys(t.target, STAGING_ROOT)) {
    const sid = obj.key.slice(STAGING_ROOT.length).split("/")[0] ?? "";
    if (liveSessionIds.has(sid.toLowerCase())) continue;
    if (obj.lastModified.getTime() > cutoff) continue;
    await s3DeleteObject(t.target, obj.key);
    n++;
  }
  return n;
}
