// Iceberg interop, the engine half: attach every registered REST catalog to
// the shared DuckDB instance, mount a namespace as a lakehouse schema of
// views, publish a lakehouse table into a catalog, copy an Iceberg table in.
//
// Governance stays where it is for everything else on the lakehouse: a
// mount is a schema row with owner and IAM shares, its views are read
// through the per-user statement guard, and a user statement can never name
// an attached catalog directly (the guard refuses every catalog but `lake`).
// Publishing and importing run here, as the caller, after ownership checks.
import type { DuckDBConnection } from "@duckdb/node-api";
import { LAKEHOUSE_TABLE_NAME, LAKEHOUSE_TABLE_RULE } from "@/lib/lakehousePolicyInput";
import type { LakehouseResult } from "@/utils/lakehouse/core.server";
import {
  allSnapshotIds,
  fileCountsFrom,
  inspectIcebergMetadata,
  mountViewTarget,
  resolveSnapshotRef,
  type IcebergFileCounts,
  type IcebergInspection,
} from "@/utils/lakehouse/icebergInspect";
import { assertPrivatePath, describeConnectivity } from "@/utils/providers/connectivityPath.server";
import { assertPublicUrl } from "@/utils/ssrfGuard.server";
import { randomBytes } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { auditEvent } from "@/utils/audit.server";
import {
  ICEBERG_NAME,
  ICEBERG_NAMESPACE,
  ICEBERG_TABLE,
  duplicateKeysSql,
  upsertKeyError,
  icebergAlias,
  icebergLayoutError,
  icebergMergeSql,
  type IcebergPublishLayout,
  icebergAttachSql,
  icebergDescribeSql,
  icebergDetachSql,
  icebergDropTableSql,
  icebergImportSql,
  icebergListNamespacesSql,
  icebergListTablesSql,
  icebergOverwriteSql,
  icebergPublishSql,
  v3OnlyColumns,
  icebergRetiredName,
  icebergSourceColumnsSql,
  icebergStagingName,
  icebergSwapBackSql,
  icebergSecretNames,
  icebergSecretSql,
  icebergViewName,
  icebergViewSql,
  sameColumns,
  validateIcebergCatalog,
  type IcebergCatalogConfig,
} from "@/utils/lakehouse/iceberg";
import { resolveSecretRefs } from "@/utils/secrets.server";

export type IcebergCatalogRow = Database["public"]["Tables"]["iceberg_catalogs"]["Row"];

const qi = (v: string) => `"${v.replace(/"/g, '""')}"`;

export function configOf(row: IcebergCatalogRow): IcebergCatalogConfig {
  return {
    name: row.name,
    endpoint: row.endpoint,
    warehouse: row.warehouse,
    auth_type: row.auth_type as IcebergCatalogConfig["auth_type"],
    token_secret: row.token_secret ?? "",
    client_id_secret: row.client_id_secret ?? "",
    client_secret_secret: row.client_secret_secret ?? "",
    oauth2_server_uri: row.oauth2_server_uri ?? "",
    storage: row.storage as IcebergCatalogConfig["storage"],
    // Absent until migration 20261104000000 runs: no rule.
    require_private: row.require_private === true,
  };
}

/** The catalog's credentials, resolved from the owner's secrets by name. */
async function catalogSecrets(
  userId: string,
  cfg: IcebergCatalogConfig,
): Promise<{ token?: string; client_id?: string; client_secret?: string }> {
  const out: { token?: string; client_id?: string; client_secret?: string } = {};
  // The owner typed both URLs, so a secret shared with them resolves only
  // toward the host that receives it, if its owner allowed that host (R419,
  // VA-2026-10-25-30): the bearer token goes to the catalog, OAuth2 client
  // credentials to the token server (the catalog's own when none is set).
  const tokenServer = cfg.oauth2_server_uri?.trim() || cfg.endpoint;
  for (const { key, secret } of icebergSecretNames(cfg)) {
    const ref = `{{secret:${secret}}}`;
    const value = await resolveSecretRefs(userId, ref, {
      sendTo: [key === "token" ? cfg.endpoint : tokenServer],
    });
    if (!value || value === ref) {
      throw new Error(`The secret "${secret}" is not set for this account (Settings → Secrets).`);
    }
    out[key] = value;
  }
  return out;
}

/**
 * A catalog refused before anything was sent to it: its endpoint or token
 * server is in the always-refused tier. Named so a caller does not report it
 * as a catalog that failed to answer (a private-path refusal is a
 * PrivatePathRequiredError, named likewise).
 */
export class IcebergCatalogRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IcebergCatalogRefused";
  }
}

/** The URLs the engine calls for a catalog: its endpoint, and its token server when it names one. */
function catalogUrls(
  cfg: IcebergCatalogConfig,
): (readonly ["endpoint" | "OAuth2 server URI", string])[] {
  return (
    [
      ["endpoint", cfg.endpoint],
      ["OAuth2 server URI", cfg.oauth2_server_uri],
    ] as const
  ).filter(([, raw]) => Boolean(raw?.trim()));
}

const PRIVATE_PATH_ADVICE =
  "Check the catalog's private DNS zone, or the route to it over the VPN or peering link. A proxy " +
  "does not count here: the lakehouse engine decides itself whether to use one.";

/**
 * The catalog's endpoint and token URL are user-supplied, and DuckDB's iceberg
 * extension calls them itself, from the shared engine — nothing on that path
 * goes through safeFetch. Every attach (the save's probe, the sync, a remount)
 * checks both first: metadata and link-local are refused by name and by every
 * address the name resolves to. Private addresses stay allowed, as for the
 * crawler: a self-hosted REST catalog on the deployment's network is normal (R387).
 *
 * A catalog that requires a private network path (R428) must also resolve,
 * from this server, only to private addresses, both names. A proxy is not
 * counted, as it is for a model provider: the engine reads the proxy from the
 * environment itself (HTTP_PROXY, HTTPS_PROXY, NO_PROXY), so this server
 * cannot vouch for which way a call goes. `onRefuse` hears a private-path
 * refusal, for the audit log.
 */
export async function assertIcebergUrlsAllowed(
  cfg: IcebergCatalogConfig,
  onRefuse?: (detail: string) => void,
): Promise<void> {
  for (const [label, raw] of catalogUrls(cfg)) {
    const r = await assertPublicUrl(raw, { allowPrivate: true });
    if (!r.ok) throw new IcebergCatalogRefused(`Iceberg catalog ${label}: ${r.error}`);
    if (cfg.require_private) {
      await assertPrivatePath(raw, `The Iceberg catalog "${cfg.name}"`, onRefuse, {
        direct: true,
        advice: PRIVATE_PATH_ADVICE,
      });
    }
  }
}

/** A private-path refusal, for the audit log. */
function auditRefusal(userId: string, cfg: IcebergCatalogConfig) {
  return (detail: string) =>
    auditEvent({
      userId,
      action: "lakehouse.iceberg.private_path.refused",
      resourceType: "iceberg_catalog",
      resourceName: cfg.name,
      detail: { reason: detail },
    });
}

/**
 * How the engine would reach each of the catalog's names, one line each, for
 * the person adding it: the addresses the name resolves to from this server
 * and whether they are private, with the TLS certificate for an https name.
 * The proxy is noted, not assumed: the engine decides from the environment.
 */
export async function icebergCatalogPath(
  cfg: Pick<IcebergCatalogConfig, "endpoint" | "oauth2_server_uri">,
): Promise<{ label: string; summary: string; private: boolean }[]> {
  const out: { label: string; summary: string; private: boolean }[] = [];
  for (const [label, raw] of catalogUrls(cfg as IcebergCatalogConfig)) {
    const r = await assertPublicUrl(raw, { allowPrivate: true });
    if (!r.ok) throw new IcebergCatalogRefused(`Iceberg catalog ${label}: ${r.error}`);
    const tls = new URL(raw).protocol === "https:";
    const path = await describeConnectivity(raw, { tls, direct: true });
    const proxy = process.env.HTTP_PROXY || process.env.HTTPS_PROXY;
    out.push({
      label,
      summary: proxy
        ? `${path.summary}; with a proxy set, the engine uses it unless NO_PROXY names the host`
        : path.summary,
      private: path.privateAddress === true,
    });
  }
  return out;
}

/** CREATE SECRET (when the auth needs one) then ATTACH, under the given alias. */
export async function attachIcebergCatalog(
  c: DuckDBConnection,
  userId: string,
  cfg: IcebergCatalogConfig,
  alias: string,
): Promise<void> {
  await assertIcebergUrlsAllowed(cfg, auditRefusal(userId, cfg));
  const secretSql = icebergSecretSql(alias, cfg, await catalogSecrets(userId, cfg));
  if (secretSql) await c.run(secretSql);
  await c.run(icebergAttachSql(alias, cfg));
}

/**
 * Attachments are per engine instance, and the app runs one instance per
 * worker: a catalog registered on one worker must reach the others, and a
 * catalog removed must leave them. So every connection syncs, at most every
 * SYNC_MS, against the catalog rows - a DB read a few times a minute, never
 * per statement - and a statement that still meets a missing catalog asks
 * for a forced sync and retries once.
 */
const attached = new Set<string>();
let lastSync = 0;
const SYNC_MS = 15_000;
/**
 * A catalog that failed to attach waits this long before the next try: each
 * attempt holds the connection it runs on for the endpoint's timeout and
 * writes the row, and a dead endpoint retried every sync would tax every
 * user of the lakehouse. A forced sync tries at once.
 */
const failedAt = new Map<string, number>();
const RETRY_FAILED_MS = 5 * 60_000;
/** Why a catalog is not attached on this instance, for a statement that meets it. */
const notAttached = new Map<string, { name: string; owner: string; reason: string }>();
/**
 * An attach in flight, by catalog id (R562). The routine sync runs on a
 * connection of its own while statements run on theirs, so a statement that
 * meets the same catalog waits for that attempt rather than starting a second.
 */
const attaching = new Map<string, Promise<void>>();
/** The routine sync in flight on this instance, if any: one at a time. */
let routine: Promise<void> | null = null;

/** It failed here, or another instance wrote its failure on the row. */
function knownFailing(row: IcebergCatalogRow): boolean {
  return failedAt.has(row.id) || Boolean(row.last_error);
}

/**
 * The routine sync, off the caller's path (R562). FOUND IN R561's UI round:
 * the feature views list took 18.5 s on every open. A worker whose backoff
 * had run out retried two dead endpoints inside the connection the page
 * asked for, 8.7 s each, and with 8 workers each keeping its own backoff a
 * page usually landed on one that was due. Every lakehouse read paid it.
 *
 * The sync now runs on its own connection (an attach does not hold up other
 * connections: measured 4 ms for a query on one while another waited 8.7 s
 * on a dead endpoint). Catalogs not known to be failing go first, and the
 * caller waits for those, so a catalog that answers is attached before the
 * caller's first statement, as before. Those known to be failing are tried
 * after the caller has gone on.
 */
export function syncIcebergCatalogs(connect: () => Promise<DuckDBConnection>): Promise<void> {
  if (routine || Date.now() - lastSync < SYNC_MS) return Promise.resolve();
  let release: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (release = resolve));
  routine = (async () => {
    const c = await connect();
    try {
      await syncCatalogs(c, false, null, release);
    } finally {
      c.closeSync();
    }
  })()
    .catch((e) => console.warn("[lakehouse] iceberg catalogs:", (e as Error).message))
    .finally(() => {
      routine = null;
      release();
    });
  return ready;
}

/**
 * Attach every active catalog this instance lacks, detach the ones removed,
 * on the caller's connection. A catalog that fails to attach is noted on its
 * row and skipped, so one dead endpoint never blocks the lakehouse; it is
 * tried again after RETRY_FAILED_MS. `only` (a catalog's alias, from the
 * statement that met it missing) limits a forced sync to that catalog: the
 * statement waits for its own catalog, not for every dead one.
 */
export async function ensureIcebergCatalogs(
  c: DuckDBConnection,
  force = false,
  only: string | null = null,
): Promise<void> {
  await syncCatalogs(c, force, only, () => undefined);
}

async function syncCatalogs(
  c: DuckDBConnection,
  force: boolean,
  only: string | null,
  ready: () => void,
): Promise<void> {
  const now = Date.now();
  if (!force && now - lastSync < SYNC_MS) return;
  if (!only) lastSync = now;
  const { data: rows, error } = await supabaseAdmin
    .from("iceberg_catalogs")
    .select("*")
    .eq("is_active", true);
  // FOUND BY READING (R372). This dropped its error, so a read that failed
  // answered no catalogs and every attached catalog was detached below: a
  // query on a mounted schema then failed until a later sync attached it
  // again. A list that could not be read changes nothing.
  if (error) {
    console.warn(
      `[lakehouse] Iceberg catalogs not synced: their list could not be read: ${error.message}`,
    );
    return;
  }
  const live = new Set<string>();
  // Not known to be failing first: the caller is released (ready) at the
  // first known-failing catalog this sync would try, never before the rest.
  const ordered = [...((rows ?? []) as IcebergCatalogRow[])].sort(
    (a, b) => Number(knownFailing(a)) - Number(knownFailing(b)),
  );
  for (const row of ordered) {
    live.add(row.id);
    if (only && icebergAlias(row.id) !== only) continue;
    if (attached.has(row.id)) {
      // A catalog that requires a private path is checked again at every
      // sync, not only when it attached: a private DNS zone that goes
      // missing later must not leave the engine calling a public address.
      if (row.require_private === true) {
        try {
          await assertIcebergUrlsAllowed(configOf(row), auditRefusal(row.user_id, configOf(row)));
        } catch (e) {
          await c.run(icebergDetachSql(icebergAlias(row.id))).catch(() => undefined);
          attached.delete(row.id);
          failedAt.set(row.id, Date.now());
          const message = (e as Error).message.slice(0, 500);
          notAttached.set(row.id, { name: row.name, owner: row.user_id, reason: message });
          console.warn(`[lakehouse] iceberg catalog "${row.name}" detached:`, message);
          await supabaseAdmin
            .from("iceberg_catalogs")
            .update({ last_error: message })
            .eq("id", row.id)
            .then(() => undefined);
        }
      }
      continue;
    }
    const inFlight = attaching.get(row.id);
    if (inFlight) {
      // Another connection is attaching it: a statement that needs it waits
      // for that attempt; the routine sync leaves it alone.
      if (only) await inFlight;
      continue;
    }
    if (!force && now - (failedAt.get(row.id) ?? 0) < RETRY_FAILED_MS) continue;
    if (knownFailing(row)) ready();
    await attachOne(c, row);
  }
  ready();
  for (const id of [...attached]) {
    if (live.has(id)) continue;
    await c.run(icebergDetachSql(icebergAlias(id))).catch(() => undefined);
    attached.delete(id);
  }
}

/** One attach attempt, noted on the row either way; one per catalog at a time. */
function attachOne(c: DuckDBConnection, row: IcebergCatalogRow): Promise<void> {
  const attempt = (async () => {
    try {
      await attachIcebergCatalog(c, row.user_id, configOf(row), icebergAlias(row.id));
      attached.add(row.id);
      failedAt.delete(row.id);
      notAttached.delete(row.id);
      if (row.last_error) {
        await supabaseAdmin.from("iceberg_catalogs").update({ last_error: null }).eq("id", row.id);
      }
    } catch (e) {
      failedAt.set(row.id, Date.now());
      const message = (e as Error).message.slice(0, 500);
      notAttached.set(row.id, { name: row.name, owner: row.user_id, reason: message });
      console.warn(`[lakehouse] iceberg catalog "${row.name}" did not attach:`, message);
      await supabaseAdmin
        .from("iceberg_catalogs")
        .update({ last_error: message })
        .eq("id", row.id)
        .then(() => undefined);
    }
  })().finally(() => attaching.delete(row.id));
  attaching.set(row.id, attempt);
  return attempt;
}

/** The engine's own words for a statement that met a catalog this instance has not attached. */
export function isMissingIcebergCatalogError(message: string): boolean {
  return /Catalog "ice_[0-9a-f]{32}" does not exist/.test(message);
}

/** The alias of the catalog such a statement met, for a forced sync of that one alone. */
export function missingIcebergAlias(message: string): string | null {
  return /Catalog "(ice_[0-9a-f]{32})" does not exist/.exec(message)?.[1] ?? null;
}

/**
 * What to say when a statement still meets a missing catalog after a forced
 * sync: which catalog, and why this instance could not attach it. FOUND IN
 * R428's second UI round: a catalog detached because its name had stopped
 * resolving privately answered a query with the engine's `Catalog
 * "ice_432b…" does not exist!`, which names neither the catalog nor the rule.
 * The owner hears the reason on the catalog's row; anyone else, who may read
 * a shared mount, hears the catalog's name and not its endpoint. Null when
 * this instance knows no reason.
 */
export function explainMissingIcebergCatalog(message: string, userId: string): string | null {
  const alias = missingIcebergAlias(message);
  if (!alias) return null;
  for (const [id, why] of notAttached) {
    if (icebergAlias(id) !== alias) continue;
    return why.owner === userId
      ? `This statement reads the Iceberg catalog "${why.name}", which is not attached: ${why.reason}`
      : `This statement reads the Iceberg catalog "${why.name}", which is not attached on this server; its owner can see why under Lakehouse → Iceberg.`;
  }
  return null;
}

const NO_EXTENSION =
  "The Iceberg extension is not loaded on this lakehouse engine; the server log at boot says why.";

/** A connection with the catalog attached (idempotent), for one operation. */
async function withCatalog<T>(
  row: IcebergCatalogRow,
  fn: (c: DuckDBConnection, alias: string) => Promise<T>,
): Promise<T> {
  const { lakehouseConnection, icebergExtensionAvailable } =
    await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  if (!icebergExtensionAvailable()) {
    c.closeSync();
    throw new Error(NO_EXTENSION);
  }
  const alias = icebergAlias(row.id);
  try {
    await attachIcebergCatalog(c, row.user_id, configOf(row), alias);
    attached.add(row.id);
    return await fn(c, alias);
  } finally {
    c.closeSync();
  }
}

async function firstColumn(c: DuckDBConnection, sql: string): Promise<string[]> {
  const rows = await (await c.run(sql)).getRows();
  return rows.map((r) => String(r[0]));
}

/**
 * Try a catalog before it is saved: attach under a throwaway alias, list its
 * namespaces, detach. The answer is the namespaces, or the reason it failed
 * in the engine's words.
 */
export async function probeIcebergCatalog(
  userId: string,
  cfg: IcebergCatalogConfig,
): Promise<string[]> {
  const bad = validateIcebergCatalog(cfg);
  if (bad) throw new Error(bad);
  const { lakehouseConnection, icebergExtensionAvailable } =
    await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  if (!icebergExtensionAvailable()) {
    c.closeSync();
    throw new Error(NO_EXTENSION);
  }
  const alias = `ice_probe_${Math.random().toString(36).slice(2, 10)}`;
  try {
    await attachIcebergCatalog(c, userId, cfg, alias);
    return await firstColumn(c, icebergListNamespacesSql(alias));
  } finally {
    await c.run(icebergDetachSql(alias)).catch(() => undefined);
    c.closeSync();
  }
}

export async function listIcebergNamespaces(row: IcebergCatalogRow): Promise<string[]> {
  return withCatalog(row, (c, alias) => firstColumn(c, icebergListNamespacesSql(alias)));
}

export async function listIcebergTables(
  row: IcebergCatalogRow,
  namespace: string,
): Promise<string[]> {
  if (!ICEBERG_NAMESPACE.test(namespace))
    throw new Error("That namespace name is not usable here.");
  return withCatalog(row, (c, alias) => firstColumn(c, icebergListTablesSql(alias, namespace)));
}

/** Create or refresh the views of a mount: one per table the namespace has now. */
async function syncMountViews(
  c: DuckDBConnection,
  alias: string,
  namespace: string,
  schemaName: string,
): Promise<{ views: number; skipped: number }> {
  await c.run(`CREATE SCHEMA IF NOT EXISTS ${qi(schemaName)}`);
  const tables = await firstColumn(c, icebergListTablesSql(alias, namespace));
  let views = 0;
  let skipped = 0;
  for (const table of tables) {
    const view = icebergViewName(table);
    if (!view) {
      skipped++;
      continue;
    }
    try {
      await c.run(icebergViewSql(schemaName, view, alias, namespace, table));
      views++;
    } catch {
      skipped++;
    }
  }
  return { views, skipped };
}

/**
 * Mount one namespace as a lakehouse schema: a schema row (owner, shares,
 * the guard) and a read-only view per table. Nothing is copied.
 */
export async function mountIcebergNamespace(args: {
  row: IcebergCatalogRow;
  namespace: string;
  schemaName: string;
}): Promise<{ id: string; views: number; skipped: number }> {
  if (!ICEBERG_NAMESPACE.test(args.namespace)) {
    throw new Error("That namespace name is not usable here.");
  }
  if (!ICEBERG_NAME.test(args.schemaName)) {
    throw new Error(
      "Name the schema with lowercase letters, digits and underscores, starting with a letter.",
    );
  }
  const { data: schemaRow, error } = await supabaseAdmin
    .from("lakehouse_schemas")
    .insert({
      name: args.schemaName,
      user_id: args.row.user_id,
      description: `Iceberg mount of "${args.row.name}" · ${args.namespace}`,
      iceberg_catalog_id: args.row.id,
      iceberg_namespace: args.namespace,
    })
    .select("id")
    .single();
  if (error || !schemaRow) {
    throw new Error(
      error?.code === "23505"
        ? `Schema "${args.schemaName}" already exists`
        : (error?.message ?? "Failed"),
    );
  }
  try {
    const counts = await withCatalog(args.row, (c, alias) =>
      syncMountViews(c, alias, args.namespace, args.schemaName),
    );
    auditEvent({
      userId: args.row.user_id,
      action: "lakehouse.iceberg.mount",
      resourceType: "lakehouse_schema",
      resourceId: schemaRow.id,
      resourceName: args.schemaName,
      detail: { catalog: args.row.name, namespace: args.namespace, ...counts },
    });
    return { id: schemaRow.id, ...counts };
  } catch (e) {
    await supabaseAdmin.from("lakehouse_schemas").delete().eq("id", schemaRow.id);
    throw new Error(`Could not mount: ${(e as Error).message}`);
  }
}

/** Re-read the namespace and bring the mount's views level with it. */
export async function refreshIcebergMount(args: {
  row: IcebergCatalogRow;
  namespace: string;
  schemaName: string;
}): Promise<{ views: number; skipped: number }> {
  return withCatalog(args.row, (c, alias) =>
    syncMountViews(c, alias, args.namespace, args.schemaName),
  );
}

/**
 * Real tables in a mount's schema: things the mount did not make, since a
 * mount holds only views. FOUND IN R111: the statement guard let writes into
 * an Iceberg mount through, and removing the catalog drops each mount with
 * CASCADE, which took such a table with it. The guard now refuses those
 * writes; this is how a removal finds any that got in before.
 */
export async function mountForeignTables(schemaName: string): Promise<string[]> {
  const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  try {
    return await firstColumn(
      c,
      `SELECT table_name FROM duckdb_tables() WHERE database_name = 'lake' ` +
        `AND schema_name = '${schemaName.replace(/'/g, "''")}' ORDER BY 1`,
    );
  } finally {
    c.closeSync();
  }
}

/** Drop a mount's schema from the engine; the row goes with the caller's delete. */
export async function dropIcebergMountSchema(schemaName: string): Promise<void> {
  const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  try {
    await c.run(`DROP SCHEMA IF EXISTS ${qi(schemaName)} CASCADE`);
  } finally {
    c.closeSync();
  }
}

/** Detach a catalog from the engine (after its mounts are gone). */
export async function detachIcebergCatalog(catalogId: string): Promise<void> {
  const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  try {
    await c.run(icebergDetachSql(icebergAlias(catalogId)));
    attached.delete(catalogId);
  } finally {
    c.closeSync();
  }
}

/**
 * A table name in the catalog. FOUND IN R457: this refused hyphens, so a
 * table like `daily-metrics` could be mounted (its view is daily_metrics) but
 * not imported, and no table could be published under such a name.
 */
const TABLE_NAME = ICEBERG_TABLE;

// ── Inspecting a mounted table, and time travel on it (R457) ────────────────

/**
 * The Iceberg table behind a mount's view, from the view's SQL as the engine
 * keeps it. The view name alone does not say: icebergViewName lowercases and
 * replaces characters, so `Daily-Metrics` and `daily_metrics` map to the same
 * view, and only the view body names the table it reads.
 */
async function mountTarget(
  c: DuckDBConnection,
  row: IcebergCatalogRow,
  schemaName: string,
  view: string,
): Promise<{ alias: string; namespace: string; table: string; qualified: string }> {
  const rows = await (
    await c.run(
      `SELECT sql FROM duckdb_views() WHERE database_name = 'lake' AND schema_name = ` +
        `'${schemaName.replace(/'/g, "''")}' AND view_name = '${view.replace(/'/g, "''")}'`,
    )
  ).getRows();
  const target = rows.length ? mountViewTarget(String(rows[0][0])) : null;
  if (!target || target.alias !== icebergAlias(row.id)) {
    throw new Error(`${schemaName}.${view} is not a table of this Iceberg mount.`);
  }
  return {
    ...target,
    qualified: `${qi(target.alias)}.${qi(target.namespace)}.${qi(target.table)}`,
  };
}

async function tableMetadata(c: DuckDBConnection, qualified: string): Promise<unknown> {
  // Only the metadata column: the same answer carries the catalog's config
  // and any storage credentials it vended, and neither leaves this function.
  const reader = await c.runAndReadAll(
    `SELECT metadata FROM iceberg_load_table_response(${qualified})`,
  );
  const rows = reader.getRowObjectsJson() as { metadata?: unknown }[];
  if (!rows.length) throw new Error("The catalog returned no metadata for this table.");
  return rows[0].metadata ?? null;
}

async function tableFileCounts(
  c: DuckDBConnection,
  qualified: string,
): Promise<IcebergFileCounts | null> {
  try {
    const rows = await (
      await c.run(
        // Manifests also list the files a snapshot removed (status DELETED):
        // counted, they made 48 live deletion vectors read as 50 (R457, UI).
        `SELECT manifest_content, content, file_format, count(*)::BIGINT, ` +
          `coalesce(sum(record_count), 0)::BIGINT FROM iceberg_metadata(${qualified}) ` +
          `WHERE status <> 'DELETED' GROUP BY ALL`,
      )
    ).getRows();
    return fileCountsFrom(
      rows.map((r) => ({
        manifest_content: String(r[0] ?? ""),
        content: String(r[1] ?? ""),
        file_format: String(r[2] ?? ""),
        files: Number(r[3] ?? 0),
        records: Number(r[4] ?? 0),
      })),
    );
  } catch {
    // The file listing reads every manifest; a table too large or a manifest
    // the engine cannot read costs the upkeep advice, never the panel.
    return null;
  }
}

/**
 * Where a Spark job finds a mount's table (R459): its names in the catalog,
 * the snapshot current now (as a string: ids pass 2^53), and its location.
 */
export async function icebergSparkTarget(args: {
  row: IcebergCatalogRow;
  schemaName: string;
  view: string;
}): Promise<{
  catalog_id: string;
  namespace: string;
  table: string;
  snapshot_id: string | null;
  location: string | null;
}> {
  return withCatalog(args.row, async (c) => {
    const t = await mountTarget(c, args.row, args.schemaName, args.view);
    const md = (await tableMetadata(c, t.qualified)) as Record<string, unknown> | null;
    const raw = md?.["current-snapshot-id"];
    const snap = raw === null || raw === undefined ? null : String(raw);
    return {
      catalog_id: args.row.id,
      namespace: t.namespace,
      table: t.table,
      // -1 is how a v1 table says it has no snapshot yet.
      snapshot_id: snap && /^\d{1,20}$/.test(snap) ? snap : null,
      location: typeof md?.location === "string" ? md.location : null,
    };
  });
}

/**
 * A catalog's credentials for a Spark session, after the same URL checks an
 * attach makes: the cluster calls the catalog itself, so a catalog this
 * server would refuse to attach is not handed to it either.
 */
export async function icebergSparkCredentials(
  userId: string,
  row: IcebergCatalogRow,
): Promise<{ token?: string; client_id?: string; client_secret?: string }> {
  const cfg = configOf(row);
  await assertIcebergUrlsAllowed(cfg, auditRefusal(userId, cfg));
  return catalogSecrets(row.user_id, cfg);
}

/** What a mounted Iceberg table is: format, schema history, partitioning, snapshots, refs, upkeep. */
export async function inspectMountedTable(args: {
  row: IcebergCatalogRow;
  schemaName: string;
  view: string;
}): Promise<IcebergInspection & { namespace: string; table: string; catalog: string }> {
  return withCatalog(args.row, async (c) => {
    const t = await mountTarget(c, args.row, args.schemaName, args.view);
    const metadata = await tableMetadata(c, t.qualified);
    const files = await tableFileCounts(c, t.qualified);
    return {
      ...inspectIcebergMetadata(metadata, files, {
        catalog: args.row.name,
        namespace: t.namespace,
        table: t.table,
      }),
      namespace: t.namespace,
      table: t.table,
      catalog: args.row.name,
    };
  });
}

/**
 * The mounted table as it was at a snapshot, a branch or a tag. The caller
 * has checked schema access and that no policy applies to this reader.
 */
export async function timeTravelMountedTable(args: {
  row: IcebergCatalogRow;
  schemaName: string;
  view: string;
  ref: string;
  rowCap: number;
}): Promise<{ result: LakehouseResult; snapshot_id: string }> {
  const { runServerRead } = await import("@/utils/lakehouse/core.server");
  return withCatalog(args.row, async (c) => {
    const t = await mountTarget(c, args.row, args.schemaName, args.view);
    const metadata = await tableMetadata(c, t.qualified);
    const view = inspectIcebergMetadata(metadata, null, {
      catalog: args.row.name,
      namespace: t.namespace,
      table: t.table,
    });
    const id = resolveSnapshotRef(view.refs, allSnapshotIds(metadata), args.ref.trim());
    if (!id) throw new Error(`This table has no snapshot, branch or tag named "${args.ref}".`);
    const result = await runServerRead(
      c,
      `SELECT * FROM ${t.qualified} AT (VERSION => ${id}) LIMIT ${args.rowCap + 1}`,
      { rowCap: args.rowCap },
    );
    return { result, snapshot_id: id };
  });
}

/**
 * Publish a lakehouse table into the catalog: the namespace if needed, then
 * the table from the source's columns, then its rows. The caller has already
 * checked that the source schema is theirs to read.
 */
export async function publishToIceberg(args: {
  row: IcebergCatalogRow;
  namespace: string;
  table: string;
  sourceSchema: string;
  sourceTable: string;
  mode: "create" | "replace" | "upsert";
  userId: string;
  /** Format version and partition spec for a table this publish creates. */
  layout?: IcebergPublishLayout;
  /** Key columns, for an upsert. */
  keys?: string[];
}): Promise<{ rows: number; format_version: number | null }> {
  if (!ICEBERG_NAMESPACE.test(args.namespace))
    throw new Error("That namespace name is not usable here.");
  if (!TABLE_NAME.test(args.table)) throw new Error("That table name is not usable here.");
  let writtenAs: number | null = null;
  const rows = await withCatalog(args.row, async (c, alias) => {
    const token = randomBytes(4).toString("hex");
    const staging = icebergStagingName(args.table, token);
    const retired = icebergRetiredName(args.table, token);
    const columns = (
      await (await c.run(icebergSourceColumnsSql(args.sourceSchema, args.sourceTable))).getRows()
    ).map((r) => ({ name: String(r[0]), type: String(r[1]) }));
    // A VARIANT, TIMESTAMP_NS or GEOMETRY column fits only format v3, and in
    // a v2 table the catalog answers a bare HTTP 500 (R457, measured). Asked
    // for v2, the publish is refused in words; asked for nothing (a caller
    // from before layouts), such a table is written as v3.
    const layout =
      args.layout ??
      (v3OnlyColumns(columns).length ? ({ formatVersion: 3, partition: [] } as const) : undefined);
    if (layout) {
      const bad = icebergLayoutError(layout, columns);
      if (bad) throw new Error(bad);
      writtenAs = layout.formatVersion;
    }
    const countRows = async () => {
      const [n] = await firstColumn(
        c,
        `SELECT count(*) FROM ${qi(alias)}.${qi(args.namespace)}.${qi(args.table)}`,
      );
      return Number(n ?? 0);
    };
    if (args.mode === "upsert") {
      const keys = args.keys ?? [];
      const badKeys = upsertKeyError(keys, columns);
      if (badKeys) throw new Error(badKeys);
      const current = await c
        .run(icebergDescribeSql(alias, args.namespace, args.table))
        .then(async (r) =>
          (await r.getRows()).map((row) => ({ name: String(row[0]), type: String(row[1]) })),
        )
        .catch(() => null);
      if (!current) {
        throw new Error(
          `${args.namespace}.${args.table} does not exist yet; publish it once, then upsert into it.`,
        );
      }
      if (!sameColumns(current, columns)) {
        throw new Error(
          `${args.namespace}.${args.table} has other columns than ${args.sourceSchema}.${args.sourceTable}; an upsert needs the same columns in the same order. Replace it instead.`,
        );
      }
      const [dups] = await firstColumn(
        c,
        duplicateKeysSql(args.sourceSchema, args.sourceTable, keys),
      );
      if (Number(dups ?? 0) > 0) {
        throw new Error(
          `${Number(dups).toLocaleString()} key value(s) appear more than once in ${args.sourceSchema}.${args.sourceTable}, so the upsert could not tell which row to keep. Nothing was written.`,
        );
      }
      try {
        await c.run(
          icebergMergeSql({
            alias,
            namespace: args.namespace,
            table: args.table,
            sourceSchema: args.sourceSchema,
            sourceTable: args.sourceTable,
            columns,
            keys,
          }),
        );
      } catch (e) {
        await c.run("ROLLBACK;").catch(() => {});
        throw new Error(
          `${(e as Error).message}. ${args.namespace}.${args.table} was not changed.`,
        );
      }
      return countRows();
    }
    const plan = icebergPublishSql({
      layout,
      alias,
      namespace: args.namespace,
      table: args.table,
      sourceSchema: args.sourceSchema,
      sourceTable: args.sourceTable,
      mode: args.mode,
      columns,
      staging,
      retired,
    });
    // FOUND IN R182. A replace left the catalog without the table while it
    // dropped, recreated and refilled it. When the old table already has the
    // new data's columns, the replace is one transaction instead: its rows
    // deleted and the new ones inserted, one commit, never a gap. A table
    // that does not exist, or has other columns, takes the staged swap.
    if (args.mode === "replace") {
      const current = await c
        .run(icebergDescribeSql(alias, args.namespace, args.table))
        .then(async (r) =>
          (await r.getRows()).map((row) => ({ name: String(row[0]), type: String(row[1]) })),
        )
        .catch(() => null);
      if (current && sameColumns(current, columns)) {
        try {
          await c.run(
            icebergOverwriteSql({
              alias,
              namespace: args.namespace,
              table: args.table,
              sourceSchema: args.sourceSchema,
              sourceTable: args.sourceTable,
              columns,
            }),
          );
        } catch (e) {
          await c.run("ROLLBACK;").catch(() => {});
          throw new Error(
            `${(e as Error).message}. ${args.namespace}.${args.table} was not replaced; it keeps its old rows.`,
          );
        }
        return countRows();
      }
    }
    // In a replace, the swap. Everything before it leaves the old table
    // untouched, so a failure there is an ordinary error.
    const swap = plan.findIndex((s) => s.startsWith("BEGIN TRANSACTION;"));
    for (const [i, sql] of plan.entries()) {
      try {
        await c.run(sql);
      } catch (e) {
        const message = (e as Error).message;
        if (args.mode === "create" && i === plan.length - 1) {
          // The table was created a statement ago and its rows did not go
          // in. A create refuses an existing table, so this one is the
          // publish's own: remove it rather than leave an empty table under
          // the owner's name (R181; the CREATE TABLE AS it replaced left
          // nothing behind).
          await c.run(icebergDropTableSql(alias, args.namespace, args.table)).catch(() => {});
          throw e;
        }
        if (swap >= 0 && i < swap) {
          // The old table stands: nothing ran, or the staged write failed.
          // The staging table is this publish's own, and the new data is
          // still in the lakehouse, so remove it rather than leave a stray
          // table behind for every failed attempt.
          await c.run(icebergDropTableSql(alias, args.namespace, staging)).catch(() => {});
          throw e;
        }
        if (swap >= 0 && i === swap) {
          // The catalog applies the two renames one after the other, so a
          // swap that failed may have moved the old table aside and stopped
          // there. Put it back, then remove the staging table, and say
          // where things are if that could not be done.
          await c.run("ROLLBACK;").catch(() => {});
          const back = await c
            .run(icebergSwapBackSql(alias, args.namespace, retired, args.table))
            .then(
              () => true,
              () => false,
            );
          await c.run(icebergDropTableSql(alias, args.namespace, staging)).catch(() => {});
          throw new Error(
            back
              ? `${message}. ${args.namespace}.${args.table} was not replaced, and is as it was.`
              : `${message}. If ${args.namespace}.${args.table} is missing, the old table is at ${args.namespace}.${retired}.`,
          );
        }
        if (swap >= 0 && i === plan.length - 1) {
          // Only the old table's removal: the publish itself has landed.
          console.warn(`[iceberg] could not drop ${args.namespace}.${retired}: ${message}`);
          continue;
        }
        throw e;
      }
    }
    return countRows();
  });
  auditEvent({
    userId: args.userId,
    action: "lakehouse.iceberg.publish",
    resourceType: "lakehouse_table",
    resourceName: `${args.sourceSchema}.${args.sourceTable}`,
    detail: {
      catalog: args.row.name,
      namespace: args.namespace,
      table: args.table,
      mode: args.mode,
      rows,
      ...(writtenAs ? { format_version: writtenAs } : {}),
      ...(args.layout?.partition.length ? { partition: args.layout.partition } : {}),
      ...(args.mode === "upsert" ? { keys: args.keys ?? [] } : {}),
    },
  });
  return { rows, format_version: writtenAs };
}

/** Copy an Iceberg table into a lakehouse table the caller owns: a real DuckLake table, no dependence on the catalog. */
export async function importFromIceberg(args: {
  row: IcebergCatalogRow;
  namespace: string;
  table: string;
  targetSchema: string;
  targetTable: string;
  mode: "create" | "replace";
  userId: string;
}): Promise<{ rows: number }> {
  if (!ICEBERG_NAMESPACE.test(args.namespace))
    throw new Error("That namespace name is not usable here.");
  if (!TABLE_NAME.test(args.table)) throw new Error("That table name is not usable here.");
  // The copy is a lakehouse table, so it takes the lakehouse's rule, not the
  // catalog's (R682): Iceberg allows Orders or daily-sales, which the
  // Lakehouse could list and never open.
  if (!LAKEHOUSE_TABLE_NAME.test(args.targetTable)) {
    throw new Error(`Lakehouse table: ${LAKEHOUSE_TABLE_RULE}`);
  }
  const rows = await withCatalog(args.row, async (c, alias) => {
    await c.run(
      icebergImportSql({
        alias,
        namespace: args.namespace,
        table: args.table,
        targetSchema: args.targetSchema,
        targetTable: args.targetTable,
        mode: args.mode,
      }),
    );
    const [n] = await firstColumn(
      c,
      `SELECT count(*) FROM ${qi("lake")}.${qi(args.targetSchema)}.${qi(args.targetTable)}`,
    );
    return Number(n ?? 0);
  });
  auditEvent({
    userId: args.userId,
    action: "lakehouse.iceberg.import",
    resourceType: "lakehouse_table",
    resourceName: `${args.targetSchema}.${args.targetTable}`,
    detail: {
      catalog: args.row.name,
      namespace: args.namespace,
      table: args.table,
      mode: args.mode,
      rows,
    },
  });
  return { rows };
}
