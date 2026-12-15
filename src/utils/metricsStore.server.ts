// Reading the bundled metrics store back (observability rounds O2/O3).
//
// METRICS_STORE_URL is the store's internal address (Compose sets
// http://metrics:8428). Only the fixed questions in src/lib/metricsQueries.ts
// are asked; the System page chooses a chart and a window, never query text.
import {
  METRIC_WINDOWS,
  chartQuery,
  seriesFromRange,
  type MetricChart,
  type MetricScope,
  type MetricSeries,
  type MetricWindow,
} from "@/lib/metricsQueries";

export type ChartReading =
  | { ok: true; series: MetricSeries[]; start: number; end: number; step: number }
  | { ok: false; reason: string };

const TIMEOUT_MS = 10_000;

/** The store's base address, or null when this install has none. */
export function metricsStoreUrl(): string | null {
  const raw = process.env.METRICS_STORE_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

const HEALTH_TIMEOUT_MS = 1_500;

/**
 * Whether the store answers its health check, or "none" without one. Short:
 * it is asked on every Monitoring refresh, and a store that takes longer than
 * this to say it is healthy will not draw a chart either.
 */
export async function metricsStoreHealth(
  fetcher: typeof fetch = fetch,
): Promise<"none" | "up" | "down"> {
  const base = metricsStoreUrl();
  if (!base) return "none";
  try {
    const res = await fetcher(`${base}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return res.ok ? "up" : "down";
  } catch {
    return "down";
  }
}

export const NO_METRICS_STORE =
  "No metrics store is configured (METRICS_STORE_URL), so there is no history to draw. The Compose install runs one; see Self-hosting → Configuration.";

/** One chart's series over a window ending now. */
export async function readChart(
  chart: MetricChart,
  window: MetricWindow,
  scope: MetricScope,
  opts: { now?: number; fetcher?: typeof fetch } = {},
): Promise<ChartReading> {
  const base = metricsStoreUrl();
  if (!base) return { ok: false, reason: NO_METRICS_STORE };
  const w = METRIC_WINDOWS[window];
  const end = Math.floor((opts.now ?? Date.now()) / 1000);
  // Align to the step, so two people looking at once ask the same question.
  const alignedEnd = end - (end % w.step);
  const start = alignedEnd - w.seconds;
  const params = new URLSearchParams({
    query: chartQuery(chart, window, scope),
    start: String(start),
    end: String(alignedEnd),
    step: `${w.step}s`,
  });
  let res: Response;
  try {
    res = await (opts.fetcher ?? fetch)(`${base}/api/v1/query_range?${params}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      reason:
        err.name === "TimeoutError"
          ? `The metrics store did not answer within ${TIMEOUT_MS / 1000} s.`
          : `The metrics store could not be reached (${err.message}). Is its container running?`,
    };
  }
  const body = (await res.json().catch(() => null)) as { status?: string; error?: string } | null;
  if (!res.ok || body?.status !== "success") {
    return {
      ok: false,
      reason: `The metrics store refused the question (${res.status}${body?.error ? `: ${body.error}` : ""}).`,
    };
  }
  return { ok: true, series: seriesFromRange(body), start, end: alignedEnd, step: w.step };
}
