// R463: the pieces behind a load balancer, and the one egress rule that
// protects the metadata service, held in place.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("the egress proxy refuses loopback and link-local whatever is allowed", () => {
  // One proxy image everywhere (docker/egress-proxy); its rules are aclgen's.
  // Compose and the Kubernetes manifest run it on their lists, the chart and
  // ECS pull theirs from the app.
  const aclgen = read("docker/egress-proxy/aclgen/main.go");
  const always = aclgen.slice(
    aclgen.indexOf("var alwaysDenied"),
    aclgen.indexOf("var privateRanges"),
  );

  it("refuses the metadata range, even for a listed address or an allowed domain", () => {
    for (const range of ["127.0.0.0/8", "169.254.0.0/16", "::1/128", "fe80::/10"]) {
      expect(always, range).toContain(`"${range}"`);
    }
    // Rendered as deny_ranges, which an allowed domain's address cannot pass.
    expect(aclgen).toMatch(/list\("deny_ranges", res\.DenyRanges\)/);
  });

  it("does NOT refuse a LAN object store (192.168/16, 10/8) on Compose — that is the self-hosted case", () => {
    expect(always).not.toMatch(/192\.168|10\.0\.0\.0|172\.16/);
    expect(aclgen).toContain(
      'var privateRanges = []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"}',
    );
    expect(read("docker/egress-proxy/egress-proxy.sh")).toContain(
      'PRIVATE="${EGRESS_PRIVATE_RANGES:-allow}"',
    );
    for (const f of ["docker-compose.yml", "deploy/k8s/notebooks/notebook-runtime.yaml"]) {
      expect(read(f), f).toMatch(/EGRESS_LISTS_DIR/);
    }
  });
});

describe("the notebook gateway behind a load balancer", () => {
  const gw = read("services/notebook-gateway/index.mjs");

  it("keeps idle sockets longer than the balancer, like the app", () => {
    expect(gw).toContain("server.keepAliveTimeout = KEEPALIVE_MS;");
    expect(gw).toContain("server.headersTimeout = KEEPALIVE_MS + 5_000;");
    expect(gw).toMatch(/HTTP_KEEPALIVE_TIMEOUT_MS\) \|\| 75_000/);
  });

  it("pings every socket and ends the ones that stopped answering", () => {
    expect(gw).toMatch(/ws\.isAlive === false\)\s*\{\s*ws\.terminate\(\)/);
    expect(gw).toContain('browser.on("pong"');
  });

  it("closes notebooks with 1012 on SIGTERM instead of dying under them", () => {
    expect(gw).toContain('ws.close(1012, "gateway restarting")');
    expect(gw).toMatch(/for \(const signal of \["SIGTERM", "SIGINT"\]\)/);
  });
});

describe("Compose gives the app time to drain", () => {
  it("stop_grace_period exceeds the 25 s drain, which exceeds Compose's 10 s default", () => {
    const compose = read("docker-compose.yml");
    const app = compose.slice(
      compose.indexOf("  agentswarms:"),
      compose.indexOf("  notebook-gateway:"),
    );
    const grace = Number(app.match(/stop_grace_period: (\d+)s/)?.[1]);
    expect(grace).toBeGreaterThan(25);
  });

  it("and the Kubernetes pod's grace period does too", () => {
    const k8s = read("deploy/k8s/app/agentswarms.yaml");
    const graces = [...k8s.matchAll(/terminationGracePeriodSeconds: (\d+)/g)].map((m) =>
      Number(m[1]),
    );
    expect(graces.length).toBeGreaterThan(0);
    for (const g of graces) expect(g).toBeGreaterThan(25);
  });
});
