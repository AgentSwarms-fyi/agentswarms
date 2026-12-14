// Procedures: several lakehouse statements saved under one name and run as
// one, all or nothing (SQL round 5).
//
//   CALL refresh_orders(DATE '2026-12-01')
//
// A procedure has typed parameters and a body of statements separated by
// ";", which use the parameters as $name. When it is called, each argument
// is evaluated (as a read, so it is checked like any read), cast to its
// parameter's type and written into the body as a quoted literal: an
// argument is a value, never SQL. The statements then run one after another
// on one connection, in one transaction, each through the same checks as a
// statement typed in the Query tab (procedures.server.ts). If any of them
// fails, none of them is applied.
//
// Shared by the editor and the server; touches no database.

import { SQL_FUNCTION_NAME_RE, isSqlFunctionType, type SqlFunctionParam } from "@/lib/sqlFunctions";

export const SQL_PROCEDURE_MAX_STATEMENTS = 50;
export const SQL_PROCEDURE_BODY_MAX = 20_000;

export type SqlProcedureDef = {
  name: string;
  params: SqlFunctionParam[];
  body: string;
};

/** The index just past a quoted run that starts at `i`, a doubled quote kept inside. */
function pastQuoted(text: string, i: number, quote: string): number {
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === quote && text[j + 1] === quote) {
      j += 2;
      continue;
    }
    if (text[j] === quote) return j + 1;
    j++;
  }
  return text.length;
}

/** The index past a comment that starts at `i`, or `i` when none does. */
function pastComment(text: string, i: number): number {
  if (text[i] === "-" && text[i + 1] === "-") {
    const nl = text.indexOf("\n", i);
    return nl === -1 ? text.length : nl + 1;
  }
  if (text[i] === "/" && text[i + 1] === "*") {
    const end = text.indexOf("*/", i + 2);
    return end === -1 ? text.length : end + 2;
  }
  return i;
}

/**
 * Walk `text` outside literals, quoted names and comments, calling `visit`
 * with each index there. Returns nothing; visit may record what it sees.
 */
function walkCode(text: string, visit: (i: number) => number | void): void {
  let i = 0;
  while (i < text.length) {
    const c = pastComment(text, i);
    if (c !== i) {
      i = c;
      continue;
    }
    const ch = text[i]!;
    if (ch === "'" || ch === '"') {
      i = pastQuoted(text, i, ch);
      continue;
    }
    if (ch === "$" && text[i + 1] === "$") {
      const end = text.indexOf("$$", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    const next = visit(i);
    i = typeof next === "number" ? next : i + 1;
  }
}

/** The body's statements, split at each ";" outside literals and comments, empty ones dropped. */
export function splitStatements(body: string): string[] {
  const cuts: number[] = [];
  walkCode(body, (i) => {
    if (body[i] === ";") cuts.push(i);
  });
  const out: string[] = [];
  let from = 0;
  for (const cut of [...cuts, body.length]) {
    const stmt = body.slice(from, cut).trim();
    // A statement that is only comments is no statement.
    if (stmt && stmt.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, "").trim()) out.push(stmt);
    from = cut + 1;
  }
  return out;
}

/** Every $name the statement uses, outside literals and comments, lower-cased. */
export function paramRefs(stmt: string): string[] {
  const out = new Set<string>();
  walkCode(stmt, (i) => {
    if (stmt[i] !== "$") return;
    const m = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(stmt.slice(i));
    if (!m) return;
    out.add(m[1]!.toLowerCase());
    return i + m[0].length;
  });
  return [...out];
}

/** The statement with each $name replaced by its literal. Only names in `values` are replaced. */
export function bindParams(stmt: string, values: Map<string, string>): string {
  let out = "";
  let from = 0;
  walkCode(stmt, (i) => {
    if (stmt[i] !== "$") return;
    const m = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(stmt.slice(i));
    if (!m) return;
    const lit = values.get(m[1]!.toLowerCase());
    if (lit === undefined) return i + m[0].length;
    out += stmt.slice(from, i) + lit;
    from = i + m[0].length;
    return from;
  });
  return out + stmt.slice(from);
}

/** A value as SQL: NULL, or its text in single quotes cast to the parameter's type. */
export function literalFor(value: string | null, type: string): string {
  if (value === null) return "NULL";
  return `CAST('${value.replace(/'/g, "''")}' AS ${type})`;
}

/** What each statement of a run did, in order: "1. DELETE 0 · 2. INSERT 4". */
export function procedureStepsInWords(steps: { verb: string; rows: number | null }[]): string {
  return steps
    .map((s, i) => `${i + 1}. ${s.verb}${s.rows === null ? "" : ` ${s.rows.toLocaleString()}`}`)
    .join(" · ");
}

/** `CALL name(a, b)`: the name and the argument texts, split at top-level commas. Null when it is not one. */
export function parseCall(sql: string): { name: string; args: string[] } | null {
  const m = /^\s*CALL\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/i.exec(sql);
  if (!m) return null;
  const open = m[0].length - 1;
  let depth = 0;
  let close = -1;
  const commas: number[] = [];
  walkCode(sql, (i) => {
    if (i < open || close !== -1) return;
    const ch = sql[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) close = i;
    } else if (ch === "," && depth === 1) commas.push(i);
  });
  if (close === -1) return null;
  // Nothing but a ";" and space may follow the call.
  if (
    sql
      .slice(close + 1)
      .replace(/;/g, "")
      .trim()
  )
    return null;
  const inner = sql.slice(open + 1, close);
  const args: string[] = [];
  let from = 0;
  for (const c of [...commas.map((x) => x - open - 1), inner.length]) {
    args.push(inner.slice(from, c).trim());
    from = c + 1;
  }
  return { name: m[1]!.toLowerCase(), args: args.length === 1 && !args[0] ? [] : args };
}

/** Why the procedure cannot be saved, in words, or null. Each statement is classified by the server too. */
export function sqlProcedureShapeProblem(def: SqlProcedureDef): string | null {
  if (!SQL_FUNCTION_NAME_RE.test(def.name)) {
    return "Name: lower-case letters, digits and underscores, starting with a letter, up to 63 characters.";
  }
  if (def.params.length > 16) return "A procedure takes at most 16 parameters.";
  const seen = new Set<string>();
  for (const [i, p] of def.params.entries()) {
    if (!SQL_FUNCTION_NAME_RE.test(p.name)) {
      return `Parameter ${i + 1}: lower-case letters, digits and underscores, starting with a letter.`;
    }
    if (seen.has(p.name)) return `Parameter ${i + 1}: "${p.name}" is used twice.`;
    seen.add(p.name);
    // A value is written into the body cast to its type, so it needs one.
    if (!isSqlFunctionType(p.type, false)) {
      return `Parameter ${i + 1}: choose a type from the list, or DECIMAL(precision,scale).`;
    }
  }
  if (!def.body.trim()) return "Statements: write the statements it runs, separated by ;.";
  if (def.body.length > SQL_PROCEDURE_BODY_MAX) {
    return `Statements: at most ${SQL_PROCEDURE_BODY_MAX.toLocaleString("en-US")} characters.`;
  }
  const statements = splitStatements(def.body);
  if (statements.length > SQL_PROCEDURE_MAX_STATEMENTS) {
    return `A procedure runs at most ${SQL_PROCEDURE_MAX_STATEMENTS} statements.`;
  }
  for (const [i, stmt] of statements.entries()) {
    if (/^CALL\b/i.test(stmt)) return `Statement ${i + 1}: a procedure cannot CALL another yet.`;
    const unknown = paramRefs(stmt).filter((n) => !seen.has(n));
    if (unknown.length) {
      return `Statement ${i + 1}: $${unknown[0]} is not one of the parameters (${def.params.map((p) => p.name).join(", ") || "none"}).`;
    }
  }
  return null;
}
