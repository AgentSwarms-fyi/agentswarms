// The Account page's password and email changes.
//
// The password form asked only for the new password, so anyone at a signed-in
// browser could set one and lock the owner out. Supabase Auth checks a
// `current_password` only when its UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD
// setting is on, and it is off by default, so the page checks it itself
// first (isCurrentPassword) and also sends it, for an instance that has the
// setting on.
import { createClient } from "@supabase/supabase-js";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { publicConfig } from "@/lib/publicConfig";

/** Supabase Auth's own shortest password, unless an instance sets a longer one. */
export const PASSWORD_MIN_LENGTH = 6;
/** bcrypt reads 72 bytes; Supabase Auth refuses a longer password. */
export const PASSWORD_MAX_BYTES = 72;
/** The longest address an email can have. */
export const EMAIL_MAX_LENGTH = 254;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Why `next` (typed twice) cannot be the new password, or null. */
export function newPasswordProblem(next: string, again: string, current?: string): string | null {
  if (next.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters for the new password`;
  }
  if (bytes(next) > PASSWORD_MAX_BYTES) {
    return `The new password is too long: keep it to ${PASSWORD_MAX_BYTES} characters (some letters, like é, count as 2)`;
  }
  if (next !== again) return "The two new passwords don't match";
  if (current !== undefined && next === current) {
    return "Choose a new password that is different from your current one";
  }
  return null;
}

/** Why `raw` cannot be the new email, or null. */
export function newEmailProblem(
  raw: string,
  currentEmail: string | null | undefined,
): string | null {
  const email = raw.trim();
  if (!email) return "Enter the new email address";
  if (email.length > EMAIL_MAX_LENGTH) return "That email address is too long";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return "Enter a full email address, like you@example.com";
  if (currentEmail && email.toLowerCase() === currentEmail.toLowerCase()) {
    return "That is already your email address";
  }
  return null;
}

/**
 * Whether `password` is the signed-in person's current one. It signs in on a
 * second client that keeps nothing (no storage, no refresh), so this tab's own
 * session is untouched, then ends the session that sign-in opened.
 */
export async function isCurrentPassword(email: string, password: string): Promise<boolean> {
  const { supabaseUrl, supabasePublishableKey } = publicConfig();
  if (!supabaseUrl || !supabasePublishableKey) throw new Error("Sign-in is not set up here");
  // Through nulSafeFetch like every other client (nulSafeFetch.test.ts).
  const probe = createClient(
    supabaseUrl,
    supabasePublishableKey,
    withNulSafeFetch({
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: "agentswarms-password-check",
      },
    }),
  );
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "invalid_credentials") return false;
    throw error;
  }
  await probe.auth.signOut({ scope: "local" });
  return true;
}

/** What Supabase Auth's answer means for the person, in plain words. */
export function authErrorMessage(err: unknown, fallback: string): string {
  const e = err as { code?: string; message?: string; status?: number } | null;
  switch (e?.code) {
    case "same_password":
      return "Choose a new password that is different from your current one";
    case "current_password_required":
    case "current_password_mismatch":
    case "invalid_credentials":
      return "Your current password is not right";
    case "reauthentication_needed":
      return "For your safety, sign out and sign in again, then change your password";
    case "user_sso_managed":
      return "Your company's sign-in (SSO) manages your password and email";
    case "email_exists":
      return "Another account already uses that email address";
    case "email_address_invalid":
      return "That email address can't be used";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Too many tries. Wait a few minutes and try again";
  }
  if (/Error sending (email change|confirmation) email/i.test(e?.message ?? "")) {
    return "This server can't send emails yet, so your email can't be changed here. Ask your administrator to set up email (SMTP).";
  }
  return e?.message || fallback;
}
