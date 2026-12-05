// Which audit actions count as a data read.
//
// Pure and import-free on purpose: the server assembles passports with it and
// the traces UI renders counts with it, and those two must never disagree about
// what a "data read" is. A copy on each side is how they drift.
/**
 * Is this audit action a READ OF DATA, as opposed to something else that
 * happened while the decision was underway?
 *
 * FOUND FROM THE UI. Every audit row on the chain was being counted and
 * rendered as a data read, including `agent.chat` -- the row that records the
 * answer itself. A decision with one knowledge-base search reported "2 data
 * reads", and the passport said the same in writing.
 *
 * Overstating the evidence is the one failure this whole feature exists to
 * prevent: an examiner who checks a claim of two reads and finds one stops
 * believing the rest of the document. Non-reads are still shown and still
 * exported -- they are part of what happened -- they are simply not counted as
 * reads.
 *
 * The rule is a suffix rather than a list so a new data tool is counted the day
 * it ships: forgetting to add an action here would silently undercount, which
 * is the same class of error in the other direction. `..._refused` deliberately
 * fails the test — a read that was denied read nothing.
 */
export function isDataRead(action: string): boolean {
  return action.endsWith("query") || action === "kb.search" || action === "lakehouse.select";
}

/**
 * The result-fingerprint formats this build can recompute, oldest first.
 *
 * v1 hashed the rows in the order the query returned them. v2 (R614) hashes
 * them as a set: a GROUP BY with no ORDER BY returns the same rows in a
 * different order from one run to the next, and v1 called that "does NOT
 * match the record". Here, not beside the hashing, because the traces page
 * must say "older format" only of a fingerprint that truly cannot be compared,
 * and it cannot import the hashing (node:crypto).
 */
export const DIGEST_FORMATS = ["v1", "v2"] as const;
export type DigestFormat = (typeof DIGEST_FORMATS)[number];

/** The format a recorded fingerprint was taken in, or null when this build knows none. */
export function digestFormatOf(recorded: string | null | undefined): DigestFormat | null {
  const m = typeof recorded === "string" ? /^(v\d+):[0-9a-f]+$/.exec(recorded) : null;
  return m && (DIGEST_FORMATS as readonly string[]).includes(m[1]) ? (m[1] as DigestFormat) : null;
}

/** What these rules need from an audit row. */
export type ReadEvent = { action: string; detail: unknown };

function detailField(detail: unknown, key: string): unknown {
  return detail && typeof detail === "object"
    ? (detail as Record<string, unknown>)[key]
    : undefined;
}

/**
 * Did this read go to the lakehouse, the one store here that keeps snapshot
 * history? Replay time-travels exactly these reads, and nothing else.
 */
export function isLakehouseRead(e: ReadEvent): boolean {
  return e.action === "lakehouse.select" || detailField(e.detail, "provider") === "lakehouse";
}

/**
 * Can this read be re-run against the data exactly as it was? A lakehouse read
 * whose query text was recorded, and only that.
 */
export function canRerunAsOfSnapshot(e: ReadEvent): boolean {
  const sql = detailField(e.detail, "sql");
  return isLakehouseRead(e) && typeof sql === "string" && sql !== "";
}

export type Reproducibility = {
  /** A lakehouse snapshot was recorded when the decision began. */
  snapshot: boolean;
  /** Data reads the decision made. */
  reads: number;
  /** Of those, the ones that can be re-run as of the snapshot (0 without one). */
  rerunnable: number;
  /** Every data read can be re-run as of the snapshot, and there was one. */
  reproducible: boolean;
};

/**
 * Can this answer be asked again against the data exactly as it was?
 *
 * FOUND IN R612. "Reproducible" used to mean only that a lakehouse snapshot was
 * recorded, and one is recorded for every decision while the lakehouse is on.
 * An answer grounded in a knowledge-base search, an uploaded dataset or an
 * external Postgres — none of which keep history — was badged "reproducible ·
 * snapshot 998", its tooltip said "its queries can be re-run against it", and
 * the passport wrote the same, while Replay on the same answer re-ran nothing.
 * The snapshot only makes LAKEHOUSE reads re-runnable as they were, so the
 * claim is now made read by read: all of them, some of them, or none.
 */
export function reproducibility(
  snapshotId: string | null,
  events: readonly ReadEvent[],
): Reproducibility {
  const snapshot = snapshotId !== null && !snapshotId.startsWith("nosnap");
  const reads = events.filter((e) => isDataRead(e.action));
  const rerunnable = snapshot ? reads.filter(canRerunAsOfSnapshot).length : 0;
  return {
    snapshot,
    reads: reads.length,
    rerunnable,
    reproducible: reads.length > 0 && rerunnable === reads.length,
  };
}
