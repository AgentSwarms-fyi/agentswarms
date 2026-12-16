// Streamlit in a notebook cell (docker/notebook-runtime/agentswarms_streamlit.py).
//
// A Python cell that calls `st.*`, in a notebook that picks Streamlit (or
// imports it in the cell), runs as a Streamlit script through Streamlit's own
// in-process runner, and the page draws what it drew. A widget the page
// changes is sent back and the script runs again with it, as in an app.
//
// Pure: no React, no network.
import { pyTriple } from "@/lib/notebookSqlCell";

export const STREAMLIT_MIME = "application/vnd.agentswarms.streamlit+json";

/** A call such as `st.slider(` in the code, not in another name (`best.fit(`). */
const ST_CALL = /(^|[^\w.])st\.[A-Za-z_]+\s*\(/m;
const IMPORTS_STREAMLIT = /^\s*import\s+streamlit\s+as\s+st\b/m;

/** Whether a Python cell runs as a Streamlit script. */
export function usesStreamlit(source: string, streamlitPicked: boolean): boolean {
  return ST_CALL.test(source) && (streamlitPicked || IMPORTS_STREAMLIT.test(source));
}

/**
 * The Python a Streamlit cell runs: its source through the runner, keyed by
 * the cell so its widgets keep their values. `widgets` holds the ones the
 * page changed, by Streamlit's widget id.
 */
export function streamlitCellCode(
  cell: { id?: string; source: string },
  widgets?: Record<string, unknown>,
): string {
  const key = JSON.stringify(cell.id ?? "cell");
  const call =
    widgets && Object.keys(widgets).length
      ? `_as_st.run(${pyTriple(cell.source)}, ${key}, widgets=__import__("json").loads(${JSON.stringify(JSON.stringify(widgets))}))`
      : `_as_st.run(${pyTriple(cell.source)}, ${key})`;
  return ["import agentswarms_streamlit as _as_st", call].join("\n");
}

/** A widget in the tree agentswarms_streamlit.py sends. */
export type StreamlitWidget = {
  t: "widget";
  kind: string;
  id: string;
  label: string;
  value: unknown;
  disabled?: boolean;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
};

/** One element of the tree; the page draws the kinds it knows and names the rest. */
export type StreamlitElement =
  | {
      t:
        | "title"
        | "header"
        | "subheader"
        | "markdown"
        | "caption"
        | "text"
        | "code"
        | "latex"
        | "json";
      body: string;
    }
  | { t: "divider" }
  | { t: "alert"; kind: "success" | "info" | "warning" | "error"; body: string }
  | { t: "exception"; body: string }
  | { t: "metric"; label: string; value: string; delta: string }
  | { t: "table"; data: unknown }
  | { t: "vega_lite"; spec: unknown }
  | { t: "plotly"; figure: unknown }
  | { t: "images"; images: { mime: string; data: string }[] }
  | StreamlitWidget
  | { t: "columns"; columns: { t: "column"; children: StreamlitElement[] }[] }
  | { t: "column"; children: StreamlitElement[] }
  | { t: "block"; children: StreamlitElement[] }
  | { t: "tabs"; tabs: { label: string; children: StreamlitElement[] }[] }
  | { t: "expander"; label: string; children: StreamlitElement[] }
  | { t: "unsupported"; name: string };

export type StreamlitTree = {
  version: number;
  main: StreamlitElement[];
  sidebar: StreamlitElement[];
};

/** The tree in a bundle, or null when it is not one the page can draw. */
export function streamlitTree(value: unknown): StreamlitTree | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<StreamlitTree>;
  if (!Array.isArray(v.main)) return null;
  return {
    version: typeof v.version === "number" ? v.version : 1,
    main: v.main,
    sidebar: Array.isArray(v.sidebar) ? v.sidebar : [],
  };
}
