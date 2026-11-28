// What the Agent Chat Inspector needs to show a request and a response the
// way a developer reads them: JSON split into coloured tokens, and the
// streamed response split into its events.
//
// FOUND FROM THE UI. The response is not one JSON document: /api/chat
// answers with a stream of `data: {...}` lines, one per piece of text, each
// repeating id, object, created, model and system_fingerprint. The Inspector
// printed that stream as it came, so a reply of a few sentences was a wall of
// wrapped grey lines, and the answer itself could not be found in it.
//
// Everything here is pure (no React, no DOM), so it is tested directly.

export type JsonTokenKind = "key" | "string" | "number" | "literal" | "plain";
export type JsonToken = { kind: JsonTokenKind; text: string };

// A string, which is a key when a colon follows it; a number; or
// true/false/null. Whatever lies between matches (braces, commas, colons,
// spaces, newlines) is "plain". Only ever run on JSON that JSON.parse
// accepted, so a digit or a `true` outside a string is a value.
const JSON_TOKEN =
  /("(?:[^"\\\n]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

/** Splits JSON text into tokens to colour. Joined back, they are the text. */
export function jsonTokens(src: string): JsonToken[] {
  const out: JsonToken[] = [];
  let last = 0;
  const plain = (text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === "plain") prev.text += text;
    else out.push({ kind: "plain", text });
  };
  for (const m of src.matchAll(JSON_TOKEN)) {
    const at = m.index ?? 0;
    plain(src.slice(last, at));
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        out.push({ kind: "key", text: m[1] });
        plain(m[2]);
      } else {
        out.push({ kind: "string", text: m[1] });
      }
    } else if (m[3] !== undefined) {
      out.push({ kind: "number", text: m[3] });
    } else {
      out.push({ kind: "literal", text: m[0] });
    }
    last = at + m[0].length;
  }
  plain(src.slice(last));
  return out;
}

// Only an object or an array: a bare `42` or `"hi"` is a reply, not a
// document worth formatting.
function parseDocument(text: string): { value: unknown } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return { value: JSON.parse(trimmed) };
  } catch {
    return null;
  }
}

/** The text indented two spaces when it is JSON, otherwise null. */
export function prettyJson(text: string): string | null {
  const doc = parseDocument(text);
  return doc ? JSON.stringify(doc.value, null, 2) : null;
}

export type StreamEvent = {
  /** 1-based, in the order the events arrived. */
  n: number;
  /** The `event:` name, or null for a plain `data:` line (a model chunk). */
  event: string | null;
  /** The data as sent. */
  data: string;
  /** The data indented, when it is JSON; null for `[DONE]` and other text. */
  pretty: string | null;
  /** The text this event adds to the answer, if it is a model chunk. */
  delta: string;
  /** Reasoning text this event adds, for models that stream it. */
  reasoning: string;
};

/** True when the response is a stream of events rather than a document. */
export function looksLikeStream(raw: string): boolean {
  return /^(data|event):/m.test(raw);
}

/**
 * The response split into its events, the same way the chat reads it
 * (playground.tsx): one event per `data:` line, named by the `event:` line
 * before it until a blank line. Comment lines (`: keep-alive`) are skipped.
 * A last line with no newline is kept: a stream that was cut off should
 * still show what arrived.
 */
export function parseStream(raw: string): StreamEvent[] {
  const out: StreamEvent[] = [];
  let name: string | null = null;
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "") {
      name = null;
      continue;
    }
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      name = line.slice(6).trim() || null;
      continue;
    }
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    const doc = parseDocument(data);
    const pretty = doc ? JSON.stringify(doc.value, null, 2) : null;
    let delta = "";
    let reasoning = "";
    if (doc) {
      const d = deltaOf(doc.value);
      if (d) {
        if (typeof d.content === "string") delta = d.content;
        const r = d.reasoning_content ?? d.reasoning;
        if (typeof r === "string") reasoning = r;
      }
    }
    out.push({ n: out.length + 1, event: name, data, pretty, delta, reasoning });
  }
  return out;
}

function deltaOf(parsed: unknown): Record<string, unknown> | null {
  if (!parsed || typeof parsed !== "object") return null;
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const delta = (choices[0] as { delta?: unknown } | null)?.delta;
  return delta && typeof delta === "object" ? (delta as Record<string, unknown>) : null;
}

/** What the model said: the text of every chunk, joined, and its reasoning. */
export function streamAnswer(events: StreamEvent[]): { text: string; reasoning: string } {
  let text = "";
  let reasoning = "";
  for (const e of events) {
    text += e.delta;
    reasoning += e.reasoning;
  }
  return { text, reasoning };
}

/** How many events show at each end before the middle is folded away. */
export const EVENTS_AT_EACH_END = 30;

/**
 * The events to show. A long answer is hundreds of chunks, so only the
 * first and last few show until "Show all" is pressed: the start holds the
 * citations, memory and tool events, and the end holds finish_reason, usage,
 * cost, sources, guardrail events and [DONE].
 */
export function foldEvents<T>(
  events: T[],
  showAll: boolean,
  edge: number = EVENTS_AT_EACH_END,
): { head: T[]; hidden: number; tail: T[] } {
  // Folding away fewer than `edge` events saves nothing worth a click.
  if (showAll || events.length <= edge * 3) return { head: events, hidden: 0, tail: [] };
  return {
    head: events.slice(0, edge),
    hidden: events.length - edge * 2,
    tail: events.slice(events.length - edge),
  };
}

/** A short label for an event's header: the start of its text, quoted. */
export function deltaPreview(delta: string, max = 40): string {
  const flat = delta.replace(/\s+/g, " ");
  const chars = Array.from(flat);
  const cut = chars.length > max ? `${chars.slice(0, max).join("")}…` : flat;
  return JSON.stringify(cut);
}
