// The AWS deploys (deploy/aws/terraform, deploy/helm/agentswarms), checked
// without an AWS account: what they promise in one file holds in the others,
// and the properties they exist for are still in them. `terraform validate`,
// `helm lint` and kubeconform check the syntax (R480); these check the intent.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const rd = (p: string) => readFileSync(p, "utf8");
const TF = "deploy/aws/terraform";
const ROOTS = ["ecs", "vm", "eks"] as const;
// The sizes those three roots take; tiny is a root of its own (one machine).
const SCALABLE = ["dev", "xsmall", "small", "medium", "large"];
const HA = ["xsmall", "small", "medium", "large"];
const sizes = JSON.parse(rd("deploy/aws/spec/sizes.json")) as {
  tiers: Record<string, Record<string, unknown>>;
};
const module = (name: string) =>
  readdirSync(join(TF, "modules", name))
    .filter((f) => f.endsWith(".tf"))
    .map((f) => rd(join(TF, "modules", name, f)))
    .join("\n");

type Tier = {
  azs: number;
  single_nat: boolean;
  nat: string;
  interface_endpoint_azs: number;
  rds: { multi_az: boolean; performance_insights: boolean };
  app_env: Record<string, string>;
  ecs: {
    instance_type: string;
    instances: { min: number };
    web: { cpu: number; memory: number; min: number };
    analytics: { cpu: number; memory: number; count: number };
    supabase: { cpu: number; memory: number; count: number };
    gateway_count: number;
    internal_count: number;
    internal: Record<string, { cpu: number; memory: number }>;
    egress_count: number;
  };
  eks: { min: number; sandbox_min: number; sandbox_max: number };
};
const tier = (name: string) => sizes.tiers[name] as unknown as Tier;

describe("the size tiers", () => {
  it("are tiny and the five the roots accept, each with every value a root reads", () => {
    expect(Object.keys(sizes.tiers)).toEqual(["tiny", ...SCALABLE]);
    const tiny = sizes.tiers.tiny as { machine: object; monthly_usd: object };
    expect(Object.keys(tiny.machine).sort()).toEqual(["data_gb", "instance_type", "snapshot_days"]);
    expect(Object.keys(tiny.monthly_usd)).toEqual(["tiny"]);
    for (const name of SCALABLE) {
      const t = sizes.tiers[name];
      for (const k of [
        "azs",
        "single_nat",
        "nat",
        "interface_endpoint_azs",
        "rds",
        "app_env",
        "ecs",
        "vm",
        "eks",
        "monthly_usd",
      ]) {
        expect(t, `${name}.${k}`).toHaveProperty(k);
      }
      expect(["gateway", "instance"], name).toContain(t.nat);
      expect(typeof (t.rds as { performance_insights: unknown }).performance_insights, name).toBe(
        "boolean",
      );
      expect(Object.keys(t.monthly_usd as object).sort(), name).toEqual(["ecs", "eks", "vm"]);
      const ecs = t.ecs as Record<string, unknown>;
      for (const k of [
        "instance_type",
        "instances",
        "web",
        "analytics",
        "supabase",
        "gateway_count",
        "internal_count",
        "internal",
        "egress_count",
      ]) {
        expect(ecs, `${name}.ecs.${k}`).toHaveProperty(k);
      }
      expect(Object.keys(ecs.internal as object).sort(), name).toEqual(["docgen", "js-sandbox"]);
      for (const k of [
        "instance_type",
        "min",
        "max",
        "desired",
        "sandbox_instance_type",
        "sandbox_min",
        "sandbox_max",
      ]) {
        expect(t.eks, `${name}.eks.${k}`).toHaveProperty(k);
      }
    }
  });

  it("are the ones each root accepts: the five, and not tiny", () => {
    for (const r of ROOTS) {
      const v = rd(join(TF, r, "variables.tf"));
      const list = /contains\(\[([^\]]*)\],\s*var\.size\)/.exec(v)?.[1] ?? "";
      expect(
        list.split(",").map((x) => x.trim().replace(/"/g, "")),
        r,
      ).toEqual(SCALABLE);
    }
  });

  it("are highly available from xsmall up: Multi-AZ, a NAT per AZ, two of everything", () => {
    for (const name of HA) {
      const t = tier(name);
      expect(t.rds.multi_az, name).toBe(true);
      expect(t.single_nat, name).toBe(false);
      // A sandbox that starts while an AZ is down pulls its image through an
      // endpoint in an AZ that is up.
      expect(t.interface_endpoint_azs, name).toBe(t.azs);
      expect(t.ecs.web.min, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.analytics.count, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.supabase.count, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.gateway_count, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.internal_count, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.egress_count, name).toBeGreaterThanOrEqual(2);
      expect(t.ecs.instances.min, name).toBeGreaterThanOrEqual(2);
      expect(t.eks.min, name).toBeGreaterThanOrEqual(2);
    }
  });

  it("fit their ECS services on their hosts", () => {
    // vCPU in ECS units and memory in MiB, per instance type a size uses. A
    // host registers less memory than it has (the OS, the ECS agent): 92%.
    // `tasks` is what AWS lists for a host with ENI trunking, each task holding
    // a network interface of its own. Burstable (t) types are not on that list:
    // t4g.medium and t4g.large hold two, which is how the two smallest sizes
    // fitted their memory on paper and never placed their tasks on AWS.
    const host: Record<string, { cpu: number; memory: number; tasks: number }> = {
      "m6g.large": { cpu: 2048, memory: 8192, tasks: 10 },
      "r7g.large": { cpu: 2048, memory: 16384, tasks: 10 },
      "r7g.xlarge": { cpu: 4096, memory: 32768, tasks: 20 },
      "m7g.2xlarge": { cpu: 8192, memory: 32768, tasks: 40 },
    };
    const gateway = { cpu: 256, memory: 512 }; // modules/app-ecs, fixed
    for (const name of SCALABLE) {
      const { ecs } = tier(name);
      const h = host[ecs.instance_type];
      expect(h, `${name}: ${ecs.instance_type}`).toBeDefined();
      const tasks = [
        ...Array(ecs.web.min).fill(ecs.web),
        ...Array(ecs.analytics.count).fill(ecs.analytics),
        ...Array(ecs.supabase.count).fill(ecs.supabase),
        ...Array(ecs.gateway_count).fill(gateway),
      ] as { cpu: number; memory: number }[];
      expect(tasks.length, `${name} tasks`).toBeLessThanOrEqual(h.tasks * ecs.instances.min);
      const room = { cpu: h.cpu * ecs.instances.min, memory: h.memory * 0.92 * ecs.instances.min };
      expect(
        tasks.reduce((a, t) => a + t.cpu, 0),
        `${name} cpu`,
      ).toBeLessThanOrEqual(room.cpu);
      expect(
        tasks.reduce((a, t) => a + t.memory, 0),
        `${name} memory`,
      ).toBeLessThanOrEqual(room.memory);
      for (const t of tasks) expect(t.memory, name).toBeLessThanOrEqual(h.memory * 0.92);
    }
  });

  it("give docgen and js-sandbox sizes Fargate runs", () => {
    // Fargate takes these memory sizes (MiB) for each CPU size.
    const ok: Record<number, number[]> = {
      256: [512, 1024, 2048],
      512: [1024, 2048, 3072, 4096],
      1024: [2048, 3072, 4096, 5120, 6144, 7168, 8192],
    };
    for (const name of SCALABLE) {
      for (const [svc, size] of Object.entries(tier(name).ecs.internal)) {
        expect(ok[size.cpu] ?? [], `${name} ${svc}`).toContain(size.memory);
      }
    }
  });
});

describe("pins", () => {
  it("every root pins its providers exactly, and the same versions", () => {
    const pins = [...ROOTS, "tiny"].map((r) => {
      const v = rd(join(TF, r, "versions.tf"));
      const found = [
        ...v.matchAll(/source\s*=\s*"hashicorp\/(\w+)"\s*\n\s*version\s*=\s*"([^"]+)"/g),
      ];
      for (const [, , version] of found) expect(version, r).toMatch(/^\d+\.\d+\.\d+$/);
      return Object.fromEntries(found.map((m) => [m[1], m[2]]));
    });
    for (const p of pins) {
      expect(p.aws).toBe(pins[0].aws);
      expect(p.random).toBe(pins[0].random);
      if (p.archive) expect(p.archive).toBe(pins[0].archive);
    }
  });

  it("names Supabase's images by the same digests in the module, the VM root and the chart", () => {
    const digests = (s: string) =>
      [
        ...s.matchAll(
          /((?:supabase\/gotrue|postgrest\/postgrest|supabase\/storage-api|nginx):[\w.-]+@sha256:[0-9a-f]{64})/g,
        ),
      ]
        .map((m) => m[1])
        .sort();
    const fromModule = digests(module("supabase"));
    expect(fromModule).toHaveLength(4);
    expect(digests(rd(join(TF, "vm", "main.tf")))).toEqual(fromModule);
    expect(digests(rd("deploy/helm/agentswarms/values.yaml"))).toEqual(fromModule);
  });

  it("uses the one gateway template, from the chart, everywhere", () => {
    for (const m of ["supabase", "app-vm"]) {
      expect(module(m), m).toContain("helm/agentswarms/files/supabase-gateway.conf.template");
    }
    expect(rd("deploy/helm/agentswarms/templates/supabase.yaml")).toContain(
      'Files.Get "files/supabase-gateway.conf.template"',
    );
  });
});

// Supabase's services stay up when one copy, one node or one zone does not
// (2026-12-16). Read from the Terraform and the chart: the gateway's health
// check used to answer "ok" whatever was behind it, the ECS service had no
// zone spread (the app's services do), PostgREST had no probe at all, and
// the chart's Supabase pods could all land on one node.
describe("Supabase's services, highly available", () => {
  const gateway = rd("deploy/helm/agentswarms/files/supabase-gateway.conf.template");
  const chart = rd("deploy/helm/agentswarms/templates/supabase.yaml");
  const helpers = rd("deploy/helm/agentswarms/templates/_helpers.tpl");
  const health = gateway.slice(gateway.indexOf("location = /gateway/health {"));

  it("answers the load balancer only when GoTrue, PostgREST and storage-api answer", () => {
    expect(health.slice(0, health.indexOf("}"))).not.toContain("return 200");
    expect(gateway).toContain("auth_request /gateway/health/rest;");
    expect(gateway).toContain("auth_request /gateway/health/storage;");
    expect(gateway).toContain("proxy_pass http://${AUTH_UPSTREAM}/health;");
    expect(gateway).toContain("proxy_pass http://${REST_ADMIN_UPSTREAM}/live;");
    expect(gateway).toContain("proxy_pass http://${STORAGE_UPSTREAM}/status;");
    // Liveness only: a check on the database would fail every gateway in an
    // RDS failover, and the Auto Scaling group would replace every VM.
    expect(gateway).not.toMatch(/\/ready;/);
    // The loopback hop is the gateway's own.
    expect(gateway).toMatch(
      /location = \/gateway\/health\/storage-and-auth \{[^}]*allow 127\.0\.0\.1;\s*deny all;/,
    );
  });

  it("fills the PostgREST admin upstream, and turns its admin server on, everywhere", () => {
    expect(module("supabase")).toContain('REST_ADMIN_UPSTREAM = "127.0.0.1:3001"');
    expect(module("app-vm")).toContain('REST_ADMIN_UPSTREAM = "rest:3001"');
    expect(chart).toContain('replace "${REST_ADMIN_UPSTREAM}" "supabase-rest:3001"');
    expect(module("supabase")).toContain('{ name = "PGRST_ADMIN_SERVER_PORT", value = "3001" }');
    expect(rd(join(TF, "modules", "app-vm", "boot.sh.tftpl"))).toContain(
      "PGRST_ADMIN_SERVER_PORT=3001",
    );
    expect(helpers).toContain('- { name: PGRST_ADMIN_SERVER_PORT, value: "3001" }');
    // Every ${...} the template names is filled by each Terraform caller.
    const names = [...new Set([...gateway.matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]))];
    expect(names.sort()).toEqual([
      "AUTH_UPSTREAM",
      "REST_ADMIN_UPSTREAM",
      "REST_UPSTREAM",
      "STORAGE_UPSTREAM",
    ]);
    for (const m of ["supabase", "app-vm"]) {
      for (const n of names) expect(module(m), `${m}: ${n}`).toMatch(new RegExp(`\\b${n}\\s*=`));
    }
    for (const n of names) expect(chart, n).toContain(`replace "\${${n}}"`);
  });

  it("spreads the ECS service over zones on EC2 capacity, as the app's services", () => {
    const svc = module("supabase").slice(
      module("supabase").indexOf('resource "aws_ecs_service" "this"'),
    );
    expect(svc).toMatch(
      /dynamic "ordered_placement_strategy" \{\s*for_each = var\.service_launch == "FARGATE" \? \[\] : \[1\]\s*content \{\s*type\s*= "spread"\s*field = "attribute:ecs\.availability-zone"/,
    );
  });

  it("spreads the chart's Supabase pods over zones and nodes, and probes every one", () => {
    expect(helpers).toMatch(
      /define "as\.supabaseSpread"[\s\S]*topology\.kubernetes\.io\/zone[\s\S]*kubernetes\.io\/hostname/,
    );
    expect(chart.match(/include "as\.supabaseSpread"/g)).toHaveLength(2); // the three services' range, and the gateway
    expect(chart).toContain('"supabase-rest" (dict');
    expect(chart).toMatch(
      /"supabase-rest" \(dict .*"ready" "\/ready" "live" "\/live" "probePort" "admin"/,
    );
    expect(chart).toContain("livenessProbe:");
    // The gateway's own readiness is the gateway alone; the load balancer's is the chain.
    expect(chart).toMatch(/readinessProbe:\s*httpGet: \{ path: \/gateway\/alive/);
    expect(chart).toContain("alb.ingress.kubernetes.io/healthcheck-path: /gateway/health");
    expect(gateway).toMatch(/location = \/gateway\/alive \{[^}]*return 200/);
  });

  // Found with helm template (2026-12-16): the three services had a budget
  // inside their range, the gateway in front of them had none.
  it("keeps one gateway, as one of each service, through a node drain", () => {
    const budgets = chart.split(/^---$/m).filter((d) => /kind: PodDisruptionBudget/.test(d));
    expect(budgets).toHaveLength(2); // the three services' range, and the gateway
    const gatewayBudget = budgets.find((d) => /name: supabase-gateway/.test(d)) ?? "";
    expect(gatewayBudget).toContain("minAvailable: 1");
    expect(gatewayBudget).toContain("app.kubernetes.io/component: supabase-gateway");
  });
});

// Found drawing the architecture (2026-12-16), each by reading the code.
describe("what the VM and ECS deploys set up for the lakehouse and the sandboxes", () => {
  it("creates the lakehouse catalog's role and database, as the Helm deploy Job does", () => {
    // db-migrate bootstrap makes them only when given the catalog's password,
    // and the app is configured to use them on every target.
    const supabase = module("supabase");
    const bootstrap = supabase.slice(supabase.indexOf('name        = "bootstrap"'));
    expect(bootstrap.slice(0, bootstrap.indexOf("logConfiguration"))).toContain(
      '{ name = "LAKEHOUSE_CATALOG_PASSWORD", valueFrom = local.s.lakehouse_catalog_password }',
    );
    expect(rd("deploy/helm/agentswarms/templates/deploy-job.yaml")).toContain(
      '"env" "LAKEHOUSE_CATALOG_PASSWORD" "key" "lakehouse_catalog_password"',
    );
    expect(rd("docker/db-migrate/db-migrate.sh")).toMatch(
      /if \[ -n "\$\{LAKEHOUSE_CATALOG_PASSWORD:-\}" \]; then[\s\S]*lakehouse-catalog\.sql/,
    );
  });

  it("lets the egress proxy reach the app it pulls its allow-list from", () => {
    const sandboxes = module("sandboxes");
    expect(sandboxes).toContain("${var.app_internal_url}/api/notebook/runtime/egress");
    expect(sandboxes).toMatch(
      /resource "aws_vpc_security_group_egress_rule" "egress_to_app" \{\s*for_each\s*= var\.app_callback_targets\s*security_group_id\s*= aws_security_group\.egress\.id/,
    );
    // …and the app admits it, on both targets.
    for (const root of ["ecs", "vm"]) {
      expect(rd(join(TF, root, "main.tf")), root).toMatch(
        /app_clients = \{[^}]*egress\s*= module\.sandboxes\.egress_security_group_id/,
      );
    }
  });
});

describe("what the deploys exist for", () => {
  it("keeps every secret out of Terraform: the Lambda makes them, the state holds an ARN", () => {
    const secrets = module("secrets");
    expect(secrets).toContain("aws_lambda_invocation");
    expect(secrets).not.toContain("random_password");
    expect(secrets).not.toMatch(/aws_secretsmanager_secret_version/);
    const lambda = rd("deploy/aws/lambda/secrets-bootstrap/secrets_bootstrap.py");
    // It answers Terraform with names, never values.
    expect(lambda).toContain('return {"added": added}');
  });

  it("runs sandboxes with no AWS identity, a read-only root and no capabilities", () => {
    const s = module("sandboxes");
    const td = s.slice(s.indexOf('resource "aws_ecs_task_definition" "sandbox"'));
    const block = td.slice(0, td.indexOf('\nresource "'));
    expect(block).not.toContain("task_role_arn");
    expect(block).toMatch(/readonlyRootFilesystem\s*=\s*true/);
    expect(block).toMatch(/drop\s*=\s*\["ALL"\]/);
    expect(block).toMatch(/user\s*=\s*"1000:1000"/);
    // The subnets they run in have no route out.
    const net = module("network");
    expect(net).toMatch(
      /resource "aws_route_table" "isolated" \{\s*vpc_id\s*=\s*aws_vpc\.this\.id\s*tags/,
    );
  });

  it("hands the app the ECS backend's settings by the names it reads", () => {
    const env = module("sandboxes");
    const ecs = rd("src/utils/notebookRuntime/ecs.server.ts");
    const names = [...env.matchAll(/^\s+(NOTEBOOK_ECS_[A-Z_]+)\s*=/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThanOrEqual(8);
    for (const n of names) expect(ecs, n).toContain(n);
    expect(env).toMatch(/NOTEBOOK_EGRESS_MODE\s*=\s*"pull"/);
  });

  it("keeps the scheduler off the web tier and on analytics", () => {
    const ecs = module("app-ecs");
    expect(ecs).toContain(
      '{ name = "DISABLE_INPROCESS_SCHEDULER", value = each.key == "web" ? "1" : "" }',
    );
    expect(ecs).toContain('{ name = "APP_ROLE", value = each.key }');
    const chart = rd("deploy/helm/agentswarms/templates/app.yaml");
    expect(chart).toContain('- { name: DISABLE_INPROCESS_SCHEDULER, value: "1" }');
    expect(chart).toContain("- { name: APP_ROLE, value: {{ $tier }} }");
  });

  it("sizes workers with WEB_CONCURRENCY, which server.mjs reads (not AGENTSWARMS_WORKERS, which it writes)", () => {
    for (const f of [
      join(TF, "modules/app-ecs/main.tf"),
      join(TF, "modules/app-vm/main.tf"),
      "deploy/helm/agentswarms/templates/app.yaml",
    ]) {
      expect(rd(f), f).toContain("WEB_CONCURRENCY");
      expect(rd(f), f).not.toContain("AGENTSWARMS_WORKERS");
    }
    expect(rd("server.mjs")).toContain("process.env.WEB_CONCURRENCY");
  });

  it("checks health locally, so a database failover does not empty the pool", () => {
    expect(module("edge")).toContain('path                = "/api/health/ready?scope=local"');
    expect(rd("deploy/helm/agentswarms/templates/app.yaml")).toContain(
      'path: "/api/health/ready?scope=local"',
    );
    expect(module("edge")).toMatch(/idle_timeout\s*=\s*120/);
  });

  it("migrates and makes the admin before anything starts, on every target", () => {
    expect(module("supabase")).toContain('command   = ["deploy"]');
    expect(module("supabase")).toContain("aws_lambda_invocation");
    expect(rd(join(TF, "ecs/main.tf"))).toContain("schema_deploy = module.supabase.deployed");
    expect(rd(join(TF, "vm/main.tf"))).toContain("AGENTSWARMS_SCHEMA_DEPLOY");
    const job = rd("deploy/helm/agentswarms/templates/deploy-job.yaml");
    expect(job).toContain("helm.sh/hook: pre-install,pre-upgrade");
    expect(job).toContain("args: [deploy]");
    expect(rd(join(TF, "eks/main.tf"))).toMatch(/atomic\s*=\s*true/);
  });

  it("lets only the app and the gateway open a sandbox on EKS, and sandboxes reach only DNS, the proxy and the app", () => {
    const np = rd("deploy/helm/agentswarms/templates/sandboxes.yaml");
    expect(np).toContain("values: [web, analytics, notebook-gateway]");
    expect(np).toContain("ports: [{ protocol: TCP, port: 8888 }]");
    expect(np).toContain(
      "podSelector: { matchLabels: { app.kubernetes.io/component: egress-proxy } }",
    );
    expect(rd(join(TF, "eks/main.tf"))).toContain('enableNetworkPolicy = "true"');
  });
});

describe("a first apply", () => {
  it("never counts a thing by whether another module's id is null yet (R484)", () => {
    // `count = var.x == null ? 0 : 1` cannot be planned while x is an id
    // another module has yet to make, so the first apply fails at its plan,
    // which `terraform validate` does not reach. Rehearsing on AWS Emulator
    // (deploy/aws/emulator) found one in modules/sandboxes.
    const roots = ROOTS.map((r) => rd(join(TF, r, "main.tf"))).join("\n");
    const offenders: string[] = [];
    for (const name of readdirSync(join(TF, "modules"))) {
      for (const m of module(name).matchAll(
        /(?:count|for_each)\s*=\s*var\.(\w+)\s*[!=]=\s*null/g,
      )) {
        if (new RegExp(`^\\s*${m[1]}\\s*=\\s*module\\.`, "m").test(roots)) {
          offenders.push(`modules/${name}: var.${m[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("describes security groups, their rules and interfaces only in the characters EC2 accepts (R484)", () => {
    // CreateSecurityGroup and the rule calls refuse anything outside this set
    // (an apostrophe, say) with InvalidParameterValue, after the plan passed:
    // the AWS Emulator rehearsal found four. A network interface's description
    // is held to it too: one apostrophe there, and testers' installs had no way
    // out to the internet.
    const allowed = /^[a-zA-Z0-9 ._\-:/()#,@[\]+=&;{}!$*]*$/;
    const offenders: string[] = [];
    const sources = [
      ...readdirSync(join(TF, "modules")).map((name) => [`modules/${name}`, module(name)]),
      ["tiny", rd(join(TF, "tiny", "main.tf"))],
    ];
    for (const [name, text] of sources) {
      let kind = "";
      for (const line of text.split("\n")) {
        kind = /^(?:resource|data) "([a-z0-9_]+)"/.exec(line)?.[1] ?? kind;
        if (!/security_group|network_interface/.test(kind)) continue;
        const desc = /\bdescription\s*=\s*"(.*)"\s*$/.exec(line)?.[1];
        if (desc !== undefined && !allowed.test(desc.replace(/\$\{[^}]*\}/g, "x"))) {
          offenders.push(`${name}: ${desc}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the smallest sizes", () => {
  it("run a NAT instance that only its own interface's routes use, and that containers cannot borrow", () => {
    const net = module("network");
    // The route never changes: it names a fixed interface the instance takes over.
    expect(net).toMatch(
      /network_interface_id = var\.nat == "instance" \? aws_network_interface\.nat\[/,
    );
    expect(net).toMatch(/source_dest_check = false/);
    // Its role may attach, detach and reconfigure only this stack's NAT parts.
    expect(net).toContain('StringEquals = { "ec2:ResourceTag/agentswarms:nat" = var.name }');
    const lt = net.slice(net.indexOf('resource "aws_launch_template" "nat"'));
    expect(lt.slice(0, lt.indexOf("\nresource "))).toMatch(/http_put_response_hop_limit = 1/);
    const boot = rd(join(TF, "modules/network/nat.sh.tftpl"));
    expect(boot).toContain("--no-source-dest-check");
    expect(boot).toContain("masquerade");
    expect(boot).toContain("attach-network-interface");
  });

  it("start the EKS sandbox pool from none with the tags the autoscaler needs", () => {
    const eks = rd(join(TF, "eks/main.tf"));
    expect(eks).toContain("min_size     = local.tier.eks.sandbox_min");
    expect(eks).toContain('resource "aws_autoscaling_group_tag" "sandboxes"');
    expect(eks).toContain('"k8s.io/cluster-autoscaler/node-template/taint/${local.sbx_tag}"');
    // The chart's requests come down only through the size's own values.
    expect(eks).toContain('lookup(local.requests, "web", {})');
  });

  it("keep tiny's data on its own disk, snapshotted, and its upgrades behind a snapshot", () => {
    const main = rd(join(TF, "tiny/main.tf"));
    const boot = rd(join(TF, "tiny/boot.sh.tftpl"));
    const converge = rd(join(TF, "tiny/converge.sh.tftpl"));
    // Docker's data root is the data disk, so a snapshot of it is the install.
    expect(boot).toContain('"data-root": "/opt/agentswarms/docker"');
    expect(boot).toContain("RequiresMountsFor=/opt/agentswarms");
    expect(main).toContain('target_tags    = { "agentswarms:snapshot" = local.name }');
    expect(main).toMatch(/"agentswarms:snapshot" = local\.name/);
    // A new release snapshots the disk before the checkout moves.
    expect(converge.indexOf("create-snapshot")).toBeGreaterThan(0);
    expect(converge.indexOf("create-snapshot")).toBeLessThan(converge.indexOf("checkout"));
    // A newer image or boot script never replaces a running install.
    expect(main).toContain("ignore_changes = [ami, user_data_base64]");
  });

  it("give tiny no SSH, no instance role to its containers, and only checked parameters to its upgrades", () => {
    const main = rd(join(TF, "tiny/main.tf"));
    expect(main).not.toMatch(/\b22\b/);
    expect(main).toMatch(/http_put_response_hop_limit = 1/);
    expect(main).toMatch(/http_tokens\s+= "required"/);
    // Session Manager hands the release and settings to a shell: both are
    // checked against a pattern before they get there.
    const patterns = [...main.matchAll(/allowedPattern = "([^"]+)"/g)].map((m) => m[1]);
    expect(patterns).toHaveLength(2);
    expect(main).toContain("Settings = local.settings_b64");
  });

  it("describe tiny's snapshot policy only in the characters DLM accepts (R622)", () => {
    // CreateLifecyclePolicy refuses anything but letters, digits, spaces,
    // hyphens and underscores; "agentswarms: daily snapshots" passed validate
    // and failed the AWS Emulator rehearsal.
    const main = rd(join(TF, "tiny/main.tf"));
    const dlm = main.slice(main.indexOf('resource "aws_dlm_lifecycle_policy"'));
    const desc = /\bdescription\s*=\s*"(.*)"/.exec(dlm)?.[1] ?? "";
    expect(desc.replace(/\$\{[^}]*\}/g, "x")).toMatch(/^[0-9A-Za-z _-]+$/);
  });

  it("pin what tiny downloads at boot", () => {
    const main = rd(join(TF, "tiny/main.tf"));
    expect(main).toMatch(/compose_version\s+= "v\d+\.\d+\.\d+"/);
    expect([...main.matchAll(/compose_sha256_\w+\s+= "([0-9a-f]{64})"/g)]).toHaveLength(2);
    expect(rd(join(TF, "tiny/boot.sh.tftpl"))).toContain("sha256sum -c -");
    expect(main).toMatch(/caddy_image\s+= "caddy:\d+\.\d+\.\d+-alpine"/);
  });
});

describe("what a first install on a real account met (2026-12-20)", () => {
  const supabase = module("supabase");
  const network = module("network");

  it("starts nothing before the app subnets have a way out", () => {
    // Services given the subnets' bare ids started first, could not pull their
    // images, and used up ECS's tries before the NAT instances were up.
    const ids = /output "app_subnet_ids" \{[\s\S]*?\n\}/.exec(network)![0];
    for (const way of [
      "aws_route_table_association.app",
      "aws_nat_gateway.this",
      "aws_autoscaling_group.nat",
    ])
      expect(ids, way).toContain(way);
    // And the NAT group counts an instance only once it forwards.
    expect(network).toMatch(/initial_lifecycle_hook \{[\s\S]{0,200}EC2_INSTANCE_LAUNCHING/);
    const boot = rd(join(TF, "modules/network/nat.sh.tftpl"));
    expect(boot.indexOf("complete-lifecycle-action")).toBeGreaterThan(
      boot.indexOf("attach-network-interface"),
    );
  });

  it("takes another NAT size when the zone has none of the first, of the same architecture", () => {
    const [arm, x86] = /\? \[(.*?)\] : \[(.*?)\]/.exec(network)!.slice(1);
    for (const t of arm.match(/[a-z0-9]+\.[a-z]+/g)!) expect(t).toMatch(/^[a-z]+[0-9]+g/);
    for (const t of x86.match(/[a-z0-9]+\.[a-z]+/g)!) expect(t).not.toMatch(/^[a-z]+[0-9]+g/);
  });

  it("refuses a host type that cannot hold its tasks, at plan time", () => {
    expect(module("app-ecs")).toMatch(
      // Every type the group may take, not only the first.
      /precondition \{\s*condition\s*=\s*!anytrue\(\[for t in var\.instance_types : can\(regex\("\^t\[0-9\]"/,
    );
    for (const name of SCALABLE) expect(tier(name).ecs.instance_type, name).not.toMatch(/^t\d/);
  });

  it("warns about the account's vCPU quota on every root that runs hosts", () => {
    for (const root of ROOTS)
      expect(rd(join(TF, root, "main.tf")), root).toMatch(/source = "\.\.\/modules\/preflight"/);
  });

  it("does not replace the Cloud Map services on every plan", () => {
    for (const m of ["app-ecs", "sandboxes", "supabase"]) {
      const services =
        module(m).match(/resource "aws_service_discovery_service"[\s\S]*?\n\}/g) ?? [];
      expect(services.length, m).toBeGreaterThan(0);
      for (const s of services)
        expect(s, m).toContain("ignore_changes = [health_check_custom_config]");
    }
  });

  it("creates the postgres role GoTrue's migrations name, where the admin is called something else", () => {
    const sql = rd("deploy/aws/spec/bootstrap/rds-bootstrap.sql");
    expect(sql).toMatch(/CREATE ROLE postgres NOLOGIN[\s\S]{0,120}WHERE NOT EXISTS/);
    // The stand-in must not have that name itself, or it proves nothing.
    expect(module("data")).toContain('username = "agentswarms_admin"');
    expect(rd("deploy/ci/rds-like/run.sh")).toContain("RDS_ADMIN:-agentswarms_admin");
  });

  it("gives storage-api the authority the database's certificate is from, on every target", () => {
    // To the process, for every connection it makes. Its own
    // DATABASE_SSL_ROOT_CERT is ignored beside an sslmode, and without one some
    // of its connections are not TLS at all (both measured, deploy/ci/rds-like).
    const vm = rd(join(TF, "modules/app-vm/boot.sh.tftpl"));
    const chart = ["_helpers.tpl", "supabase.yaml", "deploy-job.yaml", "database-ca.yaml"]
      .map((f) => rd(`deploy/helm/agentswarms/templates/${f}`))
      .join("\n");
    expect(supabase).toMatch(/name = "RDS_CA", value = local\.rds_ca/);
    expect(supabase.match(/local\.storage_start\.command/g)).toHaveLength(2);
    expect(vm).toContain("NODE_EXTRA_CA_CERTS=/rds-ca.pem");
    expect(vm).toMatch(/run storage [\s\S]{0,120}-v "\$RDS_CA:\/rds-ca\.pem:ro"/);
    expect(chart).toContain("NODE_EXTRA_CA_CERTS");
    expect(chart.match(/mountPath: \/etc\/database-ca/g)).toHaveLength(2);
    expect(rd(join(TF, "eks/main.tf"))).toMatch(/caCert\s*=\s*trimspace\(data\.http\.rds_ca/);
    // Checked, never waved through.
    for (const text of [supabase, vm, chart]) {
      expect(text).not.toMatch(/no-verify|NODE_TLS_REJECT_UNAUTHORIZED/);
      expect(text).toMatch(/supabase_storage_admin@[^"\n]*sslmode=verify-full/);
    }
  });

  it("refuses an ended session's token on every target, set where RDS allows it", () => {
    expect(supabase).toMatch(/rest_service_env[\s\S]{0,200}PGRST_DB_PRE_REQUEST/);
    // Not in the deploy task, whose PostgREST starts before the function exists.
    expect(/rest_env = \[[\s\S]*?\n {2}\]/.exec(supabase)![0]).not.toContain("PRE_REQUEST");
    expect(rd(join(TF, "modules/app-vm/boot.sh.tftpl"))).toContain(
      "PGRST_DB_PRE_REQUEST=public.check_request_token",
    );
    expect(rd("deploy/helm/agentswarms/templates/supabase.yaml")).toContain("PGRST_DB_PRE_REQUEST");
  });

  it("turns single sign-on on, with a key made in AWS and never in the state", () => {
    expect(supabase).toContain('name = "GOTRUE_SAML_ENABLED", value = "true"');
    // Auth's own two minutes are too few for a second factor or a first sign-up
    // at the provider: the person came back to an error.
    for (const file of [
      "deploy/aws/terraform/modules/supabase/main.tf",
      "deploy/aws/terraform/modules/app-vm/boot.sh.tftpl",
      "deploy/helm/agentswarms/templates/_helpers.tpl",
      "scripts/setup-selfhosted.sh",
    ])
      expect(readFileSync(file, "utf8"), file).toMatch(
        /GOTRUE_SAML_RELAY_STATE_VALIDITY_PERIOD"?(: "|=|, value(:| =) ")10m/,
      );
    expect(supabase).toContain("valueFrom = local.s.saml_private_key");
    expect(rd(join(TF, "modules/app-vm/boot.sh.tftpl"))).toContain(
      "GOTRUE_SAML_PRIVATE_KEY=$(s saml",
    );
    expect(module("secrets")).toContain('"saml_private_key"');
    for (const root of ROOTS)
      expect(rd(join(TF, root, "main.tf")), root).not.toMatch(/tls_private_key/);
  });

  it("sends all mail one way: the app's, with sign-in mail handed to it, signed", () => {
    const hook = "/api/auth/send-email";
    const boot = rd(join(TF, "modules/app-vm/boot.sh.tftpl"));
    const chart = rd("deploy/helm/agentswarms/templates/_helpers.tpl");
    const vm = module("app-vm");
    // The address the app answers at, from every target's sign-in service.
    expect(rd("src/routes/api/auth/send-email.ts")).toContain(`createFileRoute("${hook}")`);
    for (const text of [supabase, vm, chart]) {
      expect(text).toContain("GOTRUE_HOOK_SEND_EMAIL_URI");
      expect(text).toContain(hook);
    }
    // One secret, made in AWS, on both sides; and no SMTP password in GoTrue.
    expect(module("secrets")).toContain('"auth_email_hook_secret"');
    expect(supabase).toContain("valueFrom = local.s.auth_email_hook_secret");
    expect(module("app-ecs")).toContain("valueFrom = local.s.auth_email_hook_secret");
    expect(vm.match(/\$\(s auth_email_hook_secret\)/g)).toHaveLength(2);
    for (const line of ["${gotrue_mail}", "${app_mail}"]) expect(boot).toContain(line);
    for (const text of [supabase, vm, boot]) expect(text).not.toContain("GOTRUE_SMTP_");
    // GoTrue takes a secret of this form and no other.
    const lambda = rd("deploy/aws/lambda/secrets-bootstrap/secrets_bootstrap.py");
    expect(lambda).toContain('"v1,whsec_" + base64.b64encode(secrets.token_bytes(32))');
  });

  it("passes the same mail choices in every target, and may send as one address only", () => {
    const mail = module("mail");
    expect(mail).toMatch(/StringEquals = \{ "ses:FromAddress" = local\.address \}/);
    for (const root of ROOTS) {
      const main = rd(join(TF, root, "main.tf"));
      const vars = rd(join(TF, root, "variables.tf"));
      const block = main.slice(main.indexOf('module "mail"'));
      // eks took smtp and passed it nowhere.
      for (const v of ["email_provider", "email_from", "email_identity_exists", "smtp"]) {
        expect(vars, `${root} ${v}`).toContain(`variable "${v}"`);
        expect(block.slice(0, block.indexOf("\n}")), `${root} ${v}`).toContain(`var.${v}`);
      }
      for (const out of ["enabled", "app_env", "app_secrets", "statements"])
        expect(main, `${root} ${out}`).toContain(`module.mail.${out}`);
    }
  });

  it("waits for a permission AWS has not caught up with, and leaves docker's own login alone", () => {
    const lambda = rd("deploy/aws/lambda/run-task/run_task.py");
    expect(lambda).toMatch(/"AccessDeniedException"[\s\S]{0,200}raise[\s\S]{0,200}time\.sleep/);
    const copy = rd("deploy/aws/scripts/copy-image.sh").replace(/^#.*$/gm, "");
    expect(copy).not.toMatch(/docker login/);
    expect(copy).toMatch(/trap 'rm -rf "\$DOCKER_CONFIG"' EXIT/);
  });

  it("takes provider keys from secrets that outlive the stack, named and never shown", () => {
    for (const root of ROOTS) {
      const vars = rd(join(TF, root, "variables.tf"));
      expect(vars, root).toContain('variable "external_secrets"');
      expect(vars, root).toContain('variable "enable_bedrock"');
      expect(vars, root).toContain('variable "nat_instance_type"');
    }
  });

  it("ships no way to serve sign-in over plain HTTP", () => {
    // The testers' patch had one, marked for tests only.
    for (const root of ROOTS) expect(rd(join(TF, root, "variables.tf"))).not.toContain("http_only");
    expect(module("edge")).not.toContain("http_only");
  });
});
