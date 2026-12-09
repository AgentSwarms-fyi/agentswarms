// Whether the Workbench's BI Agent and SQL Chat panel is showing. How this browser
// likes the page, so it is kept here and not on the account. It reads as open until
// someone hides it, and as open when the browser keeps nothing: on the server, in a
// private window, or with site data blocked.
const KEY = "agentswarms.workbench_agent_panel";
// The same, for the Database explorer on the left.
const EXPLORER_KEY = "agentswarms.workbench_explorer";

function readOpen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
}

function writeOpen(key: string, open: boolean): void {
  try {
    window.localStorage.setItem(key, open ? "1" : "0");
  } catch {
    /* The panel still toggles; the choice just lasts until the page is left. */
  }
}

export function readAgentPanelOpen(): boolean {
  return readOpen(KEY);
}

export function writeAgentPanelOpen(open: boolean): void {
  writeOpen(KEY, open);
}

export function readExplorerOpen(): boolean {
  return readOpen(EXPLORER_KEY);
}

export function writeExplorerOpen(open: boolean): void {
  writeOpen(EXPLORER_KEY, open);
}

// ── Which panels fit beside the editor ─────────────────────────────────────
//
// The Workbench is three columns: the explorer (16rem), the SQL editor and its
// results, and the BI agent panel (26rem). Both side panels had fixed widths, so
// on a narrow window the editor took whatever was left: at 1024px with the app
// menu open that was 96px, and the query wrapped one word per line.
//
// A side panel now sits beside the editor only while the editor keeps
// EDITOR_MIN_PX. One that does not fit is closed until it is asked for, and then
// floats over the editor instead of squeezing it. The width measured is the
// Workbench's own, not the window's, so an open or closed app menu counts.

/** w-64: the Database explorer beside the editor. */
export const EXPLORER_PX = 256;
/** w-10: the explorer folded down to its rail. */
export const EXPLORER_RAIL_PX = 40;
/** w-[26rem]: the BI agent and SQL chat panel. */
export const AGENT_PX = 416;
/**
 * The narrowest the editor column is allowed to get (20rem). Its toolbar wraps
 * to two rows here, the source picker and Run query still read in full, and a
 * one-line query fits. 1280px with the app menu open leaves the editor 352px, so
 * the three columns there are as they were.
 */
export const EDITOR_MIN_PX = 320;

export type WorkbenchFit = {
  /** The explorer, when open, sits beside the editor (otherwise it floats). */
  explorerBeside: boolean;
  /** The BI agent panel, when open, sits beside the editor (otherwise it floats). */
  agentBeside: boolean;
};

/**
 * What fits beside the editor in a Workbench `width` pixels wide, with the
 * explorer open or folded to its rail. A width that is not known yet (the
 * server's render, or a pane that is hidden and measures 0) reads as wide, so
 * the first paint is the desktop layout and a hidden pane changes nothing.
 */
export function workbenchFit(width: number, explorerOpen: boolean): WorkbenchFit {
  if (!(width > 0)) return { explorerBeside: true, agentBeside: true };
  const explorerBeside = width >= EXPLORER_PX + EDITOR_MIN_PX;
  const left = explorerOpen && explorerBeside ? EXPLORER_PX : EXPLORER_RAIL_PX;
  return { explorerBeside, agentBeside: width >= left + EDITOR_MIN_PX + AGENT_PX };
}
