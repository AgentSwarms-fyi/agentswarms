-- A deleted account says so: on the sign-in page, and on every device that was
-- still signed in to it.
--
-- FOUND FROM THE UI. Signed in on two devices, the account deleted from the
-- first: the second still looked signed in, showed none of the data, and
-- opened the first-sign-in dialog asking for a first name, last name and
-- organisation, as if the person were new. Deleting the account removes the
-- user row and its sessions, but the other browser holds an access token that
-- stays valid until it expires. Auth answers that token with "user_not_found",
-- which the app did not treat as an ended session, so it kept the browser
-- signed in, read an empty profile, and asked for a name.
--
-- The browser side is in src/lib/endedSession.ts. This migration is the part
-- the sign-in page needs: after a deletion there is no account left to ask
-- about, so a failed sign-in with that address read "Invalid login
-- credentials", as for a typo. Now a deletion leaves a short-lived record, and
-- the sign-in page can say "This account was deleted" for as long as an admin
-- chooses (Admin → IAM → Settings → Data retention → Deleted accounts).
--
-- WHAT IS KEPT. Only a SHA-256 of the lower-cased address and when it was
-- deleted; no name, no user id, nothing the account owned. It is removed once
-- it is older than the window, and the window may be 0, which keeps nothing
-- and turns the notice off.
--
-- EVERY WAY AN ACCOUNT IS DELETED. "Delete my account", Admin → IAM → Delete,
-- SCIM DELETE and the Supabase dashboard all end in a DELETE on auth.users, so
-- the record is written by a trigger there, not by each caller.

ALTER TABLE public.iam_settings
  ADD COLUMN IF NOT EXISTS deleted_account_notice_days integer NOT NULL DEFAULT 30;

ALTER TABLE public.iam_settings
  DROP CONSTRAINT IF EXISTS iam_settings_deleted_account_notice_days_check;
ALTER TABLE public.iam_settings
  ADD CONSTRAINT iam_settings_deleted_account_notice_days_check
    CHECK (deleted_account_notice_days BETWEEN 0 AND 365);

COMMENT ON COLUMN public.iam_settings.deleted_account_notice_days IS
  'Days the sign-in page says an address belonged to a deleted account (0-365, default 30; 0 = off and nothing kept).';

CREATE TABLE IF NOT EXISTS public.deleted_accounts (
  -- encode(sha256(lower(btrim(email))), 'hex'): the address itself is not kept.
  email_hash text PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.deleted_accounts IS
  'One row per recently deleted account: a hash of its address and when. Read only through deleted_account_notice(); kept for iam_settings.deleted_account_notice_days.';

-- Nobody reads or writes this table directly: the trigger and the two
-- functions below are definer functions, and the app calls them as the
-- service role. RLS with no policy is the second lock.
ALTER TABLE public.deleted_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deleted_accounts FROM PUBLIC, anon, authenticated;

-- The window in days; the default when the settings row is missing.
CREATE OR REPLACE FUNCTION public.deleted_account_notice_window()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT s.deleted_account_notice_days FROM public.iam_settings s WHERE s.id),
    30
  );
$$;

-- Remove what is older than the window (all of it when the window is 0).
CREATE OR REPLACE FUNCTION public.purge_deleted_accounts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM public.deleted_accounts d
  WHERE d.deleted_at <= now() - make_interval(days => greatest(public.deleted_account_notice_window(), 0));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- When was this address's account deleted, if within the window? NULL when it
-- was not, when the window is 0, and when an account with this address exists
-- again: its failed sign-in is a wrong password, not a deletion.
CREATE OR REPLACE FUNCTION public.deleted_account_notice(p_email text)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_days integer := public.deleted_account_notice_window();
  v_at timestamptz;
BEGIN
  IF v_email = '' OR v_days <= 0 THEN
    RETURN NULL;
  END IF;
  SELECT d.deleted_at INTO v_at
  FROM public.deleted_accounts d
  WHERE d.email_hash = encode(sha256(convert_to(v_email, 'UTF8')), 'hex')
    AND d.deleted_at > now() - make_interval(days => v_days);
  IF v_at IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = v_email) THEN
    RETURN NULL;
  END IF;
  RETURN v_at;
END;
$$;

-- AFTER DELETE on auth.users. Never stands in the way of the deletion: the
-- person asked for their account to go, and a notice that could not be
-- recorded is a lesser loss than an account that could not be deleted.
CREATE OR REPLACE FUNCTION public.remember_deleted_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(OLD.email, '')));
BEGIN
  BEGIN
    PERFORM public.purge_deleted_accounts();
    IF v_email <> '' AND public.deleted_account_notice_window() > 0 THEN
      INSERT INTO public.deleted_accounts (email_hash, deleted_at)
      VALUES (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), now())
      ON CONFLICT (email_hash) DO UPDATE SET deleted_at = EXCLUDED.deleted_at;
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'deleted account not recorded for the sign-in notice: %', SQLERRM;
  END;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS remember_deleted_account ON auth.users;
CREATE TRIGGER remember_deleted_account
  AFTER DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.remember_deleted_account();

REVOKE EXECUTE ON FUNCTION public.deleted_account_notice_window() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deleted_account_notice(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.remember_deleted_account() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.deleted_account_notice(text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.purge_deleted_accounts() TO service_role;
  END IF;
END;
$$;
