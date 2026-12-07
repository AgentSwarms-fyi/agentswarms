// An owner's skills, read with nobody signed in.
//
// The public embed chat runs an agent or a swarm node for its owner with no
// token of the owner's (R638). It reads with the service role, so RLS is off
// and the owner-only rule on `agent_skills` has to be said in the query, as
// /api/chat's internal-run branch says it for a deployed swarm (R634).
// Sample skills come from code and need no read.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildSkillsPromptBlock, isSampleSkillId, resolveSkills, type Skill } from "@/lib/skills";

export type OwnerSkills = { ok: true; skills: Skill[] } | { ok: false; error: string };

/** The skills these ids name that the owner may use: theirs and the samples, in the ids' order. */
export async function ownerSkills(ownerId: string, ids: readonly string[]): Promise<OwnerSkills> {
  const wanted = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  if (wanted.length === 0) return { ok: true, skills: [] };
  const dbIds = wanted.filter((id) => !isSampleSkillId(id));
  let rows: Array<Pick<Skill, "id" | "name" | "description" | "body" | "tags">> = [];
  if (dbIds.length > 0) {
    const { data, error } = await supabaseAdmin
      .from("agent_skills")
      .select("id, name, description, body, tags")
      .in("id", dbIds)
      .eq("user_id", ownerId);
    if (error) return { ok: false, error: error.message };
    rows = (data ?? []) as typeof rows;
  }
  return { ok: true, skills: resolveSkills(wanted, rows) };
}

/**
 * The prompt block for an embed: every skill inline, whatever the size. The
 * embed calls the model with no tool loop, so the index form, which asks the
 * model to call `use_skill`, would name skills it could never load.
 */
export async function embedSkillsBlock(
  ownerId: string,
  ids: readonly string[],
): Promise<{ ok: true; block: string } | { ok: false; error: string }> {
  const r = await ownerSkills(ownerId, ids);
  if (!r.ok) return r;
  return { ok: true, block: buildSkillsPromptBlock(r.skills) };
}
