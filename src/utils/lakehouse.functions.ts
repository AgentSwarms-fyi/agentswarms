// Lakehouse RPCs: everything the UI (and later BI, agents and the analyst)
// calls. Every entry point resolves the caller from their access token,
// enforces schema access through core.server's single chokepoint, and writes
// audit events — the lakehouse has no side door.
import { z } from "zod";
import {
  columnName,
  LAKEHOUSE_TABLE_NAME,
  schemaName,
  tableName,
  POLICY_TAG,
  POLICY_TAG_RULE,
  TablePolicyInput,
  matchColumns,
} from "@/lib/lakehousePolicyInput";
import { createServerFn } from "@tanstack/react-start";
import { isTimeZone } from "@/lib/timeZones";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { auditEvent } from "@/utils/audit.server";
import {
  accessibleSchemas,
  lakehouseConnection,
  lakehouseEnabled,
  lakehouseTableExists,
  runLakehouseStatement,
  type LakehouseResult,
  type SchemaRow,
} from "@/utils/lakehouse/core.server";
import {
  cancelSparkQuery,
  getSparkQuery,
  startSparkQuery,
  type SparkQueryView,
} from "@/utils/lakehouse/sparkQuery.server";
import {
  cancelStatementRun,
  getStatementRun,
  startStatementRun,
  type StartedStatement,
  type StatementRunView,
} from "@/utils/lakehouse/statementRuns.server";
import { callerFailure } from "@/utils/callerLookup.server";
import {
  MAX_PARTITION_KEYS,
  PARTITION_TRANSFORMS,
  describePartitionKeys,
  fromDuckLakeTransform,
  partitionEstimateSql,
  partitionKeyError,
  partitionKeySql,
  type PartitionEstimate,
  type PartitionKey,
} from "@/utils/lakehouse/partitioning";
import {
  changeCountsSql,
  changeFeedSql,
  snapshotKinds,
  tableIdentitySql,
  tableSnapshotsSql,
} from "@/utils/lakehouse/tableHistory";

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

const TABLE_NAME = LAKEHOUSE_TABLE_NAME;

/** Identifier already validated by schemaName or tableName — safe to quote. */
function qi(ident: string): string {
  return `"${ident}"`;
}

// ── Browse ──────────────────────────────────────────────────────────────────

export type LakehouseTableSummary = {
  schema: string;
  name: string;
  column_count: number;
  row_count: number | null;
  file_count: number | null;
  size_bytes: number | null;
};

export type LakehouseOverview = {
  enabled: boolean;
  schemas: (SchemaRow & { owned: boolean; table_count: number })[];
  tables: LakehouseTableSummary[];
};

export const getLakehouseOverview = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<LakehouseOverview> => {
    const userId = await resolveCaller(data.access_token);
    if (!lakehouseEnabled()) return { enabled: false, schemas: [], tables: [] };
    const allowed = await accessibleSchemas(userId);
    if (!allowed.length) return { enabled: true, schemas: [], tables: [] };

    const c = await lakehouseConnection();
    try {
      const names = allowed.map((s) => `'${s.name}'`).join(", ");
      const cols = await (
        await c.run(
          `SELECT table_schema, table_name, count(*)::INT AS cols
           FROM information_schema.columns
           WHERE table_catalog = 'lake' AND table_schema IN (${names})
           GROUP BY 1, 2 ORDER BY 1, 2`,
        )
      ).getRows();
      // Row counts: one UNION over every visible table. Accurate even while
      // DuckLake still holds small inserts INLINED in the catalog (file stats
      // say zero then — the data hasn't been flushed to Parquet yet).
      const stats = new Map<string, { rows: number; files: number; bytes: number }>();
      const capped = cols.slice(0, 100);
      if (capped.length) {
        const union = capped
          .map(
            (r) =>
              `SELECT '${String(r[0])}' AS s, '${String(r[1])}' AS t, count(*)::BIGINT AS n FROM "${String(r[0])}"."${String(r[1])}"`,
          )
          .join(" UNION ALL ");
        try {
          const counts = await (await c.run(union)).getRows();
          for (const r of counts) {
            stats.set(`${String(r[0])}.${String(r[1])}`, {
              rows: Number(r[2] ?? 0),
              files: 0,
              bytes: 0,
            });
          }
        } catch {
          /* counts stay null */
        }
      }
      // File stats where Parquet exists (post-flush), via the DuckLake
      // metadata catalog the attach exposes alongside the data catalog.
      try {
        const st = await (
          await c.run(
            `SELECT sc.schema_name, ti.table_name, ti.file_count::BIGINT, ti.file_size_bytes::BIGINT
             FROM ducklake_table_info('lake') ti
             JOIN __ducklake_metadata_lake.ducklake_schema sc ON sc.schema_id = ti.schema_id`,
          )
        ).getRows();
        for (const r of st) {
          const key = `${String(r[0])}.${String(r[1])}`;
          const cur = stats.get(key) ?? { rows: 0, files: 0, bytes: 0 };
          cur.files = Number(r[2] ?? 0);
          cur.bytes = Number(r[3] ?? 0);
          stats.set(key, cur);
        }
      } catch {
        /* sizes stay zero */
      }
      const tables: LakehouseTableSummary[] = cols.map((r) => {
        const key = `${String(r[0])}.${String(r[1])}`;
        const st = stats.get(key);
        return {
          schema: String(r[0]),
          name: String(r[1]),
          column_count: Number(r[2]),
          row_count: st?.rows ?? null,
          file_count: st?.files ?? null,
          size_bytes: st ? st.bytes : null,
        };
      });
      const counts = new Map<string, number>();
      for (const t of tables) counts.set(t.schema, (counts.get(t.schema) ?? 0) + 1);
      return {
        enabled: true,
        schemas: allowed.map((s) => ({
          ...s,
          owned: s.user_id === userId,
          table_count: counts.get(s.name) ?? 0,
        })),
        tables,
      };
    } finally {
      c.closeSync();
    }
  });

export type LakehouseTableDetail = {
  columns: { name: string; type: string; nullable: boolean }[];
  row_count: number | null;
  /**
   * The snapshots that changed THIS table, newest first, with what each did
   * (R457; this listed the whole lakehouse's latest twelve before). Empty for
   * a mount, whose history is its source's.
   */
  snapshots: {
    id: number;
    time: string | null;
    changes: string;
    kinds: string[];
    author: string | null;
    message: string | null;
  }[];
  /** The first snapshot the change feed can be asked about under this name. */
  history_since: number | null;
  /** Set when the schema is a mount: what reads it, and that it is read-only. */
  mount: "iceberg" | "lake" | null;
  /** Partition keys as people read them (`region`, `day(ts)`), in key order. Empty = unpartitioned. */
  partitioned_by: string[];
  /** The same keys, structured, for the dialog that edits them. */
  partition_keys: PartitionKey[];
  /** Cluster key columns from the table's layout row. Empty = never clustered. */
  clustered_by: string[];
  /** The sort order DuckLake has recorded (R457): `k`, `k DESC`. Empty = none. */
  sorted_by: string[];
  /** The Sheets table sheet that holds its rows, when one does: read-only here. */
  sheet_owner: { workbook_id: string; workbook: string; sheet: string } | null;
};

/**
 * The engine's OWN view of a table's partitioning, read from DuckLake's
 * metadata rather than from anything we recorded. A user can partition from
 * the SQL editor too, so app-side bookkeeping would drift; this cannot.
 */
async function readPartitionKeys(
  c: Awaited<ReturnType<typeof lakehouseConnection>>,
  schema: string,
  table: string,
): Promise<(PartitionKey & { unknown?: string })[]> {
  try {
    const rows = await (
      await c.run(
        `SELECT col.column_name, pc.transform
         FROM __ducklake_metadata_lake.ducklake_partition_info pi
         JOIN __ducklake_metadata_lake.ducklake_partition_column pc
           ON pc.partition_id = pi.partition_id AND pc.table_id = pi.table_id
         JOIN __ducklake_metadata_lake.ducklake_table t
           ON t.table_id = pi.table_id AND t.end_snapshot IS NULL
         JOIN __ducklake_metadata_lake.ducklake_schema sc
           ON sc.schema_id = t.schema_id AND sc.end_snapshot IS NULL
         JOIN __ducklake_metadata_lake.ducklake_column col
           ON col.table_id = pi.table_id AND col.column_id = pc.column_id
          AND col.end_snapshot IS NULL
         WHERE pi.end_snapshot IS NULL
           AND sc.schema_name = '${schema}' AND t.table_name = '${table}'
         ORDER BY pc.partition_key_index`,
      )
    ).getRows();
    return rows.map((r) =>
      fromDuckLakeTransform(String(r[0]), r[1] === null ? null : String(r[1])),
    );
  } catch {
    // Metadata layout is DuckLake-internal; a change there costs the badge,
    // never the page.
    return [];
  }
}

export const getLakehouseTable = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<LakehouseTableDetail> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((s) => s.name === data.schema);
    if (!schemaRow) throw new Error("No access to this schema");
    const mount: LakehouseTableDetail["mount"] = schemaRow.iceberg_catalog_id
      ? "iceberg"
      : schemaRow.lake_source_id
        ? "lake"
        : null;
    const c = await lakehouseConnection();
    try {
      const cols = await (
        await c.run(
          `SELECT column_name, data_type, is_nullable
           FROM information_schema.columns
           WHERE table_catalog='lake' AND table_schema='${data.schema}' AND table_name='${data.table}'
           ORDER BY ordinal_position`,
        )
      ).getRows();
      if (!cols.length) throw new Error("Table not found");
      let rowCount: number | null = null;
      try {
        const rc = await (
          await c.run(`SELECT count(*)::BIGINT FROM ${qi(data.schema)}.${qi(data.table)}`)
        ).getRows();
        rowCount = Number(rc[0][0]);
      } catch {
        /* count stays null */
      }
      // This table's own snapshots (R457). A mount is views, and has none.
      let snapshots: LakehouseTableDetail["snapshots"] = [];
      let historySince: number | null = null;
      if (!mount) {
        try {
          const identity = await (await c.run(tableIdentitySql(data.schema, data.table))).getRows();
          if (identity.length) {
            const tableId = String(identity[0][0]);
            const names = [...new Set(identity.map((r) => String(r[1])))];
            const current = identity.find((r) => r[3] === true) ?? identity[identity.length - 1];
            historySince = current[2] === null ? null : Number(current[2]);
            const sn = await (await c.run(tableSnapshotsSql(tableId, names, 20))).getRows();
            snapshots = sn.map((r) => ({
              id: Number(r[0]),
              time: r[1] === null ? null : String(r[1]),
              changes: String(r[2] ?? "").slice(0, 300),
              kinds: snapshotKinds(String(r[2] ?? "{}"), tableId, names),
              author: r[3] === null ? null : String(r[3]),
              message: r[4] === null ? null : String(r[4]),
            }));
          }
        } catch {
          /* snapshots stay empty: the metadata layout is DuckLake's own */
        }
      }
      const partitionKeys = mount ? [] : await readPartitionKeys(c, data.schema, data.table);
      return {
        columns: cols.map((r) => ({
          name: String(r[0]),
          type: String(r[1]),
          nullable: String(r[2]).toUpperCase() === "YES",
        })),
        row_count: rowCount,
        snapshots,
        history_since: historySince,
        mount,
        partitioned_by: describePartitionKeys(partitionKeys),
        partition_keys: partitionKeys.filter((k) => !k.unknown),
        clustered_by: await import("@/utils/lakehouse/layout.server").then((m) =>
          m.clusteredBy(data.schema, data.table),
        ),
        sorted_by: mount
          ? []
          : await import("@/utils/lakehouse/layout.server").then((m) =>
              m.sortedBy(c, data.schema, data.table),
            ),
        sheet_owner: await import("@/utils/sheets/owned.server").then(async (m) => {
          const o = (await m.sheetOwners([{ schema: data.schema, table: data.table }])).get(
            `${data.schema.toLowerCase()}.${data.table.toLowerCase()}`,
          );
          return o ? { workbook_id: o.workbookId, workbook: o.workbook, sheet: o.sheet } : null;
        }),
      };
    } finally {
      c.closeSync();
    }
  });

// ── Query ───────────────────────────────────────────────────────────────────

export const runLakehouseQuery = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        sql: z.string().min(1).max(50_000),
        row_cap: z.number().int().min(1).max(100_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<LakehouseResult> => {
    const userId = await resolveCaller(data.access_token);
    return runLakehouseStatement(userId, data.sql, { rowCap: data.row_cap, auditVia: "ui" });
  });

export const listLakehouseHistory = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<{
      history: {
        id: number;
        sql: string;
        kind: string;
        /** ok, error, or (R701) cancelled or timeout for a statement stopped on purpose. */
        status: string;
        row_count: number | null;
        duration_ms: number | null;
        cached: boolean;
        retries: number;
        created_at: string;
        /** duckdb — this worker's engine — or spark. */
        engine: string;
        /** What it said when it did not finish. */
        error: string | null;
      }[];
    }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: rows } = await supabaseAdmin
        .from("lakehouse_query_history")
        .select(
          "id, sql, kind, status, row_count, duration_ms, cached, retries, created_at, engine, error",
        )
        .eq("user_id", userId)
        .order("id", { ascending: false })
        .limit(50);
      return { history: rows ?? [] };
    },
  );

// ── Spark ───────────────────────────────────────────────────────────────────
// A SELECT can run on the Spark engine instead of this worker: governed the
// same way, resolved to one snapshot's files, executed by a sandbox on the
// cluster, polled here until the rows land.

/** Whether the page should offer Spark at all, and where it would run. */
export const lakehouseSparkStatus = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ configured: boolean; provider: "static" | "k8s"; host: string | null }> => {
      await resolveCaller(data.access_token);
      if (!lakehouseEnabled()) return { configured: false, provider: "static", host: null };
      const { sparkEngineAvailability } = await import("@/utils/etl/sparkCluster.server");
      return sparkEngineAvailability();
    },
  );

export const startLakehouseSparkQuery = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        sql: z.string().min(1).max(50_000),
        row_cap: z.number().int().min(1).max(100_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    const userId = await resolveCaller(data.access_token);
    return startSparkQuery(userId, data.sql, { rowCap: data.row_cap });
  });

export const getLakehouseSparkQuery = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<SparkQueryView | null> => {
    const userId = await resolveCaller(data.access_token);
    return getSparkQuery(userId, data.id);
  });

export const cancelLakehouseSparkQuery = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ cancelled: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    return { cancelled: await cancelSparkQuery(userId, data.id) };
  });

// ── Statements that outlast a request (R699) ───────────────────────────────

/**
 * Run a statement from the Query editor. A quick one answers here, as
 * runLakehouseQuery does; a longer one carries on on the server and is
 * checked with getLakehouseStatement. The page chooses the id, so its Cancel
 * works before this reply arrives.
 */
export const startLakehouseStatement = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid("The run id must be a UUID"),
        sql: z.string().min(1).max(50_000),
        row_cap: z.number().int().min(1).max(100_000).optional(),
        time_zone: z
          .string()
          .max(64)
          .refine(isTimeZone, { message: "Time zone: choose one from the list." })
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<StartedStatement> => {
    const userId = await resolveCaller(data.access_token);
    return startStatementRun(userId, data.id, data.sql, {
      rowCap: data.row_cap,
      timeZone: data.time_zone,
    });
  });

export const getLakehouseStatement = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<StatementRunView | null> => {
    const userId = await resolveCaller(data.access_token);
    return getStatementRun(userId, data.id);
  });

export const cancelLakehouseStatement = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ cancelled: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    return { cancelled: await cancelStatementRun(userId, data.id) };
  });

// ── Schema lifecycle ────────────────────────────────────────────────────────

export const createLakehouseSchema = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: schemaName("Schema name"),
        description: z.string().max(500).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    const userId = await resolveCaller(data.access_token);
    if (["main", "information_schema", "pg_catalog"].includes(data.name)) {
      throw new Error("That name is reserved");
    }
    // Ownership row FIRST (unique name = the claim), engine DDL second —
    // losing the race leaves nothing to clean up.
    const { data: row, error } = await supabaseAdmin
      .from("lakehouse_schemas")
      .insert({ name: data.name, user_id: userId, description: data.description ?? null })
      .select("id")
      .single();
    if (error || !row) {
      throw new Error(
        error?.code === "23505"
          ? `Schema "${data.name}" already exists`
          : (error?.message ?? "Failed"),
      );
    }
    const c = await lakehouseConnection();
    try {
      await c.run(`CREATE SCHEMA IF NOT EXISTS ${qi(data.name)}`);
      // An owner under a customer key: the new schema's files are under that
      // key from its first write on this worker (R440); other workers sync
      // within seconds.
      await import("@/utils/lakehouse/customerKeyFiles.server")
        .then((m) => m.ensureCustomerKeySecrets(c, true))
        .catch((e) => console.warn("[lakehouse] customer key files:", (e as Error).message));
    } catch (e) {
      await supabaseAdmin.from("lakehouse_schemas").delete().eq("id", row.id);
      throw new Error(`Could not create schema in the lakehouse: ${(e as Error).message}`);
    } finally {
      c.closeSync();
    }
    auditEvent({
      userId,
      action: "lakehouse.schema.create",
      resourceType: "lakehouse_schema",
      resourceId: row.id,
      resourceName: data.name,
    });
    return { id: row.id };
  });

export const dropLakehouseSchema = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), name: schemaName("Schema") }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: row } = await supabaseAdmin
      .from("lakehouse_schemas")
      .select("id, user_id")
      .eq("name", data.name)
      .maybeSingle();
    if (!row || row.user_id !== userId) {
      throw new Error("Only the schema's owner can drop it");
    }
    // Dropping the schema drops every table in it, the ones Sheets holds a
    // table sheet's rows in too (see sheets/owned.server).
    const { sheetOwnedInSchema } = await import("@/utils/sheets/owned.server");
    const held = await sheetOwnedInSchema(data.name);
    if (held.length) {
      const named = held
        .slice(0, 3)
        .map((h) => `${h.table} (sheet "${h.owner.sheet}" in "${h.owner.workbook}")`)
        .join(", ");
      throw new Error(
        `"${data.name}" holds the rows of ${held.length} Sheets table sheet${held.length === 1 ? "" : "s"}: ${named}${held.length > 3 ? ", …" : ""}. Delete those sheets in Sheets first, or they would lose their rows.`,
      );
    }
    const c = await lakehouseConnection();
    try {
      await c.run(`DROP SCHEMA IF EXISTS ${qi(data.name)} CASCADE`);
    } finally {
      c.closeSync();
    }
    // FOUND FROM THE UI (R74). The two row deletes below dropped their error
    // and the drop reported done, so a schema whose catalog row could not be
    // removed stayed on the Lakehouse page pointing at a schema that no
    // longer existed. A row that could not be removed is said, with what is
    // already true — the schema itself is gone.
    const { error: rowErr } = await supabaseAdmin
      .from("lakehouse_schemas")
      .delete()
      .eq("id", row.id);
    if (rowErr) {
      throw new Error(
        `The schema was dropped, but its catalog entry could not be removed: ${rowErr.message}. ` +
          `It will still be listed until it is; drop it again to retry.`,
      );
    }
    const { error: grantsErr } = await supabaseAdmin
      .from("iam_resource_grants")
      .delete()
      .eq("resource_type", "lakehouse_schema")
      .eq("resource_id", row.id);
    if (grantsErr) {
      throw new Error(
        `The schema was dropped, but the grants on it could not be removed: ${grantsErr.message}. ` +
          `They name a schema that no longer exists.`,
      );
    }
    auditEvent({
      userId,
      action: "lakehouse.schema.drop",
      resourceType: "lakehouse_schema",
      resourceId: row.id,
      resourceName: data.name,
    });
    // Its materialized views go with it (R458): with the schema gone, a
    // schedule would fail on every run, with no table to say so on.
    const { forgetMatviewsFor } = await import("@/utils/lakehouse/matviews.server");
    await forgetMatviewsFor(userId, [{ schema: data.name }]);
    return { ok: true };
  });

// ── Table lifecycle + rows ──────────────────────────────────────────────────

const COLUMN_TYPES = [
  "BOOLEAN",
  "INTEGER",
  "BIGINT",
  "DOUBLE",
  "DECIMAL(18,4)",
  "VARCHAR",
  "DATE",
  "TIMESTAMP",
  // An instant, shown in the zone a statement runs in (2026-12-13).
  "TIMESTAMPTZ",
  "JSON",
] as const;

export const createLakehouseTable = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        columns: z
          .array(
            z.object({
              name: tableName("Column name"),
              type: z.enum(COLUMN_TYPES),
            }),
          )
          .min(1)
          .max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    const ddl = `CREATE TABLE ${qi(data.schema)}.${qi(data.table)} (${data.columns
      .map((col) => `${qi(col.name)} ${col.type}`)
      .join(", ")})`;
    await runLakehouseStatement(userId, ddl, { auditVia: "ui-create-table" });
    return { ok: true };
  });

/** Rows one import may pull through the app. Refused, never truncated. */
const IMPORT_MAX_ROWS = 500_000;

export const importDatasetToLakehouse = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        table_id: z.string().uuid(),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ rows: number }> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const target = allowed.find((s) => s.name === data.schema);
    if (!target) throw new Error("No access to this schema");
    // The page offers "New table" only on regular schemas. This write does not
    // go through runLakehouseStatement's guard, so the server has to say the
    // same thing, or a direct call writes into a read-only mount.
    if (target.lake_source_id || target.iceberg_catalog_id) {
      throw new Error("Data-lake mounts are read-only");
    }
    // FOUND IN R102. This is the "Import dataset" half of the "New table"
    // dialog, and it built with CREATE OR REPLACE TABLE. Given the name of a
    // table that already existed, it replaced that table's rows and columns
    // with the dataset and said "Table … ready". The other half of the same
    // dialog, Define columns, refuses an existing name. A new table is new, so
    // this now refuses too, before paging a single row out, and the write
    // below is a plain CREATE TABLE so that a race cannot replace one either.
    if (await lakehouseTableExists(data.schema, data.table)) {
      throw new Error(
        `${data.schema}.${data.table} already exists. Importing would replace its rows with ` +
          `this dataset. Pick a new name, or drop the table first if replacing it is what you mean.`,
      );
    }
    // Owner OR IAM-granted — the same rule the platform's own dataset access
    // uses, so anything the picker can list, the import can read.
    const { data: table } = await supabaseAdmin
      .from("user_data_tables")
      .select("id, name, user_id, is_sample")
      .eq("id", data.table_id)
      .maybeSingle();
    if (!table) throw new Error("Dataset not found");
    // Samples are ownerless and readable by everyone; otherwise owner or grant.
    const sharedGrant = !table.is_sample && table.user_id !== userId;
    if (sharedGrant) {
      const { data: granted } = await supabaseAdmin.rpc("has_resource_access", {
        rtype: "data_table",
        rid: data.table_id,
        uid: userId,
      });
      if (!granted) throw new Error("Dataset not found");
    }

    // Page the rows out of the platform store and CREATE TABLE AS from a
    // JSON read — types inferred by DuckDB, columns preserved.
    //
    // Through selectAllPages rather than by hand, because what this loop did
    // wrong is written to disk. It dropped the page's error — `const { data:
    // chunk }` — so a statement timeout became `break`, and the rows collected
    // so far went straight into `CREATE OR REPLACE TABLE`: an existing
    // lakehouse table silently REPLACED by a prefix of itself, then read as the
    // dataset by SQL models, widgets and training runs. It also ended on a
    // short page, which is only the end when the server returns everything it
    // is asked for, and db-max-rows belongs to whoever runs the database.
    const { scanDatasetRows } = await import("@/utils/data/datasetRows.server");
    const imported = await scanDatasetRows(data.table_id, IMPORT_MAX_ROWS);
    // Refusing beats importing a prefix: the caller can raise the ceiling, but
    // nothing downstream can tell a short table from a small one.
    if (imported.truncated) throw new Error("Dataset too large to import (500k row cap)");
    let rows = imported.rows;
    // A dataset shared BY A GRANT is imported through the same row filters and
    // column masks its owner set, not whole: reading with the service role
    // turns RLS off, so the restriction the database would apply to the
    // grantee's own JWT is re-applied here (VA-2026-10-25-08). Owned and sample
    // datasets carry no such restriction and are imported as-is.
    if (sharedGrant) {
      const { restrictSharedDataset } = await import("@/utils/data/sharedDatasets.server");
      const restricted = await restrictSharedDataset(data.table_id, userId, [], rows);
      rows = restricted.rows as Record<string, unknown>[];
    }
    if (!rows.length) throw new Error("Dataset has no rows");

    // Stage as a server-local temp file and let DuckDB's JSON reader infer
    // the columns — the one place a local file is involved, and it lives for
    // milliseconds. The path is mkdtemp-owned, never user-controlled.
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "lakehouse-import-"));
    const file = join(dir, "rows.json");
    const c = await lakehouseConnection();
    try {
      await writeFile(file, JSON.stringify(rows), "utf8");
      await c.run(
        `CREATE TABLE ${qi(data.schema)}.${qi(data.table)} AS ` +
          `SELECT * FROM read_json_auto('${file.replace(/\\/g, "/").replace(/'/g, "''")}')`,
      );
    } finally {
      c.closeSync();
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    auditEvent({
      userId,
      action: "lakehouse.import",
      resourceType: "lakehouse",
      resourceName: `${data.schema}.${data.table}`,
      detail: { source_dataset: table.name, rows: rows.length },
    });
    return { rows: rows.length };
  });

// ── Data-lake mounts ────────────────────────────────────────────────────────

export type LakeMountCandidate = { id: string; name: string; asset_count: number };

export const listLakeMountCandidates = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<{ sources: LakeMountCandidate[] }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: sources } = await supabaseAdmin
      .from("catalog_sources")
      .select("id, name, kind, user_id")
      .eq("user_id", userId)
      .eq("kind", "object_storage")
      .order("name");
    const out: LakeMountCandidate[] = [];
    for (const src of sources ?? []) {
      const { count } = await supabaseAdmin
        .from("catalog_assets")
        .select("id", { count: "exact", head: true })
        .eq("source_id", src.id)
        .eq("asset_type", "dataset");
      out.push({ id: src.id, name: src.name, asset_count: count ?? 0 });
    }
    return { sources: out };
  });

/**
 * Mount a catalog storage source as a READ-ONLY lakehouse schema: one view per
 * crawled dataset, each reading its files directly. The read_parquet /
 * read_csv calls live inside server-authored view bodies — user SQL never
 * names a path, and the mount's credential is scoped to its own bucket.
 */
export const mountLakeSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        catalog_source_id: z.string().uuid(),
        name: schemaName("Schema name"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string; views: number; skipped: number }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: src } = await supabaseAdmin
      .from("catalog_sources")
      .select("id, name, kind, user_id, credentials")
      .eq("id", data.catalog_source_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!src) throw new Error("Storage source not found");
    if (src.kind !== "object_storage")
      throw new Error("Only object-storage sources can be mounted");

    const { data: assets } = await supabaseAdmin
      .from("catalog_assets")
      .select("name, fqn, format, schema_name")
      .eq("source_id", src.id)
      .eq("asset_type", "dataset");
    if (!assets?.length) {
      throw new Error(
        "That source has no crawled datasets yet — crawl it first in the Data Catalog",
      );
    }

    const { data: row, error } = await supabaseAdmin
      .from("lakehouse_schemas")
      .insert({
        name: data.name,
        user_id: userId,
        description: `Data lake mount of "${src.name}"`,
        lake_source_id: src.id,
      })
      .select("id")
      .single();
    if (error || !row) {
      throw new Error(
        error?.code === "23505"
          ? `Schema "${data.name}" already exists`
          : (error?.message ?? "Failed"),
      );
    }

    const { loadStorageConfig } = await import("@/utils/catalog/crawler.server");
    const { ensureLakeSecrets } = await import("@/utils/lakehouse/core.server");
    const cfg = await loadStorageConfig(userId, src);
    const { assertStoragePath } = await import("@/utils/catalog/objectStore.server");
    await assertStoragePath(cfg);
    const c = await lakehouseConnection();
    let views = 0;
    let skipped = 0;
    try {
      await ensureLakeSecrets(c);
      await c.run(`CREATE SCHEMA IF NOT EXISTS ${qi(data.name)}`);
      const prefix = (cfg.prefix ?? "").replace(/^\/+|\/+$/g, "");
      for (const asset of assets) {
        // fqn is "<dir>/*.<ext>" from the crawler's grouping, and the ext can
        // carry a `.gz` tail — dlt gzips text output, so a folder of jsonl is
        // globbed `*.jsonl.gz`. Without the optional group the match failed
        // and every compressed dataset was silently skipped from the mount.
        const m = /^(.*)\/\*\.([a-z0-9]+)(?:\.gz)?$/i.exec(asset.fqn);
        const view = asset.name
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, "_")
          .slice(0, 60);
        if (!m || !TABLE_NAME.test(view)) {
          skipped++;
          continue;
        }
        const [, dir, fmt] = m;
        const reader =
          fmt === "parquet"
            ? "read_parquet"
            : fmt === "csv"
              ? "read_csv_auto"
              : ["ndjson", "json"].includes(fmt)
                ? "read_json_auto"
                : null;
        if (!reader) {
          skipped++;
          continue;
        }
        const scheme = cfg.provider === "azure" ? "az" : "s3";
        const glob = `${scheme}://${cfg.bucket}/${[prefix, dir].filter(Boolean).join("/")}/*`;
        try {
          await c.run(
            `CREATE OR REPLACE VIEW ${qi(data.name)}.${qi(view)} AS ` +
              `SELECT * FROM ${reader}('${glob.replace(/'/g, "''")}')`,
          );
          views++;
        } catch {
          skipped++;
        }
      }
    } catch (e) {
      await supabaseAdmin.from("lakehouse_schemas").delete().eq("id", row.id);
      throw new Error(`Could not mount: ${(e as Error).message}`);
    } finally {
      c.closeSync();
    }
    auditEvent({
      userId,
      action: "lakehouse.lake.mount",
      resourceType: "lakehouse_schema",
      resourceId: row.id,
      resourceName: data.name,
      detail: { source: src.name, views, skipped },
    });
    return { id: row.id, views, skipped };
  });

// ── Performance surfaces ────────────────────────────────────────────────────

/**
 * Set (or clear) a table's partition keys. Partitioning is the biggest
 * scan-reduction lever we have: DuckLake writes one file set per partition
 * value, and a query filtering on that column opens only the matching files.
 * A key may go through a transform (R457): day(ts) writes a file set per day
 * where ts itself would write one per instant, bucket(16, id) spreads a
 * high-cardinality id over sixteen. `columns` is the older form, each one a
 * key on the column's value.
 */
export const setLakehousePartitioning = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        columns: z.array(columnName("Partition key")).max(MAX_PARTITION_KEYS).optional(),
        keys: z
          .array(
            z.object({
              column: columnName("Partition key"),
              transform: z.enum(PARTITION_TRANSFORMS),
              buckets: z.number().int().optional(),
            }),
          )
          .max(MAX_PARTITION_KEYS)
          .optional(),
      })
      .parse(input),
  )
  .handler(
    async ({ data }): Promise<{ partitioned_by: string[]; partition_keys: PartitionKey[] }> => {
      const userId = await resolveCaller(data.access_token);
      const allowed = await accessibleSchemas(userId);
      const schemaRow = allowed.find((sch) => sch.name === data.schema);
      if (!schemaRow) throw new Error("No access to this schema");
      if (schemaRow.lake_source_id || schemaRow.iceberg_catalog_id) {
        throw new Error("Data-lake mounts are read-only — partitioning belongs to the source");
      }
      const keys: PartitionKey[] =
        data.keys ?? (data.columns ?? []).map((column) => ({ column, transform: "identity" }));
      const c = await lakehouseConnection();
      try {
        const target = `${qi(data.schema)}.${qi(data.table)}`;
        if (keys.length) {
          const types = new Map(
            (
              await (
                await c.run(
                  `SELECT column_name, data_type FROM information_schema.columns
                   WHERE table_catalog = 'lake' AND table_schema = '${data.schema}' AND table_name = '${data.table}'`,
                )
              ).getRows()
            ).map((r) => [String(r[0]), String(r[1])]),
          );
          // The engine accepts year() of a VARCHAR and means nothing by it
          // (measured), so every key is checked against its column's type here.
          for (const key of keys) {
            const bad = partitionKeyError(key, types.get(key.column));
            if (bad) throw new Error(bad);
          }
          await c.run(
            `ALTER TABLE ${target} SET PARTITIONED BY (${keys.map(partitionKeySql).join(", ")})`,
          );
        } else {
          await c.run(`ALTER TABLE ${target} RESET PARTITIONED BY`);
        }
        const now = await readPartitionKeys(c, data.schema, data.table);
        auditEvent({
          userId,
          action: "lakehouse.partitioning",
          resourceType: "lakehouse_schema",
          resourceId: schemaRow.id,
          resourceName: `${data.schema}.${data.table}`,
          detail: { partitioned_by: describePartitionKeys(now) },
        });
        return {
          partitioned_by: describePartitionKeys(now),
          partition_keys: now.filter((k) => !k.unknown),
        };
      } finally {
        c.closeSync();
      }
    },
  );

/**
 * How many partitions a spec would cut the table into today, and how big each
 * would be, so the dialog can say so before the spec is set (R457: a spec
 * that made ~330 partitions of a 498-row table turned a re-insert into
 * minutes of uploads). Counts are whole-table, so a reader under someone
 * else's policy gets no numbers, and a mount gets none either.
 */
export const estimateLakehousePartitioning = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        keys: z
          .array(
            z.object({
              column: columnName("Partition key"),
              transform: z.enum(PARTITION_TRANSFORMS),
              buckets: z.number().int().optional(),
            }),
          )
          .min(1)
          .max(MAX_PARTITION_KEYS),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<PartitionEstimate | null> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((sch) => sch.name === data.schema);
    if (!schemaRow || schemaRow.lake_source_id || schemaRow.iceberg_catalog_id) return null;
    const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
    if (await policedReadRefusal(userId, data.schema, data.table, "a partition estimate")) {
      return null;
    }
    const c = await lakehouseConnection();
    try {
      const types = new Map(
        (
          await (
            await c.run(
              `SELECT column_name, data_type FROM information_schema.columns
               WHERE table_catalog = 'lake' AND table_schema = '${data.schema}' AND table_name = '${data.table}'`,
            )
          ).getRows()
        ).map((r) => [String(r[0]), String(r[1])]),
      );
      if (data.keys.some((k) => partitionKeyError(k, types.get(k.column)))) return null;
      const [counts] = await (
        await c.run(partitionEstimateSql(data.schema, data.table, data.keys))
      ).getRows();
      const [size] = await (
        await c.run(
          `SELECT coalesce(sum(ti.file_size_bytes), 0)::BIGINT
           FROM ducklake_table_info('lake') ti
           JOIN __ducklake_metadata_lake.ducklake_schema sc
             ON sc.schema_id = ti.schema_id AND sc.end_snapshot IS NULL
           WHERE sc.schema_name = '${data.schema}' AND ti.table_name = '${data.table}'`,
        )
      ).getRows();
      return {
        rows: Number(counts?.[0] ?? 0),
        partitions: Number(counts?.[1] ?? 0),
        bytes: Number(size?.[0] ?? 0),
      };
    } finally {
      c.closeSync();
    }
  });

/**
 * The rows one snapshot changed in a table, and how many of each kind (R457):
 * DuckLake's change feed, which the statement guard refuses as a table
 * function. A change feed returns rows as they were, the before-image of an
 * update included, so a table under someone else's policy is refused rather
 * than shown unfiltered; its owner reads it whole.
 */
export const getLakehouseTableChanges = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        snapshot: z.number().int().min(0),
        row_cap: z.number().int().min(1).max(10_000).default(200),
      })
      .parse(input),
  )
  .handler(
    async ({ data }): Promise<{ result: LakehouseResult; counts: Record<string, number> }> => {
      const userId = await resolveCaller(data.access_token);
      const allowed = await accessibleSchemas(userId);
      const schemaRow = allowed.find((sch) => sch.name === data.schema);
      if (!schemaRow) throw new Error("No access to this schema");
      if (schemaRow.lake_source_id || schemaRow.iceberg_catalog_id) {
        throw new Error("A mount has no change feed: its rows are its source's.");
      }
      const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
      const refusal = await policedReadRefusal(userId, data.schema, data.table, "a change feed");
      if (refusal) throw new Error(refusal);
      const { runServerRead } = await import("@/utils/lakehouse/core.server");
      const c = await lakehouseConnection();
      try {
        const identity = await (await c.run(tableIdentitySql(data.schema, data.table))).getRows();
        const current = identity.find((r) => r[3] === true);
        if (!current) throw new Error("Table not found");
        const since = current[2] === null ? 0 : Number(current[2]);
        if (data.snapshot < since) {
          throw new Error(
            `Snapshot ${data.snapshot} is from before ${data.schema}.${data.table} had this name (snapshot ${since}); the change feed starts there.`,
          );
        }
        const counts: Record<string, number> = {};
        for (const r of await (
          await c.run(changeCountsSql(data.schema, data.table, data.snapshot))
        ).getRows()) {
          counts[String(r[0])] = Number(r[1]);
        }
        const result = await runServerRead(
          c,
          changeFeedSql({
            schema: data.schema,
            table: data.table,
            snapshot: data.snapshot,
            rowCap: data.row_cap,
          }),
          { rowCap: data.row_cap },
        );
        auditEvent({
          userId,
          action: "lakehouse.changes",
          resourceType: "lakehouse_schema",
          resourceId: schemaRow.id,
          resourceName: `${data.schema}.${data.table}`,
          detail: { snapshot: data.snapshot, counts },
        });
        return { result, counts };
      } finally {
        c.closeSync();
      }
    },
  );

// ── Layout: clustering and the advisor ──────────────────────────────────────

const layoutInput = z.object({
  access_token: z.string().min(1),
  schema: schemaName("Schema"),
  table: tableName("Table name"),
});

/**
 * What the table's files look like and what to do about it: files and
 * sizes, how many files a lookup on each column opens (from DuckLake's own
 * per-file statistics), which columns this week's queries filtered on, and
 * the advice those two signals add up to.
 */
export const getLakehouseLayout = createServerFn({ method: "POST" })
  .validator((input: unknown) => layoutInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    if (!allowed.some((s) => s.name === data.schema)) throw new Error("No access to this schema");
    const { readTableLayout } = await import("@/utils/lakehouse/layout.server");
    const c = await lakehouseConnection();
    try {
      return await readTableLayout(c, data.schema, data.table);
    } finally {
      c.closeSync();
    }
  });

/**
 * Rewrite a table's files in key order — one transaction, rolled back whole
 * on any failure — and remember the keys so the badge, the advisor and the
 * maintenance pass know the table is clustered. Where partitioning decides
 * which file a new row goes to, this decides the order of what is there.
 */
export const rewriteLakehouseLayout = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    layoutInput
      .extend({
        columns: z.array(columnName("Cluster key")).min(1).max(4),
        /** Per-file target; omitted = the platform default. Not capped. */
        target_file_mb: z.number().positive().optional(),
        keep_clustered: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((sch) => sch.name === data.schema);
    if (!schemaRow) throw new Error("No access to this schema");
    if (schemaRow.lake_source_id || schemaRow.iceberg_catalog_id) {
      throw new Error("Data-lake mounts are read-only — their layout belongs to the source");
    }
    const layout = await import("@/utils/lakehouse/layout.server");
    const targetBytes = data.target_file_mb
      ? Math.round(data.target_file_mb * 1024 * 1024)
      : layout.defaultTargetFileBytes();
    const c = await lakehouseConnection();
    try {
      const result = await layout.rewriteClustered(c, {
        schema: data.schema,
        table: data.table,
        keys: data.columns,
        targetBytes,
      });
      await layout.saveLayoutRow({
        schema: data.schema,
        table: data.table,
        keys: data.columns,
        targetBytes: data.target_file_mb ? targetBytes : null,
        keepClustered: data.keep_clustered,
        userId,
        result,
        error: null,
      });
      auditEvent({
        userId,
        action: "lakehouse.layout.rewrite",
        resourceType: "lakehouse_schema",
        resourceId: schemaRow.id,
        resourceName: `${data.schema}.${data.table}`,
        detail: {
          clustered_by: data.columns,
          keep_clustered: data.keep_clustered,
          target_file_bytes: targetBytes,
          files_before: result.files_before,
          files_after: result.files_after,
          rows: result.rows,
          ms: result.ms,
          touched_before: result.touched_before,
          touched_after: result.touched_after,
        },
      });
      return { ...result, clustered_by: data.columns };
    } finally {
      c.closeSync();
    }
  });

/** Forget a table's cluster keys: the files stay as they are, maintenance merges them again. */
export const clearLakehouseLayout = createServerFn({ method: "POST" })
  .validator((input: unknown) => layoutInput.parse(input))
  .handler(async ({ data }): Promise<{ clustered_by: string[] }> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((sch) => sch.name === data.schema);
    if (!schemaRow) throw new Error("No access to this schema");
    await supabaseAdmin
      .from("lakehouse_table_layouts")
      .delete()
      .eq("schema_name", data.schema)
      .eq("table_name", data.table);
    // A clustered rewrite also recorded the keys as DuckLake's own sort
    // order (R457); clearing the layout clears that too. A mount has none.
    if (!schemaRow.lake_source_id && !schemaRow.iceberg_catalog_id) {
      const c = await lakehouseConnection();
      try {
        const { resetSortOrder } = await import("@/utils/lakehouse/layout.server");
        await resetSortOrder(c, data.schema, data.table);
      } finally {
        c.closeSync();
      }
    }
    auditEvent({
      userId,
      action: "lakehouse.layout.clear",
      resourceType: "lakehouse_schema",
      resourceId: schemaRow.id,
      resourceName: `${data.schema}.${data.table}`,
      detail: {},
    });
    return { clustered_by: [] };
  });

export type LakehouseProfile = {
  plan: string;
  /** Data files the scans opened (lib/lakehouseProfile: never DuckDB's rows_scanned, R605). */
  files_read: number | null;
  /** Rows the scans passed on after their pushed-down filters. */
  scan_rows: number | null;
  /** The plan's own Total Time, so the header agrees with the plan under it. */
  latency_ms: number | null;
  result_rows: number | null;
};

/**
 * EXPLAIN ANALYZE for one statement: the plan the engine chose plus what it
 * actually cost. This is how a user learns that a query read every file
 * because it did not filter on the partition key — the difference between
 * "it's slow" and a fix.
 */
export const profileLakehouseQuery = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), sql: z.string().min(1).max(50_000) }).parse(input),
  )
  .handler(async ({ data }): Promise<LakehouseProfile> => {
    const userId = await resolveCaller(data.access_token);
    const { classifyStatement, selectReferencedSchemas, assertSchemasAllowed, stripSqlComments } =
      await import("@/utils/lakehouse/core.server");
    // Profiling a write would EXECUTE it; only reads may be analysed.
    const classified = classifyStatement(data.sql);
    if (classified.kind !== "select") {
      throw new Error("Only SELECT statements can be profiled — a write would have to run");
    }
    const allowed = await accessibleSchemas(userId);
    const c = await lakehouseConnection();
    try {
      assertSchemasAllowed(await selectReferencedSchemas(c, data.sql), allowed);
      // Your own SQL functions, as the statement itself would have them.
      const { registerFunctionsFor } = await import("@/utils/lakehouse/userFunctions.server");
      await registerFunctionsFor(c, userId, data.sql);
      // Remote functions (SQL round 6) are answered between a statement's
      // passes; EXPLAIN ANALYZE runs it once, where they would answer nothing.
      const { refuseRemoteFunctionsIn } = await import("@/utils/lakehouse/remoteFunctions.server");
      await refuseRemoteFunctionsIn(
        c,
        userId,
        data.sql,
        (named) =>
          `Explain cannot run a statement that calls remote functions (${named}): it runs the statement once, without their answers. Run the statement itself to see its rows and timing.`,
      );
      const clean = stripSqlComments(data.sql).replace(/;\s*$/, "");
      const textRows = await (await c.run(`EXPLAIN ANALYZE ${clean}`)).getRows();
      const plan = textRows.map((r) => String(r[r.length - 1])).join("\n");

      const { profileFigures, planTotalMs } = await import("@/lib/lakehouseProfile");
      let figures: ReturnType<typeof profileFigures> = {
        files_read: null,
        scan_rows: null,
        result_rows: null,
      };
      try {
        await c.run("SET enable_profiling='json'");
        const jsonRows = await (await c.run(`EXPLAIN ANALYZE ${clean}`)).getRows();
        figures = profileFigures(JSON.parse(String(jsonRows[0][jsonRows[0].length - 1])));
      } catch {
        // Plan text alone is still worth showing.
      } finally {
        // Setting enable_profiling to false is a parser error ("Unrecognized
        // print format false"); it was caught and ignored, leaving profiling on
        // for the rest of this connection's life.
        await c.run("PRAGMA disable_profiling").catch(() => {});
      }
      auditEvent({
        userId,
        action: "lakehouse.profile",
        resourceType: "lakehouse",
        resourceName: "EXPLAIN ANALYZE",
        detail: {
          files_read: figures.files_read ?? undefined,
          scan_rows: figures.scan_rows ?? undefined,
        },
      });
      return { plan, ...figures, latency_ms: planTotalMs(plan) };
    } finally {
      c.closeSync();
    }
  });

// ── Row and column security ─────────────────────────────────────────────────

export type LakehousePolicy = {
  row_filter: string | null;
  masked_columns: string[];
  mask_style: "null" | "hash";
};

/**
 * Read the policy on a table. Only the schema OWNER may read it — showing a
 * grantee the filter would tell them precisely what they are being denied,
 * which is the one thing a security policy should not volunteer.
 */
export const getLakehousePolicy = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<LakehousePolicy | null> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((sch) => sch.name === data.schema);
    if (!schemaRow || schemaRow.user_id !== userId) return null;
    const { data: row } = await supabaseAdmin
      .from("lakehouse_table_policies")
      .select("row_filter, masked_columns, mask_style")
      .eq("user_id", userId)
      .eq("schema_name", data.schema)
      .eq("table_name", data.table)
      .maybeSingle();
    if (!row) return null;
    return {
      row_filter: row.row_filter,
      masked_columns: row.masked_columns ?? [],
      mask_style: (row.mask_style as "null" | "hash") ?? "null",
    };
  });

/**
 * Create, update or clear a table's security policy. The filter is validated
 * by running it through the engine's parser against the real table before it
 * is stored — a policy that fails to parse would otherwise be discovered by
 * blocking every reader, which is the worst possible time to find out.
 */
export const setLakehousePolicy = createServerFn({ method: "POST" })
  .validator((input: unknown) => TablePolicyInput.parse(input))
  .handler(async ({ data }): Promise<LakehousePolicy | null> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    const schemaRow = allowed.find((sch) => sch.name === data.schema);
    if (!schemaRow) throw new Error("No access to this schema");
    if (schemaRow.user_id !== userId) {
      throw new Error("Only the schema owner can set a security policy");
    }
    if (schemaRow.lake_source_id || schemaRow.iceberg_catalog_id) {
      throw new Error("Data-lake mounts are read-only — secure the source instead");
    }

    const filter = data.row_filter?.trim() || null;
    let masked = data.masked_columns;

    // A hidden column is any column the table has, by its own name (R677;
    // src/lib/lakehousePolicyInput.ts says why), so each is checked here and
    // kept as the table spells it.
    if (masked.length) {
      const c = await lakehouseConnection();
      try {
        const columns = (
          await (
            await c.run(
              `SELECT column_name FROM information_schema.columns
               WHERE table_catalog = 'lake' AND table_schema = '${data.schema}' AND table_name = '${data.table}'`,
            )
          ).getRows()
        ).map((r) => String(r[0]));
        const { names, unknown } = matchColumns(masked, columns);
        if (unknown.length) {
          throw new Error(
            `Columns they can't read: ${data.schema}.${data.table} has no column ${unknown.map((m) => `"${m}"`).join(", ")}`,
          );
        }
        masked = names;
      } finally {
        c.closeSync();
      }
    }
    const cleared = !filter && masked.length === 0;

    if (filter) {
      // Validate against the real table, with the placeholders bound to a
      // sample identity so the expression is complete.
      const { assertSafeRowFilter, bindFilterPlaceholders } =
        await import("@/utils/lakehouse/policies.server");
      const bound = bindFilterPlaceholders(filter, { id: userId, email: "probe@example.com" });
      const c = await lakehouseConnection();
      try {
        // Only the table's own columns — a subquery, another table or a table
        // function would read another tenant's schema on the shared engine
        // (VA-2026-10-25-01).
        await assertSafeRowFilter(c, data.schema, data.table, bound);
        await c.run(`SELECT 1 FROM ${qi(data.schema)}.${qi(data.table)} WHERE (${bound}) LIMIT 0`);
      } catch (e) {
        throw new Error(`That row filter is not valid on this table: ${(e as Error).message}`);
      } finally {
        c.closeSync();
      }
    }

    if (cleared) {
      await supabaseAdmin
        .from("lakehouse_table_policies")
        .delete()
        .eq("user_id", userId)
        .eq("schema_name", data.schema)
        .eq("table_name", data.table);
    } else {
      const { error } = await supabaseAdmin.from("lakehouse_table_policies").upsert(
        {
          user_id: userId,
          schema_name: data.schema,
          table_name: data.table,
          row_filter: filter,
          masked_columns: masked,
          mask_style: data.mask_style,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,schema_name,table_name" },
      );
      if (error) throw new Error(error.message);
    }

    auditEvent({
      userId,
      action: "lakehouse.policy",
      resourceType: "lakehouse_schema",
      resourceId: schemaRow.id,
      resourceName: `${data.schema}.${data.table}`,
      detail: {
        cleared: cleared || undefined,
        row_filter: filter ?? undefined,
        masked_columns: masked.length ? masked : undefined,
        mask_style: masked.length ? data.mask_style : undefined,
      },
    });

    if (cleared) return null;
    return {
      row_filter: filter,
      masked_columns: masked,
      mask_style: data.mask_style,
    };
  });

// ── Policies by tag ─────────────────────────────────────────────────────────
// One rule an owner writes once: mask every column carrying a tag, or filter
// every table carrying one. Tags live in the Data Catalog (on the asset and on
// its columns); the rule is folded into the per-table policy at read time.

export type LakehouseTagPolicy = {
  id: string;
  tag: string;
  scope: "column" | "table";
  mask_style: "null" | "hash";
  row_filter: string | null;
  description: string | null;
  updated_at: string;
};

const TAG = POLICY_TAG;

export const listLakehouseTagPolicies = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<LakehouseTagPolicy[]> => {
    const userId = await resolveCaller(data.access_token);
    const { data: rows } = await supabaseAdmin
      .from("lakehouse_tag_policies")
      .select("id, tag, scope, mask_style, row_filter, description, updated_at")
      .eq("user_id", userId)
      .order("tag");
    return (rows ?? []).map((r) => ({
      id: r.id,
      tag: r.tag,
      scope: r.scope as "column" | "table",
      mask_style: (r.mask_style as "null" | "hash") ?? "null",
      row_filter: r.row_filter ?? null,
      description: r.description ?? null,
      updated_at: r.updated_at,
    }));
  });

/**
 * Create or update a tag rule. A table rule's filter is validated against
 * every table currently carrying the tag, the way a table policy's filter is
 * validated against its table — so a typo bounces here, not off every reader
 * of every tagged table at once. A tag nothing carries yet is accepted: the
 * rule waits for the tag.
 */
export const setLakehouseTagPolicy = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        tag: z.string().trim().regex(TAG, POLICY_TAG_RULE),
        scope: z.enum(["column", "table"]),
        mask_style: z.enum(["null", "hash"]).optional(),
        row_filter: z.string().max(4000).nullable().optional(),
        description: z.string().max(400).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<LakehouseTagPolicy> => {
    const userId = await resolveCaller(data.access_token);
    const tag = data.tag.trim().toLowerCase();
    const filter = data.scope === "table" ? data.row_filter?.trim() || null : null;
    if (data.scope === "table" && !filter) {
      throw new Error(
        "A table rule needs the rows they can see — a condition over the table's columns.",
      );
    }
    if (filter) {
      const { assertSafeRowFilter, bindFilterPlaceholders, lakehouseAssetTags } =
        await import("@/utils/lakehouse/policies.server");
      const { normalizeTag } = await import("@/lib/tagPolicies");
      // Every lakehouse table of this owner that carries the tag today —
      // compared the way enforcement compares, so "Restricted" on the asset
      // is checked by a rule on "restricted".
      const owned = (await accessibleSchemas(userId)).filter((s) => s.user_id === userId);
      const { data: assets } = await supabaseAdmin
        .from("catalog_assets")
        .select("schema_name, name, tags")
        .eq("user_id", userId)
        .eq("asset_type", "table");
      const candidates = (assets ?? [])
        .filter(
          (a) =>
            owned.some((s) => s.name === a.schema_name) &&
            (a.tags ?? []).some((t) => normalizeTag(t) === tag),
        )
        .map((a) => ({ schema: String(a.schema_name), table: String(a.name) }));
      const tagged = await lakehouseAssetTags([userId], candidates);
      const bound = bindFilterPlaceholders(filter, { id: userId, email: "probe@example.com" });
      const c = await lakehouseConnection();
      try {
        // The shape check parses the filter and needs no real table, so it runs
        // even when nothing carries the tag yet — a filter cannot reference a
        // subquery, another table or a table function, which on the shared
        // engine would read another tenant's schema (VA-2026-10-25-01).
        await assertSafeRowFilter(c, "lake_probe", "t", bound);
        for (const t of tagged.values()) {
          try {
            await c.run(`SELECT 1 FROM ${qi(t.schema)}.${qi(t.table)} WHERE (${bound}) LIMIT 0`);
          } catch (e) {
            throw new Error(
              `That row filter is not valid on ${t.schema}.${t.table}, which carries "${tag}": ${(e as Error).message}`,
            );
          }
        }
      } finally {
        c.closeSync();
      }
    }
    const { data: row, error } = await supabaseAdmin
      .from("lakehouse_tag_policies")
      .upsert(
        {
          user_id: userId,
          tag,
          scope: data.scope,
          mask_style: data.scope === "column" ? (data.mask_style ?? "null") : "null",
          row_filter: filter,
          description: data.description?.trim() || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,tag,scope" },
      )
      .select("id, tag, scope, mask_style, row_filter, description, updated_at")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Could not save the rule");
    auditEvent({
      userId,
      action: "lakehouse.tag_policy",
      resourceType: "lakehouse_tag_policy",
      resourceId: row.id,
      resourceName: `${data.scope}:${tag}`,
      detail: {
        scope: data.scope,
        mask_style: data.scope === "column" ? row.mask_style : undefined,
        row_filter: filter ?? undefined,
      },
    });
    return {
      id: row.id,
      tag: row.tag,
      scope: row.scope as "column" | "table",
      mask_style: (row.mask_style as "null" | "hash") ?? "null",
      row_filter: row.row_filter ?? null,
      description: row.description ?? null,
      updated_at: row.updated_at,
    };
  });

export const deleteLakehouseTagPolicy = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ deleted: boolean }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: gone } = await supabaseAdmin
      .from("lakehouse_tag_policies")
      .delete()
      .eq("id", data.id)
      .eq("user_id", userId)
      .select("id, tag, scope")
      .maybeSingle();
    if (gone) {
      auditEvent({
        userId,
        action: "lakehouse.tag_policy.delete",
        resourceType: "lakehouse_tag_policy",
        resourceId: gone.id,
        resourceName: `${gone.scope}:${gone.tag}`,
      });
    }
    return { deleted: Boolean(gone) };
  });

// ── Materialized views ──────────────────────────────────────────────────────

export type LakehouseMatview = {
  id: string;
  schema_name: string;
  table_name: string;
  sql: string;
  schedule: "manual" | "hourly" | "daily" | "weekly";
  is_active: boolean;
  next_run_at: string | null;
  last_refreshed_at: string | null;
  last_status: "ok" | "error" | null;
  last_error: string | null;
  last_duration_ms: number | null;
  last_row_count: number | null;
  is_owner: boolean;
};

/** Every materialized view in a schema the caller can reach. */
export const listLakehouseMatviews = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<LakehouseMatview[]> => {
    const userId = await resolveCaller(data.access_token);
    const allowed = await accessibleSchemas(userId);
    if (!allowed.length) return [];
    const { data: rows } = await supabaseAdmin
      .from("lakehouse_materialized_views")
      .select("*")
      .in(
        "schema_name",
        allowed.map((sch) => sch.name),
      )
      .order("schema_name")
      .order("table_name");
    return (rows ?? []).map((r) => ({
      id: r.id,
      schema_name: r.schema_name,
      table_name: r.table_name,
      sql: r.sql,
      schedule: r.schedule as LakehouseMatview["schedule"],
      is_active: r.is_active,
      next_run_at: r.next_run_at,
      last_refreshed_at: r.last_refreshed_at,
      last_status: r.last_status as "ok" | "error" | null,
      last_error: r.last_error,
      last_duration_ms: r.last_duration_ms,
      last_row_count: r.last_row_count === null ? null : Number(r.last_row_count),
      is_owner: r.user_id === userId,
    }));
  });

/**
 * Save a SELECT as a materialized view and build it once immediately — a view
 * that exists but holds nothing until its first schedule fires would look
 * broken.
 */
export const saveLakehouseMatview = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        sql: z.string().min(1).max(50_000),
        schedule: z.enum(["manual", "hourly", "daily", "weekly"]),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string; rows: number | null; error?: string }> => {
    const userId = await resolveCaller(data.access_token);
    const { saveMatviewForUser } = await import("@/utils/lakehouse/matviews.server");
    return saveMatviewForUser(userId, data, "save");
  });

/**
 * Refresh one view now: left as it is when nothing it reads changed, the new
 * rows appended when that is provably the same answer, rebuilt otherwise
 * (matviewPlan.ts). `full` rebuilds whatever the plan says.
 */
export const refreshLakehouseMatview = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid(),
        full: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{
      rows: number | null;
      error?: string;
      ms: number;
      mode?: "skip" | "append" | "rebuild";
      why?: string;
      appended?: number;
    }> => {
      const userId = await resolveCaller(data.access_token);
      const { data: row } = await supabaseAdmin
        .from("lakehouse_materialized_views")
        .select("*")
        .eq("id", data.id)
        .single();
      if (!row) throw new Error("No such materialized view");
      if (row.user_id !== userId) throw new Error("Only its owner can refresh this view");
      const { refreshMaterializedView } = await import("@/utils/lakehouse/matviews.server");
      const res = await refreshMaterializedView(row as never, "manual", { full: data.full });
      return {
        rows: res.rows ?? null,
        error: res.error,
        ms: res.ms,
        mode: res.mode,
        why: res.why,
        appended: res.appended,
      };
    },
  );

/**
 * Forget a materialized view. The TABLE is left in place: it is an ordinary
 * lakehouse table, and silently deleting data because a schedule was removed
 * would be the wrong default. Drop it from the table view if you want it gone.
 */
export const deleteLakehouseMatview = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: row } = await supabaseAdmin
      .from("lakehouse_materialized_views")
      .select("id, user_id, schema_name, table_name")
      .eq("id", data.id)
      .single();
    if (!row) throw new Error("No such materialized view");
    if (row.user_id !== userId) throw new Error("Only its owner can remove this view");
    // A removal whose row delete fails is a view that keeps refreshing on its
    // schedule (R74): say so instead of reporting it removed.
    const { error: delErr } = await supabaseAdmin
      .from("lakehouse_materialized_views")
      .delete()
      .eq("id", data.id);
    if (delErr) {
      throw new Error(
        `Could not remove the materialized view: ${delErr.message}. It is still defined and will still refresh on its schedule.`,
      );
    }
    auditEvent({
      userId,
      action: "lakehouse.matview.delete",
      resourceType: "lakehouse_matview",
      resourceId: data.id,
      resourceName: `${row.schema_name}.${row.table_name}`,
      detail: { table_kept: true },
    });
    return { ok: true };
  });

/**
 * Does the catalog still describe data that exists?
 *
 * Separate from getLakehouseOverview on purpose. The overview runs on every
 * page load and must stay fast; this lists the object store, so it is asked for
 * rather than assumed. It also must never be the reason the Lakehouse page
 * fails to render — hence the report's own `error` field instead of a throw.
 *
 * Scoped to the caller's accessible schemas, so it cannot be used to enumerate
 * a lake someone else owns.
 */
export const getLakehouseIntegrity = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const userId = await resolveCaller(data.access_token);
    if (!lakehouseEnabled()) {
      return { ok: true, checked: 0, issues: [], truncated: false };
    }
    const allowed = new Set((await accessibleSchemas(userId)).map((s) => s.name));
    const { lakehouseIntegrity } = await import("./lakehouse/integrity.server");
    const report = await lakehouseIntegrity();
    return { ...report, issues: report.issues.filter((i) => allowed.has(i.schema)) };
  });
