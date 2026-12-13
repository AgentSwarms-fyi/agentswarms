// The Audit Log page's answer to Verify integrity, in words. Client-safe.

/**
 * What an intact chain proves, and no more. Gaps retention recorded are
 * crossed on its record; gaps left before it recorded anything (an install
 * that ran with a short audit window before 20261222000000) cannot be checked,
 * and the message says so instead of folding them into "intact".
 */
export function chainIntactMessage(res: {
  checked: number;
  retentionGaps: number;
  earlierGaps: number;
  recordingSince: string | null;
}): string {
  const n = (k: number, one: string, many: string) =>
    `${k.toLocaleString()} ${k === 1 ? one : many}`;
  let text = `Chain intact — ${n(res.checked, "event", "events")} verified`;
  if (res.retentionGaps > 0) {
    text += `, across ${n(res.retentionGaps, "gap", "gaps")} retention recorded`;
  }
  text += ".";
  if (res.earlierGaps > 0) {
    const since = res.recordingSince
      ? ` before ${new Date(res.recordingSince).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
      : "";
    text += ` ${n(res.earlierGaps, "gap", "gaps")} left by retention${since}, when it did not yet record what it removed, can't be checked; every link after ${res.earlierGaps === 1 ? "it" : "them"} was.`;
  }
  return text;
}
