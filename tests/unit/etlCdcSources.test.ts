// Change data capture for every source but PostgreSQL (src/utils/etl/cdcReaders.ts):
// which method a source reads by, what the compiler emits, the order and the
// shape of the events each warehouse's change rows become, where a run starts
// and what it reports, and what "Check setup" makes of a database's answers.
// The binlog, SQL Server's change tables and LogMiner are read from real
// servers outside this suite.
import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { CDC_METHODS, cdcMethodOf, PIPELINE_CAPABILITIES } from "@/lib/etlProviders";
import { probeCdc, type Ask } from "@/utils/etl/cdcProbe.server";
import { CDC_READER, cdcPython } from "@/utils/etl/cdcReaders";
import {
  cdcReplaceProblem,
  compileGraph,
  compilePreview,
  requirementsFor,
  type EtlGraph,
} from "@/utils/etl/codegen";
import { etlLakeManifest } from "@/utils/etl/lakeManifest";
import { compileSparkGraph, sparkRefusal } from "@/utils/etl/sparkCodegen";

const cdc = (provider: string, extra: Record<string, unknown> = {}) => ({
  type: "database",
  connection_id: "c1",
  provider,
  mode: "cdc",
  table: "shop.orders",
  ...extra,
});
const graph = (src: Record<string, unknown>): EtlGraph =>
  ({
    nodes: [
      { id: "n1", kind: "source", label: "orders", config: src },
      {
        id: "n2",
        kind: "target",
        label: "mirror",
        config: {
          type: "lakehouse",
          schema: "mine",
          table: "orders",
          write_mode: "merge",
          primary_key: ["id"],
        },
      },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2" }],
  }) as unknown as EtlGraph;

const LOG: Record<string, string> = {
  postgres: "wal2json",
  timescaledb: "wal2json",
  alloydb: "wal2json",
  mysql: "binlog",
  mariadb: "binlog",
  sqlserver: "mssql_cdc",
  snowflake: "snowflake_changes",
  bigquery: "bigquery_changes",
  databricks: "delta_cdf",
  oracle: "logminer",
};

describe("how a source's changes are read", () => {
  it("reads its log where it has one, and by column everywhere", () => {
    for (const [p, cap] of Object.entries(PIPELINE_CAPABILITIES)) {
      if (!cap.source) continue;
      expect(cdcMethodOf({ type: "database", provider: p }), p).toBe(LOG[p] ?? null);
      expect(cdcMethodOf({ type: "database", provider: p, cdc_method: "by_column" }), p).toBe(
        "by_column",
      );
      // One with no log says why, and what to do instead.
      if (!LOG[p]) expect(cap.cdcWhyNot, p).toMatch(/choose changes by column instead/);
    }
    expect(cdcMethodOf({ type: "lakehouse" })).toBe("lake_changes");
    for (const m of Object.values(CDC_METHODS)) {
      expect(m.reads.length).toBeGreaterThan(10);
      expect(m.needs.length).toBeGreaterThan(10);
    }
  });

  it("says the same in the handbook as in the editor", () => {
    const page = readFileSync("src/routes/docs.etl_.cdc.tsx", "utf8");
    const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
    for (const [method, m] of Object.entries(CDC_METHODS)) {
      expect(page, method).toContain(m.needs);
      if (method !== "by_column") expect(page, method).toContain(cap(m.reads));
    }
  });

  it("lists in the handbook what each database supports", () => {
    const page = readFileSync("src/routes/docs.etl_.building.tsx", "utf8");
    const table = page.slice(page.indexOf('id="support"'), page.indexOf('id="new-targets"'));
    const rows = [...table.matchAll(/\[\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",?\s*\]/g)].slice(1);
    const NAMES: Record<string, string> = {
      postgres: "PostgreSQL",
      timescaledb: "TimescaleDB",
      alloydb: "AlloyDB",
      cockroachdb: "CockroachDB",
      greenplum: "Greenplum",
      yugabytedb: "YugabyteDB",
      mysql: "MySQL",
      mariadb: "MariaDB",
      planetscale: "PlanetScale",
      singlestore: "SingleStore",
      starrocks: "StarRocks",
      doris: "Doris",
      sqlserver: "SQL Server",
      azure_synapse: "Azure Synapse",
      oracle: "Oracle",
      snowflake: "Snowflake",
      bigquery: "BigQuery",
      databricks: "Databricks",
      redshift: "Redshift",
      clickhouse: "ClickHouse",
      trino: "Trino",
      athena: "Athena",
      lakehouse: "Lakehouse",
    };
    expect(Object.keys(NAMES).sort()).toEqual(Object.keys(PIPELINE_CAPABILITIES).sort());
    for (const [provider, cap] of Object.entries(PIPELINE_CAPABILITIES)) {
      const row = rows.find((r) => r[1]!.split(", ").some((n) => n.startsWith(NAMES[provider]!)));
      expect(row, provider).toBeDefined();
      if (provider === "lakehouse") continue;
      expect(cap.source && !!cap.target, provider).toBe(true);
      expect(row![2] === "None: by a column", provider).toBe(cap.cdc === null);
      expect(row![3] === "All", provider).toBe(cap.dialect !== null);
    }
  });

  it("refuses a log that is not there, naming by column", () => {
    expect(() => compileGraph(graph(cdc("clickhouse")))).toThrow(
      /ClickHouse has no change log a pipeline can read; choose changes by column instead/,
    );
    expect(() => compileGraph(graph(cdc("cockroachdb")))).toThrow(/no wal2json/);
    expect(() => compileGraph(graph(cdc("mysql", { table: "orders" })))).toThrow(/schema\.table/);
    expect(() => compileGraph(graph(cdc("mysql", { table: "shop.or'ders" })))).toThrow(
      /letters, digits/,
    );
    expect(() => compileGraph(graph(cdc("trino", { cdc_method: "by_column" })))).toThrow(
      /needs that column/,
    );
  });
});

describe("a change-data-capture source, compiled", () => {
  it("calls its method's reader, and reports the position it ends at", () => {
    for (const p of ["mysql", "sqlserver", "snowflake", "bigquery", "databricks", "oracle"]) {
      const method = cdcMethodOf({ type: "database", provider: p })!;
      const code = compileGraph(graph(cdc(p)));
      expect(code).toContain(`    _f, _at = ${CDC_READER[method]}('ETL_N1', 'shop.orders', True)`);
      expect(code).toContain(`def ${CDC_READER[method]}(key, table, snapshot):`);
      expect(code).toContain(
        "    _cdc_last_n1 = _cdc_to('ETL_N1', len(_f.index), _at) if _at else None",
      );
      // Only the method in use is emitted, and a preview has it too.
      for (const other of Object.values(CDC_READER)) {
        if (other && other !== CDC_READER[method]) expect(code).not.toContain(`def ${other}(`);
      }
      expect(compilePreview(graph(cdc(p)), "n1")).toContain(`def ${CDC_READER[method]}(`);
    }
    expect(compileGraph(graph(cdc("mysql", { initial_snapshot: false })))).toContain(
      "_cdc_binlog('ETL_N1', 'shop.orders', False)",
    );
    expect(requirementsFor(graph(cdc("mysql")))).toContain("mysql-replication>=1.0.9");
    expect(requirementsFor(graph(cdc("postgres")))).not.toContain("mysql-replication");
  });

  it("reads PostgreSQL's slot by the same rules as the rest", () => {
    const code = compileGraph(graph(cdc("postgres")));
    expect(code).toContain("_f, _at = _cdc_wal2json('ETL_N1', 'shop.orders', True, 'aswarm_n1')");
    expect(code).toContain("_cdc_last_n1 = _cdc_to('ETL_N1', len(_f.index), _at)");
    // A key an update changed deletes the old one.
    expect(code).toContain("'include-pk', 'true'");
    expect(code).toContain("if any(k in was and was[k] != row.get(k) for k in pk):");
    // Partitions log under their own names, a keyless table logs no updates,
    // and a slot that went from under the pipeline is said, not made again.
    expect(code).toContain("FROM pg_inherits i JOIN t ON i.inhparent = t.oid");
    expect(code).toContain("REPLICA IDENTITY FULL");
    expect(code).toContain("if have is None and start:");
  });

  it("refuses a target that would replace its table with one run's changes", () => {
    const g = graph(cdc("mysql"));
    const t = g.nodes[1]!.config as { write_mode?: string };
    for (const mode of ["replace", undefined]) {
      t.write_mode = mode;
      expect(() => compileGraph(g)).toThrow(/brings only what changed.*Choose Merge/);
      // Through a step as well, and on the Spark engine.
      expect(cdcReplaceProblem(g)).toMatch(/Choose Merge/);
      expect(sparkRefusal(g)).toMatch(/Choose Merge/);
    }
    t.write_mode = "append";
    expect(cdcReplaceProblem(g)).toBeNull();
    // A batch read may replace: it brings the whole table.
    const batch = graph({ ...cdc("mysql"), mode: "table" });
    (batch.nodes[1]!.config as { write_mode?: string }).write_mode = "replace";
    expect(() => compileGraph(batch)).not.toThrow();
  });

  it("refuses a MySQL log written in a form it would pass over", () => {
    const code = compileGraph(graph(cdc("mysql")));
    for (const n of [
      "binlog_transaction_compression",
      "log_bin_compress",
      "binlog_row_value_options",
    ])
      expect(code).toContain(`('${n}', `);
  });

  it("reads by column through the source's own batch read", () => {
    const by = { cdc_method: "by_column", cdc_column: "updated_at", cdc_deleted_column: "gone" };
    const ch = compileGraph(graph(cdc("clickhouse", by)));
    expect(ch).toContain("def _rows_n1():");
    expect(ch).toContain("    return _read_clickhouse(_c, _sql, _args)");
    expect(ch).toContain("    _f, _at = _cdc_column('ETL_N1', _rows_n1(), 'updated_at', 'gone')");
    // PostgreSQL may be read that way too: no slot, no wal2json.
    const pg = compileGraph(graph(cdc("postgres", { ...by, cdc_deleted_column: undefined })));
    expect(pg).not.toContain("pg_create_logical_replication_slot");
    expect(pg).toContain("_cdc_column('ETL_N1', _rows_n1(), 'updated_at', None)");
    // The cursor is the event reader's, not a second one.
    expect(pg).not.toContain("_watermarks['n1'] = str(f_n1");
    const left = compileGraph(graph(cdc("mysql", { incremental: { cursor_column: "at" } })));
    expect(left).not.toContain("_watermarks['n1'] = str(f_n1");
  });

  it("reads the lakehouse's changes through the app, declared in the manifest", () => {
    const g = graph({ type: "lakehouse", mode: "cdc", schema: "sales", table: "orders" });
    const code = compileGraph(g);
    expect(code).toContain("    _f, _until = _lake_changes('ETL_N1', 'n1')");
    expect(code).toContain("def _lake_rows(out):");
    expect(etlLakeManifest({ id: "p1" }, g as never)!.reads.n1).toEqual({
      label: "orders",
      sql: 'SELECT * FROM "sales"."orders"',
      changes: { schema: "sales", table: "orders", snapshot: true },
    });
    // The target knows its rows are change events.
    expect(etlLakeManifest({ id: "p1" }, g as never)!.writes.n2).toMatchObject({ cdc: true });
    // A plain read keeps the program it had.
    const plain = compileGraph(
      graph({ type: "lakehouse", mode: "table", schema: "sales", table: "orders" }),
    );
    expect(plain).toContain("    out = _lake_call('lake_read', {'id': node_id})");
    expect(plain).not.toContain("_cdc_from");
  });

  it("lifts it on the driver for the Spark engine", () => {
    const code = compileSparkGraph(graph(cdc("mysql")));
    expect(code).toContain("def _cdc_binlog(key, table, snapshot):");
    expect(code).toContain("_lift(_src_n1())");
  });
});

describe("the events, worked out", () => {
  const RUNNER = pythonRunner("import pandas");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);
  const run = async (lines: string[]) =>
    (await runPython(RUNNER!, lines.join("\n"))).trim().split(/\r?\n/);
  const show = [
    "def show(name, out):",
    "    f, at = out",
    "    cols = [c for c in f.columns if not str(c).startswith('_cdc_')]",
    "    rows = [tuple(r[c] for c in cols) + (r['_cdc_action'], bool(r['_cdc_deleted']), int(r['_cdc_seq'])) for r in f.to_dict('records')]",
    "    print(name, rows, at)",
  ];

  it(
    "orders each warehouse's change rows, the old image of an update first",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no pandas and no runtime image; the change rows were not worked out");
        return;
      }
      const out = await run([
        "import json, os",
        "import pandas as pd",
        ...cdcPython(["snowflake_changes", "bigquery_changes", "delta_cdf"]),
        ...show,
        "import builtins",
        "_p = builtins.print",
        "print = lambda *a: None if str(a[0]).startswith('[etl]') else _p(*a)",
        "os.environ['ETL_N1_CREDS'] = '{}'",
        "T = pd.DataFrame({'ID': [1, 2], 'V': ['a', 'b']})",
        // Snowflake: an update is a DELETE and an INSERT, both ISUPDATE.
        "ASKED = []",
        "def _read_snowflake(c, sql, args):",
        "    ASKED.append(sql)",
        "    if 'CURRENT_TIMESTAMP' in sql: return pd.DataFrame({'T': ['2026-12-20 10:00:00.000000000 +0000']})",
        "    if 'CHANGES' in sql: return pd.DataFrame({'ID': [2, 3, 2, 1], 'V': ['B', 'c', 'b', 'a'], 'METADATA$ACTION': ['INSERT', 'INSERT', 'DELETE', 'DELETE'], 'METADATA$ISUPDATE': [True, False, True, False], 'METADATA$ROW_ID': list('wxyz')})",
        "    return T",
        "show('sf first', _cdc_snowflake('ETL_N1', 'S.T', True))",
        "show('sf no snapshot', _cdc_snowflake('ETL_N1', 'S.T', False))",
        "os.environ['ETL_N1_CURSOR'] = '2026-12-19 10:00:00.000000000 +0000'",
        "show('sf next', _cdc_snowflake('ETL_N1', 'S.T', True))",
        "print('sf asked', 'AT (TIMESTAMP => TO_TIMESTAMP_TZ(\\'2026-12-19 10:00:00' in ASKED[-1], 'END (TIMESTAMP => TO_TIMESTAMP_TZ(\\'2026-12-20 10:00:00' in ASKED[-1])",
        // BigQuery: a day at a time, from where the last run ended.
        "DAYS = []",
        "def _read_bigquery(c, sql, args):",
        "    if 'TIMESTAMP_SUB' in sql: return pd.DataFrame({'t': [pd.Timestamp('2026-12-20 10:00:00', tz='UTC')]})",
        "    if 'CHANGES(' in sql:",
        "        DAYS.append(sql)",
        "        d = pd.Timestamp('2026-12-18 0%d:00:00' % len(DAYS), tz='UTC')",
        "        if len(DAYS) == 2: return pd.DataFrame(columns=['id', 'v', '_CHANGE_TYPE', '_CHANGE_TIMESTAMP'])",
        "        return pd.DataFrame({'id': [2, 1], 'v': ['B', 'a'], '_CHANGE_TYPE': ['UPDATE', 'DELETE'], '_CHANGE_TIMESTAMP': [d, d]})",
        "    return T",
        "os.environ['ETL_N1_CURSOR'] = '2026-12-18 04:00:00.000000+00'",
        "show('bq next', _cdc_bigquery('ETL_N1', 'd.t', True))",
        "print('bq days', len(DAYS))",
        "os.environ['ETL_N1_CURSOR'] = '2026-12-20 10:00:00.000000+00'",
        "show('bq nothing new', _cdc_bigquery('ETL_N1', 'd.t', True))",
        // Databricks: by version.
        "def _read_databricks(c, sql, args):",
        "    if 'DESCRIBE HISTORY' in sql: return pd.DataFrame({'version': [7]})",
        "    if 'table_changes' in sql:",
        "        print('dbx asked', sql)",
        "        return pd.DataFrame({'id': [2, 2, 5, 1], 'v': ['B', 'b', 'e', 'a'], '_change_type': ['update_postimage', 'update_preimage', 'insert', 'delete'], '_commit_version': [6, 6, 7, 6], '_commit_timestamp': [0] * 4})",
        "    return T",
        "os.environ['ETL_N1_CURSOR'] = '5'",
        "show('dbx next', _cdc_delta('ETL_N1', 's.t', True))",
        "os.environ['ETL_N1_CURSOR'] = '7'",
        "show('dbx nothing new', _cdc_delta('ETL_N1', 's.t', True))",
        "os.environ['AGENTSWARMS_ETL_PREVIEW'] = '1'",
        "show('preview', _cdc_delta('ETL_N1', 's.t', True))",
      ]);
      const snow = "2026-12-20 10:00:00.000000000 +0000";
      expect(out).toEqual([
        `sf first [(1, 'a', 'I', False, 0), (2, 'b', 'I', False, 0)] ${snow}`,
        `sf no snapshot [] ${snow}`,
        `sf next [(2, 'b', 'D', True, 1), (1, 'a', 'D', True, 2), (2, 'B', 'U', False, 3), (3, 'c', 'I', False, 4)] ${snow}`,
        "sf asked True True",
        "bq next [(1, 'a', 'D', True, 1), (2, 'B', 'U', False, 2), (1, 'a', 'D', True, 3), (2, 'B', 'U', False, 4)] 2026-12-20 10:00:00.000000+00",
        "bq days 3",
        "bq nothing new [] 2026-12-20 10:00:00.000000+00",
        "dbx asked SELECT * FROM table_changes('s.t', 6, 7)",
        "dbx next [(2, 'b', 'D', True, 1), (1, 'a', 'D', True, 2), (2, 'B', 'U', False, 3), (5, 'e', 'I', False, 4)] 7",
        "dbx nothing new [] 7",
        "preview [(1, 'a', 'I', False, 0), (2, 'b', 'I', False, 0)] None",
      ]);
    },
  );

  it(
    "makes events of rows by a column, and reports how far it got",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const out = await run([
        "import os",
        "import pandas as pd",
        ...cdcPython(["by_column"]),
        ...show,
        "import builtins",
        "_p = builtins.print",
        "print = lambda *a: None if str(a[0]).startswith('[etl]') else _p(*a)",
        "ts = pd.to_datetime(['2026-12-03', '2026-12-01', '2026-12-02'])",
        "f = pd.DataFrame({'id': [3, 1, 2], 'at': ts, 'gone': [None, 'yes', 0]})",
        "a, at = _cdc_column('K', f, 'AT', 'gone')",
        "print('first', list(zip(a['id'], a['_cdc_action'], a['_cdc_deleted'], a['_cdc_seq'])), at)",
        "os.environ['K_CURSOR'] = '2026-11-30'",
        "a, at = _cdc_column('K', f, 'at', None)",
        "print('next', list(zip(a['id'], a['_cdc_action'])), at)",
        "print('empty', len(_cdc_column('K', f.iloc[0:0], 'at', None)[0]), _cdc_column('K', f.iloc[0:0], 'at', None)[1])",
        "print('marks', [_cdc_truthy(v) for v in (None, float('nan'), pd.NaT, 0, False, '', 'false', '2026-12-01 10:00', pd.Timestamp('2026-12-01'), 1, 'Deleted')])",
        "try:",
        "    _cdc_column('K', f, 'nope', None)",
        "except RuntimeError as e:",
        "    print('refused', str(e))",
        // A continuous run's quiet ticks move on in memory, and report once an hour.
        "os.environ['ETL_CONTINUOUS'] = '1'",
        "print('quiet', _cdc_to('K', 0, 'p5'), _cdc_from('K'), _cdc_to('K', 0, 'p6'), _cdc_from('K'))",
        "_CDC_POS['K'] = _CDC_POS['K'][:2] + (_CDC_POS['K'][2] - 4000,)",
        "print('hourly', _cdc_to('K', 0, 'p7'))",
        "print('rows', _cdc_to('K', 3, 'p8'), _cdc_from('K'))",
        "os.environ['ETL_CONTINUOUS'] = ''",
        "print('batch', _cdc_to('K', 0, 'p9'))",
      ]);
      expect(out).toEqual([
        "first [(1, 'D', True, 1), (2, 'I', False, 2), (3, 'I', False, 3)] 2026-12-03 00:00:00",
        "next [(1, 'U'), (2, 'U'), (3, 'U')] 2026-12-03 00:00:00",
        "empty 0 None",
        "marks [False, False, False, False, False, False, False, True, True, True, True]",
        "refused [etl] cdc: the table has no column nope; it has id, at, gone",
        "quiet None p5 None p6",
        "hourly p7",
        "rows p8 2026-11-30",
        "batch p9",
      ]);
    },
  );

  it("is valid Python, every method's", { timeout: pythonTimeoutMs(RUNNER) }, async () => {
    if (!RUNNER) return;
    const programs = [
      ...["mysql", "sqlserver", "snowflake", "bigquery", "databricks", "oracle", "postgres"].map(
        (p) => compileGraph(graph(cdc(p))),
      ),
      compileGraph(graph(cdc("trino", { cdc_method: "by_column", cdc_column: "at" }))),
      compileGraph(graph({ type: "lakehouse", mode: "cdc", schema: "s", table: "t" })),
      compileSparkGraph(graph(cdc("mysql"))),
    ];
    const out = await run([
      "import ast, json",
      `for i, p in enumerate(json.loads(${JSON.stringify(JSON.stringify(programs))})):`,
      "    ast.parse(p)",
      "print('parsed', i + 1)",
    ]);
    expect(out).toEqual(["parsed 10"]);
  });
});

describe("Check setup", () => {
  /** Answers by the first pattern the SQL matches; an Error is thrown. */
  const db =
    (rules: [RegExp, Record<string, unknown>[] | Error][]): Ask =>
    async (sql) => {
      const hit = rules.find(([re]) => re.test(sql));
      if (!hit) return [];
      if (hit[1] instanceof Error) throw hit[1];
      return hit[1];
    };
  const brief = (xs: { ok: boolean | null; found: string }[]) => xs.map((x) => [x.ok, x.found]);

  it("reads what MySQL has, and says how to turn on what it lacks", async () => {
    const checks = await probeCdc(
      "binlog",
      db([
        [
          /SHOW VARIABLES/,
          [
            { variable_name: "log_bin", value: "ON" },
            { variable_name: "binlog_format", value: "ROW" },
            { variable_name: "binlog_row_image", value: "FULL" },
            { variable_name: "binlog_row_metadata", value: "MINIMAL" },
            { variable_name: "binlog_expire_logs_seconds", value: "259200" },
            { variable_name: "binlog_transaction_compression", value: "ON" },
            { variable_name: "binlog_row_value_options", value: "" },
          ],
        ],
        [/SHOW GRANTS/, [{ g: "GRANT SELECT, REPLICATION SLAVE ON *.* TO `etl`@`%`" }]],
        [/information_schema\.tables/, [{ n: 1 }]],
        [/referential_constraints/, [{ n: 1 }]],
      ]),
      { schema: "shop", table: "orders" },
    );
    expect(brief(checks)).toEqual([
      [true, "it is ON"],
      [true, "it is ROW"],
      [true, "it is FULL"],
      [false, "it is MINIMAL"],
      [false, "binlog_transaction_compression is ON"],
      [false, "it lacks REPLICATION CLIENT"],
      [true, "3 days: run the pipeline more often than that"],
      [true, "found"],
      [false, "1 foreign key with ON DELETE or ON UPDATE CASCADE or SET NULL"],
    ]);
    expect(checks[3]!.fix).toMatch(/SET PERSIST binlog_row_metadata = 'FULL'/);
    expect(checks[4]!.fix).toMatch(/binlog_transaction_compression = 'OFF'/);
    // What is met carries no fix.
    expect(checks[0]!.fix).toBeUndefined();
  });

  it("says what could not be read, and goes on to the rest", async () => {
    const checks = await probeCdc(
      "mssql_cdc",
      db([
        [/is_cdc_enabled/, [{ is_on: 1 }]],
        [/is_tracked_by_cdc/, [{ is_on: 0 }]],
        [/change_tables/, new Error("Invalid object name 'cdc.change_tables'.")],
        [/dm_server_services/, []],
      ]),
      { schema: "dbo", table: "orders" },
    );
    expect(brief(checks)).toEqual([
      [true, "on"],
      [false, "off"],
      [null, "could not be read: Invalid object name 'cdc.change_tables'."],
      [null, "not listed (Azure SQL Database runs its own)"],
    ]);
    expect(checks[1]!.fix).toContain("@source_schema = N'dbo', @source_name = N'orders'");
  });

  it("holds PostgreSQL to a slot, a role, the plugin and a key", async () => {
    const checks = await probeCdc(
      "wal2json",
      db([
        [/wal_level/, [{ wal_level: "replica" }]],
        [/output_plugin_libraries/, [{ setting: "" }]],
        [/rolreplication/, [{ who: "etl", own: false, rds: false }]],
        [/pg_replication_slots/, [{ used: 10, most: 10 }]],
        [/relreplident/, [{ ident: "d", pk: false }]],
      ]),
      { schema: "public", table: "orders" },
    );
    expect(checks.every((c) => c.ok === false && !!c.fix)).toBe(true);
  });

  it("asks nothing but reads", async () => {
    const asked: string[] = [];
    const ask: Ask = async (sql) => {
      asked.push(sql);
      return [{}];
    };
    for (const m of Object.keys(CDC_METHODS) as (keyof typeof CDC_METHODS)[]) {
      await probeCdc(m, ask, { schema: "s", table: "t" });
    }
    expect(asked.length).toBeGreaterThan(15);
    for (const sql of asked) expect(sql).toMatch(/^(SELECT|SHOW) /);
  });
});
