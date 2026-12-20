// "Another model answered", as the chat reads it from a turn's X-Model-Fallback
// header: which model the agent names, which one replied, and why.
//
// FOUND IN A UI TEST (2026-12-20): an agent saved with a model its provider had
// since withdrawn was answered by the instance default. The trace recorded it;
// the person reading the answer was told nothing.

export type ModelSwap = { from: string; to: string; reason: string };

/** The header's value, or null where there is none or it cannot be read. */
export function modelSwap(header: string | null): ModelSwap | null {
  if (!header) return null;
  try {
    const v = JSON.parse(decodeURIComponent(header)) as Partial<ModelSwap>;
    if (typeof v.from !== "string" || typeof v.to !== "string" || !v.from || !v.to) return null;
    const reason = typeof v.reason === "string" && v.reason ? v.reason : "It could not be used";
    return {
      from: v.from,
      to: v.to,
      reason: reason.charAt(0).toUpperCase() + reason.slice(1).replace(/\.$/, ""),
    };
  } catch {
    return null;
  }
}
