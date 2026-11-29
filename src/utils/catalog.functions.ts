// Server functions for the Data Catalog: register sources (warehouse
// connections or S3-compatible buckets), test connectivity, run crawls
// and delete sources. Bucket credentials are AES-GCM encrypted with the
// same server-side key as warehouse credentials and are never returned
// to the client; `{{secret:NAME}}` references from the Secrets Manager
// are resolved at crawl time.
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database, Json } from "@/integrations/supabase/types";
import { encryptJson } from "@/utils/providers/crypto.server";
import { resolveCredentialConfig } from "@/utils/secrets.server";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import {
  loadStorageConfig,
  runCrawl,
  CrawlAlreadyRunning,
  testIcebergCatalog,
  type CrawlStats,
  type IcebergRestConfig,
} from "@/utils/catalog/crawler.server";
import { testHiveMetastore } from "@/utils/catalog/hive/crawl.server";
import { glueHosts, testGlue, type GlueConfig } from "@/utils/catalog/hive/glue.server";
import { nextCrawlAt } from "@/utils/catalog/schedule.server";
import { parseMetastoreUri } from "@/lib/hiveMetastoreUri";
import {
  SOURCE_NAME_MAX,
  SOURCE_NAME_PATTERN,
  SOURCE_NAME_RULE,
  SOURCE_NAME_TOO_LONG,
} from "@/utils/catalog/sourceName";
import {
  assertStoragePath,
  objectStoreCredentialFields,
  objectStoreHosts,
  testObjectStore,
  type ObjectStoreConfig,
} from "@/utils/catalog/objectStore.server";
import { describeConnectivity } from "@/utils/providers/connectivityPath.server";
import { auditEvent } from "@/utils/audit.server";
import type { ObjectStoreTable } from "@/utils/catalog/objectStoreQuery.server";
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
 * The service-role client, for a source's sealed credentials (R560, migration
 * 20261214000000): no browser role may read or write that column, so someone a
 * source is shared with cannot copy its envelope into a source of their own.
 * Every use names the caller as the owner.
 */
async function serviceClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const StorageConfigSchema = z.object({
  provider: z.enum(["aws", "gcs", "r2", "minio", "spaces", "b2", "custom", "azure"]),
  endpoint: z.string().url().optional().or(z.literal("")),
  region: z.string().min(1).max(64),
  bucket: z.string().min(1).max(255),
  prefix: z.string().max(512).optional(),
  path_style: z.boolean().optional(),
  access_key_id: z.string().min(1).max(512),
  secret_access_key: z.string().min(1).max(512),
  /** Require a private network path for every read of this store (R422). */
  require_private: z.boolean().optional(),
});

type StorageConfigInput = z.infer<typeof StorageConfigSchema>;

const IcebergConfigSchema = z.object({
  uri: z.string().url().max(1024),
  warehouse: z.string().max(255).optional(),
  token: z.string().max(4096).optional(),
});

const HiveConfigSchema = z.object({
  uri: z.string().min(1).max(300),
  /** Require a private network path for every call to this metastore (R422). */
  require_private: z.boolean().optional(),
});

const GlueConfigSchema = z.object({
  region: z.string().min(1).max(64),
  access_key_id: z.string().min(1).max(512),
  secret_access_key: z.string().min(1).max(512),
  endpoint: z.string().url().max(512).optional().or(z.literal("")),
  catalog_id: z
    .string()
    .regex(/^\d{12}$/, "An AWS account id is 12 digits")
    .optional()
    .or(z.literal("")),
});

function normalizeStorage(cfg: StorageConfigInput): ObjectStoreConfig {
  return {
    provider: cfg.provider,
    endpoint: cfg.endpoint ? cfg.endpoint.replace(/\/+$/, "") : undefined,
    region: cfg.region.trim(),
    bucket: cfg.bucket.trim(),
    prefix: cfg.prefix?.replace(/^\/+/, "") || undefined,
    path_style: cfg.path_style ?? Boolean(cfg.endpoint),
    access_key_id: cfg.access_key_id.trim(),
    secret_access_key: cfg.secret_access_key,
    ...(cfg.require_private ? { require_private: true } : {}),
  };
}

/**
 * The path a store's requests take from this server, in one line for the
 * person who just connected it: "direct to 10.0.4.7 (private); certificate
 * for …". Object-store requests go direct, so the proxy is not part of it.
 */
async function storagePath(cfg: ObjectStoreConfig): Promise<string | undefined> {
  try {
    const host = objectStoreHosts(cfg)[0];
    const base = cfg.endpoint ? new URL(cfg.endpoint) : null;
    const url = `${base?.protocol ?? "https:"}//${host}${base?.port ? `:${base.port}` : ""}`;
    return (await describeConnectivity(url, { tls: true, direct: true })).summary;
  } catch {
    return undefined;
  }
}

type CatalogError = { ok: false; error: string };

/** Set a source's crawl cadence (manual disables scheduled crawls). */
export const catalogSetSchedule = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        source_id: z.string().uuid(),
        schedule: z.enum(["manual", "daily", "weekly"]),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<CatalogError | { ok: true; next_crawl_at: string | null }> => {
    try {
      const { sb } = await requireUser(data.access_token);
      const next = nextCrawlAt(data.schedule);
      const { error, count } = await sb
        .from("catalog_sources")
        .update(
          {
            crawl_schedule: data.schedule,
            next_crawl_at: next,
            updated_at: new Date().toISOString(),
          },
          { count: "exact" },
        )
        .eq("id", data.source_id);
      if (error) return { ok: false, error: error.message };
      if (!count) return { ok: false, error: "Source not found" };
      return { ok: true, next_crawl_at: next };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed" };
    }
  });

export const catalogCreateSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        // The wizard checks the same rule before Continue (sourceName.ts).
        name: z
          .string()
          .min(1)
          .max(SOURCE_NAME_MAX, SOURCE_NAME_TOO_LONG)
          .regex(SOURCE_NAME_PATTERN, SOURCE_NAME_RULE),
        kind: z.enum(["warehouse", "object_storage", "iceberg_rest", "hive_metastore", "glue"]),
        connection_id: z.string().uuid().optional(),
        storage: StorageConfigSchema.optional(),
        iceberg: IcebergConfigSchema.optional(),
        hive: HiveConfigSchema.optional(),
        glue: GlueConfigSchema.optional(),
      })
      .parse(input),
  )
  .handler(
    async ({ data }): Promise<CatalogError | { ok: true; source_id: string; path?: string }> => {
      try {
        const { sb, userId } = await requireUser(data.access_token);

        let config: Json = {};
        let credentials: Json | null = null;
        let connectionId: string | null = null;
        let path: string | undefined;

        if (data.kind === "warehouse") {
          if (!data.connection_id) return { ok: false, error: "Pick a warehouse connection" };
          // Validates ownership (RLS) + that credentials decrypt.
          await loadWarehouseConnectionForUser(sb, { connectionId: data.connection_id }, userId);
          connectionId = data.connection_id;
        } else if (data.kind === "iceberg_rest") {
          if (!data.iceberg)
            return { ok: false, error: "Iceberg catalog configuration is required" };
          // Connectivity + auth check with the token resolved. The caller typed
          // the URI, so a secret shared with them fills the token only toward a
          // host its owner allowed, and never the URI or warehouse (R419).
          const live = await resolveCredentialConfig(
            userId,
            data.iceberg as IcebergRestConfig,
            ["token"],
            (c) => [c.uri],
          );
          await testIcebergCatalog(live);
          // Public config keeps uri + warehouse; the bearer token is encrypted.
          config = { uri: data.iceberg.uri, warehouse: data.iceberg.warehouse ?? null } as Json;
          credentials = data.iceberg.token
            ? ((await encryptJson(
                { token: data.iceberg.token },
                { owner: userId },
              )) as unknown as Json)
            : null;
        } else if (data.kind === "glue") {
          if (!data.glue) return { ok: false, error: "Glue configuration is required" };
          const glue: GlueConfig = {
            region: data.glue.region.trim(),
            access_key_id: data.glue.access_key_id.trim(),
            secret_access_key: data.glue.secret_access_key,
            ...(data.glue.endpoint ? { endpoint: data.glue.endpoint.trim() } : {}),
            ...(data.glue.catalog_id ? { catalog_id: data.glue.catalog_id.trim() } : {}),
          };
          // The caller typed the endpoint, so a secret shared with them fills
          // the keys only toward a host its owner allowed (R419).
          const live = await resolveCredentialConfig(
            userId,
            glue,
            ["access_key_id", "secret_access_key"],
            glueHosts,
          );
          const probe = await testGlue(live);
          const { access_key_id, secret_access_key, ...publicCfg } = glue;
          config = publicCfg as unknown as Json;
          credentials = (await encryptJson(
            { access_key_id, secret_access_key },
            { owner: userId },
          )) as unknown as Json;
          path = `AWS Glue in ${glue.region}, with ${probe.more ? `${probe.databases}+` : probe.databases} database${probe.databases === 1 && !probe.more ? "" : "s"}`;
        } else if (data.kind === "hive_metastore") {
          if (!data.hive) return { ok: false, error: "The metastore's address is required" };
          const address = parseMetastoreUri(data.hive.uri);
          if (!address.ok) return { ok: false, error: address.error };
          const requirePrivate = data.hive.require_private === true;
          const hive = {
            host: address.host,
            port: address.port,
            require_private: requirePrivate,
          };
          // Connects and lists databases before anything is stored. It also
          // finds the transport, which most people never had to know.
          const probe = await testHiveMetastore(hive);
          // Nothing here is secret: a metastore has no credential to hold.
          config = {
            host: hive.host,
            port: hive.port,
            framed: probe.framed,
            ...(requirePrivate ? { require_private: true } : {}),
            ...(probe.version ? { version: probe.version } : {}),
          } as Json;
          const reached = await describeConnectivity(`http://${hive.host}:${hive.port}`, {
            tls: false,
            direct: true,
          })
            .then((c) => c.summary)
            .catch(() => `${hive.host}:${hive.port}`);
          const label = probe.version ? `Hive Metastore ${probe.version}` : "a Hive Metastore";
          path = `${reached}, ${label} with ${probe.databases} database${probe.databases === 1 ? "" : "s"}`;
        } else {
          if (!data.storage) return { ok: false, error: "Storage configuration is required" };
          const cfg = normalizeStorage(data.storage);
          if (!cfg.endpoint && cfg.provider !== "aws") {
            return { ok: false, error: "This provider needs an endpoint URL" };
          }
          // Connectivity check before anything is stored. The caller typed the
          // endpoint, so a secret shared with them fills only the keys, toward a
          // host its owner allowed (R419, VA-2026-10-25-30); every crawl after
          // this resolves the same way (loadStorageConfig).
          const live = await resolveCredentialConfig(
            userId,
            cfg as ObjectStoreConfig,
            objectStoreCredentialFields(cfg),
            objectStoreHosts,
          );
          // A store set to require a private path is refused before the test
          // sends anything when it would be reached publicly; that is audited,
          // like a model provider's (R422).
          await assertStoragePath(live, (detail) =>
            auditEvent({
              userId,
              action: "storage.private_path.refused",
              resourceType: "catalog_source",
              resourceName: data.name,
              detail: { reason: detail },
            }),
          );
          await testObjectStore(live);
          path = await storagePath(live);
          const { access_key_id: _a, secret_access_key: _s, ...publicCfg } = cfg;
          config = publicCfg as unknown as Json;
          credentials = (await encryptJson(cfg, { owner: userId })) as unknown as Json;
        }

        const admin = await serviceClient();
        const { data: row, error } = await admin
          .from("catalog_sources")
          .insert({
            user_id: userId,
            kind: data.kind,
            name: data.name.trim(),
            connection_id: connectionId,
            config,
            credentials,
          })
          .select("id")
          .single();
        if (error || !row) {
          return {
            ok: false,
            error:
              error?.code === "23505"
                ? "A source with this name already exists"
                : (error?.message ?? "Failed"),
          };
        }
        return { ok: true, source_id: row.id, ...(path ? { path } : {}) };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "Failed" };
      }
    },
  );

export const catalogCrawlSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), source_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<CatalogError | { ok: true; stats: CrawlStats }> => {
    try {
      const { sb, userId } = await requireUser(data.access_token);
      // Who may see it, as the caller: their own source, or one shared with
      // them. Not its credentials, which no browser role can read (R560).
      const { data: seen, error } = await sb
        .from("catalog_sources")
        .select("id, user_id, status")
        .eq("id", data.source_id)
        .maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!seen) return { ok: false, error: "Source not found" };
      // A shared source is now READABLE by grantees (IAM), but crawling mutates
      // the owner's source + uses the owner's warehouse credentials, so only the
      // owner may re-crawl.
      if (seen.user_id !== userId) {
        return { ok: false, error: "Only the owner can re-crawl a shared source" };
      }
      // A fast answer from what was read; runCrawl's claim is what holds (R315).
      if (seen.status === "crawling")
        return { ok: false, error: new CrawlAlreadyRunning().message };
      const admin = await serviceClient();
      const { data: source, error: readErr } = await admin
        .from("catalog_sources")
        .select("*")
        .eq("id", seen.id)
        .eq("user_id", userId)
        .maybeSingle();
      if (readErr) return { ok: false, error: readErr.message };
      if (!source) return { ok: false, error: "Source not found" };

      const stats = await runCrawl(
        userId,
        source,
        async (connectionId) =>
          (await loadWarehouseConnectionForUser(sb, { connectionId }, userId)).config,
        async (src) => loadStorageConfig(userId, src),
      );
      return { ok: true, stats };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Crawl failed" };
    }
  });

export const catalogDeleteSource = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), source_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<CatalogError | { ok: true }> => {
    try {
      const { sb } = await requireUser(data.access_token);
      // RLS lets grantees SELECT a shared source but not delete it (owner-only
      // write policy) — a grantee's delete matches 0 rows, so surface that
      // rather than a misleading success.
      const { error, count } = await sb
        .from("catalog_sources")
        .delete({ count: "exact" })
        .eq("id", data.source_id);
      if (error) return { ok: false, error: error.message };
      if (!count) return { ok: false, error: "Only the owner can delete this source" };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed" };
    }
  });

/**
 * Tables a bucket exposes to SQL — the crawled files, with the names to type.
 *
 * Cheap: reads catalog_assets, never the bucket. The Workbench calls it to
 * populate its explorer, so it must not cost an S3 round trip per keystroke.
 */
export const catalogListStorageTables = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), source_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<CatalogError | { ok: true; tables: ObjectStoreTable[] }> => {
    try {
      const { userId } = await requireUser(data.access_token);
      const { listObjectStoreTables } = await import("@/utils/catalog/objectStoreQuery.server");
      return { ok: true, tables: await listObjectStoreTables(userId, data.source_id) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed" };
    }
  });
