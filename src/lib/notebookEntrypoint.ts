import { parseLibrariesCode } from "@/lib/notebookLibraries";
import { sqlCellCode } from "@/lib/notebookSqlCell";
import { streamlitCellCode, usesStreamlit } from "@/lib/notebookStreamlit";

/**
 * Whether a notebook defines the function a published key calls (R675).
 *
 * FOUND READING THE PUBLISHING GUIDE AGAINST batch_runner.py. A run looks the
 * key's entrypoint up in the notebook's namespace and, when nothing has that
 * name, returns None: the caller got 200 with `result: null` and no word that
 * the function it named does not exist. The dialog fills in `entrypoint`, so
 * a notebook published without defining one answered every call that way.
 * The runner is shared with ETL, ML and Spark runs, where code at top level
 * with no entrypoint is a working pipeline, so the check is made here, before
 * a published run starts, and in the dialog as the name is typed.
 *
 * Errs towards "defined": a name made in a way this does not read (setattr,
 * exec) is let through, and the run behaves as it always did.
 */

/**
 * A notebook's parameters cell: a Python cell that begins `# parameters`,
 * holding the parameters with their defaults. In a batch run the caller's
 * values replace them right after it (agentswarms.apply_parameters).
 */
export function isParametersCell(cell: { type: string; source: string }): boolean {
  return cell.type === "code" && /^\s*#\s*parameters\b/i.test(cell.source);
}

const APPLY_PARAMETERS = "import agentswarms as _as_params\n_as_params.apply_parameters(globals())";

/** Cell kinds whose source is Python the runner executes. */
const RUNS_AS_CODE = new Set(["code", "libraries"]);

/**
 * The Python one cell runs as: its own source, a SQL cell's call, or a
 * Streamlit cell's run through the in-kernel runner (`streamlit`: the
 * notebook picks Streamlit in its Libraries cell).
 */
export function cellCode(
  cell: { id?: string; type: string; source: string; name?: string; dataSource?: string },
  opts: { streamlit?: boolean } = {},
): string {
  if (cell.type === "sql") return sqlCellCode(cell);
  if (cell.type === "code" && usesStreamlit(cell.source, !!opts.streamlit)) {
    return streamlitCellCode(cell);
  }
  // Interactive runs have no inputs, so this changes nothing there.
  if (isParametersCell(cell)) return `${cell.source}\n${APPLY_PARAMETERS}`;
  return cell.source;
}

/** Whether a notebook's Libraries cell picks Streamlit. */
export function picksStreamlit(cells: unknown): boolean {
  if (!Array.isArray(cells)) return false;
  const libs = cells.find(
    (c): c is { type: string; source: string } =>
      !!c && typeof c === "object" && (c as { type?: unknown }).type === "libraries",
  );
  return !!libs && parseLibrariesCode(String(libs.source ?? "")).libraries.includes("streamlit");
}

/**
 * The code the runner executes: the Libraries cell's imports and every code
 * cell, in order, so a batch run (a workflow step, a published call) starts
 * with the same libraries as the notebook does on the page.
 */
export function notebookCode(cells: unknown): string {
  if (!Array.isArray(cells)) return "";
  const streamlit = picksStreamlit(cells);
  return cells
    .filter(
      (c): c is { type: string; source: string } =>
        !!c &&
        typeof c === "object" &&
        (RUNS_AS_CODE.has(String((c as { type?: unknown }).type)) ||
          (c as { type?: unknown }).type === "sql") &&
        typeof (c as { source?: unknown }).source === "string",
    )
    .map((c) => cellCode(c, { streamlit }))
    .join("\n\n");
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * True when `code` defines `name` by a def, a class, an assignment or an
 * import, at any indentation. False for a name that cannot be a Python
 * identifier, since the runner could never find one.
 */
export function definesName(code: string, name: string): boolean {
  const n = name.trim();
  if (!IDENTIFIER.test(n)) return false;
  const id = escapeRe(n);
  const forms = [
    // def name( / async def name(
    new RegExp(`^[ \\t]*(?:async[ \\t]+)?def[ \\t]+${id}[ \\t]*\\(`, "m"),
    // class name
    new RegExp(`^[ \\t]*class[ \\t]+${id}\\b`, "m"),
    // name = …, name: T = …, name, other = … (not ==)
    new RegExp(`^[ \\t]*(?:[A-Za-z_][\\w]*[ \\t]*,[ \\t]*)*${id}[ \\t]*(?::[^=\\n]*)?=(?!=)`, "m"),
    // from x import name / import x as name / from x import a as name
    new RegExp(`^[ \\t]*(?:from[ \\t]+[\\w.]+[ \\t]+)?import[ \\t][^\\n#]*\\b${id}\\b`, "m"),
  ];
  return forms.some((re) => re.test(code));
}

/** What a call is told when the key names a function the notebook lacks. */
export function entrypointMissingMessage(name: string): string {
  return (
    `This notebook defines no function named '${name}', the entrypoint this key calls. ` +
    `Define it in a cell (async def ${name}(inputs): …), or make a key with no entrypoint ` +
    `to run the notebook top to bottom.`
  );
}
