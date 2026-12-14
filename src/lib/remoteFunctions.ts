// Remote functions on the lakehouse (SQL round 6, 2026-12-14).
//
//   score_lead(company VARCHAR, employees INTEGER) → DOUBLE
//     answered by https://scoring.example.com/lead
//
// A remote function is a scalar function a statement calls by name and an
// HTTPS endpoint answers. The statement's rows are sent in batches as JSON,
// one array of argument values per row, and the endpoint answers one value
// per row, in the same order:
//
//   POST {"function": "score_lead", "rows": [["Acme", 120], ["Initech", 40]]}
//   200  {"results": [0.82, 0.31]}
//
// A row with a NULL argument is answered NULL without being sent, the way
// every scalar function treats NULL. Answers are kept per owner, function and
// arguments for the function's cache hours, so the same row costs one call.
//
// Only hosts an admin lists may be called (Admin → Developer runtime → Data
// platform → Remote function hosts); none listed means the feature is off.
// The header the endpoint checks takes the owner's saved secret by reference,
// resolved on the server toward this host only.
//
// This module is shared by the editor and the server and touches no
// database; remoteFunctions.server.ts registers and answers them.
import { hostAllowed, hostLines, hostOf, parseAllowedHosts } from "@/lib/secretHosts";
import {
  SQL_FUNCTION_MAX_PARAMS,
  SQL_FUNCTION_NAME_RE,
  isSqlFunctionType,
  type SqlFunctionParam,
} from "@/lib/sqlFunctions";

export const REMOTE_FUNCTION_DESCRIPTION_MAX = 500;
export const REMOTE_FUNCTION_URL_MAX = 2000;
export const REMOTE_FUNCTION_BATCH = { min: 1, max: 1000, default: 100 } as const;
export const REMOTE_FUNCTION_TIMEOUT_S = { min: 1, max: 120, default: 15 } as const;
export const REMOTE_FUNCTION_CACHE_HOURS = { min: 0, max: 720, default: 24 } as const;
/** The most an endpoint's answer to one batch may be. */
export const REMOTE_FUNCTION_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
/** Requests in flight at once for one statement. */
export const REMOTE_FUNCTION_CONCURRENCY = 4;

const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
const SECRET_REF_RE = /\{\{\s*secret:[A-Za-z][A-Za-z0-9_]*\s*\}\}/;
/** Headers the request sets itself, or that would change how it travels. */
const RESERVED_HEADERS = new Set([
  "content-type",
  "content-length",
  "accept",
  "host",
  "transfer-encoding",
  "connection",
  "user-agent",
  "cookie",
]);

export type RemoteFunctionDef = {
  name: string;
  params: SqlFunctionParam[];
  /** The type each answer is converted to. */
  returns: string;
  url: string;
  /** The header the endpoint checks, and its value with {{secret:NAME}} in it. */
  headerName: string | null;
  headerValue: string | null;
  batchSize: number;
  timeoutSeconds: number;
  cacheHours: number;
};

/** The admin's list of hosts, as typed (commas, spaces or lines), checked. */
export function parseRemoteHosts(
  text: string | null | undefined,
): { ok: true; hosts: string[] } | { ok: false; error: string } {
  const entries = hostLines((text ?? "").replace(/\s+/g, "\n"));
  return parseAllowedHosts(entries);
}

const inRange = (n: number, r: { min: number; max: number }) =>
  Number.isInteger(n) && n >= r.min && n <= r.max;

/**
 * Why a remote function cannot be saved, or null: its name, parameters,
 * result type, URL (against `hosts`, the admin's list), header and limits.
 * Whether the name is free and the secret resolves is checked on the server.
 */
export function remoteFunctionShapeProblem(
  def: RemoteFunctionDef,
  hosts: readonly string[],
): string | null {
  if (!SQL_FUNCTION_NAME_RE.test(def.name)) {
    return "Name: lower-case letters, digits and underscores, starting with a letter, up to 63 characters.";
  }
  if (def.name.startsWith("ai_")) {
    return "Name: names starting ai_ are kept for the AI functions; choose another.";
  }
  if (def.params.length < 1) {
    return "Parameters: a remote function takes at least one value to send.";
  }
  if (def.params.length > SQL_FUNCTION_MAX_PARAMS) {
    return `A function takes at most ${SQL_FUNCTION_MAX_PARAMS} parameters.`;
  }
  const seen = new Set<string>();
  for (const [i, p] of def.params.entries()) {
    if (!SQL_FUNCTION_NAME_RE.test(p.name)) {
      return `Parameter ${i + 1}: lower-case letters, digits and underscores, starting with a letter.`;
    }
    if (seen.has(p.name)) return `Parameter ${i + 1}: "${p.name}" is used twice.`;
    seen.add(p.name);
    if (!isSqlFunctionType(p.type, false)) {
      return `Parameter ${i + 1}: choose a type from the list, or DECIMAL(precision,scale).`;
    }
  }
  if (!isSqlFunctionType(def.returns, false)) {
    return "Returns: choose the type of each answer from the list, or DECIMAL(precision,scale).";
  }
  const urlWhy = remoteUrlProblem(def.url, hosts);
  if (urlWhy) return urlWhy;
  const headerName = def.headerName?.trim() ?? "";
  const headerValue = def.headerValue?.trim() ?? "";
  if (headerName || headerValue) {
    if (!HEADER_NAME_RE.test(headerName)) {
      return "Header: a name of letters, digits and hyphens, such as Authorization or X-Api-Key.";
    }
    if (RESERVED_HEADERS.has(headerName.toLowerCase())) {
      return `Header: ${headerName} is set by the request itself; use Authorization or a header of your endpoint's own.`;
    }
    if (!SECRET_REF_RE.test(headerValue)) {
      return "Header value: use a saved secret, as {{secret:NAME}} or Bearer {{secret:NAME}}, so the credential is never stored in plain text.";
    }
    if (headerValue.length > 500) return "Header value: at most 500 characters.";
  }
  if (!inRange(def.batchSize, REMOTE_FUNCTION_BATCH)) {
    return `Rows per request: ${REMOTE_FUNCTION_BATCH.min} to ${REMOTE_FUNCTION_BATCH.max}.`;
  }
  if (!inRange(def.timeoutSeconds, REMOTE_FUNCTION_TIMEOUT_S)) {
    return `Wait for an answer (seconds): ${REMOTE_FUNCTION_TIMEOUT_S.min} to ${REMOTE_FUNCTION_TIMEOUT_S.max}.`;
  }
  if (!inRange(def.cacheHours, REMOTE_FUNCTION_CACHE_HOURS)) {
    return `Keep answers (hours): ${REMOTE_FUNCTION_CACHE_HOURS.min} to ${REMOTE_FUNCTION_CACHE_HOURS.max}; 0 asks every time.`;
  }
  return null;
}

/** Why a URL cannot be a remote function's, or null. */
export function remoteUrlProblem(url: string, hosts: readonly string[]): string | null {
  const raw = url.trim();
  if (!raw) return "URL: the HTTPS address that answers the function.";
  if (raw.length > REMOTE_FUNCTION_URL_MAX) {
    return `URL: at most ${REMOTE_FUNCTION_URL_MAX.toLocaleString("en-US")} characters.`;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "URL: not an address; write it whole, as https://scoring.example.com/lead.";
  }
  if (u.protocol !== "https:")
    return "URL: must start with https://, so the rows travel encrypted.";
  if (u.username || u.password) {
    return "URL: no user name or password in the address; put the credential in the header, from a saved secret.";
  }
  const host = hostOf(raw);
  if (!host) return "URL: not an address; write it whole, as https://scoring.example.com/lead.";
  if (!hosts.length) return REMOTE_FUNCTIONS_OFF;
  if (!hostAllowed(host, hosts)) {
    return `URL: ${host} is not on this instance's list of remote function hosts (${hosts.join(", ")}). An admin adds hosts under Admin → Developer runtime → Data platform → Remote function hosts.`;
  }
  return null;
}

export const REMOTE_FUNCTIONS_OFF =
  "Remote functions are off on this instance: no host is allowed yet. An admin lists the hosts they may call under Admin → Developer runtime → Data platform → Remote function hosts.";

/** How a function is written, for lists and messages: score_lead(company VARCHAR) → DOUBLE. */
export function remoteFunctionSignature(
  def: Pick<RemoteFunctionDef, "name" | "params" | "returns">,
): string {
  return `${def.name}(${def.params.map((p) => `${p.name} ${p.type}`).join(", ")}) → ${def.returns}`;
}

/** The scalar function behind a remote function's typed front. */
export function remoteScalarName(name: string): string {
  return `__agentswarms_remote_${name}`;
}

const qi = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * The macro that makes a remote function callable: each argument cast to its
 * parameter's type and handed over as JSON text (so a number stays a number
 * and a date reads as "2026-01-31"), the answer cast to the result type.
 */
export function remoteMacroSql(
  def: Pick<RemoteFunctionDef, "name" | "params" | "returns">,
): string {
  const params = def.params.map((p) => qi(p.name)).join(", ");
  const args = def.params
    .map((p) => `CAST(to_json(CAST(${qi(p.name)} AS ${p.type})) AS VARCHAR)`)
    .join(", ");
  return `CREATE OR REPLACE TEMP MACRO ${qi(def.name)}(${params}) AS CAST(${qi(remoteScalarName(def.name))}(${args}) AS ${def.returns})`;
}

/** One batch's request body. Each row is already JSON (an array of the arguments). */
export function remoteRequestBody(name: string, rows: readonly string[]): string {
  return `{"function":${JSON.stringify(name)},"rows":[${rows.join(",")}]}`;
}

/**
 * An endpoint's refusal in words: the status, what it means for this call and
 * what to change. `host` is the URL's host, `body` a short, secret-free part
 * of what it answered (empty for none).
 */
export function remoteStatusProblem(
  name: string,
  host: string,
  status: number,
  body: string,
): string {
  const said = body ? ` It said: ${body}` : "";
  const head = `${name}(): ${host} answered ${status}`;
  if (status === 401 || status === 403) {
    return `${head}, refusing the credential. Check the header and its secret (Edit), or whether the endpoint expects another header.${said}`;
  }
  if (status === 404) {
    return `${head}: no such address. Check the URL's path (Edit).${said}`;
  }
  if (status === 413) {
    return `${head}: the request was too large for it. Lower Rows per request (Edit).${said}`;
  }
  if (status === 429) {
    return `${head}: too many requests. Lower Rows per request, keep answers longer, or try again later.${said}`;
  }
  if (status >= 500) {
    return `${head}: the endpoint itself failed. Try again later, or ask whoever runs it.${said}`;
  }
  return `${head}, refusing the request.${said}`;
}

/** "1 row", "2 rows". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

const NUMERIC_RE = /^(INTEGER|BIGINT|DOUBLE|DECIMAL\(\d{1,2},\d{1,2}\))$/;
const TEXT_TYPES = new Set(["DATE", "TIMESTAMP", "TIMESTAMPTZ", "INTERVAL"]);

/**
 * One answer as the text the engine then casts to the result type, or why it
 * cannot be one. Null stays null.
 */
export function answerText(
  value: unknown,
  returns: string,
): { ok: true; text: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, text: null };
  if (returns === "JSON") return { ok: true, text: JSON.stringify(value) };
  if (returns === "VARCHAR") {
    if (typeof value === "string") return { ok: true, text: value };
    if (typeof value === "number" || typeof value === "boolean") {
      return { ok: true, text: String(value) };
    }
    return { ok: false };
  }
  if (returns === "BOOLEAN") {
    if (typeof value === "boolean") return { ok: true, text: String(value) };
    if (value === "true" || value === "false") return { ok: true, text: value };
    return { ok: false };
  }
  if (NUMERIC_RE.test(returns)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      if ((returns === "INTEGER" || returns === "BIGINT") && !Number.isInteger(value)) {
        return { ok: false };
      }
      return { ok: true, text: String(value) };
    }
    // Large or exact numbers may come as text.
    if (typeof value === "string" && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value.trim())) {
      return { ok: true, text: value.trim() };
    }
    return { ok: false };
  }
  if (TEXT_TYPES.has(returns)) {
    return typeof value === "string" ? { ok: true, text: value } : { ok: false };
  }
  return { ok: false };
}

/** What a remote function's statement did, for the result line and the audit. */
export type RemoteFunctionStats = {
  functions: string[];
  hosts: string[];
  /** HTTP requests made. */
  requests: number;
  /** Values sent (distinct inputs). */
  rows: number;
  /** Answers served from the cache. */
  cached: number;
};
