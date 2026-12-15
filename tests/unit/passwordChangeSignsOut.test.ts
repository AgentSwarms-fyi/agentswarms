// Changing a password: the current one is required, and every session ends.
//
// The Account page asked for the current password but Supabase Auth did not
// check it (its UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD is off by default),
// so a signed-in browser could still set a new one through the API. And after
// a change the other browsers stayed signed in: Auth deletes their sessions,
// but their access tokens kept working until they expired (an hour), and the
// app only noticed at the next refresh.
//
// Now every install turns that setting on (setupSelfhosted.test.ts checks
// where); the Account page ends every session after a change, this one too;
// PostgREST refuses a token whose session is gone
// (20261225000000_reject_ended_session_tokens, run against PostgreSQL 16: see
// the PR); and an open tab elsewhere signs out and says why.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_REFUSED_EVENT,
  announcingRefusals,
  isEndedSession,
  rememberSignedOutBecause,
  signOutIfSessionEnded,
  signedOutMessage,
  takeSignedOutBecause,
} from "@/lib/endedSession";

const read = (p: string) => readFileSync(p, "utf8");

describe("the database refuses a token whose session has ended", () => {
  const sql = read("supabase/migrations/20261225000000_reject_ended_session_tokens.sql");
  const body = sql.slice(sql.indexOf("AS $$"), sql.indexOf("$$;"));

  it("is a definer function with a fixed search path, so a caller cannot redirect it", () => {
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.check_request_token\(\)\s+RETURNS void[\s\S]*SECURITY DEFINER\s+SET search_path = ''/,
    );
  });

  it("looks the token's session up by its key, and refuses one that is gone with Auth's code and HTTP 403", () => {
    expect(body).toContain("NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = sid::uuid)");
    expect(body).toMatch(/RAISE EXCEPTION 'session_not_found'\s+USING ERRCODE = 'PT403'/);
    // Reads PostgREST's claims either way it may set them.
    expect(body).toContain("current_setting('request.jwt.claim.session_id', true)");
    expect(body).toContain("current_setting('request.jwt.claims', true)");
  });

  it("refuses an id that is no uuid without casting it, and lets a token with no session through", () => {
    expect(body.indexOf("IF sid IS NULL THEN\n    RETURN;")).toBeGreaterThan(-1);
    expect(body).toMatch(
      /IF sid !~\* '\^\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$'\s+OR NOT EXISTS/,
    );
  });

  it("can be called by every role PostgREST switches into, and by nobody else", () => {
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.check_request_token() FROM PUBLIC;");
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.check_request_token() TO anon, authenticated, service_role;",
    );
  });

  it("is switched on only where it can work, and PostgREST is told to reload", () => {
    const block = sql.slice(sql.indexOf("DO $$"));
    const at = (s: string) => {
      const i = block.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const set = at(
      "ALTER ROLE authenticator SET pgrst.db_pre_request TO 'public.check_request_token';",
    );
    // A function that cannot read auth.sessions would fail every request.
    expect(at("IF to_regclass('auth.sessions') IS NULL THEN")).toBeLessThan(set);
    expect(at("PERFORM 1 FROM auth.sessions LIMIT 1;")).toBeLessThan(set);
    // A deployment's own pre-request function is kept.
    expect(block).toMatch(
      /IF current_hook IS NOT NULL AND current_hook <> 'public\.check_request_token' THEN\s+RAISE WARNING[^;]*;\s+RETURN;/,
    );
    expect(block).toMatch(/EXCEPTION\s+WHEN insufficient_privilege THEN\s+RAISE WARNING/);
    expect(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload config';")).toBe(true);
  });
});

describe("which answers mean the session has ended", () => {
  it.each([
    [{ name: "AuthSessionMissingError", message: "Auth session missing!" }],
    [{ code: "session_not_found", status: 403 }],
  ])("%j does", (error) => {
    expect(isEndedSession(error)).toBe(true);
  });

  it.each([
    null,
    undefined,
    "session_not_found",
    { name: "AuthRetryableFetchError", message: "Failed to fetch" },
    { code: "bad_jwt" },
    { code: "42501", message: "permission denied for table swarms" },
  ])("%j does not", (error) => {
    expect(isEndedSession(error)).toBe(false);
  });

  it("tells the person in plain words", () => {
    expect(signedOutMessage("password_changed")).toMatch(
      /^Your password was changed and every device was signed out\. Sign in with your new password\.$/,
    );
    expect(signedOutMessage("session_ended")).toMatch(
      /^You were signed out because your session ended/,
    );
  });
});

/** sessionStorage and window as a browser has them. */
function browser() {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal("window", new EventTarget());
  return { store };
}

describe("signing out a browser whose session ended elsewhere", () => {
  let env: ReturnType<typeof browser>;
  beforeEach(() => {
    env = browser();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const drive = (userError: unknown, hasSession = true) => {
    const seen: string[] = [];
    const run = signOutIfSessionEnded({
      hasSession: async () => hasSession,
      userError: async () => {
        seen.push("asked Auth");
        return userError;
      },
      signOutHere: async () => {
        // Kept before signing out: sign-out itself sends the signed-in layout
        // to /login, which may happen first.
        seen.push(`signed out (reason kept: ${env.store.get("agentswarms.signedOutBecause")})`);
      },
      toLogin: () => seen.push("to /login"),
    });
    return run.then((done) => ({ done, seen }));
  };

  it("keeps why, signs out here, goes to login", async () => {
    const { done, seen } = await drive({ name: "AuthSessionMissingError" });
    expect(done).toBe(true);
    expect(seen).toEqual(["asked Auth", "signed out (reason kept: session_ended)", "to /login"]);
    expect(takeSignedOutBecause()).toBe("session_ended");
  });

  it.each([
    ["a session that stands", null],
    ["a network failure", { name: "AuthRetryableFetchError", message: "Failed to fetch" }],
    ["some other refusal", { code: "bad_jwt", status: 403 }],
  ])("changes nothing for %s", async (_, error) => {
    const { done, seen } = await drive(error);
    expect(done).toBe(false);
    expect(seen).toEqual(["asked Auth"]);
    expect(takeSignedOutBecause()).toBeNull();
  });

  it("does not ask Auth when nobody is signed in", async () => {
    const { done, seen } = await drive({ name: "AuthSessionMissingError" }, false);
    expect(done).toBe(false);
    expect(seen).toEqual([]);
  });

  it("the reason is read once, and only a known one", () => {
    rememberSignedOutBecause("password_changed");
    expect(takeSignedOutBecause()).toBe("password_changed");
    expect(takeSignedOutBecause()).toBeNull();
    env.store.set("agentswarms.signedOutBecause", "anything else");
    expect(takeSignedOutBecause()).toBeNull();
  });
});

describe("the Supabase client's fetch", () => {
  let env: ReturnType<typeof browser>;
  beforeEach(() => {
    env = browser();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const answer = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const refused = () => {
    let n = 0;
    window.addEventListener(AUTH_REFUSED_EVENT, () => n++);
    return () => n;
  };

  it.each([401, 403])("tells the app about a %i", async (status) => {
    const count = refused();
    await announcingRefusals(answer(status))("https://x.example/rest/v1/swarms");
    expect(count()).toBe(1);
  });

  it.each([200, 400, 404, 500])("keeps quiet about a %i", async (status) => {
    const count = refused();
    await announcingRefusals(answer(status))("https://x.example/rest/v1/swarms");
    expect(count()).toBe(0);
  });

  it.each(["refresh_token_not_found", "session_not_found", "session_expired"])(
    "keeps why when a refresh is refused with %s (supabase-js then signs out by itself)",
    async (code) => {
      await announcingRefusals(answer(400, { error_code: code }))(
        "https://x.example/auth/v1/token?grant_type=refresh_token",
      );
      expect(env.store.get("agentswarms.signedOutBecause")).toBe("session_ended");
    },
  );

  it("keeps nothing for a refused password sign-in, or another refusal", async () => {
    await announcingRefusals(answer(400, { error_code: "invalid_credentials" }))(
      "https://x.example/auth/v1/token?grant_type=password",
    );
    await announcingRefusals(answer(400, { error_code: "refresh_token_not_found" }))(
      "https://x.example/auth/v1/token?grant_type=password",
    );
    await announcingRefusals(answer(400, { error_code: "validation_failed" }))(
      "https://x.example/auth/v1/token?grant_type=refresh_token",
    );
    expect(env.store.has("agentswarms.signedOutBecause")).toBe(false);
  });

  it("hands the response back untouched", async () => {
    const res = await announcingRefusals(answer(403, { message: "session_not_found" }))(
      new URL("https://x.example/rest/v1/swarms"),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ message: "session_not_found" });
  });

  it("is the browser client's fetch, around nulSafeFetch", () => {
    expect(read("src/integrations/supabase/client.ts")).toContain(
      "global: { fetch: announcingRefusals(nulSafeFetch) },",
    );
  });
});

describe("the pages", () => {
  const account = read("src/routes/_authenticated/account.tsx");
  const handler = account.slice(
    account.indexOf("const handlePasswordChange"),
    account.indexOf("const handleEmailChange"),
  );
  const at = (s: string) => {
    const i = handler.indexOf(s);
    expect(i, s).toBeGreaterThan(-1);
    return i;
  };

  it("the Account page needs the current password, and sends it to be checked", () => {
    expect(handler).toMatch(
      /if \(hasPassword && !currentPassword\) \{\s+toast\.error\("Enter your current password"\);\s+return;/,
    );
    expect(at("current_password: currentPassword")).toBeLessThan(at("supabase.auth.signOut"));
  });

  it("after a change it ends every session, this one too, and says why on the login page", () => {
    const update = at("await supabase.auth.updateUser(");
    const kept = at('rememberSignedOutBecause("password_changed");');
    const everywhere = at('await supabase.auth.signOut({ scope: "global" })');
    const fallback = at('if (outError) await supabase.auth.signOut({ scope: "local" });');
    const away = at('window.location.replace("/login");');
    expect(update).toBeLessThan(kept);
    expect(kept).toBeLessThan(everywhere);
    expect(everywhere).toBeLessThan(fallback);
    expect(fallback).toBeLessThan(away);
    // Nothing is left of staying signed in here.
    expect(handler).not.toContain("toast.success(");
  });

  it("the card says so", () => {
    expect(account).toContain(
      "Changing it signs you out on every device, this one too: you then sign in with the new password.",
    );
  });

  it("a password reset by email link ends every session the same way", () => {
    const reset = read("src/routes/reset-password.tsx");
    expect(reset.indexOf('rememberSignedOutBecause("password_changed");')).toBeLessThan(
      reset.indexOf('await supabase.auth.signOut({ scope: "global" });'),
    );
  });

  it("the login page shows why", () => {
    const login = read("src/routes/login.tsx");
    expect(login).toContain("const reason = takeSignedOutBecause();");
    expect(login).toContain("if (reason) setSignedOutNotice(signedOutMessage(reason));");
    expect(login).toMatch(/\{signedOutNotice && \(\s+<p\s+role="status"/);
  });

  it("every signed-in page watches for its session ending", () => {
    expect(read("src/routes/_authenticated.tsx")).toContain("useEndedSessionSignOut();");
    const hook = read("src/hooks/use-ended-session-sign-out.ts");
    expect(hook).toContain("export const SESSION_CHECK_INTERVAL_MS = 60_000;");
    for (const listen of [
      "window.addEventListener(AUTH_REFUSED_EVENT, onRefused);",
      'window.addEventListener("focus", onRefused);',
      'document.addEventListener("visibilitychange", onVisible);',
      "window.setInterval(() => void check(), SESSION_CHECK_INTERVAL_MS);",
    ]) {
      expect(hook).toContain(listen);
    }
    expect(hook).toContain('await supabase.auth.signOut({ scope: "local" });');
  });
});
