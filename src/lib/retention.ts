// How long records are kept, in one place: the defaults, the bounds, and the
// windows a purge deletes (migration 20261222000000).
//
// Each kind of record (traces, audit events) has a CURRENT rule for what is
// written since `rulesFrom`, and an EARLIER rule for what was written before:
// an install that upgraded keeps its history under the rule it was written
// under, while new records follow the new default. The earlier rule is
//   null  the current rule applies to earlier records too
//   0     earlier records are kept until deleted (traces only)
//   N     earlier records are kept N days
//
// Client-safe: no server imports. The settings card, the Audit page and both
// purges read these.

export const TRACE_RETENTION_DEFAULT_DAYS = 7;
export const AUDIT_RETENTION_DEFAULT_DAYS = 30;
/** Query history (the query log, with its plans and suggestions): 7 days, up to 90. */
export const QUERY_HISTORY_RETENTION_DEFAULT_DAYS = 7;
export const QUERY_HISTORY_MAX_DAYS = 90;
/** The migration the query history rule arrives with, named when it is missing. */
export const QUERY_HISTORY_MIGRATION = "20261231010000";
/** The evidence floor: records behind an answer someone was given (EU AI Act Art. 26(6)). */
export const PROVENANCE_RETENTION_DEFAULT_DAYS = 183;
/**
 * How long a deleted account is kept, recoverable by an admin, before it is
 * permanently deleted; the sign-in page says it was deleted for as long
 * (migrations 20270101000000 and 20270102000000). 0 deletes at once, with no
 * recovery, and keeps nothing.
 */
export const DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS = 30;
export const DELETED_ACCOUNT_NOTICE_MIN_DAYS = 0;
/** The migration the deleted-account notice arrives with, named when it is missing. */
export const DELETED_ACCOUNT_MIGRATION = "20270101000000";

export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 365;
export const PROVENANCE_MAX_DAYS = 3650;

/** The audit event retention writes for what it removed (see the migration). */
export const AUDIT_PURGE_ACTION = "audit.retention_purge";

/** The migration the retention rules arrive with, named when it is missing. */
export const RETENTION_MIGRATION = "20261222000000";

const DAY_MS = 86_400_000;

/** One window a purge deletes: records created at or after `from` (when set) and before `until`. */
export type PurgeWindow = { from: string | null; until: string };

export type RetentionRule = {
  /** Days kept for records written since `rulesFrom`. */
  days: number;
  /** When the current rule began; null on settings that predate the split. */
  rulesFrom: string | null;
  /** The rule for records written before `rulesFrom` (see the header). */
  earlierDays: number | null;
};

/**
 * The windows a purge deletes under `rule` at `nowMs`.
 *
 * `floorDays` holds records longer, never shorter: the evidence behind an
 * answer is kept at least that long, so each cutoff is the EARLIER of the
 * rule's and the floor's (the earlier timestamp keeps rows longer).
 */
export function purgeWindows(
  rule: RetentionRule,
  nowMs: number,
  floorDays?: number,
): PurgeWindow[] {
  const cutoff = (days: number) => {
    const ms = nowMs - days * DAY_MS;
    return floorDays !== undefined && Number.isFinite(floorDays) && floorDays > 0
      ? Math.min(ms, nowMs - floorDays * DAY_MS)
      : ms;
  };
  const current = cutoff(rule.days);
  const from = rule.rulesFrom ? Date.parse(rule.rulesFrom) : NaN;
  if (!Number.isFinite(from) || rule.earlierDays === null) {
    return [{ from: null, until: new Date(current).toISOString() }];
  }
  const windows: PurgeWindow[] = [];
  if (current > from) {
    windows.push({ from: new Date(from).toISOString(), until: new Date(current).toISOString() });
  }
  if (rule.earlierDays > 0) {
    const until = Math.min(cutoff(rule.earlierDays), from);
    windows.push({ from: null, until: new Date(until).toISOString() });
  }
  return windows;
}

/** A number of days in words: "1 day", "30 days". */
export function daysWords(days: number): string {
  return `${days.toLocaleString()} ${days === 1 ? "day" : "days"}`;
}

/** The earlier rule in words, for the settings card. */
export function earlierRuleWords(earlierDays: number): string {
  return earlierDays === 0 ? "kept until deleted" : `kept ${daysWords(earlierDays)}`;
}

/**
 * Why a days value cannot be saved, or null when it can. Named for the field,
 * so the message stands on its own in a toast.
 */
export function retentionDaysProblem(
  label: string,
  value: string,
  max = RETENTION_MAX_DAYS,
  min = RETENTION_MIN_DAYS,
): string | null {
  const n = Number(value.trim());
  if (value.trim() === "" || !Number.isInteger(n) || n < min || n > max) {
    return `${label}: enter a whole number of days from ${min} to ${max.toLocaleString()}.`;
  }
  return null;
}

/** The query history rule (migration 20261231010000). */
export type QueryHistoryRule = {
  /** Days kept for rows written since `rulesFrom`. */
  days: number;
  /** When the rule began; null once it applies to every row. */
  rulesFrom: string | null;
};

/**
 * The windows a query-log purge deletes at `nowMs`.
 *
 * Rows written since the query history rule began follow it. Rows written
 * before it keep the trace rule they were written under (`trace`, the windows
 * purgeWindows gives for traces), cut off where the new rule begins: the
 * upgrade that brought the rule deletes nothing an install held. Once an
 * administrator applies the rule to every row (`rulesFrom` null), it is the
 * one window.
 */
export function queryHistoryPurgeWindows(
  rule: QueryHistoryRule,
  trace: PurgeWindow[],
  nowMs: number,
): PurgeWindow[] {
  const cutoff = nowMs - rule.days * DAY_MS;
  const from = rule.rulesFrom ? Date.parse(rule.rulesFrom) : NaN;
  if (!Number.isFinite(from)) return [{ from: null, until: new Date(cutoff).toISOString() }];
  const windows: PurgeWindow[] = [];
  if (cutoff > from) {
    windows.push({ from: new Date(from).toISOString(), until: new Date(cutoff).toISOString() });
  }
  for (const w of trace) {
    const until = Math.min(Date.parse(w.until), from);
    const start = w.from ? Date.parse(w.from) : null;
    if (start !== null && start >= until) continue;
    windows.push({ from: w.from, until: new Date(until).toISOString() });
  }
  return windows;
}
