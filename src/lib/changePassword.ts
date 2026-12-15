// The one way the app changes a signed-in person's password, from Settings →
// Account (changePassword.test.ts fails on a form that does it its own way).
// A reset by email link is the exception: the link proves who it is
// (src/routes/reset-password.tsx).
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage, isCurrentPassword, newPasswordProblem } from "@/lib/accountSecurity";
import { rememberSignedOutBecause } from "@/lib/endedSession";

/** What the form says about a change, above its fields. */
export const PASSWORD_CHANGE_NOTE =
  "Your current password is required. Changing it signs you out on every device, this one too: you then sign in with the new password.";

export interface PasswordChange {
  email: string;
  /**
   * Whether the account has a password already. One made with Google or
   * another provider has none, so there is no current one to ask for.
   */
  hasPassword: boolean;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/**
 * Change the password. The current one is required, checked first, and sent
 * so that Supabase Auth checks it too (UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD).
 * Then every session ends, this one too, and the browser goes to /login,
 * which says why.
 *
 * Returns what to tell the person when nothing changed. On success it returns
 * null as the page leaves.
 */
export async function changePassword(c: PasswordChange): Promise<string | null> {
  if (c.hasPassword && !c.currentPassword) return "Enter your current password";
  const problem = newPasswordProblem(
    c.newPassword,
    c.confirmPassword,
    c.hasPassword ? c.currentPassword : undefined,
  );
  if (problem) return problem;
  try {
    if (c.hasPassword && !(await isCurrentPassword(c.email, c.currentPassword))) {
      return "Your current password is not right";
    }
    const { error } = await supabase.auth.updateUser({
      password: c.newPassword,
      ...(c.hasPassword ? { current_password: c.currentPassword } : {}),
    });
    if (error) throw error;
  } catch (err) {
    return authErrorMessage(err, "Failed to update password");
  }
  // Auth has ended the other sessions already; this ends the rest, so whoever
  // held one (another device, a copied token) signs in with the new password.
  // The reason is kept first: signing out sends the signed-in pages to /login.
  rememberSignedOutBecause("password_changed");
  try {
    const { error } = await supabase.auth.signOut({ scope: "global" });
    // Without the network, at least this browser signs out.
    if (error) await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The password has changed whatever happens here; the login page is next.
  }
  window.location.replace("/login");
  return null;
}
