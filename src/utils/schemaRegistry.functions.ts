// The Schema Registry page's server functions: registries, their schemas and
// versions, checking and registering a version, settings, metadata, deletes
// and sharing. Registering goes through the same core as the registry API
// (src/utils/schemaRegistry/core.server.ts), so the page and a producer meet
// the same check.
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
  schemas: number;
  versions: number;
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
      for (const { registry, access } of found) {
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
          owner:
            access === "read"
              ? (owners.get(registry.user_id)?.name ?? owners.get(registry.user_id)?.email ?? null)
              : null,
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
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; id: string } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const { data: row, error } = await supabaseAdmin
        .from("schema_registries")
        .insert({
          user_id: userId,
          name: data.name,
          description: data.description,
          default_compatibility: data.default_compatibility,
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
      return { ok: true, id: row.id };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

export const updateSchemaRegistry = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: token,
        id: uuid,
        name: REGISTRY_NAME.optional(),
        description: z.string().max(2000).optional(),
        default_compatibility: compatibility.optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const found = await (await core()).registryAccess(userId, data.id);
      if (!found) return { ok: false, error: "No such registry" };
      if (found.access !== "own") return { ok: false, error: "Only its owner changes a registry" };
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
  .validator((input: unknown) => z.object({ access_token: token, id: uuid }).parse(input))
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
          };
          schemas: RegistrySchemaSummary[];
        }
      | Fail
    > => {
      try {
        const userId = await caller(data.access_token);
        const found = await (await core()).registryAccess(userId, data.id);
        if (!found) return { ok: false, error: "No such registry, or it is not shared with you" };
        const { registry, access } = found;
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
          registry: {
            id: registry.id,
            name: registry.name,
            description: registry.description,
            default_compatibility: registry.default_compatibility,
            access,
            updated_at: registry.updated_at,
          },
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

export const getRegistrySchema = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: token, schema_id: uuid }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      | {
          ok: true;
          registry: { id: string; name: string; access: "own" | "read" };
          schema: RegistrySchemaSummary;
          versions: RegistryVersionView[];
          latest_definition: string | null;
          latest_references: { name: string; subject: string; version: number }[];
          used_by: RegistryUsedBy[];
        }
      | Fail
    > => {
      try {
        const userId = await caller(data.access_token);
        const c = await core();
        const schema = await c.schemaById(data.schema_id);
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
        return {
          ok: true,
          registry: { id: found.registry.id, name: found.registry.name, access: found.access },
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
    },
  );

/** Up to four versions' definitions, laid out for reading and comparing. */
export const getRegistryDefinitions = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({ access_token: token, schema_id: uuid, version_ids: z.array(uuid).min(1).max(4) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; definitions: [string, string][] } | Fail> => {
    try {
      const userId = await caller(data.access_token);
      const c = await core();
      const schema = await c.schemaById(data.schema_id);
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
  const schema = await c.schemaById(input.schema_id);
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
    z.object({ access_token: token, schema_id: uuid, ...definitionInput }).parse(input),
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
        schema_id: uuid,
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
        schema_id: uuid,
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
      const schema = await c.schemaById(data.schema_id);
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
