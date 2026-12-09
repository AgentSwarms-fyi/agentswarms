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

/** The code the runner executes: every code cell, in order. */
export function notebookCode(cells: unknown): string {
  if (!Array.isArray(cells)) return "";
  return cells
    .filter(
      (c): c is { type: string; source: string } =>
        !!c &&
        typeof c === "object" &&
        (c as { type?: unknown }).type === "code" &&
        typeof (c as { source?: unknown }).source === "string",
    )
    .map((c) => c.source)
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
