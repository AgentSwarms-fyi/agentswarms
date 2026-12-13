-- Retention in one place: traces 7 days and audit events 30 days by default,
-- each up to a year, for records written from now on. Records already written
-- keep the rule they were written under.
--
-- WHY THE SPLIT. Until now traces were kept for ever by default (0) and audit
-- events for 365 days. Moving an existing install to the new defaults in one
-- step would delete most of its history on the first maintenance pass after
-- the upgrade. Instead the install takes the new rule for what it writes from
-- today, and what it already holds keeps the earlier one:
--
--   retention_rules_from           when the current rules began (this upgrade,
--                                  or the install itself on a new instance)
--   earlier_trace_retention_days   the trace rule for records written before
--                                  then: 0 = kept until deleted
--   earlier_audit_retention_days   the audit rule for records written before
--
-- An admin can apply the current rule to the earlier records too (Admin →
-- IAM → Settings → Data retention); that sets the earlier column to NULL.
--
-- A rule an admin chose stays chosen: only the old defaults (traces 0, audit
-- 365) move to the new ones, and a trace window over the new one-year ceiling
-- is brought down to 365 for new records (the earlier column keeps the longer
-- value for what was written under it).

ALTER TABLE public.iam_settings
  ADD COLUMN IF NOT EXISTS retention_rules_from timestamptz,
  ADD COLUMN IF NOT EXISTS earlier_trace_retention_days integer,
  ADD COLUMN IF NOT EXISTS earlier_audit_retention_days integer;

UPDATE public.iam_settings
SET retention_rules_from = now(),
    earlier_trace_retention_days = trace_retention_days,
    earlier_audit_retention_days = audit_retention_days
WHERE retention_rules_from IS NULL;

ALTER TABLE public.iam_settings
  DROP CONSTRAINT IF EXISTS iam_settings_trace_retention_days_check;
UPDATE public.iam_settings SET trace_retention_days = 7 WHERE trace_retention_days = 0;
UPDATE public.iam_settings SET trace_retention_days = 365 WHERE trace_retention_days > 365;
UPDATE public.iam_settings SET audit_retention_days = 30 WHERE audit_retention_days = 365;

ALTER TABLE public.iam_settings
  ALTER COLUMN trace_retention_days SET DEFAULT 7,
  ALTER COLUMN audit_retention_days SET DEFAULT 30,
  ALTER COLUMN retention_rules_from SET DEFAULT now(),
  ADD CONSTRAINT iam_settings_trace_retention_days_check
    CHECK (trace_retention_days BETWEEN 1 AND 365),
  ADD CONSTRAINT iam_settings_earlier_trace_retention_days_check
    CHECK (earlier_trace_retention_days IS NULL OR earlier_trace_retention_days BETWEEN 0 AND 3650),
  ADD CONSTRAINT iam_settings_earlier_audit_retention_days_check
    CHECK (earlier_audit_retention_days IS NULL OR earlier_audit_retention_days BETWEEN 1 AND 365);

COMMENT ON COLUMN public.iam_settings.trace_retention_days IS
  'Days to keep execution traces, swarm runs and the query log written since retention_rules_from (1-365, default 7).';
COMMENT ON COLUMN public.iam_settings.audit_retention_days IS
  'Days to keep audit events written since retention_rules_from (1-365, default 30).';
COMMENT ON COLUMN public.iam_settings.retention_rules_from IS
  'When the current retention rules began. Records written before it follow the earlier_* rules.';
COMMENT ON COLUMN public.iam_settings.earlier_trace_retention_days IS
  'Trace rule for records written before retention_rules_from: 0 = kept until deleted, NULL = the current rule applies to them too.';
COMMENT ON COLUMN public.iam_settings.earlier_audit_retention_days IS
  'Audit rule for records written before retention_rules_from; NULL = the current rule applies to them too.';

-- ---------------------------------------------------------------------------
-- The audit chain across what retention removes.
--
-- The chain (20260762000000) is verified link by link from the oldest
-- remaining event, and a gap in chain_seq was reported as a deleted row. That
-- held while retention only ever removed the oldest events. It no longer does:
-- with the earlier rule above, events written after this upgrade expire
-- (30 days) while events written before it are still kept (365 days), and
-- events behind an answer are held for the provenance floor (183 days) while
-- their neighbours expire. Each of those leaves a gap in the middle.
--
-- So retention now records what it removes, in the chain itself: the purge
-- deletes and writes one 'audit.retention_purge' event in the same
-- transaction, under the chain's lock. Its detail lists every run of removed
-- sequence numbers with the hash of the last event in the run:
--
--   {"removed": 1234, "ranges": [[lo, hi, "<chain_hash of hi>"], ...], ...}
--
-- The verifier accepts a gap only when recorded runs cover every missing
-- number, and checks the event after the gap against the recorded hash, so
-- the link still holds. A gap nobody recorded is still a break.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.audit_purge_events(_ids uuid[], _reason jsonb DEFAULT '{}'::jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  removed integer;
  ranges jsonb;
BEGIN
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN
    RETURN 0;
  END IF;
  -- The chain's own lock: no event can be chained between the delete and the
  -- record of it.
  PERFORM pg_advisory_xact_lock(hashtext('audit_events_chain'));
  WITH gone AS (
    DELETE FROM public.audit_events
    WHERE id = ANY(_ids)
    RETURNING chain_seq, chain_hash
  ), chained AS (
    SELECT chain_seq, chain_hash,
           chain_seq - row_number() OVER (ORDER BY chain_seq) AS run
    FROM gone
    WHERE chain_seq IS NOT NULL
  ), runs AS (
    SELECT min(chain_seq) AS lo,
           max(chain_seq) AS hi,
           (array_agg(chain_hash ORDER BY chain_seq DESC))[1] AS last_hash
    FROM chained
    GROUP BY run
  )
  SELECT (SELECT count(*)::integer FROM gone),
         (SELECT COALESCE(jsonb_agg(jsonb_build_array(lo, hi, last_hash) ORDER BY lo), '[]'::jsonb)
            FROM runs)
  INTO removed, ranges;

  IF jsonb_array_length(ranges) > 0 THEN
    INSERT INTO public.audit_events (user_id, action, resource_type, resource_name, detail)
    VALUES (
      NULL,
      'audit.retention_purge',
      'audit_events',
      removed::text || CASE WHEN removed = 1 THEN ' event' ELSE ' events' END || ' past retention',
      COALESCE(_reason, '{}'::jsonb) || jsonb_build_object('removed', removed, 'ranges', ranges)
    );
  END IF;
  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_purge_events(uuid[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_purge_events(uuid[], jsonb) TO service_role;

-- The verifier, now reading recorded gaps. The result gains retention_gaps:
-- how many gaps it crossed on retention's record. A changed result type
-- needs DROP, then the grants of 20261110000000 again.
DROP FUNCTION IF EXISTS public.audit_chain_verify();

CREATE FUNCTION public.audit_chain_verify()
RETURNS TABLE (checked bigint, first_broken_seq bigint, retention_gaps bigint)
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
  n bigint := 0;
  gaps bigint := 0;
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'audit_chain_verify is superadmin-only';
  END IF;
  FOR r IN
    SELECT * FROM public.audit_events WHERE chain_seq IS NOT NULL ORDER BY chain_seq ASC
  LOOP
    n := n + 1;
    IF prev_seq IS NOT NULL THEN
      link_hash := prev_hash;
      IF r.chain_seq <> prev_seq + 1 THEN
        -- A gap is a deleted row. It holds only when retention recorded every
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
          RETURN QUERY SELECT n, r.chain_seq, gaps;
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
        RETURN QUERY SELECT n, r.chain_seq, gaps;
        RETURN;
      END IF;
    END IF;
    prev_hash := r.chain_hash;
    prev_seq := r.chain_seq;
  END LOOP;
  RETURN QUERY SELECT n, NULL::bigint, gaps;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_chain_verify() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_chain_verify() TO authenticated, service_role;
