-- Tavily as a connection under Integrations → Web search.
--
-- It was a provider an agent could be given a key for, one agent at a time. On
-- an AWS deployment Bedrock AgentCore now searches by default, and Firecrawl
-- and Tavily are the alternatives a person connects once for all their agents.
--
-- The type CHECK and the one-per-person index are widened; nothing else
-- changes, and no row is touched.

ALTER TABLE public.integrations
  DROP CONSTRAINT IF EXISTS integrations_type_check;
ALTER TABLE public.integrations
  ADD CONSTRAINT integrations_type_check
  CHECK (type IN ('llm_provider', 'llm_gateway', 'n8n', 'firecrawl', 'tavily', 'notification', 'mlflow', 'kubeflow'));

CREATE UNIQUE INDEX IF NOT EXISTS uniq_integrations_tavily
  ON public.integrations(user_id)
  WHERE type = 'tavily';
