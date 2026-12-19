-- Schema Registry, round 2: registries you already run, connected to the
-- same page.
--
-- A registry is either kept here (kind 'builtin': its schemas and versions
-- live in schema_registry_schemas and schema_registry_versions) or connected
-- (kind 'connected': its schemas stay in the registry it names, which the
-- app reads and, when its owner allows, writes through that registry's own
-- API).
--
-- How to reach a connected registry lives in schema_registry_connections,
-- which only the server reads: its address, how it signs in (by the NAMES of
-- the owner's secrets, never their values), and whether its owner allows
-- registering and changing compatibility from here. People a registry is
-- shared with read it through the owner's connection; they never see the
-- secrets' names, and a pipeline run never receives the secrets: it reads
-- through the app's own address for the registry.
--
-- Changes to a connection are audited by the server's own events
-- (schema_registry.connection.*), which name the host and the sign-in kind.

ALTER TABLE public.schema_registries
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'builtin';

ALTER TABLE public.schema_registries
  DROP CONSTRAINT IF EXISTS schema_registries_kind_check;
ALTER TABLE public.schema_registries
  ADD CONSTRAINT schema_registries_kind_check CHECK (kind IN ('builtin', 'connected'));

CREATE TABLE IF NOT EXISTS public.schema_registry_connections (
  registry_id uuid PRIMARY KEY REFERENCES public.schema_registries(id) ON DELETE CASCADE,
  -- http(s)://host[:port][/path], no user:password@ (credentials are secrets).
  url text NOT NULL CHECK (url ~* '^https?://[^/@[:space:]]+(/[^[:space:]]*)?$' AND length(url) <= 2000),
  auth text NOT NULL DEFAULT 'none' CHECK (auth IN ('none', 'basic', 'bearer')),
  -- Secret names in the owner's Settings -> Secrets; empty when unused.
  username_secret text NOT NULL DEFAULT '' CHECK (length(username_secret) <= 200),
  password_secret text NOT NULL DEFAULT '' CHECK (length(password_secret) <= 200),
  token_secret text NOT NULL DEFAULT '' CHECK (length(token_secret) <= 200),
  -- Off: the page only reads. On: its owner may register versions, add
  -- schemas and change compatibility from here.
  allow_writes boolean NOT NULL DEFAULT false,
  -- The last time the app reached it, and what it found or why it could not.
  checked_at timestamptz,
  check_error text,
  subjects integer,
  compatibility text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (auth <> 'basic' OR (username_secret <> '' AND password_secret <> '')),
  CHECK (auth <> 'bearer' OR token_secret <> '')
);

-- The server alone: no policies, and no grants to signed-in users.
ALTER TABLE public.schema_registry_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schema_registry_connections FROM anon, authenticated;
GRANT ALL ON public.schema_registry_connections TO service_role;
