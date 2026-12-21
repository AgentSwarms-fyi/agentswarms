// A signed-in browser whose session has ended somewhere else.
//
// Changing the password ends every session, this browser's included, so that
// the person signs in again with the new one; "Sign out of all devices" does
// the same. Auth deletes the sessions at once, but another browser holds an
// access token that stays valid until it expires (an hour by default):
// supabase-js only finds out when it next refreshes it, so the app went on
// looking signed in there. Since 20261225000000_reject_ended_session_tokens
// the database API refuses such a token too, where the deployment lets the
// migration switch that on.
//
// useEndedSessionSignOut asks Auth about this browser's session when the
// signed-in app opens, now and then while it is open, when the tab comes back,
// and after any refused request. When it has ended, supabase-js drops it, the
// signed-in layout sends the person to /login, and the login page says why.
//
// A DELETED ACCOUNT ends every session too, and Auth says so differently.
// FOUND FROM THE UI: signed in on two devices, the account deleted on the
// first, the second stayed signed in with no data and opened the first-sign-in
// dialog asking for a name. Auth checks the token's user before its session,
// so a token whose user is gone is answered "user_not_found" (403), never
// "session_not_found", and nothing here read that as the end of the session.
// Now it signs the browser out and the login page says the account was deleted.
//
// A DELETED ACCOUNT THAT CAN STILL BE RECOVERED is held by a ban and its
// sessions are deleted (src/utils/accountDeletion.server.ts), so Auth answers
// "session_not_found" or "user_banned". The browser keeps the session's
// address, and the login page asks whether that account was deleted, to say so
// and until when an administrator can recover it. A plain ban ("user_banned")
// now signs the browser out too, as deactivating an account promises. Since
// 20270109010000 deactivating deletes the sessions as well, so this browser is
// usually told only that its session is gone: the general notice names all
// three causes.

/** Why this browser was signed out, for the login page. */
export type SignedOutReason =
  "password_changed" | "session_ended" | "account_deleted" | "account_deactivated";

const REASONS: readonly SignedOutReason[] = [
  "password_changed",
  "session_ended",
  "account_deleted",
  "account_deactivated",
];

/** Dispatched on window when a request to Supabase comes back 401 or 403. */
export const AUTH_REFUSED_EVENT = "agentswarms:auth-refused";

const REASON_KEY = "agentswarms.signedOutBecause";
/**
 * The address of the session whose refresh Auth refused, so the login page
 * can ask whether its account was deleted (src/lib/deletedAccount.ts). Read
 * once, from this tab's sessionStorage only.
 */
const EMAIL_KEY = "agentswarms.signedOutEmail";

/** What the login page says to someone signed out for `reason`. */
export function signedOutMessage(reason: SignedOutReason): string {
  if (reason === "password_changed") {
    return "Your password was changed and every device was signed out. Sign in with your new password.";
  }
  if (reason === "account_deleted") {
    return "Your account was deleted, so you were signed out on this device.";
  }
  if (reason === "account_deactivated") {
    return "Your account was deactivated by an administrator, so you were signed out on this device.";
  }
  return "You were signed out because your session ended: your password was changed, someone signed out of all devices, or an administrator deactivated your account. Sign in again.";
}

/** Keep the reason for the login page, across the redirect that sign-out causes. */
export function rememberSignedOutBecause(reason: SignedOutReason): void {
  try {
    sessionStorage.setItem(REASON_KEY, reason);
  } catch {
    // Storage refused (private mode): the person is still signed out.
  }
}

/** The reason kept by rememberSignedOutBecause, read once. */
export function takeSignedOutBecause(): SignedOutReason | null {
  try {
    const v = sessionStorage.getItem(REASON_KEY);
    sessionStorage.removeItem(REASON_KEY);
    return (REASONS as readonly (string | null)[]).includes(v) ? (v as SignedOutReason) : null;
  } catch {
    return null;
  }
}

/** The address kept when a refresh was refused, read once. */
export function takeSignedOutEmail(): string | null {
  try {
    const v = sessionStorage.getItem(EMAIL_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    return v && v.includes("@") ? v : null;
  } catch {
    return null;
  }
}

function rememberSignedOutEmail(email: string): void {
  try {
    sessionStorage.setItem(EMAIL_KEY, email);
  } catch {
    // Storage refused: the login page says "session ended" instead.
  }
}

/**
 * Whether an error from Auth says the session is gone. supabase-js turns
 * Auth's "session_not_found" into an AuthSessionMissingError.
 */
export function isEndedSession(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; code?: unknown };
  return e.name === "AuthSessionMissingError" || e.code === "session_not_found";
}

/**
 * Whether an error from Auth says the token's account no longer exists. Auth
 * answers "user_not_found" when the user in the token's `sub` has been
 * deleted, before it looks at the session.
 */
export function isDeletedAccount(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { code?: unknown }).code === "user_not_found";
}

/**
 * Whether an error from Auth says the account is banned: deactivated by an
 * admin, or deleted and held until it is recovered or its window ends.
 */
export function isBannedAccount(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { code?: unknown }).code === "user_banned";
}

/**
 * The address of the session stored in this browser whose refresh token is
 * `refreshToken`. supabase-js keeps the session under `sb-<ref>-auth-token`;
 * matching on the token picks the one this request was for. It is read before
 * supabase-js sees the refusal, so the session is still there.
 */
function storedSessionEmail(refreshToken: string): string | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
      const stored = JSON.parse(localStorage.getItem(key) ?? "null") as {
        refresh_token?: unknown;
        user?: { email?: unknown };
      } | null;
      if (stored?.refresh_token === refreshToken && typeof stored.user?.email === "string") {
        return stored.user.email;
      }
    }
  } catch {
    // Storage refused or unreadable: no address, the plain reason stands.
  }
  return null;
}

/** The refresh token a refresh request carries in its JSON body. */
function refreshTokenOf(init: RequestInit | undefined): string | null {
  if (typeof init?.body !== "string") return null;
  try {
    const t = (JSON.parse(init.body) as { refresh_token?: unknown }).refresh_token;
    return typeof t === "string" && t ? t : null;
  } catch {
    return null;
  }
}

/**
 * Auth's codes for a refresh refused because the session behind it is gone,
 * or its account is banned (deactivated, or deleted and held).
 */
const ENDED_REFRESH_CODES = [
  "refresh_token_not_found",
  "session_not_found",
  "session_expired",
  "user_banned",
];

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * A fetch for the browser's Supabase client. When Supabase refuses a request
 * (401/403) it tells the app, which then asks Auth whether the session still
 * stands. When Auth refuses to refresh a token because its session is gone,
 * supabase-js signs out by itself without saying why, so the reason is kept
 * for the login page here. The response itself is returned untouched.
 */
export function announcingRefusals(inner: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await inner(input, init);
    if (typeof window === "undefined" || res.status < 400 || res.status > 403) return res;
    if (res.status !== 400) window.dispatchEvent(new Event(AUTH_REFUSED_EVENT));
    const url = urlOf(input);
    if (url.includes("/auth/v1/token") && url.includes("grant_type=refresh_token")) {
      try {
        const body = (await res.clone().json()) as { error_code?: unknown; code?: unknown };
        const code = body.error_code ?? body.code;
        if (typeof code === "string" && ENDED_REFRESH_CODES.includes(code)) {
          rememberSignedOutBecause(
            code === "user_banned" ? "account_deactivated" : "session_ended",
          );
          // A deleted account's refresh is refused the same way, so keep the
          // address: the login page asks whether it was deleted.
          const token = refreshTokenOf(init);
          const email = token ? storedSessionEmail(token) : null;
          if (email) rememberSignedOutEmail(email);
        }
      } catch {
        // Not JSON: nothing to keep.
      }
    }
    return res;
  };
}

/** What signOutIfSessionEnded needs, so it can be driven without a browser. */
export interface SessionCheck {
  hasSession(): Promise<boolean>;
  /** The error Auth's /user answers with, or null when the session stands. */
  userError(): Promise<unknown>;
  /**
   * The signed-in address, read before Auth is asked (asking may drop the
   * session), so the login page can ask whether its account was deleted.
   */
  sessionEmail?(): Promise<string | null>;
  signOutHere(): Promise<void>;
  toLogin(): void;
}

/**
 * Ask Auth about this browser's session; when it has ended, or its account has
 * been deleted, keep the reason, sign out here and go to the login page. Any
 * other answer, a network failure included, changes nothing. Returns whether
 * it signed out.
 */
export async function signOutIfSessionEnded(c: SessionCheck): Promise<boolean> {
  if (!(await c.hasSession())) return false;
  const email = c.sessionEmail ? await c.sessionEmail().catch(() => null) : null;
  const error = await c.userError();
  const reason: SignedOutReason | null = isDeletedAccount(error)
    ? "account_deleted"
    : isBannedAccount(error)
      ? "account_deactivated"
      : isEndedSession(error)
        ? "session_ended"
        : null;
  if (!reason) return false;
  rememberSignedOutBecause(reason);
  if (email) rememberSignedOutEmail(email);
  // supabase-js has dropped the session already; this makes sure, and only
  // here: the other sessions are someone else's business.
  await c.signOutHere();
  c.toLogin();
  return true;
}
