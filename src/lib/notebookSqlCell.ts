// A notebook's SQL cell: SQL its owner writes, run where they choose, its
// result a pandas frame under the cell's name for the cells after it.
//
// A SQL cell runs in the kernel, as Python: `orders = agentswarms.sql(...)`.
// So it runs the same way on the page, in a workflow step and in a published
// call, and a file (a committed .py, a .ipynb) holds it as code any Python
// with the helper can run. Where it runs:
//
//   lakehouse            the lakehouse, as its owner (the default)
//   notebook             DuckDB over the notebook's own frames, by name
//   connection:<name>    one of the owner's connections, read-only
//
// `{{name}}` in the SQL brings in a Python variable as a quoted literal, and
// `{{name | ident}}` as a quoted identifier: the kernel does that
// (agentswarms.interpolate), so a value can never become SQL of its own.
//
// Pure: no React, no network.

export type SqlDataSource = "lakehouse" | "notebook" | `connection:${string}`;

export const DEFAULT_SQL_SOURCE: SqlDataSource = "lakehouse";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

// Python's keywords and the names a cell must not take over.
const RESERVED = new Set([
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
  // What the notebook's own code relies on.
  "agentswarms",
  "pd",
  "np",
  "pl",
  "plt",
  "alt",
  "px",
  "go",
  "st",
  "sns",
  "sm",
  "duckdb",
]);

/** Why a result name cannot be used, or null when it can. */
export function sqlNameProblem(name: string): string | null {
  if (!name) return "Name the result, for example orders";
  if (!IDENT.test(name)) {
    return "A name is letters, digits and _, starting with a letter or _, at most 60 characters";
  }
  if (RESERVED.has(name) || name.startsWith("_")) {
    return `${name} is taken: Python, or a library the notebook imports, uses it`;
  }
  return null;
}

/** A free result name for a new SQL cell: df1, df2… not already a cell's. */
export function nextSqlName(taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i++) if (!used.has(`df${i}`)) return `df${i}`;
}

/** The source as the page names it. */
export function describeSqlSource(source: string | undefined): string {
  const s = source || DEFAULT_SQL_SOURCE;
  if (s === "lakehouse") return "Lakehouse";
  if (s === "notebook") return "Notebook data";
  if (s.startsWith("connection:")) return s.slice("connection:".length);
  return s;
}

export function validSqlSource(source: unknown): source is SqlDataSource {
  return (
    source === "lakehouse" ||
    source === "notebook" ||
    (typeof source === "string" &&
      source.startsWith("connection:") &&
      source.length > "connection:".length &&
      source.length <= 220 &&
      !/[\r\n\0]/.test(source))
  );
}

/** A Python triple-quoted literal holding `sql` exactly. */
export function pyTriple(sql: string): string {
  return `"""${sql.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"""`;
}

function unTriple(body: string): string {
  return body.replace(/\\(["\\])/g, "$1");
}

const HELPER = "_agentswarms";

/** The Python a SQL cell runs: its result under its name, shown as a table. */
export function sqlCellCode(cell: { source: string; name?: string; dataSource?: string }): string {
  const name = cell.name && !sqlNameProblem(cell.name) ? cell.name : "df";
  const source = validSqlSource(cell.dataSource) ? cell.dataSource : DEFAULT_SQL_SOURCE;
  return [
    `import agentswarms as ${HELPER}`,
    `${name} = ${HELPER}.sql(${pyTriple(cell.source)}, source=${JSON.stringify(source)})`,
    name,
  ].join("\n");
}

const COMPILED = new RegExp(
  String.raw`^import agentswarms as ${HELPER}\n([A-Za-z_][A-Za-z0-9_]*) = ${HELPER}\.sql\("""([\s\S]*)""", source=("(?:[^"\\]|\\.)*")\)\n\1\s*$`,
);

/** A SQL cell back from its Python (a file read in), or null when the code is not one. */
export function parseSqlCellCode(
  code: string,
): { source: string; name: string; dataSource: SqlDataSource } | null {
  const m = COMPILED.exec(code.replace(/\r\n/g, "\n"));
  if (!m) return null;
  let dataSource: unknown;
  try {
    dataSource = JSON.parse(m[3]);
  } catch {
    return null;
  }
  if (!validSqlSource(dataSource) || sqlNameProblem(m[1])) return null;
  return { source: unTriple(m[2]), name: m[1], dataSource };
}
