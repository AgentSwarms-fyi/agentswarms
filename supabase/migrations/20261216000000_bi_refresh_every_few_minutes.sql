-- R576: a dashboard can refresh every 5, 15 or 30 minutes, as well as
-- hourly, daily or weekly.
--
-- Hourly was the most often a schedule could run, so a dashboard over a table
-- that fills all day was up to an hour behind it. The scheduler pass already
-- runs once a minute (R564); only the cadence check stood in the way.
--
-- The check is replaced by finding it, not by its name: an inline CHECK takes
-- a generated name, and dropping a name that is not there would leave the old
-- check in place and refuse every new value. Widening it is additive: every
-- existing row keeps a value the new check allows.

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.bi_schedules'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%cadence%'
  LOOP
    EXECUTE format('ALTER TABLE public.bi_schedules DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.bi_schedules
  ADD CONSTRAINT bi_schedules_cadence_check
  CHECK (cadence IN ('5min', '15min', '30min', 'hourly', 'daily', 'weekly'));
