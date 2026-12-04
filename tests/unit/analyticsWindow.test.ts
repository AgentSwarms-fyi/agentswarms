// R598: the Analytics page read 30 days of calls while its spend chart
// offered 6 months and any custom range, so every older week drew at $0; and
// its latency card said "p50" over a mean. These hold the window it reads,
// the window each figure covers, and the gap a capped read must leave.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  KPI_DAYS,
  analyticsLoadSince,
  chartGapNote,
  coverageOf,
  covers,
  customRangeEnd,
  kpiQualifier,
  kpiWindowStart,
  lastDays,
  loadWindowLabel,
  meanLatencyMs,
  needsReload,
  spendBuckets,
} from "@/lib/analyticsWindow";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const iso = (d: Date) => d.toISOString();
const row = (
  d: Date,
  cost = 1,
  extra: Partial<{ latency_ms: number; agent_name: string }> = {},
) => ({
  created_at: iso(d),
  cost_usd: cost,
  tokens_in: 10,
  tokens_out: 5,
  latency_ms: extra.latency_ms ?? 100,
  agent_name: extra.agent_name ?? "a",
});

describe("the window the page reads", () => {
  it("covers the cards: the last 30 days, or the month when it began earlier", () => {
    expect(kpiWindowStart(at(2026, 12, 4, 12))).toEqual(at(2026, 11, 4, 12));
    // On the 31st, the month started more than 30 days ago: MTD needs it.
    expect(kpiWindowStart(at(2026, 12, 31, 10))).toEqual(at(2026, 12, 1));
  });

  it("reaches back to a 6-month chart instead of stopping at 30 days", () => {
    const now = at(2026, 12, 4, 12);
    const sixMonths = at(2026, 6, 4, 12);
    expect(analyticsLoadSince(sixMonths, now)).toEqual(sixMonths);
  });

  it("still covers the cards when the chart shows only a day", () => {
    const now = at(2026, 12, 4, 12);
    expect(analyticsLoadSince(at(2026, 12, 3, 12), now)).toEqual(kpiWindowStart(now));
  });

  it("reads again only when the view needs older calls than it has", () => {
    const loaded = at(2026, 11, 4);
    expect(needsReload(null, loaded)).toBe(true);
    expect(needsReload(loaded, at(2026, 6, 4))).toBe(true);
    expect(needsReload(loaded, loaded)).toBe(false);
    expect(needsReload(loaded, at(2026, 12, 3))).toBe(false);
  });

  it("names the header's window from the read, not from the chart", () => {
    const now = at(2026, 12, 4, 12);
    expect(loadWindowLabel(at(2026, 11, 4, 12), now)).toBe("the last 30 days");
    expect(loadWindowLabel(at(2026, 6, 4, 12), now)).toBe("the time since Jun 4, 2026");
  });
});

describe("what a capped read can vouch for", () => {
  const t0 = at(2026, 11, 20, 9);
  const rows = [row(at(2026, 12, 1)), row(t0), row(at(2026, 11, 25))];

  it("a complete read covers everything", () => {
    expect(covers(coverageOf(rows, true), at(2000, 1, 1))).toBe(true);
  });

  it("a capped read covers only what is newer than its oldest row", () => {
    const c = coverageOf(rows, false);
    expect(c).toEqual({ complete: false, oldestMs: t0.getTime() });
    expect(covers(c, t0.getTime() + 1)).toBe(true);
    // A call in the same millisecond as the oldest row may be missing.
    expect(covers(c, t0)).toBe(false);
    expect(covers(c, at(2026, 11, 1))).toBe(false);
  });

  it("a capped read with no rows covers nothing", () => {
    expect(covers(coverageOf([], false), at(2026, 12, 4))).toBe(false);
  });
});

describe("each figure over its own window", () => {
  const now = at(2026, 12, 4, 12);
  const rows = [
    row(at(2026, 12, 1), 1, { latency_ms: 100, agent_name: "recent" }),
    row(at(2026, 11, 20), 1, { latency_ms: 200, agent_name: "recent" }),
    row(at(2026, 7, 1), 50, { latency_ms: 9000, agent_name: "old" }),
  ];

  it("the 30-day cards leave out what a longer chart loaded", () => {
    const last30 = lastDays(rows, KPI_DAYS, now);
    expect(last30.map((r) => r.agent_name)).toEqual(["recent", "recent"]);
    expect(new Set(last30.map((r) => r.agent_name)).size).toBe(1);
  });

  it("latency is the mean, as the card now says", () => {
    expect(meanLatencyMs([{ latency_ms: 100 }, { latency_ms: 200 }, { latency_ms: 900 }])).toBe(
      400,
    );
    expect(meanLatencyMs([])).toBe(0);
  });
});

describe("the custom range keeps its last day", () => {
  const now = at(2026, 12, 4, 12);

  it("ends at the end of the picked day, not its midnight", () => {
    const end = customRangeEnd(at(2026, 12, 3), now);
    expect(end.getDate()).toBe(3);
    expect(end.getHours()).toBe(23);
    expect(end.getTime()).toBe(at(2026, 12, 4).getTime() - 1);
  });

  it("stops at now for today, and is now with no end picked", () => {
    expect(customRangeEnd(at(2026, 12, 4), now)).toEqual(now);
    expect(customRangeEnd(undefined, now)).toEqual(now);
  });
});

describe("the spend chart", () => {
  const range = { start: at(2026, 6, 1), end: at(2026, 12, 4, 12), granularity: "week" as const };

  it("draws older weeks from their calls once the read reaches them", () => {
    const rows = [row(at(2026, 7, 8, 12), 7), row(at(2026, 12, 2, 12), 3)];
    const buckets = spendBuckets(rows, range, { complete: true });
    const total = buckets.reduce((a, b) => a + (b.cost ?? 0), 0);
    expect(total).toBe(10);
    expect(buckets.find((b) => b.cost === 7)).toBeDefined();
    expect(buckets.every((b) => b.cost !== null)).toBe(true);
  });

  it("leaves the weeks a capped read did not reach blank, not $0", () => {
    const oldest = at(2026, 11, 18, 12);
    const rows = [row(oldest, 2), row(at(2026, 12, 2, 12), 3)];
    const buckets = spendBuckets(rows, range, { complete: false, oldestMs: oldest.getTime() });
    const july = buckets.find(
      (b) => b.ts <= at(2026, 7, 8).getTime() && b.ts + 7 * 86_400_000 > at(2026, 7, 8).getTime(),
    );
    expect(july?.cost).toBeNull();
    // The week holding the oldest row is only partly loaded: blank too.
    const partial = buckets.find(
      (b) => b.ts <= oldest.getTime() && b.ts + 7 * 86_400_000 > oldest.getTime(),
    );
    expect(partial?.cost).toBeNull();
    // Every whole week after it is drawn.
    const last = buckets[buckets.length - 1];
    expect(last.cost).toBe(3);
    expect(buckets.filter((b) => b.cost !== null).every((b) => b.ts > oldest.getTime())).toBe(true);
  });

  it("counts a call only inside the range", () => {
    const rows = [row(at(2026, 5, 30), 100), row(at(2026, 6, 2), 1)];
    const buckets = spendBuckets(rows, range, { complete: true });
    expect(buckets.reduce((a, b) => a + (b.cost ?? 0), 0)).toBe(1);
  });

  it("leaves out a call from earlier in the range's first, partial week", () => {
    // Wednesday Jun 3: its week began Monday Jun 1, before the range did.
    const midWeek = { ...range, start: at(2026, 6, 3, 12) };
    const rows = [row(at(2026, 6, 2, 12), 100), row(at(2026, 6, 4, 12), 1)];
    const buckets = spendBuckets(rows, midWeek, { complete: true });
    expect(buckets[0].cost).toBe(1);
  });

  it("buckets by day and by hour with one bucket per step", () => {
    const day = spendBuckets(
      [],
      { start: at(2026, 11, 4, 12), end: at(2026, 12, 4, 12), granularity: "day" },
      { complete: true },
    );
    expect(day).toHaveLength(31);
    const hour = spendBuckets(
      [],
      { start: at(2026, 12, 3, 12), end: at(2026, 12, 4, 12), granularity: "hour" },
      { complete: true },
    );
    expect(hour).toHaveLength(25);
  });
});

describe("what the page says about a short read", () => {
  const now = at(2026, 12, 4, 12);

  it("the cards say nothing when their window is whole", () => {
    expect(kpiQualifier({ complete: true }, now, 120)).toBeNull();
    expect(
      kpiQualifier({ complete: false, oldestMs: at(2026, 6, 1).getTime() }, now, 5000),
    ).toBeNull();
  });

  it("the cards say how far back they reach when the read stopped short", () => {
    const note = kpiQualifier(
      { complete: false, oldestMs: at(2026, 11, 28, 9).getTime() },
      now,
      5000,
    );
    expect(note).toContain("5,000");
    expect(note).toContain("Nov 28");
    expect(note).toContain("not the whole 30 days");
  });

  it("the chart says where its blank begins", () => {
    expect(chartGapNote({ complete: true }, at(2026, 6, 4), 10)).toBeNull();
    const note = chartGapNote(
      { complete: false, oldestMs: at(2026, 11, 18).getTime() },
      at(2026, 6, 4),
      5000,
    );
    expect(note).toContain("Nov 18");
    expect(note).toContain("blank");
  });
});

describe("the Analytics page uses the window (R598)", () => {
  const src = readFileSync("src/routes/_authenticated/analytics.tsx", "utf8").replace(/\s+/g, " ");

  it("reads from the window the view needs, not a fixed 30 days", () => {
    expect(src).toContain(
      "const wantedSince = useMemo(() => analyticsLoadSince(rangeStart, new Date()), [rangeStart]);",
    );
    expect(src).toContain("const sinceDate = since.toISOString();");
    expect(src).not.toContain("subDays(new Date(), 30).toISOString()");
    expect(src).toContain(
      "if (!needsReload(loadedSince, wantedSince)) return; void load(wantedSince);",
    );
  });

  it("lets only the latest read land", () => {
    expect(src.match(/if \(seq !== loadSeq\.current\) return;/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("computes the 30-day cards and donuts from the last 30 days", () => {
    expect(src).toContain("const last30 = lastDays(traces, KPI_DAYS, now);");
    expect(src).toContain("const totalTokensIn = last30.reduce(");
    expect(src).toContain("const avgLatency = meanLatencyMs(last30);");
    expect(src).toContain("const activeAgents = new Set(last30.map((t) => t.agent_name)).size;");
    expect(src.match(/lastDays\(traces, KPI_DAYS, new Date\(\)\)\.forEach/g)?.length).toBe(2);
  });

  it("draws a gap where the read stops and says so", () => {
    expect(src).toContain(
      "spendBuckets(traces, { start: rangeStart, end: rangeEnd, granularity }, coverage)",
    );
    expect(src).toContain("connectNulls={false}");
    expect(src).toContain("chartGapNote(coverage, rangeStart, traces.length)");
  });

  it("labels the latency card as the mean it is", () => {
    expect(src).not.toContain("p50");
    expect(src).toContain('subtext="mean across all models, last 30 days"');
  });

  it("keeps a custom range's last day", () => {
    expect(src).toContain("end = customRangeEnd(customRange?.to, now);");
  });
});
