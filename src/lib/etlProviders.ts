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

/**
 * How change data capture reads a source: its log, by whichever means it has,
 * or (by_column, for any of them) the rows whose cursor column moved.
 */
export type CdcMethod =
  | "wal2json"
  | "binlog"
  | "mssql_cdc"
  | "logminer"
  | "snowflake_changes"
  | "bigquery_changes"
  | "delta_cdf"
  | "lake_changes"
  | "by_column";

/** Each method as the editor and the docs say it: what it reads, and what it needs. */
export const CDC_METHODS: Record<CdcMethod, { reads: string; needs: string }> = {
  wal2json: {
    reads:
      "a logical replication slot (wal2json) the engine makes and manages, one for each pipeline source",
    needs:
      "wal_level = logical; the wal2json plugin installed and, on servers that have the setting, listed in output_plugin_libraries; a user with the REPLICATION role (rds_replication on RDS); a free replication slot (one per pipeline source)",
  },
  binlog: {
    reads: "the binary log, as a replica reads it; nothing is left on the server",
    needs:
      "log_bin = ON, binlog_format = ROW, binlog_row_image = FULL and binlog_row_metadata = FULL (MySQL 8.0 or MariaDB 10.5, or later), with compression and partial JSON off, as they are unless turned on; a user with REPLICATION SLAVE and REPLICATION CLIENT; binlogs kept for longer than the time between runs",
  },
  mssql_cdc: {
    reads: "the change table SQL Server's own capture job fills",
    needs:
      "change data capture turned on for the database and the table (sys.sp_cdc_enable_db, sys.sp_cdc_enable_table); SQL Server Agent running (Azure SQL Database runs its own); a user who may read the cdc schema; changes kept for longer than the time between runs (three days unless changed)",
  },
  logminer: {
    reads: "the redo log, through LogMiner; large objects (CLOB, BLOB) are left out of changes",
    needs:
      "ARCHIVELOG mode; supplemental logging on the database and, for all columns, on the table; a user with LOGMINING and SELECT_CATALOG_ROLE; archived logs kept for longer than the time between runs; for a pluggable database, Oracle 21c or later",
  },
  snowflake_changes: {
    reads:
      "the table's net changes between two runs (CHANGES); an update comes as the old row deleted and the new one inserted",
    needs:
      "CHANGE_TRACKING = TRUE on the table; Time Travel that reaches back to the last run (DATA_RETENTION_TIME_IN_DAYS)",
  },
  bigquery_changes: {
    reads: "the table's change history (CHANGES), up to eleven minutes ago",
    needs:
      "enable_change_history = TRUE on the table; a time travel window that reaches back to the last run (seven days unless changed)",
  },
  delta_cdf: {
    reads:
      "the table's change data feed (table_changes); an update comes as the row before, deleted, and the row after",
    needs:
      "delta.enableChangeDataFeed = true on the table; its history kept for longer than the time between runs",
  },
  lake_changes: {
    reads:
      "the table's changes between lakehouse snapshots; an update comes as the row before, deleted, and the row after",
    needs:
      "a table of this lakehouse, with no row or column policy on it; snapshots kept for longer than the time between runs",
  },
  by_column: {
    reads: "the rows whose cursor column moved past the last run's, in its order",
    needs:
      "a column that moves forward on every insert and update, such as updated_at. A row removed outright is not seen: mark rows deleted in a column instead",
  },
};

export type PipelineCapability = {
  /** Batch reads: a whole table, a SQL query, incremental on a cursor column. */
  source: boolean;
  /**
   * How its log is read for change data capture; null: it has none to read
   * here, and changes come by column, which every source takes.
   */
  cdc: CdcMethod | null;
  /** Why its log is not read, when it is not. */
  cdcWhyNot?: string;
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

const BY_COLUMN_INSTEAD = "choose changes by column instead";
const NO_WAL2JSON = `has no wal2json logical decoding, so its change log cannot be read here; ${BY_COLUMN_INSTEAD}`;
const NO_LOG = (name: string) =>
  `${name} has no change log a pipeline can read; ${BY_COLUMN_INSTEAD}`;

const PG = (cdc: boolean, why?: string): PipelineCapability => ({
  source: true,
  cdc: cdc ? "wal2json" : null,
  ...(why ? { cdcWhyNot: why } : {}),
  target: "dlt",
  dialect: "postgres",
});
const MY = (dialect: MergeDialect | null, why?: string): PipelineCapability => ({
  source: true,
  cdc: why ? null : "binlog",
  ...(why ? { cdcWhyNot: why } : {}),
  target: "dlt",
  dialect,
});
const NONE: PipelineCapability = {
  source: false,
  cdc: null,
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
  planetscale: MY("mysql", NO_LOG("PlanetScale")),
  singlestore: MY("mysql", NO_LOG("SingleStore")),
  // UPDATE and DELETE there need primary-key tables and a dialect of their own.
  starrocks: MY(null, NO_LOG("StarRocks")),
  doris: MY(null, NO_LOG("Doris")),
  sqlserver: { source: true, cdc: "mssql_cdc", target: "dlt", dialect: "tsql" },
  azure_synapse: {
    source: true,
    cdc: null,
    cdcWhyNot: NO_LOG("Azure Synapse"),
    target: "dlt",
    dialect: "tsql",
  },
  // Read through each warehouse's own client (src/utils/etl/readers.ts).
  snowflake: {
    source: true,
    cdc: "snowflake_changes",
    target: "dlt_native",
    dialect: "snowflake",
  },
  bigquery: { source: true, cdc: "bigquery_changes", target: "dlt_native", dialect: "bigquery" },
  databricks: { source: true, cdc: "delta_cdf", target: "dlt_native", dialect: "databricks" },
  // Loaded by the pipeline's own writer (src/utils/etl/sqlWriters.ts).
  redshift: {
    source: true,
    cdc: null,
    cdcWhyNot: NO_LOG("Redshift"),
    target: "sql",
    dialect: "redshift",
    targetNote:
      "Loads through the Data API, by INSERT statements: suited to runs of up to about a hundred thousand rows. Each load and merge is one transaction.",
  },
  clickhouse: {
    source: true,
    cdc: null,
    cdcWhyNot: NO_LOG("ClickHouse"),
    target: "sql",
    dialect: "clickhouse",
    targetNote:
      "A new table is a MergeTree ordered by the merge key. ClickHouse has no MERGE or transactions: a merge deletes the old versions of the rows it changes, then inserts the new ones. If a run fails between the two, the next run reads the same rows again and puts them back.",
  },
  trino: {
    source: true,
    cdc: null,
    cdcWhyNot: NO_LOG("Trino"),
    target: "sql",
    dialect: "trino",
    targetNote:
      "Writes to the connection's catalog. Replace and merge need a catalog whose tables take DELETE and MERGE, such as Iceberg; append works on any.",
  },
  athena: {
    source: true,
    cdc: null,
    cdcWhyNot: NO_LOG("Athena"),
    target: "sql",
    dialect: "trino",
    targetNote:
      "Writes Iceberg tables, by INSERT statements: suited to runs of up to about a hundred thousand rows.",
  },
  // A direct connection (host, port, service name), through python-oracledb;
  // one reached only through ORDS is refused at run start, saying so.
  oracle: {
    source: true,
    cdc: "logminer",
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

/**
 * How a change-data-capture source reads, from what its node says: the source's
 * log, or by column where it was chosen (or is all there is). Null: neither.
 */
export function cdcMethodOf(c: {
  type?: string;
  provider?: string;
  cdc_method?: string;
}): CdcMethod | null {
  if (c.type === "lakehouse") return "lake_changes";
  const cap = pipelineCapability(c.provider);
  // A node saved before it had a provider was a PostgreSQL one.
  if (!c.provider) return c.cdc_method === "by_column" ? "by_column" : "wal2json";
  if (!cap?.source) return null;
  return c.cdc_method === "by_column" ? "by_column" : cap.cdc;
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
