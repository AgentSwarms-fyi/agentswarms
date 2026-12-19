// One SQL lexer for every guard, checked against the engine it stands in for.
//
// THE BUG. Every guard that read SQL text before an engine ran it knew only
// `'…'` with `''` as the escape. DuckDB and PostgreSQL also read E'\'' (a
// backslash escapes the quote), $tag$…$tag$, nested block comments, `$` inside
// a name and a line comment ending at a carriage return. With any of those, a
// guard took a `;` to be inside a string while the engine read it as code: one
// statement was checked and two ran. These tests hold the lexer to the engine.
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ALL_LEX_RULES,
  DUCKDB_RULES,
  MYSQL_RULES,
  POSTGRES_RULES,
  TSQL_RULES,
  WAREHOUSE_LEX_RULES,
  lexSql,
  statementCount,
  warehouseLexRules,
} from "@/lib/sqlLexer";

let db: DuckDBInstance;
let c: DuckDBConnection;
beforeAll(async () => {
  db = await DuckDBInstance.create(":memory:");
  c = await db.connect();
});
afterAll(() => {
  c?.closeSync();
});

/** How many statements DuckDB itself finds, or null when it cannot parse the text. */
async function engineCount(sql: string): Promise<number | null> {
  try {
    return (await c.extractStatements(sql)).count;
  } catch {
    return null;
  }
}

describe("DuckDB rules match DuckDB", () => {
  // Each line is a form the old scanners read wrongly: they saw ONE statement.
  const cases: [string, number][] = [
    ["SELECT E'\\''; SELECT 2; --'", 2],
    ["SELECT e'\\''; SELECT 2; --'", 2],
    ["SELECT E'a\\\\'; SELECT 2", 2],
    ["SELECT $a$'$a$; SELECT 2; --'", 2],
    ["SELECT $a$ x $b$ ; $b$ $a$", 1],
    ["SELECT 1 /* /* */ ' */ ; SELECT 2; --'", 2],
    ["SELECT 1 AS a$$; SELECT 2 AS b; SELECT 3 AS c$$", 3],
    ["SELECT 1 AS é$$; SELECT 2", 2],
    ["SELECT 1 -- a\r; SELECT 2", 2],
    // And forms that are one statement, where a naive reader sees two.
    ["SELECT 'a;b'", 1],
    ["SELECT 'it''s; fine'", 1],
    ['SELECT "a;b" FROM (SELECT 1 AS "a;b")', 1],
    ["SELECT $$a;b$$", 1],
    ["SELECT 1 -- a\u000b; SELECT 2", 1],
    // In a plain string a backslash is only a backslash.
    ["SELECT '\\'; SELECT 2", 2],
  ];
  for (const [sql, expected] of cases) {
    it(`counts ${JSON.stringify(sql)}`, async () => {
      expect(await engineCount(sql), "the engine itself").toBe(expected);
      expect(lexSql(sql, DUCKDB_RULES).problem).toBeNull();
      expect(statementCount(sql, DUCKDB_RULES)).toBe(expected);
    });
  }

  it("agrees with the engine on thousands of generated texts", async () => {
    // Fragments chosen to collide: quotes, prefixes, dollar tags, comment
    // markers, `$` and non-ASCII letters, line breaks of every kind.
    // prettier-ignore
    const frags = [
      "SELECT 1", "SELECT 2", ";", " ", "\n", "\r", "'a'", "E'\\''", "e'\\\\'", "'\\'", "$$x$$",
      "$a$", "$a$;$a$", "/*", "*/", "/* x */", "-- c", "a$$b", "é$$", '"q;"', "'", '"', "$", "E",
      "1", ",", "x", "AS c", "''", "$1", "\\", "--", "/", "*", "é", "$b$", "N'x'", "X'1F'", "\t",
      "\f", "\v", ".5", "1e5", "_", "#", "[", "]", "`",
    ];
    let seed = 20261218;
    const next = (k: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % k;
    };
    let compared = 0;
    for (let n = 0; n < 6000; n++) {
      let sql = "SELECT 1";
      const parts = 1 + next(12);
      for (let j = 0; j < parts; j++) sql += frags[next(frags.length)];
      const engine = await engineCount(sql);
      if (engine === null) continue;
      // Text the engine parses is text this lexer reads to the end...
      expect(lexSql(sql, DUCKDB_RULES).problem, JSON.stringify(sql)).toBeNull();
      // ...and splits where the engine does.
      expect(statementCount(sql, DUCKDB_RULES), JSON.stringify(sql)).toBe(engine);
      compared++;
    }
    // The generator must actually reach the engine, or this proves nothing.
    expect(compared).toBeGreaterThan(500);
  });
});

describe("a text that cannot be read to the end is a problem", () => {
  for (const sql of [
    "SELECT 'open",
    "SELECT E'\\'",
    'SELECT "open',
    "SELECT $a$ never closed",
    "SELECT /* /* */ still open",
    "SELECT 1\u0000",
  ]) {
    it(JSON.stringify(sql), () => {
      expect(lexSql(sql, DUCKDB_RULES).problem).not.toBeNull();
    });
  }

  it("loses no character", () => {
    const sql = "SELECT E'\\'' AS a, $t$x$t$ /* /* */ */ -- c\r\n FROM \"t\";";
    expect(
      lexSql(sql, DUCKDB_RULES)
        .tokens.map((t) => t.text)
        .join(""),
    ).toBe(sql);
  });
});

describe("other engines' rules", () => {
  it("MySQL: a backslash escapes in every string; # and '-- ' start comments", () => {
    expect(statementCount("SELECT 'a\\'; SELECT 2; -- '", MYSQL_RULES)).toBe(1);
    expect(statementCount('SELECT "a\\"; SELECT 2; -- "', MYSQL_RULES)).toBe(1);
    expect(statementCount("SELECT 1 # ; SELECT 2", MYSQL_RULES)).toBe(1);
    // `--` without a space is two minus signs in MySQL, not a comment.
    expect(statementCount("SELECT 1--1; SELECT 2", MYSQL_RULES)).toBe(2);
    expect(lexSql("SELECT 1 /*! ; DROP TABLE t */", MYSQL_RULES).problem).toMatch(/runs as SQL/);
    expect(lexSql("SELECT 1 /*M! ; DROP TABLE t */", MYSQL_RULES).problem).toMatch(/runs as SQL/);
  });

  it("SQL Server: [names] and nested comments", () => {
    expect(statementCount("SELECT 1 AS [x'] ; SELECT 2 --']", TSQL_RULES)).toBe(2);
    expect(statementCount("SELECT 1 /* /* */ ' */ ; SELECT 2; --'", TSQL_RULES)).toBe(2);
  });

  it("PostgreSQL reads like DuckDB", () => {
    expect(statementCount("SELECT E'\\''; SELECT 2; --'", POSTGRES_RULES)).toBe(2);
  });

  it("an unknown provider is read under every engine's rules", () => {
    expect(warehouseLexRules(undefined)).toBe(ALL_LEX_RULES);
    expect(warehouseLexRules("no-such-engine")).toBe(ALL_LEX_RULES);
    expect(warehouseLexRules("postgres")).toEqual([POSTGRES_RULES]);
    const names = ALL_LEX_RULES.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("covers every warehouse provider the app connects to", async () => {
    const { PROVIDER_FAMILY } = await import("@/utils/warehouse/types");
    for (const provider of Object.keys(PROVIDER_FAMILY)) {
      expect(WAREHOUSE_LEX_RULES[provider], provider).toBeDefined();
    }
  });
});
