// DATE and TIMESTAMP, written the same way by both engines (R197).
//
// FOUND IN R197, sweep 4 ("two surfaces, two answers"). The browser engine
// handed DATE and TIMESTAMP on as Arrow's epoch milliseconds: the Workbench
// grid showed `1640995200000 | 1641254400000` where the server engine shows
// `2022-01-01 00:00:00 | 2022-01-04`, a CSV export wrote the number, and a
// chart's auto axis labelled the browser's rows "2022-01-01, 2022-02-01" and
// the server's (a lakehouse tile) "2026-02-01 00:00:00, 2026-03-01 00:00:00".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { autoDateGrain, hasRawDateValues, labelRowsX } from "@/lib/biChartMath";
import { isArrowTextColumn } from "@/lib/arrowCells";
import { dateTextFromDays, timestampTextFromMicros } from "@/lib/duckdbText";

// R589: dates and timestamps are now read from the numbers Arrow stores
// (lib/arrowCells), and written with the server's own text rules
// (lib/duckdbText). The two-engine comparison is engineValueText.test.ts.
describe("a DATE, a TIMESTAMP and a TIMESTAMPTZ, written as the server engine writes them", () => {
  const day = (ms: number) => Math.round(ms / 86_400_000);
  const micros = (ms: number) => BigInt(ms) * BigInt(1000);

  it("writes each as the server engine does", () => {
    expect(dateTextFromDays(day(Date.UTC(2022, 0, 1)))).toBe("2022-01-01");
    expect(timestampTextFromMicros(micros(Date.UTC(2026, 8, 30, 22, 30)), false)).toBe(
      "2026-09-30 22:30:00",
    );
    expect(timestampTextFromMicros(micros(Date.UTC(2026, 8, 30)), true)).toBe(
      "2026-09-30 00:00:00+00",
    );
  });

  it("keeps the fraction, without trailing zeros", () => {
    expect(timestampTextFromMicros(micros(Date.UTC(2026, 0, 1, 0, 0, 0, 250)), false)).toBe(
      "2026-01-01 00:00:00.25",
    );
    expect(timestampTextFromMicros(micros(Date.UTC(2026, 0, 1, 0, 0, 0, 7)), false)).toBe(
      "2026-01-01 00:00:00.007",
    );
  });
});

describe("which browser-engine columns are read as dates", () => {
  const type = (typeId: number) => ({ typeId });

  it("knows a date and a timestamp by their general id or their own", () => {
    for (const id of [8, -13, -14, 10, -15, -16, -17, -18]) {
      expect(isArrowTextColumn(type(id))).toBe(true);
    }
  });

  it("leaves numbers and text to the plain reader", () => {
    for (const id of [2, -5, 3, -12, 5]) expect(isArrowTextColumn(type(id))).toBe(false);
    expect(isArrowTextColumn(null)).toBe(false);
  });
});

describe("the chart's auto axis", () => {
  const server = [
    { month: "2026-01-01 00:00:00", orders: 272 },
    { month: "2026-02-01 00:00:00", orders: 273 },
    { month: "2026-03-01 00:00:00", orders: 291 },
  ];
  const epochs = [
    { month: Date.UTC(2026, 0, 1), orders: 272 },
    { month: Date.UTC(2026, 1, 1), orders: 273 },
    { month: Date.UTC(2026, 2, 1), orders: 291 },
  ];

  it("reads the engines' TIMESTAMP text as raw dates, the way it reads an epoch", () => {
    expect(hasRawDateValues(server, "month")).toBe(true);
    expect(hasRawDateValues(epochs, "month")).toBe(true);
    expect(hasRawDateValues([{ m: "2026-01-01 00:00:00+00" }], "m")).toBe(true);
    expect(hasRawDateValues([{ m: "2026-01-01T00:00:00.5Z" }], "m")).toBe(true);
  });

  it("labels one query's rows the same whichever engine answered", () => {
    const grain = autoDateGrain(server, "month");
    expect(grain).not.toBeNull();
    expect(autoDateGrain(epochs, "month")).toBe(grain);
    const labels = (rows: Record<string, unknown>[]) =>
      labelRowsX(rows, "month", grain!).map((r) => r.month);
    expect(labels(server)).toEqual(labels(epochs));
  });

  it("still leaves a label a person wrote as it is, a bare day included", () => {
    expect(hasRawDateValues([{ m: "2026-01" }, { m: "2026-02" }], "m")).toBe(false);
    expect(hasRawDateValues([{ m: "Q1 2026" }], "m")).toBe(false);
    // Text cannot tell a DATE from strftime(d, '%Y-%m-%d'); a label is kept.
    expect(hasRawDateValues([{ m: "2026-01-05" }], "m")).toBe(false);
  });
});

describe("the browser engine", () => {
  const SRC = readFileSync("src/lib/browserDuckdb.ts", "utf8");

  it("reads every result through readArrowTable, the server's rules", () => {
    const run = SRC.slice(SRC.indexOf("export async function runBrowserSql"));
    expect(run).toContain("return readArrowTable(await conn.query(safe));");
  });
});
