import { describe, expect, it } from "vitest";
import { planTotalMs, profileFigures, type ProfileNode } from "@/lib/lakehouseProfile";

// The trees below are DuckDB's own JSON profiles of DuckLake queries, trimmed
// to the fields the header reads, captured at 4 threads inside the app's
// container (scratchpad probe 7, 2026-12-06). operator_rows_scanned and the
// root's cumulative_rows_scanned are kept to show what the old header read.

const scan = (files: string, rows: number, scanned: number): ProfileNode =>
  ({
    operator_name: "DUCKLAKE_SCAN",
    operator_cardinality: rows,
    operator_rows_scanned: scanned,
    extra_info: { "Total Files Read": files },
    children: [],
  }) as ProfileNode;

const explain = (top: ProfileNode, cumulative: number): ProfileNode =>
  ({
    cumulative_rows_scanned: cumulative,
    children: [{ operator_name: "EXPLAIN_ANALYZE", operator_cardinality: 0, children: [top] }],
  }) as ProfileNode;

/** The tutorial's GROUP BY over four rows still held in the catalog. */
const inlinedGroupBy = explain(
  {
    operator_name: "ORDER_BY",
    operator_cardinality: 3,
    children: [
      {
        operator_name: "HASH_GROUP_BY",
        operator_cardinality: 3,
        children: [
          { operator_name: "PROJECTION", operator_cardinality: 4, children: [scan("0", 4, 16)] },
        ],
      },
    ],
  },
  16,
);

/** Eight files of 60,000 rows; the filter matches one file's rows. */
const prunedToOneFile = explain(
  {
    operator_name: "PROJECTION",
    operator_cardinality: 60_000,
    children: [scan("1", 60_000, 1_920_000)],
  },
  1_920_000,
);

/** The same table, a filter no file statistic can rule out. */
const allFiles = explain(scan("8", 68_572, 1_920_000), 1_920_000);

/** A join: the big table's scan is cut down by the join's own filter. */
const join = explain(
  {
    operator_name: "PROJECTION",
    operator_cardinality: 4,
    children: [
      {
        operator_name: "HASH_JOIN",
        operator_cardinality: 4,
        children: [scan("1", 4, 1_920_000), scan("0", 4, 16)],
      },
    ],
  },
  1_920_016,
);

describe("profileFigures: what a lakehouse query really read", () => {
  it("reads four inlined rows as no files and four rows, never 16", () => {
    expect(profileFigures(inlinedGroupBy)).toEqual({ files_read: 0, scan_rows: 4, result_rows: 3 });
  });

  it("shows a filter that pruned to one file of eight", () => {
    expect(profileFigures(prunedToOneFile)).toEqual({
      files_read: 1,
      scan_rows: 60_000,
      result_rows: 60_000,
    });
    expect(profileFigures(allFiles)).toEqual({
      files_read: 8,
      scan_rows: 68_572,
      result_rows: 68_572,
    });
  });

  it("adds every scan of a join, files and rows alike", () => {
    expect(profileFigures(join)).toEqual({ files_read: 1, scan_rows: 8, result_rows: 4 });
  });

  it("never reports DuckDB's rows_scanned", () => {
    for (const tree of [inlinedGroupBy, prunedToOneFile, allFiles, join]) {
      const f = profileFigures(tree);
      expect([f.files_read, f.scan_rows, f.result_rows]).not.toContain(
        (tree as { cumulative_rows_scanned: number }).cumulative_rows_scanned,
      );
    }
  });

  it("shows nothing for a statement the catalog answered without operators", () => {
    // SELECT count(*) FROM a DuckLake table: the profile has no operators.
    expect(profileFigures({ children: [] })).toEqual({
      files_read: null,
      scan_rows: null,
      result_rows: null,
    });
  });

  it("leaves files out when no scan reports them, and still counts rows", () => {
    const native = explain(
      { operator_name: "SEQ_SCAN", operator_cardinality: 69, extra_info: {}, children: [] },
      480,
    );
    expect(profileFigures(native)).toEqual({ files_read: null, scan_rows: 69, result_rows: 69 });
  });

  it("reads a top operator without the EXPLAIN_ANALYZE wrapper too", () => {
    expect(profileFigures({ children: [scan("2", 10, 40)] })).toEqual({
      files_read: 2,
      scan_rows: 10,
      result_rows: 10,
    });
  });

  it("ignores figures that are not counts", () => {
    const odd = explain(
      {
        operator_name: "PROJECTION",
        operator_cardinality: "many",
        children: [
          {
            operator_name: "DUCKLAKE_SCAN",
            operator_cardinality: -1,
            extra_info: { "Total Files Read": "" },
            children: [],
          },
          scan("3", 5, 20),
        ],
      } as ProfileNode,
      0,
    );
    expect(profileFigures(odd)).toEqual({ files_read: 3, scan_rows: 5, result_rows: null });
  });

  it("reads a blank file count as unknown, not as no files", () => {
    const blank = explain(
      {
        operator_name: "READ_PARQUET",
        operator_cardinality: 7,
        extra_info: { "Total Files Read": " " },
        children: [],
      },
      28,
    );
    expect(profileFigures(blank)).toEqual({ files_read: null, scan_rows: 7, result_rows: 7 });
  });

  it("survives no profile at all", () => {
    expect(profileFigures(null)).toEqual({ files_read: null, scan_rows: null, result_rows: null });
    expect(profileFigures(undefined)).toEqual({
      files_read: null,
      scan_rows: null,
      result_rows: null,
    });
  });
});

describe("planTotalMs: the time the plan itself shows", () => {
  const plan = (t: string) =>
    [
      "┌─────────────────────────────────────┐",
      "││    Query Profiling Information    ││",
      "└─────────────────────────────────────┘",
      "EXPLAIN ANALYZE SELECT * FROM bikeshare.bike_station_days WHERE station_id = 'S0001'",
      "┌────────────────────────────────────────────────┐",
      "│┌──────────────────────────────────────────────┐│",
      `││              Total Time: ${t}              ││`,
      "│└──────────────────────────────────────────────┘│",
    ].join("\n");

  it("reads seconds as milliseconds, as measured on 8080", () => {
    expect(planTotalMs(plan("0.959s"))).toBe(959);
    expect(planTotalMs(plan("0.0032s"))).toBe(3);
    expect(planTotalMs(plan("12.5s"))).toBe(12_500);
    expect(planTotalMs(plan("0.0000s"))).toBe(0);
  });

  it("never reads a Total Time written in the statement", () => {
    const sneaky = [
      "EXPLAIN ANALYZE SELECT 'Total Time: 9s' AS label",
      "││              Total Time: 0.020s              ││",
    ].join("\n");
    expect(planTotalMs(sneaky)).toBe(20);
    expect(planTotalMs("EXPLAIN ANALYZE SELECT 'Total Time: 9s'")).toBeNull();
  });

  it("is null when the plan has no time", () => {
    expect(planTotalMs("")).toBeNull();
    expect(planTotalMs("PROJECTION\nTABLE_SCAN")).toBeNull();
  });
});
