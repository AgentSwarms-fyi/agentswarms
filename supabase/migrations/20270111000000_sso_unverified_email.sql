-- Single sign-on: an address the provider itself says is not verified opens
-- nothing (2026-12-21).
--
-- FOUND WITH A REAL AUTH0 TENANT. Auth0 lets people sign themselves up by
-- default, sends their address at once, and says beside it whether they ever
-- proved it (http://schemas.auth0.com/email_verified). Auth marks every address
-- a SAML provider sends as verified, and nothing here read what the provider
-- said. So a stranger who signed up at the company's Auth0 as a colleague was
-- signed in to that colleague's account.
--
-- The app now asks every provider for the fact (idp_email_verified in
-- src/lib/ssoAttributeMapping.json); Auth keeps what it does not know itself in
-- the identity's custom_claims, and this refuses a sign-in that carries "false".
-- A provider that says nothing is trusted as before: it is the company's own
-- directory. The person is told what to do (src/lib/signInRefusal.ts).
--
-- And one account per person, the other way round. 20270109000000 refuses an
-- account single sign-on would make beside an existing one; nothing refused a
-- password account beside one single sign-on had made, because Auth's own rule
-- against two accounts with one address leaves those out. An admin adding that
-- person, or a stranger signing up with their address, made a second account.

-- ── An address the provider says is not verified ──────────────────────────────
CREATE OR REPLACE FUNCTION public.sso_refuse_unverified_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF lower(btrim(coalesce(NEW.identity_data -> 'custom_claims' ->> 'idp_email_verified', '')))
     IN ('false', '0', 'no')
  THEN
    RAISE EXCEPTION 'sso_email_unverified'
      USING DETAIL = 'The identity provider says this email address is not verified.';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sso_refuse_unverified_email() FROM PUBLIC, anon, authenticated;

-- At commit, like the sign-up policy: Auth passes the reason on from there, and
-- the whole sign-in is undone with it, the link to the account included. On
-- every sign-in, since Auth writes the identity again each time.
DO $$
BEGIN
  DROP TRIGGER IF EXISTS on_auth_identity_unverified ON auth.identities;
  CREATE CONSTRAINT TRIGGER on_auth_identity_unverified
    AFTER INSERT OR UPDATE OF identity_data ON auth.identities
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.provider LIKE 'sso:%')
    EXECUTE FUNCTION public.sso_refuse_unverified_email();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'auth.identities takes no trigger here: single sign-on cannot refuse an address its provider says is not verified. Turn off sign-ups at the provider, or have it require a verified address.';
END;
$$;

-- Providers added before this ask for it too, and for a whole name under the
-- claim AD FS, authentik and Auth0 use. The app sends both for new ones.
DO $$
BEGIN
  IF to_regclass('auth.saml_providers') IS NULL THEN
    RETURN;
  END IF;
  UPDATE auth.saml_providers p
  SET attribute_mapping = jsonb_set(
    coalesce(p.attribute_mapping, '{}'::jsonb) || jsonb_build_object('keys', coalesce(p.attribute_mapping -> 'keys', '{}'::jsonb)),
    '{keys,idp_email_verified}',
    '{"names": ["http://schemas.auth0.com/email_verified", "email_verified", "emailVerified"]}'::jsonb
  )
  WHERE p.attribute_mapping -> 'keys' -> 'idp_email_verified' IS NULL;

  UPDATE auth.saml_providers p
  SET attribute_mapping = jsonb_set(
    p.attribute_mapping,
    '{keys,full_name,names}',
    (p.attribute_mapping #> '{keys,full_name,names}') || '["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"]'::jsonb
  )
  WHERE jsonb_typeof(p.attribute_mapping #> '{keys,full_name,names}') = 'array'
    AND NOT (p.attribute_mapping #> '{keys,full_name,names}') ? 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'Existing identity providers were not updated: save each once in Admin → IAM → SSO.';
END;
$$;

-- ── One account per person, whichever came first ──────────────────────────────
-- iam_enforce_signup_policy as 20270109000000 left it, with one refusal more.
CREATE OR REPLACE FUNCTION public.iam_enforce_signup_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  u record;
  v_provider uuid;
  v_domain text;
  v_on_domain boolean;
BEGIN
  SELECT x.email, x.invited_at, x.raw_app_meta_data INTO u FROM auth.users x WHERE x.id = NEW.id;
  IF NOT FOUND THEN
    -- Created and removed again in the same transaction.
    RETURN NULL;
  END IF;

  -- Made by single sign-on: allowed with public sign-up off, as before, but
  -- not as an address that already has an account, nor off its domains.
  IF coalesce(u.raw_app_meta_data ->> 'provider', '') LIKE 'sso:%' THEN
    IF EXISTS (
      SELECT 1 FROM auth.users x WHERE lower(x.email) = lower(u.email) AND x.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'sso_account_exists'
        USING DETAIL = 'An account with this email already exists and does not sign in through this provider.';
    END IF;
    v_domain := split_part(lower(coalesce(u.email, '')), '@', 2);
    BEGIN
      v_provider := substring(u.raw_app_meta_data ->> 'provider' FROM 5)::uuid;
      SELECT EXISTS (
        SELECT 1 FROM auth.sso_domains d
        WHERE d.sso_provider_id = v_provider AND lower(d.domain) = v_domain
      ) INTO v_on_domain;
    EXCEPTION
      WHEN invalid_text_representation THEN v_on_domain := false;
      -- Auth's table not readable here: the provider's domains cannot be
      -- checked, and the account is let in as it always was.
      WHEN insufficient_privilege OR undefined_table THEN v_on_domain := true;
    END;
    IF NOT v_on_domain THEN
      RAISE EXCEPTION 'sso_domain_not_allowed'
        USING DETAIL = 'This identity provider was not given the domain of this email address.';
    END IF;
    RETURN NULL;
  END IF;

  -- Beside an account single sign-on made for this address: that one is the
  -- person's. Auth's unique address leaves single sign-on's accounts out.
  IF coalesce(u.email, '') <> '' AND EXISTS (
    SELECT 1 FROM auth.users x
    WHERE x.is_sso_user AND lower(x.email) = lower(u.email) AND x.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'sso_account_already'
      USING DETAIL = 'This address already has an account, which signs in with single sign-on.';
  END IF;

  IF coalesce((SELECT s.allow_public_signup FROM public.iam_settings s LIMIT 1), true) THEN
    RETURN NULL;
  END IF;
  IF u.invited_at IS NULL
     AND coalesce(u.raw_app_meta_data ->> 'provisioned_by', '') NOT IN ('admin', 'scim')
  THEN
    RAISE EXCEPTION 'signups_disabled';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.iam_enforce_signup_policy() FROM PUBLIC, anon, authenticated;
