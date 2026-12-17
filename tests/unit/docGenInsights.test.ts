// A deck's words are written from its figures, and every number in them traces
// back to the figures.
//
// The planner writes titles, bullets and key insights before any data is read,
// so a takeaway could say revenue rose over a chart showing it fall. The
// insight pass rewrites them once the charts hold real figures, and a guard
// drops any statement whose number the figures cannot account for.
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/biAgent", () => ({ llmJson: vi.fn() }));

import { numbersIn, traceable, writeInsights } from "@/lib/docGen/insights";
import type { PptxPlan } from "@/lib/docGen/types";

const MONTHS = [3.1, 3.3, 3.2, 3.6, 3.8, 3.9, 4.0, 4.1, 4.3];

function deck(): PptxPlan {
  return {
    title: "Q3 Revenue Review",
    slides: [
      { title: "Growth", layout: "section" },
      {
        title: "Monthly revenue",
        chart: {
          type: "line",
          categories: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep"],
          series: [{ name: "Revenue ($M)", values: MONTHS }],
        },
        bullets: ["Revenue grew strongly"],
        takeaway: "Strong growth all year.",
      },
      {
        title: "Headline numbers",
        layout: "kpi",
        kpis: [
          { label: "Revenue", value: "$12.4M" },
          { label: "Orders", value: "48,210" },
        ],
      },
      { title: "What we recommend", bullets: ["Renegotiate freight"] },
    ],
  };
}

describe("numbers in text", () => {
  it("are read as people write them", () => {
    expect(numbersIn("Revenue reached $4.3M in September, up 39%")).toEqual([4.3e6, 39]);
    expect(numbersIn("48,210 orders, $257 each, 2.1bn in all")).toEqual([48210, 257, 2.1e9]);
  });
});

describe("traceable", () => {
  it("accepts a figure, a rounding of it, a share, a change and a total", () => {
    expect(traceable("September was the best month at $4.3M", MONTHS)).toBe(true);
    expect(traceable("Revenue rose 39% from January to September", MONTHS)).toBe(true); // 4.3 / 3.1
    expect(traceable("Nine months above $3M", MONTHS)).toBe(true);
    expect(traceable("Enterprise was 59% of revenue", [7.4, 5.1])).toBe(true); // 7.4 / 12.5
    expect(traceable("The quarter brought $12.5M in all", [7.4, 5.1])).toBe(true);
  });

  it("refuses a number the figures cannot account for", () => {
    expect(traceable("Revenue rose 57% on the prior year", MONTHS)).toBe(false);
    expect(traceable("Churn fell to 2.7%", MONTHS)).toBe(false);
  });

  it("lets small counts and years through as words, not claims", () => {
    expect(traceable("The top 3 months of 2026", MONTHS)).toBe(true);
  });
});

describe("writeInsights", () => {
  it("rewrites data slides from their figures and opens with an executive summary", async () => {
    const p = deck();
    const llm = vi.fn(async () => ({
      slides: [
        {
          id: 1,
          title: "Revenue rose 39% from January to September",
          bullets: [
            "September was the best month at $4.3M",
            "Every month stayed above $3M",
            "Revenue rose 57% on the prior year",
          ],
          takeaway: "Momentum carried into the last month of the quarter.",
        },
        {
          id: 2,
          title: "$12.4M from 48,210 orders",
          bullets: ["Revenue reached $12.4M", "48,210 orders were placed"],
          takeaway: "Volume, not price, carried the quarter.",
        },
      ],
      summary: {
        title: "What the quarter showed",
        bullets: [
          "Revenue reached $12.4M from 48,210 orders",
          "September peaked at $4.3M",
          "Margin improved 18 points",
        ],
      },
    }));
    const r = await writeInsights(p, { llm: llm as never });

    expect(r).toEqual({ rewritten: 2, dropped: 2, summary: true });
    expect(p.slides[0]).toMatchObject({
      title: "What the quarter showed",
      layout: "bullets",
      bullets: ["Revenue reached $12.4M from 48,210 orders", "September peaked at $4.3M"],
    });
    const trend = p.slides[2]!;
    expect(trend.title).toBe("Revenue rose 39% from January to September");
    // "57% on the prior year": the figures hold no prior year.
    expect(trend.bullets).toEqual([
      "September was the best month at $4.3M",
      "Every month stayed above $3M",
    ]);
    expect(trend.takeaway).toBe("Momentum carried into the last month of the quarter.");
    // A slide with no figures is left as the planner wrote it.
    expect(p.slides[4]!.bullets).toEqual(["Renegotiate freight"]);
  });

  it("keeps the planner's title when the new one cites a number the figures lack", async () => {
    const p = deck();
    await writeInsights(p, {
      llm: (async () => ({
        slides: [{ id: 1, title: "Revenue doubled to $8.6M", bullets: [], takeaway: "" }],
      })) as never,
    });
    expect(p.slides[1]!.title).toBe("Monthly revenue");
    expect(p.slides[1]!.takeaway).toBe("Strong growth all year.");
  });

  it("asks nothing of a deck with no figures, and reports a refusal without changing a word", async () => {
    const llm = vi.fn();
    const words = { title: "Only words", slides: [{ title: "Intro", bullets: ["Hello"] }] };
    expect(await writeInsights(words as PptxPlan, { llm: llm as never })).toEqual({
      rewritten: 0,
      dropped: 0,
      summary: false,
    });
    expect(llm).not.toHaveBeenCalled();

    const p = deck();
    const r = await writeInsights(p, {
      llm: (async () => {
        throw new Error("Gateway 402: credits");
      }) as never,
    });
    expect(r.error).toBe("Gateway 402: credits");
    expect(p.slides[1]!.title).toBe("Monthly revenue");
  });

  it("runs in Agent Chat after the figures are read, and the card says when it could not", () => {
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    const fill = page.indexOf(
      "const fill = await materializePptxWithBI(plan, { model, scope: data });",
    );
    const words = page.indexOf("const words = await writeInsights(plan, { model });");
    expect(fill).toBeGreaterThan(0);
    expect(words).toBeGreaterThan(fill);
    expect(page).toContain("The slide text was written before the figures were read:");
  });
});

describe("words on a slide whose figures are missing", () => {
  it("keep no claim to a figure, and lose a list's own numbering", async () => {
    const p: PptxPlan = {
      title: "x",
      slides: [
        {
          title: "Sales by region",
          visualNote: "The figures for this slide could not be read: no rows.",
          bullets: [
            "Region A leads, contributing 40% of total revenue",
            "Region C needs attention",
          ],
          takeaway: "Region A is 3x Region C.",
        },
        {
          title: "Trend",
          chart: {
            type: "line",
            categories: ["Jan", "Feb"],
            series: [{ name: "Sales", values: [10, 12] }],
          },
        },
      ],
    };
    const r = await writeInsights(p, {
      llm: (async () => ({
        slides: [
          {
            id: 1,
            title: "Sales rose 20% to 12",
            bullets: ["1. Sales rose 20%", "2) Feb reached 12"],
          },
        ],
        summary: { title: "Summary", bullets: ["1. Sales rose 20%", "2. February reached 12"] },
      })) as never,
    });
    const missing = p.slides.find((s) => s.title === "Sales by region")!;
    expect(missing.bullets).toEqual(["Region C needs attention"]);
    expect(missing.takeaway).toBe("Region A is 3x Region C.");
    expect(p.slides.find((s) => s.title === "Sales rose 20% to 12")!.bullets).toEqual([
      "Sales rose 20%",
      "Feb reached 12",
    ]);
    expect(p.slides[0]!.bullets).toEqual(["Sales rose 20%", "February reached 12"]);
    expect(r.dropped).toBe(1);
  });
});

describe("the executive summary", () => {
  it("checks each finding against one slide's figures, not the deck's pooled", async () => {
    const regions = [1043887, 837851, 415464];
    const p: PptxPlan = {
      title: "x",
      slides: [
        {
          title: "Sales by region",
          chart: {
            type: "pie",
            categories: ["EMEA", "AMER", "APJ"],
            series: [{ name: "Sales", values: regions }],
          },
        },
        {
          title: "Units by product",
          chart: {
            type: "column",
            categories: ["A", "B", "C", "D", "E"],
            series: [{ name: "Units", values: [7215, 5825, 3756, 3410, 3195] }],
          },
        },
      ],
    };
    await writeInsights(p, {
      llm: (async () => ({
        slides: [],
        summary: {
          title: "Summary",
          bullets: [
            "EMEA contributed 45% of sales",
            "EMEA contributed 55% of sales",
            "Product A sold 7,215 units",
          ],
        },
      })) as never,
    });
    expect(p.slides[0]!.bullets).toEqual([
      "EMEA contributed 45% of sales",
      "Product A sold 7,215 units",
    ]);
  });
});
