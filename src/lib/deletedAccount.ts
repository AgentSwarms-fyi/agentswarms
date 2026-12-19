// The sign-in page, for an address whose account was deleted.
//
// After a deletion a sign-in with that address failed with Auth's own words:
// "Invalid login credentials" once the account was gone, "User is banned"
// while it is held for recovery. Neither told the person what happened. The
// database keeps a record of each deletion for the window an admin sets
// (Admin → IAM → Settings → Data retention → Deleted accounts; migrations
// 20270101000000 and 20270102000000), and the sign-in page says the account
// was deleted, and until when an administrator can still recover it.
//
// Client-safe: no server imports. The route is src/routes/api/auth/deleted-account.ts.
import { format } from "date-fns";

/** The public route the sign-in page asks. */
export const DELETED_ACCOUNT_ROUTE = "/api/auth/deleted-account";

/** What the route answers about one address. */
export type DeletedNotice = {
  deletedAt: string;
  /** Until when an admin can recover it; null once it is gone for good. */
  recoverableUntil: string | null;
};

const day = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const when = new Date(iso);
  return Number.isFinite(when.getTime()) ? format(when, "d MMM yyyy") : null;
};

/** What the sign-in page says for an address whose account was deleted. */
export function deletedAccountMessage(notice: DeletedNotice): string {
  const deleted = day(notice.deletedAt);
  const until = day(notice.recoverableUntil);
  const on = deleted ? ` on ${deleted}` : "";
  if (until) {
    return `This account was deleted${on}. An administrator can recover it until ${until}; after that it is permanently deleted.`;
  }
  return `This account was deleted${on}, so it can no longer be used to sign in.`;
}

/** What the sign-in page says to a browser signed out because its account was deleted. */
export function signedOutDeletedMessage(notice: DeletedNotice): string {
  const until = day(notice.recoverableUntil);
  return until
    ? `Your account was deleted, so you were signed out on this device. An administrator can recover it until ${until}.`
    : "Your account was deleted, so you were signed out on this device.";
}

/**
 * Whether a failed password sign-in is Auth's "wrong email or password"
 * answer. Current Auth sends the code; older versions only the sentence.
 */
export function isWrongCredentials(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "invalid_credentials") return true;
  return typeof e.message === "string" && /^invalid login credentials$/i.test(e.message.trim());
}

/**
 * Whether a failed sign-in is Auth's "this account is banned" answer: an
 * account an admin deactivated, or one deleted and held for recovery. Auth
 * checks the ban before the password, so any password gets this answer.
 */
export function isBannedSignIn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "user_banned") return true;
  return typeof e.message === "string" && /user is banned/i.test(e.message);
}

/** What the sign-in page says for a banned account that was not deleted. */
export const DEACTIVATED_SIGN_IN_MESSAGE =
  "This account has been deactivated by an administrator. Ask them to reactivate it.";

/**
 * Whether the account with this address was deleted, and until when it can be
 * recovered, if the sign-in page should say so; null otherwise. Any failure is
 * null: the page then says what it said before, never more.
 */
export async function deletedAccountNotice(
  email: string,
  fetcher: typeof fetch = fetch,
): Promise<DeletedNotice | null> {
  const address = email.trim();
  if (!address.includes("@")) return null;
  try {
    const res = await fetcher(DELETED_ACCOUNT_ROUTE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: address }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { deletedAt?: unknown; recoverableUntil?: unknown };
    if (typeof body.deletedAt !== "string" || !Number.isFinite(Date.parse(body.deletedAt))) {
      return null;
    }
    const until =
      typeof body.recoverableUntil === "string" &&
      Number.isFinite(Date.parse(body.recoverableUntil))
        ? body.recoverableUntil
        : null;
    return { deletedAt: body.deletedAt, recoverableUntil: until };
  } catch {
    return null;
  }
}
