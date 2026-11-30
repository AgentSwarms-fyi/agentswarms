// R569: a table adds up amounts, not ranks, rounds, positions or ids.
//
// FOUND IN R567's UI test: Explore data on the Grand Prix dashboard's "Final
// result" totalled ROUND 440, FINISH_POSITION 253, GRID 253 and the car NUMBER
// 718 under 22 rows of one race. The narratives had refused to rank by such
// columns since R500, by a list of their own; now one rule serves both, and an
// id is written whole (12345, not "12.3k") as a year is.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WidgetDataTable } from "@/components/bi/BiDataTable";
import { namesNotAnAmount, wholeColumns } from "@/lib/biColumnKinds";
import { suggestNarratives } from "@/lib/biInsights";

describe("a name that says the number is not an amount", () => {
  it.each([
    "round",
    "ROUND",
    "finish_position",
    "grid",
    "number",
    "fastest_lap_rank",
    "fastest_lap_number",
    "fastest_lap",
    "order_id",
    "customerId",
    "zip_code",
    "invoice_no",
    "row_idx",
    "index",
    "seq",
    "rank",
    "Position",
    "season",
    "order_month",
    "fiscal_quarter",
    "iso_week",
    "day",
    "hour",
  ])("%s", (name) => {
    expect(namesNotAnAmount(name)).toBe(true);
  });

  it.each([
    "points",
    "laps",
    "positions_gained",
    "price_index",
    "revenue",
    "days",
    "hours",
    "months_active",
    "number_of_orders",
    "round_trip_cost",
    "rank_change",
    "id_count",
  ])("not %s", (name) => {
    expect(namesNotAnAmount(name)).toBe(false);
  });
});

describe("the columns written whole", () => {
  it("are the years and the columns named as not amounts", () => {
    const rows = [{ season: 2026, round: 20, order_id: 12345, points: 25 }];
    expect([...wholeColumns(rows, ["season", "round", "order_id", "points"])].sort()).toEqual([
      "order_id",
      "round",
      "season",
    ]);
  });

  it("include a year column the name list does not know, by its values", () => {
    expect(wholeColumns([{ model_year: 2019 }], ["model_year"]).has("model_year")).toBe(true);
    expect(namesNotAnAmount("model_year")).toBe(true);
    expect(wholeColumns([{ fy: 2024 }], ["fy"]).has("fy")).toBe(true);
    expect(namesNotAnAmount("fy")).toBe(false);
  });
});

// One race, three finishers: the shape of gp_race_results.
const race = [
  {
    round: 20,
    finish_position: 1,
    grid: 1,
    number: 4,
    driver: "NOR",
    points: 25,
    laps: 71,
    positions_gained: 0,
  },
  {
    round: 20,
    finish_position: 2,
    grid: 21,
    number: 1,
    driver: "VER",
    points: 18,
    laps: 71,
    positions_gained: 19,
  },
  {
    round: 20,
    finish_position: 3,
    grid: 4,
    number: 6,
    driver: "HAD",
    points: 15,
    laps: 71,
    positions_gained: 1,
  },
];
const cols = Object.keys(race[0]);

const footOf = (html: string) => {
  const foot = html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>"));
  return [...foot.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
};

describe("a table's totals row", () => {
  const html = renderToStaticMarkup(createElement(WidgetDataTable, { columns: cols, rows: race }));
  const foot = footOf(html);
  const at = (c: string) => foot[cols.indexOf(c)];

  it("adds up the amounts", () => {
    expect(at("points")).toBe("58");
    expect(at("laps")).toBe("213");
    expect(at("positions_gained")).toBe("20");
  });

  it("leaves the round, the positions, the grid and the car numbers blank", () => {
    // The first column carries the row's label instead of a figure.
    expect(at("round")).toBe("Total");
    for (const c of ["finish_position", "grid", "number"]) expect(at(c), c).toBe("");
    // 60, 6, 26 and 11 are what they summed to.
    expect(foot).not.toContain("60");
    expect(foot).not.toContain("26");
    expect(foot).not.toContain("11");
  });
});

describe("a table's cells", () => {
  it("write an id whole, and keep an amount short", () => {
    const html = renderToStaticMarkup(
      createElement(WidgetDataTable, {
        columns: ["order_id", "sales"],
        rows: [
          { order_id: 12345, sales: 12345 },
          { order_id: 67890, sales: 500 },
        ],
      }),
    );
    expect(html).toContain(">12345<");
    expect(html).toContain(">67890<");
    expect(html).toContain("12.3k");
    expect(html).not.toContain("67.9k");
  });

  it("keep a format its author chose", () => {
    const html = renderToStaticMarkup(
      createElement(WidgetDataTable, {
        columns: ["round", "points"],
        rows: [{ round: 12345, points: 1 }],
        columnFormats: { round: { decimals: 1 } },
      }),
    );
    expect(html).toContain("12,345.0");
  });
});

describe("the narratives", () => {
  it("never take a lap number for the measure", () => {
    // The narratives' own list knew `lap`, not `fastest_lap`: the first number
    // column became the measure, and its "top drivers" ranked lap numbers.
    const s = suggestNarratives(
      ["driver", "fastest_lap", "points"],
      race.map((r, i) => ({ driver: r.driver, fastest_lap: 50 + i, points: r.points })),
      String,
    );
    expect(s.length).toBeGreaterThan(0);
    for (const n of s) expect(JSON.stringify(n.spec)).not.toContain("fastest_lap");
    expect(s.some((n) => JSON.stringify(n.spec).includes('"points"'))).toBe(true);
  });
});
