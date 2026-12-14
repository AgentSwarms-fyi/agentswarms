-- Your own SQL functions on the lakehouse (SQL round 5, 2026-12-13).
--
-- A function is a named expression over typed parameters, callable in its
-- owner's own lakehouse statements (the Query tab, SQL models, workflow SQL
-- steps). The server registers the ones a statement calls as temporary
-- macros on that statement's own connection; a body is checked on save to
-- read nothing but its parameters (src/lib/sqlFunctions.ts says why).
--
-- Owner-read; written only by the server, which checks the name, the
-- parameters and the body on the engine each time a function is saved.
-- `user_id` (not owner_id) so the row-change audit names the owner when the
-- server writes it.

CREATE TABLE IF NOT EXISTS public.lakehouse_functions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  params jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(params) = 'array' AND jsonb_array_length(params) <= 16),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  returns text CHECK (returns IS NULL OR length(returns) <= 40),
  description text CHECK (description IS NULL OR length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

ALTER TABLE public.lakehouse_functions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their SQL functions" ON public.lakehouse_functions;
CREATE POLICY "Owners read their SQL functions" ON public.lakehouse_functions
  FOR SELECT USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.lakehouse_functions FROM anon, authenticated;

-- Who made, changed or removed a function, and when: the same row-change
-- audit as the other things a user owns.
DROP TRIGGER IF EXISTS audit_lakehouse_functions ON public.lakehouse_functions;
CREATE TRIGGER audit_lakehouse_functions
  AFTER INSERT OR DELETE OR UPDATE OF name, params, body, returns
  ON public.lakehouse_functions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('lakehouse_function');

COMMENT ON TABLE public.lakehouse_functions IS
  'A user''s own SQL function: a named expression over typed parameters, registered as temporary macros on the owner''s statement connections. Bodies read nothing but their parameters.';
