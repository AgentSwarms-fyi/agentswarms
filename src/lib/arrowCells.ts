// Reading the browser engine's lists, records, maps, time spans, times of day
// and bytes the way the server engine writes them (R589).
//
// FOUND IN R589. Run on both engines, the same SELECT read:
//   INTERVAL 3 DAY             server "3 days"            browser "0,0"
//   TIME '12:34:56'            server "12:34:56"          browser 45296000000
//   'abc'::BLOB                server "abc"               browser "97,98,99"
//   list(d) over DECIMAL(8,2)  server "[1.25, 2.50, 0.10]" browser "[125,250,10]"
//   [DATE '2024-01-02']        server "[2024-01-02]"      browser "[1704153600000]"
//   [NULL, 1]                  server "[NULL, 1]"         browser "[,1]"
// The Arrow library the browser engine ships cannot read DuckDB's time spans
// at all (it reads the first two of each value's four numbers as years and
// months), and inside a list or record every value lost the reading its
// column type gives it at the top level. These columns are read here from the
// Arrow data itself, and written with the server's text rules (lib/duckdbText).
//
// Duck-typed on purpose: the Arrow classes belong to the engine's bundle, and
// this file must not pull a second copy of them into the page.

import {
  blobText,
  dateTextFromDays,
  decimalText,
  intervalText,
  quotedText,
  timeTextFromMicros,
  timeTextFromNanos,
  timestampTextFromMicros,
  timestampTextFromNanos,
} from "@/lib/duckdbText";
import { arrowCellReader } from "@/lib/duckdbValues";

type ArrowField = { name: string; type: ArrowType };
type ArrowType = {
  typeId: number;
  unit?: number;
  scale?: number;
  listSize?: number;
  timezone?: string | null;
  children?: ArrowField[];
};
type ArrowData = {
  type: ArrowType;
  length: number;
  values?: unknown;
  valueOffsets?: ArrayLike<number>;
  children: ArrowData[];
  getValid(index: number): boolean;
};
type ArrowVector = { data: ArrowData[]; get(index: number): unknown };

// Arrow's type ids, as the browser engine's schemas carry them.
const BINARY = 4;
const UTF8 = 5;
const BOOL = 6;
const DECIMAL = 7;
const DATE = 8;
const TIME = 9;
const TIMESTAMP = 10;
const INTERVAL = 11;
const LIST = 12;
const STRUCT = 13;
const FIXED_SIZE_BINARY = 15;
const FIXED_SIZE_LIST = 16;
const MAP = 17;
const LARGE_BINARY = 19;
const LARGE_UTF8 = 20;
const DICTIONARY = -1;

/**
 * The general id of an Arrow type. A type built from one of Arrow's specific
 * classes may carry its own id instead (Int32 -4, DateDay -13,
 * TimestampMicrosecond -17, …); each is read as the kind it belongs to.
 */
function kindOf(type: ArrowType | null | undefined): number | null {
  const id = type?.typeId;
  if (typeof id !== "number") return null;
  if (id >= -1) return id;
  if (id >= -9) return 2; // Int8 … Uint64
  if (id >= -12) return 3; // Float16 … Float64
  if (id >= -14) return DATE;
  if (id >= -18) return TIMESTAMP;
  if (id >= -22) return TIME;
  if (id >= -24) return 14; // Dense and Sparse Union
  if (id >= -26) return INTERVAL;
  return 18; // Duration
}

const MS_PER_DAY = 86_400_000;
const THOUSAND = BigInt(1000);
const MILLION = BigInt(1_000_000);

type ArrowTable = {
  schema: { fields: { name: string; type: unknown }[] };
  getChildAt(index: number): unknown;
  toArray(): unknown[];
};

/**
 * The browser engine's result as rows of JavaScript values, each written the
 * way the server engine writes it: dates and timestamps as text (R197),
 * decimals at their scale (R587), and the columns below as DuckDB's own text.
 */
export function readArrowTable(result: unknown): {
  columns: string[];
  rows: Record<string, unknown>[];
} {
  const table = result as ArrowTable;
  const fields = table.schema.fields;
  const columns = fields.map((f) => f.name);
  const readers = fields.map((f) => arrowCellReader(f.type));
  const texts = fields.map((f, i) =>
    isArrowTextColumn(f.type) ? readArrowTextColumn(table.getChildAt(i)) : null,
  );
  const rows = table.toArray().map((row, r) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((name, i) => {
      const text = texts[i];
      obj[name] = text ? text[r] : readers[i]((row as Record<string, unknown>)[name]);
    });
    return obj;
  });
  return { columns, rows };
}

/** Whether a column's values are read here rather than by arrowCellReader. */
export function isArrowTextColumn(type: unknown): boolean {
  const id = kindOf(type as ArrowType | null);
  return (
    id === DATE ||
    id === TIMESTAMP ||
    id === BINARY ||
    id === LARGE_BINARY ||
    id === FIXED_SIZE_BINARY ||
    id === TIME ||
    id === INTERVAL ||
    id === LIST ||
    id === FIXED_SIZE_LIST ||
    id === STRUCT ||
    id === MAP
  );
}

/**
 * Every value of one result column, top to bottom across its batches, as the
 * server engine writes it: text, or null for a missing value.
 */
export function readArrowTextColumn(vector: unknown): (string | null)[] {
  const column = vector as ArrowVector;
  const reader = new CellReader(column);
  const out: (string | null)[] = [];
  for (const data of column.data) {
    for (let i = 0; i < data.length; i++) {
      out.push(data.getValid(i) ? reader.text(data, i) : null);
    }
  }
  return out;
}

class CellReader {
  /** One Arrow vector per data block, so a leaf value is read by Arrow itself. */
  private readonly leaves = new Map<ArrowData, ArrowVector>();
  private readonly makeVector: new (data: ArrowData[]) => ArrowVector;

  constructor(column: ArrowVector) {
    this.makeVector = (
      column as unknown as { constructor: new (d: ArrowData[]) => ArrowVector }
    ).constructor;
  }

  private leaf(data: ArrowData, i: number): unknown {
    let vector = this.leaves.get(data);
    if (!vector) {
      vector = new this.makeVector([data]);
      this.leaves.set(data, vector);
    }
    return vector.get(i);
  }

  /**
   * One value's text. Inside a list, record or map the server writes a missing
   * value as NULL and quotes a string; at the top a column read here is never
   * a string, and a missing value is null (readArrowTextColumn).
   */
  text(data: ArrowData, i: number): string {
    if (!data.getValid(i)) return "NULL";
    const type = data.type;
    const kind = kindOf(type);
    switch (kind) {
      case LIST:
      case MAP: {
        const offsets = data.valueOffsets!;
        const child = data.children[0];
        const parts: string[] = [];
        for (let k = offsets[i]; k < offsets[i + 1]; k++) {
          parts.push(
            kind === MAP
              ? `${this.text(child.children[0], k)}: ${this.text(child.children[1], k)}`
              : this.text(child, k),
          );
        }
        return kind === MAP ? `{${parts.join(", ")}}` : `[${parts.join(", ")}]`;
      }
      case FIXED_SIZE_LIST: {
        const size = type.listSize ?? 0;
        const parts: string[] = [];
        for (let k = i * size; k < (i + 1) * size; k++) {
          parts.push(this.text(data.children[0], k));
        }
        return `[${parts.join(", ")}]`;
      }
      case STRUCT: {
        const fields = type.children ?? [];
        const parts = fields.map(
          (f, c) => `${quotedText(f.name)}: ${this.text(data.children[c], i)}`,
        );
        return `{${parts.join(", ")}}`;
      }
      case INTERVAL:
        return intervalAt(data, i);
      case DATE:
      case TIMESTAMP:
      case TIME:
        return temporalAt(data, i);
      default:
        return this.leafText(type, this.leaf(data, i));
    }
  }

  private leafText(type: ArrowType, v: unknown): string {
    if (v === null || v === undefined) return "NULL";
    switch (kindOf(type)) {
      case UTF8:
      case LARGE_UTF8:
      case DICTIONARY:
        return quotedText(String(v));
      case BINARY:
      case LARGE_BINARY:
      case FIXED_SIZE_BINARY:
        return blobText(v as Uint8Array);
      case DECIMAL:
        // Arrow prints a DECIMAL's unscaled digits (R587).
        return decimalText(BigInt(String(v)), type.scale ?? 0);
      case BOOL:
        return v ? "true" : "false";
      default:
        return typeof v === "string" ? quotedText(v) : String(v);
    }
  }
}

/**
 * A DATE, TIMESTAMP or TIME, read from the numbers Arrow stores, never through
 * its own reading.
 *
 * FOUND IN R589. Arrow reads a timestamp as milliseconds, so a value lost its
 * microseconds, and the infinite timestamp (DuckDB's largest) failed the whole
 * query: "9223372036854775 is not safe to convert to a number". The stored
 * number is exact, so it is read as it is, by the column's unit: 0 seconds,
 * 1 milliseconds, 2 microseconds, 3 nanoseconds (a DATE: 0 days, 1 ms).
 */
function temporalAt(data: ArrowData, i: number): string {
  const type = data.type;
  const kind = kindOf(type);
  const unit = type.unit ?? 0;
  const raw = (data.values as ArrayLike<number | bigint>)[i];
  const n = typeof raw === "bigint" ? raw : BigInt(raw);
  if (kind === DATE) {
    return dateTextFromDays(unit === 0 ? Number(n) : Math.floor(Number(n) / MS_PER_DAY));
  }
  if (kind === TIME) {
    if (unit === 3) return timeTextFromNanos(n);
    return timeTextFromMicros(unit === 0 ? n * MILLION : unit === 1 ? n * THOUSAND : n);
  }
  const zoned = Boolean(type.timezone);
  if (unit === 3) return timestampTextFromNanos(n);
  return timestampTextFromMicros(unit === 0 ? n * MILLION : unit === 1 ? n * THOUSAND : n, zoned);
}

/**
 * A time span, read from its four 32-bit numbers: months, days, and the
 * nanoseconds as two halves, low first. DuckDB counts in microseconds.
 */
function intervalAt(data: ArrowData, i: number): string {
  const v = data.values as Int32Array;
  // DuckDB sends MONTH_DAY_NANO (unit 2); the two older layouts, read as such.
  if (data.type.unit === 0) return intervalText(v[i], 0, BigInt(0));
  if (data.type.unit === 1) return intervalText(0, v[i * 2], BigInt(v[i * 2 + 1]) * THOUSAND);
  const at = i * 4;
  const nanos = BigInt(v[at + 2] >>> 0) + (BigInt(v[at + 3]) << BigInt(32));
  return intervalText(v[at], v[at + 1], nanos / THOUSAND);
}
