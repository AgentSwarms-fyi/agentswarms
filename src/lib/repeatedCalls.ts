// A tool call that failed, made again word for word.
//
// FOUND BY TESTERS: a model sent the same invalid ontology query seven times in
// one turn, 25 seconds and a full prompt each, and then gave up with nothing.
// One repeat is worth making, since a timeout may pass. After that the answer
// will be the same, so the call is not made and the model is told to change it;
// and if it does it once more, the turn moves on to the answer.

export const RUNS_OF_A_FAILING_CALL = 2;
export const REFUSALS_BEFORE_ANSWERING = 2;

export type RepeatedCalls = {
  /** What to answer instead of running it, or null to run it. */
  refusal(name: string, args: string): string | null;
  /** How a call that ran ended. */
  ran(name: string, args: string, ok: boolean, result: string): void;
  /** True once the model has been told and went on regardless. */
  stuck(): boolean;
};

/** The same call whatever the order or spacing of its JSON. */
function keyOf(name: string, args: string): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, sorted(x)]),
          )
        : v;
  try {
    return `${name}:${JSON.stringify(sorted(JSON.parse(args || "{}")))}`;
  } catch {
    return `${name}:${args}`;
  }
}

export function repeatedCalls(): RepeatedCalls {
  const failed = new Map<string, { runs: number; last: string }>();
  let refused = 0;
  return {
    refusal(name, args) {
      const f = failed.get(keyOf(name, args));
      if (!f || f.runs < RUNS_OF_A_FAILING_CALL) return null;
      refused += 1;
      return JSON.stringify({
        error:
          `Not run: this exact call already failed ${f.runs} times. Change its arguments, use ` +
          "another tool, or tell the user what you could not find out.",
        last_error: f.last.slice(0, 600),
      });
    },
    ran(name, args, ok, result) {
      const key = keyOf(name, args);
      if (ok) failed.delete(key);
      else failed.set(key, { runs: (failed.get(key)?.runs ?? 0) + 1, last: result });
    },
    stuck: () => refused >= REFUSALS_BEFORE_ANSWERING,
  };
}
