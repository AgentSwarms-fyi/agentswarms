// "Check the registry" in a Kafka node's editor: can this pipeline reach the
// schema registry, what does the topic's subject hold, and is each version
// compatible with the one before it?
//
// The app asks the registry itself, so the check is held to the same rule a
// run is: the registry's host must be one a run could reach (the sandbox
// egress allow-list, the platform's own hosts, or one that bypasses the
// proxy). Otherwise the editor would answer "works" for a pipeline whose
// every run is refused, and the app would be a way to reach hosts the
// sandbox may not. Metadata and link-local addresses are refused whatever the
// list says (assertPublicUrl, as for an Iceberg catalog).
//
// Compatibility is the registry's own verdict, under the subject's own level:
// each version is tested against the version before it. The field changes
// beside it are this module's reading of the two schemas, for a person to
// scan; they name fields and types, never values.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { egressReaches } from "@/utils/notebookRuntime/egress";
import { platformEgressHosts } from "@/utils/notebookRuntime/egressApply.server";
import { internalAppUrl, noProxyList } from "@/utils/notebookRuntime/service.server";
import { resolveSecretRefs } from "@/utils/secrets.server";
import { assertPublicUrl, safeFetch } from "@/utils/ssrfGuard.server";
import { registryHost } from "@/utils/etl/streaming";
import { describeFieldChanges, schemaFields } from "@/utils/etl/registrySchema";

/** Versions shown, newest last. */
export const REGISTRY_CHECK_VERSIONS = 10;

export type RegistryVersion = {
  version: number;
  id: number;
  type: string;
  fields: Record<string, string> | null;
  /** Field changes from the version before, in words; empty for the first shown. */
  changes: string;
  /** The registry's verdict against the version before; null for the first, or when it would not say. */
  compatible: boolean | null;
  /** What the registry said was incompatible, when it says (verbose answers). */
  messages: string[];
};

export type RegistryCheck =
  | {
      ok: true;
      subject: string;
      compatibility: string | null;
      versions: RegistryVersion[];
      total_versions: number;
    }
  | { ok: false; error: string; subjects?: string[] };

const SR_ACCEPT = "application/vnd.schemaregistry.v1+json, application/json";

/** May a run of this user's pipelines reach the host? The run's own rule. */
async function reachableByRuns(host: string): Promise<boolean> {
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

async function secretValue(userId: string, name: string | undefined): Promise<string> {
  if (!name) return "";
  const value = await resolveSecretRefs(userId, `{{secret:${name}}}`);
  if (!value || value === `{{secret:${name}}}`) {
    throw new Error(`The secret "${name}" is not set for this account (Settings → Secrets).`);
  }
  return value;
}

export async function checkSchemaRegistry(
  userId: string,
  input: {
    url: string;
    topic: string;
    subject?: string;
    username_secret?: string;
    password_secret?: string;
  },
): Promise<RegistryCheck> {
  const base = input.url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(base)) {
    return { ok: false, error: "The registry URL starts with http:// or https://." };
  }
  if (/^https?:\/\/[^/]*@/i.test(base)) {
    return {
      ok: false,
      error: "Put the registry's username and password in secrets, not in its URL.",
    };
  }
  const host = registryHost(base);
  if (!(await reachableByRuns(host))) {
    return {
      ok: false,
      error:
        `${host} is not on the sandbox egress allow-list, so this pipeline's runs could not reach it either. ` +
        "An administrator adds it under Admin → Developer runtime → Egress allow-list.",
    };
  }
  const guard = await assertPublicUrl(base, { allowPrivate: true });
  if (!guard.ok) return { ok: false, error: `The registry URL is refused: ${guard.error}` };

  let auth = "";
  try {
    const user = await secretValue(userId, input.username_secret);
    const pass = await secretValue(userId, input.password_secret);
    if (user || pass) auth = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const call = async (
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: unknown }> => {
    const res = await safeFetch(base + path, {
      method: init.method ?? "GET",
      headers: {
        Accept: SR_ACCEPT,
        ...(init.body !== undefined
          ? { "Content-Type": "application/vnd.schemaregistry.v1+json" }
          : {}),
        ...(auth ? { Authorization: auth } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      allowPrivate: true,
      maxBodyBytes: 4 * 1024 * 1024,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
  const enc = encodeURIComponent;

  try {
    const subject = (input.subject?.trim() || `${input.topic.trim()}-value`).slice(0, 255);
    const list = await call(`/subjects/${enc(subject)}/versions`);
    if (list.status === 401 || list.status === 403) {
      return { ok: false, error: `The registry refused the credentials (HTTP ${list.status}).` };
    }
    if (list.status === 404) {
      const all = await call("/subjects");
      const subjects = Array.isArray(all.body) ? (all.body as string[]) : [];
      const topic = input.topic.trim().toLowerCase();
      const near = subjects.filter((s) => topic && s.toLowerCase().includes(topic)).slice(0, 10);
      return {
        ok: false,
        error: `The registry has no subject named ${subject}. A producer using the topic name strategy registers the topic's value schema under that name.`,
        subjects: near.length ? near : subjects.slice(0, 10),
      };
    }
    if (list.status !== 200 || !Array.isArray(list.body)) {
      return {
        ok: false,
        error: `The registry answered HTTP ${list.status} for the subject's versions.`,
      };
    }
    const all = (list.body as unknown[]).filter((v): v is number => typeof v === "number");
    const shown = all.slice(-REGISTRY_CHECK_VERSIONS);

    let compatibility: string | null = null;
    const cfg = await call(`/config/${enc(subject)}?defaultToGlobal=true`);
    if (cfg.status === 200) {
      compatibility =
        ((cfg.body as { compatibilityLevel?: string })?.compatibilityLevel ?? null) || null;
    }
    if (!compatibility) {
      const global = await call("/config");
      compatibility =
        ((global.body as { compatibilityLevel?: string } | null)?.compatibilityLevel ?? null) ||
        null;
    }

    type Raw = { id: number; schema: string; schemaType?: string; references?: unknown[] };
    const raws: { version: number; raw: Raw }[] = [];
    for (const v of shown) {
      const r = await call(`/subjects/${enc(subject)}/versions/${v}`);
      if (r.status === 200 && r.body && typeof r.body === "object") {
        raws.push({ version: v, raw: r.body as Raw });
      }
    }
    const versions: RegistryVersion[] = [];
    for (let i = 0; i < raws.length; i++) {
      const { version, raw } = raws[i];
      const type = (raw.schemaType ?? "AVRO").toUpperCase();
      const fields = schemaFields(type, raw.schema);
      let compatible: boolean | null = null;
      let messages: string[] = [];
      let changes = "";
      if (i > 0) {
        const prev = raws[i - 1];
        const prevFields = schemaFields(
          (prev.raw.schemaType ?? "AVRO").toUpperCase(),
          prev.raw.schema,
        );
        changes = fields && prevFields ? describeFieldChanges(prevFields, fields) : "";
        const verdict = await call(
          `/compatibility/subjects/${enc(subject)}/versions/${prev.version}?verbose=true`,
          {
            method: "POST",
            body: {
              schema: raw.schema,
              ...(type !== "AVRO" ? { schemaType: type } : {}),
              ...(raw.references?.length ? { references: raw.references } : {}),
            },
          },
        );
        const b = verdict.body as { is_compatible?: boolean; messages?: unknown[] } | null;
        if (verdict.status === 200 && typeof b?.is_compatible === "boolean") {
          compatible = b.is_compatible;
          messages = (b.messages ?? []).map(String).slice(0, 5);
        }
      }
      versions.push({ version, id: raw.id, type, fields, changes, compatible, messages });
    }
    return { ok: true, subject, compatibility, versions, total_versions: all.length };
  } catch (e) {
    const err = e as Error;
    const why =
      err.name === "TimeoutError" || err.name === "AbortError"
        ? "it did not answer within 15 seconds"
        : err.message;
    return { ok: false, error: `The registry could not be reached: ${why}.` };
  }
}
