// The Status filters of Traces and Swarm traces, and how each is read from the
// address, so Monitoring → Overview can open a tab on exactly the rows it
// counted: "1 AI call failed in the last 24 hours" opens
// /traces?status=error&range=1d, not 1,000 calls over 90 days to search by eye.
//
// The values are the rows' own `status` column, the one the Overview counts
// with `.eq("status", …)`, so the list and the count it came from agree.

/** `execution_traces.status`: what a call ended as. */
export const TRACE_STATUSES = ["error", "cancelled", "success"] as const;
export type TraceStatus = (typeof TRACE_STATUSES)[number];

export const TRACE_STATUS_LABELS: Record<TraceStatus, string> = {
  error: "Failed",
  cancelled: "Stopped",
  success: "Succeeded",
};

/** Traces' date ranges; the default is the widest. */
export const TRACE_RANGES = ["1d", "7d", "30d", "90d"] as const;
export type TraceRange = (typeof TRACE_RANGES)[number];
export const DEFAULT_TRACE_RANGE: TraceRange = "90d";

/** `swarm_runs.status`: where a run is. */
export const RUN_STATUSES = ["error", "suspended", "running", "success"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  error: "Failed",
  suspended: "Waiting for an approval",
  running: "Running",
  success: "Succeeded",
};

function oneOf<T extends string>(values: readonly T[], v: unknown): T | undefined {
  return typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T) : undefined;
}

export type TraceSearch = { status?: TraceStatus; range?: TraceRange };

/**
 * Traces' address. An unknown value reads as no filter, never an empty list.
 *
 * Every key is returned, `undefined` when unknown: the router lays what this
 * returns over the raw address, so a key left out keeps its raw value. Found
 * on 8080: `?status=bogus` left the Status menu blank over "0 of the 1,000
 * loaded traces match".
 */
export function traceSearchFrom(s: Record<string, unknown>): TraceSearch {
  return { status: oneOf(TRACE_STATUSES, s.status), range: oneOf(TRACE_RANGES, s.range) };
}

export type RunSearch = { status?: RunStatus };

/** Swarm traces' address, read as Traces' is: every key, `undefined` when unknown. */
export function runSearchFrom(s: Record<string, unknown>): RunSearch {
  return { status: oneOf(RUN_STATUSES, s.status) };
}

/** What Swarm traces' title counts, filtered or not. */
export function runNoun(status: RunStatus | undefined): { one: string; many: string } {
  switch (status) {
    case "error":
      return { one: "failed swarm run", many: "failed swarm runs" };
    case "suspended":
      return {
        one: "swarm run waiting for an approval",
        many: "swarm runs waiting for an approval",
      };
    case "running":
      return { one: "swarm run still running", many: "swarm runs still running" };
    case "success":
      return { one: "successful swarm run", many: "successful swarm runs" };
    default:
      return { one: "swarm run", many: "swarm runs" };
  }
}

/** Swarm traces with nothing to list: filtered, it says so, not "run a swarm". */
export function runsEmptyText(status: RunStatus | undefined): string {
  switch (status) {
    case "error":
      return "No swarm run failed in the last 30 days.";
    case "suspended":
      return "No swarm run begun in the last 30 days is waiting for an approval.";
    case "running":
      return "No swarm run begun in the last 30 days is still running.";
    case "success":
      return "No swarm run succeeded in the last 30 days.";
    default:
      return "No swarm runs yet. Execute a swarm from the Swarms canvas to see traces here.";
  }
}
