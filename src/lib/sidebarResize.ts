// The app sidebar's width and fold, as its edge (SidebarRail) changes them.
//
// The edge is dragged between the bounds; dragged narrower than half way from
// the icon rail to the narrowest width, the sidebar folds to its icon rail,
// and dragged out of the rail past that point, it opens again. Pure, so the
// rules are tested without a browser; ui/sidebar.tsx owns the numbers.

export type RailBounds = {
  /** The narrowest the open sidebar gets. */
  min: number;
  /** The widest. */
  max: number;
  /** The folded icon rail. */
  icon: number;
};

export type RailState = {
  /** The open sidebar's width, kept while folded so opening it restores it. */
  width: number;
  open: boolean;
};

/** Narrower than this while dragging, the sidebar folds. */
export function foldAt(b: RailBounds): number {
  return (b.icon + b.min) / 2;
}

export function clampRailWidth(width: number, b: RailBounds): number {
  if (!Number.isFinite(width)) return b.min;
  return Math.round(Math.min(b.max, Math.max(b.min, width)));
}

/** The width the sidebar takes on screen: the icon rail's when folded. */
export function shownRailWidth(s: RailState, b: RailBounds): number {
  return s.open ? s.width : b.icon;
}

/** Where a drag that started at `start` leaves the sidebar, `dx` pixels outward later. */
export function dragRail(start: RailState, dx: number, b: RailBounds): RailState {
  const raw = shownRailWidth(start, b) + dx;
  if (raw < foldAt(b)) return { width: start.width, open: false };
  return { width: clampRailWidth(raw, b), open: true };
}

/**
 * A key on the focused edge, as a window splitter takes it. "Outward" is
 * ArrowRight for a sidebar on the left; the caller swaps the arrows for one
 * on the right. Enter and Space are the edge's own click (fold or open), so
 * they are not here. Null for a key it does not use.
 */
export function keyRail(s: RailState, key: string, b: RailBounds, step: number): RailState | null {
  switch (key) {
    case "ArrowLeft":
      if (!s.open) return null;
      if (s.width <= b.min) return { ...s, open: false };
      return { ...s, width: clampRailWidth(s.width - step, b) };
    case "ArrowRight":
      if (!s.open) return { ...s, open: true };
      return { ...s, width: clampRailWidth(s.width + step, b) };
    case "Home":
      return s.open ? { ...s, open: false } : null;
    case "End":
      return { width: b.max, open: true };
    default:
      return null;
  }
}
