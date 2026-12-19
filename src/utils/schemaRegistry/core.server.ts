// The built-in schema registry's server side: who may see a registry, and
// registering, finding and deleting versions. The page's server functions
// and the registry API (api.server.ts) both come through here, so a version
// the page keeps and one a producer registers pass the same check.
//
// Every query runs as the service role and is scoped here: a registry is
// read by its owner or by someone it is shared with (iam_resource_grants,
// type schema_registry); only its owner changes it.

import { createHash } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import { auditEvent } from "@/utils/audit.server";
import { resolveGrantedResourceIds } from "@/utils/iam.server";

import {
  canonicalDefinition,
  checkCompatibility,
  COMPATIBILITY_MODES,
  METADATA_MAX_PAIRS,
  parseSchema,
  SchemaDefinitionError,
  type CompatibilityMode,
  type ParsedSchema,
  type ResolvedReference,
  type SchemaFormat,
} from "./compat";

export type RegistryRow = Database["public"]["Tables"]["schema_registries"]["Row"];
export type SchemaRow = Database["public"]["Tables"]["schema_registry_schemas"]["Row"];
export type VersionRow = Database["public"]["Tables"]["schema_registry_versions"]["Row"];
export type Reference = { name: string; subject: string; version: number };
export type Access = "own" | "read";
export type Via = "page" | "api";

/** A registry the user may see, and whether it is theirs to change. */
export async function registryAccess(
  userId: string,
  registryId: string,
): Promise<{ registry: RegistryRow; access: Access } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(registryId)) return null;
  const { data, error } = await supabaseAdmin
    .from("schema_registries")
    .select("*")
    .eq("id", registryId)
    .maybeSingle();
  if (error) throw new Error(`could not read the registry: ${error.message}`);
  if (!data) return null;
  if (data.user_id === userId) return { registry: data, access: "own" };
  const shared = await resolveGrantedResourceIds(supabaseAdmin, userId, "schema_registry");
  return shared.has(data.id) ? { registry: data, access: "read" } : null;
}

/** Every registry the user may see: their own, then those shared with them. */
export async function readableRegistries(
  userId: string,
): Promise<{ registry: RegistryRow; access: Access }[]> {
  const shared = await resolveGrantedResourceIds(supabaseAdmin, userId, "schema_registry");
  const own = await supabaseAdmin
    .from("schema_registries")
    .select("*")
    .eq("user_id", userId)
    .order("name");
  if (own.error) throw new Error(`could not read registries: ${own.error.message}`);
  const out: { registry: RegistryRow; access: Access }[] = (own.data ?? []).map((registry) => ({
    registry,
    access: "own",
  }));
  const others = [...shared].filter((id) => !out.some((o) => o.registry.id === id));
  if (others.length) {
    const r = await supabaseAdmin
      .from("schema_registries")
      .select("*")
      .in("id", others)
      .order("name");
    if (r.error) throw new Error(`could not read shared registries: ${r.error.message}`);
    for (const registry of r.data ?? []) out.push({ registry, access: "read" });
  }
  return out;
}

export async function schemaByName(registryId: string, name: string): Promise<SchemaRow | null> {
  const { data, error } = await supabaseAdmin
    .from("schema_registry_schemas")
    .select("*")
    .eq("registry_id", registryId)
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(`could not read the schema: ${error.message}`);
  return data;
}

export async function schemaById(schemaId: string): Promise<SchemaRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(schemaId)) return null;
  const { data, error } = await supabaseAdmin
    .from("schema_registry_schemas")
    .select("*")
    .eq("id", schemaId)
    .maybeSingle();
  if (error) throw new Error(`could not read the schema: ${error.message}`);
  return data;
}

/** A schema's versions, newest first. `deleted`: include soft-deleted ones. */
export async function liveVersions(schemaId: string, deleted = false): Promise<VersionRow[]> {
  let q = supabaseAdmin
    .from("schema_registry_versions")
    .select("*")
    .eq("schema_id", schemaId)
    .eq("status", "available");
  if (!deleted) q = q.is("deleted_at", null);
  const { data, error } = await q.order("version", { ascending: false });
  if (error) throw new Error(`could not read versions: ${error.message}`);
  return data ?? [];
}

/** The highest number a version of this schema has had, deleted ones included. */
async function latestNumber(schemaId: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("schema_registry_versions")
    .select("version")
    .eq("schema_id", schemaId)
    .not("version", "is", null)
    .order("version", { ascending: false })
    .limit(1);
  if (error) throw new Error(`could not read versions: ${error.message}`);
  return data?.[0]?.version ?? 0;
}

export function referencesOf(v: { refs: Json }): Reference[] {
  return Array.isArray(v.refs)
    ? (v.refs as Reference[]).filter(
        (r) =>
          r &&
          typeof r.name === "string" &&
          typeof r.subject === "string" &&
          Number.isInteger(r.version),
      )
    : [];
}

/** References as the registry API takes them, checked for shape. */
export function cleanReferences(raw: unknown): Reference[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new SchemaDefinitionError("references is a list");
  if (raw.length > 50) throw new SchemaDefinitionError("at most 50 references");
  return raw.map((r, i) => {
    const o = r as Record<string, unknown>;
    const version = o?.version === -1 || o?.version === "latest" ? -1 : Number(o?.version);
    if (
      !o ||
      typeof o.name !== "string" ||
      !o.name.trim() ||
      typeof o.subject !== "string" ||
      !o.subject.trim() ||
      !Number.isInteger(version) ||
      (version < 1 && version !== -1)
    ) {
      throw new SchemaDefinitionError(`reference ${i + 1} needs a name, a subject and a version`);
    }
    return { name: o.name.trim(), subject: o.subject.trim(), version };
  });
}

/**
 * The definitions a version's references point at, and theirs, from the same
 * registry. A version of -1 is the latest; it is pinned to its number here,
 * so what was checked is what is kept.
 */
export async function resolveReferences(
  registryId: string,
  refs: Reference[],
  depth = 0,
  trail: string[] = [],
): Promise<{ resolved: ResolvedReference[]; pinned: Reference[] }> {
  if (depth > 16) throw new SchemaDefinitionError("references nest more than 16 deep");
  const resolved: ResolvedReference[] = [];
  const pinned: Reference[] = [];
  for (const r of refs) {
    const schema = await schemaByName(registryId, r.subject);
    if (!schema)
      throw new SchemaDefinitionError(
        `the reference "${r.name}" names ${r.subject}, which is not in this registry`,
      );
    const versions = await liveVersions(schema.id);
    const v = r.version === -1 ? versions[0] : versions.find((x) => x.version === r.version);
    if (!v) {
      throw new SchemaDefinitionError(
        `the reference "${r.name}" names ${r.subject} version ${r.version === -1 ? "latest" : r.version}, which does not exist`,
      );
    }
    const key = `${schema.id}@${v.version}`;
    if (trail.includes(key))
      throw new SchemaDefinitionError(`the references go round in a circle at ${r.subject}`);
    const inner = await resolveReferences(registryId, referencesOf(v), depth + 1, [...trail, key]);
    resolved.push({
      name: r.name,
      subject: r.subject,
      version: v.version!,
      format: schema.format as SchemaFormat,
      definition: v.definition,
      references: inner.resolved,
    });
    pinned.push({ name: r.name, subject: r.subject, version: v.version! });
  }
  return { resolved, pinned };
}

/** What identifies a definition: its format, canonical text and references. */
export function fingerprintOf(format: SchemaFormat, definition: string, refs: Reference[]): string {
  const refText = refs.map((r) => `${r.name}\u0000${r.subject}\u0000${r.version}`).join("\u0001");
  return createHash("sha256")
    .update(`${format}\n${canonicalDefinition(format, definition)}\n${refText}`)
    .digest("hex");
}

// Definitions never change once kept, so a read one is kept read (bounded).
const parsedCache = new Map<string, ParsedSchema>();
async function parsedVersion(
  registryId: string,
  format: SchemaFormat,
  v: VersionRow,
): Promise<ParsedSchema> {
  const hit = parsedCache.get(v.id);
  if (hit) return hit;
  const { resolved } = await resolveReferences(registryId, referencesOf(v));
  const parsed = parseSchema(format, v.definition, resolved);
  parsedCache.set(v.id, parsed);
  if (parsedCache.size > 500) parsedCache.delete(parsedCache.keys().next().value!);
  return parsed;
}

export function cleanMetadata(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new SchemaDefinitionError("metadata is a set of key and value pairs");
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || key.length > 128)
      throw new SchemaDefinitionError("a metadata key is 1 to 128 characters");
    const value = String(v ?? "");
    if (value.length > 256)
      throw new SchemaDefinitionError(`the metadata value of "${key}" is over 256 characters`);
    out[key] = value;
  }
  if (Object.keys(out).length > METADATA_MAX_PAIRS) {
    throw new SchemaDefinitionError(`at most ${METADATA_MAX_PAIRS} metadata pairs a version`);
  }
  return out;
}

export type RegisterOutcome =
  | { kind: "existing"; version: VersionRow }
  | { kind: "created"; version: VersionRow }
  | { kind: "compatible"; messages: string[] }
  | { kind: "incompatible"; messages: string[] }
  | { kind: "invalid"; message: string }
  | { kind: "read_only" }
  | { kind: "wrong_format"; message: string };

/**
 * Register `definition` as the next version of `schema`, or, with `dryRun`,
 * only say whether it could be. The same definition again is the version it
 * already is. A refused one is kept as a failed attempt, with why.
 */
export async function registerVersion(args: {
  registry: RegistryRow;
  schema: SchemaRow;
  format?: SchemaFormat;
  definition: string;
  references?: Reference[];
  metadata?: Record<string, string>;
  actorId: string;
  via: Via;
  dryRun?: boolean;
}): Promise<RegisterOutcome> {
  const { registry, schema } = args;
  const format = schema.format as SchemaFormat;
  if (args.format && args.format !== format) {
    return {
      kind: "wrong_format",
      message: `${schema.name} holds ${format} schemas, and this one is ${args.format}`,
    };
  }
  let pinned: Reference[];
  let parsed: ParsedSchema;
  try {
    const refs = await resolveReferences(registry.id, args.references ?? []);
    pinned = refs.pinned;
    parsed = parseSchema(format, args.definition, refs.resolved);
  } catch (e) {
    if (e instanceof SchemaDefinitionError) return { kind: "invalid", message: e.message };
    throw e;
  }
  const fingerprint = fingerprintOf(format, args.definition, pinned);

  for (let attempt = 0; attempt < 4; attempt++) {
    const live = await liveVersions(schema.id);
    const same = live.find((v) => v.fingerprint === fingerprint);
    if (same) return { kind: "existing", version: same };
    if (schema.read_only && !args.dryRun) return { kind: "read_only" };

    const previous: { version: number; parsed: ParsedSchema }[] = [];
    for (const v of live) {
      if ((v.version ?? 0) < schema.checkpoint) continue;
      try {
        previous.push({ version: v.version!, parsed: await parsedVersion(registry.id, format, v) });
      } catch (e) {
        // A kept version that no longer reads (a reference deleted since):
        // say so rather than check against less than the mode promises.
        if (e instanceof SchemaDefinitionError) {
          return {
            kind: "invalid",
            message: `version ${v.version} can no longer be read: ${e.message}`,
          };
        }
        throw e;
      }
    }
    const mode = (COMPATIBILITY_MODES as readonly string[]).includes(schema.compatibility)
      ? (schema.compatibility as CompatibilityMode)
      : "BACKWARD";
    const result = checkCompatibility(mode, parsed, previous);
    if (!result.compatible) {
      if (!args.dryRun) {
        await supabaseAdmin.rpc("schema_registry_record_failure", {
          p_schema_id: schema.id,
          p_definition: args.definition,
          p_refs: pinned as unknown as Json,
          p_fingerprint: fingerprint,
          p_reason: result.messages.join("\n"),
          p_created_by: args.actorId,
          p_created_via: args.via,
        });
        auditEvent({
          userId: args.actorId,
          action: "schema_registry.version.refused",
          resourceType: "schema_registry",
          resourceId: registry.id,
          resourceName: `${registry.name}/${schema.name}`,
          detail: { via: args.via, reasons: result.messages.slice(0, 5) },
        });
      }
      return { kind: "incompatible", messages: result.messages };
    }
    if (args.dryRun) return { kind: "compatible", messages: [] };

    const expected = await latestNumber(schema.id);
    const { data, error } = await supabaseAdmin.rpc("schema_registry_add_version", {
      p_schema_id: schema.id,
      p_expected_latest: expected,
      p_definition: args.definition,
      p_refs: pinned as unknown as Json,
      p_fingerprint: fingerprint,
      p_metadata: (args.metadata ?? {}) as unknown as Json,
      p_created_by: args.actorId,
      p_created_via: args.via,
    });
    if (error) {
      // Another writer kept a version first: check again against it.
      if (/schema_registry_conflict|duplicate key/i.test(error.message)) continue;
      throw new Error(`could not keep the version: ${error.message}`);
    }
    const version = data as unknown as VersionRow;
    parsedCache.set(version.id, parsed);
    auditEvent({
      userId: args.actorId,
      action: "schema_registry.version.create",
      resourceType: "schema_registry",
      resourceId: registry.id,
      resourceName: `${registry.name}/${schema.name}`,
      detail: { via: args.via, version: version.version, id: version.global_id },
    });
    return { kind: "created", version };
  }
  throw new Error("other writers kept versions at the same time; try again");
}

/** Create a schema (a "subject") in a registry, with the registry's default mode. */
export async function createSchema(args: {
  registry: RegistryRow;
  name: string;
  format: SchemaFormat;
  compatibility?: CompatibilityMode;
  description?: string;
  actorId: string;
  via: Via;
}): Promise<SchemaRow> {
  const name = args.name.trim();
  const control = [...name].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);
  if (!name || name.length > 255 || control) {
    throw new SchemaDefinitionError(
      "a schema name is 1 to 255 characters, without control characters",
    );
  }
  const { data, error } = await supabaseAdmin
    .from("schema_registry_schemas")
    .insert({
      registry_id: args.registry.id,
      name,
      format: args.format,
      compatibility: args.compatibility ?? args.registry.default_compatibility,
      description: (args.description ?? "").slice(0, 2000),
      created_by: args.actorId,
    })
    .select("*")
    .single();
  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      const existing = await schemaByName(args.registry.id, name);
      if (existing) return existing;
    }
    throw new Error(`could not create the schema: ${error.message}`);
  }
  auditEvent({
    userId: args.actorId,
    action: "schema_registry.schema.create",
    resourceType: "schema_registry",
    resourceId: args.registry.id,
    resourceName: `${args.registry.name}/${name}`,
    detail: { via: args.via, format: args.format, compatibility: data.compatibility },
  });
  return data;
}

/** Live versions, in any schema of the registry, whose references name this one. */
export async function referencedBy(
  registryId: string,
  subject: string,
  version?: number,
): Promise<VersionRow[]> {
  const probe = version === undefined ? [{ subject }] : [{ subject, version }];
  const { data, error } = await supabaseAdmin
    .from("schema_registry_versions")
    .select("*")
    .eq("registry_id", registryId)
    .eq("status", "available")
    .is("deleted_at", null)
    // jsonb containment takes its value as JSON text.
    .contains("refs", JSON.stringify(probe));
  if (error) throw new Error(`could not read references: ${error.message}`);
  return data ?? [];
}

export class RegistryRefusal extends Error {
  constructor(
    message: string,
    readonly code: "referenced" | "not_soft_deleted" | "not_found",
  ) {
    super(message);
  }
}

/**
 * Delete one version. Soft (the registry API's default) hides it; permanent
 * removes it, and must follow a soft delete when asked through the API. A
 * version another schema references stays. The checkpoint moves to the next
 * version left when its own goes.
 */
export async function deleteVersion(args: {
  registry: RegistryRow;
  schema: SchemaRow;
  version: VersionRow;
  permanent: boolean;
  requireSoftFirst: boolean;
  actorId: string;
  via: Via;
}): Promise<void> {
  const { registry, schema, version } = args;
  const users = (await referencedBy(registry.id, schema.name, version.version ?? undefined)).filter(
    (v) => v.id !== version.id,
  );
  if (users.length) {
    throw new RegistryRefusal(
      `version ${version.version} of ${schema.name} is referenced by ${users.length} other version${users.length > 1 ? "s" : ""}; delete those first`,
      "referenced",
    );
  }
  if (
    args.permanent &&
    args.requireSoftFirst &&
    !version.deleted_at &&
    version.status === "available"
  ) {
    throw new RegistryRefusal(
      `version ${version.version} of ${schema.name} must be soft-deleted before it is deleted permanently`,
      "not_soft_deleted",
    );
  }
  const q = args.permanent
    ? supabaseAdmin.from("schema_registry_versions").delete().eq("id", version.id)
    : supabaseAdmin
        .from("schema_registry_versions")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", version.id);
  const { error } = await q;
  if (error) throw new Error(`could not delete the version: ${error.message}`);
  if (version.version !== null && version.version === schema.checkpoint) {
    const left = await liveVersions(schema.id);
    const next = [...left].reverse().find((v) => (v.version ?? 0) > schema.checkpoint) ?? left[0];
    if (next?.version) {
      await supabaseAdmin
        .from("schema_registry_schemas")
        .update({ checkpoint: next.version, updated_at: new Date().toISOString() })
        .eq("id", schema.id);
    }
  }
  auditEvent({
    userId: args.actorId,
    action: "schema_registry.version.delete",
    resourceType: "schema_registry",
    resourceId: registry.id,
    resourceName: `${registry.name}/${schema.name}`,
    detail: {
      via: args.via,
      version: version.version,
      status: version.status,
      permanent: args.permanent,
    },
  });
}

/** Delete a whole schema, every version with it. Refused while another schema references it. */
export async function deleteSchema(args: {
  registry: RegistryRow;
  schema: SchemaRow;
  actorId: string;
  via: Via;
}): Promise<void> {
  const users = (await referencedBy(args.registry.id, args.schema.name)).filter(
    (v) => v.schema_id !== args.schema.id,
  );
  if (users.length) {
    throw new RegistryRefusal(
      `${args.schema.name} is referenced by ${users.length} version${users.length > 1 ? "s" : ""} of other schemas; delete those first`,
      "referenced",
    );
  }
  const { error } = await supabaseAdmin
    .from("schema_registry_schemas")
    .delete()
    .eq("id", args.schema.id);
  if (error) throw new Error(`could not delete the schema: ${error.message}`);
  auditEvent({
    userId: args.actorId,
    action: "schema_registry.schema.delete",
    resourceType: "schema_registry",
    resourceId: args.registry.id,
    resourceName: `${args.registry.name}/${args.schema.name}`,
    detail: { via: args.via },
  });
}

/** Versions in the registry that carry this id, with their schemas' names. */
export async function versionsById(
  registryId: string,
  globalId: number,
): Promise<{ version: VersionRow; schema: SchemaRow }[]> {
  const { data, error } = await supabaseAdmin
    .from("schema_registry_versions")
    .select("*")
    .eq("registry_id", registryId)
    .eq("global_id", globalId)
    .is("deleted_at", null);
  if (error) throw new Error(`could not read the id: ${error.message}`);
  if (!data?.length) return [];
  const { data: schemas, error: e2 } = await supabaseAdmin
    .from("schema_registry_schemas")
    .select("*")
    .in("id", [...new Set(data.map((v) => v.schema_id))]);
  if (e2) throw new Error(`could not read the schemas: ${e2.message}`);
  const byId = new Map((schemas ?? []).map((s) => [s.id, s]));
  return data
    .filter((v) => byId.has(v.schema_id))
    .map((version) => ({ version, schema: byId.get(version.schema_id)! }));
}
