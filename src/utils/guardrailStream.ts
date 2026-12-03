// An answer's output guardrails, applied before the answer leaves the server.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM. /api/chat passed the model's text
// to the client as it streamed, then, at the end, sent a `guardrail_rewrite`
// event with the checked text "so the UI can swap it in". No client read
// that event: not Agent Chat, not the swarm canvas, not a scheduled or
// deployed swarm (chatStream), not the assistant. So in all of them an
// answer kept everything the agent's output guardrails exist to remove: an
// email the PII setting should have redacted, a card number "Block the
// turn" should have withheld, a reply the content-safety level should have
// replaced. Only embeds were right, because the embed route checks the
// whole answer before sending it.
//
// Now, when a guardrail could change the text (personal data on answers,
// Block profanity, a content-safety level), the answer is held until it is
// complete, checked, and sent once, as the checked text: the raw text never
// reaches the browser, whichever client reads it. The events around the
// text (citations, tools, sources, cost) keep their places. When the only
// output checks are the citation check and the hallucination heuristic,
// which warn but never change the text, the answer streams as before.
import {
  applyOutputGuardrails,
  isAnyGuardrailActive,
  piiPolicy,
  type Guardrails,
  type OutputDecision,
} from "@/utils/guardrails";

/** True when an output guardrail may change or withhold the answer's text. */
export function outputMayChange(g: Guardrails): boolean {
  return piiPolicy(g).onOutput || g.blockProfanity || g.contentSafetyLevel !== "off";
}

/** The text a `data:` line adds to the answer, or "" for any other line. */
function contentOf(payload: string): string {
  if (!payload || payload === "[DONE]") return "";
  try {
    const parsed = JSON.parse(payload) as {
      choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[];
    };
    const c = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}

/** The answer's text in a complete SSE body: every content delta, in order. */
export function sseText(body: string): string {
  let text = "";
  let event = "message";
  for (const raw of body.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "") event = "message";
    else if (line.startsWith("event: ")) event = line.slice(7).trim();
    else if (line.startsWith("data: ") && event === "message")
      text += contentOf(line.slice(6).trim());
  }
  return text;
}

/**
 * A complete SSE body with its answer text replaced by `text`: every block
 * that carried text is dropped, and one carrying all of `text` takes the
 * place of the first. Every other block keeps its place. With no text in
 * the body, the new text goes before `[DONE]`, or at the end.
 */
export function replaceSseText(body: string, text: string): string {
  const blocks = body.split(/\r?\n\r?\n/);
  const textBlock = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}`;
  const out: string[] = [];
  let placed = false;
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const event =
      lines
        .find((l) => l.startsWith("event: "))
        ?.slice(7)
        .trim() ?? "message";
    const carriesText =
      event === "message" &&
      lines.some((l) => l.startsWith("data: ") && contentOf(l.slice(6).trim()) !== "");
    if (carriesText) {
      if (!placed && text) out.push(textBlock);
      placed = true;
      continue;
    }
    if (!placed && text && lines.some((l) => l.trim() === "data: [DONE]")) {
      out.push(textBlock);
      placed = true;
    }
    out.push(block);
  }
  if (!placed && text) {
    // Keep the body's trailing blank line after the new block.
    const last = out.length > 0 && out[out.length - 1] === "" ? out.pop() : undefined;
    out.push(textBlock);
    if (last !== undefined) out.push(last);
  }
  return out.join("\n\n");
}

const warningEvent = (decision: OutputDecision) =>
  `event: guardrail_warning\ndata: ${JSON.stringify({ warnings: decision.warnings, blocked: decision.blocked })}\n\n`;

/**
 * Wrap an answer's SSE stream so its output guardrails apply to what the
 * client receives (see the top of this file).
 */
export function withOutputGuardrails(
  upstream: ReadableStream<Uint8Array> | null,
  guardrails: Guardrails,
  citationsAvailable: boolean,
): ReadableStream<Uint8Array> | null {
  if (!upstream) return upstream;
  if (!isAnyGuardrailActive(guardrails)) return upstream;

  const hold = outputMayChange(guardrails);
  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let body = "";

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          // Streamed as it arrives only when no check can change the text.
          if (!hold) controller.enqueue(value);
          body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();

        const text = sseText(body);
        const decision = applyOutputGuardrails(text, guardrails, {
          hadCitations: citationsAvailable,
        });
        if (hold) {
          controller.enqueue(
            encoder.encode(decision.text === text ? body : replaceSseText(body, decision.text)),
          );
        }
        if (decision.warnings.length > 0)
          controller.enqueue(encoder.encode(warningEvent(decision)));
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.close();
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}
