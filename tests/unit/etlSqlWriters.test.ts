// Pipeline targets loaded by the pipeline's own writer (src/utils/etl/sqlWriters.ts):
// ClickHouse, Redshift, Trino and Athena. What the compiler emits for them, and
// the writer itself run end to end on DuckDB in Redshift's statements and in
// MERGE (Trino's and Athena's), with only the client calls swapped for DuckDB's.
// ClickHouse's own path is checked against a ClickHouse server outside this suite.
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { mergeProblem, mergeTemplate } from "@/lib/etlMerge";
import { mergeStrategiesFor, pipelineCapability } from "@/lib/etlProviders";
import { compileGraph, requirementsFor, type EtlGraph } from "@/utils/etl/codegen";
import { READERS_PY } from "@/utils/etl/readers";
import { compileSparkGraph } from "@/utils/etl/sparkCodegen";
import { SQL_WRITERS_PY, sqlWriterFor } from "@/utils/etl/sqlWriters";
import { WAREHOUSE_MERGE_PY } from "@/utils/etl/warehouseMerge";

const target = (provider: string, extra: Record<string, unknown> = {}) => ({
  type: "database",
  connection_id: "c2",
  provider,
  dataset: "sales",
  table: "orders",
  write_mode: "merge",
  primary_key: ["id"],
  ...extra,
});

const graph = (tgt: Record<string, unknown>, src?: Record<string, unknown>): EtlGraph =>
  ({
    nodes: [
      {
        id: "n1",
        kind: "source",
        label: "orders",
        config: src ?? {
          type: "database",
          connection_id: "c1",
          provider: "postgres",
          mode: "table",
          table: "public.orders",
        },
      },
      { id: "n2", kind: "target", label: "out", config: tgt },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2" }],
  }) as unknown as EtlGraph;

describe("which targets the writer loads", () => {
  it("takes ClickHouse, Redshift, Trino and Athena, with every strategy", () => {
    for (const p of ["clickhouse", "redshift", "trino", "athena", "oracle"]) {
      expect(sqlWriterFor(p)).toBe(p);
      expect(pipelineCapability(p)?.target).toBe("sql");
      expect(pipelineCapability(p)?.targetNote).toBeTruthy();
      expect(mergeStrategiesFor({ kind: "database", provider: p })).toHaveLength(7);
    }
    expect(sqlWriterFor("postgres")).toBeNull();
    expect(sqlWriterFor("snowflake")).toBeNull();
    expect(pipelineCapability("athena")?.dialect).toBe("trino");
  });

  it("starts custom SQL without dlt's columns, in each system's form", () => {
    const ch = mergeTemplate(["id"], "database", ["id", "v"], "clickhouse");
    expect(ch).toBe(
      [
        "DELETE FROM {{target}} WHERE (id) IN (SELECT id FROM {{source}});",
        "INSERT INTO {{target}} (id, v)",
        "SELECT id, v FROM {{source}};",
      ].join("\n"),
    );
    expect(mergeTemplate(["id"], "database", ["id", "v"], "redshift")).toMatch(
      /^UPDATE \{\{target\}\} AS t SET v = s\.v/,
    );
    expect(mergeTemplate(["id"], "database", ["id", "v"], "trino")).toMatch(/^MERGE INTO/);
    expect(mergeTemplate(["id"], "database", ["id", "v"], "oracle")).toBe(
      [
        "MERGE INTO {{target}} t",
        "USING {{source}} s",
        "ON (t.id = s.id)",
        "WHEN MATCHED THEN UPDATE SET t.v = s.v",
        "WHEN NOT MATCHED THEN INSERT (id, v)",
        "  VALUES (s.id, s.v)",
      ].join("\n"),
    );
    for (const d of ["clickhouse", "redshift", "trino", "oracle"] as const)
      expect(mergeTemplate(["id"], "database", ["id", "v"], d)).not.toContain("_dlt_");
    expect(mergeTemplate(["id"], "database", ["id", "v"], "postgres")).toContain("_dlt_id");
  });

  it("refuses MERGE in ClickHouse's custom SQL", () => {
    expect(
      mergeProblem(
        { strategy: "custom", sql: "MERGE INTO {{target}} USING {{source}} ON 1=1" },
        ["id"],
        "database",
        { dialect: "clickhouse" },
      ),
    ).toMatch(/ClickHouse does not have/);
  });
});

describe("a writer target, compiled", () => {
  it("calls the writer with the run's options, and loads no dlt", () => {
    const code = compileGraph(
      graph(target("clickhouse", { merge: { strategy: "newer", newer_column: "updated" } })),
    );
    expect(code).toContain(
      "    _w_write('clickhouse', json.loads(os.environ['ETL_N2_DEST_CREDS']), f_n1, {'label': 'out', 'node': 'n2', 'schema': 'sales', 'table': 'orders', 'mode': 'merge', 'keys': ['id'], 'strategy': 'newer', 'matched': 'update', 'not_matched': 'insert', 'custom': None, 'cdc': False, 'newer': 'updated', 'replace_by': [], 'deleted_when': None, 'flag': 'is_deleted', 'deleted_at': None, 'valid_from': 'valid_from', 'valid_to': 'valid_to', 'close_missing': False, 'location': None})",
    );
    expect(code).toContain("def _w_write(kind, c, frame, o):");
    expect(code).toContain("def _ch_client(c):");
    expect(code).toContain("def _merge_prepare(frame, o):");
    // dlt is imported only inside merge helpers the writer never calls.
    expect(code).not.toContain("from dlt.destinations import");
    const reqs = requirementsFor(graph(target("clickhouse")));
    expect(reqs).toContain("clickhouse-connect>=0.7");
    expect(reqs).not.toMatch(/^dlt/m);
  });

  it("passes history, change events and an Athena location along", () => {
    const scd2 = compileGraph(
      graph(target("trino", { merge: { strategy: "scd2", close_missing: true } })),
    );
    expect(scd2).toContain("'strategy': 'scd2'");
    expect(scd2).toContain("'close_missing': True");
    const athena = compileGraph(
      graph(target("athena", { write_mode: "append", location: "s3://lake/orders/" })),
    );
    expect(athena).toContain("_w_write('athena'");
    expect(athena).toContain("'location': 's3://lake/orders/'");
    expect(athena).toContain("'mode': 'append'");
    expect(requirementsFor(graph(target("athena")))).toContain("pyathena[pandas]>=3.8");
    const cdc = compileGraph(
      graph(target("redshift"), {
        type: "database",
        connection_id: "c1",
        provider: "postgres",
        mode: "cdc",
        table: "public.orders",
      }),
    );
    expect(cdc).toContain("_w_write('redshift'");
    expect(cdc).toContain("'cdc': True");
  });

  it("refuses what the writer cannot run, at save", () => {
    expect(() =>
      compileGraph(
        graph(
          target("clickhouse", {
            merge: { strategy: "custom", sql: "MERGE INTO {{target}} USING {{source}} ON 1 = 1" },
          }),
        ),
      ),
    ).toThrow(/ClickHouse does not have/);
    expect(() => compileGraph(graph(target("redshift", { primary_key: [] })))).toThrow(
      /needs primary key columns/,
    );
  });

  it("reads and loads Oracle through python-oracledb, in Oracle's SQL", () => {
    const src = {
      type: "database",
      connection_id: "c1",
      provider: "oracle",
      mode: "query",
      query: "SELECT ID, KIND, AT FROM EVENTS WHERE KIND = {{params.kind|click}}",
      incremental: { cursor_column: "AT" },
    };
    const code = compileGraph(graph(target("oracle", { merge: { strategy: "scd2" } }), src));
    expect(code).toContain("    _sql = 'SELECT ID, KIND, AT FROM EVENTS WHERE KIND = :p0'");
    // Oracle takes no alias that starts with an underscore, and no LIMIT.
    expect(code).toContain("') inc_q WHERE AT > ' + _v");
    expect(code).toContain("') pv_q FETCH FIRST 500 ROWS ONLY'");
    expect(code).toContain("    return _read_oracle(_c, _sql, _args)");
    expect(code).toContain("_w_write('oracle'");
    expect(code).toContain("def _w_plan_ora(w, o, mode, strategy, t, s, data, ts):");
    expect(requirementsFor(graph(target("oracle"), src))).toContain("oracledb>=2.5");
  });

  it("loads from the driver on the Spark engine", () => {
    const code = compileSparkGraph(graph(target("trino", { write_mode: "append" })));
    expect(code).toContain("def _w_write(kind, c, frame, o):");
    expect(code).toContain("def _trino_conn(c):");
    expect(code).toContain("_w_write('trino'");
  });
});

describe("the writer, run on DuckDB", () => {
  const RUNNER = pythonRunner("import duckdb, pandas");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  // The client calls, swapped for DuckDB's; everything else is the writer's own.
  const harness = [
    "import duckdb, pandas as pd",
    READERS_PY.join("\n"),
    WAREHOUSE_MERGE_PY.join("\n"),
    SQL_WRITERS_PY.join("\n"),
    // DuckDB takes no precision on TIMESTAMP.
    "_W_TYPES['trino'].update(ts='TIMESTAMP', tstz='TIMESTAMPTZ')",
    "CON = None",
    "def _w_open(kind, c, o):",
    "    q = lambda n: _w_q(kind, n)",
    "    pre = (q('cat') + '.') if kind == 'trino' else ''",
    "    return {'d': kind, 'c': {'catalog': 'cat'}, 'q': q, 'qual': lambda sch, t: pre + q(sch) + '.' + q(t)}",
    "def _w_run(w, stmts):",
    "    for x in stmts:",
    "        CON.execute(x)",
    "def _w_columns(w, sch, t):",
    "    cat = 'cat' if w['d'] == 'trino' else 'memory'",
    "    r = CON.execute('SELECT column_name FROM information_schema.columns WHERE table_catalog = ? AND table_schema = ? AND table_name = ? ORDER BY ordinal_position', [cat, sch, t]).fetchall()",
    "    return [x[0].lower() for x in r] or None",
    "def fresh():",
    "    global CON",
    "    CON = duckdb.connect()",
    "    CON.execute(\"ATTACH ':memory:' AS cat\")",
    "def O(**kw):",
    "    o = {'label': 'out', 'node': 'n2', 'schema': 'sales', 'table': 'orders', 'mode': 'merge', 'keys': ['Id'], 'strategy': 'upsert', 'matched': 'update', 'not_matched': 'insert', 'custom': None, 'cdc': False, 'newer': None, 'replace_by': [], 'deleted_when': None, 'flag': 'is_deleted', 'deleted_at': None, 'valid_from': 'valid_from', 'valid_to': 'valid_to', 'close_missing': False, 'location': None}",
    "    o.update(kw)",
    "    return o",
    "def table(d, cols):",
    "    pre = '\"cat\".' if d == 'trino' else ''",
    "    return CON.execute('SELECT ' + cols + ' FROM ' + pre + '\"sales\".\"orders\" ORDER BY 1, 2').fetchall()",
    "def stages(d):",
    "    cat = 'cat' if d == 'trino' else 'memory'",
    "    return [r[0] for r in CON.execute(\"SELECT table_name FROM information_schema.tables WHERE table_catalog = ? AND table_name LIKE '%stage%'\", [cat]).fetchall()]",
    "def W(d, rows, **kw):",
    "    _w_write(d, {}, pd.DataFrame(rows), O(**kw))",
  ].join("\n");

  it(
    "loads, adds columns and merges by every strategy, in Redshift's statements and in MERGE",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no duckdb and no runtime image; the writer was not run");
        return;
      }
      const out = await runPython(
        RUNNER,
        [
          harness,
          "base = [{'Id': 1, 'Name': 'a', 'Amount': 10.5}, {'Id': 2, 'Name': 'b', 'Amount': 20.0}, {'Id': 3, 'Name': 'c', 'Amount': 30.0}]",
          "for d in ('redshift', 'trino'):",
          "    fresh()",
          // A new table, named as the editor shows names; a run that brings a new column adds it.
          "    W(d, base[:2], mode='append')",
          "    W(d, [{'Id': 3, 'Name': \"o'k\\\\x\", 'Amount': 30.0, 'Extra': True}], mode='append')",
          "    print(d, 'append', table(d, 'id, name, amount, extra'))",
          "    def m(rows, **kw):",
          "        fresh()",
          "        W(d, base, mode='append')",
          "        W(d, rows, **kw)",
          "        return table(d, 'id, name, amount')",
          "    run = [{'Id': 2, 'Name': 'B', 'Amount': 99.0}, {'Id': 4, 'Name': 'd', 'Amount': 40.0}]",
          "    print(d, 'upsert', m(run))",
          "    for a, b in [('update', 'nothing'), ('delete', 'insert'), ('nothing', 'insert')]:",
          "        print(d, 'actions', a, b, m(run, strategy='actions', matched=a, not_matched=b))",
          "    print(d, 'newer', m([{'Id': 2, 'Name': 'old', 'Amount': 5.0}, {'Id': 3, 'Name': 'new', 'Amount': 31.0}], strategy='newer', newer='Amount'))",
          "    print(d, 'replace_by', m([{'Id': 7, 'Name': 'b', 'Amount': 1.0}], strategy='replace_by', replace_by=['Name'], keys=[]))",
          "    fresh(); W(d, base, mode='append')",
          "    W(d, [{'Id': 1, 'Name': 'a', 'Amount': 10.5, 'Gone': 'yes'}, {'Id': 2, 'Name': 'B', 'Amount': 99.0, 'Gone': None}], strategy='soft_delete', deleted_when='Gone', deleted_at='deleted_at')",
          "    print(d, 'soft', table(d, 'id, name, is_deleted, deleted_at IS NOT NULL'))",
          "    ev = [{'Id': 2, 'Name': 'x', 'Amount': 1.0, '_cdc_deleted': False, '_cdc_seq': 1}, {'Id': 2, 'Name': 'B', 'Amount': 99.0, '_cdc_deleted': False, '_cdc_seq': 2}, {'Id': 3, 'Name': 'c', 'Amount': 30.0, '_cdc_deleted': True, '_cdc_seq': 3}, {'Id': 5, 'Name': 'e', 'Amount': 50.0, '_cdc_deleted': False, '_cdc_seq': 4}]",
          "    print(d, 'cdc', m(ev, cdc=True))",
          "    print(d, 'custom', m([{'Id': 9, 'Name': 'z', 'Amount': 9.0}], strategy='custom', custom='DELETE FROM {{target}} WHERE id = 1; INSERT INTO {{target}} (id, name, amount) SELECT id, name, amount FROM {{source}}'))",
          "    print(d, 'replace', m([{'Id': 8, 'Name': 'h', 'Amount': 8.0}], mode='replace'))",
          // History: a change closes its version and opens one; an unchanged row stays; a full extract closes what it lacks.
          "    fresh()",
          "    W(d, base[:2], strategy='scd2')",
          "    W(d, [{'Id': 1, 'Name': 'a', 'Amount': 10.5}, {'Id': 2, 'Name': 'B', 'Amount': 20.0}, {'Id': 3, 'Name': 'c', 'Amount': 30.0}], strategy='scd2')",
          "    print(d, 'scd2', table(d, 'id, name, valid_to IS NULL'))",
          "    W(d, [{'Id': 1, 'Name': 'a', 'Amount': 10.5}], strategy='scd2', close_missing=True)",
          "    print(d, 'scd2 full', table(d, 'id, name, valid_to IS NULL'))",
          "    W(d, [{'Id': 1, 'Name': 'a', 'Amount': 10.5, '_cdc_deleted': True, '_cdc_seq': 1}], strategy='scd2', cdc=True)",
          "    print(d, 'scd2 cdc', table(d, 'id, name, valid_to IS NULL'))",
          "    print(d, 'stages', stages(d))",
        ].join("\n"),
      );
      const lines = out.trim().split(/\r?\n/);
      for (const d of ["redshift", "trino"]) {
        const got = lines.filter((l) => l.startsWith(`${d} `)).map((l) => l.slice(d.length + 1));
        expect(got).toEqual([
          "append [(1, 'a', 10.5, None), (2, 'b', 20.0, None), (3, \"o'k\\\\x\", 30.0, True)]",
          "upsert [(1, 'a', 10.5), (2, 'B', 99.0), (3, 'c', 30.0), (4, 'd', 40.0)]",
          "actions update nothing [(1, 'a', 10.5), (2, 'B', 99.0), (3, 'c', 30.0)]",
          "actions delete insert [(1, 'a', 10.5), (3, 'c', 30.0), (4, 'd', 40.0)]",
          "actions nothing insert [(1, 'a', 10.5), (2, 'b', 20.0), (3, 'c', 30.0), (4, 'd', 40.0)]",
          // 2 is older than the table's (5 < 20) and stays; 3 is newer.
          "newer [(1, 'a', 10.5), (2, 'b', 20.0), (3, 'new', 31.0)]",
          // Every row whose name arrives goes; the run's rows go in.
          "replace_by [(1, 'a', 10.5), (3, 'c', 30.0), (7, 'b', 1.0)]",
          "soft [(1, 'a', True, True), (2, 'B', False, False), (3, 'c', None, False)]",
          // The latest event per key: 2's second, 3 deleted, 5 new.
          "cdc [(1, 'a', 10.5), (2, 'B', 99.0), (5, 'e', 50.0)]",
          "custom [(2, 'b', 20.0), (3, 'c', 30.0), (9, 'z', 9.0)]",
          "replace [(8, 'h', 8.0)]",
          "scd2 [(1, 'a', True), (2, 'B', True), (2, 'b', False), (3, 'c', True)]",
          "scd2 full [(1, 'a', True), (2, 'B', False), (2, 'b', False), (3, 'c', False)]",
          "scd2 cdc [(1, 'a', False), (2, 'B', False), (2, 'b', False), (3, 'c', False)]",
          "stages []",
        ]);
      }
    },
  );

  it("writes each system's statements", { timeout: pythonTimeoutMs(RUNNER) }, async () => {
    if (!RUNNER) return;
    const out = await runPython(
      RUNNER,
      [
        SQL_WRITERS_PY.join("\n"),
        "import pandas as pd",
        "ts = pd.Timestamp('2026-12-20 05:00:00.123456')",
        "o = {'nk': ['id'], 'marked': True, 'flag': 'is_deleted', 'deleted_at': 'gone_at', 'matched': 'update', 'not_matched': 'insert'}",
        "for d in ('redshift', 'trino'):",
        "    w = {'d': d, 'q': lambda n, d=d: _w_q(d, n)}",
        "    for x in _w_plan(w, o, 'merge', 'soft_delete', 'T', 't', 'S', ['id', 'v', 'is_deleted'], ts):",
        "        print(d, x)",
        "print(_w_lit('redshift', 'a\\\\b', 'str'))",
        "print(_w_lit('trino', 'a\\\\b', 'str'))",
        "print(_w_lit('trino', 1.0, 'float'), _w_lit('trino', pd.Timestamp('2026-01-02 03:04:05', tz='Europe/Berlin'), 'tstz'))",
        "print(_w_lit('redshift', pd.Timestamp('2026-01-02'), 'date'), _w_lit('athena', None, 'int'))",
        "print(_w_q('clickhouse', 'a`b'))",
        "w = {'d': 'oracle', 'q': lambda n: _w_q('oracle', n)}",
        "for x in _w_plan_ora(w, dict(o, nk=['ID'], flag='IS_DELETED', deleted_at='GONE_AT'), 'merge', 'soft_delete', 'T', 'S', ['ID', 'V', 'IS_DELETED'], ts):",
        "    print('oracle', x)",
        "print(_w_drop({'d': 'oracle', 'qual': lambda s, t: '\"' + s + '\".\"' + t + '\"'}, 'ETL', 'T'))",
      ].join("\n"),
    );
    expect(out.trim().split(/\r?\n/)).toEqual([
      `redshift UPDATE S AS _s SET "_as_matched" = TRUE FROM T AS _t WHERE _t."id" = _s."id"`,
      `redshift UPDATE T AS _t SET "is_deleted" = TRUE, "gone_at" = CAST('2026-12-20 05:00:00.123456' AS TIMESTAMP) FROM S AS _s WHERE _t."id" = _s."id" AND _s."_as_deleted" = TRUE`,
      `redshift UPDATE T AS _t SET "v" = _s."v", "is_deleted" = _s."is_deleted" FROM S AS _s WHERE _t."id" = _s."id" AND _s."_as_matched" = TRUE AND _s."_as_deleted" = FALSE`,
      `redshift INSERT INTO T ("id", "v", "is_deleted") SELECT _s."id", _s."v", _s."is_deleted" FROM S AS _s WHERE _s."_as_matched" = FALSE AND _s."_as_deleted" = FALSE`,
      `trino MERGE INTO T AS _t USING S AS _s ON (_t."id" = _s."id") WHEN MATCHED AND _s."_as_deleted" THEN UPDATE SET "is_deleted" = TRUE, "gone_at" = TIMESTAMP '2026-12-20 05:00:00.123456' WHEN MATCHED THEN UPDATE SET "v" = _s."v", "is_deleted" = _s."is_deleted" WHEN NOT MATCHED AND NOT _s."_as_deleted" THEN INSERT ("id", "v", "is_deleted") VALUES (_s."id", _s."v", _s."is_deleted")`,
      `('a' || CHR(92) || 'b')`,
      `'a\\b'`,
      `1.0E0 TIMESTAMP '2026-01-02 02:04:05.000000 UTC'`,
      `CAST('2026-01-02' AS DATE) NULL`,
      "`a\\`b`",
      `oracle UPDATE S sr SET "_as_matched" = 1 WHERE EXISTS (SELECT 1 FROM T tg WHERE tg."ID" = sr."ID")`,
      `oracle UPDATE T tg SET "IS_DELETED" = 1, "GONE_AT" = TIMESTAMP '2026-12-20 05:00:00.123456' WHERE EXISTS (SELECT 1 FROM S sr WHERE tg."ID" = sr."ID" AND sr."_as_deleted" = 1)`,
      `oracle MERGE INTO T tg USING (SELECT * FROM S WHERE "_as_matched" = 1 AND "_as_deleted" = 0) sr ON (tg."ID" = sr."ID") WHEN MATCHED THEN UPDATE SET tg."V" = sr."V", tg."IS_DELETED" = sr."IS_DELETED"`,
      `oracle INSERT INTO T ("ID", "V", "IS_DELETED") SELECT sr."ID", sr."V", sr."IS_DELETED" FROM S sr WHERE sr."_as_matched" = 0 AND sr."_as_deleted" = 0`,
      `BEGIN EXECUTE IMMEDIATE 'DROP TABLE "ETL"."T" PURGE'; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -942 THEN RAISE; END IF; END;`,
    ]);
  });

  it(
    "is valid Python, as the compiler emits it",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const code = compileGraph(graph(target("clickhouse", { merge: { strategy: "scd2" } })));
      const out = await runPython(
        RUNNER,
        `import ast\nast.parse(${JSON.stringify(code)})\nprint('parsed')`,
      );
      expect(out.trim()).toBe("parsed");
    },
  );
});
