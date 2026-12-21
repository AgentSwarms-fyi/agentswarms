import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Return the stable host identifier required by Sign in with ChatGPT. */
export async function ensureChatGPTHostId(): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("chatgpt_host_config")
    .select("ext_agent_host_id")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error(`Could not read ChatGPT host identity: ${error.message}`);
  if (data?.ext_agent_host_id) return data.ext_agent_host_id;

  const generated = `urn:uuid:${crypto.randomUUID()}`;
  const { data: inserted, error: insertError } = await supabaseAdmin
    .from("chatgpt_host_config")
    .insert({ id: 1, ext_agent_host_id: generated })
    .select("ext_agent_host_id")
    .single();
  if (inserted?.ext_agent_host_id) return inserted.ext_agent_host_id;
  if (insertError?.code === "23505") {
    const { data: raced, error: raceError } = await supabaseAdmin
      .from("chatgpt_host_config")
      .select("ext_agent_host_id")
      .eq("id", 1)
      .single();
    if (!raceError && raced?.ext_agent_host_id) return raced.ext_agent_host_id;
  }
  throw new Error(
    `Could not persist ChatGPT host identity: ${insertError?.message ?? "no row returned"}`,
  );
}
