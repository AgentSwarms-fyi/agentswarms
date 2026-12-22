// FOUND ON THE PAGE (2026-12-22), while checking the test team's highlight: a
// rule shading whole rows left white holes. "Returned", a little wider than its
// column, ran on over the empty note beside it and painted that cell plain.
// Every cell a text runs on over now keeps its fill, as in Excel.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SheetGrid, type CellDecoration } from "@/components/sheets/SheetGrid";
import { WorkbookEngine, type GridData } from "@/lib/sheets/engine";
import { spillFill } from "@/lib/sheets/spillFill";

const noop = () => {};
const LONG = "Returned to the shop"; // about 144 px with the test's plain measure
const RED = "#FFC7CE";
const GREEN = "#C6EFCE";

/** The style of one cell, drawn with columns 64 px wide. */
function styleOf(
  cell: string,
  cells: GridData["cells"],
  decorate?: (r: number, c: number) => CellDecoration | undefined,
): string {
  const colWidths = Object.fromEntries([0, 1, 2, 3, 4, 5].map((c) => [String(c), 64]));
  const engine = new WorkbookEngine([
    { id: "s", name: "S", kind: "grid", grid: { cells, colWidths } },
  ]);
  const html = renderToStaticMarkup(
    createElement(SheetGrid, {
      engine,
      tabId: "s",
      rev: 0,
      rowCount: 20,
      colCount: 6,
      grid: engine.gridOf("s"),
      zoom: 1,
      selection: { anchor: { row: 9, col: 0 }, focus: { row: 9, col: 0 } },
      onSelect: noop,
      editing: null,
      onEditChange: noop,
      onCommit: noop,
      onKey: noop,
      onColWidth: noop,
      onRowHeight: noop,
      onFill: noop,
      onNearEnd: noop,
      editorRef: { current: null },
      gridRef: { current: null },
      onType: noop,
      decorate,
    }),
  );
  return new RegExp(`data-cell="${cell}"[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
}

describe("text running on over its empty neighbours", () => {
  it("leaves a rule's colour showing in every cell it crosses", () => {
    const style = styleOf("A1", { "0,0": { i: LONG } }, (r) => (r === 0 ? { bg: RED } : undefined));
    expect(style).toContain(
      `linear-gradient(to right, ${RED} 0px 64px, ${RED} 64px 128px, ${RED} 128px 192px)`,
    );
  });

  it("shows each cell's own fill, and the sheet where there is none", () => {
    const style = styleOf("A1", { "0,0": { i: LONG }, "0,1": { i: "", s: { bg: GREEN } } });
    expect(style).toContain(
      `linear-gradient(to right, var(--background) 0px 64px, ${GREEN} 64px 128px, var(--background) 128px 192px)`,
    );
  });

  it("keeps the fills in place when the text runs on to the left", () => {
    const style = styleOf("C1", { "0,2": { i: LONG, s: { align: "right", bg: RED } } });
    expect(style).toContain(
      `linear-gradient(to right, var(--background) 0px 64px, var(--background) 64px 128px, ${RED} 128px 192px)`,
    );
  });

  it("still stops at a neighbour that has something in it", () => {
    const style = styleOf("A1", { "0,0": { i: LONG }, "0,1": { i: "x" } }, () => ({ bg: RED }));
    expect(style).not.toContain("linear-gradient");
    expect(style).toContain(`background:${RED}`);
  });

  it("needs no bands when nothing under the text is filled", () => {
    expect(spillFill([{ width: 64 }, { width: 64 }])).toBeUndefined();
    expect(styleOf("A1", { "0,0": { i: LONG } })).not.toContain("linear-gradient");
  });
});
