// R568: the assistant's handbook text holds the words of lists given as props.
//
// FOUND writing R567's docs: the new sentence under "Totals row" on /docs/bi
// never reached the assistant. scripts/build-docs-text.mjs kept only the
// title, label and caption of a self-closing element, so every <FieldList>,
// <Steps> and <CardGrid> (97 of them) was missing, and the twelve connector
// sections on /docs/data, each drawn by a <Connector>, were missing outright.
// A section made only of a list was dropped, being empty.
import { describe, expect, it } from "vitest";

import { DOCS_INDEX } from "@/components/docs/docsIndex";
import { buildDocsIndex, searchDocs } from "@/lib/docsSearch";
import { DOCS_TEXT } from "@/utils/assistant/docsText.server";

const section = (route: string, id: string) =>
  DOCS_TEXT.find((s) => s.route === route && s.id === id);

describe("a field list", () => {
  it("is read as each field's name and what it says", () => {
    const more = section("/docs/bi", "fields-more");
    expect(more?.heading).toBe("More values, column titles and totals");
    expect(more?.text).toContain("Totals row: On by default.");
    expect(more?.text).toContain("Column title: Each table column's style button");
    // The sentence R567 added there, which is how this was found (R569 reworded it).
    expect(more?.text).toContain("Years are recognised by their values too");
  });
});

describe("steps", () => {
  it("keep the words inside a step's markup: links, code and emphasis", () => {
    const k = section("/docs/agents/knowledge-and-memory", "knowledge");
    expect(k?.text).toContain("1. Link one or more collections. Only collections you own");
    expect(k?.text).toContain("Knowledge Base. Linking one auto-enables kb_search.");
    expect(k?.text).toContain("2. Optionally configure a re-ranker. Provider and Re-rank model");
  });

  it("are read in order, each with its number", () => {
    const withSteps = DOCS_TEXT.filter((s) => /(^|\s)1\. .+ 2\. /.test(s.text));
    // 61 step lists across the handbook; most sections hold one.
    expect(withSteps.length).toBeGreaterThan(30);
    for (const s of withSteps.slice(0, 10)) {
      expect(s.text.indexOf("1. "), `${s.route}#${s.id}`).toBeLessThan(s.text.indexOf("2. "));
    }
  });
});

describe("a card grid", () => {
  it("is read as each card's title and what it says, without its address", () => {
    const start = section("/docs", "start-here");
    expect(start?.text).toContain(
      "Quickstart: Build your first agent, give it data and tools, run it, and read the trace.",
    );
    expect(start?.text).toContain("Core concepts: Agents, tools, retrieval, swarms");
    expect(start?.text).not.toContain("/docs/quickstart");
  });
});

describe("a connector", () => {
  const connectors = DOCS_TEXT.filter(
    (s) => s.route === "/docs/data" && s.text.includes("Field — Required — Example / notes:"),
  );

  it("is a section of its own, under its own heading", () => {
    expect(connectors.length).toBe(12);
    for (const c of connectors) {
      expect(c.id, c.heading).not.toBe("");
      expect(c.heading.length, c.id).toBeGreaterThan(2);
    }
    expect(new Set(connectors.map((c) => c.id)).size).toBe(12);
  });

  it("lists its fields as rows", () => {
    expect(connectors.length).toBeGreaterThan(0);
    for (const c of connectors) {
      const rows = c.text.split("Field — Required — Example / notes:")[1] ?? "";
      expect(rows, c.id).toMatch(/ — (Yes|No|Optional|yes|no)/);
    }
  });
});

describe("every section", () => {
  it("is kept whole", () => {
    // The ceiling cut 50 sections at 2,400 characters, silently: an added
    // sentence on a long page dropped out of the assistant's reach (R564,
    // R568). A section that reaches the ceiling now fails here instead.
    const cut = DOCS_TEXT.filter((s) => s.text.endsWith(" …")).map((s) => `${s.route}#${s.id}`);
    expect(cut).toEqual([]);
  });

  it("keeps the whole of a long one", () => {
    const fields = section("/docs/bi", "fields");
    expect(fields).toBeDefined();
    expect(fields!.text.length).toBeGreaterThan(2400);
  });
});

describe("found by the assistant", () => {
  const index = buildDocsIndex(
    DOCS_TEXT,
    Object.fromEntries(DOCS_INDEX.map((p) => [p.route, p.description])),
  );
  const top = (q: string, n = 3) => searchDocs(index, q, n).map((h) => h.link);

  it.each([
    // A field list.
    ["why does the table not total the year column", "/docs/bi#fields-more"],
    // A connector's own section.
    ["what does a Snowflake connection need", "/docs/data#c-snowflake"],
    // Steps.
    [
      "how do I link a knowledge collection to an agent",
      "/docs/agents/knowledge-and-memory#knowledge",
    ],
  ])("%s → %s", (q, want) => {
    expect(top(q)).toContain(want);
  });
});
