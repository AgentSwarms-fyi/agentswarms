// R600: at an 800px window the swarm canvas page left the graph ~220px
// between a fixed palette and inspector, split its run dock into three
// columns on the WINDOW's width (an input one character wide), let the tour
// cover the toolbar, and could not zoom out far enough to fit a template.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CANVAS_MIN_ZOOM, PALETTE_ROOM_PX, paletteStartsOpen } from "@/lib/swarmLayout";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const PAGE = flat("src/routes/_authenticated/swarms.tsx");
const DOCK = flat("src/components/swarms/RunPanel.tsx");
const TOUR = flat("src/components/swarms/SwarmTour.tsx");

describe("the node palette on a narrow page", () => {
  it("starts hidden when the page cannot spare it, and shown when it can", () => {
    expect(paletteStartsOpen(PALETTE_ROOM_PX)).toBe(true);
    expect(paletteStartsOpen(1600)).toBe(true);
    expect(paletteStartsOpen(PALETTE_ROOM_PX - 1)).toBe(false);
    expect(paletteStartsOpen(800)).toBe(false);
  });

  it("keeps the palette when the width is unknown", () => {
    expect(paletteStartsOpen(null)).toBe(true);
    expect(paletteStartsOpen(undefined)).toBe(true);
    expect(paletteStartsOpen(Number.NaN)).toBe(true);
  });

  it("decides from the page's own width, once, and hides the aside when closed", () => {
    // Measured when the row mounts. An effect on the editor's mount ran while
    // the loading spinner showed, measured nothing and kept the palette open
    // at 800px (found on 8080).
    expect(PAGE).toContain(
      "const pageRowRef = useCallback((row: HTMLDivElement | null) => { if (!row || paletteDecided.current) return; paletteDecided.current = true; setPaletteOpen(paletteStartsOpen(row.getBoundingClientRect().width)); }, []);",
    );
    expect(PAGE).not.toContain("pageRowRef.current");
    expect(PAGE).toContain('paletteOpen ? "flex" : "hidden"');
    expect(PAGE).toContain(
      '<div ref={pageRowRef} className="@container/swarm relative flex h-canvas w-full">',
    );
  });

  it("has a toolbar button that says what it does", () => {
    expect(PAGE).toContain("onClick={() => setPaletteOpen((v) => !v)}");
    expect(PAGE).toContain(
      'aria-label={paletteOpen ? "Hide the node palette" : "Show the node palette"}',
    );
    expect(PAGE).toContain("aria-pressed={paletteOpen}");
  });

  it("does not point an empty canvas at a palette that is hidden", () => {
    expect(PAGE).toContain(
      '"Show the node palette with the button at the top left, then drag a node in"',
    );
  });
});

describe("the inspector on a narrow page", () => {
  it("floats over the canvas below 64rem of page instead of taking its width", () => {
    const dock = PAGE.slice(PAGE.indexOf('data-testid="node-inspector-dock"') - 300);
    expect(dock).toContain("@max-5xl/swarm:absolute");
    expect(dock).toContain("@max-5xl/swarm:inset-y-0 @max-5xl/swarm:right-0 @max-5xl/swarm:z-30");
    expect(dock).toContain("@max-5xl/swarm:bg-background");
  });
});

describe("the run dock", () => {
  it("is a container and splits its columns on its own width, not the window's", () => {
    expect(DOCK).toContain('<div className="@container border-t border-border bg-card/60');
    expect(DOCK).toContain("col-span-12 @2xl:col-span-4");
    expect(DOCK).toContain("col-span-12 @2xl:col-span-5");
    expect(DOCK).toContain("col-span-12 @2xl:col-span-3");
    expect(DOCK).not.toMatch(/\bmd:col-span-/);
  });

  it("lets its header wrap rather than overflow", () => {
    expect(DOCK).toContain(
      '<div className="px-4 py-2 border-b border-border flex flex-wrap items-center gap-2">',
    );
  });
});

describe("the canvas and the tour", () => {
  it("can zoom out far enough for Fit View to show a whole template", () => {
    expect(CANVAS_MIN_ZOOM).toBeLessThan(0.5);
    expect(PAGE).toContain("minZoom={CANVAS_MIN_ZOOM}");
    expect(PAGE).toContain("fitViewOptions={{ padding: 0.2, minZoom: CANVAS_MIN_ZOOM }}");
  });

  it("drops the minimap on a page too narrow for it to sit beside the graph", () => {
    expect(PAGE).toContain('className="!bg-card !border-border @max-3xl/swarm:!hidden"');
  });

  it("keeps the tour card inside the canvas, below its toolbar", () => {
    expect(TOUR).toContain("max-h-[min(70vh,calc(100%-6rem))]");
    expect(TOUR).not.toContain("shadow-2xl max-h-[70vh]");
  });
});
