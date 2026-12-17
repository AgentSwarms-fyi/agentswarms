// What a slide keeps when the deck review drops its visual, and what a
// workbook sheet does when its query names a table that is not there.
//
// Both measured on 8080 (2026-12-15). The review dropped a timeline and left
// "Review milestones" with one line of notes on an empty slide, its four dated
// steps gone. A workbook's planner named "SalesData" with saas_sales
// connected, and the sheet shipped as an error note.
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/biAgent", () => ({ llmJson: vi.fn() }));

import {
  DECK_REVIEW_PROMPT,
  applyDeckFixes,
  diagramPoints,
  reviewLabels,
  usableFixes,
} from "@/lib/docGen/deckReview";
import type { PptxPlan } from "@/lib/docGen/types";

describe("a dropped diagram", () => {
  it("leaves its points as the slide's bullets", () => {
    const plan = {
      title: "Review",
      slides: [
        {
          title: "Review milestones",
          layout: "diagram",
          diagram: {
            kind: "timeline",
            steps: [
              { title: "Kick-off", date: "Jan" },
              { title: "Pricing review", date: "Mar" },
              { title: "Board check-in", detail: "180 days on" },
            ],
          },
          notes: "Proposed cadence for following up on this review.",
        },
      ],
    } as unknown as PptxPlan;
    expect(applyDeckFixes(plan, [{ slide: 1, action: "drop_visual" }])).toBe(true);
    const s = plan.slides[0]!;
    expect(s.diagram).toBeUndefined();
    expect(s.bullets).toEqual([
      "Kick-off — Jan",
      "Pricing review — Mar",
      "Board check-in — 180 days on",
    ]);
    expect(s.paragraph).toBeUndefined();
  });

  it("falls back to the notes when the diagram has fewer than two points", () => {
    const plan = {
      title: "Review",
      slides: [
        {
          title: "One box",
          diagram: { kind: "cards", cards: [{ title: "Only" }] },
          notes: "What the box meant.",
        },
      ],
    } as unknown as PptxPlan;
    applyDeckFixes(plan, [{ slide: 1, action: "drop_visual" }]);
    expect(plan.slides[0]!.paragraph).toBe("What the box meant.");
  });

  it("reads every kind's points, as the server renderer's fallback does", () => {
    expect(
      diagramPoints({ kind: "comparison", columns: [{ heading: "Build" }, { heading: "Buy" }] }),
    ).toEqual(["Build", "Buy"]);
    expect(
      diagramPoints({ kind: "matrix", quadrants: [{ title: "Fix pricing" }, { title: "Grow" }] }),
    ).toEqual(["Fix pricing", "Grow"]);
    expect(diagramPoints(null)).toEqual([]);
  });
});

describe("a sheet whose query names a missing table", () => {
  it("is answered from the datasets by the BI analyst, and the card says so", () => {
    const build = readFileSync("src/lib/docGen/build.ts", "utf8");
    expect(build).toContain("const answer = /does not exist|catalog error/i.test(message)");
    expect(build).toContain("? await answerFromData(");
    expect(build).toContain("so the sheet was answered from your datasets instead");
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain("materializeXlsxPlan(plan as XlsxPlan, dataScope, {");
    // With the agent's pick (2026-12-17): see docGenAgentPick.test.ts.
    expect(page).toMatch(/model: docModel,\s+data: docData,/);
  });
});

describe("the review is told what each image is", () => {
  // Measured on 8080 (2026-12-15): unlabelled, the model meant the slide with
  // no figure and dropped the charts of the next two, which were drawn.
  it("labels the cover, the contents page when there is one, and each slide by its fix number", () => {
    const sections = ["A", "B", "C"].map((t) => ({ title: t, layout: "section" as const }));
    expect(reviewLabels({ title: "x", slides: [{ title: "One" }, { title: "Two" }] })).toEqual([
      "Cover",
      "Content slide 1: One",
      "Content slide 2: Two",
    ]);
    expect(reviewLabels({ title: "x", slides: [...sections, { title: "Body" }] })).toEqual([
      "Cover",
      "Contents page",
      "Content slide 1: A",
      "Content slide 2: B",
      "Content slide 3: C",
      "Content slide 4: Body",
    ]);
  });

  it("puts each label before its image, and leaves FIGURE NOT AVAILABLE slides alone", () => {
    const server = readFileSync("src/utils/deckReview.server.ts", "utf8");
    expect(server).toContain(
      '...(args.labels?.[i] ? [{ type: "text" as const, text: args.labels[i]! }] : []),',
    );
    expect(readFileSync("src/routes/api/docgen.pptx.ts", "utf8")).toContain(
      "labels: reviewLabels(plan as PptxPlan),",
    );
    expect(DECK_REVIEW_PROMPT).toContain(
      "A slide reading FIGURE NOT AVAILABLE has no visual by design",
    );
    expect(DECK_REVIEW_PROMPT).toContain("Never drop a chart, table or diagram that is drawn.");
  });
});

describe("the review's fixes", () => {
  // Measured on 8080 (2026-12-15): a review model dropped two drawn charts as
  // "not displaying correctly" on two runs in a row.
  it("never drop a chart or a table filled from data; a diagram can go", () => {
    const plan = {
      title: "x",
      slides: [
        {
          title: "Chart",
          chart: { type: "bar", categories: ["a"], series: [{ name: "s", values: [1] }] },
        },
        { title: "Table", table: { columns: ["a"], rows: [[1]] } },
        { title: "Diagram", diagram: { kind: "cards", cards: [{ title: "x" }, { title: "y" }] } },
        { title: "Long title" },
      ],
    } as unknown as PptxPlan;
    const fixes = usableFixes(plan, [
      { slide: 1, action: "drop_visual" },
      { slide: 2, action: "drop_visual" },
      { slide: 3, action: "drop_visual" },
      { slide: 4, action: "shrink_title" },
    ]);
    expect(fixes).toEqual([
      { slide: 3, action: "drop_visual" },
      { slide: 4, action: "shrink_title" },
    ]);
    expect(readFileSync("src/routes/api/docgen.pptx.ts", "utf8")).toContain(
      "const fixes = usableFixes(plan as PptxPlan, review.fixes);",
    );
  });
});
