// What each container of this install uses, as Prometheus text (observability
// round O2). The bundled metrics store scrapes it every 15 seconds; the System
// page draws it (O3).
//
// On Compose the figures come from the Docker API's one-shot stats, read
// through the install's read-only socket proxy; on Kubernetes from the metrics
// API. Both end here, as one sample per container, so the text and its names
// do not depend on where the install runs.
//
// One series per container, not per service: a counter summed over containers
// would fall whenever one stops (a sandbox ending), which a rate reads as a
// reset and turns into a spike. The query sums per service instead.
//
// Never a user's id or a session's: a sandbox is named by its kind and the
// first 12 characters of its container id (Compose) or a hash of its pod's
// name (Kubernetes), which holds the session's id.

export type ContainerKind = "platform" | "sandbox";

/** One container's figures at one moment. */
export type ContainerSample = {
  /** The Compose service, the Kubernetes container, or "sandbox:<kind>". */
  service: string;
  /** The container's own name (platform) or the start of its id (sandbox). */
  container: string;
  kind: ContainerKind;
  /** CPU time used since the container started, in seconds (a counter). */
  cpuSeconds: number | null;
  /** CPU in use right now, in cores (Kubernetes reports this, not a counter). */
  cpuCores: number | null;
  /** Memory in use, less the page cache the kernel can drop (a gauge). */
  memoryBytes: number | null;
  /** The container's memory limit, or the machine's when it has none. */
  memoryLimitBytes: number | null;
  /** CPUs the container can use. */
  cpuLimitCores: number | null;
  /** Bytes received and sent since the container started (counters). */
  rxBytes: number | null;
  txBytes: number | null;
};

/** The parts of the Docker API's stats answer used here. */
export type DockerStats = {
  cpu_stats?: {
    cpu_usage?: { total_usage?: number };
    online_cpus?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: Record<string, number | undefined>;
  };
  networks?: Record<string, { rx_bytes?: number; tx_bytes?: number }>;
};

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * One sample from a Docker stats answer. Memory in use is usage less the
 * inactive page cache (cgroup v2 `inactive_file`, v1 `total_inactive_file`),
 * as `docker stats` shows it. `nanoCpus` is the container's CPU limit when it
 * has one (sandboxes do); otherwise every CPU the machine has.
 */
export function sampleFromDockerStats(
  stats: DockerStats,
  meta: { service: string; container: string; kind: ContainerKind; nanoCpus?: number | null },
): ContainerSample {
  const total = num(stats.cpu_stats?.cpu_usage?.total_usage);
  const usage = num(stats.memory_stats?.usage);
  const s = stats.memory_stats?.stats ?? {};
  const cache = num(s.inactive_file) ?? num(s.total_inactive_file) ?? 0;
  let rx: number | null = null;
  let tx: number | null = null;
  for (const n of Object.values(stats.networks ?? {})) {
    const r = num(n?.rx_bytes);
    const t = num(n?.tx_bytes);
    if (r !== null) rx = (rx ?? 0) + r;
    if (t !== null) tx = (tx ?? 0) + t;
  }
  const limitCores =
    meta.nanoCpus && meta.nanoCpus > 0 ? meta.nanoCpus / 1e9 : num(stats.cpu_stats?.online_cpus);
  return {
    service: meta.service,
    container: meta.container,
    kind: meta.kind,
    cpuSeconds: total === null ? null : total / 1e9,
    cpuCores: null,
    memoryBytes: usage === null ? null : Math.max(0, usage - cache),
    memoryLimitBytes: num(stats.memory_stats?.limit),
    cpuLimitCores: limitCores,
    rxBytes: rx,
    txBytes: tx,
  };
}

const CPU_UNITS: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, "": 1 };
const BYTE_UNITS: Record<string, number> = {
  "": 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

/** A Kubernetes CPU quantity ("250m", "12345n", "2") in cores, or null. */
export function k8sCpuCores(q: unknown): number | null {
  const m = typeof q === "string" ? /^(\d+(?:\.\d+)?)(n|u|m)?$/.exec(q.trim()) : null;
  return m ? Number(m[1]) * CPU_UNITS[m[2] ?? ""]! : null;
}

/** A Kubernetes memory quantity ("123456Ki", "1Gi", "500M", "1024") in bytes, or null. */
export function k8sBytes(q: unknown): number | null {
  const m = typeof q === "string" ? /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|k|M|G|T)?$/.exec(q.trim()) : null;
  return m ? Math.round(Number(m[1]) * BYTE_UNITS[m[2] ?? ""]!) : null;
}

/**
 * Eight hex characters standing for a name (FNV-1a): a sandbox pod is named
 * after its session, which a metric label must not carry.
 */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The parts of a metrics.k8s.io PodMetrics item used here. */
export type K8sPodMetrics = {
  metadata?: { name?: string; labels?: Record<string, string> };
  containers?: { name?: string; usage?: { cpu?: string; memory?: string } }[];
};

/**
 * One sample per container of a pod from the metrics API, which reports what
 * is in use now (cores, bytes), not a CPU counter. A sandbox pod (made by
 * this app, label app.kubernetes.io/managed-by=agentswarms) is named by its
 * kind and the end of its pod name; a platform pod by its component.
 */
export function samplesFromPodMetrics(pod: K8sPodMetrics): ContainerSample[] {
  const labels = pod.metadata?.labels ?? {};
  const podName = pod.metadata?.name ?? "";
  const sandbox = labels["app.kubernetes.io/managed-by"] === "agentswarms";
  const service = sandbox
    ? `sandbox:${labels["agentswarms.notebook/kind"] || "other"}`
    : labels["app.kubernetes.io/component"] || labels["app.kubernetes.io/name"] || "";
  return (pod.containers ?? []).map((c) => ({
    service: service || c.name || "unknown",
    container: sandbox ? `pod-${shortHash(podName)}` : `${podName}/${c.name ?? ""}`,
    kind: sandbox ? "sandbox" : "platform",
    cpuSeconds: null,
    cpuCores: k8sCpuCores(c.usage?.cpu),
    memoryBytes: k8sBytes(c.usage?.memory),
    memoryLimitBytes: null,
    cpuLimitCores: null,
    rxBytes: null,
    txBytes: null,
  }));
}

/** A label value as the text format writes it: backslash, quote and newline escaped. */
export function labelValue(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

type Family = {
  name: string;
  type: "counter" | "gauge";
  help: string;
  value: (s: ContainerSample) => number | null;
};

export const CONTAINER_FAMILIES: readonly Family[] = [
  {
    name: "agentswarms_container_cpu_seconds_total",
    type: "counter",
    help: "CPU time the container has used since it started, in seconds.",
    value: (s) => s.cpuSeconds,
  },
  {
    name: "agentswarms_container_cpu_cores",
    type: "gauge",
    help: "CPU the container is using now, in cores (where only a current figure is reported).",
    value: (s) => s.cpuCores,
  },
  {
    name: "agentswarms_container_cpu_limit_cores",
    type: "gauge",
    help: "CPUs the container may use.",
    value: (s) => s.cpuLimitCores,
  },
  {
    name: "agentswarms_container_memory_bytes",
    type: "gauge",
    help: "Memory the container is using, less page cache the kernel can drop.",
    value: (s) => s.memoryBytes,
  },
  {
    name: "agentswarms_container_memory_limit_bytes",
    type: "gauge",
    help: "Memory the container may use (the machine's, when it has no limit).",
    value: (s) => s.memoryLimitBytes,
  },
  {
    name: "agentswarms_container_network_receive_bytes_total",
    type: "counter",
    help: "Bytes the container has received since it started.",
    value: (s) => s.rxBytes,
  },
  {
    name: "agentswarms_container_network_transmit_bytes_total",
    type: "counter",
    help: "Bytes the container has sent since it started.",
    value: (s) => s.txBytes,
  },
];

/**
 * The text a scrape reads: one family per figure, one line per container that
 * reports it, and how many containers were read and on what.
 */
export function containerExposition(
  samples: readonly ContainerSample[],
  source: "compose" | "kubernetes",
): string {
  const out: string[] = [];
  for (const f of CONTAINER_FAMILIES) {
    const rows = samples
      .map((s) => ({ s, v: f.value(s) }))
      .filter((r): r is { s: ContainerSample; v: number } => r.v !== null);
    if (!rows.length) continue;
    out.push(`# HELP ${f.name} ${f.help}`, `# TYPE ${f.name} ${f.type}`);
    for (const { s, v } of rows) {
      out.push(
        `${f.name}{service="${labelValue(s.service)}",container="${labelValue(s.container)}",kind="${s.kind}",source="${source}"} ${v}`,
      );
    }
  }
  out.push(
    "# HELP agentswarms_containers_read Containers whose figures this scrape read.",
    "# TYPE agentswarms_containers_read gauge",
    `agentswarms_containers_read{source="${source}"} ${samples.length}`,
  );
  return out.join("\n") + "\n";
}
