// Writing a document's passages (kb_chunks) so that none is lost in silence.
//
// WHAT WENT WRONG. Every passage of a document was embedded first, then written
// in batches of 64. On a small database the vector index makes a batch slow as
// it grows, and the database stops a request at its time limit (8 seconds for
// the data API's roles): a 2,026-page document stopped at the 123rd batch, with
// 7,808 of about 8,400 passages stored, and the page read "Indexed 2/2
// documents". Its old passages had been deleted before any of that.
//
// So: a batch the database had no time for is written again in halves, and the
// batches after it stay that small; a dropped connection or a busy moment is
// tried again; and what a document had is removed only once its new passages
// are in. What could not be written is thrown, never passed over.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { scanRows } from "@/lib/cursorScan";
import {
  externalIndex,
  externalStoreConfigured,
  storeFor,
  storeKindByKnowledgeBase,
  vectorStoreIsExternal,
} from "@/utils/vector/store.server";
import type { VectorPoint, VectorStoreKind } from "@/utils/vector/types";

type Db = SupabaseClient<Database>;
type DbError = { message: string; code?: string };

/** Passages a write starts with. */
export const INSERT_BATCH = 64;
const TRIES = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The database stopped the statement at its time limit: less at once will fit. */
export const outOfTime = (e: DbError): boolean =>
  e.code === "57014" || /statement timeout|canceling statement/i.test(e.message);

/**
 * A failure that says nothing about the rows: the connection, or a database
 * that is busy, restarting or out of connections. Worth the same write again.
 */
export const passing = (e: DbError): boolean =>
  /^(08|53|57P|40|PGRST00)/.test(e.code ?? "") ||
  /fetch failed|network|socket|ECONN|ETIMEDOUT|timed? ?out|upstream|bad gateway|service unavailable|\b50[234]\b/i.test(
    e.message,
  );

/** Run a write, again after a pause where the failure is a passing one. */
async function settled(
  write: () => PromiseLike<{ error: DbError | null }>,
  pause = 500,
): Promise<DbError | null> {
  for (let n = 1; ; n++) {
    let error: DbError | null;
    try {
      ({ error } = await write());
    } catch (e) {
      error = { message: e instanceof Error ? e.message : String(e) };
    }
    if (!error || outOfTime(error) || !passing(error) || n >= TRIES) return error;
    await sleep(pause * 2 ** (n - 1));
  }
}

/** How many passages the next write takes: less after one the database stopped. */
export type Pace = { size: number };
export const passagePace = (): Pace => ({ size: INSERT_BATCH });

export type Passage = {
  document_id: string;
  chunk_index: number;
  embedding: string;
  [column: string]: unknown;
};

/**
 * Store passages, replacing the one at the same place in the document.
 * `stored` hears of each write as it lands.
 */
export async function storePassages(
  sb: Db,
  passages: Passage[],
  pace: Pace,
  stored?: (rows: Passage[]) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < passages.length;) {
    const slice = passages.slice(i, i + pace.size);
    // The unique (document_id, chunk_index) makes a write that is repeated, or
    // that follows one half done, replace rather than add.
    const error = await settled(() =>
      sb.from("kb_chunks").upsert(slice as never, { onConflict: "document_id,chunk_index" }),
    );
    if (error) {
      if (outOfTime(error) && slice.length > 1) {
        pace.size = Math.max(1, Math.floor(slice.length / 2));
        continue;
      }
      throw new Error(`storing passages failed: ${error.message}`);
    }
    await stored?.(slice);
    i += slice.length;
  }
}

/**
 * Embed, again after a pause when the provider was busy or broke. A refusal (a
 * bad key, no credit, no such model) is thrown at once: it would be the same.
 */
export async function embedInSteps<T>(embed: () => Promise<T>, pause = 2000): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await embed();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      const again = /^embeddings (408|409|425|429|5\d\d):/.test(text) || /fetch failed/i.test(text);
      if (!again || n >= TRIES) throw e;
      await sleep(pause * 2 ** (n - 1));
    }
  }
}

/** Remove everything these documents have, where nothing of it can stay. */
export async function clearDocuments(sb: Db, documentIds: string[]): Promise<void> {
  if (externalStoreConfigured()) {
    try {
      await storeFor("qdrant", sb).deleteByDocuments(documentIds);
    } catch (e) {
      console.warn("[embedding] stale vectors may remain in the external store:", e);
    }
  }
  for (const id of documentIds) await trimPassages(sb, id, 0);
  await removeParents(sb, await parentIdsOf(sb, documentIds));
}

/** Remove a document's passages from `keep` on, and their external vectors. */
export async function trimPassages(sb: Db, documentId: string, keep: number): Promise<void> {
  const scan = await scanRows<{ id: string }>(
    async (after, pageSize) => {
      let q = sb
        .from("kb_chunks")
        .select("id")
        .eq("document_id", documentId)
        .gte("chunk_index", keep)
        .order("id", { ascending: true })
        .limit(pageSize);
      if (after) q = q.gt("id", after);
      const { data, error } = await q;
      if (error) throw new Error(`reading the old passages failed: ${error.message}`);
      return data ?? [];
    },
    (r) => r.id,
    { maxRows: 1_000_000 },
  );
  const ids = scan.rows.map((r) => r.id);
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 200) {
    const error = await settled(() =>
      sb
        .from("kb_chunks")
        .delete()
        .in("id", ids.slice(i, i + 200)),
    );
    if (error) throw new Error(`removing the old passages failed: ${error.message}`);
  }
  if (externalStoreConfigured()) {
    try {
      await externalIndex()?.deleteByIds(ids);
    } catch (e) {
      console.warn("[embedding] stale vectors may remain in the external store:", e);
    }
  }
}

/** The parent passages these documents have now. */
export async function parentIdsOf(sb: Db, documentIds: string[]): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const scan = await scanRows<{ id: string }>(
    async (after, pageSize) => {
      let q = sb
        .from("kb_chunk_parents")
        .select("id")
        .in("document_id", documentIds)
        .order("id", { ascending: true })
        .limit(pageSize);
      if (after) q = q.gt("id", after);
      const { data, error } = await q;
      if (error) throw new Error(`reading the parent passages failed: ${error.message}`);
      return data ?? [];
    },
    (r) => r.id,
    { maxRows: 1_000_000 },
  );
  return scan.rows.map((r) => r.id);
}

export async function removeParents(sb: Db, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 200) {
    const error = await settled(() =>
      sb
        .from("kb_chunk_parents")
        .delete()
        .in("id", ids.slice(i, i + 200)),
    );
    if (error) throw new Error(`removing the old parent passages failed: ${error.message}`);
  }
}

/** Insert parent passages; the id each got, by its parent_index. */
export async function storeParents(
  sb: Db,
  parents: { parent_index: number }[],
): Promise<Map<number, string>> {
  const idBySlot = new Map<number, string>();
  for (let i = 0; i < parents.length; i += INSERT_BATCH) {
    let got: { id: string; parent_index: number }[] = [];
    const error = await settled(async () => {
      const { data, error } = await sb
        .from("kb_chunk_parents")
        .insert(parents.slice(i, i + INSERT_BATCH) as never)
        .select("id, parent_index");
      got = data ?? [];
      return { error };
    });
    if (error) throw new Error(`kb_chunk_parents insert failed: ${error.message}`);
    for (const r of got) idBySlot.set(r.parent_index, r.id);
  }
  return idBySlot;
}

/**
 * Copy the vectors just stored into the external index of each knowledge base
 * that chose one.
 *
 * AFTER the rows are committed, never before: the store is an index over rows
 * that exist, and a point whose row was never written is a hit that hydrates
 * to nothing. A slice at a time, because the ids are read back from the rows:
 * one read for a whole document stopped at the data API's 1,000 rows, and a
 * large document's later passages never reached the index. A failure is
 * logged, not thrown: the passages are stored, retrieval still has keyword
 * search, and the index sync puts back what is missing.
 */
export async function mirrorPassages(
  sb: Db,
  passages: {
    document_id: string;
    knowledge_base_id: string;
    chunk_index: number;
    embedding: number[];
  }[],
): Promise<void> {
  if (passages.length === 0) return;
  try {
    const kinds = await storeKindByKnowledgeBase(sb, [
      ...new Set(passages.map((p) => p.knowledge_base_id)),
    ]);
    const external = passages.filter((p) =>
      vectorStoreIsExternal(kinds.get(p.knowledge_base_id) ?? "pgvector"),
    );
    if (external.length === 0) return;
    const byDoc = new Map<string, typeof external>();
    for (const p of external) byDoc.set(p.document_id, [...(byDoc.get(p.document_id) ?? []), p]);
    const points = new Map<VectorStoreKind, VectorPoint[]>();
    for (const [documentId, group] of byDoc) {
      const { data, error } = await sb
        .from("kb_chunks")
        .select("id, chunk_index")
        .eq("document_id", documentId)
        .in(
          "chunk_index",
          group.map((p) => p.chunk_index),
        );
      if (error) throw new Error(error.message);
      const idAt = new Map((data ?? []).map((r) => [r.chunk_index, r.id]));
      for (const p of group) {
        const id = idAt.get(p.chunk_index);
        if (!id) continue;
        const kind = kinds.get(p.knowledge_base_id) ?? "pgvector";
        const point = {
          id,
          embedding: p.embedding,
          knowledgeBaseId: p.knowledge_base_id,
          documentId,
        };
        points.set(kind, [...(points.get(kind) ?? []), point]);
      }
    }
    for (const [kind, group] of points) await storeFor(kind, sb).upsert(group);
  } catch (e) {
    console.warn(
      "[embedding] passages stored but the external vector store was not updated; " +
        "the index sync repairs it:",
      e instanceof Error ? e.message : e,
    );
  }
}
