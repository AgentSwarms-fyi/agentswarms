// What POST /api/swarm/run tells its caller about a run, and what its
// callback carries (R643).
//
// FOUND IN R643, reading the API guide against the handler. A run that parks at
// an approval step returns status "suspended", and its `output` is `pending`:
// the text waiting for a person's decision. The synchronous path checked only
// for "error", so it answered 200 { output: <that draft>, runId }: an
// unapproved draft, in the exact shape of a finished answer. The idempotency
// record stored it as completed, so a retry got the draft again. The async
// path put the same draft in the callback's `output`, under the event
// "swarm.run.completed". An approval step exists to stop text leaving before a
// person has read it; both paths sent it out.
//
// Nothing here imports the server, so the branch table is tested directly.
import type { SwarmRunCallback } from "@/utils/swarmWebhook.server";

/** What the executor hands back for a run (ExecuteResult's public half). */
export type RunOutcome = {
  status: "success" | "error" | "suspended";
  output: string;
  error: string | null;
  runId: string | null;
};

/** The callback's X-AgentSwarms-Event, by how the run ended. */
export const RUN_EVENT = {
  completed: "swarm.run.completed",
  suspended: "swarm.run.suspended",
} as const;

/**
 * Said to the caller of a run that parked. Nothing sends what the run produces
 * after the decision, so this does not promise it.
 */
export const PARKED_MESSAGE =
  "The run is parked at an approval step, waiting for a person's decision. " +
  "What it produces after the decision is not sent to this caller: open the run on Swarm Traces. " +
  'To have runs from this key end at an approval step instead, turn on "Reject approvals" on the key.';

export type SyncReply = {
  status: 200 | 202 | 400;
  body: Record<string, unknown>;
  /** How the idempotency record ends: a failed one may be retried, a completed one is replayed. */
  record: "completed" | "failed";
};

/** The synchronous answer for a run. A parked run never carries its draft. */
export function syncReply(r: RunOutcome): SyncReply {
  if (r.status === "error") {
    return { status: 400, body: { error: r.error, runId: r.runId }, record: "failed" };
  }
  if (r.status === "suspended") {
    return {
      status: 202,
      body: { status: "suspended", runId: r.runId, error: PARKED_MESSAGE },
      // Completed, so a retry is told the same thing about the same run. Left
      // in progress, as the async path used to, a retry answered 409 "still in
      // progress" for as long as the record was kept, decided or not.
      record: "completed",
    };
  }
  return { status: 200, body: { output: r.output, runId: r.runId }, record: "completed" };
}

/** The callback for an async run. A parked run's `output` is empty. */
export function callbackFor(
  r: RunOutcome,
  swarmId: string,
): { event: string; payload: SwarmRunCallback } {
  if (r.status === "suspended") {
    return {
      event: RUN_EVENT.suspended,
      payload: { runId: r.runId, status: "suspended", output: "", error: PARKED_MESSAGE, swarmId },
    };
  }
  return {
    event: RUN_EVENT.completed,
    payload: { runId: r.runId, status: r.status, output: r.output, error: r.error, swarmId },
  };
}

/**
 * The HTTP status for a replayed idempotent reply. A stored parked reply is
 * replayed as it was first answered, 202, not as a finished 200.
 */
export function replayStatus(body: unknown): 200 | 202 {
  return body && typeof body === "object" && (body as { status?: unknown }).status === "suspended"
    ? 202
    : 200;
}
