// A list a form takes as text: "client, account", or one value per line.
//
// R687: each of these fields showed its parsed list joined again, so the text
// on screen was rebuilt on every keystroke. A comma or a new line typed at the
// end parsed to an empty item, was dropped, and vanished before the next value
// could be typed; so did a space at the end of a word, so "credit note" could
// not be typed from left to right. The text now stays as typed, and the list is
// what is saved. R689 found the same field in five more forms and moved this
// out of the ontology editor.

export type ListSeparator = "," | "\n";

/** One empty list for every field with nothing saved, so it is the same list each render. */
export const NO_ITEMS: readonly string[] = Object.freeze([]);

/**
 * The items in `text`: split, trimmed, empty ones dropped, each passed through
 * `normalize` when given (a cell range is upper-cased), at most `max`.
 */
export function parseList(
  text: string,
  sep: ListSeparator,
  max?: number,
  normalize?: (item: string) => string,
): string[] {
  const items = text
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (normalize ? normalize(s) : s));
  return max === undefined ? items : items.slice(0, max);
}

/** How a saved list is written out in the field. */
export function listText(list: readonly string[], sep: ListSeparator): string {
  return list.join(sep === "," ? ", " : "\n");
}

export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * The text to show for `list`: what was typed while it still says the same
 * list, so a separator or a space at the end stays on screen, or the list
 * written out when it changed some other way (an undo, a reload, a rename).
 */
export function textForList(
  typed: string,
  list: readonly string[],
  sep: ListSeparator,
  max?: number,
  normalize?: (item: string) => string,
): string {
  return sameList(parseList(typed, sep, max, normalize), list) ? typed : listText(list, sep);
}
