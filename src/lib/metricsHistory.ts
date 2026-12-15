// Turning the metrics store's answer into what the Monitoring page draws
// (observability round O3): one total over time, and one row per service.
//
// Pure, so the page and its tests share it. The store answers one series per
// service on a fixed step grid; the page draws their sum as a single line and
// lists the services beside it, because an install runs a dozen services or
// more, and a dozen coloured lines on one chart is a chart nobody can read.
import { formatBytes, SERVICE_CATALOGUE } from "@/lib/serviceHealth";
import type { MetricChart, MetricSeries } from "@/lib/metricsQueries";

/** One point of the total: null where nothing was collected, drawn as a gap. */
export type TotalPoint = { t: number; v: number | null };

/**
 * The sum of every service at each step from start to end. A step no service
 * reported is null, not 0: the store was down or the app was not scraped, and
 * drawing that as "nothing used" would be a claim the data does not make.
 */
export function totalOverTime(
  series: MetricSeries[],
  start: number,
  end: number,
  step: number,
): TotalPoint[] {
  const sums = new Map<number, number>();
  for (const s of series) {
    for (const [t, v] of s.points) sums.set(t, (sums.get(t) ?? 0) + v);
  }
  const out: TotalPoint[] = [];
  if (!(step > 0) || end < start) return out;
  // The store aligns its grid to the step; a point off it (a different
  // store's rounding) still lands on its own timestamp.
  const grid = new Set<number>();
  for (let t = start; t <= end; t += step) grid.add(t);
  for (const t of sums.keys()) grid.add(t);
  for (const t of [...grid].sort((a, b) => a - b)) out.push({ t, v: sums.get(t) ?? null });
  return out;
}

/** A service's line in the table under the chart. */
export type ServiceRow = {
  service: string;
  label: string;
  /** The newest value in the window. */
  now: number;
  /** When `now` was collected, in seconds. */
  at: number;
  peak: number;
  /**
   * Whether `now` is current. A sandbox kind that last ran hours ago keeps its
   * last value as its newest point; that is not what it uses now.
   */
  live: boolean;
  points: [number, number][];
};

/**
 * Busiest first, by the newest value, then the ones no longer reporting,
 * most recently seen first. A service that reported nothing is left out, and
 * so is the 0 a sandbox chart carries for "none running" (it has no service).
 * `staleBefore` (seconds): a newest point older than this is not current.
 */
export function serviceRows(series: MetricSeries[], staleBefore = -Infinity): ServiceRow[] {
  const rows: ServiceRow[] = [];
  for (const s of series) {
    if (s.points.length === 0 || !s.service) continue;
    const [at, now] = s.points[s.points.length - 1]!;
    let peak = -Infinity;
    for (const [, v] of s.points) if (v > peak) peak = v;
    rows.push({
      service: s.service,
      label: serviceLabel(s.service),
      now,
      at,
      peak,
      live: at >= staleBefore,
      points: s.points,
    });
  }
  return rows.sort(
    (a, b) =>
      Number(b.live) - Number(a.live) ||
      (a.live ? b.now - a.now : b.at - a.at) ||
      a.label.localeCompare(b.label),
  );
}

const SANDBOX_LABELS: Record<string, string> = {
  interactive: "Notebook kernels",
  batch: "Pipeline and job runs",
  service: "MCP servers and model scorers",
};

/**
 * One-off setup jobs that run and stop, which the service catalogue does not
 * list: their lines and usage still show under a name (seen on 8080 as a bare
 * "minio-init" in the Logs tab's list).
 */
const SETUP_LABELS: Record<string, string> = {
  "minio-init": "Object store setup",
};

/** What a person calls a service: the Monitoring page's own names where it has one. */
export function serviceLabel(service: string): string {
  if (service === "agentswarms") return "Application server";
  if (SETUP_LABELS[service]) return SETUP_LABELS[service];
  const sandbox = /^sandbox:(.+)$/.exec(service);
  if (sandbox) return SANDBOX_LABELS[sandbox[1]!] ?? `Other sandboxes (${sandbox[1]})`;
  return SERVICE_CATALOGUE.find((s) => s.id === service)?.label ?? service;
}

/** A value in the chart's own unit, short enough for an axis or a table cell. */
export function formatMetric(chart: MetricChart, v: number): string {
  if (!Number.isFinite(v)) return "—";
  switch (chart) {
    case "cpu":
      // Cores, as Docker and Kubernetes count them: 1 is one core busy.
      if (v === 0) return "0 cores";
      if (v < 0.01) return "<0.01 cores";
      return `${v < 10 ? v.toFixed(2) : v.toFixed(1)} cores`;
    case "memory":
      return formatBytes(Math.round(v));
    case "network_in":
    case "network_out":
      return `${formatBytes(Math.round(v))}/s`;
    case "containers":
      return String(Math.round(v));
  }
}

/** The time of a point on the axis: the hour for a day or less, the day beyond. */
export function formatTick(t: number, windowSeconds: number): string {
  const d = new Date(t * 1000);
  if (windowSeconds > 24 * 3600) {
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
  }
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** The chart's summary in words, for a screen reader and for the figure's title. */
export function chartSummary(
  title: string,
  windowLabel: string,
  chart: MetricChart,
  total: TotalPoint[],
): string {
  const values = total.map((p) => p.v).filter((v): v is number => v !== null);
  if (values.length === 0) return `${title} over the last ${windowLabel}: nothing collected yet.`;
  const now = values[values.length - 1]!;
  const peak = Math.max(...values);
  return `${title} over the last ${windowLabel}: ${formatMetric(chart, now)} now, peak ${formatMetric(chart, peak)}.`;
}
