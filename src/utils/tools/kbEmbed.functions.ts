// TanStack server functions for embedding KB documents into the kb_chunks
// vector store. Called by client-side insertion sites to embed freshly
// uploaded docs, and to back-fill embeddings for pre-existing KBs.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { scanKeysPresent } from "@/lib/cursorScan";
import { embedAndStoreDocuments, type EmbedDocInput } from "./embedding.server";
import { resolveEmbedTarget } from "./embedTarget.server";
import { kbErrorText, KB_TRY_AGAIN } from "@/lib/kbErrorText";
import { userErrorMessage } from "@/lib/userError";

/**
 * A failed read, for the page: the database's text goes to the server log,
 * the page gets words (it showed "Re-index failed" over the database's text).
 */
function readFailure(what: string, error: unknown): Error {
  console.error(`kbEmbed: reading ${what} failed:`, error);
  return new Error(userErrorMessage(error, KB_TRY_AGAIN));
}

/**
 * A caller may index a document they own, or a SAMPLE document.
 *
 * Both selects here used `.eq("user_id", userId)`, and every shipped sample
 * document has `user_id = NULL` — a comparison NULL never satisfies. So a
 * back-fill on a sample collection selected zero rows and returned
 * `{ documentsProcessed: 0 }`, which the UI reported as "All documents are
 * already indexed." Indexing a sample was not merely un-done; it could not be
 * done, which is why kb_chunks held zero rows across all 17 shipped
 * collections and 49 documents.
 */
const OWNED_OR_SAMPLE = (userId: string) => `user_id.eq.${userId},is_sample.eq.true`;

/**
 * Which client writes the chunks.
 *
 * kb_chunks' INSERT policy is `auth.uid() = user_id AND is_sample = false AND
 * the knowledge base is yours` — so a client can never write into the shared
 * sample index, deliberately: on a multi-user instance that would let anyone
 * put arbitrary text in front of every other user's retrieval, which is a
 * prompt-injection channel, not a feature.
 *
 * The fix is not to relax the policy. The server function already controls the
 * content — it reads it out of the sample document itself — so the sample
 * branch writes with the service role and the policy stays shut to clients.
 * Same shape as the headless-run trace writes.
 */
const writerFor = (docs: { is_sample?: boolean | null }[], userClient: typeof supabaseAdmin) =>
  docs.some((d) => d.is_sample) ? supabaseAdmin : userClient;

export const embedKbDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        documentIds: z.array(z.string().uuid()).min(1).max(200),
        provider: z.string().optional(),
        model: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const target = await resolveEmbedTarget(userId, {
      provider: data.provider,
      model: data.model,
    });
    if (!target) {
      return {
        documentsProcessed: 0,
        chunksInserted: 0,
        warnings: [] as string[],
        skipped: true,
        reason: "no_api_key" as const,
      };
    }

    const { data: docs, error } = await supabase
      .from("knowledge_documents")
      .select("id, knowledge_base_id, user_id, is_sample, content, metadata")
      .in("id", data.documentIds)
      .or(OWNED_OR_SAMPLE(userId));
    if (error) throw readFailure("the documents to embed", error);
    if (!docs || docs.length === 0)
      return { documentsProcessed: 0, chunksInserted: 0, warnings: [] as string[] };

    const result = await embedAndStoreDocuments({
      sb: writerFor(docs, supabase),
      docs: docs as EmbedDocInput[],
      openaiKey: target.apiKey,
      endpoint: target.endpoint,
      allowCustomModel: target.allowCustomModel,
      // The resolved target already carries the provider's default model, so a
      // caller that names neither still embeds with something coherent.
      defaults: { model: target.model },
      stampProvider: target.provider,
      userId,
    });
    return { ...result, skipped: false as const };
  });

export const backfillKbEmbeddings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        knowledgeBaseId: z.string().uuid(),
        limit: z.number().int().min(1).max(100).optional(),
        provider: z.string().optional(),
        model: z.string().optional(),
        /** Re-index documents that already have chunks, not just the pending ones. */
        force: z.boolean().optional(),
        /** Chunk settings to stamp on each document before rebuilding its rows. */
        chunkSettings: z
          .object({
            mode: z.enum(["flat", "parent_child", "qa"]).optional(),
            strategy: z.string().optional(),
            chunkSize: z.number().int().min(64).max(8192).optional(),
            chunkOverlap: z.number().int().min(0).max(1024).optional(),
            parentSize: z.number().int().min(128).max(4096).optional(),
          })
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const target = await resolveEmbedTarget(userId, {
      provider: data.provider,
      model: data.model,
    });
    if (!target) {
      return {
        documentsProcessed: 0,
        chunksInserted: 0,
        warnings: [] as string[],
        skipped: true,
        reason: "no_api_key" as const,
      };
    }

    const { data: docs, error } = await supabase
      .from("knowledge_documents")
      .select("id, knowledge_base_id, user_id, is_sample, content, metadata")
      .eq("knowledge_base_id", data.knowledgeBaseId)
      .or(OWNED_OR_SAMPLE(userId))
      .limit(data.limit ?? 50);
    if (error) throw readFailure("the documents to embed", error);
    if (!docs || docs.length === 0)
      return { documentsProcessed: 0, chunksInserted: 0, warnings: [] as string[] };

    // Everything below writes: the chunk probe, the metadata stamp, and the
    // chunk rows themselves. A sample collection needs the service role for
    // all three, for the reason on writerFor.
    const writer = writerFor(docs, supabase);

    // Normally this is a BACKFILL: documents that already have chunks are left
    // alone. `force` turns it into a re-index, which is what changing the
    // chunking mode requires — parent-child and Q&A rebuild the rows entirely,
    // so without this the new setting would apply only to documents added
    // afterwards and an existing knowledge base could never be upgraded.
    let pending = docs;
    if (!data.force) {
      const ids = docs.map((d) => d.id);
      // This probe decides who gets embedded AGAIN, so a row it fails to see
      // costs money and inserts a second copy of a document's chunks, which
      // then over-weights those passages in every later retrieval.
      //
      // It used to be one unbounded `.select("document_id").in(...)`. PostgREST
      // answers that with at most `db-max-rows` — 1,000 on a default Supabase
      // project — and supabase-js returns the short page with no error, so past
      // 1,000 chunk rows across this batch (50 documents of ~10 KB at the
      // default 500-character chunk size reach it) indexed documents simply
      // fell off the end and were read as pending. The scan pages by cursor and
      // skips the rest of a document as soon as one of its rows proves
      // membership.
      const have = await scanKeysPresent(ids, async (after, pageSize) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let q = (writer.from("kb_chunks" as any) as any)
          .select("document_id")
          .in("document_id", ids)
          .order("document_id", { ascending: true })
          .limit(pageSize);
        if (after) q = q.gt("document_id", after);
        const { data: page, error: pageErr } = await q;
        // The old read discarded its error, and an errored probe yields an
        // empty `have` — which is the same as claiming nothing is indexed and
        // re-embedding the lot. Fail the backfill instead.
        if (pageErr) throw readFailure("the existing chunks", pageErr);
        return ((page ?? []) as { document_id: string }[]).map((r) => r.document_id);
      });
      pending = docs.filter((d) => !have.has(d.id));
    }
    if (pending.length === 0)
      return { documentsProcessed: 0, chunksInserted: 0, warnings: [] as string[] };

    // Persist the requested chunk settings onto each document BEFORE embedding.
    // embedAndStoreDocuments reads the mode from the document's own metadata,
    // and that metadata is also what tells a later reader how these chunks were
    // built — leaving it stale would make the row describe a shape it no longer
    // has.
    if (data.chunkSettings) {
      const cs = data.chunkSettings;
      pending = pending.map((d) => ({
        ...d,
        metadata: {
          ...((d.metadata ?? {}) as Record<string, unknown>),
          ...(cs.mode ? { chunk_mode: cs.mode } : {}),
          ...(cs.strategy ? { chunk_strategy: cs.strategy } : {}),
          ...(typeof cs.chunkSize === "number" ? { chunk_size: cs.chunkSize } : {}),
          ...(typeof cs.chunkOverlap === "number" ? { chunk_overlap: cs.chunkOverlap } : {}),
          ...(typeof cs.parentSize === "number" ? { parent_chunk_size: cs.parentSize } : {}),
        },
      }));
      for (const d of pending) {
        await writer
          .from("knowledge_documents")
          .update({ metadata: d.metadata as never })
          .eq("id", d.id);
      }
    }

    const result = await embedAndStoreDocuments({
      sb: writer,
      docs: pending as EmbedDocInput[],
      openaiKey: target.apiKey,
      endpoint: target.endpoint,
      allowCustomModel: target.allowCustomModel,
      // The resolved target already carries the provider's default model, so a
      // caller that names neither still embeds with something coherent.
      defaults: { model: target.model },
      stampProvider: target.provider,
      userId,
    });
    return { ...result, skipped: false as const };
  });

/**
 * What the RAG settings UI needs to label its provider list honestly.
 *
 * `openrouterAvailable` covers the case the dialog could not otherwise see: the
 * operator set OPENROUTER_API_KEY, so OpenRouter works for this user without
 * them connecting anything, even though they own no integration row.
 *
 * `anyProviderResolvable` asks the real resolver rather than inspecting the
 * environment, so the answer is whatever ingest would actually do. It is the
 * difference between "vector search is on" and "your documents are being saved
 * with keyword search only", which a user otherwise discovers by noticing bad
 * retrieval.
 */
export const kbEmbedStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({
    openrouterAvailable: Boolean(process.env.OPENROUTER_API_KEY),
    anyProviderResolvable: Boolean(await resolveEmbedTarget(context.userId)),
  }));

/**
 * Ask a provider, for real, whether it can embed into this store.
 *
 * THE GAP THIS FILLS. `kb_chunks.embedding` is `vector(1536)` and embedTexts
 * hard-rejects any other width, so "this provider has an embeddings API" is not
 * the same as "this provider works here". Several models the picker offers are
 * natively 768, 1024 or 4096 and only fit if they honour the OpenAI
 * `dimensions` parameter — which some do and some silently ignore. Which is
 * which cannot be known from a model id, and a hardcoded list rots: two
 * nvidia/* entries in this repo turned out to 404 on the live endpoint.
 *
 * So the answer is measured instead of predicted. One short string, one call,
 * and the reader learns before their documents are saved rather than after,
 * when the alternative is noticing that retrieval has quietly been keyword-only.
 */
export const kbEmbedProbe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        provider: z.string().max(64).optional().nullable(),
        model: z.string().max(200).optional().nullable(),
      })
      .parse(input ?? {}),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      ok: boolean;
      provider?: string;
      model?: string;
      dims?: number;
      message?: string;
    }> => {
      const { userId } = context;
      const target = await resolveEmbedTarget(userId, {
        provider: data.provider,
        model: data.model,
      });
      if (!target) {
        return {
          ok: false,
          message:
            "That provider is not connected, or has no credentials saved. Connect it under Integrations first.",
        };
      }
      const { embedTexts } = await import("./embedding.server");
      try {
        const [vector] = await embedTexts(["probe"], target.apiKey, target.model, {
          endpoint: target.endpoint,
          allowCustomModel: target.allowCustomModel,
          userId,
          surface: "kb_embed_probe",
        });
        return {
          ok: true,
          provider: target.provider,
          model: target.model,
          dims: vector?.length,
        };
      } catch (e) {
        // Provider errors quote the request back. Strip the key before this
        // reaches even the log — the same class of leak the lakehouse had.
        let raw = (e as Error).message;
        if (target.apiKey && target.apiKey.length >= 6) {
          raw = raw.split(target.apiKey).join("[redacted]");
        }
        // The provider's own answer ("embeddings 401: {"error":…}") is for the
        // log; the test result says what it means and what to do.
        console.warn(`kbEmbedProbe: ${target.provider} did not embed:`, raw);
        const message = kbErrorText(raw, "The test embedding did not work. Try again in a moment.");
        return { ok: false, provider: target.provider, model: target.model, message };
      }
    },
  );
