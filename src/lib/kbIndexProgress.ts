// How far a document's indexing is, in the page's words.
//
// A document with some of its passages stored used to read "Indexed · 7808
// chunks" like one that has them all. The job behind it (kb_index_jobs) knows
// how many it makes, so the page says both numbers until they are the same.

export type IndexJob = {
  document_id: string;
  state: string;
  /** Passages the document makes; null until it has been read. */
  expected: number | null;
  stored: number;
  error: string | null;
  attempts: number;
};

export type IndexLine = {
  /** going: being indexed or about to be; stopped: a person has to act. */
  kind: "going" | "stopped";
  text: string;
  /** Why, when it stopped or is being tried again. */
  why: string | null;
};

const n = (x: number) => x.toLocaleString("en-US");

export const indexing = (j: IndexJob): boolean => j.state === "queued" || j.state === "running";

/** One document's badge, or null when its indexing is finished. */
export function indexLine(j: IndexJob): IndexLine | null {
  const of = j.expected ? `${n(j.stored)} of ${n(j.expected)}` : null;
  if (j.state === "running")
    return { kind: "going", text: of ? `Indexing ${of}` : "Reading the document", why: null };
  if (j.state === "queued") {
    if (j.attempts === 0) return { kind: "going", text: "Waiting to be indexed", why: null };
    return {
      kind: "going",
      text: of ? `Trying again soon · ${of}` : "Trying again soon",
      why: j.error,
    };
  }
  if (j.state === "failed")
    return {
      kind: "stopped",
      text: j.stored > 0 && of ? `Partly indexed · ${of}` : "Not indexed",
      why: j.error,
    };
  return null;
}

/** Everything being indexed now, as one line and one bar; null when nothing is. */
export function indexTotal(
  jobs: Iterable<IndexJob>,
): { text: string; percent: number; documents: number } | null {
  const going = [...jobs].filter(indexing);
  if (going.length === 0) return null;
  const expected = going.reduce((s, j) => s + (j.expected ?? 0), 0);
  const stored = going.reduce((s, j) => s + (j.expected ? j.stored : 0), 0);
  const docs = `${n(going.length)} document${going.length === 1 ? "" : "s"}`;
  return {
    documents: going.length,
    percent: expected ? Math.min(100, (stored / expected) * 100) : 0,
    text: expected
      ? `Indexing ${n(stored)} of ${n(expected)} passages · ${docs}`
      : `Reading ${docs}`,
  };
}
