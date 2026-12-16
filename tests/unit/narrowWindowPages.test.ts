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
    // The builder's classes; the list (2026-12-17) is an ordinary scrolling page.
    expect(PAGE).toContain('"flex h-canvas w-full min-h-0 flex-col"');
    expect(PAGE).toContain('selected ? "gap-3 overflow-y-auto p-4 lg:overflow-hidden"');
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

// R656, found in the same screenshot pass: Radix ScrollArea wraps its
// content in a `display: table` box that grows to the widest nowrap line. In
// the Data Catalog's drawer one lineage row ("Grand Prix Results · Sample —
// Podium, …", truncate) made that box 661px inside a 463px viewport, so every
// paragraph under it was clipped at the right edge.
describe("the Data Catalog drawer", () => {
  const CATALOG = flat("src/components/catalog/CatalogView.tsx");

  it("keeps its scrolling content to the drawer's width", () => {
    expect(CATALOG).toContain(
      '<ScrollArea className="min-h-0 flex-1 py-3 [&>[data-radix-scroll-area-viewport]>div]:!block">',
    );
  });

  it("still truncates a long lineage row instead of widening the drawer", () => {
    expect(CATALOG).toContain('<span className="min-w-0 flex-1 truncate">');
  });

  // R657: the page keeps the Catalog mounted (hidden) under the Workbench,
  // and the drawer is an overlay, so "Query in Workbench" left it covering
  // the Workbench it had just opened.
  it("closes when it opens the asset in the Workbench", () => {
    expect(CATALOG).toMatch(
      /onQuery=\{\(\) => \{[^}]*if \(!selected\) return; openInWorkbench\(selected\); setSelected\(null\); \}\}/,
    );
    const PAGE_SQL = flat("src/routes/_authenticated/data-sql.tsx");
    expect(PAGE_SQL).toContain('<div className={view === "catalog" ? "h-full" : "hidden"}>');
  });
});

describe("the Lakehouse Shares dialog", () => {
  const SHARES = flat("src/components/lakehouse/SharesDialog.tsx");

  it("keeps the share name's label on one line", () => {
    expect(SHARES).toContain(
      '<div className="min-w-52 flex-1 space-y-1"> <Label className="whitespace-nowrap text-xs"> Name (in the recipient&apos;s URL) </Label>',
    );
  });
});

// R664: the ETL canvas toolbar was two absolute groups pinned to opposite
// corners. With a node selected in an 800px window the inspector took half
// the width, the groups met, and Code sat on top of Target: no target could
// be added (seen on 8080).
describe("the ETL canvas toolbar in a narrow window", () => {
  const ETL = flat("src/routes/_authenticated/etl.tsx");

  it("is one row that wraps, with Code / Eject pushed right", () => {
    expect(ETL).toContain(
      '<div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-wrap items-start gap-1"> <div className="pointer-events-auto flex gap-1"> <AddMenu kind="source"',
    );
    expect(ETL).toContain(
      '<div className="pointer-events-auto ml-auto flex gap-1"> <Button size="sm" variant={showCode ? "default" : "outline"}',
    );
    expect(ETL).not.toContain('className="absolute right-2 top-2 z-10 flex gap-1"');
  });

  it("keeps the graph's warning clear of the zoom controls", () => {
    // The amber "needs exactly one input" bar ran from left-2 and covered Fit
    // View; the controls sit 15px in and are 26px wide.
    expect(ETL).toContain(
      '<div className="absolute bottom-2 left-12 right-2 z-10 rounded-md border',
    );
    expect(ETL).not.toContain('"absolute bottom-2 left-2 right-2 z-10 rounded-md border');
  });

  it("lets Fit View zoom out far enough to show the whole pipeline (R667)", () => {
    // At 800px, with a node's inspector open, the canvas is about 445px wide;
    // React Flow's default floor of 0.5 stopped Fit View short and cut a
    // six-column pipeline at both edges.
    expect(ETL).toMatch(
      /fitView \/\/[^]*?minZoom=\{CANVAS_MIN_ZOOM\} fitViewOptions=\{\{ minZoom: CANVAS_MIN_ZOOM \}\}/,
    );
    expect(ETL).toContain('import { CANVAS_MIN_ZOOM } from "@/lib/swarmLayout";');
  });
});
