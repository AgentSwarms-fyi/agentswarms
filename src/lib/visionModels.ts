// Whether a chat model reads images: true, false, or null when this app
// cannot tell.
//
// Agent Chat sends an attached image only to a model this says true for.
// Sending one to a model that cannot read it fails the whole turn at most
// providers, so "cannot tell" is treated as no, and the chat says why. A
// provider that publishes what each model takes in (OpenRouter's catalogue,
// read by visionSupport.server.ts) is asked first; these name rules are for
// the rest, and for when the catalogue cannot be read.

export type ImageSupport = boolean | null;

/**
 * From a modality string such as OpenRouter's "text+image->text": whether
 * image is among what goes in. Null without one.
 */
export function readsImagesFromModality(modality: string | null | undefined): ImageSupport {
  if (!modality || !modality.includes("->")) return null;
  const input = modality.split("->")[0]!.toLowerCase();
  return input.split("+").includes("image");
}

type Rule = { yes?: RegExp; no?: RegExp };

const OPENAI: Rule = {
  yes: /^(gpt-4o|chatgpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-4-vision|gpt-5|o1(?!-mini|-preview)|o3(?!-mini)|o4)/,
  no: /^(gpt-3\.5|gpt-4(-0314|-0613|-32k)?$|o1-mini|o1-preview|o3-mini|text-|davinci|babbage)/,
};
// Every Claude since the third generation reads images; 2.x and Instant did not.
const CLAUDE: Rule = { yes: /^claude-(?!2|instant)/, no: /^claude-(2|instant)/ };
const GEMINI: Rule = { yes: /^gemini-(1\.5|2|3|exp)|^gemma-3/, no: /^gemini-(1\.0|pro$)/ };
const GROK: Rule = { yes: /vision|^grok-4/, no: /^grok-(3|2$|2-1212|beta$)/ };
const LLAMA: Rule = { yes: /llama-4|llama-3\.2-(11|90)b-vision|llava|vision/ };
const QWEN: Rule = { yes: /(^|[-.])vl([-.]|$)|qvq|omni/ };
const MISTRAL: Rule = { yes: /pixtral|mistral-small-3\.[12]|mistral-medium-3/ };

const BY_PROVIDER: Record<string, Rule> = {
  openai: OPENAI,
  azure_openai: OPENAI,
  anthropic: CLAUDE,
  claude_aws: CLAUDE,
  gemini: GEMINI,
  grok: GROK,
  groq: LLAMA,
  qwen: QWEN,
  ollama: {
    yes: /llava|bakllava|vision|gemma3|qwen2\.5vl|qwen2\.5-vl|qwen-vl|qwen2-vl|qwen3-vl|minicpm-v|moondream|llama4|mistral-small3\.[12]|granite3\.2-vision/,
  },
  nvidia: { yes: /vision|vlm|vila|neva|(^|[-.])vl([-.]|$)|llama-4|multimodal/ },
};

/** OpenRouter's ids say who publishes the model: "openai/gpt-4o". */
const BY_PUBLISHER: Record<string, Rule> = {
  openai: OPENAI,
  anthropic: CLAUDE,
  google: GEMINI,
  "x-ai": GROK,
  "meta-llama": LLAMA,
  qwen: QWEN,
  mistralai: MISTRAL,
};

/** Bedrock's ids do too, after the group of regions a profile names: "apac.anthropic.claude-…". */
const BY_BEDROCK_MAKER: Record<string, Rule> = {
  anthropic: CLAUDE,
  meta: { yes: /llama4|llama3-2-(11|90)b/ },
  mistral: MISTRAL,
  qwen: QWEN,
  amazon: { yes: /^nova-(2-)?(lite|pro|premier|omni)/, no: /^nova-micro|^titan-text/ },
};

function apply(rule: Rule | undefined, id: string): ImageSupport {
  if (!rule) return null;
  if (rule.no?.test(id)) return false;
  if (rule.yes?.test(id)) return true;
  return null;
}

/** By the model's name, for providers that do not say. */
export function modelReadsImages(provider: string, modelId: string): ImageSupport {
  const id = modelId
    .trim()
    .toLowerCase()
    .replace(/^models\//, "");
  if (!id) return null;
  if (provider === "openrouter") {
    // "~anthropic/claude-haiku-latest" is OpenRouter's alias for the newest
    // of a family; the catalogue lists it, and so do these rules.
    const slash = id.indexOf("/");
    if (slash < 0) return null;
    const publisher = id.slice(0, slash).replace(/^~/, "");
    const name = id.slice(slash + 1).replace(/:[a-z]+$/, "");
    return apply(BY_PUBLISHER[publisher], name);
  }
  if (provider === "bedrock") {
    const m = /^(?:[a-z-]+\.)?([a-z0-9]+)\.(.+)$/.exec(id);
    return m ? apply(BY_BEDROCK_MAKER[m[1]!], m[2]!) : null;
  }
  return apply(BY_PROVIDER[provider], id);
}
