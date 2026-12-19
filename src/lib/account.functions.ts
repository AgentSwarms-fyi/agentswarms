import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Delete the authenticated user's account.
 *
 * Held for the window an admin sets (Admin → IAM → Settings → Data retention →
 * Deleted accounts): banned, signed out everywhere, and recoverable by an
 * admin until `recoverableUntil`, after which it is deleted for good with
 * everything it owns (src/utils/accountDeletion.server.ts). With a window of 0
 * it is deleted at once and `recoverableUntil` is null.
 */
export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; recoverableUntil: string | null }> => {
    const { userId, claims } = context;
    const { deleteAccount, tellAccountHolder } = await import("@/utils/accountDeletion.server");
    const outcome = await deleteAccount(userId, null);
    if (outcome.kind === "held") {
      const email = typeof claims.email === "string" ? claims.email : null;
      if (!outcome.already)
        tellAccountHolder(email, { kind: "held", purgeAfter: outcome.purgeAfter, byAdmin: false });
      return { ok: true, recoverableUntil: outcome.purgeAfter };
    }
    return { ok: true, recoverableUntil: null };
  });

/**
 * How long a deleted account can still be recovered, in days, for the Delete
 * dialog's wording. 0 means deleting is immediate and permanent.
 */
export const myAccountDeletionWindow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ days: number }> => {
    const { deletionWindowDays } = await import("@/utils/accountDeletion.server");
    return { days: await deletionWindowDays() };
  });
