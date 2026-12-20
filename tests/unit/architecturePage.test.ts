import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { EVENTS, PARTS, PLACES, SAME_PARTS } from "../../src/lib/architecturePage";

// The architecture page says what happens when a machine, a zone or a release
// goes (2026-12-20). Each of those is something the Terraform sets or the AWS
// guide tells an operator to check, and is held to it here.
const read = (p: string) => readFileSync(p, "utf8");
const body = (id: string) => EVENTS.find((e) => e.id === id)!.body;
const sizes = JSON.parse(read("deploy/aws/spec/sizes.json")).tiers as Record<
  string,
  {
    azs: number;
    single_nat: boolean;
    rds: { multi_az: boolean };
    ecs: { web: { min: number }; analytics: { count: number }; supabase: { count: number } };
  }
>;
const HA = ["xsmall", "small", "medium", "large"];

describe("the design the page draws is the one the Terraform builds", () => {
  it("has two of everything, a standby database and a way out in each zone", () => {
    for (const s of HA) {
      const t = sizes[s];
      expect(t.azs, s).toBeGreaterThanOrEqual(2);
      expect(t.rds.multi_az, s).toBe(true);
      expect(t.single_nat, s).toBe(false);
      expect(
        Math.min(t.ecs.web.min, t.ecs.analytics.count, t.ecs.supabase.count),
        s,
      ).toBeGreaterThan(1);
    }
  });

  it("starts the new version before it stops the old, and goes back by itself on ECS", () => {
    expect(body("release")).toMatch(/has to answer before it is given anyone/);
    const ecs = read("deploy/aws/terraform/modules/app-ecs/main.tf");
    const web = ecs.slice(ecs.indexOf('resource "aws_ecs_service" "web"'));
    expect(web).toMatch(/deployment_minimum_healthy_percent = 100/);
    expect(web).toMatch(/deployment_circuit_breaker \{\s+enable\s+= true\s+rollback = true/);
    // "Two minutes to finish the conversations it is in."
    expect(body("release")).toContain("two minutes to finish");
    expect(read("deploy/aws/terraform/modules/edge/main.tf")).toContain(
      "deregistration_delay = 120",
    );
  });

  it("does not restart the app for a database that changes over", () => {
    const guide = read("docs/deploy/AWS.md").replace(/\s+/g, " ");
    expect(body("zone")).toContain("within about two minutes");
    expect(guide).toContain("Sign-ins resume within about two minutes, and no task is replaced.");
    // The check the load balancer makes does not ask the database.
    expect(guide).toContain("/api/health/ready?scope=local");
  });

  it("gives people's code no road to the internet of its own", () => {
    expect(PARTS.find((p) => p.id === "code")!.made).toContain("no route to the internet");
    const net = read("deploy/aws/terraform/modules/network/main.tf");
    expect(net).toMatch(/sandbox/);
    expect(read("docs/deploy/AWS.md")).toMatch(/sandbox has no route to the internet/);
  });
});

describe("the same parts elsewhere", () => {
  it("says something for every place", () => {
    for (const row of SAME_PARTS) {
      expect(row.by, row.part).toHaveLength(PLACES.length);
      for (const b of row.by) expect(b.trim().length, row.part).toBeGreaterThan(2);
    }
  });

  it("is drawn, not shipped as a picture", () => {
    expect(existsSync("src/components/marketing/ZonesPlan.tsx")).toBe(true);
    expect(read("src/routes/architecture.tsx")).not.toMatch(/<img|\.png/);
  });
});
