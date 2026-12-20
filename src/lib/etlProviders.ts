// What a pipeline can do with each kind of connection: read it in batches,
// read its change log, load into it, and merge how. One table, read by the
// editor (what to offer, and why not), the compiler (what to refuse, what to
// emit) and the docs (the support matrix), so the three cannot drift apart.
//
// Client-safe: no server imports. The wire family a provider speaks lives in
// src/utils/warehouse/types.ts; this is what pipelines do with it.
import type { MergeStrategy } from "@/lib/etlMerge";
import type { WarehouseProvider } from "@/utils/warehouse/types";

/**
 * The SQL a merge is written in where the run's rows are staged next to the
 * target and merged by statements (src/utils/etl/warehouseMerge.ts). The
 * PostgreSQL and MySQL families merge by UPDATE, DELETE and INSERT: MERGE
 * arrived in PostgreSQL 15 and is absent from CockroachDB, Greenplum,
 * YugabyteDB and the MySQL family. The rest have MERGE.
 *
 * Redshift, Trino (Athena's SQL too) and ClickHouse are loaded by the
 * pipeline's own writer (src/utils/etl/sqlWriters.ts), not dlt: Redshift
 * merges by UPDATE … FROM, DELETE … USING and INSERT; Trino and Athena by
 * MERGE; ClickHouse, which has neither, by reading the rows a merge touches
 * and writing their new versions.
 */
export type MergeDialect =
  | "postgres"
  | "mysql"
  | "tsql"
  | "snowflake"
  | "bigquery"
  | "databricks"
  | "redshift"
  | "trino"
  | "clickhouse"
  | "oracle";

/** How change data capture reads a source's log. */
export type CdcMethod = "wal2json";

export type PipelineCapability = {
  /** Batch reads: a whole table, a SQL query, incremental on a cursor column. */
  source: boolean;
  /** Log-based change data capture, when the source has it here. */
  cdc: CdcMethod | null;
  /** Why change data capture is not offered, when it is not. */
  cdcWhyNot?: string;
  /** What the source needs set up for change data capture, as the editor says it. */
  cdcNeeds?: string;
  /**
   * Loads: through dlt's SQLAlchemy destination, the warehouse's native bulk
   * path, or the pipeline's own writer (src/utils/etl/sqlWriters.ts).
   */
  target: "dlt" | "dlt_native" | "sql" | null;
  /** How the target loads, as the editor says it, where that is not the usual. */
  targetNote?: string;
  /** The merge helper's dialect; null: the merge strategies dlt runs itself only. */
  dialect: MergeDialect | null;
};

const NO_WAL2JSON =
  "has no wal2json logical decoding, so its change log cannot be read here; read it incrementally on a cursor column instead";
const NO_CDC_YET = "change data capture is not available for it yet";

const WAL2JSON_NEEDS =
  "wal_level = logical; the wal2json plugin installed and, on servers that have the setting, listed in output_plugin_libraries; a user with the REPLICATION role (rds_replication on RDS); a free replication slot (one per pipeline source)";

const PG = (cdc: boolean, why?: string): PipelineCapability => ({
  source: true,
  cdc: cdc ? "wal2json" : null,
  ...(cdc ? { cdcNeeds: WAL2JSON_NEEDS } : {}),
  ...(why ? { cdcWhyNot: why } : {}),
  target: "dlt",
  dialect: "postgres",
});
const MY = (dialect: MergeDialect | null): PipelineCapability => ({
  source: true,
  cdc: null,
  cdcWhyNot: NO_CDC_YET,
  target: "dlt",
  dialect,
});
const NONE: PipelineCapability = {
  source: false,
  cdc: null,
  cdcWhyNot: NO_CDC_YET,
  target: null,
  dialect: null,
};

export const PIPELINE_CAPABILITIES: Record<WarehouseProvider, PipelineCapability> = {
  postgres: PG(true),
  timescaledb: PG(true),
  alloydb: PG(true),
  cockroachdb: PG(false, `CockroachDB ${NO_WAL2JSON}`),
  greenplum: PG(false, `Greenplum ${NO_WAL2JSON}`),
  yugabytedb: PG(false, `YugabyteDB ${NO_WAL2JSON}`),
  mysql: MY("mysql"),
  mariadb: MY("mysql"),
  planetscale: MY("mysql"),
  singlestore: MY("mysql"),
  // UPDATE and DELETE there need primary-key tables and a dialect of their own.
  starrocks: MY(null),
  doris: MY(null),
  sqlserver: { source: true, cdc: null, cdcWhyNot: NO_CDC_YET, target: "dlt", dialect: "tsql" },
  azure_synapse: { source: true, cdc: null, cdcWhyNot: NO_CDC_YET, target: "dlt", dialect: "tsql" },
  // Read through each warehouse's own client (src/utils/etl/readers.ts).
  snowflake: { ...NONE, source: true, target: "dlt_native", dialect: "snowflake" },
  bigquery: { ...NONE, source: true, target: "dlt_native", dialect: "bigquery" },
  databricks: { ...NONE, source: true, target: "dlt_native", dialect: "databricks" },
  // Loaded by the pipeline's own writer (src/utils/etl/sqlWriters.ts).
  redshift: {
    ...NONE,
    source: true,
    target: "sql",
    dialect: "redshift",
    targetNote:
      "Loads through the Data API, by INSERT statements: suited to runs of up to about a hundred thousand rows. Each load and merge is one transaction.",
  },
  clickhouse: {
    ...NONE,
    source: true,
    target: "sql",
    dialect: "clickhouse",
    targetNote:
      "A new table is a MergeTree ordered by the merge key. ClickHouse has no MERGE or transactions: a merge deletes the old versions of the rows it changes, then inserts the new ones. If a run fails between the two, the next run reads the same rows again and puts them back.",
  },
  trino: {
    ...NONE,
    source: true,
    target: "sql",
    dialect: "trino",
    targetNote:
      "Writes to the connection's catalog. Replace and merge need a catalog whose tables take DELETE and MERGE, such as Iceberg; append works on any.",
  },
  athena: {
    ...NONE,
    source: true,
    target: "sql",
    dialect: "trino",
    targetNote:
      "Writes Iceberg tables, by INSERT statements: suited to runs of up to about a hundred thousand rows.",
  },
  // A direct connection (host, port, service name), through python-oracledb;
  // one reached only through ORDS is refused at run start, saying so.
  oracle: {
    ...NONE,
    source: true,
    target: "sql",
    dialect: "oracle",
    targetNote:
      "Needs the connection's host and service name (a direct connection, not ORDS). Rows go in by array inserts; each load and merge is one transaction. Names are written in capitals, as Oracle folds them.",
  },
  // The built-in lakehouse is its own source and target type, not a connection.
  lakehouse: NONE,
};

export function pipelineCapability(provider: string | undefined): PipelineCapability | null {
  if (!provider || !Object.hasOwn(PIPELINE_CAPABILITIES, provider)) return null;
  return PIPELINE_CAPABILITIES[provider as WarehouseProvider];
}

/** Every strategy, in the order the editor lists them. */
export const ALL_MERGE_STRATEGIES: MergeStrategy[] = [
  "upsert",
  "actions",
  "newer",
  "replace_by",
  "soft_delete",
  "scd2",
  "custom",
];

/** Strategies dlt runs itself, on any target it loads. */
const DLT_STRATEGIES: MergeStrategy[] = ["upsert", "replace_by", "scd2"];

/**
 * The merge strategies a target takes. The lakehouse takes every one; a
 * database takes dlt's own everywhere dlt loads it, and the rest where the
 * merge helper speaks its SQL.
 */
export function mergeStrategiesFor(
  target: { kind: "lakehouse" } | { kind: "database"; provider: string | undefined },
): MergeStrategy[] {
  if (target.kind === "lakehouse") return ALL_MERGE_STRATEGIES;
  const cap = pipelineCapability(target.provider);
  if (!cap?.target) return [];
  return cap.dialect
    ? ALL_MERGE_STRATEGIES
    : ALL_MERGE_STRATEGIES.filter((s) => DLT_STRATEGIES.includes(s));
}
