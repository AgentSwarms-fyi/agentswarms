// The proxy refuses ports, and it looks exactly like the endpoint refusing.
//
// Found live. A reverse-ETL target was pointed at a receiver on
// `http://echo-target.local:8099/hook`. The host was on the allow-list under
// Admin → Developer runtime, the generated `allowed_domains` file carried
// `.echo-target.local`, the pre-flight check passed — and the run failed with
//
//   requests.exceptions.HTTPError: 403 Client Error: Forbidden for url:
//   http://echo-target.local:8099/hook
//
// which reads as "the endpoint said no". It was squid: `http_access deny
// !Safe_ports`, and Safe_ports is 80, 443, 9000 and 19000. Moving the receiver
// to port 80 made the same pipeline succeed, first try, 257 rows in three
// batched requests.
//
// The allow-list covers HOSTS. Nothing in the product covered ports, so the
// one rule that could refuse a perfectly configured node was invisible until
// it fired, in a library's words, from inside a container.
//
// The proxy is now Smokescreen (MIT), with aclgen turning the list into its
// rules: a host listed by name is reached on any port, so that pipeline runs
// as written; a host listed by IP only on 80, 443, 9000 and 19000; and in pull
// mode (ECS, EKS) the proxy's security group lets those four out and no
// others, for every host. The pre-flight follows the proxy.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { EGRESS_ADDRESS_PORTS, egressPortRefusal } from "@/utils/notebookRuntime/egress";

describe("the port list the app checks against", () => {
  it("is the list the proxy enforces, read from aclgen", () => {
    // Two copies of one rule drift, and the drift is silent: parsed from the
    // proxy's own source rather than restated.
    const src = readFileSync("docker/egress-proxy/aclgen/main.go", "utf8");
    const m = /var addressPorts = \[\]string\{([^}]*)\}/.exec(src);
    expect(m, "aclgen declares no addressPorts; re-anchor this test").not.toBeNull();
    const ports = [...m![1].matchAll(/"(\d+)"/g)].map((x) => Number(x[1])).sort((a, b) => a - b);
    expect([...EGRESS_ADDRESS_PORTS].sort((a, b) => a - b)).toEqual(ports);
  });

  it("is the list the AWS proxy's security group lets out", () => {
    const tf = readFileSync("deploy/aws/terraform/modules/sandboxes/main.tf", "utf8");
    const m =
      /resource "aws_vpc_security_group_egress_rule" "egress_out" \{\s+for_each\s+= toset\(\[([^\]]*)\]\)/.exec(
        tf,
      );
    expect(m).not.toBeNull();
    const ports = [...m![1].matchAll(/"(\d+)"/g)].map((x) => Number(x[1])).sort((a, b) => a - b);
    expect([...EGRESS_ADDRESS_PORTS].sort((a, b) => a - b)).toEqual(ports);
  });
});

describe("what the pre-flight says", () => {
  it("lets a named host through on any port, as the proxy does on Compose and Kubernetes", () => {
    // The live run: refused by the old proxy, runs as written now.
    expect(egressPortRefusal("http://echo-target.local:8099/hook")).toBeNull();
    expect(egressPortRefusal("https://api.example.com:8443/ingest")).toBeNull();
  });

  it("refuses an address on another port, naming the port and the way out", () => {
    const why = egressPortRefusal("http://192.168.1.85:8099/hook");
    expect(why).toContain("8099");
    expect(why).toContain("80, 443, 9000, 19000");
    expect(why).toMatch(/egress proxy reaches an address listed by IP/);
    expect(why).toMatch(/reach the host by a name on the allow-list/);
    expect(egressPortRefusal("http://[2001:db8::5]:8099/hook")).toMatch(/listed by IP/);
  });

  it("refuses every host off those ports in pull mode, where the proxy's own rules do", () => {
    const why = egressPortRefusal("http://echo-target.local:8099/hook", { pullMode: true });
    expect(why).toContain("8099");
    expect(why).toMatch(
      /on this deployment the sandbox's egress proxy reaches ports 80, 443, 9000, 19000 only/,
    );
    expect(why).toMatch(/hosts, not ports/);
  });

  it("passes every port the proxy admits, explicit or implied, in either mode", () => {
    for (const url of [
      "http://echo-target.local/hook",
      "http://echo-target.local:80/hook",
      "https://api.example.com/items",
      "https://api.example.com:443/items",
      "http://minio.local:9000/bucket",
      "http://192.168.1.85:19000/bucket",
    ]) {
      expect(egressPortRefusal(url), url).toBeNull();
      expect(egressPortRefusal(url, { pullMode: true }), url).toBeNull();
    }
  });

  it("stays quiet about anything that is not a port problem", () => {
    // A blank field, a templated URL and a malformed one each have their own
    // check and their own message; two complaints for one mistake is worse
    // than one.
    expect(egressPortRefusal("")).toBeNull();
    expect(egressPortRefusal(undefined)).toBeNull();
    expect(egressPortRefusal("https://{{params.host}}/ingest", { pullMode: true })).toBeNull();
    expect(egressPortRefusal("not a url")).toBeNull();
  });
});

describe("where the pre-flight runs", () => {
  it("is on the HTTP node, before anything starts, knowing the deployment's mode", () => {
    const svc = readFileSync("src/utils/etl/service.server.ts", "utf8");
    const at = svc.indexOf('if (c.type === "http_api") {');
    expect(at, "the http_api egress block moved; re-anchor this test").toBeGreaterThan(-1);
    const body = svc.slice(at, at + 600);
    expect(body).toContain(
      "const portWhy = egressPortRefusal(url, { pullMode: egressPullMode() });",
    );
    // Named node, named field — the same sentence shape as every other
    // refusal the canvas shows.
    expect(body).toContain('`${node.kind === "target" ? "Target" : "Source"} "${node.label ||');
    // And the host check still runs: a good port on an unreachable host is
    // still refused, by the other rule.
    expect(body).toContain("await assertEgress(");
  });
});
