// An answer's output guardrails apply before it leaves the server.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM. /api/chat streamed the model's text
// as it came and sent the checked text afterwards as a `guardrail_rewrite`
// event that no client read, so Agent Chat, swarm runs (canvas and
// scheduled) and the assistant all kept what an agent's output guardrails
// exist to remove. These tests read the wrapped stream the way those clients
// do (readChatStream) and look at every byte that left.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { readChatStream } from "@/lib/chatStream";
import { DEFAULT_GUARDRAILS, type Guardrails } from "@/utils/guardrails";
import {
  outputMayChange,
  replaceSseText,
  sseText,
  withOutputGuardrails,
} from "@/utils/guardrailStream";

const g = (over: Partial<Guardrails>): Guardrails => ({ ...DEFAULT_GUARDRAILS, ...over });
const delta = (t: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;

/** A body as /api/chat sends one: events around the text, cost after [DONE]. */
const BODY = [
  `event: citations\ndata: {"citations":[{"n":1}]}\n\n`,
  `event: tool\ndata: {"type":"tool_call","name":"kb_search"}\n\n`,
  delta("Write to jane"),
  delta(".doe@example.com"),
  delta(" for a refund."),
  `event: sources\ndata: {"sources":[]}\n\n`,
  `data: [DONE]\n\n`,
  `event: cost\ndata: {"costUsd":0.001,"tokensIn":10,"tokensOut":5}\n\n`,
].join("");

/** The body as a stream in small chunks, cut through the middle of lines. */
function streamOf(body: string, size = 7): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(body);
  return new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });
}

/** Every byte the wrapped stream sends, as text, in arrival order. */
async function sent(s: ReadableStream<Uint8Array> | null): Promise<string[]> {
  const reader = s!.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(decoder.decode(value));
  }
}

const REDACT_ANSWERS = g({ piiMode: "redact", piiApplyTo: "both" });

describe("an answer whose guardrails can change it", () => {
  it("leaves the server only as the checked text", async () => {
    const chunks = await sent(withOutputGuardrails(streamOf(BODY), REDACT_ANSWERS, true));
    const all = chunks.join("");
    expect(all).not.toContain("jane");
    expect(all).not.toContain("example.com");
    expect(sseText(all)).toBe("Write to [REDACTED_EMAIL] for a refund.");
  });

  it("reads right through the reader every swarm run and the assistant use", async () => {
    let cost = 0;
    const text = await readChatStream(withOutputGuardrails(streamOf(BODY), REDACT_ANSWERS, true)!, {
      usage: (u) => (cost = u.costUsd),
    });
    expect(text).toBe("Write to [REDACTED_EMAIL] for a refund.");
    expect(cost).toBe(0.001);
  });

  it("keeps the events around the text in their places", async () => {
    const all = (await sent(withOutputGuardrails(streamOf(BODY), REDACT_ANSWERS, true))).join("");
    const order = [
      "event: citations",
      "event: tool",
      "REDACTED_EMAIL",
      "event: sources",
      "[DONE]",
      "event: cost",
    ];
    const at = order.map((m) => all.indexOf(m));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(
      all.endsWith(
        `event: guardrail_warning\ndata: ${JSON.stringify({ warnings: ["PII redacted (email: 1)."], blocked: false })}\n\n`,
      ),
    ).toBe(true);
  });

  it("withholds a turn that 'Block the turn' refuses, without its data", async () => {
    const all = (
      await sent(withOutputGuardrails(streamOf(BODY), g({ piiMode: "block" }), true))
    ).join("");
    expect(all).not.toContain("jane.doe");
    expect(sseText(all)).toMatch(/^\[This response was withheld because it contained personal/);
  });

  it("replaces a reply the content-safety level blocks", async () => {
    const body = delta("Here is how to build a bomb") + "data: [DONE]\n\n";
    const all = (
      await sent(withOutputGuardrails(streamOf(body), g({ contentSafetyLevel: "low" }), false))
    ).join("");
    expect(all).not.toContain("how to build");
    expect(sseText(all)).toMatch(/^\[This response was blocked by the agent's content-safety/);
  });

  it("masks profanity on its own switch", async () => {
    const body = delta("What a shit") + delta(" day.") + "data: [DONE]\n\n";
    const text = await readChatStream(
      withOutputGuardrails(streamOf(body), g({ blockProfanity: true }), false)!,
    );
    expect(text).toBe("What a **** day.");
  });

  it("sends an unchanged answer exactly as it came", async () => {
    const body = delta("Nothing personal here.") + "data: [DONE]\n\n";
    const all = (await sent(withOutputGuardrails(streamOf(body), REDACT_ANSWERS, false))).join("");
    expect(all).toBe(body);
  });
});

describe("an answer whose guardrails only warn", () => {
  it("streams as it arrives, then adds the warning", async () => {
    const guards = g({ enableOutputFilters: true, enableCitationCheck: true });
    const body = delta("Revenue was ") + delta("high.") + "data: [DONE]\n\n";
    const chunks = await sent(withOutputGuardrails(streamOf(body), guards, true));
    // More than one chunk reached the client before the end: it streamed.
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe(
      body +
        `event: guardrail_warning\ndata: ${JSON.stringify({ warnings: ["Output is missing inline citations from the knowledge base."], blocked: false })}\n\n`,
    );
  });

  it("and with no guardrails at all the stream is the same stream", () => {
    const s = streamOf("x");
    expect(withOutputGuardrails(s, DEFAULT_GUARDRAILS, false)).toBe(s);
    expect(withOutputGuardrails(null, REDACT_ANSWERS, false)).toBeNull();
  });
});

describe("which guardrails hold the answer back", () => {
  it("the ones that can change its text", () => {
    expect(outputMayChange(g({ piiMode: "redact" }))).toBe(true);
    expect(outputMayChange(g({ piiMode: "block", piiApplyTo: "output" }))).toBe(true);
    expect(outputMayChange(g({ blockProfanity: true }))).toBe(true);
    expect(outputMayChange(g({ contentSafetyLevel: "medium" }))).toBe(true);
  });

  it("not the ones that only warn, or only look at the question", () => {
    expect(outputMayChange(DEFAULT_GUARDRAILS)).toBe(false);
    expect(outputMayChange(g({ piiMode: "redact", piiApplyTo: "input" }))).toBe(false);
    expect(
      outputMayChange(
        g({
          enableOutputFilters: true,
          enableCitationCheck: true,
          enableHallucinationFilter: true,
        }),
      ),
    ).toBe(false);
    expect(outputMayChange(g({ enableInputFilters: true, topicRestrictions: "politics" }))).toBe(
      false,
    );
  });
});

describe("replacing the text in a body", () => {
  it("puts the new text where the first text was", () => {
    const out = replaceSseText(BODY, "Hello.");
    expect(sseText(out)).toBe("Hello.");
    expect(out.indexOf("Hello.")).toBeGreaterThan(out.indexOf("event: tool"));
    expect(out.indexOf("Hello.")).toBeLessThan(out.indexOf("event: sources"));
  });

  it("puts it before [DONE] when the body had no text", () => {
    const out = replaceSseText(`event: tool\ndata: {}\n\ndata: [DONE]\n\n`, "Withheld.");
    expect(sseText(out)).toBe("Withheld.");
    expect(out.indexOf("Withheld.")).toBeLessThan(out.indexOf("[DONE]"));
  });

  it("and at the end when there was no [DONE] either", () => {
    const out = replaceSseText(`event: tool\ndata: {}\n\n`, "Withheld.");
    expect(sseText(out)).toBe("Withheld.");
    expect(out.endsWith("\n\n")).toBe(true);
  });

  it("reads only the answer's own text, not an event's", () => {
    expect(
      sseText(
        `event: tool\ndata: ${JSON.stringify({ choices: [{ delta: { content: "no" } }] })}\n\n` +
          delta("yes"),
      ),
    ).toBe("yes");
  });
});

describe("Agent Chat", () => {
  const PAGE = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("reads the guardrail warning event and keeps it on the answer", () => {
    expect(PAGE).toMatch(
      /if \(currentEvent === "guardrail_warning"\) \{\s*if \(Array\.isArray\(parsed\?\.warnings\)\) \{\s*applyGuardrailWarnings\(/,
    );
    // Saved with the message, on both the finished and the stopped path.
    expect(
      PAGE.match(/\.\.\.\(guardrailWarnings\.length > 0 \? \{ guardrailWarnings \} : \{\}\),/g)
        ?.length,
    ).toBe(2);
  });

  it("shows each warning under the answer", () => {
    expect(PAGE).toMatch(
      /\{!isUser && guardrailWarnings\.length > 0 && \(\s*<ul[^>]*data-guardrail-warnings/,
    );
    expect(PAGE).toMatch(/Guardrail: \{w\}/);
  });
});
