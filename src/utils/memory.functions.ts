// An agent's long-term memory as its owner sees it in the agent form. Since
// R445 memory items are sealed under their owner's key, which the browser does
// not hold, so the form reads them through here: the caller's own items for
// the agent, opened. Deleting stays in the browser, under the table's own
// row-level security, since it reads nothing.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { userErrorMessage } from "@/lib/userError";
import { callerFailure } from "@/utils/callerLookup.server";
import { isMemoryKeyError, openMemoryContent } from "@/utils/memory/sealed.server";
import { isSealedText } from "@/utils/providers/crypto.server";

export type MemoryItemView = {
  id: string;
  kind: string;
  /** Null when it cannot be opened; `unreadable` then says why. */
  content: string | null;
  unreadable: string | null;
  /** Kept encrypted under its owner's key; false for an item from before R445 the pass has not reached. */
  sealed: boolean;
  score: number;
  usage_count: number;
  last_used_at: string | null;
  created_at: string;
};

const input = z.object({ access_token: z.string().min(1), agent_id: z.string().uuid() });

/**
 * Why a remembered item did not open. A key problem is worded for the reader
 * already; anything else (a crash, a corrupt row) went to the form as its own
 * text, and goes to the server log now.
 */
function unreadableText(e: unknown): string {
  if (isMemoryKeyError(e)) return (e as Error).message;
  console.error("A memory item did not open:", e);
  return `It did not open. ${userErrorMessage(e, "Its content could not be read.")}`;
}

export const listAgentMemoryItems = createServerFn({ method: "POST" })
  .validator((v: unknown) => input.parse(v))
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; items: MemoryItemView[] } | { ok: false; error: string }> => {
      const { data: auth, error: authErr } = await supabaseAdmin.auth.getUser(data.access_token);
      if (authErr || !auth?.user)
        return { ok: false, error: callerFailure(authErr, "Unauthorized") };
      const { data: rows, error } = await supabaseAdmin
        .from("agent_memory_items")
        .select("id, kind, content, score, usage_count, last_used_at, created_at")
        .eq("user_id", auth.user.id)
        .eq("agent_id", data.agent_id)
        .order("last_used_at", { ascending: false, nullsFirst: false })
        .limit(200);
      if (error) {
        // The database's text is for the server log; the form gets words.
        console.error("listAgentMemoryItems: reading agent_memory_items failed:", error);
        return {
          ok: false,
          error: `Could not read this agent's memory. ${userErrorMessage(error, "Try again in a moment.")}`,
        };
      }
      const items = await Promise.all(
        (rows ?? []).map(async (row): Promise<MemoryItemView> => {
          try {
            return {
              ...row,
              content: await openMemoryContent(row),
              unreadable: null,
              sealed: isSealedText(row.content),
            };
          } catch (e) {
            return {
              ...row,
              content: null,
              sealed: isSealedText(row.content),
              unreadable: unreadableText(e),
            };
          }
        }),
      );
      return { ok: true, items };
    },
  );
