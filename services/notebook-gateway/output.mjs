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
