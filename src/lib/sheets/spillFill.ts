/**
 * What lies behind a text that runs on over its empty neighbours: every cell
 * it crosses keeps its own fill, as in Excel. Undefined when none has one.
 *
 * FOUND ON THE PAGE (2026-12-22): a rule shading whole rows left white holes.
 * "Returned", a little wider than its column, ran on over the empty note beside
 * it and painted that cell plain, over the rule's colour.
 *
 * `crossed` is every cell under the text, its own included, from left to right.
 */
export function spillFill(crossed: { width: number; bg?: string }[]): string | undefined {
  if (!crossed.some((cell) => cell.bg)) return undefined;
  let at = 0;
  const bands = crossed.map(({ width, bg }) => {
    const from = at;
    at += width;
    return `${bg ?? "var(--background)"} ${from}px ${at}px`;
  });
  return `linear-gradient(to right, ${bands.join(", ")})`;
}
