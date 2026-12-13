-- R701: a statement stopped on purpose is recorded as stopped, not failed.
--
-- The query log knew two endings, ok and error. Since R699 a Lakehouse Query
-- tab statement can be cancelled, or stopped at its time limit, and both were
-- filed as errors: History badged a Cancel "error" and the Query history page
-- counted it under Failed. Two more endings:
--
--   cancelled  someone pressed Cancel
--   timeout    the statement reached its time limit
--
-- Failed (query_log_summary's count, and the page's Failed only filter) stays
-- status = 'error': a statement you stopped did not fail.
--
-- Until this is applied the server records those two as 'error', as before.

ALTER TABLE public.query_log DROP CONSTRAINT IF EXISTS query_log_status_check;
ALTER TABLE public.query_log
  ADD CONSTRAINT query_log_status_check
  CHECK (status IN ('ok', 'error', 'cancelled', 'timeout'));
