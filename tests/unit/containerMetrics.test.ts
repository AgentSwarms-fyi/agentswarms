// What each container uses, as the bundled metrics store reads it
// (observability round O2): src/lib/containerMetrics.ts.
import { describe, expect, it } from "vitest";

import {
  containerExposition,
  k8sBytes,
  k8sCpuCores,
  labelValue,
  sampleFromDockerStats,
  samplesFromPodMetrics,
  shortHash,
  type DockerStats,
} from "@/lib/containerMetrics";

// The shape Docker answers for GET /containers/{id}/stats?stream=false&one-shot=true
// on cgroup v2 (trimmed).
const v2: DockerStats = {
  cpu_stats: { cpu_usage: { total_usage: 12_500_000_000 }, online_cpus: 8 },
  memory_stats: {
    usage: 900 * 1024 * 1024,
    limit: 4 * 1024 ** 3,
    stats: { inactive_file: 100 * 1024 * 1024, anon: 700 * 1024 * 1024 },
  },
  networks: { eth0: { rx_bytes: 1000, tx_bytes: 400 }, eth1: { rx_bytes: 24, tx_bytes: 6 } },
};

describe("a container's figures from the Docker API", () => {
  it("reads CPU time in seconds, memory less the page cache, and every network", () => {
    const s = sampleFromDockerStats(v2, {
      service: "agentswarms",
      container: "agentswarms-share-agentswarms-1",
      kind: "platform",
    });
    expect(s.cpuSeconds).toBe(12.5);
    expect(s.memoryBytes).toBe(800 * 1024 * 1024);
    expect(s.memoryLimitBytes).toBe(4 * 1024 ** 3);
    expect(s.cpuLimitCores).toBe(8);
    expect(s.rxBytes).toBe(1024);
    expect(s.txBytes).toBe(406);
  });

  it("takes cgroup v1's cache name, and a sandbox's own CPU limit", () => {
    const s = sampleFromDockerStats(
      {
        cpu_stats: { cpu_usage: { total_usage: 1e9 }, online_cpus: 8 },
        memory_stats: { usage: 500, limit: 1000, stats: { total_inactive_file: 200 } },
      },
      { service: "sandbox:notebook", container: "0123456789ab", kind: "sandbox", nanoCpus: 1.5e9 },
    );
    expect(s.memoryBytes).toBe(300);
    expect(s.cpuLimitCores).toBe(1.5);
    expect(s.rxBytes).toBeNull();
  });

  it("leaves out what a stopped container no longer reports, rather than writing 0", () => {
    const s = sampleFromDockerStats(
      { cpu_stats: {}, memory_stats: {} },
      { service: "minio", container: "m", kind: "platform" },
    );
    expect(s.cpuSeconds).toBeNull();
    expect(s.memoryBytes).toBeNull();
    const text = containerExposition([s], "compose");
    expect(text).not.toContain("agentswarms_container_cpu_seconds_total");
    expect(text).toContain('agentswarms_containers_read{source="compose"} 1');
  });
});

describe("the text a scrape reads", () => {
  it("writes one family per figure with its type, one line per container", () => {
    const a = sampleFromDockerStats(v2, {
      service: "agentswarms",
      container: "agentswarms-share-agentswarms-1",
      kind: "platform",
    });
    const b = sampleFromDockerStats(v2, {
      service: "sandbox:notebook",
      container: "0123456789ab",
      kind: "sandbox",
      nanoCpus: 1e9,
    });
    const text = containerExposition([a, b], "compose");
    expect(text).toContain("# TYPE agentswarms_container_cpu_seconds_total counter");
    expect(text).toContain("# TYPE agentswarms_container_memory_bytes gauge");
    expect(text).toContain(
      'agentswarms_container_cpu_seconds_total{service="agentswarms",container="agentswarms-share-agentswarms-1",kind="platform",source="compose"} 12.5',
    );
    expect(text).toContain(
      'agentswarms_container_cpu_limit_cores{service="sandbox:notebook",container="0123456789ab",kind="sandbox",source="compose"} 1',
    );
    // Each family's HELP and TYPE once, before its lines.
    expect(text.match(/# TYPE agentswarms_container_memory_bytes /g)).toHaveLength(1);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("escapes a label value the text format would misread", () => {
    expect(labelValue('a"b\\c\nd')).toBe('a\\"b\\\\c\\nd');
  });
});

describe("a pod's figures from the Kubernetes metrics API", () => {
  it("reads CPU and memory quantities in every unit the API writes", () => {
    expect(k8sCpuCores("250m")).toBe(0.25);
    expect(k8sCpuCores("12345678n")).toBeCloseTo(0.012345678, 12);
    expect(k8sCpuCores("2")).toBe(2);
    expect(k8sCpuCores("1500u")).toBeCloseTo(0.0015, 12);
    expect(k8sCpuCores("lots")).toBeNull();
    expect(k8sBytes("123456Ki")).toBe(123456 * 1024);
    expect(k8sBytes("1Gi")).toBe(1024 ** 3);
    expect(k8sBytes("500M")).toBe(500e6);
    expect(k8sBytes("1024")).toBe(1024);
    expect(k8sBytes(undefined)).toBeNull();
  });

  it("names a platform pod by its component, and a sandbox by its kind, never its session", () => {
    const web = samplesFromPodMetrics({
      metadata: {
        name: "agentswarms-web-7c9d-abcde",
        labels: { "app.kubernetes.io/name": "agentswarms", "app.kubernetes.io/component": "web" },
      },
      containers: [{ name: "app", usage: { cpu: "250m", memory: "512Mi" } }],
    });
    expect(web).toEqual([
      expect.objectContaining({
        service: "web",
        container: "agentswarms-web-7c9d-abcde/app",
        kind: "platform",
        cpuCores: 0.25,
        cpuSeconds: null,
        memoryBytes: 512 * 1024 ** 2,
      }),
    ]);
    const session = "3f1c2b9e-1111-4222-8333-944455556666";
    const [kernel] = samplesFromPodMetrics({
      metadata: {
        name: `nb-${session}`,
        labels: {
          "app.kubernetes.io/managed-by": "agentswarms",
          "agentswarms.notebook/kind": "notebook",
          "agentswarms.notebook/user": "user-id",
        },
      },
      containers: [{ name: "kernel", usage: { cpu: "1", memory: "1Gi" } }],
    });
    expect(kernel!.service).toBe("sandbox:notebook");
    expect(kernel!.kind).toBe("sandbox");
    expect(kernel!.container).toBe(`pod-${shortHash(`nb-${session}`)}`);
    const text = containerExposition([kernel!], "kubernetes");
    expect(text).not.toContain(session.slice(-12));
    expect(text).not.toContain("user-id");
    expect(text).toContain(
      `agentswarms_container_cpu_cores{service="sandbox:notebook",container="${kernel!.container}",kind="sandbox",source="kubernetes"} 1`,
    );
  });

  it("hashes a name to eight hex characters, the same each time", () => {
    expect(shortHash("nb-a")).toMatch(/^[0-9a-f]{8}$/);
    expect(shortHash("nb-a")).toBe(shortHash("nb-a"));
    expect(shortHash("nb-a")).not.toBe(shortHash("nb-b"));
  });
});
