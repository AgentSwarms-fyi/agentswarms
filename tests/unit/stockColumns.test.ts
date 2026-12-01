// R571: a level repeated across dates is not added up across them.
//
// FOUND IN R570's UI test: Explore data on the People sample's "Headcount by
// department" totalled HEADCOUNT as 6.0k, eighteen months of about 340 people
// added together. Headcount is a level at each month: six departments' make
// the company's, but a department's months count the same people again.
// HIRES and EXITS happen within a month and add up.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { describeResultFacts } from "@/lib/biAgent";
import { latestPeriod, namesAStock, periodColumn, stockColumns } from "@/lib/biColumnKinds";
import { computeInsight, measureKindFor } from "@/lib/biInsights";
import { buildPivot } from "@/lib/biPivot";

type Row = Record<string, unknown>;

/** A bundled sample as the engine returns it: numbers as numbers. */
function sample(name: string): Row[] {
  const [head, ...lines] = fs
    .readFileSync(`src/assets/sample-data/${name}.csv`, "utf8")
    .trim()
    .split(/\r?\n/);
  const cols = head.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(
      cols.map((c, i) => {
        const v = cells[i] ?? "";
        return [c, v === "" ? null : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v];
      }),
    );
  });
}

// 18 months × 6 departments: Month, Department, Headcount, Hires, Exits, Attrition Pct.
const monthly = sample("hr_dept_monthly");
const cols = Object.keys(monthly[0]);

const footOf = (columns: string[], rows: Row[]) => {
  const html = renderToStaticMarkup(createElement(WidgetDataTable, { columns, rows }));
  const foot = html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>"));
  const cells = [...foot.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  return (c: string) => cells[columns.indexOf(c)];
};

describe("a name that says level", () => {
  it.each([
    "headcount",
    "Headcount",
    "Head Count",
    "headcount_eom",
    "total_headcount",
    "fte",
    "closing_balance",
    "Balance USD",
    "inventory_units",
    "units_on_hand",
    "backlog",
    "population_m",
    "aum",
    "loans_outstanding",
    "open_tickets",
    "activeUsers",
  ])("%s", (name) => {
    expect(namesAStock(name)).toBe(true);
  });

  it.each([
    "Hires",
    "Exits",
    "employees",
    "new_employees",
    "subscribers",
    "balance_change",
    "population_growth",
    "inventory_turnover",
    "active_minutes",
    "open_days",
    "stock_price",
    "sales",
    "",
  ])("not %s", (name) => {
    expect(namesAStock(name)).toBe(false);
  });
});

describe("the column that dates the rows", () => {
  it("is the month each department is counted in", () => {
    expect(periodColumn(monthly)).toBe("Month");
  });

  it("is the year each country is counted in", () => {
    const health = sample("world_health_indicators");
    expect(periodColumn(health)).toBe("year");
    expect([...stockColumns(health, ["population_m", "life_expectancy"]).stocks]).toEqual([
      "population_m",
    ]);
  });

  it("is a date for company totals with nothing else to tell rows apart", () => {
    const rows = [
      { month: "2026-01", headcount: 340 },
      { month: "2026-02", headcount: 344 },
    ];
    expect(periodColumn(rows)).toBe("month");
  });

  it("can be dates as dates", () => {
    const rows = [
      { at: new Date("2026-01-31"), team: "A", balance: 5 },
      { at: new Date("2026-02-28"), team: "A", balance: 6 },
    ];
    expect(periodColumn(rows)).toBe("at");
  });

  it("is none when each thing is in the rows once", () => {
    // Accounts opened on their own dates: their balances add up.
    const rows = [
      { account: "A-1", opened_date: "2024-03-01", balance: 120 },
      { account: "A-2", opened_date: "2025-07-15", balance: 80 },
    ];
    expect(periodColumn(rows)).toBeNull();
    // A numbered account is told apart by its id, which is not an amount.
    const numbered = [
      { account_id: 1, opened_date: "2024-03-01", balance: 120 },
      { account_id: 2, opened_date: "2025-07-15", balance: 80 },
    ];
    expect(periodColumn(numbered)).toBeNull();
    // Twice on the same date is not across dates.
    const twice = [
      { account: "A-1", opened_date: "2024-03-01", balance: 120 },
      { account: "A-1", opened_date: "2024-03-01", balance: 30 },
      { account: "A-2", opened_date: "2025-07-15", balance: 80 },
    ];
    expect(periodColumn(twice)).toBeNull();
  });

  it("is none for one month", () => {
    expect(periodColumn(monthly.filter((r) => r.Month === "2026-06"))).toBeNull();
  });

  it("is not a duration or a column of amounts", () => {
    const laps = [
      { driver: "A", lap_time: 72.689, lap: 1 },
      { driver: "A", lap_time: 73.104, lap: 2 },
    ];
    expect(periodColumn(laps)).toBeNull();
    // Named as a date, but a fraction: a length of time.
    const spans = [
      { team: "A", period: 0.5, headcount: 10 },
      { team: "A", period: 1.5, headcount: 12 },
    ];
    expect(periodColumn(spans)).toBeNull();
  });
});

describe("the latest date", () => {
  it("sorts ISO months, numbers and dates", () => {
    expect(latestPeriod(monthly, "Month")).toBe("2026-06");
    expect(latestPeriod([{ y: 2019 }, { y: 2023 }, { y: 2021 }], "y")).toBe(2023);
  });

  it("is unknown for labels", () => {
    expect(latestPeriod([{ m: "Jan" }, { m: "Feb" }], "m")).toBeUndefined();
  });
});

describe("a table's totals row", () => {
  it("leaves headcount blank across months and adds up hires and exits", () => {
    const at = footOf(cols, monthly);
    expect(at("Headcount")).toBe("");
    expect(at("Hires")).toBe("102");
    expect(at("Exits")).toBe("59");
    // R570: a rate named with a space.
    expect(at("Attrition Pct")).toBe("");
  });

  it("adds up one month's departments", () => {
    const june = monthly.filter((r) => r.Month === "2026-06");
    expect(footOf(cols, june)("Headcount")).toBe("344");
  });

  it("adds up balances of accounts each listed once", () => {
    const rows = [
      { account: "A-1", opened_date: "2024-03-01", balance: 120 },
      { account: "A-2", opened_date: "2025-07-15", balance: 80 },
    ];
    expect(footOf(["account", "opened_date", "balance"], rows)("balance")).toBe("200");
  });
});

describe("the AI's facts", () => {
  const facts = describeResultFacts({
    columns: cols,
    rows: monthly,
    row_count: monthly.length,
  } as never);
  const line = (c: string) => facts.split("\n").find((l) => l.startsWith(`${c}:`)) ?? "";

  it("give the latest month's headcount, not the sum of the months", () => {
    expect(line("Headcount")).toContain("latest=344 (Month 2026-06)");
    expect(line("Headcount")).not.toContain("total=");
    expect(line("Headcount")).toMatch(/sum omitted — a level at each Month/);
  });

  it("still total the hires", () => {
    expect(line("Hires")).toContain("total=102");
  });
});

describe("a pivot", () => {
  it("adds up a month's departments, not a department's months", () => {
    const pv = buildPivot(monthly, {
      rowField: "Department",
      colField: "Month",
      valueField: "Headcount",
      extraMeasures: ["Hires"],
    });
    expect(pv.cell("Engineering", "2025-01", "Headcount")).toBe(122);
    expect(pv.colTotal("2026-06", "Headcount")).toBe(344);
    expect(pv.rowTotal("Engineering", "Headcount")).toBeNull();
    expect(pv.grand("Headcount")).toBeNull();
    expect(pv.grand("Hires")).toBe(102);
    // The empty cell says why when you point at it.
    expect(pv.whyBlank("Headcount")).toBe(
      "Not totalled: Headcount is a level at each Month, so adding Month values together counts it again",
    );
    expect(pv.whyBlank("Hires")).toMatch(/averages, rates, ratings and percentages/);
  });

  it("the same with months down the side", () => {
    const pv = buildPivot(monthly, {
      rowField: "Month",
      colField: "Department",
      valueField: "Headcount",
    });
    expect(pv.rowTotal("2026-06", "Headcount")).toBe(344);
    expect(pv.colTotal("Engineering", "Headcount")).toBeNull();
  });

  // Two sites, two months, Austin's two teams: the date on neither side, or
  // one level down.
  const sites = [
    { Month: "2026-05", Department: "Sales", Site: "Austin", Team: "East", Headcount: 25 },
    { Month: "2026-05", Department: "Sales", Site: "Austin", Team: "West", Headcount: 15 },
    { Month: "2026-05", Department: "Sales", Site: "Remote", Team: "East", Headcount: 26 },
    { Month: "2026-06", Department: "Sales", Site: "Austin", Team: "East", Headcount: 25 },
    { Month: "2026-06", Department: "Sales", Site: "Austin", Team: "West", Headcount: 16 },
    { Month: "2026-06", Department: "Sales", Site: "Remote", Team: "East", Headcount: 26 },
  ];

  it("adds up nothing across months when the month is on neither side", () => {
    const pv = buildPivot(sites, {
      rowField: "Department",
      colField: "Site",
      valueField: "Headcount",
    });
    expect(pv.cell("Sales", "Austin", "Headcount")).toBeNull();
    expect(pv.colTotal("Austin", "Headcount")).toBeNull();
  });

  it("adds up a month's sites one level down", () => {
    const pv = buildPivot(sites, {
      rowField: "Department",
      rowSubField: "Month",
      colField: "Site",
      valueField: "Headcount",
    });
    expect(pv.leaf("Sales", "2026-06", "Austin", "Headcount")).toBe(41);
    expect(pv.leafTotal("Sales", "2026-06", "Headcount")).toBe(67);
    // The group's line spans both months.
    expect(pv.cell("Sales", "Austin", "Headcount")).toBeNull();
    expect(pv.rowTotal("Sales", "Headcount")).toBeNull();
  });
});

describe("a ranked narrative", () => {
  const f = { value: (n: number) => String(n) };
  const spec = {
    kind: "top" as const,
    valueField: "Headcount",
    categoryField: "Department",
    topN: 3,
  };
  const items = (rows: Row[], s = spec) => {
    const r = computeInsight(s, rows, f);
    expect(r.ok).toBe(true);
    return r.ok ? (r.items ?? []).map((p) => p.map((x) => x.text).join("")) : [];
  };

  it("ranks departments by their latest month", () => {
    expect(measureKindFor(spec, f, monthly)).toBe("running");
    expect(items(monthly)).toEqual([
      "Engineering 135 (39.2%)",
      "Sales 67 (19.5%)",
      "Support 42 (12.2%)",
    ]);
  });

  it("finds the latest month whatever the rows' order", () => {
    expect(items([...monthly].reverse())).toEqual(items(monthly));
  });

  it("adds up a month's departments when months are ranked", () => {
    expect(items(monthly, { ...spec, categoryField: "Month", topN: 1 })).toEqual([
      "2026-01 352 (5.9%)",
    ]);
  });

  it("adds up a month's sites", () => {
    const sites = [
      { Month: "2026-06", Department: "Sales", Site: "Austin", Headcount: 41 },
      { Month: "2026-05", Department: "Sales", Site: "Austin", Headcount: 40 },
      { Month: "2026-06", Department: "Sales", Site: "Remote", Headcount: 26 },
    ];
    expect(items(sites, { ...spec, topN: 1 })).toEqual(["Sales 67 (100%)"]);
  });

  it("adds up hires, and lets the author's choice win", () => {
    expect(measureKindFor({ ...spec, valueField: "Hires" }, f, monthly)).toBe("sum");
    expect(measureKindFor({ ...spec, measureIs: "sum" }, f, monthly)).toBe("sum");
  });
});
