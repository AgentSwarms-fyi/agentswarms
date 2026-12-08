// The runtime's session limits, decided in one place (R644).
//
// startSession leaves the limits to its caller. The Developer workspace
// checked them; the published-notebook endpoint (POST /api/notebook/run) did
// not, so every call through an nbk_ key started another batch sandbox past
// "Max sessions / user" and "Max sessions (total)". Both now ask this.
//
// Pure: the counts are read by the caller, so the rule is tested directly.

export type SessionFigures = {
  /** The user's live sessions, services excluded. */
  live: number;
  /** Every live session on the instance, services excluded. */
  liveTotal: number;
  maxSessionsPerUser: number;
  maxSessionsTotal: number;
};

export type SessionCapRefusal = { error: "user_limit" | "at_capacity"; message: string };

/**
 * Why a new session may not start, or null when it may.
 *
 * `who` is who is told: the signed-in user in the workspace, or a published
 * notebook's caller, whose sessions are its owner's.
 */
export function sessionCapRefusal(
  f: SessionFigures,
  who: "workspace" | "api",
): SessionCapRefusal | null {
  if (f.live >= f.maxSessionsPerUser) {
    return {
      error: "user_limit",
      message:
        who === "workspace"
          ? `You already have ${f.maxSessionsPerUser} live runtime sessions (the per-user limit). ` +
            `Stop one under "Running kernels" in the Developer workspace, then try again.`
          : `This notebook's owner already has ${f.maxSessionsPerUser} live runtime sessions ` +
            `(the per-user limit). Retry when one of them finishes.`,
    };
  }
  if (f.liveTotal >= f.maxSessionsTotal) {
    return {
      error: "at_capacity",
      message: "The runtime is at capacity right now — try again shortly.",
    };
  }
  return null;
}
