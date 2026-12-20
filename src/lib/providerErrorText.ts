// What a model provider's refusal says to the person who was chatting.
//
// FOUND BY TESTERS. The provider's whole answer was passed on: on a fresh
// install the first message to a new agent read `openrouter [404]:
// {"error":{"message":"google/gemini-2.5-flash is no longer available…"},
// "user_id":"user_…"}`, the provider account's own id included. The raw text
// goes to the trace and the server log, which the agent's owner and the
// operator read; this is the sentence for the screen: what happened, and what
// to do about it.
//
// Pure, so the server routes and the tests use the same words.

const NAMES: Record<string, string> = {
  openrouter: "OpenRouter",
  openai: "OpenAI",
  azure_openai: "Azure OpenAI",
  anthropic: "Anthropic",
  claude_aws: "Claude Platform on AWS",
  bedrock: "Amazon Bedrock",
  vertex: "Google Vertex AI",
  gemini: "Google Gemini",
  grok: "xAI",
  groq: "Groq",
  nvidia: "NVIDIA",
  oci_genai: "OCI Generative AI",
  ollama: "Ollama",
  qwen: "Qwen",
  vllm: "vLLM",
};

const RETIRED =
  /no longer (available|supported|offered|served)|(been|is) (retired|deprecated|decommissioned)|model_not_found|not a valid model|no endpoints found|model[^.]{0,80}(not found|does not exist|is not available)/i;

/** The provider's own message out of its JSON answer, without the rest of it. */
function saidBy(body: string): string {
  let text = body;
  try {
    const j = JSON.parse(body) as {
      error?: { message?: unknown } | string;
      message?: unknown;
      detail?: unknown;
    };
    const m =
      typeof j.error === "string" ? j.error : (j.error?.message ?? j.message ?? j.detail ?? "");
    text = typeof m === "string" ? m : "";
  } catch {
    // Cut short for the trace, or not JSON. A message inside it still reads.
    const m = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(body);
    text = m ? m[1].replace(/\\(.)/g, "$1") : /^\s*[{<]/.test(body) ? "" : body;
  }
  return (
    text
      // Ids that name the account behind the key, and keys quoted back.
      .replace(/\b(user|org|proj|acct|req|request|gen|cmpl|chatcmpl)[_-][A-Za-z0-9]{8,}\b/g, "…")
      .replace(/\b(sk|rk|pk|key)-[A-Za-z0-9*_-]{6,}/g, "…")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200)
  );
}

/** A provider's refusal in words: what it was, and what to do. */
export function providerErrorText(
  provider: string,
  model: string,
  status: number,
  body: string,
): string {
  const who = NAMES[provider] ?? provider;
  const said = saidBy(body);
  if ((status === 400 || status === 404 || status === 410) && RETIRED.test(body))
    return `${who} no longer offers ${model}. Choose another model.`;
  if (status === 401)
    return `${who} did not accept the saved API key. Update it under Integrations.`;
  if (status === 402)
    return `The ${who} account has no credit left. Add credit there, or choose another provider.`;
  if (status === 403)
    return `${who} refused the request: this account may not use ${model}${said ? ` (${said})` : ""}.`;
  if (status === 404) return `${who} could not find ${model}. Choose another model.`;
  if (status === 408 || status === 504)
    return `${who} took too long to answer. Try again in a moment.`;
  if (status === 413) return `The conversation is too long for ${model}. Start a new one.`;
  if (status === 429)
    return `${who} is limiting requests right now (rate limit). Try again in a minute, or choose another model.`;
  if (status >= 500) return `${who} had a problem on its side. Try again in a moment.`;
  return `${who} did not accept the request${said ? `: ${said}` : ""}.`;
}

/**
 * An error the provider code threw as "<who> error [<status>]: <answer>", in
 * the same words; null for any other error.
 */
export function thrownProviderText(
  provider: string,
  model: string,
  message: string,
): string | null {
  const m = /^.{2,60}? ?\[(\d{3})\]: ([\s\S]*)$/.exec(message);
  return m ? providerErrorText(provider, model, Number(m[1]), m[2]) : null;
}
