// Reading what each container of this install uses (observability round O2):
// src/utils/containerStats.server.ts and /api/metrics/containers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docker = vi.hoisted(() => ({ inContainer: true }));

vi.mock("node:os", async (orig) => ({
  ...(await orig<typeof import("node:os")>()),
  hostname: () => "selfid123456",
}));
vi.mock("@/utils/notebookRuntime/docker.server", () => ({
  appInContainer: () => docker.inContainer,
  dockerBase: async () => "http://proxy:2375",
}));

const k8s = vi.hoisted(() => ({ status: 200, items: [] as unknown[] }));
vi.mock("@/utils/notebookRuntime/k8s.server", () => ({
  k8sSandboxNamespace: () => ({ name: "agentswarms-notebooks", source: "default" }),
  k8sFetch: async () => new Response(JSON.stringify({ items: k8s.items }), { status: k8s.status }),
}));

const { readContainers, forgetContainerReading } = await import("@/utils/containerStats.server");
const { metricsRefusal } = await import("@/utils/metricsAuth.server");

const stats = (cpuNs: number, mem: number) => ({
  cpu_stats: { cpu_usage: { total_usage: cpuNs }, online_cpus: 4 },
  memory_stats: { usage: mem, limit: 8e9, stats: { inactive_file: 0 } },
  networks: { eth0: { rx_bytes: 10, tx_bytes: 5 } },
});

let asked: string[] = [];
let answers: Record<string, unknown> = {};

beforeEach(() => {
  forgetContainerReading();
  docker.inContainer = true;
  asked = [];
  answers = {
    "/containers/selfid123456/json": {
      Config: { Labels: { "com.docker.compose.project": "agentswarms-share" } },
    },
    platform: [
      {
        Id: "aaaaaaaaaaaa1111",
        Names: ["/agentswarms-share-agentswarms-1"],
        Labels: { "com.docker.compose.service": "agentswarms" },
      },
      {
        Id: "bbbbbbbbbbbb2222",
        Names: ["/agentswarms-share-minio-1"],
        Labels: { "com.docker.compose.service": "minio" },
      },
    ],
    sandboxes: [
      {
        Id: "cccccccccccc3333",
        Labels: {
          "agentswarms.managed": "true",
          "agentswarms.notebook.kind": "notebook",
          "agentswarms.notebook.user": "user-1",
          "agentswarms.notebook.session": "sess-1",
        },
      },
    ],
    "/containers/aaaaaaaaaaaa1111/stats": stats(2e9, 500),
    "/containers/bbbbbbbbbbbb2222/stats": stats(1e9, 300),
    "/containers/cccccccccccc3333/stats": stats(4e9, 700),
    "/containers/cccccccccccc3333/json": { HostConfig: { NanoCpus: 2e9 } },
  };
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(url);
    asked.push(u.pathname + u.search);
    let key = u.pathname;
    if (u.pathname === "/containers/json") {
      const f = JSON.parse(u.searchParams.get("filters") ?? "{}") as { label: string[] };
      key = f.label[0]!.startsWith("com.docker.compose.project=") ? "platform" : "sandboxes";
      expect(JSON.parse(u.searchParams.get("filters")!).status).toEqual(["running"]);
    }
    const body = answers[key];
    if (body === undefined) return new Response("no such container", { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.KUBERNETES_SERVICE_HOST;
  delete process.env.METRICS_TOKEN;
});

describe("on Compose", () => {
  it("reads every container of this app's project and its sandboxes, never their owners", async () => {
    const r = await readContainers();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.source).toBe("compose");
    expect(r.samples.map((s) => [s.service, s.container, s.kind])).toEqual([
      ["agentswarms", "agentswarms-share-agentswarms-1", "platform"],
      ["minio", "agentswarms-share-minio-1", "platform"],
      ["sandbox:notebook", "cccccccccccc", "sandbox"],
    ]);
    expect(r.samples[2]!.cpuLimitCores).toBe(2);
    expect(r.samples[0]!.cpuLimitCores).toBe(4);
    expect(JSON.stringify(r.samples)).not.toMatch(/user-1|sess-1/);
    expect(asked).toContain(
      `/containers/json?filters=${encodeURIComponent(JSON.stringify({ label: ["com.docker.compose.project=agentswarms-share", "com.docker.compose.container-number"], status: ["running"] }))}`,
    );
    expect(asked.filter((p) => p.includes("/stats?"))).toEqual(
      expect.arrayContaining(["/containers/aaaaaaaaaaaa1111/stats?stream=false&one-shot=true"]),
    );
  });

  it("counts a kernel once, and nothing merely started from a Compose-built image", async () => {
    // FOUND ON 8080. Compose writes its project and service labels into the
    // images it builds, so a kernel started from the kernel image carries
    // them, and so does any container run from it by hand. Docker's own label
    // filter is what keeps those out; the fake answers by it.
    const imageLabels = {
      "com.docker.compose.project": "agentswarms-share",
      "com.docker.compose.service": "notebook-runtime-image",
    };
    const kernel = {
      Id: "cccccccccccc3333",
      Labels: {
        ...imageLabels,
        "agentswarms.managed": "true",
        "agentswarms.notebook.kind": "notebook",
      },
    };
    const byHand = { Id: "dddddddddddd4444", Names: ["/blissful_ishizaka"], Labels: imageLabels };
    type Listed = { Id: string; Names?: string[]; Labels: Record<string, string> };
    // What Compose puts on a container it creates: the project, and a number.
    const composed = (c: Listed): Listed => ({
      ...c,
      Labels: {
        ...c.Labels,
        "com.docker.compose.project": "agentswarms-share",
        "com.docker.compose.container-number": "1",
      },
    });
    const services = answers.platform as Listed[];
    const everything: Listed[] = [composed(services[0]!), composed(services[1]!), kernel, byHand];
    vi.stubGlobal("fetch", async (url: string) => {
      const u = new URL(url);
      let body: unknown = answers[u.pathname];
      if (u.pathname === "/containers/json") {
        const want = (JSON.parse(u.searchParams.get("filters")!) as { label: string[] }).label;
        // Docker's rule: every listed label must be present, and equal when
        // a value is given.
        body = everything.filter((c) =>
          want.every((l) => {
            const [k, v] = l.split(/=(.*)/s);
            return v === undefined ? k! in c.Labels : c.Labels[k!] === v;
          }),
        );
      }
      if (body === undefined) return new Response("no such container", { status: 404 });
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const r = await readContainers();
    expect(r.ok && r.samples.map((s) => [s.service, s.kind])).toEqual([
      ["agentswarms", "platform"],
      ["minio", "platform"],
      ["sandbox:notebook", "sandbox"],
    ]);
  });

  it("reuses a reading for ten seconds, so several workers' scrapes cost one", async () => {
    await readContainers(1_000_000);
    const n = asked.length;
    await readContainers(1_005_000);
    expect(asked.length).toBe(n);
    await readContainers(1_011_000);
    expect(asked.length).toBeGreaterThan(n);
  });

  it("leaves out a container that stopped between the list and its stats", async () => {
    delete answers["/containers/bbbbbbbbbbbb2222/stats"];
    const r = await readContainers();
    expect(r.ok && r.samples.map((s) => s.service)).toEqual(["agentswarms", "sandbox:notebook"]);
  });

  it("says why when the app is not in a container", async () => {
    docker.inContainer = false;
    const r = await readContainers();
    expect(r).toEqual({
      ok: false,
      reason:
        "This app is not running in a container, so there are no containers of its own to read.",
    });
  });
});

describe("on Kubernetes", () => {
  it("says what is missing when the cluster has no metrics API, or the Role lacks it", async () => {
    process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";
    k8s.status = 404;
    expect(await readContainers()).toEqual({
      ok: false,
      reason:
        "The cluster has no metrics API (metrics.k8s.io): install metrics-server to see what each pod uses.",
    });
    forgetContainerReading();
    k8s.status = 403;
    const r = await readContainers();
    expect(!r.ok && r.reason).toMatch(/needs get and list on pods\.metrics\.k8s\.io/);
  });

  it("reads each pod's containers", async () => {
    process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";
    k8s.status = 200;
    k8s.items = [
      {
        metadata: { name: "web-1", labels: { "app.kubernetes.io/component": "web" } },
        containers: [{ name: "app", usage: { cpu: "500m", memory: "1Gi" } }],
      },
    ];
    const r = await readContainers();
    expect(r.ok && r.source).toBe("kubernetes");
    expect(r.ok && r.samples[0]!.cpuCores).toBe(0.5);
  });
});

describe("who may read it", () => {
  const req = (auth?: string) =>
    new Request("http://app/api/metrics/containers", {
      headers: auth ? { authorization: auth } : {},
    });

  it("is off without METRICS_TOKEN, and wants it as a bearer", async () => {
    expect(metricsRefusal(req())?.status).toBe(404);
    process.env.METRICS_TOKEN = "t0ken-for-tests";
    expect(metricsRefusal(req())?.status).toBe(401);
    expect(metricsRefusal(req("Bearer wrong-token-x"))?.status).toBe(401);
    expect(metricsRefusal(req("Bearer t0ken-for-tests"))).toBeNull();
  });
});
