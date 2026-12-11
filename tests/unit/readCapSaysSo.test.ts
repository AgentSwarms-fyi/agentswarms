// R693: a read the engine cut says it was cut.
//
// runLakehouseStatement hands the app at most LAKEHOUSE_READ_ROW_CAP (100,000)
// rows whatever rowCap its caller asks for, and marks the result truncated.
// Two callers asked for one row over their own limit and looked for it, so at
// the 100,000 cap they never saw it: a Sheets download of a bigger table, and
// a data prep flow over a bigger lakehouse table, both said nothing was left
// out. Each now reads the engine's own flag as well.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const rd = (p: string) => readFileSync(p, "utf8");

describe("a cut read says so", () => {
  it("the engine's cap is one named constant", () => {
    const core = rd("src/utils/lakehouse/core.server.ts");
    expect(core).toContain("export const LAKEHOUSE_READ_ROW_CAP = 100_000;");
    expect(core).not.toMatch(/rowCap \?\? ROW_CAP, 100_000\)/);
    expect(core.match(/rowCap \?\? ROW_CAP, LAKEHOUSE_READ_ROW_CAP\)/g)?.length).toBe(2);
  });

  it("a Sheets download reads the flag, and names what stopped it", () => {
    const fns = rd("src/utils/sheetsTables.functions.ts");
    expect(fns).toContain("const cap = Math.min(sheetsExportMaxRows, LAKEHOUSE_READ_ROW_CAP);");
    expect(fns).toContain("const truncated = res.truncated || res.rows.length > cap;");
    expect(fns).toContain('capBy: cap < sheetsExportMaxRows ? "engine" : "setting"');
    const dl = rd("src/components/sheets/download.ts");
    expect(dl).toContain(
      'r.capBy === "engine" ? "the most one read returns" : "SHEETS_EXPORT_MAX_ROWS"',
    );
  });

  it("data prep over the lakehouse reads it, for its sources and its output", () => {
    const prep = rd("src/utils/bi/prep.server.ts");
    expect(prep).toContain("if (res.truncated || res.rows.length > cap) truncated.push(name);");
    expect(prep).toContain("outputCapped: res.truncated || produced.length > cap,");
  });
});
