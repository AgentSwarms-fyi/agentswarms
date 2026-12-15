// A deck slide whose figures could not be read says so; it never borrows
// someone else's data.
//
// Measured on 8080, 2026-12-15: a Deep deck on a sales dataset, with the model
// provider refusing nearly every analyst call (402, out of credits). Every
// chart slide then showed "a peek at the primary table" (the first rows of
// the first dataset, GitHub release records) under titles like "Monthly
// revenue trend"; both KPI scorecards showed "-" under every label beside a
// "vs prior year" badge the planner had invented; and the only word of it was
// a toast gone in nine seconds.
//
// Behavioural: the real filler, with the analyst refusing as the provider did.
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  runQuery: vi.fn(),
  runQueryUnlimited: vi.fn(),
}));
const analyst = vi.hoisted(() => ({ generateSql: vi.fn() }));

vi.mock("@/lib/sqlEngine", () => ({
  listDatasets: async () => [
    { id: "d1", name: "github_cli_releases" },
    { id: "d2", name: "saas_sales" },
  ],
  runQuery: engine.runQuery,
  runQueryUnlimited: engine.runQueryUnlimited,
}));

vi.mock("@/lib/biAgent", () => ({
  generateSql: analyst.generateSql,
  loadSavedMetrics: vi.fn(async () => []),
  loadSemantics: vi.fn(async () => []),
  planQuestion: vi.fn(async () => {
    throw new Error("planner refused");
  }),
}));

const REFUSED =
  'Gateway 402: {"error":{"message":"This request\'s maximum cost exceeds your available credits. Add credits, or lower max_tokens or prompt size.","code":402}}';

function plan() {
  return {
    title: "Sales review",
    slides: [
      {
        title: "Monthly revenue trend",
        chart: { query: "monthly revenue" },
        bullets: ["Revenue rose through the year"],
      },
      {
        title: "Headline scorecard",
        layout: "kpi",
        kpiQuery: "total sales, profit and orders",
        kpis: [{ label: "Total sales", value: "-", delta: "+12% vs prior year", positive: true }],
      },
      { title: "Top products", chart: { query: "top products by sales" } },
    ],
  } as never as import("@/lib/docGen/types").PptxPlan;
}

describe("when the analyst cannot answer", () => {
  it("leaves no unrelated data on the slide, and says why its figures are missing", async () => {
    analyst.generateSql.mockRejectedValue(new Error(REFUSED));
    engine.runQueryUnlimited.mockClear();
    const { materializePptxWithBI } = await import("@/lib/docGen/biData");
    const p = plan();
    const report = await materializePptxWithBI(p, {});

    expect(report.filled).toBe(0);
    // Nothing read the first dataset to fill a gap.
    expect(engine.runQueryUnlimited).not.toHaveBeenCalled();
    for (const slide of p.slides) expect(slide.table, slide.title).toBeUndefined();

    expect(report.reason).toBe(
      "the model provider refused the requests: not enough credits for this model (add credits, or choose a cheaper model)",
    );
    // The trend slide keeps its text and says what is missing; the scorecard
    // and the chart-only slide had nothing else, so they are left out.
    expect(report.missing).toEqual(["Monthly revenue trend"]);
    expect(report.removed).toEqual(["Headline scorecard", "Top products"]);
    expect(p.slides.map((s) => s.title)).toEqual(["Monthly revenue trend"]);
    expect(p.slides[0]!.visualNote).toBe(
      `The figures for this slide could not be read: ${report.reason}.`,
    );
  });

  it("leaves out a scorecard it could not fill, rather than showing dashes and an invented change", async () => {
    analyst.generateSql.mockRejectedValue(new Error(REFUSED));
    const { materializePptxWithBI } = await import("@/lib/docGen/biData");
    const p = plan();
    await materializePptxWithBI(p, {});
    expect(p.slides.find((s) => s.title === "Headline scorecard")).toBeUndefined();
  });

  it("puts the outcome on the document's card, not only in a toast", async () => {
    const { fillNotes } = await import("@/lib/docGen/biData");
    expect(
      fillNotes({
        visuals: 12,
        filled: 0,
        reason: "the model provider refused the requests: not enough credits for this model",
        missing: ["A", "B", "C", "D", "E"],
      }),
    ).toEqual([
      "5 slides are missing their figures (“A”, “B”, “C” and 2 more): the model provider refused the requests: not enough credits for this model.",
    ]);
    expect(fillNotes({ visuals: 3, filled: 3 })).toEqual([]);
    expect(
      fillNotes({
        visuals: 2,
        filled: 1,
        reason: "the questions returned no rows from your data",
        removed: ["KPIs"],
      }),
    ).toEqual([
      "1 slide was left out, its figures were all it had (“KPIs”): the questions returned no rows from your data.",
    ]);
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain("...(built.notes?.length ? { notes: built.notes } : {}),");
    expect(page).toContain("{doc.notes?.length ? (");
  });
});

describe("when the analyst answers", () => {
  it("shows the figures it read, with no change the planner wrote beside them", async () => {
    analyst.generateSql.mockResolvedValue("SELECT 1");
    engine.runQuery.mockResolvedValue({
      columns: ["total_sales", "profit", "orders"],
      rows: [{ total_sales: 2297201, profit: 286397, orders: 5009 }],
      row_count: 1,
    });
    const { materializePptxWithBI } = await import("@/lib/docGen/biData");
    const p = plan();
    await materializePptxWithBI(p, {});
    const kpis = p.slides[1]!.kpis!;
    expect(kpis.length).toBe(3);
    for (const k of kpis) {
      expect(k.delta, k.label).toBeUndefined();
      expect(k.value, k.label).not.toBe("-");
    }
    expect(p.slides[1]!.visualNote).toBeUndefined();
  });
});

describe("readable reasons", () => {
  it("names what the reader can act on", async () => {
    const { readableFailure } = await import("@/lib/docGen/biData");
    expect(readableFailure("Gateway 429: rate limited")).toMatch(/limited how fast/);
    expect(readableFailure("Catalog Error: Table with name SalesData does not exist!")).toBe(
      "the questions could not be answered from your datasets",
    );
    expect(readableFailure("The statement ran but returned 0 rows.")).toBe(
      "the questions returned no rows from your data",
    );
  });
});

describe("both builders draw the note where the figure would be", () => {
  it("in the browser and in the server renderer", () => {
    expect(readFileSync("src/lib/docGen/build.ts", "utf8")).toContain(
      'text: "FIGURE NOT AVAILABLE    "',
    );
    expect(readFileSync("docgen-service/renderer.py", "utf8")).toContain(
      '[("FIGURE NOT AVAILABLE    ", {"bold": True, "color": self.c.sub}),',
    );
    expect(readFileSync("src/lib/docGen/biData.ts", "utf8")).not.toMatch(/fallbackTable|LIMIT 8/);
  });
});
