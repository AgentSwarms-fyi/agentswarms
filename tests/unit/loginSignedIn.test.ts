// A signed-in user who opens /login goes to the dashboard instead of seeing
// the sign-in form again.
//
// FOUND: signed in, then /login typed in the address bar (or a bookmark, the
// footer's "Sign in" link, Back after signing in) showed the sign-in form as
// if signed out. The app's pages sent a signed-out visitor to /login; nothing
// sent a signed-in one the other way.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loginGate } from "@/lib/loginGate";

/** The file with its comments taken out, so a sentence about the code is not the code. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const login = code("src/routes/login.tsx");
const gated = code("src/routes/_authenticated.tsx");
const reset = code("src/routes/reset-password.tsx");

/** The body of the sign-in form's submit handler. */
const submit = login.slice(login.indexOf("const handleSubmit"), login.indexOf("const headerCopy"));

describe("what /login shows, by session", () => {
  it("shows the form only once the session is known to be absent", () => {
    expect(loginGate({ loading: false, signedIn: false })).toBe("form");
  });

  it("leaves for the dashboard when signed in", () => {
    expect(loginGate({ loading: false, signedIn: true })).toBe("leave");
  });

  it("shows neither while the session is still being read", () => {
    // The server cannot see the session (it lives in the browser), so the
    // page starts here: the form would flash for a signed-in user.
    expect(loginGate({ loading: true, signedIn: false })).toBe("checking");
    expect(loginGate({ loading: true, signedIn: true })).toBe("checking");
  });
});

describe("the sign-in page acts on it", () => {
  it("reads the session the way the app's pages do", () => {
    expect(login).toMatch(/import \{ useAuth \} from "@\/hooks\/use-auth"/);
    expect(login).toMatch(/loginGate\(\{ loading: authLoading, signedIn: isAuthenticated \}\)/);
  });

  it("goes to the dashboard in place of itself, so Back does not come here again", () => {
    expect(login).toMatch(/if \(gate !== "leave" \|\| leaving\.current\) return;/);
    expect(login).toMatch(/navigate\(\{ to: "\/dashboard", replace: true \}\)/);
  });

  it("offers no way in, password or single sign-on, unless signed out", () => {
    expect(login).toMatch(/const formShown = gate === "form";/);
    expect(login).toMatch(/const showNative = formShown && /);
    expect(login).toMatch(/const showSso = formShown && /);
    // The line shown when an administrator manages sign-in is a way in too.
    expect(login).toMatch(/\{formShown && !showNative && !showSso && ssoConfig !== null && \(/);
  });

  it("says what it is doing meanwhile, to a screen reader too", () => {
    const status = login.slice(login.indexOf("{!formShown && ("));
    expect(status).toMatch(/^\{!formShown && \(\s*<p\s+role="status"/);
    expect(status).toMatch(
      /gate === "leave" \? "Opening your dashboard…" : "Checking your session…"/,
    );
    expect(login).toMatch(/gate === "leave"\s*\? "You're already signed in"/);
  });

  it("sends a password sign-in to the dashboard once, in place of this page", () => {
    // That sign-in loads the dashboard fresh; the effect must not race it.
    // `replace`: Back after signing in returns to the page before, not here.
    expect(submit).toMatch(
      /signInWithPassword\([^)]*\);\s*if \(error\) throw error;\s*leaving\.current = true;\s*window\.location\.replace\("\/dashboard"\);/,
    );
    expect(login).not.toMatch(/window\.location\.href = "\/dashboard"/);
  });

  it("does not tell an account signed in at once to wait for an email", () => {
    // GOTRUE_MAILER_AUTOCONFIRM: sign-up returns a session and sends nothing.
    expect(submit).toMatch(/const \{ data, error \} = await supabase\.auth\.signUp\(/);
    const afterSignUp = submit.slice(submit.indexOf("signUp("));
    expect(afterSignUp.indexOf("if (data.session) return;")).toBeGreaterThan(-1);
    expect(afterSignUp.indexOf("if (data.session) return;")).toBeLessThan(
      afterSignUp.indexOf("Check your email to confirm your account."),
    );
  });
});

describe("the pages around it stay compatible", () => {
  it("the app still sends a signed-out visitor to /login, so neither page sends back to the other", () => {
    // /login leaves only when signed in; the app's pages leave only when not.
    expect(gated).toMatch(
      /if \(loading\) \{[\s\S]*?\}\s*if \(!isAuthenticated\) \{[\s\S]*?window\.location\.href = "\/login";/,
    );
  });

  it("a password reset signs out before it opens /login, or the new password would never be tried", () => {
    const handler = reset.slice(reset.indexOf("async function handleSubmit"));
    // Every device signs out, this one with them (passwordChangeSignsOut.test.ts).
    const signOut = handler.search(/await supabase\.auth\.signOut\((\{ scope: "global" \})?\);/);
    expect(signOut).toBeGreaterThan(-1);
    expect(signOut).toBeLessThan(handler.indexOf('navigate({ to: "/login" })'));
  });
});
