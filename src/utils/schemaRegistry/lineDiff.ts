// Two definitions side by side: which lines stayed, which went, which came.
//
// Myers' difference algorithm over lines, then paired into rows: a run of
// removed lines beside the run of added lines that replaced it reads as a
// change. Pure; used by the schema page to compare any two versions.

export type DiffRow =
  | { kind: "same"; left: number; right: number; text: string }
  | { kind: "removed"; left: number; text: string }
  | { kind: "added"; right: number; text: string }
  | { kind: "changed"; left: number; right: number; before: string; after: string };

type Op = { op: "same" | "del" | "add"; a: number; b: number };

/** The shortest edit from `a` to `b`, as line operations (indexes from 0). */
function myers(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1))
          ? (v.get(k + 1) ?? 0)
          : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v.set(k, x);
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  trace.push(new Map(v));
  // Walk back through the trace.
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 2; d >= 0; d--) {
    const vd = trace[d]!;
    const k = x - y;
    const prevK =
      k === -d || (k !== d && (vd.get(k - 1) ?? -1) < (vd.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const prevX = vd.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ op: "same", a: x - 1, b: y - 1 });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ op: "add", a: x, b: y - 1 });
      else ops.push({ op: "del", a: x - 1, b: y });
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push({ op: "same", a: x - 1, b: y - 1 });
    x--;
    y--;
  }
  return ops.reverse();
}

/** The rows of a side-by-side comparison; line numbers count from 1. */
export function diffLines(before: string, after: string): DiffRow[] {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  const ops = myers(a, b);
  const rows: DiffRow[] = [];
  let i = 0;
  while (i < ops.length) {
    const o = ops[i]!;
    if (o.op === "same") {
      rows.push({ kind: "same", left: o.a + 1, right: o.b + 1, text: a[o.a]! });
      i++;
      continue;
    }
    const dels: Op[] = [];
    const adds: Op[] = [];
    while (i < ops.length && ops[i]!.op !== "same") {
      (ops[i]!.op === "del" ? dels : adds).push(ops[i]!);
      i++;
    }
    const pairs = Math.min(dels.length, adds.length);
    for (let j = 0; j < pairs; j++) {
      rows.push({
        kind: "changed",
        left: dels[j]!.a + 1,
        right: adds[j]!.b + 1,
        before: a[dels[j]!.a]!,
        after: b[adds[j]!.b]!,
      });
    }
    for (const d of dels.slice(pairs)) rows.push({ kind: "removed", left: d.a + 1, text: a[d.a]! });
    for (const ad of adds.slice(pairs))
      rows.push({ kind: "added", right: ad.b + 1, text: b[ad.b]! });
  }
  return rows;
}

/** How many lines each kind of row holds, for "3 added, 1 removed, 2 changed". */
export function diffSummary(rows: DiffRow[]): { added: number; removed: number; changed: number } {
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const r of rows) {
    if (r.kind === "added") added++;
    else if (r.kind === "removed") removed++;
    else if (r.kind === "changed") changed++;
  }
  return { added, removed, changed };
}
