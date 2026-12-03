// A link to a section that moved to a sub-page when its guide was split
// opens the section where it now is. The assistant's answers saved in past
// chats link to /docs/dashboard#trash; that address must keep working.
import { describe, expect, it } from "vitest";
import { DOCS_INDEX } from "@/components/docs/docsIndex";
import { DOCS_GROUPS } from "@/components/docs/docsNav";
import { movedSectionHref } from "@/components/docs/movedSections";

describe("a link to a section that moved", () => {
  it("opens the sub-page the section moved to", () => {
    expect(movedSectionHref("/docs/dashboard", "trash")).toBe("/docs/dashboard/trash#trash");
    expect(movedSectionHref("/docs/agents", "guardrails")).toBe(
      "/docs/agents/guardrails#guardrails",
    );
    expect(movedSectionHref("/docs/agents", "memory")).toBe(
      "/docs/agents/knowledge-and-memory#memory",
    );
    expect(movedSectionHref("/docs/swarms", "patterns")).toBe("/docs/swarms/patterns#patterns");
    expect(movedSectionHref("/docs/notebooks", "publish")).toBe(
      "/docs/notebooks/publishing#publish",
    );
    // A connector is drawn by <Connector>, not an H3, and the index reads it
    // too: the assistant has linked to /docs/data#c-snowflake.
    expect(movedSectionHref("/docs/data", "c-snowflake")).toBe(
      "/docs/data/connections#c-snowflake",
    );
    expect(movedSectionHref("/docs/data", "workbench")).toBe("/docs/data/workbench#workbench");
  });

  it("leaves a section that is still on the page where it is", () => {
    const overview = DOCS_INDEX.find((p) => p.route === "/docs/dashboard")!;
    for (const h of overview.headings) expect(movedSectionHref("/docs/dashboard", h.id)).toBeNull();
    // On the overview and on a sub-page both: the overview's own wins.
    expect(
      DOCS_INDEX.find((p) => p.route === "/docs/ontology/guide")?.headings.map((h) => h.id),
    ).toContain("graph");
    expect(movedSectionHref("/docs/ontology", "graph")).toBeNull();
  });

  it("leaves an unknown section, a page with no sub-pages, and no section alone", () => {
    expect(movedSectionHref("/docs/dashboard", "no-such-section")).toBeNull();
    expect(movedSectionHref("/docs/account", "trash")).toBeNull();
    expect(movedSectionHref("/docs/dashboard", "")).toBeNull();
    expect(movedSectionHref("/docs/no-such-page", "trash")).toBeNull();
  });

  // An id on the overview and on a sub-page is fine: the overview keeps it.
  // Only one on two sub-pages would leave the old address two places to go.
  it("never has to choose: no section id is on two sub-pages of one guide", () => {
    const families = new Map<string, string[]>();
    for (const g of DOCS_GROUPS)
      for (const item of g.items)
        if (item.parent) families.set(item.parent, [...(families.get(item.parent) ?? []), item.to]);
    expect(families.size).toBeGreaterThanOrEqual(4);
    for (const subs of families.values()) {
      const seen = new Map<string, string>();
      for (const route of subs) {
        const page = DOCS_INDEX.find((p) => p.route === route);
        expect(page, route).toBeDefined();
        for (const h of page!.headings) {
          expect(seen.get(h.id), `#${h.id} on ${route} and ${seen.get(h.id)}`).toBeUndefined();
          seen.set(h.id, route);
        }
      }
    }
  });
});
