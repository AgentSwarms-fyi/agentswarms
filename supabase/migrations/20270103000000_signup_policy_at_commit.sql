-- The sign-up policy is checked when the new user's transaction commits, so a
-- user an admin adds, SCIM provisions or someone invites gets in with public
-- sign-up off (2026-12-19).
--
-- THE BUG. With Admin → IAM → Settings → public sign-up off, every way an
-- admin adds a user failed: Add user with a password, Add user by invite, and
-- SCIM provisioning. Auth answered "Database error creating new user"; its
-- log said `signups_disabled`. The policy (20260720000000_iam.sql, last
-- changed by 20260887000000_scim.sql) ran BEFORE INSERT on auth.users and let
-- a new user through only when the row already said how it came:
-- `provisioned_by` 'admin' or 'scim' in raw_app_meta_data, `invited_at` set,
-- or an `sso:` provider. Auth's admin API does not write those in the INSERT:
-- it inserts the user, then writes app_metadata (our provisioned_by) and, for
-- an invitation, invited_at, in later statements of the same transaction (the
-- seat-licensing migration, 20261231000000, met the same order and checks on
-- UPDATE too). So at INSERT every admin-added user looked like a stranger
-- signing up, and was refused. Only sign-in through SSO, whose provider is in
-- the INSERT, got through. deploy/ci/licensing/run.sh never saw it: it runs
-- with public sign-up on, the default.
--
-- THE FIX. The same rule, checked when the transaction commits, against the
-- row as it stands then: a constraint trigger, DEFERRABLE INITIALLY DEFERRED,
-- that reads the user back. Auth's own sign-up writes nothing that excuses a
-- user after the INSERT (what a person sends at sign-up goes to
-- raw_user_meta_data, which the rule does not read), so a stranger is refused
-- exactly as before; the refusal now arrives at COMMIT and rolls back the
-- whole sign-up, as the BEFORE trigger's did. deploy/ci/signup-policy/run.sh
-- shows both on a real Auth and PostgreSQL.
--
-- With public sign-up on, or no settings row, nothing is checked, as before.

CREATE OR REPLACE FUNCTION public.iam_enforce_signup_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  u record;
BEGIN
  IF coalesce((SELECT s.allow_public_signup FROM public.iam_settings s LIMIT 1), true) THEN
    RETURN NULL;
  END IF;
  -- The row at commit, not NEW (the row as inserted): what Auth wrote after
  -- the INSERT is what says an admin added this user.
  SELECT x.invited_at, x.raw_app_meta_data INTO u FROM auth.users x WHERE x.id = NEW.id;
  IF NOT FOUND THEN
    -- Created and removed again in the same transaction.
    RETURN NULL;
  END IF;
  IF u.invited_at IS NULL
     AND coalesce(u.raw_app_meta_data ->> 'provisioned_by', '') NOT IN ('admin', 'scim')
     AND coalesce(u.raw_app_meta_data ->> 'provider', '') NOT LIKE 'sso:%'
  THEN
    RAISE EXCEPTION 'signups_disabled';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.iam_enforce_signup_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_policy ON auth.users;
CREATE CONSTRAINT TRIGGER on_auth_user_created_policy
  AFTER INSERT ON auth.users
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.iam_enforce_signup_policy();
