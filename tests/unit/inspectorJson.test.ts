// The Agent Chat Inspector shows JSON like code, and the streamed response as
// its events.
//
// FOUND FROM THE UI. The response is a stream of `data: {...}` lines, one per
// piece of text, each repeating id, object, created, model and
// system_fingerprint. The Inspector printed it as it came, in one grey
// colour, so a reply of a few sentences was a wall of wrapped lines and the
// answer itself could not be found in it.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  InspectorResponse,
  JsonBlock,
  MAX_COLOURED_TOKENS,
} from "@/components/playground/InspectorJson";
import {
  EVENTS_AT_EACH_END,
  deltaPreview,
  foldEvents,
  jsonTokens,
  looksLikeStream,
  parseStream,
  prettyJson,
  streamAnswer,
} from "@/lib/inspectorStream";

const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 1764370000,
    model: "gpt-4o-mini",
    system_fingerprint: "fp_1",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

// The shape /api/chat sends: a named preamble, the model's chunks, a
// keep-alive comment, [DONE], then events that need the finished answer.
const STREAM = [
  `event: citations\ndata: ${JSON.stringify({ citations: [] })}\n\n`,
  chunk({ role: "assistant", content: "" }),
  chunk({ reasoning_content: "Add them." }),
  chunk({ content: "5 + 5" }),
  ": keep-alive\n\n",
  chunk({ content: " = 10" }),
  chunk({}, "stop"),
  "data: [DONE]\n\n",
  `event: sources\ndata: ${JSON.stringify({ sources: [] })}\n\n`,
].join("");

const render = (text: string, thinking = false) =>
  renderToStaticMarkup(createElement(InspectorResponse, { text, thinking, onCopy: () => {} }));

describe("JSON tokens", () => {
  const SRC = JSON.stringify(
    { model: "m", n: -1.5, ok: true, none: null, tags: ["a"], say: 'he said "x": 42 true' },
    null,
    2,
  );
  const tokens = jsonTokens(SRC);
  const of = (kind: string) => tokens.filter((t) => t.kind === kind).map((t) => t.text);

  it("joined back, are the text", () => {
    expect(tokens.map((t) => t.text).join("")).toBe(SRC);
  });

  it("tell keys from string values", () => {
    expect(of("key")).toEqual(['"model"', '"n"', '"ok"', '"none"', '"tags"', '"say"']);
    expect(of("string")).toEqual(['"m"', '"a"', '"he said \\"x\\": 42 true"']);
  });

  it("find numbers and true/false/null, but not inside a string", () => {
    expect(of("number")).toEqual(["-1.5"]);
    expect(of("literal")).toEqual(["true", "null"]);
  });
});

describe("prettyJson", () => {
  it("indents an object or an array", () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson("[1]")).toBe("[\n  1\n]");
  });

  it("leaves everything else alone", () => {
    expect(prettyJson("[DONE]")).toBeNull();
    expect(prettyJson("42")).toBeNull();
    expect(prettyJson(STREAM)).toBeNull();
    expect(prettyJson("Answered by the Visual BI analyst.")).toBeNull();
  });
});

describe("the stream", () => {
  const events = parseStream(STREAM);

  it("is recognised as a stream, and a document is not", () => {
    expect(looksLikeStream(STREAM)).toBe(true);
    expect(looksLikeStream('{"error":"x"}')).toBe(false);
  });

  it("splits into one event per data line, comments skipped", () => {
    expect(events.map((e) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(events.map((e) => e.event)).toEqual([
      "citations",
      null,
      null,
      null,
      null,
      null,
      null,
      "sources",
    ]);
    expect(events[6].data).toBe("[DONE]");
    expect(events[6].pretty).toBeNull();
    expect(events[3].pretty).toContain('\n  "object": "chat.completion.chunk",');
  });

  it("gives back what the model said, and its reasoning", () => {
    expect(streamAnswer(events)).toEqual({ text: "5 + 5 = 10", reasoning: "Add them." });
  });

  it("reads the same with CRLF line ends", () => {
    expect(parseStream(STREAM.replace(/\n/g, "\r\n"))).toEqual(events);
  });

  it("keeps a last event with no newline, from a stream that was cut off", () => {
    const cut = parseStream(
      chunk({ content: "a" }) + 'data: {"choices":[{"delta":{"content":"b"}}]}',
    );
    expect(streamAnswer(cut).text).toBe("ab");
  });
});

describe("a long stream", () => {
  const many = Array.from({ length: 523 }, (_, i) => i + 1);

  it("shows the first and last events and folds the middle", () => {
    const f = foldEvents(many, false);
    expect(f.head).toEqual(many.slice(0, EVENTS_AT_EACH_END));
    expect(f.tail).toEqual(many.slice(-EVENTS_AT_EACH_END));
    expect(f.hidden).toBe(523 - EVENTS_AT_EACH_END * 2);
  });

  it("shows everything after Show all, or when it is short", () => {
    expect(foldEvents(many, true)).toEqual({ head: many, hidden: 0, tail: [] });
    const short = many.slice(0, EVENTS_AT_EACH_END * 3);
    expect(foldEvents(short, false)).toEqual({ head: short, hidden: 0, tail: [] });
  });

  it("labels a chunk with the start of its text", () => {
    expect(deltaPreview("Hello")).toBe('"Hello"');
    expect(deltaPreview(`${"a".repeat(50)}\nb`)).toBe(`"${"a".repeat(40)}…"`);
  });
});

describe("the Response view", () => {
  it("opens on Events, numbered and named, on a dark background", () => {
    const html = render(STREAM);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Events<span[^>]*>8<\/span>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Answer</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Raw</);
    expect(html).toContain("bg-[#0d1117]");
    expect(html).toContain(">#1<");
    expect(html).toContain(">citations<");
    expect(html).toContain(">chunk<");
    expect(html).toContain("&quot;5 + 5&quot;");
    expect(html).toContain(">[DONE]<");
  });

  it("colours keys, strings and numbers", () => {
    const html = render(STREAM);
    expect(html).toContain('<span class="text-[#79c0ff]">&quot;object&quot;</span>');
    expect(html).toContain('<span class="text-[#7ee787]">&quot;chat.completion.chunk&quot;</span>');
    expect(html).toContain('<span class="text-[#ffa657]">1764370000</span>');
    expect(html).toContain('<span class="text-[#d2a8ff]">null</span>');
  });

  it("shows the model's text as text, never as HTML", () => {
    const html = render(chunk({ content: "<img src=x onerror=alert(1)>" }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("shows a JSON response formatted, with no stream views", () => {
    const html = render('{"error":"Guardrail","status":422}');
    expect(html).not.toContain("Response view");
    expect(html).toContain('<span class="text-[#79c0ff]">&quot;error&quot;</span>');
    expect(html).toContain('<span class="text-[#ffa657]">422</span>');
  });

  it("shows plain text as it is, and says when nothing came yet", () => {
    const html = render("Answered by the Visual BI analyst (plan → SQL → execute).");
    expect(html).toContain("Answered by the Visual BI analyst");
    expect(html).not.toContain("<span class=");
    expect(render("", true)).toContain("Waiting for first byte…");
    expect(render("", false)).toContain("(empty)");
  });

  it("shows a huge block uncoloured", () => {
    const big = JSON.stringify(Array.from({ length: MAX_COLOURED_TOKENS }, (_, i) => i));
    const html = renderToStaticMarkup(createElement(JsonBlock, { text: big }));
    expect(html).not.toContain("<span");
    expect(html).toContain("bg-[#0d1117]");
  });

  it("puts nothing it was sent into innerHTML", () => {
    const code = readFileSync("src/components/playground/InspectorJson.tsx", "utf8");
    expect(code).not.toContain("dangerouslySetInnerHTML");
  });
});

describe("the Inspector uses it", () => {
  const PAGE = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
  const between = (from: string, to: string) => {
    const a = PAGE.indexOf(from);
    const b = PAGE.indexOf(to, a);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    return PAGE.slice(a, b);
  };

  it("for the request, the response and the headers", () => {
    const inspector = between("function RequestResponseInspector(", "type TraceRow");
    expect(inspector).toContain("<JsonValue value={exchange.requestBody}");
    expect(inspector).toContain(
      "<InspectorResponse text={exchange.responseText} thinking={thinking} onCopy={copy} />",
    );
    expect(inspector).toContain("<JsonValue value={exchange.responseHeaders}");
    expect(inspector).not.toContain("<pre");
  });

  it("for a tool call's arguments and result", () => {
    const tools = between("function ToolEventsPanel(", "function AttachmentChips(");
    expect(tools).toContain("json={argsAreJson}");
    expect(tools).toContain("json={previewJson !== null}");
    expect(tools).not.toContain("<pre");
  });
});
