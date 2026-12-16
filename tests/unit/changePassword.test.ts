// Settings → Account changes a password through changePassword
// (src/lib/changePassword.ts), the app's one way to do it.
//
// FOUND: Settings → Account had a password form of its own beside the Account
// page's. It asked only for the new password, so anyone at a signed-in browser
// could set one, and it left every device signed in. The Account page is gone
// now: its controls are on Settings → Account, and /account opens that tab.
// The form there calls changePassword, driven here with Supabase faked.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sb = vi.hoisted(() => ({
  calls: [] as string[],
  updateError: null as unknown,
  globalSignOutError: null as unknown,
  signOutThrows: false,
  check: true as boolean | Error,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      updateUser: async (attrs: Record<string, unknown>) => {
        sb.calls.push(`updateUser ${JSON.stringify(attrs)}`);
        return { data: {}, error: sb.updateError };
      },
      signOut: async ({ scope }: { scope: string }) => {
        // What the login page will be told, as it stands when this runs.
        sb.calls.push(`signOut ${scope} (reason kept: ${store.get(REASON) ?? "none"})`);
        if (sb.signOutThrows) throw new Error("Failed to fetch");
        return { error: scope === "global" ? sb.globalSignOutError : null };
      },
    },
  },
}));
vi.mock("@/lib/accountSecurity", async (original) => ({
  ...(await original<typeof import("@/lib/accountSecurity")>()),
  isCurrentPassword: async (email: string, password: string) => {
    sb.calls.push(`check ${email} ${password}`);
    if (sb.check instanceof Error) throw sb.check;
    return sb.check;
  },
}));

const { changePassword, PASSWORD_CHANGE_NOTE } = await import("@/lib/changePassword");

const REASON = "agentswarms.signedOutBecause";
const store = new Map<string, string>();
let replaced: string[] = [];

beforeEach(() => {
  sb.calls = [];
  sb.updateError = null;
  sb.globalSignOutError = null;
  sb.signOutThrows = false;
  sb.check = true;
  store.clear();
  replaced = [];
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal("window", { location: { replace: (to: string) => void replaced.push(to) } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const change = (over: Partial<Parameters<typeof changePassword>[0]> = {}) =>
  changePassword({
    email: "dev@example.com",
    hasPassword: true,
    currentPassword: "Old-pass-2026",
    newPassword: "New-pass-2026",
    confirmPassword: "New-pass-2026",
    ...over,
  });

describe("changing a password", () => {
  it("with the right current password: checked, sent, then every device signs out", async () => {
    expect(await change()).toBeNull();
    expect(sb.calls).toEqual([
      "check dev@example.com Old-pass-2026",
      'updateUser {"password":"New-pass-2026","current_password":"Old-pass-2026"}',
      "signOut global (reason kept: password_changed)",
    ]);
    expect(replaced).toEqual(["/login"]);
  });

  it("needs the current password before anything is sent", async () => {
    expect(await change({ currentPassword: "" })).toBe("Enter your current password");
    expect(sb.calls).toEqual([]);
    expect(replaced).toEqual([]);
  });

  it.each([
    [{ newPassword: "abc", confirmPassword: "abc" }, "at least 6 characters"],
    [{ confirmPassword: "Other-pass-1" }, "don't match"],
    [
      { newPassword: "Old-pass-2026", confirmPassword: "Old-pass-2026" },
      "different from your current one",
    ],
  ])("refuses %j before anything is sent", async (over, says) => {
    expect(await change(over)).toContain(says);
    expect(sb.calls).toEqual([]);
  });

  it("with a wrong current password: nothing changes and nobody is signed out", async () => {
    sb.check = false;
    expect(await change({ currentPassword: "Wrong-pass-1" })).toBe(
      "Your current password is not right",
    );
    expect(sb.calls).toEqual(["check dev@example.com Wrong-pass-1"]);
    expect(replaced).toEqual([]);
    expect(store.has(REASON)).toBe(false);
  });

  it("when Supabase Auth refuses the change itself, nobody is signed out", async () => {
    sb.updateError = { code: "current_password_mismatch", status: 400 };
    expect(await change()).toBe("Your current password is not right");
    expect(sb.calls.some((c) => c.startsWith("signOut"))).toBe(false);
    expect(replaced).toEqual([]);
  });

  it("when the check cannot run, says why and changes nothing", async () => {
    sb.check = Object.assign(new Error("rate limited"), { code: "over_request_rate_limit" });
    expect(await change()).toBe("Too many tries. Wait a few minutes and try again");
    expect(sb.calls).toEqual(["check dev@example.com Old-pass-2026"]);
  });

  it("when signing out everywhere fails, this browser still signs out and goes to login", async () => {
    sb.globalSignOutError = { name: "AuthRetryableFetchError", message: "Failed to fetch" };
    expect(await change()).toBeNull();
    expect(sb.calls.slice(-2)).toEqual([
      "signOut global (reason kept: password_changed)",
      "signOut local (reason kept: password_changed)",
    ]);
    expect(replaced).toEqual(["/login"]);
  });

  it("when signing out throws, the login page is still next", async () => {
    sb.signOutThrows = true;
    expect(await change()).toBeNull();
    expect(replaced).toEqual(["/login"]);
  });

  it("an account with no password yet (Google and the like) sets one without a current one", async () => {
    expect(await change({ hasPassword: false, currentPassword: "" })).toBeNull();
    expect(sb.calls).toEqual([
      'updateUser {"password":"New-pass-2026"}',
      "signOut global (reason kept: password_changed)",
    ]);
  });
});

const read = (p: string) => readFileSync(p, "utf8");
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".gen.ts") ? [p] : [];
  });
}

describe("where a password is changed", () => {
  it("nowhere but changePassword, and the reset link that proves who it is", () => {
    // Forward slashes on every platform: join() gives backslashes on Windows.
    const changing = sourceFiles("src")
      .filter((f) => /\.auth\.updateUser\(\{[^}]*\bpassword\b/.test(read(f)))
      .map((f) => f.split("\\").join("/"))
      .sort();
    expect(changing).toEqual(["src/lib/changePassword.ts", "src/routes/reset-password.tsx"]);
  });

  it("Settings → Account asks for the current password and says what a change does", () => {
    const panel = read("src/components/settings/AccountSettingsPanel.tsx");
    expect(panel).toContain("const problem = await changePassword({");
    expect(panel).toMatch(/\{hasPassword && \([\s\S]{0,400}id="settings-current-password"/);
    expect(panel).toContain("? PASSWORD_CHANGE_NOTE");
    expect(PASSWORD_CHANGE_NOTE).toBe(
      "Your current password is required. Changing it signs you out on every device, this one too: you then sign in with the new password.",
    );
  });

  it("Settings → Account has what the Account page had: email, sign-out everywhere, deletion", () => {
    const panel = read("src/components/settings/AccountSettingsPanel.tsx");
    for (const has of [
      'id="settings-new-email"',
      "{user?.new_email && (",
      "{user?.id ??",
      "Sign out of all devices",
      "await callDelete();",
      "<ProfileSettingsPanel goneRef={accountGoneRef} />",
    ]) {
      expect(panel, has).toContain(has);
    }
  });

  it("the Account page is gone; /account opens Settings → Account", () => {
    expect(existsSync("src/routes/_authenticated/account.tsx")).toBe(false);
    expect(read("src/routes/account.tsx")).toContain(
      'throw redirect({ to: "/settings", search: { tab: "account" }, replace: true });',
    );
    const linking = sourceFiles("src").filter((f) => /to=["{]?["']?\/account["']/.test(read(f)));
    expect(linking).toEqual([]);
  });
});
