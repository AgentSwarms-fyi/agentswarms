// How the swarm canvas page shares a narrow window (R600).
//
// FOUND IN R600, taking the docs' screenshots at an 800-pixel window: the
// page kept a 256px node palette and a 320px inspector beside the canvas,
// which left the graph about 220px; the run dock split into three columns
// on the WINDOW's width (Tailwind's md:) although the dock itself was that
// narrow, so its input box was one character wide ("H o w d o e s"); the
// template tour, capped at 70% of the window's height, covered the canvas
// toolbar's Save and Run; and React Flow's default minimum zoom stopped Fit
// View before a template's graph could fit, so nodes were cut at both edges.
//
// The palette now starts hidden when the page is too narrow to spare it,
// with a button to show it; the inspector floats over the canvas there
// instead of taking its width; the run dock lays its columns out on its own
// width; and the canvas may zoom out far enough to show a whole template.

/** The page width below which the palette starts hidden. */
export const PALETTE_ROOM_PX = 1100;

/**
 * Whether the node palette starts shown, from the page's width: the canvas
 * keeps the room when the page is narrow, and the palette is a click away.
 * An unknown width (no layout yet) keeps the palette, as before.
 */
export function paletteStartsOpen(pageWidth: number | null | undefined): boolean {
  if (pageWidth === null || pageWidth === undefined || !Number.isFinite(pageWidth)) return true;
  return pageWidth >= PALETTE_ROOM_PX;
}

/** How far the canvas may zoom out: far enough for Fit View to show a template whole. */
export const CANVAS_MIN_ZOOM = 0.2;
