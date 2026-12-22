// What a second install on a real AWS account met (2026-12-22), and what was
// added for it: machines AWS had none of, a destroy that hung, Bedrock and the
// alarms from the start, and a way to stop paying for a while.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TF = "deploy/aws/terraform";
const ROOTS = ["ecs", "vm", "eks"] as const;
const rd = (p: string) => readFileSync(p, "utf8");
const module = (name: string) =>
  existsSync(join(TF, "modules", name))
    ? readdirSync(join(TF, "modules", name))
        .filter((f) => f.endsWith(".tf"))
        .map((f) => rd(join(TF, "modules", name, f)))
        .join("\n")
    : "";
/** One block of HCL, from its first line to the brace that closes it. */
const block = (text: string, head: string) => {
  const at = text.indexOf(head);
  if (at < 0) return "";
  return text.slice(at, text.indexOf("\n}", at) + 2);
};
const root = (name: string) => rd(join(TF, name, "main.tf"));
const variable = (r: string, name: string) =>
  block(rd(join(TF, r, "variables.tf")), `variable "${name}" {`);

describe("machines, when AWS has none of the type asked for", () => {
  const types = module("instance-types");

  it("each group of machines may take a stand-in, the first choice first", () => {
    for (const m of ["app-ecs", "app-vm"]) {
      const group = block(module(m), 'resource "aws_autoscaling_group" "this" {');
      expect(group, m).toContain("mixed_instances_policy {");
      expect(group, m).toMatch(/on_demand_allocation_strategy\s+= "prioritized"/);
      expect(group, m).toMatch(/dynamic "override" \{\s*for_each = var\.instance_types/);
      // ECS's capacity provider counts instances: a weight would be refused.
      expect(group, m).not.toContain("weighted_capacity");
    }
    for (const r of ["ecs", "vm"])
      expect(root(r), r).toMatch(/instance_types\s+= module\.instance_types\.types/);
    expect(root("eks")).toMatch(/instance_types\s+= module\.instance_types\.types/);
    expect(root("eks")).toMatch(/instance_types\s+= module\.sandbox_instance_types\.types/);
    expect(types).toMatch(/types = distinct\(concat\(\[var\.first\], local\.offered\)\)/);
  });

  it("a stand-in runs the same image, and is never burstable or smaller", () => {
    const lists = [...types.matchAll(/^\s+([cmr]) = \[(.*)\]$/gm)].map((m) => ({
      like: m[1],
      families: [...m[2].matchAll(/"([^"]+)"/g)].map((f) => f[1]),
    }));
    expect(lists).toHaveLength(6);
    const memory = "cmr"; // 2, 4 and 8 GB a vCPU
    lists.forEach(({ like, families }, i) => {
      expect(families.length).toBeGreaterThanOrEqual(4);
      for (const f of families) {
        expect(/^[a-z]+\d+g/.test(f), f).toBe(i < 3); // Graviton, then x86
        expect(f).not.toMatch(/^t/);
        expect(memory.indexOf(f[0]), `${f} for ${like}`).toBeGreaterThanOrEqual(
          memory.indexOf(like),
        );
      }
    });
    // The same size name, so the same vCPUs of the account's quota.
    expect(types).toContain('"${family}.${local.size}"');
  });

  it("an EKS node group is never deleted for a change of type", () => {
    const eks = root("eks");
    for (const g of ["app", "sandboxes"])
      expect(block(eks, `resource "aws_eks_node_group" "${g}" {`), g).toMatch(
        /ignore_changes = \[scaling_config\[0\]\.desired_size, instance_types\]/,
      );
    expect(eks).toContain('check "app_nodes_are_the_type_asked_for"');
  });
});

describe("a destroy", () => {
  it("stops the services while they still have a way out", () => {
    const network = module("network");
    // The route out goes with this association, whichever kind of NAT there is.
    for (const nat of ['"aws_nat_gateway" "this"', '"aws_autoscaling_group" "nat"'])
      expect(block(network, `resource ${nat} {`), nat).toMatch(
        /depends_on = \[[^\]]*aws_route_table_association\.public/,
      );
    for (const m of ["app-ecs", "supabase", "sandboxes"]) {
      const text = module(m);
      const services = text.match(/resource "aws_ecs_service" [\s\S]*?\n\}/g) ?? [];
      expect(services.length, m).toBeGreaterThan(0);
      for (const s of services) {
        const waits = /depends_on\s*=\s*\[([^\]]*)\]/.exec(s)?.[1] ?? "";
        // A task's own rights and its security group's way out.
        const gate = waits.includes("terraform_data.tasks_can_run")
          ? block(text, 'resource "terraform_data" "tasks_can_run" {')
          : waits;
        const name = `${m}: ${s.slice(0, 50)}`;
        expect(gate, name).toMatch(/aws_iam_role_policy(_attachment)?\./);
        expect(gate, name).toMatch(/aws_vpc_security_group_egress_rule\./);
      }
    }
    // And the hosts under them keep the right to say so.
    expect(block(module("app-ecs"), 'resource "aws_autoscaling_group" "this" {')).toMatch(
      /depends_on = \[[^\]]*aws_iam_role_policy_attachment\.instance[^\]]*egress_rule\.instance/,
    );
  });
});

describe("the app's server and Supabase", () => {
  it("talk inside the network, and browsers are given the public address", () => {
    const app = module("app-ecs");
    expect(app).toMatch(/^\s+SUPABASE_URL\s+= var\.supabase_url$/m);
    expect(app).toMatch(/^\s+PUBLIC_SUPABASE_URL\s+= var\.public_url$/m);
    expect(root("ecs")).toMatch(/supabase_url\s+= module\.supabase\.internal_url/);
    // Whoever is told that address is let in.
    const clients = /gateway_clients = \{[^}]*\}/.exec(root("ecs"))![0];
    expect(clients).toContain("module.app.app_security_group_id");
    expect(clients).toContain("module.app.gateway_security_group_id");
    expect(module("app-vm")).toMatch(/supabase_url\s+= "http:\/\/supabase-gateway:8000"/);
  });

  it("talk inside the cluster on Kubernetes too, by the gateway's service", () => {
    const chart = (f: string) => readFileSync(`deploy/helm/agentswarms/templates/${f}`, "utf8");
    const url = 'value: {{ include "as.supabaseUrl" . | quote }} }';
    expect(chart("_helpers.tpl")).toContain(`- { name: SUPABASE_URL, ${url}`);
    expect(chart("_helpers.tpl")).toContain(
      "- { name: PUBLIC_SUPABASE_URL, value: {{ .Values.publicUrl | quote }} }",
    );
    expect(chart("services.yaml")).toContain(`- { name: SUPABASE_URL, ${url}`);
    // The name it gives is a service of the chart, on the port it answers.
    expect(chart("_helpers.tpl")).toContain('"http://supabase-gateway.%s.svc.cluster.local"');
    expect(chart("supabase.yaml")).toMatch(
      /name: supabase-gateway\n[\s\S]{0,420}?ports: \[\{ name: http, port: 80,/,
    );
  });

  it("Supabase may use its host's free CPU, and reserves what the size says", () => {
    const supabase = module("supabase");
    expect(supabase).toMatch(
      /cpu\s+= var\.service_launch == "FARGATE" \? tostring\(var\.service_cpu\) : null/,
    );
    const shares = /\{ (rest = \d.*?) \} : name => floor\(var\.service_cpu \* eighths \/ 8\)/.exec(
      supabase,
    )![1];
    const eighths = [...shares.matchAll(/(\w+) = (\d+)/g)];
    expect(eighths.reduce((n, m) => n + Number(m[2]), 0)).toBe(8);
    for (const [, name] of eighths)
      expect(supabase).toMatch(new RegExp(`cpu\\s+= local\\.service_cpu\\.${name}\\b`));
  });
});

describe("Bedrock, connected from the start", () => {
  const bedrock = module("bedrock");

  it("is on in every root, with a switch", () => {
    for (const r of [...ROOTS, "tiny"]) {
      expect(variable(r, "enable_bedrock"), r).toMatch(/default\s+= true/);
      expect(root(r), r).toContain("module.bedrock.statements");
      expect(root(r), r).toContain("module.bedrock.app_env");
      expect(rd(join(TF, r, "terraform.tfvars.example")), r).toMatch(/enable_bedrock\s+= false/);
    }
    for (const r of ROOTS)
      expect(variable(r, "bedrock_private_endpoint"), r).toMatch(/default\s+= true/);
    expect(bedrock).toContain('BEDROCK_USE_APP_ROLE = "true"');
  });

  it("lets the role list and call models, and take out no subscription", () => {
    for (const action of [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
      "bedrock:ListFoundationModels",
      "bedrock:ListInferenceProfiles",
    ])
      expect(bedrock).toContain(`"${action}"`);
    // Any region, and none: a global profile's model has an empty one.
    expect(bedrock).toContain('"arn:aws:bedrock:*::foundation-model/*"');
    expect(bedrock).toMatch(/arn:aws:bedrock:\$\{local\.region\}:\*:inference-profile\/\*/);
    for (const r of [...ROOTS, "tiny"]) expect(root(r), r).not.toContain("aws-marketplace");
    expect(bedrock).not.toContain("aws-marketplace");
  });

  it("makes the private endpoint only where the calls would use it", () => {
    expect(bedrock).toMatch(
      /local\.on && var\.private_endpoint && local\.region == var\.region \? \["bedrock-runtime"\] : \[\]/,
    );
    // Not in a zone AWS does not offer it in.
    expect(module("network")).toMatch(/subnet_ids\s+= local\.endpoint_subnets\[each\.value\]/);
  });
});

describe("the alarms", () => {
  const monitoring = module("monitoring");

  it("come with every root that has a database and a load balancer, and can be left out", () => {
    for (const r of ROOTS) {
      expect(variable(r, "monitoring"), r).toMatch(/default\s+= true/);
      const call = block(root(r), 'module "monitoring" {');
      expect(call, r).toMatch(/count\s+= var\.monitoring \? 1 : 0/);
      expect(call, r).toMatch(/email\s+= var\.admin_email/);
    }
    expect(monitoring).toMatch(/protocol\s+= "email"/);
  });

  it("are quiet on a healthy install at rest", () => {
    const n = (re: RegExp) => Number(re.exec(monitoring)![1]);
    const memory = 1024 ** 3; // db.t4g.micro, the smallest database
    // Measured on an idle extra small install, the worst of each.
    const idle = { free: 100e6, swap: 141e6, connections: 33, writeLatency: 0.005 };
    expect(memory * n(/floor\(local\.db_memory \* ([\d.]+)\), minutes = 10/)).toBeLessThan(
      idle.free,
    );
    expect(memory * n(/min\(floor\(local\.db_memory \* ([\d.]+)\)/)).toBeGreaterThan(idle.swap);
    const most = Math.floor((memory * n(/local\.db_memory \* ([\d.]+) \/ 9531392/)) / 9531392);
    expect(most * n(/local\.db_connections \* ([\d.]+)\)/)).toBeGreaterThan(idle.connections);
    expect(n(/metric = "WriteLatency"[\s\S]*?threshold = ([\d.]+)/)).toBeGreaterThan(
      idle.writeLatency,
    );
    // What reserves three quarters of the hosts by design has no alarm.
    const alarms = monitoring.slice(0, monitoring.indexOf("# ── The dashboard"));
    expect(alarms).not.toMatch(/metric = "(CPU|Memory)Reservation"/);
    // Nor has a balance of credits that begins at nothing.
    expect(alarms).not.toMatch(/metric = "CPUCreditBalance"/);
    // And an install that is stopped has no metrics at all.
    const treated = monitoring.match(/treat_missing_data\s+= "(\w+)"/g) ?? [];
    expect(treated).toHaveLength(
      (monitoring.match(/resource "aws_cloudwatch_metric_alarm"/g) ?? []).length,
    );
    for (const t of treated) expect(t).toContain("notBreaching");
  });

  it("are the ones the guides list, and as many as the estimate counts", () => {
    const names = [
      ...new Set(
        [...monitoring.matchAll(/^\s{4,8}((?:db|hosts)-[a-z-]+|slow) = \{$/gm)].map((m) => m[1]),
      ),
      "errors",
      "fargate-quota",
      "unhealthy-…",
      "app-hosts-cpu",
      "web-cpu",
      "supabase-cpu",
    ];
    expect(names).toHaveLength(13);
    const md = rd("docs/deploy/AWS.md");
    const page = rd("src/routes/docs.self-hosting_.aws.tsx");
    for (const name of names) {
      expect(md, name).toContain(`| \`${name}\``);
      expect(page, name).toContain(`<C key="a">${name}</C>`);
    }
    const estimate = rd("deploy/aws/scripts/estimate.py");
    expect(estimate).toContain('{"ecs": 4, "vm": 1, "eks": 0}[target]');
  });
});

describe("stopping an install for a while", () => {
  const script = rd("deploy/aws/scripts/power.sh");

  it("knows every service there is, with the size's own number", () => {
    const out = block(rd(join(TF, "ecs/outputs.tf")), 'output "power" {');
    expect(out).toContain("for name, count in module.app.services");
    expect(out).toMatch(/service=egress-proxy \$\{local\.tier\.ecs\.egress_count\} first/);
    expect(out).toMatch(/service=supabase \$\{local\.tier\.ecs\.supabase\.count\} last/);
    const services = block(module("app-ecs"), 'output "services" {');
    const made = [...module("app-ecs").matchAll(/resource "aws_ecs_service" "(\w+)"/g)];
    expect(made.length).toBe(4);
    for (const [, s] of made) expect(services, s).toContain(`aws_ecs_service.${s}`);
    // Every key the output writes is one the script reads, and the other way.
    const keys = (t: string, re: RegExp) => new Set([...t.matchAll(re)].map((m) => m[1]));
    const written = keys(out, /"(\w+)=/g);
    expect(keys(script, /\$\(plan (\w+)\)/g)).toEqual(written);
    for (const key of keys(rd(join(TF, "vm/outputs.tf")), /"(\w+)=\$?\{?/g))
      expect([...written], key).toContain(key);
  });

  it("is not something an apply undoes half of without a word", () => {
    for (const r of ["ecs", "vm"]) expect(root(r), r).toContain('check "not_stopped"');
  });
});
