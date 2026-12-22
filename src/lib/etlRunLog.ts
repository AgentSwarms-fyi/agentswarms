// A pipeline run's log before there is one.

/**
 * What the log says before its first line. FOUND BY THE TEST TEAM (2026-12-22):
 * "(no output captured)" stood there for the 40 seconds a sandbox took to
 * start, which read as a run that had hung or lost its log.
 */
export function noLogsYet(
  run: { status: string; started_at: string | null; created_at: string } | undefined,
  now: number,
): string {
  if (!run || !["running", "queued", "retrying"].includes(run.status))
    return "(no output captured)";
  if (run.status === "queued") return "Waiting for a free place to run…";
  if (run.status === "retrying") return "Waiting to try again…";
  const s = Math.max(0, Math.round((now - Date.parse(run.started_at ?? run.created_at)) / 1000));
  return `Starting the sandbox… (${s} s)\nThe pipeline's own lines appear here once it is up, usually within a minute.`;
}
