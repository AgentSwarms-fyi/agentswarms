-- Start a workflow when a change feed has new rows (SQL round 4, 2026-12-13).
--
-- A workflow can name one of its owner's change feeds
-- (lakehouse_change_feeds, 20261224000000) and how often to look. The sweep
-- checks each due workflow: if the feed has changes waiting, it starts a run;
-- the run's SQL step reads changes(feed => '…') in a write, which moves the
-- feed on in the same transaction. A feed nobody consumes stays waiting, so
-- the workflow runs at every check: by design, as a cron would.

ALTER TABLE public.workflows
  -- {feed: "<feed name>", everyMinutes: int}, or NULL for none. Validated by
  -- the app at save (the feed must be the owner's); the shape is checked here
  -- too, so a write that bypassed the app cannot leave something the sweep
  -- misreads.
  ADD COLUMN IF NOT EXISTS feed_trigger jsonb
    CHECK (
      feed_trigger IS NULL OR (
        jsonb_typeof(feed_trigger) = 'object'
        AND jsonb_typeof(feed_trigger -> 'feed') = 'string'
        AND jsonb_typeof(feed_trigger -> 'everyMinutes') = 'number'
      )
    ),
  -- When the sweep looks next. Claimed with a conditional UPDATE, so two
  -- replicas cannot both start a run from one check.
  ADD COLUMN IF NOT EXISTS feed_next_check_at timestamptz,
  -- The last check and what came of it ({at, waiting, started, run_id?,
  -- reason?}), so "why did it not start?" has an answer on the page.
  ADD COLUMN IF NOT EXISTS feed_last jsonb;

COMMENT ON COLUMN public.workflows.feed_trigger IS
  'A change feed that starts this workflow when it has new rows, and how often to look (SQL round 4).';

CREATE INDEX IF NOT EXISTS idx_workflows_feed_trigger
  ON public.workflows(feed_next_check_at)
  WHERE feed_trigger IS NOT NULL;

ALTER TABLE public.workflow_runs DROP CONSTRAINT IF EXISTS workflow_runs_trigger_check;
ALTER TABLE public.workflow_runs
  ADD CONSTRAINT workflow_runs_trigger_check
  CHECK (trigger IN ('manual', 'schedule', 'api', 'workflow', 'rerun', 'alert', 'change_feed'));

-- What starts a workflow is watched by the row-change audit, as the schedule
-- and the alert trigger are (20261206000000); the bookkeeping columns are not.
DROP TRIGGER IF EXISTS audit_workflows ON public.workflows;
CREATE TRIGGER audit_workflows
  AFTER INSERT OR DELETE OR UPDATE OF name, graph, schedule, is_active, cron_expr, timezone, alert_trigger, feed_trigger
  ON public.workflows
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('workflow');
