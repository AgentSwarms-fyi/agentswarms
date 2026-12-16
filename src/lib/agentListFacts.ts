// What Agent Builder's list says about an agent (AgentListTable.tsx).

/** The providers' names, as the list shows them under the model. */
export const PROVIDERS = [
  { value: "openrouter", label: "OpenRouter" },
  { value: "openai", label: "OpenAI" },
  { value: "gemini", label: "Google Gemini" },
  { value: "grok", label: "Grok (xAI)" },
  { value: "ollama", label: "Ollama (local)" },
  { value: "oci_genai", label: "OCI Generative AI" },
  { value: "claude_aws", label: "Claude Platform on AWS" },
  { value: "bedrock", label: "AWS Bedrock" },
  { value: "vertex", label: "Google Vertex AI" },
  { value: "anthropic", label: "Anthropic (direct)" },
  { value: "azure_openai", label: "Azure OpenAI" },
];

export const providerLabel = (v: string) => PROVIDERS.find((p) => p.value === v)?.label ?? v;

/** The tools an agent may call: built-in tools switched on, skills, MCP servers. */
export function toolCount(tools: unknown): number {
  const t = (tools ?? {}) as {
    builtInTools?: Record<string, boolean>;
    skillIds?: unknown;
    mcpServerNames?: unknown;
  };
  const builtIn = Object.values(t.builtInTools ?? {}).filter(Boolean).length;
  const skills = Array.isArray(t.skillIds) ? t.skillIds.length : 0;
  const mcp = Array.isArray(t.mcpServerNames) ? t.mcpServerNames.length : 0;
  return builtIn + skills + mcp;
}
