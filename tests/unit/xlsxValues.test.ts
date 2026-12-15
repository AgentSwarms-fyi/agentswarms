// A Deep workbook's formulas carry the values the app computed for them.
//
// LibreOffice used to recalculate every workbook so a preview that does not
// calculate showed numbers, not blank cells; it left the doc-gen image
// (2026-12-15, MPL-2.0). The app's own spreadsheet engine computes the values
// now, and the service stores them beside each formula.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { withComputedValues } from "@/lib/docGen/xlsxValues";
import type { MaterializedXlsxPlan } from "@/lib/docGen/types";

const plan: MaterializedXlsxPlan = {
  sheets: [
    {
      name: "Bill of Quantities",
      headers: ["Item", "Qty", "Price", "Amount"],
      rows: [
        ["Cable", 2, 3.5, { formula: "B2*C2", format: "$#,##0.00" }],
        ["007", 4, 1.25, { formula: "B3*C3" }],
        ["Total", null, null, { formula: "SUM(D2:D3)" }],
      ],
    },
    {
      name: "Summary",
      headers: ["What", "Value"],
      rows: [
        ["Total", { formula: "'Bill of Quantities'!D4" }],
        ["Size", { formula: 'IF(\'Bill of Quantities\'!D4>10,"big","small")' }],
        ["Over ten", { formula: "'Bill of Quantities'!D4>10" }],
        ["Item code", { formula: "'Bill of Quantities'!A3" }],
        ["Unknown", { formula: "NOSUCHFUNCTION(1)" }],
      ],
    },
  ],
};

describe("each formula's value, computed before the workbook is written", () => {
  const { plan: out, count } = withComputedValues(plan);
  const cell = (s: number, r: number, c: number) => out.sheets[s]!.rows[r]![c];

  it("computes arithmetic, totals and references to another sheet", () => {
    expect(cell(0, 0, 3)).toEqual({ formula: "B2*C2", format: "$#,##0.00", value: 7 });
    expect(cell(0, 2, 3)).toMatchObject({ value: 12 });
    expect(cell(1, 0, 1)).toMatchObject({ value: 12 });
  });

  it("keeps text, text that looks like a number, and flags as they are", () => {
    expect(cell(1, 1, 1)).toMatchObject({ value: "big" });
    expect(cell(1, 2, 1)).toMatchObject({ value: true });
    // "007" was written as text; a reference to it is the text, not 7.
    expect(cell(1, 3, 1)).toMatchObject({ value: "007" });
  });

  it("leaves a formula it cannot compute without a value, rather than guessing", () => {
    expect(cell(1, 4, 1)).toEqual({ formula: "NOSUCHFUNCTION(1)" });
    expect(count).toEqual({ formulas: 8, computed: 7 });
  });

  it("does not change the plan it was given, or any literal cell", () => {
    expect(plan.sheets[0]!.rows[0]![3]).toEqual({ formula: "B2*C2", format: "$#,##0.00" });
    expect(out.sheets[0]!.rows[1]![0]).toBe("007");
    expect(out.sheets[0]!.rows[2]![1]).toBeNull();
  });
});

describe("where the values go", () => {
  it("is the Deep path's request, and the service stores them beside each formula", () => {
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain("const { plan: valued } = withComputedValues(plan);");
    expect(page).toContain("body: JSON.stringify({ plan: valued }),");
    const py = readFileSync("docgen-service/renderer_xlsx.py", "utf8");
    expect(py).toContain('if isinstance(value.get("value"), (int, float, str, bool)):');
    // Excel still recalculates on open: a stored value never stands in for the formula.
    expect(py).toContain("wb.calculation.fullCalcOnLoad = True");
    expect(py).not.toMatch(/soffice|subprocess/);
  });
});
