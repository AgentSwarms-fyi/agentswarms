// An indexing somebody asked for is taken now, not by the next maintenance pass.
//
// Found on the page (2026-12-22): three small documents stayed "Waiting to be
// indexed" for a minute. The app's clock was half a second ahead of the
// database's, which decides whether a job is due, so it was not due yet.
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  jobs: [] as Record<string, unknown>[],
  /** How far the database's clock is behind this one's. */
  behindMs: 0,
  taken: [] as string[],
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const answer = (data: unknown) => {
    const q: Record<string, unknown> = {};
    for (const step of ["select", "in", "eq", "not", "limit", "update"]) q[step] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data, error: null }));
    return q;
  };
  return {
    supabaseAdmin: {
      from: (table: string) => ({
        ...answer(table === "kb_index_jobs" ? h.jobs : []),
        upsert: async (rows: Record<string, unknown>[]) => {
          h.jobs = rows;
          return { error: null };
        },
      }),
      // kb_claim_index_jobs: queued, and due by the database's clock.
      rpc: async () => {
        const now = Date.now() - h.behindMs;
        const due = h.jobs.filter(
          (j) => j.state === "queued" && Date.parse(String(j.next_attempt_at)) <= now,
        );
        for (const j of due) {
          j.state = "running";
          h.taken.push(String(j.document_id));
        }
        return { data: due, error: null };
      },
    },
  };
});
vi.mock("@/utils/tools/embedTarget.server", () => ({
  resolveEmbedArgs: async () => ({ openaiKey: "k", defaults: { model: "m" } }),
}));
vi.mock("@/utils/accountDeletion.server", () => ({ deletedOwnerRefusal: async () => null }));
vi.mock("@/utils/tools/embedding.server", () => ({
  embedAndStoreDocuments: async () => ({ documentsProcessed: 1, chunksInserted: 1, warnings: [] }),
  readDocSettings: () => ({ chunk: {}, mode: "flat" }),
}));

import { indexDocuments } from "@/utils/kb/indexJobs.server";

it.each([0, 500, 30_000])("with the database's clock %i ms behind", async (behindMs) => {
  h.behindMs = behindMs;
  h.jobs = [];
  h.taken = [];
  await indexDocuments({
    docs: [{ id: "d1", knowledge_base_id: "kb", user_id: "u", content: "text", metadata: null }],
    userId: "u",
    waitMs: 1000,
  } as unknown as Parameters<typeof indexDocuments>[0]);
  expect(h.taken).toEqual(["d1"]);
  // Asked for just now, all the same: the order among jobs goes by this.
  expect(Date.now() - Date.parse(String(h.jobs[0].queued_at))).toBeLessThan(10_000);
});
