// Re-ranking: which models can do it, where each provider answers, and how to
// read the answer.
//
// FOUND BY TESTERS: re-ranking returned 404 and fell back without a word. The
// suggested OpenRouter model was named without its vendor, NVIDIA had taken
// both of its suggested models down, and Qwen answers re-ranking under another
// path than chat. One list and one request builder, for the agent form, the
// swarm inspector and the retrieval that runs it.
//
// Pure, so the pages, the server and the tests share it.
import { RERANK_PICKS } from "@/lib/openrouterModels";

export type RerankProvider = { id: string; label: string; models: readonly string[] };

export const RERANK_PROVIDERS: readonly RerankProvider[] = [
  { id: "openrouter", label: "OpenRouter", models: RERANK_PICKS },
  { id: "vllm", label: "vLLM", models: [] },
  { id: "qwen", label: "Qwen", models: ["qwen3-rerank"] },
  { id: "nvidia", label: "NVIDIA NIM", models: ["nvidia/nv-rerankqa-mistral-4b-v3"] },
];

/** Suggested here once and since withdrawn, with what stands in for each. */
const WITHDRAWN: Record<string, string> = {
  "openrouter:llama-nemotron-rerank-vl-1b-v2": RERANK_PICKS[0],
  "nvidia:nvidia/llama-3.2-nv-rerankqa-1b-v2": "nvidia/nv-rerankqa-mistral-4b-v3",
  "qwen:gte-rerank": "qwen3-rerank",
};

export function currentRerankModel(provider: string, model: string): string {
  return WITHDRAWN[`${provider}:${model}`] ?? model;
}

export type RerankRequest = { url: string; body: Record<string, unknown> };

/** The request for one provider, from the chat endpoint its connection uses. */
export function rerankRequest(args: {
  provider: string;
  chatEndpoint: string;
  model: string;
  query: string;
  documents: string[];
  topN: number;
}): RerankRequest {
  const model = currentRerankModel(args.provider, args.model);
  const base = args.chatEndpoint.replace(/\/chat\/completions\/?$/, "");
  if (args.provider === "nvidia") {
    // NVIDIA's own shape. Its hosted models each have an address on another
    // host; a NIM you run yourself answers on /ranking beside its chat.
    const hosted = /^https:\/\/integrate\.api\.nvidia\.com(\/|$)/.test(base);
    return {
      url: hosted ? `https://ai.api.nvidia.com/v1/retrieval/${model}/reranking` : `${base}/ranking`,
      body: {
        model,
        query: { text: args.query },
        passages: args.documents.map((text) => ({ text })),
      },
    };
  }
  return {
    url:
      args.provider === "qwen"
        ? `${base.replace(/\/compatible-mode\/v1$/, "/compatible-api/v1")}/reranks`
        : `${base}/rerank`,
    body: { model, query: args.query, documents: args.documents, top_n: args.topN },
  };
}

/** The documents' positions, best first, out of any of the shapes in use. */
export function rerankOrder(answer: unknown, count: number): number[] {
  type Item = { index?: unknown; relevance_score?: unknown; score?: unknown; logit?: unknown };
  const a = (answer ?? {}) as { results?: Item[]; data?: Item[]; rankings?: Item[] };
  const items = a.results ?? a.data ?? a.rankings;
  if (!Array.isArray(items)) return [];
  const score = (i: Item) => Number(i.relevance_score ?? i.score ?? i.logit ?? 0);
  const seen = new Set<number>();
  return [...items]
    .sort((x, y) => score(y) - score(x))
    .map((i) => Number(i.index))
    .filter((i) => {
      if (!Number.isInteger(i) || i < 0 || i >= count || seen.has(i)) return false;
      seen.add(i);
      return true;
    });
}
