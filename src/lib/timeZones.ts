// Time zones for a statement (SQL feature gap analysis, 2026-12-13).
//
// Every engine runs in UTC (ENGINE_TIME_ZONE, R195), so a scheduled refresh and
// the editor agree on what "today" is. A person in Kolkata still needs their
// own day: `current_date`, `date_trunc('day', …)` on a TIMESTAMPTZ, a
// TIMESTAMPTZ cast to DATE, and how a TIMESTAMPTZ reads. The Query tab sends
// a zone with a statement; the engine runs that one statement in it
// (`SET TimeZone` on the statement's own connection), and its TIMESTAMPTZ
// cells are printed in it. UTC stays the default and prints as before.
//
// Client-safe: the page lists zones with it and the server validates with it.

import { ENGINE_TIME_ZONE } from "@/lib/duckdbValues";

/** Zones this runtime knows, canonical IANA names, plus UTC. */
export function timeZoneNames(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const names = intl.supportedValuesOf?.("timeZone") ?? [];
  return names.includes("UTC") ? names : ["UTC", ...names];
}

/**
 * Whether `name` is a zone a statement may run in. Checked against the
 * runtime's own list, which also keeps it safe to place in `SET TimeZone =
 * '…'`: every IANA name is letters, digits, `_`, `+`, `-` and `/`.
 */
export function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return false;
  if (name === ENGINE_TIME_ZONE) return true;
  try {
    // Throws RangeError for a zone the runtime does not know.
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** The zone this browser is in, when it is one a statement may run in. */
export function browserTimeZone(): string | null {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z && isTimeZone(z) ? z : null;
  } catch {
    return null;
  }
}

/**
 * A TIMESTAMPTZ (microseconds since the epoch) as the engine would print it in
 * `zone`: `2026-01-15 05:30:00+05:30`, with fractional seconds when there are
 * any. UTC prints `+00`, as the engine does.
 */
export function formatTimestampTz(micros: bigint, zone: string): string {
  // Floor, not truncate: before 1970 the fraction counts up from the second below.
  const ms = Number(micros >= 0n ? micros / 1000n : -((-micros + 999n) / 1000n));
  const frac = Number(((micros % 1_000_000n) + 1_000_000n) % 1_000_000n);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  // "GMT+05:30", "GMT-03:00" or plain "GMT" for UTC.
  const gmt = parts.timeZoneName ?? "GMT";
  const offset = gmt === "GMT" ? "+00" : gmt.replace(/^GMT/, "").replace(/^([+-]\d{2}):00$/, "$1");
  const fraction = frac ? `.${String(frac).padStart(6, "0").replace(/0+$/, "")}` : "";
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}${fraction}${offset}`;
}
