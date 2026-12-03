// How a DuckDB value becomes a JavaScript value.
//
// DELIBERATELY BROWSER-SAFE AND ENGINE-AGNOSTIC. DuckDB now runs in two
// places — `utils/data/duckdb.server` on the server via @duckdb/node-api, and
// `lib/browserDuckdb` in the browser via WebAssembly — and both must hand the
// same value back to the rest of the app. A second copy of these rules is a
// divergence waiting to happen, and divergence between those two engines is
// precisely the bug this whole change exists to remove.
//
// It lives in lib/ rather than utils/data because utils/data/duckdb.server
// references @duckdb/node-api, a native module; importing that file from
// browser code would drag node bindings into the client bundle.

/**
 * The time zone every DuckDB engine in the app runs in (R195).
 *
 * The browser engine took the viewer's zone and the server engines took the
 * container's, so `current_date` and a TIMESTAMPTZ cast to DATE came back a
 * day apart in the Workbench and in a scheduled refresh over the same data.
 * Every engine sets this when it starts: the browser engine and the local
 * dataset engine (`utils/data/duckdb.server`) and the lakehouse engine
 * (`utils/lakehouse/core.server`).
 */
export const ENGINE_TIME_ZONE = "UTC";

/**
 * Convert a DuckDB value into something JSON-serialisable.
 *
 * This is not cosmetic. COUNT(*) comes back as a BigInt, which JSON.stringify
 * throws on outright, and DECIMAL comes back as an object that stringifies to
 * "[object Object]" — either would surface as a broken widget or a 500 rather
 * than a wrong number, but both are failures.
 */
export function toJsValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") {
    // Beyond 2^53 a Number silently loses precision. A string is ugly but
    // honest; a wrong total is neither.
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : v.toString();
  }
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString();
  // DECIMAL / HUGEINT / DATE / TIMESTAMP arrive as objects with a faithful
  // toString(). Prefer the numeric reading when there is one.
  const s = String(v);
  const n = Number(s);
  return s !== "" && Number.isFinite(n) ? n : s;
}

/**
 * The number a cell of a numeric column holds, or null when it holds none.
 *
 * The reading both loaders use: an empty cell has no number in it, "1,234" is
 * 1234, and anything that is not a finite number is not one.
 */
export function cellNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * Whether a numeric column holds whole numbers only, and so loads as BIGINT
 * rather than DOUBLE (R588).
 *
 * FOUND IN R573, taken up in R588. Every numeric column loaded as DOUBLE, so a
 * year of 2000 was 2000.0 to the engine: `CAST(year AS VARCHAR)` labelled the
 * sample heatmap's years "2000.0", `year || '-01'` gave "2000.0-01", and
 * `make_date(year, 1, 1)` found no function for a DOUBLE. A column whose every
 * number is a whole one within ±2^53 is an integer column; one fraction, or a
 * number too large to hold exactly, keeps it DOUBLE. A column with no numbers
 * at all stays DOUBLE, as it was.
 */
export function isWholeNumberColumn(
  rows: Iterable<Record<string, unknown>>,
  name: string,
): boolean {
  let seen = false;
  for (const row of rows) {
    const n = cellNumber(row[name]);
    if (n === null) continue;
    if (!Number.isSafeInteger(n)) return false;
    seen = true;
  }
  return seen;
}

/**
 * The version of the load rules a Parquet mirror was written under, kept in
 * the file's key-value metadata (R588). A mirror without it was written when
 * every number was DOUBLE, and is read from its rows instead until rewritten.
 */
export const MIRROR_TYPES_KEY = "agentswarms_types";
export const MIRROR_TYPES_VERSION = "2";

/**
 * The scale of a DECIMAL column, as the browser engine's Arrow schema
 * describes it, or null for any other column (R587).
 *
 * Read from the type's id (Decimal is 7) or, as a fallback, its name
 * ("Decimal[12e+2]"), like arrowTemporalKind.
 */
export function arrowDecimalScale(type: unknown): number | null {
  if (!type || typeof type !== "object") return null;
  const t = type as { typeId?: unknown; scale?: unknown };
  const isDecimal = t.typeId === 7 || /^Decimal/.test(String(type));
  return isDecimal && typeof t.scale === "number" && t.scale >= 0 ? t.scale : null;
}

/**
 * A DECIMAL's value from the digits the browser engine hands over (R587).
 *
 * FOUND IN R587. Arrow carries a DECIMAL as its unscaled integer, and the
 * value it gives JavaScript prints those digits alone: `0.1` arrived as 1,
 * `CAST(SUM("Sales") AS DECIMAL(12,2))` as 39883761 for 398,837.61, and
 * `SUM(CASE … THEN 1.0 ELSE 0 END)` ten times too high, on the Workbench, the
 * analyst and every other surface the browser engine answers. The server
 * engine prints the scaled value, so the same query gave two numbers. The
 * scale is the column's, from the schema; the digits are placed around it and
 * read once, as the server engine reads its own text.
 */
export function decimalValue(raw: unknown, scale: number): unknown {
  if (raw === null || raw === undefined) return null;
  const digits = typeof raw === "bigint" ? raw.toString() : String(raw);
  // Anything but unscaled digits is not what this reads; the shared rule does.
  if (!/^-?\d+$/.test(digits)) return toJsValue(raw);
  if (scale === 0) return toJsValue(BigInt(digits));
  const negative = digits.startsWith("-");
  const whole = (negative ? digits.slice(1) : digits).padStart(scale + 1, "0");
  // At most 38 digits, so always a finite number; past 15 or so significant
  // digits it is rounded exactly as the server engine's reading of its text.
  return Number(`${negative ? "-" : ""}${whole.slice(0, -scale)}.${whole.slice(-scale)}`);
}

/**
 * How one browser-engine column's values become JavaScript values: dates and
 * timestamps as the server engine writes them (R197), decimals at their scale
 * (R587), everything else by the shared rule.
 */
export function arrowCellReader(type: unknown): (raw: unknown) => unknown {
  const kind = arrowTemporalKind(type);
  if (kind) {
    return (raw) => (typeof raw === "number" ? formatTemporal(raw, kind) : toJsValue(raw));
  }
  const scale = arrowDecimalScale(type);
  if (scale !== null) return (raw) => decimalValue(raw, scale);
  return toJsValue;
}

/** A temporal column, as the browser engine's Arrow schema describes it (R197). */
export type TemporalKind = "date" | "timestamp" | "timestamptz";

/**
 * Whether an Arrow field type is a DATE, a TIMESTAMP or a TIMESTAMPTZ.
 *
 * Read from the type's id (Date 8, Timestamp 10, and the unit-specific ids
 * -13/-14 and -15 to -18) and, as a fallback, from its name ("Date32<DAY>",
 * "Timestamp<MICROSECOND, UTC>"), so a change of arrow version that moves one
 * does not quietly turn dates back into numbers.
 */
export function arrowTemporalKind(type: unknown): TemporalKind | null {
  if (!type || typeof type !== "object") return null;
  const t = type as { typeId?: unknown; timezone?: unknown };
  const id = typeof t.typeId === "number" ? t.typeId : null;
  const name = String(type);
  if (id === 8 || id === -13 || id === -14 || /^Date/.test(name)) return "date";
  if (id === 10 || (id !== null && id <= -15 && id >= -18) || /^Timestamp/.test(name)) {
    return t.timezone ? "timestamptz" : "timestamp";
  }
  return null;
}

/**
 * An epoch-millisecond value from the browser engine, written the way the
 * server engine writes the same column.
 *
 * FOUND IN R197. Arrow hands DATE and TIMESTAMP to JavaScript as epoch
 * milliseconds, and the browser engine passed them on: the Workbench showed
 * `1640995200000` where the server engine shows `2022-01-01`, a CSV export
 * wrote the number, and a chart labelled the two differently. Both engines
 * run in UTC (R195), so the UTC fields are the engine's own.
 */
export function formatTemporal(ms: number, kind: TemporalKind): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const day = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  if (kind === "date") return day;
  const milli = d.getUTCMilliseconds();
  const frac = milli ? `.${p(milli, 3).replace(/0+$/, "")}` : "";
  const time = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}${frac}`;
  return `${day} ${time}${kind === "timestamptz" ? "+00" : ""}`;
}
