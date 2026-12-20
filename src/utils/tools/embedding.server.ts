// Embedding + chunking helpers for vector-based RAG over Knowledge Bases.
//
// - chunkText: strategy-aware splitter. Honours per-document RAG settings
//   (strategy, chunk size in tokens, overlap in tokens) saved by the RAG
//   Settings dialog. ~4 chars/token is used to translate token budgets to
//   character budgets so we don't have to ship a tokenizer to the worker.
// - embedTexts: batched call to OpenAI's /v1/embeddings endpoint. Always
//   requests `dimensions: 1536` (Matryoshka truncation, supported by both
//   text-embedding-3-* models) so every vector lands in the same 1536-dim
//   space and is comparable to vectors already in kb_chunks.
// - embedAndStoreDocuments: chunks one or more documents using each doc's
//   own RAG settings, then embeds and stores them a slice at a time, so a
//   large document is neither held in memory nor lost whole when one write
//   fails. The passages a document had are replaced as the new ones arrive
//   and the rest removed at the end (storePassages.server.ts writes them).
import type { SupabaseClient } from "@supabase/supabase-js";
import { providerFetch } from "@/utils/ssrfGuard.server";
import type { Database } from "@/integrations/supabase/types";
import {
  CHARS_PER_TOKEN,
  chunkText,
  type ChunkOptions,
  type ChunkStrategy,
} from "@/lib/kbChunking";

// Re-exported for server callers that already import them from here.
export { chunkText };
export type { ChunkOptions, ChunkStrategy };
import {
  chunkParentChild,
  DEFAULT_CHUNK_SETTINGS,
  isChunkMode,
  resolveChunkSettings,
  type ChunkMode,
  type ChunkSettings,
} from "@/lib/kbRag";
import { generateQaPairs, qaTarget } from "./kbQa.server";
import {
  clearDocuments,
  embedInSteps,
  mirrorPassages,
  parentIdsOf,
  passagePace,
  removeParents,
  storeParents,
  storePassages,
  trimPassages,
} from "./storePassages.server";

export const DEFAULT_EMBED_MODEL = "text-embedding-3-small";
export const SUPPORTED_EMBED_MODELS = new Set<string>([
  "text-embedding-3-small",
  "text-embedding-3-large",
]);
const EMBED_DIMS = 1536; // must match kb_chunks.embedding vector(1536)
const EMBED_BATCH = 96;

/**
 * Bring a vector to the store width.
 *
 * FOUND WHILE SIZING A SELF-HOSTED GAP. The embed target resolver already knew
 * Ollama and vLLM, yet an air-gapped install could not embed at all: local
 * models ignore the `dimensions` hint and return their native width (768 for
 * nomic-embed-text, 1024 for bge-m3 / mxbai-embed-large), and every one of
 * them was refused with an instruction to migrate the column.
 *
 * Zero-padding a SHORTER vector is exact for cosine similarity -- appended
 * zeros change neither any dot product nor any norm -- and retrieval already
 * pins a knowledge base to the provider and model its chunks were written
 * with, so padded vectors only ever meet vectors padded the same way. A
 * LONGER vector is still refused: truncation is only exact for Matryoshka
 * models, and those honour `dimensions` and never arrive too long.
 */
export function padToStoreWidth(v: number[]): number[] {
  if (v.length === EMBED_DIMS) return v;
  if (v.length > EMBED_DIMS) {
    throw new Error(
      `embedding is ${v.length}-dimensional, wider than the store (${EMBED_DIMS}); ` +
        `pick a model that outputs at most ${EMBED_DIMS} dimensions or honours the "dimensions" parameter.`,
    );
  }
  const out = new Array<number>(EMBED_DIMS).fill(0);
  for (let i = 0; i < v.length; i++) out[i] = v[i];
  return out;
}

export async function embedTexts(
  texts: string[],
  openaiKey: string,
  model: string = DEFAULT_EMBED_MODEL,
  opts?: {
    userId?: string | null;
    surface?: string;
    /** OpenAI-compatible /embeddings endpoint (integration BYOK). */
    endpoint?: string;
    /** Skip the built-in model allow-list (custom integration models). */
    allowCustomModel?: boolean;
  },
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const endpoint = opts?.endpoint ?? "https://api.openai.com/v1/embeddings";
  // Every embedding comes from a connected provider now, so a missing key means
  // nothing is connected -- not that an operator forgot an environment
  // variable. Say the thing the reader can act on.
  if (!openaiKey && !opts?.endpoint)
    throw new Error(
      "No embedding provider is connected. Connect one with an embeddings API " +
        "(OpenRouter, OpenAI, Gemini, Ollama, vLLM, NVIDIA or Qwen) under Integrations.",
    );
  const useModel = opts?.allowCustomModel
    ? model
    : SUPPORTED_EMBED_MODELS.has(model)
      ? model
      : DEFAULT_EMBED_MODEL;

  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const tStart = Date.now();
    const res = await providerFetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(openaiKey ? { Authorization: `Bearer ${openaiKey}` } : {}),
      },
      body: JSON.stringify({
        model: useModel,
        input: batch,
        dimensions: EMBED_DIMS,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (opts?.userId) {
        const { recordGatewayCall } =
          await import("@/utils/observability/recordGatewayUsage.server");
        await recordGatewayCall({
          userId: opts.userId,
          surface: opts.surface || "KB: Embedding",
          model: useModel,
          kind: "embedding",
          provider: "openai",
          promptText: batch.join("\n"),
          latencyMs: Date.now() - tStart,
          status: "error",
          errorMessage: `${res.status}: ${body.slice(0, 200)}`,
          notBilled: true,
        });
      }
      throw new Error(`embeddings ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      data: { embedding: number[]; index: number }[];
      usage?: { prompt_tokens?: number; total_tokens?: number };
    };
    if (opts?.userId) {
      const tokensIn =
        Number(json.usage?.prompt_tokens ?? json.usage?.total_tokens ?? 0) ||
        Math.ceil(batch.join(" ").length / 4);
      const { recordGatewayCall } = await import("@/utils/observability/recordGatewayUsage.server");
      await recordGatewayCall({
        userId: opts.userId,
        surface: opts.surface || "KB: Embedding",
        model: useModel,
        kind: "embedding",
        provider: "openai",
        tokensIn,
        tokensOut: 0,
        latencyMs: Date.now() - tStart,
      });
    }
    const sorted = [...json.data].sort((a, b) => a.index - b.index);
    for (const d of sorted) {
      // Hard-validate the dimension before it reaches Postgres. Some models /
      // gateway paths ignore the `dimensions` hint and return the model's
      // native size (e.g. 768 for Gemini, 3072 for text-embedding-3-large),
      // which would crash the vector(1536) insert or corrupt the index.
      // A narrower vector (a local model that ignores `dimensions`) is padded --
      // exactly, see padToStoreWidth. A wider one is refused: it cannot be
      // truncated without changing what it means.
      if (!Array.isArray(d.embedding) || d.embedding.length === 0) {
        throw new Error(`"${useModel}" returned no embedding vector`);
      }
      if (d.embedding.length > EMBED_DIMS) {
        throw new Error(
          `"${useModel}" returned ${d.embedding.length}-dimensional vectors, wider than the ` +
            `store (${EMBED_DIMS}). Pick a model that outputs at most ${EMBED_DIMS} dimensions ` +
            `or honours the "dimensions" parameter (the OpenAI text-embedding-3-* models do).`,
        );
      }
      out.push(padToStoreWidth(d.embedding));
    }
  }
  return out;
}

export type EmbedDocInput = {
  id: string;
  knowledge_base_id: string;
  user_id: string | null;
  is_sample?: boolean | null;
  content: string | null;
  // Per-document RAG settings written by the Knowledge UI / AddSourceDialog.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any> | null;
};

/**
 * How one document is cut: what its own metadata says, else what its knowledge
 * base saved (R684), else the default. Re-indexing writes the settings it used
 * onto each document; a document from a URL, GitHub or a sync carries none, so
 * it follows its knowledge base.
 */
export function readDocSettings(
  meta: Record<string, unknown> | null | undefined,
  kb: ChunkSettings = DEFAULT_CHUNK_SETTINGS,
): {
  model: string;
  chunk: ChunkOptions;
  mode: ChunkMode;
  parentSize: number;
} {
  const m = (meta ?? {}) as Record<string, unknown>;
  const rawModel = typeof m.embedding_model === "string" ? (m.embedding_model as string) : "";
  const model = SUPPORTED_EMBED_MODELS.has(rawModel) ? rawModel : DEFAULT_EMBED_MODEL;
  const strategy =
    typeof m.chunk_strategy === "string" ? (m.chunk_strategy as ChunkStrategy) : kb.strategy;
  const chunkSize = typeof m.chunk_size === "number" ? (m.chunk_size as number) : kb.chunkSize;
  const chunkOverlap =
    typeof m.chunk_overlap === "number" ? (m.chunk_overlap as number) : kb.chunkOverlap;
  const mode: ChunkMode = isChunkMode(m.chunk_mode) ? m.chunk_mode : kb.mode;
  const parentSize =
    typeof m.parent_chunk_size === "number" ? (m.parent_chunk_size as number) : kb.parentSize;
  return { model, chunk: { strategy, chunkSize, chunkOverlap }, mode, parentSize };
}

/** Each knowledge base's saved chunk settings, by id; the default where unread. */
async function chunkSettingsFor(
  sb: SupabaseClient<Database>,
  kbIds: string[],
): Promise<Map<string, ChunkSettings>> {
  const out = new Map<string, ChunkSettings>();
  if (kbIds.length === 0) return out;
  const { data } = await sb
    .from("knowledge_bases")
    .select("id, retrieval_settings")
    .in("id", kbIds);
  for (const row of data ?? []) {
    const rs = row.retrieval_settings as { chunking?: unknown } | null;
    out.set(row.id, resolveChunkSettings(rs?.chunking));
  }
  return out;
}

export async function embedAndStoreDocuments(opts: {
  sb: SupabaseClient<Database>;
  docs: EmbedDocInput[];
  openaiKey: string;
  // The model to embed with, as resolved with the provider. How a document is
  // cut comes from its own metadata, else its knowledge base's saved settings
  // (R684).
  defaults?: { model?: string };
  // Attribute embedding gateway calls to this user in execution_traces.
  userId?: string | null;
  surface?: string;
  /** OpenAI-compatible /embeddings endpoint + custom-model flag (BYOK). */
  endpoint?: string;
  allowCustomModel?: boolean;
  /**
   * Provider id to record on each document alongside the model.
   *
   * Retrieval reads this back to embed the query the same way. Without it, a
   * document embedded by one provider could be searched with another's vectors
   * — which does not error, it just returns confidently wrong matches.
   */
  stampProvider?: string;
  /** How many passages each document makes, before the first is embedded. */
  onPlan?: (expected: Map<string, number>) => Promise<void>;
  /** A document's passages stored so far. A throw here stops the indexing. */
  onProgress?: (documentId: string, stored: number) => Promise<void>;
  /**
   * Passages of a document already stored by an earlier try at the very same
   * text, settings and model (the caller's to know): they are not embedded
   * again. Only for flat chunking, whose passages come out the same each time.
   */
  resumeFrom?: Map<string, number>;
}): Promise<{
  documentsProcessed: number;
  chunksInserted: number;
  /** Non-fatal problems the caller should surface (e.g. Q&A generation). */
  warnings: string[];
}> {
  const { sb, docs, openaiKey } = opts;
  if (docs.length === 0) return { documentsProcessed: 0, chunksInserted: 0, warnings: [] };

  // Embedding is spend. An owner over their monthly AI budget keeps the
  // documents, unembedded, and is told why — every caller treats a throw here
  // as "saved, not embedded" (VA-2026-10-25-34).
  if (opts.userId) {
    const { budgetRefusal } = await import("@/utils/budgetGuard.server");
    const overBudget = await budgetRefusal(opts.userId);
    if (overBudget) throw new Error(overBudget);
  }

  type Row = {
    document_id: string;
    knowledge_base_id: string;
    user_id: string | null;
    is_sample: boolean;
    chunk_index: number;
    content: string;
    token_estimate: number;
    chunk_kind: "text" | "qa";
    question: string | null;
    _model: string;
    /**
     * What actually gets embedded. Equal to `content` for flat and
     * parent-child, but the QUESTION for Q&A rows — that difference is the
     * entire point of Q&A mode, so it is a field rather than a branch at the
     * embedding call.
     */
    _embedText: string;
    /** Index into `parents` below; resolved to a real id after insert. */
    _parentSlot: number | null;
  };
  type ParentRow = {
    document_id: string;
    knowledge_base_id: string;
    user_id: string | null;
    is_sample: boolean;
    parent_index: number;
    content: string;
  };
  const rows: Row[] = [];
  const parents: ParentRow[] = [];
  /** Documents whose passages could not be made: they keep the ones they have. */
  const unmade = new Set<string>();
  /** Per-document notes surfaced to the caller (e.g. Q&A generation failures). */
  const warnings: string[] = [];

  const kbChunking = await chunkSettingsFor(sb, [...new Set(docs.map((d) => d.knowledge_base_id))]);

  for (const d of docs) {
    // A document whose content is now empty (a URL re-sync that returned
    // nothing) makes no passages, and loses the ones it had at the end.
    const text = (d.content || "").trim();
    if (!text) continue;
    const perDoc = readDocSettings(
      d.metadata,
      kbChunking.get(d.knowledge_base_id) ?? DEFAULT_CHUNK_SETTINGS,
    );
    // The model that was resolved for this call, with the provider that serves
    // it. The document's own setting knows only OpenAI's two, so read first it
    // asked every other provider (a local Ollama, say) for a model it lacks.
    const model = opts.defaults?.model || perDoc.model;
    const chunkOpts: ChunkOptions = perDoc.chunk;
    const base = {
      document_id: d.id,
      knowledge_base_id: d.knowledge_base_id,
      // A SAMPLE document has user_id = NULL — it belongs to the instance, not
      // to a person — but kb_chunks.user_id is NOT NULL. Fall back to whoever
      // ran the indexing, so the row records who paid for the embedding while
      // is_sample keeps it readable by everyone (the SELECT policy is
      // `is_sample = true OR auth.uid() = user_id`).
      user_id: d.user_id ?? opts.userId ?? null,
      is_sample: !!d.is_sample,
      _model: model,
    };
    // chunk_index is the row's identity for the upsert, so it has to keep
    // counting across parents rather than restarting inside each one.
    let idx = 0;
    const pushRow = (
      content: string,
      embedText: string,
      parentSlot: number | null,
      kind: "text" | "qa",
      question: string | null,
    ) => {
      rows.push({
        ...base,
        chunk_index: idx++,
        content,
        token_estimate: Math.ceil(content.length / CHARS_PER_TOKEN),
        chunk_kind: kind,
        question,
        _embedText: embedText,
        _parentSlot: parentSlot,
      });
    };

    if (perDoc.mode === "parent_child") {
      const pcs = chunkParentChild(text, {
        strategy: chunkOpts.strategy,
        parentTokens: perDoc.parentSize,
        childTokens: chunkOpts.chunkSize,
        childOverlap: chunkOpts.chunkOverlap,
      });
      for (const pc of pcs) {
        const slot = parents.length;
        parents.push({
          document_id: d.id,
          knowledge_base_id: d.knowledge_base_id,
          user_id: d.user_id ?? opts.userId ?? null,
          is_sample: !!d.is_sample,
          parent_index: slot,
          content: pc.parent,
        });
        // The CHILD is embedded; the parent is what retrieval will hand back.
        for (const child of pc.children) pushRow(child, child, slot, "text", null);
      }
    } else if (perDoc.mode === "qa") {
      // The instance default model writes the pairs, on the owner's own
      // connection (providers/defaultModel.server); asked once per document.
      const target = await qaTarget(d.user_id ?? opts.userId ?? null);
      // Passages are chunked first so each generation call sees a bounded,
      // coherent piece of text rather than a whole document.
      const passages = target.ok ? chunkText(text, { ...chunkOpts, chunkOverlap: 0 }) : [];
      if (!target.ok) warnings.push(`${d.id}: ${target.error}`);
      let pairCount = 0;
      for (const passage of passages) {
        if (!target.ok) break;
        const res = await generateQaPairs(passage, target.target);
        if (!res.ok) {
          // Reported, never downgraded. Silently writing flat chunks would
          // leave a knowledge base that disagrees with its own settings, and
          // the only symptom would be worse answers months later.
          warnings.push(`${d.id}: ${res.error}`);
          break;
        }
        for (const pair of res.pairs) {
          pairCount += 1;
          pushRow(pair.answer, pair.question, null, "qa", pair.question);
        }
      }
      if (pairCount === 0) {
        unmade.add(d.id);
        if (warnings.length === 0) warnings.push(`${d.id}: Q&A generation produced no pairs`);
      }
    } else {
      const chunks = chunkText(text, chunkOpts);
      for (const c of chunks) pushRow(c, c, null, "text", null);
    }
  }

  const expected = new Map<string, number>(docs.map((d) => [d.id, 0]));
  for (const r of rows) expected.set(r.document_id, (expected.get(r.document_id) ?? 0) + 1);
  await opts.onPlan?.(expected);

  // One document's vectors are compared with one another, so they have to be
  // from one model. Where the model changed, the old passages go first;
  // everywhere else they stay until the new ones are in their place.
  const modelOf = new Map<string, string>();
  for (const r of rows) if (!modelOf.has(r.document_id)) modelOf.set(r.document_id, r._model);
  const otherSpace = docs.filter((d) => {
    const before = d.metadata?.embedding_model;
    const now = modelOf.get(d.id);
    return typeof before === "string" && !!now && !sameModel(before, now);
  });
  const fresh = new Set(otherSpace.map((d) => d.id));
  if (fresh.size > 0) await clearDocuments(sb, [...fresh]);

  // Stamp what is about to be used, per document, before the first passage is
  // stored: retrieval reads this to embed the query in the same space, and a
  // document is searched while it is still being indexed.
  if (opts.stampProvider) {
    for (const d of docs) {
      const model = modelOf.get(d.id);
      if (!model) continue;
      const meta = { ...(d.metadata ?? {}) } as Record<string, unknown>;
      if (meta.embedding_provider === opts.stampProvider && meta.embedding_model === model)
        continue;
      meta.embedding_provider = opts.stampProvider;
      meta.embedding_model = model;
      const { error } = await sb
        .from("knowledge_documents")
        .update({ metadata: meta as never })
        .eq("id", d.id);
      // Non-fatal: a missing stamp degrades retrieval rather than losing data.
      if (error) console.warn("[embedding] could not stamp embed config:", error.message);
    }
  }

  // Parents are inserted before their children so each child can carry a real
  // parent_id. A child whose parent insert failed would retrieve as if it were
  // flat, which is the silent-degradation case this whole module avoids. The
  // parents a document had go last: deleting one deletes the children still on it.
  const oldParents = await parentIdsOf(
    sb,
    docs.filter((d) => !fresh.has(d.id) && !unmade.has(d.id)).map((d) => d.id),
  );
  const parentIdBySlot = await storeParents(sb, parents);

  // Group rows by embedding model so each model is embedded in its own batch,
  // and pass over what an earlier try already stored.
  const byModel = new Map<string, number[]>();
  const storedOf = new Map<string, number>();
  rows.forEach((r, i) => {
    const done = opts.resumeFrom?.get(r.document_id) ?? 0;
    if (r.chunk_index < done && !fresh.has(r.document_id)) {
      storedOf.set(r.document_id, (storedOf.get(r.document_id) ?? 0) + 1);
      return;
    }
    const arr = byModel.get(r._model) ?? [];
    arr.push(i);
    byModel.set(r._model, arr);
  });

  const pace = passagePace();
  for (const [model, indices] of byModel) {
    for (let i = 0; i < indices.length; i += EMBED_BATCH) {
      const part = indices.slice(i, i + EMBED_BATCH);
      // _embedText, not content: in Q&A mode the vector must represent the
      // QUESTION even though the row stores the answer.
      const vectors = await embedInSteps(() =>
        embedTexts(
          part.map((k) => rows[k]._embedText),
          openaiKey,
          model,
          {
            endpoint: opts.endpoint,
            allowCustomModel: opts.allowCustomModel,
            userId: opts.userId ?? null,
            surface: opts.surface,
          },
        ),
      );
      if (vectors.length !== part.length) {
        throw new Error(`embeddings mismatch for ${model}: ${vectors.length} vs ${part.length}`);
      }
      const passages = part.map((k, j) => {
        const { _model: _drop, _embedText: _drop2, _parentSlot, ...rest } = rows[k];
        void _drop;
        void _drop2;
        return {
          ...rest,
          parent_id: _parentSlot === null ? null : (parentIdBySlot.get(_parentSlot) ?? null),
          embedding: `[${vectors[j].join(",")}]`,
        };
      });
      await storePassages(sb, passages, pace, async (stored) => {
        const seen = new Set<string>();
        for (const r of stored) {
          storedOf.set(r.document_id, (storedOf.get(r.document_id) ?? 0) + 1);
          seen.add(r.document_id);
        }
        for (const id of seen) await opts.onProgress?.(id, storedOf.get(id) ?? 0);
      });
      await mirrorPassages(
        sb,
        part.map((k, j) => ({
          document_id: rows[k].document_id,
          knowledge_base_id: rows[k].knowledge_base_id,
          chunk_index: rows[k].chunk_index,
          embedding: vectors[j],
        })),
      );
    }
  }

  // What a document had beyond its new passages: a shorter text, or none.
  for (const d of docs) {
    if (!unmade.has(d.id)) await trimPassages(sb, d.id, expected.get(d.id) ?? 0);
  }
  await removeParents(sb, oldParents);

  return { documentsProcessed: docs.length, chunksInserted: rows.length, warnings };
}

/** The same model by another provider's name for it ("openai/…" on OpenRouter). */
function sameModel(a: string, b: string): boolean {
  const base = (m: string) => m.trim().toLowerCase().split("/").pop();
  return base(a) === base(b);
}
