// A step clicked in from the workflow palette lands where you can see it.
//
// FOUND FROM THE UI. It went to a fixed spot that moved right with every
// step (x 60 + 40 per step), wherever the canvas was panned or zoomed, so on
// a moved or zoomed canvas it appeared out of sight and had to be scrolled to.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  NEW_NODE_HALF,
  STACK_STEP,
  clickedNodeCornerInView,
  type PlacementFlow,
} from "@/lib/canvasPlacement";

// A canvas panned far away and zoomed out to half size, as React Flow maps
// it: canvas = (screen - pan) / zoom.
const flowAt = (
  pan: { x: number; y: number },
  zoom: number,
  nodes: { x: number; y: number }[] = [],
): PlacementFlow => ({
  screenToFlowPosition: (p) => ({ x: (p.x - pan.x) / zoom, y: (p.y - pan.y) / zoom }),
  getNodes: () => nodes.map((position) => ({ position })),
});

// The canvas sits 300px from the left and 100px from the top, 800 x 600.
const AREA = { left: 300, top: 100, width: 800, height: 600 };

describe("a clicked step's place", () => {
  it("is the middle of the visible canvas, with pan and zoom counted", () => {
    // The middle on screen is (700, 400); in canvas terms ((700 + 3000) / 0.5, …).
    const spot = clickedNodeCornerInView(AREA, flowAt({ x: -3000, y: -2000 }, 0.5));
    expect(spot).toEqual({ x: 7400 - NEW_NODE_HALF.x, y: 4800 - NEW_NODE_HALF.y });
  });

  it("follows the zoom too", () => {
    const spot = clickedNodeCornerInView(AREA, flowAt({ x: 0, y: 0 }, 2));
    expect(spot).toEqual({ x: 350 - NEW_NODE_HALF.x, y: 200 - NEW_NODE_HALF.y });
  });

  it("steps down-right past a step already there", () => {
    const first = { x: 350 - NEW_NODE_HALF.x, y: 200 - NEW_NODE_HALF.y };
    const spot = clickedNodeCornerInView(AREA, flowAt({ x: 0, y: 0 }, 2, [first]));
    expect(spot).toEqual({ x: first.x + STACK_STEP, y: first.y + STACK_STEP });
  });
});

describe("the workflows page", () => {
  const PAGE = readFileSync("src/routes/_authenticated/workflows.tsx", "utf8");

  it("asks the canvas where a clicked step goes", () => {
    expect(PAGE).toContain("const spot = placeNewStep.current?.() ?? {");
    expect(PAGE).toMatch(/x: spot\.x,\s*y: spot\.y,/);
    expect(PAGE).toContain("placeNewStep={placeNewStep}");
    // The old spot is only the fallback before the canvas is ready.
    expect(PAGE.split("60 + graph.nodes.length * 40")).toHaveLength(2);
  });

  it("answers from the canvas as it sits on screen, through React Flow", () => {
    expect(PAGE).toContain('<div ref={areaRef} className="relative min-h-0 flex-1');
    expect(PAGE).toMatch(/onInit=\{\(instance\) => \{\s*flowRef\.current = instance;\s*\}\}/);
    expect(PAGE).toContain("return area && flow ? clickedNodeCornerInView(area, flow) : null;");
    expect(PAGE).toMatch(/return \(\) => \{\s*placeNewStep\.current = null;\s*\};/);
  });
});
