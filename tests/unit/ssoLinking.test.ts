// Organisation sign-in and SCIM (2026-12-20). deploy/ci/sso-scim/run.sh drives
// all of it on a real GoTrue, PostgreSQL and Keycloak; these hold the rules in
// place where they are written, and the parts that run without a database.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  IDENTITY_CENTER_ATTRIBUTES,
  MAPPED_ATTRIBUTE_NAMES,
  identityCenterSteps,
} from "@/lib/identityCenterSaml";
import { trustedClientIp } from "@/utils/requestMeta.server";

const read = (p: string) => readFileSync(p, "utf8");
const linking = read("supabase/migrations/20270109000000_sso_one_account.sql");
const enforce = read("supabase/migrations/20270109010000_require_sso_and_end_sessions.sql");
const lookup = read("supabase/migrations/20270109020000_scim_user_lookup.sql");
const body = (sql: string, fn: string) => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  expect(at, fn).toBeGreaterThan(-1);
  return sql.slice(at, sql.indexOf("\n$$;", at));
};

describe("one account per person", () => {
  it("gives an account its provider's identity under its own email, never the root admin", () => {
    const link = body(linking, "sso_link_user");
    expect(link).toMatch(/p_user = public\.license_root_id\(\)/);
    expect(link).toMatch(/u\.is_sso_user/);
    // GoTrue links on an identity of the same "sso:<id>" provider with the same email.
    expect(link).toContain("'sso:' || p::text");
    expect(link).toMatch(/'email', u\.email/);
    expect(link).toContain("ON CONFLICT (provider_id, provider) DO NOTHING");
  });

  it("links when an account is made or renamed, and when a provider gains a domain", () => {
    expect(linking).toMatch(
      /CREATE TRIGGER on_auth_user_sso_link\s+AFTER INSERT OR UPDATE OF email ON auth\.users/,
    );
    expect(linking).toMatch(
      /CREATE TRIGGER on_auth_sso_domain_link\s+AFTER INSERT OR UPDATE OF domain ON auth\.sso_domains/,
    );
    // The app links after a save too, where that trigger could not be made.
    const fns = read("src/utils/iam.functions.ts");
    expect(fns).toContain('supabaseAdmin.rpc("sso_link_accounts", { p_provider: providerId })');
    expect(fns.match(/await linkSsoAccounts\(/g)).toHaveLength(2);
  });

  it("never stops an account being made because a link could not be", () => {
    for (const fn of ["sso_link_on_user_change", "sso_link_on_domain"])
      expect(body(linking, fn)).toMatch(/EXCEPTION WHEN insufficient_privilege/);
  });

  it("refuses an SSO account for an email that has one, or off the provider's domains", () => {
    const policy = body(linking, "iam_enforce_signup_policy");
    expect(policy).toContain("RAISE EXCEPTION 'sso_account_exists'");
    expect(policy).toContain("RAISE EXCEPTION 'sso_domain_not_allowed'");
    // Before the public sign-up check: these hold with sign-up open too.
    expect(policy.indexOf("sso_account_exists")).toBeLessThan(
      policy.indexOf("allow_public_signup"),
    );
  });

  it("gives a person their name from what the provider sends", () => {
    const names = body(linking, "profile_name_from_sso");
    for (const key of ["full_name", "name", "given_name", "family_name"])
      expect(names).toContain(`'${key}'`);
    // After the trigger that makes the profile: triggers fire by name.
    expect("on_auth_user_created_sso_name" > "on_auth_user_created").toBe(true);
  });
});

describe("Require SSO and deactivation", () => {
  it("refuses a token whose session did not begin with SAML, except the root admin's", () => {
    const refusal = body(enforce, "sso_required_refusal");
    expect(refusal).toMatch(/p_user = public\.license_root_id\(\)/);
    expect(refusal).toMatch(/s\.sso_enabled AND s\.sso_enforced/);
    expect(refusal).toContain(`'[{"method": "sso/saml"}]'::jsonb`);
    const hook = body(enforce, "license_access_token_hook");
    expect(hook).toContain("public.sso_required_refusal(uid, event -> 'claims')");
    expect(hook).toContain("public.license_admit(uid)");
    expect(enforce).toContain(
      "GRANT EXECUTE ON FUNCTION public.sso_required_refusal(uuid, jsonb) TO supabase_auth_admin",
    );
  });

  it("ends a person's sessions when they are deactivated, however it happens", () => {
    const end = body(enforce, "end_sessions_on_ban");
    expect(end).toContain("DELETE FROM auth.sessions s WHERE s.user_id = NEW.id");
    expect(end).toMatch(/OLD\.banned_until IS NULL OR OLD\.banned_until <= now\(\)/);
    expect(enforce).toMatch(/AFTER UPDATE OF banned_until ON auth\.users/);
  });
});

describe("SCIM lookups", () => {
  it("are one query a page at a time, not a listing that stops at 10,000", () => {
    expect(lookup).toMatch(/count\(\*\) OVER \(\)/);
    expect(lookup).toContain(
      "GRANT EXECUTE ON FUNCTION public.scim_users_page(text, text, integer, integer) TO service_role",
    );
    const scim = read("src/utils/scim.server.ts");
    expect(scim).not.toContain("listAllAuthUsers");
    // The listing is only what a database before the migration answers with.
    expect(scim.match(/auth\.admin\.listUsers/g)).toHaveLength(1);
    expect(scim).toMatch(/error\.code === "PGRST202"[\s\S]{0,120}return usersPageBefore\(/);
  });
});

describe("the provider's allowance and strangers'", () => {
  const taken: string[] = [];
  beforeEach(() => {
    taken.length = 0;
    vi.resetModules();
    vi.doMock("@/utils/rateLimit.server", async (real) => ({
      ...(await real<Record<string, unknown>>()),
      rateLimitedGlobal: async (bucket: string) => {
        taken.push(bucket);
        return false;
      },
    }));
    vi.doMock("@/integrations/supabase/client.server", () => {
      const query = {
        select: () => query,
        update: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data: null, error: null })),
      };
      return { supabaseAdmin: { from: () => query } };
    });
  });
  const ask = async (authorization: string) => {
    const { authenticateScim } = await import("@/utils/scim.server");
    return authenticateScim(
      new Request("https://app.example.com/api/scim/v2/Users", {
        headers: { authorization, "x-forwarded-for": "203.0.113.9" },
      }),
    );
  };

  it("counts a call without a working token against its own address only", async () => {
    expect((await ask("Bearer nonsense")).ok).toBe(false);
    expect((await ask(`Bearer scim_${"x".repeat(32)}`)).ok).toBe(false);
    expect(taken).toEqual(["scim:refused:203.0.113.9", "scim:refused:203.0.113.9"]);
  });
});

describe("the caller's address, for a limit", () => {
  const at = (xff?: string, hops?: string) => {
    const was = process.env.TRUSTED_PROXY_HOPS;
    if (hops === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = hops;
    const r = trustedClientIp(
      new Request("https://x.test/", { headers: xff ? { "x-forwarded-for": xff } : {} }),
    );
    if (was === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = was;
    return r;
  };
  it("is what our own proxies saw, not what the caller wrote", () => {
    expect(at("1.1.1.1, 9.9.9.9")).toBe("9.9.9.9");
    expect(at("1.1.1.1, 9.9.9.9, 10.0.0.2", "2")).toBe("9.9.9.9");
    expect(at("9.9.9.9", "5")).toBe("9.9.9.9");
    expect(at(undefined)).toBe("");
  });
});

describe("AWS IAM Identity Center", () => {
  it("is told to send every attribute under a name the provider's mapping reads", () => {
    for (const a of IDENTITY_CENTER_ATTRIBUTES.filter((x) => x.attribute !== "Subject"))
      expect(MAPPED_ATTRIBUTE_NAMES.has(a.attribute), a.attribute).toBe(true);
    // The NameID is the email: what the account is found by.
    expect(IDENTITY_CENTER_ATTRIBUTES[0]).toEqual({
      attribute: "Subject",
      value: "${user:email}",
      format: "emailAddress",
    });
  });

  it("is given this install's two addresses, in its console's words", () => {
    const steps = identityCenterSteps("https://a.test/auth/v1/sso/saml/acs", "https://a.test/aud");
    expect(steps.join(" ")).toContain("Application ACS URL https://a.test/auth/v1/sso/saml/acs");
    expect(steps.join(" ")).toContain("Application SAML audience https://a.test/aud");
    expect(steps.join(" ")).toMatch(/organization instance/);
  });

  it("is shown in Admin → IAM → SSO beside any other SAML provider", () => {
    const tab = read("src/routes/_authenticated/admin.iam.tsx");
    expect(tab).toContain('["aws", "AWS IAM Identity Center"]');
    expect(tab).toContain("identityCenterSteps(acsUrl, entityId)");
    expect(tab).toContain("Identity Center sends no SCIM to applications");
    for (const root of ["ecs", "vm", "eks", "tiny"])
      expect(read(`deploy/aws/terraform/${root}/outputs.tf`), root).toContain(
        'output "single_sign_on"',
      );
  });
});

describe("a refused sign-in", () => {
  it("is said in words, not as the database's code", async () => {
    const { signInRefusalText } = await import("@/lib/signInRefusal");
    expect(signInRefusalText("sso_account_exists")).toMatch(/already exists here.*administrator/);
    expect(signInRefusalText("sso_domain_not_allowed")).toMatch(/not set up for your email/);
    expect(signInRefusalText("No+free+seat")).toBe("No free seat");
    expect(read("src/routes/login.tsx")).toContain(
      "setSignedOutNotice(signInRefusalText(refused))",
    );
    // Auth sends a refused single sign-on to the site's own address.
    expect(read("src/routes/index.tsx")).toContain(
      "window.location.replace(`/login${search}${hash}`)",
    );
  });
});
