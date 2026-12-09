/**
 * Read a response body up to `maxChars` characters, then let the rest go.
 *
 * FOUND IN R671, reading the A2A proxy against its guide. `res.text()` and
 * `res.json()` read until the SERVER ends the body, however long that takes
 * and however much it sends, and keep all of it in memory. Where the server
 * is one a user named (a remote agent, an agent card), one signed-in user
 * could hold a request open on a body that never ends and grow this
 * process's memory until it fell over, for everyone on the instance.
 *
 * Stops after the chunk that passes `maxChars` and cancels the body so the
 * connection goes. `text` is at most `maxChars` characters. `complete` says
 * the body ended within the cap: false when it ran past it, and false when
 * it broke off part-way (an abort timer, a dropped connection), in which case
 * `text` is what had arrived.
 */
export async function readTextPrefix(
  res: Response,
  maxChars: number,
): Promise<{ text: string; complete: boolean }> {
  if (!res.body) return { text: "", complete: true };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let ended = false;
  try {
    while (text.length <= maxChars) {
      const { value, done } = await reader.read();
      if (done) {
        text += decoder.decode();
        ended = true;
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Broken off part-way: what arrived still says what it said.
  } finally {
    reader.cancel().catch(() => {});
  }
  return { text: text.slice(0, maxChars), complete: ended && text.length <= maxChars };
}
