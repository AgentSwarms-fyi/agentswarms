// A deleted account signs out every device, and the sign-in page says it was
// deleted.
//
// FOUND FROM THE UI. Signed in on two devices, the account deleted on the
// first: the second stayed signed in, showed no data, and opened the
// first-sign-in dialog asking for a first name, last name and organisation.
// Auth answers a token whose user is gone with "user_not_found" (403), which
// the ended-session check did not recognise, and the dialog read the failed or
// empty profile as "new person". Signing in again with that address said
// "Invalid login credentials", as for a typo.
//
// Now: "user_not_found" signs the browser out and the login page says the
// account was deleted; the check also runs as the app opens; the dialog never
// opens on a failed read or for an account Auth no longer knows; and a
// deletion leaves a short-lived record (a hash of the address) so the sign-in
// page can say "This account was deleted" for the window an admin sets
// (migration 20270101000000, run against PostgreSQL 16: see the PR).
import { readFileSync } from "node:fs";
import { AuthApiError, createClient } from "@supabase/supabase-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  announcingRefusals,
  isDeletedAccount,
  isEndedSession,
  signOutIfSessionEnded,
  signedOutMessage,
  takeSignedOutBecause,
  takeSignedOutEmail,
} from "@/lib/endedSession";
import {
  DELETED_ACCOUNT_ROUTE,
  deletedAccountMessage,
  deletedAccountNotice,
  isWrongCredentials,
} from "@/lib/deletedAccount";
import {
  DELETED_ACCOUNT_MIGRATION,
  DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS,
  DELETED_ACCOUNT_NOTICE_MIN_DAYS,
  RETENTION_MAX_DAYS,
  retentionDaysProblem,
} from "@/lib/retention";

const read = (p: string) => readFileSync(p, "utf8");
const MIGRATION = `supabase/migrations/${DELETED_ACCOUNT_MIGRATION}_deleted_account_notice.sql`;

/** sessionStorage, localStorage and window as a browser has them. */
function browser(local: Record<string, string> = {}) {
  const session = new Map<string, string>();
  const stored = new Map<string, string>(Object.entries(local));
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
  vi.stubGlobal("localStorage", {
    get length() {
      return stored.size;
    },
    key: (i: number) => [...stored.keys()][i] ?? null,
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
  vi.stubGlobal("window", new EventTarget());
  return { session };
}

describe("Auth's answer for a token whose account was deleted", () => {
  // What supabase-js actually returns, from the bodies Auth sends: the current
  // API version carries `code`, older ones `error_code`. If a supabase-js
  // upgrade changes this mapping, the sign-out stops working silently, so it
  // is pinned against the real client rather than a hand-made object.
  const answerWith = (body: unknown, headers: Record<string, string> = {}) =>
    createClient("https://x.example", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (async () =>
          new Response(JSON.stringify(body), {
            status: 403,
            headers: { "Content-Type": "application/json", ...headers },
          })) as typeof fetch,
      },
    });

  it.each([
    [
      "the current API",
      { code: "user_not_found", message: "User from sub claim in JWT does not exist" },
      { "x-supabase-api-version": "2024-01-01" },
    ],
    [
      "an older API",
      { code: 403, error_code: "user_not_found", msg: "User from sub claim in JWT does not exist" },
      {},
    ],
  ])("reaches the app as user_not_found (%s)", async (_, body, headers) => {
    const { error } = await answerWith(body, headers).auth.getUser("a.jwt.token");
    expect(error).toBeInstanceOf(AuthApiError);
    expect(isDeletedAccount(error)).toBe(true);
    // The check that missed it: it is not an ended session in Auth's words.
    expect(isEndedSession(error)).toBe(false);
  });

  it.each([
    null,
    undefined,
    "user_not_found",
    { name: "AuthSessionMissingError" },
    { code: "session_not_found" },
    { code: "bad_jwt", status: 403 },
    { name: "AuthRetryableFetchError", message: "Failed to fetch" },
  ])("%j is not a deleted account", (error) => {
    expect(isDeletedAccount(error)).toBe(false);
  });
});

describe("a browser whose account was deleted elsewhere", () => {
  let env: ReturnType<typeof browser>;
  beforeEach(() => {
    env = browser();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const drive = (userError: unknown) => {
    const seen: string[] = [];
    return signOutIfSessionEnded({
      hasSession: async () => true,
      userError: async () => userError,
      signOutHere: async () => {
        seen.push(`signed out (reason kept: ${env.session.get("agentswarms.signedOutBecause")})`);
      },
      toLogin: () => seen.push("to /login"),
    }).then((done) => ({ done, seen }));
  };

  it("signs out, goes to login, and keeps 'account deleted' as the reason", async () => {
    const { done, seen } = await drive(
      new AuthApiError("User from sub claim in JWT does not exist", 403, "user_not_found"),
    );
    expect(done).toBe(true);
    expect(seen).toEqual(["signed out (reason kept: account_deleted)", "to /login"]);
    expect(takeSignedOutBecause()).toBe("account_deleted");
  });

  it("an ended session still says 'session ended'", async () => {
    const { done } = await drive({ name: "AuthSessionMissingError" });
    expect(done).toBe(true);
    expect(takeSignedOutBecause()).toBe("session_ended");
  });

  it("tells the person in plain words", () => {
    expect(signedOutMessage("account_deleted")).toBe(
      "Your account was deleted, so you were signed out on this device.",
    );
  });

  it("the check runs as the signed-in app opens, not only after the first minute", () => {
    const hook = read("src/hooks/use-ended-session-sign-out.ts");
    const interval = hook.indexOf(
      "window.setInterval(() => void check(), SESSION_CHECK_INTERVAL_MS);",
    );
    const now = hook.indexOf("void check();\n", interval);
    expect(interval).toBeGreaterThan(-1);
    expect(now, "no check on opening").toBeGreaterThan(interval);
    // Inside the effect, before its cleanup.
    expect(now).toBeLessThan(hook.indexOf("return () => {", interval));
  });
});

describe("a refresh refused for a deleted account", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const KEY = "sb-project-auth-token";
  const refresh = (token: string) =>
    announcingRefusals(
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error_code: "refresh_token_not_found" }), { status: 400 }),
      ),
    )("https://x.example/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: token }),
    });

  it("keeps the address of the session it was for, so the login page can ask", async () => {
    browser({
      "sb-other-auth-token": JSON.stringify({
        refresh_token: "r-other",
        user: { email: "o@x.io" },
      }),
      [KEY]: JSON.stringify({ refresh_token: "r-mine", user: { email: "me@x.io" } }),
      unrelated: "not json",
    });
    await refresh("r-mine");
    expect(takeSignedOutBecause()).toBe("session_ended");
    expect(takeSignedOutEmail()).toBe("me@x.io");
    // Read once.
    expect(takeSignedOutEmail()).toBeNull();
  });

  it("keeps no address when no stored session holds that token", async () => {
    browser({ [KEY]: JSON.stringify({ refresh_token: "r-mine", user: { email: "me@x.io" } }) });
    await refresh("r-someone-else");
    expect(takeSignedOutBecause()).toBe("session_ended");
    expect(takeSignedOutEmail()).toBeNull();
  });

  it("keeps no address for a password sign-in that was refused", async () => {
    browser({ [KEY]: JSON.stringify({ refresh_token: "r-mine", user: { email: "me@x.io" } }) });
    await announcingRefusals(
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error_code: "invalid_credentials" }), { status: 400 }),
      ),
    )("https://x.example/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email: "me@x.io", password: "nope" }),
    });
    expect(takeSignedOutEmail()).toBeNull();
  });

  it("the login page asks about that address and says the account was deleted", () => {
    const login = read("src/routes/login.tsx");
    expect(login).toContain("const lastEmail = takeSignedOutEmail();");
    // Any reason but a password change: a held account (accountRecovery.test.ts)
    // ends its sessions and is banned, so it can arrive as either.
    expect(login).toMatch(
      /if \(reason && reason !== "password_changed" && lastEmail\) \{\s+void deletedAccountNotice\(lastEmail\)\.then\(\(notice\) => \{\s+if \(notice\) setSignedOutNotice\(signedOutDeletedMessage\(notice\)\);/,
    );
  });
});

describe("the sign-in page, for an address whose account was deleted", () => {
  it("asks only after Auth says wrong email or password, and says deleted instead", () => {
    const login = read("src/routes/login.tsx");
    const caught = login.indexOf("} catch (err) {", login.indexOf("const handleSubmit = async"));
    expect(caught).toBeGreaterThan(-1);
    const handler = login.slice(caught, login.indexOf("} finally {", caught));
    expect(handler).toMatch(
      /const notice =\s+mode === "signin" && \(isWrongCredentials\(err\) \|\| isBannedSignIn\(err\)\)\s+\? await deletedAccountNotice\(email\)\s+: null;/,
    );
    // The notice replaces the error toast, before it is built.
    expect(handler).toMatch(
      /if \(notice\) \{\s+setSignedOutNotice\(deletedAccountMessage\(notice\)\);\s+return;\s+\}\s+let msg =/,
    );
  });

  it.each([
    [{ code: "invalid_credentials", message: "Invalid login credentials" }, true],
    [{ message: "Invalid login credentials" }, true],
    [{ code: "email_not_confirmed", message: "Email not confirmed" }, false],
    [{ code: "over_request_rate_limit" }, false],
    [null, false],
  ])("%j is a wrong-credentials answer: %s", (error, want) => {
    expect(isWrongCredentials(error)).toBe(want);
  });

  it("says when, in plain words", () => {
    expect(
      deletedAccountMessage({ deletedAt: "2026-12-17T10:00:00Z", recoverableUntil: null }),
    ).toBe("This account was deleted on 17 Dec 2026, so it can no longer be used to sign in.");
    expect(deletedAccountMessage({ deletedAt: "not a date", recoverableUntil: null })).toBe(
      "This account was deleted, so it can no longer be used to sign in.",
    );
  });

  it("posts the address to the public route and reads the date back", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ deletedAt: "2026-12-17T10:00:00Z", recoverableUntil: null }),
    );
    expect(await deletedAccountNotice("  me@x.io ", fetcher as unknown as typeof fetch)).toEqual({
      deletedAt: "2026-12-17T10:00:00Z",
      recoverableUntil: null,
    });
    expect(fetcher).toHaveBeenCalledWith(DELETED_ACCOUNT_ROUTE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "me@x.io" }),
    });
  });

  it.each([
    ["no deletion", async () => Response.json({ deletedAt: null })],
    ["a refusal", async () => Response.json({ deletedAt: "2026-12-17" }, { status: 429 })],
    ["a non-date", async () => Response.json({ deletedAt: "soon" })],
    [
      "a network failure",
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("answers null for %s, so the page says what it always said", async (_, reply) => {
    expect(await deletedAccountNotice("me@x.io", vi.fn(reply) as unknown as typeof fetch)).toBe(
      null,
    );
  });

  it("does not ask about something that is not an address", async () => {
    const fetcher = vi.fn();
    expect(await deletedAccountNotice("me", fetcher as unknown as typeof fetch)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("the public route", () => {
  type Handler = (ctx: { request: Request }) => Promise<Response>;
  let POST: Handler;
  // The lookup, and Postgres's shared rate counter (rate_limit_take): one
  // client per bucket, counted here the way the database counts.
  const lookup = vi.fn();
  const taken = new Map<string, number>();
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "rate_limit_take") {
      const bucket = String(args._bucket);
      const n = (taken.get(bucket) ?? 0) + 1;
      taken.set(bucket, n);
      return { data: n <= Number(args._max), error: null };
    }
    return lookup(name, args);
  });

  beforeAll(async () => {
    vi.doMock("@tanstack/react-router", () => ({
      createFileRoute: () => (options: unknown) => ({ options }),
    }));
    vi.doMock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
    const { Route } = (await import("@/routes/api/auth/deleted-account")) as unknown as {
      Route: { options: { server: { handlers: { POST: Handler } } } };
    };
    POST = Route.options.server.handlers.POST;
  });
  afterEach(() => {
    lookup.mockReset();
    rpc.mockClear();
  });

  let ip = 0;
  const ask = (body: unknown) =>
    POST({
      request: new Request("http://app.example/api/auth/deleted-account", {
        method: "POST",
        // A fresh client address per call, so the per-client limit stays out of the way.
        headers: { "Content-Type": "application/json", "x-real-ip": `10.0.0.${++ip}` },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    });

  it("asks the database function, as the service role, with the address", async () => {
    lookup.mockResolvedValue({
      data: { deleted_at: "2026-12-17T10:00:00+00:00", recoverable_until: null },
      error: null,
    });
    const res = await ask({ email: " me@x.io " });
    expect(await res.json()).toEqual({
      deletedAt: "2026-12-17T10:00:00+00:00",
      recoverableUntil: null,
    });
    expect(lookup).toHaveBeenCalledWith("deleted_account_notice", { p_email: "me@x.io" });
  });

  it("answers null for an address with no recent deletion", async () => {
    lookup.mockResolvedValue({ data: null, error: null });
    expect(await (await ask({ email: "me@x.io" })).json()).toEqual({
      deletedAt: null,
      recoverableUntil: null,
    });
  });

  it("answers null, not an error, before the migration or on a failed read", async () => {
    lookup.mockResolvedValue({
      data: null,
      error: { message: "Could not find the function public.deleted_account_notice" },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await ask({ email: "me@x.io" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletedAt: null, recoverableUntil: null });
    warn.mockRestore();
  });

  it.each([
    [{}],
    [{ email: 42 }],
    [{ email: "no-at-sign" }],
    ["not json"],
    [{ email: `${"a".repeat(260)}@x.io` }],
  ])("does not look up %j", async (body) => {
    expect(await (await ask(body)).json()).toEqual({ deletedAt: null, recoverableUntil: null });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("limits how often one client may ask", async () => {
    lookup.mockResolvedValue({ data: null, error: null });
    const once = () =>
      POST({
        request: new Request("http://app.example/api/auth/deleted-account", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-real-ip": "192.0.2.77" },
          body: JSON.stringify({ email: "me@x.io" }),
        }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await once()).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
    // Counted in Postgres, shared by every instance, per client and overall.
    expect(taken.get("deleted-account:192.0.2.77")).toBe(11);
    expect(taken.has("deleted-account:all")).toBe(true);
  });
});

describe("the first-sign-in dialog does not greet a deleted account as new", () => {
  const dialog = read("src/components/OnboardingDialog.tsx");
  const open = dialog.indexOf("setOpen(true);");

  it("stays shut when the profile could not be read", () => {
    expect(dialog).toContain("const { data, error } = await supabase");
    const refusal = dialog.indexOf("if (error) {");
    expect(refusal, "a failed read still opens the dialog").toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(open);
    expect(dialog.slice(refusal, refusal + 80)).toMatch(/setChecking\(false\);\s+return;/);
  });

  it("asks Auth whether the account still stands before opening", () => {
    const ask = dialog.indexOf("const { error: accountError } = await supabase.auth.getUser();");
    expect(ask, "the dialog opens without asking").toBeGreaterThan(-1);
    expect(ask).toBeLessThan(open);
    expect(dialog.slice(ask, open)).toMatch(
      /if \(accountError\) \{\s+setChecking\(false\);\s+return;\s+\}/,
    );
  });
});

describe("the database keeps a short-lived, hashed record of each deletion", () => {
  const sql = read(MIGRATION);
  const fn = (name: string) => {
    const at = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
    expect(at, `${name} is missing`).toBeGreaterThan(-1);
    return sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
  };

  it("is written by a trigger on auth.users, so every way of deleting is covered", () => {
    expect(sql).toMatch(
      /CREATE TRIGGER remember_deleted_account\s+AFTER DELETE ON auth\.users\s+FOR EACH ROW EXECUTE FUNCTION public\.remember_deleted_account\(\);/,
    );
  });

  it("keeps a SHA-256 of the lower-cased address, never the address", () => {
    expect(sql).toMatch(
      /CREATE TABLE IF NOT EXISTS public\.deleted_accounts \(\s+--[^\n]*\n\s+email_hash text PRIMARY KEY,\s+deleted_at timestamptz NOT NULL DEFAULT now\(\)\s+\);/,
    );
    const trigger = fn("remember_deleted_account");
    expect(trigger).toContain("v_email text := lower(btrim(coalesce(OLD.email, '')));");
    expect(trigger).toContain("encode(sha256(convert_to(v_email, 'UTF8')), 'hex')");
    expect(fn("deleted_account_notice")).toContain(
      "d.email_hash = encode(sha256(convert_to(v_email, 'UTF8')), 'hex')",
    );
  });

  it("never stands in the way of the deletion", () => {
    expect(fn("remember_deleted_account")).toMatch(
      /EXCEPTION\s+WHEN OTHERS THEN\s+RAISE WARNING[^;]*;\s+END;\s+RETURN OLD;/,
    );
  });

  it("says nothing outside the window, when it is 0, or once the address has an account again", () => {
    const lookup = fn("deleted_account_notice");
    expect(lookup).toContain("IF v_email = '' OR v_days <= 0 THEN");
    expect(lookup).toContain("AND d.deleted_at > now() - make_interval(days => v_days);");
    expect(lookup).toContain(
      "IF EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = v_email) THEN",
    );
    // Window 0 keeps nothing.
    expect(fn("remember_deleted_account")).toContain(
      "IF v_email <> '' AND public.deleted_account_notice_window() > 0 THEN",
    );
    expect(fn("purge_deleted_accounts")).toContain(
      "WHERE d.deleted_at <= now() - make_interval(days => greatest(public.deleted_account_notice_window(), 0));",
    );
  });

  it("each function is a definer function with a fixed search path", () => {
    for (const name of [
      "deleted_account_notice_window",
      "purge_deleted_accounts",
      "deleted_account_notice",
      "remember_deleted_account",
    ]) {
      expect(fn(name), name).toMatch(/SECURITY DEFINER\s+SET search_path = ''/);
    }
  });

  it("is out of reach of signed-in users and visitors; only the service role may ask", () => {
    expect(sql).toContain("ALTER TABLE public.deleted_accounts ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain(
      "REVOKE ALL ON public.deleted_accounts FROM PUBLIC, anon, authenticated;",
    );
    for (const sig of [
      "deleted_account_notice_window()",
      "purge_deleted_accounts()",
      "deleted_account_notice(text)",
      "remember_deleted_account()",
    ]) {
      expect(sql).toContain(
        `REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`,
      );
    }
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.deleted_account_notice(text) TO service_role;",
    );
    expect(sql).not.toMatch(/GRANT [^;]*TO [^;]*\b(anon|authenticated)\b/);
  });

  it("the window is an admin setting: 0 to 365 days, 30 by default", () => {
    expect(sql).toContain(
      "ADD COLUMN IF NOT EXISTS deleted_account_notice_days integer NOT NULL DEFAULT 30;",
    );
    expect(sql).toContain("CHECK (deleted_account_notice_days BETWEEN 0 AND 365)");
    expect(DELETED_ACCOUNT_NOTICE_DEFAULT_DAYS).toBe(30);
    expect(DELETED_ACCOUNT_NOTICE_MIN_DAYS).toBe(0);
    expect(RETENTION_MAX_DAYS).toBe(365);
  });
});

describe("the admin chooses the window under Data retention", () => {
  it("accepts 0 for this field only", () => {
    expect(retentionDaysProblem("Deleted accounts", "0", 365, 0)).toBeNull();
    expect(retentionDaysProblem("Deleted accounts", "366", 365, 0)).toMatch(/from 0 to 365/);
    expect(retentionDaysProblem("Audit log", "0")).toMatch(/from 1 to 365/);
  });

  it("the card offers the field, and leaves it out until the migration is applied", () => {
    const card = read("src/components/admin/RetentionCard.tsx");
    expect(card).toMatch(/key: "deletedAccountDays",\s+label: "Deleted accounts",/);
    expect(card).toContain("min: DELETED_ACCOUNT_NOTICE_MIN_DAYS,");
    expect(card).toContain(
      'FIELDS.filter((f) => f.key !== "deletedAccountDays" || saved?.deletedAccountDays != null)',
    );
  });

  it("the server validates it, writes it, audits it and purges at once", () => {
    const fns = read("src/utils/retention.functions.ts");
    expect(fns).toMatch(/deletedAccountDays: z\s+\.number\(/);
    expect(fns).toContain(".min(DELETED_ACCOUNT_NOTICE_MIN_DAYS, {");
    expect(fns).toContain("patch.deleted_account_notice_days = data.deletedAccountDays;");
    expect(fns).toContain("deleted_account_notice_days: data.deletedAccountDays,");
    expect(fns).toContain('await supabaseAdmin.rpc("purge_deleted_accounts");');
  });
});
