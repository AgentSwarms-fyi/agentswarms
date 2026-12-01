// What a widget's own query says each of its columns is (R573).
//
// The name and value rules in biColumnKinds cannot tell an average under a
// plain name from an amount. The Global Health sample runs
// `ROUND(AVG(infant_mortality_per_1k),1) AS "Infant Mortality"` and the NBA
// sample `AVG(pts_per_game) AS "League PPG"`: the names read like quantities
// and the values look like them. The query that made the column can tell: it
// says AVG. So every place that adds a column up (a table's totals row, a
// pivot's totals, a ranked narrative, the AI's facts) also asks the query.
//
// It also says what a renamed column was. The sample's country table selects
// `physicians_per_1k AS [Physicians/1k]`: the new name hides the rate, the
// column it came from does not, so the name rule reads that one.
//
// Read from the text, not from an engine's parse: this runs in the browser,
// over SQL in any dialect a widget is written in (double quotes, brackets,
// backticks, comments). It follows a column through CTEs and subqueries in
// FROM, so `WITH t AS (SELECT AVG(x) AS a …) SELECT a FROM t` still reads as
// an average. It only ever takes a total away: a column the query does not
// explain is left to the other rules.
import { isPreAggregated } from "@/lib/biColumnKinds";

/**
 * - `sum`: only SUM and COUNT (and constants), so the column adds up.
 * - `min` / `max`: only MIN, or only MAX; the lowest of the lowest is a total.
 * - `average`: AVG, MEDIAN, a percentile, a spread or another statistic, or
 *   MIN and MAX mixed (a range).
 * - `distinct`: COUNT(DISTINCT …); one value can count in several rows.
 * - `ratio`: divided by an aggregate, such as SUM(profit) / SUM(sales).
 *
 * `from` is set when no aggregate says so but the column selected under a new
 * name is named as an average or a rate (`physicians_per_1k AS "Physicians"`).
 */
export type QueryColumnKind = "sum" | "min" | "max" | "average" | "distinct" | "ratio";
export type QueryColumn = { kind: QueryColumnKind; fn?: string; from?: string };

// ── Tokens ──────────────────────────────────────────────────────────────

/** w: a bare word, q: a quoted name, n: a number, s: a string, p: punctuation. */
type Tok = { k: "w" | "q" | "n" | "s" | "p"; v: string };
type Group = { k: "g"; items: Node[] };
type Node = Tok | Group;

const WORD_START = /[\p{L}_]/u;
const WORD_PART = /[\p{L}\p{N}_$]/u;
const QUOTE_CLOSE: Record<string, string> = { '"': '"', "`": "`", "[": "]" };

function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  const n = sql.length;
  let i = 0;
  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      while (i < n && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'") {
      // 'it''s' — a doubled quote is part of the string.
      i++;
      while (i < n && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
      i++;
      out.push({ k: "s", v: "" });
    } else if (c === "$" && /^\$\w*\$/.test(sql.slice(i))) {
      // $$ … $$ and $tag$ … $tag$: a string.
      const tag = /^\$\w*\$/.exec(sql.slice(i))![0];
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? n : end + tag.length;
      out.push({ k: "s", v: "" });
    } else if (QUOTE_CLOSE[c]) {
      const close = QUOTE_CLOSE[c];
      let v = "";
      i++;
      while (i < n) {
        if (sql[i] === close) {
          if (close === '"' && sql[i + 1] === '"') {
            v += '"';
            i += 2;
            continue;
          }
          break;
        }
        v += sql[i++];
      }
      i++;
      out.push({ k: "q", v });
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(sql[i + 1] ?? ""))) {
      const m = /^(\d*\.?\d+|\d+\.)(e[+-]?\d+)?/i.exec(sql.slice(i))!;
      out.push({ k: "n", v: m[0] });
      i += m[0].length;
    } else if (WORD_START.test(c)) {
      const start = i;
      while (i < n && WORD_PART.test(sql[i])) i++;
      out.push({ k: "w", v: sql.slice(start, i) });
    } else {
      out.push({ k: "p", v: c });
      i++;
    }
  }
  return out;
}

/** Parenthesised runs become groups; an unbalanced paren is forgiven. */
function nest(toks: Tok[]): Node[] {
  const root: Node[] = [];
  const stack: Node[][] = [root];
  for (const t of toks) {
    const top = stack[stack.length - 1];
    if (t.k === "p" && t.v === "(") {
      const g: Group = { k: "g", items: [] };
      top.push(g);
      stack.push(g.items);
    } else if (t.k === "p" && t.v === ")") {
      if (stack.length > 1) stack.pop();
    } else {
      top.push(t);
    }
  }
  return root;
}

const isGroup = (n: Node | undefined): n is Group => n?.k === "g";
const isWord = (n: Node | undefined, ...words: string[]): boolean =>
  n?.k === "w" && (words.length === 0 || words.includes(n.v.toUpperCase()));
const isPunct = (n: Node | undefined, v: string): boolean => n?.k === "p" && n.v === v;
const isName = (n: Node | undefined): n is Tok => n?.k === "w" || n?.k === "q";

/** Splits at top-level nodes for which `at` holds; the separators are dropped. */
function splitAt(nodes: Node[], at: (n: Node) => boolean): Node[][] {
  const parts: Node[][] = [[]];
  for (const n of nodes) {
    if (at(n)) parts.push([]);
    else parts[parts.length - 1].push(n);
  }
  return parts;
}

// ── What each aggregate does ────────────────────────────────────────────

const AGGREGATES: Record<string, QueryColumnKind> = {
  SUM: "sum",
  COUNT: "sum",
  COUNT_IF: "sum",
  COUNTIF: "sum",
  SUM_IF: "sum",
  SUMIF: "sum",
  COUNT_BIG: "sum",
  TOTAL: "sum",
  FSUM: "sum",
  MIN: "min",
  MAX: "max",
  AVG: "average",
  MEAN: "average",
  FAVG: "average",
  MEDIAN: "average",
  MODE: "average",
  QUANTILE: "average",
  QUANTILE_CONT: "average",
  QUANTILE_DISC: "average",
  PERCENTILE: "average",
  PERCENTILE_CONT: "average",
  PERCENTILE_DISC: "average",
  PERCENTILE_APPROX: "average",
  APPROX_PERCENTILE: "average",
  APPROX_QUANTILE: "average",
  APPROX_MEDIAN: "average",
  STDDEV: "average",
  STDDEV_POP: "average",
  STDDEV_SAMP: "average",
  STDEV: "average",
  STDEVP: "average",
  VARIANCE: "average",
  VAR: "average",
  VARP: "average",
  VAR_POP: "average",
  VAR_SAMP: "average",
  CORR: "average",
  COVAR_POP: "average",
  COVAR_SAMP: "average",
  REGR_SLOPE: "average",
  REGR_INTERCEPT: "average",
  REGR_R2: "average",
  GEOMEAN: "average",
  GEOMETRIC_MEAN: "average",
  KURTOSIS: "average",
  SKEWNESS: "average",
  ENTROPY: "average",
  MAD: "average",
  WEIGHTED_AVG: "average",
  APPROX_COUNT_DISTINCT: "distinct",
  APPROX_DISTINCT: "distinct",
  COUNT_DISTINCT: "distinct",
  NDV: "distinct",
};

/** Words that end an implicit alias's search: `CASE … END` has no alias END. */
const NOT_AN_ALIAS = new Set([
  "END",
  "NULL",
  "TRUE",
  "FALSE",
  "ASC",
  "DESC",
  "AND",
  "OR",
  "NOT",
  "IS",
  "THEN",
  "ELSE",
  "DAY",
  "DAYS",
  "WEEK",
  "WEEKS",
  "MONTH",
  "MONTHS",
  "QUARTER",
  "QUARTERS",
  "YEAR",
  "YEARS",
  "HOUR",
  "HOURS",
  "MINUTE",
  "MINUTES",
  "SECOND",
  "SECONDS",
]);

/** Words in an expression that are never a column. */
const NOT_A_COLUMN = new Set([
  ...NOT_AN_ALIAS,
  "CASE",
  "WHEN",
  "IN",
  "LIKE",
  "ILIKE",
  "BETWEEN",
  "AS",
  "DISTINCT",
  "INTERVAL",
  "DATE",
  "TIMESTAMP",
  "TIME",
  "CAST",
  "FILTER",
  "WHERE",
  "OVER",
  "PARTITION",
  "BY",
  "ORDER",
]);

/** Words that end a SELECT list or a FROM clause. */
const CLAUSE = new Set([
  "FROM",
  "WHERE",
  "GROUP",
  "HAVING",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "FETCH",
  "WINDOW",
  "QUALIFY",
  "INTO",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "MINUS",
]);

/** A clause word at i, but not the GROUP of `WITHIN GROUP (ORDER BY …)`. */
const startsAClause = (nodes: Node[], i: number): boolean =>
  isWord(nodes[i]) &&
  CLAUSE.has((nodes[i] as Tok).v.toUpperCase()) &&
  !(isWord(nodes[i], "GROUP") && isWord(nodes[i - 1], "WITHIN"));

const JOIN_WORDS = new Set([
  "JOIN",
  "LEFT",
  "RIGHT",
  "FULL",
  "INNER",
  "OUTER",
  "CROSS",
  "NATURAL",
  "ANTI",
  "SEMI",
  "ASOF",
  "POSITIONAL",
  "LATERAL",
]);

// ── Reading a query ─────────────────────────────────────────────────────

/** A query's output columns by lower-cased name: what each is, null when unexplained. */
type Columns = Map<string, QueryColumn | null>;
type Scope = Map<string, Columns>;
type Item = { name: string | null; col: QueryColumn | null; star?: Columns[] };
type Relation = { name: string; alias: string; cols: Columns | null };
type Resolve = (qualifier: string | null, name: string) => QueryColumn | null | undefined;

const lower = (s: string) => s.toLowerCase();

function columnsOf(items: Item[]): Columns {
  const out: Columns = new Map();
  for (const it of items) {
    if (it.name && !out.has(lower(it.name))) out.set(lower(it.name), it.col);
    for (const s of it.star ?? []) for (const [k, v] of s) if (!out.has(k)) out.set(k, v);
  }
  return out;
}

const startsAQuery = (nodes: Node[]) => isWord(nodes[0], "SELECT", "WITH", "FROM");

/** A query: an optional WITH, then SELECTs joined by UNION and the like. */
function readQuery(nodes: Node[], outer: Scope): Item[] | null {
  let rest = nodes;
  const scope: Scope = new Map(outer);
  if (isWord(rest[0], "WITH")) {
    let i = isWord(rest[1], "RECURSIVE") ? 2 : 1;
    while (i < rest.length) {
      const name = rest[i];
      if (!isName(name)) return null;
      i++;
      let renames: string[] | null = null;
      if (isGroup(rest[i])) {
        renames = splitAt((rest[i] as Group).items, (n) => isPunct(n, ",")).map((p) =>
          isName(p[0]) ? p[0].v : "",
        );
        i++;
      }
      if (!isWord(rest[i], "AS")) return null;
      i++;
      while (isWord(rest[i], "NOT", "MATERIALIZED")) i++;
      const body = rest[i];
      if (!isGroup(body)) return null;
      i++;
      let items = readQuery(body.items, scope) ?? [];
      if (renames) {
        items = renames.map((r, j) => ({ name: r || null, col: items[j]?.col ?? null }));
      }
      scope.set(lower(name.v), columnsOf(items));
      if (isPunct(rest[i], ",")) {
        i++;
        continue;
      }
      break;
    }
    rest = rest.slice(i);
  }
  const branches = splitAt(rest, (n) => isWord(n, "UNION", "INTERSECT", "EXCEPT", "MINUS"));
  let merged: Item[] | null = null;
  for (let b of branches) {
    while (isWord(b[0], "ALL", "DISTINCT", "BY", "NAME")) b = b.slice(1);
    const items =
      isGroup(b[0]) && startsAQuery(b[0].items)
        ? readQuery(b[0].items, scope)
        : readSelect(b, scope);
    if (!items) return merged;
    if (!merged) {
      merged = items;
      continue;
    }
    // Names come from the first branch; a later branch that averages the
    // same position makes the column an average too (an overall row under
    // per-group rows).
    merged = merged.map((m, j) => {
      const other = items[j]?.col;
      if (!m.col || !other || m.col.kind === other.kind) return m;
      const firstNotSum = m.col.kind !== "sum" ? m.col : other;
      return { ...m, col: firstNotSum };
    });
  }
  return merged;
}

/** A SELECT's output items, read in the scope of its FROM clause. */
function readSelect(nodes: Node[], scope: Scope): Item[] | null {
  const at = nodes.findIndex((n) => isWord(n, "SELECT"));
  if (at < 0) return null;
  let i = at + 1;
  for (;;) {
    if (isWord(nodes[i], "DISTINCT") && isWord(nodes[i + 1], "ON") && isGroup(nodes[i + 2])) i += 3;
    else if (isWord(nodes[i], "DISTINCT", "ALL")) i++;
    else if (isWord(nodes[i], "TOP")) {
      i += 2;
      while (isWord(nodes[i], "PERCENT", "WITH", "TIES")) i++;
    } else break;
  }
  let end = i;
  while (end < nodes.length && !startsAClause(nodes, end)) end++;
  const list = splitAt(nodes.slice(i, end), (n) => isPunct(n, ",")).filter((p) => p.length > 0);

  const relations = readFrom(nodes, scope);
  const resolve: Resolve = (qualifier, name) => {
    const key = lower(name);
    for (const r of relations) {
      if (qualifier && r.alias !== lower(qualifier) && r.name !== lower(qualifier)) continue;
      if (r.cols?.has(key)) return r.cols.get(key);
    }
    return undefined;
  };
  return list.map((p) => readItem(p, relations, resolve));
}

/** The relations a top-level FROM brings into scope: CTEs and subqueries carry their columns. */
function readFrom(nodes: Node[], scope: Scope): Relation[] {
  const at = nodes.findIndex((n) => isWord(n, "FROM"));
  if (at < 0) return [];
  // It ends at the next clause, or at SELECT in DuckDB's `FROM t SELECT …`.
  let end = at + 1;
  while (end < nodes.length && !isWord(nodes[end], "SELECT") && !startsAClause(nodes, end)) end++;
  const parts = splitAt(
    nodes.slice(at + 1, end),
    (n) => isPunct(n, ",") || (isWord(n) && JOIN_WORDS.has((n as Tok).v.toUpperCase())),
  );
  const out: Relation[] = [];
  for (const p of parts) {
    if (p.length === 0) continue;
    let j = 0;
    let name = "";
    let cols: Columns | null = null;
    if (isGroup(p[0])) {
      cols = startsAQuery(p[0].items) ? columnsOf(readQuery(p[0].items, scope) ?? []) : null;
      j = 1;
    } else if (isName(p[0])) {
      const parts: string[] = [p[0].v];
      j = 1;
      while (isPunct(p[j], ".") && isName(p[j + 1])) {
        parts.push((p[j + 1] as Tok).v);
        j += 2;
      }
      name = lower(parts[parts.length - 1]);
      if (parts.length === 1 && !isGroup(p[j])) cols = scope.get(name) ?? null;
      if (isGroup(p[j])) j++; // a table function's arguments
    } else continue;
    if (isWord(p[j], "AS")) j++;
    const alias =
      isName(p[j]) && !isWord(p[j], "ON", "USING", "WHERE", "TABLESAMPLE")
        ? lower((p[j] as Tok).v)
        : name;
    out.push({ name, alias, cols });
  }
  return out;
}

function readItem(p: Node[], relations: Relation[], resolve: Resolve): Item {
  // *, t.*, and DuckDB's * EXCLUDE (…) / * REPLACE (…)
  if (isPunct(p[0], "*")) {
    return { name: null, col: null, star: relations.flatMap((r) => (r.cols ? [r.cols] : [])) };
  }
  if (isName(p[0]) && isPunct(p[1], ".") && isPunct(p[2], "*")) {
    const q = lower(p[0].v);
    const r = relations.find((x) => x.alias === q || x.name === q);
    return { name: null, col: null, star: r?.cols ? [r.cols] : [] };
  }
  let expr = p;
  let alias: string | null = null;
  const last = p[p.length - 1];
  const before = p[p.length - 2];
  if (p.length >= 3 && isWord(before, "AS") && isName(last)) {
    alias = last.v;
    expr = p.slice(0, -2);
  } else if (
    p.length >= 2 &&
    isName(last) &&
    !(last.k === "w" && NOT_AN_ALIAS.has(last.v.toUpperCase())) &&
    (isGroup(before) ||
      before.k === "w" ||
      before.k === "q" ||
      before.k === "n" ||
      before.k === "s")
  ) {
    alias = last.v;
    expr = p.slice(0, -1);
  }
  const ref = bareRef(expr);
  let col = classify(expr, resolve);
  // A column selected under a new name keeps what its old name says: the
  // sample's `physicians_per_1k AS [Physicians/1k]` is a rate (R573).
  const source = col ? null : sourceColumn(expr);
  if (source && isPreAggregated(source)) col = { kind: "average", from: source };
  return { name: alias ?? ref?.name ?? null, col };
}

/** Functions that keep a column what it was: ROUND(x, 1), CAST(x AS DOUBLE). */
const KEEPS_KIND = new Set(["ROUND", "CAST", "TRY_CAST", "COALESCE", "IFNULL", "NVL", "ABS"]);

/** The base column an expression only selects, rounds or casts, or null. */
function sourceColumn(expr: Node[]): string | null {
  const ref = bareRef(expr);
  if (ref) return ref.name;
  if (expr.length === 2 && isWord(expr[0]) && isGroup(expr[1])) {
    if (!KEEPS_KIND.has((expr[0] as Tok).v.toUpperCase())) return null;
    const [first] = splitAt(expr[1].items, (n) => isPunct(n, ","));
    const asAt = first.findIndex((n) => isWord(n, "AS"));
    return bareRef(asAt < 0 ? first : first.slice(0, asAt))?.name ?? null;
  }
  return null;
}

/** `col`, `t.col` or `schema.t.col`: the column it names. */
function bareRef(expr: Node[]): { qualifier: string | null; name: string } | null {
  if (expr.length === 0 || expr.length % 2 === 0) return null;
  for (let i = 0; i < expr.length; i++) {
    if (i % 2 === 0 ? !isName(expr[i]) : !isPunct(expr[i], ".")) return null;
  }
  const lastTok = expr[expr.length - 1] as Tok;
  if (lastTok.k === "w" && NOT_A_COLUMN.has(lastTok.v.toUpperCase())) return null;
  const qualifier = expr.length >= 3 ? (expr[expr.length - 3] as Tok).v : null;
  return { qualifier, name: lastTok.v };
}

// ── Classifying an expression ───────────────────────────────────────────

type Acc = { found: QueryColumn[]; window: boolean; ratio: boolean };

/** Does this operand vary with the data: an aggregate, a column from a CTE, a subquery? */
function varies(nodes: Node[], resolve: Resolve): boolean {
  if (startsAQuery(nodes)) return true;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (isGroup(n)) {
      if (varies(n.items, resolve)) return true;
    } else if (n.k === "w" && isGroup(nodes[i + 1]) && AGGREGATES[n.v.toUpperCase()]) {
      return true;
    } else if (isName(n) && !isPunct(nodes[i + 1], ".") && !isGroup(nodes[i + 1])) {
      const q = isPunct(nodes[i - 1], ".") && isName(nodes[i - 2]) ? (nodes[i - 2] as Tok).v : null;
      if (resolve(q, n.v)) return true;
    }
  }
  return false;
}

/** The operand right of a `/` at index i: a group, a call, a name or a number. */
function divisor(list: Node[], i: number): Node[] {
  const a = list[i + 1];
  if (!a) return [];
  if (isGroup(a)) return [a];
  if (a.k === "w" && isGroup(list[i + 2])) return [a, list[i + 2]];
  const out: Node[] = [a];
  let j = i + 2;
  while (isPunct(list[j], ".") && isName(list[j + 1])) {
    out.push(list[j], list[j + 1]);
    j += 2;
  }
  return out;
}

function walk(list: Node[], acc: Acc, resolve: Resolve): void {
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (isGroup(n)) {
      // A scalar subquery is its own query; only a division by one matters.
      if (!startsAQuery(n.items)) walk(n.items, acc, resolve);
      continue;
    }
    if (isPunct(n, "/")) {
      const d = divisor(list, i);
      const bare = d.length === 1 && isName(d[0]) && !NOT_A_COLUMN.has(d[0].v.toUpperCase());
      // A division by a constant scales (revenue / 1000); by an aggregate,
      // a CTE's column or a subquery, it is a ratio. A bare column of a base
      // table is left alone: per row, amount / fx_rate is still an amount.
      if (!bare && varies(d, resolve)) acc.ratio = true;
      else if (bare && resolve(null, (d[0] as Tok).v)) acc.ratio = true;
      continue;
    }
    if (n.k === "w" && isGroup(list[i + 1])) {
      const fn = n.v.toUpperCase();
      const args = (list[i + 1] as Group).items;
      let j = i + 2;
      // FILTER (WHERE …) and WITHIN GROUP (ORDER BY …) belong to the call.
      for (;;) {
        if (isWord(list[j], "FILTER") && isGroup(list[j + 1])) j += 2;
        else if (isWord(list[j], "WITHIN") && isWord(list[j + 1], "GROUP") && isGroup(list[j + 2]))
          j += 3;
        else break;
      }
      if (isWord(list[j], "OVER")) {
        acc.window = true;
        return;
      }
      const kind = AGGREGATES[fn];
      if (kind) {
        const distinct = isWord(args[0], "DISTINCT");
        if (distinct && (fn === "COUNT" || fn === "SUM")) {
          acc.found.push({ kind: "distinct", fn: `${fn}(DISTINCT)` });
        } else {
          acc.found.push({ kind, fn });
        }
      } else {
        walk(args, acc, resolve);
      }
      i = j - 1;
      continue;
    }
    if (isName(n)) {
      if (n.k === "w" && NOT_A_COLUMN.has(n.v.toUpperCase())) continue;
      if (isPunct(list[i + 1], ".")) continue; // a qualifier; the name follows
      const q = isPunct(list[i - 1], ".") && isName(list[i - 2]) ? (list[i - 2] as Tok).v : null;
      const col = resolve(q, n.v);
      if (col) acc.found.push(col);
    }
  }
}

function classify(expr: Node[], resolve: Resolve): QueryColumn | null {
  const acc: Acc = { found: [], window: false, ratio: false };
  walk(expr, acc, resolve);
  // A window's result (a running total, a share, a rank) is left to the
  // other rules: what it is depends on its frame, not on its function.
  if (acc.window) return null;
  const notSum = acc.found.find(
    (c) => c.kind === "average" || c.kind === "distinct" || c.kind === "ratio",
  );
  if (notSum) return notSum;
  if (acc.ratio) return { kind: "ratio" };
  if (acc.found.length === 0) return null;
  const kinds = new Set(acc.found.map((c) => c.kind));
  if (kinds.size === 1) return acc.found[0];
  // MAX(x) - MIN(x), or MIN beside a SUM: a range, not something that adds up.
  const fns = [...new Set(acc.found.map((c) => c.fn).filter(Boolean))];
  return { kind: "average", fn: fns.join(" and ") || undefined };
}

// ── The answer, per result column ───────────────────────────────────────

/**
 * What the query says each result column is, by the column's name as the
 * result gives it. A column the query names (an alias, or the column it
 * selects) is matched by name, case aside, since an engine may fold an
 * unquoted alias's case. An unnamed expression (`AVG(x)` with no alias) is
 * matched by position, when the query selects exactly as many items as the
 * result has columns and none is a star. Columns the query does not explain
 * are left out; so is every column when the SQL cannot be read.
 */
export function queryColumnKinds(
  sql: string | null | undefined,
  columns: readonly string[],
): Map<string, QueryColumn> {
  const out = new Map<string, QueryColumn>();
  if (!sql || typeof sql !== "string" || columns.length === 0) return out;
  let items: Item[] | null = null;
  try {
    const statements = splitAt(nest(tokenize(sql)), (n) => isPunct(n, ";")).filter(
      (s) => s.length > 0,
    );
    const last = statements[statements.length - 1];
    items = last ? readQuery(last, new Map()) : null;
  } catch {
    return out;
  }
  if (!items || items.length === 0) return out;
  const byName = new Map<string, QueryColumn | null>();
  for (const it of items) {
    if (it.name && !byName.has(lower(it.name))) byName.set(lower(it.name), it.col);
  }
  const stars = items.flatMap((it) => it.star ?? []);
  const positional = !items.some((it) => it.star) && items.length === columns.length;
  columns.forEach((c, i) => {
    let col: QueryColumn | null | undefined = byName.get(lower(c));
    if (col === undefined && positional && !items![i].name) col = items![i].col;
    if (col === undefined) {
      for (const s of stars) {
        if (s.has(lower(c))) {
          col = s.get(lower(c));
          break;
        }
      }
    }
    if (col) out.set(c, col);
  });
  return out;
}

/** The result columns the query says do not add up: anything but a plain SUM or COUNT. */
export function queryNotAdditive(
  sql: string | null | undefined,
  columns: readonly string[],
): Map<string, QueryColumn> {
  const out = new Map<string, QueryColumn>();
  for (const [c, q] of queryColumnKinds(sql, columns)) if (q.kind !== "sum") out.set(c, q);
  return out;
}

/** What the surfaces that add columns up are given: a reading per result column. */
export type QueryColumns = ReadonlyMap<string, QueryColumn>;

const KINDS = new Set<QueryColumnKind>(["sum", "min", "max", "average", "distinct", "ratio"]);

/**
 * A widget's query, read once. A public payload carries no SQL (it names
 * internal tables and filter values), so sanitising a widget keeps this
 * reading in its place as `query_columns`, and a shared dashboard totals
 * exactly what its owner's does.
 */
export function widgetQueryColumns(w: {
  sql?: unknown;
  columns?: unknown;
  rows?: unknown;
  query_columns?: unknown;
}): Map<string, QueryColumn> {
  const columns = Array.isArray(w.columns)
    ? w.columns.filter((c): c is string => typeof c === "string")
    : Array.isArray(w.rows) && w.rows[0] && typeof w.rows[0] === "object"
      ? Object.keys(w.rows[0] as object)
      : [];
  if (typeof w.sql === "string" && w.sql.trim()) return queryNotAdditive(w.sql, columns);
  const out = new Map<string, QueryColumn>();
  if (w.query_columns && typeof w.query_columns === "object" && !Array.isArray(w.query_columns)) {
    for (const [c, v] of Object.entries(w.query_columns as Record<string, unknown>)) {
      const q = v as Partial<QueryColumn> | null;
      if (!q || typeof q !== "object" || !KINDS.has(q.kind as QueryColumnKind)) continue;
      const col: QueryColumn = { kind: q.kind! };
      if (typeof q.fn === "string") col.fn = q.fn.slice(0, 60);
      if (typeof q.from === "string") col.from = q.from.slice(0, 120);
      out.set(c, col);
    }
  }
  return out;
}

/** What the query does to the column, as a clause: "the query computes it with AVG". */
export function queryReason(q: QueryColumn): string {
  if (q.from) return `the query selects it from ${q.from}, an average or a rate`;
  if (q.kind === "ratio") return "the query computes it as a ratio";
  if (q.kind === "distinct") return "the query counts distinct values";
  return `the query computes it with ${q.fn ?? "an aggregate"}`;
}

/** The pivot's tooltip for an empty total of a column the query explains. */
export function queryWhyBlank(column: string, q: QueryColumn): string {
  if (q.from) {
    return `Not totalled: ${column} is ${q.from} in the query, an average or a rate, which does not add up across rows`;
  }
  if (q.kind === "distinct") {
    return `Not totalled: the query computes ${column} by counting distinct values, and one value can count in several rows`;
  }
  const how = q.kind === "ratio" ? "as a ratio" : `with ${q.fn ?? "an aggregate"}`;
  return `Not totalled: the query computes ${column} ${how}, which does not add up across rows`;
}
