// A connected registry on the Schema Registry page: its schemas, a schema's
// versions, checking and registering a version, and setting compatibility,
// in the same shapes the page shows for a registry kept here, so one page
// serves both. The calls go through remote.server.ts, as the registry's
// owner, under its connection's rules.

import { auditEvent } from "@/utils/audit.server";
import { describeFieldChanges } from "@/utils/etl/registrySchema";
import type {
  RegistrySchemaSummary,
  RegistryVersionView,
  VersionCheck,
} from "@/utils/schemaRegistry.functions";

import {
  checkCompatibility,
  COMPATIBILITY_MODES,
  parseSchema,
  prettyDefinition,
  type CompatibilityMode,
  type ParsedSchema,
  type SchemaFormat,
} from "./compat";
import type { RegistryRow } from "./core.server";
import { connectedSchemaKey, connectedVersionId, parseConnectedVersionId } from "./keys";
import {
  connectionOf,
  connectionSettings,
  forgetRemoteSubjects,
  noteReached,
  openRemote,
  RemoteRefusal,
  remoteCheck,
  remoteFields,
  remoteRegister,
  remoteSetCompatibility,
  resolveRemoteReferences,
  remoteSubject,
  remoteSubjects,
  remoteVersion,
  subjectCompatibility,
  SUBJECTS_DETAILED,
  VERSIONS_READ,
  type ConnectionRow,
  type RemoteCall,
  type RemoteReference,
} from "./remote.server";

/** What the page shows of a connection. Secret names go to the registry's owner alone. */
export type ConnectionView = {
  url: string;
  auth: string;
  username_secret: string;
  password_secret: string;
  token_secret: string;
  allow_writes: boolean;
  checked_at: string | null;
  check_error: string | null;
  subjects: number | null;
  compatibility: string | null;
};

export function connectionView(conn: ConnectionRow, own: boolean): ConnectionView {
  return {
    url: conn.url,
    auth: conn.auth,
    username_secret: own ? conn.username_secret : "",
    password_secret: own ? conn.password_secret : "",
    token_secret: own ? conn.token_secret : "",
    allow_writes: conn.allow_writes,
    checked_at: conn.checked_at,
    check_error: conn.check_error,
    subjects: conn.subjects,
    compatibility: conn.compatibility,
  };
}

/**
 * A caller for the registry, as its owner, that remembers what it read for
 * the length of one request: a schema page reads a reference once, however
 * many versions name it.
 */
async function callFor(registry: RegistryRow): Promise<RemoteCall> {
  const conn = await connectionOf(registry.id);
  if (!conn) throw new RemoteRefusal("This registry's connection is missing.");
  const call = await openRemote(registry.user_id, connectionSettings(conn));
  const seen = new Map<string, ReturnType<RemoteCall>>();
  return (path, init = {}) => {
    if ((init.method ?? "GET") !== "GET") return call(path, init);
    let hit = seen.get(path);
    if (!hit) {
      hit = call(path, init);
      seen.set(path, hit);
    }
    return hit;
  };
}

/** The registry's schemas for its page, or why the registry could not be read. */
export async function connectedSchemas(
  registry: RegistryRow,
  fresh: boolean,
): Promise<{
  schemas: RegistrySchemaSummary[];
  compatibility: string | null;
  reach_error: string | null;
  detailed: number;
}> {
  try {
    const call = await callFor(registry);
    const found = await remoteSubjects(registry.id, call, fresh);
    await noteReached(registry.id, {
      subjects: found.subjects.length,
      compatibility: found.compatibility,
    });
    return {
      schemas: found.subjects.map((s) => ({
        id: connectedSchemaKey(registry.id, s.subject),
        name: s.subject,
        format: s.format ?? "",
        compatibility: s.compatibility ?? "",
        read_only: false,
        checkpoint: 0,
        description: "",
        latest_version: s.latest_version,
        latest_id: s.latest_id,
        versions: s.versions ?? 0,
        failed: 0,
        updated_at: "",
      })),
      compatibility: found.compatibility,
      reach_error: null,
      detailed: SUBJECTS_DETAILED,
    };
  } catch (e) {
    if (!(e instanceof RemoteRefusal)) throw e;
    await noteReached(registry.id, { error: e.message });
    return {
      schemas: [],
      compatibility: null,
      reach_error: e.message,
      detailed: SUBJECTS_DETAILED,
    };
  }
}

/** One subject's page: its versions newest first, as the page shows a registry kept here. */
export async function connectedSchemaView(
  registry: RegistryRow,
  subject: string,
): Promise<
  | {
      ok: true;
      schema: RegistrySchemaSummary;
      versions: RegistryVersionView[];
      latest_definition: string | null;
      latest_references: RemoteReference[];
      total: number;
      read: number;
    }
  | { ok: false; error: string }
> {
  try {
    const call = await callFor(registry);
    const found = await remoteSubject(call, subject);
    if (!found) return { ok: false, error: `${registry.name} has no schema named ${subject}` };
    const views: RegistryVersionView[] = [];
    let before: Record<string, string> | null = null;
    for (const [i, v] of found.versions.entries()) {
      const fields = await remoteFields(call, v);
      // The oldest one read, when it is not version 1, has nothing here to compare with.
      const changes =
        fields && before
          ? describeFieldChanges(before, fields) || "no field changes"
          : i === 0 && v.version !== 1
            ? found.total > found.versions.length
              ? "Older versions are not read here"
              : "The oldest version the registry still has"
            : null;
      if (fields) before = fields;
      views.push({
        id: connectedVersionId(v.version),
        status: "available",
        version: v.version,
        global_id: v.id,
        created_at: "",
        last_attempt_at: "",
        attempts: 0,
        created_by: null,
        created_via: "connected",
        reason: null,
        deleted: false,
        metadata: [],
        references: v.references,
        fields: fields ? Object.entries(fields) : null,
        changes,
      });
    }
    const latest = found.versions[found.versions.length - 1];
    return {
      ok: true,
      schema: {
        id: connectedSchemaKey(registry.id, subject),
        name: subject,
        format: latest?.format ?? "AVRO",
        compatibility: found.compatibility ?? "",
        read_only: false,
        checkpoint: 0,
        description: "",
        latest_version: latest?.version ?? null,
        latest_id: latest?.id ?? null,
        versions: found.total,
        failed: 0,
        updated_at: "",
      },
      versions: views.reverse(),
      latest_definition: latest ? prettyDefinition(latest.format, latest.definition) : null,
      latest_references: latest?.references ?? [],
      total: found.total,
      read: Math.min(found.total, VERSIONS_READ),
    };
  } catch (e) {
    if (e instanceof RemoteRefusal) return { ok: false, error: e.message };
    throw e;
  }
}

/** Versions' definitions, laid out for reading and comparing. */
export async function connectedDefinitions(
  registry: RegistryRow,
  subject: string,
  versionIds: string[],
): Promise<[string, string][]> {
  const call = await callFor(registry);
  const out: [string, string][] = [];
  for (const id of versionIds) {
    const n = parseConnectedVersionId(id);
    if (n === null) continue;
    const v = await remoteVersion(call, subject, n);
    if (v) out.push([id, prettyDefinition(v.format, v.definition)]);
  }
  return out;
}

/** References as the registry takes them: "latest" pinned to the newest version's number. */
async function pinReferences(
  call: RemoteCall,
  refs: RemoteReference[],
): Promise<RemoteReference[]> {
  const out: RemoteReference[] = [];
  for (const r of refs) {
    if (r.version !== -1) {
      out.push(r);
      continue;
    }
    const v = await remoteVersion(call, r.subject, "latest");
    if (!v) {
      throw new RemoteRefusal(
        `The reference "${r.name}" names ${r.subject}, which the registry does not have.`,
      );
    }
    out.push({ ...r, version: v.version });
  }
  return out;
}

/**
 * Why a candidate would not be compatible, read here with the same rules a
 * registry kept here uses, under the subject's mode: the registry's own verdict
 * decides, and its words are often terse (a field's name), so these say which
 * field and why. Empty when they cannot be read or find nothing.
 */
async function localReasons(
  call: RemoteCall,
  subject: string,
  mode: string,
  candidate: { format: SchemaFormat; definition: string; references: RemoteReference[] },
  newest: {
    version: number;
    format: SchemaFormat;
    definition: string;
    references: RemoteReference[];
  } | null,
): Promise<string[]> {
  if (!(COMPATIBILITY_MODES as readonly string[]).includes(mode) || !newest) return [];
  try {
    const parsed = parseSchema(
      candidate.format,
      candidate.definition,
      await resolveRemoteReferences(call, candidate.references),
    );
    const versions = mode.endsWith("_TRANSITIVE")
      ? [...((await remoteSubject(call, subject))?.versions ?? [])].reverse()
      : [newest];
    const previous: { version: number; parsed: ParsedSchema }[] = [];
    for (const v of versions) {
      try {
        previous.push({
          version: v.version,
          parsed: parseSchema(
            v.format,
            v.definition,
            await resolveRemoteReferences(call, v.references),
          ),
        });
      } catch {
        // A version this app cannot read is left to the registry's verdict.
      }
    }
    return checkCompatibility(mode as CompatibilityMode, parsed, previous).messages;
  } catch {
    return [];
  }
}

const saysTheRegistry = (m: string) => `The registry says: ${m}`;

/** Check a candidate version (dry run), or register it; the registry decides. */
export async function connectedCheckOrRegister(
  registry: RegistryRow,
  subject: string,
  input: {
    definition: string;
    references: RemoteReference[];
    actorId: string;
    register: boolean;
    format?: SchemaFormat;
  },
): Promise<{ ok: true; result: VersionCheck } | { ok: false; error: string }> {
  try {
    const call = await callFor(registry);
    const newest = await remoteVersion(call, subject, "latest");
    const format: SchemaFormat = input.format ?? newest?.format ?? "AVRO";
    const refs = await pinReferences(call, input.references);
    const before = newest ? await remoteFields(call, newest) : null;
    const after = await remoteFields(call, {
      format,
      definition: input.definition,
      references: refs,
    });
    const changes =
      before && after ? describeFieldChanges(before, after) || "no field changes" : null;

    const mode = (await subjectCompatibility(call, subject)) ?? "";
    const reasons = () =>
      localReasons(
        call,
        subject,
        mode,
        { format, definition: input.definition, references: refs },
        newest,
      );

    if (!input.register) {
      const v = await remoteCheck(call, subject, format, input.definition, refs);
      if (v.kind === "existing") {
        return {
          ok: true,
          result: {
            outcome: "existing",
            messages: [],
            version: v.version,
            id: v.id,
            changes: null,
          },
        };
      }
      if (v.kind === "invalid") {
        return {
          ok: true,
          result: {
            outcome: "invalid",
            messages: [v.message],
            version: null,
            id: null,
            changes: null,
          },
        };
      }
      // Only an "all versions" mode names more than the newest version.
      const note =
        v.against === "latest" && mode.endsWith("_TRANSITIVE")
          ? [
              "The registry checked it against the newest version only: it does not check against all of them in one call.",
            ]
          : [];
      return {
        ok: true,
        result: {
          outcome: v.kind,
          messages: [
            ...(v.kind === "incompatible" ? await reasons() : []),
            ...v.messages.map(saysTheRegistry),
            ...note,
          ],
          version: null,
          id: null,
          changes,
        },
      };
    }

    const r = await remoteRegister(call, subject, format, input.definition, refs);
    if (r.kind === "refused") return { ok: false, error: r.message };
    forgetRemoteSubjects(registry.id);
    if (r.kind === "created") {
      auditEvent({
        userId: input.actorId,
        action: "schema_registry.version.create",
        resourceType: "schema_registry",
        resourceId: registry.id,
        resourceName: `${registry.name}/${subject}`,
        detail: { via: "page", connected: true, version: r.version, id: r.id },
      });
    }
    if (r.kind === "incompatible") {
      return {
        ok: true,
        result: {
          outcome: "incompatible",
          messages: [...(await reasons()), ...r.messages.map(saysTheRegistry)],
          version: null,
          id: null,
          changes,
        },
      };
    }
    if (r.kind === "invalid") {
      return {
        ok: true,
        result: {
          outcome: "invalid",
          messages: [r.message],
          version: null,
          id: null,
          changes: null,
        },
      };
    }
    return {
      ok: true,
      result: { outcome: r.kind, messages: [], version: r.version, id: r.id, changes },
    };
  } catch (e) {
    if (e instanceof RemoteRefusal) return { ok: false, error: e.message };
    throw e;
  }
}

/** Set a subject's compatibility in the registry. */
export async function connectedSetCompatibility(
  registry: RegistryRow,
  subject: string,
  compatibility: string,
  actorId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const call = await callFor(registry);
    await remoteSetCompatibility(call, subject, compatibility);
    forgetRemoteSubjects(registry.id);
    auditEvent({
      userId: actorId,
      action: "schema_registry.schema.update",
      resourceType: "schema_registry",
      resourceId: registry.id,
      resourceName: `${registry.name}/${subject}`,
      detail: { via: "page", connected: true, compatibility },
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof RemoteRefusal) return { ok: false, error: e.message };
    throw e;
  }
}
