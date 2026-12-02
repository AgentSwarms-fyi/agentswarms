// The name a workflow step or a swarm node is given from what it was set to
// run: a notebook, a pipeline, an agent.
//
// FOUND FROM THE UI. The step or node took the whole name of what was picked,
// and those names run long (a notebook's title had no limit; an agent's is up
// to 120 characters), so one pick put a name across the canvas. The name it
// is given now is at most 20 characters, with "…" where it was cut. Somebody
// can still type a longer one, up to the step's or node's own limit.

/** The longest name a step or node is given from what it was set to run. */
export const AUTO_LABEL_MAX = 20;

/** `name` as a starting label: at most 20 characters, "…" where it was cut. */
export function autoLabel(name: string): string {
  const chars = Array.from(name.trim());
  if (chars.length <= AUTO_LABEL_MAX) return chars.join("");
  return `${chars
    .slice(0, AUTO_LABEL_MAX - 1)
    .join("")
    .trimEnd()}…`;
}
