// The rows of a table sheet on screen, for any number of rows (R692).
//
// FOUND MEASURING R690. A table sheet sized its scroll area as rows × 26 px.
// Browsers stop an element's height near 33.5 million px (Chrome) and 17.9
// million (Firefox), so past about 1.29 million rows in Chrome (688,000 in
// Firefox) the scroll area ended early and the rest of the table could not be
// scrolled to, while the header said how many rows there were. The
// virtualizer it used also kept one measurement object per row: 10 million
// of them before the first page drew.
//
// Every row is the same height, so which rows are on screen is arithmetic.
// The scroll area is capped at MAX_SCROLL_PX; past that, the scrollbar maps
// its range onto the whole table (dragging it reaches any row), while the
// wheel and the keyboard still move the table by whole rows, as a short
// table does.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** Under Firefox's limit on an element's height, with room to spare. */
export const MAX_SCROLL_PX = 15_000_000;

export type RowWindow = {
  /** Rows to draw: their index and their top inside the scroll area. */
  rows: { index: number; top: number }[];
  /** The scroll area's height, the header included. */
  height: number;
};

/** The table's own height in px, before any cap. */
export const tableHeight = (count: number, rowHeight: number) => count * rowHeight;

/**
 * How many table px one scrollbar px stands for: 1 for a table that fits
 * under the cap, more for one that does not. Both ranges are what can be
 * scrolled: the height less the visible part.
 */
export function scrollRatio(count: number, rowHeight: number, header: number, viewport: number) {
  const full = tableHeight(count, rowHeight);
  const shown = Math.min(full, MAX_SCROLL_PX);
  const fullRange = Math.max(0, full + header - viewport);
  const shownRange = Math.max(0, shown + header - viewport);
  return shownRange > 0 && fullRange > shownRange ? fullRange / shownRange : 1;
}

/**
 * The rows on screen at `offset` (the table's own scroll position, in table
 * px), placed for the scroll area as it is (`scrollTop`, in scrollbar px).
 */
export function rowWindow(a: {
  count: number;
  rowHeight: number;
  header: number;
  viewport: number;
  offset: number;
  scrollTop: number;
  overscan: number;
}): RowWindow {
  const height = a.header + Math.min(tableHeight(a.count, a.rowHeight), MAX_SCROLL_PX);
  if (a.count <= 0) return { rows: [], height };
  const first = Math.max(0, Math.floor(a.offset / a.rowHeight) - a.overscan);
  const last = Math.min(
    a.count - 1,
    Math.ceil((a.offset + Math.max(0, a.viewport - a.header)) / a.rowHeight) + a.overscan,
  );
  const rows: RowWindow["rows"] = [];
  for (let i = first; i <= last; i++) {
    // Where the row is on screen, measured from the visible top; placed in
    // the scroll area at the scrollbar's own position plus that.
    rows.push({ index: i, top: a.header + a.scrollTop + (i * a.rowHeight - a.offset) });
  }
  return { rows, height };
}

/** The offset that brings row `index` fully into view, or null when it is. */
export function offsetToShow(
  index: number,
  a: { rowHeight: number; header: number; viewport: number; offset: number },
): number | null {
  const top = index * a.rowHeight;
  const room = Math.max(a.rowHeight, a.viewport - a.header);
  if (top < a.offset) return top;
  if (top + a.rowHeight > a.offset + room) return top + a.rowHeight - room;
  return null;
}

export function useFixedRows(opts: {
  count: number;
  rowHeight: number;
  header: number;
  overscan: number;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { count, rowHeight, header, overscan, scrollRef } = opts;
  const [view, setView] = useState({ offset: 0, scrollTop: 0, viewport: 0 });
  // The table offset, kept here rather than read back from scrollTop: when
  // one scrollbar px stands for many table px, reading it back would round
  // the table to the nearest few rows.
  const offsetRef = useRef(0);
  const expectRef = useRef<number | null>(null);
  const geometry = useRef({ count, rowHeight, header, viewport: 0 });
  geometry.current = { ...geometry.current, count, rowHeight, header };

  const maxOffset = useCallback(() => {
    const g = geometry.current;
    return Math.max(0, tableHeight(g.count, g.rowHeight) + g.header - g.viewport);
  }, []);
  const ratio = useCallback(() => {
    const g = geometry.current;
    return scrollRatio(g.count, g.rowHeight, g.header, g.viewport);
  }, []);

  /** Move the table to `offset` (table px), the scrollbar with it. */
  const scrollToOffset = useCallback(
    (offset: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const next = Math.max(0, Math.min(maxOffset(), offset));
      offsetRef.current = next;
      const top = next / ratio();
      expectRef.current = top;
      el.scrollTop = top;
      setView((v) => ({ ...v, offset: next, scrollTop: el.scrollTop }));
    },
    [scrollRef, maxOffset, ratio],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      geometry.current.viewport = el.clientHeight;
      setView((v) => ({ ...v, viewport: el.clientHeight }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onScroll = () => {
      const top = el.scrollTop;
      const expected = expectRef.current;
      expectRef.current = null;
      // A scroll this hook did not ask for (the scrollbar dragged, the
      // browser's own keys): the table follows the scrollbar.
      if (expected === null || Math.abs(top - expected) > 1) {
        offsetRef.current = Math.min(maxOffset(), top * ratio());
      }
      setView((v) => ({ ...v, offset: offsetRef.current, scrollTop: top }));
    };
    // The wheel moves the table by what it says, not by what one scrollbar
    // px stands for. Only needed when the two differ.
    const onWheel = (e: WheelEvent) => {
      if (ratio() <= 1 || e.ctrlKey) return;
      const unit =
        e.deltaMode === 1 ? geometry.current.rowHeight : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.deltaY) {
        e.preventDefault();
        scrollToOffset(offsetRef.current + e.deltaY * unit);
      }
      if (e.deltaX) el.scrollLeft += e.deltaX * unit;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
    };
  }, [scrollRef, maxOffset, ratio, scrollToOffset]);

  // Fewer rows than before (a filter): keep the offset inside the table.
  useEffect(() => {
    if (offsetRef.current > maxOffset()) scrollToOffset(maxOffset());
  }, [count, maxOffset, scrollToOffset]);

  const scrollToIndex = useCallback(
    (index: number) => {
      const target = offsetToShow(index, {
        rowHeight,
        header,
        viewport: geometry.current.viewport,
        offset: offsetRef.current,
      });
      if (target !== null) scrollToOffset(target);
    },
    [rowHeight, header, scrollToOffset],
  );

  const win = rowWindow({
    count,
    rowHeight,
    header,
    viewport: view.viewport,
    offset: view.offset,
    scrollTop: view.scrollTop,
    overscan,
  });
  return { ...win, scrollToIndex, scrollToOffset };
}
