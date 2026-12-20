// Data Catalog crawlers.
//
// A crawl turns a source into a set of assets:
//   - warehouse/database sources: information_schema listing via the
//     existing driver layer, plus best-effort row-count estimates from
//     provider statistics (never full COUNT(*) scans);
//   - object storage sources: paginated ListObjectsV2, partition-aware
//     grouping (a folder of same-format files becomes one "dataset"
//     asset), then head-of-file sampling to infer columns for CSV/JSON.
// Column names matching common PII patterns are flagged so the catalog
// can surface classification at a glance. Crawls are bounded (object,
// sample and byte caps) so a huge bucket cannot wedge the server.
import { describeFetchFailure } from "@/lib/fetchFailure";
import { parseAssetMetadata, type AssetMetadata } from "@/lib/catalogAssetMetadata";
import { keepableColumn } from "@/lib/catalogColumnValues";
import { diffColumns } from "@/lib/catalogSchemaDiff";
import { createHash } from "node:crypto";
import zlib from "node:zlib";

import type { Database, Json } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { auditEvent } from "@/utils/audit.server";
import { openEnvelope } from "@/utils/providers/crypto.server";
import { isBlockedAlways, safeFetch, SsrfRefusedError } from "@/utils/ssrfGuard.server";
import {
  containsSecretRef,
  resolveCredentialConfig,
  resolveSecretRefs,
  resolveSecretRefsInObject,
} from "@/utils/secrets.server";
import { executeWarehouseQuery, listWarehouseTables } from "@/utils/warehouse/drivers.server";
import type { WarehouseConfig } from "@/utils/warehouse/types";
import {
  computeColumnStats,
  fileFormat,
  inferColumns,
  listObjectsCapped,
  objectExt,
  objectStoreCredentialFields,
  objectStoreHosts,
  sampleObject,
  type InferredColumn,
  type ObjectStoreConfig,
  type StoredObject,
} from "./objectStore.server";
import {
  countObjectRows,
  countParquetRows,
  describeObject,
  duckReadableFormat,
  sampleTextColumns,
} from "./objectStoreRead.server";
import { crawlHiveMetastore } from "./hive/crawl.server";
import { crawlGlue, glueHosts, type GlueConfig } from "./hive/glue.server";
import type { HiveMetastoreConfig } from "./hive/metastore.server";
import { owningRoot, splitPartitionDir, tableFormatRoots, type TableFormat } from "./lakeLayout";
import { readTableFormat } from "./tableFormats.server";
import { CATALOG_MAX_BODY_BYTES } from "@/utils/http/bodyCap";

/**
 * DuckDB's type names, reduced to the catalog's vocabulary.
 *
 * The catalog stores "number" / "string" / "date" / "boolean" because that is
 * what the CSV inference produces and what every consumer downstream expects.
 * A DESCRIBE gives real SQL types instead, and passing DECIMAL(18,2) straight
 * through would put a type in the catalog that no other code path can produce.
 */
export function duckTypeToCatalogType(t: string): string {
  const u = t.toUpperCase();
  // CONTAINERS FIRST, and this order is not cosmetic. A Parquet file with a
  // nested column reports `STRUCT(a INTEGER)`, which contains "INT" — matching
  // the numeric branch below and cataloging a struct as a number. Caught by a
  // test that fed the mapper the type names it will actually meet.
  // INTERVAL is here for the same reason.
  if (/^(STRUCT|LIST|MAP|ARRAY|UNION)|\[\]|INTERVAL/.test(u)) return "string";
  if (/BOOL/.test(u)) return "boolean";
  if (/INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL/.test(u)) return "number";
  if (/DATE|TIME/.test(u)) return "date";
  return "string";
}

/**
 * Objects one crawl lists. Hive-partitioned lakes run to many files per table,
 * so this is a memory bound and not a sampling choice. A listing that stops
 * here says so, and removes nothing (see runCrawl).
 */
function maxObjects(): number {
  const n = Number.parseInt(process.env.CATALOG_MAX_OBJECTS ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 50_000;
}
const MAX_SAMPLES = 20;

/**
 * Parquet files whose footers a crawl will read for an exact count. Each is a
 * ranged read, so past this a table's count is scaled from its largest file
 * and marked as an estimate.
 */
const MAX_PARQUET_FOOTERS = 500;
const SAMPLE_BYTES = 128 * 1024;
/** Warehouse tables profiled per crawl (one LIMIT-200 preview query each). */
const PROFILE_TABLE_CAP = 15;
const PROFILE_ROWS = 200;

export type CatalogColumn = {
  name: string;
  type: string;
  sample?: string;
  pii?: boolean;
  /** What personal data it looks like it holds (R521), when `pii`. */
  pii_kind?: string;
  /** How that is known: from sampled values where the crawl profiled the table, else its name. */
  pii_evidence?: string;
  /** The verdict was read from its values, so a crawl that reads none keeps it (R555). */
  pii_from_values?: boolean;
  /**
   * With `pii_from_values`, the rules the values were judged under
   * (PERSONAL_DATA_RULES); unset means 1, from before R559.
   */
  pii_rules?: number;
  /** Curation/AI documentation — preserved across re-crawls. */
  description?: string;
  /** Owner-written tags, merged forward from the previous crawl. */
  tags?: string[];
  /** Source-of-truth comment ingested from the external catalog (e.g. Unity
   *  Catalog column comment). Crawler-owned; refreshed each crawl. */
  comment?: string;
  /** Sample-based profile stats. */
  null_pct?: number;
  distinct_count?: number;
  min?: number;
  max?: number;
  /** A partition key: a directory in the path, not a value in the files. */
  partition?: boolean;
};

/** Fingerprint of the column set, for schema-drift detection. */
export function schemaHash(columns: { name: string; type: string }[]): string {
  const canon = [...columns]
    .map((c) => `${c.name}:${c.type}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(canon).digest("hex").slice(0, 32);
}

export type CrawledAsset = {
  asset_type: "table" | "view" | "file" | "dataset";
  schema_name: string | null;
  name: string;
  fqn: string;
  columns: CatalogColumn[];
  row_count: number | null;
  size_bytes: number | null;
  format: string | null;
  file_count: number | null;
  pii: boolean;
  /** External-catalog table comment (e.g. Unity Catalog). Seeds description on
   *  first discovery only — never overwrites user/AI curation on re-crawl. */
  description?: string | null;
  /** External-catalog tags (e.g. Unity Catalog table tags). Seeds tags on
   *  first discovery only. */
  tags?: string[];
  /** Where it lives and how it is laid out. Crawler-owned: replaced every crawl. */
  metadata?: AssetMetadata;
};

export type CrawlChanges = {
  added: string[];
  removed: string[];
  changed: string[];
};

export type CrawlStats = {
  assets: number;
  columns: number;
  sampled: number;
  duration_ms: number;
  changes: CrawlChanges;
  /**
   * Namespaces and tables the crawl could not read (R369). What was catalogued
   * from them is kept as it was, not taken for removed.
   */
  unread?: number;
  /** A caveat on this crawl, in a sentence for whoever reads the result. */
  note?: string;
};

// ── PII classification ───────────────────────────────────────────────────

// The heuristic itself lives in lib/piiHeuristic so the catalog UI and this
// crawler cannot drift apart; this file used to carry its own copy. Since
// R521 a table the crawl profiles is classified again from its sampled
// values (lib/sensitiveData), which overrule the name where they can. Since
// R555 lake files are too: a CSV or JSON file from the sample the crawl
// already reads, a Parquet file from the first rows of its text columns.
import { classifyColumn, nameFindingWithoutValues, PERSONAL_DATA_RULES } from "@/lib/sensitiveData";

/**
 * A catalog name as SQL text and as a quoted name, escaped. Table and schema
 * names are held to [a-z0-9_] where they are created, but these statements
 * run on the lakehouse's own connection, which reads every schema: they do
 * not lean on every place a name can come from having kept that rule.
 */
const sqlText = (v: string) => `'${v.replace(/'/g, "''")}'`;
const sqlName = (v: string) => `"${v.replace(/"/g, '""')}"`;

/**
 * A column with its personal-data finding set, or cleared when there is none.
 * With values, the verdict is marked as read from them (`pii_from_values`),
 * found or not, under which rules; with none, it is the name's.
 */
function withFinding<C extends CatalogColumn>(c: C, values: readonly unknown[]): C {
  const f = classifyColumn(c.name, values);
  const {
    pii: _p,
    pii_kind: _k,
    pii_evidence: _e,
    pii_from_values: _v,
    pii_rules: _r,
    ...rest
  } = c as C & { values?: unknown };
  const read = values.length > 0 ? { pii_from_values: true, pii_rules: PERSONAL_DATA_RULES } : {};
  return f
    ? ({ ...rest, pii: true, pii_kind: f.kind, pii_evidence: f.evidence, ...read } as C)
    : ({ ...rest, ...read } as C);
}

/** Its values were judged under rules older than the current ones (R559). */
export function judgedUnderOlderRules(c: Pick<CatalogColumn, "pii_from_values" | "pii_rules">) {
  return !!c.pii_from_values && (c.pii_rules ?? 1) < PERSONAL_DATA_RULES;
}

/**
 * A verdict read from values, kept with no values to read again. Under older
 * rules, what the name now says is added where those values could not have
 * said otherwise (see nameFindingWithoutValues); nothing is taken away, and
 * the column still says which rules its values were read under, so they are
 * read again when they can be.
 */
function keptVerdict(c: CatalogColumn): CatalogColumn {
  if (c.pii || !judgedUnderOlderRules(c)) return { ...c };
  const flags = c.type === "boolean" || /^(true|false)$/i.test(c.sample ?? "");
  const f = nameFindingWithoutValues(c.name, flags);
  return f ? { ...c, pii: true, pii_kind: f.kind, pii_evidence: f.evidence } : { ...c };
}

/**
 * Each column's finding, from the values sampled with it when there are any.
 * A column with none whose verdict was read from values before (a file the
 * crawl did not read again because it has not changed) keeps it: judging it
 * by its name again would undo what its values showed, a `contact` column of
 * addresses unflagged or an `email_campaign_id` of numbers flagged, every
 * other crawl. The values passed in for this are never stored.
 *
 * With no values at all, this is the catalog's stored columns judged again by
 * the current rules, as far as they can be without reading the data (R559).
 */
export function classify(
  columns: ReadonlyArray<
    { name: string; type: string; sample?: string; values?: unknown[] } & Partial<CatalogColumn>
  >,
): {
  columns: CatalogColumn[];
  pii: boolean;
} {
  const out = columns.map((col) => {
    const { values, ...c } = col;
    if (values?.length) return withFinding<CatalogColumn>(c, values);
    if (c.pii_from_values) return keptVerdict(c as CatalogColumn);
    return withFinding<CatalogColumn>(c, []);
  });
  return { columns: out, pii: out.some((c) => c.pii) };
}

/**
 * Catalog columns for a result set the caller has just read (a sheet published
 * to the lakehouse): each judged from its values, with the first non-null one
 * as its sample unless the column holds personal data (R556).
 */
export function columnsFromRows(
  columns: ReadonlyArray<{ name: string; type: string }>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): CatalogColumn[] {
  return classify(
    columns.map((c, i) => {
      const values = rows.map((r) => r[i]);
      const sample = values.find((v) => v !== null && v !== undefined);
      return {
        name: c.name,
        type: c.type,
        ...(sample !== undefined ? { sample: String(sample).slice(0, 80) } : {}),
        values,
      };
    }),
  ).columns.map(keepableColumn);
}

// ── Warehouse crawling ───────────────────────────────────────────────────

/** Best-effort row estimates from provider stats — one query, never COUNT(*). */
async function rowEstimates(config: WarehouseConfig): Promise<Map<string, number>> {
  if (config.provider === "lakehouse") {
    // Counts through the same governed engine the queries use — the schema
    // list is already access-filtered by the connection owner's grants.
    if (!config.user_id) return new Map();
    const { accessibleSchemas, lakehouseConnection } =
      await import("@/utils/lakehouse/core.server");
    const allowed = await accessibleSchemas(config.user_id);
    if (!allowed.length) return new Map();
    const c = await lakehouseConnection();
    try {
      const names = allowed.map((sch) => sqlText(sch.name)).join(", ");
      const tables = await (
        await c.run(
          `SELECT table_schema, table_name FROM information_schema.tables
           WHERE table_catalog = 'lake' AND table_schema IN (${names}) LIMIT 100`,
        )
      ).getRows();
      if (!tables.length) return new Map();
      const union = tables
        .map(
          (r) =>
            `SELECT ${sqlText(String(r[0]))} AS s, ${sqlText(String(r[1]))} AS t, count(*)::BIGINT AS rc FROM ${sqlName(String(r[0]))}.${sqlName(String(r[1]))}`,
        )
        .join(" UNION ALL ");
      const counts = await (await c.run(union)).getRows();
      return new Map(
        counts.map((r) => [`${String(r[0])}.${String(r[1])}`.toLowerCase(), Number(r[2])]),
      );
    } catch {
      return new Map();
    } finally {
      c.closeSync();
    }
  }
  const sqlByProvider: Partial<Record<WarehouseConfig["provider"], string>> = {
    postgres: `SELECT n.nspname AS s, c.relname AS t, GREATEST(c.reltuples, 0)::bigint AS rc
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r','p','m') AND n.nspname NOT IN ('pg_catalog','information_schema')`,
    mysql: `SELECT table_schema AS s, table_name AS t, table_rows AS rc
      FROM information_schema.tables WHERE table_schema = DATABASE()`,
    snowflake: `SELECT table_schema AS s, table_name AS t, row_count AS rc
      FROM information_schema.tables WHERE table_type = 'BASE TABLE'`,
    redshift: `SELECT "schema" AS s, "table" AS t, tbl_rows AS rc FROM svv_table_info`,
    azure_synapse: `SELECT s.name AS s, t.name AS t, SUM(p.rows) AS rc
      FROM sys.tables t
      JOIN sys.schemas s ON s.schema_id = t.schema_id
      JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
      GROUP BY s.name, t.name`,
  };
  const sql = sqlByProvider[config.provider];
  const map = new Map<string, number>();
  if (!sql) return map;
  try {
    const res = await executeWarehouseQuery(config, sql, 5000);
    for (const r of res.rows) {
      const n = Number(r.rc ?? r.RC);
      if (Number.isFinite(n)) {
        map.set(`${String(r.s ?? r.S)}.${String(r.t ?? r.T)}`.toLowerCase(), Math.round(n));
      }
    }
  } catch {
    // Statistics are optional — schema listing alone is still a valid crawl.
  }
  return map;
}

/** Provider-correct `SELECT * … LIMIT n` for the sample-based profiler. */
function previewSql(provider: WarehouseConfig["provider"], schema: string, table: string): string {
  switch (provider) {
    case "mysql":
      return `SELECT * FROM \`${schema}\`.\`${table}\` LIMIT ${PROFILE_ROWS}`;
    case "bigquery":
      return `SELECT * FROM \`${schema}.${table}\` LIMIT ${PROFILE_ROWS}`;
    case "databricks":
      return `SELECT * FROM \`${schema}\`.\`${table}\` LIMIT ${PROFILE_ROWS}`;
    case "azure_synapse":
      return `SELECT TOP ${PROFILE_ROWS} * FROM [${schema}].[${table}]`;
    default: // postgres, redshift, snowflake
      return `SELECT * FROM "${schema}"."${table}" LIMIT ${PROFILE_ROWS}`;
  }
}

type UcMetadata = {
  tableComment: Map<string, string>; // "schema.table" → comment
  columnComment: Map<string, string>; // "schema.table.column" → comment
  tableTags: Map<string, string[]>; // "schema.table" → ["name:value", …]
};

/**
 * Ingest external-catalog metadata (table/column comments + table tags) from a
 * Databricks Unity Catalog connection's information_schema. Each query is
 * best-effort: a missing view or denied permission yields no enrichment, never
 * a failed crawl.
 *
 * NOTE: unverified against a live Unity Catalog workspace — the SQL targets the
 * documented UC information_schema surface and degrades gracefully if it differs.
 */
async function fetchUnityCatalogMetadata(config: WarehouseConfig): Promise<UcMetadata> {
  const meta: UcMetadata = {
    tableComment: new Map(),
    columnComment: new Map(),
    tableTags: new Map(),
  };
  const g = (row: Record<string, unknown>, k: string) => row[k] ?? row[k.toUpperCase()];
  const key = (s: unknown, t: unknown) =>
    `${String(s ?? "").toLowerCase()}.${String(t ?? "").toLowerCase()}`;

  try {
    const r = await executeWarehouseQuery(
      config,
      `SELECT table_schema, table_name, comment FROM information_schema.tables WHERE comment IS NOT NULL`,
      5000,
    );
    for (const row of r.rows) {
      const c = String(g(row, "comment") ?? "").trim();
      if (c) meta.tableComment.set(key(g(row, "table_schema"), g(row, "table_name")), c);
    }
  } catch {
    /* no table comments available */
  }
  try {
    const r = await executeWarehouseQuery(
      config,
      `SELECT table_schema, table_name, column_name, comment FROM information_schema.columns WHERE comment IS NOT NULL`,
      50000,
    );
    for (const row of r.rows) {
      const c = String(g(row, "comment") ?? "").trim();
      if (c) {
        meta.columnComment.set(
          `${key(g(row, "table_schema"), g(row, "table_name"))}.${String(g(row, "column_name") ?? "").toLowerCase()}`,
          c,
        );
      }
    }
  } catch {
    /* no column comments available */
  }
  try {
    const r = await executeWarehouseQuery(
      config,
      `SELECT schema_name, table_name, tag_name, tag_value FROM information_schema.table_tags`,
      50000,
    );
    for (const row of r.rows) {
      const name = String(g(row, "tag_name") ?? "").trim();
      if (!name) continue;
      const val = String(g(row, "tag_value") ?? "").trim();
      const tag = val ? `${name}:${val}` : name;
      const k = key(g(row, "schema_name"), g(row, "table_name"));
      const arr = meta.tableTags.get(k) ?? [];
      if (!arr.includes(tag)) arr.push(tag);
      meta.tableTags.set(k, arr);
    }
  } catch {
    /* no tags available */
  }
  return meta;
}

export async function crawlWarehouse(
  config: WarehouseConfig,
): Promise<{ assets: CrawledAsset[]; sampled: number }> {
  const [tables, estimates] = await Promise.all([
    listWarehouseTables(config),
    rowEstimates(config),
  ]);
  const assets: CrawledAsset[] = tables.map((t) => {
    const { columns, pii } = classify(t.columns.map((c) => ({ name: c.name, type: c.type })));
    return {
      asset_type: "table" as const,
      schema_name: t.schema || null,
      name: t.name,
      fqn: t.schema ? `${t.schema}.${t.name}` : t.name,
      columns,
      row_count: estimates.get(`${t.schema}.${t.name}`.toLowerCase()) ?? null,
      size_bytes: null,
      format: null,
      file_count: null,
      pii,
    };
  });

  // Unity Catalog enrichment (Databricks): fold table/column comments + table
  // tags onto the crawled assets. Comments/tags seed catalog metadata but never
  // overwrite user curation (see persistAssets).
  if (config.provider === "databricks") {
    try {
      const uc = await fetchUnityCatalogMetadata(config);
      for (const a of assets) {
        const k = `${a.schema_name ?? ""}.${a.name}`.toLowerCase();
        const tc = uc.tableComment.get(k);
        if (tc) a.description = tc;
        const tags = uc.tableTags.get(k);
        if (tags && tags.length) a.tags = tags;
        for (const col of a.columns) {
          const cc = uc.columnComment.get(`${k}.${col.name.toLowerCase()}`);
          if (cc) col.comment = cc;
        }
      }
    } catch {
      /* enrichment is optional — a plain crawl is still valid */
    }
  }

  // Sample-based column profiling: one cheap preview query per table,
  // biggest tables first, bounded so a large warehouse can't stall a crawl.
  let sampled = 0;
  const ranked = [...assets].sort((a, b) => (b.row_count ?? 0) - (a.row_count ?? 0));
  for (const asset of ranked.slice(0, PROFILE_TABLE_CAP)) {
    try {
      const res = await executeWarehouseQuery(
        config,
        previewSql(config.provider, asset.schema_name ?? "", asset.name),
        PROFILE_ROWS,
      );
      if (res.rows.length === 0) continue;
      const byLower = new Map(Object.keys(res.rows[0]).map((k) => [k.toLowerCase(), k]));
      asset.columns = asset.columns.map((c) => {
        const key = byLower.get(c.name.toLowerCase());
        if (!key) return c;
        const stats = computeColumnStats(res.rows, key);
        // The values just read decide what the column holds (R521).
        const col = withFinding(
          c,
          res.rows.map((r) => r[key]),
        );
        col.sample = stats.sample;
        col.null_pct = stats.null_pct;
        col.distinct_count = stats.distinct_count;
        if (stats.min !== undefined) col.min = stats.min;
        if (stats.max !== undefined) col.max = stats.max;
        return col;
      });
      asset.pii = asset.columns.some((c) => c.pii);
      sampled++;
    } catch {
      // Profiling is best-effort — schema metadata alone is a valid crawl.
    }
  }
  return { assets, sampled };
}

// ── Object storage crawling ──────────────────────────────────────────────

type ObjectGroup = {
  /** The folder, or for a partitioned or table-format group, the table's root. */
  dir: string;
  format: string | null;
  objects: StoredObject[];
  /** Hive partition keys under `dir`, in path order. */
  partitionKeys?: string[];
  /** The distinct partition folders seen, to count them. */
  partitions?: Set<string>;
  /** Set when `dir` is a Delta, Iceberg or Hudi table. */
  tableFormat?: TableFormat;
  /** A table format's own files: its log, its manifests. */
  metadataObjects?: StoredObject[];
};

/**
 * Partition-aware grouping: files sharing a directory AND format collapse
 * into one "dataset" asset (the Glue-crawler convention for partitioned
 * data lakes); lone files become individual assets.
 */
/**
 * Metadata paths by data-lake convention: any segment starting with "_" or "."
 * is tool bookkeeping, not data — the same rule Spark, Hive and Athena apply.
 * Concretely this hides dlt's _dlt_loads/_dlt_version/_dlt_pipeline_state
 * folders and pipeline watermarks under _state/, which an ETL destination
 * crawl would otherwise present as datasets beside the real tables.
 */
export function isMetadataPath(key: string): boolean {
  const segs = key.split("/");
  if (segs.some((seg) => seg.startsWith("_") || seg.startsWith("."))) return true;
  // Iceberg table layout: <table>/metadata/*.metadata.json + manifest avros
  // beside <table>/data/*.parquet. Delta hides itself (_delta_log), Iceberg
  // does not — scope the rule to json/avro under a metadata/ segment so a
  // real dataset named "metadata" full of csvs still catalogs.
  const inMetadataDir = segs.slice(0, -1).includes("metadata");
  return inMetadataDir && /\.(json|avro|txt)$/i.test(key);
}

export function groupObjects(objects: StoredObject[]): ObjectGroup[] {
  const groups = new Map<string, ObjectGroup>();
  // Read before anything is discarded: a table format's markers are exactly
  // the paths isMetadataPath calls bookkeeping.
  const tables = tableFormatRoots(objects.map((o) => o.key));
  for (const o of objects) {
    const root = owningRoot(o.key, tables);
    if (root !== undefined) {
      const tableFormat = tables.get(root)!;
      const gk = `\u0001${root}`;
      const g: ObjectGroup = groups.get(gk) ?? {
        dir: root,
        format: tableFormat,
        objects: [],
        tableFormat,
        metadataObjects: [],
      };
      if (isMetadataPath(o.key)) g.metadataObjects!.push(o);
      else g.objects.push(o);
      groups.set(gk, g);
      continue;
    }
    if (isMetadataPath(o.key)) continue;
    const slash = o.key.lastIndexOf("/");
    const dir = slash === -1 ? "" : o.key.slice(0, slash);
    const format = fileFormat(o.key);
    const { root: tableDir, keys } = splitPartitionDir(dir);
    // Keyed by the root and the format alone. Two depths of partitioning under
    // one root (dt=1/ and dt=2/hour=3/) are one table, and two groups here
    // would write the same fqn twice.
    const gk = `${tableDir}\u0000${format ?? "other"}`;
    const g = groups.get(gk) ?? { dir: tableDir, format, objects: [] };
    if (keys.length > (g.partitionKeys?.length ?? 0)) g.partitionKeys = keys;
    if (keys.length > 0) (g.partitions ??= new Set()).add(dir);
    g.objects.push(o);
    groups.set(gk, g);
  }
  return [...groups.values()];
}

/**
 * A folder of same-format files is a dataset even when the folder holds a
 * single file: table-per-folder layouts (dlt, Hive, Iceberg data dirs) write
 * exactly one file per load, and the folder name IS the table name. Only a
 * bare file at the bucket root stays a plain file asset.
 */
export function isDatasetGroup(g: ObjectGroup): boolean {
  if (g.tableFormat) return true;
  return g.format !== null && (g.objects.length > 1 || g.dir !== "" || isPartitioned(g));
}

const isPartitioned = (g: ObjectGroup) => (g.partitionKeys?.length ?? 0) > 0;

/**
 * The extension a dataset's glob must carry.
 *
 * `g.format` is the LOGICAL format, and for compressed text that is not the
 * extension: a folder of `*.jsonl.gz` files has format "ndjson", and
 * `*.ndjson` matches none of them. One writer per folder is the normal shape,
 * so a single shared extension is the answer; when a folder somehow mixes
 * spellings, fall back to the format rather than picking one and silently
 * excluding the rest.
 */
function groupExt(g: ObjectGroup): string | null {
  const exts = new Set(g.objects.map((o) => objectExt(o.key)).filter(Boolean));
  return exts.size === 1 ? [...exts][0] : g.format;
}

/**
 * The fqn a crawled group is stored under — a glob for a dataset, the key
 * itself for a lone file.
 *
 * This string is the join key for the whole catalog: the Workbench reads the
 * bucket through it, an ETL catalog-asset source resolves to it, and
 * `catalog_lineage.downstream_fqn` (written from what a RUN reports) is
 * matched against it. It has to name files that exist — `finance/x/*.ndjson`
 * over a folder holding `<load>.jsonl.gz` is a catalog entry nothing can open.
 */
export function datasetFqn(g: ObjectGroup): string {
  // The table's folder, with no glob: there is no set of files to name, since
  // which files are live is the table's own log's business. Nothing that
  // reads a glob can pick this up and answer with superseded rows.
  if (g.tableFormat) return `${g.dir || "."}/`;
  if (!isDatasetGroup(g)) return g.objects[0].key;
  return `${g.dir || "."}/${isPartitioned(g) ? "**/" : ""}*.${groupExt(g)}`;
}

/**
 * Rows in a text dataset, from a head-of-file sample.
 *
 * Two things this has to get right, one of which it used to get wrong.
 *
 * COMPRESSED TEXT. The sample arrives as raw bytes, and for a `.gz` object
 * those bytes are gzip, not text. Counting newlines in them counts whatever
 * 0x0A happens to fall out of the compressed stream — a plausible-looking,
 * entirely invented number. A 52-row exception report written by dlt (2.2 KB
 * gzipped) was cataloged as 10 rows that way. Decompress first, and measure
 * density against the COMPRESSED bytes the sample consumed, because the
 * object's size is compressed too.
 *
 * A FULLY SAMPLED FILE IS NOT AN ESTIMATE. When the sample covers the whole
 * object — the usual case for anything dlt writes — the line count IS the row
 * count, and rounding it through a bytes-per-line ratio can only make it worse.
 */
export function estimateRows(
  sample: Buffer,
  totalBytes: number,
  format: string | null,
  key: string,
): number | null {
  if (format !== "csv" && format !== "ndjson") return null;
  let text: string;
  if (key.toLowerCase().endsWith(".gz")) {
    try {
      // Z_SYNC_FLUSH: a ranged GET hands back a truncated gzip stream, and the
      // prefix that decompressed cleanly is exactly what we want to measure.
      text = zlib.gunzipSync(sample, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString("utf8");
    } catch {
      return null;
    }
  } else {
    text = sample.toString("utf8");
  }
  let lines = text.split("\n").filter((l) => l.trim() !== "").length;
  if (lines === 0) return null;
  const header = format === "csv" ? 1 : 0;
  // The sample covered the whole object: this is a count, not an estimate.
  if (sample.length >= totalBytes) return Math.max(lines - header, 0);
  // A partial sample's last line is usually cut in half — it is a line in the
  // file, but not one this sample measured.
  lines = Math.max(lines - 1, 1);
  const rows = Math.round((lines / Math.max(sample.length, 1)) * totalBytes);
  return Math.max(rows - header, 0);
}

/** Prior crawl state for incremental sampling: fqn → reusable metadata. */
export type PriorAssets = Map<
  string,
  {
    columns: CatalogColumn[];
    row_count: number | null;
    row_count_estimated?: boolean;
    pii_values_read?: boolean;
  }
>;

export async function crawlObjectStorage(
  cfg: ObjectStoreConfig,
  prior?: PriorAssets,
  /** Objects unchanged since this ISO timestamp reuse prior schema without re-sampling. */
  since?: string | null,
): Promise<{ assets: CrawledAsset[]; sampled: number; capped: boolean }> {
  const { objects, capped } = await listObjectsCapped(cfg, maxObjects());
  const groups = groupObjects(objects);
  // Sample the biggest groups/files first — they carry the real datasets.
  const ranked = [...groups].sort(
    (a, b) => b.objects.reduce((s, o) => s + o.size, 0) - a.objects.reduce((s, o) => s + o.size, 0),
  );
  const sampleBudget = new Set(ranked.slice(0, MAX_SAMPLES).map((g) => g));

  const unchangedSince = (g: ObjectGroup) =>
    Boolean(since) && g.objects.every((o) => o.last_modified !== "" && o.last_modified <= since!);

  let sampled = 0;
  const assets: CrawledAsset[] = [];
  for (const g of groups) {
    const totalSize = g.objects.reduce((s, o) => s + o.size, 0);
    const isDataset = isDatasetGroup(g);
    if (g.tableFormat) {
      const mayRead = sampleBudget.has(g) && sampled < MAX_SAMPLES;
      assets.push(await tableFormatAsset(cfg, g, totalSize, mayRead, prior));
      if (mayRead) sampled++;
      continue;
    }
    // Sample the largest object of the group for schema inference —
    // unless the group is unchanged since the last crawl and we already
    // hold its inferred schema (incremental crawl: no GETs re-issued).
    let inferred: InferredColumn[] = [];
    let rowEstimate: number | null = null;
    let rowsEstimated = false;
    // Whether its values were read for the personal-data check (R555).
    let valuesRead = false;
    // Head-of-file text sampling. Works for anything line-oriented.
    const canSample = g.format === "csv" || g.format === "json" || g.format === "ndjson";
    // Formats DuckDB opens directly from the bucket. Parquet is here and not
    // above because its schema is in the FOOTER: a head-of-file sample cannot
    // see it, which is why inferColumns returns [] for it and every Parquet
    // asset used to be cataloged as a filename with a size and no columns.
    const canDescribe = duckReadableFormat(g.format) !== null;
    const canInfer = canSample || canDescribe;
    const reuse = canInfer && unchangedSince(g) ? prior?.get(datasetFqn(g)) : undefined;
    // A multi-file count from before crawls recorded how they got it was
    // scaled, and looks exact. Replace it once, while the budget allows.
    const recount =
      reuse?.row_count_estimated === undefined &&
      g.objects.length > 1 &&
      sampleBudget.has(g) &&
      sampled < MAX_SAMPLES;
    // A file crawled before its values were read for personal data (R555)
    // holds a verdict from its column names alone, and one whose values were
    // judged under older rules holds their verdict (R559). Read it once more
    // while the budget allows; after that it is reused as before.
    const recheck =
      (canSample || g.format === "parquet") &&
      !!reuse &&
      (!reuse.pii_values_read || reuse.columns.some(judgedUnderOlderRules)) &&
      sampleBudget.has(g) &&
      sampled < MAX_SAMPLES;
    if (reuse && reuse.columns.length > 0 && !recount && !recheck) {
      inferred = reuse.columns;
      rowEstimate = reuse.row_count;
      rowsEstimated = reuse.row_count_estimated ?? g.objects.length > 1;
      valuesRead = reuse.pii_values_read ?? false;
    } else if (canSample && sampleBudget.has(g) && sampled < MAX_SAMPLES) {
      const biggest = [...g.objects].sort((a, b) => b.size - a.size)[0];
      try {
        const buf = await sampleObject(cfg, biggest.key, SAMPLE_BYTES);
        inferred = inferColumns(g.format, buf, biggest.key);
        valuesRead = true;
        const perFile = estimateRows(buf, biggest.size, g.format, biggest.key);
        if (perFile !== null) {
          // Scale the per-byte density across the whole group.
          rowEstimate = Math.round((perFile / Math.max(biggest.size, 1)) * totalSize);
          rowsEstimated = g.objects.length > 1 || biggest.size > buf.length;
        }
        sampled++;
      } catch {
        // Sampling is best-effort; the asset still gets listed.
      }
    } else if (canDescribe && sampleBudget.has(g) && sampled < MAX_SAMPLES) {
      // Metadata only: DESCRIBE reads the Parquet footer and
      // parquet_file_metadata reads the row count from it, so this stays cheap
      // on a multi-gigabyte object. No profile stats (null %, distinct,
      // min/max) — those need a scan, and a crawl is not the place to pay for
      // one. Better an honest schema than a schema plus invented statistics.
      const biggest = [...g.objects].sort((a, b) => b.size - a.size)[0];
      const format = duckReadableFormat(g.format)!;
      try {
        const described = await describeObject(cfg, biggest.key, format);
        // Its text columns' first rows, for the personal-data check only
        // (R555); no profile, which would need a scan.
        const text =
          format === "parquet" ? await sampleTextColumns(cfg, biggest.key, described) : [];
        inferred = described.map((c) => ({
          name: c.name,
          type: duckTypeToCatalogType(c.type),
          ...(text.length && c.name in text[0] ? { values: text.map((r) => r[c.name]) } : {}),
        }));
        // Read, even when it has no text column to read: nothing to look at.
        valuesRead = format === "parquet";
        // A Parquet file's count is in its footer, so a table of them can be
        // counted exactly without reading a row. Scaling the largest file by
        // size is what is left when there are too many footers to read: it
        // said 5,956 of a table of exactly 6,000.
        if (
          format === "parquet" &&
          g.objects.length > 1 &&
          g.objects.length <= MAX_PARQUET_FOOTERS
        ) {
          rowEstimate = await countParquetRows(
            cfg,
            g.objects.map((o) => o.key),
          );
        }
        if (rowEstimate === null) {
          const perFile = await countObjectRows(cfg, biggest.key, format);
          if (perFile !== null) {
            rowsEstimated = g.objects.length > 1;
            rowEstimate = rowsEstimated
              ? Math.round((perFile / Math.max(biggest.size, 1)) * totalSize)
              : perFile;
          }
        }
        sampled++;
      } catch (e) {
        // A bucket the crawler can LIST but not READ is a normal permission
        // shape (s3:ListBucket without s3:GetObject). Log once and keep the
        // asset, rather than failing the whole crawl over one object.
        console.warn(`[catalog] could not describe ${biggest.key}: ${(e as Error).message}`);
      }
    }
    // A file read again only to count or judge it, whose read failed: it has
    // not changed, so what is held of it stands (R559). It used to be listed
    // with no columns, which a recheck after a rules change would have done to
    // every file the bucket refused to hand over that day.
    if (inferred.length === 0 && reuse && reuse.columns.length > 0) {
      inferred = reuse.columns;
      rowEstimate = reuse.row_count;
      rowsEstimated = reuse.row_count_estimated ?? g.objects.length > 1;
      valuesRead = reuse.pii_values_read ?? false;
    }
    const partitionKeys = g.partitionKeys ?? [];
    const { columns, pii } = classify(withPartitionColumns(inferred, partitionKeys));

    if (isDataset) {
      const name = g.dir === "" ? `*.${g.format}` : (g.dir.split("/").pop() ?? g.dir);
      assets.push({
        asset_type: "dataset",
        schema_name: g.dir || null,
        name,
        fqn: datasetFqn(g),
        columns,
        row_count: rowEstimate,
        size_bytes: totalSize,
        format: g.format,
        file_count: g.objects.length,
        pii,
        ...(partitionKeys.length || g.objects.length > 1 || rowsEstimated || valuesRead
          ? {
              metadata: {
                ...(partitionKeys.length
                  ? {
                      location: `${cfg.bucket}/${g.dir}`,
                      partition_keys: partitionKeys,
                      ...partitionBounds(g.partitions),
                    }
                  : {}),
                ...(rowEstimate !== null ? { row_count_estimated: rowsEstimated } : {}),
                ...(valuesRead ? { pii_values_read: true } : {}),
              },
            }
          : {}),
      });
    } else {
      // Non-dataset groups are lone files (or same-dir files of unknown
      // format, which never have inferred columns anyway).
      for (const o of g.objects) {
        const single = g.objects.length === 1;
        assets.push({
          asset_type: "file",
          schema_name: g.dir || null,
          name: o.key.split("/").pop() ?? o.key,
          fqn: o.key,
          columns: single ? columns : [],
          row_count: single ? rowEstimate : null,
          size_bytes: o.size,
          format: g.format,
          file_count: null,
          pii: single ? pii : false,
          ...(single && valuesRead ? { metadata: { pii_values_read: true } } : {}),
        });
      }
    }
  }
  return { assets, sampled, capped };
}

/**
 * Mark the partition columns, adding any the file's own schema does not hold.
 *
 * DuckDB reports them from the path for formats it DESCRIBEs. Text sampling
 * reads a file's contents and never sees them: they are in the path, not the
 * file, and a table missing the column it is partitioned by is wrong.
 */
function withPartitionColumns(
  inferred: InferredColumn[],
  keys: string[],
): (InferredColumn & { partition?: boolean })[] {
  if (keys.length === 0) return inferred;
  const isKey = new Set(keys.map((k) => k.toLowerCase()));
  const data = inferred.filter((c) => !isKey.has(c.name.toLowerCase()));
  const marked = keys.map((k) => ({
    ...(inferred.find((c) => c.name.toLowerCase() === k.toLowerCase()) ?? {
      name: k,
      type: "string",
    }),
    partition: true,
  }));
  return [...data, ...marked];
}

/** How many partitions, and the first and last by path. */
function partitionBounds(partitions: Set<string> | undefined): AssetMetadata {
  if (!partitions?.size) return {};
  const sorted = [...partitions].sort();
  const name = (dir: string) => {
    const { keys } = splitPartitionDir(dir);
    return dir.split("/").slice(-keys.length).join("/");
  };
  return {
    partition_count: sorted.length,
    first_partition: name(sorted[0]),
    last_partition: name(sorted[sorted.length - 1]),
  };
}

/** A Delta, Iceberg or Hudi table in a bucket, from its own metadata. */
async function tableFormatAsset(
  cfg: ObjectStoreConfig,
  g: ObjectGroup,
  totalSize: number,
  mayRead: boolean,
  prior?: PriorAssets,
): Promise<CrawledAsset> {
  const name = g.dir === "" ? cfg.bucket : (g.dir.split("/").pop() ?? g.dir);
  const fqn = datasetFqn(g);
  const format = g.tableFormat!;
  const read = mayRead
    ? await readTableFormat(cfg, format, g.dir, g.metadataObjects ?? []).catch((e: Error) => {
        console.warn(`[catalog] could not read the ${format} table at ${fqn}: ${e.message}`);
        return null;
      })
    : null;
  const held = prior?.get(fqn);
  const formatName = `${format[0].toUpperCase()}${format.slice(1)}`;
  const keys = read?.metadata.partition_keys ?? [];
  const known: { name: string; type: string; comment?: string }[] =
    read?.columns ?? held?.columns ?? [];
  // Iceberg names a transform (`day(ts)`), which is no column of its own.
  const plainKeys = keys.filter((k) => !k.includes("("));
  const { columns, pii } = classify(withPartitionColumns(known, plainKeys));
  for (const c of columns) {
    const comment = known.find((f) => f.name === c.name)?.comment;
    if (comment) c.comment = comment;
  }
  return {
    asset_type: "dataset",
    schema_name: g.dir || null,
    name,
    fqn,
    columns,
    // A Delta or Hudi row count needs the whole log, and summing the Parquet
    // files would count rows the table has deleted. Iceberg records it.
    row_count: read?.row_count ?? null,
    // What the folder holds, older versions included. The note says so.
    size_bytes: read?.size_bytes ?? totalSize,
    format,
    file_count: g.objects.length,
    pii,
    ...(read?.description ? { description: read.description } : {}),
    metadata: {
      location: `${cfg.bucket}/${g.dir}`,
      ...read?.metadata,
      note:
        read?.metadata.note ??
        (read
          ? `Read from this ${formatName} table's own metadata. Size and file count are what the folder holds, which can include older versions.`
          : `Recognised as a ${formatName} table from its folder. Its metadata was not read on this crawl.`),
    },
  };
}

// ── Persistence ──────────────────────────────────────────────────────────

/** What a schema change is recorded as. Not curation: the crawl's own record. */
export function schemaVersionRows(
  userId: string,
  sourceId: string,
  assets: CrawledAsset[],
  existing: ExistingAsset[],
): {
  user_id: string;
  source_id: string;
  fqn: string;
  schema_hash: string;
  changes: Json;
}[] {
  const before = new Map(existing.map((e) => [e.fqn, e]));
  return assets.flatMap((a) => {
    const prev = before.get(a.fqn);
    if (!prev?.schema_hash) return [];
    const hash = schemaHash(a.columns);
    if (hash === prev.schema_hash) return [];
    return [
      {
        user_id: userId,
        source_id: sourceId,
        fqn: a.fqn,
        schema_hash: hash,
        changes: diffColumns(prev.columns, a.columns) as unknown as Json,
      },
    ];
  });
}

export type ExistingAsset = {
  id: string;
  fqn: string;
  columns: CatalogColumn[];
  row_count: number | null;
  schema_hash: string | null;
  description: string | null;
  tags: string[];
  metadata?: unknown;
};

export async function loadExistingAssets(sourceId: string): Promise<ExistingAsset[]> {
  const { data, error } = await supabaseAdmin
    .from("catalog_assets")
    .select("id, fqn, columns, row_count, schema_hash, description, tags, metadata")
    .eq("source_id", sourceId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    ...r,
    columns: (Array.isArray(r.columns) ? r.columns : []) as CatalogColumn[],
    description: r.description ?? null,
    tags: Array.isArray(r.tags) ? r.tags : [],
  }));
}

/**
 * Upsert crawled assets and remove ones that disappeared from the source,
 * returning what changed (for drift notifications). Curation — description,
 * tags, owner, status — is NOT in the upsert payload, and per-column
 * descriptions (AI- or user-written) are merged forward, so documentation
 * survives re-crawls.
 */
export async function persistAssets(
  userId: string,
  sourceId: string,
  assets: CrawledAsset[],
  existing: ExistingAsset[],
  /** Assets the crawl could not read: kept as they are, never removed (R369). */
  keep: ReadonlySet<string> = new Set(),
): Promise<CrawlChanges> {
  const now = new Date().toISOString();
  const existingByFqn = new Map(existing.map((e) => [e.fqn, e]));

  const changes: CrawlChanges = { added: [], removed: [], changed: [] };
  const rows = assets.map((a) => {
    const prev = existingByFqn.get(a.fqn);
    // Carry column documentation forward onto the fresh crawl result.
    if (prev) {
      const prevDesc = new Map(
        prev.columns.filter((c) => c.description).map((c) => [c.name, c.description!]),
      );
      // Column tags are curation too: a `pii` tag that a tag policy keys on
      // must not vanish because the source was crawled again.
      const prevTags = new Map(
        (prev.columns as { name: string; tags?: string[] }[])
          .filter((c) => c.tags?.length)
          .map((c) => [c.name, c.tags!]),
      );
      for (const col of a.columns) {
        const d = prevDesc.get(col.name);
        if (d && !col.description) col.description = d;
        const t = prevTags.get(col.name);
        if (t) col.tags = t;
      }
    }
    const hash = schemaHash(a.columns);
    if (!prev) changes.added.push(a.fqn);
    else if (prev.schema_hash && prev.schema_hash !== hash) changes.changed.push(a.fqn);
    return {
      user_id: userId,
      source_id: sourceId,
      asset_type: a.asset_type,
      schema_name: a.schema_name,
      name: a.name,
      fqn: a.fqn,
      // After the owner's tags are back on: a personal column keeps no value
      // read from its data (R556).
      columns: a.columns.map(keepableColumn) as unknown as Json,
      row_count: a.row_count,
      size_bytes: a.size_bytes,
      format: a.format,
      file_count: a.file_count,
      pii: a.pii,
      // External-catalog metadata seeds description/tags on FIRST discovery
      // only; on re-crawl we write the existing (possibly user-curated) values
      // back unchanged, so curation is never clobbered.
      description: prev ? prev.description : (a.description ?? null),
      tags: prev ? prev.tags : (a.tags ?? []),
      schema_hash: hash,
      // Every crawled asset's columns were just judged under the current rules,
      // as far as what was read allows (R559): the background pass skips it.
      metadata: { ...(a.metadata ?? {}), pii_rules: PERSONAL_DATA_RULES } as unknown as Json,
      last_crawled_at: now,
    };
  });

  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabaseAdmin
      .from("catalog_assets")
      .upsert(rows.slice(i, i + CHUNK), { onConflict: "source_id,fqn" });
    if (error) throw new Error(error.message);
  }

  // After the assets, since it describes them. The crawl's result stands
  // without it, so a failure is said and does not undo what was written.
  const versions = schemaVersionRows(userId, sourceId, assets, existing);
  for (let i = 0; i < versions.length; i += CHUNK) {
    const { error } = await supabaseAdmin
      .from("catalog_schema_versions")
      .insert(versions.slice(i, i + CHUNK));
    if (error) {
      console.warn(
        `[catalog] source ${sourceId}: ${versions.length - i} schema change(s) were not recorded: ${error.message}`,
      );
      break;
    }
  }

  // Reconcile deletions locally — a NOT IN () URL filter would overflow.
  const seen = new Set(assets.map((a) => a.fqn));
  const stale = existing.filter((e) => !seen.has(e.fqn) && !keep.has(e.fqn));
  for (let i = 0; i < stale.length; i += 100) {
    const { error: delErr } = await supabaseAdmin
      .from("catalog_assets")
      .delete()
      .in(
        "id",
        stale.slice(i, i + 100).map((e) => e.id),
      );
    if (delErr) {
      // FOUND FROM THE SURVEY (R82). This dropped its error and reported the
      // stale rows removed: the catalog went on listing tables the source no
      // longer had, under a crawl that said it had taken them out.
      throw new Error(
        `Could not remove ${stale.length - i} stale asset(s) from the catalog: ${delErr.message}`,
      );
    }
  }
  // Claimed only once the rows are gone.
  changes.removed = stale.map((e) => e.fqn);
  return changes;
}

/**
 * Decrypt a stored bucket config and resolve its {{secret:NAME}} refs as
 * `userId`, the source's owner. The owner chose the endpoint, so a secret
 * shared with them fills only the keys, and only toward a host its owner
 * allowed (R419, VA-2026-10-25-30). `into: "sandbox"` is for config handed to
 * code the owner runs (an ETL pipeline's environment): there a shared secret
 * never resolves, since the code can print what it is given.
 */
export async function loadStorageConfig(
  userId: string,
  // The source's own owner, not the caller: its credentials open only in
  // their rows (R560), whoever the crawl or run is for.
  source: { credentials: Json | null; name: string; user_id: string | null },
  opts?: { into?: "sandbox" },
): Promise<ObjectStoreConfig> {
  const enc = source.credentials as { ciphertext?: string; iv?: string; kid?: string } | null;
  if (!enc?.ciphertext || !enc?.iv) {
    throw new Error(`Source "${source.name}" has no stored credentials`);
  }
  const cfg = await openEnvelope<ObjectStoreConfig>(
    { ciphertext: enc.ciphertext, iv: enc.iv, kid: enc.kid },
    { owner: source.user_id },
  );
  if (opts?.into === "sandbox") {
    return (await resolveSecretRefsInObject(
      userId,
      cfg as unknown as Record<string, unknown>,
    )) as unknown as ObjectStoreConfig;
  }
  return resolveCredentialConfig(userId, cfg, objectStoreCredentialFields(cfg), objectStoreHosts);
}

export type CatalogSourceRow = Database["public"]["Tables"]["catalog_sources"]["Row"];

/** Which reader wrote an edge. A crawl replaces only its own. */
type LineageSystem = "databricks" | "hive" | "glue";

type LineageEdge = {
  upstream_fqn: string;
  downstream_fqn: string;
  upstream_column?: string | null;
  downstream_column?: string | null;
};

/**
 * Read real upstream→downstream lineage from Databricks Unity Catalog system
 * tables (system.access.column_lineage for column-level, table_lineage for the
 * rest). Best-effort — the `system` catalog is often not granted, in which case
 * this returns nothing and the crawl proceeds.
 *
 * NOTE: unverified against a live Unity Catalog workspace.
 */
async function fetchDatabricksLineage(config: WarehouseConfig): Promise<LineageEdge[]> {
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  const g = (row: Record<string, unknown>, k: string) => row[k] ?? row[k.toUpperCase()];
  const add = (uf: unknown, df: unknown, uc: unknown, dc: unknown) => {
    const u = String(uf ?? "").toLowerCase();
    const d = String(df ?? "").toLowerCase();
    if (!u || !d || u === d) return;
    const ucv = uc ? String(uc) : null;
    const dcv = dc ? String(dc) : null;
    const key = `${u}|${d}|${ucv ?? ""}|${dcv ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({
      upstream_fqn: u,
      downstream_fqn: d,
      upstream_column: ucv,
      downstream_column: dcv,
    });
  };
  try {
    const r = await executeWarehouseQuery(
      config,
      `SELECT DISTINCT source_table_full_name, source_column_name, target_table_full_name, target_column_name
       FROM system.access.column_lineage
       WHERE source_table_full_name IS NOT NULL AND target_table_full_name IS NOT NULL`,
      20000,
    );
    for (const row of r.rows) {
      add(
        g(row, "source_table_full_name"),
        g(row, "target_table_full_name"),
        g(row, "source_column_name"),
        g(row, "target_column_name"),
      );
    }
  } catch {
    /* column lineage unavailable */
  }
  try {
    const r = await executeWarehouseQuery(
      config,
      `SELECT DISTINCT source_table_full_name, target_table_full_name
       FROM system.access.table_lineage
       WHERE source_table_full_name IS NOT NULL AND target_table_full_name IS NOT NULL`,
      20000,
    );
    for (const row of r.rows) {
      add(g(row, "source_table_full_name"), g(row, "target_table_full_name"), null, null);
    }
  } catch {
    /* table lineage unavailable */
  }
  return edges.slice(0, 5000);
}

/** Replace a source's stored lineage with a freshly-read set. */
async function persistLineage(
  userId: string,
  sourceId: string,
  edges: LineageEdge[],
  system: LineageSystem = "databricks",
): Promise<void> {
  // Only this reader's own rows: ETL runs write pipeline lineage for the same
  // source under source_system 'etl', and a crawl must not wipe those.
  const { error: clearErr } = await supabaseAdmin
    .from("catalog_lineage")
    .delete()
    .eq("source_id", sourceId)
    .eq("source_system", system);
  if (clearErr) {
    // The old edges stand; writing the new ones beside them would draw a graph
    // that was never true (R82).
    throw new Error(
      `the previous lineage could not be cleared: ${clearErr.message}; the new edges were not written, so the old ones stand`,
    );
  }
  if (edges.length === 0) return;
  const rows = edges.map((e) => ({
    user_id: userId,
    source_id: sourceId,
    upstream_fqn: e.upstream_fqn,
    downstream_fqn: e.downstream_fqn,
    upstream_column: e.upstream_column ?? null,
    downstream_column: e.downstream_column ?? null,
    source_system: system,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: insErr } = await supabaseAdmin
      .from("catalog_lineage")
      .insert(rows.slice(i, i + 500));
    if (insErr) {
      throw new Error(
        `${rows.length - i} of ${rows.length} lineage edge(s) could not be written: ${insErr.message}; the graph is partial until the next crawl`,
      );
    }
  }
}

/** Run a full crawl for a source row, updating its status/stats around it. */
// ── Iceberg REST catalog crawling ────────────────────────────────────────
// Metadata-only connector for an Apache Iceberg REST catalog (Polaris, Unity
// Catalog's Iceberg REST endpoint, Nessie, Gravitino, Lakekeeper, Tabular…).
// Lists namespaces + tables and reads each table's current schema; querying the
// data itself is done via an engine (Trino/Athena), not here.

export type IcebergRestConfig = { uri: string; warehouse?: string; token?: string };

const ICEBERG_MAX_NAMESPACES = 300;
const ICEBERG_MAX_TABLES = 1000;

/** Reject cloud-metadata / link-local hosts (private/VPC catalogs stay allowed). */
function assertIcebergHostAllowed(uri: string): string {
  let host: string;
  try {
    host = new URL(uri).hostname;
  } catch {
    throw new Error("Iceberg: invalid catalog URI");
  }
  if (isBlockedAlways(host)) throw new Error("Iceberg: refusing to connect to a blocked host");
  return host;
}

/**
 * How long one request to a catalog may take. Without it a catalog that never
 * answered held the save, and later the crawl, until Node gave up (R368).
 */
const ICEBERG_TIMEOUT_MS = 30_000;

async function icebergGet<T>(base: string, path: string, token?: string): Promise<T> {
  let res: Response;
  try {
    // Resolved and re-checked at every redirect hop; private catalogs allowed,
    // as the literal check above always did (R387).
    res = await safeFetch(`${base}${path}`, {
      allowPrivate: true,
      headers: token
        ? { Accept: "application/json", Authorization: `Bearer ${token}` }
        : { Accept: "application/json" },
      signal: AbortSignal.timeout(ICEBERG_TIMEOUT_MS),
      // R674: an answer read whole has a size as well as a time.
      maxBodyBytes: CATALOG_MAX_BODY_BYTES,
    });
  } catch (e) {
    if (e instanceof SsrfRefusedError) throw new Error(`Iceberg: ${e.message}`);
    // "fetch failed" alone, as the save's toast and the crawl's error used to
    // read, says neither where nor why (R368).
    throw new Error(`Iceberg: ${describeFetchFailure(e, base, { timeoutMs: ICEBERG_TIMEOUT_MS })}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Iceberg REST ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/** Connectivity + auth probe used before a source is stored. */
export async function testIcebergCatalog(cfg: IcebergRestConfig): Promise<void> {
  assertIcebergHostAllowed(cfg.uri);
  const base = cfg.uri.replace(/\/+$/, "");
  const q = cfg.warehouse ? `?warehouse=${encodeURIComponent(cfg.warehouse)}` : "";
  await icebergGet(base, `/v1/config${q}`, cfg.token);
}

type IcebergField = { id?: number; name: string; type: unknown; required?: boolean; doc?: string };
type IcebergSchema = { "schema-id"?: number; fields?: IcebergField[] };
type IcebergPartitionField = { "source-id"?: number; name?: string; transform?: string };
export type IcebergTableResp = {
  metadata?: {
    "format-version"?: number;
    location?: string;
    properties?: Record<string, string>;
    schemas?: IcebergSchema[];
    "current-schema-id"?: number;
    schema?: IcebergSchema;
    "current-snapshot-id"?: number;
    snapshots?: { "snapshot-id": number; summary?: Record<string, string> }[];
    "default-spec-id"?: number;
    "partition-specs"?: { "spec-id"?: number; fields?: IcebergPartitionField[] }[];
    "partition-spec"?: IcebergPartitionField[];
  };
};

/** What an Iceberg table's own metadata says beyond its columns. */
export function icebergMetadata(
  md: NonNullable<IcebergTableResp["metadata"]>,
  fields: IcebergField[],
): AssetMetadata {
  const spec =
    md["partition-specs"]?.find((s) => s["spec-id"] === md["default-spec-id"])?.fields ??
    md["partition-spec"] ??
    [];
  const nameOf = (id: number | undefined) => fields.find((f) => f.id === id)?.name;
  // Hidden partitioning: the key is a transform of a column, and the column is
  // what someone filters on, so that is what is named. `day(ts)`, not `ts_day`.
  const keys = spec.flatMap((f) => {
    const col = nameOf(f["source-id"]) ?? f.name;
    if (!col) return [];
    return [f.transform && f.transform !== "identity" ? `${f.transform}(${col})` : col];
  });
  return {
    ...(md.location ? { location: md.location } : {}),
    ...(md["format-version"] ? { format_version: md["format-version"] } : {}),
    ...(md.snapshots ? { snapshot_count: md.snapshots.length } : {}),
    ...(keys.length ? { partition_keys: keys } : {}),
  };
}

/** Iceberg type → a display string, nested types spelled out in full. */
function icebergTypeName(t: unknown): string {
  if (typeof t === "string") return t;
  if (!t || typeof t !== "object") return "unknown";
  const o = t as {
    type?: string;
    element?: unknown;
    key?: unknown;
    value?: unknown;
    fields?: { name: string; type: unknown }[];
  };
  if (o.type === "list") return `list<${icebergTypeName(o.element)}>`;
  if (o.type === "map") return `map<${icebergTypeName(o.key)},${icebergTypeName(o.value)}>`;
  if (o.type === "struct") {
    return `struct<${(o.fields ?? []).map((f) => `${f.name}:${icebergTypeName(f.type)}`).join(",")}>`;
  }
  return o.type ?? "struct";
}

export function icebergTableToAsset(
  ns: string[],
  name: string,
  resp: IcebergTableResp,
): CrawledAsset | null {
  const md = resp.metadata;
  if (!md) return null;
  const schema =
    md.schemas?.find((s) => s["schema-id"] === md["current-schema-id"]) ??
    md.schemas?.[0] ??
    md.schema;
  const fields = schema?.fields ?? [];
  const { columns, pii } = classify(
    fields.map((f) => ({ name: f.name, type: icebergTypeName(f.type) })),
  );
  for (const f of fields) {
    if (f.doc) {
      const col = columns.find((c) => c.name === f.name);
      if (col) col.comment = f.doc;
    }
  }
  const schemaName = ns.join(".");
  let row_count: number | null = null;
  let size_bytes: number | null = null;
  const snap = md.snapshots?.find((s) => s["snapshot-id"] === md["current-snapshot-id"]);
  if (snap?.summary) {
    const rec = Number(snap.summary["total-records"]);
    if (Number.isFinite(rec)) row_count = rec;
    const sz = Number(snap.summary["total-files-size"]);
    if (Number.isFinite(sz)) size_bytes = sz;
  }
  return {
    asset_type: "table",
    schema_name: schemaName || null,
    name,
    fqn: schemaName ? `${schemaName}.${name}` : name,
    columns,
    row_count,
    size_bytes,
    format: "iceberg",
    file_count: null,
    pii,
    ...(md.properties?.comment ? { description: md.properties.comment } : {}),
    metadata: icebergMetadata(md, fields),
  };
}

/**
 * What an Iceberg crawl could not read (R369).
 *
 * FOUND FROM THE UI (R369). Every failure in this crawl was caught and passed
 * over: a namespace that would not list, a table that would not load. With the
 * catalog down, the crawl found nothing, called that the catalog's answer, and
 * the save removed every asset it had catalogued before, with their owners,
 * descriptions and tags, as "2 removed". Now an unreadable part is recorded,
 * and what was catalogued from it is kept.
 */
export type IcebergUnread = {
  /** Namespaces whose tables could not be listed: everything under them is kept. */
  namespaces: string[][];
  /** Namespaces whose child namespaces could not be listed: what is deeper is kept. */
  deeper: string[][];
  /** Tables that were listed but could not be loaded. */
  tables: string[];
  firstError: string | null;
};

/** Is this catalogued asset under something the crawl could not read? */
export function unreadCovers(unread: IcebergUnread, fqn: string): boolean {
  if (unread.tables.includes(fqn)) return true;
  const under = (ns: string[]) => fqn.startsWith(`${ns.join(".")}.`);
  if (unread.namespaces.some(under)) return true;
  return unread.deeper.some((ns) => under(ns) && fqn.slice(ns.join(".").length + 1).includes("."));
}

export async function crawlIcebergRest(
  cfg: IcebergRestConfig,
): Promise<{ assets: CrawledAsset[]; sampled: number; unread: IcebergUnread }> {
  assertIcebergHostAllowed(cfg.uri);
  const base = cfg.uri.replace(/\/+$/, "");
  const token = cfg.token;

  // Some catalogs (Polaris/Unity) return a routing `prefix` from /v1/config that
  // must be inserted into subsequent paths.
  let prefix = "";
  try {
    const q = cfg.warehouse ? `?warehouse=${encodeURIComponent(cfg.warehouse)}` : "";
    const conf = await icebergGet<{
      overrides?: Record<string, string>;
      defaults?: Record<string, string>;
    }>(base, `/v1/config${q}`, token);
    prefix = conf.overrides?.prefix || conf.defaults?.prefix || "";
  } catch {
    /* config is optional on some catalogs */
  }
  const pfx = prefix ? `/${prefix.replace(/^\/|\/$/g, "")}` : "";
  // Multi-level namespaces are joined by the unit-separator (0x1F) in the path.
  const nsPath = (levels: string[]) => levels.map(encodeURIComponent).join("%1F");

  // Breadth-first namespace discovery (bounded).
  const unread: IcebergUnread = { namespaces: [], deeper: [], tables: [], firstError: null };
  const missed = (e: unknown) => {
    unread.firstError ??= e instanceof Error ? e.message : String(e);
  };
  const allNs: string[][] = [];
  const queue: (string[] | null)[] = [null];
  const seen = new Set<string>();
  while (queue.length && allNs.length < ICEBERG_MAX_NAMESPACES) {
    const parent = queue.shift() ?? null;
    const parentQ = parent ? `?parent=${nsPath(parent)}` : "";
    let listed: { namespaces: string[][] };
    try {
      const got = await icebergGet<{ namespaces?: unknown }>(
        base,
        `/v1${pfx}/namespaces${parentQ}`,
        token,
      );
      if (!Array.isArray(got?.namespaces)) {
        throw new Error("Iceberg: the catalog's answer did not list namespaces");
      }
      listed = { namespaces: got.namespaces as string[][] };
    } catch (e) {
      // The catalog's own namespaces could not be listed: nothing was read,
      // which is not an empty catalog. The crawl fails and removes nothing.
      if (!parent) throw e;
      unread.deeper.push(parent);
      missed(e);
      continue;
    }
    for (const ns of listed.namespaces) {
      const key = ns.join("");
      if (seen.has(key)) continue;
      seen.add(key);
      allNs.push(ns);
      queue.push(ns);
      if (allNs.length >= ICEBERG_MAX_NAMESPACES) break;
    }
  }

  const assets: CrawledAsset[] = [];
  for (const ns of allNs) {
    if (assets.length >= ICEBERG_MAX_TABLES) break;
    let tablesResp: { identifiers: { namespace: string[]; name: string }[] };
    try {
      const got = await icebergGet<{ identifiers?: unknown }>(
        base,
        `/v1${pfx}/namespaces/${nsPath(ns)}/tables`,
        token,
      );
      if (!Array.isArray(got?.identifiers)) {
        throw new Error("Iceberg: the catalog's answer did not list tables");
      }
      tablesResp = { identifiers: got.identifiers as { namespace: string[]; name: string }[] };
    } catch (e) {
      unread.namespaces.push(ns);
      missed(e);
      continue;
    }
    for (const ident of tablesResp.identifiers) {
      if (assets.length >= ICEBERG_MAX_TABLES) break;
      try {
        const loaded = await icebergGet<IcebergTableResp>(
          base,
          `/v1${pfx}/namespaces/${nsPath(ns)}/tables/${encodeURIComponent(ident.name)}`,
          token,
        );
        const asset = icebergTableToAsset(ns, ident.name, loaded);
        if (asset) assets.push(asset);
      } catch (e) {
        unread.tables.push(ns.length ? `${ns.join(".")}.${ident.name}` : ident.name);
        missed(e);
      }
    }
  }
  // Tables were listed, or namespaces were, and not one could be read: the
  // catalog went away mid-crawl. Fail rather than call that empty.
  if (assets.length === 0 && (unread.tables.length > 0 || unread.namespaces.length > 0)) {
    throw new Error(
      `Iceberg: none of the catalog's tables could be read. The first failure: ${unread.firstError}`,
    );
  }
  return { assets, sampled: 0, unread };
}

/**
 * Decrypt an Iceberg source's stored config + bearer token, resolving a
 * {{secret:NAME}} token as the source's owner toward the catalog's host
 * (R419). Before R419 a token reference was stored as typed and never
 * resolved here: the create-time test passed with the secret, and every crawl
 * then sent the literal `{{secret:NAME}}` as the bearer.
 */
export async function loadIcebergConfig(source: CatalogSourceRow): Promise<IcebergRestConfig> {
  const cfg = (source.config ?? {}) as { uri?: string; warehouse?: string };
  if (!cfg.uri) throw new Error(`Source "${source.name}" has no catalog URI`);
  let token: string | undefined;
  const enc = source.credentials as { ciphertext?: string; iv?: string; kid?: string } | null;
  if (enc?.ciphertext && enc?.iv) {
    const dec = await openEnvelope<{ token?: string }>(
      { ciphertext: enc.ciphertext, iv: enc.iv, kid: enc.kid },
      { owner: source.user_id },
    );
    token = dec.token;
  }
  if (token && containsSecretRef(token)) {
    token = await resolveSecretRefs(source.user_id, token, { sendTo: [cfg.uri] });
  }
  return { uri: cfg.uri, warehouse: cfg.warehouse, token };
}

/** A metastore source's stored address. It holds no secret: Hive has none to give. */
export function hiveConfigOf(source: CatalogSourceRow): HiveMetastoreConfig {
  const cfg = (source.config ?? {}) as Partial<HiveMetastoreConfig>;
  if (!cfg.host) throw new Error(`Source "${source.name}" has no metastore host`);
  return {
    host: cfg.host,
    port: cfg.port ?? 9083,
    framed: cfg.framed === true,
    require_private: cfg.require_private === true,
  };
}

/**
 * A Glue source's config: the public half stored as it is, the keys decrypted
 * and any {{secret:NAME}} resolved as the source's owner, toward Glue's host
 * only (R419).
 */
export async function loadGlueConfig(source: CatalogSourceRow): Promise<GlueConfig> {
  const pub = (source.config ?? {}) as Pick<GlueConfig, "region" | "endpoint" | "catalog_id">;
  if (!pub.region) throw new Error(`Source "${source.name}" has no region`);
  const enc = source.credentials as { ciphertext?: string; iv?: string; kid?: string } | null;
  if (!enc?.ciphertext || !enc?.iv) {
    throw new Error(`Source "${source.name}" has no stored credentials`);
  }
  const keys = await openEnvelope<Pick<GlueConfig, "access_key_id" | "secret_access_key">>(
    { ciphertext: enc.ciphertext, iv: enc.iv, kid: enc.kid },
    { owner: source.user_id },
  );
  return resolveCredentialConfig(
    source.user_id,
    { ...pub, ...keys } as GlueConfig,
    ["access_key_id", "secret_access_key"],
    glueHosts,
  );
}

/** Thrown when another crawl of the same source holds it (R315). */
export class CrawlAlreadyRunning extends Error {
  constructor() {
    super("A crawl of this source is already running. Its result will show here when it finishes.");
    this.name = "CrawlAlreadyRunning";
  }
}

function crawlLeaseMinutes(): number {
  const n = Number.parseInt(process.env.CATALOG_CRAWL_LEASE_MINUTES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

export async function runCrawl(
  userId: string,
  source: CatalogSourceRow,
  loadWarehouseConfig: (connectionId: string) => Promise<WarehouseConfig>,
  decryptStorageConfig: (source: CatalogSourceRow) => Promise<ObjectStoreConfig>,
): Promise<CrawlStats> {
  const started = Date.now();
  // FOUND IN R315: the crawl claims its source. "Crawl now" checked the status
  // it had read and then crawled, so two presses (or a press and the
  // schedule) both passed the check and crawled the source twice, each
  // auditing a crawl and announcing the same changes. The move to "crawling"
  // is now made only from another status, or from a "crawling" a dead crawl
  // left behind: one whose row has not changed for CATALOG_CRAWL_LEASE_MINUTES
  // (60 by default). Before the try below, so a crawl that did not start
  // never writes "error" over the one that is running.
  const staleBefore = new Date(Date.now() - crawlLeaseMinutes() * 60_000).toISOString();
  const { data: claimed, error: startErr } = await supabaseAdmin
    .from("catalog_sources")
    .update({ status: "crawling", last_error: null, updated_at: new Date().toISOString() })
    .eq("id", source.id)
    // Quoted: a timestamp's dots and colons are separators in this filter.
    .or(`status.neq.crawling,updated_at.lt."${staleBefore}"`)
    .select("id");
  if (startErr) throw new Error(`The crawl could not start: ${startErr.message}`);
  if ((claimed ?? []).length === 0) throw new CrawlAlreadyRunning();
  try {
    const existing = await loadExistingAssets(source.id);
    let assets: CrawledAsset[];
    let sampled = 0;
    // What the crawl could not read, kept rather than removed (R369).
    const keep = new Set<string>();
    let unreadCount = 0;
    let note: string | undefined;
    let hiveEdges: LineageEdge[] | null = null;
    let edgeSystem: LineageSystem = "hive";
    let warehouseConfig: WarehouseConfig | null = null;
    if (source.kind === "warehouse") {
      if (!source.connection_id) throw new Error("Source has no linked connection");
      warehouseConfig = await loadWarehouseConfig(source.connection_id);
      const res = await crawlWarehouse(warehouseConfig);
      assets = res.assets;
      sampled = res.sampled;
    } else if (source.kind === "iceberg_rest") {
      const cfg = await loadIcebergConfig(source);
      const res = await crawlIcebergRest(cfg);
      assets = res.assets;
      sampled = res.sampled;
      for (const e of existing) if (unreadCovers(res.unread, e.fqn)) keep.add(e.fqn);
      unreadCount =
        res.unread.namespaces.length + res.unread.deeper.length + res.unread.tables.length;
    } else if (source.kind === "hive_metastore") {
      const res = await crawlHiveMetastore(hiveConfigOf(source));
      assets = res.assets as CrawledAsset[];
      for (const e of existing) if (unreadCovers(res.unread, e.fqn)) keep.add(e.fqn);
      unreadCount = res.unread.namespaces.length + res.unread.tables.length;
      hiveEdges = res.edges;
    } else if (source.kind === "glue") {
      const res = await crawlGlue(await loadGlueConfig(source));
      assets = res.assets as CrawledAsset[];
      for (const e of existing) if (unreadCovers(res.unread, e.fqn)) keep.add(e.fqn);
      unreadCount = res.unread.namespaces.length + res.unread.tables.length;
      hiveEdges = res.edges;
      edgeSystem = "glue";
    } else {
      const cfg = await decryptStorageConfig(source);
      const prior: PriorAssets = new Map(
        existing.map((e) => [
          e.fqn,
          {
            columns: e.columns,
            row_count: e.row_count,
            row_count_estimated: parseAssetMetadata(e.metadata).row_count_estimated,
            pii_values_read: parseAssetMetadata(e.metadata).pii_values_read,
          },
        ]),
      );
      const res = await crawlObjectStorage(cfg, prior, source.last_crawl_at);
      assets = res.assets;
      sampled = res.sampled;
      if (res.capped) {
        // The listing stopped, so an asset not seen may simply be past where
        // it stopped. Nothing is removed on a listing that did not finish.
        for (const e of existing) keep.add(e.fqn);
        unreadCount = 1;
        note = `The bucket holds more than ${maxObjects().toLocaleString("en-US")} objects, so this crawl listed that many and stopped. Nothing was removed. Narrow the source with a prefix, or raise CATALOG_MAX_OBJECTS.`;
      }
    }
    const changes = await persistAssets(userId, source.id, assets, existing, keep);

    // A view's upstreams, from its own SQL. Replaced as a set, so an empty set
    // clears the edges of views that are gone.
    if (hiveEdges) {
      try {
        await persistLineage(userId, source.id, hiveEdges, edgeSystem);
      } catch (e) {
        console.warn(
          `[catalog] source ${source.id}: lineage could not be refreshed: ${(e as Error).message}`,
        );
      }
    }

    // Source-derived lineage (Databricks Unity Catalog system tables).
    // Best-effort — refreshes the source's edges, or clears them if the system
    // catalog isn't accessible.
    if (warehouseConfig?.provider === "databricks") {
      try {
        const edges = await fetchDatabricksLineage(warehouseConfig);
        await persistLineage(userId, source.id, edges);
      } catch (e) {
        // Lineage is optional — never fail the crawl over it — but a graph
        // left stale or partial is said, not swallowed (R82).
        console.warn(
          `[catalog] source ${source.id}: lineage could not be refreshed: ${(e as Error).message}`,
        );
      }
    }

    const stats: CrawlStats = {
      assets: assets.length,
      columns: assets.reduce((s, a) => s + a.columns.length, 0),
      sampled,
      duration_ms: Date.now() - started,
      changes,
      ...(unreadCount > 0 ? { unread: unreadCount } : {}),
      ...(note ? { note } : {}),
    };
    auditEvent({
      userId,
      action: "catalog.crawl",
      resourceType: "catalog_source",
      resourceName: source.name,
      resourceId: source.id,
      detail: {
        assets: stats.assets,
        added: changes.added.length,
        removed: changes.removed.length,
        changed: changes.changed.length,
      },
    });
    // FOUND FROM THE SURVEY (R82). This dropped its error and returned the
    // stats: the assets were in the catalog, the crawl said done, and the
    // source stayed "crawling" — refusing every later crawl as already
    // running. Retried once; a second failure fails the crawl with the reason,
    // so the row says what happened rather than what is not happening.
    const ready = () =>
      supabaseAdmin
        .from("catalog_sources")
        .update({
          status: "ready",
          last_crawl_at: new Date().toISOString(),
          last_error: null,
          crawl_stats: stats as unknown as Json,
          updated_at: new Date().toISOString(),
        })
        .eq("id", source.id);
    let { error: readyErr } = await ready();
    if (readyErr) {
      await new Promise((r) => setTimeout(r, 1_000));
      ({ error: readyErr } = await ready());
    }
    if (readyErr) {
      throw new Error(
        `Crawled ${stats.assets} asset(s), but the source could not be marked ready: ${readyErr.message}. It will show as crawling until it is — crawl again.`,
      );
    }
    return stats;
  } catch (e) {
    const { error: markErr } = await supabaseAdmin
      .from("catalog_sources")
      .update({
        status: "error",
        last_error: (e as Error).message.slice(0, 500),
        updated_at: new Date().toISOString(),
      })
      .eq("id", source.id);
    if (markErr) {
      console.warn(
        `[catalog] source ${source.id}: could not be marked error: ${markErr.message}; it will show as crawling until it is`,
      );
    }
    throw e;
  }
}
