-- One account per person, however they arrive (2026-12-20).
--
-- THE FAULT. A person SCIM made, or an admin added, who then signed in through
-- the organisation's identity provider got a second, empty account with the
-- same email: Auth never links a single sign-on to an existing account. Their
-- groups, seat and work stayed on the first, and deactivating them in the
-- provider reached the first while they went on in the second. The root
-- admin's address could be signed in as, the same way, by anyone the provider
-- would vouch for; and so could any address at all, on a domain the provider
-- was never given. Measured with deploy/ci/sso-scim/run.sh.
--
-- HOW AUTH DECIDES (models.DetermineAccountLinking, GoTrue v2.197.0). A SAML
-- sign-in goes to the user holding an identity of the same SSO provider with
-- that subject; failing that, to the user holding an identity of the same SSO
-- provider with the same verified email (SAML emails count as verified);
-- failing that, a new user. So an account gets an identity of the provider,
-- under its own email, and the sign-in finds it: whether the provider sends the
-- email as its NameID (Identity Center, Okta and Entra by default) or an
-- opaque persistent one. The first sign-in replaces what the identity holds
-- with what the provider says.
--
-- WHO IS LINKED. Every account whose email is on one of a provider's domains,
-- when the provider is added (a trigger on auth.sso_domains, and the app calls
-- sso_link_accounts() after adding one, where that trigger cannot be made), and
-- when an account is made or its email changes. Never the root admin: its way
-- in is its password, so that a provider that fails, or is misconfigured, or
-- vouches for the wrong person, cannot lock the workspace or take it.
--
-- WHAT IS REFUSED, at commit (the sign-up policy): an account made by single
-- sign-on whose email already has an account (the root admin's, or one the
-- link above could not reach), and one whose email is not on a domain its
-- provider was given.

-- An account's identity under every provider that has its email's domain.
CREATE OR REPLACE FUNCTION public.sso_link_user(p_user uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  u record;
  p uuid;
  n integer := 0;
  added integer;
BEGIN
  SELECT x.id, lower(x.email) AS email, x.is_sso_user INTO u FROM auth.users x WHERE x.id = p_user;
  IF NOT FOUND OR coalesce(u.email, '') = '' OR u.is_sso_user OR p_user = public.license_root_id() THEN
    RETURN 0;
  END IF;
  FOR p IN
    SELECT DISTINCT d.sso_provider_id FROM auth.sso_domains d
    WHERE lower(d.domain) = split_part(u.email, '@', 2)
  LOOP
    INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    VALUES (
      u.email, u.id,
      jsonb_build_object('sub', u.email, 'email', u.email, 'email_verified', true, 'linked_by', 'agentswarms'),
      'sso:' || p::text, now(), now()
    )
    ON CONFLICT (provider_id, provider) DO NOTHING;
    GET DIAGNOSTICS added = ROW_COUNT;
    n := n + added;
  END LOOP;
  RETURN n;
END;
$$;

-- Every account on a provider's domains: after it is added or its domains change.
-- How many accounts sign in through it then (what the admin is told).
CREATE OR REPLACE FUNCTION public.sso_link_accounts(p_provider uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid;
  n integer := 0;
BEGIN
  FOR uid IN
    SELECT x.id FROM auth.users x
    WHERE NOT x.is_sso_user
      AND split_part(lower(x.email), '@', 2) IN (
        SELECT lower(d.domain) FROM auth.sso_domains d WHERE d.sso_provider_id = p_provider
      )
  LOOP
    n := n + public.sso_link_user(uid);
  END LOOP;
  -- Not only what this call linked: the trigger on its domains may have done it.
  RETURN (SELECT count(DISTINCT i.user_id)::integer FROM auth.identities i WHERE i.provider = 'sso:' || p_provider::text);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sso_link_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_link_accounts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sso_link_accounts(uuid) TO service_role;

-- A link that cannot be made (a database where Auth's tables are not ours to
-- write) must never stop an account being made: it is said, and skipped.
CREATE OR REPLACE FUNCTION public.sso_link_on_user_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM public.sso_link_user(NEW.id);
  EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
    RAISE WARNING 'single sign-on link skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_link_on_domain()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM public.sso_link_accounts(NEW.sso_provider_id);
  EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
    RAISE WARNING 'single sign-on link skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sso_link_on_user_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_link_on_domain() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_sso_link ON auth.users;
CREATE TRIGGER on_auth_user_sso_link
  AFTER INSERT OR UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sso_link_on_user_change();

-- Auth's own table: where the database does not let us add a trigger to it,
-- the app links after adding a provider instead (iamCreateSsoProvider).
DO $$
BEGIN
  IF to_regclass('auth.sso_domains') IS NULL THEN
    RAISE NOTICE 'No auth.sso_domains: Auth has not set up single sign-on here; the app links instead.';
    RETURN;
  END IF;
  DROP TRIGGER IF EXISTS on_auth_sso_domain_link ON auth.sso_domains;
  CREATE TRIGGER on_auth_sso_domain_link
    AFTER INSERT OR UPDATE OF domain ON auth.sso_domains
    FOR EACH ROW EXECUTE FUNCTION public.sso_link_on_domain();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'auth.sso_domains takes no trigger here: the app links after adding a provider.';
END;
$$;

-- Accounts already on a provider's domains, on an install that has providers.
DO $$
DECLARE
  p uuid;
BEGIN
  IF to_regclass('auth.sso_providers') IS NULL THEN
    RETURN;
  END IF;
  FOR p IN SELECT id FROM auth.sso_providers LOOP
    PERFORM public.sso_link_accounts(p);
  END LOOP;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Existing accounts are linked when a provider is next saved.';
END;
$$;

-- The sign-up policy, with what single sign-on may not do. As before it runs
-- when the transaction commits (20270103000000), against the row as it stands.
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

-- A name from the provider. The profile is made from full_name, or the email
-- (handle_new_user); a provider that sends given and family names, or a
-- display name, gives a person their name instead of their address.
CREATE OR REPLACE FUNCTION public.profile_name_from_sso()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  m jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
  given text := nullif(btrim(coalesce(m ->> 'given_name', m ->> 'first_name', '')), '');
  family text := nullif(btrim(coalesce(m ->> 'family_name', m ->> 'last_name', '')), '');
  full_name text := coalesce(
    nullif(btrim(coalesce(m ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(m ->> 'name', '')), ''),
    nullif(btrim(concat_ws(' ', given, family)), '')
  );
BEGIN
  IF NOT NEW.is_sso_user OR full_name IS NULL THEN
    RETURN NULL;
  END IF;
  UPDATE public.profiles p
  SET display_name = CASE WHEN p.display_name IS NULL OR p.display_name = NEW.email THEN full_name ELSE p.display_name END,
      first_name = coalesce(p.first_name, given),
      last_name = coalesce(p.last_name, family)
  WHERE p.user_id = NEW.id;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.profile_name_from_sso() FROM PUBLIC, anon, authenticated;

-- After on_auth_user_created, which makes the profile (triggers fire by name).
DROP TRIGGER IF EXISTS on_auth_user_created_sso_name ON auth.users;
CREATE TRIGGER on_auth_user_created_sso_name
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.profile_name_from_sso();
