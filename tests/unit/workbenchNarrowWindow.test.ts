// The Workbench on a narrow window.
//
// THE EDITOR WAS 96px WIDE AT 1024x768. The Workbench is three columns: the
// Database explorer (16rem), the SQL editor with its results, and the BI agent
// panel (26rem). Both side panels had fixed widths and the editor took what was
// left. With the app menu open, 1024px leaves the Workbench 768px, so:
//
//     768 - 256 (explorer) - 416 (agent) = 96px of editor
//
// The source picker read "Loc", the header "SQL ed", and the placeholder query
// wrapped one word per line. At 1280 it is 352px, which is fine.
//
// Now a side panel sits beside the editor only while the editor keeps 20rem; one
// that does not fit is closed until asked for and then floats over the editor.
// What decides that is a function, tested here as behaviour. There is no DOM
// renderer in this suite (see workbenchToolbar.test.ts), so the page's wiring is
// pinned from its source; the geometry was driven in the browser at 1024x768,
// 1280x800 and full desktop width.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_PX,
  EDITOR_MIN_PX,
  EXPLORER_PX,
  EXPLORER_RAIL_PX,
  readExplorerOpen,
  workbenchFit,
  writeExplorerOpen,
} from "@/lib/workbenchPanel";

const src = readFileSync("src/routes/_authenticated/data-sql.tsx", "utf8");

/** The editor column's width, as the flex row lays it out. */
const editorWidth = (width: number, explorerOpen: boolean) => {
  const fit = workbenchFit(width, explorerOpen);
  const left = explorerOpen && fit.explorerBeside ? EXPLORER_PX : EXPLORER_RAIL_PX;
  return width - left - (fit.agentBeside ? AGENT_PX : 0);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what fits beside the editor", () => {
  it("matches the widths the page draws", () => {
    // w-64, w-10, w-[26rem]: if a class changes, these must change with it.
    expect(EXPLORER_PX).toBe(16 * 16);
    expect(EXPLORER_RAIL_PX).toBe(2.5 * 16);
    expect(AGENT_PX).toBe(26 * 16);
    expect(src).toContain("className={`w-64 shrink-0 border-r");
    expect(src).toContain("flex w-10 shrink-0 flex-col");
    expect(src).toContain("className={`w-[26rem] shrink-0 border-l");
  });

  it("is the desktop layout until the width is known", () => {
    // The first paint, and a Workbench hidden behind the Catalog (it measures 0).
    for (const w of [0, Number.NaN, -1]) {
      expect(workbenchFit(w, true)).toEqual({ explorerBeside: true, agentBeside: true });
    }
  });

  it("does not squeeze the editor at 1024 with the app menu open", () => {
    // The reported case: 768px of Workbench.
    expect(workbenchFit(768, true)).toEqual({ explorerBeside: true, agentBeside: false });
    expect(editorWidth(768, true)).toBe(512);
  });

  it("leaves 1280 and wider exactly as it was", () => {
    // 1280 with the app menu open is 1024px of Workbench: three columns, 352px editor.
    expect(workbenchFit(1024, true)).toEqual({ explorerBeside: true, agentBeside: true });
    expect(editorWidth(1024, true)).toBe(352);
    expect(workbenchFit(1920 - 256, true)).toEqual({ explorerBeside: true, agentBeside: true });
  });

  it("puts the agent beside the editor exactly when the editor keeps its minimum", () => {
    const edge = EXPLORER_PX + EDITOR_MIN_PX + AGENT_PX;
    expect(workbenchFit(edge, true).agentBeside).toBe(true);
    expect(workbenchFit(edge - 1, true).agentBeside).toBe(false);
    for (let w = 400; w <= 2000; w += 7) {
      for (const open of [true, false]) {
        const fit = workbenchFit(w, open);
        if (fit.agentBeside) expect(editorWidth(w, open)).toBeGreaterThanOrEqual(EDITOR_MIN_PX);
      }
    }
  });

  it("makes room for the agent when the explorer is folded away", () => {
    // 1024 with the app menu folded: about 976px of Workbench.
    expect(workbenchFit(976, true).agentBeside).toBe(false);
    expect(workbenchFit(976, false).agentBeside).toBe(true);
    expect(editorWidth(976, false)).toBe(520);
  });

  it("floats the explorer too when even it leaves the editor too little", () => {
    expect(workbenchFit(EXPLORER_PX + EDITOR_MIN_PX, true).explorerBeside).toBe(true);
    expect(workbenchFit(EXPLORER_PX + EDITOR_MIN_PX - 1, true)).toEqual({
      explorerBeside: false,
      agentBeside: false,
    });
    expect(editorWidth(500, true)).toBe(460);
  });
});

describe("remembering the explorer", () => {
  const browser = (stored: Record<string, string> = {}) => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => stored[k] ?? null,
        setItem: (k: string, v: string) => {
          stored[k] = v;
        },
      },
    });
    return stored;
  };

  it("is open for anyone who has not chosen, and on the server", () => {
    expect(readExplorerOpen()).toBe(true);
    browser();
    expect(readExplorerOpen()).toBe(true);
  });

  it("keeps the choice apart from the agent panel's", () => {
    const stored = browser();
    writeExplorerOpen(false);
    expect(readExplorerOpen()).toBe(false);
    expect(Object.keys(stored)).toEqual(["agentswarms.workbench_explorer"]);
    writeExplorerOpen(true);
    expect(readExplorerOpen()).toBe(true);
  });

  it("does not break a browser that refuses storage", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    expect(readExplorerOpen()).toBe(true);
    expect(() => writeExplorerOpen(false)).not.toThrow();
  });
});

describe("the page", () => {
  const between = (from: string, to: string) => {
    const a = src.indexOf(from);
    expect(a, `${from} was not found`).toBeGreaterThan(0);
    const b = src.indexOf(to, a);
    expect(b, `${to} was not found after ${from}`).toBeGreaterThan(a);
    return src.slice(a, b);
  };

  it("measures the Workbench itself, so an open app menu counts", () => {
    expect(src).toContain("ref={workbenchRef}");
    expect(src).toContain("new ResizeObserver(measure)");
    expect(src).toContain("const fit = workbenchFit(workbenchWidth, explorerOpen);");
  });

  it("keeps the last width while the Workbench is hidden behind the Catalog", () => {
    expect(between("const measure = () =>", "measure();")).toMatch(
      /if \(w > 0\) setWorkbenchWidth/,
    );
  });

  it("does not write a narrow window's closed panel over the desktop choice", () => {
    const agent = between("const toggleAgentPanel = () => {", "const toggleExplorer");
    const float = agent.slice(0, agent.indexOf("return;"));
    expect(float).toContain("setAgentFloatOpen(!agentFloatOpen)");
    expect(float).not.toContain("writeAgentPanelOpen");
    const explorer = between("const toggleExplorer = () => {", "};\n");
    expect(explorer.slice(0, explorer.indexOf("return;"))).not.toContain("writeExplorerOpen");
  });

  it("starts a narrow window with the panels closed", () => {
    expect(src).toContain("const [agentFloatOpen, setAgentFloatOpen] = useState(false);");
    expect(src).toContain("const [explorerFloatOpen, setExplorerFloatOpen] = useState(false);");
    expect(src).toMatch(/if \(fit\.agentBeside\) setAgentFloatOpen\(false\);/);
    expect(src).toMatch(/if \(fit\.explorerBeside\) setExplorerFloatOpen\(false\);/);
  });

  it("floats one panel at a time", () => {
    const agent = between("const toggleAgentPanel = () => {", "const toggleExplorer");
    expect(agent).toContain("setExplorerFloatOpen(false);");
    const explorer = between("const toggleExplorer = () => {", "};\n");
    expect(explorer).toContain("setAgentFloatOpen(false);");
  });

  it("floats over the editor rather than taking its width", () => {
    expect(src).toMatch(/const FLOATING_PANEL =\s*"absolute inset-y-0 z-30/);
    expect(src).toContain('${agentFloating ? FLOATING_PANEL + " right-0" : ""}');
    expect(src).toContain('${explorerFloating ? FLOATING_PANEL + " left-0" : ""}');
  });

  it("gives a floating agent panel its own way out, since it covers the editor's", () => {
    const header = between('id="workbench-agent-panel"', "<TabsContent");
    expect(header).toMatch(/\{agentFloating && \(\s*<Button/);
    expect(header).toContain('aria-label="Hide BI agent and SQL chat"');
  });

  it("takes focus only while floating, so a wide window behaves as before", () => {
    expect(src).toContain("tabIndex={agentFloating ? -1 : undefined}");
    expect(src).toContain("tabIndex={explorerFloating ? -1 : undefined}");
  });

  it("closes a floating panel with Escape, but not a menu open inside it", () => {
    expect(src).toContain('onKeyDown={(e) => closeFloatOnEscape(e, "agent")}');
    expect(src).toContain('onKeyDown={(e) => closeFloatOnEscape(e, "explorer")}');
    expect(between("const closeFloatOnEscape", "};\n")).toContain(
      "if (!e.currentTarget.contains(e.target as Node)) return;",
    );
  });

  it("folds the explorer to a rail that says how to bring it back", () => {
    const rail = between("Left: the explorer folded to a rail", "Left: Database Explorer");
    expect(rail).toContain("onClick={toggleExplorer}");
    expect(rail).toContain("aria-expanded={explorerShown}");
    expect(rail).toContain('aria-controls="workbench-explorer"');
    expect(rail).toContain('aria-label="Show database explorer"');
  });

  it("keeps the explorer mounted while folded, so its open tables survive", () => {
    const explorer = between('id="workbench-explorer"', "Database explorer\n");
    expect(explorer).toContain('explorerShown ? "flex" : "hidden"');
    expect(src).not.toMatch(/\{explorerShown && \(?\s*<aside/);
  });
});
