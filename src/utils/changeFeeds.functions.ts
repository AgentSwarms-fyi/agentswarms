// Server functions for change feeds (SQL round 2, 2026-12-13): create, list,
// reset and delete the feeds on a lakehouse table. A feed is read in SQL with
// changes(feed => 'name'); see changeFeeds.server.ts for how a write moves it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { schemaName, tableName } from "@/lib/lakehousePolicyInput";
import { CHANGE_FEED_NAME_RE } from "@/lib/workflowFeeds";
import { auditEvent } from "@/utils/audit.server";
import { callerFailure } from "@/utils/callerLookup.server";

/** A feed as the table's page shows it, under Change feeds. */
export type ChangeFeedView = {
  id: string;
  name: string;
  /** The last snapshot the feed has consumed. */
  position: number | null;
  /** The newest snapshot of the lakehouse, for "up to date". */
  latest: number;
  /** Row changes waiting to be read, or null when they could not be counted. */
  waiting: number | null;
  created_at: string;
};

const FEED_NAME = z.string().regex(CHANGE_FEED_NAME_RE, {
  message:
    "Feed name: lower-case letters, digits and underscores, starting with a letter (up to 63).",
});

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

async function tools() {
  const core = await import("@/utils/lakehouse/core.server");
  const feeds = await import("@/utils/lakehouse/changeFeeds.server");
  const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
  return { core, feeds, policedReadRefusal };
}

/** Why the caller may not keep a feed on schema.table, or null. */
async function refusal(userId: string, schema: string, table: string): Promise<string | null> {
  const { core, policedReadRefusal } = await tools();
  const row = (await core.accessibleSchemas(userId)).find((s) => s.name === schema);
  if (!row) return `No access to schema ${schema}.`;
  if (row.lake_source_id || row.iceberg_catalog_id) {
    return `${schema} is a mount, and a mount has no changes: its rows are its source's.`;
  }
  return policedReadRefusal(userId, schema, table, "its changes");
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? "Change feeds are not in the database yet: apply migration 20261224000000."
    : message;
}

async function ownFeed(userId: string, id: string) {
  const { data, error } = await supabaseAdmin
    .from("lakehouse_change_feeds")
    .select("id, name, schema_name, table_name")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) throw new Error(missingMigration(error.message));
  if (!data) throw new Error("No such change feed of yours.");
  return data;
}

export const listChangeFeeds = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        schema: schemaName("Schema"),
        table: tableName("Table name"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<ChangeFeedView[]> => {
    const userId = await resolveCaller(data.access_token);
    const { data: rows, error } = await supabaseAdmin
      .from("lakehouse_change_feeds")
      .select("id, name, created_at")
      .eq("owner_id", userId)
      .eq("schema_name", data.schema)
      .eq("table_name", data.table)
      .order("created_at", { ascending: true });
    if (error) throw new Error(missingMigration(error.message));
    if (!rows?.length) return [];
    const { core, feeds } = await tools();
    const c = await core.lakehouseConnection();
    try {
      const latest = await feeds.latestSnapshot(c);
      const since = await feeds.tableSince(c, data.schema, data.table);
      const out: ChangeFeedView[] = [];
      for (const r of rows) {
        const position = await feeds.feedPosition(c, r.id);
        let waiting: number | null = null;
        if (position !== null && since !== null) {
          const from = Math.max(position + 1, since);
          if (from > latest) waiting = 0;
          else {
            try {
              const counted = await (
                await c.run(
                  `SELECT count(*)::BIGINT FROM ${feeds.readerSql(data.schema, data.table, String(from), String(latest))}`,
                )
              ).getRows();
              waiting = Number(counted[0]?.[0] ?? 0);
            } catch {
              waiting = null;
            }
          }
        }
        out.push({ id: r.id, name: r.name, position, latest, waiting, created_at: r.created_at });
      }
      return out;
    } finally {
      c.closeSync();
    }
  });

export const createChangeFeed = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: FEED_NAME,
        schema: schemaName("Schema"),
        table: tableName("Table name"),
        /** "now": only changes from here on; "beginning": everything since the table got its name. */
        start: z.enum(["now", "beginning"]),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    const userId = await resolveCaller(data.access_token);
    const why = await refusal(userId, data.schema, data.table);
    if (why) throw new Error(why);
    const { core, feeds } = await tools();
    const c = await core.lakehouseConnection();
    try {
      const since = await feeds.tableSince(c, data.schema, data.table);
      if (since === null) throw new Error(`Table ${data.schema}.${data.table} does not exist.`);
      const latest = await feeds.latestSnapshot(c);
      // The first read starts one past the position.
      const position = data.start === "now" ? latest : Math.max(since - 1, 0);
      const { data: row, error } = await supabaseAdmin
        .from("lakehouse_change_feeds")
        .insert({
          owner_id: userId,
          name: data.name,
          schema_name: data.schema,
          table_name: data.table,
        })
        .select("id")
        .single();
      if (error) {
        if (/duplicate|unique/i.test(error.message)) {
          throw new Error(`You already have a change feed named "${data.name}".`);
        }
        throw new Error(missingMigration(error.message));
      }
      try {
        await feeds.ensurePositionsTable(c);
        await c.run(
          `INSERT INTO ${feeds.POSITIONS_TABLE} VALUES ('${row.id}', ${position}, now())`,
        );
      } catch (e) {
        // A feed without a place cannot be read: take the definition back.
        await supabaseAdmin.from("lakehouse_change_feeds").delete().eq("id", row.id);
        throw e;
      }
      auditEvent({
        userId,
        action: "lakehouse.change_feed.create",
        resourceType: "lakehouse_change_feed",
        resourceId: row.id,
        resourceName: data.name,
        detail: { table: `${data.schema}.${data.table}`, start: data.start, position },
      });
      return { id: row.id };
    } finally {
      c.closeSync();
    }
  });

export const resetChangeFeed = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ position: number }> => {
    const userId = await resolveCaller(data.access_token);
    const feed = await ownFeed(userId, data.id);
    const { core, feeds } = await tools();
    const c = await core.lakehouseConnection();
    try {
      const latest = await feeds.latestSnapshot(c);
      await feeds.ensurePositionsTable(c);
      await c.run("BEGIN TRANSACTION");
      try {
        await c.run(`DELETE FROM ${feeds.POSITIONS_TABLE} WHERE feed_id = '${feed.id}'`);
        await c.run(`INSERT INTO ${feeds.POSITIONS_TABLE} VALUES ('${feed.id}', ${latest}, now())`);
        await c.run("COMMIT");
      } catch (e) {
        await c.run("ROLLBACK").catch(() => undefined);
        throw e;
      }
      auditEvent({
        userId,
        action: "lakehouse.change_feed.reset",
        resourceType: "lakehouse_change_feed",
        resourceId: feed.id,
        resourceName: feed.name,
        detail: { position: latest },
      });
      return { position: latest };
    } finally {
      c.closeSync();
    }
  });

export const deleteChangeFeed = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const feed = await ownFeed(userId, data.id);
    const { core, feeds } = await tools();
    const c = await core.lakehouseConnection();
    try {
      await c
        .run(`DELETE FROM ${feeds.POSITIONS_TABLE} WHERE feed_id = '${feed.id}'`)
        .catch(() => undefined);
    } finally {
      c.closeSync();
    }
    const { error } = await supabaseAdmin
      .from("lakehouse_change_feeds")
      .delete()
      .eq("id", feed.id)
      .eq("owner_id", userId);
    if (error) throw new Error(error.message);
    auditEvent({
      userId,
      action: "lakehouse.change_feed.delete",
      resourceType: "lakehouse_change_feed",
      resourceId: feed.id,
      resourceName: feed.name,
      detail: { table: `${feed.schema_name}.${feed.table_name}` },
    });
    return { ok: true };
  });

/** Every change feed the caller has, for a picker (a workflow's trigger). */
export const listMyChangeFeeds = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({ data }): Promise<{ name: string; schema_name: string; table_name: string }[]> => {
      const userId = await resolveCaller(data.access_token);
      const { data: rows, error } = await supabaseAdmin
        .from("lakehouse_change_feeds")
        .select("name, schema_name, table_name")
        .eq("owner_id", userId)
        .order("name");
      if (error) throw new Error(missingMigration(error.message));
      return rows ?? [];
    },
  );
