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
// useEndedSessionSignOut asks Auth about this browser's session now and then,
// when the tab comes back, and after any refused request. When it has ended,
// supabase-js drops it, the signed-in layout sends the person to /login, and
// the login page says why.

/** Why this browser was signed out, for the login page. */
export type SignedOutReason = "password_changed" | "session_ended";

const REASONS: readonly SignedOutReason[] = ["password_changed", "session_ended"];

/** Dispatched on window when a request to Supabase comes back 401 or 403. */
export const AUTH_REFUSED_EVENT = "agentswarms:auth-refused";

const REASON_KEY = "agentswarms.signedOutBecause";

/** What the login page says to someone signed out for `reason`. */
export function signedOutMessage(reason: SignedOutReason): string {
  return reason === "password_changed"
    ? "Your password was changed and every device was signed out. Sign in with your new password."
    : "You were signed out because your session ended: your password was changed, or someone signed out of all devices. Sign in again.";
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

/**
 * Whether an error from Auth says the session is gone. supabase-js turns
 * Auth's "session_not_found" into an AuthSessionMissingError.
 */
export function isEndedSession(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; code?: unknown };
  return e.name === "AuthSessionMissingError" || e.code === "session_not_found";
}

/** Auth's codes for a refresh refused because the session behind it is gone. */
const ENDED_REFRESH_CODES = ["refresh_token_not_found", "session_not_found", "session_expired"];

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
          rememberSignedOutBecause("session_ended");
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
  signOutHere(): Promise<void>;
  toLogin(): void;
}

/**
 * Ask Auth about this browser's session; when it has ended, keep the reason,
 * sign out here and go to the login page. Any other answer, a network failure
 * included, changes nothing. Returns whether it signed out.
 */
export async function signOutIfSessionEnded(c: SessionCheck): Promise<boolean> {
  if (!(await c.hasSession())) return false;
  if (!isEndedSession(await c.userError())) return false;
  rememberSignedOutBecause("session_ended");
  // supabase-js has dropped the session already; this makes sure, and only
  // here: the other sessions are someone else's business.
  await c.signOutHere();
  c.toLogin();
  return true;
}
