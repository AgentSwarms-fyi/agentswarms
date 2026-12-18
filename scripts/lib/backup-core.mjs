// The pure half of backup/restore: what is stateful, how to reach it, and a
// dependency-free S3 client. No side effects here, so every judgement the
// scripts make can be tested without a bucket or a database.
//
// WHY THIS EXISTS. The deployment docs said Postgres was "the single stateful
// component" and that "Supabase holds all durable state". Both were true of
// the hosted product and false of a self-hosted install, which has FOUR things
// that cannot be regenerated:
//
//   1. the Supabase database      -- users, agents, knowledge, audit trail
//   2. the lakehouse CATALOG      -- a separate Postgres (DuckLake metadata:
//                                    which Parquet files make up which table,
//                                    every snapshot)
//   3. the lakehouse DATA         -- zstd Parquet in your S3-compatible bucket
//   4. the secrets in .env        -- without PROVIDER_CREDS_SECRET a restored
//                                    database cannot decrypt a single stored
//                                    credential; without PROVENANCE_SIGNING_SECRET
//                                    no passport ever issued can be verified
//
// A backup that captures (1) and forgets (2) restores a lakehouse whose tables
// are all present and all unreadable: the catalog knows the files, the files
// are gone, or the files are there and nothing knows they exist.
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

/** Parse a .env file into a map without executing anything. */
export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

export function loadEnv(path = ".env") {
  try {
    return parseEnvFile(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Env keys whose loss makes a restored database useless or unverifiable.
 * Names only -- a backup manifest must never contain the values.
 */
export const UNRECOVERABLE_SECRETS = [
  ["PROVIDER_CREDS_SECRET", "decrypts every stored provider key, warehouse password and secret"],
  ["PROVIDER_CREDS_SECRET_OLD", "the previous key, if a rotation is in progress"],
  ["PROVENANCE_SIGNING_SECRET", "verifies every Answer Passport ever downloaded"],
  ["SUPABASE_SERVICE_ROLE_KEY", "the server's own database credential"],
  ["INTERNAL_RUN_SECRET", "authenticates scheduled runs"],
  ["NOTEBOOK_RUNTIME_SECRET", "authenticates the notebook gateway"],
  ["LAKEHOUSE_CATALOG_URL", "how the app reaches the lakehouse catalog (contains its password)"],
  ["LAKEHOUSE_S3_KEY_ID", "reads and writes the lake bucket"],
  ["LAKEHOUSE_S3_SECRET", "reads and writes the lake bucket"],
];

/** Which of the unrecoverable secrets are actually set in this deployment. */
export function secretsManifest(env) {
  return UNRECOVERABLE_SECRETS.map(([name, why]) => ({
    name,
    why,
    set: Boolean(env[name] && env[name].length > 0),
  }));
}

/** `s3://bucket/prefix` -> { bucket, prefix }. Prefix has no leading/trailing slash. */
export function parseS3Url(url) {
  const m = /^s3:\/\/([^/]+)\/?(.*)$/.exec(url ?? "");
  if (!m) return null;
  return { bucket: m[1], prefix: m[2].replace(/^\/+|\/+$/g, "") };
}

/** The lake's S3 config from the app's own LAKEHOUSE_* variables, or null. */
export function lakeS3Config(env) {
  const target = parseS3Url(env.LAKEHOUSE_DATA_URL);
  if (!target || !env.LAKEHOUSE_S3_KEY_ID || !env.LAKEHOUSE_S3_SECRET) return null;
  const endpoint = env.LAKEHOUSE_S3_ENDPOINT || "";
  const useSsl = String(env.LAKEHOUSE_S3_USE_SSL ?? "true").toLowerCase() !== "false";
  return {
    ...target,
    endpoint,
    region: env.LAKEHOUSE_S3_REGION || "us-east-1",
    pathStyle: (env.LAKEHOUSE_S3_URL_STYLE || (endpoint ? "path" : "vhost")) === "path",
    useSsl,
    keyId: env.LAKEHOUSE_S3_KEY_ID,
    secret: env.LAKEHOUSE_S3_SECRET,
  };
}

/** Postgres connection pieces from the catalog URL, for pg_dump/pg_restore. */
export function parsePostgresUrl(url) {
  try {
    const u = new URL(url);
    return {
      host: u.hostname,
      port: u.port || "5432",
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      database: u.pathname.replace(/^\//, ""),
    };
  } catch {
    return null;
  }
}

/** The same URL with a different database -- for restoring beside the live catalog. */
export function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/**
 * How to run pg_dump / psql / pg_restore against the catalog named in
 * LAKEHOUSE_CATALOG_URL. Decided from the URL's HOST, never from what happens
 * to be running: on the first machine this ran on, the compose service
 * `lakehouse-catalog` was an idle, empty twin of the standalone container the
 * app actually used, and "the compose service is up, exec into it" dumped 0
 * tables and exited 0. Order:
 *
 *   1. a Docker container whose name is the host  -> docker exec -i <host>
 *   2. the compose service, if the host is one of its network aliases
 *   3. local client binaries against the URL      -> pg_dump --dbname=<url>
 *
 * `probes` are injected so the choice is testable without Docker.
 */
export function resolveCatalogRunner(host, probes) {
  if (host && probes.containerExists(host)) {
    return {
      kind: "container",
      bin: "docker",
      prefix: ["exec", "-i", host],
      via: `docker exec ${host}`,
    };
  }
  if (host && probes.composeAliases().includes(host)) {
    return {
      kind: "compose",
      bin: "docker",
      prefix: ["compose", "exec", "-T", "lakehouse-catalog"],
      via: "docker compose exec lakehouse-catalog",
    };
  }
  return { kind: "local", bin: null, prefix: [], via: "local pg client" };
}

/**
 * Read a `pg_restore -l` table of contents and refuse anything that is not a
 * DuckLake catalog. A wrong or empty Postgres answering pg_dump is the
 * silent failure mode of catalog backups; the schema alone is ~70 tables and
 * always includes ducklake_snapshot.
 */
export function checkCatalogDump(toc, what) {
  const objects = String(toc ?? "")
    .split("\n")
    .filter((l) => /^\d+;/.test(l)).length;
  if (!String(toc ?? "").includes("ducklake_snapshot")) {
    throw new Error(
      `dump of ${what} has ${objects} objects and no ducklake_snapshot table -- this is not the catalog the app uses`,
    );
  }
  return { objects };
}

// ── Minimal S3 SigV4 client (list / get / put) ──────────────────────────────

const sha256 = (d) => createHash("sha256").update(d).digest("hex");
const hmac = (k, d) => createHmac("sha256", k).update(d).digest();

function awsEncode(s, keepSlash) {
  const enc = (x) =>
    encodeURIComponent(x).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return keepSlash ? s.split("/").map(enc).join("/") : enc(s);
}

export function s3Target(cfg) {
  const scheme = cfg.useSsl ? "https" : "http";
  if (cfg.endpoint) {
    const host = cfg.endpoint.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return cfg.pathStyle
      ? { origin: `${scheme}://${host}`, host, basePath: `/${cfg.bucket}` }
      : {
          origin: `${scheme}://${cfg.bucket}.${host}`,
          host: `${cfg.bucket}.${host}`,
          basePath: "",
        };
  }
  const host = `s3.${cfg.region}.amazonaws.com`;
  return cfg.pathStyle
    ? { origin: `https://${host}`, host, basePath: `/${cfg.bucket}` }
    : { origin: `https://${cfg.bucket}.${host}`, host: `${cfg.bucket}.${host}`, basePath: "" };
}

/** SigV4 pieces for one request. Exported so the canonicalisation is testable. */
export function signS3({ method, cfg, key, query = {}, payloadHash, amzDate, extraHeaders = {} }) {
  const { host, basePath } = s3Target(cfg);
  const canonicalUri = awsEncode(`${basePath}/${key}`.replace(/\/{2,}/g, "/"), true) || "/";
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${awsEncode(k)}=${awsEncode(query[k])}`)
    .join("&");
  const headers = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v])),
  };
  const signed = Object.keys(headers).sort();
  const canonicalHeaders = signed.map((k) => `${k}:${String(headers[k]).trim()}\n`).join("");
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signed.join(";"),
    payloadHash,
  ].join("\n");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${cfg.secret}`, date);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.keyId}/${scope}, SignedHeaders=${signed.join(";")}, Signature=${signature}`;
  return { canonicalUri, canonicalQuery, headers, authorization };
}

function amzNow() {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

async function s3Request(method, cfg, key, query, body, extraHeaders = {}) {
  const payloadHash = body ? sha256(body) : sha256("");
  const amzDate = amzNow();
  const { canonicalUri, canonicalQuery, headers, authorization } = signS3({
    method,
    cfg,
    key,
    query,
    payloadHash,
    amzDate,
    extraHeaders,
  });
  const { origin } = s3Target(cfg);
  const url = `${origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  const { host: _h, ...send } = headers;
  const res = await fetch(url, {
    method,
    headers: { ...send, Authorization: authorization },
    body,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`S3 ${method} ${key || "(list)"} -> ${res.status} ${text.slice(0, 200)}`);
  }
  return res;
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? null;
const unescapeXml = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

/** Every object under the prefix: { key, size }. */
export async function s3List(cfg) {
  const out = [];
  let token;
  for (;;) {
    const query = { "list-type": "2", "max-keys": "1000" };
    if (cfg.prefix) query.prefix = `${cfg.prefix}/`;
    if (token) query["continuation-token"] = token;
    const xml = await (await s3Request("GET", cfg, "", query)).text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = tag(m[1], "Key");
      if (!key || key.endsWith("/")) continue;
      out.push({ key: unescapeXml(key), size: Number(tag(m[1], "Size") ?? 0) });
    }
    if (tag(xml, "IsTruncated") !== "true") break;
    token = tag(xml, "NextContinuationToken");
    if (!token) break;
  }
  return out;
}

export async function s3Get(cfg, key) {
  return Buffer.from(await (await s3Request("GET", cfg, key, {})).arrayBuffer());
}

export async function s3Put(cfg, key, body) {
  await s3Request("PUT", cfg, key, {}, body, { "content-length": String(body.length) });
}

/** Used only by the restore drill to remove its own scratch prefix. */
export async function s3Delete(cfg, key) {
  await s3Request("DELETE", cfg, key, {});
}

// ── File storage (Supabase Storage) ─────────────────────────────────────────
//
// The fifth stateful thing: the documents agents made (chat-docs), the
// uploaded datasets' copies (datasets), avatars and any bucket an operator
// added. They are not in the database dump. Read and written through the
// Storage API with the service key, so it works the same for a self-hosted
// stack and a hosted project. What the app encrypted stays encrypted: the
// bytes are copied as stored, for an install with the same deployment key.
// Every function takes `fetchImpl`, so the tests drive it without a server.

/** { url, key } from SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or null when either is unset. */
export function storageConfig(env) {
  const url = String(env.SUPABASE_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return url && key ? { url, key } : null;
}

const storageHeaders = (cfg, extra = {}) => ({
  Authorization: `Bearer ${cfg.key}`,
  apikey: cfg.key,
  ...extra,
});

/** A bucket id that is safe as one folder name. */
export function safeBucketId(id) {
  return typeof id === "string" && /^[A-Za-z0-9._-]+$/.test(id) && id !== "." && id !== ".."
    ? id
    : null;
}

/**
 * An object path that is safe to write under storage/<bucket>/: relative, "/"
 * separated, with no empty, "." or ".." segment and no backslash. Null for
 * anything else, which the backup refuses rather than writes outside its folder.
 */
export function safeStoragePath(p) {
  if (typeof p !== "string" || !p || p.includes("\\") || p.startsWith("/")) return null;
  const segs = p.split("/");
  if (segs.some((s) => !s || s === "." || s === "..")) return null;
  return p;
}

/** The Storage API address of one object, each path segment encoded. */
export function storageObjectUrl(cfg, bucket, objectPath) {
  const enc = objectPath.split("/").map(encodeURIComponent).join("/");
  return `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${enc}`;
}

/** An error that says which HTTP status the storage service answered. */
function statusError(message, status) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/**
 * Whether a failed storage request is worth trying again: a dropped
 * connection (fetch's own TypeError) or the service answering 429 or 5xx.
 * A refusal (401, 403, 404, 413...) is not: it would fail the same way.
 */
export function isTransientStorageError(e) {
  if (typeof e?.status === "number") return e.status === 429 || e.status >= 500;
  return (
    e?.name === "TypeError" ||
    /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(String(e?.message))
  );
}

/** A fetch error with its causes, which fetch keeps out of its own message ("fetch failed"). */
export function describeStorageError(e) {
  const parts = [String(e?.message ?? e)];
  for (let c = e?.cause; c; c = c.cause) {
    const text = [c.code, c.message].filter(Boolean).join(": ");
    if (text && !parts.includes(text)) parts.push(text);
  }
  return parts.join(" <- ");
}

/**
 * Runs one storage request, again after a short wait when it failed in a way
 * that can pass (FOUND ON DEV, 2026-12-18: one dropped connection among 23
 * downloads failed the whole backup). Gives up after `tries`, saying why.
 */
export async function withStorageRetry(
  run,
  { tries = 3, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= tries || !isTransientStorageError(e)) {
        const out = new Error(
          `${describeStorageError(e)}${attempt > 1 ? ` (after ${attempt} tries)` : ""}`,
        );
        if (typeof e?.status === "number") out.status = e.status;
        throw out;
      }
      await wait(500 * 2 ** (attempt - 1));
    }
  }
}

async function storageCall(cfg, method, pathname, body, fetchImpl) {
  const res = await fetchImpl(`${cfg.url}${pathname}`, {
    method,
    headers: storageHeaders(cfg, body === undefined ? {} : { "Content-Type": "application/json" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok)
    throw statusError(`${method} ${pathname}: ${res.status} ${text.slice(0, 200)}`, res.status);
  return text ? JSON.parse(text) : null;
}

/** Every bucket: { id, public, file_size_limit, allowed_mime_types }. */
export async function storageBuckets(cfg, fetchImpl = fetch) {
  const rows = (await storageCall(cfg, "GET", "/storage/v1/bucket", undefined, fetchImpl)) ?? [];
  return rows.map((b) => ({
    id: b.id ?? b.name,
    public: Boolean(b.public),
    file_size_limit: b.file_size_limit ?? null,
    allowed_mime_types: b.allowed_mime_types ?? null,
  }));
}

export const STORAGE_LIST_PAGE = 1000;

/**
 * Every object in a bucket: { path, size, contentType }. Folders (listed with
 * a null id) are walked, at most `maxDepth` deep, a page at a time.
 */
export async function storageListObjects(cfg, bucket, fetchImpl = fetch, { maxDepth = 8 } = {}) {
  const out = [];
  const walk = async (prefix, depth) => {
    for (let offset = 0; ; offset += STORAGE_LIST_PAGE) {
      const page =
        (await storageCall(
          cfg,
          "POST",
          `/storage/v1/object/list/${encodeURIComponent(bucket)}`,
          {
            prefix,
            limit: STORAGE_LIST_PAGE,
            offset,
            sortBy: { column: "name", order: "asc" },
          },
          fetchImpl,
        )) ?? [];
      for (const o of page) {
        const p = prefix ? `${prefix}/${o.name}` : o.name;
        if (o.id === null || o.id === undefined) {
          if (depth < maxDepth) await walk(p, depth + 1);
          continue;
        }
        out.push({
          path: p,
          size: typeof o.metadata?.size === "number" ? o.metadata.size : null,
          contentType: o.metadata?.mimetype ?? null,
        });
      }
      if (page.length < STORAGE_LIST_PAGE) return;
    }
  };
  await walk("", 0);
  return out;
}

/** One object's bytes, as a Response whose body the caller streams to disk. */
export async function storageDownload(cfg, bucket, objectPath, fetchImpl = fetch) {
  const res = await fetchImpl(storageObjectUrl(cfg, bucket, objectPath), {
    headers: storageHeaders(cfg),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw statusError(
      `GET ${bucket}/${objectPath}: ${res.status} ${text.slice(0, 200)}`,
      res.status,
    );
  }
  return res;
}

/** Creates a bucket as it was; one that already exists is left as it is. */
export async function storageCreateBucket(cfg, bucket, fetchImpl = fetch) {
  try {
    await storageCall(
      cfg,
      "POST",
      "/storage/v1/bucket",
      {
        id: bucket.id,
        name: bucket.id,
        public: Boolean(bucket.public),
        ...(bucket.file_size_limit ? { file_size_limit: bucket.file_size_limit } : {}),
        ...(bucket.allowed_mime_types ? { allowed_mime_types: bucket.allowed_mime_types } : {}),
      },
      fetchImpl,
    );
    return "created";
  } catch (e) {
    if (/\b409\b|already exists|Duplicate/i.test(String(e.message))) return "exists";
    throw e;
  }
}

/** Puts one object back, replacing what is there, with its content type. */
export async function storageUpload(cfg, bucket, objectPath, body, contentType, fetchImpl = fetch) {
  const res = await fetchImpl(storageObjectUrl(cfg, bucket, objectPath), {
    method: "POST",
    headers: storageHeaders(cfg, {
      "Content-Type": contentType || "application/octet-stream",
      "x-upsert": "true",
    }),
    body,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw statusError(
      `PUT ${bucket}/${objectPath}: ${res.status} ${text.slice(0, 200)}`,
      res.status,
    );
  }
}

/**
 * What the drill checks: each object the backup lists is in the backup
 * folder, at the size recorded. Answers the paths that are missing or differ.
 */
export function storageCopyProblems(listing, sizeOf) {
  const problems = [];
  for (const o of listing.objects ?? []) {
    const size = sizeOf(o.bucket, o.path);
    if (size === null) problems.push(`${o.bucket}/${o.path}: missing`);
    else if (o.size !== null && o.size !== undefined && size !== o.size)
      problems.push(`${o.bucket}/${o.path}: ${size} bytes, ${o.size} recorded`);
  }
  return problems;
}
