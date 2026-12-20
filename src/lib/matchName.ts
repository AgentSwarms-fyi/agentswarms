/**
 * The one entry a written name means: exactly it, or the only one that differs
 * from it by case or spaces. Two that fit mean neither.
 */
export function matchName<T extends { name: string }>(
  entries: readonly T[],
  name: string,
): T | null {
  const exact = entries.find((e) => e.name === name);
  if (exact) return exact;
  const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const close = entries.filter((e) => plain(e.name) === plain(name));
  return close.length === 1 ? close[0] : null;
}
