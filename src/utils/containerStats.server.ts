// What every container of this install uses now (observability round O2),
// for /api/metrics/containers, which the bundled metrics store scrapes.
//
// Compose: the Docker API's one-shot stats, through the install's read-only
// socket proxy (its CONTAINERS section already answers GET /containers/…;
// nothing new is opened). The install is the Compose project this app's own
// container belongs to, plus the sandboxes this app started.
//
// Kubernetes: metrics.k8s.io for the app's namespace and the sandbox
// namespace (the chart's Role grants get/list on pods.metrics.k8s.io).
//
// Anywhere else (ECS, `npm run dev`): nothing to read, said in words.
import { hostname } from "node:os";

import {
  sampleFromDockerStats,
  samplesFromPodMetrics,
  type ContainerSample,
  type DockerStats,
  type K8sPodMetrics,
} from "@/lib/containerMetrics";

export type ContainerReading =
  | { ok: true; source: "compose" | "kubernetes"; samples: ContainerSample[] }
  | { ok: false; reason: string };

/** How long one reading is reused: a scrape every 15 s, several workers. */
const REUSE_MS = 10_000;
const STATS_TIMEOUT_MS = 5_000;
const PARALLEL = 6;

let last: { at: number; reading: Promise<ContainerReading> } | null = null;

/** Read every container's figures, reusing a reading under 10 seconds old. */
export function readContainers(now = Date.now()): Promise<ContainerReading> {
  if (last && now - last.at < REUSE_MS) return last.reading;
  const reading = (
    process.env.KUBERNETES_SERVICE_HOST || process.env.KUBERNETES_API_URL
      ? readKubernetes()
      : readCompose()
  ).catch((e: Error): ContainerReading => ({ ok: false, reason: e.message }));
  last = { at: now, reading };
  return reading;
}

/** For tests: forget the last reading. */
export function forgetContainerReading(): void {
  last = null;
}

async function mapLimited<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

type DockerListed = {
  Id: string;
  Names?: string[];
  Labels?: Record<string, string>;
};

let project: string | null = null;
const sandboxCpus = new Map<string, number | null>();

async function readCompose(): Promise<ContainerReading> {
  const { appInContainer, dockerBase } = await import("@/utils/notebookRuntime/docker.server");
  if (!appInContainer()) {
    return {
      ok: false,
      reason:
        "This app is not running in a container, so there are no containers of its own to read.",
    };
  }
  const base = await dockerBase();
  const get = async (path: string): Promise<unknown> => {
    const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(STATS_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Docker API ${path.split("?")[0]} answered ${res.status}`);
    return res.json();
  };
  if (!project) {
    // Docker names a container's host after the start of its id.
    const self = (await get(`/containers/${encodeURIComponent(hostname())}/json`)) as {
      Config?: { Labels?: Record<string, string> };
    };
    project = self.Config?.Labels?.["com.docker.compose.project"] ?? null;
    if (!project) {
      return {
        ok: false,
        reason:
          "This app's container was not started by Docker Compose, so its install is unknown.",
      };
    }
  }
  const list = async (labels: string[]) =>
    (await get(
      `/containers/json?filters=${encodeURIComponent(JSON.stringify({ label: labels, status: ["running"] }))}`,
    )) as DockerListed[];
  const [listedPlatform, sandboxes] = await Promise.all([
    // Compose writes the project and service labels into every image it
    // builds, so ANY container started from such an image carries them: each
    // notebook kernel (from the kernel image) and anything run from these
    // images by hand or by a test. Found on 8080: kernels counted twice, as
    // sandboxes and again under the kernel image's service. Only a container
    // Compose itself created has a container number.
    list([`com.docker.compose.project=${project}`, "com.docker.compose.container-number"]),
    list(["agentswarms.managed=true"]),
  ]);
  const platform = listedPlatform.filter((c) => c.Labels?.["agentswarms.managed"] !== "true");
  const jobs = [
    ...platform.map((c) => ({ c, kind: "platform" as const })),
    ...sandboxes.map((c) => ({ c, kind: "sandbox" as const })),
  ];
  const samples = await mapLimited(jobs, PARALLEL, async ({ c, kind }) => {
    try {
      const stats = (await get(
        `/containers/${c.Id}/stats?stream=false&one-shot=true`,
      )) as DockerStats;
      let nanoCpus: number | null = null;
      if (kind === "sandbox") {
        if (!sandboxCpus.has(c.Id)) {
          const inspected = (await get(`/containers/${c.Id}/json`)) as {
            HostConfig?: { NanoCpus?: number };
          };
          sandboxCpus.set(c.Id, inspected.HostConfig?.NanoCpus || null);
        }
        nanoCpus = sandboxCpus.get(c.Id) ?? null;
      }
      return sampleFromDockerStats(stats, {
        service:
          kind === "sandbox"
            ? `sandbox:${c.Labels?.["agentswarms.notebook.kind"] || "other"}`
            : c.Labels?.["com.docker.compose.service"] || "unknown",
        container:
          kind === "sandbox" ? c.Id.slice(0, 12) : (c.Names?.[0] ?? c.Id).replace(/^\//, ""),
        kind,
        nanoCpus,
      });
    } catch {
      // Stopped between the list and its stats, or slow: left out of this scrape.
      return null;
    }
  });
  // Sandboxes come and go: forget the limits of those no longer running.
  const running = new Set(sandboxes.map((c) => c.Id));
  for (const id of sandboxCpus.keys()) if (!running.has(id)) sandboxCpus.delete(id);
  return {
    ok: true,
    source: "compose",
    samples: samples.filter((s): s is ContainerSample => s !== null),
  };
}

async function readKubernetes(): Promise<ContainerReading> {
  const { k8sFetch, k8sSandboxNamespace } = await import("@/utils/notebookRuntime/k8s.server");
  const { readFileSync } = await import("node:fs");
  let own: string | null = null;
  try {
    own = readFileSync("/var/run/secrets/kubernetes.io/serviceaccount/namespace", "utf8").trim();
  } catch {
    own = null;
  }
  const namespaces = [...new Set([own, k8sSandboxNamespace().name].filter(Boolean))] as string[];
  const samples: ContainerSample[] = [];
  for (const ns of namespaces) {
    const res = await k8sFetch(
      `/apis/metrics.k8s.io/v1beta1/namespaces/${encodeURIComponent(ns)}/pods`,
      { signal: AbortSignal.timeout(STATS_TIMEOUT_MS) },
    );
    if (res.status === 404) {
      return {
        ok: false,
        reason:
          "The cluster has no metrics API (metrics.k8s.io): install metrics-server to see what each pod uses.",
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        reason: `This app may not read pod metrics in namespace ${ns}: its Role needs get and list on pods.metrics.k8s.io (the chart grants them).`,
      };
    }
    if (!res.ok) throw new Error(`The metrics API answered ${res.status} for namespace ${ns}`);
    const body = (await res.json()) as { items?: K8sPodMetrics[] };
    for (const pod of body.items ?? []) samples.push(...samplesFromPodMetrics(pod));
  }
  return { ok: true, source: "kubernetes", samples };
}
