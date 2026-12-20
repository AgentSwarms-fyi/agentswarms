// The excerpt on a source card is the part the answer rests on.
//
// FOUND IN A UI TEST: an agent asked about one line of a 2.6 MB handbook
// answered it correctly, and the card under the answer quoted an unrelated
// passage, the first of the twelve the document had brought.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { citesSource, citingText, leadingText, sourceExcerpt } from "@/lib/sourceExcerpt";

const other =
  "t stream until it ended. Severity: high (streaming did not stream). Seen in R363 as a streamed " +
  "call that sends nothing until its answer is complete. Not the output guardrails, which pass each " +
  "chunk on as it comes, nor any of the chat route's other wrappers. The server compresses " +
  "responses, and the compressor held the first bytes until the last had arrived.";
const right =
  "The Quarantine tab lists them, newest first, with where each came from and why. A run keeps at " +
  "most 1,000 and counts the rest, and every message is purged after 30 days. A run that sets any " +
  "aside tells the owner once, with the first reason.";
const more =
  "An object-storage source reads its whole prefix on every run. That is right for a small one. " +
  "Listing a folder of a million files takes minutes, whatever the run then does with them.";
const source = [other, more, right, more].join(" … ");
const answer =
  "A streaming run sets aside at most 1,000 unreadable messages, and every message is purged after 30 days [1].";

describe("the excerpt under an answer", () => {
  it("is the passage the citing sentence came from, not the source's first lines", () => {
    const shown = sourceExcerpt(source, answer, 1);
    expect(shown).toContain("at most 1,000");
    expect(shown).toContain("purged after 30 days");
    expect(shown).not.toContain("compressor");
    expect(shown.startsWith("… ")).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(326);
  });

  it("follows the sentence that cites that source, when the answer cites several", () => {
    const two = `A folder of a million files takes minutes to list [2]. ${answer}`;
    expect(sourceExcerpt(source, two, 2)).toContain("million files");
    expect(sourceExcerpt(source, two, 1)).toContain("1,000");
    expect(citingText("First [1]. Second [2, 3]. Third.", 3).trim()).toBe("Second  .");
    // A mark after the full stop belongs to the sentence before it.
    expect(citingText("Purged after 30 days. [1] Nothing else.", 1)).toMatch(
      /Purged after 30 days/,
    );
  });

  it("reads back to the mark before, where the subject was named", () => {
    // Seen on screen: the mark was on the second sentence, the setting's name in
    // the first, and the excerpt followed "value" and "set" to another passage.
    const said =
      "The FETCH_MODE setting says how the proxy gets the allow-list. The value used on AWS is set to pull [1].";
    const doc = [
      "The value of a blank setting is not set. Each value is set in one place, and the value set there wins over the value that was set before it, whatever set it.",
      "The proxy fetches the allow-list from the app (FETCH_MODE=pull).",
    ].join(" … ");
    expect(leadingText(said, 1)).toContain("FETCH_MODE");
    expect(sourceExcerpt(`${other} … ${doc} … ${more}`, said, 1)).toContain("FETCH_MODE=pull");
    // Not past an earlier mark: that sentence rests on something else.
    expect(leadingText("Cats sleep [2]. Dogs run. They bark [1].", 1).trim()).toBe("Dogs run.");
  });

  it("reads the whole answer when nothing is marked, and the beginning when nothing matches", () => {
    expect(sourceExcerpt(source, "It keeps 1,000 and purges after 30 days.", 1)).toContain("1,000");
    expect(sourceExcerpt(source, "Zebras graze quietly [1].", 1).startsWith("t stream")).toBe(true);
    expect(sourceExcerpt(source, "", 1)).toBe(source);
  });

  it("leaves a short source as it is", () => {
    expect(sourceExcerpt("Refunds within 30 days.", answer, 1)).toBe("Refunds within 30 days.");
  });

  it("knows a source the answer did not use", () => {
    expect(citesSource("Web search is not configured.", 1)).toBe(false);
    expect(citesSource("At most 1,000 [2, 1].", 1)).toBe(true);
    expect(citesSource("See list[10] and [12].", 1)).toBe(false);
  });

  it("is what the card shows", () => {
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain("sourceExcerpt(s.snippet, answer, s.index)");
    expect(page).toContain("Found by the search, not cited in this answer.");
  });
});
