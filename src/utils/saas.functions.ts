// Server functions for SaaS data sources (save / list / delete / discover
// streams / sync). Credentials are AES-GCM encrypted before touching the DB
// and are never returned to the client.
//
// Mirrors warehouse.functions deliberately, including the userClient/requireUser
// pair — one auth pattern for connection management, not two.
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";
import { encryptJson, openEnvelope } from "@/utils/providers/crypto.server";
import { resolveSaasConfig } from "@/utils/saas/credentials.server";
import { auditEvent } from "@/utils/audit.server";
import {
  listSaasStreams,
  nextSyncAt,
  runConnectionSync,
  syncCoversSchedule,
} from "@/utils/saas/sync.server";
import { SYNC_SCHEDULES } from "@/utils/saas/types";
import { SaasConfigSchema as ConfigSchema } from "@/utils/saas/configSchema";
import type {
  SaasConfig,
  SaasConnectionSummary,
  SaasStream,
  StreamState,
} from "@/utils/saas/types";
import { callerFailure } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";

function userClient(accessToken: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Server is missing Supabase configuration");
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
}

async function requireUser(accessToken: string) {
  const sb = userClient(accessToken);
  const { data, error } = await sb.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Unauthorized"));
  return { sb, userId: data.user.id };
}

/**
 * Load and decrypt a connection the caller owns.
 *
 * `user_id` is an explicit filter even though these run under the caller's JWT
 * with RLS on. It costs nothing, and it means a future service-role caller
 * cannot read another tenant's service-account key by passing an id — the same
 * reasoning as loadWarehouseConnection's ownerUserId.
 */
/** Connection ids `userId` may use through an IAM grant. */
async function grantedConnectionIds(userId: string): Promise<Set<string>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { resolveGrantedResourceIds } = await import("@/utils/iam.server");
  // Service role, and resolved fresh — same reasoning as warehouse
  // connections: a cached grant survives revocation, and reading the grant
  // tables under the asker's RLS would let the asker influence the answer.
  return resolveGrantedResourceIds(supabaseAdmin, userId, "saas_connection");
}

async function loadConnection(
  sb: ReturnType<typeof userClient>,
  userId: string,
  id: string,
  opts: { allowShared?: boolean } = {},
): Promise<{
  name: string;
  config: SaasConfig;
  streams: string[];
  ownerUserId: string;
  schedule: string;
}> {
  const granted = opts.allowShared ? await grantedConnectionIds(userId) : new Set<string>();
  const isShared = granted.has(id);
  // A shared row is not readable under the grantee's RLS — by design, since it
  // holds the credential — so it is fetched with the service role once a grant
  // has been established, never before.
  const client = isShared
    ? (await import("@/integrations/supabase/client.server")).supabaseAdmin
    : sb;

  let q = client
    .from("saas_connections")
    .select("name, config, streams, is_active, user_id, sync_schedule");
  q = q.eq("id", id);
  if (!isShared) q = q.eq("user_id", userId);

  const { data: row, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Data source not found");
  if (!row.is_active) throw new Error(`Data source "${row.name}" is disabled`);

  const enc = row.config as { ciphertext?: string; iv?: string; kid?: string };
  if (!enc?.ciphertext || !enc?.iv) {
    throw new Error(`Data source "${row.name}" has no stored credentials`);
  }
  // Credentials picked as secrets resolve for the source's owner, as the
  // sync itself runs (R494). Nothing writes this config back.
  // As the row's owner's (R560), whoever it is shared with.
  const stored = await openEnvelope<SaasConfig>(
    { ciphertext: enc.ciphertext, iv: enc.iv, kid: enc.kid },
    { owner: row.user_id },
  );
  return {
    name: row.name,
    config: await resolveSaasConfig(row.user_id, stored),
    streams: Array.isArray(row.streams) ? (row.streams as string[]) : [],
    ownerUserId: row.user_id,
    schedule: row.sync_schedule,
  };
}

export const listSaasConnections = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<SaasConnectionSummary[]> => {
    const { sb, userId } = await requireUser(data.access_token);
    // `config` is deliberately NOT selected — a summary must not be able to
    // leak ciphertext, let alone anything decrypted from it.
    // ONE STRING LITERAL, not a concatenation: supabase-js infers the row type
    // from the literal, and `a + b` widens it to `string` and collapses the
    // result to GenericStringError[].
    const COLS =
      "id, provider, name, is_active, last_sync_status, last_sync_error, last_synced_at, created_at, last_test_status, last_test_error, last_tested_at, credentials_rotated_at, sync_schedule, next_sync_at";
    const { data: rows, error } = await sb
      .from("saas_connections")
      .select(COLS)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    const owned = (rows ?? []) as SaasConnectionSummary[];

    // Sources shared via IAM. Fetched with the service role because those rows
    // are deliberately not readable under the grantee's RLS.
    const grantedIds = [...(await grantedConnectionIds(userId))];
    let all = owned;
    if (grantedIds.length > 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const ownedIds = new Set(owned.map((c) => c.id));
      const { data: sharedRows } = await supabaseAdmin
        .from("saas_connections")
        .select(COLS)
        .in("id", grantedIds);
      all = [
        ...owned,
        ...((sharedRows ?? []) as SaasConnectionSummary[])
          .filter((c) => !ownedIds.has(c.id))
          .map((c) => ({ ...c, shared: true })),
      ];
    }
    return withDatasetCounts(sb, all);
  });

/**
 * Attach how many datasets each connection currently owns.
 *
 * Read from `saas_connection_id` (migration 20260832000000) rather than
 * counting the `streams` array: a stream that has never synced successfully
 * has no dataset, so the two numbers legitimately differ, and the one the
 * disconnect warning needs is the number of tables that would be left behind.
 *
 * A failed read leaves the count UNDEFINED rather than 0. The warning renders
 * its general wording in that case; claiming "0 datasets are kept" because a
 * query failed is exactly how someone deletes a source believing it had none.
 */
async function withDatasetCounts(
  sb: Awaited<ReturnType<typeof requireUser>>["sb"],
  rows: SaasConnectionSummary[],
): Promise<SaasConnectionSummary[]> {
  if (rows.length === 0) return rows;
  const { data, error } = await sb
    .from("user_data_tables")
    // Cast: types.ts is generated from the DEPLOYED schema and this column
    // ships in migration 20260832000000.
    .select("saas_connection_id" as "id")
    .not("saas_connection_id" as "id", "is", null);
  if (error) return rows;
  const counts = new Map<string, number>();
  for (const r of (data ?? []) as unknown as { saas_connection_id: string | null }[]) {
    if (r.saas_connection_id)
      counts.set(r.saas_connection_id, (counts.get(r.saas_connection_id) ?? 0) + 1);
  }
  // A SHARED source's datasets belong to its OWNER, so this read — made with
  // the caller's client — cannot see them. Left undefined rather than counted
  // as 0: "not known from here" is true, "0 datasets" is not.
  return rows.map((c) => (c.shared ? c : { ...c, dataset_count: counts.get(c.id) ?? 0 }));
}

/**
 * Change how often a source syncs, without re-entering its credentials.
 *
 * Separate from saveSaasConnection because that one re-encrypts the whole
 * config: changing a schedule through it would require the user to type their
 * key again, and would stamp credentials_rotated_at on a change that rotated
 * nothing.
 */
export const setSaasSchedule = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid(),
        sync_schedule: z.enum(SYNC_SCHEDULES),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; next_sync_at: string | null }> => {
    const { sb, userId } = await requireUser(data.access_token);
    // Due immediately when switching to a schedule, so the first run does not
    // wait a whole interval — and null for manual, which is what keeps the row
    // out of the scheduler's partial index entirely.
    const next_sync_at =
      data.sync_schedule === "manual" ? null : (nextSyncAt(data.sync_schedule) ?? null);
    const { data: saved, error } = await sb
      .from("saas_connections")
      .update({ sync_schedule: data.sync_schedule, next_sync_at })
      .eq("id", data.id)
      // OWNER ONLY. A grantee may run a sync — noticing stale data and
      // re-running it is the point of sharing — but changing the cadence
      // changes the owner's API-quota spend on the owner's account.
      .eq("user_id", userId)
      .select("name")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!saved) throw new Error("That data source is not yours to schedule.");
    auditEvent({
      userId,
      action: "saas_connection.schedule",
      resourceType: "saas_connection",
      resourceId: data.id,
      resourceName: saved.name,
      detail: { sync_schedule: data.sync_schedule },
    });
    return { ok: true, next_sync_at };
  });

export const saveSaasConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid().optional(),
        name: z.string().min(1).max(120),
        config: ConfigSchema,
        streams: z.array(z.string().min(1)).default([]),
        sync_schedule: z.enum(SYNC_SCHEDULES).default("manual"),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    const { sb, userId } = await requireUser(data.access_token);
    const encrypted = await encryptJson(data.config, { owner: userId });

    const row = {
      user_id: userId,
      provider: data.config.provider,
      name: data.name,
      config:
        encrypted as unknown as Database["public"]["Tables"]["saas_connections"]["Insert"]["config"],
      streams:
        data.streams as unknown as Database["public"]["Tables"]["saas_connections"]["Insert"]["streams"],
      sync_schedule: data.sync_schedule,
      // See the warehouse save for why this is not updated_at: the health pass
      // and the sync writer both touch the row, and the trigger would keep
      // reporting every credential as freshly rotated.
      credentials_rotated_at: new Date().toISOString(),
      // FOUND IN R319. A re-save replaces the credentials, so a test result
      // vouches for credentials this source no longer has. The warehouse and
      // provider saves already clear theirs.
      last_test_status: null,
      last_test_error: null,
      // Due immediately on save for a scheduled source, so the first run does
      // not wait a whole interval — and null for manual, which is what keeps
      // it out of the scheduler's index entirely.
      next_sync_at: data.sync_schedule === "manual" ? null : new Date().toISOString(),
    };

    const q = data.id
      ? sb.from("saas_connections").update(row).eq("id", data.id).eq("user_id", userId).select("id")
      : sb.from("saas_connections").insert(row).select("id");
    const { data: saved, error } = await q.single();
    if (error) {
      // A database without migration 20261125000000 refuses the new provider
      // by its constraint name; say what to run, not the constraint.
      if (data.config.provider === "rest_api" && /provider_check/.test(error.message)) {
        throw new Error(
          "Any REST API needs a database update first (migration 20261125000000, for example npx supabase db push --remote).",
        );
      }
      throw new Error(error.message);
    }

    auditEvent({
      userId,
      action: data.id ? "saas_connection.update" : "saas_connection.create",
      resourceType: "saas_connection",
      resourceId: saved.id,
      resourceName: data.name,
      detail: { provider: data.config.provider, streams: data.streams.length },
    });
    return { id: saved.id };
  });

export const deleteSaasConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const { sb, userId } = await requireUser(data.access_token);
    const { data: row } = await sb
      .from("saas_connections")
      .select("name")
      .eq("id", data.id)
      .eq("user_id", userId)
      .maybeSingle();
    const { error } = await sb
      .from("saas_connections")
      .delete()
      .eq("id", data.id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    auditEvent({
      userId,
      action: "saas_connection.delete",
      resourceType: "saas_connection",
      resourceId: data.id,
      resourceName: row?.name ?? undefined,
      // Datasets already synced are deliberately LEFT IN PLACE. Deleting a
      // source should not silently destroy data someone has built dashboards
      // on; removing those is a separate, deliberate act.
      detail: { datasets_retained: true },
    });
    return { ok: true };
  });

/**
 * Discover what this connection can sync.
 *
 * Doubles as the "test connection" action: it authenticates and reads the
 * source's structure, so a bad key or an unshared sheet fails here with the
 * connector's own message rather than at sync time.
 */
export const discoverSaasStreams = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        // Either an unsaved config (during setup) or a saved connection's id.
        config: ConfigSchema.optional(),
        id: z.string().uuid().optional(),
      })
      .refine((v) => !!v.config || !!v.id, { message: "config or id is required" })
      .parse(input),
  )
  .handler(async ({ data }): Promise<SaasStream[]> => {
    const { sb, userId } = await requireUser(data.access_token);
    // An unsaved config is the caller's, to be saved under their name: its
    // secrets resolve for them, as they will once it is saved (R494).
    const config = data.config
      ? await resolveSaasConfig(userId, data.config)
      : (await loadConnection(sb, userId, data.id!, { allowShared: true })).config;
    return listSaasStreams(config);
  });

type PreviewValue = string | number | boolean | null;

/** Rows a preview shows: enough to see the columns, not a sync. */
export const PREVIEW_ROWS = 10;

/**
 * The first rows of one stream, before anything is saved or synced (R528):
 * the Connect form shows what a stream will hold. Read through the same
 * connector a sync uses, as the caller, and stopped after the first rows.
 */
export const previewSaasStream = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        config: ConfigSchema.optional(),
        id: z.string().uuid().optional(),
        stream: z.string().min(1).max(200),
      })
      .refine((v) => !!v.config || !!v.id, { message: "config or id is required" })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ rows: Record<string, PreviewValue>[]; columns: string[]; more: boolean }> => {
      const { sb, userId } = await requireUser(data.access_token);
      // Your own source only: a share lets its grantee run a sync into the
      // owner's datasets, not read the source's rows through the owner's key.
      const config = data.config
        ? await resolveSaasConfig(userId, data.config)
        : (await loadConnection(sb, userId, data.id!, { allowShared: false })).config;
      const { connectorFor } = await import("@/utils/saas/sync.server");
      const rows: Record<string, PreviewValue>[] = [];
      let more = false;
      for await (const row of connectorFor(config.provider).fetchRows(config, data.stream)) {
        if (rows.length === PREVIEW_ROWS) {
          more = true;
          break;
        }
        // Shown, not stored: anything that is not a plain value is shown as JSON.
        rows.push(
          Object.fromEntries(
            Object.entries(row).map(([k, v]) => [
              k,
              v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                ? v
                : v === undefined
                  ? null
                  : JSON.stringify(v),
            ]),
          ),
        );
      }
      const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      return { rows, columns, more };
    },
  );

export const syncSaasConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid(),
        /** Overrides the saved stream list for a one-off sync. */
        streams: z.array(z.string().min(1)).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { sb, userId } = await requireUser(data.access_token);
    const conn = await loadConnection(sb, userId, data.id, { allowShared: true });
    const streamIds = data.streams?.length ? data.streams : conn.streams;
    if (streamIds.length === 0) {
      throw new Error("No streams selected for this data source.");
    }

    // A SYNC ALWAYS RUNS AS THE CONNECTION'S OWNER, even when a grantee
    // triggered it. The datasets this source maintains belong to the owner and
    // already exist under their account; running as the caller would create a
    // parallel, half-populated copy under the grantee instead of refreshing
    // the real one — and would sync the owner's data into a second place.
    //
    // The service role is used for the same reason: a grantee cannot write to
    // the owner's row or datasets under their own RLS.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const isShared = conn.ownerUserId !== userId;

    // A sync by hand of every saved stream is this interval's run, so the
    // scheduled one moves a whole interval on, before running for the same
    // reason the scheduler claims first. See syncCoversSchedule.
    const next = nextSyncAt(conn.schedule);
    if (next && syncCoversSchedule(streamIds, conn.streams)) {
      await (isShared ? supabaseAdmin : sb)
        .from("saas_connections")
        .update({ next_sync_at: next })
        .eq("id", data.id)
        .eq("user_id", conn.ownerUserId);
    }

    const result = await runConnectionSync(isShared ? supabaseAdmin : sb, {
      id: data.id,
      userId: conn.ownerUserId,
      name: conn.name,
      config: conn.config,
      streamIds,
    });

    auditEvent({
      userId,
      action: "saas_connection.sync",
      resourceType: "saas_connection",
      resourceId: data.id,
      resourceName: conn.name,
      detail: {
        synced: result.synced.map((s) => s.tableName),
        rows: result.synced.reduce((n, s) => n + s.rowCount, 0),
        failed: result.failed.length,
        // Recorded because the actor and the account whose data moved differ
        // on a shared source. An audit entry that named only the trigger would
        // not answer "whose datasets changed".
        ...(isShared ? { triggered_by_grantee: true, owner_user_id: conn.ownerUserId } : {}),
      },
    });
    return result;
  });

/**
 * How each stream of a connection is being kept up to date.
 *
 * Read-only and owner-or-grantee, matching the health fields beside it: a
 * grantee may see that a source is following rather than re-reading, which is
 * the difference between "this synced 40 rows because nothing changed" and
 * "this synced 40 rows because it is broken".
 */
export const saasStreamStates = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ states: StreamState[] }> => {
    const { sb, userId } = await requireUser(data.access_token);
    const conn = await loadConnection(sb, userId, data.id, { allowShared: true });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("saas_stream_state")
      .select("stream, cursor_value, cursor_field, last_rows_seen, last_synced_at")
      .eq("connection_id", data.id)
      .eq("user_id", conn.ownerUserId);
    const byStream = new Map((rows ?? []).map((r) => [String(r.stream), r]));

    // One entry per SELECTED stream, not per stream that happens to have a
    // cursor. A stream on full refresh has no state row and is exactly the one
    // somebody is looking for when they ask why a sync takes an hour.
    const { connectorFor } = await import("@/utils/saas/sync.server");
    const connector = connectorFor(conn.config.provider);
    return {
      states: conn.streams.map((stream) => {
        const spec = connector.incremental?.(stream, conn.config) ?? null;
        const row = byStream.get(stream);
        return {
          stream,
          mode: spec ? ("incremental" as const) : ("full_refresh" as const),
          cursor: row?.cursor_value ?? null,
          cursorField: spec?.cursorField ?? row?.cursor_field ?? null,
          lastRowsSeen: Number(row?.last_rows_seen ?? 0),
          lastSyncedAt: row?.last_synced_at ?? null,
        };
      }),
    };
  });

/**
 * Forget where a stream got to, so the next sync reads the source in full.
 *
 * OWNER ONLY, unlike triggering a sync. A full re-read is charged to the
 * owner's API quota and can take hours on a large account; a grantee who may
 * ask for a refresh should not be able to spend that on their behalf.
 */
export const resetSaasCursor = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid(),
        /** Omit to reset every stream on the connection. */
        stream: z.string().min(1).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ reset: number }> => {
    const { sb, userId } = await requireUser(data.access_token);
    const conn = await loadConnection(sb, userId, data.id, { allowShared: false });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("saas_stream_state")
      .delete()
      .eq("connection_id", data.id)
      .eq("user_id", userId);
    if (data.stream) q = q.eq("stream", data.stream);
    const { data: gone, error } = await q.select("stream");
    if (error) throw new Error(error.message);

    // Audited because it SPENDS something: the next sync re-reads the whole
    // source against the owner's rate limit. "Why did we hit Salesforce's API
    // ceiling on Tuesday" is a question this answers.
    auditEvent({
      userId,
      action: "saas_connection.cursor_reset",
      resourceType: "saas_connection",
      resourceId: data.id,
      resourceName: conn.name,
      detail: { streams: (gone ?? []).map((r) => String(r.stream)) },
    });
    return { reset: gone?.length ?? 0 };
  });
