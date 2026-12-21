-- Single sign-on opens an existing account only when the account's address was
-- proven (2026-12-21).
--
-- THE FAULT. 20270109000000 linked every account on a provider's domains to the
-- provider, under the account's email. An email is only a claim where accounts
-- confirm themselves, as on an install that sends no mail: anyone could sign up
-- as a colleague's address with a password of their own, and the colleague's
-- first single sign-on then opened that account, which the stranger's password
-- still opened too. (An account that was never confirmed is safe: at the first
-- single sign-on Auth removes its password and its other identities, in
-- createAccountFromExternalIdentity, GoTrue v2.197.0. One that confirmed itself
-- is not.) So did an invited account that a stranger confirmed by signing up
-- with its address. Measured with deploy/ci/sso-scim/run.sh, step 11.
--
-- THE RULE. An account is linked when somebody other than its holder stands
-- behind the address it has now:
--   * its mail: the link Auth sent there was opened (sign-up, an invitation, or
--     a change of email). Auth marks only that on the account's own email
--     identity, never a confirmation it gave by itself;
--   * an admin or the provider's SCIM, who made the account;
--   * a social provider that verified the address, or the organisation's own
--     provider, at a single sign-on that already went to this account;
--   * an admin who says so afterwards, for an account that signed itself up
--     (Admin → IAM → SSO → Review), with sso_vouch_accounts();
-- or when it was never confirmed, for the reason above. Any other account is
-- left alone: its holder signs in as before, and a single sign-on with its
-- address is refused (sso_account_exists) until an admin has looked.
--
-- None of it runs a check on an ordinary sign-up or sign-in that could refuse
-- it: a proof or a link that cannot be written is a warning, never an error.

-- Who stands behind an account's address. One row an account, for one address:
-- a changed address needs a proof of its own.
CREATE TABLE IF NOT EXISTS public.sso_email_proofs (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  source text NOT NULL CHECK (source IN ('mail', 'admin', 'provider')),
  proven_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.sso_email_proofs IS
  'Which accounts'' email addresses were proven, and how: only those are opened by a single sign-on with the same address. Written by the database.';
ALTER TABLE public.sso_email_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sso_email_proofs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sso_email_proofs TO service_role;

-- How the address an account has now was proven, from what Auth recorded; NULL
-- when nothing but the account's holder says so.
CREATE OR REPLACE FUNCTION public.sso_proof_of(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN coalesce(u.raw_app_meta_data ->> 'provisioned_by', '') IN ('admin', 'scim') THEN 'admin'
    -- Auth sets email_verified on this identity when a link it mailed is
    -- opened. It also does when it takes an anonymous account's first email
    -- unasked, so a mail has to have been sent as well. An invitation is no proof before
    -- its link is opened: where Auth confirms by itself, signing up with the
    -- invited address confirms that account too.
    WHEN coalesce(u.confirmation_sent_at, u.invited_at, u.email_change_sent_at) IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM auth.identities i
        WHERE i.user_id = u.id AND i.provider = 'email'
          AND lower(i.identity_data ->> 'email') = lower(u.email)
          AND i.identity_data ->> 'email_verified' = 'true'
      ) THEN 'mail'
    WHEN EXISTS (
        SELECT 1 FROM auth.identities i
        WHERE i.user_id = u.id AND i.provider NOT IN ('email', 'phone')
          AND i.identity_data ->> 'linked_by' IS NULL
          AND lower(i.identity_data ->> 'email') = lower(u.email)
          AND i.identity_data ->> 'email_verified' = 'true'
      ) THEN 'provider'
  END
  FROM auth.users u
  WHERE u.id = p_user AND u.email_confirmed_at IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.sso_record_proof(p_user uuid, p_source text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.sso_email_proofs (user_id, email, source)
  SELECT u.id, lower(u.email), p_source FROM auth.users u
  WHERE u.id = p_user AND coalesce(u.email, '') <> '' AND p_source IS NOT NULL
  ON CONFLICT (user_id) DO UPDATE
    SET email = EXCLUDED.email, source = EXCLUDED.source, proven_at = now();
$$;

-- An account's identity under every provider that has its email's domain, or,
-- when nobody stands behind the address, none. Only the ones made here are
-- taken back: a first sign-in replaces what an identity holds with what the
-- provider said, and it is the person's own from then on.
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
  SELECT x.id, lower(x.email) AS email, x.is_sso_user, x.email_confirmed_at INTO u
  FROM auth.users x WHERE x.id = p_user;
  IF NOT FOUND OR coalesce(u.email, '') = '' OR u.is_sso_user OR p_user = public.license_root_id() THEN
    RETURN 0;
  END IF;

  DELETE FROM auth.identities i
  WHERE i.user_id = u.id AND i.provider LIKE 'sso:%'
    AND i.identity_data ->> 'linked_by' = 'agentswarms'
    AND (
      i.provider_id <> u.email
      OR NOT (
        u.email_confirmed_at IS NULL
        OR EXISTS (SELECT 1 FROM public.sso_email_proofs f WHERE f.user_id = u.id AND f.email = u.email)
      )
    );

  IF u.email_confirmed_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.sso_email_proofs f WHERE f.user_id = u.id AND f.email = u.email)
  THEN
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

-- An account was made, confirmed or given another email. At commit, so that it
-- is read as Auth left it: Auth inserts an account and confirms it, and marks
-- its identity, in separate statements.
CREATE OR REPLACE FUNCTION public.sso_link_on_user_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  how text;
BEGIN
  IF NEW.is_sso_user OR coalesce(NEW.email, '') = '' THEN
    RETURN NULL;
  END IF;
  BEGIN
    IF TG_OP = 'UPDATE' AND NEW.email IS DISTINCT FROM OLD.email THEN
      -- Who made the account said nothing of this address. Its mail did, when
      -- Auth was waiting for exactly this change to be confirmed (its links
      -- live a day at most); SCIM and admins say so themselves.
      DELETE FROM public.sso_email_proofs f
      WHERE f.user_id = NEW.id AND f.email <> lower(NEW.email);
      IF lower(OLD.email_change) = lower(NEW.email)
         AND OLD.email_change_sent_at > now() - interval '1 day' THEN
        PERFORM public.sso_record_proof(NEW.id, 'mail');
      END IF;
    ELSIF TG_OP = 'INSERT' OR (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL) THEN
      how := public.sso_proof_of(NEW.id);
      IF how IS NOT NULL THEN
        PERFORM public.sso_record_proof(NEW.id, how);
      END IF;
    ELSE
      RETURN NULL;
    END IF;
    PERFORM public.sso_link_user(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    -- Nothing here may stop somebody signing up or in: not linked is the safe side.
    RAISE WARNING 'single sign-on link skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_sso_link ON auth.users;
CREATE CONSTRAINT TRIGGER on_auth_user_sso_link
  AFTER INSERT OR UPDATE OF email, email_confirmed_at ON auth.users
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.sso_link_on_user_change();

-- An admin, or the provider's SCIM, says these accounts are who their addresses
-- say they are. How many sign in through a provider now.
CREATE OR REPLACE FUNCTION public.sso_vouch_accounts(p_users uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid;
BEGIN
  FOR uid IN
    SELECT x.id FROM auth.users x WHERE x.id = ANY (p_users) AND NOT x.is_sso_user AND x.deleted_at IS NULL
  LOOP
    PERFORM public.sso_record_proof(uid, 'admin');
    PERFORM public.sso_link_user(uid);
  END LOOP;
  RETURN (
    SELECT count(DISTINCT i.user_id)::integer FROM auth.identities i
    WHERE i.user_id = ANY (p_users) AND i.provider LIKE 'sso:%'
  );
END;
$$;

-- The accounts on a provider's domains that a single sign-on does not open,
-- for an admin to look at. The root admin is never one: it keeps its password.
CREATE OR REPLACE FUNCTION public.sso_unlinked_accounts(p_provider uuid, p_limit integer DEFAULT 200)
RETURNS TABLE (id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz, total bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.email::text, u.created_at, u.last_sign_in_at, count(*) OVER ()
  FROM auth.users u
  WHERE NOT u.is_sso_user AND u.deleted_at IS NULL
    AND u.id IS DISTINCT FROM public.license_root_id()
    AND split_part(lower(u.email), '@', 2) IN (
      SELECT lower(d.domain) FROM auth.sso_domains d WHERE d.sso_provider_id = p_provider
    )
    AND NOT EXISTS (
      SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'sso:' || p_provider::text
    )
  ORDER BY u.created_at, u.id
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

REVOKE EXECUTE ON FUNCTION public.sso_proof_of(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_record_proof(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_link_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_link_on_user_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_vouch_accounts(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sso_unlinked_accounts(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sso_vouch_accounts(uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.sso_unlinked_accounts(uuid, integer) TO service_role;

-- The accounts already here, then the links 20270109000000 made without asking.
INSERT INTO public.sso_email_proofs (user_id, email, source)
SELECT u.id, lower(u.email), public.sso_proof_of(u.id)
FROM auth.users u
WHERE NOT u.is_sso_user AND coalesce(u.email, '') <> '' AND public.sso_proof_of(u.id) IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

DO $$
DECLARE
  uid uuid;
BEGIN
  FOR uid IN
    SELECT DISTINCT i.user_id FROM auth.identities i
    WHERE i.provider LIKE 'sso:%' AND i.identity_data ->> 'linked_by' = 'agentswarms'
  LOOP
    PERFORM public.sso_link_user(uid);
  END LOOP;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Links are checked when a provider is next saved.';
END;
$$;
