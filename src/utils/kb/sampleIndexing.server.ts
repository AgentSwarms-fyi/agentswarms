// The sample knowledge bases, indexed when one is first asked a question.
//
// The samples ship with no index: making one takes embedding calls, and a new
// install has no provider to make them with. FOUND BY THE TEST TEAM
// (2026-12-22): so the first question put to a sample agent or swarm was
// searched by keyword, and nothing said why it answered poorly. Somebody had to
// open Knowledge and press Index. Now the first search of a sample does it, in
// the background, while that question is answered from the text itself. It is a
// few thousand tokens, once for the whole install.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { indexDocuments } from "@/utils/kb/indexJobs.server";

/** Not asked for again by this server sooner than this, whatever came of it. */
const AGAIN_AFTER_MS = 60 * 60 * 1000;
const asked = new Map<string, number>();

/** Index these sample documents as `userId`, unless that is under way. */
export async function indexSamplesOnUse(documentIds: string[], userId: string): Promise<void> {
  const now = Date.now();
  const due = documentIds.filter((id) => now - (asked.get(id) ?? -Infinity) > AGAIN_AFTER_MS);
  if (due.length === 0) return;
  for (const id of due) asked.set(id, now);
  try {
    // Another server, or a person on the page, may have asked already; asking
    // again would take the work from whoever is doing it. One that failed waits
    // for a person: they see why on the page.
    const { data: jobs, error: jobsError } = await supabaseAdmin
      .from("kb_index_jobs")
      .select("document_id, state")
      .in("document_id", due);
    if (jobsError) return;
    const taken = new Set((jobs ?? []).filter((j) => j.state !== "done").map((j) => j.document_id));
    const { data: docs, error } = await supabaseAdmin
      .from("knowledge_documents")
      .select("id, knowledge_base_id, user_id, is_sample, content, metadata")
      .in(
        "id",
        due.filter((id) => !taken.has(id)),
      )
      .eq("is_sample", true);
    if (error || !docs?.length) return;
    await indexDocuments({
      docs: docs as unknown as Parameters<typeof indexDocuments>[0]["docs"],
      userId,
      surface: "kb-sample-first-use",
      waitMs: 0,
    });
  } catch (e) {
    console.warn("[kb] a sample was not indexed on first use:", e instanceof Error ? e.message : e);
  }
}
