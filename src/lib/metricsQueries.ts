// The questions the System page asks the bundled metrics store (observability
// rounds O2/O3). Only these: the page picks a chart and a window, never sends
// query text, so nothing a person types reaches the store.
//
// Written in PromQL that both Prometheus and VictoriaMetrics read, so an
// install pointing METRICS_STORE_URL at its own Prometheus gets the same graphs.

export const METRIC_WINDOWS = {
  "15m": { seconds: 15 * 60, step: 15, label: "15 minutes" },
  "1h": { seconds: 60 * 60, step: 30, label: "1 hour" },
  "6h": { seconds: 6 * 3600, step: 120, label: "6 hours" },
  "24h": { seconds: 24 * 3600, step: 300, label: "24 hours" },
  "7d": { seconds: 7 * 86400, step: 1800, label: "7 days" },
} as const;

export type MetricWindow = keyof typeof METRIC_WINDOWS;

export const METRIC_CHARTS = {
  cpu: { title: "CPU", unit: "cores" },
  memory: { title: "Memory", unit: "bytes" },
  network_in: { title: "Network in", unit: "bytes/s" },
  network_out: { title: "Network out", unit: "bytes/s" },
  containers: { title: "Containers", unit: "count" },
} as const;

export type MetricChart = keyof typeof METRIC_CHARTS;

/** Platform services, or the sandboxes people's code runs in. */
export type MetricScope = "platform" | "sandbox";

export function isMetricWindow(v: unknown): v is MetricWindow {
  return typeof v === "string" && Object.hasOwn(METRIC_WINDOWS, v);
}

export function isMetricChart(v: unknown): v is MetricChart {
  return typeof v === "string" && Object.hasOwn(METRIC_CHARTS, v);
}

/**
 * How far back a rate looks: at least a minute (four scrapes at 15 s), and at
 * least two steps, so no point of a long window falls between samples.
 */
export function rateRange(window: MetricWindow): string {
  return `${Math.max(60, METRIC_WINDOWS[window].step * 2)}s`;
}

/**
 * The query for one chart, one series per service. CPU is a rate of the CPU
 * counter where the platform reports one (Compose), or the current figure
 * where it reports only that (Kubernetes).
 */
export function chartQuery(chart: MetricChart, window: MetricWindow, scope: MetricScope): string {
  const q = serviceQuery(chart, window, scope);
  // A platform service always runs, so a step with no series is a step
  // nothing was collected: a gap. Sandboxes come and go, so for them no
  // series means none ran, which is 0, not a gap. The 0 (a series without a
  // service) exists only where the collector read Docker or the cluster:
  // where it could not, or the store was down, the gap stays.
  return scope === "sandbox" ? `${q} or on() (0 * group(${CONTAINERS_READ} > 0))` : q;
}

/** The collector's own gauge: how many containers a scrape read. */
const CONTAINERS_READ = "agentswarms_containers_read";

function serviceQuery(chart: MetricChart, window: MetricWindow, scope: MetricScope): string {
  const sel = `{kind="${scope}"}`;
  const r = rateRange(window);
  switch (chart) {
    case "cpu":
      return (
        `sum by (service) (rate(agentswarms_container_cpu_seconds_total${sel}[${r}]))` +
        ` or sum by (service) (agentswarms_container_cpu_cores${sel})`
      );
    case "memory":
      return `sum by (service) (agentswarms_container_memory_bytes${sel})`;
    case "network_in":
      return `sum by (service) (rate(agentswarms_container_network_receive_bytes_total${sel}[${r}]))`;
    case "network_out":
      return `sum by (service) (rate(agentswarms_container_network_transmit_bytes_total${sel}[${r}]))`;
    case "containers":
      return `count by (service) (agentswarms_container_memory_bytes${sel})`;
  }
}

/** One line of a chart: a service and its points, oldest first. */
export type MetricSeries = { service: string; points: [number, number][] };

/**
 * Read a store's range answer ({"status":"success","data":{"resultType":
 * "matrix","result":[{metric, values:[[t,"v"],…]}]}}) into series, dropping
 * points that are not numbers (NaN, +Inf) rather than drawing them as 0.
 */
export function seriesFromRange(answer: unknown): MetricSeries[] {
  const data = (answer as { data?: { resultType?: string; result?: unknown } })?.data;
  if (!data || data.resultType !== "matrix" || !Array.isArray(data.result)) return [];
  const out: MetricSeries[] = [];
  for (const r of data.result as { metric?: Record<string, string>; values?: unknown }[]) {
    const points: [number, number][] = [];
    for (const p of Array.isArray(r.values) ? r.values : []) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const t = Number(p[0]);
      const v = Number(p[1]);
      if (Number.isFinite(t) && Number.isFinite(v)) points.push([t, v]);
    }
    out.push({ service: r.metric?.service ?? "", points });
  }
  return out.sort((a, b) => a.service.localeCompare(b.service));
}
