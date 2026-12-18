-- Query history: each query's plan and a faster version of it, and a
-- retention setting of its own.
--
-- 1. HOW LONG QUERY HISTORY IS KEPT. The query log followed the trace rule
--    (trace_retention_days, 1-365). It now has its own: 7 days unless an
--    administrator chooses otherwise, from 1 to 90.
--
--      query_history_retention_days  days kept for what is written since
--                                    query_history_rules_from
--      query_history_rules_from      when this rule began; NULL once an
--                                    administrator applies it to earlier rows
--
--    An install's earlier choice carries over, within the new ceiling: an
--    install keeping traces 30 days keeps its query history 30 days. Rows
--    written before this migration keep the trace rule they were written
--    under, so the upgrade itself deletes nothing an install held; an
--    administrator can apply the new rule to them (Admin -> IAM -> Settings
--    -> Data retention).
--
-- 2. PLANS AND SUGGESTIONS. query_log_insights holds, for one logged query,
--    the plan its engine gave when someone asked for it, and the faster
--    version a model suggested with the check run on it. One row per query,
--    deleted with the query, so it follows the query's retention.
--
--    Like query_log, it is written by the server alone: the owner reads it,
--    and there is no client write policy. A plan says what tables a query
--    read and how; it is the owner's record, not something to edit.

-- ---------------------------------------------------------------------------
-- 1. Retention
-- ---------------------------------------------------------------------------

ALTER TABLE public.iam_settings
  ADD COLUMN IF NOT EXISTS query_history_retention_days integer,
  ADD COLUMN IF NOT EXISTS query_history_rules_from timestamptz;

UPDATE public.iam_settings
SET query_history_retention_days = LEAST(GREATEST(COALESCE(trace_retention_days, 7), 1), 90),
    query_history_rules_from = now()
WHERE query_history_retention_days IS NULL;

ALTER TABLE public.iam_settings
  ALTER COLUMN query_history_retention_days SET DEFAULT 7,
  ALTER COLUMN query_history_retention_days SET NOT NULL,
  ALTER COLUMN query_history_rules_from SET DEFAULT now();

ALTER TABLE public.iam_settings
  DROP CONSTRAINT IF EXISTS iam_settings_query_history_retention_days_check;
ALTER TABLE public.iam_settings
  ADD CONSTRAINT iam_settings_query_history_retention_days_check
    CHECK (query_history_retention_days BETWEEN 1 AND 90);

COMMENT ON COLUMN public.iam_settings.query_history_retention_days IS
  'Days to keep the query log (Query history) written since query_history_rules_from (1-90, default 7).';
COMMENT ON COLUMN public.iam_settings.query_history_rules_from IS
  'When the query history rule began. Rows written before it follow the trace rule they were written under; NULL = the rule applies to every row.';
COMMENT ON COLUMN public.iam_settings.trace_retention_days IS
  'Days to keep execution traces and swarm runs written since retention_rules_from (1-365, default 7). The query log has its own rule since 20261231010000.';

-- Anyone signed in may read how long their own history is kept: the page
-- says so above the list. Only the number, never the rest of iam_settings.
CREATE OR REPLACE FUNCTION public.query_history_retention_days()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.query_history_retention_days FROM public.iam_settings s LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.query_history_retention_days() FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.query_history_retention_days() TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Plans and suggestions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.query_log_insights (
  query_id uuid PRIMARY KEY REFERENCES public.query_log(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The engine's plan as text, and the figures read out of it.
  plan text CHECK (plan IS NULL OR char_length(plan) <= 120000),
  plan_figures jsonb CHECK (plan_figures IS NULL OR jsonb_typeof(plan_figures) = 'object'),
  -- What was run to get it, in words ("EXPLAIN ANALYZE on the Lakehouse").
  plan_how text CHECK (plan_how IS NULL OR char_length(plan_how) <= 300),
  explained_at timestamptz,
  -- {sql, changes: [{what, why}], note, model, cost_usd, check: {...}}
  suggestion jsonb CHECK (
    suggestion IS NULL
    OR (jsonb_typeof(suggestion) = 'object' AND pg_column_size(suggestion) <= 200000)
  ),
  suggested_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS query_log_insights_user_idx
  ON public.query_log_insights (user_id);

ALTER TABLE public.query_log_insights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their query insights" ON public.query_log_insights;
CREATE POLICY "Owners read their query insights"
  ON public.query_log_insights
  FOR SELECT
  USING (auth.uid() = user_id);

-- Prove the lock on apply, as for query_log: no client write policy.
DO $$
DECLARE
  n_write integer;
BEGIN
  SELECT count(*) INTO n_write FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'query_log_insights'
     AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL');
  IF n_write > 0 THEN
    RAISE EXCEPTION 'query_log_insights must have no client write policy (found %)', n_write;
  END IF;
END $$;
