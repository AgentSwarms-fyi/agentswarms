// Formatting every list page shares (src/components/list/ListPage.tsx).

/** "3 h ago", "2 d ago", "4 mo ago": short enough for a column. The spaces are
 * non-breaking, so a narrow column never splits "11 d" from "ago". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "just\u00a0now";
  const units: [number, string][] = [
    [60, "min"],
    [60, "h"],
    [24, "d"],
    [30, "mo"],
    [12, "y"],
  ];
  let v = s / 60;
  let unit = "min";
  for (let i = 1; i < units.length; i++) {
    if (v < units[i][0]) break;
    v /= units[i][0];
    unit = units[i][1];
  }
  return `${Math.floor(v)}\u00a0${unit}\u00a0ago`;
}

/** The search every page does: case-blind, across the fields given. */
export function matches(q: string, ...fields: (string | null | undefined)[]): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(needle));
}

/** "in 3 h", "in 2 d": when something next happens, short enough for a column. */
export function until(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = (Date.parse(iso) - now) / 1000;
  if (s <= 60) return "now";
  const steps: [number, string][] = [
    [60, "min"],
    [60, "h"],
    [24, "d"],
    [30, "mo"],
  ];
  let v = s / 60;
  let unit = "min";
  for (let i = 1; i < steps.length; i++) {
    if (v < steps[i][0]) break;
    v /= steps[i][0];
    unit = steps[i][1];
  }
  return `in\u00a0${Math.floor(v)}\u00a0${unit}`;
}
