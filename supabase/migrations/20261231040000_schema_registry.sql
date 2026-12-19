-- The built-in schema registry: registries, the schemas in them (a
-- registry API's "subjects"), and each schema's versions.
--
-- A version is checked before it is kept: its definition is read, and it
-- must be compatible with the versions before it under the schema's mode.
-- That check is the application's (src/utils/schemaRegistry), so every write
-- goes through the server; people read through row-level security as the
-- owner, or through a share (iam_resource_grants, type 'schema_registry').
--
-- A version the check refused is kept too, as status 'failed' with its
-- reason and no version number, once per distinct definition (attempts
-- counts the repeats), at most 50 per schema.
--
-- Ids: global_id is the number a message's header carries (the Confluent
-- wire format's 4-byte schema id). One definition registered under two
-- schemas of a registry has one id, as a registry API's clients expect.

CREATE TABLE IF NOT EXISTS public.schema_registries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  default_compatibility text NOT NULL DEFAULT 'BACKWARD' CHECK (
    default_compatibility IN (
      'BACKWARD', 'BACKWARD_TRANSITIVE', 'FORWARD', 'FORWARD_TRANSITIVE',
      'FULL', 'FULL_TRANSITIVE', 'NONE'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE IF NOT EXISTS public.schema_registry_schemas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registry_id uuid NOT NULL REFERENCES public.schema_registries(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255 AND name !~ '[[:cntrl:]]'),
  format text NOT NULL CHECK (format IN ('AVRO', 'PROTOBUF', 'JSON')),
  compatibility text NOT NULL DEFAULT 'BACKWARD' CHECK (
    compatibility IN (
      'BACKWARD', 'BACKWARD_TRANSITIVE', 'FORWARD', 'FORWARD_TRANSITIVE',
      'FULL', 'FULL_TRANSITIVE', 'NONE'
    )
  ),
  -- "Disabled": no new versions; the ones there are stay readable.
  read_only boolean NOT NULL DEFAULT false,
  -- The version the "all versions" modes compare from.
  checkpoint integer NOT NULL DEFAULT 1 CHECK (checkpoint >= 1),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (registry_id, name)
);

CREATE SEQUENCE IF NOT EXISTS public.schema_registry_ids AS bigint START 1;

CREATE TABLE IF NOT EXISTS public.schema_registry_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schema_id uuid NOT NULL REFERENCES public.schema_registry_schemas(id) ON DELETE CASCADE,
  registry_id uuid NOT NULL REFERENCES public.schema_registries(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('available', 'failed')),
  version integer CHECK (version >= 1),
  global_id bigint,
  definition text NOT NULL CHECK (octet_length(definition) <= 200000),
  -- [{name, subject, version}], as the registry API takes them.
  refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(refs) = 'array'),
  fingerprint text NOT NULL,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 8000),
  attempts integer NOT NULL DEFAULT 1,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_via text NOT NULL DEFAULT 'page' CHECK (created_via IN ('page', 'api')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz NOT NULL DEFAULT now(),
  -- Set by the registry API's soft delete; a permanent delete removes the row.
  deleted_at timestamptz,
  CHECK ((status = 'available') = (version IS NOT NULL AND global_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS schema_registry_versions_number
  ON public.schema_registry_versions (schema_id, version) WHERE version IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS schema_registry_versions_failed_once
  ON public.schema_registry_versions (schema_id, fingerprint) WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS schema_registry_versions_global
  ON public.schema_registry_versions (registry_id, global_id) WHERE global_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schema_registry_versions_fingerprint
  ON public.schema_registry_versions (registry_id, fingerprint) WHERE status = 'available';
CREATE INDEX IF NOT EXISTS schema_registry_schemas_registry
  ON public.schema_registry_schemas (registry_id);

-- ── Who reads ───────────────────────────────────────────────────────────────
ALTER TABLE public.schema_registries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_registry_schemas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_registry_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners and shared readers see a registry" ON public.schema_registries;
CREATE POLICY "Owners and shared readers see a registry" ON public.schema_registries
  FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    OR public.has_resource_access('schema_registry', id, (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Owners and shared readers see its schemas" ON public.schema_registry_schemas;
CREATE POLICY "Owners and shared readers see its schemas" ON public.schema_registry_schemas
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.schema_registries r
      WHERE r.id = registry_id
        AND (
          r.user_id = (SELECT auth.uid())
          OR public.has_resource_access('schema_registry', r.id, (SELECT auth.uid()))
        )
    )
  );

DROP POLICY IF EXISTS "Owners and shared readers see its versions" ON public.schema_registry_versions;
CREATE POLICY "Owners and shared readers see its versions" ON public.schema_registry_versions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.schema_registries r
      WHERE r.id = registry_id
        AND (
          r.user_id = (SELECT auth.uid())
          OR public.has_resource_access('schema_registry', r.id, (SELECT auth.uid()))
        )
    )
  );

-- Writes are the server's: a version is kept only after its check.
REVOKE INSERT, UPDATE, DELETE ON public.schema_registries FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.schema_registry_schemas FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.schema_registry_versions FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.schema_registry_ids FROM anon, authenticated;

-- ── Keeping a version ───────────────────────────────────────────────────────
-- The next number, taken under the schema's lock: a second writer that
-- checked against the same versions gets 'schema_registry_conflict' and
-- checks again. The id is the one this definition already has in the
-- registry, or a new one.
CREATE OR REPLACE FUNCTION public.schema_registry_add_version(
  p_schema_id uuid,
  p_expected_latest integer,
  p_definition text,
  p_refs jsonb,
  p_fingerprint text,
  p_metadata jsonb,
  p_created_by uuid,
  p_created_via text
) RETURNS public.schema_registry_versions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_registry uuid;
  v_latest integer;
  v_gid bigint;
  v_row public.schema_registry_versions;
BEGIN
  SELECT registry_id INTO v_registry
    FROM public.schema_registry_schemas WHERE id = p_schema_id FOR UPDATE;
  IF v_registry IS NULL THEN
    RAISE EXCEPTION 'schema_registry_missing' USING ERRCODE = 'P0002';
  END IF;
  SELECT coalesce(max(version), 0) INTO v_latest
    FROM public.schema_registry_versions WHERE schema_id = p_schema_id;
  IF v_latest <> p_expected_latest THEN
    RAISE EXCEPTION 'schema_registry_conflict' USING ERRCODE = '40001';
  END IF;
  SELECT global_id INTO v_gid
    FROM public.schema_registry_versions
    WHERE registry_id = v_registry AND fingerprint = p_fingerprint AND status = 'available'
    ORDER BY created_at LIMIT 1;
  IF v_gid IS NULL THEN
    v_gid := nextval('public.schema_registry_ids');
  END IF;
  -- A failed attempt with the same text is now a version: it goes.
  DELETE FROM public.schema_registry_versions
    WHERE schema_id = p_schema_id AND status = 'failed' AND fingerprint = p_fingerprint;
  INSERT INTO public.schema_registry_versions (
    schema_id, registry_id, status, version, global_id, definition, refs,
    fingerprint, metadata, created_by, created_via
  ) VALUES (
    p_schema_id, v_registry, 'available', v_latest + 1, v_gid, p_definition,
    coalesce(p_refs, '[]'::jsonb), p_fingerprint, coalesce(p_metadata, '{}'::jsonb),
    p_created_by, p_created_via
  ) RETURNING * INTO v_row;
  UPDATE public.schema_registry_schemas SET updated_at = now() WHERE id = p_schema_id;
  UPDATE public.schema_registries SET updated_at = now() WHERE id = v_registry;
  RETURN v_row;
END;
$$;

-- A refused definition, kept once with how often it was tried; the oldest
-- go past 50 a schema.
CREATE OR REPLACE FUNCTION public.schema_registry_record_failure(
  p_schema_id uuid,
  p_definition text,
  p_refs jsonb,
  p_fingerprint text,
  p_reason text,
  p_created_by uuid,
  p_created_via text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_registry uuid;
BEGIN
  SELECT registry_id INTO v_registry FROM public.schema_registry_schemas WHERE id = p_schema_id;
  IF v_registry IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.schema_registry_versions (
    schema_id, registry_id, status, definition, refs, fingerprint, reason,
    created_by, created_via
  ) VALUES (
    p_schema_id, v_registry, 'failed', p_definition, coalesce(p_refs, '[]'::jsonb),
    p_fingerprint, left(p_reason, 8000), p_created_by, p_created_via
  )
  ON CONFLICT (schema_id, fingerprint) WHERE status = 'failed'
  DO UPDATE SET attempts = public.schema_registry_versions.attempts + 1,
                last_attempt_at = now(),
                reason = EXCLUDED.reason;
  DELETE FROM public.schema_registry_versions
    WHERE id IN (
      SELECT id FROM public.schema_registry_versions
      WHERE schema_id = p_schema_id AND status = 'failed'
      ORDER BY last_attempt_at DESC
      OFFSET 50
    );
END;
$$;

REVOKE ALL ON FUNCTION public.schema_registry_add_version(uuid, integer, text, jsonb, text, jsonb, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.schema_registry_record_failure(uuid, text, jsonb, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schema_registry_add_version(uuid, integer, text, jsonb, text, jsonb, uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.schema_registry_record_failure(uuid, text, jsonb, text, text, uuid, text)
  TO service_role;
GRANT USAGE ON SEQUENCE public.schema_registry_ids TO service_role;

-- ── Audit ───────────────────────────────────────────────────────────────────
-- A registry's own settings are audited as rows. Schemas and versions are
-- audited by the server's own events (schema_registry.schema.*,
-- schema_registry.version.*), which name who acted and from where: a schema
-- row has no owner column for the row trigger to fall back to.
DROP TRIGGER IF EXISTS audit_schema_registries ON public.schema_registries;
CREATE TRIGGER audit_schema_registries
  AFTER INSERT OR DELETE OR UPDATE OF name, description, default_compatibility
  ON public.schema_registries
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('schema_registry');

-- ── Sharing ─────────────────────────────────────────────────────────────────
-- The CHECK is REPLACED, not extended, so this list must be the full current
-- set — every type any earlier migration added, plus the new one.
-- tests/unit/iamGrantTypes.test.ts compares this against the app's own list.
ALTER TABLE public.iam_resource_grants
  DROP CONSTRAINT IF EXISTS iam_resource_grants_resource_type_check;

ALTER TABLE public.iam_resource_grants
  ADD CONSTRAINT iam_resource_grants_resource_type_check
  CHECK (
    resource_type IN (
      'knowledge_base',
      'data_table',
      'secret',
      'bi_dashboard',
      'semantic_model',
      'catalog_source',
      'integration',
      'provider_credential',
      'warehouse_connection',
      'saas_connection',
      'ai_analyst',
      'lakehouse_schema',
      'ml_model',
      'ontology',
      -- New: a schema registry. Sharing conveys reading it: its schemas and
      -- versions on the page, and through the registry API with the reader's
      -- own keys. Registering, changing and deleting stay with the owner.
      'schema_registry'
    )
  );

-- ── API keys ────────────────────────────────────────────────────────────────
-- Two gateway key scopes: schemas (read and look up through the registry
-- API) and schemas_write (register versions, change settings, delete).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.gateway_keys'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%scopes%'
  LOOP
    EXECUTE format('ALTER TABLE public.gateway_keys DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.gateway_keys
  ADD CONSTRAINT gateway_keys_scopes_check
  CHECK (
    scopes <@ ARRAY['agents', 'models', 'metrics', 'schemas', 'schemas_write']::text[]
    AND cardinality(scopes) >= 1
  );
