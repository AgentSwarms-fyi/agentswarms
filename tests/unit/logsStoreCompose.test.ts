// The bundled log shipper and log store in docker-compose.yml (observability
// round O4), and the shipper's own configuration.
//
// What was measured on Docker Desktop before these were written down: the
// fluentd driver reaches a shipper published on 127.0.0.1; with it, Docker
// still keeps its own copy, so `docker compose logs` works; and in async mode a
// container starts while the shipper is down.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Logging = { driver?: string; options?: Record<string, string> };
type Service = {
  image?: string;
  command?: string[];
  environment?: Record<string, string>;
  volumes?: string[];
  networks?: string[];
  ports?: string[];
  mem_limit?: string;
  depends_on?: unknown;
  logging?: Logging;
  stop_grace_period?: string;
};
const raw = readFileSync(resolve("docker-compose.yml"), "utf8");
const compose = yaml.load(raw) as {
  services: Record<string, Service>;
  networks: Record<string, { internal?: boolean; name?: string }>;
  volumes: Record<string, unknown>;
  "x-ship-logs": Logging;
};
const store = compose.services.logs!;
const shipper = compose.services["log-shipper"]!;
const fluentBit = yaml.load(readFileSync(resolve("deploy/logs/fluent-bit.yaml"), "utf8")) as {
  service: Record<string, unknown>;
  parsers: { name: string; format: string; regex?: string }[];
  pipeline: {
    inputs: Record<string, unknown>[];
    filters: Record<string, unknown>[];
    outputs: Record<string, unknown>[];
  };
};

describe("which services ship their logs", () => {
  const shipping = Object.entries(compose.services)
    .filter(([, s]) => s.logging)
    .map(([n]) => n);

  it("every platform service, through the one shared block", () => {
    // Not the kernel image's build helper: its entrypoint is /bin/true, so it
    // writes nothing, and the kernels the app starts from that image are
    // sandboxes (below).
    const platform = Object.keys(compose.services).filter(
      (n) => n !== "logs" && n !== "log-shipper" && n !== "notebook-runtime-image",
    );
    expect(compose.services["notebook-runtime-image"]!).toMatchObject({
      entrypoint: ["/bin/true"],
    });
    expect(shipping.sort()).toEqual(platform.sort());
    for (const name of shipping) {
      expect(compose.services[name]!.logging, name).toEqual(compose["x-ship-logs"]);
    }
    // One block, referenced, so a change to how logs ship is made once.
    expect(raw.match(/logging: \*ship-logs/g)).toHaveLength(shipping.length);
  });

  it("not the shipper or the store: they would ship their own lines to themselves", () => {
    expect(store.logging).toBeUndefined();
    expect(shipper.logging).toBeUndefined();
  });

  it("not the sandboxes: the app starts them, outside Compose, with Docker's own log", () => {
    // Their output is people's code and data. The orchestrator sets no log
    // driver, so they keep the daemon's default.
    const orchestrator = readFileSync(
      resolve("src/utils/notebookRuntime/docker.server.ts"),
      "utf8",
    );
    expect(orchestrator).not.toMatch(/LogConfig/);
  });
});

describe("how a service's lines leave it", () => {
  const block = compose["x-ship-logs"];

  it("through Docker's fluentd driver to the shipper on the host's loopback", () => {
    expect(block.driver).toBe("fluentd");
    expect(block.options?.["fluentd-address"]).toBe("127.0.0.1:24224");
  });

  it("without ever holding a service up: async, so it starts while the shipper is down", () => {
    expect(block.options?.["fluentd-async"]).toBe("true");
  });

  it("with sub-second times, so lines of one second keep their order", () => {
    expect(block.options?.["fluentd-sub-second-precision"]).toBe("true");
  });

  it("labelled with the Compose service, which is what the page filters on", () => {
    expect(block.options?.labels).toBe("com.docker.compose.service");
  });
});

describe("the log shipper", () => {
  it("runs a permissively licensed shipper, pinned by digest", () => {
    expect(shipper.image).toMatch(/^fluent\/fluent-bit:5\.2\.1@sha256:[0-9a-f]{64}$/);
  });

  it("listens on the host's loopback only, where the driver writes", () => {
    expect(shipper.ports).toEqual(["127.0.0.1:24224:24224"]);
  });

  it("reaches the store on its internal network, and nothing else", () => {
    expect(shipper.networks).toEqual(["log-intake", "logs"]);
    expect(shipper.volumes).toEqual([
      "./deploy/logs/fluent-bit.yaml:/fluent-bit/etc/fluent-bit.yaml:ro",
    ]);
    expect(shipper.mem_limit).toBe("96m");
  });
});

describe("the log store", () => {
  it("runs a permissively licensed store, pinned by digest", () => {
    expect(store.image).toMatch(/^victoriametrics\/victoria-logs:v1\.55\.0@sha256:[0-9a-f]{64}$/);
  });

  it("publishes no port and shares an internal network with the app and the shipper alone", () => {
    expect(store.ports).toBeUndefined();
    expect(store.networks).toEqual(["logs"]);
    expect(compose.networks.logs).toEqual({ name: "agentswarms_logs", internal: true });
    const onIt = Object.entries(compose.services)
      .filter(([, s]) => (s.networks ?? []).includes("logs"))
      .map(([n]) => n)
      .sort();
    expect(onIt).toEqual(["agentswarms", "log-shipper", "logs"]);
  });

  it("keeps LOGS_RETENTION_DAYS days in its own volume, within a small memory limit", () => {
    expect(store.command).toContain("-retentionPeriod=${LOGS_RETENTION_DAYS:-7}d");
    expect(store.volumes).toContain("logs-data:/storage");
    expect(compose.volumes).toHaveProperty("logs-data");
    expect(store.mem_limit).toBe("256m");
  });

  it("is where the app reads, by default", () => {
    expect(compose.services.agentswarms!.environment?.LOGS_STORE_URL).toBe(
      "${LOGS_STORE_URL:-http://logs:9428}",
    );
  });
});

describe("the shipper's configuration", () => {
  it("serves nothing but the forward input: no HTTP server of its own", () => {
    expect(fluentBit.service).not.toHaveProperty("http_server");
    expect(fluentBit.pipeline.inputs).toEqual([
      expect.objectContaining({ name: "forward", listen: "0.0.0.0", port: 24224 }),
    ]);
  });

  it("splits an app line written as [component] message into the two", () => {
    const source = fluentBit.parsers.find((p) => p.name === "component_line")!.regex!;
    const re = new RegExp(source);
    expect(re.exec("[etl] run 42 started")?.groups).toEqual({
      component: "etl",
      message: "run 42 started",
    });
    expect(re.exec("[chat-turn:stream] first token")?.groups?.component).toBe("chat-turn:stream");
    // Not a component: spaces, or too long, or not at the start.
    expect(re.test("[not a component] x")).toBe(false);
    expect(re.test(`[${"a".repeat(49)}] x`)).toBe(false);
    expect(re.test("ok [etl] x")).toBe(false);
  });

  it("writes to the store's line intake, with service as the stream field", () => {
    const out = fluentBit.pipeline.outputs[0]!;
    expect(out).toMatchObject({ name: "http", host: "logs", port: 9428, format: "json_lines" });
    const uri = new URL(`http://x${out.uri as string}`);
    expect(uri.pathname).toBe("/insert/jsonline");
    expect(uri.searchParams.get("_stream_fields")).toBe("service");
    expect(uri.searchParams.get("_msg_field")).toBe("message");
  });
});

describe("the first start after updating", () => {
  // Adding the logging setting recreates every container at once. With
  // Compose's default 10 s, the catalog's Postgres was killed before its
  // shutdown checkpoint finished on a slow disk, and the next start spent 8
  // minutes recovering (measured on the 8080 install, 2026-12-15).
  it("gives the lakehouse catalog time to stop cleanly", () => {
    const grace = compose.services["lakehouse-catalog"]!.stop_grace_period ?? "10s";
    const seconds = Number(/^(\d+)s$/.exec(grace)?.[1] ?? 0);
    expect(seconds).toBeGreaterThanOrEqual(60);
  });
});
