// Public (before sign-in): is public sign-up on? The sign-up page asks before
// it signs anyone up, and again when a sign-up fails.
//
// With it off, the database refuses a stranger's account, and since migration
// 20270103000000 it does so when the new user's transaction commits, so that
// users an admin adds, SCIM provisions or someone invites get in. Auth reports
// a refusal at commit as "Unexpected failure, please check server logs", which
// says nothing to the person, and the page used to read Auth's wording to say
// "invite-only". Now it asks.
//
// Answers { open } and nothing else: one fact that trying to sign up shows
// anyway. A failed read answers open, so the page tries and the database
// still decides.
import { createFileRoute } from "@tanstack/react-router";

/** How long an answer is reused; an admin's change shows within this. */
const CACHE_MS = 15_000;
let cached: { at: number; open: boolean } | null = null;

export const Route = createFileRoute("/api/auth/signup-open")({
  server: {
    handlers: {
      GET: async () => {
        if (cached && Date.now() - cached.at < CACHE_MS) {
          return Response.json({ open: cached.open });
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data, error } = await supabaseAdmin
            .from("iam_settings")
            .select("allow_public_signup")
            .eq("id", true)
            .maybeSingle();
          if (error) {
            console.warn(`[signup-open] could not read the setting: ${error.message}`);
            return Response.json({ open: true });
          }
          const open = data?.allow_public_signup ?? true;
          cached = { at: Date.now(), open };
          return Response.json({ open });
        } catch (e) {
          console.warn(
            `[signup-open] could not read the setting: ${e instanceof Error ? e.message : String(e)}`,
          );
          return Response.json({ open: true });
        }
      },
    },
  },
});
