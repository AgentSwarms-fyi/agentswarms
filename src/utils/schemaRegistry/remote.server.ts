// A connected schema registry: one the team already runs (any server that
// speaks the Confluent registry protocol), shown on the Schema Registry page
// beside the registries kept here.
//
// The app reaches it as the registry's owner, under the rule a pipeline run
// is held to: its host must be one a run could reach (the sandbox egress
// allow-list, the platform's own hosts, or one that bypasses the proxy), so
// connecting a registry is never a way to reach a host the administrator has
// not allowed. Metadata and link-local addresses are refused whatever the
// list says (assertPublicUrl), and every redirect hop is checked (safeFetch).
//
// It signs in with the owner's own secrets, resolved by name when a call is
// made, for that host only. The values never leave the server: the page gets
// the names (its owner alone), a pipeline run reads through the app's own
// address for the registry (proxyConnectedRequest), and people it is shared
// with read through the owner's connection.
//
// Reading is what the page does for everyone; registering a version, adding
// a schema and changing a schema's compatibility go to the registry only
// when its owner turned "allow changes from here" on. Deleting is left to the
// registry itself.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { deletedOwnerRefusal } from "@/utils/accountDeletion.server";
import { registryHost } from "@/utils/etl/streaming";
import { egressReaches } from "@/utils/notebookRuntime/egress";
import { platformEgressHosts } from "@/utils/notebookRuntime/egressApply.server";
import { internalAppUrl, noProxyList } from "@/utils/notebookRuntime/service.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import { assertPublicUrl, safeFetch } from "@/utils/ssrfGuard.server";

import {
  cleanRegistryUrl,
  connectedPassThrough,
  MAX_PASSED_BODY,
  passedQuery,
  RemoteRefusal,
  shapeOf,
} from "./remoteRules";
import {
  parseSchema,
  SCHEMA_FORMATS,
  SchemaDefinitionError,
  topFields,
  type ResolvedReference,
  type SchemaFormat,
} from "./compat";

export { cleanRegistryUrl, RemoteRefusal };

export type ConnectionRow = Database["public"]["Tables"]["schema_registry_connections"]["Row"];
export type RegistryAuth = "none" | "basic" | "bearer";
export const REGISTRY_AUTHS = ["none", "basic", "bearer"] as const;

/** How to reach a connected registry: what the owner fills in. */
export type ConnectionSettings = {
  url: string;
  auth: RegistryAuth;
  username_secret: string;
  password_secret: string;
  token_secret: string;
};

const ACCEPT = "application/vnd.schemaregistry.v1+json, application/json";
const CONTENT_TYPE = "application/vnd.schemaregistry.v1+json";
/** The most of a registry's answer read: a list of subjects or one definition. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
/** Subjects whose versions the registry's page reads; the rest are listed by name. */
export const SUBJECTS_DETAILED = 200;
/** A schema page's newest versions read, with their definitions. */
export const VERSIONS_READ = 50;

/** May a run reach this host? The rule the app holds its own calls to. */
export async function reachableByRuns(host: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("notebook_runtime_settings")
    .select("egress_allowlist")
    .eq("id", true)
    .maybeSingle();
  const allowed = new Set<string>([
    ...((data?.egress_allowlist ?? []) as string[]),
    ...platformEgressHosts(),
    ...noProxyList(internalAppUrl()).split(","),
  ]);
  return egressReaches(allowed, host);
}

/**
 * A secret by name, as `ownerId` resolves it; refused readably when it is not
 * set. `host` given: a secret shared with the owner resolves too when its own
 * owner allowed that host. Left out: only the owner's own secrets, as in a
 * pipeline run (R419).
 */
export async function secretValue(
  ownerId: string,
  name: string | undefined,
  host?: string,
): Promise<string> {
  if (!name) return "";
  let value: string;
  try {
    value = await resolveSecretRefs(
      ownerId,
      `{{secret:${name}}}`,
      host ? { sendTo: [host] } : undefined,
    );
  } catch (e) {
    throw new RemoteRefusal((e as Error).message);
  }
  if (!value || value === `{{secret:${name}}}`) {
    throw new RemoteRefusal(
      `The secret "${name}" is not set for the registry's owner (Settings → Secrets).`,
    );
  }
  return value;
}

export type RemoteAnswer = { status: number; body: unknown; text: string; type: string };
export type RemoteCall = (
  path: string,
  init?: { method?: string; body?: unknown; raw?: string },
) => Promise<RemoteAnswer>;

/**
 * A caller for one connected registry, as its owner. Refuses (RemoteRefusal)
 * when the address is malformed, its host is not one runs may reach, or a
 * secret it signs in with is not set. Calls throw RemoteRefusal when the
 * registry cannot be reached.
 */
export async function openRemote(
  ownerId: string,
  conn: ConnectionSettings,
  opts: { ownSecretsOnly?: boolean } = {},
): Promise<RemoteCall> {
  // People it is shared with read through its owner's connection, which stops
  // with the owner's account while that is deleted.
  const ownerGone = await deletedOwnerRefusal(ownerId);
  if (ownerGone) throw new RemoteRefusal(ownerGone.error);
  const base = cleanRegistryUrl(conn.url);
  const host = registryHost(base);
  if (!(await reachableByRuns(host))) {
    throw new RemoteRefusal(
      `${host} is not on the sandbox egress allow-list, so the app does not call it. ` +
        "An administrator adds it under Admin → Developer runtime → Egress allow-list.",
    );
  }
  const guard = await assertPublicUrl(base, { allowPrivate: true });
  if (!guard.ok) throw new RemoteRefusal(`The registry's address is refused: ${guard.error}`);

  const sendTo = opts.ownSecretsOnly ? undefined : host;
  let authorization = "";
  if (conn.auth === "basic") {
    const user = await secretValue(ownerId, conn.username_secret, sendTo);
    const pass = await secretValue(ownerId, conn.password_secret, sendTo);
    authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  } else if (conn.auth === "bearer") {
    authorization = `Bearer ${await secretValue(ownerId, conn.token_secret, sendTo)}`;
  }

  return async (path, init = {}) => {
    const hasBody = init.body !== undefined || init.raw !== undefined;
    let res: Response;
    try {
      res = await safeFetch(base + path, {
        method: init.method ?? "GET",
        headers: {
          Accept: ACCEPT,
          ...(hasBody ? { "Content-Type": CONTENT_TYPE } : {}),
          ...(authorization ? { Authorization: authorization } : {}),
        },
        body: init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
        allowPrivate: true,
        maxBodyBytes: MAX_BODY_BYTES,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const err = e as Error;
      throw new RemoteRefusal(
        `The registry could not be reached: ${
          err.name === "TimeoutError" || err.name === "AbortError"
            ? `it did not answer within ${TIMEOUT_MS / 1000} seconds`
            : err.message
        }.`,
      );
    }
    let text = "";
    try {
      text = await res.text();
    } catch (e) {
      throw new RemoteRefusal(`The registry's answer could not be read: ${(e as Error).message}.`);
    }
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, body, text, type: res.headers.get("content-type") ?? "" };
  };
}

/** The registry's own sentence for a refusal, or its HTTP status. */
export function remoteMessage(a: RemoteAnswer): string {
  const m = (a.body as { message?: unknown } | null)?.message;
  return typeof m === "string" && m.trim() ? m.trim().slice(0, 500) : `HTTP ${a.status}`;
}

/** Turn an answer that is not what was asked for into a refusal people can act on. */
function unexpected(a: RemoteAnswer, what: string): RemoteRefusal {
  if (a.status === 401 || a.status === 403) {
    return new RemoteRefusal(
      `The registry refused the connection's sign-in (HTTP ${a.status}): check its secrets.`,
    );
  }
  return new RemoteRefusal(`The registry answered ${remoteMessage(a)} for ${what}.`);
}

const enc = encodeURIComponent;

function compatibilityOf(body: unknown): string | null {
  const b = body as { compatibilityLevel?: unknown; compatibility?: unknown } | null;
  const v = b?.compatibilityLevel ?? b?.compatibility;
  return typeof v === "string" && v ? v.toUpperCase() : null;
}

/** The registry-wide compatibility, or null when it will not say. */
export async function globalCompatibility(call: RemoteCall): Promise<string | null> {
  const a = await call("/config");
  return a.status === 200 ? compatibilityOf(a.body) : null;
}

/** A subject's own compatibility, falling back to the registry-wide one. */
export async function subjectCompatibility(
  call: RemoteCall,
  subject: string,
  global?: string | null,
): Promise<string | null> {
  const a = await call(`/config/${enc(subject)}?defaultToGlobal=true`);
  if (a.status === 200) {
    const c = compatibilityOf(a.body);
    if (c) return c;
  }
  return global !== undefined ? global : globalCompatibility(call);
}

/** What connecting finds: proof it speaks the protocol, and what it holds. */
export async function probeRemote(
  call: RemoteCall,
): Promise<{ subjects: string[]; compatibility: string | null }> {
  const a = await call("/subjects");
  if (a.status !== 200) throw unexpected(a, "its list of subjects");
  if (!Array.isArray(a.body) || a.body.some((s) => typeof s !== "string")) {
    throw new RemoteRefusal(
      "That address answered, but not as a schema registry: GET /subjects did not return a list of names.",
    );
  }
  return {
    subjects: (a.body as string[]).slice().sort((x, y) => x.localeCompare(y)),
    compatibility: await globalCompatibility(call),
  };
}

/** Run `work` over `items`, `width` at a time, keeping the order. */
async function pool<T, R>(items: T[], width: number, work: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

function formatOf(raw: unknown): SchemaFormat {
  const t = typeof raw === "string" && raw ? raw.toUpperCase() : "AVRO";
  return (SCHEMA_FORMATS as readonly string[]).includes(t) ? (t as SchemaFormat) : "AVRO";
}

export type RemoteSubject = {
  subject: string;
  format: SchemaFormat | null;
  latest_version: number | null;
  latest_id: number | null;
  versions: number | null;
  compatibility: string | null;
};

const listCache = new Map<
  string,
  { at: number; value: { subjects: RemoteSubject[]; compatibility: string | null } }
>();
const LIST_TTL_MS = 60_000;

/**
 * A connected registry's subjects for its page: every name, and for the first
 * SUBJECTS_DETAILED their format, newest version and id, how many versions,
 * and compatibility. Kept a minute per registry, so opening the page twice
 * does not ask the registry twice; `fresh` asks again.
 */
export async function remoteSubjects(
  registryId: string,
  call: RemoteCall,
  fresh = false,
): Promise<{ subjects: RemoteSubject[]; compatibility: string | null }> {
  const hit = listCache.get(registryId);
  if (!fresh && hit && Date.now() - hit.at < LIST_TTL_MS) return hit.value;
  const { subjects: names, compatibility } = await probeRemote(call);
  const detailed = await pool(names.slice(0, SUBJECTS_DETAILED), 8, async (subject) => {
    const [versions, latest, mode] = await Promise.all([
      call(`/subjects/${enc(subject)}/versions`),
      call(`/subjects/${enc(subject)}/versions/latest`),
      subjectCompatibility(call, subject, compatibility),
    ]);
    const l = latest.status === 200 ? (latest.body as Record<string, unknown> | null) : null;
    return {
      subject,
      format: l ? formatOf(l.schemaType) : null,
      latest_version: typeof l?.version === "number" ? l.version : null,
      latest_id: typeof l?.id === "number" ? l.id : null,
      versions:
        versions.status === 200 && Array.isArray(versions.body) ? versions.body.length : null,
      compatibility: mode,
    } satisfies RemoteSubject;
  });
  const rest: RemoteSubject[] = names.slice(SUBJECTS_DETAILED).map((subject) => ({
    subject,
    format: null,
    latest_version: null,
    latest_id: null,
    versions: null,
    compatibility: null,
  }));
  const value = { subjects: [...detailed, ...rest], compatibility };
  listCache.set(registryId, { at: Date.now(), value });
  if (listCache.size > 200) listCache.delete(listCache.keys().next().value as string);
  return value;
}

/** Forget a registry's cached subjects: after a change made from here. */
export function forgetRemoteSubjects(registryId: string): void {
  listCache.delete(registryId);
}

export type RemoteReference = { name: string; subject: string; version: number };

export type RemoteVersion = {
  version: number;
  id: number;
  format: SchemaFormat;
  definition: string;
  references: RemoteReference[];
};

function referencesOf(raw: unknown): RemoteReference[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => r as { name?: unknown; subject?: unknown; version?: unknown })
    .filter(
      (r) =>
        typeof r.name === "string" &&
        typeof r.subject === "string" &&
        typeof r.version === "number",
    )
    .map((r) => ({
      name: r.name as string,
      subject: r.subject as string,
      version: r.version as number,
    }));
}

function versionOf(body: unknown): RemoteVersion | null {
  const b = body as Record<string, unknown> | null;
  if (
    !b ||
    typeof b.schema !== "string" ||
    typeof b.version !== "number" ||
    typeof b.id !== "number"
  )
    return null;
  return {
    version: b.version,
    id: b.id,
    format: formatOf(b.schemaType),
    definition: b.schema,
    references: referencesOf(b.references),
  };
}

/** One version of a subject (a number, or "latest"); null when there is none. */
export async function remoteVersion(
  call: RemoteCall,
  subject: string,
  version: number | "latest",
): Promise<RemoteVersion | null> {
  const a = await call(`/subjects/${enc(subject)}/versions/${version}`);
  if (a.status === 404) return null;
  if (a.status !== 200) throw unexpected(a, `${subject} version ${version}`);
  return versionOf(a.body);
}

/**
 * A subject's newest VERSIONS_READ versions, oldest first, its compatibility
 * and how many versions it has; null when the registry has no such subject.
 */
export async function remoteSubject(
  call: RemoteCall,
  subject: string,
): Promise<{ versions: RemoteVersion[]; total: number; compatibility: string | null } | null> {
  const list = await call(`/subjects/${enc(subject)}/versions`);
  if (list.status === 404) return null;
  if (list.status !== 200 || !Array.isArray(list.body))
    throw unexpected(list, `${subject}'s versions`);
  const numbers = (list.body as unknown[])
    .filter((v): v is number => typeof v === "number")
    .sort((a, b) => a - b);
  const read = await pool(numbers.slice(-VERSIONS_READ), 6, (v) => remoteVersion(call, subject, v));
  return {
    versions: read.filter((v): v is RemoteVersion => v !== null),
    total: numbers.length,
    compatibility: await subjectCompatibility(call, subject),
  };
}

/**
 * The definitions a definition's references name, read from the registry,
 * for reading its fields here. Throws SchemaDefinitionError when one is gone.
 */
export async function resolveRemoteReferences(
  call: RemoteCall,
  refs: RemoteReference[],
  depth = 0,
  trail: string[] = [],
): Promise<ResolvedReference[]> {
  if (depth > 16) throw new SchemaDefinitionError("references nest more than 16 deep");
  const out: ResolvedReference[] = [];
  for (const r of refs) {
    const v = await remoteVersion(call, r.subject, r.version === -1 ? "latest" : r.version);
    if (!v) {
      throw new SchemaDefinitionError(
        `the reference "${r.name}" names ${r.subject} version ${r.version === -1 ? "latest" : r.version}, which the registry does not have`,
      );
    }
    const key = `${r.subject}@${v.version}`;
    if (trail.includes(key))
      throw new SchemaDefinitionError(`the references go round in a circle at ${r.subject}`);
    out.push({
      name: r.name,
      subject: r.subject,
      version: v.version,
      format: v.format,
      definition: v.definition,
      references: await resolveRemoteReferences(call, v.references, depth + 1, [...trail, key]),
    });
  }
  return out;
}

/** A version's top-level fields, read here; null when it cannot be read. */
export async function remoteFields(
  call: RemoteCall,
  v: { format: SchemaFormat; definition: string; references: RemoteReference[] },
): Promise<Record<string, string> | null> {
  try {
    const refs = await resolveRemoteReferences(call, v.references);
    return topFields(parseSchema(v.format, v.definition, refs));
  } catch {
    return null;
  }
}

const registerBody = (format: SchemaFormat, definition: string, refs: RemoteReference[]) => ({
  schema: definition,
  ...(format !== "AVRO" ? { schemaType: format } : {}),
  ...(refs.length ? { references: refs } : {}),
});

export type RemoteVerdict =
  | { kind: "existing"; version: number; id: number }
  | { kind: "compatible"; messages: string[]; against: "all" | "latest" | "none" }
  | { kind: "incompatible"; messages: string[]; against: "all" | "latest" }
  | { kind: "invalid"; message: string };

/**
 * The registry's own verdict on a candidate version, nothing kept: is it
 * already a version, and if not, would the subject's mode take it. Asks for
 * the check against the versions the mode names; a registry that only checks
 * against one version is asked against the newest.
 */
export async function remoteCheck(
  call: RemoteCall,
  subject: string,
  format: SchemaFormat,
  definition: string,
  refs: RemoteReference[],
): Promise<RemoteVerdict> {
  const body = registerBody(format, definition, refs);
  const found = await call(`/subjects/${enc(subject)}`, { method: "POST", body });
  if (found.status === 200) {
    const v = versionOf(found.body);
    if (v) return { kind: "existing", version: v.version, id: v.id };
  }
  if (found.status === 422) return { kind: "invalid", message: remoteMessage(found) };
  const code = (found.body as { error_code?: unknown } | null)?.error_code;
  if (found.status === 404 && code === 40401) {
    // No such subject yet: its first version has nothing to be checked against.
    return { kind: "compatible", messages: [], against: "none" };
  }
  if (found.status === 401 || found.status === 403) throw unexpected(found, "the lookup");

  let against: "all" | "latest" = "all";
  let verdict = await call(`/compatibility/subjects/${enc(subject)}/versions?verbose=true`, {
    method: "POST",
    body,
  });
  if (verdict.status === 404 || verdict.status === 405) {
    against = "latest";
    verdict = await call(`/compatibility/subjects/${enc(subject)}/versions/latest?verbose=true`, {
      method: "POST",
      body,
    });
  }
  if (verdict.status === 422) return { kind: "invalid", message: remoteMessage(verdict) };
  const b = verdict.body as { is_compatible?: unknown; messages?: unknown } | null;
  if (verdict.status !== 200 || typeof b?.is_compatible !== "boolean")
    throw unexpected(verdict, "the compatibility check");
  const messages = (Array.isArray(b.messages) ? b.messages : []).map(String).slice(0, 20);
  return b.is_compatible
    ? { kind: "compatible", messages, against }
    : { kind: "incompatible", messages, against };
}

export type RemoteRegistered =
  | { kind: "created" | "existing"; version: number; id: number }
  | { kind: "incompatible"; messages: string[] }
  | { kind: "invalid"; message: string }
  | { kind: "refused"; message: string };

/** Register a version in the registry, which checks it under the subject's mode. */
export async function remoteRegister(
  call: RemoteCall,
  subject: string,
  format: SchemaFormat,
  definition: string,
  refs: RemoteReference[],
): Promise<RemoteRegistered> {
  const body = registerBody(format, definition, refs);
  const before = await call(`/subjects/${enc(subject)}`, { method: "POST", body });
  const had = before.status === 200 ? versionOf(before.body) : null;
  if (had) return { kind: "existing", version: had.version, id: had.id };
  const a = await call(`/subjects/${enc(subject)}/versions`, { method: "POST", body });
  if (a.status === 409) return { kind: "incompatible", messages: [remoteMessage(a)] };
  if (a.status === 422) return { kind: "invalid", message: remoteMessage(a) };
  if (a.status === 401 || a.status === 403)
    return { kind: "refused", message: `The registry refused it: ${remoteMessage(a)}` };
  if (a.status !== 200) throw unexpected(a, "registering the version");
  const after = await call(`/subjects/${enc(subject)}`, { method: "POST", body });
  const v = after.status === 200 ? versionOf(after.body) : null;
  const id = (a.body as { id?: unknown } | null)?.id;
  return {
    kind: "created",
    version: v?.version ?? 0,
    id: v?.id ?? (typeof id === "number" ? id : 0),
  };
}

/** Set a subject's compatibility in the registry. */
export async function remoteSetCompatibility(
  call: RemoteCall,
  subject: string,
  compatibility: string,
): Promise<void> {
  const a = await call(`/config/${enc(subject)}`, {
    method: "PUT",
    body: { compatibility },
  });
  if (a.status !== 200) throw unexpected(a, "the compatibility change");
}

// ── Reading through the app's address ───────────────────────────────────────

/** A schema's definition by id never changes: kept, so a run decoding many messages asks once. */
const idCache = new Map<string, { type: string; text: string }>();
const ID_CACHE_MAX = 2000;

function protocolError(status: number, code: number, message: string): Response {
  return new Response(JSON.stringify({ error_code: code, message }), {
    status,
    headers: { "Content-Type": CONTENT_TYPE, "Cache-Control": "no-store" },
  });
}

/**
 * Answer one request to the app's address for a connected registry by asking
 * the registry, as its owner. `parts` are the decoded path segments under the
 * registry's base address.
 */
export async function proxyConnectedRequest(
  request: Request,
  registryId: string,
  ownerId: string,
  parts: string[],
): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = parts.map(enc).join("/");
  const shape = shapeOf(parts);
  if (!connectedPassThrough(method, parts)) {
    return protocolError(
      403,
      40301,
      "This registry is connected: the app reads it and looks schemas up. Register, change and delete through the registry's own address.",
    );
  }
  const query = passedQuery(new URL(request.url).searchParams);
  const suffix = `/${path}${query.size ? `?${query}` : ""}`.replace(/^\/$/, "/");

  const cacheable = method === "GET" && /^schemas\/ids\/\d+(\/schema)?$/.test(shape);
  const key = `${registryId}|${suffix}`;
  if (cacheable) {
    const hit = idCache.get(key);
    if (hit) return new Response(hit.text, { headers: { "Content-Type": hit.type } });
  }

  let raw: string | undefined;
  if (method === "POST") {
    raw = await request.text();
    if (raw.length > MAX_PASSED_BODY) return protocolError(413, 41301, "The body is too large");
  }

  const { data: conn } = await supabaseAdmin
    .from("schema_registry_connections")
    .select("*")
    .eq("registry_id", registryId)
    .maybeSingle();
  if (!conn) return protocolError(502, 50001, "This registry's connection is missing");

  let answer: RemoteAnswer;
  try {
    const call = await openRemote(ownerId, connectionSettings(conn));
    answer = await call(suffix === "/" ? "" : suffix, { method, raw });
  } catch (e) {
    return protocolError(
      502,
      50001,
      e instanceof RemoteRefusal ? e.message : "The connected registry could not be reached",
    );
  }
  if (answer.status === 401 || answer.status === 403) {
    // The caller's own key was good; it is the connection's sign-in the registry refused.
    return protocolError(
      502,
      50001,
      `The connected registry refused this registry's connection (HTTP ${answer.status}); its owner checks its secrets`,
    );
  }
  const type = answer.type || CONTENT_TYPE;
  if (cacheable && answer.status === 200) {
    idCache.set(key, { type, text: answer.text });
    if (idCache.size > ID_CACHE_MAX) idCache.delete(idCache.keys().next().value as string);
  }
  return new Response(answer.text, {
    status: answer.status,
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });
}

/** The stored row as the settings a call needs. */
export function connectionSettings(conn: ConnectionRow): ConnectionSettings {
  return {
    url: conn.url,
    auth: (REGISTRY_AUTHS as readonly string[]).includes(conn.auth)
      ? (conn.auth as RegistryAuth)
      : "none",
    username_secret: conn.username_secret,
    password_secret: conn.password_secret,
    token_secret: conn.token_secret,
  };
}

/** A registry's connection, read as the server. */
export async function connectionOf(registryId: string): Promise<ConnectionRow | null> {
  const { data, error } = await supabaseAdmin
    .from("schema_registry_connections")
    .select("*")
    .eq("registry_id", registryId)
    .maybeSingle();
  if (error) throw new Error(`could not read the registry's connection: ${error.message}`);
  return data;
}

/** Note what the app found the last time it reached the registry, or why it could not. */
export async function noteReached(
  registryId: string,
  found: { subjects: number; compatibility: string | null } | { error: string },
): Promise<void> {
  await supabaseAdmin
    .from("schema_registry_connections")
    .update(
      "error" in found
        ? { checked_at: new Date().toISOString(), check_error: found.error.slice(0, 1000) }
        : {
            checked_at: new Date().toISOString(),
            check_error: null,
            subjects: found.subjects,
            compatibility: found.compatibility,
          },
    )
    .eq("registry_id", registryId);
}
