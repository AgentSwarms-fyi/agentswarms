// The temperature and reply length a chat turn runs with.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM. An agent's Temperature and Max
// tokens are saved on its row, and an embed of the agent reads them from
// there. Agent Chat sends the agent's id, provider, model and system prompt,
// and not those two, and /api/chat took them from the request alone. So in
// Agent Chat every agent ran at the call's own defaults (0.7, and up to
// 8,192 tokens in the tool loop), whatever its form said, while the same
// agent on a website ran at its own settings: an agent set to 0 for
// extraction answered at 0.7 in the place people test it.
//
// A value the request carries still wins: a swarm's agent node sends its own
// temperature, which is that node's setting, made on the canvas.

/** A temperature a provider accepts: a finite number from 0 to 2. */
function temperatureOf(v: unknown): number | undefined {
  return typeof v === "number" && v >= 0 && v <= 2 ? v : undefined;
}

/** A reply cap a provider accepts: a whole number of tokens, at least 1. */
function maxTokensOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : undefined;
}

/**
 * The request's own value where it gives one, else the agent's saved value,
 * else nothing (the provider call's own default applies).
 */
export function effectiveSampling(
  request: { temperature?: unknown; maxTokens?: unknown },
  agent: { temperature?: unknown; max_tokens?: unknown } | null,
): { temperature?: number; maxTokens?: number } {
  return {
    temperature: temperatureOf(request.temperature) ?? temperatureOf(agent?.temperature),
    maxTokens: maxTokensOf(request.maxTokens) ?? maxTokensOf(agent?.max_tokens),
  };
}
