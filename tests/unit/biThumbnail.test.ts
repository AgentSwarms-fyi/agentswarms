// A dashboard's card in the BI workspace shows the dashboard.
//
// The user, 2026-12-17: "the thumbnails look cartoonish. it should be exactly
// whats inside the dashboards". Every tile held the same five bars, the same
// pie wedge or two grey lines, whatever its chart was. The thumbnail now draws
// the dashboard's own cards, from their own rows, at the size they have on a
// desktop-wide canvas, and scales the canvas to the card.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { THUMB_CANVAS_PX, thumbChartSize, thumbTileBoxes } from "@/components/bi/biThumbLayout";
import { GRID_COLS, GRID_ROW_PX } from "@/lib/biDashboards";

describe("where a tile sits on the thumbnail's canvas", () => {
  it("is where the dashboard grid puts it, at a desktop width", () => {
    const gap = 12;
    const colW = (THUMB_CANVAS_PX - gap * (GRID_COLS - 1)) / GRID_COLS;
    const boxes = thumbTileBoxes(
      [
        { i: "kpi", x: 0, y: 0, w: 3, h: 2 },
        { i: "trend", x: 3, y: 0, w: 9, h: 5 },
      ],
      gap,
    );
    expect(boxes.get("kpi")).toEqual({
      left: 0,
      top: 0,
      width: 3 * colW + 2 * gap,
      height: 2 * GRID_ROW_PX + gap,
    });
    expect(boxes.get("trend")?.left).toBeCloseTo(3 * (colW + gap));
    // Twelve columns fill the canvas exactly.
    const t = boxes.get("trend")!;
    expect(t.left + t.width).toBeCloseTo(THUMB_CANVAS_PX);
  });
});

describe("the size a tile's chart is drawn at", () => {
  const box = { left: 0, top: 0, width: 400, height: 300 };

  it("is the tile less the card's header and padding, in the app's spacing unit", () => {
    // Header h-11 and bottom padding 3 units; 3 units each side.
    expect(thumbChartSize({}, box, 4)).toEqual({ width: 400 - 2 - 24, height: 300 - 2 - 56 });
    // The compact density's smaller unit leaves the chart more room.
    expect(thumbChartSize({}, box, 3.2).height).toBe(Math.round(300 - 2 - 14 * 3.2));
  });

  it("follows a larger title, and no title", () => {
    expect(thumbChartSize({ theme: { titleSize: "xl" } }, box, 4).height).toBe(300 - 2 - 68);
    expect(thumbChartSize({ theme: { hideTitle: true } }, box, 4).height).toBe(300 - 2 - 20);
  });
});

describe("the thumbnail", () => {
  const src = readFileSync("src/components/bi/BiThumbnail.tsx", "utf8");

  it("draws the dashboard's own cards from their rows, statically, at a fixed size", () => {
    expect(src).toContain('import("@/components/bi/BiWidgetCard")');
    expect(src).toContain("renderToStaticMarkup(");
    expect(src).toContain("FixedChartSize.Provider");
    // The stand-in glyphs are gone.
    expect(src).not.toMatch(/function MiniChart/);
  });

  it("draws each chart from the rows the dashboard opens with", () => {
    // The dashboard row keeps no rows: with only it, every chart said
    // "No data snapshot" (seen on 8080, 2026-12-17).
    expect(src).toContain("fetchWidgetResults(dashboardId, charts)");
    expect(src).toContain("mergeWidgetResults(pageWidgets, results)");
  });

  it("draws the first page, which is the dashboard's content", () => {
    expect(src).toContain("parsePages(");
    const list = readFileSync("src/components/bi/BiProjectList.tsx", "utf8");
    expect(list.match(/pages=\{d\.pages\}/g)).toHaveLength(2);
    expect(list.match(/cacheKey=\{`\$\{d\.id\}:\$\{d\.updated_at\}`\}/g)).toHaveLength(2);
  });

  it("waits until a card is near the screen, and draws one dashboard at a time", () => {
    expect(src).toContain("new IntersectionObserver(");
    expect(src).toMatch(/queue = job\.catch/);
  });
});
