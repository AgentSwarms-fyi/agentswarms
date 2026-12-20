import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AWS_BASE } from "@/lib/awsPrices";

// What the AWS deployments cost, by size, target and region (2026-12-20).
// deploy/aws/scripts/estimate.py works it out from AWS's public price list and
// writes estimates.json; everything that quotes a price is held to that file.
// The guides used to carry figures typed by hand, and the largest size's was
// about twice what its machines cost.
const rd = (p: string) => readFileSync(p, "utf8");
const estimates = JSON.parse(rd("deploy/aws/spec/estimates.json")) as {
  read: string;
  regions: Record<string, string>;
  monthly_usd: Record<string, Record<string, Record<string, number>>>;
};
const sizes = JSON.parse(rd("deploy/aws/spec/sizes.json")).tiers as Record<
  string,
  { monthly_usd: Record<string, number> }
>;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
const regions = Object.keys(estimates.regions);
const GUIDES = ["docs/deploy/AWS.md", "src/routes/docs.self-hosting_.aws.tsx"];

describe("the prices in the guides are the computed ones", () => {
  it("covers the UK, Europe, India and Singapore beside us-east-1", () => {
    expect(regions).toEqual([
      "us-east-1",
      "eu-west-2",
      "eu-west-1",
      "eu-central-1",
      "ap-south-1",
      "ap-southeast-1",
    ]);
  });

  it("gives every size the us-east-1 figure", () => {
    expect(Object.keys(estimates.monthly_usd).sort()).toEqual(Object.keys(sizes).sort());
    for (const [size, tier] of Object.entries(sizes)) {
      const here = Object.entries(estimates.monthly_usd[size]).map(([t, r]) => [t, r["us-east-1"]]);
      expect(tier.monthly_usd, size).toEqual(Object.fromEntries(here));
    }
  });

  it("prints the same region table in both guides", () => {
    const md = rd(GUIDES[0]).replace(/ +/g, " ");
    // Prettier may put a long row on lines of its own.
    const page = rd(GUIDES[1]).replace(/\s+/g, " ").replace(/", "/g, '","');
    for (const [size, targets] of Object.entries(estimates.monthly_usd)) {
      for (const [target, by] of Object.entries(targets)) {
        const label = size === "tiny" ? "one machine" : target;
        const cells = regions.map((r) => usd(by[r]));
        expect(md, `${size} ${target}`).toContain(
          `| \`${size}\` | ${label} | ${cells.join(" | ")} |`,
        );
        expect(page, `${size} ${target}`).toContain(
          [label, ...cells].map((c) => `"${c}"`).join(","),
        );
      }
    }
  });

  it("gives every size's figures in the size tables too", () => {
    for (const p of GUIDES) {
      const groups = [...rd(p).matchAll(/(\$[\d,]+) \(([a-z ]+)\)/g)];
      for (const size of Object.keys(sizes).filter((s) => s !== "tiny")) {
        for (const [target, n] of Object.entries(sizes[size].monthly_usd)) {
          expect(
            groups.some((g) => g[1] === usd(n) && g[2].split(" and ").includes(target)),
            `${p}: ${size} on ${target} at ${usd(n)}`,
          ).toBe(true);
        }
      }
    }
  });

  it("quotes the smallest highly available size's lowest figure in the README", () => {
    const from = usd(Math.min(...Object.values(sizes.xsmall.monthly_usd)));
    expect(rd("README.md").toLowerCase()).toContain(`highly available from about ${from}`);
    for (const p of ["README.md", ...GUIDES]) {
      expect(rd(p), p).toContain(usd(sizes.tiny.monthly_usd.tiny));
    }
  });

  it("gives the front page each region's own figures", () => {
    expect(AWS_BASE.map((b) => b.id)).toEqual(regions);
    for (const b of AWS_BASE) {
      expect(b.one, b.name).toBe(estimates.monthly_usd.tiny.tiny[b.id]);
      const ha = Object.values(estimates.monthly_usd.xsmall).map((t) => t[b.id]);
      expect(b.ha, b.name).toBe(Math.min(...ha));
    }
  });
});
