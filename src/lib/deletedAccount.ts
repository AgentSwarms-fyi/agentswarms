// The sign-in page, for an address whose account was deleted.
//
// After a deletion there is no account left to ask about, so a sign-in with
// that address failed with Auth's "Invalid login credentials", the same words
// as a mistyped password, and a person whose account had been deleted (by
// themselves on another device, or by an admin) was left guessing. The
// database now keeps a short-lived record of the deletion (migration
// 20270101000000; only a hash of the address and the time), and for as long as
// an admin chooses (Admin → IAM → Settings → Data retention → Deleted
// accounts) the sign-in page says so instead.
//
// Client-safe: no server imports. The route is src/routes/api/auth/deleted-account.ts.
import { format } from "date-fns";

/** The public route the sign-in page asks. */
export const DELETED_ACCOUNT_ROUTE = "/api/auth/deleted-account";

/** What the sign-in page says for an address whose account was deleted at `deletedAt`. */
export function deletedAccountMessage(deletedAt: string): string {
  const when = new Date(deletedAt);
  const day = Number.isFinite(when.getTime()) ? ` on ${format(when, "d MMM yyyy")}` : "";
  return `This account was deleted${day}, so it can no longer be used to sign in.`;
}

/**
 * Whether a failed password sign-in is Auth's "wrong email or password"
 * answer: the only one after which asking about a deletion makes sense.
 * Current Auth sends the code; older versions only the sentence.
 */
export function isWrongCredentials(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "invalid_credentials") return true;
  return typeof e.message === "string" && /^invalid login credentials$/i.test(e.message.trim());
}

/**
 * When the account with this address was deleted, if the sign-in page should
 * still say so; null otherwise. Any failure is null: the page then says what
 * it said before, never more.
 */
export async function deletedAccountNotice(
  email: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const address = email.trim();
  if (!address.includes("@")) return null;
  try {
    const res = await fetcher(DELETED_ACCOUNT_ROUTE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: address }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { deletedAt?: unknown };
    return typeof body.deletedAt === "string" && Number.isFinite(Date.parse(body.deletedAt))
      ? body.deletedAt
      : null;
  } catch {
    return null;
  }
}
