// A notebook's assistant: what it is told, and the cells it proposes.
//
// It is told the data it may use (the lakehouse tables and columns the
// person may read, their connections), the notebook (its cells, its picked
// libraries) and the kernel (the frames it holds now, with their columns), so
// it writes SQL and Python against names that exist. It answers with typed
// code blocks, one per cell, which the page turns into cells to insert:
//
//   ```sql name=orders source=lakehouse      a SQL cell, its result `orders`
//   ```python                                 a Python cell
//   ```markdown                               a note
//
// Nothing it proposes runs until the person clicks.
//
// Pure: no React, no network.
import { describeSqlSource, sqlNameProblem, validSqlSource } from "@/lib/notebookSqlCell";
import { parseLibrariesCode, libraryByKey } from "@/lib/notebookLibraries";

export type EstateForPrompt = {
  tables: { table: string; columns: string }[];
  moreTables: number;
  connections: { name: string; provider: string; owned: boolean }[];
  problems: string[];
};

export type FrameInfo = { name: string; rows: number; columns: string[] };

export type CellForPrompt = {
  type: string;
  source: string;
  name?: string;
  dataSource?: string;
  /** The cell's last error, when it has one. */
  error?: string | null;
};

/** Characters of one cell, and of all of them, that go to the model. */
const CELL_CHARS = 1500;
const CELLS_CHARS = 12000;

function clip(text: string, max: number): string {
  return text.length <= max
    ? text
    : `${text.slice(0, max)}\n… (${text.length - max} more characters)`;
}

/** The system prompt: the rules of the notebook, and what is in it and around it. */
export function assistantSystemPrompt(args: {
  estate: EstateForPrompt | null;
  cells: CellForPrompt[];
  frames: FrameInfo[] | null;
}): string {
  const libs = args.cells.find((c) => c.type === "libraries");
  const picked = libs ? parseLibrariesCode(libs.source).libraries : [];
  const imported = picked.flatMap((k) => libraryByKey(k)?.imports ?? []).join("; ");
  const lines: string[] = [
    "You help someone build an AgentSwarms notebook: a Python kernel with SQL cells, run as them.",
    "Answer in a sentence or two, then give the cells to add, each as its own fenced code block:",
    "- ```python for a Python cell. The Libraries cell already imports: " +
      (imported || "nothing") +
      ". Reach data with agentswarms.lake.sql(...), agentswarms.lake.table('schema.table'), agentswarms.lake.write(df, 'schema.table', mode='append'|'replace'|'upsert', key=[...]) and agentswarms.connection('name').sql(...).",
    '- ```sql name=<result_name> source=<lakehouse|notebook|connection:NAME> for a SQL cell. Quote a connection name with spaces: source="connection:Sales DB". Its result becomes a pandas frame named <result_name> for later cells. source=notebook queries the kernel\'s frames by their names with DuckDB. Write {{var}} to use a Python value.',
    "- ```markdown for a note.",
    "For example:\n```sql name=monthly source=notebook\nSELECT month, sum(amount) AS total FROM sales GROUP BY month\n```\n```python\nalt.Chart(monthly).mark_line().encode(x='month', y='total')\n```",
    "A SQL cell's result is a frame under its name: use that name in later Python cells. To query the notebook's frames from Python, use agentswarms.sql('...', source='notebook'); agentswarms.lake.sql runs on the lakehouse only, which does not hold the notebook's frames.",
    "Use only the tables, columns, connections and frames listed below; never invent a name. If what is asked needs something that is not listed, say so instead of guessing.",
    "With Streamlit picked, a Python cell that calls st.* draws an interactive app in the cell.",
    "Charts: altair or plotly express draw interactively; matplotlib draws a figure.",
    "Keep each cell short and runnable on its own after the cells before it.",
  ];
  const e = args.estate;
  if (e) {
    lines.push(
      "",
      `Lakehouse tables the person may read (${e.tables.length}${e.moreTables ? `, and ${e.moreTables} more not listed` : ""}):`,
    );
    if (e.tables.length) {
      for (const t of e.tables) lines.push(`- ${t.table}: ${t.columns}`);
    } else {
      lines.push("- (none)");
    }
    lines.push("", "Connections:");
    if (e.connections.length) {
      for (const c of e.connections) {
        lines.push(`- ${c.name} (${c.provider}${c.owned ? "" : ", shared with them: read only"})`);
      }
    } else {
      lines.push("- (none)");
    }
    for (const p of e.problems) lines.push(`Note: ${p}`);
  } else {
    lines.push("", "The data the person may use could not be read; ask them which tables to use.");
  }
  lines.push("", "Frames in the kernel now:");
  if (args.frames === null) {
    lines.push("- (the kernel is not running; earlier cells have not run yet)");
  } else if (!args.frames.length) {
    lines.push("- (none)");
  } else {
    for (const f of args.frames) {
      lines.push(`- ${f.name} (${f.rows} rows): ${f.columns.join(", ")}`);
    }
  }
  lines.push("", "The notebook's cells, in order:");
  let used = 0;
  args.cells.forEach((c, i) => {
    if (used > CELLS_CHARS) return;
    const head =
      c.type === "sql"
        ? `#${i + 1} SQL, result ${c.name ?? "?"}, on ${describeSqlSource(c.dataSource)}:`
        : c.type === "libraries"
          ? `#${i + 1} Libraries: ${picked.join(", ") || "none"}`
          : `#${i + 1} ${c.type === "code" ? "Python" : "Markdown"}:`;
    const body = c.type === "libraries" ? "" : clip(c.source, CELL_CHARS);
    const err = c.error
      ? `\n(last run failed: ${clip(c.error.split("\n").slice(-3).join(" "), 400)})`
      : "";
    const text = `${head}${body ? `\n${body}` : ""}${err}`;
    used += text.length;
    lines.push(text);
  });
  return lines.join("\n");
}

/**
 * Python that prints the kernel's frames as JSON: their names, row counts and
 * columns with types. Run quietly by the page before an ask; it reads, it
 * changes nothing, and it names nothing of its own in the kernel.
 */
export const FRAMES_PROBE = [
  "print('@@FRAMES@@' + __import__('json').dumps([",
  "    {'name': _k, 'rows': int(_v.shape[0]),",
  "     'columns': [str(_c) + ' ' + str(_t) for _c, _t in list(zip(_v.columns, getattr(_v, 'dtypes', [])))[:40]]}",
  "    for _k, _v in list(globals().items())",
  "    if not _k.startswith('_') and type(_v).__name__ == 'DataFrame'",
  "][:40]))",
].join("\n");

/** The frames the probe printed, or null when it printed nothing usable. */
export function parseFramesProbe(stdout: string): FrameInfo[] | null {
  const at = stdout.lastIndexOf("@@FRAMES@@");
  if (at < 0) return null;
  try {
    const raw = JSON.parse(
      stdout
        .slice(at + "@@FRAMES@@".length)
        .trim()
        .split("\n")[0],
    ) as unknown;
    if (!Array.isArray(raw)) return null;
    return raw
      .filter(
        (f): f is FrameInfo =>
          !!f &&
          typeof f === "object" &&
          typeof (f as FrameInfo).name === "string" &&
          typeof (f as FrameInfo).rows === "number" &&
          Array.isArray((f as FrameInfo).columns),
      )
      .map((f) => ({ name: f.name, rows: f.rows, columns: f.columns.map(String) }));
  } catch {
    return null;
  }
}

/** A cell the assistant proposes. */
export type ProposedCell =
  | { type: "code"; source: string }
  | { type: "markdown"; source: string }
  | { type: "sql"; source: string; name: string; dataSource: string };

const FENCE = /```([^\n`]*)\n([\s\S]*?)```/g;

/**
 * The attributes of a fence's info string: `sql name=orders source=lakehouse`.
 * Forgiving of how a model writes them: `result=` for name, `on=` for source,
 * and a bare value's trailing comma or quote dropped (`name=orders,` read as
 * `orders`, where it used to fall back to df1).
 */
function attributes(info: string): Record<string, string> {
  const out: Record<string, string> = {};
  const alias: Record<string, string> = { result: "name", on: "source" };
  for (const m of info.matchAll(/(\w+)\s*=\s*("([^"]*)"|'([^']*)'|(\S+))/g)) {
    const key = alias[m[1].toLowerCase()] ?? m[1].toLowerCase();
    const bare = m[5]?.replace(/[,;"'`)]+$/, "");
    out[key] = m[3] ?? m[4] ?? bare ?? "";
  }
  return out;
}

/**
 * The cells in a reply, in order. A SQL block with no usable name gets the
 * next free one; one with no source runs on the lakehouse. Blocks in other
 * languages (a shell command, JSON) are not cells and are left as text.
 */
export function parseProposedCells(
  reply: string,
  takenNames: Iterable<string> = [],
): ProposedCell[] {
  const taken = new Set(takenNames);
  const cells: ProposedCell[] = [];
  for (const m of reply.matchAll(FENCE)) {
    const info = m[1].trim();
    const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";
    const source = m[2].replace(/\s+$/, "");
    if (!source.trim()) continue;
    if (lang === "python" || lang === "py") {
      cells.push({ type: "code", source });
    } else if (lang === "markdown" || lang === "md") {
      cells.push({ type: "markdown", source });
    } else if (lang === "sql") {
      const attrs = attributes(info);
      // The name it chose, unless Python refuses it or another cell has it
      // (`takenNames` leaves out a cell being fixed, which keeps its own).
      let name =
        attrs.name && !sqlNameProblem(attrs.name) && !taken.has(attrs.name) ? attrs.name : "";
      if (!name) {
        let i = 1;
        while (taken.has(`df${i}`)) i++;
        name = `df${i}`;
      }
      taken.add(name);
      const dataSource = validSqlSource(attrs.source) ? attrs.source : "lakehouse";
      cells.push({ type: "sql", source, name, dataSource });
    }
  }
  return cells;
}

/** The ask a failed cell's "Fix with AI" starts with. */
export function fixPrompt(cell: CellForPrompt, index: number): string {
  const kind = cell.type === "sql" ? "SQL" : "Python";
  return [
    `Cell #${index + 1} (${kind}) failed. Fix it: give the corrected cell as one code block, and say in a line what was wrong.`,
    "",
    "```" +
      (cell.type === "sql"
        ? `sql name=${cell.name ?? "df"} source=${cell.dataSource ?? "lakehouse"}`
        : "python"),
    cell.source,
    "```",
    "",
    "The error:",
    "```",
    clip(cell.error ?? "", 3000),
    "```",
  ].join("\n");
}
