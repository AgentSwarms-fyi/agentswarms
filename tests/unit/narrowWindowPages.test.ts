// R655: two full-height pages lost their main tool below the lg breakpoint
// (1024px), both found at an 800px window on 8080 while taking docs shots.
//  - Workflows stacked its three columns inside a fixed-height page, and the
//    graph — the flex-1 box under the toolbar — gave way: 0px tall, so the
//    page showed a toolbar and a step panel and no graph at all.
//  - Lakehouse hid its object explorer (`hidden … lg:flex`) with nothing to
//    bring it back: no way to open, browse or drop a table, only type SQL.

import { readFileSync } from "node:fs";

import { twMerge } from "tailwind-merge";
import { describe, expect, it } from "vitest";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const PAGE = flat("src/routes/_authenticated/workflows.tsx");
const LAKE = flat("src/routes/_authenticated/lakehouse.tsx");

describe("the Lakehouse object explorer in a narrow window", () => {
  const BASE =
    "w-64 flex-none flex-col overflow-hidden rounded-lg border bg-card lg:static lg:flex lg:shadow-none xl:w-72";
  const OPEN = "absolute inset-y-0 left-0 z-30 flex w-72 shadow-2xl lg:w-64";

  it("is a rail at lg and up, and hidden below until asked for", () => {
    expect(LAKE).toContain(`"${BASE}", open ? "${OPEN}" : "hidden",`);
    const closed = twMerge(BASE, "hidden").split(" ");
    expect(closed).toContain("hidden");
    expect(closed).toContain("lg:flex");
  });

  it("floats over the working pane when opened, and is still the rail at lg", () => {
    const opened = twMerge(BASE, OPEN).split(" ");
    for (const c of ["flex", "absolute", "z-30", "w-72", "lg:static", "lg:flex", "lg:w-64"]) {
      expect(opened).toContain(c);
    }
    // One width per breakpoint survives the merge.
    expect(opened).not.toContain("w-64");
    // It floats inside the row, not the window.
    expect(LAKE).toContain('<div className="relative flex min-h-0 flex-1 gap-3"> <SchemaRail');
  });

  it("has a button below lg that says what it does, and a way to close it", () => {
    expect(LAKE).toContain('className="lg:hidden" onClick={() => setRailOpen((v) => !v)}');
    expect(LAKE).toContain("aria-pressed={railOpen}");
    expect(LAKE).toContain(
      'aria-label={railOpen ? "Hide the object explorer" : "Show the object explorer"}',
    );
    expect(LAKE).toContain("onClose={() => setRailOpen(false)}");
    expect(LAKE).toMatch(/lg:hidden" onClick=\{onClose\} > Close <\/Button>/);
  });

  it("gets out of the way once a table is opened", () => {
    expect(LAKE).toMatch(
      /const openTable = \(schema: string, table: string\) => \{ setSelected\(\{ schema, table \}\); setTab\("table"\);[^}]*setRailOpen\(false\);/,
    );
  });
});

describe("the Workflows page in a narrow window", () => {
  it("scrolls the page when the columns stack, and clips only side by side", () => {
    expect(PAGE).toContain(
      '<div className="flex h-canvas w-full min-h-0 flex-col gap-3 overflow-y-auto p-4 lg:overflow-hidden">',
    );
    expect(PAGE).not.toContain('"flex h-canvas w-full min-h-0 flex-col gap-3 overflow-hidden p-4"');
  });

  it("lets the stacked grid keep its content's height instead of shrinking to the page", () => {
    expect(PAGE).toContain(
      'className="grid shrink-0 gap-3 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-[248px_1fr_300px]"',
    );
    // The old grid shrank to the page at every width, so the stacked graph
    // was what absorbed the shortfall.
    expect(PAGE).not.toContain('"grid min-h-0 flex-1 gap-3 lg:grid-cols-[248px_1fr_300px]"');
  });

  it("gives the graph a height of its own when stacked", () => {
    expect(PAGE).toContain(
      '<div className="flex h-[max(24rem,70dvh)] min-h-0 flex-col gap-2 lg:h-auto">',
    );
  });

  it("caps the list and palette card when stacked, so the palette scrolls inside it", () => {
    expect(PAGE).toContain(
      '<Card className="flex max-h-[26rem] min-h-0 flex-col overflow-hidden lg:max-h-none">',
    );
  });
});
