-- A deleted account can be recovered by an admin until its window ends, and
-- is permanently deleted after.
--
-- THE ASK. Someone deletes their account, or an admin deletes it, and then asks
-- for it back. Until now deletion removed the user row at once, and with it
-- everything they owned (owner_fk_cascades), so there was nothing to give back.
-- Now deleting keeps the account for the window an admin sets (Admin → IAM →
-- Settings → Data retention → Deleted accounts, 30 days by default): it is
-- listed in Admin → IAM as Deleted, with Recover, and the same email and
-- password work again once it is recovered. When the window ends, the app's
-- maintenance pass deletes it for good (src/utils/accountDeletion.server.ts),
-- and it drops out of the list because there is no account left to list.
--
-- HOW AN ACCOUNT IS HELD. Nothing it owns is touched. The account is banned in
-- auth.users, which Auth checks before a password, on every refresh, and on
-- every token from before the ban; its sessions are deleted, so the database's
-- pre-request check (20261225000000) refuses their tokens at once; and a row
-- here records when, by whom, until when, and any ban it had before, so that
-- recovery can put that back. The app also stops its embeds, share and trigger
-- tokens, chat apps, API keys and scheduled work while the row exists.
--
-- A window of 0 keeps the old behaviour: the account is deleted at once and
-- cannot be recovered (the app does that itself; account_soft_delete refuses).
--
-- SCIM DELETE stays an immediate, permanent delete: the identity provider owns
-- that lifecycle (Entra keeps its own recycle bin and sends DELETE only after
-- it), and the hashed record from 20270101000000 still tells the sign-in page.

CREATE TABLE IF NOT EXISTS public.account_deletions (
  -- No foreign key on purpose: the trigger on auth.users below must still see
  -- this row when the account is finally deleted, and removes it itself.
  user_id uuid PRIMARY KEY,
  email text,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  purge_after timestamptz NOT NULL,
  -- NULL when the person deleted their own account.
  deleted_by uuid,
  deleted_by_email text,
  -- A ban the account already had, put back on recovery while it lasts.
  banned_until_before timestamptz
);

CREATE INDEX IF NOT EXISTS account_deletions_purge_after_idx
  ON public.account_deletions (purge_after);

COMMENT ON TABLE public.account_deletions IS
  'Accounts deleted but still recoverable: held (banned, sessions ended) until purge_after, then permanently deleted by the maintenance pass. Service role only.';

ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletions FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.iam_settings.deleted_account_notice_days IS
  'Days a deleted account is kept, recoverable by an admin, before it is permanently deleted; the sign-in page says it was deleted for as long (0-365, default 30; 0 = deleted at once, no recovery, nothing kept). Fixed per account when it is deleted.';

-- Hold an account as deleted. Returns {deleted_at, purge_after, sessions_ended,
-- already}. Deleting an account that is already held changes nothing and
-- answers its existing dates.
CREATE OR REPLACE FUNCTION public.account_soft_delete(
  p_user uuid,
  p_actor uuid,
  p_actor_email text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := public.deleted_account_notice_window();
  v_email text;
  v_banned timestamptz;
  v_row public.account_deletions%ROWTYPE;
  v_ended boolean := false;
BEGIN
  IF v_days <= 0 THEN
    RAISE EXCEPTION 'account_recovery_off'
      USING DETAIL = 'Deleted accounts are kept 0 days: delete the account at once instead.';
  END IF;

  SELECT u.email, u.banned_until INTO v_email, v_banned
  FROM auth.users u WHERE u.id = p_user
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account_not_found';
  END IF;

  SELECT * INTO v_row FROM public.account_deletions d WHERE d.user_id = p_user;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'deleted_at', v_row.deleted_at,
      'purge_after', v_row.purge_after,
      'sessions_ended', false,
      'already', true
    );
  END IF;

  INSERT INTO public.account_deletions
    (user_id, email, deleted_at, purge_after, deleted_by, deleted_by_email, banned_until_before)
  VALUES (
    p_user,
    v_email,
    now(),
    now() + make_interval(days => v_days),
    p_actor,
    p_actor_email,
    CASE WHEN v_banned > now() THEN v_banned END
  )
  RETURNING * INTO v_row;

  -- The same ~10-year ban the IAM page applies (BAN_DURATION, 87600h). A date,
  -- not 'infinity', which Auth cannot read back.
  UPDATE auth.users SET banned_until = now() + interval '87600 hours' WHERE id = p_user;

  -- Every device signed in to it is signed out now, not when its token
  -- expires. Where this role may not delete Auth's sessions, the ban above
  -- still refuses every refresh and, on current Auth, every request to Auth;
  -- the app signs such a browser out when it next asks.
  BEGIN
    DELETE FROM auth.sessions s WHERE s.user_id = p_user;
    v_ended := true;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE WARNING 'account % held as deleted, but its sessions could not be ended: %', p_user, SQLERRM;
  END;

  RETURN jsonb_build_object(
    'deleted_at', v_row.deleted_at,
    'purge_after', v_row.purge_after,
    'sessions_ended', v_ended,
    'already', false
  );
END;
$$;

-- Give a held account back: the ban it had before (if still running) or none,
-- and no deletion record. Refused once its window has ended: the maintenance
-- pass deletes it within a minute, and an account the person was told is gone
-- does not come back after that.
CREATE OR REPLACE FUNCTION public.account_recover(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.account_deletions%ROWTYPE;
  v_restore timestamptz;
BEGIN
  SELECT * INTO v_row FROM public.account_deletions d WHERE d.user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account_not_deleted';
  END IF;
  IF v_row.purge_after <= now() THEN
    RAISE EXCEPTION 'account_recovery_ended'
      USING DETAIL = 'Its window ended; it is being permanently deleted.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user) THEN
    DELETE FROM public.account_deletions WHERE user_id = p_user;
    RAISE EXCEPTION 'account_not_found';
  END IF;

  v_restore := CASE WHEN v_row.banned_until_before > now() THEN v_row.banned_until_before END;
  UPDATE auth.users SET banned_until = v_restore WHERE id = p_user;
  DELETE FROM public.account_deletions WHERE user_id = p_user;

  RETURN jsonb_build_object(
    'email', v_row.email,
    'still_banned', v_restore IS NOT NULL,
    'deleted_at', v_row.deleted_at
  );
END;
$$;

-- The sign-in page's question, now with recovery: {deleted_at,
-- recoverable_until} for a held account (any window it was given), or
-- {deleted_at, recoverable_until: null} for one already deleted inside the
-- current window, or NULL. Replaces the timestamptz version of 20270101000000.
DROP FUNCTION IF EXISTS public.deleted_account_notice(text);
CREATE FUNCTION public.deleted_account_notice(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_days integer := public.deleted_account_notice_window();
  v_at timestamptz;
  v_until timestamptz;
BEGIN
  IF v_email = '' THEN
    RETURN NULL;
  END IF;

  SELECT d.deleted_at, d.purge_after INTO v_at, v_until
  FROM public.account_deletions d
  JOIN auth.users u ON u.id = d.user_id
  WHERE lower(u.email) = v_email AND d.purge_after > now()
  ORDER BY d.deleted_at DESC
  LIMIT 1;
  IF v_at IS NOT NULL THEN
    RETURN jsonb_build_object('deleted_at', v_at, 'recoverable_until', v_until);
  END IF;

  IF v_days <= 0 THEN
    RETURN NULL;
  END IF;
  SELECT d.deleted_at INTO v_at
  FROM public.deleted_accounts d
  WHERE d.email_hash = encode(sha256(convert_to(v_email, 'UTF8')), 'hex')
    AND d.deleted_at > now() - make_interval(days => v_days);
  IF v_at IS NULL THEN
    RETURN NULL;
  END IF;
  -- An account made again with the address is a live account.
  IF EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = v_email) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('deleted_at', v_at, 'recoverable_until', NULL);
END;
$$;

-- The trigger from 20270101000000, aware of held accounts. When a held
-- account is finally deleted (its window ended, or an admin chose "Delete
-- now"), its record goes, and the sign-in notice counts from when it was
-- first deleted, not from now: a window that already ended says nothing more.
CREATE OR REPLACE FUNCTION public.remember_deleted_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(OLD.email, '')));
  v_since timestamptz;
  v_days integer;
BEGIN
  BEGIN
    SELECT d.deleted_at INTO v_since FROM public.account_deletions d WHERE d.user_id = OLD.id;
    DELETE FROM public.account_deletions WHERE user_id = OLD.id;
    PERFORM public.purge_deleted_accounts();
    v_days := public.deleted_account_notice_window();
    v_since := coalesce(v_since, now());
    IF v_email <> '' AND v_days > 0 AND v_since > now() - make_interval(days => v_days) THEN
      INSERT INTO public.deleted_accounts (email_hash, deleted_at)
      VALUES (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), v_since)
      ON CONFLICT (email_hash) DO UPDATE SET deleted_at = EXCLUDED.deleted_at;
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'deleted account not recorded for the sign-in notice: %', SQLERRM;
  END;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.account_soft_delete(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.account_recover(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deleted_account_notice(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.remember_deleted_account() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.account_soft_delete(uuid, uuid, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.account_recover(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.deleted_account_notice(text) TO service_role;
  END IF;
END;
$$;
