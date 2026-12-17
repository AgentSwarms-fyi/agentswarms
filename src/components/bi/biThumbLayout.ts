// Where a dashboard's tiles sit on its thumbnail's canvas, and the size each
// chart is drawn at there (BiThumbnail). Pure, so it can be checked without a
// browser.
import { GRID_COLS, GRID_ROW_PX, type BiLayoutItem, type BiWidget } from "@/lib/biDashboards";

/** The canvas a thumbnail is drawn on, in CSS px: a desktop screen, as the PDF prints it. */
export const THUMB_CANVAS_PX = 1200;

export type TileBox = { left: number; top: number; width: number; height: number };

/** Where each tile sits on the canvas: the dashboard grid's own arithmetic (DashboardGrid). */
export function thumbTileBoxes(layout: BiLayoutItem[], gap: number): Map<string, TileBox> {
  const colW = (THUMB_CANVAS_PX - gap * (GRID_COLS - 1)) / GRID_COLS;
  const out = new Map<string, TileBox>();
  for (const it of layout) {
    out.set(it.i, {
      left: it.x * (colW + gap),
      top: it.y * (GRID_ROW_PX + gap),
      width: it.w * colW + (it.w - 1) * gap,
      height: it.h * GRID_ROW_PX + (it.h - 1) * gap,
    });
  }
  return out;
}

/**
 * The size a tile's chart is drawn at: the tile less the card's header and
 * padding (BiWidgetCard), in the app's spacing unit, so the chart fills its
 * body as it does on the dashboard rather than spilling out of it.
 */
export function thumbChartSize(
  widget: Pick<BiWidget, "theme">,
  box: TileBox,
  spacingPx: number,
): { width: number; height: number } {
  const hideTitle = widget.theme?.hideTitle === true;
  const size = widget.theme?.titleSize ?? "sm";
  const head = hideTitle ? 2 : size === "xl" ? 14 : size === "lg" ? 12 : 11;
  return {
    width: Math.max(40, Math.round(box.width - 2 - 6 * spacingPx)),
    height: Math.max(30, Math.round(box.height - 2 - (head + 3) * spacingPx)),
  };
}
