// R692: a table sheet shows any number of rows.
//
// It sized its scroll area as rows x 26 px, and browsers stop an element's
// height near 33.5 million px (Chrome) and 17.9 million (Firefox): past about
// 1.29 million rows the rest of the table could not be scrolled to. The rows
// on screen are now arithmetic, and the scroll area is capped.
import { describe, expect, it } from "vitest";

import {
  MAX_SCROLL_PX,
  offsetToShow,
  rowWindow,
  scrollRatio,
} from "@/components/sheets/useFixedRows";

const ROW = 26;
const HEADER = 30;

describe("the rows on screen", () => {
  it("a table that fits scrolls one px for one px, rows where they always were", () => {
    expect(scrollRatio(1000, ROW, HEADER, 600)).toBe(1);
    const w = rowWindow({
      count: 1000,
      rowHeight: ROW,
      header: HEADER,
      viewport: 600,
      offset: 2600,
      scrollTop: 2600,
      overscan: 2,
    });
    expect(w.height).toBe(HEADER + 1000 * ROW);
    expect(w.rows[0]).toEqual({ index: 98, top: HEADER + 98 * ROW });
    // Rows 100-121 are on screen (570 px under the header), two more each side.
    expect(w.rows.at(-1)?.index).toBe(124);
  });

  it("ten million rows: the scroll area stays under every browser's limit", () => {
    const count = 10_000_000;
    expect(count * ROW).toBeGreaterThan(33_554_428);
    const ratio = scrollRatio(count, ROW, HEADER, 600);
    expect(ratio).toBeGreaterThan(17);
    // The scrollbar at its end is the table at its end.
    const shown = MAX_SCROLL_PX + HEADER - 600;
    const w = rowWindow({
      count,
      rowHeight: ROW,
      header: HEADER,
      viewport: 600,
      offset: shown * ratio,
      scrollTop: shown,
      overscan: 0,
    });
    expect(w.height).toBe(HEADER + MAX_SCROLL_PX);
    const last = w.rows.at(-1)!;
    expect(last.index).toBe(count - 1);
    // Its bottom is the scroll area's bottom: nothing drawn past it.
    expect(last.top + ROW).toBeCloseTo(w.height, 6);
  });

  it("a billion rows still draws only what is on screen", () => {
    const w = rowWindow({
      count: 1_000_000_000,
      rowHeight: ROW,
      header: HEADER,
      viewport: 800,
      offset: 500_000_000 * ROW,
      scrollTop: 7_000_000,
      overscan: 20,
    });
    expect(w.rows.length).toBeLessThan(80);
    expect(w.rows.some((r) => r.index === 500_000_000)).toBe(true);
  });

  it("brings a row into view only when it is not", () => {
    const at = { rowHeight: ROW, header: HEADER, viewport: 600, offset: 0 };
    expect(offsetToShow(3, at)).toBeNull();
    expect(offsetToShow(9_999_999, at)).toBe(10_000_000 * ROW - (600 - HEADER));
    expect(offsetToShow(5, { ...at, offset: 1000 })).toBe(5 * ROW);
  });
});
