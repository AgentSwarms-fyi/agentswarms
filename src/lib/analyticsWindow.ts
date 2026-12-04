// Which calls the Analytics page reads, and what each of its figures may
// claim about them (R598).
//
// FOUND IN R598: the page read the last 30 days of traces and nothing else,
// while the Spend over time card offered 6 months and any custom range. Every
// week before the 30 days was drawn at $0, so a six-month view of an account
// that had spent steadily all year showed five months of nothing, and said
// nothing about why. The cards beside it had the opposite problem waiting:
// they summed whatever was loaded, so loading more for the chart would have
// quietly turned "Total tokens" and "Active agents" into six-month figures
// under a 30-day label.
//
// So the page now reads the window the view needs, each figure filters to its
// own window, and a read that stops at its row ceiling says where its data
// starts instead of drawing the missing weeks as zero. The latency card also
// said "p50" over a mean; it says mean now, which is what it computes.

import { format, startOfDay, startOfHour, startOfMonth, startOfWeek, subDays } from "date-fns";

/** The cards and the two donuts describe this many days. */
export const KPI_DAYS = 30;

export type Granularity = "hour" | "day" | "week";

/**
 * The earliest moment a card reads: the month so far (Spend MTD) and the
 * last 30 days (everything else), whichever starts first. On the 31st the
 * month began more than 30 days ago.
 */
export function kpiWindowStart(now: Date): Date {
  const month = startOfMonth(now);
  const days = subDays(now, KPI_DAYS);
  return month.getTime() < days.getTime() ? month : days;
}

/** Where the page's read must start: the chart's range or the cards', whichever is earlier. */
export function analyticsLoadSince(chartStart: Date, now: Date): Date {
  const kpi = kpiWindowStart(now);
  return chartStart.getTime() < kpi.getTime() ? chartStart : kpi;
}

/**
 * Whether the page must read again: nothing read yet, or the view now needs
 * calls from before where the last read started. A shorter range keeps what
 * is loaded, since every figure filters to its own window.
 */
export function needsReload(loadedSince: Date | null, wantedSince: Date): boolean {
  return loadedSince === null || loadedSince.getTime() > wantedSince.getTime();
}

/**
 * How far back the rows on hand are whole. The read is newest-first and
 * stops at a row ceiling, so when it stops early every call newer than the
 * oldest row loaded is present, and nothing at or before it can be vouched
 * for (another call in the same millisecond may be missing).
 */
export type Coverage = { complete: true } | { complete: false; oldestMs: number | null };

export function coverageOf(rows: { created_at: string }[], complete: boolean): Coverage {
  if (complete) return { complete: true };
  let oldest: number | null = null;
  for (const r of rows) {
    const t = new Date(r.created_at).getTime();
    if (oldest === null || t < oldest) oldest = t;
  }
  return { complete: false, oldestMs: oldest };
}

/** True when every call from `start` on is among the rows on hand. */
export function covers(c: Coverage, start: Date | number): boolean {
  if (c.complete) return true;
  if (c.oldestMs === null) return false;
  const s = typeof start === "number" ? start : start.getTime();
  return s > c.oldestMs;
}

/** The rows from `days` before `now`, for the cards and donuts that say "last 30 days". */
export function lastDays<T extends { created_at: string }>(
  rows: T[],
  days: number,
  now: Date,
): T[] {
  const since = subDays(now, days).getTime();
  return rows.filter((r) => new Date(r.created_at).getTime() >= since);
}

/** The mean latency in whole milliseconds, 0 for no rows. A mean, not a median: the card says so. */
export function meanLatencyMs(rows: { latency_ms: number }[]): number {
  if (rows.length === 0) return 0;
  return Math.round(rows.reduce((a, r) => a + Number(r.latency_ms), 0) / rows.length);
}

/**
 * The custom range's end. A date picked in the calendar is that day's
 * midnight, so ending there dropped the whole last day from "Dec 1 – Dec 3".
 */
export function customRangeEnd(to: Date | undefined, now: Date): Date {
  if (!to) return now;
  const end = new Date(startOfDay(to).getTime() + 86_400_000 - 1);
  return end.getTime() > now.getTime() ? now : end;
}

export type SpendBucket = {
  date: string;
  ts: number;
  /** null when the read does not reach back to this bucket: unknown, not $0. */
  cost: number | null;
  tokens: number | null;
};

const BUCKET_FORMAT: Record<Granularity, string> = {
  hour: "MMM d HH:00",
  day: "MMM dd",
  week: "'W'ww MMM d",
};

function bucketStart(d: Date, g: Granularity): Date {
  return g === "hour"
    ? startOfHour(d)
    : g === "day"
      ? startOfDay(d)
      : startOfWeek(d, { weekStartsOn: 1 });
}

function nextBucket(d: Date, g: Granularity): Date {
  // By calendar, not by a fixed number of milliseconds: a day or week that
  // crosses a clock change is 23 or 25 hours long.
  const n = new Date(d);
  if (g === "hour") n.setHours(n.getHours() + 1);
  else if (g === "day") n.setDate(n.getDate() + 1);
  else n.setDate(n.getDate() + 7);
  return n;
}

/**
 * Spend per bucket over [start, end]. A bucket the read does not wholly
 * reach is null, so the chart leaves a gap there instead of a $0 that would
 * read as "nothing was spent".
 */
export function spendBuckets(
  rows: { created_at: string; cost_usd: number | string; tokens_in: number; tokens_out: number }[],
  range: { start: Date; end: Date; granularity: Granularity },
  coverage: Coverage,
): SpendBucket[] {
  const { start, end, granularity } = range;
  const buckets: SpendBucket[] = [];
  const index = new Map<number, SpendBucket>();
  for (
    let b = bucketStart(start, granularity);
    b.getTime() <= end.getTime();
    b = nextBucket(b, granularity)
  ) {
    const known = covers(coverage, b);
    const bucket: SpendBucket = {
      date: format(b, BUCKET_FORMAT[granularity]),
      ts: b.getTime(),
      cost: known ? 0 : null,
      tokens: known ? 0 : null,
    };
    buckets.push(bucket);
    index.set(bucket.ts, bucket);
  }
  const startMs = start.getTime();
  const endMs = end.getTime();
  for (const r of rows) {
    const t = new Date(r.created_at).getTime();
    if (t < startMs || t > endMs) continue;
    const bucket = index.get(bucketStart(new Date(t), granularity).getTime());
    if (!bucket || bucket.cost === null || bucket.tokens === null) continue;
    bucket.cost += Number(r.cost_usd);
    bucket.tokens += r.tokens_in + r.tokens_out;
  }
  return buckets;
}

/** The sentence under the cards when their window is cut short, or null when it is whole. */
export function kpiQualifier(c: Coverage, now: Date, fetched: number): string | null {
  if (covers(c, kpiWindowStart(now))) return null;
  const from =
    !c.complete && c.oldestMs !== null ? format(new Date(c.oldestMs), "MMM d, HH:mm") : null;
  return from
    ? `Only the most recent ${fetched.toLocaleString()} calls are loaded, back to ${from}: the figures below cover those, not the whole 30 days.`
    : `The figures below cover only the ${fetched.toLocaleString()} calls loaded, not the whole 30 days.`;
}

/** The chart's note when its range reaches back past what is loaded, or null. */
export function chartGapNote(c: Coverage, chartStart: Date, fetched: number): string | null {
  if (covers(c, chartStart)) return null;
  if (c.complete || c.oldestMs === null) return "Spend for this range is not loaded.";
  return `Only the most recent ${fetched.toLocaleString()} calls are loaded, back to ${format(new Date(c.oldestMs), "MMM d")}: the chart leaves the time before that blank.`;
}

/** What the header's count is over: the read's own window. */
export function loadWindowLabel(since: Date, now: Date): string {
  const thirty = subDays(now, KPI_DAYS).getTime();
  if (Math.abs(since.getTime() - thirty) < 60_000) return "the last 30 days";
  return `the time since ${format(since, "MMM d, yyyy")}`;
}
