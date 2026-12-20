// What a failed /api/chat request was, from the response the route sent.
//
// FOUND IN R193. The playground called every 402 "AI credits exhausted" and
// offered to "pick another model and continue", and prefixed every other
// failure with the provider's name. But the chat route answers 402 itself
// when a monthly budget cap is reached, before any provider is called, and
// 403 when the administrator's model rules refuse the model: the budget
// refusal was shown as a provider's billing problem (with five models
// offered, every one of which the same cap refuses), and the model rule read
// "openrouter: Your administrator has not allowed …". The route marks its own
// refusals with a code in `error` and the sentence in `message`; an upstream
// provider's failure carries only its message in `error`.

import { errorKind, KIND_TEXT, userErrorMessage } from "@/lib/userError";

/** The route's own refusals, made before any provider is called. */
export const PLATFORM_REFUSALS = [
  "budget_exceeded",
  "model_not_allowed",
  "conversation_too_large",
] as const;

/**
 * The route's refusals that carry their sentence in `error` and a code in
 * `code`: an agent's input guardrails (422). FOUND WHILE DOCUMENTING THE
 * AGENT FORM: the sentence was read as a provider's, so a refusal was shown
 * as "openrouter: Input was blocked…", and one quoting a restricted topic
 * such as "credit cards" or "rate limits" matched the credit or rate-limit
 * test and opened the pick-another-model dialog, every model in which the
 * same guardrail refuses.
 */
export const PLATFORM_REFUSAL_CODES = ["GUARDRAIL_INPUT_BLOCKED"] as const;

export type ChatFailureReason = "rate_limit" | "credits" | "platform" | "error";

export function classifyChatFailure(
  status: number,
  body: unknown,
  message: string,
): ChatFailureReason {
  const code =
    body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
      ? (body as { error: string }).error
      : null;
  if (code && (PLATFORM_REFUSALS as readonly string[]).includes(code)) return "platform";
  const refusalCode =
    body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string"
      ? (body as { code: string }).code
      : null;
  if (refusalCode && (PLATFORM_REFUSAL_CODES as readonly string[]).includes(refusalCode)) {
    return "platform";
  }
  if (status === 429) return "rate_limit";
  if (status === 402 || /credit|payment required|insufficient/i.test(message)) return "credits";
  if (/rate limit|too many requests/i.test(message)) return "rate_limit";
  return "error";
}

// ── What the person is told ──────────────────────────────────────────────
//
// FOUND FROM THE UI. A failed turn was toasted as "openrouter: openrouter
// [400]: {"error":{"message":"…","code":400}}", "openrouter: Request failed
// (500)", or the server's crash text. The provider's own answer goes to the
// console (and the developer inspector keeps the whole response); the toast
// says what it means.

/** "<provider> [<status>]: <body>" or "<provider> <status>: <body>", as a provider's refusal is thrown. */
const PROVIDER_STATUS = /^([\w./-]{1,40}) \[?(\d{3})\]?:(?:\s|$)/;

/** What a provider's HTTP status means for the person chatting. */
function providerStatusWords(name: string, status: number): string {
  if (status === 401) return `${name} did not accept the saved key. Check it under Integrations.`;
  if (status === 402) return `${name} says the account has no credit left for this model.`;
  if (status === 403)
    return `${name} refused the request. Check the key's access, or pick another model.`;
  if (status === 404) return `${name} does not have this model. Pick another model.`;
  if (status === 408 || status === 504)
    return `${name} took too long to answer. Try again in a moment.`;
  if (status === 413)
    return "This conversation is too long for the model. Start a new chat, or pick a model that takes more.";
  if (status === 429) return `${name} is limiting requests right now. Try again in a minute.`;
  if (status >= 500)
    return `${name} had a problem on its side. Try again in a moment, or pick another model.`;
  return `${name} did not accept the request. Try again, or pick another model.`;
}

/**
 * A failed chat turn in words.
 *
 * `status` is the response's status, or 0 when the request itself threw in
 * the browser: then a fetch that did not connect is the reader's own
 * connection, where on the server it is the provider out of reach. The
 * provider's own plain sentences ("This model's maximum context length is
 * 8192 tokens…") are kept, after its name, as they always were; its JSON,
 * a stack or the server's crash text is not shown.
 */
export function chatFailureText(status: number, message: string, provider: string): string {
  const text = message.trim();
  const named = PROVIDER_STATUS.exec(text);
  const name = provider || named?.[1] || "The model provider";
  if (named) return providerStatusWords(name, Number(named[2]));
  if (/^(the )?request failed \((http )?\d{3}\)$/i.test(text)) {
    return providerStatusWords(name, status || 500);
  }
  if (/^empty response from model$/i.test(text)) {
    return `${name} sent an empty reply. Try again, or pick another model.`;
  }
  const kind = errorKind(text);
  if (kind === "offline") {
    return status === 0
      ? KIND_TEXT.offline
      : `${name} could not be reached. Try again in a moment, or pick another model.`;
  }
  if (kind !== null) {
    return userErrorMessage(
      text,
      `${name} did not answer. Try again in a moment, or pick another model.`,
    );
  }
  return `${name}: ${text}`;
}

/**
 * A failed step that called a model for the page (planning a document,
 * writing its words), in words: a provider's refusal by its status, the
 * app's own sentences kept, anything else the fallback.
 */
export function modelStepFailureText(err: unknown, fallback: string): string {
  const text = (err instanceof Error ? err.message : typeof err === "string" ? err : "").trim();
  // The browser's fetch fails as a TypeError too: that one is the connection.
  if (errorKind(text) === "offline") return KIND_TEXT.offline;
  // A crash in the browser's own code ("plan.slides is not iterable") is not a
  // reason, whatever its words.
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError) {
    return fallback;
  }
  const named = PROVIDER_STATUS.exec(text);
  if (named) return providerStatusWords(named[1]!, Number(named[2]));
  return userErrorMessage(text, fallback);
}
