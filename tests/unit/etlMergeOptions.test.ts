// How a target merges (src/lib/etlMerge.ts): a strategy (update and insert,
// chosen actions, newer-wins, replace by value, soft delete, history, or the
// owner's SQL), which targets take which (src/lib/etlProviders.ts), how the
// compiler emits each for a database target (dlt's own, or the staged helper
// in src/utils/etl/warehouseMerge.ts), and change events from a CDC source
// carried through row-wise steps. Unset, a merge compiles exactly as before.
import { beforeAll, describe, expect, it } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

import {
  fillMerge,
  mergeActions,
  mergeProblem,
  mergeStrategy,
  mergeTemplate,
  splitStatements,
  type MergeOptions,
} from "@/lib/etlMerge";
import { mergeStrategiesFor, pipelineCapability } from "@/lib/etlProviders";
import { cdcLineage, compileGraph, type EtlGraph } from "@/utils/etl/codegen";
import { WAREHOUSE_MERGE_PY } from "@/utils/etl/warehouseMerge";

const graph = (target: Record<string, unknown>, source?: Record<string, unknown>): EtlGraph =>
  ({
    nodes: [
      {
        id: "n1",
        kind: "source",
        label: "orders",
        config: source ?? {
          type: "lakehouse",
          mode: "table",
          schema: "analytics",
          table: "orders",
        },
      },
      { id: "n2", kind: "target", label: "out", config: target },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2" }],
  }) as unknown as EtlGraph;

const dbTarget = (merge?: MergeOptions, provider = "postgres") => ({
  type: "database",
  connection_id: "c1",
  provider,
  dataset: "sales",
  table: "orders",
  write_mode: "merge",
  primary_key: ["id"],
  ...(merge ? { merge } : {}),
});
const db = (merge?: MergeOptions, provider = "postgres") => graph(dbTarget(merge, provider));

const CDC_SOURCE = {
  type: "database",
  mode: "cdc",
  provider: "postgres",
  connection_id: "c0",
  table: "public.orders",
};

describe("strategies, and what was saved before them", () => {
  it("reads options saved before strategies as they meant", () => {
    expect(mergeStrategy(undefined)).toBe("upsert");
    expect(mergeStrategy({ mode: "custom", sql: "x" })).toBe("custom");
    expect(mergeStrategy({ when_matched: "delete" })).toBe("actions");
    expect(mergeStrategy({ when_matched: "update", when_not_matched: "insert" })).toBe("upsert");
    // A strategy other than actions updates and inserts, whatever actions linger.
    expect(mergeActions({ strategy: "newer", when_matched: "delete" })).toEqual({
      matched: "update",
      notMatched: "insert",
    });
  });

  it("offers each target the strategies it can run", () => {
    expect(mergeStrategiesFor({ kind: "lakehouse" })).toHaveLength(7);
    expect(mergeStrategiesFor({ kind: "database", provider: "mysql" })).toContain("soft_delete");
    // StarRocks and Doris: dlt's own strategies only.
    expect(mergeStrategiesFor({ kind: "database", provider: "starrocks" })).toEqual([
      "upsert",
      "replace_by",
      "scd2",
    ]);
    // The pipeline's own writer runs every strategy.
    expect(mergeStrategiesFor({ kind: "database", provider: "redshift" })).toHaveLength(7);
    expect(mergeStrategiesFor({ kind: "database", provider: "clickhouse" })).toHaveLength(7);
    expect(mergeStrategiesFor({ kind: "database", provider: "oracle" })).toHaveLength(7);
    // The built-in lakehouse is a target of its own, not a database connection.
    expect(mergeStrategiesFor({ kind: "database", provider: "lakehouse" })).toEqual([]);
    expect(pipelineCapability("cockroachdb")?.cdc).toBeNull();
    expect(pipelineCapability("cockroachdb")?.cdcWhyNot).toMatch(/no wal2json/);
  });
});

describe("the merge's rules, at save", () => {
  it("needs keys for a keyed strategy, and something to do", () => {
    expect(mergeProblem(undefined, [], "lakehouse")).toBe("needs primary key columns");
    expect(
      mergeProblem({ when_matched: "nothing", when_not_matched: "nothing" }, ["id"], "database"),
    ).toMatch(/changes nothing/);
    expect(mergeProblem({ strategy: "newer" }, ["id"], "lakehouse")).toMatch(/which row is newer/);
    expect(
      mergeProblem({ strategy: "newer", newer_column: "updated_at" }, ["id"], "lakehouse"),
    ).toBeNull();
  });

  it("replaces by value without keys, but not from change events", () => {
    expect(mergeProblem({ strategy: "replace_by" }, [], "lakehouse")).toMatch(
      /columns whose values/,
    );
    expect(
      mergeProblem({ strategy: "replace_by", replace_by: ["day"] }, [], "database"),
    ).toBeNull();
    expect(
      mergeProblem({ strategy: "replace_by", replace_by: ["day"] }, [], "lakehouse", { cdc: true }),
    ).toMatch(/change events/);
  });

  it("needs a deleted-when column for a soft delete, unless the rows are change events", () => {
    expect(mergeProblem({ strategy: "soft_delete" }, ["id"], "database")).toMatch(
      /marks a row deleted/,
    );
    expect(mergeProblem({ strategy: "soft_delete" }, ["id"], "database", { cdc: true })).toBeNull();
    expect(
      mergeProblem(
        { strategy: "soft_delete", deleted_when: "gone", deleted_flag: "bad name" },
        ["id"],
        "lakehouse",
      ),
    ).toMatch(/not a plain name/);
  });

  it("keeps history with two different columns, and closes missing rows only from full extracts", () => {
    expect(mergeProblem({ strategy: "scd2" }, ["id"], "lakehouse")).toBeNull();
    expect(
      mergeProblem({ strategy: "scd2", valid_from: "v", valid_to: "v" }, ["id"], "lakehouse"),
    ).toMatch(/two different/);
    expect(
      mergeProblem({ strategy: "scd2", close_missing: true }, ["id"], "lakehouse", { cdc: true }),
    ).toMatch(/carry only what changed/);
  });

  it("takes one MERGE on the lakehouse, and statements in the database's SQL", () => {
    const ok =
      "MERGE INTO {{target}} AS t USING {{source}} AS s ON t.id = s.id WHEN MATCHED THEN DELETE";
    expect(mergeProblem({ strategy: "custom", sql: ok }, [], "lakehouse")).toBeNull();
    expect(
      mergeProblem(
        { mode: "custom", sql: "DELETE FROM {{target}} WHERE id IN (SELECT id FROM {{source}})" },
        [],
        "lakehouse",
      ),
    ).toMatch(/starts MERGE INTO \{\{target\}\}/);
    expect(mergeProblem({ strategy: "custom", sql: `${ok}; ${ok}` }, [], "lakehouse")).toMatch(
      /one MERGE/,
    );
    const two =
      "MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED AND s.gone THEN DELETE WHEN MATCHED THEN UPDATE BY NAME";
    expect(mergeProblem({ strategy: "custom", sql: two }, [], "lakehouse")).toMatch(
      /more than one WHEN MATCHED/,
    );
    // A database takes several statements, MERGE or not.
    const upd =
      "UPDATE {{target}} AS t SET v = s.v FROM {{source}} AS s WHERE t.id = s.id; INSERT INTO {{target}} SELECT * FROM {{source}}";
    expect(
      mergeProblem({ strategy: "custom", sql: upd }, [], "database", { dialect: "postgres" }),
    ).toBeNull();
    expect(
      mergeProblem({ strategy: "custom", sql: two }, [], "database", { dialect: "tsql" }),
    ).toBeNull();
    // MySQL has no MERGE, and says what to write.
    expect(
      mergeProblem({ strategy: "custom", sql: ok }, [], "database", { dialect: "mysql" }),
    ).toMatch(/ON DUPLICATE KEY UPDATE/);
    expect(
      mergeProblem({ strategy: "custom", sql: "SELECT 1 FROM {{source}}" }, [], "database", {
        dialect: "postgres",
      }),
    ).toMatch(/name \{\{target\}\}/);
    expect(
      mergeProblem(
        {
          strategy: "custom",
          sql: "DELETE FROM {{target}} WHERE {{params.k}} = 1 AND EXISTS (SELECT 1 FROM {{source}})",
        },
        [],
        "database",
        { dialect: "postgres" },
      ),
    ).toMatch(/\{\{target\}\} and \{\{source\}\} only/);
    // A database whose merge is dlt's own only.
    expect(
      mergeProblem({ strategy: "newer", newer_column: "u" }, ["id"], "database", { dialect: null }),
    ).toMatch(/not available on this database/);
  });

  it("splits statements on the semicolons outside quotes and comments", () => {
    expect(splitStatements("A 'x;y'; B -- c;d\n; /* e;f */ C;")).toEqual([
      "A 'x;y'",
      "B -- c;d",
      "/* e;f */ C",
    ]);
  });

  it("starts the SQL in the target's dialect, from the step's columns", () => {
    const pg = mergeTemplate(["Station ID"], "database", ["Station ID", "docks"], "postgres");
    expect(pg).toContain("UPDATE {{target}} AS t SET docks = s.docks");
    expect(pg).toContain(
      "WHERE NOT EXISTS (SELECT 1 FROM {{target}} AS t WHERE t.station_id = s.station_id)",
    );
    expect(
      mergeProblem({ strategy: "custom", sql: pg }, [], "database", { dialect: "postgres" }),
    ).toBeNull();
    const my = mergeTemplate(["id"], "database", ["id", "v"], "mysql");
    expect(my).toContain("UPDATE {{target}} AS t JOIN {{source}} AS s ON t.id = s.id");
    expect(
      mergeProblem({ strategy: "custom", sql: my }, [], "database", { dialect: "mysql" }),
    ).toBeNull();
    const ts = mergeTemplate(["id"], "database", ["id", "v"], "tsql");
    expect(ts).toMatch(/^MERGE INTO \{\{target\}\}/);
    expect(ts).toContain("_dlt_load_id, _dlt_id");
    expect(mergeTemplate(["id"], "lakehouse")).toContain("INSERT BY NAME");
    expect(fillMerge("MERGE INTO {{ target }} USING {{source}};", '"a"."b"', '"a"."s"')).toBe(
      'MERGE INTO "a"."b" USING "a"."s"',
    );
  });
});

describe("a database target's merge, compiled", () => {
  it("compiles as before when nothing is set, or update and insert are chosen", () => {
    const before = compileGraph(db());
    expect(before).toContain("write_disposition={'disposition': 'merge'}");
    expect(before).not.toContain("_merge_into");
    expect(compileGraph(db({ when_matched: "update", when_not_matched: "insert" }))).toBe(before);
    expect(compileGraph(db({ strategy: "upsert" }))).toBe(before);
  });

  it("lets dlt replace by value and keep history", () => {
    const rb = compileGraph(db({ strategy: "replace_by", replace_by: ["day"] }));
    expect(rb).toContain(
      "write_disposition={'disposition': 'merge', 'strategy': 'delete-insert'},",
    );
    expect(rb).toContain("merge_key=['day'],");
    expect(rb).not.toContain("primary_key=");
    const h = compileGraph(db({ strategy: "scd2" }));
    expect(h).toContain(
      "write_disposition={'disposition': 'merge', 'strategy': 'scd2', 'validity_column_names': ['valid_from', 'valid_to']},",
    );
    // The key as merge key: rows a run does not bring stay current.
    expect(h).toContain("merge_key=['id'],");
    expect(compileGraph(db({ strategy: "scd2", close_missing: true }))).not.toContain("merge_key=");
  });

  it("stages and merges the strategies dlt does not run, in the target's dialect", () => {
    const code = compileGraph(db({ when_matched: "delete", when_not_matched: "nothing" }));
    expect(code).toContain("def _merge_into(pipe, frame, table, stage, o):");
    expect(code).toContain(
      "_merge_into(pipe, f_n1, 'orders', 'orders__stage_n2', {'label': 'out', 'keys': ['id'], 'strategy': 'actions', 'matched': 'delete', 'not_matched': 'nothing', 'custom': None, 'dialect': 'postgres', 'cdc': False, 'newer': None, 'deleted_when': None, 'flag': 'is_deleted', 'deleted_at': None})",
    );
    expect(compileGraph(db({ strategy: "newer", newer_column: "updated_at" }, "mysql"))).toContain(
      "'strategy': 'newer', 'matched': 'update', 'not_matched': 'insert', 'custom': None, 'dialect': 'mysql', 'cdc': False, 'newer': 'updated_at'",
    );
    expect(
      compileGraph(
        db({ strategy: "soft_delete", deleted_when: "gone", deleted_at: "gone_at" }, "sqlserver"),
      ),
    ).toContain(
      "'dialect': 'tsql', 'cdc': False, 'newer': None, 'deleted_when': 'gone', 'flag': 'is_deleted', 'deleted_at': 'gone_at'",
    );
    expect(
      compileGraph(
        db(
          {
            strategy: "custom",
            sql: "MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED THEN DELETE",
          },
          "snowflake",
        ),
      ),
    ).toContain(
      "'custom': 'MERGE INTO {{target}} t USING {{source}} s ON t.id = s.id WHEN MATCHED THEN DELETE', 'dialect': 'snowflake'",
    );
  });

  it("empties the staging table rather than dropping it, and reads the target's own columns", () => {
    // dlt makes a table only when its stored schema changes: a staging table
    // dropped here would not come back for the next run's load.
    const code = compileGraph(db({ when_matched: "delete" }));
    expect(code).toContain("_sql.execute_sql('DELETE FROM ' + _s + ' WHERE 1 = 1'");
    expect(code).not.toContain("DROP TABLE IF EXISTS ' + _s");
    expect(code).toContain("' WHERE 1 = 0')");
    // dlt's SQLAlchemy cursor has no description: its columns come from _get_columns
    // (found against MySQL, where every helper merge took the table for missing).
    expect(code).toContain("lambda: _cur._get_columns()");
    // The helper imports dlt itself: the program imports it inside entrypoint.
    expect(code.split("def _merge_into")[1]).toContain("    import dlt\n");
  });

  it("refuses what a database cannot run, naming the target", () => {
    expect(() => compileGraph(db({ when_matched: "delete" }, "starrocks"))).toThrow(
      /Merge on target "out" is not available on this database/,
    );
    expect(() => compileGraph(db({ strategy: "custom", sql: "UPDATE x SET y = 1" }))).toThrow(
      /Merge on target "out" needs its SQL to use \{\{source\}\}/,
    );
    // dlt's own strategies are there for StarRocks too.
    expect(() =>
      compileGraph(db({ strategy: "replace_by", replace_by: ["day"] }, "starrocks")),
    ).not.toThrow();
  });
});

describe("change events, through row-wise steps", () => {
  const through = (step: Record<string, unknown>, target: Record<string, unknown>): EtlGraph =>
    ({
      nodes: [
        { id: "c", kind: "source", label: "changes", config: CDC_SOURCE },
        { id: "s", kind: "transform", label: "step", config: step },
        { id: "t", kind: "target", label: "out", config: target },
      ],
      edges: [
        { id: "e1", from: "c", to: "s" },
        { id: "e2", from: "s", to: "t" },
      ],
    }) as unknown as EtlGraph;

  it("orders events by a number, not the LSN text", () => {
    const code = compileGraph(graph(dbTarget(), CDC_SOURCE));
    expect(code).toContain("_cdc_seq=range(1, len(df.index) + 1)");
    expect(code).toContain(
      "columns={_k: _v for _k, _v in {'_cdc_seq': {'dedup_sort': 'desc'}, '_cdc_deleted': {'hard_delete': True}}.items() if _k in f_n1.columns},",
    );
    expect(code).not.toContain("'_cdc_lsn': {'dedup_sort'");
  });

  it("keeps a delete a delete through a filter and a select", () => {
    const viaFilter = compileGraph(through({ type: "filter", expr: "amount > 0" }, dbTarget()));
    expect(viaFilter).toContain(
      "'_cdc_deleted': {'hard_delete': True}}.items() if _k in f_s.columns}",
    );
    expect(viaFilter).toContain(
      "f_s = f_c[f_c.index.isin(f_c.query('amount > 0').index) | (f_c['_cdc_deleted'].fillna(False).astype(bool) if '_cdc_deleted' in f_c.columns else False)]",
    );
    const viaSelect = compileGraph(
      through({ type: "select", columns: ["id", "amount"] }, dbTarget()),
    );
    expect(viaSelect).toContain(
      "f_s = f_c[['id', 'amount'] + [_c for _c in f_c.columns if str(_c).startswith('_cdc_') and _c not in ('id', 'amount',)]]",
    );
    // A select whose rows are not events stays as it was.
    expect(compileGraph(graph(dbTarget()))).not.toContain("startswith('_cdc_')");
  });

  it("refuses a step that would mix inserts, updates and deletes", () => {
    expect(() =>
      compileGraph(
        through(
          { type: "aggregate", group_by: ["id"], aggs: [{ column: "amount", fn: "sum", as: "t" }] },
          dbTarget(),
        ),
      ),
    ).toThrow(/"step" \(aggregate\) cannot take change events/);
    expect(cdcLineage(through({ type: "dedupe" }, dbTarget())).blocked[0]?.type).toBe("dedupe");
  });

  it("lets a quality gate judge live events only, and refuses uniqueness on events", () => {
    const gated = compileGraph(
      through(
        {
          type: "quality_gate",
          rules: [{ check: "not_null", column: "amount", severity: "drop" }],
        },
        dbTarget(),
      ),
    );
    // A delete carries the key alone: a not-null rule would drop it otherwise.
    expect(gated).toMatch(/_m0 = \(.*\) & _live\(df\)/);
    expect(() =>
      compileGraph(
        through(
          { type: "quality_gate", rules: [{ check: "unique", column: "id", severity: "fail" }] },
          dbTarget(),
        ),
      ),
    ).toThrow(/checks uniqueness on change events/);
    // A gate whose rows are not events is as it was.
    expect(
      compileGraph({
        nodes: [
          {
            id: "n1",
            kind: "source",
            label: "orders",
            config: { type: "lakehouse", mode: "table", schema: "a", table: "o" },
          },
          {
            id: "q",
            kind: "transform",
            label: "gate",
            config: {
              type: "quality_gate",
              rules: [{ check: "unique", column: "id", severity: "fail" }],
            },
          },
          { id: "n2", kind: "target", label: "out", config: dbTarget() },
        ],
        edges: [
          { id: "e1", from: "n1", to: "q" },
          { id: "e2", from: "q", to: "n2" },
        ],
      } as unknown as EtlGraph),
    ).not.toContain("_live");
  });

  it("keeps history from change events: dlt versions, the helper closes deletes", () => {
    const code = compileGraph(graph(dbTarget({ strategy: "scd2" }), CDC_SOURCE));
    expect(code).toContain("_live, _gone = _cdc_split(f_n1, ['id'])");
    expect(code).toContain("        _live.to_dict('records'),");
    expect(code).toContain(
      "_history_close(pipe, _gone, 'orders', 'orders__stage_n2', {'keys': ['id'], 'valid_to': 'valid_to', 'dialect': 'postgres'})",
    );
  });
});

describe("the helper's statements, run", () => {
  const RUNNER = pythonRunner("import duckdb, pandas");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);
  // The whole helper defines without dlt: it imports dlt inside the functions that load.
  const helper = () => WAREHOUSE_MERGE_PY.join("\n");

  it(
    "merges by each strategy, in PostgreSQL's statements, on DuckDB",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no duckdb and no runtime image; the merge statements were not run");
        return;
      }
      const out = await runPython(
        RUNNER,
        [
          "import duckdb, pandas as pd",
          helper(),
          "q = lambda c: '\"' + c + '\"'",
          "def run(o, rows, cols=('id', 'v', 'n')):",
          "    con = duckdb.connect()",
          "    con.execute(\"CREATE TABLE t AS SELECT * FROM (VALUES (1, 'a', 10), (2, 'b', 20), (3, 'c', 30)) v(id, v, n)\")",
          "    f, marked = _merge_prepare(pd.DataFrame(rows), o)",
          "    f = f.assign(_as_matched=False)",
          "    con.register('_f', f)",
          "    con.execute('CREATE TABLE s AS SELECT * FROM _f')",
          "    o = dict(o, marked=marked, nk=o['keys'])",
          "    tcols = [r[0] for r in con.execute('DESCRIBE t').fetchall()]",
          "    if o['strategy'] == 'soft_delete':",
          "        con.execute(_add_column_sql('postgres', 't', q(o['flag']), 'bool').replace('TIMESTAMPTZ', 'TIMESTAMP'))",
          "        tcols.append(o['flag'])",
          "    cols = [c for c in f.columns if c in tcols]",
          "    for x in _merge_plan(o, 't', 's', cols, q):",
          "        con.execute(x)",
          "    return con.execute('SELECT * FROM t ORDER BY id').fetchall()",
          "base = {'keys': ['id'], 'dialect': 'postgres', 'matched': 'update', 'not_matched': 'insert', 'flag': 'is_deleted'}",
          "rows = [{'n': 99, 'id': 2, 'v': 'B'}, {'n': 40, 'id': 4, 'v': 'd'}]",
          "for m, nm in [('update', 'insert'), ('update', 'nothing'), ('delete', 'insert'), ('delete', 'nothing'), ('nothing', 'insert')]:",
          "    print('actions', m, nm, run(dict(base, strategy='actions', matched=m, not_matched=nm), rows))",
          "print('newer', run(dict(base, strategy='newer', newer='n'), [{'id': 2, 'v': 'old', 'n': 5}, {'id': 3, 'v': 'new', 'n': 31}, {'id': 4, 'v': 'd', 'n': 1}]))",
          "print('soft', run(dict(base, strategy='soft_delete', deleted_when='gone'), [{'id': 1, 'v': 'a', 'n': 10, 'gone': 'yes'}, {'id': 2, 'v': 'B', 'n': 99, 'gone': None}]))",
          "print('cdc', run(dict(base, strategy='actions', cdc=True), [{'id': 2, 'v': 'x', 'n': 1, '_cdc_deleted': False, '_cdc_seq': 1}, {'id': 2, 'v': 'B', 'n': 99, '_cdc_deleted': False, '_cdc_seq': 2}, {'id': 3, 'v': 'c', 'n': 30, '_cdc_deleted': True, '_cdc_seq': 3}, {'id': 5, 'v': 'e', 'n': 50, '_cdc_deleted': False, '_cdc_seq': 4}]))",
        ].join("\n"),
      );
      expect(out.trim().split(/\r?\n/)).toEqual([
        "actions update insert [(1, 'a', 10), (2, 'B', 99), (3, 'c', 30), (4, 'd', 40)]",
        "actions update nothing [(1, 'a', 10), (2, 'B', 99), (3, 'c', 30)]",
        "actions delete insert [(1, 'a', 10), (3, 'c', 30), (4, 'd', 40)]",
        "actions delete nothing [(1, 'a', 10), (3, 'c', 30)]",
        "actions nothing insert [(1, 'a', 10), (2, 'b', 20), (3, 'c', 30), (4, 'd', 40)]",
        // Row 2 is older than the table's (5 < 20) and stays; row 3 is newer.
        "newer [(1, 'a', 10), (2, 'b', 20), (3, 'new', 31), (4, 'd', 1)]",
        "soft [(1, 'a', 10, True), (2, 'B', 99, False), (3, 'c', 30, None)]",
        // The latest event per key: 2's second, 3 deleted, 5 new.
        "cdc [(1, 'a', 10), (2, 'B', 99), (5, 'e', 50)]",
      ]);
    },
  );

  it("writes each dialect's own forms", { timeout: pythonTimeoutMs(RUNNER) }, async () => {
    if (!RUNNER) return;
    const out = await runPython(
      RUNNER,
      [
        helper(),
        "q = lambda c: '[' + c + ']'",
        "o = {'keys': ['id'], 'nk': ['id'], 'strategy': 'soft_delete', 'marked': True, 'flag': 'is_deleted', 'deleted_at': 'gone_at', 'matched': 'update', 'not_matched': 'insert'}",
        "for d in ('tsql', 'mysql', 'bigquery'):",
        "    for x in _merge_plan(dict(o, dialect=d), 'T', 'S', ['id', 'v', 'is_deleted'], q):",
        "        print(d, x)",
      ].join("\n"),
    );
    const lines = out.trim().split(/\r?\n/);
    expect(lines).toContain(
      "tsql UPDATE _t SET [is_deleted] = 1, [gone_at] = CURRENT_TIMESTAMP FROM T AS _t WHERE EXISTS (SELECT 1 FROM S AS _s WHERE _t.[id] = _s.[id] AND _s.[_as_deleted] = 1);",
    );
    expect(lines).toContain(
      "tsql MERGE INTO T AS _t USING (SELECT * FROM S AS _x WHERE _x.[_as_deleted] = 0) AS _s ON (_t.[id] = _s.[id]) WHEN MATCHED THEN UPDATE SET [v] = _s.[v], [is_deleted] = _s.[is_deleted] WHEN NOT MATCHED THEN INSERT ([id], [v], [is_deleted]) VALUES (_s.[id], _s.[v], _s.[is_deleted]);",
    );
    expect(lines).toContain(
      "mysql UPDATE T AS _t JOIN S AS _s ON _t.[id] = _s.[id] SET _t.[v] = _s.[v], _t.[is_deleted] = _s.[is_deleted] WHERE _s.[_as_matched] = TRUE AND _s.[_as_deleted] = FALSE",
    );
    expect(lines.some((l) => l.startsWith("bigquery MERGE INTO T AS _t USING"))).toBe(true);
  });

  it(
    "is valid Python, as the compiler emits it",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const code = compileGraph(graph(dbTarget({ strategy: "scd2" }), CDC_SOURCE));
      const out = await runPython(
        RUNNER,
        `import ast\nast.parse(${JSON.stringify(code)})\nprint('parsed')`,
      );
      expect(out.trim()).toBe("parsed");
    },
  );
});
