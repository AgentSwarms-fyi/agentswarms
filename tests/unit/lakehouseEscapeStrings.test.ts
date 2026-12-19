// The lakehouse guards read a statement the way DuckDB reads it.
//
// THE REPORT. A DuckDB escape string, E'\'', is one quote long: the backslash
// escapes the quote. The guards in front of a lakehouse write did not know
// that form, so for them the string ran on to the end of the text and hid
// everything after it — the `;` the one-statement check looks for, the
// query_table(…) the table-function check looks for. The engine then ran the
// whole text. Tagged dollar quotes, nested comments, `$` inside a name and a
// carriage return ending a line comment did the same.
//
// THE FIX, in three layers, each tested here:
//   1. every scanner reads with one lexer that follows DuckDB (sqlLexer.ts);
//   2. the engine itself counts the statements right before it runs them;
//   3. the read check of a write finds every table position (a comma join, a
//      parenthesised join, a file, an unqualified name), and the SELECT path
//      scopes a CTE the way DuckDB does.
import { readFileSync } from "node:fs";

import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertOneStatement,
  classifyStatement,
  selectReferencedSchemas,
} from "@/utils/lakehouse/core.server";
import {
  calledNames,
  qualifiedRefs,
  stripComments,
  tableReadRefusal,
  tableRefs,
} from "@/utils/lakehouse/sqlRefs";

let db: DuckDBInstance;
let c: DuckDBConnection;
beforeAll(async () => {
  db = await DuckDBInstance.create(":memory:");
  c = await db.connect();
  await c.run("CREATE SCHEMA own; CREATE TABLE own.t AS SELECT 1 AS id");
});
afterAll(() => {
  c?.closeSync();
});

/** Texts that are two statements to DuckDB and were one to every guard. */
const HIDDEN_SECOND = [
  "SELECT E'\\''; SELECT 2; --'",
  "SELECT e'\\''; SELECT 2; --'",
  "SELECT $a$'$a$; SELECT 2; --'",
  "SELECT 1 /* /* */ ' */ ; SELECT 2; --'",
  "SELECT 1 AS a$$; SELECT 2 AS b; SELECT 3 AS c$$",
  "SELECT 1 -- a\r; SELECT 2",
  "CREATE TABLE own.copy AS SELECT E'\\''; SELECT 2; --'",
];

describe("a second statement behind an escape string is found", () => {
  for (const sql of HIDDEN_SECOND) {
    it(`by the classifier: ${JSON.stringify(sql)}`, () => {
      expect(() => classifyStatement(sql)).toThrow(/One statement/);
    });
    it(`by the engine: ${JSON.stringify(sql)}`, async () => {
      await expect(assertOneStatement(c, stripComments(sql))).rejects.toThrow(/One statement/);
    });
  }

  it("still runs one statement with a ; or a quote in its strings", async () => {
    for (const sql of [
      "SELECT 'north; south' AS regions",
      "SELECT E'it\\'s; fine' AS x",
      "SELECT $t$a;b$t$ AS x",
      "SELECT 1 /* ; /* ; */ ; */ AS x",
    ]) {
      expect(classifyStatement(sql).kind, sql).toBe("select");
      await expect(assertOneStatement(c, stripComments(sql)), sql).resolves.toBeUndefined();
    }
  });

  it("refuses text it cannot read to the end, before anything else", () => {
    for (const sql of ["SELECT 'open", "SELECT E'\\'", "SELECT /* /* */ open", "SELECT $a$ open"]) {
      expect(() => classifyStatement(sql), sql).toThrow(/so it was not run/);
    }
  });

  it("passes the parser's own message through for text it cannot parse", async () => {
    await expect(assertOneStatement(c, "SELEC 1")).rejects.toThrow(/Parser Error/);
  });
});

describe("a table function behind an escape string is found", () => {
  // assertNoTableFunctions compares calledNames with the engine's table
  // functions. A call the scanner took to be inside a string was never
  // compared, in a statement that was otherwise ONE statement.
  for (const sql of [
    "CREATE TABLE own.t2 AS SELECT E'\\'' AS a, * FROM read_csv('x.csv') -- '",
    "CREATE TABLE own.t2 AS SELECT $a$'$a$ AS a, * FROM read_csv('x.csv') -- '",
    "CREATE TABLE own.t2 AS SELECT 1 /* /* */ ' */ AS a, * FROM read_csv('x.csv') -- '",
  ]) {
    it(JSON.stringify(sql), () => {
      expect(calledNames(sql)).toContain("read_csv");
    });
  }
});

describe("a write's reads are found in every table position", () => {
  const reads = (sql: string) => tableRefs(sql).map((r) => `${r.schema}.${r.table}`);

  it("in a comma join and a parenthesised join, which the old position check missed", () => {
    expect(reads("CREATE TABLE own.x AS SELECT * FROM own.t, other.s")).toContain("other.s");
    expect(reads("CREATE TABLE own.x AS SELECT * FROM own.t AS a, other.s b")).toContain("other.s");
    expect(reads("CREATE TABLE own.x AS SELECT * FROM (other.s CROSS JOIN own.t)")).toContain(
      "other.s",
    );
    expect(
      reads("CREATE TABLE own.x AS SELECT * FROM own.t JOIN own.u ON own.t.id = own.u.id, other.s"),
    ).toContain("other.s");
    expect(reads("DELETE FROM own.t USING own.u, other.s WHERE true")).toContain("other.s");
  });

  it("behind LATERAL, PIVOT, SUMMARIZE, REFERENCES and spaced dots", () => {
    expect(
      reads("INSERT INTO own.t SELECT * FROM own.t a, LATERAL (SELECT * FROM other.s) b"),
    ).toContain("other.s");
    expect(reads("CREATE TABLE own.x AS PIVOT other.s ON k USING sum(v)")).toContain("other.s");
    expect(reads("CREATE TABLE own.x AS FROM (SUMMARIZE other.s)")).toContain("other.s");
    expect(reads("CREATE TABLE own.x (id INT REFERENCES other.s (id))")).toContain("other.s");
    expect(reads("CREATE TABLE own.x AS SELECT * FROM own.t JOIN other . s ON true")).toContain(
      "other.s",
    );
  });

  it("still does not read a column qualifier as a schema", () => {
    expect(reads("UPDATE own.t SET x = 1 WHERE t.id = 5")).toEqual(["own.t"]);
    expect(
      reads("INSERT INTO own.t SELECT extract(year FROM d), a IS DISTINCT FROM b FROM own.u"),
    ).toEqual(["own.t", "own.u"]);
    expect(reads("INSERT INTO own.t SELECT a FROM own.u JOIN own.v USING (id, k)")).toEqual([
      "own.t",
      "own.u",
      "own.v",
    ]);
  });

  it("and a dotted name anywhere is still a qualified ref, spaces or not", () => {
    expect(qualifiedRefs("SELECT * FROM other . s").map((r) => r.schema)).toContain("other");
  });
});

describe("a write may not read a file or an unqualified name", () => {
  it("refuses a file named where a table goes", () => {
    for (const sql of [
      "CREATE TABLE own.x AS SELECT * FROM 'data.parquet'",
      "CREATE TABLE own.x AS SELECT * FROM own.t, 'data.csv'",
      "INSERT INTO own.t SELECT * FROM own.u JOIN 'data.csv' ON true",
      "CREATE TABLE own.x AS FROM (SUMMARIZE 'data.parquet')",
    ]) {
      expect(tableReadRefusal(sql), sql).toMatch(/file by name/);
    }
  });

  it("refuses DuckDB's catalog views and other unqualified names", () => {
    for (const sql of [
      "CREATE TABLE own.x AS SELECT * FROM duckdb_views",
      "CREATE TABLE own.x AS SELECT * FROM own.t, sqlite_master",
      'CREATE TABLE own.x AS SELECT * FROM "duckdb_tables"',
    ]) {
      expect(tableReadRefusal(sql), sql).toMatch(/Qualify/);
    }
  });

  it("refuses a catalog view inside DELETE … USING (…) and MERGE … USING (…)", async () => {
    // FOUND IN THE 2026-12-19 REVIEW. A bracket after these USINGs was read
    // as JOIN … USING's column list, so a bare name in it was never checked.
    // DuckDB reads a table there, and this MERGE copied every view's
    // definition, every user's, into the caller's own table:
    const merge =
      "MERGE INTO own.copied USING (duckdb_views CROSS JOIN own.t) s ON false WHEN NOT MATCHED THEN INSERT VALUES (s.sql)";
    await c.run(
      "CREATE TABLE own.copied (v VARCHAR); CREATE VIEW main.theirs AS SELECT 'salary 250000' AS note",
    );
    await c.run(merge);
    const copied = (await (await c.run("SELECT v FROM own.copied")).getRows()).flat().join(" ");
    expect(copied, "the engine reads the catalog there").toContain("salary 250000");
    await c.run("DROP VIEW main.theirs; DROP TABLE own.copied");

    for (const sql of [
      merge,
      "DELETE FROM own.t USING (duckdb_views CROSS JOIN own.u) WHERE duckdb_views.sql LIKE '%x%'",
      "DELETE FROM own.t USING own.u, (duckdb_tables CROSS JOIN own.v) WHERE true",
    ]) {
      expect(tableReadRefusal(sql), sql).toMatch(/Qualify "duckdb_/);
    }
    // JOIN … USING (…) still names columns, also inside those brackets.
    for (const sql of [
      "DELETE FROM own.t USING (own.u JOIN own.v USING (id)) WHERE true",
      "MERGE INTO own.t USING (own.u JOIN own.v USING (id, k)) s ON s.id = own.t.id WHEN MATCHED THEN DELETE",
      "INSERT INTO own.t SELECT a FROM own.u JOIN own.v USING (id) JOIN own.w USING (k)",
    ]) {
      expect(tableReadRefusal(sql), sql).toBeNull();
    }
  });

  it("allows a CTE only where DuckDB sees it", () => {
    // Each refused form reads the CATALOG's v, checked against DuckDB below.
    for (const sql of [
      "CREATE TABLE own.x AS WITH v AS (SELECT * FROM v) SELECT * FROM v",
      "CREATE TABLE own.x AS WITH a AS (SELECT * FROM v), v AS (SELECT 1) SELECT * FROM a",
      "CREATE TABLE own.x AS SELECT * FROM (WITH v AS (SELECT 1) SELECT * FROM v) q, v",
      "INSERT INTO own.t SELECT * FROM unnest([1]) WITH ORDINALITY, duckdb_views",
    ]) {
      expect(tableReadRefusal(sql), sql).toMatch(/Qualify/);
    }
    for (const sql of [
      "CREATE TABLE own.x AS WITH v AS (SELECT 1) SELECT * FROM v",
      "CREATE TABLE own.x AS WITH a AS (SELECT 1), b AS (SELECT * FROM a) SELECT * FROM b",
      "CREATE TABLE own.x AS WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT * FROM r",
      "INSERT INTO own.t SELECT * FROM own.u, generate_series(1, 3) g, unnest(['a', 'b'])",
      "INSERT INTO own.t SELECT extract(year FROM d), trim(both 'x' FROM s), a IS DISTINCT FROM b FROM own.u",
      "INSERT INTO own.t SELECT a FROM own.u JOIN own.v USING (id, k)",
      "CREATE TABLE own.x AS SELECT * FROM (VALUES (1, 'a')) v(x, y), own.t",
      "INSERT INTO own.t (a, b) VALUES ('x', 'y')",
      "INSERT INTO own.t SELECT * FROM own.u PIVOT (sum(v) FOR k IN ('a', 'b'))",
      "MERGE INTO own.t USING (SELECT * FROM own.u) s ON s.id = own.t.id WHEN MATCHED THEN UPDATE SET a = 'x'",
    ]) {
      expect(tableReadRefusal(sql), sql).toBeNull();
    }
  });

  it("matches what DuckDB resolves: those names are the catalog's, not the CTE", async () => {
    await c.run("CREATE VIEW main.v AS SELECT 42 AS x");
    const read = async (sql: string) =>
      (await (await c.run(sql)).getRows()).flat().map((v) => Number(v));
    expect(await read("WITH v AS (SELECT * FROM v) SELECT * FROM v")).toEqual([42]);
    expect(await read("WITH a AS (SELECT * FROM v), v AS (SELECT 7 AS x) SELECT * FROM a")).toEqual(
      [42],
    );
    expect(await read("SELECT * FROM (WITH v AS (SELECT 7 AS x) SELECT * FROM v) q, v")).toEqual([
      7, 42,
    ]);
    await c.run("DROP VIEW main.v");
  });
});

describe("the SELECT path scopes CTEs the same way", () => {
  it("accepts CTEs used where they are in scope", async () => {
    expect(
      await selectReferencedSchemas(c, "WITH a AS (SELECT * FROM own.t) SELECT * FROM a"),
    ).toEqual(["own"]);
    for (const sql of [
      "WITH a AS (SELECT 1 AS x), b AS (SELECT * FROM a) SELECT * FROM b",
      "WITH a AS (SELECT 1 AS x) SELECT * FROM a UNION ALL SELECT * FROM a",
      "WITH a AS (SELECT 1 AS x) SELECT * FROM (SELECT * FROM a) q",
      "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT * FROM r",
      "WITH a AS MATERIALIZED (SELECT 1 AS x) SELECT * FROM a",
    ]) {
      expect(await selectReferencedSchemas(c, sql), sql).toEqual([]);
    }
  });

  it("refuses a name a CTE elsewhere used to excuse", async () => {
    for (const sql of [
      "WITH duckdb_views AS (SELECT * FROM duckdb_views) SELECT * FROM duckdb_views",
      "WITH a AS (SELECT * FROM duckdb_views), duckdb_views AS (SELECT 1) SELECT * FROM a",
      "SELECT * FROM (WITH duckdb_views AS (SELECT 1) SELECT * FROM duckdb_views) q, duckdb_views",
    ]) {
      await expect(selectReferencedSchemas(c, sql), sql).rejects.toThrow(/Qualify "duckdb_views"/);
    }
  });
});

describe("a procedure body is split and bound as DuckDB reads it", () => {
  // sqlProcedures.test.ts holds these too, behind a real DuckLake this file
  // does not need; the pure part is repeated here so it runs everywhere.
  it("splits at a ; between statements only", async () => {
    const { splitStatements } = await import("@/lib/sqlProcedures");
    expect(
      splitStatements(
        "INSERT INTO s.log VALUES ('a; b');\n-- one; two\nDELETE FROM s.log WHERE msg = ';' ; /* x; */ ;",
      ),
    ).toEqual([
      "INSERT INTO s.log VALUES ('a; b')",
      "-- one; two\nDELETE FROM s.log WHERE msg = ';'",
    ]);
    expect(
      splitStatements(
        "INSERT INTO s.log VALUES (E'it\\'s; ok'); DELETE FROM s.log WHERE $t$;$t$ = ''",
      ),
    ).toEqual(["INSERT INTO s.log VALUES (E'it\\'s; ok')", "DELETE FROM s.log WHERE $t$;$t$ = ''"]);
  });

  it("binds $name outside literals only, an escape string included", async () => {
    const { bindParams, paramRefs } = await import("@/lib/sqlProcedures");
    const stmt =
      "INSERT INTO s.log SELECT 'cost $amt' || $amt::VARCHAR WHERE $day > DATE '2026-01-01'";
    expect(paramRefs(stmt).sort()).toEqual(["amt", "day"]);
    expect(
      bindParams(
        stmt,
        new Map([
          ["amt", "CAST('5' AS INTEGER)"],
          ["day", "NULL"],
        ]),
      ),
    ).toBe(
      "INSERT INTO s.log SELECT 'cost $amt' || CAST('5' AS INTEGER)::VARCHAR WHERE NULL > DATE '2026-01-01'",
    );
    // One string to DuckDB: the $p inside it is text, not a parameter.
    const quoted = "SELECT E'\\' $p ' AS a, $p AS b";
    expect(paramRefs(quoted)).toEqual(["p"]);
    expect(bindParams(quoted, new Map([["p", "CAST('x' AS VARCHAR)"]]))).toBe(
      "SELECT E'\\' $p ' AS a, CAST('x' AS VARCHAR) AS b",
    );
  });
});

describe("the wiring", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
  const code = core.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");

  it("asks the engine for the statement count right before every run", () => {
    const run = code.slice(code.indexOf("const text = stripSqlComments(effectiveSql);"));
    const check = run.indexOf("await assertOneStatement(conn, text);");
    expect(check, "the engine check is gone from the run path").toBeGreaterThan(-1);
    expect(check).toBeLessThan(run.indexOf("conn.runAndReadUntil(text"));
  });

  it("asks the engine for the statement count before Explain runs a statement", () => {
    // profileLakehouseSql runs EXPLAIN ANALYZE with c.run, which runs every
    // statement in the text: the same engine check as a run goes first.
    const profile = readFileSync("src/utils/lakehouse/profile.server.ts", "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/^\s*\/\/.*$/gm, " ");
    const check = profile.indexOf("await assertOneStatement(c, clean);");
    expect(check, "the engine check is gone from Explain").toBeGreaterThan(-1);
    expect(check).toBeLessThan(profile.indexOf("EXPLAIN ANALYZE ${clean}"));
  });

  it("escapes catalog names in the statements the overview and the crawler build", () => {
    for (const file of [
      "src/utils/lakehouse.functions.ts",
      "src/utils/catalog/crawler.server.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/'\$\{String\(r\[[01]\]\)\}'/);
      expect(src, file).not.toMatch(/`'\$\{(s|sch)\.name\}'`/);
      expect(src, file).toContain("sqlName(String(r[0]))}.${sqlName(String(r[1]))}");
    }
  });

  it("refuses unreadable text in the classifier and file or bare reads in a write", () => {
    const classify = code.slice(code.indexOf("export function classifyStatement"));
    expect(classify.slice(0, 600)).toMatch(/sqlTextProblem\(rawSql\)[\s\S]{0,80}throw new Error/);
    const write = code.slice(code.indexOf('if (classified.kind !== "select")'));
    expect(write.slice(0, write.indexOf("for (let attempt"))).toMatch(
      /tableReadRefusal\(sql\);\s*if \(readRefusal\) throw new Error\(readRefusal\)/,
    );
  });
});
