// One SQL lexer, with the quoting and comment rules of each engine this app
// sends SQL to.
//
// WHY THIS EXISTS. Every guard that reads SQL text before an engine runs it
// (one statement only, no table functions, which schemas a write reads, the
// read-only check in front of a warehouse) first has to know which characters
// are code and which are inside a string or a comment. Each guard had its own
// small scanner for that, and every one of them knew only `'…'` with `''` as
// the escape. The engines know more:
//
//   E'\''            DuckDB and PostgreSQL: a backslash escapes the quote, so
//                    the string is one quote long, not still open
//   $tag$ … $tag$    a dollar-quoted string with a tag
//   /* /* */ … */    block comments nest
//   a$$b             `$` inside a name is part of the name, not a quote
//   -- … \r          a line comment ends at a carriage return too
//
// A guard that reads `SELECT E'\''; …` as one string that runs to the end sees
// one statement, while the engine sees the quote close and the `;` after it.
// The guard then checks one statement and the engine runs two. The fix is not
// one more special case in each scanner: it is one lexer, checked against the
// engine itself (tests/unit/sqlLexer.test.ts runs the same text through DuckDB
// and compares), used by every guard.
//
// FAIL CLOSED. Anything this lexer cannot read to the end (a string, a quoted
// name or a comment that never closes, a NUL character, a MySQL comment that
// runs as SQL) is reported as a `problem`, and the guards refuse the statement.
// An engine would refuse most of these too; the point is that a guard never
// has to guess where code starts again.
//
// Pure and dependency-free, so the browser and the server use the same rules.

export type SqlTokenKind = "word" | "name" | "string" | "number" | "comment" | "space" | "punct";

export type SqlToken = {
  kind: SqlTokenKind;
  /** Offsets into the input: `sql.slice(start, end)` is the token as written. */
  start: number;
  end: number;
  text: string;
  /** A quoted name without its quotes and with its escapes undone; else `text`. */
  value: string;
};

export type SqlLexResult = {
  tokens: SqlToken[];
  /**
   * Why the text cannot be read safely, or null. A guard that gets a problem
   * refuses the statement: past that point it no longer knows what is code.
   */
  problem: string | null;
};

/** How one engine quotes and comments. */
export type SqlLexRules = {
  /** For messages and tests. */
  name: string;
  /** A backslash escapes the next character inside `'…'` (and `"…"` strings). */
  backslashInStrings: boolean;
  /** `"…"` is a string (MySQL, BigQuery, Databricks), not a quoted name. */
  doubleQuoteIsString: boolean;
  /** `E'…'` strings, in which a backslash escapes (DuckDB, PostgreSQL). */
  escapeStrings: boolean;
  /** `$$…$$` only (Snowflake), or `$tag$…$tag$` too (DuckDB, PostgreSQL). */
  dollarQuotes: "none" | "untagged" | "tagged";
  /** Block comments nest: an inner opener needs its own closer. */
  nestedComments: boolean;
  /** `#` starts a comment to the end of the line. */
  hashComments: boolean;
  /** `//` starts a comment to the end of the line (Snowflake). */
  slashComments: boolean;
  /** `--` starts a comment only when a space or a control character follows (MySQL). */
  dashCommentNeedsSpace: boolean;
  /**
   * A line comment ends at a carriage return as well as a newline (checked on
   * DuckDB). Where that is not known, a lone carriage return inside a line
   * comment is a problem rather than a guess.
   */
  lineCommentEndsAtCR: boolean;
  /** `` `…` `` is a quoted name. */
  backtickNames: boolean;
  /** A backslash escapes inside quoted names too (BigQuery, ClickHouse). */
  backslashInNames: boolean;
  /** `[…]` is a quoted name (SQL Server). */
  bracketNames: boolean;
  /** `'''…'''` and `"""…"""` strings (BigQuery). */
  tripleQuotes: boolean;
  /** `q'[…]'` strings (Oracle). */
  qQuotes: boolean;
  // `/*! … */` and `/*M! … */` run as SQL (MySQL, MariaDB).
  executableComments: boolean;
};

const STANDARD: SqlLexRules = {
  name: "standard SQL",
  backslashInStrings: false,
  doubleQuoteIsString: false,
  escapeStrings: false,
  dollarQuotes: "none",
  nestedComments: false,
  hashComments: false,
  slashComments: false,
  dashCommentNeedsSpace: false,
  lineCommentEndsAtCR: false,
  backtickNames: false,
  backslashInNames: false,
  bracketNames: false,
  tripleQuotes: false,
  qQuotes: false,
  executableComments: false,
};

/** DuckDB, as the lakehouse and the local engines run it (checked against 1.5.5). */
export const DUCKDB_RULES: SqlLexRules = {
  ...STANDARD,
  name: "DuckDB",
  escapeStrings: true,
  dollarQuotes: "tagged",
  nestedComments: true,
  lineCommentEndsAtCR: true,
};

/** PostgreSQL and the engines that speak its dialect. */
export const POSTGRES_RULES: SqlLexRules = { ...DUCKDB_RULES, name: "PostgreSQL" };

/** Redshift may treat a backslash in a plain string as an escape (older PostgreSQL). */
const REDSHIFT_RULES: SqlLexRules = {
  ...POSTGRES_RULES,
  name: "Redshift",
  backslashInStrings: true,
  lineCommentEndsAtCR: false,
};

/** MySQL with its default sql_mode, and the family that speaks its protocol. */
export const MYSQL_RULES: SqlLexRules = {
  ...STANDARD,
  name: "MySQL",
  backslashInStrings: true,
  doubleQuoteIsString: true,
  hashComments: true,
  dashCommentNeedsSpace: true,
  backtickNames: true,
  executableComments: true,
};
/** The two sql_mode settings that change how MySQL reads quotes. */
const MYSQL_ANSI_QUOTES: SqlLexRules = {
  ...MYSQL_RULES,
  name: "MySQL (ANSI_QUOTES)",
  doubleQuoteIsString: false,
};
const MYSQL_NO_BACKSLASH: SqlLexRules = {
  ...MYSQL_RULES,
  name: "MySQL (NO_BACKSLASH_ESCAPES)",
  backslashInStrings: false,
};

/** SQL Server and Azure Synapse (T-SQL). */
export const TSQL_RULES: SqlLexRules = {
  ...STANDARD,
  name: "SQL Server",
  bracketNames: true,
  nestedComments: true,
};

const BIGQUERY_RULES: SqlLexRules = {
  ...STANDARD,
  name: "BigQuery",
  backslashInStrings: true,
  doubleQuoteIsString: true,
  hashComments: true,
  backtickNames: true,
  backslashInNames: true,
  tripleQuotes: true,
};

const SNOWFLAKE_RULES: SqlLexRules = {
  ...STANDARD,
  name: "Snowflake",
  backslashInStrings: true,
  dollarQuotes: "untagged",
  slashComments: true,
};

const DATABRICKS_RULES: SqlLexRules = {
  ...STANDARD,
  name: "Databricks",
  backslashInStrings: true,
  doubleQuoteIsString: true,
  backtickNames: true,
  nestedComments: true,
};

const CLICKHOUSE_RULES: SqlLexRules = {
  ...STANDARD,
  name: "ClickHouse",
  backslashInStrings: true,
  hashComments: true,
  backtickNames: true,
  backslashInNames: true,
  nestedComments: true,
};

const TRINO_RULES: SqlLexRules = { ...STANDARD, name: "Trino" };

const ORACLE_RULES: SqlLexRules = { ...STANDARD, name: "Oracle", qQuotes: true };

/** The same engine with flat block comments, where nesting is not certain. */
function flatComments(rules: SqlLexRules): SqlLexRules {
  return { ...rules, name: `${rules.name} (flat comments)`, nestedComments: false };
}

const MYSQL_FAMILY = [MYSQL_RULES, MYSQL_ANSI_QUOTES, MYSQL_NO_BACKSLASH];
const POSTGRES_FAMILY = [POSTGRES_RULES];

/**
 * The rules a statement for each warehouse provider must be read under. A
 * provider gets more than one set where its server can be configured to read
 * quotes differently (MySQL's sql_mode) or where a detail is not certain: the
 * statement must then pass the guard under EVERY set, so whichever one the
 * server uses, the guard has read it the same way.
 */
export const WAREHOUSE_LEX_RULES: Readonly<Record<string, readonly SqlLexRules[]>> = {
  postgres: POSTGRES_FAMILY,
  cockroachdb: POSTGRES_FAMILY,
  timescaledb: POSTGRES_FAMILY,
  alloydb: POSTGRES_FAMILY,
  greenplum: POSTGRES_FAMILY,
  yugabytedb: POSTGRES_FAMILY,
  redshift: [POSTGRES_RULES, REDSHIFT_RULES, flatComments(REDSHIFT_RULES)],
  mysql: MYSQL_FAMILY,
  mariadb: MYSQL_FAMILY,
  singlestore: MYSQL_FAMILY,
  starrocks: MYSQL_FAMILY,
  doris: MYSQL_FAMILY,
  planetscale: MYSQL_FAMILY,
  sqlserver: [TSQL_RULES],
  azure_synapse: [TSQL_RULES],
  snowflake: [
    SNOWFLAKE_RULES,
    { ...SNOWFLAKE_RULES, name: "Snowflake (nested comments)", nestedComments: true },
  ],
  databricks: [DATABRICKS_RULES, flatComments(DATABRICKS_RULES)],
  bigquery: [BIGQUERY_RULES],
  trino: [TRINO_RULES],
  athena: [TRINO_RULES],
  oracle: [ORACLE_RULES],
  clickhouse: [CLICKHOUSE_RULES, flatComments(CLICKHOUSE_RULES)],
  lakehouse: [DUCKDB_RULES],
};

/** Every set above, once: what a statement for an unknown engine is read under. */
export const ALL_LEX_RULES: readonly SqlLexRules[] = [
  ...new Map(
    [STANDARD, DUCKDB_RULES, ...Object.values(WAREHOUSE_LEX_RULES).flat()].map((r) => [r.name, r]),
  ).values(),
];

/** The sets a provider's statements are read under; every set when the provider is unknown. */
export function warehouseLexRules(provider: string | undefined): readonly SqlLexRules[] {
  return (provider && WAREHOUSE_LEX_RULES[provider]) || ALL_LEX_RULES;
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

/** A name starts with a letter, `_` or any non-ASCII character (DuckDB, PostgreSQL). */
function isNameStart(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_" || ch > "\u007f";
}

/** ...and continues with those, digits and `$`: `a$$b` is one name, not a quote. */
function isNameChar(ch: string | undefined): boolean {
  return isNameStart(ch) || isDigit(ch) || ch === "$";
}

/** `$tag$` at `i`, as DuckDB and PostgreSQL read a dollar quote's delimiter. */
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;

const Q_CLOSE: Record<string, string> = { "[": "]", "(": ")", "{": "}", "<": ">" };

/**
 * Split `sql` into tokens under `rules`. Total: every character of the input
 * is in exactly one token, so `tokens.map(t => t.text).join("") === sql`.
 */
export function lexSql(sql: string, rules: SqlLexRules): SqlLexResult {
  const tokens: SqlToken[] = [];
  let problem: string | null = null;
  const n = sql.length;
  let i = 0;
  const fail = (why: string) => {
    problem ??= why;
  };
  const push = (kind: SqlTokenKind, start: number, end: number, value?: string) => {
    const text = sql.slice(start, end);
    tokens.push({ kind, start, end, text, value: value ?? text });
  };

  /** The end of a quoted run opened at `at` by `q`; sets a problem when it never closes. */
  const quotedEnd = (at: number, q: string, backslash: boolean, what: string): number => {
    let j = at + 1;
    while (j < n) {
      const c = sql[j];
      if (backslash && c === "\\") {
        j += 2;
        continue;
      }
      if (c === q) {
        if (sql[j + 1] === q) {
          j += 2;
          continue;
        }
        return j + 1;
      }
      j++;
    }
    fail(`an unterminated ${what}`);
    return n;
  };

  /** A string opened at `at`: triple-quoted where the rules have them, else plain. */
  const stringEnd = (at: number, q: string, backslash: boolean): number => {
    if (rules.tripleQuotes && sql[at + 1] === q && sql[at + 2] === q) {
      let j = at + 3;
      while (j < n) {
        if (backslash && sql[j] === "\\") {
          j += 2;
          continue;
        }
        if (sql[j] === q && sql[j + 1] === q && sql[j + 2] === q) return j + 3;
        j++;
      }
      fail("an unterminated string");
      return n;
    }
    return quotedEnd(at, q, backslash, "string");
  };

  /** A quoted name opened at `at`, returned with its quotes removed and escapes undone. */
  const nameAt = (at: number, open: string, close: string, backslash: boolean) => {
    let j = at + 1;
    let value = "";
    while (j < n) {
      const c = sql[j]!;
      if (backslash && c === "\\" && j + 1 < n) {
        value += sql[j + 1];
        j += 2;
        continue;
      }
      if (c === close) {
        if (sql[j + 1] === close) {
          value += close;
          j += 2;
          continue;
        }
        return { end: j + 1, value };
      }
      value += c;
      j++;
    }
    fail(`an unterminated quoted name (${open}…)`);
    return { end: n, value };
  };

  /** The end of a line comment starting at `at`. */
  const lineEnd = (at: number): number => {
    let j = at;
    while (j < n) {
      const c = sql[j];
      if (c === "\n") return j;
      if (c === "\r") {
        if (rules.lineCommentEndsAtCR) return j;
        if (sql[j + 1] !== "\n") fail("a carriage return inside a line comment");
      }
      j++;
    }
    return n;
  };

  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    const start = i;

    if (ch === "\u0000") {
      fail("a NUL character");
      push("punct", i, i + 1);
      i++;
      continue;
    }
    if (isSpace(ch)) {
      while (i < n && isSpace(sql[i]!)) i++;
      push("space", start, i);
      continue;
    }

    // Line comments.
    const dash =
      ch === "-" &&
      next === "-" &&
      (!rules.dashCommentNeedsSpace || i + 2 >= n || sql.charCodeAt(i + 2) <= 32);
    if (
      dash ||
      (rules.hashComments && ch === "#") ||
      (rules.slashComments && ch === "/" && next === "/")
    ) {
      i = lineEnd(i);
      push("comment", start, i);
      continue;
    }

    // Block comments.
    if (ch === "/" && next === "*") {
      if (
        rules.executableComments &&
        (sql[i + 2] === "!" || (sql[i + 2] === "M" && sql[i + 3] === "!"))
      ) {
        fail("a comment that runs as SQL (/*! … */)");
      }
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
          continue;
        }
        if (rules.nestedComments && sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
          continue;
        }
        i++;
      }
      if (depth > 0) fail("an unterminated comment");
      push("comment", start, i);
      continue;
    }

    if (ch === "'") {
      i = stringEnd(i, "'", rules.backslashInStrings);
      push("string", start, i);
      continue;
    }
    if (ch === '"') {
      if (rules.doubleQuoteIsString) {
        i = stringEnd(i, '"', rules.backslashInStrings);
        push("string", start, i);
      } else {
        const name = nameAt(i, '"', '"', rules.backslashInNames);
        i = name.end;
        push("name", start, i, name.value);
      }
      continue;
    }
    if (ch === "`" && rules.backtickNames) {
      const name = nameAt(i, "`", "`", rules.backslashInNames);
      i = name.end;
      push("name", start, i, name.value);
      continue;
    }
    if (ch === "[" && rules.bracketNames) {
      const name = nameAt(i, "[", "]", false);
      i = name.end;
      push("name", start, i, name.value);
      continue;
    }

    // Dollar quotes. Only reached at the start of a token: a `$` inside a
    // name was consumed with the name.
    if (ch === "$" && rules.dollarQuotes !== "none") {
      let delim: string | null = null;
      if (rules.dollarQuotes === "tagged") {
        DOLLAR_TAG.lastIndex = i;
        delim = DOLLAR_TAG.exec(sql)?.[0] ?? null;
      } else if (next === "$") {
        delim = "$$";
      }
      if (delim) {
        const close = sql.indexOf(delim, i + delim.length);
        if (close === -1) {
          fail("an unterminated dollar-quoted string");
          i = n;
        } else {
          i = close + delim.length;
        }
        push("string", start, i);
        continue;
      }
    }

    // Numbers: 12, 1.5, .5, 1e10, 1_000. `1E'x'` is the number 1 and then
    // whatever E'x' is, as in the engine.
    if (isDigit(ch) || (ch === "." && isDigit(next))) {
      while (i < n && (isDigit(sql[i]) || (sql[i] === "_" && isDigit(sql[i + 1])))) i++;
      if (sql[i] === "." && sql[i + 1] !== ".") {
        i++;
        while (i < n && isDigit(sql[i])) i++;
      }
      if (
        (sql[i] === "e" || sql[i] === "E") &&
        (isDigit(sql[i + 1]) || ((sql[i + 1] === "+" || sql[i + 1] === "-") && isDigit(sql[i + 2])))
      ) {
        i += 2;
        while (i < n && isDigit(sql[i])) i++;
      }
      push("number", start, i);
      continue;
    }

    if (isNameStart(ch)) {
      while (i < n && isNameChar(sql[i])) i++;
      const word = sql.slice(start, i);
      if (sql[i] === "'") {
        // E'…': the prefix belongs to the string, and a backslash escapes.
        if (rules.escapeStrings && (word === "E" || word === "e")) {
          i = quotedEnd(i, "'", true, "string");
          push("string", start, i);
          continue;
        }
        // q'[…]' (Oracle): closed by the delimiter's partner and a quote.
        if (rules.qQuotes && /^n?q$/i.test(word) && i + 1 < n && !isSpace(sql[i + 1]!)) {
          const open = sql[i + 1]!;
          const closer = `${Q_CLOSE[open] ?? open}'`;
          const close = sql.indexOf(closer, i + 2);
          if (close === -1) {
            fail("an unterminated string");
            i = n;
          } else {
            i = close + 2;
          }
          push("string", start, i);
          continue;
        }
      }
      push("word", start, i);
      continue;
    }

    push("punct", i, i + 1);
    i++;
  }
  return { tokens, problem };
}

/** The tokens that are code: no spaces, no comments. */
export function codeTokens(tokens: readonly SqlToken[]): SqlToken[] {
  return tokens.filter((t) => t.kind !== "space" && t.kind !== "comment");
}

/**
 * How many statements the text holds under `rules`: one more than the `;`
 * outside strings, names and comments, not counting empty ones. Used by the
 * tests to compare this lexer with the engine's own statement splitter.
 */
export function statementCount(sql: string, rules: SqlLexRules): number {
  let count = 0;
  let open = false;
  for (const t of codeTokens(lexSql(sql, rules).tokens)) {
    if (t.kind === "punct" && t.text === ";") {
      if (open) count++;
      open = false;
    } else {
      open = true;
    }
  }
  return count + (open ? 1 : 0);
}
