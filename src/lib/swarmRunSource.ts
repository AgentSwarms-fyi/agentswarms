/**
 * What started a server run. It is written after the swarm's name on the run
 * ("Refund triage (workflow)"), which is how Swarm Traces, Recent runs and the
 * Runs page say where a run came from: swarm_runs has no other column for it.
 * Until R639 there were only "api" and "schedule", so a workflow's swarm step
 * was named as a schedule and an evaluation or a notebook as an API key.
 */
export type SwarmRunSource = "api" | "schedule" | "workflow" | "evaluation" | "notebook";

/**
 * What a run that may not wait says at a human-approval step. Only an API key
 * and a schedule have a "Reject approvals" switch that lets the run park for a
 * person. A workflow step, an evaluation and a notebook always stop there, so
 * pointing them at that switch sent people to a setting their run does not
 * have (R640).
 */
export function approvalStopMessage(label: unknown, source: SwarmRunSource): string {
  const stopped = `Stopped at human-approval step "${String(label ?? "")}": this run has nobody to approve it.`;
  if (source === "api" || source === "schedule") {
    return (
      `${stopped} That is the safe default. To let this swarm wait for a real decision, turn ` +
      `off "Reject approvals" on the API key or schedule — the run will then park ` +
      `here and resume when someone approves it.`
    );
  }
  const who =
    source === "workflow"
      ? "A workflow's swarm step"
      : source === "evaluation"
        ? "A batch evaluation"
        : "A notebook's run_swarm";
  return (
    `${stopped} ${who} cannot wait for one. Remove the approval step from the swarm, or start ` +
    `it from an API key or a schedule with "Reject approvals" off.`
  );
}
