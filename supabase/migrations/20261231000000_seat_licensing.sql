-- Seat licensing (2026-12-16). AgentSwarms is free for one user, the root
-- admin who installed it; every other user is a seat, and a signed licence
-- key (checked offline by the app, src/lib/license) says how many there may
-- be and until when.
--
-- Who is a seat, and when:
-- - a user the admin adds or invites holds one from the moment they are
--   created (license_claim_on_create, below);
-- - anyone else (single sign-on, SCIM, sign-up, Google/Apple) takes one at
--   their first sign-in, if one is free (license_admit, through GoTrue's
--   Custom Access Token hook);
-- - deactivating a user frees theirs (license_release_on_ban); deleting
--   one does too (the foreign key cascades).
-- Nothing here deletes or changes anyone's work: a refused user who gets a
-- seat back, or whose licence is renewed, finds everything as it was.
--
-- The hook runs on every token GoTrue issues, sign-in and the hourly
-- refresh, so an ended licence stops everyone but the root admin within the
-- hour. It must be turned on where GoTrue runs:
--   GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED=true
--   GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI=pg-functions://postgres/public/license_access_token_hook
-- (Supabase's hosted projects: Authentication → Hooks → Customize Access Token.)

CREATE TABLE IF NOT EXISTS public.license_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- What a key is bound to; shown on Admin → Licence, sent with a request.
  install_id uuid NOT NULL DEFAULT gen_random_uuid(),
  -- The root admin: free forever, never a seat. Pinned by the app from
  -- ADMIN_EMAIL; until then the oldest superadmin (license_root_id).
  root_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- The key as applied, and what the app read from it after checking its
  -- signature. The app checks the key again every minute and rewrites these
  -- from it, so an edit here by hand does not last.
  license_key text,
  key_id text,
  kind text CHECK (kind IS NULL OR kind IN ('trial', 'paid')),
  licensee text,
  seats integer CHECK (seats IS NULL OR seats >= 1),
  issued_at timestamptz,
  expires_at timestamptz,
  applied_at timestamptz,
  applied_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- An install that already had other users when this arrived: they keep
  -- signing in until this date, to give time to get a key.
  grace_until timestamptz,
  reminder_sent_at timestamptz,
  -- Why AGENTSWARMS_LICENSE_KEY was not applied, when it was set and was not.
  setting_problem text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.license_state (id, grace_until)
SELECT true,
       CASE WHEN (SELECT count(*) FROM auth.users u
                  WHERE u.banned_until IS NULL OR u.banned_until <= now()) > 1
            THEN now() + interval '2 months' END
ON CONFLICT (id) DO NOTHING;

UPDATE public.license_state s
SET root_user_id = (
  SELECT ur.user_id FROM public.user_roles ur JOIN auth.users u ON u.id = ur.user_id
  WHERE ur.role = 'superadmin' ORDER BY u.created_at, u.id LIMIT 1)
WHERE s.root_user_id IS NULL;

CREATE TABLE IF NOT EXISTS public.license_seats (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  since timestamptz NOT NULL DEFAULT now()
);

-- The service role (the app's server) and the functions below only.
ALTER TABLE public.license_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_seats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.license_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.license_seats FROM PUBLIC, anon, authenticated;

-- The root admin: the pinned user, else the oldest superadmin, else the
-- oldest user (a fresh install's first account is the one its deploy made).
CREATE OR REPLACE FUNCTION public.license_root_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT s.root_user_id FROM public.license_state s
       JOIN auth.users u ON u.id = s.root_user_id WHERE s.id),
    (SELECT ur.user_id FROM public.user_roles ur JOIN auth.users u ON u.id = ur.user_id
      WHERE ur.role = 'superadmin' ORDER BY u.created_at, u.id LIMIT 1),
    (SELECT u.id FROM auth.users u ORDER BY u.created_at, u.id LIMIT 1)
  )
$$;

-- Pin the root admin once: the confirmed account with ADMIN_EMAIL (the app
-- passes it; the database never sees the setting). A pinned root is never
-- moved, so changing ADMIN_EMAIL later does not hand the free account to
-- someone else. Returns whoever is the root admin now.
CREATE OR REPLACE FUNCTION public.license_pin_root(p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r uuid;
BEGIN
  SELECT s.root_user_id INTO r
  FROM public.license_state s JOIN auth.users u ON u.id = s.root_user_id
  WHERE s.id;
  IF r IS NULL AND coalesce(p_email, '') <> '' THEN
    SELECT u.id INTO r FROM auth.users u
    WHERE lower(u.email) = lower(p_email) AND u.email_confirmed_at IS NOT NULL
    ORDER BY u.created_at LIMIT 1;
    IF r IS NOT NULL THEN
      UPDATE public.license_state SET root_user_id = r, updated_at = now() WHERE id;
    END IF;
  END IF;
  r := public.license_root_id();
  -- The root admin is never a seat, even one taken before it was pinned.
  DELETE FROM public.license_seats WHERE user_id = r;
  RETURN r;
END;
$$;

-- May this user in? NULL: yes (taking a free seat if they had none);
-- otherwise the sentence they are shown.
CREATE OR REPLACE FUNCTION public.license_admit(p_user uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.license_state;
  used integer;
BEGIN
  IF p_user IS NULL OR p_user = public.license_root_id() THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.license_state WHERE id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF s.license_key IS NULL OR s.seats IS NULL OR s.expires_at IS NULL THEN
    IF s.grace_until IS NOT NULL AND s.grace_until > now() THEN
      RETURN NULL;
    END IF;
    RETURN 'AgentSwarms here is free for one user, its administrator. Ask your administrator about a licence or a trial, which adds users.';
  END IF;
  IF s.expires_at <= now() THEN
    RETURN 'This workspace''s licence has ended. Ask your administrator to renew it; your work is kept.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.license_seats ls WHERE ls.user_id = p_user) THEN
    RETURN NULL;
  END IF;
  -- One claim at a time, so two sign-ins cannot both take the last seat.
  PERFORM pg_advisory_xact_lock(hashtext('agentswarms.license_seats'));
  SELECT count(*) INTO used FROM public.license_seats;
  IF used >= s.seats THEN
    RETURN 'There is no free seat for you. Your administrator needs a licence with more users.';
  END IF;
  INSERT INTO public.license_seats (user_id) VALUES (p_user) ON CONFLICT (user_id) DO NOTHING;
  RETURN NULL;
END;
$$;

-- GoTrue's Custom Access Token hook: runs as supabase_auth_admin on every
-- token it issues. A refusal reaches the person as the hook's sentence.
CREATE OR REPLACE FUNCTION public.license_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  why text := public.license_admit(nullif(event ->> 'user_id', '')::uuid);
BEGIN
  IF why IS NOT NULL THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', why));
  END IF;
  RETURN jsonb_build_object('claims', event -> 'claims');
END;
$$;

-- An admin-added or invited user is a seat from the start: no free seat,
-- no account (the app says why before it asks; this is the backstop).
-- GoTrue's admin API inserts the user and then writes its app_metadata (our
-- provisioned_by) in a second statement of the same transaction, so this
-- also runs when a user BECOMES admin-added or invited; raising there undoes
-- the whole creation (measured with deploy/ci/licensing/run.sh).
CREATE OR REPLACE FUNCTION public.license_claim_on_create()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  why text;
  was_added boolean := false;
  is_added boolean :=
    coalesce(NEW.raw_app_meta_data ->> 'provisioned_by', '') = 'admin' OR NEW.invited_at IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    was_added := coalesce(OLD.raw_app_meta_data ->> 'provisioned_by', '') = 'admin' OR OLD.invited_at IS NOT NULL;
  END IF;
  IF is_added AND NOT was_added THEN
    why := public.license_admit(NEW.id);
    IF why IS NOT NULL THEN
      RAISE EXCEPTION 'license_no_seat' USING ERRCODE = 'P0001', DETAIL = why;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS license_claim_on_create ON auth.users;
CREATE TRIGGER license_claim_on_create
  AFTER INSERT OR UPDATE OF raw_app_meta_data, invited_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.license_claim_on_create();

-- Deactivating frees the seat; reactivating takes one again at the next
-- sign-in (or at once, from Admin → IAM, for an admin-added user).
CREATE OR REPLACE FUNCTION public.license_release_on_ban()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.banned_until IS NOT NULL AND NEW.banned_until > now() THEN
    DELETE FROM public.license_seats WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS license_release_on_ban ON auth.users;
CREATE TRIGGER license_release_on_ban
  AFTER UPDATE OF banned_until ON auth.users
  FOR EACH ROW
  WHEN (NEW.banned_until IS DISTINCT FROM OLD.banned_until)
  EXECUTE FUNCTION public.license_release_on_ban();

-- For the app's server: the counts the Licence page and the sign-up check need.
CREATE OR REPLACE FUNCTION public.license_counts()
RETURNS TABLE (root_user_id uuid, other_users integer, seats_used integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id,
         (SELECT count(*)::integer FROM auth.users u
           WHERE u.id IS DISTINCT FROM r.id
             AND (u.banned_until IS NULL OR u.banned_until <= now())),
         (SELECT count(*)::integer FROM public.license_seats)
  FROM (SELECT public.license_root_id() AS id) r
$$;

-- Who holds a seat, for Admin → Licence.
CREATE OR REPLACE FUNCTION public.license_seat_holders()
RETURNS TABLE (user_id uuid, email text, display_name text, since timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ls.user_id, u.email::text, p.display_name, ls.since
  FROM public.license_seats ls
  JOIN auth.users u ON u.id = ls.user_id
  LEFT JOIN public.profiles p ON p.user_id = ls.user_id
  ORDER BY ls.since
$$;

REVOKE EXECUTE ON FUNCTION public.license_root_id() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_pin_root(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_admit(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_claim_on_create() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_release_on_ban() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_counts() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.license_seat_holders() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.license_admit(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.license_counts() TO service_role;
    GRANT EXECUTE ON FUNCTION public.license_seat_holders() TO service_role;
    GRANT EXECUTE ON FUNCTION public.license_root_id() TO service_role;
    GRANT EXECUTE ON FUNCTION public.license_pin_root(text) TO service_role;
  END IF;
  -- GoTrue calls the hook as its own role.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.license_access_token_hook(jsonb) TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.license_admit(uuid) TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.license_root_id() TO supabase_auth_admin;
  END IF;
END;
$$;
