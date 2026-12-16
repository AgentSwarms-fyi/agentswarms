// The account controls: profile fields, picture files, password, email,
// sign-out. They were on an Account page at /account and are on Settings →
// Account now (AccountSettingsPanel); /account opens that tab.
//
// What was wrong before:
// - the display name was replaced with "first last" on every save, so it could
//   not be changed;
// - role, designation and bio took any length;
// - "Remove" picture only cleared the link: the file stayed public, and every
//   change of picture left the old one behind;
// - the password form never asked for the current password, so anyone at a
//   signed-in browser could set a new one and lock the owner out;
// - "Sign out" (here and in the account menu) signed out every device, while
//   the card said "on this device".
//
// The panel is not rendered in unit tests; what it hands to the rules is read
// from its source, as accountProfileUnsaved.test.ts does. The password change
// itself is driven in changePassword.test.ts.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  signIn: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  options: [] as unknown[],
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options: unknown) => {
    auth.options.push(options);
    return { auth: { signInWithPassword: auth.signIn, signOut: auth.signOut } };
  },
}));
vi.mock("@/lib/publicConfig", () => ({
  publicConfig: () => ({ supabaseUrl: "https://x.example", supabasePublishableKey: "anon" }),
}));

const {
  authErrorMessage,
  isCurrentPassword,
  newEmailProblem,
  newPasswordProblem,
  PASSWORD_MAX_BYTES,
} = await import("@/lib/accountSecurity");
const {
  BIO_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  JOB_TITLE_MAX_LENGTH,
  AVATAR_EXTENSION,
  bioProblem,
  composedDisplayName,
  displayNameProblem,
  jobTitleProblem,
  ownAvatarPath,
  tidyText,
} = await import("@/lib/profileFields");

const read = (p: string) => readFileSync(p, "utf8");
const page = read("src/components/settings/AccountSettingsPanel.tsx");
const panel = read("src/components/settings/ProfileSettingsPanel.tsx");

describe("display name", () => {
  it("is made from the first and last name, tidied", () => {
    expect(composedDisplayName("  Ada ", " Lovelace")).toBe("Ada Lovelace");
    expect(composedDisplayName("Ada", "")).toBe("Ada");
    expect(Array.from(composedDisplayName("a".repeat(50), "b".repeat(50))).length).toBe(
      DISPLAY_NAME_MAX_LENGTH,
    );
  });

  it.each(["", "Ada L.", "Dr. Ada (Ops)", "Ada 2", "नितेश D"])("%j is accepted", (v) =>
    expect(displayNameProblem(v)).toBeNull(),
  );

  it.each([
    [
      "x".repeat(DISPLAY_NAME_MAX_LENGTH + 1),
      "Keep the display name to 101 characters (it has 102)",
    ],
    ["Ada \u{1F600}", "Use only letters, numbers"],
    ["<Ada>", "Use only letters, numbers"],
    ["123", "needs at least one letter"],
  ])("%j is refused: %s", (v, why) => expect(displayNameProblem(v)).toContain(why));

  it("follows the name until the person types their own, and is saved as typed", () => {
    expect(panel).toMatch(
      /if \(followsName\)\s+next\.display_name = composedDisplayName\(next\.first_name \?\? "", next\.last_name \?\? ""\);/,
    );
    expect(panel).toMatch(
      /const display =\s+tidyName\(profile\.display_name \?\? ""\) \|\| composedDisplayName\(first, last\) \|\| null;/,
    );
    // The old save: "first last" over whatever was typed.
    expect(panel).not.toContain("first && last ? `${first} ${last}`");
    expect(panel).toMatch(/onChange=\{\(e\) => setName\("first_name", e\.target\.value\)\}/);
    expect(panel).toMatch(/onChange=\{\(e\) => setName\("last_name", e\.target\.value\)\}/);
  });
});

describe("current role, designation and bio", () => {
  it.each([
    "",
    "AI Engineer",
    "C++ Developer",
    "C# Lead",
    "VP, R&D",
    "Head of AI/ML",
    "Engineer (L5)",
    "Lead: Data",
  ])("%j is a role", (v) => expect(jobTitleProblem(v, "current role")).toBeNull());

  it.each([
    ["x".repeat(JOB_TITLE_MAX_LENGTH + 1), "Keep the designation to 100 characters (it has 101)"],
    ["Boss \u{1F680}", "Use only letters, numbers"],
    ["<b>Boss</b>", "Use only letters, numbers"],
    ["42", "needs at least one letter"],
  ])("%j is not a designation: %s", (v, why) =>
    expect(jobTitleProblem(v, "designation")).toContain(why),
  );

  it("keeps a bio's lines, tidies each, and allows one empty line in a row", () => {
    expect(tidyText("  Hello   there \r\n\r\n\r\n\r\n  Line​ two  \n")).toBe(
      "Hello there\n\nLine two",
    );
    expect(tidyText("a\u0007b")).toBe("ab");
  });

  it("counts a bio's length after tidying, up to 300", () => {
    expect(bioProblem("x".repeat(BIO_MAX_LENGTH))).toBeNull();
    expect(bioProblem(`  ${"x".repeat(BIO_MAX_LENGTH)}  `)).toBeNull();
    expect(bioProblem("x".repeat(BIO_MAX_LENGTH + 1))).toBe(
      "Keep the bio to 300 characters (it has 301)",
    );
  });

  it("the form stops each box at its limit, checks every field, and saves them tidied", () => {
    expect(panel).toContain("maxLength={DISPLAY_NAME_MAX_LENGTH}");
    expect(panel.match(/maxLength=\{JOB_TITLE_MAX_LENGTH\}/g)).toHaveLength(2);
    expect(panel).toContain("maxLength={BIO_MAX_LENGTH}");
    expect(panel).toContain('<CharCount value={profile.bio ?? ""} max={BIO_MAX_LENGTH} />');
    const save = panel.indexOf(".upsert(payload");
    for (const check of [
      'displayNameProblem(profile.display_name ?? "")',
      'jobTitleProblem(profile.role ?? "", "current role")',
      'jobTitleProblem(profile.designation ?? "", "designation")',
      'bioProblem(profile.bio ?? "")',
    ]) {
      expect(panel.indexOf(check), check).toBeGreaterThan(-1);
      expect(panel.indexOf(check), check).toBeLessThan(save);
    }
    expect(panel).toContain('role: tidyName(profile.role ?? "") || null,');
    expect(panel).toContain('designation: tidyName(profile.designation ?? "") || null,');
    expect(panel).toContain('bio: tidyText(profile.bio ?? "") || null,');
  });

  it("the table holds the same limits, after cutting what it has", () => {
    const sql = read("supabase/migrations/20261223000000_profile_fields_max_length.sql");
    expect(sql).toContain(
      `profiles_role_max_length CHECK (char_length(role) <= ${JOB_TITLE_MAX_LENGTH})`,
    );
    expect(sql).toContain(
      `profiles_designation_max_length CHECK (char_length(designation) <= ${JOB_TITLE_MAX_LENGTH})`,
    );
    expect(sql).toContain(`profiles_bio_max_length CHECK (char_length(bio) <= ${BIO_MAX_LENGTH})`);
    expect(sql.indexOf("UPDATE public.profiles")).toBeLessThan(sql.indexOf("ADD CONSTRAINT"));
    expect(sql).not.toMatch(/\)\s*NOT VALID/);
    // The signup trigger fills display_name; a limit on it could fail a signup.
    expect(sql).not.toContain("char_length(display_name)");
  });
});

describe("the picture's file", () => {
  const me = "00000000-0000-4000-8000-000000000001";
  const url = (path: string) => `https://x.example/storage/v1/object/public/avatars/${path}`;

  it("is found from the profile's address when it is this person's upload", () => {
    expect(ownAvatarPath(url(`${me}/avatar-1.png`), me)).toBe(`${me}/avatar-1.png`);
    expect(ownAvatarPath(url(`${me}/avatar%201.png?t=1`), me)).toBe(`${me}/avatar 1.png`);
  });

  it("is never someone else's, a provider's picture, or a path that climbs out", () => {
    const other = "00000000-0000-4000-8000-000000000002";
    expect(ownAvatarPath(url(`${other}/avatar-1.png`), me)).toBeNull();
    expect(ownAvatarPath(url(`${me}/../other/avatar.png`), me)).toBeNull();
    expect(ownAvatarPath(url(`${me}/`), me)).toBeNull();
    expect(ownAvatarPath("https://lh3.googleusercontent.com/a/photo.jpg", me)).toBeNull();
    expect(ownAvatarPath(null, me)).toBeNull();
    expect(ownAvatarPath(url("%E0%A4%A"), me)).toBeNull();
  });

  it("gets its ending from its type, not from the file's name", () => {
    expect(AVATAR_EXTENSION).toEqual({
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
    });
    expect(panel).toContain(
      "const path = `${user.id}/avatar-${Date.now()}.${AVATAR_EXTENSION[file.type]}`;",
    );
    expect(panel).not.toContain('file.name.split(".")');
  });

  it("is deleted when the picture is removed or changed, after the profile stops showing it", () => {
    const remove = panel.slice(panel.indexOf("async function handleAvatarRemove"));
    expect(remove.indexOf("avatar_url: null")).toBeLessThan(
      remove.indexOf("await deleteAvatarFile(file)"),
    );
    const change = panel.slice(
      panel.indexOf("async function handleAvatarChange"),
      panel.indexOf("async function deleteAvatarFile"),
    );
    expect(change.indexOf("avatar_url: publicUrl")).toBeLessThan(
      change.indexOf("await deleteAvatarFile(previous)"),
    );
    expect(panel).toContain('supabase.storage.from("avatars").remove([path])');
  });
});

describe("a new password", () => {
  it.each([
    ["12345", "x", undefined, "Use at least 6 characters"],
    ["é".repeat(37), "é".repeat(37), undefined, "too long"],
    ["secret12", "secret13", undefined, "don't match"],
    ["secret12", "secret12", "secret12", "different from your current one"],
  ])("%j is refused", (next, again, current, why) => {
    expect(newPasswordProblem(next, again, current)).toContain(why);
  });

  it("counts the length as Supabase Auth does: bytes", () => {
    expect(
      newPasswordProblem("a".repeat(PASSWORD_MAX_BYTES), "a".repeat(PASSWORD_MAX_BYTES)),
    ).toBeNull();
    expect(newPasswordProblem("é".repeat(36), "é".repeat(36))).toBeNull();
  });

  it("is fine when long enough, typed twice and new", () => {
    expect(newPasswordProblem("secret12", "secret12", "old-one")).toBeNull();
    expect(newPasswordProblem("secret12", "secret12")).toBeNull();
  });
});

describe("the current password", () => {
  beforeEach(() => {
    auth.signIn.mockReset();
    auth.signOut.mockClear();
    auth.options.length = 0;
  });

  it("is checked on a client that keeps no session, so this tab's stays as it is", async () => {
    auth.signIn.mockResolvedValue({ data: {}, error: null });
    await isCurrentPassword("dev@example.com", "right");
    expect(auth.options[0]).toMatchObject({
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  });

  it("right: true, and the session that check opened is ended", async () => {
    auth.signIn.mockResolvedValue({ data: {}, error: null });
    await expect(isCurrentPassword("dev@example.com", "right")).resolves.toBe(true);
    expect(auth.signIn).toHaveBeenCalledWith({ email: "dev@example.com", password: "right" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("wrong: false", async () => {
    auth.signIn.mockResolvedValue({ data: {}, error: { code: "invalid_credentials" } });
    await expect(isCurrentPassword("dev@example.com", "wrong")).resolves.toBe(false);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("anything else (too many tries, no network) is an error, not a wrong password", async () => {
    auth.signIn.mockResolvedValue({ data: {}, error: { code: "over_request_rate_limit" } });
    await expect(isCurrentPassword("dev@example.com", "x")).rejects.toMatchObject({
      code: "over_request_rate_limit",
    });
  });

  it("the form asks for it and hands it to changePassword, which checks and sends it", () => {
    const handler = page.slice(
      page.indexOf("const handlePasswordChange"),
      page.indexOf("const handleEmailChange"),
    );
    expect(handler).toMatch(
      /await changePassword\(\{\s*email: user\.email,\s*hasPassword,\s*currentPassword,\s*newPassword,\s*confirmPassword,\s*\}\);\s*if \(problem\) toast\.error\(problem\);\s*\} catch \(err\) \{\s*reportFailure\("change your password", err\);/,
    );
    expect(page).toContain('autoComplete="current-password"');
    expect(page.match(/autoComplete="new-password"/g)).toHaveLength(2);
  });

  it("is not asked of an account with no password yet, and SSO accounts get no form", () => {
    expect(page).toContain(
      'const hasPassword = !!user?.identities?.some((i) => i.provider === "email");',
    );
    expect(page).toContain("const ssoManaged = !!user?.is_sso_user;");
    expect(page.match(/\{!ssoManaged && \(/g)).toHaveLength(2);
  });
});

describe("a new email", () => {
  it.each([
    ["", "Enter the new email address"],
    ["not-an-email", "Enter a full email address"],
    ["a@b", "Enter a full email address"],
    [`${"a".repeat(250)}@example.com`, "too long"],
    ["  DEV@example.com ", "already your email address"],
  ])("%j is refused", (v, why) => expect(newEmailProblem(v, "dev@example.com")).toContain(why));

  it("is sent trimmed", () => {
    expect(newEmailProblem("  new@example.com ", "dev@example.com")).toBeNull();
    expect(page).toContain("const email = newEmail.trim();");
    expect(page).toContain("supabase.auth.updateUser({ email })");
  });

  it("a change waiting for its link is shown", () => {
    expect(page).toContain("{user?.new_email && (");
  });
});

describe("what Supabase Auth says, in plain words", () => {
  it.each([
    [{ code: "same_password" }, "different from your current one"],
    [{ code: "current_password_mismatch" }, "current password is not right"],
    [{ code: "reauthentication_needed" }, "sign out and sign in again"],
    [{ code: "user_sso_managed" }, "SSO"],
    [{ code: "email_exists" }, "Another account already uses"],
    [{ code: "over_email_send_rate_limit" }, "Too many tries"],
    [{ message: "Error sending email change email" }, "can't send emails yet"],
    [
      { code: "weak_password", message: "Password should contain a digit." },
      "Password should contain a digit.",
    ],
    [null, "Failed"],
  ])("%j", (err, says) => expect(authErrorMessage(err, "Failed")).toContain(says));
});

describe("signing out", () => {
  it("the Sign out button and the account menu end this device's session only", () => {
    const hook = read("src/hooks/use-auth.tsx");
    expect(hook).toContain('await supabase.auth.signOut({ scope: "local" });');
    expect(hook).not.toMatch(/supabase\.auth\.signOut\(\)/);
  });

  it("every device is a separate button, and asks first", () => {
    const everywhere = page.slice(page.indexOf("const signOutEverywhere"));
    expect(everywhere).toMatch(
      /await confirmAsk\([\s\S]*?if \(!ok\) return;\s*const \{ error \} = await supabase\.auth\.signOut\(\{ scope: "global" \}\)/,
    );
    expect(page).toContain("Sign out of all devices");
  });
});
