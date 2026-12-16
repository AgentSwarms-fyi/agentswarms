// What a cell's output reads as in the page.
//
// FOUND IN R649 (the R646 after-test on 8080). IPython colours a traceback
// with ANSI escape sequences, for a terminal. The gateway joined the lines as
// they came, and the page, which is not a terminal, showed the sequences as
// text: every error in a notebook read `[31m---…[39m` around its frames, and
// the line that says what went wrong was buried among them. Printed output can
// carry them too (a library that colours its log lines).
//
// A CSI sequence: ESC [, parameter bytes 0x30–0x3F, intermediate bytes
// 0x20–0x2F, one final byte 0x40–0x7E. That covers colours (`m`), cursor moves
// and line erases.
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;

/** Text with its terminal escape sequences removed. */
export function plainText(text) {
  return String(text ?? "").replace(CSI, "");
}

/** The text shown for a kernel `error` message: its traceback, or name and value. */
export function errorText(content) {
  const traceback = Array.isArray(content?.traceback) ? content.traceback.join("\n") : "";
  return plainText(traceback) || `${content?.ename}: ${content?.evalue}`;
}

// What a cell shows (a table, a chart, a figure), as the representations the
// page can draw, richest first. Until 2026-12-16 only text/plain was passed
// on, so a figure read "<Figure size 640x480 with 1 Axes>" and a chart
// "alt.Chart(...)". Anything else a library offers (a widget model, LaTeX,
// JavaScript) is left out: the page has nothing to draw it with, and
// JavaScript would be a cell's code running in the page.
export const DISPLAY_MIMES = [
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
];

/** One representation's largest size, in characters of its JSON. */
export const OUTPUT_MAX_BYTES = 4 * 1024 * 1024;
/** Everything one cell shows, together. */
export const CELL_MAX_BYTES = 16 * 1024 * 1024;
/** text/plain is the fallback the page always has; kept, but not whole. */
const PLAIN_MAX_CHARS = 64 * 1024;

function sizeOf(value) {
  return typeof value === "string" ? value.length : JSON.stringify(value ?? null).length;
}

function megabytes(n) {
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A `display_data`, `execute_result` or `update_display_data` content as the
 * page receives it: only the representations it draws, none larger than
 * OUTPUT_MAX_BYTES, all within `budget` (what is left of the cell's
 * CELL_MAX_BYTES). `trimmed` says what was left out, and why, so the page can
 * say so rather than show less in silence. Null when there is nothing to show.
 */
export function displayBundle(content, budget = CELL_MAX_BYTES) {
  const data = content && typeof content.data === "object" && content.data ? content.data : {};
  const metadata =
    content && typeof content.metadata === "object" && content.metadata ? content.metadata : {};
  const bundle = {};
  const kept = {};
  const left = [];
  let bytes = 0;
  for (const mime of DISPLAY_MIMES) {
    if (!(mime in data)) continue;
    let value = data[mime];
    if (mime === "text/plain") {
      value = plainText(value);
      if (value.length > PLAIN_MAX_CHARS) value = `${value.slice(0, PLAIN_MAX_CHARS)}\n… (trimmed)`;
    }
    const size = sizeOf(value);
    if (size > OUTPUT_MAX_BYTES || bytes + size > budget) {
      left.push(`${mime} (${megabytes(size)})`);
      continue;
    }
    bundle[mime] = value;
    bytes += size;
    if (metadata[mime] && typeof metadata[mime] === "object") kept[mime] = metadata[mime];
  }
  const displayId =
    content && content.transient && typeof content.transient.display_id === "string"
      ? content.transient.display_id
      : null;
  if (Object.keys(bundle).length === 0 && left.length === 0) return null;
  const trimmed = left.length
    ? `Not shown, too large: ${left.join(", ")}. A cell shows up to ${megabytes(OUTPUT_MAX_BYTES)} per output and ${megabytes(CELL_MAX_BYTES)} in all.`
    : null;
  return { bundle, metadata: kept, displayId, trimmed, bytes };
}
