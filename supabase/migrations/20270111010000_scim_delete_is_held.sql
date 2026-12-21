-- SCIM: an account the identity provider deletes is held, not erased (2026-12-21).
--
-- FOUND WITH A REAL PROVIDER. A SCIM DELETE removed the account at once, with
-- every agent, dashboard, document and schedule it owned. authentik sends one
-- for everybody who loses access to the application there, so one wrong setting
-- in the provider erased people's work here, past the recovery window an admin's
-- own Delete keeps (20270102000000). The app now holds such an account for that
-- window (deleteScimUser in src/utils/scim.server.ts), recorded as deleted by
-- "scim:" and the token's label.
--
-- To the provider it must be gone: this leaves it out of every lookup, as
-- 20270109020000 made them, otherwise unchanged. An account an ADMIN deleted
-- stays visible, as inactive.
CREATE OR REPLACE FUNCTION public.scim_users_page(
  p_attribute text,
  p_value text,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 200
)
RETURNS TABLE (
  id uuid,
  email text,
  created_at timestamptz,
  updated_at timestamptz,
  banned_until timestamptz,
  app_metadata jsonb,
  user_metadata jsonb,
  total bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.email::text, u.created_at, u.updated_at, u.banned_until,
         u.raw_app_meta_data, u.raw_user_meta_data, count(*) OVER ()
  FROM auth.users u
  WHERE u.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.account_deletions d
      WHERE d.user_id = u.id AND d.deleted_by IS NULL AND d.deleted_by_email LIKE 'scim:%'
    )
    AND CASE lower(coalesce(p_attribute, ''))
      WHEN '' THEN true
      WHEN 'email' THEN lower(u.email) = lower(p_value)
        OR lower(coalesce(u.raw_app_meta_data ->> 'scim_user_name', '')) = lower(p_value)
      WHEN 'externalid' THEN u.raw_app_meta_data ->> 'scim_external_id' = p_value
      WHEN 'id' THEN u.id::text = lower(p_value)
      ELSE false
    END
  ORDER BY u.created_at, u.id
  OFFSET greatest(coalesce(p_offset, 0), 0)
  LIMIT least(greatest(coalesce(p_limit, 200), 0), 1000)
$$;

REVOKE EXECUTE ON FUNCTION public.scim_users_page(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scim_users_page(text, text, integer, integer) TO service_role;
