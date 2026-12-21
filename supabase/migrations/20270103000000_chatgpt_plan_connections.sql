-- Sign in with ChatGPT / ChatGPT plan usage.
--
-- OAuth credentials are encrypted by the application before they reach this
-- table.  The browser never gets a policy that can read the credentials blob;
-- server functions return only the redacted profile fields.

CREATE TABLE IF NOT EXISTS public.chatgpt_host_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ext_agent_host_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.chatgpt_host_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chatgpt_host_config FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.chatgpt_oauth_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  context jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chatgpt_oauth_attempts_expires_idx
  ON public.chatgpt_oauth_attempts (expires_at);

ALTER TABLE public.chatgpt_oauth_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chatgpt_oauth_attempts FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.chatgpt_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  subject text NOT NULL,
  email text,
  name text,
  picture text,
  ext_agent_host_id text NOT NULL,
  credentials jsonb NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  is_selected boolean NOT NULL DEFAULT false,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id)
);

CREATE INDEX IF NOT EXISTS chatgpt_connections_user_idx
  ON public.chatgpt_connections (user_id, is_active, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS chatgpt_connections_one_selected_idx
  ON public.chatgpt_connections (user_id)
  WHERE is_active AND is_selected;

ALTER TABLE public.chatgpt_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chatgpt_connections FROM PUBLIC, anon, authenticated;

-- The Settings → API Keys count needs to see that a profile exists, but the
-- browser must not be able to select the encrypted credentials column. Column
-- grants and the owner policy expose only redacted profile metadata; all
-- token operations remain server-function-only.
GRANT SELECT (
  id, user_id, client_id, subject, email, name, picture, ext_agent_host_id,
  scopes, expires_at, is_active, is_selected, last_used_at, created_at, updated_at
) ON public.chatgpt_connections TO authenticated;
CREATE POLICY chatgpt_connections_owner_read
  ON public.chatgpt_connections FOR SELECT
  USING (auth.uid() = user_id);

COMMENT ON TABLE public.chatgpt_host_config IS
  'Stable per-installation ext_agent_host_id for Sign in with ChatGPT; service role only.';
COMMENT ON TABLE public.chatgpt_oauth_attempts IS
  'Short-lived server-side OAuth state and PKCE records for Sign in with ChatGPT.';
COMMENT ON TABLE public.chatgpt_connections IS
  'Encrypted Sign in with ChatGPT profiles; access is through server functions only.';
