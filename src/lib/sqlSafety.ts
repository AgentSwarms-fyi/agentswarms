// One read-only guard for the LOCAL SQL engines.
//
// This existed twice with different holes: the browser workbench had a keyword
// denylist but permitted stacked statements, while the server refresh path
// rejected stacking but had no denylist. Neither had both, and a security
// check implemented twice is a security check that will drift.
//
// Pure so every caller — browser, server, and the differential test harness —
// can apply exactly the same rule. Its one import, the SQL lexer, is pure too.
//
// The WAREHOUSE guard now lives here too, as checkWarehouseReadOnlySql. It
// differs in ONE thing — it also permits SHOW / DESCRIBE / EXPLAIN, which are
// useful against a remote database and meaningless here — and shares
// everything that makes the check a security control.
//
// This file used to say "keep them in sync in spirit". They were not. The
// warehouse copy had the leading-verb check and the stacked-statement check
// but no denylist, so `WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d`
// passed it: begins with WITH, no semicolon, deletes rows on every
// Postgres-family provider and on SQL Server. "In sync in spirit" is not a
// mechanism, which is the lesson the first paragraph of this comment had
// already learned once.

import {
  DUCKDB_RULES,
  lexSql,
  TSQL_RULES,
  warehouseLexRules,
  type SqlLexRules,
} from "@/lib/sqlLexer";

/**
 * Statements that must never reach a local engine, whatever the leading verb.
 *
 * INTO was missing. `SELECT * INTO new_table FROM t` begins with SELECT and
 * creates a table on PostgreSQL and SQL Server, and MySQL's `SELECT … INTO
 * OUTFILE` writes a file on the database server. No read-only query needs it.
 */
const MUTATION_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|TRUNCATE|REPLACE|GRANT|REVOKE|MERGE|CALL|EXEC|EXECUTE|INTO)\b/i;

/**
 * SQL Server statements that can follow a SELECT in the same text.
 *
 * SQL Server needs no `;` between statements, and the driver sends the text as
 * one batch (tedious's execSql), so `SELECT 1 SHUTDOWN WITH NOWAIT` is two
 * statements there. The `;` check cannot see that, and MUTATION_RE names only
 * the statements every dialect shares. These passed the warehouse guard:
 *
 *   SELECT 1 BACKUP DATABASE sales TO DISK = '\\host\share\sales.bak'
 *   SELECT 1 KILL 57                    SELECT 1 DISABLE TRIGGER ALL ON t
 *   SELECT 1 DBCC CHECKIDENT ('t', RESEED, 1)
 *   SELECT 1 DECLARE @p varbinary(16) … WRITETEXT t.notes @p 'changed'
 *
 * Each word below but RECEIVE is RESERVED in T-SQL, so no query can use it
 * as a bare name: refusing it costs a read nothing (a column called that is
 * written in brackets, which blanks it). RECEIVE takes messages off a Service
 * Broker queue for good, so it is refused as a word too. USE is allowed in
 * the `USE HINT` and `USE PLAN` query hints. The other statements whose first
 * word is not reserved are matched as phrases, so a column called `disable`
 * or `send` still reads.
 */
const TSQL_STATEMENT_RE = new RegExp(
  [
    String.raw`\b(BACKUP|RESTORE|SHUTDOWN|KILL|DBCC|DECLARE|BEGIN|COMMIT|ROLLBACK|SAVE|WAITFOR|WRITETEXT|UPDATETEXT|DENY|RECONFIGURE|SETUSER|REVERT|OPEN|CLOSE|DEALLOCATE|CHECKPOINT|BULK|SET|IF|WHILE|GOTO|RAISERROR|RECEIVE)\b`,
    String.raw`\b(USE)\b(?!\s+(?:HINT|PLAN)\b)`,
    String.raw`\b((?:ENABLE|DISABLE)\s+TRIGGER|(?:SEND\s+ON|MOVE|GET|END)\s+CONVERSATION)\b`,
  ].join("|"),
  "i",
);

/** The first SQL Server statement word in `structure`, or null. */
function tsqlStatement(structure: string): string | null {
  const m = TSQL_STATEMENT_RE.exec(structure);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? m[0]).replace(/\s+/g, " ").toUpperCase();
}

/**
 * The first denylisted word that is structure, or null.
 *
 * ONE WORD HAS AN EVERYDAY READ-ONLY USE. `REPLACE` immediately followed by
 * `(` is the string function (`replace(name, 'a', 'b')`, in every dialect
 * this guards) or DuckDB's star modifier (`SELECT * REPLACE (upper(n) AS n)`),
 * and no dialect starts a statement that way: MySQL's `REPLACE [INTO] tbl`
 * names its table first. Refusing it turned away one of the commonest string
 * functions there is (FOUND 2026-12-13, SQL feature gap analysis). `REPLACE
 * INTO`, `INSERT OR REPLACE` and `CREATE OR REPLACE` are still refused (the
 * last two by INSERT and CREATE as well).
 *
 * Every other word stays refused wherever it appears, because each one can
 * start a statement inside a CTE on some target (PostgreSQL 17 accepts MERGE
 * there). A column that happens to share a name is written in double quotes,
 * and the refusal says so.
 */
function structuralMutation(structure: string): string | null {
  const re = new RegExp(MUTATION_RE.source, "gi");
  for (let m = re.exec(structure); m; m = re.exec(structure)) {
    const word = m[1].toUpperCase();
    if (word === "REPLACE" && /^\s*\(/.test(structure.slice(m.index + m[0].length))) continue;
    return word;
  }
  return null;
}

/**
 * Remove comments and blank the insides of string literals and quoted
 * identifiers, in ONE left-to-right pass.
 *
 * The single pass is the security property. This used to run the comment
 * regexes first and the literal regexes second, so a comment marker written
 * INSIDE a string literal was treated as a comment: `SELECT '--' ; DROP TABLE t`
 * lost everything from `--` to the end of the line, the `;` and the second
 * statement with it, and the check below saw one statement while the database
 * ran two (VA-2026-10-25-02, docs/security/assessments/2026-10-25.md). Here a
 * quote opens a literal and a `--` or `/*` inside it is text; a `--` outside a
 * literal opens a comment and a quote inside it is text — the same approach as
 * the lakehouse's stripComments.
 *
 * Literals are blanked so the denylist inspects only SQL structure — without
 * this, `SELECT note FROM t WHERE note = 'please update me'` is rejected for
 * containing the word UPDATE, which is both wrong and the kind of false
 * positive that leads someone to weaken the check.
 *
 * Quoted IDENTIFIERS are blanked for the same reason: `SELECT "update" FROM t`
 * and ``SELECT `delete` FROM t`` are ordinary read-only queries against columns
 * that happen to be named after keywords, and both were refused.
 *
 * WHICH CHARACTERS ARE CODE DEPENDS ON THE ENGINE, and this pass used to apply
 * one set of rules to all of them. `SELECT E'\''; DROP TABLE t; --'` is one
 * string to that rule and two statements to PostgreSQL, which reads a
 * backslash in an E'' string as an escape. MySQL does the same in every
 * string, SQL Server nests block comments and quotes names in [brackets],
 * Snowflake has `//` comments. So the pass now reads the text with the rules
 * of the engine it is going to (src/lib/sqlLexer.ts), and a text that cannot
 * be read to the end under them is refused.
 */
function structureOnly(
  sql: string,
  rules: SqlLexRules,
): { structure: string; problem: string | null } {
  const { tokens, problem } = lexSql(sql, rules);
  let structure = "";
  for (const t of tokens) {
    if (t.kind === "comment") structure += " ";
    else if (t.kind === "string") structure += "''";
    else if (t.kind === "name") structure += '""';
    else structure += t.text;
  }
  return { structure, problem };
}

export type SqlSafetyVerdict = { ok: true; sql: string } | { ok: false; reason: string };

/**
 * The shared scan: strip comments/literals/quoted identifiers, reject stacked
 * statements, require an allowed leading verb, then apply the mutation
 * denylist.
 *
 * The two guards differ ONLY in which leading verbs they permit. Everything
 * that makes the check a security control is here, once.
 *
 * THE DENYLIST IS THE PART THAT WAS MISSING FROM THE WAREHOUSE GUARD, and its
 * absence was not theoretical. A leading-verb check alone accepts
 *
 *     WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d
 *
 * which begins with WITH, contains no semicolon, and deletes rows. PostgreSQL
 * and every wire-compatible fork this project supports (CockroachDB,
 * TimescaleDB, AlloyDB, Greenplum, YugabyteDB) run data-modifying CTEs, and
 * T-SQL accepts `WITH cte AS (SELECT …) DELETE FROM cte` for SQL Server and
 * Azure SQL. That is write access to a customer's production warehouse through
 * a control that claims to be read-only.
 */
function checkReadOnly(
  sql: string,
  verbs: RegExp,
  verbLabel: string,
  ruleSets: readonly SqlLexRules[],
): SqlSafetyVerdict {
  const trimmedOriginal = sql.trim().replace(/;+\s*$/, "");
  // Every rule set the target may read the text with: a statement passes only
  // if it passes under each of them, so the check never reads it differently
  // from the engine that runs it.
  for (const rules of ruleSets) {
    const { structure: raw, problem } = structureOnly(trimmedOriginal, rules);
    const structure = raw.trim();
    const as = ruleSets.length > 1 ? ` when read as ${rules.name}` : "";

    if (problem) {
      return { ok: false, reason: `This SQL has ${problem}${as}, so it was not run` };
    }

    if (!structure) return { ok: false, reason: "Empty SQL statement" };

    // Stacked statements: one `;` left after trailing ones were trimmed means a
    // second statement is hiding behind the first.
    if (structure.includes(";")) {
      return { ok: false, reason: "Only a single SQL statement is allowed per query" };
    }

    if (!verbs.test(structure)) {
      return { ok: false, reason: `Only read-only queries (${verbLabel}) are allowed` };
    }

    const mutation = structuralMutation(structure);
    if (mutation) {
      return {
        ok: false,
        reason: `Only read-only queries are allowed — found "${mutation}". A column with that name goes in double quotes: "${mutation.toLowerCase()}".`,
      };
    }

    // Read as SQL Server (its own connections, or a provider not named),
    // where a statement needs no `;` to follow another.
    if (rules === TSQL_RULES) {
      const statement = tsqlStatement(structure);
      if (statement) {
        const hint = statement.includes(" ")
          ? ""
          : ` A column with that name goes in brackets: [${statement.toLowerCase()}].`;
        return {
          ok: false,
          reason: `Only read-only queries are allowed — found "${statement}"${as}. SQL Server runs a second statement written after a query, with or without a semicolon.${hint}`,
        };
      }
    }
  }

  return { ok: true, sql: trimmedOriginal };
}

/**
 * Check a statement destined for a local engine.
 *
 * Returns the statement with trailing semicolons trimmed, ready to execute.
 * Rejects anything that is not a single SELECT/WITH, or a FROM-first query:
 * the local engines are DuckDB, where `FROM t SELECT a` and `FROM t` are
 * SELECTs to the parser (the lakehouse editor already accepted them).
 */
export function checkLocalReadOnlySql(sql: string): SqlSafetyVerdict {
  return checkReadOnly(sql, /^(select|with|from)\b/i, "SELECT / WITH / FROM", [DUCKDB_RULES]);
}

/**
 * Check a statement destined for a REMOTE warehouse.
 *
 * Identical to the local check except that SHOW / DESCRIBE / EXPLAIN are also
 * permitted: they are useful and harmless against a remote database and
 * meaningless against a local one. That difference is the entire reason the
 * two guards exist separately — everything else is shared, so the denylist
 * cannot go missing from one of them again.
 *
 * `provider` picks the quoting rules the text is read with (sqlLexer.ts's
 * WAREHOUSE_LEX_RULES). Without one, the text must pass under the rules of
 * every engine this app talks to.
 */
export function checkWarehouseReadOnlySql(sql: string, provider?: string): SqlSafetyVerdict {
  return checkReadOnly(
    sql,
    /^(select|with|show|describe|desc|explain)\b/i,
    "SELECT / WITH / SHOW / DESCRIBE / EXPLAIN",
    warehouseLexRules(provider),
  );
}

/** Boolean form, for callers that just need to gate a UI action. */
export function isLocalReadOnlySql(sql: string): boolean {
  return checkLocalReadOnlySql(sql).ok;
}

/** Throwing form, for server paths that should fail loudly. */
export function assertLocalReadOnlySql(sql: string): string {
  const verdict = checkLocalReadOnlySql(sql);
  if (!verdict.ok) throw new Error(verdict.reason);
  return verdict.sql;
}
