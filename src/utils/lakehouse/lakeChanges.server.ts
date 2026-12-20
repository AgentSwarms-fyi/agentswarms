// What changed in a lakehouse table between two runs of a pipeline, as change
// events (the _cdc_ columns every change-data-capture source gives; see
// src/utils/etl/cdcReaders.ts). Read by the app for the sandbox, with the same
// rules as a change feed: a schema the owner can reach, no mount, and no table
// under someone else's policy (changeFeeds.server.ts).
//
// An update is the row before, as a delete, and the row after: the engine does
// not know which columns are the key, and a merge that applies both in order
// ends at the new row whether or not the key moved.
import type { DuckDBConnection } from "@duckdb/node-api";

import {
  emptyReaderSql,
  latestSnapshot,
  readerSql,
  readRefusal,
  tableSince,
  type ExpandDeps,
} from "@/utils/lakehouse/changeFeeds.server";

const qi = (v: string) => `"${v.replace(/"/g, '""')}"`;

/** The engine's change rows as events, in the order to apply them. */
function eventsOf(reader: string): string {
  return (
    `SELECT * EXCLUDE (snapshot_id, rowid, change_type), ` +
    `CASE change_type WHEN 'insert' THEN 'I' WHEN 'update_postimage' THEN 'U' ELSE 'D' END AS _cdc_action, ` +
    `change_type IN ('delete', 'update_preimage') AS _cdc_deleted, ` +
    `snapshot_id::VARCHAR AS _cdc_lsn, ` +
    `row_number() OVER (ORDER BY snapshot_id, (change_type IN ('insert', 'update_postimage'))::INTEGER, rowid) AS _cdc_seq ` +
    `FROM ${reader} ORDER BY _cdc_seq`
  );
}

/** A whole table at a snapshot, every row one kind of event. */
function wholeAs(table: string, at: number, action: "I" | "D", seq: number): string {
  return (
    `SELECT *, '${action}' AS _cdc_action, ${action === "D"} AS _cdc_deleted, ` +
    `'${at}' AS _cdc_lsn, ${seq}::BIGINT AS _cdc_seq FROM ${table} AT (VERSION => ${at})`
  );
}

/**
 * The statement that reads a table's events since a snapshot, and the snapshot
 * they end at. `since` null is the first run: the table as it is, or (with no
 * snapshot wanted) nothing but where to read from next. A preview is a sample
 * of the table.
 */
export async function lakeChangesSql(
  c: DuckDBConnection,
  userId: string,
  spec: { label: string; schema: string; table: string; snapshot: boolean },
  since: number | null,
  deps: ExpandDeps,
  previewRows?: number,
): Promise<{ sql: string; until: number; snapshot: boolean }> {
  const { schema, table, label } = spec;
  const who = `Lakehouse source "${label}"`;
  const why = await readRefusal(deps, await deps.accessibleSchemas(userId), userId, schema, table);
  if (why) throw new Error(`${who}: ${why}`);
  const named = await tableSince(c, schema, table);
  if (named === null) throw new Error(`${who}: table ${schema}.${table} does not exist.`);
  const until = await latestSnapshot(c);
  const from = `${qi(schema)}.${qi(table)}`;
  if (previewRows) {
    return { sql: `${wholeAs(from, until, "I", 0)} LIMIT ${previewRows}`, until, snapshot: true };
  }
  if (since === null) {
    const whole = wholeAs(from, until, "I", 0);
    return {
      sql: spec.snapshot ? whole : `${whole} LIMIT 0`,
      until,
      snapshot: spec.snapshot,
    };
  }
  if (since >= until) {
    return { sql: eventsOf(emptyReaderSql(schema, table, until)), until: since, snapshot: false };
  }
  const oldest = Number(
    (
      await (
        await c.run("SELECT coalesce(min(snapshot_id), 0)::BIGINT FROM lake.snapshots()")
      ).getRows()
    )[0]?.[0] ?? 0,
  );
  // Reading on from `since` takes the snapshots after it; a table made again
  // since then takes `since` itself, to see what the old one held.
  const needs = named > since ? since : since + 1;
  if (needs < oldest) {
    throw new Error(
      `${who}: the lakehouse no longer keeps snapshot ${needs}, where the last run stopped (its oldest is ${oldest}), so the changes in between cannot be read. Keep snapshots for longer than the time between runs. To start again from the whole table, replace the source step with a new one.`,
    );
  }
  if (named > since) {
    // Dropped, renamed or replaced since: the changes of two different tables
    // under one name are the old rows gone and the new rows in.
    const there = (
      await (
        await c.run(
          `SELECT count(*) FROM __ducklake_metadata_lake.ducklake_table t ` +
            `JOIN __ducklake_metadata_lake.ducklake_schema s ON s.schema_id = t.schema_id ` +
            `WHERE s.schema_name = '${schema.replace(/'/g, "''")}' AND t.table_name = '${table.replace(/'/g, "''")}' ` +
            `AND t.begin_snapshot <= ${since} AND (t.end_snapshot IS NULL OR t.end_snapshot > ${since})`,
        )
      ).getRows()
    )[0]?.[0];
    const now = wholeAs(from, until, "I", 2);
    return {
      sql: Number(there ?? 0)
        ? `SELECT * FROM (${wholeAs(from, since, "D", 1)} UNION ALL BY NAME ${now}) ORDER BY _cdc_seq`
        : now,
      until,
      snapshot: false,
    };
  }
  return {
    sql: eventsOf(readerSql(schema, table, String(since + 1), String(until))),
    until,
    snapshot: false,
  };
}
