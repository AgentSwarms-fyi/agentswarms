-- What a query ran for, down to the thing: the dashboard, and the widget on it.
--
-- query_log.via says a query was run for a dashboard; nothing said WHICH one,
-- or which widget, so a slow query could not lead back to the widget that ran
-- it and a dashboard could not show what its own queries cost. Two columns,
-- written by the same server writer as the rest of the row:
--
--   source_id     the dashboard the query ran for (its id); null for a query
--                 that ran for nothing in particular (the workbench, an agent)
--   source_item   the widget on it; null for a query the dashboard ran as a
--                 whole (an alert's exact value)
--
-- There is no foreign key: the row is a record of what ran, kept for the
-- query history's own window, and outlives an edit that removes the widget.
-- A writer on an install without this migration leaves both out and the row
-- lands as before (src/utils/queryLog/record.server.ts).

ALTER TABLE public.query_log
  ADD COLUMN IF NOT EXISTS source_id uuid,
  ADD COLUMN IF NOT EXISTS source_item text;

ALTER TABLE public.query_log DROP CONSTRAINT IF EXISTS query_log_source_item_check;
ALTER TABLE public.query_log
  ADD CONSTRAINT query_log_source_item_check
  CHECK (
    source_item IS NULL
    OR (source_id IS NOT NULL AND char_length(source_item) BETWEEN 1 AND 80)
  );

COMMENT ON COLUMN public.query_log.source_id IS
  'The dashboard the query ran for, when it ran for one.';
COMMENT ON COLUMN public.query_log.source_item IS
  'The widget on that dashboard; null for a query run for the dashboard as a whole.';

-- The dashboard's Query performance panel reads one dashboard's queries of
-- one owner over the history's window.
CREATE INDEX IF NOT EXISTS query_log_user_source_idx
  ON public.query_log (user_id, source_id, created_at DESC)
  WHERE source_id IS NOT NULL;

-- One line per widget: how often it ran, its typical and slowest time, what
-- it read, and its latest query (the latest that finished, else the latest),
-- for the panel to open. The caller's own rows only: SECURITY INVOKER, so RLS
-- holds, and the user_id filter says so again.
CREATE OR REPLACE FUNCTION public.query_log_by_source(p_source uuid, p_since timestamptz)
RETURNS TABLE (
  item text,
  queries bigint,
  failed bigint,
  typical_ms numeric,
  slowest_ms integer,
  bytes_scanned numeric,
  cost_usd numeric,
  latest_id uuid,
  latest_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT q.source_item,
         count(*),
         count(*) FILTER (WHERE q.status <> 'ok'),
         round(percentile_cont(0.5) WITHIN GROUP (ORDER BY q.duration_ms)::numeric),
         max(q.duration_ms),
         coalesce(sum(q.bytes_scanned), 0),
         coalesce(sum(q.cost_usd), 0),
         (array_agg(q.id ORDER BY (q.status = 'ok') DESC, q.created_at DESC))[1],
         max(q.created_at)
    FROM public.query_log q
   WHERE q.user_id = auth.uid()
     AND q.source_id = p_source
     AND q.created_at >= p_since
   GROUP BY q.source_item;
$$;

REVOKE EXECUTE ON FUNCTION public.query_log_by_source(uuid, timestamptz) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.query_log_by_source(uuid, timestamptz) TO authenticated;

-- The table's lock is unchanged: one SELECT policy and no client write policy.
DO $$
DECLARE
  n_write integer;
BEGIN
  SELECT count(*) INTO n_write FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'query_log'
     AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL');
  IF n_write > 0 THEN
    RAISE EXCEPTION 'query_log must have no client write policy (found %)', n_write;
  END IF;
END $$;
