// Streamlit in a notebook cell: which cells run as Streamlit, the Python they
// run as, and the tree the page draws (2026-12-16).
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { cellCode, notebookCode, picksStreamlit } from "@/lib/notebookEntrypoint";
import { librariesCode } from "@/lib/notebookLibraries";
import { pickMime } from "@/lib/notebookOutput";
import {
  STREAMLIT_MIME,
  streamlitCellCode,
  streamlitTree,
  usesStreamlit,
} from "@/lib/notebookStreamlit";

const APP = 'n = st.slider("How many", 0, 10, 3)\nst.metric("Doubled", n * 2)';

describe("which cells run as Streamlit", () => {
  it("a cell that calls st.* in a notebook that picks Streamlit, or imports it", () => {
    expect(usesStreamlit(APP, true)).toBe(true);
    expect(usesStreamlit(`import streamlit as st\n${APP}`, false)).toBe(true);
    // Not picked, not imported: `st` is someone else's name.
    expect(usesStreamlit(APP, false)).toBe(false);
    // No st.* call at all, or one inside another name.
    expect(usesStreamlit("best.fit(x)\nfirst.st(1)", true)).toBe(false);
    expect(usesStreamlit("x = 1", true)).toBe(false);
  });

  it("runs through the in-kernel runner, keyed by the cell", () => {
    const code = cellCode({ id: "c-1", type: "code", source: APP }, { streamlit: true });
    expect(code.split("\n")[0]).toBe("import agentswarms_streamlit as _as_st");
    expect(code).toContain('"c-1")');
    expect(cellCode({ id: "c-1", type: "code", source: APP })).toBe(APP);
  });

  it("does so in a batch run too, when the Libraries cell picks Streamlit", () => {
    const cells = [
      { id: "l", type: "libraries", source: librariesCode(["streamlit"], []) },
      { id: "c-1", type: "code", source: APP },
    ];
    expect(picksStreamlit(cells)).toBe(true);
    expect(notebookCode(cells)).toContain("_as_st.run(");
    const without = [{ ...cells[0], source: librariesCode(["pandas"], []) }, cells[1]];
    expect(notebookCode(without)).not.toContain("_as_st.run(");
  });

  it("is Python that holds the script and the changed widgets exactly", () => {
    const probe = spawnSync("python", ["-c", "print(1)"], { encoding: "utf8" });
    if (probe.status !== 0) {
      console.warn("[notebookStreamlit] no local python: the Python check is SKIPPED");
      return;
    }
    const source = `${APP}\nst.write("""quoted "x" \\\\ back""")`;
    const widgets = { "$$ID-abc-n": 7, other: ["a", 'b"c'], flag: true, none: null };
    const code = streamlitCellCode({ id: 'cell "1"', source }, widgets);
    const script = String.raw`
import ast, json, sys
tree = ast.parse(sys.stdin.read())
call = tree.body[1].value
src = ast.literal_eval(call.args[0])
key = ast.literal_eval(call.args[1])
w = call.keywords[0].value  # __import__("json").loads("...")
widgets = json.loads(ast.literal_eval(w.args[0]))
print(json.dumps([src, key, widgets]))
`;
    const res = spawnSync("python", ["-I", "-c", script], { input: code, encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual([source, 'cell "1"', widgets]);
  });
});

describe("the tree the page draws", () => {
  it("is drawn before any other representation", () => {
    expect(pickMime({ [STREAMLIT_MIME]: { main: [] }, "text/plain": "<Streamlit>" })).toBe(
      STREAMLIT_MIME,
    );
  });

  it("reads the tree and refuses what is not one", () => {
    expect(streamlitTree({ version: 1, main: [{ t: "title", body: "Hi" }] })).toEqual({
      version: 1,
      main: [{ t: "title", body: "Hi" }],
      sidebar: [],
    });
    expect(streamlitTree({ main: "x" })).toBeNull();
    expect(streamlitTree(null)).toBeNull();
  });
});
