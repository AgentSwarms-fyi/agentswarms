// Your own SQL functions, on the engine (SQL round 5). What a function is,
// and why its body may read nothing, is in src/lib/sqlFunctions.ts. Here:
// checking a body on the engine's own parser, and making the functions a
// statement calls callable on that statement's connection.
//
// A statement's connection is its own and is closed when it ends
// (runLakehouseStatement), and temporary macros live on the connection, so
// one user's functions never reach another user's statement.
import { createHash } from "node:crypto";

import type { DuckDBConnection } from "@duckdb/node-api";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  checkFunctionBody,
  functionsNeeded,
  registerSql,
  sqlFunctionShapeProblem,
  type SqlFunctionDef,
  type SqlFunctionParam,
} from "@/lib/sqlFunctions";
import { calledNames } from "@/utils/lakehouse/sqlRefs";

export const SQL_FUNCTIONS_MIGRATION = "20261227000000";

let builtins: Set<string> | null = null;

/** The engine's own function names (and macros), read once per process. */
export async function builtinFunctionNames(c: DuckDBConnection): Promise<Set<string>> {
  if (builtins) return builtins;
  const rows = await (
    await c.run(
      "SELECT DISTINCT lower(function_name) FROM duckdb_functions() WHERE database_name = 'system'",
    )
  ).getRows();
  builtins = new Set(rows.map((r) => String(r[0])));
  return builtins;
}

let sqlWords: Set<string> | null = null;

/**
 * The words the engine's grammar keeps for itself, which can never name a
 * function: the reserved ones (IN, AS, USING, CAST …) and those allowed only
 * as column names (VALUES, EXISTS, ROW …). Read once per process.
 */
export async function sqlWordNames(c: DuckDBConnection): Promise<Set<string>> {
  if (sqlWords) return sqlWords;
  const rows = await (
    await c.run(
      "SELECT lower(keyword_name) FROM duckdb_keywords() WHERE keyword_category IN ('reserved', 'column_name')",
    )
  ).getRows();
  sqlWords = new Set(rows.map((r) => String(r[0])));
  return sqlWords;
}

let neverYours: Set<string> | null = null;

/**
 * Names a statement may "call" that are never one of the owner's functions:
 * the engine's own, and its grammar's words. calledNames reports `IN (`,
 * `AS (` and `USING (` too, so without these every CTE or IN list cost a
 * look-up in the app's database before the statement ran.
 */
export async function namesNeverYours(c: DuckDBConnection): Promise<Set<string>> {
  if (neverYours) return neverYours;
  const own = await builtinFunctionNames(c);
  const words = await sqlWordNames(c);
  neverYours = new Set([...own, ...words]);
  return neverYours;
}

type FunctionRow = {
  name: string;
  params: unknown;
  body: string;
  returns: string | null;
};

function toDef(r: FunctionRow): SqlFunctionDef {
  const params = Array.isArray(r.params) ? (r.params as SqlFunctionParam[]) : [];
  return { name: r.name, params, body: r.body, returns: r.returns ?? null };
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? `Your SQL functions are not in the database yet: apply migration ${SQL_FUNCTIONS_MIGRATION}.`
    : message;
}

/** Every function the owner has saved, by name. */
export async function ownerFunctions(userId: string): Promise<Map<string, SqlFunctionDef>> {
  const { data, error } = await supabaseAdmin
    .from("lakehouse_functions")
    .select("name, params, body, returns")
    .eq("user_id", userId);
  if (error) throw new Error(missingMigration(error.message));
  return new Map(((data ?? []) as FunctionRow[]).map((r) => [r.name, toDef(r)]));
}

/**
 * Why `def` cannot be saved, or null: its shape, a name the engine already
 * uses (a temporary macro would hide the built-in in the owner's statements),
 * and its body, parsed by the engine and walked for anything it would read.
 */
export async function functionProblem(
  c: DuckDBConnection,
  def: SqlFunctionDef,
  others: Map<string, SqlFunctionDef>,
): Promise<string | null> {
  const shape = sqlFunctionShapeProblem(def);
  if (shape) return shape;
  const names = await builtinFunctionNames(c);
  if (names.has(def.name)) {
    return `Name: ${def.name}() is a built-in function; choose another name.`;
  }
  if ((await sqlWordNames(c)).has(def.name)) {
    return `Name: ${def.name} is a word SQL keeps for itself, so it cannot be called as a function; choose another name.`;
  }
  const literal = `SELECT (${def.body.trim()})`.replace(/'/g, "''");
  const parsed = JSON.parse(
    String(
      (await (await c.run(`SELECT json_serialize_sql('${literal}')::VARCHAR`)).getRows())[0]![0],
    ),
  ) as unknown;
  const mine = new Set([...others.keys()].filter((n) => n !== def.name));
  const bodyWhy = checkFunctionBody(parsed, def, (n) => names.has(n), mine);
  if (bodyWhy) return bodyWhy;
  // A body that calls another of yours: the two must not call each other back.
  try {
    const all = new Map(others);
    all.set(def.name, def);
    functionsNeeded([def.name], all, calledNames);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}

export type FunctionsForStatement = {
  /** The functions registered, dependencies first. */
  used: SqlFunctionDef[];
  /** Changes when any definition used changes: part of the result-cache key. */
  tag: string;
};

/**
 * Make the owner's functions that `sql` calls callable on `c`. Reads the
 * database only when the statement calls a name the engine does not know,
 * so a statement that uses no function of yours costs nothing extra.
 */
export async function registerFunctionsFor(
  c: DuckDBConnection,
  userId: string,
  sql: string,
): Promise<FunctionsForStatement> {
  const names = await builtinFunctionNames(c);
  const never = await namesNeverYours(c);
  const unknown = calledNames(sql).filter((n) => !never.has(n));
  if (!unknown.length) return { used: [], tag: "" };
  let all: Map<string, SqlFunctionDef>;
  try {
    all = await ownerFunctions(userId);
  } catch (e) {
    // No table yet (migration not applied): the statement runs as before,
    // and an unknown name is the engine's own "does not exist".
    if ((e as Error).message.includes(SQL_FUNCTIONS_MIGRATION)) return { used: [], tag: "" };
    throw e;
  }
  const used = functionsNeeded(unknown, all, calledNames);
  for (const def of used) {
    // Saved before an engine upgrade added a built-in of the same name.
    if (names.has(def.name)) {
      throw new Error(
        `Your function ${def.name}() now has the name of a built-in function. Rename it under Lakehouse → Functions.`,
      );
    }
    for (const stmt of registerSql(def)) {
      // One statement each, or nothing: a body that closed the macro early
      // could not add a second statement to the connection.
      const extracted = await c.extractStatements(stmt);
      if (extracted.count !== 1) {
        throw new Error(
          `Your function ${def.name}() could not be read; open it under Lakehouse → Functions and save it again.`,
        );
      }
      await c.run(stmt);
    }
  }
  const tag = used.length
    ? createHash("sha256")
        .update(JSON.stringify(used.map((d) => [d.name, d.params, d.body, d.returns])))
        .digest("hex")
        .slice(0, 16)
    : "";
  return { used, tag };
}
