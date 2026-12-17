// A workbook's computed columns, and the card that previews them.
//
// FOUND 2026-12-17 on 8080. A sheet the analyst answered had "region" and
// "total_revenue"; the plan's "Total Revenue" column was a formula naming the
// planned SQL's column, which resolved to column A, so every cell computed from
// the region names. The chat's card showed it blank, as it showed EVERY
// computed column blank: the thumbnail was drawn before any formula was
// computed. Its numbers printed every digit of the float, 123376.12259999999.
import { describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ runQueryUnlimited: vi.fn() }));
vi.mock("@/lib/sqlEngine", () => ({
  listDatasets: async () => [],
  runQuery: vi.fn(),
  runQueryUnlimited: (sql: string, cap: number) => engine.runQueryUnlimited(sql, cap),
}));
vi.mock("@/lib/biAgent", () => ({
  generateSql: vi.fn(),
  planQuestion: vi.fn(),
  loadSavedMetrics: async () => [],
  loadSemantics: async () => new Map(),
  llmJson: vi.fn(),
}));

const { materializeXlsxPlan, withKnownColumns } = await import("@/lib/docGen/build");
const { thumbCellText } = await import("@/lib/docGen/docThumb");
const { withComputedValues } = await import("@/lib/docGen/xlsxValues");

describe("a computed column", () => {
  it("is kept when its formula names only columns the sheet has", () => {
    const cols = [
      { header: "Share", formula: "={col:total}{row}/100" },
      { header: "Double share", formula: "={col:Share}{row}*2" },
    ];
    expect(withKnownColumns("S", ["region", "total"], cols)).toEqual(cols);
  });

  it("is left out, and the card told, when its formula names a column the data lacks", () => {
    const repairs: string[] = [];
    const kept = withKnownColumns(
      "Revenue",
      ["region", "total_revenue"],
      [
        { header: "Total Revenue", formula: "={col:revenue}{row}" },
        // Names the dropped column, spelled as the data's own column: it is
        // read from that one (2026-12-18), not dropped with it.
        { header: "Twice", formula: "={col:Total Revenue}{row}*2" },
        { header: "Thousands", formula: "={col:total_revenue}{row}/1000" },
      ],
      repairs,
    );
    expect(kept.map((c) => c.header)).toEqual(["Twice", "Thousands"]);
    expect(repairs).toEqual([
      'Revenue: left out the column "Total Revenue", whose formula used "revenue", which the data does not have',
    ]);
  });

  it("never reaches the workbook pointing at the wrong column", async () => {
    engine.runQueryUnlimited.mockResolvedValue({
      columns: ["region", "total_revenue"],
      rows: [
        { region: "APAC", total_revenue: 123376.12259999999 },
        { region: "EMEA", total_revenue: 110281.88 },
      ],
      total: 2,
      capped: false,
    });
    const out = await materializeXlsxPlan(
      {
        sheets: [
          {
            name: "Revenue",
            sourceSql: "SELECT region, SUM(net_usd) AS total_revenue FROM revenue GROUP BY region",
            computedColumns: [{ header: "Total Revenue", formula: "={col:revenue}{row}" }],
            totals: {
              label: "Total",
              cells: [
                {
                  column: "total_revenue",
                  formula: "=SUM({col:total_revenue}{first}:{col:total_revenue}{last})",
                },
                { column: "region", formula: "=COUNTA({col:Region}{first}:{col:Region}{last})" },
              ],
            },
          },
        ],
      } as never,
      "sample",
    );
    const sheet = out.sheets[0];
    expect(sheet.headers).toEqual(["region", "total_revenue"]);
    expect(sheet.rows[2]).toEqual(["Total", { formula: "=SUM(B2:B3)" }]);
    expect(out.repairs).toContain(
      'Revenue: left out the column "Total Revenue", whose formula used "revenue", which the data does not have',
    );
    expect(out.repairs).toContain(
      'Revenue: left out the total under "region", whose cell holds the row\'s label',
    );
  });
});

describe("a sheet's totals", () => {
  // FOUND 2026-12-18 on 8080 in the document preview: the data's columns came
  // back as "TotalRevenue", the plan's totals named "Total Revenue", and every
  // total was skipped without a word, leaving a "Total" label alone in its row.
  const rows = {
    columns: ["Region", "TotalRevenue"],
    rows: [
      { Region: "APAC", TotalRevenue: 3 },
      { Region: "EMEA", TotalRevenue: 2 },
    ],
    total: 2,
    capped: false,
  };

  it("find their column however the plan spells it", async () => {
    engine.runQueryUnlimited.mockResolvedValue(rows);
    const out = await materializeXlsxPlan(
      {
        sheets: [
          {
            name: "Revenue",
            sourceSql: "SELECT 1",
            computedColumns: [{ header: "Share", formula: "={col:total revenue}{row}/5" }],
            totals: {
              label: "Total",
              cells: [
                {
                  column: "Total Revenue",
                  formula: "=SUM({col:Total Revenue}{first}:{col:Total Revenue}{last})",
                },
              ],
            },
          },
        ],
      } as never,
      "sample",
    );
    const sheet = out.sheets[0];
    expect(sheet.headers).toEqual(["Region", "TotalRevenue", "Share"]);
    expect(sheet.rows[0][2]).toEqual({ formula: "=B2/5" });
    expect(sheet.rows[2]).toEqual(["Total", { formula: "=SUM(B2:B3)" }, null]);
    expect(out.repairs).toEqual([]);
  });

  it("take a column's letter as the column, as Excel names it", async () => {
    // How the plan named them on 8080 (2026-12-18): "B", not the header.
    engine.runQueryUnlimited.mockResolvedValue(rows);
    const out = await materializeXlsxPlan(
      {
        sheets: [
          {
            name: "Revenue",
            sourceSql: "SELECT 1",
            totals: {
              label: "Total",
              cells: [{ column: "B", formula: "=SUM({col:B}{first}:{col:B}{last})" }],
            },
          },
        ],
      } as never,
      "sample",
    );
    expect(out.sheets[0].rows[2]).toEqual(["Total", { formula: "=SUM(B2:B3)" }]);
    expect(out.repairs).toEqual([]);
  });

  it("are not counted again by a whole-column sum", async () => {
    // On 8080 (2026-12-18) a computed column was =SUM(B:B): with the totals row
    // in place it showed twice the real total.
    engine.runQueryUnlimited.mockResolvedValue(rows);
    const out = await materializeXlsxPlan(
      {
        sheets: [
          {
            name: "Revenue",
            sourceSql: "SELECT 1",
            computedColumns: [
              { header: "All", formula: "=SUM({col:TotalRevenue}:{col:TotalRevenue})" },
            ],
            totals: { label: "Total", cells: [{ column: "B", formula: "=SUM($B:$B)" }] },
          },
        ],
      } as never,
      "sample",
    );
    const sheet = out.sheets[0];
    expect(sheet.rows[0][2]).toEqual({ formula: "=SUM(B2:B3)" });
    expect(sheet.rows[2][1]).toEqual({ formula: "=SUM($B2:$B3)" });
  });

  it("say so when a total has no column, and leave no label alone", async () => {
    engine.runQueryUnlimited.mockResolvedValue(rows);
    const out = await materializeXlsxPlan(
      {
        sheets: [
          {
            name: "Revenue",
            sourceSql: "SELECT 1",
            totals: {
              label: "Total",
              cells: [
                { column: "Margin", formula: "=SUM({col:Margin}{first}:{col:Margin}{last})" },
              ],
            },
          },
        ],
      } as never,
      "sample",
    );
    expect(out.sheets[0].rows).toHaveLength(2);
    expect(out.repairs).toContain(
      'Revenue: left out the total under "Margin", a column the sheet does not have',
    );
  });
});

describe("the workbook's card", () => {
  it("shows what a formula computes, and numbers as Excel's General format does", () => {
    expect(thumbCellText(123376.12259999999)).toBe("123376.1226");
    expect(thumbCellText(42)).toBe("42");
    expect(thumbCellText("APAC")).toBe("APAC");
    expect(thumbCellText({ formula: "=B2*2", value: 246752.24519999998 })).toBe("246752.2452");
    expect(thumbCellText({ formula: "=B2*2" })).toBe("");
    expect(thumbCellText(null)).toBe("");
  });

  it("is drawn from a plan whose formulas were computed", () => {
    const { plan } = withComputedValues({
      sheets: [{ name: "S", headers: ["a", "b"], rows: [[2, { formula: "=A2*3" }]] }],
    } as never);
    expect(thumbCellText(plan.sheets[0].rows[0][1])).toBe("6");
  });
});
