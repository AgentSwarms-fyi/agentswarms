// Indexing knowledge base documents in the background.
//
// WHY. A large document takes minutes to embed and store, and the request that
// asked for it has neither the time (a load balancer ends it at two) nor
// anything to show meanwhile. So asking only records a job per document
// (kb_index_jobs, migration 20270104000000), starts it here, and waits a few
// seconds: a small document is done by then and the caller says so; a large
// one goes on, and the page follows its row.
//
// WHAT A JOB KEEPS. How many passages the document makes and how many are
// stored, so a document is never called indexed when part of it is missing.
// A try that stopped (the provider was busy, the database out of time, the
// server restarted) is tried again by itself, from the passages already
// stored when text, settings and model are the same.
//
// WHO IT ACTS AS. The job runs as the person who asked: their provider, their
// budget. It writes with the service role, because their sign-in may end
// before it does, and only for documents they were allowed to index when they
// asked (the callers check, before queueIndexing).
import { createHash } from "node:crypto";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { kbErrorText } from "@/lib/kbErrorText";
import { DEFAULT_CHUNK_SETTINGS, resolveChunkSettings } from "@/lib/kbRag";
import { deletedOwnerRefusal } from "@/utils/accountDeletion.server";
import {
  embedAndStoreDocuments,
  readDocSettings,
  type EmbedDocInput,
} from "@/utils/tools/embedding.server";
import { resolveEmbedArgs } from "@/utils/tools/embedTarget.server";

type Job = Database["public"]["Tables"]["kb_index_jobs"]["Row"];

/** A worker not heard from for this long is gone, and its job is free. */
export const LEASE_SECONDS = 180;
/** Tries before a job that keeps failing in passing is left for a person. */
export const MAX_ATTEMPTS = 6;
/** Documents taken at once: small ones share embedding calls. */
const CLAIM = 20;
/** Indexings running at once in this process. */
const AT_ONCE = 2;

/**
 * How long ago a new job is said to have been due. The database takes a job by
 * its own clock. FOUND ON THE PAGE (2026-12-22): this server's ran half a second
 * ahead, so a job due "now" was not due yet, and three small documents waited a
 * minute for the maintenance pass.
 */
const DUE_SINCE_MS = 60 * 60 * 1000;

/** The table or function is not in this database yet. */
const NOT_INSTALLED = /kb_index_jobs|kb_claim_index_jobs/;
const missing = (e: { message: string } | null | undefined) =>
  !!e &&
  NOT_INSTALLED.test(e.message) &&
  /does not exist|could not find|schema cache/i.test(e.message);

export type IndexOutcome = {
  documentsProcessed: number;
  chunksInserted: number;
  warnings: string[];
  /** Documents still being indexed when the wait was over. */
  running: number;
  /** Why some were not indexed, in the app's words. */
  error: string | null;
};

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * The provider and model a knowledge base's documents are already embedded
 * with. A document added later, by a sync say, has to be searchable with the
 * same question, so it follows them unless something else was asked for.
 */
async function embeddedWith(
  knowledgeBaseId: string,
): Promise<{ provider: string; model: string } | null> {
  const { data } = await supabaseAdmin
    .from("knowledge_documents")
    .select("metadata, kb_chunks!inner(id)")
    .eq("knowledge_base_id", knowledgeBaseId)
    .not("metadata->>embedding_provider", "is", null)
    .limit(1, { referencedTable: "kb_chunks" })
    .limit(1)
    .maybeSingle();
  const m = (data?.metadata ?? null) as {
    embedding_provider?: string;
    embedding_model?: string;
  } | null;
  return m?.embedding_provider && m.embedding_model
    ? { provider: m.embedding_provider, model: m.embedding_model }
    : null;
}

/**
 * Index these documents: a job each, started now. Waits up to `waitMs` and
 * says what came of it, and how many are still going. The caller has checked
 * that `userId` may index them. Null: nothing the person can reach embeds.
 */
export async function indexDocuments(opts: {
  docs: EmbedDocInput[];
  userId: string;
  provider?: string | null;
  model?: string | null;
  surface?: string;
  waitMs?: number;
  /** Make every passage again, whatever an earlier try stored. */
  fresh?: boolean;
}): Promise<IndexOutcome | null> {
  const { docs, userId } = opts;
  if (docs.length === 0)
    return { documentsProcessed: 0, chunksInserted: 0, warnings: [], running: 0, error: null };

  // Said at once, while the person is there to act on it.
  const target = await resolveEmbedArgs(userId, { provider: opts.provider, model: opts.model });
  if (!target) return null;

  const ids = docs.map((d) => d.id);
  const now = new Date().toISOString();
  // An indexing that stopped goes on from the passages it stored, with the
  // provider it was using; one that finished, or is asked for afresh, does not.
  const { data: before } = await supabaseAdmin
    .from("kb_index_jobs")
    .select("document_id, state, stored, expected, fingerprint, provider, model")
    .in("document_id", ids);
  const stopped = new Map(
    (opts.fresh ? [] : (before ?? []))
      .filter((r) => r.state !== "done")
      .map((r) => [r.document_id, r]),
  );
  const { error } = await supabaseAdmin.from("kb_index_jobs").upsert(
    docs.map((d) => ({
      document_id: d.id,
      knowledge_base_id: d.knowledge_base_id,
      user_id: userId,
      state: "queued",
      provider: opts.provider ?? stopped.get(d.id)?.provider ?? "",
      model: opts.model ?? (opts.provider ? "" : (stopped.get(d.id)?.model ?? "")),
      surface: opts.surface ?? "",
      expected: stopped.get(d.id)?.expected ?? null,
      stored: stopped.get(d.id)?.stored ?? 0,
      fingerprint: stopped.get(d.id)?.fingerprint ?? "",
      attempts: 0,
      error: null,
      warning: null,
      // A worker still on the document's old text loses its claim and stops.
      claim: null,
      heartbeat_at: null,
      next_attempt_at: new Date(Date.now() - DUE_SINCE_MS).toISOString(),
      queued_at: now,
      finished_at: null,
    })),
    { onConflict: "document_id" },
  );
  if (missing(error)) {
    // Before migration 20270104000000: in the request, as it always was.
    const r = await embedAndStoreDocuments({
      sb: supabaseAdmin,
      docs,
      ...target,
      userId,
      surface: opts.surface,
    });
    return { ...r, running: 0, error: null };
  }
  if (error) throw new Error(`could not queue the indexing: ${error.message}`);

  const run = runIndexJobs(ids).catch((e) => console.error("[kb-index] run failed:", e));
  await Promise.race([run, new Promise((r) => setTimeout(r, opts.waitMs ?? 8000))]);

  const { data: after } = await supabaseAdmin
    .from("kb_index_jobs")
    .select("state, stored, error, warning")
    .in("document_id", ids);
  const rows = after ?? [];
  const failed = rows.filter((r) => r.state === "failed");
  return {
    documentsProcessed: rows.filter((r) => r.state === "done").length,
    chunksInserted: rows.reduce((n, r) => n + (r.state === "done" ? r.stored : 0), 0),
    warnings: rows.flatMap((r) => (r.warning ? [r.warning] : [])),
    running: rows.filter((r) => r.state === "queued" || r.state === "running").length,
    error: failed[0]?.error ?? null,
  };
}

let active = 0;
const waiting: (() => void)[] = [];
async function turn<T>(work: () => Promise<T>): Promise<T> {
  if (active >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await work();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/** Run the jobs that are due: these documents', or any. Resolves when none is left to take. */
export async function runIndexJobs(documents?: string[]): Promise<number> {
  let ran = 0;
  for (;;) {
    const claim = crypto.randomUUID();
    const took = await turn(async () => {
      const { data, error } = await supabaseAdmin.rpc("kb_claim_index_jobs", {
        p_claim: claim,
        p_limit: CLAIM,
        p_lease_seconds: LEASE_SECONDS,
        ...(documents ? { p_documents: documents } : {}),
      });
      if (missing(error)) return 0;
      if (error) throw new Error(error.message);
      const jobs = (data ?? []) as Job[];
      // One call embeds for one person, provider and model.
      const groups = new Map<string, Job[]>();
      for (const j of jobs) {
        const k = [j.user_id, j.knowledge_base_id, j.provider, j.model].join("|");
        groups.set(k, [...(groups.get(k) ?? []), j]);
      }
      for (const group of groups.values()) await runGroup(group, claim);
      return jobs.length;
    });
    ran += took;
    if (took === 0) return ran;
  }
}

/** The maintenance pass: what a restarted server left, and what is due again. */
export async function sweepIndexJobs(): Promise<number> {
  if (sweeping) return 0;
  sweeping = true;
  try {
    return await runIndexJobs();
  } finally {
    sweeping = false;
  }
}
let sweeping = false;

/** 30 seconds, then twice as long each time, up to 16 minutes. */
const pauseAfter = (attempts: number) => 15_000 * 2 ** Math.min(attempts, 6);

/** The document was queued again, or deleted, while this worker was on it. */
class Superseded extends Error {}

/** Would the same try again fail the same way? A refusal would; a busy moment would not. */
export function worthRetrying(message: string): boolean {
  const status = /^embeddings (\d{3}):/.exec(message)?.[1];
  if (status) return ["408", "409", "425", "429"].includes(status) || status.startsWith("5");
  return /storing passages failed|insert failed|the old (parent )?passages failed|reading existing documents|fetch failed|timeout|network|could not check/i.test(
    message,
  );
}

/** Passages a document has stored, up to `below` when given. */
async function storedCount(documentId: string, below?: number): Promise<number | null> {
  let q = supabaseAdmin
    .from("kb_chunks")
    .select("id", { count: "exact", head: true })
    .eq("document_id", documentId);
  if (below !== undefined) q = q.lt("chunk_index", below);
  const { count, error } = await q;
  return error ? null : (count ?? 0);
}

async function runGroup(jobs: Job[], claim: string): Promise<void> {
  const ids = jobs.map((j) => j.document_id);
  const first = jobs[0]!;
  const open = new Set(ids);
  const mine = (patch: Database["public"]["Tables"]["kb_index_jobs"]["Update"], on: string[]) =>
    supabaseAdmin
      .from("kb_index_jobs")
      .update(patch)
      .in("document_id", on)
      .eq("claim", claim)
      .select("document_id");
  const alive = setInterval(
    () => void mine({ heartbeat_at: new Date().toISOString() }, [...open]).then(() => {}),
    30_000,
  );
  try {
    const gone = await deletedOwnerRefusal(first.user_id);
    if (gone) throw new Error(gone.error);

    const { data: docs, error } = await supabaseAdmin
      .from("knowledge_documents")
      .select("id, knowledge_base_id, user_id, is_sample, content, metadata, source_id")
      .in("id", ids);
    if (error) throw new Error(`reading existing documents: ${error.message}`);

    const kept = first.provider ? null : await embeddedWith(first.knowledge_base_id);
    const target =
      (await resolveEmbedArgs(first.user_id, {
        provider: first.provider || kept?.provider,
        model: first.model || (first.provider ? undefined : kept?.model),
      })) ?? (kept ? await resolveEmbedArgs(first.user_id) : null);
    if (!target) throw new Error("No embedding provider is connected");

    const { data: kb } = await supabaseAdmin
      .from("knowledge_bases")
      .select("retrieval_settings")
      .eq("id", first.knowledge_base_id)
      .maybeSingle();
    const chunking = kb
      ? resolveChunkSettings((kb.retrieval_settings as { chunking?: unknown } | null)?.chunking)
      : DEFAULT_CHUNK_SETTINGS;

    const prints = new Map<string, string>();
    const resumeFrom = new Map<string, number>();
    for (const d of docs ?? []) {
      const how = readDocSettings(d.metadata as Record<string, unknown> | null, chunking);
      const print = sha(
        JSON.stringify([
          d.content ?? "",
          how.chunk,
          how.mode,
          how.parentSize,
          target.defaults.model,
        ]),
      );
      prints.set(d.id, print);
      const job = jobs.find((j) => j.document_id === d.id);
      // Only flat passages come out the same every time: a parent's children
      // hang on the parent rows of their own try, and questions are written anew.
      if (
        job &&
        how.mode === "flat" &&
        job.fingerprint === print &&
        job.stored > 0 &&
        (await storedCount(d.id, job.stored)) === job.stored
      )
        resumeFrom.set(d.id, job.stored);
    }

    const planned = new Map<string, number>();
    const result = await embedAndStoreDocuments({
      sb: supabaseAdmin,
      docs: (docs ?? []) as EmbedDocInput[],
      ...target,
      userId: first.user_id,
      surface: first.surface || undefined,
      resumeFrom,
      onPlan: async (expected) => {
        for (const id of ids) {
          planned.set(id, expected.get(id) ?? 0);
          const { data } = await mine(
            {
              expected: expected.get(id) ?? 0,
              stored: resumeFrom.get(id) ?? 0,
              fingerprint: prints.get(id) ?? "",
              heartbeat_at: new Date().toISOString(),
            },
            [id],
          );
          if (!data?.length) throw new Superseded();
        }
      },
      onProgress: async (id, stored) => {
        const { data, error: e } = await mine({ stored, heartbeat_at: new Date().toISOString() }, [
          id,
        ]);
        // No row: queued again or deleted. A failed write is not that.
        if (!e && !data?.length) throw new Superseded();
      },
    });

    const warned = new Map<string, string>();
    for (const w of result.warnings) warned.set(w.split(":")[0]!, w);
    // Counted, not assumed: "indexed" is said of a document only when every
    // passage it makes is there.
    for (const [id, want] of planned) {
      const have = await storedCount(id);
      if (have !== null && have < want)
        throw new Error(`storing passages failed: ${have} of ${want} are there`);
    }
    for (const id of ids) {
      open.delete(id);
      await mine(
        {
          state: "done",
          error: null,
          warning: warned.get(id)?.slice(0, 1000) ?? null,
          finished_at: new Date().toISOString(),
        },
        [id],
      );
    }
    await tellSources(ids, null);
  } catch (e) {
    if (e instanceof Superseded) return;
    const raw = e instanceof Error ? e.message : String(e);
    console.warn(`[kb-index] ${ids.length} document(s) stopped:`, raw.slice(0, 500));
    const words = kbErrorText(raw, "The indexing stopped. Retry in a moment.");
    const again = worthRetrying(raw);
    const { data: now } = await supabaseAdmin
      .from("kb_index_jobs")
      .select("document_id, expected, stored, attempts")
      .in("document_id", [...open])
      .eq("claim", claim);
    const failed: string[] = [];
    for (const j of now ?? []) {
      // Others in the group may have been stored whole before this one failed.
      const whole = j.expected !== null && j.expected > 0 && j.stored >= j.expected;
      const retry = !whole && again && j.attempts < MAX_ATTEMPTS;
      if (!whole && !retry) failed.push(j.document_id);
      await mine(
        whole
          ? { state: "done", error: null, finished_at: new Date().toISOString() }
          : retry
            ? {
                state: "queued",
                error: words,
                next_attempt_at: new Date(Date.now() + pauseAfter(j.attempts)).toISOString(),
              }
            : { state: "failed", error: words, finished_at: new Date().toISOString() },
        [j.document_id],
      );
      // The maintenance pass would find it too; this is sooner.
      if (retry)
        setTimeout(
          () => void runIndexJobs([j.document_id]).catch(() => {}),
          pauseAfter(j.attempts) + 1000,
        ).unref?.();
    }
    if (failed.length) await tellSources(failed, words);
  } finally {
    clearInterval(alive);
  }
}

/**
 * A source (a page, a repository, a synced folder) says how its documents'
 * indexing went, as it did when it waited for it.
 */
async function tellSources(documentIds: string[], error: string | null): Promise<void> {
  const { data } = await supabaseAdmin
    .from("knowledge_documents")
    .select("source_id")
    .in("id", documentIds)
    .not("source_id", "is", null);
  const sources = [...new Set((data ?? []).map((d) => d.source_id!))];
  if (sources.length === 0) return;
  if (error) {
    await supabaseAdmin
      .from("kb_sources")
      .update({ status: "embedding_failed", error })
      .in("id", sources)
      .neq("status", "syncing");
    return;
  }
  for (const id of sources) {
    const { data: bad } = await supabaseAdmin
      .from("kb_index_jobs")
      .select("document_id, knowledge_documents!inner(source_id)")
      .eq("knowledge_documents.source_id", id)
      .neq("state", "done")
      .limit(1);
    if (bad && bad.length > 0) continue;
    await supabaseAdmin
      .from("kb_sources")
      .update({ status: "ok", error: null })
      .eq("id", id)
      .eq("status", "embedding_failed");
  }
}
