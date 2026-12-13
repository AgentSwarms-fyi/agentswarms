-- R699: a statement run from the Lakehouse editor may take as long as it needs.
--
-- The editor ran every statement inside the page's request and interrupted it
-- at 60 s, a constant in the code, for a read and a write alike. Building a
-- large table with CREATE TABLE ... AS or INSERT ... SELECT took longer than
-- that and could not be done at all, and a request held open for minutes is
-- cut by any load balancer in front of the app anyway. A statement now runs on
-- the server on its own: the page waits a few seconds for a quick answer, then
-- checks on it until it ends. The row is how the page, on any worker, learns
-- how it ended, and how Cancel reaches the worker that runs it.
CREATE TABLE IF NOT EXISTS public.lakehouse_statement_runs (
  -- Chosen by the page, so Cancel works before the first reply arrives.
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sql text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('select', 'dml', 'ddl')),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled', 'lost')),
  -- The rows, for an answer that arrived after the page stopped waiting.
  result jsonb,
  error text,
  -- host:pid of the worker running it, and when that worker last said so.
  worker text,
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  cancel_requested boolean NOT NULL DEFAULT false,
  limit_seconds integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms integer
);

CREATE INDEX IF NOT EXISTS lakehouse_statement_runs_user_idx
  ON public.lakehouse_statement_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS lakehouse_statement_runs_live_idx
  ON public.lakehouse_statement_runs (user_id)
  WHERE status = 'running';

-- Owner-readable, server-written: the page reads its own runs through the
-- server, and only the server, holding the service role, writes them. A user
-- who could UPDATE a row could mark someone's statement finished, or set
-- cancel_requested on it.
ALTER TABLE public.lakehouse_statement_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read their own statement runs" ON public.lakehouse_statement_runs;
CREATE POLICY "Users read their own statement runs"
  ON public.lakehouse_statement_runs FOR SELECT
  USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE ON public.lakehouse_statement_runs FROM anon, authenticated;

COMMENT ON TABLE public.lakehouse_statement_runs IS
  'Statements run from the Lakehouse editor: one row each, written by the server, read by the page until the statement ends. Kept 7 days.';

-- How long the editor lets one statement run, set under Admin -> Developer
-- runtime -> Data platform. NULL = the environment, then the built-in value.
ALTER TABLE public.notebook_runtime_settings
  ADD COLUMN IF NOT EXISTS lakehouse_query_timeout_seconds integer,
  ADD COLUMN IF NOT EXISTS lakehouse_write_timeout_seconds integer;

ALTER TABLE public.notebook_runtime_settings
  DROP CONSTRAINT IF EXISTS notebook_runtime_settings_lakehouse_query_timeout_check,
  DROP CONSTRAINT IF EXISTS notebook_runtime_settings_lakehouse_write_timeout_check;
ALTER TABLE public.notebook_runtime_settings
  ADD CONSTRAINT notebook_runtime_settings_lakehouse_query_timeout_check
    CHECK (lakehouse_query_timeout_seconds IS NULL
      OR lakehouse_query_timeout_seconds BETWEEN 1 AND 86400),
  ADD CONSTRAINT notebook_runtime_settings_lakehouse_write_timeout_check
    CHECK (lakehouse_write_timeout_seconds IS NULL
      OR lakehouse_write_timeout_seconds BETWEEN 1 AND 86400);

COMMENT ON COLUMN public.notebook_runtime_settings.lakehouse_query_timeout_seconds IS
  'Longest a SELECT run from the Lakehouse editor may take, in seconds; NULL = env LAKEHOUSE_QUERY_TIMEOUT_SECONDS, then 600.';
COMMENT ON COLUMN public.notebook_runtime_settings.lakehouse_write_timeout_seconds IS
  'Longest a write (INSERT, CREATE TABLE ... AS, UPDATE, ...) run from the Lakehouse editor may take, in seconds; NULL = env LAKEHOUSE_WRITE_TIMEOUT_SECONDS, then 7200.';
