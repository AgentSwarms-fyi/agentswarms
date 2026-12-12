-- R690: an upload into the lakehouse may now be 1 GB by default (it was 50 MB).
-- First written as 20261218000000, which 20261218000000_notebook_title_max_length
-- also took; a database records one migration per version, so it moved here.
-- Running it twice changes nothing.
-- Before R550 the Admin -> Developer runtime form saved every field it showed,
-- so an install whose admin ever saved it holds the old default, 50, as if an
-- administrator had chosen it, and the new default never applies there.
-- FOUND IN THE UI TEST: 8080 refused a 712 MB file at "at most 50 MB here".
-- A stored 50 is the old default: clear it, so the server's value applies
-- (LAKEHOUSE_UPLOAD_MAX_MB, then 1024). Any other stored value was chosen and stays.
UPDATE public.notebook_runtime_settings
   SET sheets_upload_max_mb = NULL
 WHERE sheets_upload_max_mb = 50;

COMMENT ON COLUMN public.notebook_runtime_settings.sheets_upload_max_mb IS
  'Largest file (MB) one upload brings into a new lakehouse table, from Sheets, the Lakehouse page or the Data Catalog; NULL = env LAKEHOUSE_UPLOAD_MAX_MB (formerly SHEETS_UPLOAD_MAX_MB), then 1024.';
