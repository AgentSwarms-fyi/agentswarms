// The bundled metrics store in docker-compose.yml (observability round O2).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Service = {
  image?: string;
  command?: string[];
  environment?: Record<string, string>;
  volumes?: string[];
  networks?: string[];
  ports?: unknown;
  mem_limit?: string;
};
const compose = yaml.load(readFileSync(resolve("docker-compose.yml"), "utf8")) as {
  services: Record<string, Service>;
  networks: Record<string, { internal?: boolean; name?: string }>;
  volumes: Record<string, unknown>;
};
const store = compose.services.metrics!;
const scrape = yaml.load(readFileSync(resolve("deploy/metrics/scrape.yml"), "utf8")) as {
  global: { scrape_interval: string };
  scrape_configs: {
    job_name: string;
    metrics_path?: string;
    authorization?: { credentials: string };
    static_configs: { targets: string[] }[];
  }[];
};

describe("the metrics store", () => {
  it("runs a permissively licensed store, pinned by digest", () => {
    expect(store.image).toMatch(
      /^victoriametrics\/victoria-metrics:v1\.157\.0@sha256:[0-9a-f]{64}$/,
    );
  });

  it("publishes no port and shares an internal network with the app alone", () => {
    expect(store.ports).toBeUndefined();
    expect(store.networks).toEqual(["metrics"]);
    expect(compose.networks.metrics).toEqual({ name: "agentswarms_metrics", internal: true });
    const onIt = Object.entries(compose.services)
      .filter(([, s]) => (s.networks ?? []).includes("metrics"))
      .map(([n]) => n)
      .sort();
    expect(onIt).toEqual(["agentswarms", "metrics"]);
  });

  it("keeps METRICS_RETENTION_DAYS days in its own volume, within a small memory limit", () => {
    expect(store.command).toContain("-retentionPeriod=${METRICS_RETENTION_DAYS:-15}d");
    expect(store.volumes).toContain("metrics-data:/storage");
    expect(compose.volumes).toHaveProperty("metrics-data");
    expect(store.mem_limit).toBe("384m");
  });

  it("is told where the app is and the token to read it with, never the token itself", () => {
    expect(store.command).toContain("-promscrape.config=/etc/agentswarms/scrape.yml");
    expect(store.volumes).toContain("./deploy/metrics/scrape.yml:/etc/agentswarms/scrape.yml:ro");
    expect(store.environment).toEqual({ METRICS_TOKEN: "${METRICS_TOKEN:-}" });
    const jobs = Object.fromEntries(scrape.scrape_configs.map((j) => [j.job_name, j]));
    expect(jobs.agentswarms!.metrics_path).toBe("/api/metrics");
    expect(jobs.containers!.metrics_path).toBe("/api/metrics/containers");
    for (const j of [jobs.agentswarms!, jobs.containers!]) {
      expect(j.authorization).toEqual({ credentials: "%{METRICS_TOKEN}" });
      expect(j.static_configs).toEqual([{ targets: ["agentswarms:8080"] }]);
    }
    expect(scrape.global.scrape_interval).toBe("15s");
  });

  it("is where the app reads its history from, unless .env says otherwise", () => {
    const app = compose.services.agentswarms!;
    expect(app.environment?.METRICS_STORE_URL).toBe("${METRICS_STORE_URL:-http://metrics:8428}");
  });

  it("has the installers generate the scrape token", () => {
    expect(readFileSync(resolve("scripts/setup.sh"), "utf8")).toContain(
      'setenv METRICS_TOKEN "$(gen_secret)"',
    );
    expect(readFileSync(resolve("scripts/setup.ps1"), "utf8")).toContain(
      'Set-EnvVar "METRICS_TOKEN" (New-Secret)',
    );
  });
});
