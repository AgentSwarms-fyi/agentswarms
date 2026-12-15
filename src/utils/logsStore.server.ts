// Reading the log store back (observability O4).
//
// LOGS_STORE_URL is the store's internal address (Compose sets
// http://logs:9428). Only the queries src/lib/logsQueries.ts builds are asked.
import { METRIC_WINDOWS, type MetricWindow } from "@/lib/metricsQueries";
import {
  entriesFromLines,
  logsQuery,
  olderInRange,
  type LogEntry,
  type LogFilters,
} from "@/lib/logsQueries";

export type LogsReading = { ok: true; entries: LogEntry[] } | { ok: false; reason: string };

const TIMEOUT_MS = 10_000;

/** The store's base address, or null when this install has none. */
export function logsStoreUrl(): string | null {
  const raw = process.env.LOGS_STORE_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

export const NO_LOGS_STORE =
  "No log store is configured (LOGS_STORE_URL), so there are no service logs to search. The Compose install runs one; each container's own output is still in docker compose logs.";

async function ask(
  path: string,
  params: URLSearchParams,
  fetcher: typeof fetch,
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
  const base = logsStoreUrl();
  if (!base) return { ok: false, reason: NO_LOGS_STORE };
  let res: Response;
  try {
    res = await fetcher(`${base}${path}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      reason:
        err.name === "TimeoutError"
          ? `The log store did not answer within ${TIMEOUT_MS / 1000} s.`
          : `The log store could not be reached (${err.message}). Is its container running?`,
    };
  }
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    return {
      ok: false,
      reason: `The log store refused the question (${res.status}${body ? `: ${body.slice(0, 200)}` : ""}).`,
    };
  }
  return { ok: true, body };
}

/** One page of lines, newest first. */
export async function readLogs(
  f: LogFilters,
  opts: { fetcher?: typeof fetch; now?: number } = {},
): Promise<LogsReading> {
  const now = opts.now ?? Date.now();
  // Paged back to the start of the range: nothing older belongs on the page.
  if (!olderInRange(f, now)) return { ok: true, entries: [] };
  const r = await ask(
    "/select/logsql/query",
    new URLSearchParams({ query: logsQuery(f, now) }),
    opts.fetcher ?? fetch,
  );
  return r.ok ? { ok: true, entries: entriesFromLines(r.body) } : r;
}

/** The services that wrote anything in the range, busiest first. */
/**
 * How many lines each service wrote in a range, busiest first: the Monitoring
 * overview's Service logs tile. A count of every line, not of "errors": most
 * services here write no level, and some (Postgres) write every line to
 * standard error, so neither would say anything was wrong.
 */
export async function readLogVolume(
  window: MetricWindow,
  opts: { fetcher?: typeof fetch } = {},
): Promise<
  { ok: true; services: { service: string; lines: number }[] } | { ok: false; reason: string }
> {
  const r = await ask(
    "/select/logsql/field_values",
    new URLSearchParams({
      query: `_time:${METRIC_WINDOWS[window].seconds}s`,
      field: "service",
      limit: "100",
    }),
    opts.fetcher ?? fetch,
  );
  if (!r.ok) return r;
  try {
    const values =
      (JSON.parse(r.body) as { values?: { value?: string; hits?: number }[] }).values ?? [];
    return {
      ok: true,
      services: values
        .filter((v) => typeof v.value === "string" && v.value)
        .map((v) => ({ service: v.value as string, lines: Number(v.hits) || 0 }))
        .sort((a, b) => b.lines - a.lines),
    };
  } catch {
    return { ok: false, reason: "The log store's list of services could not be read." };
  }
}

/** The services with lines in a range, busiest first, for the logs' picker. */
export async function readLogServices(
  window: MetricWindow,
  opts: { fetcher?: typeof fetch } = {},
): Promise<{ ok: true; services: string[] } | { ok: false; reason: string }> {
  const v = await readLogVolume(window, opts);
  return v.ok ? { ok: true, services: v.services.map((s) => s.service) } : v;
}
