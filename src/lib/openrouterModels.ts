// The OpenRouter models this app names itself: the built-in default, what the
// built-in examples run on, and what a picker offers before (or without) the
// provider's own list.
//
// ONE LIST, AND CHECKED. They used to be typed into a dozen files, and when
// Google's 2.5 models were retired every one of those went stale at once: a
// new agent's first message, the lakehouse's Draft SQL and the Support Copilot
// example failed on a fresh install with "no longer available". Everything
// that names an OpenRouter model takes it from here, and
// `npm run check:models` asks OpenRouter whether each is still served
// (CI runs it every day, so a retirement is seen before a new install is).
//
// No imports: the browser, the server and the check all read it.

/** Fast and cheap, with tools, images and structured output. */
export const EVERYDAY_MODEL = "anthropic/claude-haiku-5.5";
/** For the steps of an example that reason over what others found. */
export const STRONG_MODEL = "anthropic/claude-sonnet-5.5";
/** The small model the examples' simple steps run on. */
export const SMALL_MODEL = "openai/gpt-4o-mini";

/** What a call with no model of its own runs on until an administrator chooses. */
export const BUILTIN_DEFAULT_SPEC = `openrouter/${EVERYDAY_MODEL}` as const;

export type ModelPick = { id: string; label: string };

/** Offered by the pickers, most useful first. */
export const OPENROUTER_PICKS: readonly ModelPick[] = [
  { id: EVERYDAY_MODEL, label: "Claude Haiku 5.5" },
  { id: STRONG_MODEL, label: "Claude Sonnet 5.5" },
  { id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5" },
  { id: "openai/gpt-5.6-terra", label: "GPT-5.6 Terra" },
  { id: "openai/gpt-5.6-luna", label: "GPT-5.6 Luna" },
  { id: "openai/gpt-5.2", label: "GPT-5.2" },
  { id: "openai/gpt-5-mini", label: "GPT-5 Mini" },
  { id: "openai/gpt-4o", label: "GPT-4o" },
  { id: SMALL_MODEL, label: "GPT-4o Mini" },
  { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { id: "google/gemini-3.5-flash", label: "Gemini 3.5 Flash" },
  { id: "google/gemini-3-flash-preview", label: "Gemini 3 Flash" },
  { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite" },
  { id: "meta-llama/llama-3.3-70b-instruct", label: "Llama 3.3 70B" },
  { id: "deepseek/deepseek-chat", label: "DeepSeek Chat" },
  { id: "qwen/qwen-2.5-72b-instruct", label: "Qwen 2.5 72B" },
];

/** Re-ranking models, the suggested one first. OpenRouter lists them apart. */
export const RERANK_PICKS: readonly string[] = [
  "cohere/rerank-5-fast",
  "nvidia/nemotron-3.5-rerank-8b",
  "qwen/qwen3-reranker-8b",
];

export const OPENROUTER_PICK_IDS: readonly string[] = OPENROUTER_PICKS.map((m) => m.id);

export const modelLabel = (id: string): string =>
  OPENROUTER_PICKS.find((m) => m.id === id)?.label ?? id;

/** Every id named above, for the check. */
export const NAMED_MODELS: readonly string[] = [
  ...new Set([EVERYDAY_MODEL, STRONG_MODEL, SMALL_MODEL, ...OPENROUTER_PICK_IDS, ...RERANK_PICKS]),
];
