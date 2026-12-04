/**
 * A heading's words, without its hover "#" link.
 *
 * Every H2 and H3 carries a small anchor so a reader can copy the section's
 * address. The page's contents (the row under the title and the "On this
 * page" rail) list headings by their text, and an element's textContent
 * includes that anchor, so every entry read "Limits#". The anchor is marked
 * with data-heading-anchor and skipped here.
 */
type HeadingNode = {
  textContent: string | null;
  hasAttribute?: (name: string) => boolean;
};

export const HEADING_ANCHOR_ATTR = "data-heading-anchor";

export function headingText(el: { childNodes: ArrayLike<HeadingNode> }): string {
  let text = "";
  for (const node of Array.from(el.childNodes)) {
    if (typeof node.hasAttribute === "function" && node.hasAttribute(HEADING_ANCHOR_ATTR)) continue;
    text += node.textContent ?? "";
  }
  return text.trim();
}
