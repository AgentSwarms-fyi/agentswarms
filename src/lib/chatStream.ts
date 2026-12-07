// What a headless swarm step records about the tools its agent called.
//
// The browser runtime reads /api/chat's SSE stream and keeps three things
// per node: the text, the `cost` event, and every `tool` event — which the
// canvas tracer writes to `swarm_run_steps.tool_calls`. The server executor
// read the same stream for text and cost and dropped every `tool` event on
// the floor, and its tracer had no field to put one in. Measured live
// (ADVERSARIAL_LOG R3): the same swarm, the same node, the same input — the
// canvas step carried `[{type:"tool_call", name:"ml_list_models"…},
// {type:"tool_result", ok:true…}]`; the scheduled step carried `[]` with the
// same output. So the Swarm Traces page showed a deployed run as if its
// agents never used a tool, on exactly the path where nobody was watching
// the canvas — and a claim like "I called the tool" could not be checked.
//
// This module is the stream reader and the tool-node event shape, pure, so
// a test can feed them bytes and read what comes out.
import { mlToolData } from "@/lib/mlToolResult";
import type { ToolEvent } from "@/utils/tools/loop.server";

export type ChatUsage = { model?: string; costUsd: number; tokensIn: number; tokensOut: number };

/** A tool node's result preview, the same length the agent loop keeps. */
export const TOOL_NODE_PREVIEW_CHARS = 400;

/**
 * Read an OpenAI-compatible SSE body to the assistant's text, handing the
 * platform's `cost` and `tool` events to the caller as they arrive. A
 * malformed event is telemetry and is skipped; it never ends the read.
 * `delta` hands over each piece of text as it arrives, for a page that
 * shows the answer while it streams.
 *
 * `[DONE]` is not the end of the body: the platform's `cost` event comes
 * after it, usually in the same chunk. Prompt Compare had its own reader
 * that stopped at `[DONE]` and so never saw a cost (R194).
 */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  on: {
    usage?: (u: ChatUsage) => void;
    tool?: (e: ToolEvent) => void;
    delta?: (text: string) => void;
    /**
     * The knowledge-base passages the turn was grounded in, from the
     * `citations` event /api/chat sends before the answer. The canvas keeps
     * them on its step as `rag_chunks`; a headless step had none (R637).
     */
    citations?: (c: unknown[]) => void;
    /** Each piece of the model's reasoning, as the canvas keeps it (R637). */
    thinking?: (text: string) => void;
  } = {},
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let event = "message";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line === "") {
        event = "message";
        continue;
      }
      if (line.startsWith("event: ")) {
        event = line.slice(7).trim();
        continue;
      }
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === "[DONE]") continue;
      // A turn that failed after its headers went early (R481): the error,
      // and the status it would have had, as an event.
      if (event === "error") {
        let message = "The chat failed";
        try {
          const e = JSON.parse(payload) as { error?: string };
          if (e.error) message = e.error;
        } catch {
          /* the default */
        }
        throw new Error(message);
      }
      if (event === "cost") {
        try {
          const c = JSON.parse(payload) as {
            model?: string;
            costUsd?: number;
            tokensIn?: number;
            tokensOut?: number;
          };
          on.usage?.({
            model: c.model,
            costUsd: c.costUsd ?? 0,
            tokensIn: c.tokensIn ?? 0,
            tokensOut: c.tokensOut ?? 0,
          });
        } catch {
          /* telemetry only — never break the run */
        }
        continue;
      }
      if (event === "tool") {
        // The same events the canvas records on its step (captureMeta →
        // toolCalls): a call and its result, with the result's preview.
        try {
          const e = JSON.parse(payload) as ToolEvent;
          if (e && (e.type === "tool_call" || e.type === "tool_result")) on.tool?.(e);
        } catch {
          /* telemetry only */
        }
        continue;
      }
      if (event === "citations") {
        try {
          const c = JSON.parse(payload) as { citations?: unknown };
          if (Array.isArray(c.citations) && c.citations.length > 0) on.citations?.(c.citations);
        } catch {
          /* telemetry only */
        }
        continue;
      }
      if (event !== "message") continue;
      try {
        type Said = {
          content?: string;
          reasoning?: string;
          reasoning_content?: string;
          thinking?: string;
        };
        const p = JSON.parse(payload) as { choices?: { delta?: Said; message?: Said }[] };
        const delta = p.choices?.[0]?.delta?.content ?? p.choices?.[0]?.message?.content ?? "";
        if (typeof delta === "string" && delta) {
          text += delta;
          on.delta?.(delta);
        }
        // The same fields the canvas reads its reasoning from.
        const reasoning =
          p.choices?.[0]?.delta?.reasoning ??
          p.choices?.[0]?.delta?.reasoning_content ??
          p.choices?.[0]?.delta?.thinking ??
          p.choices?.[0]?.message?.reasoning ??
          p.choices?.[0]?.message?.reasoning_content ??
          "";
        if (typeof reasoning === "string" && reasoning) on.thinking?.(reasoning);
      } catch {
        /* keep-alive */
      }
    }
  }
  return text.trim();
}

/**
 * A tool node's call, recorded in the shape the agent loop emits — one
 * `tool_call` and one `tool_result` — so the step reader on the Traces
 * page serves both without knowing which kind of node made the call. An
 * ML result carries the same person-readable `data` the Playground panel
 * gets, built here because the full result exists only at this point.
 */
export function toolNodeEvents(args: {
  id: string;
  name: string;
  args: Record<string, string>;
  result: { ok: true; result: string } | { ok: false; error: string };
}): ToolEvent[] {
  const body = args.result.ok ? args.result.result : args.result.error;
  const data = args.result.ok
    ? (mlToolData(args.name, args.result.result) ?? undefined)
    : undefined;
  return [
    { type: "tool_call", name: args.name, args: JSON.stringify(args.args), id: args.id },
    {
      type: "tool_result",
      name: args.name,
      id: args.id,
      ok: args.result.ok && data?.kind !== "error",
      preview: body.slice(0, TOOL_NODE_PREVIEW_CHARS),
      ...(data ? { data } : {}),
    },
  ];
}
