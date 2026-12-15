// What an Agent Chat attachment may be, and what the model is sent of it.
//
// One definition for the page and for /api/chat, so the composer refuses at
// attach time exactly what the server would refuse at send time.
//
// FOUND CHECKING THE DOCS AGAINST THE CODE (2026-12-15). An attached image was
// kept as the file's own data URL and sent again with every later turn of the
// chat, and /api/chat measured the whole conversation, images included,
// against its 500k-character TEXT ceiling. A photo over about 375 KB (base64
// adds a third) refused the turn with "Start a new chat, or trim the
// history", which a new chat did not help: the photo was the problem. And an
// attached document was cut to 12,000 characters without a word to the person
// or the model.
//
// Now images are made smaller in the browser before they are attached, and
// count against a ceiling of their own; a document longer than what is sent
// says so on its chip and in the text the model gets.

/** The characters of an attached document's text the model is sent. */
export const DOC_CHARS_SENT = 12_000;

/** Longer edge an attached image is brought down to, in pixels. */
export const IMAGE_LONG_EDGE = 1568;
/** Longer edge for a second try, when an image is still too big at the first. */
export const IMAGE_SMALL_EDGE = 1024;
/**
 * An image no larger than this (as a data URL) and within the long edge is
 * sent as it is: a screenshot stays a sharp PNG and a GIF keeps its frames.
 */
export const IMAGE_KEEP_CHARS = 700_000;
/** One image's data URL, at most: about 730 KB of image. */
export const IMAGE_MAX_CHARS = 1_000_000;

/**
 * A conversation's images, at most, counted apart from its text. Every image
 * attached so far is sent again with each turn, so these bound one request.
 */
export const MAX_IMAGES = 20;
export const MAX_IMAGE_CHARS = 6_000_000;

/** Bytes an image data URL decodes to, near enough to say a size in words. */
export function dataUrlBytes(url: string): number {
  const comma = url.indexOf(",");
  const body = comma >= 0 ? url.length - comma - 1 : url.length;
  return Math.floor((body * 3) / 4);
}

/** "730 KB", "4.4 MB": a size in the units people read. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The size an image is drawn at so its longer edge is at most `edge`. */
export function scaledSize(
  width: number,
  height: number,
  edge: number,
): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= edge) return { width, height };
  const f = edge / long;
  return {
    width: Math.max(1, Math.round(width * f)),
    height: Math.max(1, Math.round(height * f)),
  };
}

/** Whether an image can be sent as it was picked, without redrawing it. */
export function keepAsPicked(img: { width: number; height: number; chars: number }): boolean {
  return Math.max(img.width, img.height) <= IMAGE_LONG_EDGE && img.chars <= IMAGE_KEEP_CHARS;
}

/** A document's text as the model is sent it, saying so when it was cut. */
export function docForModel(name: string, text: string): string {
  if (text.length <= DOC_CHARS_SENT) return `[Attached document: ${name}]\n${text}`;
  return (
    `[Attached document: ${name}. Only its first ${DOC_CHARS_SENT.toLocaleString("en-US")} of ` +
    `${text.length.toLocaleString("en-US")} characters are included; the rest was not sent, ` +
    `so say so if the question needs it.]\n${text.slice(0, DOC_CHARS_SENT)}`
  );
}

/** "first 12,000 of 48,213 characters", for a document longer than is sent; else null. */
export function docCutNote(text: string): string | null {
  if (text.length <= DOC_CHARS_SENT) return null;
  return `first ${DOC_CHARS_SENT.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")} characters`;
}

/**
 * Why one more image cannot be attached to a chat that already carries
 * `held`, or null when it can. Names the file and says what to do.
 */
export function imageRefusal(
  name: string,
  chars: number,
  held: { images: number; chars: number },
): string | null {
  if (chars > IMAGE_MAX_CHARS) {
    return `${name} was not attached: it is ${formatSize(base64Bytes(chars))} even made smaller, over the ${formatSize(base64Bytes(IMAGE_MAX_CHARS))} an image may be. Crop it or save it smaller, then attach it again.`;
  }
  if (held.images + 1 > MAX_IMAGES || held.chars + chars > MAX_IMAGE_CHARS) {
    return `${name} was not attached: this chat already carries ${held.images} image${held.images === 1 ? "" : "s"} (${formatSize(base64Bytes(held.chars))}), and every image is sent again with each turn, so a chat holds up to ${MAX_IMAGES} images and ${formatSize(base64Bytes(MAX_IMAGE_CHARS))}. Start a new chat to attach it.`;
  }
  return null;
}

/** The bytes `chars` characters of base64 stand for. */
function base64Bytes(chars: number): number {
  return Math.floor((chars * 3) / 4);
}
