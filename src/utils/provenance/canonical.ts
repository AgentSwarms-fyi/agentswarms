// Deterministic bytes for provenance: the one place where "the same thing"
// must always serialise the same way.
//
// Two features depend on it and would both be quietly wrong without it. A
// passport's signature is taken over these bytes, so a document assembled in a
// different order must not sign differently. A replay compares a result read
// today against a digest taken when the answer was given, so two identical
// result sets must not hash differently because a driver returned columns in
// another order.
//
// Deliberately free of server imports: it is pure, so both the tool layer
// (which hashes results mid-request) and the provenance layer can use it
// without dragging Supabase into the module graph.
import { createHash } from "node:crypto";

import { digestFormatOf, type DigestFormat } from "./actions";

/**
 * JSON with object keys sorted at every level and no incidental whitespace.
 *
 * JSON.stringify preserves INSERTION order, which means two runs that built the
 * same object differently produce different bytes. A signature that depends on
 * property order is one that fails for reasons unrelated to tampering.
 *
 * Arrays keep their order: in a result set, and in a list of data reads, the
 * order is part of what happened.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * The fingerprint format. Bumped whenever the bytes below change shape.
 *
 * A digest is compared for EQUALITY, and inequality raises the loudest alarm
 * this system has: "the record and the data disagree". A format change would
 * make every previously recorded digest mismatch — firing that alarm on every
 * historical read at once, for a reason that has nothing to do with the data.
 * So the format is stamped into the value, and a reader that does not
 * recognise it reports UNKNOWN rather than a mismatch. A reader that does
 * recognise an older one recomputes in THAT format (`digestLike`), so a read
 * recorded before a change is still compared, by the rules it was taken under.
 */
const DIGEST_FORMAT: DigestFormat = "v2";

/**
 * A query result reduced to the thing that is actually being fingerprinted:
 * these columns, in this order, holding these values, in these rows.
 *
 * FOUND FROM THE UI, and the reason this function exists at all. The digest
 * used to be taken over whatever shape the calling code happened to hold.
 * `executeWarehouseQuery` returns rows as OBJECTS keyed by column name
 * (`toObjects`), while `runLakehouseStatement` returns them as ARRAYS of
 * cells. The tool recorded one shape and replay computed the other, so every
 * lakehouse read replayed as "does NOT match the record" — a false accusation
 * of tampering, fired 100% of the time, on data nothing had touched.
 *
 * Normalising here means neither caller has to know or care which shape it is
 * holding, which is the only way two code paths stay agreed over time.
 */
export function normalizeResult(
  columns: readonly string[],
  rows: readonly unknown[],
): { columns: string[]; rows: unknown[][] } {
  const cols = [...columns];
  return {
    columns: cols,
    rows: rows.map((r) =>
      Array.isArray(r) ? [...r] : cols.map((c) => (r as Record<string, unknown>)?.[c]),
    ),
  };
}

/**
 * A short fingerprint of a query result, stored on the audit row at read time.
 *
 * This is what makes replay mean anything. Re-running a query later proves only
 * that the query runs; comparing the new result against the digest recorded at
 * the time proves whether the answer's data was what the record says it was.
 *
 * Column NAMES are part of it: a query whose columns were renamed did not
 * return the same answer, even if every value is identical. Column types are
 * not — they are reported differently by different code paths and would make
 * the digest depend on the route rather than the result.
 *
 * Truncated to 16 hex characters (64 bits). That is a fingerprint for
 * change-detection, not a security boundary — it lives on an append-only audit
 * row the user already owns, and nothing authenticates on it. The passport's
 * signature is the tamper-evidence; this is only ever compared to itself.
 *
 * The rows are taken as a SET (v2, R614): what came back, not the order it
 * came back in. FOUND FROM THE UI: an agent's `GROUP BY customer`, with no
 * ORDER BY, answered Initech, Globex, Acme; the same query on the same table
 * answered Acme, Initech, Globex a minute later, and replay called the
 * untouched table "does NOT match the record". Without an ORDER BY the order
 * means nothing, and with one, the same rows come back in the same order, so
 * nothing a reader could act on is lost. A changed value, an added row or a
 * removed one still changes the fingerprint.
 */
export function resultDigest(columns: readonly string[], rows: readonly unknown[]): string {
  return digestIn(DIGEST_FORMAT, columns, rows);
}

/**
 * This result's fingerprint in the format `recorded` was taken in, so a
 * replay compares like with like: a read recorded as v1 is still checked, row
 * order included, as it was before v2. Null when the format is unknown here.
 */
export function digestLike(
  recorded: string | null,
  columns: readonly string[],
  rows: readonly unknown[],
): string | null {
  const format = digestFormatOf(recorded);
  return format ? digestIn(format, columns, rows) : null;
}

/**
 * The most rows a v1 comparison tries in every order: 8! is 40,320 hashes, a
 * few tens of milliseconds, and paid only when the order as returned missed.
 */
export const V1_ORDER_SEARCH_MAX_ROWS = 8;

/** A re-run held up against the fingerprint recorded when the answer was given. */
export type RecordComparison = {
  /**
   * True: the same result. False: a measured difference. Null: it cannot be
   * told, because the recorded format is unknown here, or (see `orderUnknown`)
   * the record counted an order the query never fixed.
   */
  matches: boolean | null;
  /**
   * A v1 record, rows back in another order, too many rows to try every
   * order, and no ORDER BY to say the order meant anything.
   */
  orderUnknown: boolean;
  /**
   * The verdict depended on the order the rows came back in: a v1 record of
   * an ordered query with more rows than are tried in every order.
   */
  countsOrder: boolean;
};

/**
 * Does this re-run hold the result the record was taken over?
 *
 * A v2 record is a set, so the fingerprint answers that directly. A v1 record
 * counted row order, which a query with no ORDER BY never promised.
 *
 * FOUND ON 8080, after v2 (R614). The Orders analyst's answer recorded in v1
 * (Initech, Globex, Acme) replayed as "does NOT match the record" against its
 * own snapshot, while the same query today, on the same values, came back
 * "unchanged since the answer was given". The as-of run had answered Acme,
 * Initech, Globex. So for a v1 record, a miss is tried again in every order
 * when the result is small enough: a match in any order is the same rows, and
 * no match in any order is a measured difference. Above that, a query with an
 * ORDER BY is still compared in order, as it was recorded; one without
 * returns "cannot be told", never the tampering verdict on the strength of an
 * order nobody asked for.
 */
export function compareWithRecord(
  recorded: string | null,
  columns: readonly string[],
  rows: readonly unknown[],
  opts: { orderFixed: boolean },
): RecordComparison {
  const none = { orderUnknown: false, countsOrder: false };
  const format = digestFormatOf(recorded);
  if (!format || !recorded) return { matches: null, ...none };
  if (digestIn(format, columns, rows) === recorded) return { matches: true, ...none };
  if (format !== "v1") return { matches: false, ...none };
  if (rows.length <= V1_ORDER_SEARCH_MAX_ROWS) {
    return { matches: someOrderIsV1(recorded, columns, rows), ...none };
  }
  return opts.orderFixed
    ? { matches: false, orderUnknown: false, countsOrder: true }
    : { matches: null, orderUnknown: true, countsOrder: false };
}

/**
 * Whether these rows, in some order, have the v1 fingerprint `recorded`.
 * Heap's algorithm over each row's canonical bytes, assembled the way
 * `digestIn` assembles a v1 body ({"columns":…,"rows":[…]}, keys sorted), so
 * no row is serialised more than once.
 */
function someOrderIsV1(
  recorded: string,
  columns: readonly string[],
  rows: readonly unknown[],
): boolean {
  const result = normalizeResult(columns, rows);
  const head = `{"columns":${canonicalJson(result.columns)},"rows":[`;
  const parts = result.rows.map(canonicalJson);
  const isRecorded = () =>
    `v1:${createHash("sha256")
      .update(`${head}${parts.join(",")}]}`)
      .digest("hex")
      .slice(0, 16)}` === recorded;
  if (isRecorded()) return true;
  const c = new Array<number>(parts.length).fill(0);
  let i = 1;
  while (i < parts.length) {
    if (c[i] < i) {
      const j = i % 2 === 0 ? 0 : c[i];
      [parts[j], parts[i]] = [parts[i], parts[j]];
      if (isRecorded()) return true;
      c[i] += 1;
      i = 1;
    } else {
      c[i] = 0;
      i += 1;
    }
  }
  return false;
}

function digestIn(
  format: DigestFormat,
  columns: readonly string[],
  rows: readonly unknown[],
): string {
  const result = normalizeResult(columns, rows);
  const body =
    format === "v1"
      ? result
      : {
          columns: result.columns,
          // Sorted by each row's own canonical bytes: a total order that does
          // not depend on the locale, the engine or the column types.
          rows: result.rows
            .map((r) => [canonicalJson(r), r] as const)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([, r]) => r),
        };
  const hash = createHash("sha256").update(canonicalJson(body)).digest("hex").slice(0, 16);
  return `${format}:${hash}`;
}

/**
 * Can this recorded digest be compared to one we compute today?
 *
 * False for anything written in a format this build does not know. The caller
 * must then report the comparison as unknown — never as a mismatch.
 */
export function isComparableDigest(recorded: string | null): boolean {
  return digestFormatOf(recorded) !== null;
}
