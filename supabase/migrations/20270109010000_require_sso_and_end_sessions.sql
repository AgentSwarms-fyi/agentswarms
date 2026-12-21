-- "Require SSO" holds on the server, and deactivating an account ends its
-- sessions at once (2026-12-20).
--
-- REQUIRE SSO. Admin → IAM → SSO → Require SSO only hid the password form on
-- the sign-in page: a password still got a token from Auth's own endpoint, and
-- /login?native=1 put the form back for anyone. Now Auth's token hook, which
-- every token passes (license_access_token_hook, named by every deploy, so the
-- name stays), refuses a token unless the session began with a SAML sign-in.
-- Auth records how a session began and puts it in every token it issues for
-- that session, refreshes included (the amr claim, method "sso/saml"), so a
-- password session ends at its next refresh, within the hour, once the switch
-- is on. The root admin is not held to it: its password is the way in when the
-- identity provider is down or misconfigured.
--
-- DEACTIVATION. A ban stopped new sign-ins and refreshes, and freed the seat,
-- but left the person's sessions: the token they held kept reading data
-- through the API until it expired, up to an hour, though the IAM guide said
-- every session stops. Now the ban ends them, whichever way it came (SCIM,
-- Admin → IAM, Auth's own API); check_request_token (20261225000000) then
-- refuses those tokens on the next request. Storage and Realtime do not ask
-- it, and honour such a token until it expires, as before.
--
-- Measured with deploy/ci/sso-scim/run.sh.

-- The sentence a token is refused with when the workspace requires SSO and
-- this session did not begin with it; NULL when it may have its token.
CREATE OR REPLACE FUNCTION public.sso_required_refusal(p_user uuid, p_claims jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_user IS NULL OR p_user = public.license_root_id() THEN
    RETURN NULL;
  END IF;
  IF NOT coalesce((SELECT s.sso_enabled AND s.sso_enforced FROM public.iam_settings s LIMIT 1), false) THEN
    RETURN NULL;
  END IF;
  IF coalesce(p_claims -> 'amr', '[]'::jsonb) @> '[{"method": "sso/saml"}]'::jsonb THEN
    RETURN NULL;
  END IF;
  RETURN 'This workspace signs in through your organisation''s single sign-on. Choose "Continue with single sign-on" on the sign-in page.';
END;
$$;

CREATE OR REPLACE FUNCTION public.license_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  uid uuid := nullif(event ->> 'user_id', '')::uuid;
  why text := public.sso_required_refusal(uid, event -> 'claims');
BEGIN
  IF why IS NULL THEN
    why := public.license_admit(uid);
  END IF;
  IF why IS NOT NULL THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', why));
  END IF;
  RETURN jsonb_build_object('claims', event -> 'claims');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sso_required_refusal(uuid, jsonb) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT EXECUTE ON FUNCTION public.sso_required_refusal(uuid, jsonb) TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.license_access_token_hook(jsonb) TO supabase_auth_admin;
  END IF;
END;
$$;

-- A ban ends the person's sessions. Never stops the ban itself: where Auth's
-- table is not ours to change, it is said and the sessions end at expiry.
CREATE OR REPLACE FUNCTION public.end_sessions_on_ban()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.banned_until IS NOT NULL AND NEW.banned_until > now()
     AND (OLD.banned_until IS NULL OR OLD.banned_until <= now()) THEN
    BEGIN
      DELETE FROM auth.sessions s WHERE s.user_id = NEW.id;
    EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
      RAISE WARNING 'sessions not ended at deactivation: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.end_sessions_on_ban() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_banned_end_sessions ON auth.users;
CREATE TRIGGER on_auth_user_banned_end_sessions
  AFTER UPDATE OF banned_until ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.end_sessions_on_ban();
