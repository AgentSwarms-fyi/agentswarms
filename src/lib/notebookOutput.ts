// What a notebook cell showed, in the order it showed it.
//
// The gateway sends a cell's printed text (`stream`), what it displayed or
// returned (`display`, a bundle of representations: a table, a chart spec, a
// PNG, HTML, text), its error, and `clear` (a cell that redraws itself, such as
// a progress bar). Until 2026-12-16 only the text of a display reached the
// page, so a figure read "<Figure size 640x480 with 1 Axes>". This folds those
// messages into one ordered list, the way Jupyter keeps a cell's outputs, and
// picks which representation of each display the page draws.

/** The representations of one displayed value, by MIME type. */
export type MimeBundle = Record<string, unknown>;

export type CellOutputItem =
  | { kind: "stream"; text: string }
  | {
      kind: "display";
      bundle: MimeBundle;
      metadata?: Record<string, unknown>;
      /** Set when the cell may redraw this output in place (update_display_data). */
      displayId?: string | null;
      /** What the gateway left out as too large, in words. */
      trimmed?: string | null;
    }
  | { kind: "error"; text: string };

/** A message from the gateway about a running cell. */
export type OutputMessage =
  | { type: "stream"; text?: string }
  | {
      type: "display";
      bundle?: MimeBundle;
      metadata?: Record<string, unknown>;
      displayId?: string | null;
      update?: boolean;
      trimmed?: string | null;
    }
  /** The gateway before 2026-12-16: a display's text/plain only. */
  | { type: "result"; text?: string }
  | { type: "clear"; wait?: boolean }
  | { type: "error"; text?: string };

/** A cell's outputs as they build up; `clearOnNext` is a `clear` with wait. */
export type OutputState = { items: CellOutputItem[]; clearOnNext: boolean };

export const emptyOutput = (): OutputState => ({ items: [], clearOnNext: false });

/** The state after one message. Pure: the old state is never changed. */
export function applyOutputMessage(state: OutputState, msg: OutputMessage): OutputState {
  if (msg.type === "clear") {
    return msg.wait ? { items: state.items, clearOnNext: true } : emptyOutput();
  }
  // A redraw replaces the output it names, wherever it is, and never clears.
  if (msg.type === "display" && msg.update) {
    if (!msg.displayId) return state;
    return {
      ...state,
      items: state.items.map((item) =>
        item.kind === "display" && item.displayId === msg.displayId
          ? { ...item, bundle: msg.bundle ?? {}, metadata: msg.metadata, trimmed: msg.trimmed }
          : item,
      ),
    };
  }
  const items = state.clearOnNext ? [] : [...state.items];
  if (msg.type === "stream") {
    const text = msg.text ?? "";
    if (!text) return { items, clearOnNext: false };
    const last = items[items.length - 1];
    // Printed lines in a row are one block, as they read in a terminal.
    if (last?.kind === "stream")
      items[items.length - 1] = { kind: "stream", text: last.text + text };
    else items.push({ kind: "stream", text });
  } else if (msg.type === "display") {
    items.push({
      kind: "display",
      bundle: msg.bundle ?? {},
      metadata: msg.metadata,
      displayId: msg.displayId ?? null,
      trimmed: msg.trimmed ?? null,
    });
  } else if (msg.type === "result") {
    items.push({ kind: "display", bundle: { "text/plain": msg.text ?? "" } });
  } else if (msg.type === "error") {
    items.push({ kind: "error", text: msg.text ?? "" });
  }
  return { items, clearOnNext: false };
}

/** The MIME types the page draws, richest first. */
export const RENDERED_MIMES = [
  "application/vnd.agentswarms.streamlit+json",
  "application/vnd.agentswarms.table+json",
  "application/vnd.vegalite.v6+json",
  "application/vnd.vegalite.v5+json",
  "application/vnd.vegalite.v4+json",
  "application/vnd.plotly.v1+json",
  "image/png",
  "image/jpeg",
  "image/svg+xml",
  "text/html",
  "text/markdown",
  "text/plain",
] as const;

export type RenderedMime = (typeof RENDERED_MIMES)[number];

/**
 * The representation to draw: the richest one present that the page can draw.
 * `cannot` names any the page has turned off (a chart library that failed to
 * load), so the next one down is used instead.
 */
export function pickMime(
  bundle: MimeBundle,
  cannot: ReadonlySet<string> = new Set(),
): RenderedMime | null {
  for (const mime of RENDERED_MIMES) {
    if (mime in bundle && !cannot.has(mime)) return mime;
  }
  return null;
}

/** A cell's printed text, all of it, for the places that want text only. */
export function streamText(items: CellOutputItem[]): string {
  return items
    .filter((i): i is Extract<CellOutputItem, { kind: "stream" }> => i.kind === "stream")
    .map((i) => i.text)
    .join("");
}

/** The text of what the cell displayed or returned, for the places that want text only. */
export function displayText(items: CellOutputItem[]): string | null {
  const texts = items
    .filter((i): i is Extract<CellOutputItem, { kind: "display" }> => i.kind === "display")
    .map((i) =>
      typeof i.bundle["text/plain"] === "string" ? (i.bundle["text/plain"] as string) : "",
    )
    .filter(Boolean);
  return texts.length ? texts.join("\n") : null;
}

/** A cell's errors, joined. */
export function errorText(items: CellOutputItem[]): string | null {
  const texts = items
    .filter((i): i is Extract<CellOutputItem, { kind: "error" }> => i.kind === "error")
    .map((i) => i.text);
  return texts.length ? texts.join("\n") : null;
}

/** Table data from a frame, as agentswarms_display.py sends it. */
export type TableData = {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  total: number;
  index?: string[] | null;
};

/** The table in a bundle, or null when it is not one the page can trust. */
export function tableData(value: unknown): TableData | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<TableData>;
  if (!Array.isArray(v.columns) || !Array.isArray(v.rows)) return null;
  const columns = v.columns.filter(
    (c): c is { name: string; type: string } =>
      !!c && typeof c === "object" && typeof (c as { name?: unknown }).name === "string",
  );
  if (columns.length !== v.columns.length) return null;
  return {
    columns: columns.map((c) => ({
      name: c.name,
      type: typeof c.type === "string" ? c.type : "string",
    })),
    rows: v.rows.filter(Array.isArray),
    total: typeof v.total === "number" ? v.total : v.rows.length,
    index: Array.isArray(v.index)
      ? v.index.filter((n): n is string => typeof n === "string")
      : null,
  };
}
