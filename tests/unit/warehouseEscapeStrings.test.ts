// The read-only guard reads a warehouse query the way that warehouse does.
//
// THE REPORT. checkWarehouseReadOnlySql read every engine's SQL with one rule:
// `'…'` with `''` as the escape. PostgreSQL reads E'\'' as one quote, so
//
//   SELECT E'\''; DROP TABLE t; --'
//
// was one SELECT to the guard and two statements to PostgreSQL, and the
// driver sent text with the simple protocol, which runs every statement it
// holds. MySQL escapes with a backslash in every string, SQL Server quotes
// names in [brackets] and nests comments, Snowflake has `//` comments: each
// is the same gap with another engine.
//
// THE FIX: the guard reads with the rules of the engine the query goes to
// (sqlLexer.ts), refuses text it cannot read to the end, refuses INTO, and
// the postgres family sends a query with the extended protocol, where the
// server itself refuses a second statement.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { checkLocalReadOnlySql, checkWarehouseReadOnlySql } from "@/lib/sqlSafety";

const refused = (sql: string, provider?: string) => !checkWarehouseReadOnlySql(sql, provider).ok;

describe("PostgreSQL: an escape string does not hide a second statement", () => {
  for (const provider of ["postgres", "cockroachdb", "redshift", undefined]) {
    it(`for ${provider ?? "an unknown provider"}`, () => {
      expect(refused("SELECT E'\\''; DELETE FROM t; --'", provider)).toBe(true);
      expect(refused("SELECT $a$'$a$; DELETE FROM t; --'", provider)).toBe(true);
      expect(refused("SELECT 1 /* /* */ ' */ ; DELETE FROM t; --'", provider)).toBe(true);
    });
  }

  it("still allows an escape string where the engine reads it as one", () => {
    expect(checkWarehouseReadOnlySql("SELECT E'it\\'s' AS a", "postgres")).toEqual({
      ok: true,
      sql: "SELECT E'it\\'s' AS a",
    });
    // Read under every engine's rules, the same text has an open string in it.
    const unknown = checkWarehouseReadOnlySql("SELECT E'it\\'s' AS a");
    expect(unknown.ok).toBe(false);
    expect(!unknown.ok && unknown.reason).toMatch(/when read as/);
  });
});

describe("the other engines' quoting", () => {
  it("MySQL: a backslash escapes in every string, and /*! … */ runs", () => {
    for (const provider of ["mysql", "mariadb", "planetscale"]) {
      expect(refused("SELECT 'a\\'; DELETE FROM t; -- '", provider), provider).toBe(true);
      expect(refused('SELECT "a\\"; DELETE FROM t; -- "', provider), provider).toBe(true);
      expect(refused("SELECT 1 /*! , (DELETE FROM t) */", provider), provider).toBe(true);
      expect(checkWarehouseReadOnlySql("SELECT 1 # a comment", provider).ok, provider).toBe(true);
    }
  });

  it("SQL Server: [names] and nested comments", () => {
    for (const provider of ["sqlserver", "azure_synapse"]) {
      expect(refused("SELECT 1 AS [x'] ; DELETE FROM t --']", provider), provider).toBe(true);
      expect(refused("SELECT 1 /* /* */ ' */ ; DELETE FROM t; --'", provider), provider).toBe(true);
      expect(checkWarehouseReadOnlySql("SELECT [delete] FROM t", provider).ok, provider).toBe(true);
    }
  });

  it("Snowflake: // starts a comment", () => {
    expect(refused("SELECT 1 // '\n; DELETE FROM t; --'", "snowflake")).toBe(true);
  });

  it("BigQuery: # starts a comment, and a triple-quoted string holds quotes", () => {
    expect(refused("SELECT 1 # '\n; DELETE FROM t; --'", "bigquery")).toBe(true);
    expect(checkWarehouseReadOnlySql("SELECT '''it's''' AS x", "bigquery").ok).toBe(true);
  });

  it("Oracle: q-quoted strings", () => {
    expect(checkWarehouseReadOnlySql("SELECT q'[it's; ok]' FROM dual", "oracle").ok).toBe(true);
    expect(refused("SELECT q'[x]'; DELETE FROM t; --]'", "oracle")).toBe(true);
  });

  it("a lone carriage return in a line comment is refused where its end is not known", () => {
    expect(refused("SELECT 1 -- a\r, (DELETE FROM t)", "mysql")).toBe(true);
    // Not for CRLF, the ordinary line break.
    expect(checkWarehouseReadOnlySql("SELECT 1 -- a\r\nFROM t", "mysql").ok).toBe(true);
  });
});

describe("INTO makes a table or a file, so it is refused", () => {
  it("SELECT … INTO (PostgreSQL, SQL Server) and INTO OUTFILE (MySQL)", () => {
    expect(refused("SELECT * INTO new_table FROM t", "postgres")).toBe(true);
    expect(refused("SELECT * INTO new_table FROM t", "sqlserver")).toBe(true);
    expect(refused("SELECT * FROM t INTO OUTFILE '/tmp/t.csv'", "mysql")).toBe(true);
    // A column called into is still a column.
    expect(checkWarehouseReadOnlySql('SELECT "into" FROM t', "postgres").ok).toBe(true);
  });
});

describe("the local engines are read as DuckDB", () => {
  for (const sql of [
    "SELECT E'\\''; DELETE FROM t; --'",
    "SELECT $a$'$a$; DELETE FROM t; --'",
    "SELECT 1 /* /* */ ' */ ; DELETE FROM t; --'",
    "SELECT 1 AS a$$; DELETE FROM t; SELECT 3 AS c$$",
    "SELECT 1 -- a\r; DELETE FROM t",
    "SELECT 'open",
  ]) {
    it(JSON.stringify(sql), () => {
      expect(checkLocalReadOnlySql(sql).ok).toBe(false);
    });
  }
});

describe("the wiring", () => {
  const drivers = readFileSync("src/utils/warehouse/drivers.server.ts", "utf8");

  it("the driver tells the guard which engine the query goes to", () => {
    expect(drivers).toContain("assertReadOnlySql(sql, config.provider)");
  });

  it("the postgres family sends a query with the extended protocol", async () => {
    const { oneStatementQuery } = await import("@/utils/warehouse/drivers.server");
    expect(oneStatementQuery("SELECT 1")).toEqual({ text: "SELECT 1", queryMode: "extended" });
    const pg = drivers.slice(drivers.indexOf("async function pgQuery("));
    const body = pg.slice(0, pg.indexOf("\n}\n"));
    // Both paths go through readOnlyQuery, which sends the statement this way
    // (warehouseReadOnlySession.test.ts holds the rest of it).
    expect(body.match(/readOnlyQuery\(client, sql\)/g)).toHaveLength(2);
    const ro = drivers.slice(drivers.indexOf("export async function readOnlyQuery("));
    expect(ro.slice(0, ro.indexOf("\n}\n"))).toContain("session.query(oneStatementQuery(sql))");
    expect(body, "a query sent as plain text again").not.toMatch(/\.query\(sql\)/);
  });

  it("a plan and a faster version are read with their engine's rules too", () => {
    // Query history asks a warehouse for a plan (explainWarehouseQuery) and
    // checks a rewrite before planning it (rewriteIsRead). Without the
    // provider both read under every engine's rules and refused queries that
    // ran, such as PostgreSQL's E'it\'s'.
    const plan = drivers.slice(drivers.indexOf("export async function explainWarehouseQuery("));
    expect(plan.slice(0, plan.indexOf("\n}\n"))).toContain(
      "assertReadOnlySql(sql, config.provider)",
    );
    const insights = readFileSync("src/utils/queryLog/insights.server.ts", "utf8");
    const read = insights.slice(insights.indexOf("export function rewriteIsRead("));
    expect(read.slice(0, read.indexOf("\n}\n"))).toContain(
      "checkWarehouseReadOnlySql(sql, engine)",
    );
  });
});
