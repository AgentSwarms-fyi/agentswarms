// Batch reads from warehouses through their own clients (src/utils/etl/readers.ts):
// how each binds run parameters, what the compiler emits for each, how the
// cursor becomes a literal its engine compares with a column, and what the
// run hands the sandbox (src/utils/etl/service.server.ts readerCreds).
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

import { pipelineCapability } from "@/lib/etlProviders";
import { compileGraph, requirementsFor, type EtlGraph } from "@/utils/etl/codegen";
import { bindSql, READERS_PY } from "@/utils/etl/readers";
import { readerCreds, readerHosts } from "@/utils/etl/service.server";
import { compileSparkGraph } from "@/utils/etl/sparkCodegen";
import type { WarehouseConfig } from "@/utils/warehouse/types";

const source = (provider: string, extra: Record<string, unknown> = {}) => ({
  type: "database",
  connection_id: "c1",
  provider,
  mode: "table",
  table: "sales.orders",
  ...extra,
});

const graph = (src: Record<string, unknown>): EtlGraph =>
  ({
    nodes: [
      { id: "n1", kind: "source", label: "orders", config: src },
      {
        id: "n2",
        kind: "target",
        label: "out",
        config: { type: "lakehouse", schema: "mine", table: "orders", write_mode: "append" },
      },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2" }],
  }) as unknown as EtlGraph;

describe("run parameters, bound in each client's style", () => {
  const sql =
    "SELECT * FROM t WHERE day = {{params.day|2026-01-01}} AND name LIKE 'a%' AND r = {{params.r}}";
  it("names them p0, p1… and marks them as each client does", () => {
    expect(bindSql(sql, "sqlalchemy").text).toBe(
      "SELECT * FROM t WHERE day = :p0 AND name LIKE 'a%' AND r = :p1",
    );
    expect(bindSql(sql, "bigquery").text).toContain("day = @p0");
    expect(bindSql(sql, "trino").text).toContain("day = ? AND name LIKE 'a%' AND r = ?");
    // pyformat doubles a literal % once anything is bound.
    expect(bindSql(sql, "snowflake").text).toBe(
      "SELECT * FROM t WHERE day = %(p0)s AND name LIKE 'a%%' AND r = %(p1)s",
    );
    expect(bindSql("SELECT 'a%'", "athena").text).toBe("SELECT 'a%'");
    expect(bindSql(sql, "sqlalchemy").names).toEqual([
      { name: "day", fallback: "2026-01-01" },
      { name: "r", fallback: "" },
    ]);
  });
});

describe("a warehouse source, compiled", () => {
  for (const [provider, pkg] of [
    ["snowflake", "snowflake-connector-python[pandas]"],
    ["bigquery", "google-cloud-bigquery[pandas]"],
    ["databricks", "databricks-sql-connector[pyarrow]"],
    ["redshift", "boto3"],
    ["clickhouse", "clickhouse-connect"],
    ["trino", "trino"],
    ["athena", "pyathena[pandas]"],
  ] as const) {
    it(`reads ${provider} through its own client`, () => {
      const g = graph(source(provider));
      const code = compileGraph(g);
      expect(code).toContain("    _c = json.loads(os.environ['ETL_N1_CREDS'])");
      expect(code).toContain("    _sql = 'SELECT * FROM sales.orders'");
      expect(code).toContain(`    return _read_${provider}(_c, _sql, _args)`);
      // A preview reads a sample, not the table.
      expect(code).toContain("        _sql = 'SELECT * FROM (' + _sql + ') _pv LIMIT 500'");
      expect(code.split("def _read_snowflake(c, sql, args):")).toHaveLength(2);
      const reqs = requirementsFor(g);
      expect(reqs).toContain(pkg);
      expect(reqs).not.toContain("sqlalchemy");
      expect(pipelineCapability(provider)?.source).toBe(true);
    });
  }

  it("filters incrementally with the cursor as a literal of the column's kind", () => {
    const code = compileGraph(
      graph(source("trino", { incremental: { cursor_column: "updated_at" } })),
    );
    expect(code).toContain("        _v = _lit('trino', _cur)");
    expect(code).toContain(
      "        _sql = 'SELECT * FROM (' + _sql + ') _inc WHERE updated_at > ' + _v",
    );
    // pyformat with bound parameters doubles a % the literal carries.
    const sf = compileGraph(
      graph(
        source("snowflake", {
          mode: "query",
          query: "SELECT * FROM o WHERE d = {{params.d}}",
          incremental: { cursor_column: "u" },
        }),
      ),
    );
    expect(sf).toContain("        _v = _lit('snowflake', _cur).replace('%', '%%')");
    expect(sf).toContain("    _args = {'p0': _param('d', '')}");
  });

  it("binds run parameters on the SQL families too, and leaves a query without them as it was", () => {
    const withParams = compileGraph(
      graph(
        source("postgres", {
          mode: "query",
          query: "SELECT * FROM o WHERE day = {{params.day|2026-01-01}}",
        }),
      ),
    );
    expect(withParams).toContain("    base_sql = 'SELECT * FROM o WHERE day = :p0'");
    expect(withParams).toContain("    _args = {'p0': _param('day', '2026-01-01')}");
    expect(withParams).toContain(
      "        return pd.read_sql(sa.text(base_sql), conn, params=_args)",
    );
    const plain = compileGraph(graph(source("postgres", { mode: "query", query: "SELECT 1" })));
    expect(plain).toContain("        return pd.read_sql(sa.text('SELECT 1'), conn)");
    expect(plain).not.toContain("def _read_snowflake");
  });

  it("refuses what is not a pipeline source or target yet", () => {
    expect(() => compileGraph(graph(source("lakehouse")))).toThrow(
      /not supported as a pipeline source/,
    );
    expect(() =>
      compileGraph({
        nodes: [
          { id: "n1", kind: "source", label: "orders", config: source("postgres") },
          {
            id: "n2",
            kind: "target",
            label: "out",
            config: {
              type: "database",
              provider: "lakehouse",
              connection_id: "c2",
              dataset: "d",
              table: "t",
              write_mode: "append",
            },
          },
        ],
        edges: [{ id: "e1", from: "n1", to: "n2" }],
      } as unknown as EtlGraph),
    ).toThrow(/not supported as a pipeline target/);
  });

  it("brings the reader to the Spark engine's driver", () => {
    const code = compileSparkGraph(graph(source("clickhouse")));
    expect(code).toContain("def _read_clickhouse(c, sql, args):");
    expect(code).toContain("return _read_clickhouse(_c, _sql, _args)");
  });
});

describe("what the run hands the sandbox", () => {
  it("shapes credentials for each client and names every secret to scrub", () => {
    const sf = readerCreds({
      provider: "snowflake",
      account: "acme-x1",
      token: "tok-secret",
      warehouse: "wh",
      database: "db",
    } as WarehouseConfig);
    expect(sf.credentials).toEqual({
      account: "acme-x1",
      token: "tok-secret",
      warehouse: "wh",
      database: "db",
    });
    expect(sf.secrets).toEqual(["tok-secret"]);
    const db = readerCreds({
      provider: "databricks",
      host: "https://adb-1.azuredatabricks.net/",
      warehouse_id: "abc",
      token: "dapi-x",
    } as WarehouseConfig);
    expect(db.credentials).toMatchObject({
      server_hostname: "adb-1.azuredatabricks.net",
      http_path: "/sql/1.0/warehouses/abc",
    });
    const bq = readerCreds({
      provider: "bigquery",
      project_id: "p",
      service_account_json: JSON.stringify({ private_key: "-----KEY-----", client_email: "x@y" }),
    } as WarehouseConfig);
    expect(bq.secrets).toEqual(["-----KEY-----"]);
    const tr = readerCreds({
      provider: "trino",
      host: "trino.example.com",
      username: "u",
      password: "pw",
    } as WarehouseConfig);
    expect(tr.secrets).toEqual(["pw"]);
  });

  it("lists the hosts a reader reaches, Athena's result bucket included", () => {
    expect(
      readerHosts({
        provider: "athena",
        region: "eu-west-1",
        access_key_id: "a",
        secret_access_key: "b",
        output_location: "s3://my-results/athena/",
      } as WarehouseConfig),
    ).toEqual(["athena.eu-west-1.amazonaws.com", "my-results.s3.eu-west-1.amazonaws.com"]);
    expect(
      readerHosts({
        provider: "clickhouse",
        url: "https://ch.example.com:8443",
        username: "u",
        password: "p",
      } as WarehouseConfig),
    ).toEqual(["ch.example.com"]);
  });
});

describe("the cursor literal, run", () => {
  const RUNNER = pythonRunner("import re");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it(
    "is a number bare, a time typed where the engine will not read text as one",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) return;
      const out = await runPython(
        RUNNER,
        [
          READERS_PY.join("\n"),
          "for d, v in [('trino', '42'), ('trino', '2026-12-19'), ('trino', '2026-12-19 21:45:58.765000+00:00'), ('athena', '2026-12-19T21:45:58Z'),",
          "             ('bigquery', \"o'brien\"), ('clickhouse', '2026-12-19 21:45:58'), ('snowflake', \"o'brien\"), ('databricks', '1.5')]:",
          "    print(d, _lit(d, v))",
        ].join("\n"),
      );
      expect(out.trim().split(/\r?\n/)).toEqual([
        "trino 42",
        "trino DATE '2026-12-19'",
        "trino TIMESTAMP '2026-12-19 21:45:58.765000+00:00'",
        "athena TIMESTAMP '2026-12-19 21:45:58 UTC'",
        "bigquery 'o\\'brien'",
        "clickhouse parseDateTime64BestEffort('2026-12-19 21:45:58', 6)",
        "snowflake 'o''brien'",
        "databricks 1.5",
      ]);
    },
  );
});
