// R567: a column of years reads as years in a data table.
//
// FOUND IN R566's UI test: Explore data on the Grand Prix dashboard printed
// the 2026 season as "2.0k", the compact form a chart axis uses for a
// quantity, and the table's totals row would have added the seasons up. The
// chat's data grid, data prep's preview and column profile, the builder's
// preview and the metric preview wrote numbers the same way.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BiBuildPreview } from "@/components/bi/BiBuildPreview";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { keepsWhole, namesAYear, yearColumns, wholeText } from "@/lib/biColumnKinds";
import { profilePrepColumns } from "@/lib/dataPrepCore";

const read = (p: string) => readFileSync(p, "utf8");

describe("a name that says it holds years", () => {
  it.each([
    "year",
    "Year",
    "YEAR",
    "season",
    "order_year",
    "modelYear",
    "fiscalyear",
    "fiscal_yr",
    "fy",
    "vintage",
    "year_built",
    "yearBuilt",
    "year_of_birth",
    "year(order_date)",
    "Order Year",
  ])("%s", (name) => {
    expect(namesAYear(name)).toBe(true);
  });

  it.each([
    "season_points",
    "yr_sales",
    "years",
    "years_experience",
    "yearly_revenue",
    "revenue",
    "year_total",
    "year_end_balance",
    "year_update",
    "year_lifetime",
    "seasonality",
    "points",
  ])("not %s", (name) => {
    expect(namesAYear(name)).toBe(false);
  });
});

describe("the columns that hold years", () => {
  it("a season of whole four-digit numbers", () => {
    const rows = [
      { season: 2026, driver: "A", points: 25 },
      { season: 2025, driver: "B", points: 18 },
    ];
    expect([...yearColumns(rows, ["season", "driver", "points"])]).toEqual(["season"]);
  });

  it("years given as text, and gaps left out of the judgement", () => {
    const rows = [{ year: "2024" }, { year: null }, { year: "" }, { year: " 2023 " }];
    expect(yearColumns(rows, ["year"]).has("year")).toBe(true);
  });

  it("not by name alone: a year column of offsets", () => {
    expect(yearColumns([{ year: 1 }, { year: 2 }], ["year"]).size).toBe(0);
  });

  it("not by values alone: revenue by region in the thousands", () => {
    const rows = [
      { region: "EMEA", revenue: 4512 },
      { region: "AMER", revenue: 6033 },
    ];
    expect(yearColumns(rows, ["region", "revenue"]).size).toBe(0);
  });

  it("not when one value is out of range, or a fraction, wherever it falls", () => {
    expect(yearColumns([{ year: 2024 }, { year: 12000 }], ["year"]).size).toBe(0);
    expect(yearColumns([{ year: 999 }, { year: 2024 }], ["year"]).size).toBe(0);
    expect(yearColumns([{ year: 2024 }, { year: 2024.5 }, { year: 2023 }], ["year"]).size).toBe(0);
    expect(yearColumns([{ year: "2024" }, { year: "FY24" }], ["year"]).size).toBe(0);
  });

  it("not a column with no values", () => {
    expect(yearColumns([{ year: null }, {}], ["year"]).size).toBe(0);
    expect(yearColumns([], ["year"]).size).toBe(0);
  });

  it("1000 and 9999 are years", () => {
    expect(yearColumns([{ year: 1000 }, { year: 9999 }], ["year"]).size).toBe(1);
  });

  it("is written whole", () => {
    expect(wholeText(2026)).toBe("2026");
    expect(wholeText(" 2026 ")).toBe("2026");
  });

  it("stays a year unless its author chose a currency, a percent or decimals", () => {
    expect(keepsWhole(undefined)).toBe(true);
    expect(keepsWhole({ format: "number" })).toBe(true);
    expect(keepsWhole({})).toBe(true);
    expect(keepsWhole({ format: "currency" })).toBe(false);
    expect(keepsWhole({ format: "percent" })).toBe(false);
    expect(keepsWhole({ decimals: 0 })).toBe(false);
  });
});

const seasons = [
  { season: 2026, driver: "A", points: 1250 },
  { season: 2026, driver: "B", points: 1180 },
  { season: 2025, driver: "C", points: 990 },
];

describe("a data table", () => {
  const table = (extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      createElement(WidgetDataTable, {
        columns: ["season", "driver", "points"],
        rows: seasons,
        ...extra,
      }),
    );

  it("prints the season whole", () => {
    const html = table();
    expect(html).toContain(">2026<");
    expect(html).toContain(">2025<");
    expect(html).not.toContain("2.0k");
  });

  it("totals the points but not the seasons", () => {
    const html = table();
    // 1250 + 1180 + 990
    expect(html).toContain("3.4k");
    // 2026 + 2026 + 2025, in either form
    expect(html).not.toContain("6.1k");
    expect(html).not.toContain("6077");
  });

  it("keeps a quantity compact", () => {
    expect(table()).toContain("1.3k");
  });

  it("keeps the format its author chose", () => {
    const html = table({ columnFormats: { season: { format: "currency" } } });
    expect(html).toContain("$2,026");
  });

  it("keeps the label, prefix and suffix around a year", () => {
    const html = table({ columnFormats: { season: { prefix: "S", label: "Season" } } });
    expect(html).toContain(">S2026<");
    expect(html).toContain("Season");
  });
});

describe("the builder's preview of the raw rows", () => {
  it("prints the season whole and the points compact", () => {
    const html = renderToStaticMarkup(
      createElement(BiBuildPreview, {
        chartSpec: null,
        chartType: "bar",
        preview: { columns: ["season", "driver", "points"], rows: seasons },
        colFormats: {},
      }),
    );
    expect(html).toContain(">2026<");
    expect(html).not.toContain("2.0k");
    expect(html).toContain("1.3k");
  });
});

describe("data prep's column profile", () => {
  it("marks a year column, and only that one", () => {
    const p = profilePrepColumns(seasons, [
      { name: "season", type: "integer" },
      { name: "points", type: "integer" },
      { name: "driver", type: "text" },
    ]);
    expect(p.season.year).toBe(true);
    expect(p.season.min).toBe(2025);
    expect(p.points.year).toBeUndefined();
    expect(p.driver.year).toBeUndefined();
  });

  it("prints the range as years and leaves out the average", () => {
    const src = read("src/components/bi/DataPrepTab.tsx");
    const chips = src.slice(src.indexOf("function ProfileChips")).replace(/\s+/g, "");
    expect(chips).toContain(
      "{p.year?`${wholeText(p.min)}–${wholeText(p.max)}`:`${fmtBiNumber(p.min)}–${fmtBiNumber(p.max)}`}",
    );
    expect(chips).toContain("p.avg!==undefined&&!p.year");
  });
});

describe("the other grids", () => {
  it("data prep's preview", () => {
    const src = read("src/components/bi/DataPrepTab.tsx");
    expect(src).toContain("wholeColumns(preview.rows, preview.columns)");
    expect(src).toContain("formatNumber={previewWhole.has(c) ? wholeText : fmtBiNumber}");
  });

  it("the chat's data", () => {
    const src = read("src/components/data-sql/BiChatMessage.tsx");
    expect(src).toContain("wholeColumns(turn.result.rows, turn.result.columns)");
    expect(src).toContain("formatNumber={whole.has(c) ? wholeText : fmtBiNumber}");
  });

  it("a metric's preview", () => {
    const src = read("src/components/bi/BiMetricSource.tsx");
    expect(src).toContain("wholeColumns(mmPreview.rows, mmPreview.columns)");
    expect(src).toContain("formatNumber={mmWhole?.has(c) ? wholeText : (n) => fmtBiValue(n)}");
  });
});
