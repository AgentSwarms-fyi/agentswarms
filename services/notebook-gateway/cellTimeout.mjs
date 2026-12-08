// How long a cell may run before the gateway interrupts its kernel.
//
// FOUND IN R645. Admin → Developer runtime → Cell timeout saves
// notebook_runtime_settings.cell_timeout_seconds, and nothing enforced it. The
// gateway, the only thing that interrupts a cell, read NOTEBOOK_CELL_TIMEOUT_SECONDS
// alone, and Compose always passed that variable (120 when unset). An admin who
// raised the field to give long cells room still saw them stopped at 120 s.
//
// The variable still wins when an operator sets it, so an install that relied
// on it keeps its value. Without it the saved value applies. It is read when a
// notebook connects, at most once every 30 s, so a change reaches notebooks
// opened after it without a restart. A failed read keeps the last value it had
// (120 before any).

export const DEFAULT_CELL_TIMEOUT_SECONDS = 120;
export const CELL_TIMEOUT_CACHE_MS = 30_000;

/** A whole number of seconds above zero, or null for anything else (unset, "", "abc", 0). */
export function positiveSeconds(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

/**
 * Returns `cellTimeout()`, which answers `{ seconds, source }`: source is
 * "env" (the variable), "settings" (the saved value) or "default".
 *
 * `readSaved` answers the saved value, or null when there is no settings row,
 * and throws when it cannot be read.
 */
export function cellTimeoutResolver({ env = process.env, readSaved, now = Date.now, onError }) {
  const pinned = positiveSeconds(env.NOTEBOOK_CELL_TIMEOUT_SECONDS);
  let known = { seconds: DEFAULT_CELL_TIMEOUT_SECONDS, source: "default" };
  let readAt = -Infinity;
  return async function cellTimeout() {
    if (pinned !== null) return { seconds: pinned, source: "env" };
    if (now() - readAt < CELL_TIMEOUT_CACHE_MS) return { ...known };
    readAt = now();
    try {
      const saved = positiveSeconds(await readSaved());
      known =
        saved === null
          ? { seconds: DEFAULT_CELL_TIMEOUT_SECONDS, source: "default" }
          : { seconds: saved, source: "settings" };
    } catch (e) {
      onError?.(e);
    }
    return { ...known };
  };
}
