-- SCIM finds users in the database, one page at a time (2026-12-20).
--
-- Every SCIM create and every filter listed ALL accounts through Auth's admin
-- API, 500 at a time, and stopped after 20 pages: past 10,000 accounts a
-- person was not found, so a second account was made for them, and a list's
-- total was wrong. One query instead, on the indexed table, returning the page
-- asked for and how many match.
--
--   p_attribute  NULL (every account), 'email' (the email or the SCIM userName,
--                ignoring case), 'externalid' (exactly), 'id'
--   p_offset     0-based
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
