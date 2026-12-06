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
    const host: Record<string, { cpu: number; memory: number }> = {
      "t4g.medium": { cpu: 2048, memory: 4096 },
      "t4g.large": { cpu: 2048, memory: 8192 },
      "r7g.large": { cpu: 2048, memory: 16384 },
      "r7g.xlarge": { cpu: 4096, memory: 32768 },
      "m7g.2xlarge": { cpu: 8192, memory: 32768 },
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

  it("describes security groups and their rules only in the characters EC2 accepts (R484)", () => {
    // CreateSecurityGroup and the rule calls refuse anything outside this set
    // (an apostrophe, say) with InvalidParameterValue, after the plan passed:
    // the AWS Emulator rehearsal found four.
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
        if (!/security_group/.test(kind)) continue;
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
