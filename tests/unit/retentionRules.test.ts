// Retention in one place (migration 20261222000000).
//
// THE ASK. Traces kept 7 days and audit events 30 days by default, each up to a
// year. An install that upgrades takes the new rules for what it writes from
// then on; what it already holds stays under the rule it was written under
// (traces were kept for ever, audit events 365 days). Nothing is deleted by
// the upgrade itself.
//
// THE CONSEQUENCE FOR THE AUDIT CHAIN. New events then expire while older ones
// stay, so retention deletes from the middle of the hash chain, which the
// verifier used to call tampering. Retention now records each removal in the
// chain itself, and both verifiers (the database's and the off-box one) cross
// a gap only on that record.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { computeChainHash, verifyChain, type ChainEvent } from "@/lib/auditChain";
import {
  AUDIT_PURGE_ACTION,
  AUDIT_RETENTION_DEFAULT_DAYS,
  PROVENANCE_MAX_DAYS,
  RETENTION_MAX_DAYS,
  TRACE_RETENTION_DEFAULT_DAYS,
  earlierRuleWords,
  purgeWindows,
  retentionDaysProblem,
} from "@/lib/retention";

const read = (p: string) => readFileSync(p, "utf8");
const migration = read("supabase/migrations/20261222000000_retention_rules.sql");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-23T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * DAY).toISOString();
const ago = (iso: string) => Math.round((NOW - Date.parse(iso)) / DAY);

describe("the defaults the ask set", () => {
  it("keeps traces 7 days and audit events 30, each up to a year", () => {
    expect(TRACE_RETENTION_DEFAULT_DAYS).toBe(7);
    expect(AUDIT_RETENTION_DEFAULT_DAYS).toBe(30);
    expect(RETENTION_MAX_DAYS).toBe(365);
  });

  it("sets them in the database, with the bounds", () => {
    expect(migration).toContain("ALTER COLUMN trace_retention_days SET DEFAULT 7");
    expect(migration).toContain("ALTER COLUMN audit_retention_days SET DEFAULT 30");
    expect(migration).toContain("CHECK (trace_retention_days BETWEEN 1 AND 365)");
  });
});

describe("an install that upgrades", () => {
  it("records when the current rules began and the rule each kind had before", () => {
    expect(migration).toMatch(
      /SET retention_rules_from = now\(\),\s*earlier_trace_retention_days = trace_retention_days,\s*earlier_audit_retention_days = audit_retention_days\s*WHERE retention_rules_from IS NULL;/,
    );
  });

  it("moves only the old defaults: a window an admin chose stays chosen", () => {
    expect(migration).toContain(
      "UPDATE public.iam_settings SET trace_retention_days = 7 WHERE trace_retention_days = 0;",
    );
    expect(migration).toContain(
      "UPDATE public.iam_settings SET audit_retention_days = 30 WHERE audit_retention_days = 365;",
    );
    // A trace window past the new ceiling comes down for NEW records only; the
    // earlier column (copied first) keeps the longer value for the old ones.
    const copy = migration.indexOf("earlier_trace_retention_days = trace_retention_days");
    const clamp = migration.indexOf(
      "SET trace_retention_days = 365 WHERE trace_retention_days > 365",
    );
    expect(copy).toBeGreaterThan(-1);
    expect(clamp).toBeGreaterThan(copy);
  });

  it("deletes nothing on the day of the upgrade", () => {
    // Upgraded an hour ago; traces were kept for ever, audit 365 days.
    const rulesFrom = new Date(NOW - 3_600_000).toISOString();
    expect(purgeWindows({ days: 7, rulesFrom, earlierDays: 0 }, NOW)).toEqual([]);
    // Audit: only what the earlier rule already removed (older than 365 days).
    expect(
      purgeWindows({ days: 30, rulesFrom, earlierDays: 365 }, NOW).map((w) => ago(w.until)),
    ).toEqual([365]);
  });

  it("applies the new rule to new records and the earlier rule to the rest", () => {
    const rulesFrom = daysAgo(40);
    const [fresh, earlier] = purgeWindows({ days: 30, rulesFrom, earlierDays: 365 }, NOW);
    expect(fresh).toEqual({ from: rulesFrom, until: daysAgo(30) });
    expect(earlier).toEqual({ from: null, until: daysAgo(365) });
  });

  it("keeps earlier traces until deleted when that was their rule", () => {
    const rulesFrom = daysAgo(40);
    expect(purgeWindows({ days: 7, rulesFrom, earlierDays: 0 }, NOW)).toEqual([
      { from: rulesFrom, until: daysAgo(7) },
    ]);
  });

  it("applies the current rule to everything once an admin says so (earlier = null)", () => {
    expect(purgeWindows({ days: 7, rulesFrom: daysAgo(40), earlierDays: null }, NOW)).toEqual([
      { from: null, until: daysAgo(7) },
    ]);
  });

  it("never lets an earlier window reach into the records the current rule governs", () => {
    // Earlier rule shorter than the current one: still bounded by rulesFrom.
    const rulesFrom = daysAgo(3);
    const windows = purgeWindows({ days: 30, rulesFrom, earlierDays: 1 }, NOW);
    expect(windows).toEqual([{ from: null, until: rulesFrom }]);
  });

  it("holds evidence to the floor on both sides of the split", () => {
    const rulesFrom = daysAgo(200);
    const windows = purgeWindows({ days: 7, rulesFrom, earlierDays: 0 }, NOW, 183);
    expect(windows).toEqual([{ from: rulesFrom, until: daysAgo(183) }]);
  });
});

describe("the settings form", () => {
  it("names the field and the range when a value cannot be saved", () => {
    for (const bad of ["", "0", "366", "7.5", "abc"]) {
      expect(retentionDaysProblem("Audit log", bad)).toBe(
        "Audit log: enter a whole number of days from 1 to 365.",
      );
    }
    expect(retentionDaysProblem("Audit log", " 30 ")).toBeNull();
    expect(retentionDaysProblem("Answer evidence", "3650", PROVENANCE_MAX_DAYS)).toBeNull();
  });

  it("says the earlier rule in words", () => {
    expect(earlierRuleWords(0)).toBe("kept until deleted");
    expect(earlierRuleWords(365)).toBe("kept 365 days");
    expect(earlierRuleWords(1)).toBe("kept 1 day");
  });

  it("asks before a shorter window deletes, and before applying a rule to earlier records", () => {
    const card = read("src/components/admin/RetentionCard.tsx");
    expect(card).toContain('title: "Delete records past the shorter window?"');
    expect(card).toContain('actionLabel: "Save and delete"');
    expect(card).toContain('actionLabel: "Apply and delete"');
  });

  it("asks before applying to earlier records only when that deletes (UI test)", () => {
    // Earlier events kept 7 days, current rule 30: applying keeps them longer,
    // and the dialog used to say they would be deleted.
    const card = read("src/components/admin/RetentionCard.tsx");
    expect(card).toContain("deletes = rule !== null && (rule.days === 0 || rule.days > days);");
    // Earlier query history keeps to the trace rule: asked unless that is shorter.
    expect(card).toContain("deletes = saved.earlierTraces !== null || saved.traceDays > days;");
    const fn = card.slice(
      card.indexOf("const applyToEarlier"),
      card.indexOf("return (\n    <Card>"),
    );
    expect(fn.indexOf("if (deletes) {")).toBeLessThan(fn.indexOf("await confirmAsk({"));
  });
});

describe("one writer", () => {
  it("is the superadmin-only retention function, which audits each change", () => {
    const fn = code(read("src/utils/retention.functions.ts"));
    expect(fn).toContain("const guard = await requireSuperadmin(data.access_token);");
    expect(fn).toContain('action: "retention.settings.update"');
    expect(fn).toContain('traceDays: days(RETENTION_MAX_DAYS, "Traces and runs").optional()');
    expect(fn).toContain('provenanceDays: days(PROVENANCE_MAX_DAYS, "Answer evidence").optional()');
  });

  it("replaced the IAM trace field and the Audit page's own setter", () => {
    expect(code(read("src/utils/iam.functions.ts"))).not.toContain("trace_retention_days");
    expect(read("src/utils/audit.functions.ts")).not.toContain("auditSetRetention");
    const page = read("src/components/observability/AuditLog.tsx");
    expect(page).not.toContain("auditSetRetention");
    expect(page).toContain('search={{ tab: "settings" }}');
    expect(read("src/routes/_authenticated/admin.iam.tsx")).toContain(
      "<RetentionCard token={token} />",
    );
  });

  it("uses one default for the audit list and the purge (it was 14 there and 365 here)", () => {
    expect(code(read("src/utils/audit.functions.ts"))).toContain(
      "s?.audit_retention_days ?? AUDIT_RETENTION_DEFAULT_DAYS",
    );
    expect(code(read("src/utils/audit.server.ts"))).toContain(
      "settings?.audit_retention_days ?? AUDIT_RETENTION_DEFAULT_DAYS",
    );
  });
});

describe("the chain across what retention removes", () => {
  it("removes and records in one transaction, under the chain's lock, for the service role only", () => {
    const fn = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION public.audit_purge_events"),
    );
    expect(fn).toContain("PERFORM pg_advisory_xact_lock(hashtext('audit_events_chain'));");
    expect(fn).toContain("DELETE FROM public.audit_events");
    expect(fn).toContain("'audit.retention_purge',");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.audit_purge_events(uuid[], jsonb) FROM PUBLIC, anon, authenticated;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.audit_purge_events(uuid[], jsonb) TO service_role;",
    );
  });

  it("keeps the verifier's grants when its result type changes", () => {
    expect(migration).toContain("DROP FUNCTION IF EXISTS public.audit_chain_verify();");
    expect(migration).toContain(
      "RETURNS TABLE (checked bigint, first_broken_seq bigint, retention_gaps bigint)",
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.audit_chain_verify() FROM PUBLIC, anon;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.audit_chain_verify() TO authenticated, service_role;",
    );
  });

  /** A chain of `n` events from seq 1. */
  function chainOf(n: number): ChainEvent[] {
    const out: ChainEvent[] = [];
    let prev: string | null = null;
    for (let i = 1; i <= n; i++) {
      const e: ChainEvent = {
        chain_seq: i,
        user_id: `u${i}`,
        action: "test.action",
        resource_type: "thing",
        resource_name: `Thing ${i}`,
        detail: { i },
      };
      e.chain_hash = computeChainHash(prev, e);
      prev = e.chain_hash;
      out.push(e);
    }
    return out;
  }

  /** Append retention's record of removing `ranges` (each [lo, hi]). */
  function withRecord(events: ChainEvent[], all: ChainEvent[], ranges: [number, number][]) {
    const last = events[events.length - 1];
    const hashOf = (seq: number) => all.find((e) => Number(e.chain_seq) === seq)!.chain_hash!;
    const record: ChainEvent = {
      chain_seq: Number(last.chain_seq) + 1,
      user_id: null,
      action: AUDIT_PURGE_ACTION,
      resource_type: "audit_events",
      resource_name: "removed",
      detail: { removed: 1, ranges: ranges.map(([lo, hi]) => [lo, hi, hashOf(hi)]) },
    };
    record.chain_hash = computeChainHash(last.chain_hash ?? null, record);
    return [...events, record];
  }

  const without = (events: ChainEvent[], seqs: number[]) =>
    events.filter((e) => !seqs.includes(Number(e.chain_seq)));

  it("crosses a gap retention recorded", () => {
    const all = chainOf(10);
    const events = withRecord(without(all, [4, 5, 6]), all, [[4, 6]]);
    expect(verifyChain(events)).toEqual({ ok: true, checked: 8, retentionGaps: 1, earlierGaps: 0 });
  });

  it("crosses a gap two records cover between them", () => {
    const all = chainOf(10);
    let events = withRecord(without(all, [4, 5]), all, [[4, 5]]);
    events = withRecord(without(events, [6]), [...all, ...events], [[6, 6]]);
    expect(verifyChain(events)).toMatchObject({ ok: true, retentionGaps: 1 });
  });

  it("still calls a gap nobody recorded a deleted row", () => {
    const all = chainOf(10);
    expect(verifyChain(without(all, [5]))).toMatchObject({
      ok: false,
      firstBrokenSeq: 6,
      reason: "sequence-gap",
    });
  });

  it("does not let a record that covers only part of the gap stand for all of it", () => {
    const all = chainOf(10);
    const events = withRecord(without(all, [4, 5, 6]), all, [[4, 5]]);
    expect(verifyChain(events)).toMatchObject({ ok: false, firstBrokenSeq: 7 });
  });

  it("does not let a record with the wrong hash cover a deletion", () => {
    const all = chainOf(10);
    const events = without(all, [5]);
    const last = events[events.length - 1];
    const forged: ChainEvent = {
      chain_seq: 11,
      user_id: null,
      action: AUDIT_PURGE_ACTION,
      resource_type: "audit_events",
      resource_name: "removed",
      detail: { removed: 1, ranges: [[5, 5, "deadbeef"]] },
    };
    forged.chain_hash = computeChainHash(last.chain_hash ?? null, forged);
    expect(verifyChain([...events, forged])).toMatchObject({
      ok: false,
      firstBrokenSeq: 6,
      reason: "hash-mismatch",
    });
  });
});

// FOUND IN THE UI TEST: a real install reported "Chain BROKEN at sequence
// 821". Before retention recorded its removals it deleted ordinary events at a
// 7-day window while holding answer evidence 183 days, so gaps sat between
// evidence rows from September on, and the check stopped at the first one:
// nothing written since was checked at all.
describe("an install whose old retention already left gaps (20261223010000)", () => {
  const followUp = read("supabase/migrations/20261223010000_audit_chain_earlier_gaps.sql");
  const SINCE = "2026-12-13T07:56:38Z";

  function datedChain(n: number, writtenAt: (i: number) => string): ChainEvent[] {
    const out: ChainEvent[] = [];
    let prev: string | null = null;
    for (let i = 1; i <= n; i++) {
      const e: ChainEvent = {
        chain_seq: i,
        user_id: `u${i}`,
        action: "test.action",
        resource_type: "thing",
        resource_name: `Thing ${i}`,
        detail: { i },
        created_at: writtenAt(i),
      };
      e.chain_hash = computeChainHash(prev, e);
      prev = e.chain_hash;
      out.push(e);
    }
    return out;
  }
  const before = () => "2026-09-03T09:26:09Z";
  const drop = (events: ChainEvent[], seqs: number[]) =>
    events.filter((e) => !seqs.includes(Number(e.chain_seq)));

  it("counts an unrecorded gap among earlier events and checks every link after it", () => {
    const events = drop(datedChain(10, before), [3, 4, 7]);
    expect(verifyChain(events, { recordingSince: SINCE })).toEqual({
      ok: true,
      checked: 7,
      retentionGaps: 0,
      earlierGaps: 2,
    });
  });

  it("still finds an edit after an earlier gap", () => {
    const events = drop(datedChain(10, before), [3]);
    events[5] = { ...events[5], resource_name: "edited" };
    expect(verifyChain(events, { recordingSince: SINCE })).toMatchObject({
      ok: false,
      reason: "hash-mismatch",
    });
  });

  it("still calls an unrecorded gap among events written since a deleted row", () => {
    const events = drop(
      datedChain(10, (i) => (i <= 5 ? before() : "2026-12-20T10:00:00Z")),
      [3, 8],
    );
    expect(verifyChain(events, { recordingSince: SINCE })).toMatchObject({
      ok: false,
      firstBrokenSeq: 9,
      reason: "sequence-gap",
    });
  });

  it("does the same in the database, reading when recording began", () => {
    expect(followUp).toContain(
      "SELECT s.retention_rules_from INTO rules_from FROM public.iam_settings s LIMIT 1;",
    );
    expect(followUp).toMatch(
      /IF rules_from IS NOT NULL AND r\.created_at < rules_from THEN\s*-- [^\n]*\n\s*-- [^\n]*\n\s*earlier := earlier \+ 1;\s*prev_hash := r\.chain_hash;\s*prev_seq := r\.chain_seq;\s*CONTINUE;/,
    );
    expect(followUp).toContain(
      "RETURNS TABLE (checked bigint, first_broken_seq bigint, retention_gaps bigint, earlier_gaps bigint)",
    );
    expect(followUp).toContain(
      "GRANT EXECUTE ON FUNCTION public.audit_chain_verify() TO authenticated, service_role;",
    );
  });

  it("says what it could not check instead of folding it into intact", async () => {
    const { chainIntactMessage } = await import("@/lib/auditVerifyWords");
    expect(
      chainIntactMessage({
        checked: 25000,
        retentionGaps: 0,
        earlierGaps: 0,
        recordingSince: null,
      }),
    ).toBe(`Chain intact — ${(25000).toLocaleString()} events verified.`);
    const text = chainIntactMessage({
      checked: 3,
      retentionGaps: 1,
      earlierGaps: 2,
      recordingSince: SINCE,
    });
    expect(text).toContain("Chain intact — 3 events verified, across 1 gap retention recorded.");
    expect(text).toContain("2 gaps left by retention before ");
    expect(text).toContain(
      ", when it did not yet record what it removed, can't be checked; every link after them was.",
    );
  });

  it("labels retention's own records as Retention, not a deleted account", () => {
    const page = read("src/components/observability/AuditLog.tsx");
    expect(page).toMatch(
      /r\.action === AUDIT_PURGE_ACTION\s*\?\s*"Retention"\s*:\s*"deleted account"/,
    );
  });
});
