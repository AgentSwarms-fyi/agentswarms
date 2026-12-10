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
//   own RAG settings, embeds every chunk with the requested model, replaces
//   any existing kb_chunks rows for those documents, then inserts the fresh
//   rows.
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
  externalStoreConfigured,
  storeFor,
  storeKindByKnowledgeBase,
  vectorStoreIsExternal,
} from "@/utils/vector/store.server";
import type { VectorPoint, VectorStoreKind } from "@/utils/vector/types";

export const DEFAULT_EMBED_MODEL = "text-embedding-3-small";
export const SUPPORTED_EMBED_MODELS = new Set<string>([
  "text-embedding-3-small",
  "text-embedding-3-large",
]);
const EMBED_DIMS = 1536; // must match kb_chunks.embedding vector(1536)
const EMBED_BATCH = 96;
const INSERT_BATCH = 64;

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
  // The model for documents that name none. How a document is cut comes from
  // its own metadata, else its knowledge base's saved settings (R684).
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
  const docIdsToReplace: string[] = [];
  /** Per-document notes surfaced to the caller (e.g. Q&A generation failures). */
  const warnings: string[] = [];

  const kbChunking = await chunkSettingsFor(sb, [...new Set(docs.map((d) => d.knowledge_base_id))]);

  for (const d of docs) {
    const text = (d.content || "").trim();
    // Always queue the doc for chunk replacement — even when content is now
    // empty (e.g. URL re-sync returned nothing). Otherwise stale chunks from
    // the previous version would survive forever as ghost rows.
    docIdsToReplace.push(d.id);
    if (!text) continue;
    const perDoc = readDocSettings(
      d.metadata,
      kbChunking.get(d.knowledge_base_id) ?? DEFAULT_CHUNK_SETTINGS,
    );
    const model = perDoc.model || opts.defaults?.model || DEFAULT_EMBED_MODEL;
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
      if (pairCount === 0 && warnings.length === 0) {
        warnings.push(`${d.id}: Q&A generation produced no pairs`);
      }
    } else {
      const chunks = chunkText(text, chunkOpts);
      for (const c of chunks) pushRow(c, c, null, "text", null);
    }
  }

  if (docIdsToReplace.length > 0) {
    // The external index first, while the rows that authorise it still exist.
    // pgvector's store does nothing here: its vector leaves with the row.
    //
    // Asked of the deployment, not of the collection. A collection can have
    // chosen the external index while the instance defaults to Postgres, and
    // one switched away from it may still have vectors there. Deleting an id
    // the store does not hold is a no-op, so clearing whenever a store exists
    // is both cheaper than resolving each collection and the only version that
    // cannot leave a stale vector answering as if it were current.
    if (externalStoreConfigured()) {
      try {
        await storeFor("qdrant", sb).deleteByDocuments(docIdsToReplace);
      } catch (e) {
        console.warn("[embedding] stale vectors may remain in the external store:", e);
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (sb.from("kb_chunks" as any) as any).delete().in("document_id", docIdsToReplace);
    // Parents second. Doing it first would cascade-delete the chunks we are
    // about to replace anyway — harmless today, but it would also delete the
    // NEW chunks if this ever moved below the insert.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (sb.from("kb_chunk_parents" as any) as any).delete().in("document_id", docIdsToReplace);
  }
  if (rows.length === 0) {
    return { documentsProcessed: docs.length, chunksInserted: 0, warnings };
  }

  // Parents are inserted before their children so each child can carry a real
  // parent_id. A child whose parent insert failed would retrieve as if it were
  // flat, which is the silent-degradation case this whole module avoids.
  const parentIdBySlot = new Map<number, string>();
  if (parents.length > 0) {
    for (let i = 0; i < parents.length; i += INSERT_BATCH) {
      const slice = parents.slice(i, i + INSERT_BATCH);
      const { data, error } = await (
        sb.from("kb_chunk_parents" as never) as unknown as {
          insert: (rows: unknown[]) => {
            select: (cols: string) => Promise<{
              data: Array<{ id: string; parent_index: number }> | null;
              error: { message: string } | null;
            }>;
          };
        }
      )
        .insert(slice)
        .select("id, parent_index");
      if (error) throw new Error(`kb_chunk_parents insert failed: ${error.message}`);
      for (const r of data ?? []) parentIdBySlot.set(r.parent_index, r.id);
    }
  }

  // Group rows by embedding model so each model is embedded in its own batch.
  const byModel = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const arr = byModel.get(r._model) ?? [];
    arr.push(i);
    byModel.set(r._model, arr);
  });

  const embeddings: number[][] = new Array(rows.length);
  for (const [model, indices] of byModel) {
    // _embedText, not content: in Q&A mode the vector must represent the
    // QUESTION even though the row stores the answer.
    const inputs = indices.map((i) => rows[i]._embedText);
    const vectors = await embedTexts(inputs, openaiKey, model, {
      endpoint: opts.endpoint,
      allowCustomModel: opts.allowCustomModel,
      userId: opts.userId ?? null,
      surface: opts.surface,
    });
    if (vectors.length !== inputs.length) {
      throw new Error(`embeddings mismatch for ${model}: ${vectors.length} vs ${inputs.length}`);
    }
    indices.forEach((idx, j) => {
      embeddings[idx] = vectors[j];
    });
  }

  const toInsert = rows.map((r, i) => {
    const { _model: _drop, _embedText: _drop2, _parentSlot, ...rest } = r;
    void _drop;
    void _drop2;
    return {
      ...rest,
      parent_id: _parentSlot === null ? null : (parentIdBySlot.get(_parentSlot) ?? null),
      embedding: `[${embeddings[i].join(",")}]`,
    };
  });

  // Upsert against the kb_chunks_doc_chunk_unique constraint so partial
  // failures + retries are safe. Plain insert here would orphan batches 1..N-1
  // when batch N crashes (e.g. network blip, rate limit), and a subsequent
  // re-embed would then trip the UNIQUE constraint instead of overwriting.
  for (let i = 0; i < toInsert.length; i += INSERT_BATCH) {
    const slice = toInsert.slice(i, i + INSERT_BATCH);
    const { error } = await (
      sb.from("kb_chunks" as never) as unknown as {
        upsert: (
          rows: unknown[],
          opts: { onConflict: string },
        ) => Promise<{ error: { message: string } | null }>;
      }
    ).upsert(slice, { onConflict: "document_id,chunk_index" });
    if (error) throw new Error(error.message);
  }

  await mirrorToExternalStore(sb, rows, embeddings);

  // Stamp what was actually used, per document. Retrieval reads this to embed
  // the query in the same space; previously it was only written by the upload
  // UI, so anything embedded by another path (auto-embed, back-fill, re-sync)
  // left retrieval guessing.
  if (opts.stampProvider) {
    const modelByDoc = new Map<string, string>();
    for (const r of rows)
      if (!modelByDoc.has(r.document_id)) modelByDoc.set(r.document_id, r._model);
    for (const d of docs) {
      const model = modelByDoc.get(d.id);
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
      // Non-fatal: the chunks are already stored, and a missing stamp degrades
      // retrieval rather than losing data.
      if (error) console.warn("[embedding] could not stamp embed config:", error.message);
    }
  }

  return { documentsProcessed: docs.length, chunksInserted: rows.length, warnings };
}

/**
 * Copy the vectors just written into an external store, if there is one.
 *
 * AFTER the rows are committed, never before: the store is an index over rows
 * that exist, and a point whose row was never written is a hit that hydrates
 * to nothing.
 *
 * The chunk ids come back from a read rather than from the upsert, because the
 * upsert conflicts on `(document_id, chunk_index)` and returns no rows — and
 * that pair is exactly what matches a stored row back to the vector held here.
 * A failure is logged, not thrown: the chunks ARE stored, retrieval still has
 * keyword search, and re-indexing repairs it. Losing an ingest that succeeded
 * would be the worse outcome.
 */
async function mirrorToExternalStore(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  rows: { document_id: string; knowledge_base_id: string; chunk_index: number }[],
  embeddings: number[][],
): Promise<void> {
  if (rows.length === 0) return;
  try {
    // Which index each collection chose. This used to be one instance-wide
    // question asked before anything else; since a collection can choose its
    // own index, one collection wanting Qdrant on a Postgres-default instance
    // has to be enough to run this, and the rest still cost nothing.
    const kinds = await storeKindByKnowledgeBase(
      sb,
      Array.from(new Set(rows.map((r) => r.knowledge_base_id))),
    );
    if (![...kinds.values()].some(vectorStoreIsExternal)) return;
    const docIds = Array.from(new Set(rows.map((r) => r.document_id)));
    const { data, error } = await sb
      .from("kb_chunks")
      .select("id, document_id, chunk_index, knowledge_base_id")
      .in("document_id", docIds);
    if (error) throw new Error(error.message);
    const idBySlot = new Map<string, string>();
    for (const r of (data ?? []) as {
      id: string;
      document_id: string;
      chunk_index: number;
    }[]) {
      idBySlot.set(`${r.document_id}#${r.chunk_index}`, r.id);
    }
    const points: VectorPoint[] = [];
    rows.forEach((r, i) => {
      const id = idBySlot.get(`${r.document_id}#${r.chunk_index}`);
      const embedding = embeddings[i];
      if (!id || !embedding) return;
      points.push({
        id,
        embedding,
        knowledgeBaseId: r.knowledge_base_id,
        documentId: r.document_id,
      });
    });
    // Each collection's vectors go to the index that collection chose. Only
    // the external ones: pgvector's copy is the row that was just written.
    const byKind = new Map<VectorStoreKind, VectorPoint[]>();
    for (const p of points) {
      const kind = kinds.get(p.knowledgeBaseId) ?? "pgvector";
      if (!vectorStoreIsExternal(kind)) continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), p]);
    }
    for (const [kind, group] of byKind) await storeFor(kind, sb).upsert(group);
  } catch (e) {
    console.warn(
      "[embedding] chunks stored but the external vector store was not updated; " +
        "re-index to repair:",
      e instanceof Error ? e.message : e,
    );
  }
}
