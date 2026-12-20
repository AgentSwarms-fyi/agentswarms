-- The limit on running Lakehouse statements, counted and taken in one step.
--
-- FOUND BY TESTERS: eight statements sent together ran four where three are
-- allowed. The server counted the running ones and then added its own, and
-- statements arriving together all counted before any had added. One person's
-- starts now wait for each other, here, where every app container meets.
CREATE OR REPLACE FUNCTION public.start_lakehouse_statement(
  p_id uuid,
  p_user_id uuid,
  p_sql text,
  p_kind text,
  p_worker text,
  p_limit_seconds integer,
  p_max_running integer,
  p_lost_after_seconds integer
) RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_running integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('lakehouse_statement:' || p_user_id::text, 0));
  -- A statement whose worker has gone quiet is not running.
  SELECT count(*) INTO v_running
  FROM public.lakehouse_statement_runs
  WHERE user_id = p_user_id
    AND status = 'running'
    AND heartbeat_at > now() - make_interval(secs => p_lost_after_seconds);
  IF v_running >= p_max_running THEN
    RETURN v_running;
  END IF;
  INSERT INTO public.lakehouse_statement_runs
    (id, user_id, sql, kind, status, worker, heartbeat_at, limit_seconds)
  VALUES (p_id, p_user_id, p_sql, p_kind, 'running', p_worker, now(), p_limit_seconds);
  RETURN -1;
END;
$$;

REVOKE ALL ON FUNCTION public.start_lakehouse_statement(uuid, uuid, text, text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_lakehouse_statement(uuid, uuid, text, text, text, integer, integer, integer) TO service_role;

COMMENT ON FUNCTION public.start_lakehouse_statement(uuid, uuid, text, text, text, integer, integer, integer) IS
  'Record a Lakehouse statement as running unless the person already runs the most allowed. -1 when recorded, else how many run. Service role only.';
