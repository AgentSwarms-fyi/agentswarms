// Public (before sign-in): was the account with this address deleted
// recently? The sign-in page asks after Auth answers "Invalid login
// credentials", so a person whose account was deleted is told that rather than
// that they mistyped (src/lib/deletedAccount.ts).
//
// Answers only { deletedAt, recoverableUntil } or { deletedAt: null }: nothing
// about accounts that exist, and nothing after the window an admin set (0 turns
// it off). recoverableUntil is set while an admin can still recover the
// account (migration 20270102000000), null once it is gone for good. The
// database function does the deciding (migration 20270101000000) and is
// callable by the service role only; the table behind it holds a hash of the
// address, never the address.
import { createFileRoute } from "@tanstack/react-router";
import { EMAIL_MAX_LENGTH } from "@/lib/accountSecurity";
import { clientIp } from "@/utils/requestMeta.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";

/** Per client address, per minute: a person retrying a password needs few. */
const PER_CLIENT_PER_MINUTE = 10;
/**
 * Per minute, whoever asks. The client address comes from headers a caller can
 * set (requestMeta.server.ts), so this is the ceiling that holds. Both count
 * across every instance (rateLimitScope.test.ts).
 */
const ALL_CLIENTS_PER_MINUTE = 120;

const NONE = { deletedAt: null, recoverableUntil: null };

export const Route = createFileRoute("/api/auth/deleted-account")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (
          (await rateLimitedGlobal("deleted-account:all", ALL_CLIENTS_PER_MINUTE)) ||
          (await rateLimitedGlobal(
            `deleted-account:${clientIp(request) ?? "unknown"}`,
            PER_CLIENT_PER_MINUTE,
          ))
        ) {
          return Response.json(NONE, { status: 429 });
        }
        let email = "";
        try {
          const body = (await request.json()) as { email?: unknown } | null;
          if (typeof body?.email === "string") email = body.email.trim();
        } catch {
          // Not JSON: nothing to look up.
        }
        if (!email || email.length > EMAIL_MAX_LENGTH || !email.includes("@")) {
          return Response.json(NONE);
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data, error } = await supabaseAdmin.rpc("deleted_account_notice", {
            p_email: email,
          });
          // Before the migration, or a failed read: the sign-in page says what
          // it always said. Logged, so an install that never applied it can see why.
          if (error) {
            console.warn(`[deleted-account] lookup failed: ${error.message}`);
            return Response.json(NONE);
          }
          // jsonb {deleted_at, recoverable_until} since 20270102000000; the
          // timestamptz of 20270101000000 before it.
          const notice =
            data && typeof data === "object"
              ? (data as { deleted_at?: unknown; recoverable_until?: unknown })
              : { deleted_at: data, recoverable_until: null };
          return Response.json({
            deletedAt: typeof notice.deleted_at === "string" ? notice.deleted_at : null,
            recoverableUntil:
              typeof notice.recoverable_until === "string" ? notice.recoverable_until : null,
          });
        } catch (e) {
          console.warn(
            `[deleted-account] lookup failed: ${e instanceof Error ? e.message : String(e)}`,
          );
          return Response.json(NONE);
        }
      },
    },
  },
});
