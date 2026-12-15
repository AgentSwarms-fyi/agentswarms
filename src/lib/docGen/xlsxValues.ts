// Each formula's value, worked out before a workbook is written.
//
// A workbook keeps a formula and, beside it, the value it last came to. Excel,
// LibreOffice and Google Sheets calculate on open, so the stored value matters
// only to what does not calculate: a mail or file preview, which otherwise
// shows the cell blank. The doc-gen service used to round-trip every workbook
// through LibreOffice to store these values; LibreOffice is MPL-2.0 and left
// the image (2026-12-15). The app's own spreadsheet engine computes them here,
// the service stores them (docgen-service/renderer_xlsx.py), and the workbook
// still asks Excel to recalculate everything on open.
//
// A formula the engine cannot compute (a function it lacks, an error) gets no
// value: the cell fills in when the file is opened in a spreadsheet program.
import { cellKey } from "@/lib/sheets/a1";
import { WorkbookEngine, type CellInput, type SheetDef } from "@/lib/sheets/engine";

import type { MaterializedXlsxPlan, XlsxCell } from "./types";

/** What the engine is typed, for a literal: text is forced to stay text. */
function inputOf(cell: XlsxCell): string | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "object") return `=${String(cell.formula).replace(/^=/, "")}`;
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : null;
  // "007", "1/2", "TRUE" written as text must not become a number or a flag.
  return `'${cell}`;
}

export type ComputedCount = { formulas: number; computed: number };

/**
 * The plan with `value` on every formula cell the engine could compute, and
 * how many it computed. The plan passed in is not changed.
 */
export function withComputedValues(plan: MaterializedXlsxPlan): {
  plan: MaterializedXlsxPlan;
  count: ComputedCount;
} {
  const defs: SheetDef[] = plan.sheets.map((sheet, si) => {
    const cells: Record<string, CellInput> = {};
    sheet.headers.forEach((h, c) => {
      cells[cellKey(0, c)] = { i: `'${h}` };
    });
    sheet.rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        const i = inputOf(cell);
        if (i !== null) cells[cellKey(r + 1, c)] = { i };
      });
    });
    return { id: `s${si}`, name: sheet.name, kind: "grid", grid: { cells } };
  });

  const count: ComputedCount = { formulas: 0, computed: 0 };
  let engine: WorkbookEngine;
  try {
    engine = new WorkbookEngine(defs);
  } catch {
    // A workbook the engine cannot load still gets written, with no values.
    for (const s of plan.sheets)
      for (const row of s.rows)
        for (const cell of row) if (cell && typeof cell === "object") count.formulas++;
    return { plan, count };
  }

  const sheets = plan.sheets.map((sheet, si) => ({
    ...sheet,
    rows: sheet.rows.map((row, r) =>
      row.map((cell, c): XlsxCell => {
        if (!cell || typeof cell !== "object") return cell;
        count.formulas++;
        const v = engine.getValue(`s${si}`, r + 1, c);
        if (
          (typeof v === "number" && Number.isFinite(v)) ||
          typeof v === "string" ||
          typeof v === "boolean"
        ) {
          count.computed++;
          return { ...cell, value: v };
        }
        // null (an empty reference), an error, or a value still pending.
        return cell;
      }),
    ),
  }));
  return { plan: { ...plan, sheets }, count };
}
