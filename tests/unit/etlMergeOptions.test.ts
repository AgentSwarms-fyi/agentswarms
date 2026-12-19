// How a target merges (src/lib/etlMerge.ts): the actions for matching and
// new keys, or the owner's own MERGE; checked at save, compiled for database
// targets into a staged MERGE (src/utils/etl/warehouseMerge.ts), and left
// exactly as before when nothing is set.
import { beforeAll, describe, expect, it } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

import { fillMerge, mergeProblem, mergeTemplate, type MergeOptions } from "@/lib/etlMerge";
import { compileGraph, type EtlGraph } from "@/utils/etl/codegen";
import { WAREHOUSE_MERGE_PY } from "@/utils/etl/warehouseMerge";

const graph = (target: Record<string, unknown>): EtlGraph =>
  ({
    nodes: [
      {
        id: "n1",
        kind: "source",
        label: "orders",
        config: { type: "lakehouse", mode: "table", schema: "analytics", table: "orders" },
      },
      { id: "n2", kind: "target", label: "out", config: target },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2" }],
  }) as unknown as EtlGraph;

const db = (merge?: MergeOptions, provider = "postgres") =>
  graph({
    type: "database",
    connection_id: "c1",
    provider,
    dataset: "sales",
    table: "orders",
    write_mode: "merge",
    primary_key: ["id"],
    ...(merge ? { merge } : {}),
  });

describe("the merge's rules, at save", () => {
  it("needs keys for a merge by key, and something to do", () => {
    expect(mergeProblem(undefined, [], "lakehouse")).toBe("needs primary key columns");
    expect(
      mergeProblem({ when_matched: "nothing", when_not_matched: "nothing" }, ["id"], "database"),
    ).toMatch(/changes nothing/);
    expect(mergeProblem({ when_matched: "delete" }, ["id"], "database")).toBeNull();
  });

  it("takes one MERGE into {{target}} using {{source}}, and no keys", () => {
    const ok =
      "MERGE INTO {{target}} AS t USING {{source}} AS s ON t.id = s.id WHEN MATCHED THEN DELETE;";
    expect(mergeProblem({ mode: "custom", sql: ok }, [], "lakehouse")).toBeNull();
    expect(mergeProblem({ mode: "custom", sql: "" }, [], "lakehouse")).toMatch(
      /no MERGE statement/,
    );
    expect(
      mergeProblem({ mode: "custom", sql: "DELETE FROM {{target}}" }, [], "lakehouse"),
    ).toMatch(/starts MERGE INTO \{\{target\}\}/);
    expect(
      mergeProblem(
        {
          mode: "custom",
          sql: "MERGE INTO {{target}} USING other.t ON 1=1 WHEN MATCHED THEN DELETE",
        },
        [],
        "database",
      ),
    ).toMatch(/use \{\{source\}\}/);
    expect(mergeProblem({ mode: "custom", sql: `${ok} DROP TABLE x` }, [], "database")).toMatch(
      /one MERGE/,
    );
    expect(
      mergeProblem(
        {
          mode: "custom",
          sql: "MERGE INTO {{target}} USING {{source}} s ON {{params.k}} = 1 WHEN MATCHED THEN DELETE",
        },
        [],
        "database",
      ),
    ).toMatch(/\{\{target\}\} and \{\{source\}\} only/);
    // A semicolon or a WHEN MATCHED inside a quoted string is text, not structure.
    expect(
      mergeProblem(
        {
          mode: "custom",
          sql: "MERGE INTO {{target}} t USING {{source}} s ON t.n = 'a;b WHEN MATCHED' WHEN MATCHED THEN DELETE",
        },
        [],
        "lakehouse",
      ),
    ).toBeNull();
  });

  it("refuses two WHEN MATCHED actions in a lakehouse MERGE, not in a warehouse's", () => {
    const two =
      "MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED AND s.gone THEN DELETE WHEN MATCHED THEN UPDATE BY NAME";
    expect(mergeProblem({ mode: "custom", sql: two }, [], "lakehouse")).toMatch(
      /one \(an UPDATE or a DELETE\)/,
    );
    expect(mergeProblem({ mode: "custom", sql: two }, [], "database")).toBeNull();
  });

  it("starts a database statement from the step's columns, with dlt's own two", () => {
    const sql = mergeTemplate(["Station ID"], "database", ["Station ID", "docks", "areaName"]);
    expect(sql).toContain("ON t.station_id = s.station_id");
    expect(sql).toContain("WHEN MATCHED THEN UPDATE SET docks = s.docks, area_name = s.area_name");
    expect(sql).toContain(
      "INSERT (station_id, docks, area_name, _dlt_load_id, _dlt_id)\n  VALUES (s.station_id, s.docks, s.area_name, s._dlt_load_id, s._dlt_id)",
    );
    expect(mergeProblem({ mode: "custom", sql }, [], "database")).toBeNull();
    // No columns known: placeholders, still naming dlt's two.
    expect(mergeTemplate(["id"], "database")).toContain("_dlt_load_id, _dlt_id");
  });

  it("fills the placeholders, and the template names the keys", () => {
    expect(fillMerge("MERGE INTO {{ target }} USING {{source}};", '"a"."b"', '"a"."s"')).toBe(
      'MERGE INTO "a"."b" USING "a"."s"',
    );
    expect(mergeTemplate(["id", "day"], "lakehouse")).toContain("ON t.id = s.id AND t.day = s.day");
    expect(
      mergeProblem({ mode: "custom", sql: mergeTemplate(["id"], "lakehouse") }, [], "lakehouse"),
    ).toBeNull();
  });
});

describe("a database target's merge, compiled", () => {
  it("compiles as before when nothing is set, or update and insert are chosen", () => {
    const before = compileGraph(db());
    expect(before).toContain("write_disposition={'disposition': 'merge'}");
    expect(before).not.toContain("_merge_into");
    expect(compileGraph(db({ when_matched: "update", when_not_matched: "insert" }))).toBe(before);
  });

  it("stages and merges for the other actions, and for its own MERGE", () => {
    const code = compileGraph(db({ when_matched: "delete", when_not_matched: "nothing" }));
    expect(code).toContain(
      "def _merge_into(pipe, frame, table, stage, keys, matched, not_matched, custom, label, tds):",
    );
    expect(code).toContain(
      "_merge_into(pipe, f_n1, 'orders', 'orders__stage_n2', ['id'], 'delete', 'nothing', None, 'out', False)",
    );
    const custom = compileGraph(
      db(
        {
          mode: "custom",
          sql: "MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED THEN DELETE",
        },
        "sqlserver",
      ),
    );
    expect(custom).toContain(
      "'update', 'insert', 'MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED THEN DELETE', 'out', True)",
    );
  });

  it("empties the staging table rather than dropping it, and reads the target's own columns", () => {
    // dlt makes a table only when its stored schema changes: a staging table
    // dropped here would not come back for the next run's load.
    const code = compileGraph(db({ when_matched: "delete" }));
    expect(code).toContain("_sql.execute_sql('DELETE FROM ' + _s + ' WHERE 1 = 1')");
    expect(code).not.toContain("DROP TABLE IF EXISTS ' + _s");
    expect(code).toContain("' WHERE 1 = 0') as _cur:");
  });

  it("refuses actions past update-and-insert where the database has no MERGE", () => {
    expect(() => compileGraph(db({ when_matched: "delete" }, "mysql"))).toThrow(
      /has no MERGE statement/,
    );
    // Update and insert stay dlt's own merge there, as before.
    expect(() => compileGraph(db(undefined, "mysql"))).not.toThrow();
  });

  it("refuses a malformed statement at save, naming the target", () => {
    expect(() => compileGraph(db({ mode: "custom", sql: "UPDATE x SET y = 1" }))).toThrow(
      /Merge on target "out" needs a MERGE statement that starts MERGE INTO \{\{target\}\}/,
    );
  });
});

describe("the warehouse merge's statements, run", () => {
  const RUNNER = pythonRunner("import duckdb");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it(
    "does what each pair of actions says, columns by name",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no duckdb and no runtime image; the merge statements were not run");
        return;
      }
      const helper = WAREHOUSE_MERGE_PY.join("\n").split("def _merge_into")[0];
      const out = await runPython(
        RUNNER,
        [
          "import duckdb",
          helper,
          "q = lambda c: '\"' + c + '\"'",
          "for m, n in [('update', 'insert'), ('update', 'nothing'), ('delete', 'insert'), ('delete', 'nothing'), ('nothing', 'insert')]:",
          "    con = duckdb.connect()",
          "    con.execute(\"CREATE TABLE t AS SELECT * FROM (VALUES (1, 'a', 10), (2, 'b', 20)) v(id, v, n)\")",
          "    con.execute(\"CREATE TABLE s AS SELECT * FROM (VALUES (99, 2, 'B'), (30, 3, 'c')) v(n, id, v)\")",
          "    con.execute(_merge_sql('t', 's', ['n', 'id', 'v'], ['id'], m, n, q))",
          "    print(m, n, con.execute('SELECT id, v, n FROM t ORDER BY id').fetchall())",
        ].join("\n"),
      );
      expect(out.trim().split(/\r?\n/)).toEqual([
        "update insert [(1, 'a', 10), (2, 'B', 99), (3, 'c', 30)]",
        "update nothing [(1, 'a', 10), (2, 'B', 99)]",
        "delete insert [(1, 'a', 10), (3, 'c', 30)]",
        "delete nothing [(1, 'a', 10)]",
        "nothing insert [(1, 'a', 10), (2, 'b', 20), (3, 'c', 30)]",
      ]);
    },
  );

  it(
    "is valid Python, as the compiler emits it",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const code = compileGraph(
        db({
          mode: "custom",
          sql: "MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED THEN DELETE",
        }),
      );
      const out = await runPython(
        RUNNER,
        `import ast\nast.parse(${JSON.stringify(code)})\nprint('parsed')`,
      );
      expect(out.trim()).toBe("parsed");
    },
  );
});
