// A person's first and last name and their organization (src/lib/personName.ts).
//
// Nothing bounded them: the welcome dialog and the Account page took any
// length and any character, a name of only spaces or of zero-width spaces
// looked blank, and "Ada   Lovelace" kept its gap. The name is the greeting,
// the account menu, a row in the IAM user list and the actor in the audit log.
//
// The dialogs are not rendered in unit tests; what they hand to the rules is
// read from their source, as accountProfileUnsaved.test.ts does.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ORGANIZATION_MAX_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  clipName,
  nameFromProvider,
  organizationProblem,
  personNameProblem,
  tidyName,
} from "@/lib/personName";
import { applyUserPatch, readScimUser, type ScimUserState } from "@/lib/scim";

const read = (p: string) => readFileSync(p, "utf8");
const first = (s: string) => personNameProblem(s, "first name");

describe("names people have", () => {
  it.each([
    "Ada",
    "Nitesh",
    "नितेश", // नितेश: the vowel signs are marks, not letters
    "முருகன்", // முருகன்
    "José",
    "Nguyễn",
    "李", // 李
    "محمد", // محمد
    "Mary-Jane",
    "O'Neil",
    "O’Neil",
    "'t Hooft",
    "J. R.",
    "Jr.",
    "van der Berg",
    "A",
    "a".repeat(PERSON_NAME_MAX_LENGTH),
  ])("%s is accepted", (name) => {
    expect(first(name)).toBeNull();
  });

  it("keeps the joiners Persian and Indian scripts spell with", () => {
    const withZwnj = "می‌خواهم"; // می‌خواهم
    expect(tidyName(withZwnj)).toBe(withZwnj);
    expect(first(withZwnj)).toBeNull();
  });
});

describe("what a name may not be", () => {
  it.each([
    ["", "Enter your first name"],
    ["   ", "Enter your first name"],
    ["​​", "Enter your first name"],
    ["　 \t\n", "Enter your first name"],
    ["a".repeat(PERSON_NAME_MAX_LENGTH + 1), "Keep your first name to 50 characters (it has 51)"],
    ["John2", "Use only letters"],
    ["Ada \u{1F600}", "Use only letters"],
    ["<b>Ada</b>", "Use only letters"],
    ["Ada@home", "Use only letters"],
    ["‍", "needs at least one letter"],
    ["'.'", "needs at least one letter"],
    ["-Ada", `can't start with "-"`],
    [".Ada", `can't start with "."`],
    ["Ada-", `can't end with "-"`],
    ["Ada--Lee", `has "--"`],
    ["Ada..Lee", `has ".."`],
    ["O''Neil", `has "''"`],
  ])("%j is refused: %s", (name, why) => {
    expect(first(name)).toContain(why);
  });

  it("names the field it is about", () => {
    expect(personNameProblem("", "last name")).toBe("Enter your last name");
    expect(personNameProblem("x1", "last name")).toContain("in your last name");
  });

  it("counts characters as the table does: an emoji or a vowel sign is one", () => {
    const hindi50 = "नि".repeat(25);
    expect(first(hindi50)).toBeNull();
    expect(first(hindi50 + "न")).toContain("(it has 51)");
  });
});

describe("spaces and invisible characters", () => {
  it("trims the ends and makes every gap one space", () => {
    expect(tidyName("  Ada   Lovelace  ")).toBe("Ada Lovelace");
    expect(tidyName("Ada\tLove\nlace")).toBe("Ada Love lace");
    expect(tidyName("Ada 　Lee")).toBe("Ada Lee");
  });

  it("drops what cannot be seen, and what turns text around", () => {
    expect(tidyName("Ada​Lovelace")).toBe("AdaLovelace");
    expect(tidyName("﻿Ada⁠")).toBe("Ada");
    expect(tidyName("Ada‮ecalevol")).toBe("Adaecalevol");
    expect(tidyName("Ada \u0001 Lee")).toBe("Ada Lee");
  });

  it("spaces at the ends never count against the limit", () => {
    expect(first(`  ${"a".repeat(PERSON_NAME_MAX_LENGTH)}  `)).toBeNull();
  });

  it("stores one form of an accent", () => {
    expect(tidyName("José")).toBe("José");
  });

  it("cuts to a limit without splitting a character, and leaves no space at the end", () => {
    expect(clipName("\u{1F600}".repeat(3), 2)).toBe("\u{1F600}\u{1F600}");
    expect(clipName("Ada Lovelace", 4)).toBe("Ada");
    expect(clipName("Ada", 4)).toBe("Ada");
  });
});

describe("an organization", () => {
  it.each([
    "",
    "   ",
    "AT&T",
    "Yahoo!",
    "3M",
    "Procter & Gamble",
    "Lowe’s",
    'Toys"R"Us',
    "Tata Consultancy Services (TCS)",
    "C.H. Robinson",
    "1-800-Flowers.com",
    "株式会社", // 株式会社
    "x".repeat(ORGANIZATION_MAX_LENGTH),
  ])("%j is accepted", (org) => {
    expect(organizationProblem(org)).toBeNull();
  });

  it.each([
    [
      "x".repeat(ORGANIZATION_MAX_LENGTH + 1),
      "Keep the organization to 100 characters (it has 101)",
    ],
    ["<script>", "Use only letters, numbers"],
    ["Acme \u{1F680}", "Use only letters, numbers"],
    ["Acme {Inc}", "Use only letters, numbers"],
    ["---", "at least one letter or number"],
  ])("%j is refused: %s", (org, why) => {
    expect(organizationProblem(org)).toContain(why);
  });
});

describe("the table holds the same limits", () => {
  const sql = read("supabase/migrations/20261221000000_profile_name_max_length.sql");

  it("refuses longer names and organizations", () => {
    expect(sql).toContain(
      `profiles_first_name_max_length CHECK (char_length(first_name) <= ${PERSON_NAME_MAX_LENGTH})`,
    );
    expect(sql).toContain(
      `profiles_last_name_max_length CHECK (char_length(last_name) <= ${PERSON_NAME_MAX_LENGTH})`,
    );
    expect(sql).toContain(
      `profiles_organization_max_length CHECK (char_length(organization) <= ${ORGANIZATION_MAX_LENGTH})`,
    );
    expect(sql).not.toMatch(/\)\s*NOT VALID/);
  });

  it("fixes what it already holds first, cutting and blanking as the forms would", () => {
    const fix = sql.indexOf("UPDATE public.profiles");
    expect(fix).toBeGreaterThan(-1);
    expect(fix).toBeLessThan(sql.indexOf("ADD CONSTRAINT"));
    expect(sql).toContain("SET first_name = NULLIF(btrim(left(first_name, 50)), '')");
    expect(sql).toContain("SET last_name = NULLIF(btrim(left(last_name, 50)), '')");
    expect(sql).toContain("SET organization = NULLIF(btrim(left(organization, 100)), '')");
  });

  it("can be run again", () => {
    for (const c of ["first_name", "last_name", "organization"]) {
      expect(sql).toContain(`DROP CONSTRAINT IF EXISTS profiles_${c}_max_length`);
    }
  });
});

describe("both forms use the rules", () => {
  const forms = {
    "the welcome dialog": read("src/components/OnboardingDialog.tsx"),
    "the Account page": read("src/components/settings/ProfileSettingsPanel.tsx"),
  };

  it.each(Object.entries(forms))("%s stops each box at its limit", (_, src) => {
    expect(src.match(/maxLength=\{PERSON_NAME_MAX_LENGTH\}/g)).toHaveLength(2);
    expect(src.match(/maxLength=\{ORGANIZATION_MAX_LENGTH\}/g)).toHaveLength(1);
  });

  it.each(Object.entries(forms))("%s checks every field before it saves", (_, src) => {
    const save = src.indexOf(".upsert(");
    for (const check of [
      /personNameProblem\([^)]*"first name"\)/,
      /personNameProblem\([^)]*"last name"\)/,
      /organizationProblem\(/,
    ]) {
      const at = src.search(check);
      expect(at, String(check)).toBeGreaterThan(-1);
      expect(at, String(check)).toBeLessThan(save);
    }
  });

  it.each(Object.entries(forms))("%s saves the tidied values", (_, src) => {
    expect(src).toMatch(/const f(irst)? = tidyName\(/);
    expect(src).toMatch(/const l(ast)? = tidyName\(/);
    expect(src).toMatch(/organization: (org|tidyName\(profile\.organization \?\? ""\)) \|\| null/);
    expect(src).not.toMatch(/(first_name|last_name)\?\.trim\(\)/);
  });

  it("the welcome dialog stops at, and points to, the first field that is wrong", () => {
    expect(forms["the welcome dialog"]).toContain(
      "const wrong = firstProblem ? firstRef : lastProblem ? lastRef : orgProblem ? orgRef : null;",
    );
  });

  it("the welcome dialog asks again when the stored name looks blank", () => {
    expect(forms["the welcome dialog"]).toContain(
      'const hasName = !!(tidyName(row?.first_name ?? "") && tidyName(row?.last_name ?? ""));',
    );
  });

  it("the welcome dialog shows a problem under its field, and Enter submits", () => {
    const src = forms["the welcome dialog"];
    expect(src).toContain('<form className="space-y-4 pt-2" onSubmit={handleSave} noValidate>');
    expect(src).toContain('<Button type="submit"');
    for (const id of ["ob-first", "ob-last", "ob-org"]) {
      expect(src).toContain(`aria-describedby={tried && `);
      expect(src).toContain(`<FieldError id="${id}-error">`);
    }
  });
});

describe("the name a sign-in brought with it", () => {
  const src = readFileSync("src/components/OnboardingDialog.tsx", "utf8");

  it("is never the email address an account was signed up with", () => {
    // FOUND FROM THE UI (2026-12-21): somebody who signs up with an email and a
    // password has that email as a display name, and it was offered as a first name.
    expect(nameFromProvider({}, "ada@acme.test")).toEqual({ first: "", last: "", sent: false });
    expect(nameFromProvider({ full_name: "ada@acme.test" }).first).toBe("");
  });

  it("is used as it is when a provider sent both names", () => {
    // What a real Okta org sends: no whole name, the two parts.
    expect(nameFromProvider({ given_name: "Zoë", family_name: "O'Neil-Test" }, "z@a.test")).toEqual(
      { first: "Zoë", last: "O'Neil-Test", sent: true },
    );
    expect(nameFromProvider({ given_name: "  Ada ", family_name: "Lovelace" })).toMatchObject({
      first: "Ada",
      sent: true,
    });
  });

  it("is offered, not saved unasked, when it is half a name, a whole one, or not allowed", () => {
    expect(nameFromProvider({ given_name: "Ada" })).toEqual({
      first: "Ada",
      last: "",
      sent: false,
    });
    expect(nameFromProvider({ full_name: "Maria del Carmen Ruiz" })).toEqual({
      first: "Maria",
      last: "del Carmen Ruiz",
      sent: false,
    });
    expect(nameFromProvider({ given_name: "<b>Ada</b>", family_name: "L" }).sent).toBe(false);
    expect(nameFromProvider({ given_name: "A".repeat(80), family_name: "L" })).toMatchObject({
      first: "A".repeat(50),
      sent: false,
    });
    expect(nameFromProvider({ given_name: 7, family_name: null }).sent).toBe(false);
  });

  it("keeps the dialog shut only once it is saved", () => {
    expect(src).toContain(
      "if (name.sent && !(await saveName(user.id, name.first, name.last, org))) {",
    );
  });
});

describe("names from the identity provider (SCIM)", () => {
  const long = "Wolfeschlegelsteinhausenbergerdorff Hubert Blaine Senior";
  const user = (name: Record<string, unknown>) =>
    readScimUser({ userName: "dev@example.com", name });
  const state: ScimUserState = {
    email: "dev@example.com",
    userName: "dev@example.com",
    externalId: null,
    givenName: "Ada",
    familyName: "Lovelace",
    displayName: null,
    active: true,
  };

  it("keeps a long name, cut to what the table holds, rather than failing the sync", () => {
    const got = user({ givenName: long, familyName: `  ${long}  ` }).name;
    expect(got?.givenName).toBe(clipName(long, PERSON_NAME_MAX_LENGTH));
    expect(got?.familyName).toBe(clipName(long, PERSON_NAME_MAX_LENGTH));
    expect(Array.from(got!.givenName!).length).toBeLessThanOrEqual(PERSON_NAME_MAX_LENGTH);
  });

  it("tidies spaces and drops a blank one", () => {
    const got = user({ givenName: "  Ada   May ", familyName: "​ " }).name;
    expect(got?.givenName).toBe("Ada May");
    expect(got?.familyName).toBeUndefined();
  });

  it("does the same for every way a PATCH names it (Entra's paths, Okta's object)", () => {
    const byPath = applyUserPatch(state, [
      { op: "replace", path: "name.givenName", value: long },
      { op: "replace", path: "name.familyName", value: "  Lee  " },
    ]);
    const byName = applyUserPatch(state, [
      { op: "replace", path: "name", value: { givenName: long, familyName: " " } },
    ]);
    const pathLess = applyUserPatch(state, [
      { op: "replace", value: { "name.givenName": long, "name.familyName": "Lee" } },
    ]);
    const clipped = clipName(long, PERSON_NAME_MAX_LENGTH);
    expect([byPath.givenName, byPath.familyName]).toEqual([clipped, "Lee"]);
    expect([byName.givenName, byName.familyName]).toEqual([clipped, null]);
    expect([pathLess.givenName, pathLess.familyName]).toEqual([clipped, "Lee"]);
  });

  it("reads the same long name the same way twice, so a resync logs no change", () => {
    const once = applyUserPatch(state, [{ op: "replace", path: "name.givenName", value: long }]);
    const twice = applyUserPatch(once, [{ op: "replace", path: "name.givenName", value: long }]);
    expect(twice.givenName).toBe(once.givenName);
  });
});
