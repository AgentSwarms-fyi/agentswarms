-- SQL models that keep their table between builds, and models kept fresh
-- (SQL round 3, 2026-12-13).
--
-- Two new materializations (src/lib/sqlModelIncremental.ts):
--   incremental  the first build makes the table; later builds add or MERGE
--                only the rows that may be new (unique_key, updated_column,
--                lookback_hours for rows that arrive late)
--   history      every version of each key, with valid_from, valid_to and
--                is_current (unique_key, updated_column for when a version began)
--
-- And one new schedule:
--   fresh        check every fresh_within_minutes whether any table the model
--                reads has changed since its last build (built_at_snapshot),
--                and build only then
--
-- Existing models are unchanged: their materialization and schedule stay, and
-- the new columns default to "not used".

ALTER TABLE public.sql_models DROP CONSTRAINT IF EXISTS sql_models_materialization_check;
ALTER TABLE public.sql_models
  ADD CONSTRAINT sql_models_materialization_check
  CHECK (materialization IN ('table', 'view', 'incremental', 'history'));

ALTER TABLE public.sql_models DROP CONSTRAINT IF EXISTS sql_models_schedule_check;
ALTER TABLE public.sql_models
  ADD CONSTRAINT sql_models_schedule_check
  CHECK (schedule IN ('manual', 'hourly', 'daily', 'weekly', 'cron', 'fresh'));

ALTER TABLE public.sql_models
  ADD COLUMN IF NOT EXISTS unique_key text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS updated_column text,
  ADD COLUMN IF NOT EXISTS lookback_hours integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fresh_within_minutes integer,
  ADD COLUMN IF NOT EXISTS built_at_snapshot bigint;

ALTER TABLE public.sql_models DROP CONSTRAINT IF EXISTS sql_models_lookback_hours_check;
ALTER TABLE public.sql_models
  ADD CONSTRAINT sql_models_lookback_hours_check CHECK (lookback_hours BETWEEN 0 AND 8760);

ALTER TABLE public.sql_models DROP CONSTRAINT IF EXISTS sql_models_fresh_within_minutes_check;
ALTER TABLE public.sql_models
  ADD CONSTRAINT sql_models_fresh_within_minutes_check
  CHECK (fresh_within_minutes IS NULL OR fresh_within_minutes BETWEEN 5 AND 1440);

ALTER TABLE public.sql_models DROP CONSTRAINT IF EXISTS sql_models_updated_column_check;
ALTER TABLE public.sql_models
  ADD CONSTRAINT sql_models_updated_column_check
  CHECK (updated_column IS NULL OR updated_column ~ '^[A-Za-z_][A-Za-z0-9_]{0,62}$');

COMMENT ON COLUMN public.sql_models.unique_key IS
  'incremental/history: the columns that identify a row.';
COMMENT ON COLUMN public.sql_models.updated_column IS
  'incremental/history: a DATE/TIMESTAMP/TIMESTAMPTZ column saying when a row last changed.';
COMMENT ON COLUMN public.sql_models.lookback_hours IS
  'incremental: hours before the newest loaded row to read again, so late rows are taken.';
COMMENT ON COLUMN public.sql_models.fresh_within_minutes IS
  'schedule fresh: how often to check whether anything the model reads has changed.';
COMMENT ON COLUMN public.sql_models.built_at_snapshot IS
  'The lakehouse snapshot the last successful build read; a fresh model builds when an upstream table has a newer one.';

-- What a build writes depends on the key, the updated-at column and the
-- lookback too: changing them after a build is an edit the page should show
-- (20260921000000 watched the SQL, target, materialization and tests).
CREATE OR REPLACE FUNCTION public.sql_model_mark_edited()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.sql             IS DISTINCT FROM OLD.sql
  OR NEW.schema_name     IS DISTINCT FROM OLD.schema_name
  OR NEW.name            IS DISTINCT FROM OLD.name
  OR NEW.materialization IS DISTINCT FROM OLD.materialization
  OR NEW.tests           IS DISTINCT FROM OLD.tests
  OR NEW.unique_key      IS DISTINCT FROM OLD.unique_key
  OR NEW.updated_column  IS DISTINCT FROM OLD.updated_column
  OR NEW.lookback_hours  IS DISTINCT FROM OLD.lookback_hours
  THEN
    NEW.definition_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;
