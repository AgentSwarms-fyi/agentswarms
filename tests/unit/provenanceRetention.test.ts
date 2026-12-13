// Retention must not quietly destroy the evidence behind an answer.
//
// THE HAZARD. Retention was already configurable and knew nothing about what
// it deleted. Setting trace_retention_days to 30 removed traces that carried a
// decision_id -- the record behind an answer someone was given -- leaving the
// decision row pointing at nothing and its passport empty. Nobody would see
// that happen; they would just find, months later, that the evidence was gone.
//
// THE RULE. A row carrying a decision_id is held for at least
// provenance_retention_days (default 183: the EU AI Act Article 26(6)
// six-month deployer floor). The floor never SHORTENS retention -- where the
// ordinary window is longer, the longer window wins.
//
// These are asserted on the FILTERS actually sent to the database, because the
// bug this prevents is a missing filter, not a wrong number.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { PROVENANCE_RETENTION_DEFAULT_DAYS, purgeWindows } from "@/lib/retention";

const migration = readFileSync(
  "supabase/migrations/20260849000000_provenance_retention.sql",
  "utf8",
);
const retention = readFileSync("src/utils/observability/retention.server.ts", "utf8");
const audit = readFileSync("src/utils/audit.server.ts", "utf8");

/** Strip comments: the prose in these files names every symbol asserted on. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");

describe("the floor", () => {
  it("is a setting with the six-month default, not a hard-coded constant", () => {
    // An operator outside the EU AI Act's scope must be able to lower it, and
    // one keeping technical documentation to Article 18's ten years must be
    // able to raise it. What they cannot do is destroy evidence by accident.
    expect(migration).toMatch(/provenance_retention_days integer NOT NULL DEFAULT 183/);
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS");
  });

  it("says in the database what the number means", () => {
    // The next person to read this column should not have to guess why 183.
    expect(migration).toMatch(/COMMENT ON COLUMN public\.iam_settings\.provenance_retention_days/);
    expect(migration).toMatch(/Article 26\(6\)/);
  });
});

describe("trace purge", () => {
  it("splits the table by whether a row is evidence", () => {
    const c = code(retention);
    expect(c).toContain('q.not("decision_id", "is", null)');
    expect(c).toContain('q.is("decision_id", null)');
    // Both halves purged, on their own clocks.
    expect(c).toContain('purgeEach("execution_traces", telemetry, false)');
    expect(c).toContain('purgeEach("execution_traces", evidence, true)');
    expect(c).toContain("const evidence = purgeWindows(read.rule, now, read.floorDays);");
  });

  it("takes the EARLIER cutoff, so a longer window is never shortened", () => {
    // The subtle one. Comparing day counts and taking the larger would be
    // equivalent here, but comparing timestamps and taking the earlier is what
    // actually means "keep longer" — and it stays correct if either input
    // changes shape. Asserted on the windows the purge is given.
    const now = Date.parse("2026-12-13T00:00:00Z");
    const day = 86_400_000;
    const at = (w: { until: string }) => (now - Date.parse(w.until)) / day;
    const rule = { rulesFrom: null, earlierDays: null };
    expect(purgeWindows({ ...rule, days: 7 }, now, 183).map(at)).toEqual([183]);
    expect(purgeWindows({ ...rule, days: 365 }, now, 183).map(at)).toEqual([365]);
    expect(purgeWindows({ ...rule, days: 7 }, now).map(at)).toEqual([7]);
  });

  it("expires decisions with their evidence, never before it", () => {
    // A decision whose chain was deleted renders as an answer with no reads --
    // indistinguishable from an answer that genuinely read nothing. They go
    // together or not at all, and in batches like the rest.
    expect(code(retention)).toContain('await purgeEach("decisions", evidence);');
  });

  it("defaults to the floor when the setting is absent", () => {
    expect(code(retention)).toContain(
      "settings?.provenance_retention_days ?? PROVENANCE_RETENTION_DEFAULT_DAYS",
    );
    expect(PROVENANCE_RETENTION_DEFAULT_DAYS).toBe(183);
  });
});

describe("audit purge", () => {
  it("holds evidence rows to the floor and ordinary rows to the window", () => {
    const c = code(audit);
    // Two sets of windows, each with its own cutoff AND its own decision_id filter.
    expect(c).toContain("...purgeWindows(rule, now).map((w) => ({ ...w, withDecision: false }))");
    expect(c).toContain(
      "...purgeWindows(rule, now, floorDays).map((w) => ({ ...w, withDecision: true }))",
    );
    expect(c).toMatch(
      /w\.withDecision \? q\.not\("decision_id", "is", null\) : q\.is\("decision_id", null\)/,
    );
  });

  it("archives exactly what it deletes", () => {
    // Archiving a different set than the purge removes would lose rows with no
    // trace of the loss. Each batch read is archived, then exactly those ids
    // are removed.
    const c = code(audit);
    const drain = c.slice(c.indexOf("const drain = async"), c.indexOf("for (const w of windows)"));
    const archived = drain.indexOf('console.log("audit-archive " + JSON.stringify(row))');
    const removed = drain.indexOf('rpc("audit_purge_events"');
    expect(archived).toBeGreaterThan(-1);
    expect(removed).toBeGreaterThan(archived);
    expect(drain).toContain("_ids: batch.map((r) => String(r.id))");
  });

  it("still refuses to delete what it could not archive", () => {
    // Pre-existing guarantee; the rewrite must not have dropped it. A failed
    // read returns before anything is removed, and stops the whole purge.
    const c = code(audit);
    const drain = c.slice(c.indexOf("const drain = async"), c.indexOf("for (const w of windows)"));
    expect(drain.indexOf("if (readErr)")).toBeLessThan(drain.indexOf('rpc("audit_purge_events"'));
    expect(c).toContain("if (!ok) return;");
  });
});
