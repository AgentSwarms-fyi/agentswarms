// The part of a source that an answer rests on, for the card under the answer.
//
// FOUND IN A UI TEST (2026-12-20): one number is one DOCUMENT, and a large
// document now brings up to twelve passages under it. The card showed the first
// lines of them joined, so an answer that was right, and rightly cited, sat
// above an excerpt about something else. What is shown is the stretch of the
// source that shares the most with the sentences citing it, the rarer words and
// the figures counting for more. No model is asked; with nothing in common, the
// source's beginning is shown, as before.

const STOP = new Set(
  (
    "the and for are was were with that this from have has had not but you your its it's they them " +
    "their there then than when what which who will would can could should may must does did done " +
    "into onto over under about after before between each every any all most more some such only " +
    "also just one how why where been being our out per via use used uses using"
  ).split(" "),
);

/** A word as it is compared: lower case, plural and tense endings dropped. */
function stem(w: string): string {
  if (/\d/.test(w)) return w.replace(/[,_]/g, "");
  return w.length > 5 ? w.replace(/(?:ings?|ed|es|s|ly)$/, "") : w.replace(/s$/, "");
}

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_.,-]*[\p{L}\p{N}]|\p{N}/gu) ?? [])
    .filter((w) => (w.length > 2 || /\d/.test(w)) && !STOP.has(w))
    .map(stem);
}

/** Whether `text` cites source `index`, as [1] or in a list like [1, 3]. */
export function citesSource(text: string, index: number): boolean {
  return [...text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].some((m) =>
    m[1].split(",").some((n) => Number(n) === index),
  );
}

function sentencesOf(answer: string): string[] {
  return (
    answer
      .split(/(?<=[.!?](?:\s*\[[\d,\s]+\])*)\s+|\n+/)
      // "… after 30 days. [1]": the mark after a full stop belongs to the
      // sentence before it.
      .reduce<string[]>((out, s) => {
        if (/^\[[\d,\s]+\]\.?$/.test(s.trim()) && out.length) out[out.length - 1] += ` ${s}`;
        else out.push(s);
        return out;
      }, [])
  );
}
const unmarked = (s: string) => s.replace(/\[[\d,\s]+\]/g, " ");

/** The answer's sentences that cite source `index`, or the whole answer. */
export function citingText(answer: string, index: number): string {
  const citing = sentencesOf(answer).filter((s) => citesSource(s, index));
  return unmarked((citing.length ? citing : [answer]).join(" "));
}

/**
 * What was said on the way to each of those marks, back to the mark before: an
 * answer often names its subject in one sentence and cites in the next.
 */
export function leadingText(answer: string, index: number): string {
  const lead: string[] = [];
  let since: string[] = [];
  for (const s of sentencesOf(answer)) {
    if (citesSource(s, index)) lead.push(...since);
    if (/\[\d/.test(s)) since = [];
    else since.push(s);
  }
  return unmarked(lead.join(" "));
}

/**
 * The stretch of `snippet`, about `max` characters, that best matches what the
 * answer says where it cites source `index`.
 */
export function sourceExcerpt(snippet: string, answer: string, index: number, max = 320): string {
  if (snippet.length <= max) return snippet;
  // What the citing sentence says counts in full, what led up to it for less.
  const wanted = new Map<string, number>();
  for (const w of words(leadingText(answer, index))) wanted.set(w, 0.6);
  for (const w of words(citingText(answer, index))) wanted.set(w, 1);
  if (wanted.size === 0) return snippet;

  // Sentences and the joins between passages are where a stretch may begin.
  const starts = [0];
  for (const m of snippet.matchAll(/(?:[.!?;|]["')\]*]*|…)\s+/g)) {
    const at = m.index + m[0].length;
    if (at < snippet.length) starts.push(at);
  }
  // A word the source uses everywhere says little about where the answer is.
  const times = new Map<string, number>();
  for (const w of words(snippet)) if (wanted.has(w)) times.set(w, (times.get(w) ?? 0) + 1);
  // A figure, or a name such as MAX_ROWS, says more than a word.
  const weight = (w: string) =>
    ((wanted.get(w) ?? 0) * (/[\d_]/.test(w) ? 2 : 1)) / Math.sqrt(times.get(w) ?? 1);

  let best = { at: 0, score: 0 };
  for (const at of starts) {
    // Nothing to gain from starting so late that the stretch is half empty,
    // unless the source ends there.
    let score = 0;
    for (const w of new Set(words(snippet.slice(at, at + max)))) {
      if (wanted.has(w)) score += weight(w);
    }
    if (score > best.score) best = { at, score };
  }
  const end = best.at + max;
  const cut = snippet.slice(best.at, end);
  return (
    (best.at > 0 ? "… " : "") +
    (end < snippet.length ? `${cut.replace(/\s+\S*$/, "")} …` : cut).trim()
  );
}
