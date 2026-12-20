import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BOUNDARIES,
  DUTIES,
  HOSTING,
  JOURNEY,
  PARTIES,
  REVIEW,
  SHARED,
  dutyOwner,
  reviewChecklist,
  type Hosting,
} from "../../src/lib/securityPage";

const read = (p: string) => readFileSync(p, "utf8");
const hostings = Object.keys(HOSTING) as Hosting[];

// The security page quotes what the software does and says (2026-12-20). It
// may look like anything; what it quotes is held to the code here.
describe("what the security page shows is what the code does", () => {
  it("walks one request through every wall, in order", () => {
    expect(JOURNEY.map((s) => s.ring)).toEqual(BOUNDARIES.map((_, i) => i));
  });

  it("quotes the page policy the app sends", () => {
    expect(JOURNEY[0].proof).toContain("script-src 'self' 'nonce-…'");
    expect(read("serverSecurityHeaders.mjs")).toContain("script-src 'self' 'nonce-${NONCE_SLOT}'");
  });

  it("quotes the database's refusal of an ended session", () => {
    const sql = read("supabase/migrations/20261225000000_reject_ended_session_tokens.sql");
    const [code, detail] = JOURNEY[1].proof.split(": ");
    expect(sql).toContain(`RAISE EXCEPTION '${code}'`);
    expect(sql).toContain(`DETAIL = '${detail}'`);
  });

  it("names an address the sandboxes' list starts with", () => {
    expect(JOURNEY[3].proof).toContain("pypi.org");
    expect(read("deploy/notebooks/egress/allowed_domains.default")).toMatch(/^\.pypi\.org$/m);
  });

  it("describes the audit chain as the trigger writes it", () => {
    expect(JOURNEY[5].proof).toBe("chain_hash = sha256(previous | this entry)");
    const sql = read("supabase/migrations/20260762000000_audit_hash_chain.sql");
    expect(sql).toMatch(/chain_hash := encode\(\s*sha256\(/);
    expect(sql).toContain("COALESCE(prev_hash, 'genesis')");
  });

  it("keeps the promises about fixes: images scanned weekly, dependencies watched", () => {
    expect(read(".github/workflows/image-scan.yml")).toMatch(/cron: "\d+ \d+ \* \* [0-6]"/);
    expect(read(".github/dependabot.yml")).toContain("interval: weekly");
  });

  it("sends a report where SECURITY.md says to send it", () => {
    const to = read("src/routes/security.tsx").match(/mailto:([^?"]+)/)?.[1];
    expect(read("SECURITY.md")).toContain(`Email **${to}**`);
  });
});

describe("the responsibility is shared, and the customer's part never empties", () => {
  it("gives each duty to one of the three, however it is hosted", () => {
    for (const h of hostings) {
      for (const d of DUTIES) expect(Object.keys(PARTIES)).toContain(dutyOwner(d, h));
    }
  });

  it("moves duties to the provider as more of it is bought, and never ours or access", () => {
    const of = (h: Hosting, p: string) =>
      DUTIES.filter((d) => dutyOwner(d, h) === p).map((d) => d.id);
    expect(of("own", "provider")).toEqual([]);
    expect(of("machines", "provider").length).toBeGreaterThan(0);
    expect(of("managed", "provider").length).toBeGreaterThan(of("machines", "provider").length);
    for (const h of hostings) {
      expect(of(h, "agentswarms")).toEqual(of("own", "agentswarms"));
      expect(of(h, "you")).toEqual(expect.arrayContaining(["people", "keys", "data", "updates"]));
    }
  });

  it("says what each of the three does about every shared control", () => {
    for (const row of SHARED) {
      expect(row.you && row.provider && row.agentswarms, row.name).toBeTruthy();
    }
  });

  it("says the same in SECURITY.md", () => {
    const md = read("SECURITY.md");
    for (const row of SHARED)
      expect(md, row.name).toMatch(new RegExp(`^\\| ${row.name} +\\|`, "m"));
    expect(md).toContain("Well-Architected");
  });
});

describe("the review goes round", () => {
  it("learns, assesses, improves and continues, and the last step starts it again", () => {
    expect(REVIEW.map((r) => r.id)).toEqual(["learn", "assess", "improve", "continue"]);
    expect(REVIEW[3].tasks.join(" ")).toContain("Go back to Learn");
    expect(REVIEW[1].tasks[0]).toContain("Well-Architected");
  });

  it("copies every task of every step as a checklist", () => {
    const list = reviewChecklist();
    for (const r of REVIEW) {
      expect(list).toContain(`## ${r.name}`);
      for (const t of r.tasks) expect(list).toContain(`- [ ] ${t}`);
    }
  });
});
