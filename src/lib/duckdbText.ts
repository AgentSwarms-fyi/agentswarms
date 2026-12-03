// How DuckDB writes a value as text, for values that have no plain JSON form
// (R589).
//
// The server engine hands back lists, records, maps, time spans, times of day
// and bytes as objects whose text is DuckDB's own: `[1.50, 2.25]`,
// `{'a': 1, 'b': 'x'}`, `1 month 2 days 03:04:05`, `12:34:56`. The browser's
// engine hands back raw Arrow values for the same columns. These rules let the
// browser write each one exactly as the server does, so a query reads the same
// whichever engine answered it. Pure: no engine, no Arrow, safe in the browser.

const MICROS_PER_SECOND = BigInt(1_000_000);
const MICROS_PER_DAY = BigInt(86_400_000_000);
const NANOS_PER_SECOND = BigInt(1_000_000_000);
const SIXTY = BigInt(60);
const ZERO = BigInt(0);
const DAYS_IN_400_YEARS = 146_097;
const MS_PER_DAY = 86_400_000;

/** A string inside a list, record or map: single-quoted, quotes doubled. */
export function quotedText(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

const pad = (n: number | bigint, width = 2) => String(n).padStart(width, "0");

/** A DATE from its days since 1970-01-01: "2024-01-02". */
export function dateTextFromDays(days: number): string {
  // A whole number of 400-year cycles has a fixed number of days, so the rest
  // always lands inside the range a JavaScript Date can hold.
  const sign = days < 0 ? -1 : 1;
  const abs = Math.abs(days);
  const cycles = Math.floor(abs / DAYS_IN_400_YEARS);
  const rest = sign * (abs % DAYS_IN_400_YEARS);
  const d = new Date(rest * MS_PER_DAY);
  let year = sign * cycles * 400 + d.getUTCFullYear();
  if (year < 0) year -= 1; // there is no year zero
  return `${pad(Math.abs(year), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${
    year < 0 ? " (BC)" : ""
  }`;
}

/** Hours, minutes, seconds and a fraction without trailing zeros. */
function clockText(whole: bigint, fraction: bigint, fractionDigits: number): string {
  const seconds = whole % SIXTY;
  const minutes = (whole / SIXTY) % SIXTY;
  const hours = whole / SIXTY / SIXTY;
  const frac = pad(fraction, fractionDigits).replace(/0+$/, "");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${frac ? `.${frac}` : ""}`;
}

/** A TIME (or the time part of a span) from microseconds: "12:34:56.789". */
export function timeTextFromMicros(micros: bigint): string {
  const negative = micros < ZERO;
  const abs = negative ? -micros : micros;
  const text = clockText(abs / MICROS_PER_SECOND, abs % MICROS_PER_SECOND, 6);
  return negative ? `-${text}` : text;
}

/** A TIME_NS from nanoseconds since midnight: "12:34:56.123456789". */
export function timeTextFromNanos(nanos: bigint): string {
  return clockText(nanos / NANOS_PER_SECOND, nanos % NANOS_PER_SECOND, 9);
}

/**
 * A TIMESTAMP from microseconds since the epoch: "2024-01-02 03:04:05.123456",
 * with "+00" after it for a TIMESTAMPTZ (both engines run in UTC, R195).
 */
export function timestampTextFromMicros(micros: bigint, withZone: boolean): string {
  // DuckDB's infinite timestamps are the largest and smallest it can hold.
  const MAX = BigInt("9223372036854775807");
  if (micros >= MAX) return "infinity";
  if (micros <= -MAX) return "-infinity";
  let days = micros / MICROS_PER_DAY;
  let inDay = micros % MICROS_PER_DAY;
  if (inDay < ZERO) {
    days -= BigInt(1);
    inDay += MICROS_PER_DAY;
  }
  return `${dateTextFromDays(Number(days))} ${timeTextFromMicros(inDay)}${withZone ? "+00" : ""}`;
}

/** A TIMESTAMP_NS from nanoseconds since the epoch, nine places at most. */
export function timestampTextFromNanos(nanos: bigint): string {
  const NANOS_PER_DAY = MICROS_PER_DAY * BigInt(1000);
  let days = nanos / NANOS_PER_DAY;
  let inDay = nanos % NANOS_PER_DAY;
  if (inDay < ZERO) {
    days -= BigInt(1);
    inDay += NANOS_PER_DAY;
  }
  return `${dateTextFromDays(Number(days))} ${timeTextFromNanos(inDay)}`;
}

const unit = (n: number, name: string) => `${n} ${name}${Math.abs(n) !== 1 ? "s" : ""}`;

/** An INTERVAL: "1 year 2 months 3 days 04:05:06", or "00:00:00" when empty. */
export function intervalText(months: number, days: number, micros: bigint): string {
  const parts: string[] = [];
  if (months !== 0) {
    const sign = months < 0 ? -1 : 1;
    const years = sign * Math.floor(Math.abs(months) / 12);
    const rest = sign * (Math.abs(months) % 12);
    if (years !== 0) parts.push(unit(years, "year"));
    if (rest !== 0) parts.push(unit(rest, "month"));
  }
  if (days !== 0) parts.push(unit(days, "day"));
  if (micros !== ZERO) parts.push(timeTextFromMicros(micros));
  return parts.length ? parts.join(" ") : "00:00:00";
}

/** A BLOB: printable bytes as they are, the rest (and both quotes) as \xHH. */
export function blobText(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out +=
      b <= 0x1f || b === 0x22 || b === 0x27 || b >= 0x7f
        ? `\\x${b.toString(16).toUpperCase().padStart(2, "0")}`
        : String.fromCharCode(b);
  }
  return out;
}

/** A DECIMAL from its unscaled digits: every place of its scale, "2.50". */
export function decimalText(unscaled: bigint, scale: number): string {
  if (scale <= 0) return unscaled.toString();
  const negative = unscaled < ZERO;
  const digits = (negative ? -unscaled : unscaled).toString().padStart(scale + 1, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}
