// A document is never called indexed when part of it is missing.
//
// FOUND ON THE FIRST REAL AWS INSTALL: a 2,026-page document made about 8,400
// passages, the database ran out of time on the 123rd batch, and 7,808 were
// kept under "Indexed 2/2 documents". These run the real writer against a
// stand-in database that behaves the same way.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/budgetGuard.server", () => ({ budgetRefusal: async () => null }));
vi.mock("@/utils/observability/recordGatewayUsage.server", () => ({
  recordGatewayCall: async () => {},
}));
const calls = { embedded: 0, fail: [] as string[] };
vi.mock("@/utils/ssrfGuard.server", () => ({
  providerFetch: async (_url: string, init: { body: string }) => {
    const said = calls.fail.shift();
    if (said) return new Response("busy", { status: Number(said) });
    const input = (JSON.parse(init.body) as { input: string[] }).input;
    calls.embedded += input.length;
    return Response.json({
      data: input.map((_t, index) => ({ index, embedding: [1, 2, 3] })),
    });
  },
}));

import { indexLine, indexTotal, type IndexJob } from "@/lib/kbIndexProgress";
import { stillIndexing, indexNote } from "@/lib/kbIndexNote";
import { embedAndStoreDocuments } from "@/utils/tools/embedding.server";
import { embedInSteps, outOfTime, passing } from "@/utils/tools/storePassages.server";
import { worthRetrying } from "@/utils/kb/indexJobs.server";

type Row = { id: string; document_id: string; chunk_index: number; [k: string]: unknown };

/** kb_chunks and the tables beside it, with a limit on what one write may take. */
function database(opts: { atMost?: number; drop?: number[] } = {}) {
  const chunks = new Map<string, Row>();
  const writes: number[] = [];
  let write = 0;
  let next = 0;
  const filters = () => {
    const tests: ((r: Row) => boolean)[] = [];
    let limit = Infinity;
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
      gte: (c: string, v: number) => (tests.push((r) => Number(r[c]) >= v), q),
      gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), q),
      order: () => q,
      limit: (n: number) => ((limit = n), q),
      update: () => q,
      delete: () => ((q.deleting = true), q),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    const rows = () =>
      [...chunks.values()]
        .filter((r) => tests.every((t) => t(r)))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit);
    q.then = (ok: (v: unknown) => unknown) => {
      const got = rows();
      if (q.deleting) for (const r of got) chunks.delete(`${r.document_id}#${r.chunk_index}`);
      return Promise.resolve(ok({ data: q.deleting ? null : got, error: null }));
    };
    return q;
  };
  const sb = {
    from: (table: string) => {
      if (table !== "kb_chunks") {
        const none = filters();
        none.then = (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data: [], error: null }));
        return none;
      }
      return {
        ...filters(),
        upsert: async (rows: Row[]) => {
          write++;
          if (opts.drop?.includes(write)) return { error: { message: "TypeError: fetch failed" } };
          if (opts.atMost && rows.length > opts.atMost)
            return {
              error: { code: "57014", message: "canceling statement due to statement timeout" },
            };
          writes.push(rows.length);
          for (const r of rows) {
            const k = `${r.document_id}#${r.chunk_index}`;
            chunks.set(k, { ...r, id: chunks.get(k)?.id ?? String(next++).padStart(6, "0") });
          }
          return { error: null };
        },
      };
    },
  };
  return { sb: sb as never, chunks, writes };
}

const text = (passages: number, word = "word") =>
  Array.from({ length: passages }, (_, i) => `${word} ${i} ${"x".repeat(1900)}`).join("\n\n");
const doc = (content: string, metadata: Record<string, unknown> = {}) => ({
  id: "d1",
  knowledge_base_id: "kb",
  user_id: "u",
  content,
  metadata: { chunk_strategy: "paragraph", chunk_size: 500, chunk_overlap: 0, ...metadata },
});
const run = (db: ReturnType<typeof database>, d: ReturnType<typeof doc>, more = {}) =>
  embedAndStoreDocuments({
    sb: db.sb,
    docs: [d],
    openaiKey: "k",
    endpoint: "https://provider/embeddings",
    allowCustomModel: true,
    defaults: { model: "nomic-embed-text" },
    ...more,
  });

beforeEach(() => {
  calls.embedded = 0;
  calls.fail = [];
});

describe("storing a large document's passages", () => {
  it("writes a batch the database had no time for in halves, and loses none", async () => {
    const db = database({ atMost: 10 });
    const seen: number[] = [];
    let plan = 0;
    const r = await run(db, doc(text(300)), {
      onPlan: async (m: Map<string, number>) => void (plan = m.get("d1")!),
      onProgress: async (_id: string, stored: number) => void seen.push(stored),
    });
    expect(plan).toBeGreaterThan(200);
    expect(r.chunksInserted).toBe(plan);
    expect(db.chunks.size).toBe(plan);
    // 64, 32, 16 were too many; the rest went in eights without trying again.
    expect(Math.max(...db.writes)).toBe(8);
    expect(seen.at(-1)).toBe(plan);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it("writes again after a dropped connection, and embeds again after a busy provider", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const db = database({ drop: [2] });
    calls.fail = ["429"];
    await run(db, doc(text(120)));
    vi.useRealTimers();
    expect(db.chunks.size).toBe(calls.embedded);
  });

  it("goes on from what an earlier try stored, and embeds none of it again", async () => {
    const db = database();
    await run(db, doc(text(150)));
    const all = db.chunks.size;
    for (const [k, r] of [...db.chunks]) if (r.chunk_index >= 100) db.chunks.delete(k);
    calls.embedded = 0;
    const seen: number[] = [];
    await run(db, doc(text(150)), {
      resumeFrom: new Map([["d1", 100]]),
      onProgress: async (_id: string, stored: number) => void seen.push(stored),
    });
    expect(db.chunks.size).toBe(all);
    expect(calls.embedded).toBe(all - 100);
    expect(seen[0]).toBeGreaterThan(100);
  });

  it("keeps the old passages until the new are in, and drops what is left over", async () => {
    const db = database();
    await run(db, doc(text(90, "old")));
    const before = db.chunks.size;
    // The provider refuses: the document is searchable as it was.
    calls.fail = ["401"];
    await expect(run(db, doc(text(40, "new")))).rejects.toThrow(/embeddings 401/);
    expect(db.chunks.size).toBe(before);
    await run(db, doc(text(40, "new")));
    expect(db.chunks.size).toBeLessThan(before);
    expect([...db.chunks.values()].some((r) => String(r.content).includes("old"))).toBe(false);
    await run(db, doc(""));
    expect(db.chunks.size).toBe(0);
  });

  it("starts afresh when the model is another, whose vectors do not compare", async () => {
    const db = database();
    await run(db, doc(text(20), { embedding_model: "nomic-embed-text" }));
    calls.fail = ["401"];
    const other = { defaults: { model: "mxbai-embed-large" } };
    await expect(
      run(db, doc(text(20), { embedding_model: "nomic-embed-text" }), other),
    ).rejects.toThrow();
    expect(db.chunks.size).toBe(0);
  });

  it("asks the provider for the model it was resolved with, not OpenAI's", () => {
    const src = readFileSync("src/utils/tools/embedding.server.ts", "utf8");
    expect(src).toContain("const model = opts.defaults?.model || perDoc.model;");
  });
});

describe("which failures are tried again", () => {
  it("tells the database's time limit, a passing fault and a refusal apart", () => {
    expect(outOfTime({ code: "57014", message: "" })).toBe(true);
    expect(passing({ code: "53300", message: "too many connections" })).toBe(true);
    expect(passing({ message: "TypeError: fetch failed" })).toBe(true);
    expect(passing({ code: "42501", message: "permission denied for table kb_chunks" })).toBe(
      false,
    );
    for (const again of ["embeddings 429: x", "embeddings 503: x", "storing passages failed: y"])
      expect(worthRetrying(again), again).toBe(true);
    for (const not of [
      "embeddings 401: bad key",
      "You have reached your monthly AI budget ($1).",
      "No embedding provider is connected",
    ])
      expect(worthRetrying(not), not).toBe(false);
  });

  it("throws a refusal from the provider at once", async () => {
    let tries = 0;
    await expect(
      embedInSteps(async () => {
        tries++;
        throw new Error("embeddings 402: no credit");
      }, 1),
    ).rejects.toThrow("402");
    expect(tries).toBe(1);
  });
});

describe("what the page says", () => {
  const job = (over: Partial<IndexJob>): IndexJob => ({
    document_id: "d1",
    state: "running",
    expected: 8400,
    stored: 3000,
    error: null,
    attempts: 1,
    ...over,
  });

  it("counts while it goes, and never calls part of a document indexed", () => {
    expect(indexLine(job({}))?.text).toBe("Indexing 3,000 of 8,400");
    expect(indexLine(job({ expected: null, stored: 0 }))?.text).toBe("Reading the document");
    expect(indexLine(job({ state: "queued", attempts: 0 }))?.text).toBe("Waiting to be indexed");
    expect(indexLine(job({ state: "failed", stored: 7808, error: "why" }))).toEqual({
      kind: "stopped",
      text: "Partly indexed · 7,808 of 8,400",
      why: "why",
    });
    expect(indexLine(job({ state: "failed", stored: 0 }))?.text).toBe("Not indexed");
    expect(indexLine(job({ state: "done", stored: 8400 }))).toBeNull();
    expect(indexTotal([job({}), job({ state: "failed" })])).toEqual({
      documents: 1,
      percent: (3000 / 8400) * 100,
      text: "Indexing 3,000 of 8,400 passages · 1 document",
    });
    expect(indexTotal([job({ state: "failed" })])).toBeNull();
  });

  it("says a background indexing goes on, and a failed one as a failure", () => {
    expect(stillIndexing({ ok: { running: 1 } })).toMatch(/in the background/);
    expect(stillIndexing({ ok: { running: 0 } })).toBeNull();
    expect(
      indexNote({ ok: { error: "The embedding provider says the account has no credit left." } }),
    ).toMatch(/^Not indexed yet: The embedding provider says/);
  });

  it("every way a document comes in is a job, so none ends with its request", () => {
    for (const f of [
      "src/utils/tools/kbEmbed.functions.ts",
      "src/routes/api/kb/ingest-url.ts",
      "src/routes/api/kb/ingest-github.ts",
      "src/utils/kb/sync.server.ts",
      "src/utils/templates/provision.server.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("indexDocuments({");
      expect(src, f).not.toContain("embedAndStoreDocuments(");
    }
    expect(readFileSync("src/utils/bi/refresh.server.ts", "utf8")).toContain("m.sweepIndexJobs()");
  });
});
