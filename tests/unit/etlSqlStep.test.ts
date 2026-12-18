// The SQL transform runs on DuckDB, not on whatever ibis released this week.
//
// Found live, and it was a total break rather than an edge case: a pipeline
// ending in a SQL step failed with
//
//   File "<notebook>", line 51, in _sql_over
//     con.create_table(...)
//   _duckdb.ParserException: Parser Error: syntax error at end of input
//
// The query was `SELECT * FROM t WHERE orders >= 30 ORDER BY revenue DESC`,
// which DuckDB parses happily. The statement that failed was the one ibis
// generates to MATERIALISE the frame, before the query is ever seen.
// Reproduced outside the product, in the runtime image: ibis-framework 12.0.0
// against the image's pandas 3.0.5 fails on `create_table` for a three-column
// frame of strings, floats and ints.
//
// The requirement was `ibis-framework[duckdb]`, unpinned, so every new sandbox
// pulled whatever ibis had most recently released — the SQL step was broken on
// a fresh install and would have stayed broken.
//
// Pinning ibis would have worked. Dropping it works better: duckdb registers a
// pandas frame natively, is the engine the lakehouse already uses, and is in
// the runtime image, so the fix REMOVES a dependency instead of freezing one.

import { beforeAll, describe, expect, it } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

import { compileGraph, compilePreview, requirementsFor, type EtlGraph } from "@/utils/etl/codegen";

/** A pandas+duckdb interpreter, or the runtime image, or null. */
const RUNNER = pythonRunner("import pandas, duckdb");
/** Its budget per snippet: see pythonTimeoutMs. */
const RUNNER_TIMEOUT_MS = pythonTimeoutMs(RUNNER);

const sqlGraph = (): EtlGraph =>
  ({
    nodes: [
      {
        id: "n1",
        kind: "source",
        label: "facts",
        config: { type: "lakehouse", schema: "analytics", mode: "table", table: "revenue_facts" },
      },
      {
        id: "n2",
        kind: "transform",
        label: "top",
        config: {
          type: "sql",
          query: "SELECT * FROM t WHERE orders >= 30 ORDER BY revenue DESC",
        },
      },
      {
        id: "n3",
        kind: "target",
        label: "out",
        config: { type: "lakehouse", schema: "analytics", table: "t", write_mode: "replace" },
      },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n2" },
      { id: "e2", from: "n2", to: "n3" },
    ],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

describe("what the SQL step is built on", () => {
  it("registers the frame with duckdb", () => {
    const code = compileGraph(sqlGraph());
    expect(code).toContain("def _sql_over(df, query):");
    expect(code).toContain("import duckdb");
    expect(code).toContain("con.register('t', df)");
    expect(code).toContain("return con.sql(query).df()");
  });

  it("does not reach for ibis, in either compiler", () => {
    // Both emit `_sql_over`; the preview is a second compiler over the same
    // nodes, and a SQL step previewed through ibis would fail the same way.
    for (const code of [compileGraph(sqlGraph()), compilePreview(sqlGraph(), "n2")]) {
      expect(code).toContain("con.register('t', df)");
      expect(code).not.toContain("import ibis");
      expect(code).not.toContain("ibis.duckdb.connect()");
    }
  });

  it("asks pip for duckdb rather than an unpinned ibis", () => {
    const reqs = requirementsFor(sqlGraph());
    expect(reqs).toMatch(/duckdb/);
    expect(reqs).not.toMatch(/ibis-framework/);
  });
});

describe("the step, run", () => {
  // The shared container's start, budgeted on its own: see prepareRunner.
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it("answers the query the live pipeline asked", { timeout: RUNNER_TIMEOUT_MS }, async () => {
    if (!RUNNER) {
      console.warn("no pandas+duckdb and no runtime image; the SQL step was not exercised");
      return;
    }
    // The emitted body, verbatim, against a frame shaped like the aggregate
    // output that broke it: a string key, a float measure, an integer count.
    const out = await runPython(
      RUNNER,
      [
        "import pandas as pd",
        "",
        "def _sql_over(df, query):",
        "    import duckdb",
        "    con = duckdb.connect()",
        "    con.register('t', df)",
        "    return con.sql(query).df()",
        "",
        "df = pd.DataFrame({",
        "    'country': ['US', 'JP', 'XX'],",
        "    'revenue': [22587.56, 14860.71, 12.5],",
        "    'orders': [47, 34, 2],",
        "})",
        'got = _sql_over(df, "SELECT * FROM t WHERE orders >= 30 ORDER BY revenue DESC")',
        "print('rows:', len(got))",
        "print('order:', list(got['country']))",
        "print('cols:', list(got.columns))",
        "empty = _sql_over(df.iloc[0:0], 'SELECT * FROM t')",
        "print('empty rows:', len(empty), 'empty cols:', len(empty.columns))",
      ].join("\n"),
    );
    // The filter, the ordering and the shape all survive the round trip.
    expect(out).toContain("rows: 2");
    expect(out).toContain("order: ['US', 'JP']");
    expect(out).toContain("cols: ['country', 'revenue', 'orders']");
    // And a frame with columns but no rows is an ordinary empty result here,
    // not an error — the case the empty-tick guard hands through.
    expect(out).toContain("empty rows: 0 empty cols: 3");
  });
});
