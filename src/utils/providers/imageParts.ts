// Messages that carry images, as each provider's API wants them.
//
// /api/chat receives the OpenAI shape: a user message's content is a list of
// text and image_url parts. The OpenAI-compatible adapters send that as it
// is; Anthropic and Gemini's own APIs want their own blocks; every other
// adapter rebuilds its request from text, and gets a note where each image
// was instead of the image (textOnly), so the model can say it was not sent.
//
// Pure: no fetch and no node APIs, so the conversions are tested directly.
import type { ChatContentPart, ChatMessage, RichChatMessage } from "./types";

/** What the model is told in place of an image it is not sent. */
export const IMAGE_NOT_SENT = "An image was attached here; it was not sent to this model.";

/** How many image parts the messages carry. */
export function imagePartCount(messages: readonly RichChatMessage[]): number {
  let n = 0;
  for (const m of messages) {
    if (Array.isArray(m.content)) {
      for (const p of m.content) if (p.type === "image_url") n++;
    }
  }
  return n;
}

/** The messages as text, each image replaced by `[note]`. */
export function textOnly(
  messages: readonly RichChatMessage[],
  note: string = IMAGE_NOT_SENT,
): ChatMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: Array.isArray(m.content)
      ? m.content.map((p) => (p.type === "text" ? p.text : `[${note}]`)).join("\n")
      : (m.content ?? ""),
  }));
}

/** A base64 data URL's media type and data, or null for anything else. */
export function parseDataUrl(url: string): { mediaType: string; data: string } | null {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.*)$/is.exec(url);
  return m ? { mediaType: m[1]!.toLowerCase(), data: m[2]! } : null;
}

type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "image"; source: { type: "url"; url: string } };

/** A message's content as Anthropic's Messages API takes it. */
export function toAnthropicContent(content: string | ChatContentPart[]): string | AnthropicBlock[] {
  if (typeof content === "string") return content;
  return content.map((p): AnthropicBlock => {
    if (p.type === "text") return { type: "text", text: p.text };
    const d = parseDataUrl(p.image_url.url);
    return d
      ? { type: "image", source: { type: "base64", media_type: d.mediaType, data: d.data } }
      : { type: "image", source: { type: "url", url: p.image_url.url } };
  });
}

type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };

/**
 * A message's content as Gemini's own API takes it. An image that is a link
 * rather than data becomes a note: Gemini reads linked files only from its
 * own storage.
 */
export function toGeminiParts(content: string | ChatContentPart[]): GeminiPart[] {
  if (typeof content === "string") return [{ text: content }];
  return content.map((p): GeminiPart => {
    if (p.type === "text") return { text: p.text };
    const d = parseDataUrl(p.image_url.url);
    return d
      ? { inline_data: { mime_type: d.mediaType, data: d.data } }
      : { text: `[${IMAGE_NOT_SENT}]` };
  });
}
