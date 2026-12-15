// An image picked in Agent Chat, made small enough to send (browser only).
//
// The rules (the long edge, when an image is kept as it was picked, the most
// one image may be) are in chatAttachments.ts, shared with /api/chat; this
// file only draws.
import {
  IMAGE_LONG_EDGE,
  IMAGE_MAX_CHARS,
  IMAGE_SMALL_EDGE,
  keepAsPicked,
  scaledSize,
} from "@/lib/chatAttachments";

export type PreparedImage = {
  dataUrl: string;
  /** The size it is sent at when it was made smaller; null when sent as picked. */
  resized: { width: number; height: number } | null;
};

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error(`${file.name} could not be read`));
    r.readAsDataURL(file);
  });
}

/**
 * The picked image as a data URL the chat can send: as it was, when it is
 * small enough already; otherwise redrawn as a JPEG with its longer edge at
 * most IMAGE_LONG_EDGE, then smaller still if that is not enough. The caller
 * checks the result against IMAGE_MAX_CHARS and the chat's ceiling.
 */
export async function prepareChatImage(file: File): Promise<PreparedImage> {
  const original = await readAsDataUrl(file);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} could not be opened as an image`);
  }
  try {
    const { width, height } = bitmap;
    if (keepAsPicked({ width, height, chars: original.length })) {
      return { dataUrl: original, resized: null };
    }
    let best: PreparedImage | null = null;
    for (const [edge, quality] of [
      [IMAGE_LONG_EDGE, 0.85],
      [IMAGE_LONG_EDGE, 0.7],
      [IMAGE_SMALL_EDGE, 0.7],
    ] as const) {
      const size = scaledSize(width, height, edge);
      best = { dataUrl: draw(bitmap, size, quality), resized: size };
      if (best.dataUrl.length <= IMAGE_MAX_CHARS) break;
    }
    // A picture already within the long edge whose redrawing came out no
    // smaller (a well-compressed photo) goes as it was.
    if (
      Math.max(width, height) <= IMAGE_LONG_EDGE &&
      best &&
      original.length <= best.dataUrl.length
    ) {
      return { dataUrl: original, resized: null };
    }
    return best!;
  } finally {
    bitmap.close();
  }
}

/** A data URL as a File, decoded here rather than fetched (no network, no CSP rule). */
export function dataUrlToFile(url: string, name: string): File {
  const comma = url.indexOf(",");
  const type = /^data:([^;,]+)/.exec(url)?.[1] ?? "image/png";
  const bin = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type });
}

function draw(
  bitmap: ImageBitmap,
  size: { width: number; height: number },
  quality: number,
): string {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser could not draw the image to make it smaller");
  // JPEG has no transparency: what was clear becomes white, not black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  return canvas.toDataURL("image/jpeg", quality);
}
