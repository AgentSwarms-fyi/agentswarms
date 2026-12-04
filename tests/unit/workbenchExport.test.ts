// R599: the workbench's CSV and Excel buttons wrote only the rows on screen
// (50 from the local engine) under a plain file name while the header said
// the result was larger; and a warehouse result cut at its limit read
// "1000 rows · truncated from 1000", a total nobody had counted.

import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import type { QueryResult } from "@/lib/sqlEngine";
import {
  WORKBENCH_EXPORT_MAX_ROWS,
  exportFileName,
  exportMessage,
  resultCountLabel,
  workbenchExportRows,
} from "@/lib/workbenchExport";

const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));
const result = (over: Partial<QueryResult>): QueryResult => ({
  columns: ["id"],
  rows: rowsOf(over.row_count ?? 3),
  row_count: 3,
  total_matched: 3,
  capped: false,
  duration_ms: 5,
  ...over,
});

describe("the result header", () => {
  it("counts a whole result plainly", () => {
    expect(resultCountLabel(result({}))).toBe("3 rows");
    expect(resultCountLabel(result({ row_count: 1, total_matched: 1 }))).toBe("1 row");
  });

  it("gives the total a local result knows", () => {
    expect(resultCountLabel(result({ row_count: 50, total_matched: 1234, capped: true }))).toBe(
      "first 50 of 1,234 rows",
    );
  });

  it("claims no total for a warehouse that stopped at its limit", () => {
    const label = resultCountLabel(
      result({ row_count: 1000, total_matched: 1000, capped: true, total_known: false }),
    );
    expect(label).toBe("first 1,000 rows · more not fetched");
    expect(label).not.toContain("of 1,000");
  });
});

describe("what a download writes", () => {
  const never = vi.fn(async () => {
    throw new Error("must not run");
  });

  it("writes a whole result as it is, without running anything", async () => {
    const out = await workbenchExportRows(result({}), { sql: "SELECT 1", local: true }, never);
    expect(out).toMatchObject({ partial: false, total: 3 });
    expect(out.rows).toHaveLength(3);
    expect(never).not.toHaveBeenCalled();
  });

  it("runs a capped local query again for all its rows, the query that ran", async () => {
    const runAll = vi.fn(async (_sql: string, max: number) => ({
      columns: ["id"],
      rows: rowsOf(Math.min(1234, max)),
      total: 1234,
      capped: 1234 > max,
    }));
    const out = await workbenchExportRows(
      result({ row_count: 50, total_matched: 1234, capped: true }),
      { sql: "SELECT * FROM orders", local: true },
      runAll,
    );
    expect(runAll).toHaveBeenCalledWith("SELECT * FROM orders", WORKBENCH_EXPORT_MAX_ROWS);
    expect(out.rows).toHaveLength(1234);
    expect(out).toMatchObject({ partial: false, total: 1234 });
    expect(exportFileName(out)).toBe("query-result");
  });

  it("says so when a local result is past the download ceiling", async () => {
    const runAll = async (_sql: string, max: number) => ({
      columns: ["id"],
      rows: rowsOf(max),
      total: max + 5,
      capped: true,
    });
    const out = await workbenchExportRows(
      result({ row_count: 50, total_matched: WORKBENCH_EXPORT_MAX_ROWS + 5, capped: true }),
      { sql: "SELECT * FROM big", local: true },
      runAll,
    );
    expect(out.partial).toBe(true);
    expect(exportFileName(out)).toBe(`query-result-first-${WORKBENCH_EXPORT_MAX_ROWS}-rows`);
    const msg = exportMessage(out);
    expect(msg.kind).toBe("warning");
    // In the reader's own grouping, as the page writes it.
    expect(msg.text).toContain(
      `${WORKBENCH_EXPORT_MAX_ROWS.toLocaleString()} of ${(WORKBENCH_EXPORT_MAX_ROWS + 5).toLocaleString()}`,
    );
  });

  it("does not run a capped warehouse query again, and names the file as partial", async () => {
    const out = await workbenchExportRows(
      result({ row_count: 1000, total_matched: 1000, capped: true, total_known: false }),
      { sql: "SELECT * FROM sales", local: false },
      never,
    );
    expect(never).not.toHaveBeenCalled();
    expect(out).toMatchObject({ partial: true, total: null });
    expect(exportFileName(out)).toBe("query-result-first-1000-rows");
    const msg = exportMessage(out);
    expect(msg.kind).toBe("warning");
    expect(msg.text).toContain("the warehouse stopped there");
    expect(msg.text).not.toMatch(/of 1,000/);
  });

  it("reports a whole download as such", () => {
    expect(exportMessage({ columns: [], rows: rowsOf(2), partial: false, total: 2 })).toEqual({
      kind: "success",
      text: "Downloaded 2 rows",
    });
  });
});

describe("the workbench uses them (R599)", () => {
  const src = readFileSync("src/routes/_authenticated/data-sql.tsx", "utf8").replace(/\s+/g, " ");

  it("downloads the query's rows, not the grid's", () => {
    expect(src).toContain(
      "const out = await workbenchExportRows(result, ranQuery, runQueryUnlimited);",
    );
    expect(src).toContain("const name = exportFileName(out);");
    expect(src).not.toContain('downloadCsv(result.columns, result.rows, "query-result")');
    expect(src).toContain('onClick={() => void handleDownload("csv")}');
    expect(src).toContain('onClick={() => void handleDownload("xlsx")}');
  });

  it("remembers the query that produced the result, from either way of running it", () => {
    expect(src).toContain('setRanQuery({ sql, local: dataSource === "local" });');
    expect(src).toContain('setRanQuery({ sql: seed.sql, local: seed.dataSource === "local" });');
  });

  it("claims no total for a capped warehouse result", () => {
    expect(src).toContain("total_known: !j.truncated,");
    expect(src).toContain("{resultCountLabel(result)}");
    expect(src).not.toContain("truncated from ${result.total_matched}");
  });
});
