// A headless step records what its agent called — see src/lib/chatStream.ts.
//
// The canvas and a schedule ran the same node; the canvas step carried its
// tool events and the scheduled step carried `[]`. The server's stream
// reader is now this pure one, fed bytes here, and a tool node's own call
// takes the agent loop's event shape so one Traces reader serves both.
import { describe, expect, it } from "vitest";

import { readChatStream, TOOL_NODE_PREVIEW_CHARS, toolNodeEvents } from "@/lib/chatStream";

const stream = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      const enc = new TextEncoder();
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });

const sse = (event: string | null, data: string) =>
  `${event ? `event: ${event}\n` : ""}data: ${data}\n\n`;

describe("readChatStream", () => {
  it("returns the text and hands over the cost and every tool event, in order", async () => {
    const usage: unknown[] = [];
    const tools: { type: string; name: string }[] = [];
    const body = stream([
      sse(
        "tool",
        JSON.stringify({ type: "tool_call", name: "ml_list_models", args: "{}", id: "c1" }),
      ),
      sse(
        "tool",
        JSON.stringify({
          type: "tool_result",
          name: "ml_list_models",
          id: "c1",
          ok: true,
          preview: '{"models":[…]}',
        }),
      ),
      sse(null, JSON.stringify({ choices: [{ delta: { content: "One " } }] })),
      sse(null, JSON.stringify({ choices: [{ delta: { content: "model." } }] })),
      sse(
        "cost",
        JSON.stringify({ model: "openai/gpt-4o-mini", costUsd: 0.001, tokensIn: 10, tokensOut: 5 }),
      ),
      "data: [DONE]\n\n",
    ]);
    const text = await readChatStream(body, {
      usage: (u) => usage.push(u),
      tool: (e) => tools.push(e),
    });
    expect(text).toBe("One model.");
    expect(tools.map((t) => `${t.type}:${t.name}`)).toEqual([
      "tool_call:ml_list_models",
      "tool_result:ml_list_models",
    ]);
    expect(usage).toEqual([
      { model: "openai/gpt-4o-mini", costUsd: 0.001, tokensIn: 10, tokensOut: 5 },
    ]);
  });

  it("survives a chunk boundary inside a line, CRLF, and a malformed tool event", async () => {
    const tools: unknown[] = [];
    const call = JSON.stringify({
      type: "tool_call",
      name: "calculator",
      args: '{"expr":"1+1"}',
      id: "x",
    });
    const body = stream([
      "event: tool\r\ndata: " + call.slice(0, 10),
      call.slice(10) + "\r\n\r\n",
      sse("tool", "{not json"),
      sse("tool", JSON.stringify({ type: "something_else" })),
      sse(null, JSON.stringify({ choices: [{ message: { content: "2" } }] })),
    ]);
    const text = await readChatStream(body, { tool: (e) => tools.push(e) });
    expect(text).toBe("2");
    expect(tools).toHaveLength(1);
  });

  // R637. The canvas keeps a step's sources (the `citations` event) and its
  // reasoning; the server read neither, so a deployed step had no sources.
  it("hands over the sources the turn was grounded in, and the model's reasoning", async () => {
    const cited: unknown[] = [];
    let thought = "";
    const passage = { index: 1, documentName: "Refund policy 2026", snippet: "30 days" };
    const body = stream([
      sse("citations", JSON.stringify({ citations: [passage] })),
      sse(null, JSON.stringify({ choices: [{ delta: { reasoning: "Annual plan, " } }] })),
      sse(null, JSON.stringify({ choices: [{ delta: { reasoning_content: "20 days." } }] })),
      sse(null, JSON.stringify({ choices: [{ delta: { content: "Yes [1]." } }] })),
      sse("citations", JSON.stringify({ citations: [] })),
      sse("citations", "{not json"),
      "data: [DONE]\n\n",
    ]);
    const text = await readChatStream(body, {
      citations: (c) => cited.push(...c),
      thinking: (t) => (thought += t),
    });
    expect(text).toBe("Yes [1].");
    expect(cited).toEqual([passage]);
    expect(thought).toBe("Annual plan, 20 days.");
  });

  it("reads the text alone when no handlers are given", async () => {
    const body = stream([
      sse("tool", JSON.stringify({ type: "tool_call", name: "x", args: "{}", id: "1" })),
      sse(null, JSON.stringify({ choices: [{ delta: { content: "hi" } }] })),
    ]);
    expect(await readChatStream(body)).toBe("hi");
  });
});

describe("toolNodeEvents", () => {
  it("records a tool node's call and result in the agent loop's shape, with the ML table", () => {
    const args = { model: "plan", keys: '[{"order_id":1001}]' };
    const ev = toolNodeEvents({
      id: "n1",
      name: "ml_predict",
      args,
      result: {
        ok: true,
        result: JSON.stringify({
          model: "plan",
          version: 7,
          task: "classification",
          predictions: [{ order_id: 1001, prediction: "enterprise" }],
          row_count: 1,
        }),
      },
    });
    expect(ev[0]).toEqual({
      type: "tool_call",
      name: "ml_predict",
      args: JSON.stringify(args),
      id: "n1",
    });
    expect(ev[1]).toMatchObject({ type: "tool_result", name: "ml_predict", id: "n1", ok: true });
    // The same person-readable table the Playground panel gets.
    expect(ev[1]).toMatchObject({
      data: {
        kind: "predict",
        model: "plan",
        rows: [{ order_id: 1001, prediction: "enterprise" }],
      },
    });
  });

  it("records a failure as a failed result with the error as its preview, capped", () => {
    const ev = toolNodeEvents({
      id: "n2",
      name: "kb_search",
      args: { query: "q" },
      result: { ok: false, error: "x".repeat(1000) },
    });
    expect(ev[1]).toMatchObject({ type: "tool_result", ok: false });
    expect((ev[1] as { preview: string }).preview).toHaveLength(TOOL_NODE_PREVIEW_CHARS);
    expect("data" in ev[1]).toBe(false);
  });

  it("marks an ML refusal as not ok even though the node's call returned", () => {
    const ev = toolNodeEvents({
      id: "n3",
      name: "ml_predict",
      args: {},
      result: { ok: true, result: JSON.stringify({ error: 'No model named "x" is available.' }) },
    });
    expect(ev[1]).toMatchObject({ ok: false, data: { kind: "error" } });
  });
});

describe("the internal channel's text and cost (R136)", () => {
  it("reads the cost event the channel sends after [DONE], as AI SQL, OCR and Sheets report it", async () => {
    const { readChatStream: readInternal } = await import("@/utils/internalChat.server");
    const got = await readInternal(
      stream([
        sse(null, JSON.stringify({ choices: [{ delta: { content: '[{"i":0,' } }] })),
        sse(null, JSON.stringify({ choices: [{ delta: { content: '"o":"negative"}]' } }] })),
        "data: [DONE]\n\n",
        sse("cost", JSON.stringify({ model: "google/gemini-3-flash-preview", costUsd: 0.0002835 })),
      ]),
    );
    expect(got).toEqual({ text: '[{"i":0,"o":"negative"}]', cost: 0.0002835 });
  });

  it("no cost event is no cost, not zero", async () => {
    const { readChatStream: readInternal } = await import("@/utils/internalChat.server");
    const got = await readInternal(
      stream([
        sse(null, JSON.stringify({ choices: [{ delta: { content: "42" } }] })),
        "data: [DONE]\n\n",
      ]),
    );
    expect(got).toEqual({ text: "42", cost: null });
  });
});
