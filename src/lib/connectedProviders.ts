// The LLM providers a user can call, worked out once for everything that needs
// to know: the agent form's provider list, and the app's warm-up of model
// lists (usePrefetchProviderModels).
//
// FOUND: the warm-up kept a rule of its own, integrations of type "llm" or of
// no type, and integrations.type is never either: it is NOT NULL, and one of
// llm_provider, llm_gateway, n8n, firecrawl, notification or mlflow. So it
// warmed nothing, and every model picker fetched its list when first opened;
// switching provider in the agent form waited on the provider each time. It
// also never looked at provider_credentials, where most keys are kept.

/** OpenRouter runs on the operator's shared key, so it is always there. */
export const ALWAYS_CONNECTED = "openrouter";

type Credential = { provider: string | null; is_active: boolean | null };
/** What the deployment connects for everyone (instanceProviders.functions). */
type Instance = { bedrock?: boolean };
type Integration = { provider: string | null; type: string | null; is_active: boolean | null };

/**
 * OpenRouter, every provider with an active key, every active LLM-provider
 * integration, and what the deployment connects itself (Bedrock on AWS). A row
 * not marked inactive counts as active.
 */
export function connectedLlmProviders(
  credentials: readonly Credential[] | null | undefined,
  integrations: readonly Integration[] | null | undefined,
  instance?: Instance | null,
): Set<string> {
  const connected = new Set<string>([ALWAYS_CONNECTED]);
  if (instance?.bedrock) connected.add("bedrock");
  for (const r of credentials ?? []) {
    if (r.is_active !== false && r.provider) connected.add(r.provider);
  }
  for (const r of integrations ?? []) {
    if (r.type === "llm_provider" && r.is_active !== false && r.provider) connected.add(r.provider);
  }
  return connected;
}
