// Walks and walls for the public pages' drawings: a line through the points
// given, its corners rounded, and how far along it each point lies. The
// drawings are plans, so every segment runs along one axis.

export type Point = readonly [x: number, y: number];

const n = (v: number) => +v.toFixed(1);

/** An SVG path through `points`, corners rounded by `r` where there is room. */
export function roundedPath(points: readonly Point[], r = 14): string {
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    const next = points[i + 1];
    if (!next) {
      d += `L${n(x)} ${n(y)}`;
      continue;
    }
    const [px, py] = points[i - 1];
    const before = Math.hypot(x - px, y - py);
    const after = Math.hypot(next[0] - x, next[1] - y);
    const c = Math.min(r, before / 2, after / 2);
    const from = [x - ((x - px) / before) * c, y - ((y - py) / before) * c];
    const to = [x + ((next[0] - x) / after) * c, y + ((next[1] - y) / after) * c];
    d += `L${n(from[0])} ${n(from[1])}Q${n(x)} ${n(y)} ${n(to[0])} ${n(to[1])}`;
  }
  return d;
}

/** How far along the walk each point is, from 0 to 1 (corners taken square). */
export function progress(points: readonly Point[]): number[] {
  const far = [0];
  for (let i = 1; i < points.length; i++) {
    far.push(
      far[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]),
    );
  }
  const whole = far[far.length - 1] || 1;
  return far.map((f) => f / whole);
}
