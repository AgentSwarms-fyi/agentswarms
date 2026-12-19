// Query history's plans, tips, faster versions and retention: the pure rules,
// and the pins that keep the server half honest (who may ask, what runs, what
// is kept and for how long).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { adviseQuery, notableAdvice, sqlSkeleton } from "@/lib/queryAdvice";
import {
  bigqueryPlanText,
  explainStatementFor,
  figureChange,
  figuresFromExplain,
  isReadStatement,
  keepPlan,
  PLAN_MAX_CHARS,
  planFigureLines,
  planRoute,
  planText,
} from "@/lib/queryPlan";
import { droppedMeaningFunctions, parseRewriteReply, sqlShape } from "@/lib/queryRewrite";
import { purgeWindows, queryHistoryPurgeWindows } from "@/lib/retention";

const rd = (p: string) => readFileSync(p, "utf8");
const GiB = 1024 ** 3;

describe("which engines give a plan, and how", () => {
  it("asks with EXPLAIN where the engine plans without running", () => {
    expect(explainStatementFor("postgres", "SELECT 1")).toBe("EXPLAIN SELECT 1");
    expect(explainStatementFor("mariadb", "SELECT 1")).toBe("EXPLAIN SELECT 1");
    expect(explainStatementFor("snowflake", "SELECT 1")).toBe("EXPLAIN SELECT 1");
    expect(explainStatementFor("clickhouse", "SELECT 1")).toBe("EXPLAIN SELECT 1");
    // No single statement gives a plan on these.
    expect(explainStatementFor("sqlserver", "SELECT 1")).toBeNull();
    expect(explainStatementFor("oracle", "SELECT 1")).toBeNull();
    expect(explainStatementFor("bigquery", "SELECT 1")).toBeNull();
  });

  it("tells a read from a write by its first word, past comments and brackets", () => {
    expect(isReadStatement("-- why\n(SELECT 1)")).toBe(true);
    expect(isReadStatement("/* x */ WITH a AS (SELECT 1) SELECT * FROM a")).toBe(true);
    expect(isReadStatement("FROM orders SELECT region")).toBe(true);
    expect(isReadStatement("INSERT INTO t SELECT * FROM s")).toBe(false);
    expect(isReadStatement("MERGE INTO t USING s ON t.id = s.id")).toBe(false);
  });

  it("routes each engine: measured on the Lakehouse and in the browser, asked of a warehouse", () => {
    const at = (engine: string, sql = "SELECT 1", connection_id: string | null = "c1") =>
      planRoute({ engine, sql, connection_id });
    expect(at("lakehouse")).toMatchObject({ kind: "server", measures: true });
    expect(at("local")).toMatchObject({ kind: "server", measures: true });
    expect(at("browser")).toMatchObject({ kind: "browser", measures: true });
    expect(at("postgres")).toMatchObject({ kind: "server", measures: false });
    expect(at("bigquery")).toMatchObject({ kind: "server", measures: false });
    // A write is never measured: measuring runs it.
    expect(at("lakehouse", "DELETE FROM lake.s.t")).toMatchObject({ kind: "none" });
    // Nothing to ask without the connection.
    expect(at("postgres", "SELECT 1", null)).toMatchObject({ kind: "none" });
    expect(at("spark")).toMatchObject({ kind: "none" });
    expect(at("oracle")).toMatchObject({ kind: "none" });
  });
});

describe("reading an engine's answer", () => {
  it("lays out a one-column plan as its lines and a table as aligned columns", () => {
    expect(planText(["QUERY PLAN"], [["Seq Scan on t"], ["  Filter: (a = 1)"]])).toBe(
      "Seq Scan on t\n  Filter: (a = 1)",
    );
    const table = planText(
      ["id", "table", "type", "possible_keys", "rows"],
      [[1, "orders", "ALL", null, 250000]],
    ).split("\n");
    expect(table[0]).toMatch(/^id\s+table\s+type\s+possible_keys\s+rows$/);
    // No cell is blank, so columns can be split again on runs of spaces.
    expect(table[2].trim().split(/\s{2,}/)).toEqual(["1", "orders", "ALL", "NULL", "250000"]);
  });

  it("reads the estimate out of each engine's own words", () => {
    expect(
      figuresFromExplain(
        "postgres",
        ["QUERY PLAN"],
        [["Seq Scan on orders  (cost=0.00..431.00 rows=10000 width=244)"]],
      ),
    ).toEqual({ est_rows: 10000 });
    expect(
      figuresFromExplain("cockroachdb", ["info"], [["• scan"], ["  estimated row count: 1,250"]]),
    ).toEqual({ est_rows: 1250 });
    expect(
      figuresFromExplain(
        "mysql",
        ["id", "table", "type", "rows"],
        [
          [1, "a", "ALL", 100],
          [1, "b", "ref", "20"],
        ],
      ),
    ).toEqual({ est_rows: 120 });
    expect(
      figuresFromExplain(
        "snowflake",
        ["step", "operation", "partitionsTotal", "partitionsAssigned", "bytesAssigned"],
        [
          [null, "GlobalStats", 120, 4, 5_000_000],
          [1, "TableScan", null, null, null],
        ],
      ),
    ).toEqual({ partitions_total: 120, partitions_read: 4, est_bytes: 5_000_000 });
    expect(figuresFromExplain("trino", ["Query Plan"], [["Fragment 0"]])).toEqual({});
  });

  it("writes BigQuery's kept stages as a plan", () => {
    const text = bigqueryPlanText([
      {
        name: "S00: Input",
        recordsRead: "1000",
        recordsWritten: "10",
        steps: [{ kind: "READ", substeps: ["$1:region", "FROM sales"] }],
      },
    ]);
    expect(text).toBe(
      "S00: Input  (1,000 rows in, 10 rows out)\n  READ\n    $1:region\n    FROM sales",
    );
  });

  it("keeps a plan to its limit and says when it was cut", () => {
    expect(keepPlan("short")).toBe("short");
    const cut = keepPlan("x".repeat(PLAN_MAX_CHARS + 5));
    expect(cut.length).toBeLessThan(PLAN_MAX_CHARS + 60);
    expect(cut).toMatch(/rest of the plan is not kept/);
  });

  it("shows only the figures an engine reported, in words", () => {
    const lines = planFigureLines({
      files_read: 3,
      scan_rows: 1200,
      latency_ms: 1530,
      est_rows: null,
    });
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["Files read", "3"],
      ["Rows read", "1,200"],
      ["Time measured", "1.5 s"],
    ]);
    expect(
      planFigureLines({
        partitions_read: 4,
        partitions_total: 120,
        est_bytes: 5 * 1024 * 1024,
      }).map((l) => l.value),
    ).toEqual(["4 of 120", "5.0 MB"]);
  });

  it("compares two plans figure by figure", () => {
    expect(
      figureChange({ files_read: 8, scan_rows: 480000 }, { files_read: 1, scan_rows: 60000 }),
    ).toEqual([
      { label: "Files read", before: "8", after: "1", better: true },
      { label: "Rows read", before: "480,000", after: "60,000", better: true },
    ]);
    expect(figureChange({ files_read: 2 }, { scan_rows: 5 })).toEqual([]);
    // One run of each is too noisy to compare times (17 ms against 383 ms on 8080).
    expect(figureChange({ latency_ms: 17 }, { latency_ms: 383 })).toEqual([]);
    expect(figureChange(null, { files_read: 1 })).toEqual([]);
  });
});

describe("tips", () => {
  const ids = (
    sql: string,
    engine = "lakehouse",
    extra: Partial<Parameters<typeof adviseQuery>[0]> = {},
  ) => adviseQuery({ sql, engine, ...extra }).map((a) => a.id);

  it("reads a literal as a literal and a comment as nothing", () => {
    expect(sqlSkeleton("SELECT 'where x' -- order by\nFROM t")).toBe("select '' from t");
  });

  it("flags SELECT * on a column store, harder where reads are billed, and not inside EXISTS", () => {
    expect(adviseQuery({ sql: "SELECT * FROM lake.s.t", engine: "lakehouse" })[0]).toMatchObject({
      id: "select-star",
      severity: "medium",
    });
    expect(adviseQuery({ sql: "SELECT t.* FROM t", engine: "athena" })[0]).toMatchObject({
      id: "select-star",
      severity: "high",
    });
    expect(ids("SELECT * FROM t", "postgres")).not.toContain("select-star");
    // A look at a few rows is no read worth a tip (the app's previews, found on 8080).
    expect(ids('SELECT * FROM "tutorial"."orders" LIMIT 0')).not.toContain("select-star");
    expect(ids("SELECT * FROM t LIMIT 100")).not.toContain("select-star");
    expect(ids("SELECT * FROM t LIMIT 50000")).toContain("select-star");
    expect(ids("SELECT count(*) FROM t")).not.toContain("select-star");
    expect(ids("SELECT a FROM t WHERE EXISTS (SELECT * FROM u WHERE u.id = t.id)")).not.toContain(
      "select-star",
    );
  });

  it("flags a whole-table read only when something says it was big", () => {
    expect(ids("SELECT a FROM t")).not.toContain("no-filter");
    expect(ids("SELECT a FROM t", "bigquery", { bytesScanned: 2 * GiB })).toContain("no-filter");
    expect(ids("SELECT a FROM t", "lakehouse", { figures: { files_read: 40 } })).toContain(
      "no-filter",
    );
    expect(ids("SELECT a FROM t LIMIT 10", "bigquery", { bytesScanned: 2 * GiB })).not.toContain(
      "no-filter",
    );
  });

  it("flags a function around a filtered column, naming it", () => {
    const a = adviseQuery({
      sql: "SELECT region FROM sales WHERE year(order_date) = 2026 GROUP BY region",
      engine: "lakehouse",
    }).find((x) => x.id === "function-on-filter");
    expect(a?.detail).toContain("year(order_date)");
    expect(a?.detail).toContain("to a range");
    // A text function has no range: its advice says so (found on 8080).
    const text = adviseQuery({
      sql: "SELECT a FROM t WHERE lower(region) = 'emea'",
      engine: "browser",
    }).find((x) => x.id === "function-on-filter");
    expect(text?.detail).toContain("lower(region)");
    expect(text?.detail).not.toContain("range");
    expect(ids("SELECT year(d) FROM t WHERE d >= '2026-01-01'")).not.toContain(
      "function-on-filter",
    );
  });

  it("flags a date parsed out of text in a filter (the metric queries on 8080)", () => {
    const sql =
      'SELECT "Region" AS "region", SUM("Sales") AS "total_sales" FROM saas_sales WHERE (TRY_CAST(strptime("Order Date", \'%m/%d/%Y\') AS DATE) >= \'2025-01-01\') GROUP BY "Region"';
    expect(ids(sql, "local")).toContain("text-date-filter");
    expect(ids("SELECT strptime(d, '%Y') FROM t WHERE x = 1", "local")).not.toContain(
      "text-date-filter",
    );
  });

  it("says when the time went on loading the data, not the statement (found on 8080)", () => {
    const a = adviseQuery({
      sql: "SELECT region, sum(sales) FROM saas_sales GROUP BY region",
      engine: "local",
      durationMs: 4200,
      figures: { latency_ms: 12 },
    }).find((x) => x.id === "load-time");
    expect(a?.detail).toContain("ran in 12 ms");
    expect(a?.detail).toContain("took 4.2 s");
    // Not without a measured plan, nor when the statement was most of it.
    expect(ids("SELECT a FROM t", "local", { durationMs: 4200 })).not.toContain("load-time");
    expect(
      ids("SELECT a FROM t", "local", { durationMs: 4200, figures: { latency_ms: 3000 } }),
    ).not.toContain("load-time");
  });

  it("flags NOT IN over a subquery, a missing join condition and a de-duplicating UNION", () => {
    expect(ids("SELECT a FROM t WHERE id NOT IN (SELECT id FROM u)")).toContain("not-in-subquery");
    expect(ids("SELECT a FROM t, u")).toContain("cross-join");
    expect(ids("SELECT a FROM t, u WHERE t.id = u.id")).not.toContain("cross-join");
    expect(ids("SELECT a FROM t CROSS JOIN u")).not.toContain("cross-join");
    expect(
      ids("SELECT a FROM t JOIN u ON true", "lakehouse", { plan: "│ CROSS_PRODUCT │" }),
    ).toContain("cross-join");
    expect(ids("SELECT a FROM t UNION SELECT a FROM u")).toContain("union-distinct");
    expect(ids("SELECT a FROM t UNION ALL SELECT a FROM u")).not.toContain("union-distinct");
  });

  it("flags sorting a big result with no LIMIT, but not an ORDER BY inside a window", () => {
    expect(ids("SELECT a FROM t ORDER BY a", "lakehouse", { rowCount: 20_000 })).toContain(
      "order-without-limit",
    );
    expect(
      ids("SELECT a FROM t ORDER BY a LIMIT 5", "lakehouse", { rowCount: 20_000 }),
    ).not.toContain("order-without-limit");
    expect(
      ids("SELECT a, row_number() OVER (ORDER BY a) FROM t", "lakehouse", { rowCount: 20_000 }),
    ).not.toContain("order-without-limit");
  });

  it("flags a leading wildcard, a long IN list and an exact distinct count on a big read", () => {
    expect(ids("SELECT a FROM t WHERE name LIKE '%son'")).toContain("leading-wildcard");
    expect(ids("SELECT a FROM t WHERE name LIKE 'son%'")).not.toContain("leading-wildcard");
    const list = Array.from({ length: 600 }, (_, i) => i).join(", ");
    expect(ids(`SELECT a FROM t WHERE id IN (${list})`)).toContain("long-in-list");
    const big = adviseQuery({
      sql: "SELECT count(DISTINCT user_id) FROM events WHERE d > '2026-01-01'",
      engine: "bigquery",
      bytesScanned: 3 * GiB,
    }).find((x) => x.id === "count-distinct");
    expect(big?.detail).toContain("APPROX_COUNT_DISTINCT");
  });

  it("reads a whole-table scan out of a Postgres or MySQL plan", () => {
    const pg =
      "Seq Scan on orders  (cost=0.00..9000.00 rows=250000 width=12)\n  Filter: (status = 'open')";
    expect(ids("SELECT id FROM orders WHERE status = 'open'", "postgres", { plan: pg })).toContain(
      "seq-scan",
    );
    const my = planText(
      ["id", "select_type", "table", "type", "possible_keys", "rows", "Extra"],
      [[1, "SIMPLE", "orders", "ALL", null, 250000, "Using where"]],
    );
    const a = adviseQuery({
      sql: "SELECT id FROM orders WHERE status = 'open'",
      engine: "mysql",
      plan: my,
    });
    expect(a.find((x) => x.id === "full-scan")?.title).toBe("Reads all of orders");
  });

  it("puts the costly tips first, and marks a row only for those", () => {
    const all = adviseQuery({
      sql: "SELECT * FROM t UNION SELECT * FROM u",
      engine: "athena",
    });
    expect(all[0].severity).toBe("high");
    expect(all.at(-1)?.severity).toBe("low");
    expect(notableAdvice(all).every((a) => a.severity !== "low")).toBe(true);
  });
});

describe("the model's faster version", () => {
  const original = "SELECT region FROM sales WHERE year(order_date) = 2026";

  it("reads the JSON answer, fence and prose round it included", () => {
    const r = parseRewriteReply(
      'Here you go:\n{"sql": "```sql\\nSELECT region FROM sales WHERE order_date >= DATE \'2026-01-01\' AND order_date < DATE \'2027-01-01\';\\n```", "changes": [{"what": "Range on order_date", "why": "files can be skipped"}], "note": null}',
      original,
    );
    expect(r.sql).toBe(
      "SELECT region FROM sales WHERE order_date >= DATE '2026-01-01' AND order_date < DATE '2027-01-01'",
    );
    expect(r.changes).toEqual([{ what: "Range on order_date", why: "files can be skipped" }]);
  });

  it("counts a reformat of the original, or no SQL, as no rewrite", () => {
    const same = parseRewriteReply(
      JSON.stringify({
        sql: "select region\nfrom sales where YEAR(order_date) = 2026;",
        changes: [],
      }),
      original,
    );
    expect(same.sql).toBeNull();
    expect(same.note).toMatch(/nothing/i);
    const none = parseRewriteReply(
      JSON.stringify({ sql: null, note: "Already reads one file." }),
      original,
    );
    expect(none).toEqual({ sql: null, changes: [], note: "Already reads one file." });
    expect(sqlShape("SELECT  a -- c\nFROM t;")).toBe("select a from t");
  });

  it("refuses a rewrite that drops a function the answer depends on (found on 8080)", () => {
    expect(
      droppedMeaningFunctions(
        "SELECT * FROM saas_sales WHERE lower(region) = 'emea'",
        "SELECT * FROM saas_sales WHERE region = 'EMEA'",
      ),
    ).toEqual(["lower"]);
    expect(
      droppedMeaningFunctions(
        "SELECT a FROM t WHERE coalesce(x, 0) = 0 AND trim(name) = 'a'",
        "SELECT a FROM t WHERE x = 0 AND trim(name) = 'a'",
      ),
    ).toEqual(["coalesce"]);
    // A date function's exact range is a true rewrite, and a word in a literal is no call.
    expect(
      droppedMeaningFunctions(
        "SELECT a FROM t WHERE year(d) = 2026 AND note = 'lower(x)'",
        "SELECT a FROM t WHERE d >= '2026-01-01' AND d < '2027-01-01' AND note = 'lower(x)'",
      ),
    ).toEqual([]);
    // The guard runs before the read check, and both before anything runs.
    expect(rd("src/utils/queryLog/suggest.server.ts")).toMatch(
      /const dropped = droppedMeaningFunctions\(original, rewrite\);[\s\S]*?const read = rewriteIsRead\(engine, rewrite\)/,
    );
    expect(rd("src/utils/queryInsights.functions.ts")).toMatch(
      /guardRewrite\(row\.engine, row\.sql, sql, plan\?\.figures \?\? null\) \?\?\s*ins\.checkRewrite/,
    );
  });

  it("refuses an answer it cannot read, in words a person can act on", () => {
    expect(() => parseRewriteReply("I would rewrite it with a range.", original)).toThrow(
      /could not be read/,
    );
  });
});

describe("how long query history is kept", () => {
  const DAY = 86_400_000;
  const now = Date.parse("2026-12-31T12:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const trace = purgeWindows({ days: 30, rulesFrom: null, earlierDays: null }, now);

  it("one window once the rule applies to every row", () => {
    expect(queryHistoryPurgeWindows({ days: 7, rulesFrom: null }, trace, now)).toEqual([
      { from: null, until: iso(now - 7 * DAY) },
    ]);
  });

  it("keeps rows written before the rule to the trace rule, cut off where the rule began", () => {
    const began = now - 2 * DAY;
    // The new rule's cutoff (7 days ago) is before it began: nothing of it to purge yet.
    expect(queryHistoryPurgeWindows({ days: 7, rulesFrom: iso(began) }, trace, now)).toEqual([
      { from: null, until: iso(now - 30 * DAY) },
    ]);
  });

  it("purges rows since the rule by the rule, and earlier rows by the trace rule", () => {
    const began = now - 20 * DAY;
    expect(queryHistoryPurgeWindows({ days: 7, rulesFrom: iso(began) }, trace, now)).toEqual([
      { from: iso(began), until: iso(now - 7 * DAY) },
      { from: null, until: iso(now - 30 * DAY) },
    ]);
    // A trace window reaching past the rule's start stops at it.
    const shortTrace = purgeWindows({ days: 3, rulesFrom: null, earlierDays: null }, now);
    expect(queryHistoryPurgeWindows({ days: 7, rulesFrom: iso(began) }, shortTrace, now)).toEqual([
      { from: iso(began), until: iso(now - 7 * DAY) },
      { from: null, until: iso(began) },
    ]);
  });
});

describe("the server half", () => {
  const migration = rd("supabase/migrations/20261231010000_query_history_plans.sql");
  const fns = rd("src/utils/queryInsights.functions.ts");
  const insights = rd("src/utils/queryLog/insights.server.ts");
  const drivers = rd("src/utils/warehouse/drivers.server.ts");

  it("keeps plans with their query, readable by its owner and written by the server alone", () => {
    expect(migration).toMatch(
      /query_id uuid PRIMARY KEY REFERENCES public\.query_log\(id\) ON DELETE CASCADE/,
    );
    expect(migration).toMatch(/FOR SELECT\s+USING \(auth\.uid\(\) = user_id\)/);
    expect(migration).toContain("must have no client write policy");
    expect(migration).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)/);
  });

  it("keeps query history 7 days unless chosen, 1 to 90, carrying an install's choice over", () => {
    expect(migration).toContain("SET DEFAULT 7");
    expect(migration).toContain("CHECK (query_history_retention_days BETWEEN 1 AND 90)");
    expect(migration).toContain("LEAST(GREATEST(COALESCE(trace_retention_days, 7), 1), 90)");
    const purge = rd("src/utils/observability/retention.server.ts");
    expect(purge).toContain("queryHistoryPurgeWindows(history, telemetry, now)");
    const settings = rd("src/utils/retention.functions.ts");
    expect(settings).toContain('days(QUERY_HISTORY_MAX_DAYS, "Query history")');
  });

  it("answers only the query's owner, signed in", () => {
    expect(fns.match(/\.middleware\(\[requireSupabaseAuth\]\)/g)).toHaveLength(4);
    expect(insights).toMatch(/\.eq\("id", id\)\s*\.eq\("user_id", userId\)/);
  });

  it("rewrites reads only, checks the rewrite is a read, and tries once more on a refusal", () => {
    expect(fns).toContain("if (!isReadStatement(row.sql))");
    const suggest = rd("src/utils/queryLog/suggest.server.ts");
    expect(suggest).toContain("rewriteIsRead(engine, rewrite)");
    expect(suggest).toMatch(
      /const refused = refusalOf\(checked\);\s*if \(parsed\.sql && refused\)/,
    );
  });

  it("asks a warehouse for a plan behind the same guards as a query, and records nothing", () => {
    const explain = drivers.slice(
      drivers.indexOf("export async function explainWarehouseQuery("),
      drivers.indexOf("async function bigqueryPlan("),
    );
    // With the provider: the guard reads quotes as that engine does (sqlLexer.ts).
    expect(explain).toContain("assertReadOnlySql(sql, config.provider)");
    expect(explain).toContain("await assertWarehouseNetwork(config)");
    expect(explain).toContain("withWarehouseSlot(opts.userId");
    expect(explain).not.toContain("recordQueryRun(");
    // BigQuery: a dry run, which reads nothing and costs nothing.
    expect(drivers).toContain("dryRun: true");
  });

  it("measures a local statement without its ai_* calls rather than plan one that never asks", () => {
    const duck = rd("src/utils/data/duckdb.server.ts");
    expect(duck).toContain("if (opts.explain && usesAiSqlFunctions(safeSql).length > 0)");
    expect(rd("src/lib/browserDuckdb.ts")).toMatch(
      /export async function explainBrowserSql[\s\S]*?assertLocalReadOnlySql\(sql\)/,
    );
  });
});
