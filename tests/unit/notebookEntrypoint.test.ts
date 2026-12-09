// R675: a published notebook whose key names a function it does not define.
//
// FOUND READING THE PUBLISHING GUIDE AGAINST batch_runner.py. The runner looks
// the key's entrypoint up and, finding nothing, returns None: the caller got
// 200 with `result: null`, the same answer as a function that returned
// nothing. The Publish dialog fills in `entrypoint`, so a notebook published
// without one answered every call that way. The guide also promised that an
// empty entrypoint returns the last expression; the runner returns nothing.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { definesName, entrypointMissingMessage, notebookCode } from "@/lib/notebookEntrypoint";

describe("definesName", () => {
  it("finds a def, async or not, at any indentation", () => {
    expect(definesName("async def entrypoint(inputs):\n    return 1", "entrypoint")).toBe(true);
    expect(definesName("def entrypoint (inputs):\n    pass", "entrypoint")).toBe(true);
    expect(definesName("try:\n    def handler(x):\n        pass\nexcept: pass", "handler")).toBe(
      true,
    );
  });

  it("finds an assignment, a class or an import of the name", () => {
    expect(definesName("entrypoint = make_handler()", "entrypoint")).toBe(true);
    expect(definesName("entrypoint: Callable = run", "entrypoint")).toBe(true);
    expect(definesName("a, entrypoint = pair()", "entrypoint")).toBe(true);
    expect(definesName("class entrypoint:\n    pass", "entrypoint")).toBe(true);
    expect(definesName("from jobs import entrypoint", "entrypoint")).toBe(true);
    expect(definesName("from jobs import run as entrypoint", "entrypoint")).toBe(true);
  });

  it("is not fooled by a call, a comparison, a comment or a longer name", () => {
    expect(definesName("result = entrypoint(inputs)", "entrypoint")).toBe(false);
    expect(definesName("if entrypoint == 1: pass", "entrypoint")).toBe(false);
    expect(definesName("# def entrypoint(inputs):", "entrypoint")).toBe(false);
    expect(definesName("def entrypoint_v2(inputs): pass", "entrypoint")).toBe(false);
    expect(definesName("my_entrypoint = 1", "entrypoint")).toBe(false);
    expect(definesName("import os  # entrypoint", "entrypoint")).toBe(false);
  });

  it("a name that cannot be a Python identifier is never defined", () => {
    expect(definesName("def run(x): pass", "my func")).toBe(false);
    expect(definesName("def run(x): pass", "")).toBe(false);
    expect(definesName("def a(x): pass", "a.b")).toBe(false);
  });
});

describe("notebookCode", () => {
  it("joins the code cells as the runner is given them", () => {
    const cells = [
      { type: "markdown", source: "# def entrypoint(x):" },
      { type: "code", source: "import os" },
      { type: "code", source: "async def entrypoint(inputs):\n    return {}" },
      null,
      { type: "code", source: 3 },
    ];
    expect(notebookCode(cells)).toBe("import os\n\nasync def entrypoint(inputs):\n    return {}");
    expect(notebookCode("nope")).toBe("");
    // A heading in a markdown cell is not code the runner sees.
    expect(definesName(notebookCode(cells.slice(0, 2)), "entrypoint")).toBe(false);
  });

  it("is what the runner's source route serves", () => {
    const src = readFileSync("src/routes/api/notebook.runtime.source.ts", "utf8");
    expect(src).toContain("const code = notebookCode(nb.cells);");
  });
});

describe("a published run", () => {
  const RUN = readFileSync("src/routes/api/notebook.run.ts", "utf8").replace(/\s+/g, " ");

  it("is refused before a sandbox starts when the entrypoint is not defined", () => {
    const check = RUN.indexOf("if (!definesName(notebookCode(nb.cells), key.entrypoint))");
    expect(check).toBeGreaterThan(-1);
    expect(RUN).toContain(
      '{ error: "entrypoint_missing", message: entrypointMissingMessage(key.entrypoint) }, 422,',
    );
    // Before the usage count and the session start, after the limits.
    expect(check).toBeGreaterThan(RUN.indexOf("if (capped) return json(capped, 429);"));
    expect(check).toBeLessThan(RUN.indexOf('.from("notebook_api_keys") .update({'));
    expect(check).toBeLessThan(RUN.indexOf("await startSession({"));
    // Read as the owner's notebook only.
    expect(RUN).toContain('.eq("id", key.notebook_id) .eq("user_id", key.user_id)');
  });

  it("says what to do, in words", () => {
    expect(entrypointMissingMessage("handler")).toBe(
      "This notebook defines no function named 'handler', the entrypoint this key calls. " +
        "Define it in a cell (async def handler(inputs): …), or make a key with no entrypoint " +
        "to run the notebook top to bottom.",
    );
  });
});

describe("the dialog and the guide", () => {
  it("the dialog warns as the name is typed", () => {
    const dialog = readFileSync("src/components/notebooks/PublishNotebookDialog.tsx", "utf8");
    expect(dialog).toMatch(/!definesName\(code, entrypoint\)/);
    expect(dialog).toContain("This notebook defines no function named");
    const page = readFileSync("src/routes/_authenticated/notebooks.py.$pyNotebookId.tsx", "utf8");
    expect(page).toContain("code={cells ? notebookCode(cells) : undefined}");
  });

  it("the guide no longer promises the last expression", () => {
    const guide = readFileSync("src/routes/docs.notebooks_.publishing.tsx", "utf8");
    expect(guide).not.toContain("return the last expression");
    expect(guide).toContain("the result is then null");
    expect(guide).toContain("entrypoint_missing");
  });
});
