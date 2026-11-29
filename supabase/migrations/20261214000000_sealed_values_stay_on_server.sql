-- R560: a sealed value never leaves the server.
--
-- Three tables can be read by people who do not own the row: user_secrets (a
-- secret shared through IAM), catalog_sources (a shared catalog source) and
-- kb_sources (a shared knowledge base; sample sources too). The row's sealed
-- value, the envelope {ciphertext, iv, kid}, came along with it, and every
-- signed-in user could also write any envelope into a row of their own. The
-- server opened an envelope under whichever key its kid named. So someone a
-- secret was shared with, who may use it but never see it, could save its
-- envelope as a secret of their own and have it resolve, in plaintext, into
-- their own pipeline's environment; a shared catalog source's bucket keys and
-- a shared knowledge base's connector tokens the same way.
--
-- The app now opens a value only in its owner's rows (openEnvelope). This takes
-- the envelope out of reach in the first place: no browser role can read or
-- write these three columns. The server's role is untouched, and every other
-- column keeps exactly the rights it had.
--
-- Column rights are per column. A column added to one of these tables later
-- has none for a browser role until it is granted, so any migration that adds
-- one calls public.keep_sealed_column_on_server for that table again after
-- the ADD COLUMN. tests/unit/sealedColumns.test.ts holds later migrations to it.

CREATE OR REPLACE FUNCTION public.keep_sealed_column_on_server(tbl regclass, sealed name)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  r text;
  p text;
  readable text;
  writable text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = tbl AND attname = sealed AND attnum > 0 AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION '% has no column %', tbl, sealed;
  END IF;

  -- Every other column, by name; a generated one can be read but never written.
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum),
         string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) FILTER (WHERE a.attgenerated = '')
    INTO readable, writable
  FROM pg_attribute a
  WHERE a.attrelid = tbl AND a.attnum > 0 AND NOT a.attisdropped AND a.attname <> sealed;

  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);
    FOREACH p IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
      -- Only rights the role holds today, on the table or on any column: a role
      -- that could not insert before cannot after.
      IF has_any_column_privilege(r, tbl, p) THEN
        -- Revoking the table's right revokes it on every column too; the
        -- columns other than the sealed one get it back by name.
        EXECUTE format('REVOKE %s ON TABLE %s FROM %I', p, tbl, r);
        IF p = 'SELECT' AND readable IS NOT NULL THEN
          EXECUTE format('GRANT %s (%s) ON TABLE %s TO %I', p, readable, tbl, r);
        ELSIF p <> 'SELECT' AND writable IS NOT NULL THEN
          EXECUTE format('GRANT %s (%s) ON TABLE %s TO %I', p, writable, tbl, r);
        END IF;
      END IF;
      -- A grant made by another role is not this owner's to revoke, and would
      -- leave the column open while this migration said it was closed.
      IF has_column_privilege(r, tbl, sealed, p) THEN
        RAISE EXCEPTION '% can still % %.%: a grant this migration cannot revoke', r, p, tbl, sealed;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_sealed_column_on_server(regclass, name) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.keep_sealed_column_on_server(regclass, name) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.keep_sealed_column_on_server(regclass, name) FROM authenticated;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.keep_sealed_column_on_server(regclass, name) IS
  'R560: no browser role may read or write this table''s sealed column; every other column keeps its rights. Call again after adding a column to the table.';

-- The Settings page counts a person's knowledge base connectors by whether a
-- source holds credentials. A filter needs the right to read its column, so
-- the page reads this instead of the sealed one.
ALTER TABLE public.kb_sources
  ADD COLUMN IF NOT EXISTS holds_credentials boolean
  GENERATED ALWAYS AS (credentials IS NOT NULL) STORED;

SELECT public.keep_sealed_column_on_server('public.user_secrets', 'value');
SELECT public.keep_sealed_column_on_server('public.catalog_sources', 'credentials');
SELECT public.keep_sealed_column_on_server('public.kb_sources', 'credentials');
