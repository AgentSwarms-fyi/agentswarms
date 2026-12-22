// Finding an answer in a document that has no index yet.
//
// FOUND BY THE TEST TEAM (2026-12-22). A document without passages was read for
// the question's words and 560 characters around the best of them were sent.
// The sample playbook says how a returned item is graded further down than
// that, so the agent was sent its first lines and said it could not find the
// answer, which was in the document it had just cited.
//
// A short document is now sent whole. A long one is cut into passages as
// indexing would, and the ones that hold the question's words are sent, in the
// order they are read. Documents that matched less keep the short excerpt, so
// a word in common does not fill the prompt.
import { chunkText } from "@/lib/kbChunking";

/** A document up to this long is sent whole. */
export const WHOLE_DOCUMENT_CHARS = 4_000;
/** Passages of a longer one, and how many at most. */
const PASSAGE_TOKENS = 300;
const PASSAGES = 3;

/**
 * The words of a question worth looking for, cut to what they share with their
 * other forms: "restocked" is found where the text says "restocking".
 */
export function searchTerms(question: string, stop: ReadonlySet<string>): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [
    ...new Set(
      words
        .filter((w) => w.length >= 3 && !stop.has(w))
        .map((w) => w.replace(/(?<=.{4})(?:ings?|ed|es|s)$/, "")),
    ),
  ];
}

export type UnindexedMatch = {
  /** How many of the question's words the document holds. */
  terms: number;
  score: number;
  /** What to send of the document that matched best. */
  passages: string;
  /** What to send of one that matched less. */
  excerpt: string;
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a document says to these words, or null when it holds none of them. */
export function matchUnindexed(
  content: string,
  terms: readonly string[],
  radius: number,
): UnindexedMatch | null {
  const text = content.trim();
  const lower = text.toLowerCase();
  const held = terms.filter((t) => lower.includes(t));
  if (held.length === 0) return null;

  // The place with the most of the words around it.
  let score = 0;
  let best = 0;
  let bestNear = 0;
  for (const term of held) {
    let count = 0;
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) {
      count++;
      const near = lower.slice(Math.max(0, at - radius), at + radius);
      const nearby = held.filter((t) => near.includes(t)).length;
      if (nearby > bestNear) {
        bestNear = nearby;
        best = at;
      }
    }
    score += Math.min(count, 5);
  }
  const from = Math.max(0, best - radius);
  const to = Math.min(text.length, best + radius);
  const excerpt = `${from > 0 ? "…" : ""}${oneLine(text.slice(from, to))}${to < text.length ? "…" : ""}`;
  if (text.length <= WHOLE_DOCUMENT_CHARS)
    return { terms: held.length, score, excerpt, passages: oneLine(text) };

  const cut = chunkText(text, { chunkSize: PASSAGE_TOKENS, chunkOverlap: 0 });
  const inPassage = cut.map((p) => {
    const l = p.toLowerCase();
    return held.filter((t) => l.includes(t));
  });
  // A word in every passage tells them apart less than one in two of them.
  const weight = new Map(
    held.map((t) => [t, 1 / inPassage.filter((ws) => ws.includes(t)).length] as const),
  );
  const chosen = cut
    .map((p, i) => ({ i, p, w: inPassage[i].reduce((n, t) => n + 1 + weight.get(t)!, 0) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .slice(0, PASSAGES)
    .sort((a, b) => a.i - b.i);
  return {
    terms: held.length,
    score,
    excerpt,
    passages: chosen.length > 0 ? chosen.map((x) => oneLine(x.p)).join(" … ") : excerpt,
  };
}
