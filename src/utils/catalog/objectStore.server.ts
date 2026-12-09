// S3-compatible object storage client for the Data Catalog crawler.
// Implements AWS Signature V4 with Node's crypto — no SDK dependency —
// so one code path covers AWS S3, Cloudflare R2, MinIO, DigitalOcean
// Spaces, Backblaze B2 and any other S3-compatible endpoint.
// Only the two read operations the crawler needs: ListObjectsV2 and
// ranged GetObject (for schema sampling).
import {
  azureListObjects,
  azureOrigin,
  azureSampleObject,
  azureTestObjectStore,
} from "./azureBlob.server";
import { safeFetch } from "@/utils/ssrfGuard.server";
import { assertPrivatePath } from "@/utils/providers/connectivityPath.server";
import { isCloudStorageHost } from "./storageNetwork";
import { cloudRegion } from "@/utils/providers/cloudRegion";
import { createHash, createHmac } from "node:crypto";
import zlib from "node:zlib";

import Papa from "papaparse";

import { CATALOG_MAX_BODY_BYTES, readBytesPrefix } from "@/utils/http/bodyCap";

export type ObjectStoreConfig = {
  /** Display label only — the wire protocol is identical for all of them. */
  /**
   * "azure" is the one provider here that does NOT speak S3: Blob Storage /
   * ADLS Gen2 has its own REST surface and signature scheme, served by
   * azureBlob.server.ts. The three operations below dispatch on it so nothing
   * downstream learns a new shape -- for Azure, `bucket` is the container,
   * `access_key_id` the storage account, `secret_access_key` an account key
   * or a SAS token.
   */
  provider: "aws" | "gcs" | "r2" | "minio" | "spaces" | "b2" | "custom" | "azure";
  /** Custom endpoint origin (https://…). Empty = AWS (derived from region). */
  endpoint?: string;
  region: string;
  bucket: string;
  /** Optional key prefix to scope the crawl (e.g. "raw/sales/"). */
  prefix?: string;
  /** Path-style addressing (endpoint/bucket/key). Default: on for custom endpoints. */
  path_style?: boolean;
  access_key_id: string;
  secret_access_key: string;
  /**
   * Require a private network path (R422): every request is refused, before it
   * is made, unless the store's host resolves only to private addresses from
   * this server. Off by default; a private endpoint or private DNS name is
   * the deployment's choice, not an assumption.
   */
  require_private?: boolean;
};

export type StoredObject = { key: string; size: number; last_modified: string };

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** AWS-style URI encoding: like encodeURIComponent but also !'()* and keeps /. */
function awsUriEncode(path: string, encodeSlash: boolean): string {
  const enc = (s: string) =>
    encodeURIComponent(s).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return encodeSlash ? enc(path) : path.split("/").map(enc).join("/");
}

/**
 * Bucket, container, account and region names become part of a HOSTNAME —
 * `${bucket}.s3.${region}.amazonaws.com`, `${account}.blob.core.windows.net` —
 * here and inside DuckDB. Outside their naming alphabets they rewrite that
 * host: a region of `x.attacker.test#` makes it a name the user chose, which
 * can resolve to the cloud metadata address (R387). With an endpoint the host
 * comes from that URL instead, which the endpoint checks cover.
 */
export function assertStorageNames(
  cfg: Pick<ObjectStoreConfig, "provider" | "endpoint" | "region" | "bucket" | "access_key_id">,
): void {
  if (cfg.bucket && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(cfg.bucket)) {
    throw new Error(`"${cfg.bucket}" is not a valid bucket or container name`);
  }
  if (cfg.endpoint) return;
  if (cfg.provider === "azure") {
    if (!/^[a-z0-9]{3,24}$/.test(cfg.access_key_id ?? "")) {
      throw new Error(`"${cfg.access_key_id}" is not a valid storage account name`);
    }
  } else {
    cloudRegion(cfg.region || "us-east-1", "Region");
  }
}

/**
 * Every host a request for this config goes to: where its credentials are
 * sent, which is what a shared secret's allowed hosts are checked against
 * (R419). The derivation the requests themselves use, so the two cannot
 * disagree.
 */
export function objectStoreHosts(cfg: ObjectStoreConfig): string[] {
  if (cfg.provider === "azure") return [new URL(azureOrigin(cfg)).hostname];
  return [new URL(resolveTarget(cfg).origin).hostname];
}

/**
 * Refuse, before any request, a store set to require a private network path
 * whose host would be reached at a public address, or not resolved at all
 * (R422). Object-store requests go direct, not through the proxy, so the
 * proxy is not a way round it. Every reader calls this: the signed S3 and
 * Azure requests, the DuckDB reads, the lake mounts and an ETL run's start.
 */
export async function assertStoragePath(
  cfg: ObjectStoreConfig,
  onRefuse?: (detail: string) => void,
): Promise<void> {
  if (!cfg.require_private) return;
  for (const host of objectStoreHosts(cfg)) {
    await assertPrivatePath(`https://${host}`, `The object store "${cfg.bucket}"`, onRefuse, {
      direct: true,
      // Object-store requests never use the proxy, so it is not offered.
      advice:
        "Check the private endpoint's DNS zone, or enter the store's private endpoint as its " +
        "Endpoint URL.",
    });
  }
}

/**
 * The fields of a config that are credentials, the only ones a shared secret
 * may fill. For Azure `access_key_id` is the storage account, which becomes
 * the host, so like the endpoint and region it takes only a secret you own.
 */
export function objectStoreCredentialFields(cfg: Pick<ObjectStoreConfig, "provider">): string[] {
  return cfg.provider === "azure" ? ["secret_access_key"] : ["access_key_id", "secret_access_key"];
}

function resolveTarget(cfg: ObjectStoreConfig): { origin: string; host: string; basePath: string } {
  assertStorageNames(cfg);
  const pathStyle = cfg.path_style ?? Boolean(cfg.endpoint);
  if (cfg.endpoint) {
    const url = new URL(cfg.endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Endpoint must be an http(s) URL");
    }
    if (pathStyle) {
      return { origin: url.origin, host: url.host, basePath: `/${cfg.bucket}` };
    }
    return {
      origin: `${url.protocol}//${cfg.bucket}.${url.host}`,
      host: `${cfg.bucket}.${url.host}`,
      basePath: "",
    };
  }
  const regionHost = `s3.${cfg.region}.amazonaws.com`;
  if (pathStyle) {
    return { origin: `https://${regionHost}`, host: regionHost, basePath: `/${cfg.bucket}` };
  }
  return {
    origin: `https://${cfg.bucket}.${regionHost}`,
    host: `${cfg.bucket}.${regionHost}`,
    basePath: "",
  };
}

/**
 * Pure SigV4 signing core (exported so it can be validated against the
 * official AWS test vectors). `headers` must already contain host,
 * x-amz-date and x-amz-content-sha256 (lowercase keys).
 */
export function signS3Request(args: {
  method: string;
  canonicalUri: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The signing service. "s3" unless this is an STS call (sts.server). */
  service?: string;
}): { authorization: string; canonicalQuery: string } {
  const service = args.service ?? "s3";
  const amzDate = args.headers["x-amz-date"];
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${args.region}/${service}/aws4_request`;

  const canonicalQuery = Object.keys(args.query)
    .sort()
    .map((k) => `${awsUriEncode(k, true)}=${awsUriEncode(args.query[k], true)}`)
    .join("&");

  const signedHeaderNames = Object.keys(args.headers).sort();
  const canonicalHeaders = signedHeaderNames
    .map((k) => `${k}:${args.headers[k].trim()}\n`)
    .join("");
  const signedHeaders = signedHeaderNames.join(";");

  const canonicalRequest = [
    args.method,
    args.canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    args.headers["x-amz-content-sha256"],
  ].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${args.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, args.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign).toString("hex");

  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${args.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    canonicalQuery,
  };
}

/** Signed S3 GET. `keyPath` is the object key ("" for bucket-level ops). */
async function s3Get(
  cfg: ObjectStoreConfig,
  keyPath: string,
  query: Record<string, string>,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  await assertStoragePath(cfg);
  const { origin, host, basePath } = resolveTarget(cfg);
  const canonicalUri = awsUriEncode(`${basePath}/${keyPath}`.replace(/\/{2,}/g, "/"), false) || "/";
  const amzDate = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

  const headers: Record<string, string> = {
    host,
    "x-amz-content-sha256": EMPTY_SHA256,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v])),
  };
  const { authorization, canonicalQuery } = signS3Request({
    method: "GET",
    canonicalUri,
    query,
    headers,
    region: cfg.region || "us-east-1",
    accessKeyId: cfg.access_key_id,
    secretAccessKey: cfg.secret_access_key,
  });

  const url = `${origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  const { host: _h, ...sendHeaders } = headers; // fetch sets Host itself
  // Guarded like every other read of a user's endpoint: the name is resolved
  // and every redirect hop re-checked, under the same private-network policy
  // as the DuckDB reads (assertEndpointAllowed).
  return safeFetch(url, {
    method: "GET",
    headers: { ...sendHeaders, Authorization: authorization },
    signal: AbortSignal.timeout(30_000),
    // A cloud's own storage name resolving privately is PrivateLink or a
    // private DNS zone, allowed even under BLOCK_PRIVATE_NETWORK_FETCH (R422).
    allowPrivateHost: isCloudStorageHost,
    // R674: listings and errors are read whole; a sample reads only its bytes.
    maxBodyBytes: CATALOG_MAX_BODY_BYTES,
  });
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function xmlTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? xmlUnescape(m[1]) : null;
}

async function readError(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  const code = xmlTag(body, "Code");
  const msg = xmlTag(body, "Message");
  return code || msg ? `${code ?? ""}${code && msg ? ": " : ""}${msg ?? ""}` : `HTTP ${res.status}`;
}

/** List objects under the configured prefix (paginated, capped). */
export async function listObjects(cfg: ObjectStoreConfig, cap = 2000): Promise<StoredObject[]> {
  return (await listObjectsCapped(cfg, cap)).objects;
}

/**
 * Up to `cap` objects, and whether there were more.
 *
 * The flag is the point. A listing that stops looks exactly like a smaller
 * bucket, and a crawl removes what it did not see, so a capped listing used to
 * delete everything past the cap, curation included.
 */
export async function listObjectsCapped(
  cfg: ObjectStoreConfig,
  cap = 2000,
): Promise<{ objects: StoredObject[]; capped: boolean }> {
  if (cfg.provider === "azure") {
    // One past the cap: an extra object is the only way to tell "exactly cap"
    // from "more than cap" without changing what the Azure lister returns.
    const listed = await azureListObjects(cfg, cap + 1);
    return { objects: listed.slice(0, cap), capped: listed.length > cap };
  }
  const out: StoredObject[] = [];
  let token: string | undefined;
  while (out.length < cap) {
    const query: Record<string, string> = {
      "list-type": "2",
      "max-keys": String(Math.min(1000, cap - out.length)),
    };
    if (cfg.prefix) query.prefix = cfg.prefix;
    if (token) query["continuation-token"] = token;
    const res = await s3Get(cfg, "", query);
    if (!res.ok) throw new Error(`Bucket listing failed — ${await readError(res)}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = xmlTag(m[1], "Key");
      if (!key || key.endsWith("/")) continue; // folder markers
      out.push({
        key,
        size: Number(xmlTag(m[1], "Size") ?? 0),
        last_modified: xmlTag(m[1], "LastModified") ?? "",
      });
    }
    if (xmlTag(xml, "IsTruncated") !== "true") return { objects: out, capped: false };
    token = xmlTag(xml, "NextContinuationToken") ?? undefined;
    if (!token) return { objects: out, capped: false };
  }
  // Left the loop at the cap with the bucket still saying there is more.
  return { objects: out, capped: true };
}

/** Cheap connectivity + credential check: list a single key. */
export async function testObjectStore(cfg: ObjectStoreConfig): Promise<void> {
  if (cfg.provider === "azure") return azureTestObjectStore(cfg);
  const query: Record<string, string> = { "list-type": "2", "max-keys": "1" };
  if (cfg.prefix) query.prefix = cfg.prefix;
  const res = await s3Get(cfg, "", query);
  if (!res.ok) throw new Error(await readError(res));
}

/** Fetch the first `bytes` of an object for schema sampling. */
export async function sampleObject(
  cfg: ObjectStoreConfig,
  key: string,
  bytes = 128 * 1024,
): Promise<Buffer> {
  if (cfg.provider === "azure") return azureSampleObject(cfg, key, bytes);
  const res = await s3Get(cfg, key, {}, { range: `bytes=0-${bytes - 1}` });
  // 206 = partial content; 200 = whole object smaller than the range.
  if (!res.ok && res.status !== 206) {
    throw new Error(`Sampling "${key}" failed — ${await readError(res)}`);
  }
  // R674: a server may ignore the Range and send the whole object; take the
  // bytes asked for and let the rest go.
  return readBytesPrefix(res, bytes);
}

// ── Schema inference from sampled bytes ──────────────────────────────────

export type InferredColumn = {
  name: string;
  type: string;
  sample?: string;
  /** Sample-based profile stats (percentage 0–100 / counts within the sample). */
  null_pct?: number;
  distinct_count?: number;
  min?: number;
  max?: number;
  /**
   * The values the sample held, for the personal-data check (R555). Read once
   * by the crawl and never stored: the catalog keeps the finding, not them.
   */
  values?: unknown[];
};

export function fileFormat(key: string): string | null {
  let base = key.toLowerCase();
  // Stream-compressed files keep their inner format ("orders.jsonl.gz" IS
  // ndjson — dlt and most writers gzip text formats by default). Archives
  // (.zip) and zstd stay opaque: we cannot sample inside them.
  if (base.endsWith(".zip") || base.endsWith(".zst")) return "compressed";
  const gzipped = base.endsWith(".gz");
  if (gzipped) base = base.slice(0, -3);
  const ext = base.split(".").pop() ?? "";
  if (gzipped && !["csv", "tsv", "txt", "json", "jsonl", "ndjson"].includes(ext))
    return "compressed";
  if (["csv", "tsv", "txt"].includes(ext)) return "csv";
  if (ext === "json") return "json";
  if (["jsonl", "ndjson"].includes(ext)) return "ndjson";
  if (ext === "parquet") return "parquet";
  if (["orc", "avro"].includes(ext)) return ext;
  return null;
}

/**
 * The extension a key actually CARRIES, `.gz` tail included.
 *
 * `fileFormat` answers what a file IS — "orders.jsonl.gz" is ndjson. This
 * answers what it is CALLED, which is what a glob has to match. The two part
 * company for compressed text, and dlt gzips text output by default, so a
 * dataset globbed as `*.ndjson` matched none of the `*.jsonl.gz` files in its
 * own folder and every read of it failed with "No files found that match".
 *
 * Returns "" for a key with no extension at all.
 */
export function objectExt(key: string): string {
  const base = (key.split("/").pop() ?? key).toLowerCase();
  const parts = base.split(".");
  if (parts.length < 2) return "";
  const last = parts[parts.length - 1];
  if (last === "gz" && parts.length > 2) return `${parts[parts.length - 2]}.gz`;
  return last;
}

function valueType(v: unknown): string {
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (v instanceof Date) return "date";
  if (typeof v === "string") {
    if (/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(v)) return "date";
    if (v.trim() !== "" && !Number.isNaN(Number(v))) return "number";
  }
  return "string";
}

/**
 * Per-column sample profile: null %, distinct count and numeric min/max
 * computed over the given records. Shared by the bucket schema inference
 * and the warehouse preview-based profiler.
 */
export function computeColumnStats(
  records: Record<string, unknown>[],
  name: string,
): Pick<InferredColumn, "type" | "sample" | "null_pct" | "distinct_count" | "min" | "max"> {
  const raw = records.map((r) => r[name]);
  const values = raw.filter((v) => v !== null && v !== undefined && v !== "");
  const types = new Set(values.slice(0, 100).map(valueType));
  const type = types.size === 1 ? [...types][0] : "string";
  const first = values[0];
  const distinct = new Set(
    values.map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))),
  );
  const out: ReturnType<typeof computeColumnStats> = {
    type,
    sample:
      first === undefined
        ? undefined
        : String(typeof first === "object" ? JSON.stringify(first) : first).slice(0, 80),
    null_pct:
      records.length > 0
        ? Math.round(((records.length - values.length) / records.length) * 100)
        : undefined,
    distinct_count: distinct.size,
  };
  if (type === "number") {
    const nums = values.map(Number).filter(Number.isFinite);
    if (nums.length > 0) {
      out.min = Math.min(...nums);
      out.max = Math.max(...nums);
    }
  }
  return out;
}

function columnsFromRecords(records: Record<string, unknown>[]): InferredColumn[] {
  const names: string[] = [];
  for (const r of records) {
    for (const k of Object.keys(r)) if (!names.includes(k)) names.push(k);
  }
  return names.slice(0, 200).map((name) => ({
    name,
    ...computeColumnStats(records, name),
    values: records.map((r) => r[name]),
  }));
}

/**
 * Infer tabular columns from a truncated head-of-file sample.
 * Returns [] when the format is binary or the sample is unparsable —
 * the asset is still cataloged, just without column metadata.
 */
export function inferColumns(format: string | null, buf: Buffer, key?: string): InferredColumn[] {
  if (!format || ["parquet", "orc", "avro", "compressed"].includes(format)) return [];
  if (key?.toLowerCase().endsWith(".gz")) {
    // A ranged GET returns a truncated gzip stream; Z_SYNC_FLUSH hands back
    // whatever decompressed cleanly instead of throwing at the missing tail.
    try {
      buf = zlib.gunzipSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    } catch {
      return [];
    }
  }
  let text = buf.toString("utf8");
  try {
    if (format === "csv") {
      // Drop the (likely) truncated last line before parsing.
      const cut = text.lastIndexOf("\n");
      if (cut > 0) text = text.slice(0, cut);
      const parsed = Papa.parse<Record<string, unknown>>(text, {
        header: true,
        dynamicTyping: true,
        skipEmptyLines: true,
        preview: 200,
      });
      return columnsFromRecords(parsed.data ?? []);
    }
    if (format === "ndjson") {
      const rows: Record<string, unknown>[] = [];
      for (const line of text.split("\n").slice(0, 100)) {
        const t = line.trim();
        if (!t) continue;
        try {
          const obj = JSON.parse(t);
          if (obj && typeof obj === "object" && !Array.isArray(obj)) rows.push(obj);
        } catch {
          break; // truncated tail
        }
      }
      return columnsFromRecords(rows);
    }
    if (format === "json") {
      try {
        const parsed = JSON.parse(text);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        return columnsFromRecords(rows.filter((r) => r && typeof r === "object").slice(0, 100));
      } catch {
        // Truncated sample: extract the first complete object literal.
        const start = text.indexOf("{");
        if (start === -1) return [];
        let depth = 0;
        let inStr = false;
        for (let i = start; i < text.length; i++) {
          const c = text[i];
          if (inStr) {
            if (c === "\\") i++;
            else if (c === '"') inStr = false;
          } else if (c === '"') inStr = true;
          else if (c === "{") depth++;
          else if (c === "}") {
            depth--;
            if (depth === 0) {
              return columnsFromRecords([JSON.parse(text.slice(start, i + 1))]);
            }
          }
        }
        return [];
      }
    }
  } catch {
    return [];
  }
  return [];
}
