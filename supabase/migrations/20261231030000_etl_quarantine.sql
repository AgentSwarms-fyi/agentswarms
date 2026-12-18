-- Stream messages a pipeline could not read, set aside instead of lost.
--
-- A Kafka, Kinesis or Pub/Sub source node whose "unreadable messages" setting
-- is Quarantine writes each message it cannot turn into a row here, and the
-- run goes on. Unreadable means: not in the schema registry's wire format, a
-- schema id the registry does not have, a payload that does not decode with
-- its schema, JSON that fails its JSON Schema, or (for a JSON node) text that
-- is not JSON.
--
-- The sandbox posts them to the app BEFORE the run loads anything; the app
-- writes them here. A post that fails stops the run, so the source position
-- does not move past a message kept nowhere, and the next run reads it again.
-- One row per (pipeline, node, position), so reading a message twice never
-- keeps it twice.
--
-- The message itself (up to 16 KB of its bytes, base64) and its key are
-- sealed by the app under the owner's user key, as an inbox notification is
-- (R450): `message` holds the sealed JSON, or NULL when the key could not be
-- had, and `reason` then says so. The reason names the rule the message broke
-- and its schema id, never a value from it.
--
-- Read and deleted by the owner; written by the server alone. Kept 30 days,
-- then purged by the scheduler (purge_expired_etl_quarantine).

CREATE TABLE IF NOT EXISTS public.etl_quarantine (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id uuid NOT NULL REFERENCES public.etl_pipelines(id) ON DELETE CASCADE,
  run_id uuid REFERENCES public.etl_runs(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 64),
  -- The topic, stream or subscription it came from.
  source text CHECK (source IS NULL OR char_length(source) <= 512),
  -- Where in it: p<partition>@<offset> (Kafka), <shard>@<sequence> (Kinesis),
  -- the message id (Pub/Sub).
  position text NOT NULL CHECK (char_length(position) BETWEEN 1 AND 256),
  message_time timestamptz,
  schema_id integer,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 600),
  -- {"payload": <base64>, "key": <text>}, sealed; NULL when it could not be.
  message jsonb,
  payload_bytes integer NOT NULL DEFAULT 0 CHECK (payload_bytes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT etl_quarantine_position_key UNIQUE (pipeline_id, node_id, position)
);

CREATE INDEX IF NOT EXISTS etl_quarantine_pipeline_created_idx
  ON public.etl_quarantine (pipeline_id, created_at DESC);
CREATE INDEX IF NOT EXISTS etl_quarantine_user_idx
  ON public.etl_quarantine (user_id);
CREATE INDEX IF NOT EXISTS etl_quarantine_run_idx
  ON public.etl_quarantine (run_id);
CREATE INDEX IF NOT EXISTS etl_quarantine_created_idx
  ON public.etl_quarantine (created_at);

ALTER TABLE public.etl_quarantine ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their quarantined messages" ON public.etl_quarantine;
CREATE POLICY "Owners read their quarantined messages"
  ON public.etl_quarantine FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Owners delete their quarantined messages" ON public.etl_quarantine;
CREATE POLICY "Owners delete their quarantined messages"
  ON public.etl_quarantine FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- No INSERT or UPDATE policy: only the server writes, after checking the
-- run's own session token, and nothing edits a quarantined message.
REVOKE INSERT, UPDATE ON public.etl_quarantine FROM anon, authenticated;

COMMENT ON TABLE public.etl_quarantine IS
  'Stream messages a pipeline could not read, set aside with the reason (20261231030000). Message and key sealed under the owner''s key. Kept 30 days.';

CREATE OR REPLACE FUNCTION public.purge_expired_etl_quarantine()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.etl_quarantine q WHERE q.created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_etl_quarantine() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_etl_quarantine() TO service_role;
