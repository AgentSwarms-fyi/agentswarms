-- A token whose session has ended stops working at once.
--
-- Changing a password ends every other session (Auth deletes their rows in
-- auth.sessions), and the Account page then ends this one too, so that the
-- person signs in again with the new password; "Sign out of all devices" and
-- deleting the account end them all as well. Auth refuses such a token on its
-- own endpoints ("session_not_found"), but the API in front of this database
-- checks only a token's signature and expiry: a browser left open elsewhere,
-- or someone holding a stolen token (often why a password is changed), kept
-- reading and writing everything its policies allow until the token expired
-- (JWT_EXPIRY, an hour by default).
--
-- PostgREST runs a pre-request function before every request, as the
-- request's own role and with its claims set. This one refuses a request whose
-- token names a session that no longer exists, with HTTP 403 and Auth's own
-- code, and the app then signs that browser out (src/lib/endedSession.ts).
-- A token with no session (anon, service_role, the tokens deploy/ci signs for
-- its API checks) passes untouched. The lookup is one row by primary key.
--
-- Storage and Realtime do not go through PostgREST and are not covered: they
-- still honour the old token until it expires. Refreshing it is refused
-- already, its session being gone.

CREATE OR REPLACE FUNCTION public.check_request_token()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  sid text := coalesce(
    nullif(current_setting('request.jwt.claim.session_id', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id'
  );
BEGIN
  IF sid IS NULL THEN
    RETURN;
  END IF;
  -- Auth's session ids are uuids; anything else names no session (and is
  -- not cast, which would fail the request with a less useful error).
  IF sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = sid::uuid) THEN
    RAISE EXCEPTION 'session_not_found'
      USING ERRCODE = 'PT403', DETAIL = 'This session has ended. Sign in again.';
  END IF;
END;
$$;

-- PostgREST calls it as the request's role.
REVOKE ALL ON FUNCTION public.check_request_token() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_request_token() TO anon, authenticated, service_role;

-- Point PostgREST at it, but only where it can work: a function that cannot
-- read auth.sessions would fail every request. Changing another role's
-- settings needs the right to (the Supabase images and the RDS bootstrap's
-- admin have it); where the migrator lacks it, or a deployment already runs a
-- pre-request function of its own, this says what to do instead of failing.
DO $$
DECLARE
  current_hook text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    RAISE NOTICE 'No authenticator role: PostgREST is not in front of this database; pre-request check not set.';
    RETURN;
  END IF;
  IF to_regclass('auth.sessions') IS NULL THEN
    RAISE NOTICE 'No auth.sessions table: Supabase Auth has not set up this database; pre-request check not set.';
    RETURN;
  END IF;
  -- Runs as the function's owner, as the check will.
  PERFORM 1 FROM auth.sessions LIMIT 1;
  SELECT substring(c FROM 'pgrst.db_pre_request=(.*)') INTO current_hook
  FROM pg_db_role_setting s
  JOIN pg_roles r ON r.oid = s.setrole, unnest(s.setconfig) c
  WHERE r.rolname = 'authenticator' AND s.setdatabase = 0 AND c LIKE 'pgrst.db_pre_request=%';
  IF current_hook IS NOT NULL AND current_hook <> 'public.check_request_token' THEN
    RAISE WARNING 'authenticator already runs % before each request. Call public.check_request_token() from it, or an ended session keeps its access until its token expires.', current_hook;
    RETURN;
  END IF;
  ALTER ROLE authenticator SET pgrst.db_pre_request TO 'public.check_request_token';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE WARNING 'Pre-request check not set (%). As a superuser, after making sure the owner of public.check_request_token() can read auth.sessions, run: ALTER ROLE authenticator SET pgrst.db_pre_request TO ''public.check_request_token''; NOTIFY pgrst, ''reload config''; Until then an ended session keeps its access until its token expires.', SQLERRM;
END;
$$;

-- A running PostgREST reads its in-database settings again on this.
NOTIFY pgrst, 'reload config';
