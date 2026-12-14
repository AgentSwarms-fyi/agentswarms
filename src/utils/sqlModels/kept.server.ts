// Building SQL models that keep their table between builds, and deciding when
// a model kept fresh needs a build (SQL round 3, 2026-12-13). The statements
// come from src/lib/sqlModelIncremental.ts; this runs them on the lakehouse.
import type { DuckDBConnection } from "@duckdb/node-api";

import {
  columnsChanged,
  historyBuildSql,
  historyCreateSql,
  incrementalSourceSql,
  incrementalWriteSql,
  keptTableProblem,
  type KeptTableSpec,
  type SourceColumn,
} from "@/lib/sqlModelIncremental";
import { qi } from "@/lib/sqlModels";

export type KeptModel = {
  materialization: "incremental" | "history";
  unique_key: string[];
  updated_column: string | null;
  lookback_hours: number;
};

export type KeptBuild = {
  /** The table was made by this build (first build, or a full rebuild). */
  created: boolean;
  /** Rows the incremental write added or changed, when the engine says. */
  changed: number | null;
};

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function specOf(model: KeptModel): KeptTableSpec {
  return {
    uniqueKey: model.unique_key ?? [],
    updatedColumn: model.updated_column ?? null,
    lookbackHours: model.lookback_hours ?? 0,
  };
}

async function describeColumns(c: DuckDBConnection, sql: string): Promise<SourceColumn[]> {
  const rows = await (await c.run(`DESCRIBE ${sql}`)).getRows();
  return rows.map((r) => ({ name: String(r[0]), type: String(r[1]) }));
}

/**
 * Build an incremental or history model. Throws a message for the build's
 * result when the spec or the SELECT's shape cannot work; nothing is written
 * then. `exists` says whether the model's table is there (and is the
 * model's: the caller has checked).
 */
export async function buildKept(
  c: DuckDBConnection,
  args: { model: KeptModel; target: string; body: string; exists: boolean; fullRefresh: boolean },
): Promise<KeptBuild> {
  const { model, target, body } = args;
  const spec = specOf(model);
  const columns = await describeColumns(c, `SELECT * FROM (${body}) AS s`);
  const problem = keptTableProblem(model.materialization, columns, spec);
  if (problem) throw new Error(problem);

  if (model.materialization === "history") {
    // One current version per key needs one source row per key.
    const keys = spec.uniqueKey.map(qi).join(", ");
    const dup = await (
      await c.run(`SELECT ${keys} FROM (${body}) AS s GROUP BY ${keys} HAVING count(*) > 1 LIMIT 1`)
    ).getRows();
    if (dup.length) {
      const example = spec.uniqueKey.map((k, i) => `${k} = ${String(dup[0]![i])}`).join(", ");
      throw new Error(
        `The SELECT returns some keys more than once (for example ${example}); a history model needs one row per key.`,
      );
    }
  }

  let exists = args.exists;
  if (exists && args.fullRefresh) {
    await c.run(`DROP TABLE ${target}`);
    exists = false;
  }
  if (!exists) {
    await c.run(
      model.materialization === "history"
        ? historyCreateSql(target, body, spec)
        : `CREATE TABLE ${target} AS ${body}`,
    );
    return { created: true, changed: null };
  }

  const targetColumns = await describeColumns(c, `SELECT * FROM ${target}`);
  if (
    model.materialization === "history" &&
    !["valid_from", "valid_to", "is_current"].every((n) => targetColumns.some((t) => t.name === n))
  ) {
    throw new Error(
      "The table was built without history columns (as a plain table). Rebuild it in full to start keeping every version.",
    );
  }
  const drift = columnsChanged(columns, targetColumns, model.materialization);
  if (drift) throw new Error(drift);

  if (model.materialization === "incremental") {
    const rows = await (
      await c.run(
        incrementalWriteSql(target, columns, spec, incrementalSourceSql(body, target, spec)),
      )
    ).getRows();
    return { created: false, changed: rows.length ? Number(rows[0]![0]) : null };
  }
  await c.run("BEGIN TRANSACTION");
  try {
    for (const sql of historyBuildSql(target, columns, spec, body)) await c.run(sql);
    await c.run("COMMIT");
  } catch (e) {
    await c.run("ROLLBACK").catch(() => undefined);
    throw e;
  }
  return { created: false, changed: null };
}

/** The newest snapshot of the lakehouse. */
export async function newestSnapshot(c: DuckDBConnection): Promise<number> {
  const rows = await (
    await c.run("SELECT coalesce(max(snapshot_id), 0)::BIGINT FROM lake.snapshots()")
  ).getRows();
  return Number(rows[0]?.[0] ?? 0);
}

/**
 * Whether any of these tables changed after `snapshot`: the question a model
 * kept fresh asks before it builds. Null `snapshot` (never built) is a yes.
 */
export async function upstreamChangedSince(
  c: DuckDBConnection,
  tables: { schema: string; table: string }[],
  snapshot: number | null,
): Promise<boolean> {
  if (snapshot === null) return true;
  if (!tables.length) return false;
  const pairs = tables
    .map((t) => `(sc.schema_name = ${lit(t.schema)} AND t.table_name = ${lit(t.table)})`)
    .join(" OR ");
  const ids = (
    await (
      await c.run(
        `SELECT t.table_id::VARCHAR FROM __ducklake_metadata_lake.ducklake_table t ` +
          `JOIN __ducklake_metadata_lake.ducklake_schema sc ON sc.schema_id = t.schema_id ` +
          `AND sc.end_snapshot IS NULL WHERE t.end_snapshot IS NULL AND (${pairs})`,
      )
    ).getRows()
  ).map((r) => String(r[0]));
  // A table it read that is gone, or was renamed, is a change too.
  if (ids.length < new Set(tables.map((t) => `${t.schema}.${t.table}`)).size) return true;
  const counted = await (
    await c.run(
      `SELECT count(*) FROM lake.snapshots() WHERE snapshot_id > ${Math.floor(snapshot)} ` +
        // Rows changed name a table by id; created or altered, by name (tableHistory.ts).
        // Upkeep that moves rows without changing them is not a change: the
        // hourly flush of small writes into files (flushed_inlined) and file
        // compaction (merge_adjacent, rewrite…, compact…). Counting it rebuilt
        // every model kept fresh once an hour (found in the UI test). Any other
        // kind, one a later engine adds included, still counts.
        `AND list_has_any(flatten(list_transform(list_filter(map_entries(changes), lambda e: NOT (` +
        `e.key IN ('flushed_inlined', 'merge_adjacent') OR e.key LIKE 'rewrite%' OR e.key LIKE 'compact%'` +
        `)), lambda e: e.value)), [${[...ids, ...tables.map((t) => `${t.schema}.${t.table}`)].map(lit).join(", ")}])`,
    )
  ).getRows();
  return Number(counted[0]?.[0] ?? 0) > 0;
}
