-- Remote functions on the lakehouse (SQL round 6, 2026-12-14).
--
-- A remote function is a scalar function a statement calls by name, answered
-- by an HTTPS endpoint its owner registers: score_lead(company, employees)
-- sends the rows it is asked about, in batches, and reads one answer per row.
-- Only hosts an admin has listed may be called (remote_function_hosts below);
-- an empty list switches the feature off. src/utils/lakehouse/
-- remoteFunctions.server.ts says how a statement runs them.
--
-- Owner-read; written only by the server, which checks the name, the types,
-- the URL against the admin's list and the header against the owner's
-- secrets each time a function is saved. The header value is stored as the
-- secret reference the owner wrote ({{secret:NAME}}), never as a credential.
-- `user_id` (not owner_id) so the row-change audit names the owner when the
-- server writes it.

CREATE TABLE IF NOT EXISTS public.lakehouse_remote_functions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  params jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(params) = 'array' AND jsonb_array_length(params) BETWEEN 1 AND 16),
  returns text NOT NULL CHECK (length(returns) BETWEEN 1 AND 40),
  url text NOT NULL CHECK (url ~ '^https://' AND length(url) <= 2000),
  header_name text CHECK (header_name IS NULL OR header_name ~ '^[A-Za-z0-9-]{1,64}$'),
  header_value text CHECK (header_value IS NULL OR length(header_value) <= 500),
  batch_size integer NOT NULL DEFAULT 100 CHECK (batch_size BETWEEN 1 AND 1000),
  timeout_seconds integer NOT NULL DEFAULT 15 CHECK (timeout_seconds BETWEEN 1 AND 120),
  cache_hours integer NOT NULL DEFAULT 24 CHECK (cache_hours BETWEEN 0 AND 720),
  description text CHECK (description IS NULL OR length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

ALTER TABLE public.lakehouse_remote_functions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their remote functions" ON public.lakehouse_remote_functions;
CREATE POLICY "Owners read their remote functions" ON public.lakehouse_remote_functions
  FOR SELECT USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.lakehouse_remote_functions FROM anon, authenticated;

-- Who made, changed or removed a remote function, and when, and where it
-- sends rows: the URL and the header are watched as well as the name.
DROP TRIGGER IF EXISTS audit_lakehouse_remote_functions ON public.lakehouse_remote_functions;
CREATE TRIGGER audit_lakehouse_remote_functions
  AFTER INSERT OR DELETE OR UPDATE OF name, params, returns, url, header_name, header_value
  ON public.lakehouse_remote_functions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('lakehouse_remote_function');

COMMENT ON TABLE public.lakehouse_remote_functions IS
  'A user''s remote function: a scalar function a lakehouse statement calls by name, answered in batches by an HTTPS endpoint on the admin''s list of hosts.';

-- Instance settings, editable under Admin -> Developer runtime; NULL = env.
ALTER TABLE public.notebook_runtime_settings
  ADD COLUMN IF NOT EXISTS remote_function_hosts text,
  ADD COLUMN IF NOT EXISTS remote_function_max_rows_per_statement integer;
COMMENT ON COLUMN public.notebook_runtime_settings.remote_function_hosts IS
  'Hosts remote functions may call, separated by commas or spaces (*.example.com for its subdomains); NULL = env REMOTE_FUNCTION_HOSTS, then none: the feature is off.';
COMMENT ON COLUMN public.notebook_runtime_settings.remote_function_max_rows_per_statement IS
  'Values one SQL statement may send to remote functions (distinct inputs; cached answers are free); NULL = env REMOTE_FUNCTION_MAX_ROWS_PER_STATEMENT, then 1000.';
