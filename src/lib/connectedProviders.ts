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
type Integration = { provider: string | null; type: string | null; is_active: boolean | null };
type ChatGPTConnection = { sharing?: boolean; is_active?: boolean };

/**
 * OpenRouter, every provider with an active key, and every active LLM-provider
 * integration. A row not marked inactive counts as active.
 */
export function connectedLlmProviders(
  credentials: readonly Credential[] | null | undefined,
  integrations: readonly Integration[] | null | undefined,
  chatgptConnections: readonly ChatGPTConnection[] | null | undefined = [],
): Set<string> {
  const connected = new Set<string>([ALWAYS_CONNECTED]);
  for (const r of credentials ?? []) {
    if (r.is_active !== false && r.provider) connected.add(r.provider);
  }
  for (const r of integrations ?? []) {
    if (r.type === "llm_provider" && r.is_active !== false && r.provider) connected.add(r.provider);
  }
  if ((chatgptConnections ?? []).some((r) => r.sharing && r.is_active !== false)) {
    connected.add("chatgpt_plan");
  }
  return connected;
}
