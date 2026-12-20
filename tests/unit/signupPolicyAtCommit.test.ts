// With public sign-up off, users an admin adds get in and strangers do not,
// and every screen says which.
//
// THE REPORT. With Admin → IAM → Settings → public sign-up off, Add user (with
// a password or by invite) and SCIM provisioning all failed: the policy ran
// BEFORE INSERT on auth.users, and GoTrue's admin API writes provisioned_by
// and invited_at after the INSERT, so every admin-added user looked like a
// stranger. The engine half is deploy/ci/signup-policy/run.sh, on a real
// GoTrue: before the fix, all three refused; after it, all three in, and a
// stranger still refused. These pin the parts a source read can.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
/** The code, without comments: a rule a comment states is not a rule. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*(--|\/\/).*$/gm, " ");

describe("the migration", () => {
  const sql = code(read("supabase/migrations/20270103000000_signup_policy_at_commit.sql"));

  it("checks the policy when the transaction commits, not at the INSERT", () => {
    expect(sql).toMatch(
      /CREATE CONSTRAINT TRIGGER on_auth_user_created_policy\s+AFTER INSERT ON auth\.users\s+DEFERRABLE INITIALLY DEFERRED/,
    );
    expect(sql).toContain("DROP TRIGGER IF EXISTS on_auth_user_created_policy ON auth.users");
    expect(sql).not.toMatch(/BEFORE INSERT/);
  });

  it("reads the user back at commit, where what Auth wrote after the INSERT is", () => {
    expect(sql).toMatch(
      /SELECT x\.invited_at, x\.raw_app_meta_data INTO u FROM auth\.users x WHERE x\.id = NEW\.id/,
    );
    // The rule itself: the same three ways in as before, read from that row.
    expect(sql).toContain("u.invited_at IS NULL");
    expect(sql).toContain(
      "coalesce(u.raw_app_meta_data ->> 'provisioned_by', '') NOT IN ('admin', 'scim')",
    );
    expect(sql).toContain("coalesce(u.raw_app_meta_data ->> 'provider', '') NOT LIKE 'sso:%'");
    expect(sql).not.toMatch(/NEW\.raw_app_meta_data|NEW\.invited_at/);
    expect(sql).toContain("RAISE EXCEPTION 'signups_disabled'");
  });

  it("checks nothing with public sign-up on, or no settings row", () => {
    expect(sql).toMatch(
      /IF coalesce\(\(SELECT s\.allow_public_signup FROM public\.iam_settings s LIMIT 1\), true\) THEN\s+RETURN NULL;/,
    );
  });
});

describe("the sign-in page asks, instead of reading Auth's wording", () => {
  const login = read("src/routes/login.tsx");
  const route = read("src/routes/api/auth/signup-open.ts");

  it("the endpoint answers { open } from iam_settings, and open when it cannot read", () => {
    expect(route).toContain('createFileRoute("/api/auth/signup-open")');
    expect(route).toContain('.select("allow_public_signup")');
    expect(route).toContain("Response.json({ open })");
    expect(route.match(/Response\.json\(\{ open: true \}\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("asks before a sign-up, and says invite-only without trying", () => {
    const submit = login.slice(login.indexOf('if (mode === "signup") {'));
    const ask = submit.indexOf("publicSignupOpen()");
    expect(ask).toBeGreaterThan(-1);
    expect(ask).toBeLessThan(submit.indexOf("supabase.auth.signUp("));
    expect(submit.slice(ask, submit.indexOf("supabase.auth.signUp("))).toMatch(
      /if \(!open\) \{\s+toast\.error\(INVITE_ONLY_MESSAGE\);\s+return;/,
    );
  });

  it("asks again when a sign-up fails: Auth's refusal at commit reads 'Unexpected failure'", () => {
    expect(login).toMatch(
      /mode === "signup" && !\(await publicSignupOpen\(\)\)\)[\s\S]{0,40}msg = INVITE_ONLY_MESSAGE/,
    );
  });
});

describe("Admin → IAM's Add user", () => {
  const iam = read("src/utils/iam.functions.ts");
  const create = iam.slice(iam.indexOf("export const iamCreateUser"));
  const body = create.slice(0, create.indexOf("export const ", 10));

  it("says why Auth refused, through addUserRefusal, for a password and for an invite", () => {
    expect(body).toContain('await refusal(error?.message, "Create failed")');
    expect(body).toContain('await refusal(error?.message, "Invite failed")');
    expect(body).toMatch(
      /whyNoUserCanBeAdded\(\)\.catch\(\(\) => null\);\s+return addUserRefusal\(message, why, fallback\);/,
    );
    expect(body, "every database error called a seat problem again").not.toContain("seatRefusal");
  });
});
