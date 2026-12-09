// Outbound HTTP for connectors: corporate proxy support, and retry with
// backoff for transient failures.
//
// Every warehouse HTTP driver and every SaaS connector reaches a third party
// over the internet. Two things were missing and both are table stakes for a
// deployment inside a corporate network:
//
// PROXY. Many enterprises have no direct egress at all — everything leaves
// through an authenticated forward proxy, and HTTPS_PROXY is how that is
// configured by convention. Without it the product simply cannot reach
// Snowflake or Stripe from inside such a network, and the failure looks like
// "connection timed out" rather than "you need to configure a proxy".
//
// Node 24 can do this natively with --use-env-proxy, but the Docker image is
// node:22-slim and `engines` allows >=22.13, so the native flag would silently
// do nothing for most deployments. undici's ProxyAgent works across the whole
// supported range, which is why it is an explicit dependency rather than
// something we hope is present transitively.
//
// RETRY. A 429 or a 503 from a warehouse's API is normal operation, not a
// fault, and previously surfaced to the user as a failed dashboard tile.
//
// ON RETRYING NON-IDEMPOTENT REQUESTS: these are POSTs, and a POST that timed
// out may or may not have taken effect. That is acceptable here for a specific
// reason — every driver enforces read-only SQL and every SaaS call is a read,
// so a duplicated request cannot corrupt anything. The real cost of a
// double-send is MONEY (bytes scanned, credits burned), which is why the
// default is 2 retries rather than an aggressive number, and why 500 is NOT
// retried by default: unlike 429 and 503 it often means the query did run and
// then failed.

import { describeFetchFailure, fetchFailureCode } from "@/lib/fetchFailure";
import { isBlockedAlways, safeFetch } from "@/utils/ssrfGuard.server";

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
}

/** Attempts AFTER the first. 0 disables retrying entirely. */
function maxRetries(): number {
  return Math.min(envInt("CONNECTOR_MAX_RETRIES", 2), 5);
}

function baseDelayMs(): number {
  return envInt("CONNECTOR_RETRY_BASE_MS", 400);
}

/** Ceiling for one sleep, including a server-supplied Retry-After. */
function maxDelayMs(): number {
  return envInt("CONNECTOR_RETRY_MAX_MS", 8_000);
}

/**
 * Statuses worth trying again.
 *
 * 429 and 503 mean "rejected, come back later" — the request did not run.
 * 408 and 504 are timeouts at the edge. 502 is a bad gateway hop.
 *
 * 500 is deliberately ABSENT: it usually means the request reached the
 * backend and failed there, so retrying pays for the same work twice and
 * rarely succeeds. Set CONNECTOR_RETRY_500=1 for a provider that returns 500
 * for throttling, which some do.
 */
export function isRetryableStatus(status: number): boolean {
  if (status === 500)
    return /^(1|true|yes|on)$/i.test((process.env.CONNECTOR_RETRY_500 ?? "").trim());
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

/**
 * A thrown fetch error is a transport failure — DNS, connection refused, reset
 * mid-flight. Those are worth another go. An AbortError is NOT: the caller's
 * deadline passed, and retrying would ignore it.
 */
export function isRetryableError(err: unknown): boolean {
  const e = err as { name?: string; message?: string };
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return false;
  // A refused target stays refused.
  if (e?.name === "SsrfRefusedError") return false;
  return true;
}

/**
 * Honour Retry-After, which may be delta-seconds or an HTTP date.
 * Returns null when absent or unparseable, so the caller falls back to backoff.
 */
export function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, maxDelayMs());
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), maxDelayMs());
  return null;
}

/**
 * Exponential backoff with FULL JITTER.
 *
 * Jitter is not a refinement here. Twelve dashboard tiles hitting one rate
 * limit retry in lockstep without it, so they collide again on every attempt —
 * the retry storm re-creates the condition it is backing off from.
 */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const ceiling = Math.min(baseDelayMs() * 2 ** attempt, maxDelayMs());
  return Math.floor(rand() * ceiling);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── A request that got no answer ─────────────────────────────────────────────

/**
 * A connector request that failed below HTTP, said in words (R474).
 *
 * FOUND FROM THE UI (R426). Integrations → Data Sources → Save & test of an
 * Athena interface endpoint, and of BigQuery over Private Service Connect,
 * each against a stand-in with a self-signed certificate: the toast and the
 * row's status read "fetch failed". Node's fetch says that for every failure
 * below HTTP and keeps the reason in `cause`. This names the origin that was
 * asked for (for BigQuery's token, the token host, not the API host) and the
 * reason. The original error stays as `cause`, and its code (ENOTFOUND,
 * DEPTH_ZERO_SELF_SIGNED_CERT, …) is copied up for anything that reads one.
 */
export class ConnectorUnreachableError extends Error {
  readonly code?: string;
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "ConnectorUnreachableError";
    const code = fetchFailureCode(cause);
    if (code) this.code = code;
  }
}

/**
 * What connectorFetch throws for `err`: Node's bare "fetch failed" described,
 * anything else as it was. An abort, a refusal and a name that does not
 * resolve already say what they are, and callers tell them apart by name.
 * Described only once retrying is over: the retry decision reads the raw error.
 *
 * The origin is the URL the caller asked for: the address the connection is
 * configured with, even when it is a redirect it answered with that failed.
 */
export function describeConnectorFailure(err: unknown, url: URL, label?: string): unknown {
  const e = err as { name?: unknown; message?: unknown } | null;
  if (e?.name !== "TypeError" || e.message !== "fetch failed") return err;
  const said = describeFetchFailure(err, url.toString());
  return new ConnectorUnreachableError(label ? `${label}: ${said}` : said, err);
}

// ── Proxy ────────────────────────────────────────────────────────────────────

/**
 * NO_PROXY matching, by the convention every other tool follows:
 *   "*"              — bypass everything
 *   "example.com"    — that host AND its subdomains
 *   ".example.com"   — subdomains (and the bare domain, as curl does)
 *   "10.0.0.5:5432"  — host with an explicit port
 */
export function bypassesProxy(hostname: string, port: string, noProxy: string): boolean {
  const entries = noProxy
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (entries.includes("*")) return true;
  const host = hostname.toLowerCase();
  for (const raw of entries) {
    const [ePart, ePort] = raw.startsWith("[")
      ? [raw, ""] // bracketed IPv6, no port split
      : raw.includes(":")
        ? [raw.slice(0, raw.lastIndexOf(":")), raw.slice(raw.lastIndexOf(":") + 1)]
        : [raw, ""];
    if (ePort && ePort !== port) continue;
    const e = ePart.replace(/^\./, "");
    if (host === e || host.endsWith(`.${e}`)) return true;
  }
  return false;
}

/**
 * A variable's value, trimmed, with empty and unset both "".
 *
 * Chained with `||`, never `??` (R486). .env.example ships HTTPS_PROXY="",
 * HTTP_PROXY="" and NO_PROXY="", and Docker Compose passes them into the app
 * as set-but-empty, so a `??` chain stopped at the empty upper-case name and
 * ALL_PROXY and the lower-case spellings were never read on a stock install.
 * Each name stays written out as a property read of `env`, so the settings
 * check (scripts/build-settings-reference.mjs) still sees it read.
 */
const envValue = (v: string | undefined): string => v?.trim() ?? "";

/** The proxy URL that applies to `target`, or null for a direct connection. */
export function proxyForUrl(target: URL, env: NodeJS.ProcessEnv = process.env): string | null {
  const noProxy = envValue(env.NO_PROXY) || envValue(env.no_proxy);
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  if (noProxy && bypassesProxy(target.hostname, port, noProxy)) return null;
  const any = () => envValue(env.ALL_PROXY) || envValue(env.all_proxy);
  const proxy =
    target.protocol === "https:"
      ? envValue(env.HTTPS_PROXY) || envValue(env.https_proxy) || any()
      : envValue(env.HTTP_PROXY) || envValue(env.http_proxy) || any();
  return proxy || null;
}

// One agent per proxy URL. Building a ProxyAgent per request would open a new
// connection pool to the proxy each time — the exact cost pooling exists to
// avoid, moved one hop out.
const agents = new Map<string, unknown>();

/**
 * The proxy dispatcher for `target` (HTTPS_PROXY / HTTP_PROXY / NO_PROXY), or
 * undefined for a direct connection. Shared with model calls (providerFetch),
 * so every outbound path honours one proxy setting.
 */
export async function proxyDispatcherFor(target: URL): Promise<unknown | undefined> {
  return dispatcherFor(target);
}

async function dispatcherFor(target: URL): Promise<unknown | undefined> {
  const proxy = proxyForUrl(target);
  if (!proxy) return undefined;
  const cached = agents.get(proxy);
  if (cached) return cached;
  try {
    const { ProxyAgent } = await import("undici");
    const agent = new ProxyAgent(proxy);
    agents.set(proxy, agent);
    return agent;
  } catch (e) {
    // Never fail the request because the proxy layer could not load — fall
    // back to a direct connection and say so once, loudly enough to diagnose.
    console.warn(
      `[connector-fetch] proxy configured (${proxy}) but undici is unavailable: ${(e as Error).message}`,
    );
    return undefined;
  }
}

// ── Public entry point ───────────────────────────────────────────────────────

export type ConnectorFetchOptions = {
  /** Label used in error messages, e.g. "Snowflake". */
  label?: string;
  /** Override the retry count for this call. */
  retries?: number;
  /** Injected in tests so backoff is deterministic. */
  rand?: () => number;
  /** Injected in tests so a retry does not really sleep. */
  sleepFn?: (ms: number) => Promise<void>;
  /**
   * R674: the most an answer's body may be (CONNECTOR_MAX_BODY_BYTES unless
   * given). Every connector reads its answers whole; past this the read
   * rejects with ResponseTooLargeError rather than growing without end.
   */
  maxBodyBytes?: number;
};

/**
 * What a connector may read in one answer. Generous for a page of API rows
 * or a warehouse result held to its row limit; finite, so a server that never
 * stops sending cannot take the process with it.
 */
export const CONNECTOR_MAX_BODY_BYTES = 128 * 1024 * 1024;

/**
 * fetch() for third-party connectors: proxy-aware and retrying.
 *
 * A drop-in replacement — same arguments, same Response — so a driver adopts
 * it by changing the function name and nothing else.
 */
export async function connectorFetch(
  input: string | URL,
  init: RequestInit = {},
  opts: ConnectorFetchOptions = {},
): Promise<Response> {
  const url = input instanceof URL ? input : new URL(input);

  // SSRF check applies to the TARGET, before any proxy is chosen. A proxy must
  // not become a way to reach link-local or cloud-metadata addresses.
  if (isBlockedAlways(url.hostname)) {
    throw new Error(`${opts.label ?? "Connector"}: refusing to connect to a blocked host`);
  }

  const dispatcher = await dispatcherFor(url);
  const attempts = (opts.retries ?? maxRetries()) + 1;
  const doSleep = opts.sleepFn ?? sleep;
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      await doSleep(backoffMs(attempt - 1, opts.rand));
    }
    try {
      // The literal check above sees the name as typed; safeFetch also resolves
      // it and re-checks every redirect hop (R387). Private addresses stay
      // allowed — a self-hosted warehouse on the deployment's network is normal —
      // so only the always-blocked tier applies, as it always did here.
      const res = await safeFetch(url.toString(), {
        ...init,
        ...(dispatcher ? ({ dispatcher } as Record<string, unknown>) : {}),
        allowPrivate: true,
        maxBodyBytes: opts.maxBodyBytes ?? CONNECTOR_MAX_BODY_BYTES,
      });
      if (attempt < attempts - 1 && isRetryableStatus(res.status)) {
        // Prefer the server's own advice over our backoff when it gives any.
        const after = retryAfterMs(res.headers.get("retry-after"));
        if (after !== null) await doSleep(after);
        // The body must be drained or the connection is not returned to the
        // pool — a leak that only shows up under sustained retrying.
        void res.arrayBuffer().catch(() => {});
        lastError = new Error(`HTTP ${res.status}`);
        continue;
      }
      return res;
    } catch (e) {
      lastError = e;
      if (!isRetryableError(e) || attempt === attempts - 1) {
        throw describeConnectorFailure(e, url, opts.label);
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`${opts.label ?? "Connector"}: request failed`);
}

/** Snapshot for /api/metrics and debugging. Never exposes proxy credentials. */
export function connectorHttpStats(): {
  retries: number;
  proxyConfigured: boolean;
  proxyAgents: number;
} {
  const env = process.env;
  return {
    retries: maxRetries(),
    proxyConfigured: Boolean(
      envValue(env.HTTPS_PROXY) ||
      envValue(env.https_proxy) ||
      envValue(env.HTTP_PROXY) ||
      envValue(env.http_proxy) ||
      envValue(env.ALL_PROXY) ||
      envValue(env.all_proxy),
    ),
    proxyAgents: agents.size,
  };
}
