// Retention purge for the high-volume observability tables. Driven off the
// shared 60s scheduler tick (see runCronPass), self-throttled to hourly.
//
// Controlled by iam_settings (migration 20261222000000, rules in
// src/lib/retention.ts):
//   trace_retention_days          days to keep what is written since
//                                 retention_rules_from (1-365, default 7)
//   earlier_trace_retention_days  the rule for what was written before it:
//                                 0 = kept until deleted, NULL = the current
//                                 rule applies to it too
// The rule covers execution_traces and swarm_runs; swarm_run_steps goes with
// its run (ON DELETE CASCADE). The query log has its own rule since migration
// 20261231010000 (query_history_retention_days, 1-90, default 7); the rows it
// held before that keep the trace rule they were written under, and its plans
// and suggestions (query_log_insights) go with their query.
//
// An install that upgraded keeps its history under the rule it was written
// under (traces were kept for ever by default), while new traces follow the
// new default. Nothing an install already held is deleted by the upgrade.
//
// EVIDENCE IS HELD LONGER. A trace carrying a decision_id is not telemetry: it
// is the record behind an answer someone was given, and deleting it empties
// that answer's passport while leaving the decision pointing at nothing. Those
// rows are kept for at least iam_settings.provenance_retention_days (default
// 183 -- the EU AI Act Article 26(6) six-month deployer floor), so a shorter
// trace window trims the noise without destroying the evidence. The floor
// never SHORTENS retention: where the ordinary window is longer, it wins.
//
// Deletes are batched by id rather than issued as one unbounded statement, so a
// long-dormant instance with a huge backlog is cleared in bounded chunks
// instead of one giant, lock-holding transaction that could time out.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  PROVENANCE_RETENTION_DEFAULT_DAYS,
  QUERY_HISTORY_MAX_DAYS,
  QUERY_HISTORY_RETENTION_DEFAULT_DAYS,
  RETENTION_MIGRATION,
  TRACE_RETENTION_DEFAULT_DAYS,
  purgeWindows,
  queryHistoryPurgeWindows,
  type PurgeWindow,
  type QueryHistoryRule,
  type RetentionRule,
} from "@/lib/retention";

const PURGE_INTERVAL_MS = 60 * 60 * 1000; // hourly
const DELETE_BATCH = 1000;
let lastPurge = 0;
let warnedMissing = false;

type PurgedTable = "execution_traces" | "swarm_runs" | "query_log" | "decisions";

/**
 * Delete the rows of `table` inside `window`, in bounded id batches. Returns
 * the count.
 *
 * `carriesDecision` splits execution_traces by whether a row is part of some
 * answer's provenance, so the two halves can expire on different clocks.
 */
async function purgeWindow(table: PurgedTable, window: PurgeWindow, carriesDecision?: boolean) {
  let removed = 0;
  for (;;) {
    // decisions (20260848000000) is not in the generated types.
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let q = (supabaseAdmin.from(table as any) as any)
      .select("id")
      .lt("created_at", window.until)
      .limit(DELETE_BATCH);
    /* eslint-enable @typescript-eslint/no-explicit-any */
    if (window.from) q = q.gte("created_at", window.from);
    // Only execution_traces has decision_id; the split applies to traces only.
    if (carriesDecision !== undefined && table === "execution_traces") {
      q = carriesDecision ? q.not("decision_id", "is", null) : q.is("decision_id", null);
    }
    const { data, error } = await q;
    if (error) {
      console.warn(`[trace-retention] ${table} read failed:`, error.message);
      break;
    }
    if (!data || data.length === 0) break;
    const ids = (data as { id: string }[]).map((r) => r.id);
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const { error: delErr } = await (supabaseAdmin.from(table as any) as any)
      .delete()
      .in("id", ids);
    if (delErr) {
      console.warn(`[trace-retention] ${table} delete failed:`, delErr.message);
      break;
    }
    removed += ids.length;
    if (data.length < DELETE_BATCH) break;
  }
  return removed;
}

async function purgeEach(
  table: PurgedTable,
  windows: PurgeWindow[],
  carriesDecision?: boolean,
): Promise<number> {
  let removed = 0;
  for (const w of windows) removed += await purgeWindow(table, w, carriesDecision);
  return removed;
}

/** The trace rule as stored, or null when the settings could not be read. */
async function readTraceRule(): Promise<{ rule: RetentionRule; floorDays: number } | null> {
  // The retention columns arrive with migration 20261222000000.
  const { data: settings, error } = await supabaseAdmin
    .from("iam_settings")
    .select(
      "trace_retention_days, provenance_retention_days, retention_rules_from, earlier_trace_retention_days",
    )
    .limit(1)
    .maybeSingle();
  if (error) {
    // Before the migration the columns are missing: purge nothing rather than
    // apply a rule the install never had (traces were kept for ever then).
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn(
        `[trace-retention] purge skipped: the retention settings could not be read (${error.message}). If they are missing, apply migration ${RETENTION_MIGRATION}.`,
      );
    }
    return null;
  }
  const days = Number(settings?.trace_retention_days ?? TRACE_RETENTION_DEFAULT_DAYS);
  if (!Number.isFinite(days) || days <= 0) return null;
  const earlier = settings?.earlier_trace_retention_days;
  return {
    rule: {
      days,
      rulesFrom: settings?.retention_rules_from ?? null,
      earlierDays: earlier === null || earlier === undefined ? null : Number(earlier),
    },
    floorDays: Number(settings?.provenance_retention_days ?? PROVENANCE_RETENTION_DEFAULT_DAYS),
  };
}

/**
 * The query history rule as stored, or null where it is not (before migration
 * 20261231010000): the query log then keeps to the trace rule, as it did.
 */
async function readQueryHistoryRule(): Promise<QueryHistoryRule | null> {
  const { data, error } = await supabaseAdmin
    .from("iam_settings")
    .select("query_history_retention_days, query_history_rules_from")
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const days = Number(data.query_history_retention_days ?? QUERY_HISTORY_RETENTION_DEFAULT_DAYS);
  if (!Number.isFinite(days) || days <= 0) return null;
  return {
    days: Math.min(days, QUERY_HISTORY_MAX_DAYS),
    rulesFrom: data.query_history_rules_from ?? null,
  };
}

/**
 * Purge execution traces, swarm runs and the query log beyond their retention
 * windows. Best-effort: never throws (the scheduler treats a rejection as a
 * warning, but there's no reason to surface one).
 */
export async function purgeTraces(force = false): Promise<{ traces: number; runs: number }> {
  const now = Date.now();
  if (!force && now - lastPurge < PURGE_INTERVAL_MS) return { traces: 0, runs: 0 };
  lastPurge = now;

  try {
    const read = await readTraceRule();
    if (!read) return { traces: 0, runs: 0 };
    const telemetry = purgeWindows(read.rule, now);
    const evidence = purgeWindows(read.rule, now, read.floorDays);

    const traces =
      (await purgeEach("execution_traces", telemetry, false)) +
      (await purgeEach("execution_traces", evidence, true));
    const runs = await purgeEach("swarm_runs", telemetry);
    // The query log keeps to its own rule, and the rows written before that
    // rule to the trace windows they were written under.
    const history = await readQueryHistoryRule();
    await purgeEach(
      "query_log",
      history ? queryHistoryPurgeWindows(history, telemetry, now) : telemetry,
    );

    // Decisions expire with the evidence they point at, never before it: a
    // decision row whose chain had been deleted would render as an answer with
    // no reads at all, which reads as "it used no data" rather than "the record
    // is gone". Same windows as the evidence, so the two disappear together.
    // Batched like the rest (it used to be one unbounded DELETE).
    await purgeEach("decisions", evidence);

    return { traces, runs };
  } catch (e) {
    console.warn("[trace-retention] purge failed:", e instanceof Error ? e.message : String(e));
    return { traces: 0, runs: 0 };
  }
}
