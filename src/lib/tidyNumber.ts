// A number as a person would write it (R656).
//
// Sums and medians computed in floating point carry noise in their last
// digits: 429.00880000000006, 1043887.0149999963. Shown as they come, a value
// reads like a bug. Twelve significant digits keep every digit a real value
// has and drop that noise.

/** At most 12 significant digits, no trailing zeros. Non-finite values pass through. */
export function tidyNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

/** A result cell's text: numbers tidied, everything else as String() gives it. */
export function cellText(v: unknown): string {
  if (typeof v === "number") return tidyNumber(v);
  return String(v ?? "");
}
