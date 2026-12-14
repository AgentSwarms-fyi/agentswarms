// Your own SQL functions on the lakehouse (SQL round 5, 2026-12-13).
//
//   net_amount(amount DECIMAL(18,2), tax_rate DOUBLE) = amount * (1 - tax_rate)
//
// A function is a named expression over its parameters. It is saved per
// owner and becomes callable in the owner's own statements: the Query tab,
// SQL models, workflow SQL steps. On the engine it is a pair of temporary
// macros on the statement's own connection (gone when the statement ends):
// one holds the body, the other casts each argument to its parameter's type
// and calls the first, so `net_amount('5', '0.2')` is 4 and `net_amount('x',
// 1)` is a conversion error naming DECIMAL, not a silent string sum.
//
// WHY A BODY MAY READ NOTHING. A macro expands when the engine binds the
// statement, after the statement's read check has listed every table it
// touches. A body that held `(SELECT secret FROM hr.salaries)` would be read
// with nobody checking it. So a body is one expression over its own
// parameters, built-in functions and the owner's other functions: no
// subquery, no table, no column other than a parameter (checkFunctionBody,
// over the engine's own parse of it). It can then do nothing a statement
// typing the same expression could not.
//
// This module is shared by the editor and the server and touches no
// database; userFunctions.server.ts parses bodies on the engine and
// registers functions on a connection.

export const SQL_FUNCTION_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;
export const SQL_FUNCTION_MAX_PARAMS = 16;
export const SQL_FUNCTION_BODY_MAX = 4000;
export const SQL_FUNCTION_DESCRIPTION_MAX = 500;

/** Parameter types offered in the editor; "any" leaves an argument as it comes. */
export const SQL_FUNCTION_TYPES = [
  "any",
  "VARCHAR",
  "BOOLEAN",
  "INTEGER",
  "BIGINT",
  "DOUBLE",
  "DECIMAL(18,2)",
  "DECIMAL(38,10)",
  "DATE",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "INTERVAL",
  "JSON",
] as const;

const DECIMAL_RE = /^DECIMAL\((\d{1,2}),(\d{1,2})\)$/;

export type SqlFunctionParam = { name: string; type: string };

export type SqlFunctionDef = {
  name: string;
  params: SqlFunctionParam[];
  /** The expression, over the parameters by name. */
  body: string;
  /** Cast the result to this type; null leaves it as the body gives it. */
  returns: string | null;
};

/** A type a parameter or result may have: one of the list, or any DECIMAL(p,s). */
export function isSqlFunctionType(type: string, allowAny = true): boolean {
  if (type === "any") return allowAny;
  if ((SQL_FUNCTION_TYPES as readonly string[]).includes(type)) return true;
  const m = DECIMAL_RE.exec(type);
  if (!m) return false;
  const [p, s] = [Number(m[1]), Number(m[2])];
  return p >= 1 && p <= 38 && s <= p;
}

/** Why the name, parameters and result type cannot be saved, or null. The body is checked on the engine. */
export function sqlFunctionShapeProblem(def: SqlFunctionDef): string | null {
  if (!SQL_FUNCTION_NAME_RE.test(def.name)) {
    return "Name: lower-case letters, digits and underscores, starting with a letter, up to 63 characters.";
  }
  if (def.params.length > SQL_FUNCTION_MAX_PARAMS) {
    return `A function takes at most ${SQL_FUNCTION_MAX_PARAMS} parameters.`;
  }
  const seen = new Set<string>();
  for (const [i, p] of def.params.entries()) {
    if (!SQL_FUNCTION_NAME_RE.test(p.name)) {
      return `Parameter ${i + 1}: lower-case letters, digits and underscores, starting with a letter.`;
    }
    if (seen.has(p.name)) return `Parameter ${i + 1}: "${p.name}" is used twice.`;
    seen.add(p.name);
    if (!isSqlFunctionType(p.type)) {
      return `Parameter ${i + 1}: choose a type from the list, or DECIMAL(precision,scale).`;
    }
  }
  if (def.returns !== null && !isSqlFunctionType(def.returns, false)) {
    return "Returns: choose a type from the list, or leave it as the body gives it.";
  }
  const body = def.body.trim();
  if (!body)
    return "Body: write the expression the function returns, using its parameters by name.";
  if (body.length > SQL_FUNCTION_BODY_MAX) {
    return `Body: at most ${SQL_FUNCTION_BODY_MAX.toLocaleString("en-US")} characters.`;
  }
  return null;
}

const qi = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** The macro that holds a function's body. */
export function bodyMacroName(name: string): string {
  return `__agentswarms_fn_${name}`;
}

/**
 * The two statements that make a function callable on a connection: the body,
 * then the typed front that casts each argument and calls it. Run only after
 * checkFunctionBody passed on the same body.
 */
export function registerSql(def: SqlFunctionDef): [string, string] {
  const params = def.params.map((p) => qi(p.name)).join(", ");
  const body = def.body.trim();
  const result = def.returns ? `CAST((${body}) AS ${def.returns})` : `(${body})`;
  const args = def.params
    .map((p) => (p.type === "any" ? qi(p.name) : `CAST(${qi(p.name)} AS ${p.type})`))
    .join(", ");
  return [
    `CREATE OR REPLACE TEMP MACRO ${qi(bodyMacroName(def.name))}(${params}) AS ${result}`,
    `CREATE OR REPLACE TEMP MACRO ${qi(def.name)}(${params}) AS ${qi(bodyMacroName(def.name))}(${args})`,
  ];
}

/** How a function is written, for lists and messages: net_amount(amount DECIMAL(18,2), tax_rate DOUBLE). */
export function sqlFunctionSignature(
  def: Pick<SqlFunctionDef, "name" | "params" | "returns">,
): string {
  const ps = def.params.map((p) => (p.type === "any" ? p.name : `${p.name} ${p.type}`)).join(", ");
  return `${def.name}(${ps})${def.returns ? ` → ${def.returns}` : ""}`;
}

type AstNode = Record<string, unknown>;

/**
 * Why a body cannot be a function, from the engine's parse of
 * `SELECT (<body>)`, or null when it is one expression that reads nothing.
 *
 * `isBuiltin` says whether a name is one of the engine's functions; `mine` is
 * the owner's other functions (a body may call them; never itself).
 */
export function checkFunctionBody(
  parsed: unknown,
  def: SqlFunctionDef,
  isBuiltin: (name: string) => boolean,
  mine: Set<string>,
): string | null {
  const root = parsed as {
    error?: boolean;
    error_message?: string;
    statements?: { node?: AstNode }[];
  };
  if (root.error) return `Body: ${root.error_message ?? "it does not parse"}.`;
  const statements = root.statements ?? [];
  const node = statements[0]?.node as
    | {
        select_list?: unknown[];
        from_table?: { type?: string };
        where_clause?: unknown;
        having?: unknown;
        qualify?: unknown;
        group_expressions?: unknown[];
        modifiers?: unknown[];
        cte_map?: { map?: unknown[] };
      }
    | undefined;
  const oneExpression =
    statements.length === 1 &&
    node &&
    (node.select_list?.length ?? 0) === 1 &&
    (node.from_table?.type ?? "EMPTY") === "EMPTY" &&
    !node.where_clause &&
    !node.having &&
    !node.qualify &&
    !(node.group_expressions?.length ?? 0) &&
    !(node.modifiers?.length ?? 0) &&
    !(node.cte_map?.map?.length ?? 0);
  if (!oneExpression) {
    return "Body: one expression, like amount * (1 - tax_rate); no SELECT, FROM or second expression.";
  }
  const params = new Set(def.params.map((p) => p.name));
  let problem: string | null = null;
  const columnNames = (n: unknown, out: string[] = []): string[] => {
    if (Array.isArray(n)) n.forEach((x) => columnNames(x, out));
    else if (n && typeof n === "object") {
      const o = n as AstNode;
      if (o.class === "COLUMN_REF") out.push(...((o.column_names as string[]) ?? []).slice(0, 1));
      Object.values(o).forEach((v) => columnNames(v, out));
    }
    return out;
  };
  const walk = (n: unknown, scope: Set<string>): void => {
    if (problem) return;
    if (Array.isArray(n)) {
      n.forEach((x) => walk(x, scope));
      return;
    }
    if (!n || typeof n !== "object") return;
    const o = n as AstNode;
    const cls = String(o.class ?? "");
    const type = String(o.type ?? "");
    if (
      cls === "SUBQUERY" ||
      type === "SUBQUERY" ||
      type === "BASE_TABLE" ||
      type === "TABLE_FUNCTION"
    ) {
      problem =
        "Body: a function reads only what it is given, so it cannot read a table (no SELECT inside it). Pass the value in as a parameter.";
      return;
    }
    if (cls === "LAMBDA") {
      // `x -> x * rate`: x is the lambda's own, inside its body only.
      const inner = new Set([...scope, ...columnNames(o.lhs).map((x) => x.toLowerCase())]);
      walk(o.expr, inner);
      return;
    }
    if (cls === "COLUMN_REF") {
      const names = (o.column_names as string[] | undefined) ?? [];
      const ref = names.join(".");
      // A parameter, or a field of one (`address.city` on a STRUCT parameter).
      if (!names.length || !scope.has(names[0]!.toLowerCase())) {
        const list = def.params.length ? def.params.map((p) => p.name).join(", ") : "none";
        problem = `Body: "${ref}" is not one of the parameters (${list}). A function reads only what it is given; text goes in single quotes.`;
        return;
      }
    }
    if (cls === "FUNCTION" || type === "FUNCTION") {
      const fn = String(o.function_name ?? "").toLowerCase();
      const schema = String(o.schema ?? "").toLowerCase();
      const catalog = String(o.catalog ?? "");
      if (/[a-z]/.test(fn)) {
        // The parser writes its own constructors as main.list_value,
        // main.struct_pack, main.row: built-ins under main are fine;
        // any other qualification could reach another catalog's macros.
        if (catalog || (schema && schema !== "main")) {
          problem = `Body: call ${fn}() by its name alone.`;
          return;
        }
        if (fn === def.name) {
          problem = "Body: a function cannot call itself.";
          return;
        }
        const known = isBuiltin(fn) || (!schema && mine.has(fn));
        if (fn.startsWith("__agentswarms_fn_") || !known) {
          problem = `Body: there is no function named ${fn}(), built in or among your functions.`;
          return;
        }
      }
    }
    for (const v of Object.values(o)) walk(v, scope);
  };
  walk(node, params);
  return problem;
}

/**
 * The functions a statement needs, its dependencies first: those it calls by
 * name, and those their bodies call, from the owner's list. A cycle (a calls
 * b, b calls a, after an edit) is refused in words.
 */
export function functionsNeeded(
  called: string[],
  all: Map<string, SqlFunctionDef>,
  calledIn: (body: string) => string[],
): SqlFunctionDef[] {
  const out: SqlFunctionDef[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string, path: string[]) => {
    const def = all.get(name);
    if (!def) return;
    const s = state.get(name);
    if (s === "done") return;
    if (s === "visiting") {
      throw new Error(
        `Your functions call each other in a circle (${[...path, name].join(" → ")}); change one of them.`,
      );
    }
    state.set(name, "visiting");
    for (const inner of calledIn(def.body)) if (inner !== name) visit(inner, [...path, name]);
    state.set(name, "done");
    out.push(def);
  };
  for (const name of called) visit(name, []);
  return out;
}
