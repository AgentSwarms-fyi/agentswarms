// A link to a section that has moved to one of its guide's sub-pages.
//
// When a long guide was split into an overview and sub-pages, its sections
// kept their ids but changed address: /docs/dashboard#trash is now
// /docs/dashboard/trash#trash. Links to the old address live on where this
// repo cannot edit them: the assistant's answers saved in past chats,
// bookmarks, other people's notes. Opened as they are, they land at the top
// of the overview with nothing to say the section went anywhere.
//
// The answer is read from the docs index (the headings each page really
// has) and the sidebar (which pages are a guide's sub-pages), so no list of
// moves is kept by hand and none can go stale.
import { DOCS_INDEX } from "./docsIndex";
import { DOCS_GROUPS } from "./docsNav";

/**
 * Where `#id` now lives when the page at `route` no longer has it, or null
 * when it is still here (or was never anywhere in the guide).
 */
export function movedSectionHref(route: string, id: string): string | null {
  const page = DOCS_INDEX.find((p) => p.route === route);
  if (page?.headings.some((h) => h.id === id)) return null;
  for (const group of DOCS_GROUPS) {
    for (const item of group.items) {
      if (item.parent !== route) continue;
      const sub = DOCS_INDEX.find((p) => p.route === item.to);
      if (sub?.headings.some((h) => h.id === id)) return `${item.to}#${id}`;
    }
  }
  return null;
}
