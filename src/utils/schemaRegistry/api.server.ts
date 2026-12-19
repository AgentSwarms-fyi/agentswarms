// The built-in schema registry's HTTP API, in the Confluent registry
// protocol: what Kafka serializers, connectors and tools already speak. One
// registry's base URL is /api/schema-registry/<registry id>; the paths under
// it are the protocol's (subjects, versions, ids, compatibility, config,
// mode), with its bodies and error codes.
//
// A connected registry (one the team runs elsewhere) answers here too: the
// reads and lookups are passed to it through its connection, as its owner
// (remote.server.ts proxyConnectedRequest); changes go to its own address.
//
// Who calls: a gateway key with the "schemas" scope reads, "schemas_write"
// also registers and changes; a key is sent as Bearer, or as the password of
// Basic auth (what basic.auth.user.info sends). A pipeline run reads with its
// own session token. Every caller acts as the key's or run's owner, and sees
// only registries that owner may read; only an owner changes their own.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { auditEvent } from "@/utils/audit.server";
import { authenticateGatewayKey } from "@/utils/gateway/api.server";
import { verifySessionToken } from "@/utils/notebookRuntime/token.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";

import {
  checkCompatibility,
  COMPATIBILITY_MODES,
  parseSchema,
  SCHEMA_FORMATS,
  SchemaDefinitionError,
  type CompatibilityMode,
  type SchemaFormat,
} from "./compat";
import {
  cleanMetadata,
  cleanReferences,
  createSchema,
  deleteSchema,
  deleteVersion,
  fingerprintOf,
  liveVersions,
  referencedBy,
  referencesOf,
  registerVersion,
  registryAccess,
  RegistryRefusal,
  resolveReferences,
  schemaByName,
  versionsById,
  type RegistryRow,
  type SchemaRow,
  type VersionRow,
} from "./core.server";

const CONTENT_TYPE = "application/vnd.schemaregistry.v1+json";

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": CONTENT_TYPE, "Cache-Control": "no-store" },
  });
}

/** The protocol's error body: an error_code (40401, 42201, 409…) and a sentence. */
function fail(
  status: number,
  code: number,
  message: string,
  extra?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ error_code: code, message }), {
    status,
    headers: { "Content-Type": CONTENT_TYPE, "Cache-Control": "no-store", ...extra },
  });
}

type Caller = { userId: string; canWrite: boolean; via: "key" | "run" };

/** The caller, or the response that refuses them. */
async function authenticate(request: Request): Promise<Caller | Response> {
  const header = request.headers.get("authorization") ?? "";
  const challenge = { "WWW-Authenticate": 'Basic realm="schema-registry"' };
  let bearer = "";
  if (/^Bearer\s+/i.test(header)) bearer = header.replace(/^Bearer\s+/i, "").trim();
  else if (/^Basic\s+/i.test(header)) {
    let decoded = "";
    try {
      decoded = Buffer.from(header.replace(/^Basic\s+/i, "").trim(), "base64").toString("utf8");
    } catch {
      decoded = "";
    }
    const i = decoded.indexOf(":");
    const user = i >= 0 ? decoded.slice(0, i) : decoded;
    const pass = i >= 0 ? decoded.slice(i + 1) : "";
    // The key is the password; a client that can only fill one box may put it as the user.
    bearer = pass.startsWith("gw_") ? pass : user.startsWith("gw_") ? user : pass;
  }
  if (!bearer)
    return fail(
      401,
      40101,
      "Send a gateway API key with the schemas scope (Bearer, or the password of Basic auth)",
      challenge,
    );

  if (!bearer.startsWith("gw_")) {
    const claims = await verifySessionToken(bearer);
    if (!claims) return fail(401, 40101, "Invalid or expired credentials", challenge);
    if (await rateLimitedGlobal(`schema-registry:run:${claims.sid}`, 600)) {
      return fail(429, 42901, "Too many registry calls from this run; retry shortly");
    }
    return { userId: claims.sub, canWrite: false, via: "run" };
  }
  const auth = await authenticateGatewayKey(
    new Request(request.url, { headers: { authorization: `Bearer ${bearer}` } }),
  );
  if (!auth.ok)
    return fail(
      auth.status,
      auth.status * 100 + 1,
      auth.error,
      auth.status === 401 ? challenge : undefined,
    );
  const scopes = auth.key.scopes ?? [];
  if (!scopes.includes("schemas") && !scopes.includes("schemas_write")) {
    return fail(403, 40301, 'This key does not have the "schemas" scope');
  }
  return { userId: auth.key.user_id, canWrite: scopes.includes("schemas_write"), via: "key" };
}

async function body(request: Request): Promise<Record<string, unknown> | Response> {
  try {
    const text = await request.text();
    if (!text.trim()) return {};
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fail(422, 42201, "The body must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    return fail(422, 42201, "The body is not JSON");
  }
}

const versionRef = (raw: string): number | "latest" | null => {
  if (raw === "latest" || raw === "-1") return "latest";
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
};

/** A version as the protocol shows it: schemaType and references only when they say something. */
function versionBody(schema: SchemaRow, v: VersionRow) {
  const refs = referencesOf(v);
  return {
    subject: schema.name,
    version: v.version,
    id: v.global_id,
    ...(schema.format !== "AVRO" ? { schemaType: schema.format } : {}),
    ...(refs.length ? { references: refs } : {}),
    schema: v.definition,
  };
}

function rawSchema(v: VersionRow): Response {
  try {
    JSON.parse(v.definition);
    return new Response(v.definition, { headers: { "Content-Type": CONTENT_TYPE } });
  } catch {
    return new Response(v.definition, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

function formatOf(raw: unknown): SchemaFormat | null {
  const t = raw === undefined || raw === null ? "AVRO" : String(raw).toUpperCase();
  return (SCHEMA_FORMATS as readonly string[]).includes(t) ? (t as SchemaFormat) : null;
}

function compatibilityOf(raw: unknown): CompatibilityMode | null {
  const t = String(raw ?? "").toUpperCase();
  return (COMPATIBILITY_MODES as readonly string[]).includes(t) ? (t as CompatibilityMode) : null;
}

/**
 * Answer one request to a registry. `rest` is the path under the registry's
 * base URL, without leading slash.
 */
export async function handleRegistryRequest(
  request: Request,
  registryId: string,
  rest: string,
): Promise<Response> {
  try {
    const caller = await authenticate(request);
    if (caller instanceof Response) return caller;
    const found = await registryAccess(caller.userId, registryId);
    if (!found)
      return fail(404, 40400, "No such registry, or it is not shared with this key's owner");
    const { registry, access } = found;
    const canWrite = caller.canWrite && access === "own";
    const url = new URL(request.url);
    const parts = rest
      .split("/")
      .filter(Boolean)
      .map((p) => decodeURIComponent(p));
    if (registry.kind === "connected") {
      // A registry the team runs elsewhere: read through its connection, as its owner.
      const { proxyConnectedRequest } = await import("./remote.server");
      return await proxyConnectedRequest(request, registry.id, registry.user_id, parts);
    }
    const method = request.method.toUpperCase();
    const deletedToo = url.searchParams.get("deleted") === "true";
    const needWrite = (): Response | null =>
      canWrite
        ? null
        : fail(
            403,
            40301,
            access === "own"
              ? 'Changing the registry needs a key with the "schemas_write" scope'
              : "This registry is shared with this key's owner to read; only its owner changes it",
          );

    // GET / — what clients probe first.
    if (!parts.length) return reply({});

    if (parts[0] === "schemas") {
      if (parts[1] === "types" && method === "GET") return reply([...SCHEMA_FORMATS].reverse());
      if (parts[1] === "ids" && parts[2] && method === "GET") {
        const id = Number(parts[2]);
        if (!Number.isInteger(id) || id < 1)
          return fail(404, 40403, `Schema ${parts[2]} not found`);
        const hits = await versionsById(registry.id, id);
        if (!hits.length) return fail(404, 40403, `Schema ${id} not found`);
        const wanted = url.searchParams.get("subject");
        const pick = (wanted && hits.find((h) => h.schema.name === wanted)) || hits[0]!;
        // A compiled descriptor is not kept, only the .proto text: refused
        // plainly, so a client reads the text rather than misread it as bytes.
        if (url.searchParams.get("format") === "serialized" && pick.schema.format === "PROTOBUF") {
          return fail(422, 42201, "This registry serves Protobuf schemas as .proto text only");
        }
        if (parts[3] === "schema") return rawSchema(pick.version);
        if (parts[3] === "versions") {
          return reply(hits.map((h) => ({ subject: h.schema.name, version: h.version.version })));
        }
        if (parts[3] === "subjects") return reply([...new Set(hits.map((h) => h.schema.name))]);
        if (parts[3]) return fail(404, 404, "Not found");
        const refs = referencesOf(pick.version);
        return reply({
          ...(pick.schema.format !== "AVRO" ? { schemaType: pick.schema.format } : {}),
          ...(refs.length ? { references: refs } : {}),
          schema: pick.version.definition,
        });
      }
      return fail(404, 404, "Not found");
    }

    if (parts[0] === "subjects") {
      if (parts.length === 1 && method === "GET") {
        const { data, error } = await supabaseAdmin
          .from("schema_registry_schemas")
          .select("id, name")
          .eq("registry_id", registry.id)
          .order("name");
        if (error) throw new Error(error.message);
        const names: string[] = [];
        for (const s of data ?? []) {
          const vs = await liveVersions(s.id, deletedToo);
          if (vs.length) names.push(s.name);
        }
        return reply(names);
      }
      const subject = parts[1]!;
      let schema = await schemaByName(registry.id, subject);

      if (parts.length === 2) {
        if (method === "POST") {
          // Look a definition up: which version of this subject it is.
          if (!schema) return fail(404, 40401, `Subject '${subject}' not found.`);
          const b = await body(request);
          if (b instanceof Response) return b;
          const outcome = await lookUp(registry, schema, b, deletedToo);
          return outcome;
        }
        if (method === "DELETE") {
          const denied = needWrite();
          if (denied) return denied;
          if (!schema) return fail(404, 40401, `Subject '${subject}' not found.`);
          const permanent = url.searchParams.get("permanent") === "true";
          const all = await liveVersions(schema.id, true);
          if (permanent) {
            if (all.some((v) => !v.deleted_at)) {
              return fail(
                404,
                40405,
                `Subject '${subject}' was not deleted first before being permanently deleted`,
              );
            }
            await deleteSchema({ registry, schema, actorId: caller.userId, via: "api" });
            return reply(all.map((v) => v.version).sort((a, b) => (a ?? 0) - (b ?? 0)));
          }
          const live = all.filter((v) => !v.deleted_at);
          if (!live.length) return fail(404, 40404, `Subject '${subject}' was soft deleted.`);
          for (const v of live) {
            await deleteVersion({
              registry,
              schema,
              version: v,
              permanent: false,
              requireSoftFirst: true,
              actorId: caller.userId,
              via: "api",
            });
          }
          return reply(live.map((v) => v.version).sort((a, b) => (a ?? 0) - (b ?? 0)));
        }
        return fail(405, 405, "Method not allowed");
      }

      if (parts[2] !== "versions") return fail(404, 404, "Not found");

      if (parts.length === 3) {
        if (method === "GET") {
          if (!schema) return fail(404, 40401, `Subject '${subject}' not found.`);
          const vs = await liveVersions(schema.id, deletedToo);
          if (!vs.length) return fail(404, 40401, `Subject '${subject}' not found.`);
          return reply(vs.map((v) => v.version).sort((a, b) => (a ?? 0) - (b ?? 0)));
        }
        if (method === "POST") {
          const denied = needWrite();
          if (denied) return denied;
          const b = await body(request);
          if (b instanceof Response) return b;
          const format = formatOf(b.schemaType);
          if (!format)
            return fail(
              422,
              42201,
              `"${String(b.schemaType)}" is not a schema type here (AVRO, PROTOBUF or JSON)`,
            );
          if (typeof b.schema !== "string" || !b.schema.trim()) {
            return fail(422, 42201, "The body needs schema, the definition as a string");
          }
          let references;
          let metadata;
          try {
            references = cleanReferences(b.references);
            metadata = cleanMetadata(
              (b.metadata as { properties?: unknown } | undefined)?.properties ?? undefined,
            );
          } catch (e) {
            return fail(422, 42201, (e as Error).message);
          }
          if (!schema) {
            // The protocol registers a subject with its first version.
            try {
              const refs = await resolveReferences(registry.id, references);
              parseSchema(format, b.schema, refs.resolved);
            } catch (e) {
              if (e instanceof SchemaDefinitionError)
                return fail(422, 42201, `Invalid schema: ${e.message}`);
              throw e;
            }
            schema = await createSchema({
              registry,
              name: subject,
              format,
              actorId: caller.userId,
              via: "api",
            });
          }
          const outcome = await registerVersion({
            registry,
            schema,
            format,
            definition: b.schema,
            references,
            metadata,
            actorId: caller.userId,
            via: "api",
          });
          switch (outcome.kind) {
            case "existing":
            case "created":
              return reply({ id: outcome.version.global_id });
            case "incompatible":
              return fail(
                409,
                409,
                `Schema being registered is incompatible with an earlier schema for subject "${subject}": ${outcome.messages.join("; ")}`,
              );
            case "invalid":
              return fail(422, 42201, `Invalid schema: ${outcome.message}`);
            case "wrong_format":
              return fail(409, 409, outcome.message);
            case "read_only":
              return fail(422, 42205, `Subject ${subject} is in read-only mode`);
            default:
              return fail(500, 50001, "Unexpected outcome");
          }
        }
        return fail(405, 405, "Method not allowed");
      }

      // /subjects/{s}/versions/{v}[/schema|/referencedby]
      if (!schema) return fail(404, 40401, `Subject '${subject}' not found.`);
      const which = versionRef(parts[3]!);
      if (which === null)
        return fail(422, 42202, `The version "${parts[3]}" is not a number or latest`);
      const all = await liveVersions(schema.id, true);
      const visible = deletedToo ? all : all.filter((v) => !v.deleted_at);
      const v = which === "latest" ? visible[0] : visible.find((x) => x.version === which);
      if (!v) return fail(404, 40402, `Version ${parts[3]} not found.`);
      if (parts.length === 4) {
        if (method === "GET") return reply(versionBody(schema, v));
        if (method === "DELETE") {
          const denied = needWrite();
          if (denied) return denied;
          const permanent = url.searchParams.get("permanent") === "true";
          if (!permanent && v.deleted_at)
            return fail(404, 40406, `Version ${v.version} was soft deleted.`);
          await deleteVersion({
            registry,
            schema,
            version: v,
            permanent,
            requireSoftFirst: true,
            actorId: caller.userId,
            via: "api",
          });
          return reply(v.version);
        }
        return fail(405, 405, "Method not allowed");
      }
      if (parts[4] === "schema" && method === "GET") return rawSchema(v);
      if (parts[4] === "referencedby" && method === "GET") {
        const users = await referencedBy(registry.id, schema.name, v.version ?? undefined);
        return reply([...new Set(users.map((u) => u.global_id))]);
      }
      return fail(404, 404, "Not found");
    }

    if (parts[0] === "compatibility" && parts[1] === "subjects" && parts[2] && method === "POST") {
      const schema = await schemaByName(registry.id, parts[2]);
      const b = await body(request);
      if (b instanceof Response) return b;
      return await compatibility(
        registry,
        schema,
        parts[2],
        parts[3] === "versions" ? parts[4] : undefined,
        b,
        url,
      );
    }

    if (parts[0] === "config" || parts[0] === "mode") {
      const isMode = parts[0] === "mode";
      if (parts.length === 1) {
        if (method === "GET") {
          return reply(
            isMode ? { mode: "READWRITE" } : { compatibilityLevel: registry.default_compatibility },
          );
        }
        if (method === "PUT" && !isMode) {
          const denied = needWrite();
          if (denied) return denied;
          const b = await body(request);
          if (b instanceof Response) return b;
          const level = compatibilityOf(b.compatibility);
          if (!level) return fail(422, 42203, "Invalid compatibility level");
          const { error } = await supabaseAdmin
            .from("schema_registries")
            .update({ default_compatibility: level, updated_at: new Date().toISOString() })
            .eq("id", registry.id);
          if (error) throw new Error(error.message);
          return reply({ compatibility: level });
        }
        return fail(405, 405, "Method not allowed");
      }
      const schema = await schemaByName(registry.id, parts[1]!);
      if (!schema) return fail(404, 40401, `Subject '${parts[1]}' not found.`);
      if (method === "GET") {
        return reply(
          isMode
            ? { mode: schema.read_only ? "READONLY" : "READWRITE" }
            : { compatibilityLevel: schema.compatibility },
        );
      }
      const denied = needWrite();
      if (denied) return denied;
      if (method === "PUT") {
        const b = await body(request);
        if (b instanceof Response) return b;
        if (isMode) {
          const mode = String(b.mode ?? "").toUpperCase();
          if (mode !== "READONLY" && mode !== "READWRITE") return fail(422, 42204, "Invalid mode");
          await updateSchema(schema, { read_only: mode === "READONLY" }, caller.userId, registry);
          return reply({ mode });
        }
        const level = compatibilityOf(b.compatibility);
        if (!level) return fail(422, 42203, "Invalid compatibility level");
        // A new mode is judged from the newest version on, as the page does.
        const newest = (await liveVersions(schema.id))[0]?.version ?? 1;
        await updateSchema(
          schema,
          { compatibility: level, checkpoint: newest },
          caller.userId,
          registry,
        );
        return reply({ compatibility: level });
      }
      if (method === "DELETE" && !isMode) {
        const newest = (await liveVersions(schema.id))[0]?.version ?? 1;
        await updateSchema(
          schema,
          { compatibility: registry.default_compatibility, checkpoint: newest },
          caller.userId,
          registry,
        );
        return reply({ compatibilityLevel: registry.default_compatibility });
      }
      return fail(405, 405, "Method not allowed");
    }

    return fail(404, 404, "Not found");
  } catch (e) {
    if (e instanceof RegistryRefusal) {
      return fail(
        e.code === "not_found" ? 404 : 422,
        e.code === "referenced" ? 42206 : 40405,
        e.message,
      );
    }
    console.warn("[schema-registry] request failed:", (e as Error).message);
    return fail(500, 50001, "The registry could not answer; try again");
  }
}

async function updateSchema(
  schema: SchemaRow,
  patch: Partial<Pick<SchemaRow, "compatibility" | "read_only" | "checkpoint">>,
  actorId: string,
  registry: RegistryRow,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from("schema_registry_schemas")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", schema.id);
  if (error) throw new Error(error.message);
  auditEvent({
    userId: actorId,
    action: "schema_registry.schema.update",
    resourceType: "schema_registry",
    resourceId: registry.id,
    resourceName: `${registry.name}/${schema.name}`,
    detail: { via: "api", ...patch },
  });
}

/** POST /subjects/{s}: which version of the subject this definition is. */
async function lookUp(
  registry: RegistryRow,
  schema: SchemaRow,
  b: Record<string, unknown>,
  deletedToo: boolean,
): Promise<Response> {
  if (typeof b.schema !== "string")
    return fail(422, 42201, "The body needs schema, the definition as a string");
  const format = formatOf(b.schemaType);
  if (!format || format !== schema.format) return fail(404, 40403, "Schema not found");
  let refs;
  try {
    refs = (await resolveReferences(registry.id, cleanReferences(b.references))).pinned;
  } catch (e) {
    if (e instanceof SchemaDefinitionError) return fail(404, 40403, "Schema not found");
    throw e;
  }
  const fp = fingerprintOf(format, b.schema, refs);
  const v = (await liveVersions(schema.id, deletedToo)).find((x) => x.fingerprint === fp);
  if (!v) return fail(404, 40403, "Schema not found");
  return reply(versionBody(schema, v));
}

/** POST /compatibility/subjects/{s}/versions[/{v}]: may this follow? */
async function compatibility(
  registry: RegistryRow,
  schema: SchemaRow | null,
  subject: string,
  version: string | undefined,
  b: Record<string, unknown>,
  url: URL,
): Promise<Response> {
  if (!schema) return fail(404, 40401, `Subject '${subject}' not found.`);
  if (typeof b.schema !== "string")
    return fail(422, 42201, "The body needs schema, the definition as a string");
  const format = formatOf(b.schemaType);
  if (!format) return fail(422, 42201, "Invalid schema type");
  const verbose = url.searchParams.get("verbose") === "true";
  let parsed;
  try {
    const refs = await resolveReferences(registry.id, cleanReferences(b.references));
    parsed = parseSchema(format, b.schema, refs.resolved);
  } catch (e) {
    if (e instanceof SchemaDefinitionError) return fail(422, 42201, `Invalid schema: ${e.message}`);
    throw e;
  }
  const live = await liveVersions(schema.id);
  const mode = (compatibilityOf(schema.compatibility) ?? "BACKWARD") as CompatibilityMode;
  let against = live.filter((v) => (v.version ?? 0) >= schema.checkpoint);
  let effective: CompatibilityMode = mode;
  if (version !== undefined) {
    const which = versionRef(version);
    if (which === null)
      return fail(422, 42202, `The version "${version}" is not a number or latest`);
    const v = which === "latest" ? live[0] : live.find((x) => x.version === which);
    if (!v) return fail(404, 40402, `Version ${version} not found.`);
    against = [v];
    effective = mode.replace("_TRANSITIVE", "") as CompatibilityMode;
  }
  const previous = [];
  for (const v of against) {
    const refs = await resolveReferences(registry.id, referencesOf(v));
    previous.push({
      version: v.version!,
      parsed: parseSchema(schema.format as SchemaFormat, v.definition, refs.resolved),
    });
  }
  const result = checkCompatibility(effective, parsed, previous);
  return reply({
    is_compatible: result.compatible,
    ...(verbose ? { messages: result.messages } : {}),
  });
}
