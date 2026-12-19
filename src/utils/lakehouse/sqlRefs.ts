// Reading SQL text safely enough to make an access decision from it.
//
// WHY THIS EXISTS. The lakehouse authorizes what a statement reads by handing
// it to DuckDB's own parser (`json_serialize_sql`) and walking the AST. That is
// the right way to do it and it is what the SELECT path does. It cannot be the
// whole answer, because the parser refuses every other statement kind:
//
//   SELECT json_serialize_sql('CREATE TABLE a.b AS SELECT * FROM c.d')
//   -> "Only SELECT statements can be serialized to json!"
//
// Verified against the engine this app ships (DuckDB 1.5.5) for CTAS,
// INSERT…SELECT, MERGE…USING, UPDATE…FROM, DELETE…USING and CREATE VIEW: all
// six are refused by the serializer. So a write statement's read set has to be
// recovered from the text, and text analysis of SQL is exactly the kind of
// shortcut that rots into a security hole.
//
// The rule that keeps it honest is FAIL CLOSED. This module does not try to
// understand a statement. It finds every schema-qualified name in it, outside
// string literals and comments, and the caller must be able to justify ALL of
// them. Over-approximating costs a user a refusal they could argue with; under-
// approximating costs them a table they did not know they had exposed.

import { codeTokens, DUCKDB_RULES, lexSql, type SqlLexResult, type SqlToken } from "@/lib/sqlLexer";

/** A `schema.table` mention, as written. */
export type QualifiedRef = { schema: string; table: string };

/**
 * How a statement that only reads begins. The classifier runs these as a
 * select; everything else writes, or changes which tables exist.
 */
export const READ_STATEMENT_HEAD = /^(SELECT|WITH|FROM|DESCRIBE|SUMMARIZE|SHOW)\b/i;

/**
 * Whether a statement only reads (R683). The Lakehouse editor refreshes its
 * table list after any other one: a CREATE, ALTER or DROP typed there used to
 * leave the list naming tables as they were until Refresh was pressed.
 */
export function onlyReads(sql: string): boolean {
  return READ_STATEMENT_HEAD.test(stripComments(sql).trim());
}

// EVERY SCANNER BELOW READS THE TEXT WITH ONE LEXER, src/lib/sqlLexer.ts, with
// DuckDB's rules. Each of them used to walk the string on its own and knew only
// `'…'` with `''` as the escape. DuckDB also reads E'\'' (a backslash escapes
// the quote), $tag$…$tag$, nested block comments, `$` inside a name and a line
// comment that ends at a carriage return. With any of those, a scanner could
// take a `;` or a call like query_table(…) to be inside a string while the
// engine read it as code: the guard checked one statement and the engine ran
// two. Now there is one reading, and the engine is the reference for it.
function lex(sql: string): SqlLexResult {
  return lexSql(sql, DUCKDB_RULES);
}

/**
 * Why the statement cannot be read safely — a string, quoted name or comment
 * that never closes, a NUL character — or null. The classifier refuses a
 * statement with a problem: past it, no scanner here knows what is code.
 */
export function sqlTextProblem(sql: string): string | null {
  return lex(sql).problem;
}

/** Every character of `text` as a space, line breaks kept. */
function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

/**
 * The statement with comments blanked, string literals preserved.
 *
 * Replaces, rather than deletes, so every character index in the result still
 * lines up with the input — callers that report a position stay correct.
 *
 * THE OLD VERSION WAS NOT LITERAL-AWARE, and the stripped text is what runs:
 * `INSERT INTO s.t VALUES ('A--B')` had everything from `--` deleted and died
 * with a syntax error nobody could explain, and `SELECT '/*' AS a, '*(/)' AS b`
 * silently became one column. So this walks the string instead of running two
 * regexes over it.
 */
export function stripComments(sql: string): string {
  let out = "";
  for (const t of lex(sql).tokens) out += t.kind === "comment" ? blank(t.text) : t.text;
  return out;
}

/**
 * The statement with comments blanked AND string literals and quoted
 * identifiers blanked, for questions about its shape: is there a second
 * statement, does it call now(). In `SELECT 'north; south'` the ";" is data,
 * and a check that reads it as a separator refuses a valid query.
 */
export function blankLiterals(sql: string): string {
  let out = "";
  for (const t of lex(sql).tokens) {
    out +=
      t.kind === "comment" || t.kind === "string" || t.kind === "name" ? blank(t.text) : t.text;
  }
  return out;
}

/**
 * Every name the statement calls: the identifier, bare or double-quoted,
 * directly before a "(" outside comments and string literals, lower-cased.
 * A dotted call (`main.f(`) yields its last part. Over-inclusive on purpose
 * (`IN (`, a column list) — the caller compares against function names.
 */
export function calledNames(sql: string): string[] {
  const out = new Set<string>();
  let last: string | null = null;
  for (const t of codeTokens(lex(sql).tokens)) {
    if (t.kind === "word" || t.kind === "name") {
      last = t.value.toLowerCase();
      continue;
    }
    if (t.kind === "punct" && t.text === "(" && last) out.add(last);
    last = null;
  }
  return [...out];
}

// Functions whose answer changes between two runs of the same statement.
const VOLATILE_SQL =
  /\b(now|current_date|current_time|current_timestamp|localtime|localtimestamp|today|get_current_time|get_current_timestamp|transaction_timestamp|random|setseed|uuid|uuidv4|uuidv7|gen_random_uuid)\b/i;

/**
 * Does the statement call a function whose answer changes from run to run?
 * Such a result must not be served from a cache: `SELECT now()` answered with
 * the time of the first run for ten minutes is a wrong answer, not a fast one.
 */
export function callsVolatileFunction(sql: string): boolean {
  return VOLATILE_SQL.test(blankLiterals(sql));
}

const isNameToken = (t: SqlToken | undefined): t is SqlToken =>
  t !== undefined && (t.kind === "word" || t.kind === "name");
const isPunct = (t: SqlToken | undefined, ch: string): boolean =>
  t !== undefined && t.kind === "punct" && t.text === ch;

/**
 * The dotted name that starts at code token `k`: its parts, and the index of
 * its last token. A dot binds only when a name follows it, so `t.*` is the one
 * part `t`. Spaces and comments around a dot do not split the name: DuckDB
 * reads `a . b`, with or without a comment beside the dot, as `a.b`.
 */
function dottedAt(code: SqlToken[], k: number): { parts: SqlToken[]; last: number } {
  const parts = [code[k]!];
  let j = k;
  while (isPunct(code[j + 1], ".") && isNameToken(code[j + 2])) {
    parts.push(code[j + 2]!);
    j += 2;
  }
  return { parts, last: j };
}

/**
 * Every `schema.table` in the statement, outside literals and comments.
 *
 * Deliberately blunt. It does not know which side of a join a name is on, or
 * whether it is a target or a source — the caller treats all of them as things
 * the user must be allowed to touch. A name inside a string is skipped, which
 * is the one false positive worth removing: `VALUES ('analytics.orders')` is
 * data, not a reference.
 *
 * Three-part names (`catalog.schema.table`) yield their LAST two parts, so a
 * fully qualified lake reference still resolves to the schema being read.
 */
export function qualifiedRefs(sql: string): QualifiedRef[] {
  const code = codeTokens(lex(sql).tokens);
  const out: QualifiedRef[] = [];
  const seen = new Set<string>();
  for (let k = 0; k < code.length; k++) {
    if (!isNameToken(code[k]) || isPunct(code[k - 1], ".")) continue;
    const { parts, last } = dottedAt(code, k);
    k = last;
    if (parts.length < 2) continue;
    const table = parts[parts.length - 1]!.value;
    const schema = parts[parts.length - 2]!.value;
    // Separated by a character an identifier cannot contain, written as an
    // ESCAPE: a literal NUL byte in the source makes git call the file
    // binary and is invisible in every diff. A space would let `"a b".c`
    // and `a."b c"` collide into one key and drop a reference, which for a
    // security check means authorizing less than the statement touches.
    const key = `${schema.toLowerCase()}\u0000${table.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ schema, table });
    }
  }
  return out;
}

/** Words after which the next item is a table: `FROM t`, `JOIN t`, `INTO t`… */
const TABLE_WORDS = new Set([
  "FROM",
  "JOIN",
  "USING",
  "INTO",
  "UPDATE",
  "TABLE",
  "VIEW",
  "PIVOT",
  "UNPIVOT",
  "PIVOT_WIDER",
  "PIVOT_LONGER",
  "DESCRIBE",
  "SUMMARIZE",
  "SHOW",
  "REFERENCES",
]);
/** Words that may sit where a table goes without being one; the table, if any, follows. */
const PASS_THROUGH = new Set(["LATERAL", "ONLY", "IF", "NOT", "EXISTS"]);
/** Words that may follow a table word and are not a table (`USING SAMPLE`, `SHOW TABLES`). */
const NOT_A_TABLE = new Set([
  "SELECT",
  "WITH",
  "VALUES",
  "FROM",
  "TABLE",
  "SET",
  "SAMPLE",
  "KEY",
  "TABLES",
  "ALL",
  "NAME",
  "RECURSIVE",
  "PIVOT",
  "UNPIVOT",
  "DESCRIBE",
  "SUMMARIZE",
  "SHOW",
]);
/** Words that end a FROM list at their level: after them a comma is not another table. */
const END_OF_LIST = new Set([
  "SELECT",
  "WHERE",
  "GROUP",
  "HAVING",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "QUALIFY",
  "WINDOW",
  "UNION",
  "EXCEPT",
  "INTERSECT",
  "SET",
  "VALUES",
  "RETURNING",
  "WHEN",
  "THEN",
  "ELSE",
  "DO",
]);
/** A "(" after one of these words is not a function call. */
const NOT_A_FUNCTION = new Set([
  "IN",
  "EXISTS",
  "AS",
  "ANY",
  "ALL",
  "SOME",
  "LATERAL",
  "FROM",
  "JOIN",
  "USING",
  "ON",
  "AND",
  "OR",
  "NOT",
  "WHERE",
  "SELECT",
  "VALUES",
  "WITH",
  "UNION",
  "EXCEPT",
  "INTERSECT",
  "THEN",
  "ELSE",
  "WHEN",
  "CASE",
  "HAVING",
  "BY",
  "MATERIALIZED",
  "TABLE",
  "VIEW",
  "INTO",
  "RETURNING",
  "SET",
  "PIVOT",
  "UNPIVOT",
  "QUALIFY",
  "LIMIT",
  "OFFSET",
  "DISTINCT",
  "DESCRIBE",
  "SUMMARIZE",
  "SHOW",
]);
/** What a subquery starts with: a "(" that opens one is not a function's arguments. */
const QUERY_START = new Set(["SELECT", "WITH", "FROM", "VALUES", "TABLE", "PIVOT", "UNPIVOT"]);

type Frame = {
  /** In a FROM (or DELETE … USING) list here: a comma starts another table. */
  list: "tables" | "lenient" | null;
  /** The arguments of a function: `extract(year FROM ts)` reads no table. */
  args: boolean;
  /** Inside a WITH list here, where `name AS (` defines a CTE. */
  withList: boolean;
  recursive: boolean;
  /** CTE names defined at this level and visible from here down. */
  ctes: Set<string>;
  /** The last table word at this level: a USING after JOIN names columns. */
  lastTableWord: string | null;
};

type TablePositions = {
  /** Qualified names in a table position. */
  refs: QualifiedRef[];
  /** String literals in a table position: DuckDB reads those as FILES. */
  files: string[];
  /** Unqualified names in a table position that are no CTE in scope there. */
  bare: string[];
};

/**
 * Walk the statement once and report what sits where a table goes.
 *
 * A table reference in SQL follows one of a small set of words (FROM, JOIN,
 * USING, INTO, UPDATE, TABLE, VIEW, PIVOT, SUMMARIZE …), a comma inside a FROM
 * list, or the "(" of a parenthesised join. That is far more precise than
 * "any dotted name": a column qualifier never sits there.
 */
function tablePositions(sql: string): TablePositions {
  const code = codeTokens(lex(sql).tokens);
  const refs: QualifiedRef[] = [];
  const files: string[] = [];
  const bare: string[] = [];
  const seen = new Set<string>();

  // The ")" that closes each "(", so a CTE's name can be made visible when
  // its body ends.
  const closer = new Map<number, number>();
  const open: number[] = [];
  for (let k = 0; k < code.length; k++) {
    if (isPunct(code[k], "(")) open.push(k);
    else if (isPunct(code[k], ")") && open.length) closer.set(open.pop()!, k);
  }
  /** CTE names to add to a frame when the token at the key, their body's ")", is reached. */
  const afterBody = new Map<number, { frame: Frame; name: string }>();

  const frames: Frame[] = [
    {
      list: null,
      args: false,
      withList: false,
      recursive: false,
      ctes: new Set(),
      lastTableWord: null,
    },
  ];
  const top = () => frames[frames.length - 1]!;
  const inScope = (name: string) => frames.some((f) => f.ctes.has(name.toLowerCase()));
  const upper = (t: SqlToken | undefined) => (t?.kind === "word" ? t.text.toUpperCase() : "");

  /** `name [(cols)] [USING KEY (cols)] AS [NOT] [MATERIALIZED] (` at k: the body's "(". */
  const cteBody = (k: number): number | null => {
    let j = k + 1;
    if (isPunct(code[j], "(")) {
      const c = closer.get(j);
      if (c === undefined) return null;
      j = c + 1;
    }
    if (upper(code[j]) === "USING" && upper(code[j + 1]) === "KEY" && isPunct(code[j + 2], "(")) {
      const c = closer.get(j + 2);
      if (c === undefined) return null;
      j = c + 1;
    }
    if (upper(code[j]) !== "AS") return null;
    j++;
    if (upper(code[j]) === "NOT") j++;
    if (upper(code[j]) === "MATERIALIZED") j++;
    return isPunct(code[j], "(") ? j : null;
  };

  let item: "tables" | "lenient" | null = null;
  let lastBodyEnd = -1;
  const bodyOpens = new Set<number>();
  for (let k = 0; k < code.length; k++) {
    const t = code[k]!;
    const word = upper(t);
    const at: "tables" | "lenient" | null = item;
    item = null;

    // A WITH list: `WITH [RECURSIVE] name [(cols)] AS (…), name AS (…) …`.
    // Only that shape keeps it open; anything else at this level ends it, so
    // `WITH ORDINALITY` or a later `WINDOW w AS (…), x AS (…)` defines no CTE.
    const frame = top();
    if (frame.withList && !bodyOpens.has(k)) {
      const before = upper(code[k - 1]);
      if (word === "RECURSIVE" && before === "WITH") continue;
      if (isPunct(t, ",") && k - 1 === lastBodyEnd) continue;
      const opens = before === "WITH" || before === "RECURSIVE" || isPunct(code[k - 1], ",");
      const body = opens && isNameToken(t) ? cteBody(k) : null;
      if (body !== null) {
        const name = t.value.toLowerCase();
        // A CTE sees itself only when it is recursive (checked against
        // DuckDB: in `WITH v AS (SELECT * FROM v)` the inner v is the
        // catalog's v), and the CTEs before it, never the ones after.
        if (frame.recursive) frame.ctes.add(name);
        else {
          const end = closer.get(body);
          if (end !== undefined) afterBody.set(end, { frame, name });
        }
        // On to the body's "(": the column list and AS hold no table.
        bodyOpens.add(body);
        k = body - 1;
        continue;
      }
      frame.withList = false;
    }

    if (at) {
      if (t.kind === "string") {
        files.push(t.value);
        continue;
      }
      if (isNameToken(t) && !isPunct(code[k + 1], "(")) {
        if (t.kind === "word" && PASS_THROUGH.has(word)) {
          item = at;
          continue;
        }
        const { parts, last } = dottedAt(code, k);
        if (parts.length >= 2) {
          k = last;
          const p = parts.map((x) => x.value);
          // R126: `catalog.schema.table`. In the lakehouse's own catalog the
          // schema is the second part; any other catalog becomes a name no
          // schema can have (it holds a dot), so the access check refuses it.
          const [schema, table] =
            p.length >= 3
              ? p[0]!.toLowerCase() === "lake"
                ? [p[1]!, p[2]!]
                : [`${p[0]}.${p[1]}`, p[2]!]
              : [p[0]!, p[1]!];
          const key = `${schema.toLowerCase()}|${table.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            refs.push({ schema, table });
          }
          continue;
        }
        if (!(t.kind === "word" && NOT_A_TABLE.has(word))) {
          if (at === "tables" && !inScope(t.value)) bare.push(t.value);
          continue;
        }
      } else if (isPunct(t, "(")) {
        // A parenthesised join or a subquery: what opens it is a table too.
        frames.push({
          list: at,
          args: false,
          withList: false,
          recursive: false,
          ctes: new Set(),
          lastTableWord: null,
        });
        item = at;
        continue;
      }
    }

    if (isPunct(t, "(")) {
      const prev = code[k - 1];
      const args =
        isNameToken(prev) &&
        !(prev.kind === "word" && NOT_A_FUNCTION.has(upper(prev))) &&
        !QUERY_START.has(upper(code[k + 1]));
      frames.push({
        list: null,
        args,
        withList: false,
        recursive: false,
        ctes: new Set(),
        lastTableWord: null,
      });
      continue;
    }
    if (isPunct(t, ")")) {
      if (frames.length > 1) frames.pop();
      const done = afterBody.get(k);
      if (done) {
        done.frame.ctes.add(done.name);
        // The WITH list goes on when a comma follows the body.
        lastBodyEnd = k;
      }
      continue;
    }
    if (isPunct(t, ",")) {
      if (frame.list) item = frame.list;
      continue;
    }
    if (t.kind !== "word") continue;

    if (word === "WITH") {
      frame.withList = true;
      frame.recursive = upper(code[k + 1]) === "RECURSIVE";
      continue;
    }
    if (TABLE_WORDS.has(word)) {
      // `extract(year FROM ts)`, `trim(x FROM y)` and `a IS DISTINCT FROM b`
      // read no table.
      if (word === "FROM" && (frame.args || upper(code[k - 1]) === "DISTINCT")) continue;
      // `FROM t PIVOT (sum(v) FOR k IN (…))`: the "(" holds the pivot, not a table.
      if (word.includes("PIVOT") && isPunct(code[k + 1], "(")) continue;
      if (word === "FROM" || word === "USING") frame.list = "tables";
      // `JOIN … USING (id)` names columns, so its brackets hold no table.
      // DELETE … USING and MERGE … USING name a table, and a bracket there
      // opens a subquery or a bracketed join like in any FROM. They used to
      // be read the JOIN way: `MERGE INTO own.t USING (duckdb_views CROSS
      // JOIN own.u) s …` read the catalog view without the unqualified-name
      // check, and copied every view's definition into the caller's table.
      const joinColumns = word === "USING" && frame.lastTableWord === "JOIN";
      frame.lastTableWord = word;
      item = joinColumns && isPunct(code[k + 1], "(") ? "lenient" : "tables";
      continue;
    }
    if (END_OF_LIST.has(word)) frame.list = null;
  }
  return { refs, files, bare };
}

/**
 * The qualified names that sit in a TABLE POSITION.
 *
 * Position is far more precise than "any dotted name". Two earlier versions of
 * this function were not, and both were wrong in a way that mattered:
 *
 *   - Taking every dotted name refused legitimate SQL. `UPDATE analytics.t SET
 *     x = 1 WHERE t.id = 5` mentions `t.id`, and reading that as a schema
 *     answers "No access to schema t" for a statement the user owns outright.
 *   - Excluding names "bound" elsewhere in the statement fixed that and opened
 *     a bypass: a table named after a schema (`INSERT INTO mine.secret SELECT
 *     * FROM secret.data`) bound `secret` and then dropped the read of it.
 *
 * Position has neither problem. A column qualifier never follows FROM, and a
 * table name in a FROM clause is always a table.
 *
 * FOUND WITH THE E'' REPORT: the position check was a regex that knew only a
 * name right after the keyword, so `FROM mine.t, theirs.secret` (a comma join)
 * and `FROM (theirs.secret CROSS JOIN mine.t)` named only the first table, and
 * the other one was read without a check. A comma in a FROM list and the "("
 * of a parenthesised join are table positions too.
 */
export function tableRefs(sql: string): QualifiedRef[] {
  return tablePositions(sql).refs;
}

/**
 * Why a write statement may not read what it names, or null.
 *
 * DuckDB's parser checks a SELECT's reads (it refuses an unqualified name and
 * a file), but it will not serialize a write, and the text scan above only
 * collected `schema.table` names. Two more kinds of read went through a write
 * unchecked:
 *
 *   - a string where a table goes (`FROM 'file.parquet'`): DuckDB reads it as
 *     a FILE, with the engine's own access to storage;
 *   - an unqualified name that is no CTE (`FROM duckdb_views`): it resolves
 *     through the search path, where DuckDB's catalog views list every
 *     schema, table, column and view definition in the engine.
 *
 * A CTE counts only where DuckDB sees it: after its own body (unless the WITH
 * is RECURSIVE) and inside the level it was written at.
 */
export function tableReadRefusal(sql: string): string | null {
  const { files, bare } = tablePositions(sql);
  if (files.length) {
    return `Reading a file by name is not available here — query lakehouse tables, or use a lake view for raw files`;
  }
  if (bare.length) {
    return `Qualify "${bare[0]}" as schema.table — unqualified names are ambiguous`;
  }
  return null;
}

/**
 * The sub-SELECT of a write statement, when there is one that can be isolated.
 *
 * Only the forms where the select is unambiguously the tail of the statement:
 * `CREATE TABLE x AS <select>`, `CREATE VIEW x AS <select>` and
 * `INSERT INTO x [(cols)] <select>`. Returns null for everything else —
 * MERGE, UPDATE…FROM and DELETE…USING put their sources mid-statement, and
 * guessing where they end is how a parser-by-regex starts lying.
 *
 * A caller that gets null must fall back to `qualifiedRefs`, which is coarser
 * and refuses more.
 */
export function writeSubSelect(sql: string): string | null {
  const s = stripComments(sql).trim().replace(/;\s*$/, "");
  const m =
    /^(CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?[^\s(]+\s+AS\s+)/i.exec(
      s,
    );
  if (m) {
    const tail = s.slice(m[0].length).trim();
    return /^(SELECT|WITH|\()/i.test(tail) ? tail : null;
  }
  const ins = /^INSERT\s+INTO\s+[^\s(]+\s*(\([^)]*\))?\s*/i.exec(s);
  if (ins) {
    const tail = s.slice(ins[0].length).trim();
    return /^(SELECT|WITH|\()/i.test(tail) ? tail : null;
  }
  return null;
}
