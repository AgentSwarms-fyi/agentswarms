-- The audit chain check, on an install whose old retention already left gaps.
--
-- FOUND IN THE UI TEST OF 20261222000000. Verify integrity on a real install
-- reported "Chain BROKEN at sequence 821". The gaps were not tampering: before
-- retention recorded what it removed, it deleted ordinary audit events after
-- the audit window (7 days there) while it held events behind an answer for
-- the 183-day provenance floor, so every gap sat between evidence rows. Those
-- gaps are permanent (nothing kept the removed rows' hashes), and the check
-- stopped at the first one, so nothing written since, months of trail, was
-- being checked at all.
--
-- So a gap with no record, between events written BEFORE retention began
-- recording (iam_settings.retention_rules_from), is counted apart as an
-- earlier gap and the walk restarts at the event after it: that event's link
-- to the missing one cannot be checked, every link after it is. A gap with no
-- record among events written since is still a break. The result gains
-- earlier_gaps, and the page names them rather than claiming more than the
-- check proves.

DROP FUNCTION IF EXISTS public.audit_chain_verify();

CREATE FUNCTION public.audit_chain_verify()
RETURNS TABLE (checked bigint, first_broken_seq bigint, retention_gaps bigint, earlier_gaps bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  prev_hash text := NULL;
  prev_seq bigint := NULL;
  link_hash text;
  expected text;
  covered bigint;
  rules_from timestamptz;
  n bigint := 0;
  gaps bigint := 0;
  earlier bigint := 0;
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'audit_chain_verify is superadmin-only';
  END IF;
  SELECT s.retention_rules_from INTO rules_from FROM public.iam_settings s LIMIT 1;
  FOR r IN
    SELECT * FROM public.audit_events WHERE chain_seq IS NOT NULL ORDER BY chain_seq ASC
  LOOP
    n := n + 1;
    IF prev_seq IS NOT NULL THEN
      link_hash := prev_hash;
      IF r.chain_seq <> prev_seq + 1 THEN
        -- A gap is a deleted row. It holds when retention recorded every
        -- missing number (runs wholly inside the gap, written after them), and
        -- this row then links to the hash recorded for the row before it.
        SELECT COALESCE(sum(g.hi - g.lo + 1), 0),
               max(g.last_hash) FILTER (WHERE g.hi = r.chain_seq - 1)
          INTO covered, link_hash
        FROM (
          SELECT (e ->> 0)::bigint AS lo, (e ->> 1)::bigint AS hi, e ->> 2 AS last_hash
          FROM public.audit_events p,
               jsonb_array_elements(p.detail -> 'ranges') AS e
          WHERE p.action = 'audit.retention_purge'
            AND p.chain_seq IS NOT NULL
            AND jsonb_typeof(p.detail -> 'ranges') = 'array'
            AND p.chain_seq > (e ->> 1)::bigint
        ) g
        WHERE g.lo >= prev_seq + 1 AND g.hi <= r.chain_seq - 1;
        IF covered <> r.chain_seq - prev_seq - 1 OR link_hash IS NULL THEN
          IF rules_from IS NOT NULL AND r.created_at < rules_from THEN
            -- Left by retention before it recorded its removals: count it and
            -- restart here. This row's link to the missing one is unknowable.
            earlier := earlier + 1;
            prev_hash := r.chain_hash;
            prev_seq := r.chain_seq;
            CONTINUE;
          END IF;
          RETURN QUERY SELECT n, r.chain_seq, gaps, earlier;
          RETURN;
        END IF;
        gaps := gaps + 1;
      END IF;
      expected := encode(
        sha256(
          convert_to(
            link_hash
              || '|' || r.chain_seq::text
              || '|' || COALESCE(r.user_id::text, '')
              || '|' || COALESCE(r.action, '')
              || '|' || COALESCE(r.resource_type, '')
              || '|' || COALESCE(r.resource_id::text, '')
              || '|' || COALESCE(r.resource_name, '')
              || '|' || COALESCE(r.detail::text, '{}'),
            'utf8'
          )
        ),
        'hex'
      );
      IF expected <> r.chain_hash THEN
        RETURN QUERY SELECT n, r.chain_seq, gaps, earlier;
        RETURN;
      END IF;
    END IF;
    prev_hash := r.chain_hash;
    prev_seq := r.chain_seq;
  END LOOP;
  RETURN QUERY SELECT n, NULL::bigint, gaps, earlier;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_chain_verify() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_chain_verify() TO authenticated, service_role;
