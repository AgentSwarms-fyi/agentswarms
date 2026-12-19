// The Schema Registry page's server functions: registries, their schemas and
// versions, checking and registering a version, settings, metadata, deletes
// and sharing. Registering goes through the same core as the registry API
// (src/utils/schemaRegistry/core.server.ts), so the page and a producer meet
// the same check.
//
// A connected registry (one the team runs elsewhere) is served by the same
// functions: each one that reads or changes a schema turns to
// schemaRegistry/connected.server.ts for it, which answers in the same
// shapes, so one page shows both kinds. A connected schema is named
// "<registry id>:<subject>" (schemaRegistry/keys.ts).
//
// Maps keyed by people's own text (a schema's field names, metadata keys)
// travel as [key, value] pairs: a key named "constructor" breaks the
// transport's object encoding.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { auditEvent } from "@/utils/audit.server";
import { callerFailure } from "@/utils/callerLookup.server";
import { describeFieldChanges } from "@/utils/etl/registrySchema";
import type { ConnectionView } from "@/utils/schemaRegistry/connected.server";
import { parseSchemaKey } from "@/utils/schemaRegistry/keys";
import {
  COMPATIBILITY_MODES,
  parseSchema,
  prettyDefinition,
  SCHEMA_FORMATS,
  SchemaDefinitionError,
  topFields,
  type SchemaFormat,
} from "@/utils/schemaRegistry/compat";

type Fail = { ok: false; error: string };
const token = z.string().min(1);
const uuid = z.string().uuid();
const compatibility = z.enum(COMPATIBILITY_MODES);
const reference = z.object({
  name: z.string().trim().min(1).max(255),
  subject: z.string().trim().min(1).max(255),
  version: z.number().int().min(-1),
});
/** A schema kept here (its id) or a connected registry's ("<registry id>:<subject>"). */
const schemaKey = z
  .string()
  .min(1)
  .max(1100)
  .refine((k) => parseSchemaKey(k) !== null, "Not a schema");
const connectionInput = z
  .object({
    url: z.string().trim().min(1).max(2000),
    auth: z.enum(["none", "basic", "bearer"]).default("none"),
    username_secret: z.string().trim().max(200).default(""),
    password_secret: z.string().trim().max(200).default(""),
    token_secret: z.string().trim().max(200).default(""),
    allow_writes: z.boolean().default(false),
  })
  .superRefine((c, ctx) => {
    if (c.auth === "basic" && (!c.username_secret || !c.password_secret)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Signing in with a username and password needs a secret for each",
      });
    }
    if (c.auth === "bearer" && !c.token_secret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Signing in with a token needs the secret holding it",
      });
    }
  })
  .transform((c) => ({
    ...c,
    username_secret: c.auth === "basic" ? c.username_secret : "",
    password_secret: c.auth === "basic" ? c.password_secret : "",
    token_secret: c.auth === "bearer" ? c.token_secret : "",
  }));
type ConnectionInput = z.infer<typeof connectionInput>;
const metadataPairs = z
  .array(z.tuple([z.string().trim().min(1).max(128), z.string().max(256)]))
  .max(10);

async function caller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Unauthorized"));
  return data.user.id;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "Failed");

async function core() {
  return import("@/utils/schemaRegistry/core.server");
}

async function connected() {
  return import("@/utils/schemaRegistry/connected.server");
}

async function remote() {
  return import("@/utils/schemaRegistry/remote.server");
}

/**
 * Reach a registry with these settings as `ownerId` and read what it holds:
 * the subjects and the registry-wide compatibility, or the reason it could
 * not be read.
 */
async function probeConnection(
  ownerId: string,
  c: ConnectionInput,
): Promise<{ ok: true; subjects: string[]; compatibility: string | null } | Fail> {
  const r = await remote();
  try {
    const call = await r.openRemote(ownerId, c);
    const found = await r.probeRemote(call);
    return { ok: true, ...found };
  } catch (e) {
    if (e instanceof r.RemoteRefusal) return { ok: false, error: e.message };
    throw e;
  }
}

/** What a registry's host is, for the audit: never its path or query. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** Pairs to the stored object, refusing the keys an object cannot safely hold. */
function pairsToMetadata(pairs: [string, string][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of pairs) {
    if (["__proto__", "constructor", "prototype"].includes(k)) {
      throw new SchemaDefinitionError(`"${k}" cannot be a metadata key`);
    }
    out[k] = v;
  }
  return out;
}

const metadataToPairs = (m: Json): [string, string][] =>
  m && typeof m === "object" && !Array.isArray(m)
    ? Object.entries(m as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")])
    : [];

const fieldPairs = (f: Record<string, string> | null): [string, string][] | null =>
  f ? Object.entries(f) : null;

// ── Registries ──────────────────────────────────────────────────────────────

export type RegistrySummary = {
  id: string;
  name: string;
  description: string;
  default_compatibility: string;
  access: "own" | "read";
  owner: string | null;
  /** "builtin": kept here; "connected": a registry the team runs elsewhere. */
  kind: "builtin" | "connected";
  /** A connected registry's host. */
  host: string | null;
  /** When the app last reached a connected registry, and why it could not. */
  reached_at: string | null;
  reach_error: string | null;
  schemas: number | null;
  versions: number | null;
  updated_at: string;
};

export const listSchemaRegistries = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true; registries: RegistrySummary[] } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const found = await c.readableRegistries(userId);
      const { userLabels } = await import("@/utils/sheets/people.server");
      const owners = await userLabels([
        ...new Set(found.filter((f) => f.access === "read").map((f) => f.registry.user_id)),
      ]);
      const registries: RegistrySummary[] = [];
      const connectedIds = found
        .filter((f) => f.registry.kind === "connected")
        .map((f) => f.registry.id);
      const connections = new Map<
        string,
        {
          url: string;
          checked_at: string | null;
          check_error: string | null;
          subjects: number | null;
        }
      >();
      if (connectedIds.length) {
        const { data: rows } = await supabaseAdmin
          .from("schema_registry_connections")
          .select("registry_id, url, checked_at, check_error, subjects")
          .in("registry_id", connectedIds);
        for (const r of rows ?? []) connections.set(r.registry_id, r);
      }
      for (const { registry, access } of found) {
        const owner =
          access === "read"
            ? (owners.get(registry.user_id)?.name ?? owners.get(registry.user_id)?.email ?? null)
            : null;
        if (registry.kind === "connected") {
          const conn = connections.get(registry.id);
          registries.push({
            id: registry.id,
            name: registry.name,
            description: registry.description,
            default_compatibility: registry.default_compatibility,
            access,
            owner,
            kind: "connected",
            host: conn ? hostOf(conn.url) : null,
            reached_at: conn?.checked_at ?? null,
            reach_error: conn ? conn.check_error : "Its connection is missing",
            schemas: conn?.subjects ?? null,
            versions: null,
            updated_at: registry.updated_at,
          });
          continue;
        }
        const [s, v] = await Promise.all([
          supabaseAdmin
            .from("schema_registry_schemas")
            .select("id", { count: "exact", head: true })
            .eq("registry_id", registry.id),
          supabaseAdmin
            .from("schema_registry_versions")
            .select("id", { count: "exact", head: true })
            .eq("registry_id", registry.id)
            .eq("status", "available")
            .is("deleted_at", null),
        ]);
        registries.push({
          id: registry.id,
          name: registry.name,
          description: registry.description,
          default_compatibility: registry.default_compatibility,
          access,
          owner,
          kind: "builtin",
          host: null,
          reached_at: null,
          reach_error: null,
          schemas: s.count ?? 0,
          versions: v.count ?? 0,
          updated_at: registry.updated_at,
        });
      }
      return { ok: true, registries };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

const REGISTRY_NAME = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/,
    "A name is up to 80 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit",
  );

export const createSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        name: REGISTRY_NAME,
        description: z.string().max(2000).default(""),
        default_compatibility: compatibility.default("BACKWARD"),
        /** Given: a registry the team runs elsewhere, connected rather than kept here. */
        connection: connectionInput.optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; id: string } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      let found: { subjects: string[]; compatibility: string | null } | null = null;
      if (data.connection) {
        // Connecting reads it first: a typo or a refused sign-in is said now, not on the page.
        const probe = await probeConnection(userId, data.connection);
        if (!probe.ok) return probe;
        found = probe;
      }
      const { data: row, error } = await supabaseAdmin
        .from("schema_registries")
        .insert({
          user_id: userId,
          name: data.name,
          description: data.description,
          default_compatibility:
            found?.compatibility &&
            (COMPATIBILITY_MODES as readonly string[]).includes(found.compatibility)
              ? found.compatibility
              : data.default_compatibility,
          // Left to its default for one kept here, so it works before the connections migration.
          ...(data.connection ? { kind: "connected" } : {}),
        })
        .select("id")
        .single();
      if (error) {
        return {
          ok: false,
          error: /duplicate|unique/i.test(error.message)
            ? `You already have a registry named ${data.name}`
            : `Could not create the registry: ${error.message}`,
        };
      }
      if (data.connection && found) {
        const c = data.connection;
        const { error: ce } = await supabaseAdmin.from("schema_registry_connections").insert({
          registry_id: row.id,
          url: (await remote()).cleanRegistryUrl(c.url),
          auth: c.auth,
          username_secret: c.username_secret,
          password_secret: c.password_secret,
          token_secret: c.token_secret,
          allow_writes: c.allow_writes,
          checked_at: new Date().toISOString(),
          subjects: found.subjects.length,
          compatibility: found.compatibility,
        });
        if (ce) {
          await supabaseAdmin.from("schema_registries").delete().eq("id", row.id);
          return { ok: false, error: `Could not keep the connection: ${ce.message}` };
        }
        auditEvent({
          userId,
          action: "schema_registry.connection.create",
          resourceType: "schema_registry",
          resourceId: row.id,
          resourceName: data.name,
          detail: { host: hostOf(c.url), auth: c.auth, allow_writes: c.allow_writes },
        });
      }
      return { ok: true, id: row.id };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

/** Reach a registry with these settings, keeping nothing: what "Test connection" shows. */
export const testRegistryConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: token, connection: connectionInput }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; subjects: number; sample: string[]; compatibility: string | null } | Fail
    > => {
      try {
        const userId = await caller(data.access_token);
        const { rateLimited } = await import("@/utils/rateLimit.server");
        if (rateLimited(`schema-registry-connect:${userId}`, 20)) {
          return { ok: false, error: "Too many tries in a minute. Try again shortly." };
        }
        const probe = await probeConnection(userId, data.connection);
        if (!probe.ok) return probe;
        return {
          ok: true,
          subjects: probe.subjects.length,
          sample: probe.subjects.slice(0, 5),
          compatibility: probe.compatibility,
        };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

export const updateSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        id: uuid,
        name: REGISTRY_NAME.optional(),
        description: z.string().max(2000).optional(),
        default_compatibility: compatibility.optional(),
        /** A connected registry's address, sign-in and whether changes are allowed from here. */
        connection: connectionInput.optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const found = await (await core()).registryAccess(userId, data.id);
      if (!found) return { ok: false, error: "No such registry" };
      if (found.access !== "own") return { ok: false, error: "Only its owner changes a registry" };
      if (data.connection) {
        if (found.registry.kind !== "connected") {
          return { ok: false, error: "This registry keeps its schemas here; it has no connection" };
        }
        const r = await remote();
        const before = await r.connectionOf(data.id);
        const c = data.connection;
        const url = r.cleanRegistryUrl(c.url);
        const reach =
          !before ||
          before.url !== url ||
          before.auth !== c.auth ||
          before.username_secret !== c.username_secret ||
          before.password_secret !== c.password_secret ||
          before.token_secret !== c.token_secret;
        let probe: { subjects: string[]; compatibility: string | null } | null = null;
        if (reach) {
          // A new address or sign-in is tried before it is kept.
          const p = await probeConnection(userId, c);
          if (!p.ok) return p;
          probe = p;
        }
        const row = {
          url,
          auth: c.auth,
          username_secret: c.username_secret,
          password_secret: c.password_secret,
          token_secret: c.token_secret,
          allow_writes: c.allow_writes,
          updated_at: new Date().toISOString(),
          ...(probe
            ? {
                checked_at: new Date().toISOString(),
                check_error: null,
                subjects: probe.subjects.length,
                compatibility: probe.compatibility,
              }
            : {}),
        };
        const { error: ce } = before
          ? await supabaseAdmin
              .from("schema_registry_connections")
              .update(row)
              .eq("registry_id", data.id)
          : await supabaseAdmin
              .from("schema_registry_connections")
              .insert({ registry_id: data.id, ...row });
        if (ce) return { ok: false, error: `Could not save the connection: ${ce.message}` };
        r.forgetRemoteSubjects(data.id);
        const changed: Record<string, unknown> = {};
        if (!before || before.url !== url) {
          changed.host = hostOf(url);
          if (before && hostOf(before.url) !== hostOf(url))
            changed.host_before = hostOf(before.url);
        }
        if (!before || before.auth !== c.auth) changed.auth = c.auth;
        if (
          before &&
          (before.username_secret !== c.username_secret ||
            before.password_secret !== c.password_secret ||
            before.token_secret !== c.token_secret)
        )
          changed.secrets = "changed";
        if (!before || before.allow_writes !== c.allow_writes)
          changed.allow_writes = c.allow_writes;
        if (Object.keys(changed).length) {
          auditEvent({
            userId,
            action: "schema_registry.connection.update",
            resourceType: "schema_registry",
            resourceId: data.id,
            resourceName: found.registry.name,
            detail: changed,
          });
        }
      }
      const patch: {
        updated_at: string;
        name?: string;
        description?: string;
        default_compatibility?: string;
      } = {
        updated_at: new Date().toISOString(),
      };
      if (data.name !== undefined) patch.name = data.name;
      if (data.description !== undefined) patch.description = data.description;
      if (data.default_compatibility !== undefined)
        patch.default_compatibility = data.default_compatibility;
      const { error } = await supabaseAdmin
        .from("schema_registries")
        .update(patch)
        .eq("id", data.id);
      if (error) {
        return {
          ok: false,
          error: /duplicate|unique/i.test(error.message)
            ? `You already have a registry named ${data.name}`
            : `Could not save the registry: ${error.message}`,
        };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const deleteSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token, id: uuid }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const found = await (await core()).registryAccess(userId, data.id);
      if (!found) return { ok: false, error: "No such registry" };
      if (found.access !== "own") return { ok: false, error: "Only its owner deletes a registry" };
      const { error } = await supabaseAdmin.from("schema_registries").delete().eq("id", data.id);
      if (error) return { ok: false, error: `Could not delete the registry: ${error.message}` };
      await supabaseAdmin
        .from("iam_resource_grants")
        .delete()
        .eq("resource_type", "schema_registry")
        .eq("resource_id", data.id);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export type RegistrySchemaSummary = {
  id: string;
  name: string;
  format: string;
  compatibility: string;
  read_only: boolean;
  checkpoint: number;
  description: string;
  latest_version: number | null;
  latest_id: number | null;
  versions: number;
  failed: number;
  updated_at: string;
};

export const getSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        id: uuid,
        /** A connected registry: ask it again rather than use the last minute's answer. */
        fresh: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      | {
          ok: true;
          registry: {
            id: string;
            name: string;
            description: string;
            default_compatibility: string;
            access: "own" | "read";
            updated_at: string;
            kind: "builtin" | "connected";
            /** A connected registry's connection; null for one kept here. */
            connection: ConnectionView | null;
          };
          schemas: RegistrySchemaSummary[];
          /** A connected registry that could not be read just now, and why. */
          reach_error: string | null;
          /** How many schemas have their versions read; past it, names only. */
          detailed: number | null;
        }
      | Fail
    > => {
      try {
        const userId = await caller(data.access_token);
        const found = await (await core()).registryAccess(userId, data.id);
        if (!found) return { ok: false, error: "No such registry, or it is not shared with you" };
        const { registry, access } = found;
        const base = {
          id: registry.id,
          name: registry.name,
          description: registry.description,
          default_compatibility: registry.default_compatibility,
          access,
          updated_at: registry.updated_at,
        };
        if (registry.kind === "connected") {
          const cx = await connected();
          const conn = await (await remote()).connectionOf(registry.id);
          if (!conn) {
            return {
              ok: true,
              registry: { ...base, kind: "connected", connection: null },
              schemas: [],
              reach_error: "This registry's connection is missing.",
              detailed: null,
            };
          }
          const listed = await cx.connectedSchemas(registry, data.fresh);
          const again = await (await remote()).connectionOf(registry.id);
          return {
            ok: true,
            registry: {
              ...base,
              kind: "connected",
              connection: cx.connectionView(again ?? conn, access === "own"),
            },
            schemas: listed.schemas,
            reach_error: listed.reach_error,
            detailed: listed.detailed,
          };
        }
        const { data: schemas, error } = await supabaseAdmin
          .from("schema_registry_schemas")
          .select("*")
          .eq("registry_id", registry.id)
          .order("name");
        if (error) return { ok: false, error: `Could not read the schemas: ${error.message}` };
        const ids = (schemas ?? []).map((s) => s.id);
        const versions: {
          schema_id: string;
          status: string;
          version: number | null;
          global_id: number | null;
        }[] = [];
        for (let i = 0; i < ids.length; i += 100) {
          const { data: vs, error: ve } = await supabaseAdmin
            .from("schema_registry_versions")
            .select("schema_id, status, version, global_id")
            .in("schema_id", ids.slice(i, i + 100))
            .is("deleted_at", null)
            .limit(10000);
          if (ve) return { ok: false, error: `Could not read the versions: ${ve.message}` };
          versions.push(...(vs ?? []));
        }
        return {
          ok: true,
          registry: { ...base, kind: "builtin", connection: null },
          reach_error: null,
          detailed: null,
          schemas: (schemas ?? []).map((s) => {
            const mine = versions.filter((v) => v.schema_id === s.id);
            const live = mine
              .filter((v) => v.status === "available")
              .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
            return {
              id: s.id,
              name: s.name,
              format: s.format,
              compatibility: s.compatibility,
              read_only: s.read_only,
              checkpoint: s.checkpoint,
              description: s.description,
              latest_version: live[0]?.version ?? null,
              latest_id: live[0]?.global_id ?? null,
              versions: live.length,
              failed: mine.length - live.length,
              updated_at: s.updated_at,
            };
          }),
        };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

// ── Schemas ─────────────────────────────────────────────────────────────────

const definitionInput = {
  definition: z.string().min(1).max(200_000),
  references: z.array(reference).max(50).default([]),
};

export const createRegistrySchema = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        registry_id: uuid,
        name: z.string().trim().min(1).max(255),
        format: z.enum(SCHEMA_FORMATS),
        compatibility: compatibility,
        read_only: z.boolean().default(false),
        description: z.string().max(2000).default(""),
        metadata: metadataPairs.default([]),
        ...definitionInput,
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; id: string } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const found = await c.registryAccess(userId, data.registry_id);
      if (!found) return { ok: false, error: "No such registry" };
      if (found.access !== "own")
        return { ok: false, error: "Only its owner adds schemas to a registry" };
      if (found.registry.kind === "connected") {
        return await createConnectedSchema(found.registry, userId, data);
      }
      if (await c.schemaByName(found.registry.id, data.name)) {
        return { ok: false, error: `${data.name} is already a schema in this registry` };
      }
      // The first version is read before anything is kept.
      let metadata: Record<string, string>;
      try {
        metadata = pairsToMetadata(data.metadata);
        const refs = await c.resolveReferences(found.registry.id, data.references);
        parseSchema(data.format, data.definition, refs.resolved);
      } catch (e) {
        if (e instanceof SchemaDefinitionError)
          return { ok: false, error: `The first version: ${e.message}` };
        throw e;
      }
      const schema = await c.createSchema({
        registry: found.registry,
        name: data.name,
        format: data.format,
        compatibility: data.compatibility,
        description: data.description,
        actorId: userId,
        via: "page",
      });
      const outcome = await c.registerVersion({
        registry: found.registry,
        schema,
        definition: data.definition,
        references: data.references,
        metadata,
        actorId: userId,
        via: "page",
      });
      if (outcome.kind !== "created" && outcome.kind !== "existing") {
        await supabaseAdmin.from("schema_registry_schemas").delete().eq("id", schema.id);
        return { ok: false, error: `The first version could not be kept (${outcome.kind})` };
      }
      if (data.read_only) {
        await supabaseAdmin
          .from("schema_registry_schemas")
          .update({ read_only: true })
          .eq("id", schema.id);
      }
      return { ok: true, id: schema.id };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

/** A connected registry's new schema: its first version registered there, then its mode. */
async function createConnectedSchema(
  registry: import("@/utils/schemaRegistry/core.server").RegistryRow,
  userId: string,
  data: {
    name: string;
    format: SchemaFormat;
    compatibility: string;
    definition: string;
    references: { name: string; subject: string; version: number }[];
  },
): Promise<{ ok: true; id: string } | Fail> {
  const r = await remote();
  const conn = await r.connectionOf(registry.id);
  if (!conn?.allow_writes) {
    return {
      ok: false,
      error:
        "This connection only reads. Turn on “Allow changes from here” in Edit, or add the schema through the registry itself.",
    };
  }
  const cx = await connected();
  const res = await cx.connectedCheckOrRegister(registry, data.name, {
    definition: data.definition,
    references: data.references,
    actorId: userId,
    register: true,
    format: data.format,
  });
  if (!res.ok) return res;
  const out = res.result;
  if (out.outcome !== "created" && out.outcome !== "existing") {
    return {
      ok: false,
      error: `The registry did not take the first version: ${out.messages.join("; ") || out.outcome}`,
    };
  }
  const set = await cx.connectedSetCompatibility(registry, data.name, data.compatibility, userId);
  if (!set.ok) {
    return {
      ok: false,
      error: `Version 1 is registered, but its compatibility could not be set: ${set.error}`,
    };
  }
  const { connectedSchemaKey } = await import("@/utils/schemaRegistry/keys");
  return { ok: true, id: connectedSchemaKey(registry.id, data.name) };
}

export type RegistryVersionView = {
  id: string;
  status: "available" | "failed";
  version: number | null;
  global_id: number | null;
  created_at: string;
  last_attempt_at: string;
  attempts: number;
  created_by: string | null;
  created_via: string;
  reason: string | null;
  deleted: boolean;
  metadata: [string, string][];
  references: { name: string; subject: string; version: number }[];
  fields: [string, string][] | null;
  /** The field changes from the version before it: "added coupon (null|string)". */
  changes: string | null;
};

export type RegistryUsedBy = {
  pipeline_id: string;
  pipeline: string;
  node: string;
  topic: string;
  part: "value" | "key";
};

/** The caller's own pipelines whose Kafka nodes read this schema from this registry. */
async function usedBy(
  userId: string,
  registryId: string,
  schemaName: string,
): Promise<RegistryUsedBy[]> {
  const { data } = await supabaseAdmin
    .from("etl_pipelines")
    .select("id, name, graph")
    .eq("user_id", userId)
    .limit(1000);
  const out: RegistryUsedBy[] = [];
  for (const p of data ?? []) {
    const nodes = ((p.graph as { nodes?: unknown[] } | null)?.nodes ?? []) as {
      kind?: string;
      label?: string;
      config?: Record<string, unknown>;
    }[];
    for (const n of nodes) {
      const cfg = n.config ?? {};
      if (n.kind !== "source" || cfg.type !== "kafka" || cfg.format !== "registry") continue;
      if (cfg.registry_builtin !== registryId || typeof cfg.topic !== "string") continue;
      const part =
        schemaName === `${cfg.topic}-value`
          ? "value"
          : schemaName === `${cfg.topic}-key`
            ? "key"
            : null;
      if (part)
        out.push({
          pipeline_id: p.id,
          pipeline: p.name,
          node: n.label || "Kafka",
          topic: cfg.topic,
          part,
        });
    }
  }
  return out;
}

/** What the schema's page offers, by the registry's kind and the caller's access. */
export type SchemaCapabilities = {
  kind: "builtin" | "connected";
  /** Register versions (its owner; a connected registry when changes are allowed from here). */
  register: boolean;
  /** Change its compatibility. */
  settings: boolean;
  /** Per-version metadata, the read-only ("Disabled") mode and a checkpoint: kept here only. */
  metadata: boolean;
  checkpoint: boolean;
  /** Delete versions and the schema here: kept here only; a connected one is changed in its registry. */
  deletes: boolean;
  /** Refused versions kept with their reasons: kept here only. */
  keeps_refused: boolean;
};

type SchemaLoaded = {
  ok: true;
  registry: { id: string; name: string; access: "own" | "read"; kind: "builtin" | "connected" };
  schema: RegistrySchemaSummary;
  versions: RegistryVersionView[];
  latest_definition: string | null;
  latest_references: { name: string; subject: string; version: number }[];
  used_by: RegistryUsedBy[];
  capabilities: SchemaCapabilities;
  /** A connected schema with more versions than were read: how many were. */
  versions_read: number | null;
};

export const getRegistrySchema = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: token, schema_id: schemaKey }).parse(input),
  )
  .handler(async ({ data }): Promise<SchemaLoaded | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const key = parseSchemaKey(data.schema_id)!;
      if (key.kind === "connected") {
        const reg = await c.registryAccess(userId, key.registryId);
        if (!reg || reg.registry.kind !== "connected")
          return { ok: false, error: "No such schema, or its registry is not shared with you" };
        const view = await (await connected()).connectedSchemaView(reg.registry, key.subject);
        if (!view.ok) return view;
        const conn = await (await remote()).connectionOf(reg.registry.id);
        const writes = reg.access === "own" && !!conn?.allow_writes;
        return {
          ok: true,
          registry: {
            id: reg.registry.id,
            name: reg.registry.name,
            access: reg.access,
            kind: "connected",
          },
          schema: view.schema,
          versions: view.versions,
          latest_definition: view.latest_definition,
          latest_references: view.latest_references,
          used_by: await usedBy(userId, reg.registry.id, key.subject),
          capabilities: {
            kind: "connected",
            register: writes,
            settings: writes,
            metadata: false,
            checkpoint: false,
            deletes: false,
            keeps_refused: false,
          },
          versions_read: view.total > view.read ? view.read : null,
        };
      }
      const schema = await c.schemaById(key.id);
      const found = schema ? await c.registryAccess(userId, schema.registry_id) : null;
      if (!schema || !found)
        return { ok: false, error: "No such schema, or its registry is not shared with you" };
      const { data: rows, error } = await supabaseAdmin
        .from("schema_registry_versions")
        .select("*")
        .eq("schema_id", schema.id)
        .order("created_at", { ascending: true })
        .limit(2000);
      if (error) return { ok: false, error: `Could not read the versions: ${error.message}` };
      const all = rows ?? [];
      const { userLabels } = await import("@/utils/sheets/people.server");
      const people = await userLabels([
        ...new Set(all.map((v) => v.created_by).filter((x): x is string => !!x)),
      ]);
      const format = schema.format as SchemaFormat;
      // Fields per version, read without references when one cannot be
      // resolved any more: the summary is a convenience, never a gate.
      const fieldsOf = async (v: (typeof all)[number]) => {
        try {
          const refs = await c.resolveReferences(schema.registry_id, c.referencesOf(v));
          return topFields(parseSchema(format, v.definition, refs.resolved));
        } catch {
          return null;
        }
      };
      const views: RegistryVersionView[] = [];
      let before: Record<string, string> | null = null;
      const ordered = [...all].sort((a, b) =>
        a.status === b.status
          ? (a.version ?? 0) - (b.version ?? 0)
          : a.status === "available"
            ? -1
            : 1,
      );
      for (const v of ordered) {
        const fields = all.length <= 200 ? await fieldsOf(v) : null;
        const changes =
          fields && before && v.status === "available"
            ? describeFieldChanges(before, fields) || "no field changes"
            : null;
        if (v.status === "available" && !v.deleted_at && fields) before = fields;
        const who = v.created_by ? people.get(v.created_by) : undefined;
        views.push({
          id: v.id,
          status: v.status as "available" | "failed",
          version: v.version,
          global_id: v.global_id,
          created_at: v.created_at,
          last_attempt_at: v.last_attempt_at,
          attempts: v.attempts,
          created_by: who?.name ?? who?.email ?? null,
          created_via: v.created_via,
          reason: v.reason,
          deleted: !!v.deleted_at,
          metadata: metadataToPairs(v.metadata),
          references: c.referencesOf(v),
          fields: fieldPairs(fields),
          changes,
        });
      }
      const live = all
        .filter((v) => v.status === "available" && !v.deleted_at)
        .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
      const latest = live[0];
      const own = found.access === "own";
      return {
        ok: true,
        registry: {
          id: found.registry.id,
          name: found.registry.name,
          access: found.access,
          kind: "builtin",
        },
        capabilities: {
          kind: "builtin",
          register: own,
          settings: own,
          metadata: own,
          checkpoint: true,
          deletes: own,
          keeps_refused: true,
        },
        versions_read: null,
        schema: {
          id: schema.id,
          name: schema.name,
          format: schema.format,
          compatibility: schema.compatibility,
          read_only: schema.read_only,
          checkpoint: schema.checkpoint,
          description: schema.description,
          latest_version: latest?.version ?? null,
          latest_id: latest?.global_id ?? null,
          versions: live.length,
          failed: all.filter((v) => v.status === "failed").length,
          updated_at: schema.updated_at,
        },
        versions: views.reverse(),
        latest_definition: latest ? prettyDefinition(format, latest.definition) : null,
        latest_references: latest ? c.referencesOf(latest) : [],
        used_by: await usedBy(userId, found.registry.id, schema.name),
      };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

/** Up to four versions' definitions, laid out for reading and comparing. */
export const getRegistryDefinitions = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        schema_id: schemaKey,
        version_ids: z.array(z.string().min(1).max(64)).min(1).max(4),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; definitions: [string, string][] } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const key = parseSchemaKey(data.schema_id)!;
      if (key.kind === "connected") {
        const reg = await c.registryAccess(userId, key.registryId);
        if (!reg || reg.registry.kind !== "connected")
          return { ok: false, error: "No such schema" };
        try {
          return {
            ok: true,
            definitions: await (
              await connected()
            ).connectedDefinitions(reg.registry, key.subject, data.version_ids),
          };
        } catch (e) {
          return { ok: false, error: message(e) };
        }
      }
      if (!data.version_ids.every((id) => uuid.safeParse(id).success))
        return { ok: false, error: "No such version" };
      const schema = await c.schemaById(key.id);
      if (!schema || !(await c.registryAccess(userId, schema.registry_id)))
        return { ok: false, error: "No such schema" };
      const { data: rows, error } = await supabaseAdmin
        .from("schema_registry_versions")
        .select("id, definition")
        .eq("schema_id", schema.id)
        .in("id", data.version_ids);
      if (error) return { ok: false, error: `Could not read the versions: ${error.message}` };
      return {
        ok: true,
        definitions: (rows ?? []).map((r) => [
          r.id,
          prettyDefinition(schema.format as SchemaFormat, r.definition),
        ]),
      };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export type VersionCheck = {
  outcome:
    | "compatible"
    | "incompatible"
    | "invalid"
    | "existing"
    | "read_only"
    | "wrong_format"
    | "created";
  messages: string[];
  version: number | null;
  id: number | null;
  changes: string | null;
};

async function checkOrRegister(
  input: {
    access_token: string;
    schema_id: string;
    definition: string;
    references: z.infer<typeof reference>[];
    metadata?: [string, string][];
  },
  dryRun: boolean,
): Promise<{ ok: true; result: VersionCheck } | Fail> {
  const userId = await caller(input.access_token);
  const { rateLimited } = await import("@/utils/rateLimit.server");
  if (rateLimited(`schema-registry-page:${userId}`, 60)) {
    return { ok: false, error: "Too many checks in a minute. Try again shortly." };
  }
  const c = await core();
  const key = parseSchemaKey(input.schema_id);
  if (!key) return { ok: false, error: "No such schema" };
  if (key.kind === "connected") {
    const reg = await c.registryAccess(userId, key.registryId);
    if (!reg || reg.registry.kind !== "connected") return { ok: false, error: "No such schema" };
    if (!dryRun) {
      if (reg.access !== "own") return { ok: false, error: "Only its owner registers versions" };
      const conn = await (await remote()).connectionOf(reg.registry.id);
      if (!conn?.allow_writes)
        return {
          ok: false,
          error:
            "This connection only reads. Turn on “Allow changes from here” in the registry's Edit, or register through the registry itself.",
        };
    }
    return (await connected()).connectedCheckOrRegister(reg.registry, key.subject, {
      definition: input.definition,
      references: input.references,
      actorId: userId,
      register: !dryRun,
    });
  }
  const schema = await c.schemaById(key.id);
  const found = schema ? await c.registryAccess(userId, schema.registry_id) : null;
  if (!schema || !found) return { ok: false, error: "No such schema" };
  if (!dryRun && found.access !== "own")
    return { ok: false, error: "Only its owner registers versions" };
  let metadata: Record<string, string> = {};
  try {
    metadata = pairsToMetadata(input.metadata ?? []);
  } catch (e) {
    return { ok: false, error: message(e) };
  }
  // The newest version's fields, read before anything is kept, for "added coupon".
  const format = schema.format as SchemaFormat;
  const fieldsOf = async (
    definition: string,
    refs: { name: string; subject: string; version: number }[],
  ) => {
    try {
      const resolved = await c.resolveReferences(schema.registry_id, refs);
      return topFields(parseSchema(format, definition, resolved.resolved));
    } catch {
      return null;
    }
  };
  const newest = (await c.liveVersions(schema.id))[0];
  const before = newest ? await fieldsOf(newest.definition, c.referencesOf(newest)) : null;
  const outcome = await c.registerVersion({
    registry: found.registry,
    schema,
    definition: input.definition,
    references: input.references,
    metadata,
    actorId: userId,
    via: "page",
    dryRun,
  });
  let changes: string | null = null;
  if (before && ["compatible", "incompatible", "created"].includes(outcome.kind)) {
    const after = await fieldsOf(input.definition, input.references);
    if (after) changes = describeFieldChanges(before, after) || "no field changes";
  }
  const result: VersionCheck = {
    outcome: outcome.kind,
    messages:
      outcome.kind === "incompatible" || outcome.kind === "compatible"
        ? outcome.messages
        : outcome.kind === "invalid" || outcome.kind === "wrong_format"
          ? [outcome.message]
          : [],
    version:
      outcome.kind === "created" || outcome.kind === "existing" ? outcome.version.version : null,
    id:
      outcome.kind === "created" || outcome.kind === "existing" ? outcome.version.global_id : null,
    changes,
  };
  return { ok: true, result };
}

export const checkRegistryVersion = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: token, schema_id: schemaKey, ...definitionInput }).parse(input),
  )
  .handler(async ({ data }) => {
    try {
      return await checkOrRegister(data, true);
    } catch (e) {
      return { ok: false as const, error: message(e) };
    }
  });

export const registerRegistryVersion = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        schema_id: schemaKey,
        metadata: metadataPairs.default([]),
        ...definitionInput,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    try {
      return await checkOrRegister(data, false);
    } catch (e) {
      return { ok: false as const, error: message(e) };
    }
  });

export const updateRegistrySchema = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        schema_id: schemaKey,
        compatibility: compatibility.optional(),
        read_only: z.boolean().optional(),
        checkpoint: z.number().int().min(1).optional(),
        description: z.string().max(2000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; checkpoint: number } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const key = parseSchemaKey(data.schema_id)!;
      if (key.kind === "connected") {
        const reg = await c.registryAccess(userId, key.registryId);
        if (!reg || reg.registry.kind !== "connected")
          return { ok: false, error: "No such schema" };
        if (reg.access !== "own") return { ok: false, error: "Only its owner changes a schema" };
        const conn = await (await remote()).connectionOf(reg.registry.id);
        if (!conn?.allow_writes)
          return {
            ok: false,
            error:
              "This connection only reads. Turn on “Allow changes from here” in the registry's Edit, or change it in the registry itself.",
          };
        if (data.read_only !== undefined || data.checkpoint !== undefined || data.description)
          return {
            ok: false,
            error: "A connected registry's schema has its compatibility changed here, nothing else",
          };
        if (!data.compatibility) return { ok: true, checkpoint: 0 };
        const set = await (
          await connected()
        ).connectedSetCompatibility(reg.registry, key.subject, data.compatibility, userId);
        return set.ok ? { ok: true, checkpoint: 0 } : set;
      }
      const schema = await c.schemaById(key.id);
      const found = schema ? await c.registryAccess(userId, schema.registry_id) : null;
      if (!schema || !found) return { ok: false, error: "No such schema" };
      if (found.access !== "own") return { ok: false, error: "Only its owner changes a schema" };
      const live = await c.liveVersions(schema.id);
      const patch: {
        updated_at: string;
        description?: string;
        read_only?: boolean;
        checkpoint?: number;
        compatibility?: string;
      } = { updated_at: new Date().toISOString() };
      if (data.description !== undefined) patch.description = data.description;
      if (data.read_only !== undefined) patch.read_only = data.read_only;
      if (data.checkpoint !== undefined) {
        if (!live.some((v) => v.version === data.checkpoint)) {
          return {
            ok: false,
            error: `Version ${data.checkpoint} is not a version of ${schema.name}`,
          };
        }
        patch.checkpoint = data.checkpoint;
      }
      if (data.compatibility !== undefined && data.compatibility !== schema.compatibility) {
        patch.compatibility = data.compatibility;
        // A new mode is judged from the newest version on, unless told otherwise.
        if (data.checkpoint === undefined) patch.checkpoint = live[0]?.version ?? schema.checkpoint;
      }
      const { error } = await supabaseAdmin
        .from("schema_registry_schemas")
        .update(patch)
        .eq("id", schema.id);
      if (error) return { ok: false, error: `Could not save the schema: ${error.message}` };
      auditEvent({
        userId,
        action: "schema_registry.schema.update",
        resourceType: "schema_registry",
        resourceId: found.registry.id,
        resourceName: `${found.registry.name}/${schema.name}`,
        detail: { via: "page", ...patch, updated_at: undefined },
      });
      return {
        ok: true,
        checkpoint: (patch.checkpoint as number | undefined) ?? schema.checkpoint,
      };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const setRegistryVersionMetadata = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: token, version_id: uuid, metadata: metadataPairs }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const { data: v } = await supabaseAdmin
        .from("schema_registry_versions")
        .select("id, schema_id, registry_id, version")
        .eq("id", data.version_id)
        .maybeSingle();
      const found = v ? await c.registryAccess(userId, v.registry_id) : null;
      if (!v || !found) return { ok: false, error: "No such version" };
      if (found.access !== "own")
        return { ok: false, error: "Only its owner changes a version's metadata" };
      const metadata = pairsToMetadata(data.metadata);
      const { error } = await supabaseAdmin
        .from("schema_registry_versions")
        .update({ metadata: metadata as unknown as Json })
        .eq("id", v.id);
      if (error) return { ok: false, error: `Could not save the metadata: ${error.message}` };
      auditEvent({
        userId,
        action: "schema_registry.version.metadata",
        resourceType: "schema_registry",
        resourceId: found.registry.id,
        resourceName: found.registry.name,
        detail: { version: v.version, keys: Object.keys(metadata) },
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const deleteRegistryVersion = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token, version_id: uuid }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const { data: v } = await supabaseAdmin
        .from("schema_registry_versions")
        .select("*")
        .eq("id", data.version_id)
        .maybeSingle();
      const schema = v ? await c.schemaById(v.schema_id) : null;
      const found = schema ? await c.registryAccess(userId, schema.registry_id) : null;
      if (!v || !schema || !found) return { ok: false, error: "No such version" };
      if (found.access !== "own") return { ok: false, error: "Only its owner deletes versions" };
      if (v.status === "available") {
        const live = await c.liveVersions(schema.id);
        if (live.length === 1 && live[0]!.id === v.id) {
          return {
            ok: false,
            error: "This is the schema's only version; delete the schema instead",
          };
        }
      }
      await c.deleteVersion({
        registry: found.registry,
        schema,
        version: v,
        permanent: true,
        requireSoftFirst: false,
        actorId: userId,
        via: "page",
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const deleteRegistrySchema = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token, schema_id: uuid }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const schema = await c.schemaById(data.schema_id);
      const found = schema ? await c.registryAccess(userId, schema.registry_id) : null;
      if (!schema || !found) return { ok: false, error: "No such schema" };
      if (found.access !== "own") return { ok: false, error: "Only its owner deletes a schema" };
      await c.deleteSchema({ registry: found.registry, schema, actorId: userId, via: "page" });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

// ── Sharing ─────────────────────────────────────────────────────────────────

export type RegistryShare = {
  principal_type: "user" | "group";
  principal_id: string;
  label: string;
};

async function ownerOf(accessToken: string, registryId: string) {
  const userId = await caller(accessToken);
  const found = await (await core()).registryAccess(userId, registryId);
  if (!found) throw new Error("No such registry");
  if (found.access !== "own") throw new Error("Only its owner shares a registry");
  return { userId, registry: found.registry };
}

export const getSchemaRegistryShares = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token, registry_id: uuid }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; shares: RegistryShare[]; groups: { id: string; name: string }[] } | Fail
    > => {
      try {
        await ownerOf(data.access_token, data.registry_id);
        const [grants, groups] = await Promise.all([
          supabaseAdmin
            .from("iam_resource_grants")
            .select("principal_type, principal_id")
            .eq("resource_type", "schema_registry")
            .eq("resource_id", data.registry_id),
          supabaseAdmin.from("iam_groups").select("id, name").order("name"),
        ]);
        if (grants.error) return { ok: false, error: grants.error.message };
        const { userLabels } = await import("@/utils/sheets/people.server");
        const people = await userLabels(
          (grants.data ?? []).filter((g) => g.principal_type === "user").map((g) => g.principal_id),
        );
        const groupName = new Map((groups.data ?? []).map((g) => [g.id, g.name]));
        return {
          ok: true,
          shares: (grants.data ?? []).map((g) => ({
            principal_type: g.principal_type as "user" | "group",
            principal_id: g.principal_id,
            label:
              g.principal_type === "group"
                ? (groupName.get(g.principal_id) ?? "A group that no longer exists")
                : (people.get(g.principal_id)?.email ?? "Someone who no longer signs in"),
          })),
          groups: groups.data ?? [],
        };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

export const shareSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        registry_id: uuid,
        target: z.union([
          z.object({ email: z.string().trim().email().max(320) }).strict(),
          z.object({ group_id: uuid }).strict(),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const { userId, registry } = await ownerOf(data.access_token, data.registry_id);
      let principal: { type: "user" | "group"; id: string };
      if ("email" in data.target) {
        const { findUserByEmail } = await import("@/utils/sheets/people.server");
        const u = await findUserByEmail(data.target.email);
        if (!u) return { ok: false, error: `No one here signs in as ${data.target.email}` };
        if (u.id === userId) return { ok: false, error: "This is your own registry" };
        principal = { type: "user", id: u.id };
      } else {
        const { data: g } = await supabaseAdmin
          .from("iam_groups")
          .select("id")
          .eq("id", data.target.group_id)
          .maybeSingle();
        if (!g) return { ok: false, error: "That group no longer exists" };
        principal = { type: "group", id: g.id };
      }
      const { data: existing } = await supabaseAdmin
        .from("iam_resource_grants")
        .select("id")
        .eq("resource_type", "schema_registry")
        .eq("resource_id", registry.id)
        .eq("principal_type", principal.type)
        .eq("principal_id", principal.id)
        .maybeSingle();
      if (!existing) {
        const { error } = await supabaseAdmin.from("iam_resource_grants").insert({
          resource_type: "schema_registry",
          resource_id: registry.id,
          principal_type: principal.type,
          principal_id: principal.id,
          created_by: userId,
        });
        if (error) return { ok: false, error: `Could not share the registry: ${error.message}` };
      }
      auditEvent({
        userId,
        action: "schema_registry.share",
        resourceType: "schema_registry",
        resourceId: registry.id,
        resourceName: registry.name,
        detail: { principal_type: principal.type, principal_id: principal.id },
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const unshareSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        registry_id: uuid,
        principal_type: z.enum(["user", "group"]),
        principal_id: uuid,
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const { userId, registry } = await ownerOf(data.access_token, data.registry_id);
      const { error } = await supabaseAdmin
        .from("iam_resource_grants")
        .delete()
        .eq("resource_type", "schema_registry")
        .eq("resource_id", registry.id)
        .eq("principal_type", data.principal_type)
        .eq("principal_id", data.principal_id);
      if (error) return { ok: false, error: `Could not stop sharing: ${error.message}` };
      auditEvent({
        userId,
        action: "schema_registry.unshare",
        resourceType: "schema_registry",
        resourceId: registry.id,
        resourceName: registry.name,
        detail: { principal_type: data.principal_type, principal_id: data.principal_id },
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });
