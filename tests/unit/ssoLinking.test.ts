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
import { auth0Steps } from "@/lib/auth0Saml";
import { OKTA_ATTRIBUTES, READ_ATTRIBUTE_NAMES, oktaSteps } from "@/lib/oktaSaml";
import { signInRefusalText } from "@/lib/signInRefusal";
import mapping from "@/lib/ssoAttributeMapping.json";
import { trustedClientIp } from "@/utils/requestMeta.server";

const read = (p: string) => readFileSync(p, "utf8");
const linking = read("supabase/migrations/20270109000000_sso_one_account.sql");
const enforce = read("supabase/migrations/20270109010000_require_sso_and_end_sessions.sql");
const lookup = read("supabase/migrations/20270109020000_scim_user_lookup.sql");
const proven = read("supabase/migrations/20270110000000_sso_proven_addresses.sql");
const unverified = read("supabase/migrations/20270111000000_sso_unverified_email.sql");
const body = (sql: string, fn: string) => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  expect(at, fn).toBeGreaterThan(-1);
  return sql.slice(at, sql.indexOf("\n$$;", at));
};

describe("an address the provider says is not verified (found with Auth0, 2026-12-21)", () => {
  it("is asked of every provider, under the name Auth0 sends", () => {
    expect(mapping.keys.idp_email_verified.names[0]).toBe(
      "http://schemas.auth0.com/email_verified",
    );
    // Existing providers are asked for the same names, by the migration.
    const names = JSON.stringify({ names: mapping.keys.idp_email_verified.names })
      .replace(/":/g, '": ')
      .replace(/,/g, ", ");
    expect(unverified).toContain(names);
    expect(mapping.keys.full_name.names).toContain(
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
    );
  });

  it("refuses the sign-in at commit, on every sign-in, where Auth keeps the claim", () => {
    const refuse = body(unverified, "sso_refuse_unverified_email");
    // Auth puts attributes it has no field of its own for in custom_claims.
    expect(refuse).toContain("NEW.identity_data -> 'custom_claims' ->> 'idp_email_verified'");
    expect(refuse).toContain("IN ('false', '0', 'no')");
    expect(refuse).toContain("RAISE EXCEPTION 'sso_email_unverified'");
    expect(unverified).toMatch(
      /AFTER INSERT OR UPDATE OF identity_data ON auth\.identities\s+DEFERRABLE INITIALLY DEFERRED/,
    );
    expect(unverified).toContain("WHEN (NEW.provider LIKE 'sso:%')");
  });

  it("tells the person what to do about it", () => {
    expect(signInRefusalText("sso_email_unverified")).toMatch(/not verified.*verification email/);
  });

  it("is in Auth0's steps, with the one address Auth0 asks for", () => {
    const steps = auth0Steps("https://app.example.com/auth/v1/sso/saml/acs").join("\n");
    expect(steps).toContain(
      "Application Callback URL: https://app.example.com/auth/v1/sso/saml/acs",
    );
    expect(steps).toContain("Disable Sign Ups");
    expect(steps).toContain("Identity Provider Metadata");
  });
});

describe("one account per person", () => {
  it("refuses a password account beside one single sign-on made", () => {
    const policy = body(unverified, "iam_enforce_signup_policy");
    expect(policy).toMatch(/x\.is_sso_user AND lower\(x\.email\) = lower\(u\.email\)/);
    expect(policy).toContain("RAISE EXCEPTION 'sso_account_already'");
    // With public sign-up open too, and only after single sign-on's own rules.
    expect(policy.indexOf("sso_account_already")).toBeLessThan(
      policy.indexOf("allow_public_signup"),
    );
    expect(policy.indexOf("sso_account_already")).toBeGreaterThan(
      policy.indexOf("sso_domain_not_allowed"),
    );
    // Everything the version before it refused.
    for (const why of ["sso_account_exists", "sso_domain_not_allowed", "signups_disabled"])
      expect(policy).toContain(`RAISE EXCEPTION '${why}'`);
  });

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

describe("an address somebody else signed up with", () => {
  it("links an account only when its address was proven, or it was never confirmed", () => {
    const link = body(proven, "sso_link_user");
    expect(link).toMatch(/p_user = public\.license_root_id\(\)/);
    const refusal = link.indexOf("IF u.email_confirmed_at IS NOT NULL\n     AND NOT EXISTS");
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(link.indexOf("INSERT INTO auth.identities"));
    // The proof is of the address the account has now, not of one it had.
    expect(link).toMatch(/f\.user_id = u\.id AND f\.email = u\.email/);
  });

  it("takes a confirmation for proof only when a mail was sent and its link opened", () => {
    const how = body(proven, "sso_proof_of");
    expect(how).toContain(
      "coalesce(u.confirmation_sent_at, u.invited_at, u.email_change_sent_at) IS NOT NULL",
    );
    // An invitation by itself is no proof: its link has to be opened.
    expect(how).not.toMatch(/invited_at IS NOT NULL\s+OR/);
    expect(how).toContain("i.identity_data ->> 'email_verified' = 'true'");
    expect(how).toContain("IN ('admin', 'scim') THEN 'admin'");
    // An identity this database made says nothing about whose address it is.
    expect(how).toContain("i.identity_data ->> 'linked_by' IS NULL");
  });

  it("drops the proof when the email changes, unless its mail confirmed the change", () => {
    const change = body(proven, "sso_link_on_user_change");
    expect(change).toMatch(/DELETE FROM public\.sso_email_proofs f/);
    expect(change).toMatch(/lower\(OLD\.email_change\) = lower\(NEW\.email\)/);
    // SCIM changing it says so itself.
    expect(read("src/utils/scim.server.ts")).toContain(
      'supabaseAdmin.rpc("sso_vouch_accounts", { p_users: [u.id] })',
    );
  });

  it("never stops a sign-up or sign-in, and reads the account as Auth left it", () => {
    expect(body(proven, "sso_link_on_user_change")).toContain("EXCEPTION WHEN OTHERS THEN");
    expect(proven).toMatch(
      /CREATE CONSTRAINT TRIGGER on_auth_user_sso_link\s+AFTER INSERT OR UPDATE OF email, email_confirmed_at ON auth\.users\s+DEFERRABLE INITIALLY DEFERRED/,
    );
  });

  it("keeps the proofs, the list and the link to the service role", () => {
    expect(proven).toContain("ALTER TABLE public.sso_email_proofs ENABLE ROW LEVEL SECURITY");
    expect(proven).toContain(
      "REVOKE ALL ON public.sso_email_proofs FROM PUBLIC, anon, authenticated",
    );
    for (const fn of [...proven.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map(
      (m) => m[1],
    ))
      expect(proven, fn).toMatch(
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`,
        ),
      );
    // An admin's word, and only a superadmin's.
    const fns = read("src/utils/iam.functions.ts");
    const at = fns.indexOf("export const iamLinkSsoAccounts");
    const link = fns.slice(at, fns.indexOf("export const", at + 10));
    expect(link.indexOf("requireSuperadmin")).toBeLessThan(link.indexOf("sso_vouch_accounts"));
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

describe("Okta", () => {
  it("is told to send its two names under names the provider's mapping reads", () => {
    for (const a of OKTA_ATTRIBUTES) expect(READ_ATTRIBUTE_NAMES.has(a.name), a.name).toBe(true);
    expect(mapping.keys.given_name.names).toContain(OKTA_ATTRIBUTES[0].name);
    expect(mapping.keys.family_name.names).toContain(OKTA_ATTRIBUTES[1].name);
  });

  it("is given this install's two addresses, and the format that sends the email", () => {
    // Without the format, Okta sends the address unlabelled and Auth refuses
    // every sign-in; the two addresses alone were all we used to give.
    const steps = oktaSteps("https://a.test/auth/v1/sso/saml/acs", "https://a.test/aud").join(" ");
    expect(steps).toContain("Single sign-on URL https://a.test/auth/v1/sso/saml/acs");
    expect(steps).toContain("Audience URI (SP Entity ID) https://a.test/aud");
    expect(steps).toContain("Name ID format: EmailAddress. Application username: Email.");
  });

  it("has steps of its own in Admin → IAM → SSO, and takes a metadata address", () => {
    const tab = read("src/routes/_authenticated/admin.iam.tsx");
    expect(tab).toContain('["okta", "Okta"]');
    expect(tab).toContain("oktaSteps(acsUrl, entityId)");
    expect(tab).toContain('const byUrl = kind !== "aws" && metaMode === "url";');
  });

  it("has a guide that says what Okta leaves off, and what it cannot do", () => {
    for (const p of ["docs/IAM.md", "src/routes/docs.iam_.okta.tsx"]) {
      const text = read(p).replace(/\s+/g, " ");
      expect(text, p).toMatch(/Update User Attributes/);
      expect(text, p).toMatch(/Push now/);
      expect(text, p).toMatch(/EmailAddress/);
    }
  });
});

describe("a refused sign-in", () => {
  it("is said in words, not as the database's code", async () => {
    expect(signInRefusalText("sso_account_exists")).toMatch(/already exists here.*administrator/);
    expect(signInRefusalText("sso_domain_not_allowed")).toMatch(/not set up for your email/);
    expect(signInRefusalText("No+free+seat")).toBe("No free seat");
    // What a real Okta org's default settings lead to: Auth's own words told
    // the person nothing they or their administrator could act on.
    expect(
      signInRefusalText(
        "SAML+Assertion+does+not+contain+an+email+address",
        "saml_assertion_no_email",
      ),
    ).toMatch(/did not send your email address.*Name ID format must be EmailAddress/);
    expect(signInRefusalText("No+free+seat", "constructor")).toBe("No free seat");
    expect(read("src/routes/login.tsx")).toContain(
      'setSignedOutNotice(signInRefusalText(refused, params.get("error_code")))',
    );
    // Auth sends a refused single sign-on to the site's own address.
    expect(read("src/routes/index.tsx")).toContain(
      "window.location.replace(`/login${search}${hash}`)",
    );
  });
});
