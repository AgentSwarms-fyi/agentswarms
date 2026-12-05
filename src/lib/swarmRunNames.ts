// What the Run panel calls each step (R604).
//
// Its event list and run details named steps by their internal id: "▶ start
// n_1796422278743_1", "✓ done n_1796422279813_2", for a swarm whose nodes say
// Researcher and Editor on the canvas (seen running the first-swarm tutorial
// on 8080). The swarm chat and the public embed already used the label.
//
// Two fresh Agent nodes are both called "Agent", so a label two steps share
// is followed by the step's output variable, which its card shows on the
// canvas: "Agent (out_13_2)". A step with no label goes by its kind, and one
// the swarm no longer has (deleted since the run) by its id.

type NamedNode = { id: string; data: { label?: unknown; kind?: unknown; outputVar?: unknown } };

export type StepNames = Readonly<Record<string, string>>;

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Each node's name for the run's events, by node id. */
export function stepNamesOf(nodes: readonly NamedNode[]): StepNames {
  const base = nodes.map((n) => text(n.data.label) || text(n.data.kind) || n.id);
  const count = new Map<string, number>();
  for (const b of base) count.set(b, (count.get(b) ?? 0) + 1);
  const out: Record<string, string> = {};
  nodes.forEach((n, i) => {
    const b = base[i];
    out[n.id] = (count.get(b) ?? 0) > 1 ? `${b} (${text(n.data.outputVar) || n.id})` : b;
  });
  return out;
}

/** The name of the step `nodeId`, or the id itself when the swarm no longer has it. */
export function stepName(names: StepNames | undefined, nodeId: string): string {
  return names?.[nodeId] ?? nodeId;
}
