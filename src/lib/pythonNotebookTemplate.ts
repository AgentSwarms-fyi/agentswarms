// Cell model + starter cells for user-authored notebooks.
//
// A new notebook opens lean: its Libraries cell (pandas, NumPy and the
// AgentSwarms helper picked), a title, and an empty cell to start in. The
// framework walkthroughs that used to fill every new notebook are the
// samples, one click away under Learn by example.
import { DEFAULT_LIBRARIES, librariesCode } from "@/lib/notebookLibraries";
import type { NotebookCellKind } from "@/utils/git/notebookSource";

export type PyCell = {
  id: string;
  type: NotebookCellKind;
  source: string;
  /** A SQL cell's result name (src/lib/notebookSqlCell.ts). */
  name?: string;
  /** Where a SQL cell runs: lakehouse, notebook or connection:<name>. */
  dataSource?: string;
};

function cell(type: PyCell["type"], source: string): PyCell {
  return { id: crypto.randomUUID(), type, source };
}

/** A Libraries cell with these libraries picked. */
export function librariesCell(
  libraries: string[] = DEFAULT_LIBRARIES,
  packages: string[] = [],
): PyCell {
  return cell("libraries", librariesCode(libraries, packages));
}

export function newPythonNotebookCells(): PyCell[] {
  return [
    librariesCell(),
    cell(
      "markdown",
      `# Untitled notebook

What this notebook is for, in a line or two. Pick libraries above; they are imported when the kernel starts. A SQL cell's result is a frame under its name (\`df1\` below) for the Python cells after it.`,
    ),
    { ...cell("sql", ""), name: "df1", dataSource: "lakehouse" },
    cell("code", ""),
  ];
}
