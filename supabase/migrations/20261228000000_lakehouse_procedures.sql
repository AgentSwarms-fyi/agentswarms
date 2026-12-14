-- Procedures on the lakehouse (SQL round 5, 2026-12-13).
--
-- A procedure is several lakehouse statements saved under one name, with
-- typed parameters, run as one with CALL name(values): on one connection, in
-- one transaction, each statement through the same checks as a statement in
-- the Query tab; if any fails, none is applied (src/lib/sqlProcedures.ts,
-- src/utils/lakehouse/procedures.server.ts).
--
-- Owner-read; written only by the server, which checks the name, the
-- parameters and each statement's shape when a procedure is saved.
-- `user_id` (not owner_id) so the row-change audit names the owner when the
-- server writes it.

CREATE TABLE IF NOT EXISTS public.lakehouse_procedures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  params jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(params) = 'array' AND jsonb_array_length(params) <= 16),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 20000),
  description text CHECK (description IS NULL OR length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

ALTER TABLE public.lakehouse_procedures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their procedures" ON public.lakehouse_procedures;
CREATE POLICY "Owners read their procedures" ON public.lakehouse_procedures
  FOR SELECT USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.lakehouse_procedures FROM anon, authenticated;

DROP TRIGGER IF EXISTS audit_lakehouse_procedures ON public.lakehouse_procedures;
CREATE TRIGGER audit_lakehouse_procedures
  AFTER INSERT OR DELETE OR UPDATE OF name, params, body
  ON public.lakehouse_procedures
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('lakehouse_procedure');

COMMENT ON TABLE public.lakehouse_procedures IS
  'A user''s procedure: lakehouse statements with typed $parameters, run with CALL as one transaction, each statement checked as in the Query tab.';
