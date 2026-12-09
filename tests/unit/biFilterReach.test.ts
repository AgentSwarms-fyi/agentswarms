// R661: a dashboard filter narrows only the charts whose data has its column,
// and nothing said so. Found in R656's screenshot pass: picking Region =
// Europe on the Global Health Outcomes sample changed none of the charts on
// screen, and the page looked as if the pick had done nothing. Now the chip
// says which charts on the page it narrows and which it leaves, and a skipped
// chart says "Not filtered by Region" while the filter is picked. A chart a
// filter empties says so, instead of "No data snapshot — run or refresh".
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  filterReach,
  filterReachNote,
  filterReachesWidget,
  filterSelectionActive,
  filterWidgetRows,
  filtersEmptied,
  filtersSkipping,
  unfilteredNote,
  type BiFilterConfig,
  type BiFilterState,
  type BiWidget,
} from "@/lib/biDashboards";

const chart = (id: string, title: string, rows: Record<string, unknown>[]): BiWidget =>
  ({
    id,
    kind: "chart",
    title,
    chart: { type: "bar" },
    columns: rows[0] ? Object.keys(rows[0]) : [],
    rows,
  }) as BiWidget;

const byRegion = chart("w1", "Life expectancy by region", [
  { Region: "Europe", life: 81 },
  { Region: "Africa", life: 64 },
]);
const byCountry = chart("w2", "Spending per head", [
  { Country: "France", spend: 5200 },
  { Country: "Kenya", spend: 90 },
]);
const byYear = chart("w3", "Deaths over time", [
  { Year: 2020, deaths: 10 },
  { Year: 2021, deaths: 12 },
]);
const text = { id: "t1", kind: "text", title: "Notes", text: "Read me" } as BiWidget;
const controls = {
  id: "c1",
  kind: "chart",
  title: "Controls",
  chart: { type: "controls" },
  columns: [],
  rows: [],
} as unknown as BiWidget;
const empty = { ...chart("e1", "Not loaded yet", []), columns: ["Region"] } as BiWidget;

const region: BiFilterConfig = { id: "f1", label: "Region", column: "Region", kind: "select" };
const year: BiFilterConfig = { id: "f2", label: "Year", column: "Year", kind: "numrange" };
const page = [byRegion, byCountry, byYear, text, controls, empty];

describe("which charts a filter reaches", () => {
  it("matches the column by name on a snapshot, as filterWidgetRows does", () => {
    expect(filterReachesWidget(byRegion, "Region")).toBe(true);
    expect(filterReachesWidget(byRegion, "region")).toBe(false);
    expect(filterReachesWidget(byCountry, "Region")).toBe(false);
  });

  it("matches it in any case on a live Direct query widget, as the server does", () => {
    const live = {
      ...byRegion,
      columns: ["REGION", "life"],
      query_mode: "direct",
      source: { kind: "warehouse" },
      sql: "SELECT region, life FROM t",
    } as unknown as BiWidget;
    expect(filterReachesWidget(live, "Region")).toBe(true);
  });

  it("counts only charts that draw rows", () => {
    const { narrows, skips } = filterReach("Region", page);
    expect(narrows.map((w) => w.id)).toEqual(["w1"]);
    expect(skips.map((w) => w.id)).toEqual(["w2", "w3"]);
  });

  it("agrees with what filterWidgetRows actually does", () => {
    const state: BiFilterState = { f1: { values: ["Europe"] } };
    for (const w of [byRegion, byCountry, byYear]) {
      const after = filterWidgetRows(w, [region], state, null);
      if (filterReachesWidget(w, "Region")) expect(after.length).toBeLessThan(w.rows!.length);
      else expect(after).toEqual(w.rows);
    }
  });
});

describe("the chip's note", () => {
  it("names the charts a filter leaves, when it narrows some", () => {
    expect(filterReachNote("Region", page)).toEqual({
      line: "Narrows 1 of the 3 charts on this page. Not these, which have no Region column:",
      skipped: ["Spending per head", "Deaths over time"],
    });
  });

  it("says when it narrows every chart", () => {
    expect(filterReachNote("Region", [byRegion])?.line).toBe("Narrows every chart on this page.");
    const twin = chart("w9", "Twin", [{ Region: "Asia", life: 70 }]);
    expect(filterReachNote("Region", [byRegion, twin])?.line).toBe(
      "Narrows every one of the 2 charts on this page.",
    );
  });

  it("says when it narrows none, without listing them all", () => {
    expect(filterReachNote("Region", [byCountry, byYear])).toEqual({
      line: "Narrows none of the 2 charts on this page: none has a Region column.",
      skipped: [],
    });
  });

  it("is absent on a page with no chart that has data", () => {
    expect(filterReachNote("Region", [text, controls, empty])).toBeNull();
  });

  it("uses the title viewers see, and names an untitled chart", () => {
    const untitled = { ...byCountry, title: "" } as BiWidget;
    expect(filterReachNote("Region", [byRegion, untitled])?.skipped).toEqual(["Untitled chart"]);
    expect(
      filterReachNote("Region", [byRegion, byCountry], (w) => w.title.toUpperCase())?.skipped,
    ).toEqual(["SPENDING PER HEAD"]);
  });
});

describe("a skipped chart while a filter is picked", () => {
  it("lists only the filters picked now that it lacks the column for", () => {
    const state: BiFilterState = { f1: { values: ["Europe"] }, f2: {} };
    expect(filtersSkipping(byCountry, [region, year], state, null)).toEqual([
      { label: "Region", column: "Region" },
    ]);
    expect(filtersSkipping(byRegion, [region, year], state, null)).toEqual([]);
    expect(filtersSkipping(byCountry, [region, year], {}, null)).toEqual([]);
  });

  it("counts a click in another chart, but not in itself", () => {
    const cross = { widgetId: "w1", column: "Region", value: "Europe" };
    expect(filtersSkipping(byCountry, [], {}, cross)).toEqual([
      { label: "Region", column: "Region", clicked: "Europe" },
    ]);
    const self = { widgetId: "w2", column: "Country", value: "France" };
    expect(filtersSkipping(byCountry, [], {}, self)).toEqual([]);
  });

  it("says nothing on text, controls or a chart with no data", () => {
    const state: BiFilterState = { f1: { values: ["Europe"] } };
    for (const w of [text, controls]) expect(filtersSkipping(w, [region], state, null)).toEqual([]);
  });

  it("names one filter on the chip and counts several, with each reason in the tooltip", () => {
    expect(unfilteredNote([])).toBeNull();
    expect(unfilteredNote([{ label: "Region", column: "Region" }])).toEqual({
      chip: "Not filtered by Region",
      why: "The Region filter does not narrow this chart: its data has no Region column.",
    });
    const two = unfilteredNote([
      { label: "Region", column: "Region" },
      { label: "Year", column: "Year", clicked: "2021" },
    ]);
    expect(two?.chip).toBe("Not filtered by 2 filters");
    expect(two?.why.split("\n")).toEqual([
      "The Region filter does not narrow this chart: its data has no Region column.",
      "Clicking 2021 in another chart does not narrow this one: its data has no Year column.",
    ]);
  });
});

describe("a chart a filter leaves no rows", () => {
  const state: BiFilterState = { f1: { values: ["Oceania"] } };

  it("is told apart from a chart with no snapshot", () => {
    const after = { ...byRegion, rows: filterWidgetRows(byRegion, [region], state, null) };
    expect(after.rows).toEqual([]);
    expect(filtersEmptied(byRegion, after, [region], state, null)).toBe(true);
    expect(filtersEmptied(empty, empty, [region], state, null)).toBe(false);
  });

  it("is not blamed on a filter that is not picked, or that does not reach it", () => {
    const none = { ...byCountry, rows: [] } as BiWidget;
    expect(filtersEmptied(byCountry, none, [region], {}, null)).toBe(false);
    expect(filtersEmptied(byCountry, none, [region], state, null)).toBe(false);
  });
});

describe("filterSelectionActive", () => {
  it("reads each kind of pick", () => {
    expect(filterSelectionActive(region, { values: [] })).toBe(false);
    expect(filterSelectionActive(region, { values: ["Europe"] })).toBe(true);
    expect(filterSelectionActive(year, { min: 0 })).toBe(true);
    const day: BiFilterConfig = { id: "d", label: "Day", column: "day", kind: "daterange" };
    expect(filterSelectionActive(day, { from: "2026-01-01" })).toBe(true);
    expect(filterSelectionActive(day, undefined)).toBe(false);
  });
});

describe("where it shows", () => {
  const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

  it("on every page that draws a dashboard: the editor, a shared link and an embed", () => {
    for (const p of [
      "src/routes/_authenticated/bi_.$dashboardId.tsx",
      "src/routes/share.bi.$slug.tsx",
      "src/routes/embed.bi.$key.tsx",
    ]) {
      const src = flat(p);
      expect(src, p).toContain("unfilteredBy={filtersSkipping(w, filterConfigs, filterState,");
      expect(src, p).toContain("noRowsMatch={filtersEmptied(");
      expect(src, p).toContain("titleOf={(w) =>");
    }
  });

  it("in each kind of filter chip", () => {
    const bar = flat("src/components/bi/BiFilterBar.tsx");
    expect(bar.split("<ReachLine note={reach} /> <ChipFooter").length - 1).toBe(3);
    expect(bar.split("title={reach?.line}").length - 1).toBe(3);
  });

  it("on the card, quiet, and with the title hidden too", () => {
    const card = flat("src/components/bi/BiWidgetCard.tsx");
    expect(card).toContain("const unfiltered = unfilteredNote(unfilteredBy ?? []);");
    expect(card).toContain("{unfiltered && (");
    expect(card).toContain('"No rows match the filters picked."');
  });

  it("gives way to the title on a narrow card: icon alone, words for screen readers", () => {
    // Seen on 8080 at 800px: four KPI tiles (178px headers) showed the note
    // and no title at all, because the note would not shrink.
    const card = flat("src/components/bi/BiWidgetCard.tsx");
    expect(card).toContain('!hideTitle && "@container/head"');
    expect(card).toContain('<FilterX className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />');
    expect(card).toContain('!hideTitle && "hidden @[24rem]/head:inline"');
    expect(card).toContain(
      '<span className="sr-only @[24rem]/head:hidden">{unfiltered.chip}</span>',
    );
    // The old chip refused to shrink and truncated nothing but the title.
    expect(card).not.toContain(
      '"max-w-[12rem] shrink-0 cursor-help truncate rounded-full border border-border/70',
    );
  });
});
