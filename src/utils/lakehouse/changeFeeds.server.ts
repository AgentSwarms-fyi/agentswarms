// Change feeds and `changes(...)` on the lakehouse engine (SQL round 2,
// 2026-12-13). The calls are found and parsed in changesCall.ts; this module
// checks each one may be read and rewrites it into the engine's change
// reader, and moves a feed on when the write that read it commits.
//
// WHAT A READER MAY SEE. The change reader returns rows as they were, the
// before-image of an update included, and it bypasses row filters and column
// masks. So the same rules apply as on a table's History tab
// (getLakehouseTableChanges): the schema must be one the reader can reach, a
// mount has no changes (its rows are its source's), and a table under someone
// else's policy is refused rather than shown unfiltered.
//
// EXACTLY ONCE. A feed's position lives in the lakehouse, in
// _agentswarms.change_feed_positions (not a registered schema: no statement
// can name it). A write that reads a feed runs in a transaction that also
// moves the position from the value it read to the snapshot it read up to,
// on the condition that it is still the value it read. Two statements reading
// one feed at once conflict at commit; the loser is retried by the statement
// path's commit-race retry and reads what is left. A SELECT only looks.
import type { DuckDBConnection } from "@duckdb/node-api";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  findChangesCalls,
  replaceChangesCalls,
  type ChangesBound,
} from "@/utils/lakehouse/changesCall";
import { tableIdentitySql } from "@/utils/lakehouse/tableHistory";

export const POSITIONS_TABLE = '"_agentswarms"."change_feed_positions"';
export const CHANGE_FEEDS_MIGRATION = "20261224000000";

/** A feed a statement read: where it was, and the snapshot it read up to. */
export type FeedUse = { feedId: string; name: string; prev: number; until: number };

type SchemaAccess = {
  name: string;
  lake_source_id?: string | null;
  iceberg_catalog_id?: string | null;
};

export type ExpandDeps = {
  accessibleSchemas: (userId: string) => Promise<SchemaAccess[]>;
  policedReadRefusal: (
    userId: string,
    schema: string,
    table: string,
    what: string,
  ) => Promise<string | null>;
};

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * The snapshot a point in time names: for `since`, the first snapshot at or
 * after it; for `until`, the last at or before it. Null when there is none.
 *
 * The engine's reader takes two snapshot numbers or two times, never one of
 * each, and a time skips the rename check below; so every time is turned into
 * a snapshot number here and the reader always gets two numbers. A time with
 * no offset is read in the statement's time zone (the connection's TimeZone).
 */
export async function snapshotAt(
  c: DuckDBConnection,
  at: string,
  side: "since" | "until",
): Promise<number | null> {
  const sql =
    side === "since"
      ? `SELECT min(snapshot_id)::BIGINT FROM lake.snapshots() WHERE snapshot_time >= TIMESTAMPTZ ${lit(at)}`
      : `SELECT max(snapshot_id)::BIGINT FROM lake.snapshots() WHERE snapshot_time <= TIMESTAMPTZ ${lit(at)}`;
  const v = (await (await c.run(sql)).getRows())[0]?.[0];
  return v === null || v === undefined ? null : Number(v);
}

/** A bound as a snapshot number: a number as given, a time as the snapshot it names. */
async function boundSnapshot(
  c: DuckDBConnection,
  b: ChangesBound,
  side: "since" | "until",
): Promise<number | null> {
  return "snapshot" in b ? Math.floor(b.snapshot) : snapshotAt(c, b.at, side);
}

/** The engine's change reader over the lakehouse catalog. */
export function readerSql(schema: string, table: string, from: string, to: string): string {
  return `ducklake_table_changes('lake', ${lit(schema)}, ${lit(table)}, ${from}, ${to})`;
}

/** No rows, with the reader's columns: a feed with nothing new. */
export function emptyReaderSql(schema: string, table: string, at: number): string {
  return `(SELECT * FROM ${readerSql(schema, table, String(at), String(at))} WHERE false)`;
}

export async function ensurePositionsTable(c: DuckDBConnection): Promise<void> {
  await c.run('CREATE SCHEMA IF NOT EXISTS "_agentswarms"');
  await c.run(
    `CREATE TABLE IF NOT EXISTS ${POSITIONS_TABLE} (feed_id VARCHAR, last_snapshot BIGINT, updated_at TIMESTAMPTZ)`,
  );
}

/** The newest snapshot of the lakehouse. */
export async function latestSnapshot(c: DuckDBConnection): Promise<number> {
  const rows = await (
    await c.run("SELECT coalesce(max(snapshot_id), 0)::BIGINT FROM lake.snapshots()")
  ).getRows();
  return Number(rows[0]?.[0] ?? 0);
}

/** The snapshot a table got its current name in, or null when there is no such table. */
export async function tableSince(
  c: DuckDBConnection,
  schema: string,
  table: string,
): Promise<number | null> {
  const identity = await (await c.run(tableIdentitySql(schema, table))).getRows();
  const current = identity.find((r) => r[3] === true);
  if (!current) return null;
  return current[2] === null ? 0 : Number(current[2]);
}

export async function feedPosition(c: DuckDBConnection, feedId: string): Promise<number | null> {
  try {
    const rows = await (
      await c.run(`SELECT last_snapshot FROM ${POSITIONS_TABLE} WHERE feed_id = ${lit(feedId)}`)
    ).getRows();
    return rows.length ? Number(rows[0]![0]) : null;
  } catch {
    // No positions table yet: no feed has been created on this lakehouse.
    return null;
  }
}

/** Why `userId` may not read the changes of schema.table, or null when they may. */
export async function readRefusal(
  deps: ExpandDeps,
  allowed: SchemaAccess[],
  userId: string,
  schema: string,
  table: string,
): Promise<string | null> {
  const row = allowed.find((s) => s.name === schema);
  if (!row) return `No access to schema ${schema}.`;
  if (row.lake_source_id || row.iceberg_catalog_id) {
    return `${schema} is a mount, and a mount has no changes: its rows are its source's.`;
  }
  return deps.policedReadRefusal(userId, schema, table, "its changes");
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? `Change feeds are not in the database yet: apply migration ${CHANGE_FEEDS_MIGRATION}.`
    : message;
}

/**
 * Check and rewrite every `changes(...)` call in a statement. Returns the
 * statement as written when it has none.
 */
export async function expandChanges(
  c: DuckDBConnection,
  userId: string,
  sql: string,
  deps: ExpandDeps,
): Promise<{ sql: string; feeds: FeedUse[]; used: boolean }> {
  const calls = findChangesCalls(sql);
  if (!calls.length) return { sql, feeds: [], used: false };
  const allowed = await deps.accessibleSchemas(userId);
  const latest = await latestSnapshot(c);
  const feeds: FeedUse[] = [];
  const expansions: string[] = [];
  for (const call of calls) {
    if (call.args.kind === "feed") {
      const name = call.args.feed;
      const { data: feed, error } = await supabaseAdmin
        .from("lakehouse_change_feeds")
        .select("id, schema_name, table_name")
        .eq("owner_id", userId)
        .eq("name", name)
        .maybeSingle();
      if (error) throw new Error(missingMigration(error.message));
      if (!feed) {
        throw new Error(
          `You have no change feed named "${name}". Create one on the table's page in the Lakehouse, under Change feeds.`,
        );
      }
      if (feeds.some((f) => f.feedId === feed.id)) {
        throw new Error(`The statement reads the change feed "${name}" twice; read it once.`);
      }
      const why = await readRefusal(deps, allowed, userId, feed.schema_name, feed.table_name);
      if (why) throw new Error(why);
      const since = await tableSince(c, feed.schema_name, feed.table_name);
      if (since === null) {
        throw new Error(
          `The change feed "${name}" reads ${feed.schema_name}.${feed.table_name}, which no longer exists.`,
        );
      }
      const pos = await feedPosition(c, feed.id);
      if (pos === null) {
        throw new Error(
          `The change feed "${name}" has lost its place; skip it to now on the table's page in the Lakehouse, under Change feeds.`,
        );
      }
      // A rename starts the table's history afresh: read from there.
      const from = Math.max(pos + 1, since);
      expansions.push(
        from > latest
          ? emptyReaderSql(feed.schema_name, feed.table_name, latest)
          : readerSql(feed.schema_name, feed.table_name, String(from), String(latest)),
      );
      feeds.push({ feedId: feed.id, name, prev: pos, until: Math.max(pos, latest) });
      continue;
    }
    const { schema, table } = call.args;
    const why = await readRefusal(deps, allowed, userId, schema, table);
    if (why) throw new Error(why);
    const since = await tableSince(c, schema, table);
    if (since === null) throw new Error(`Table ${schema}.${table} does not exist.`);
    if ("snapshot" in call.args.since && call.args.since.snapshot < since) {
      throw new Error(
        `${schema}.${table} has had this name since snapshot ${since}; its changes start there.`,
      );
    }
    // A time before the table got its current name reads from that point:
    // there is nothing of this table, under this name, before it.
    const asked = await boundSnapshot(c, call.args.since, "since");
    const from = asked === null ? null : Math.max(asked, since);
    const to = call.args.until
      ? await boundSnapshot(c, call.args.until, "until").then((n) =>
          n === null ? null : Math.min(n, latest),
        )
      : latest;
    expansions.push(
      from === null || to === null || from > to
        ? emptyReaderSql(schema, table, latest)
        : readerSql(schema, table, String(from), String(to)),
    );
  }
  return { sql: replaceChangesCalls(sql, calls, expansions), feeds, used: true };
}

/**
 * Move each feed a write read, inside the write's transaction, on the
 * condition that nobody moved it meanwhile. Throws when someone did: the
 * caller rolls the write back.
 */
export async function advanceFeeds(c: DuckDBConnection, feeds: FeedUse[]): Promise<void> {
  for (const f of feeds) {
    const rows = await (
      await c.run(
        `UPDATE ${POSITIONS_TABLE} SET last_snapshot = ${f.until}, updated_at = now() WHERE feed_id = ${lit(f.feedId)} AND last_snapshot = ${f.prev}`,
      )
    ).getRows();
    if (Number(rows[0]?.[0] ?? 0) !== 1) {
      throw new Error(
        `The change feed "${f.name}" was read by another statement while this one ran, so nothing was applied. Run it again: it reads what is left.`,
      );
    }
  }
}

/**
 * Run a write that reads feeds, and move the feeds with it, in one
 * transaction. Nothing of the write is applied unless the feeds move too.
 */
export async function inFeedTransaction<T>(
  c: DuckDBConnection,
  feeds: FeedUse[],
  run: () => Promise<T>,
): Promise<T> {
  await c.run("BEGIN TRANSACTION");
  try {
    const result = await run();
    await advanceFeeds(c, feeds);
    await c.run("COMMIT");
    return result;
  } catch (e) {
    await c.run("ROLLBACK").catch(() => undefined);
    throw e;
  }
}
