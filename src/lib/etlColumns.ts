// Which columns each node of a visual pipeline gives, worked out from the
// graph itself, so a column picker on a step two hops below a source has
// something to offer before any preview has run.
//
// What a node is KNOWN to give (its preview, or what a source picker saw when
// the table was picked) wins. Otherwise a transform's columns follow from its
// inputs and its own settings, the way the pandas engine produces them: a
// select keeps its list, a rename maps names, a derive adds one, an aggregate
// gives its group-by columns and aggregation names, a join gives both sides
// (a shared key once, other clashes as name_x and name_y). A SQL or Python
// step's output cannot be read from its settings, so it is unknown until a
// preview says.

import type { EtlGraph, EtlNode, EtlTransformConfig } from "@/utils/etl/codegen";

const uniq = (cols: string[]): string[] => [...new Set(cols)];

/** The columns a pandas merge gives: both sides, a shared key once, other clashes suffixed. */
function joinColumns(
  left: string[],
  right: string[],
  leftOn: string[],
  rightOn: string[],
): string[] {
  const shared = new Set(leftOn.filter((k, i) => rightOn[i] === k));
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  const clash = (c: string) => !shared.has(c) && leftSet.has(c) && rightSet.has(c);
  return uniq([
    ...left.map((c) => (clash(c) ? `${c}_x` : c)),
    ...right.filter((c) => !shared.has(c)).map((c) => (clash(c) ? `${c}_y` : c)),
  ]);
}

function transformColumns(node: EtlNode, inputs: { id: string; cols: string[] }[]): string[] {
  const c = node.config as EtlTransformConfig;
  const first = inputs[0]?.cols ?? [];
  switch (c.type) {
    case "select":
      return c.columns?.length ? [...c.columns] : first;
    case "rename":
      return first.map((col) => c.mapping?.[col] || col);
    case "derive":
      return c.column?.trim() ? uniq([...first, c.column.trim()]) : first;
    case "aggregate":
      return uniq([...(c.group_by ?? []), ...(c.aggs ?? []).map((a) => a.as).filter(Boolean)]);
    case "join": {
      const leftId =
        c.left_node && inputs.some((i) => i.id === c.left_node) ? c.left_node : inputs[0]?.id;
      const left = inputs.find((i) => i.id === leftId)?.cols ?? [];
      const right = inputs.find((i) => i.id !== leftId)?.cols ?? [];
      return joinColumns(left, right, c.left_on ?? [], c.right_on ?? []);
    }
    case "union":
      return uniq(inputs.flatMap((i) => i.cols));
    case "sql":
    case "python":
      return [];
    default:
      // filter, sort, dedupe, drop_nulls, fill_nulls, limit, quality_gate: the same columns.
      return uniq(inputs.flatMap((i) => i.cols));
  }
}

/**
 * Every node's columns: `known` where a preview or a picker said, else worked
 * out from upstream. A node whose columns cannot be worked out gets [].
 */
export function propagateColumns(
  graph: EtlGraph,
  known: Record<string, string[]>,
): Record<string, string[]> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const inputsOf = new Map<string, string[]>();
  for (const e of graph.edges) inputsOf.set(e.to, [...(inputsOf.get(e.to) ?? []), e.from]);
  const out: Record<string, string[]> = {};
  const visiting = new Set<string>();

  const resolve = (id: string): string[] => {
    if (out[id]) return out[id];
    const node = byId.get(id);
    if (!node) return [];
    if (known[id]?.length) return (out[id] = [...known[id]]);
    if (visiting.has(id)) return []; // a cycle: the canvas refuses it elsewhere
    visiting.add(id);
    const inputs = (inputsOf.get(id) ?? []).map((from) => ({ id: from, cols: resolve(from) }));
    visiting.delete(id);
    let cols: string[];
    if (node.kind === "source") cols = [];
    else if (node.kind === "target") cols = uniq(inputs.flatMap((i) => i.cols));
    else cols = transformColumns(node, inputs);
    return (out[id] = cols);
  };

  for (const n of graph.nodes) resolve(n.id);
  return out;
}

/**
 * The columns a source picker saw when its table was picked, kept on the
 * node so the next visit to the editor still knows them. The run ignores it.
 */
export function knownSourceColumns(node: EtlNode): string[] {
  const hint = (node.config as Record<string, unknown>).known_columns;
  return Array.isArray(hint) ? hint.filter((c): c is string => typeof c === "string") : [];
}
