// What a node reads, kept in step with the arrows and the names (R603).
//
// An Agent or Output node dropped from the palette reads `input`, the value
// the run was started with. Drawing an edge into it added the upstream
// step's variable beside that default, and renaming the upstream step's
// Output variable afterwards left the old name behind, read as empty. So the
// first line anyone builds — Input → Agent → Agent → Output, then naming the
// steps — answered with its own question: the Output node gathered `input`
// and a name nothing set any more (measured on 8080: final output "How a heat
// pump works", from a run whose editor had written the explainer).

/** The inputs a palette node starts with: the value the run was started with. */
export const PALETTE_DEFAULT_INPUTS: readonly string[] = ["input"];

function names(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
}

/**
 * What a node reads once an edge from a step writing `srcVar` lands on it. A
 * node that nothing feeds yet and that still reads only the palette's default
 * reads the upstream step instead; otherwise the step is added beside what it
 * already reads.
 */
export function inputsAfterConnect(
  current: unknown,
  srcVar: string,
  targetHasIncoming: boolean,
): string[] {
  const existing = names(current);
  if (!srcVar || existing.includes(srcVar)) return existing;
  const untouchedDefault =
    existing.length === PALETTE_DEFAULT_INPUTS.length &&
    existing.every((n, i) => n === PALETTE_DEFAULT_INPUTS[i]);
  if (!targetHasIncoming && untouchedDefault) return [srcVar];
  return [...existing, srcVar];
}

type WiredNode = { id: string; data: { inputs?: unknown; outputVar?: unknown } };

/**
 * Every node's inputs after the step `producerId` renamed its output variable
 * from `from` to `to`, the producer's own included (a step that revises its
 * last value reads its own name). A reading of `from` is left alone when
 * another step also writes `from`, since it may mean that one. Nodes that do
 * not change are returned as they were.
 */
export function renameVarInInputs<N extends WiredNode>(
  nodes: readonly N[],
  producerId: string,
  from: string,
  to: string,
): N[] {
  if (!from || !to || from === to) return [...nodes];
  const otherWriter = nodes.some((n) => n.id !== producerId && n.data.outputVar === from);
  if (otherWriter) return [...nodes];
  return nodes.map((n) => {
    const inputs = names(n.data.inputs);
    if (!inputs.includes(from)) return n;
    const renamed = inputs.map((x) => (x === from ? to : x));
    const deduped = renamed.filter((x, i) => renamed.indexOf(x) === i);
    return { ...n, data: { ...n.data, inputs: deduped } };
  });
}
