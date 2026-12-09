/**
 * A size limit on a response body, for servers a user chose.
 *
 * FOUND IN R671, FIXED FOR THE REST IN R674. Server code that fetches an
 * address a user named (connectors, crawlers, sources, channels, tools) read
 * the answer with `res.text()` or `res.json()`, which reads until the server
 * ends the body and keeps all of it in memory. One signed-in user who pointed
 * a connector at a server of their own could send a body that never ends and
 * grow this process until it fell over for everyone on the instance; a timer,
 * where there was one, bounded the time but not the size.
 *
 * `capResponseBody` passes the body through a counter that errors past the
 * limit, so a caller's `.json()` / `.text()` / `.arrayBuffer()` rejects with
 * {@link ResponseTooLargeError} instead of growing without end, and the
 * connection is let go. Callers that stream a body (model replies, file
 * transfers) are not given a limit.
 */

import { ResponseTooLargeError } from "@/utils/http/tooLarge";

export { ResponseTooLargeError, formatBytes } from "@/utils/http/tooLarge";

/**
 * One answer from a catalog or storage API a user pointed at: an object
 * listing page, a catalog's table list, a Glue page. Generous; finite.
 */
export const CATALOG_MAX_BODY_BYTES = 64 * 1024 * 1024;
/** A web page or a source's document, read whole to be indexed or scraped. */
export const SOURCE_MAX_BODY_BYTES = 32 * 1024 * 1024;

/**
 * The same response, with a body that errors once it passes `maxBytes`.
 * A declared Content-Length over the limit fails at the first read.
 */
export function capResponseBody(res: Response, maxBytes: number): Response {
  if (!res.body || !Number.isFinite(maxBytes)) return res;
  const declared = Number(res.headers.get("content-length") || 0);
  let seen = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        if (declared > maxBytes) controller.error(new ResponseTooLargeError(maxBytes));
      },
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > maxBytes) {
          controller.error(new ResponseTooLargeError(maxBytes));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  let capped: Response;
  try {
    capped = new Response(counted, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  } catch {
    // A status that may not carry a body has none to limit.
    return res;
  }
  // A Response built here has no URL; callers read it for redirects' ends.
  Object.defineProperty(capped, "url", { value: res.url });
  Object.defineProperty(capped, "redirected", { value: res.redirected });
  return capped;
}

/**
 * The first `maxBytes` bytes of a body, then the rest let go: for a sample
 * asked for with a Range header, which a server is free to ignore.
 */
export async function readBytesPrefix(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return Buffer.concat(parts).subarray(0, maxBytes);
}
