// The Node.js versions this project supports, said the same way everywhere.
//
// The floor was Node 20.19. Node 20 reached end of life in April 2026, and
// supabase-js 2.117 no longer starts on it without a WebSocket transport
// ("Node.js detected but native WebSocket not found"), so CI's Node 20 leg
// failed on every pull request. The floor is now 22.13: the lockfile's
// eslint-visitor-keys needs ^22.13 (Vite 7 needs 22.12), and CI tests every
// supported LTS line, 22, 24 and 26.
//
// The same number is written in six places, and a floor that is claimed in
// one and tested in another is how a supported range turns into a guess.
// These tests keep them together.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const pkg = JSON.parse(read("package.json")) as { engines: { node: string } };
const lock = JSON.parse(read("package-lock.json")) as {
  packages: Record<string, { engines?: { node?: string } }>;
};

const FLOOR = pkg.engines.node.replace(/^>=\s*/, "");

/** The verify job's Node versions, as CI lists them. */
function ciMatrix(): string[] {
  const ci = read(".github/workflows/ci.yml");
  const job = ci.slice(ci.indexOf("\n  verify:"), ci.indexOf("\n  e2e:"));
  const line = job.match(/^\s*node: \[([^\]]*)\]/m);
  expect(line, "the verify job lists its Node versions").not.toBeNull();
  return line![1].split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
}

const major = (v: string) => Number(v.split(".")[0]);

describe("the supported Node.js versions", () => {
  it("start at a floor written as >=MAJOR.MINOR in package.json", () => {
    expect(pkg.engines.node).toMatch(/^>=\d+\.\d+$/);
    expect(FLOOR).toBe("22.13");
  });

  it("are tested from that floor up, in CI", () => {
    const versions = ciMatrix();
    expect(versions[0]).toBe(FLOOR);
    expect(versions.map(major)).toEqual([...versions.map(major)].sort((a, b) => a - b));
    // Every line from the floor's up to the newest LTS, none skipped.
    expect(versions.map(major)).toEqual([22, 24, 26]);
  });

  it("no longer include Node 20, which is end of life", () => {
    expect(ciMatrix().some((v) => major(v) < 22)).toBe(false);
  });

  it("are the same in the lockfile's copy of package.json", () => {
    expect(lock.packages[""].engines?.node).toBe(pkg.engines.node);
  });

  it("are what the README, the install guide and the setup scripts say", () => {
    // The README's badge: "node ≥22.13", with ≥ URL-encoded.
    expect(read("README.md")).toContain(`badge/node-%E2%89%A5${FLOOR}-`);
    const install = read("docs/INSTALL.md");
    expect(install).toContain(`\`${FLOOR}+\``);
    expect(install).toContain(`(LTS ≥${FLOOR})`);
    expect(install).not.toMatch(/20\.19/);
    for (const script of ["scripts/setup.sh", "scripts/setup-selfhosted.sh", "scripts/setup.ps1"]) {
      expect(read(script), script).toContain(`Node.js ${FLOOR}+ is required`);
    }
  });
});
