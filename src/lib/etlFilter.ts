// Filter rows as conditions: a column, an operator and a value, joined by
// "all of" (and) or "any of" (or). The rows are written out as the condition
// text the step already runs — pandas query syntax, which the Spark engine
// translates (src/utils/etl/sparkExpr.ts) — so a pipeline built with rows
// compiles exactly as if the same condition had been typed, and a typed
// condition of the same shapes reads back into rows.
//
// Each operator's text is one both engines accept and that treats an empty
// value the way people expect: "contains" on an empty cell is false, not an
// error; "is true" is false for an empty cell.

export const FILTER_OPS = [
  { op: "eq", label: "equals", value: "one" },
  { op: "ne", label: "does not equal", value: "one" },
  { op: "gt", label: "is greater than", value: "one" },
  { op: "ge", label: "is at least", value: "one" },
  { op: "lt", label: "is less than", value: "one" },
  { op: "le", label: "is at most", value: "one" },
  { op: "between", label: "is between", value: "two" },
  { op: "in", label: "is one of", value: "list" },
  { op: "not_in", label: "is none of", value: "list" },
  { op: "contains", label: "contains", value: "one" },
  { op: "starts", label: "starts with", value: "one" },
  { op: "ends", label: "ends with", value: "one" },
  { op: "null", label: "is empty", value: "none" },
  { op: "not_null", label: "is not empty", value: "none" },
  { op: "true", label: "is true", value: "none" },
  { op: "false", label: "is false", value: "none" },
] as const;

export type FilterOp = (typeof FILTER_OPS)[number]["op"];
export type FilterCondition = { column: string; op: FilterOp; value?: string; value2?: string };
export type FilterSpec = { combine: "and" | "or"; conditions: FilterCondition[] };

const OP = new Map(FILTER_OPS.map((o) => [o.op, o]));
export const filterOpLabel = (op: FilterOp): string => OP.get(op)?.label ?? op;
export const filterOpTakes = (op: FilterOp): "one" | "two" | "list" | "none" =>
  OP.get(op)?.value ?? "one";

const PY_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

/** A column as the condition names it: bare when it can be, else in backticks. */
export function columnRef(col: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(col) && !PY_KEYWORDS.has(col)
    ? col
    : `\`${col.replace(/`/g, "")}\``;
}

const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const PARAM = /^\{\{\s*params\.[A-Za-z_][A-Za-z0-9_]*\s*(?:\|([^}]*))?\}\}$/;

/**
 * A value as the condition writes it. A number is a number and true/false a
 * boolean; anything in quotes, or anything else, is text. A parameter is
 * spliced in at run time: bare when its fallback is a number, else quoted.
 */
export function literal(raw: string): string {
  const v = raw.trim();
  const p = PARAM.exec(v);
  if (p) return p[1] !== undefined && /^-?\d+(\.\d+)?$/.test(p[1].trim()) ? v : `'${v}'`;
  if (/^-?\d+(\.\d+)?$/.test(v)) return v;
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true" ? "True" : "False";
  const quoted = /^'(.*)'$/s.exec(v) ?? /^"(.*)"$/s.exec(v);
  return quote(quoted ? quoted[1] : v);
}

/** Text to match literally inside a regex, as both Python and Java read it. */
const regexLiteral = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const listOf = (raw: string): string[] =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** A condition is ready when it names a column and has the values its operator needs. */
export function conditionReady(c: FilterCondition): boolean {
  if (!c.column?.trim()) return false;
  const takes = filterOpTakes(c.op);
  if (takes === "one") return !!c.value?.trim();
  if (takes === "two") return !!c.value?.trim() && !!c.value2?.trim();
  if (takes === "list") return listOf(c.value ?? "").length > 0;
  return true;
}

function conditionExpr(c: FilterCondition): string {
  const col = columnRef(c.column.trim());
  const v = c.value ?? "";
  switch (c.op) {
    case "eq":
      return `${col} == ${literal(v)}`;
    case "ne":
      return `${col} != ${literal(v)}`;
    case "gt":
      return `${col} > ${literal(v)}`;
    case "ge":
      return `${col} >= ${literal(v)}`;
    case "lt":
      return `${col} < ${literal(v)}`;
    case "le":
      return `${col} <= ${literal(v)}`;
    case "between":
      return `(${col} >= ${literal(v)} and ${col} <= ${literal(c.value2 ?? "")})`;
    case "in":
      return `${col} in [${listOf(v).map(literal).join(", ")}]`;
    case "not_in":
      return `${col} not in [${listOf(v).map(literal).join(", ")}]`;
    case "contains":
      return `${col}.fillna('').str.contains(${quote(regexLiteral(unquote(v)))})`;
    case "starts":
      return `${col}.fillna('').str.startswith(${quote(unquote(v))})`;
    case "ends":
      return `${col}.fillna('').str.endswith(${quote(unquote(v))})`;
    case "null":
      return `${col}.isnull()`;
    case "not_null":
      return `${col}.notnull()`;
    case "true":
      return `${col} == True`;
    case "false":
      return `${col} == False`;
  }
}

function unquote(raw: string): string {
  const v = raw.trim();
  const q = /^'(.*)'$/s.exec(v) ?? /^"(.*)"$/s.exec(v);
  return q ? q[1] : v;
}

/** The condition text for the ready conditions; "" when none is ready. */
export function filterExpr(spec: FilterSpec): string {
  const parts = spec.conditions.filter(conditionReady).map(conditionExpr);
  return parts.join(spec.combine === "or" ? " or " : " and ");
}

// ── Reading a typed condition back into rows ────────────────────────────────

/** Split on a top-level word (and / or), outside quotes, brackets and parentheses. */
function splitTop(expr: string, word: "and" | "or"): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoteCh = "";
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quoteCh) {
      if (ch === "\\") i++;
      else if (ch === quoteCh) quoteCh = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quoteCh = ch;
    else if ("([".includes(ch)) depth++;
    else if (")]".includes(ch)) depth--;
    else if (
      depth === 0 &&
      expr.startsWith(` ${word} `, i) // words are space-delimited in what we write and parse
    ) {
      parts.push(expr.slice(start, i));
      i += word.length + 1;
      start = i + 1;
    }
  }
  parts.push(expr.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

const COL = String.raw`(?:\`[^\`]+\`|[A-Za-z_][A-Za-z0-9_]*)`;
const STR = String.raw`(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`;
const NUM = String.raw`-?\d+(?:\.\d+)?`;
const LIT = String.raw`(?:${STR}|${NUM}|True|False|\{\{[^}]+\}\})`;

const colName = (ref: string) => (ref.startsWith("`") ? ref.slice(1, -1) : ref);

/** A literal back to what a person would type in the value field. */
function valueOf(lit: string): string {
  if (/^'.*'$/s.test(lit) && PARAM.test(lit.slice(1, -1))) return lit.slice(1, -1);
  if (/^(['"]).*\1$/s.test(lit)) {
    const inner = lit.slice(1, -1).replace(/\\(.)/g, "$1");
    // Text that would read back as a number or boolean keeps its quotes.
    return /^-?\d+(\.\d+)?$/.test(inner) || /^(true|false)$/i.test(inner) ? `'${inner}'` : inner;
  }
  if (lit === "True") return "true";
  if (lit === "False") return "false";
  return lit;
}

const unRegex = (s: string) => s.replace(/\\([.*+?^${}()|[\]\\])/g, "$1");

function parseCondition(part: string): FilterCondition | null {
  const s = part.trim();
  let m: RegExpExecArray | null;
  if ((m = new RegExp(String.raw`^\((${COL}) >= (${LIT}) and (${COL}) <= (${LIT})\)$`).exec(s))) {
    if (m[1] !== m[3]) return null;
    return { column: colName(m[1]), op: "between", value: valueOf(m[2]), value2: valueOf(m[4]) };
  }
  if (s.startsWith("(") && s.endsWith(")")) return null;
  const cmp: Record<string, FilterOp> = {
    "==": "eq",
    "!=": "ne",
    ">=": "ge",
    "<=": "le",
    ">": "gt",
    "<": "lt",
  };
  if ((m = new RegExp(String.raw`^(${COL})\s*(==|!=|>=|<=|>|<)\s*(${LIT})$`).exec(s))) {
    const op = cmp[m[2]];
    if (op === "eq" && m[3] === "True") return { column: colName(m[1]), op: "true" };
    if (op === "eq" && m[3] === "False") return { column: colName(m[1]), op: "false" };
    return { column: colName(m[1]), op, value: valueOf(m[3]) };
  }
  if ((m = new RegExp(String.raw`^(${COL}) (not in|in) \[((?:\s*${LIT}\s*,?)*)\]$`).exec(s))) {
    const items = [...m[3].matchAll(new RegExp(LIT, "g"))].map((x) => valueOf(x[0]));
    return {
      column: colName(m[1]),
      op: m[2] === "in" ? "in" : "not_in",
      value: items.join(", "),
    };
  }
  if ((m = new RegExp(String.raw`^(${COL})\.(isnull|isna|notnull|notna)\(\)$`).exec(s))) {
    return { column: colName(m[1]), op: m[2].startsWith("is") ? "null" : "not_null" };
  }
  if (
    (m = new RegExp(
      String.raw`^(${COL})(?:\.fillna\(''\))?\.str\.(contains|startswith|endswith)\((${STR})\)$`,
    ).exec(s))
  ) {
    const raw = m[3].slice(1, -1).replace(/\\\\/g, "\\").replace(/\\'/g, "'");
    if (m[2] === "contains") {
      // Only a pattern that is literal text reads back as "contains".
      if (/(^|[^\\])[.*+?^${}()|[\]]/.test(raw)) return null;
      return { column: colName(m[1]), op: "contains", value: unRegex(raw) };
    }
    return { column: colName(m[1]), op: m[2] === "startswith" ? "starts" : "ends", value: raw };
  }
  if ((m = new RegExp(String.raw`^not (${COL})$`).exec(s)))
    return { column: colName(m[1]), op: "false" };
  if ((m = new RegExp(String.raw`^(${COL})$`).exec(s))) {
    if (["True", "False", "None"].includes(m[1])) return null;
    return { column: colName(m[1]), op: "true" };
  }
  return null;
}

/**
 * Rows for a typed condition, or null when it is not a list of simple
 * conditions joined by one kind of word (and, or). "" reads as one empty row.
 */
export function parseFilterExpr(expr: string): FilterSpec | null {
  const text = expr.trim();
  if (!text) return { combine: "and", conditions: [] };
  const ands = splitTop(text, "and");
  const ors = splitTop(text, "or");
  if (ands.length > 1 && ors.length > 1) return null;
  const combine = ors.length > 1 ? "or" : "and";
  const parts = combine === "or" ? ors : ands;
  const conditions: FilterCondition[] = [];
  for (const p of parts) {
    const c = parseCondition(p);
    if (!c) return null;
    conditions.push(c);
  }
  return { combine, conditions };
}
