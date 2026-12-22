// A knowledge base nobody has indexed yet.
//
// FOUND BY THE TEST TEAM (2026-12-22): asked how the reverse-logistics playbook
// decides what becomes of a returned item, both the Support Copilot swarm and
// the chatbot answered "I could not find this". The sample is 2,142 characters
// long and answers it; it ships without an index, and the search sent its
// opening lines. After Index was pressed, the page went on saying "Not indexed".
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  jobs: [] as { document_id: string; state: string }[],
  docs: [] as { id: string; is_sample: boolean; content: string }[],
  queued: [] as { ids: string[]; userId: string }[],
}));
vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    let ids: string[] = [];
    const q = {
      select: () => q,
      in: (_c: string, v: string[]) => ((ids = v), q),
      eq: () => q,
      then: (ok: (r: unknown) => unknown) =>
        ok({
          error: null,
          data:
            table === "kb_index_jobs"
              ? db.jobs.filter((j) => ids.includes(j.document_id))
              : db.docs.filter((d) => ids.includes(d.id) && d.is_sample),
        }),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});
vi.mock("@/utils/kb/indexJobs.server", () => ({
  indexDocuments: async (o: { docs: { id: string }[]; userId: string }) => {
    db.queued.push({ ids: o.docs.map((d) => d.id), userId: o.userId });
  },
}));

import { matchUnindexed, searchTerms, WHOLE_DOCUMENT_CHARS } from "@/lib/kbUnindexed";
import { indexSamplesOnUse } from "@/utils/kb/sampleIndexing.server";

const NONE = new Set<string>(["how", "does", "the", "what", "and"]);
/** The sample as the app ships it. */
const migration = readFileSync(
  "supabase/migrations/20260509125326_6976ec52-0478-495e-94d8-3450a5199347.sql",
  "utf8",
);
const heading = migration.indexOf("Disposition Decision Matrix");
const opens = migration.lastIndexOf("$doc$", heading) + "$doc$".length;
const PLAYBOOK = migration.slice(opens, migration.indexOf("$doc$", heading));

describe("a question answered from the text itself", () => {
  it("finds the playbook's answer, which stands below its first lines", () => {
    expect(PLAYBOOK).toContain("Eligibility Window");
    const terms = searchTerms(
      "How does the reverse-logistics playbook decide whether a returned item is restocked, refurbished, or liquidated?",
      NONE,
    );
    const m = matchUnindexed(PLAYBOOK, terms, 280)!;
    expect(m.passages).toContain("Condition Grading");
    expect(m.passages).toContain("Disposition Decision Matrix");
    expect(m.passages.length).toBeLessThanOrEqual(WHOLE_DOCUMENT_CHARS);
  });

  it("sends a long document's passages that hold the words, in reading order", () => {
    const filler = (n: number) =>
      Array.from({ length: n }, (_, i) => `Paragraph ${i} is about the weather in general.`).join(
        "\n\n",
      );
    const text = [
      "Returns are welcome. This opening mentions returns and no more.",
      filler(90),
      "Electronics may be returned within 15 days, with their packaging.",
      filler(90),
      "A manager approves refunds of electronics over 500 dollars.",
      filler(90),
    ].join("\n\n");
    const terms = searchTerms("electronics refund approval and returns", NONE);
    const m = matchUnindexed(text, terms, 280)!;
    expect(m.passages).toContain("within 15 days");
    expect(m.passages).toContain("A manager approves refunds");
    expect(m.passages.indexOf("15 days")).toBeLessThan(m.passages.indexOf("A manager"));
    expect(m.passages.length).toBeLessThan(text.length / 3);
    expect(m.excerpt.length).toBeLessThan(600);
  });

  it("looks for a word in its other forms, in any alphabet", () => {
    expect(searchTerms("What are restocked items? Возвраты!", NONE)).toEqual([
      "are",
      "restock",
      "item",
      "возвраты",
    ]);
    expect(matchUnindexed("Restocking takes a day.", ["restock"], 280)?.terms).toBe(1);
    expect(matchUnindexed("Nothing of the sort.", ["restock"], 280)).toBeNull();
  });
});

describe("a sample is indexed by its first search", () => {
  beforeEach(() => {
    db.jobs = [];
    db.queued = [];
    db.docs = ["a", "b", "c", "d", "mine"].map((id) => ({
      id,
      is_sample: id !== "mine",
      content: "text",
    }));
  });

  it("once, as whoever asked, and never somebody's own document", async () => {
    await indexSamplesOnUse(["a", "mine"], "u1");
    await indexSamplesOnUse(["a", "mine"], "u2");
    expect(db.queued).toEqual([{ ids: ["a"], userId: "u1" }]);
  });

  it("not one that is being indexed, or that failed and waits for a person", async () => {
    db.jobs = [
      { document_id: "b", state: "running" },
      { document_id: "c", state: "failed" },
      { document_id: "d", state: "done" },
    ];
    await indexSamplesOnUse(["b", "c", "d"], "u1");
    expect(db.queued).toEqual([{ ids: ["d"], userId: "u1" }]);
  });

  it("is asked for by the search, which does not wait for it", () => {
    const search = readFileSync("src/utils/tools/kb.server.ts", "utf8");
    expect(search).toMatch(/if \(opts\.userId && samples\.length > 0\)/);
    expect(search).toContain("void indexSamplesOnUse(samples, opts.userId);");
  });
});
