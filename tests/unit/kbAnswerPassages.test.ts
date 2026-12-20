// What a question about one large document puts in front of the model.
//
// FOUND BY TESTERS on a 2,000-page regulation uploaded as a file: three of its
// 7,800 passages reached the model whatever the question, the clause a question
// named by number was never among them, and the re-ranker they had chosen
// returned 404 on every turn without a word. This runs the retrieval itself
// over a stand-in database: what is searched, who may see it, in what order it
// is ranked, and what is cited.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const rerank = vi.hoisted(() => ({
  calls: [] as { url: string; body: Record<string, unknown> }[],
  answer: (): Response => new Response("{}", { status: 200 }),
}));

vi.mock("@/utils/tools/embedTarget.server", () => ({
  resolveEmbedTarget: async () => ({ apiKey: "k", endpoint: "http://embed", model: "m" }),
}));
vi.mock("@/utils/tools/embedding.server", () => ({ embedTexts: async () => [[0.1, 0.2]] }));
vi.mock("@/utils/vector/sync.server", () => ({ knowledgeBasesOutOfStep: async () => [] }));
vi.mock("@/utils/providers/credentials.server", () => ({
  resolveOpenAICompatTransport: async () => ({
    apiKey: "key",
    endpointUrl: "https://openrouter.ai/api/v1/chat/completions",
  }),
}));
vi.mock("@/utils/ssrfGuard.server", () => ({
  providerFetch: async (url: string, init: { body: string }) => {
    rerank.calls.push({ url, body: JSON.parse(init.body) });
    return rerank.answer();
  },
}));

import { retrieveCitationsReport } from "@/utils/tools/kb.server";
import { currentRerankModel, rerankOrder, rerankRequest } from "@/lib/rerankers";

type Passage = { id: string; doc: string; at: number; text: string };

/** A database holding these passages, found in this order by each search. */
function database(args: {
  passages: Passage[];
  vector: string[];
  keyword?: { id: string; every_word: boolean }[];
  documents: { id: string; name: string; private?: boolean }[];
  oldDatabase?: boolean;
}) {
  const rpcs: string[] = [];
  const row = (id: string) => {
    const p = args.passages.find((x) => x.id === id)!;
    return {
      id,
      document_id: p.doc,
      knowledge_base_id: "kb",
      chunk_index: p.at,
      content: p.text,
      question: null,
      chunk_kind: "flat",
      parent_id: null,
      parent_content: null,
    };
  };
  const from = (table: string) => {
    let cols = "";
    const q: Record<string, unknown> = {};
    for (const m of ["in", "eq", "is", "limit", "order", "range"]) q[m] = () => q;
    q.select = (c: string) => {
      cols = c;
      return q;
    };
    q.then = (done: (v: unknown) => void) => {
      let data: unknown[] = [];
      if (table === "knowledge_bases" && cols === "id, retrieval_settings")
        data = [{ id: "kb", retrieval_settings: {} }];
      else if (table === "knowledge_bases") data = [{ id: "kb", name: "Rules" }];
      else if (cols.includes("acl_principals"))
        data = args.documents.map((d) => ({
          id: d.id,
          name: d.name,
          source_id: d.private ? "s" : null,
          acl_principals: null,
          source: d.private ? { access_scope: "private", user_id: "someone-else" } : null,
        }));
      done({ data, error: null });
    };
    return q;
  };
  const rpc = async (name: string, a: { chunk_ids?: string[]; match_count?: number }) => {
    rpcs.push(name);
    if (name === "match_kb_chunk_ids")
      return {
        data: args.vector
          .slice(0, a.match_count)
          .map((id, i) => ({ id, similarity: 0.62 - i * 0.004 })),
        error: null,
      };
    if (name === "kb_chunks_by_ids") return { data: a.chunk_ids!.map(row), error: null };
    if (name === "kb_keyword_passages" && args.oldDatabase)
      return { data: null, error: { code: "PGRST202", message: "no function in the cache" } };
    return {
      data: (args.keyword ?? []).map((k, i) => ({ ...row(k.id), rank: 1 - i * 0.1, ...k })),
      error: null,
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { sb: { from, rpc } as any, rpcs };
}

const FAR = { id: "far", name: "Regulation.pdf" };
const passages: Passage[] = Array.from({ length: 60 }, (_, i) => ({
  id: `p${i}`,
  doc: "far",
  at: i * 7,
  text: `Passage ${i} about contracts.`,
}));
const ask = (sb: unknown, extra: Record<string, unknown> = {}) =>
  retrieveCitationsReport({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sb: sb as any,
    extraKbIds: ["kb"],
    query: "What is the title of clause 52.212-4?",
    userId: "u1",
    minSimilarity: 0.3,
    ...extra,
  });
const shown = (snippet: string) => [...snippet.matchAll(/Passage (\d+) /g)].map((m) => +m[1]);

beforeEach(() => {
  rerank.calls.length = 0;
  rerank.answer = () => new Response("{}", { status: 200 });
});

describe("a question about one large document", () => {
  it("is given twelve of its passages, with the one that holds the words it used", async () => {
    const { sb } = database({
      passages,
      vector: passages.slice(0, 50).map((p) => p.id),
      keyword: [{ id: "p59", every_word: false }],
      documents: [FAR],
    });
    const r = await ask(sb);
    expect(r.citations).toHaveLength(1);
    expect(r.citations[0].documentName).toBe("Regulation.pdf");
    expect(shown(r.citations[0].snippet)).toHaveLength(12);
    // Found by its words alone, ranked behind forty that resemble it.
    expect(shown(r.citations[0].snippet)).toContain(59);
    expect(shown(r.citations[0].snippet)).toContain(0);
  });

  it("still searches by words on a database one migration behind", async () => {
    const { sb, rpcs } = database({
      passages,
      vector: ["p1"],
      keyword: [{ id: "p59", every_word: true }],
      documents: [FAR],
      oldDatabase: true,
    });
    const r = await ask(sb);
    expect(rpcs).toContain("keyword_kb_chunks");
    expect(shown(r.citations[0].snippet)).toContain(59);
  });

  it("is not grounded by a passage that only shares a word with it", async () => {
    const off = database({
      passages,
      vector: [],
      keyword: [{ id: "p3", every_word: false }],
      documents: [FAR],
    });
    // Nothing resembles it: an unrelated best score, and one common word.
    off.sb.rpc = ((inner) => async (name: string, a: never) =>
      name === "match_kb_chunk_ids"
        ? { data: [{ id: "p4", similarity: 0.12 }], error: null }
        : inner(name, a))(off.sb.rpc);
    expect((await ask(off.sb)).citations).toEqual([]);
  });
});

describe("a question that names a setting, a clause or a part", () => {
  // FOUND IN A UI TEST (2026-12-20): asked what NOTEBOOK_EGRESS_MODE does, over
  // 3,441 passages of which one names it, an agent gave a value that is nowhere
  // in them. Text search had split the name into three ordinary words. Measured
  // on Postgres 17 over that handbook, 12 names and 5 ways of cutting it: the
  // passage with the name came first in 30 of 60 searches before, in 60 after.
  const sql = readFileSync("supabase/migrations/20270107000000_kb_search_names.sql", "utf8");

  it("also looks for the name whole", () => {
    expect(sql).toContain("phraseto_tsquery('english', m[1])");
    // The pattern as the database has it, on the names people use.
    const named = (q: string) =>
      [...q.matchAll(/([\p{L}\p{N}]+(?:[_./:#-]+[\p{L}\p{N}]+)+)/gu)].map((m) => m[1]);
    expect(sql).toContain("'([[:alnum:]]+(?:[_./:#-]+[[:alnum:]]+)+)', 'g'");
    expect(named("What does NOTEBOOK_EGRESS_MODE do?")).toEqual(["NOTEBOOK_EGRESS_MODE"]);
    expect(named("Does FAR 52.212-3 apply to db.t4g.micro?")).toEqual(["52.212-3", "db.t4g.micro"]);
    expect(named("How do I restore a backup?")).toEqual([]);
  });

  it("keeps the search's shape and who may call it, so the app needs no change", () => {
    const before = readFileSync("supabase/migrations/20270105000000_kb_search_depth.sql", "utf8");
    const signature = (t: string) =>
      t.slice(t.indexOf("FUNCTION public.kb_keyword_passages("), t.indexOf("AS $$"));
    expect(signature(sql)).toBe(signature(before));
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.kb_keyword_passages\([^)]*\) FROM PUBLIC;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION .* TO authenticated, service_role;/);
  });
});

describe("the re-ranker", () => {
  const reranker = { provider: "openrouter", model: "llama-nemotron-rerank-vl-1b-v2" };

  it("orders passages, of documents the asker may read and no others", async () => {
    const secret: Passage = { id: "s0", doc: "secret", at: 0, text: "Passage 999 is private." };
    rerank.answer = () =>
      Response.json({
        results: [
          { index: 39, relevance_score: 0.99 },
          { index: 0, relevance_score: 0.5 },
        ],
      });
    const { sb } = database({
      passages: [...passages, secret],
      vector: ["s0", ...passages.slice(0, 50).map((p) => p.id)],
      documents: [FAR, { id: "secret", name: "Board minutes", private: true }],
    });
    const r = await ask(sb, { reranker });
    expect(rerank.calls).toHaveLength(1);
    expect(JSON.stringify(rerank.calls[0].body)).not.toContain("999");
    expect((rerank.calls[0].body.documents as string[]).length).toBe(39);
    expect(JSON.stringify(r.citations)).not.toMatch(/999|Board minutes/);
    expect(r.rerankOff).toBeUndefined();
  });

  it("moves the passage it prefers into the answer", async () => {
    rerank.answer = () => Response.json({ results: [{ index: 38, relevance_score: 0.9 }] });
    const { sb } = database({
      passages,
      vector: passages.slice(0, 50).map((p) => p.id),
      documents: [FAR],
    });
    expect(shown((await ask(sb)).citations[0].snippet)).not.toContain(38);
    expect(shown((await ask(sb, { reranker })).citations[0].snippet)).toContain(38);
  });

  it("says why it is off, and the answer stands on the order search gave", async () => {
    rerank.answer = () =>
      new Response('{"error":{"message":"No endpoints found"}}', { status: 404 });
    const { sb } = database({ passages, vector: ["p1", "p2"], documents: [FAR] });
    const r = await ask(sb, { reranker: { provider: "openrouter", model: "gone/model" } });
    expect(r.rerankOff).toBe(
      "re-ranking is off: OpenRouter no longer offers gone/model. Choose another model.",
    );
    expect(shown(r.citations[0].snippet)).toEqual([1, 2]);
    // The search was whole: the model is not told to hedge over it.
    expect(r.degraded).toEqual([]);
  });

  it("asks each provider where it answers, for a model it still has", () => {
    const base = { query: "q", documents: ["a", "b"], topN: 2 };
    expect(currentRerankModel("openrouter", reranker.model)).toBe("cohere/rerank-5-fast");
    expect(
      rerankRequest({
        ...base,
        provider: "qwen",
        model: "gte-rerank",
        chatEndpoint: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
      }),
    ).toMatchObject({
      url: "https://dashscope-intl.aliyuncs.com/compatible-api/v1/reranks",
      body: { model: "qwen3-rerank" },
    });
    const nvidia = rerankRequest({
      ...base,
      provider: "nvidia",
      model: "nvidia/nv-rerankqa-mistral-4b-v3",
      chatEndpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    });
    expect(nvidia.url).toBe(
      "https://ai.api.nvidia.com/v1/retrieval/nvidia/nv-rerankqa-mistral-4b-v3/reranking",
    );
    expect(nvidia.body).toMatchObject({
      query: { text: "q" },
      passages: [{ text: "a" }, { text: "b" }],
    });
    expect(
      rerankRequest({
        ...base,
        provider: "vllm",
        model: "m",
        chatEndpoint: "http://h/v1/chat/completions",
      }).url,
    ).toBe("http://h/v1/rerank");
  });

  it("reads each shape of answer, and no position twice or out of range", () => {
    expect(
      rerankOrder(
        {
          rankings: [
            { index: 1, logit: 2 },
            { index: 0, logit: 5 },
          ],
        },
        2,
      ),
    ).toEqual([0, 1]);
    expect(
      rerankOrder({ results: [{ index: 7 }, { index: 1, score: 1 }, { index: 1, score: 0 }] }, 2),
    ).toEqual([1]);
    expect(rerankOrder({}, 2)).toEqual([]);
  });
});
