// Amazon Bedrock's Converse API, in and out of the OpenAI Chat Completions
// shape every surface of this app speaks.
//
// Bedrock has one request shape for every model it hosts (Converse), and it is
// not OpenAI's: system text is a list beside the messages, a tool's result is
// a user message, roles must alternate, and a stream is binary frames. With
// the translation in one place, a Bedrock connection is used like any other:
// agents with tools, the AI Analyst, dashboards, Sheets, generators.
//
// Pure: no fetch and no node APIs, so every conversion is tested directly.
import { recordOf } from "@/lib/jsonRecord";
import { IMAGE_NOT_SENT, parseDataUrl } from "./imageParts";

export type ConverseBlock =
  | { text: string }
  | { image: { format: string; source: { bytes: string } } }
  | { toolUse: { toolUseId: string; name: string; input: Record<string, unknown> } }
  | { toolResult: { toolUseId: string; content: { text: string }[] } };

export type ConverseMessage = { role: "user" | "assistant"; content: ConverseBlock[] };

export type ConverseRequest = {
  messages: ConverseMessage[];
  system?: { text: string }[];
  inferenceConfig: {
    maxTokens: number;
    temperature?: number;
    topP?: number;
    stopSequences?: string[];
  };
  toolConfig?: {
    tools: {
      toolSpec: {
        name: string;
        description?: string;
        inputSchema: { json: Record<string, unknown> };
      };
    }[];
    toolChoice?: { auto: object } | { any: object } | { tool: { name: string } };
  };
};

const IMAGE_FORMATS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
};

const DEFAULT_MAX_TOKENS = 8192;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A message's content as Converse blocks. Bedrock refuses a blank text block, so none is made. */
function contentBlocks(content: unknown): ConverseBlock[] {
  if (typeof content === "string") return content.trim() ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [];
  const out: ConverseBlock[] = [];
  for (const part of content) {
    const p = recordOf(part);
    if (p.type === "text") {
      if (str(p.text).trim()) out.push({ text: str(p.text) });
      continue;
    }
    if (p.type !== "image_url") continue;
    const data = parseDataUrl(str(recordOf(p.image_url).url));
    const format = data ? IMAGE_FORMATS[data.mediaType] : undefined;
    // Bedrock takes an image's bytes, never a link to one.
    out.push(
      data && format
        ? { image: { format, source: { bytes: data.data } } }
        : { text: `[${IMAGE_NOT_SENT}]` },
    );
  }
  return out;
}

/** A tool call's arguments as the object Converse wants; anything else is an empty one. */
function argumentsOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string") return recordOf(raw);
  try {
    return recordOf(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

function toolChoiceOf(
  choice: unknown,
): NonNullable<ConverseRequest["toolConfig"]>["toolChoice"] | undefined {
  if (choice === "required") return { any: {} };
  const name = str(recordOf(recordOf(choice).function).name);
  if (name) return { tool: { name } };
  // "auto" is what Bedrock does anyway, and some models refuse the field.
  return undefined;
}

/**
 * An OpenAI chat request as a Converse request. The streaming flag, the model
 * and anything Bedrock has no place for (response_format, usage options) are
 * left out: the model goes in the address, and the callers that want JSON say
 * so in their prompt as well.
 */
export function toConverseRequest(body: Record<string, unknown>): ConverseRequest {
  const tools = (Array.isArray(body.tools) ? body.tools : [])
    .map((t) => recordOf(recordOf(t).function))
    .filter((f) => str(f.name));
  // tool_choice "none": the tools stay out of the request, as they would not be called.
  const withTools = tools.length > 0 && body.tool_choice !== "none";

  const system: { text: string }[] = [];
  const messages: ConverseMessage[] = [];
  const push = (role: ConverseMessage["role"], content: ConverseBlock[]) => {
    if (!content.length) return;
    const last = messages[messages.length - 1];
    // Roles must alternate: two messages in a row from one side are one message.
    if (last?.role === role) last.content.push(...content);
    else messages.push({ role, content });
  };

  for (const raw of Array.isArray(body.messages) ? body.messages : []) {
    const m = recordOf(raw);
    if (m.role === "system" || m.role === "developer") {
      const text = contentBlocks(m.content)
        .map((b) => ("text" in b ? b.text : ""))
        .filter(Boolean)
        .join("\n");
      if (text) system.push({ text });
      continue;
    }
    if (m.role === "tool") {
      const text = str(m.content) || "(no output)";
      // Bedrock refuses tool blocks in a request that defines no tools, which
      // is what the last call of a tool loop is: the result goes as words.
      push(
        "user",
        withTools
          ? [{ toolResult: { toolUseId: str(m.tool_call_id), content: [{ text }] } }]
          : [{ text: `Tool result:\n${text}` }],
      );
      continue;
    }
    if (m.role === "assistant") {
      const blocks = contentBlocks(m.content);
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const call = recordOf(c);
        const fn = recordOf(call.function);
        if (!str(fn.name)) continue;
        blocks.push(
          withTools
            ? {
                toolUse: {
                  toolUseId: str(call.id),
                  name: str(fn.name),
                  input: argumentsOf(fn.arguments),
                },
              }
            : { text: `(Called the tool ${str(fn.name)} with ${str(fn.arguments) || "{}"})` },
        );
      }
      push("assistant", blocks);
      continue;
    }
    push("user", contentBlocks(m.content));
  }
  // The first message must be the person's.
  if (messages[0]?.role !== "user") messages.unshift({ role: "user", content: [{ text: "…" }] });

  const cap = Number(body.max_completion_tokens ?? body.max_tokens);
  const stop = Array.isArray(body.stop) ? body.stop.map(str).filter(Boolean) : [str(body.stop)];
  const choice = toolChoiceOf(body.tool_choice);
  return {
    messages,
    ...(system.length ? { system } : {}),
    inferenceConfig: {
      maxTokens: Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : DEFAULT_MAX_TOKENS,
      ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
      ...(typeof body.top_p === "number" ? { topP: body.top_p } : {}),
      ...(stop.filter(Boolean).length ? { stopSequences: stop.filter(Boolean) } : {}),
    },
    ...(withTools
      ? {
          toolConfig: {
            tools: tools.map((f) => ({
              toolSpec: {
                name: str(f.name),
                ...(str(f.description) ? { description: str(f.description) } : {}),
                inputSchema: {
                  json: Object.keys(recordOf(f.parameters)).length
                    ? recordOf(f.parameters)
                    : { type: "object", properties: {} },
                },
              },
            })),
            ...(choice ? { toolChoice: choice } : {}),
          },
        }
      : {}),
  };
}

/** Why the model stopped, in OpenAI's words. */
export function finishReason(stop: unknown): string {
  switch (stop) {
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    case "guardrail_intervened":
    case "content_filtered":
      return "content_filter";
    default:
      return "stop";
  }
}

/** Tokens in and out, in OpenAI's names. What was read from a cache is input too. */
export function usageOf(raw: unknown): {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
} | null {
  const u = recordOf(raw);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const prompt = n(u.inputTokens) + n(u.cacheReadInputTokens) + n(u.cacheWriteInputTokens);
  const completion = n(u.outputTokens);
  if (!prompt && !completion) return null;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
  };
}

/** A Converse answer as an OpenAI chat completion. */
export function fromConverseResponse(json: unknown, model: string): Record<string, unknown> {
  const j = recordOf(json);
  const blocks = recordOf(recordOf(j.output).message).content;
  let text = "";
  const toolCalls: Record<string, unknown>[] = [];
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const block = recordOf(b);
    if (typeof block.text === "string") text += block.text;
    const use = recordOf(block.toolUse);
    if (str(use.name)) {
      toolCalls.push({
        id: str(use.toolUseId),
        type: "function",
        function: { name: str(use.name), arguments: JSON.stringify(use.input ?? {}) },
      });
    }
  }
  const usage = usageOf(j.usage);
  return {
    id: "chatcmpl-bedrock",
    object: "chat.completion",
    model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: text || (toolCalls.length ? null : ""),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: finishReason(j.stopReason),
      },
    ],
    ...(usage ? { usage } : {}),
  };
}

// ── The stream ──────────────────────────────────────────────────────────────

export type StreamFrame = { type: string; exception: boolean; payload: Record<string, unknown> };

/**
 * The complete frames in `buffer`, and the bytes after them.
 *
 * AWS event stream framing: total length, headers length and a checksum (4
 * bytes each), the headers, the payload, a checksum. A header is a name, a
 * type and a value; the ones read here are strings (type 7). The event's name
 * is a header, and so is an error's: a frame of type "exception" is the model
 * failing after its answer began.
 */
export function readFrames(buffer: Uint8Array): { frames: StreamFrame[]; rest: Uint8Array } {
  const frames: StreamFrame[] = [];
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const utf8 = new TextDecoder();
  let at = 0;
  while (at + 12 <= buffer.length) {
    const total = view.getUint32(at, false);
    if (total < 16 || at + total > buffer.length) break;
    const headersEnd = at + 12 + view.getUint32(at + 4, false);
    const headers: Record<string, string> = {};
    let h = at + 12;
    while (h < headersEnd) {
      const nameLength = view.getUint8(h);
      const name = utf8.decode(buffer.subarray(h + 1, h + 1 + nameLength));
      h += 1 + nameLength;
      const kind = view.getUint8(h);
      h += 1;
      if (kind !== 7) break; // Bedrock's own headers are strings; nothing after matters here.
      const length = view.getUint16(h, false);
      headers[name] = utf8.decode(buffer.subarray(h + 2, h + 2 + length));
      h += 2 + length;
    }
    let payload: Record<string, unknown> = {};
    try {
      payload = recordOf(JSON.parse(utf8.decode(buffer.subarray(headersEnd, at + total - 4))));
    } catch {
      /* a frame with no JSON says nothing */
    }
    const exception = headers[":message-type"] === "exception" || !!headers[":exception-type"];
    frames.push({
      type: headers[":exception-type"] || headers[":event-type"] || "",
      exception,
      payload,
    });
    at += total;
  }
  return { frames, rest: buffer.slice(at) };
}

/** A model that failed after its answer began, or never sent one. */
export class BedrockStreamError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "BedrockStreamError";
  }
}

/**
 * Turns Converse stream events into OpenAI chunks, one stream's worth: it
 * numbers the tool calls, whose index OpenAI counts on its own and Bedrock
 * counts together with the text blocks.
 */
export function chunkMaker(model: string) {
  const toolIndex = new Map<number, number>();
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({
    id: "chatcmpl-bedrock",
    object: "chat.completion.chunk",
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  return (f: StreamFrame): Record<string, unknown>[] => {
    if (f.exception) {
      throw new BedrockStreamError(f.type, str(f.payload.message) || f.type || "the model failed");
    }
    const block = Number(f.payload.contentBlockIndex ?? 0);
    switch (f.type) {
      case "contentBlockStart": {
        const use = recordOf(recordOf(f.payload.start).toolUse);
        if (!str(use.name)) return [];
        const index = toolIndex.size;
        toolIndex.set(block, index);
        return [
          chunk({
            tool_calls: [
              {
                index,
                id: str(use.toolUseId),
                type: "function",
                function: { name: str(use.name), arguments: "" },
              },
            ],
          }),
        ];
      }
      case "contentBlockDelta": {
        const delta = recordOf(f.payload.delta);
        if (typeof delta.text === "string")
          return delta.text ? [chunk({ content: delta.text })] : [];
        const input = recordOf(delta.toolUse).input;
        const index = toolIndex.get(block);
        if (typeof input === "string" && input && index !== undefined)
          return [chunk({ tool_calls: [{ index, function: { arguments: input } }] })];
        return [];
      }
      case "messageStop":
        return [chunk({}, finishReason(f.payload.stopReason))];
      case "metadata": {
        const usage = usageOf(f.payload.usage);
        // OpenAI's last chunk: no choices, the usage alone.
        return usage
          ? [{ id: "chatcmpl-bedrock", object: "chat.completion.chunk", model, choices: [], usage }]
          : [];
      }
      default:
        return [];
    }
  };
}

// ── Limits a model has and the caller could not know ────────────────────────

/**
 * The request to try instead when a model refuses one for a setting it does
 * not take, or null when the refusal is about something else.
 *
 * Models on Bedrock differ in ways nothing lists: some take no temperature,
 * some no system text, and each has its own most tokens per answer, under the
 * app's usual 8,192 for several. The refusal names the reason, so the call is
 * made again without the thing refused, once for each.
 */
export function adjustedRequest(req: ConverseRequest, message: string): ConverseRequest | null {
  const limit = /(?:maximum tokens|max_?tokens|maxTokens)[\s\S]{0,160}?limit (?:of|is) (\d+)/i.exec(
    message,
  );
  if (limit && Number(limit[1]) > 0 && Number(limit[1]) < req.inferenceConfig.maxTokens) {
    return { ...req, inferenceConfig: { ...req.inferenceConfig, maxTokens: Number(limit[1]) } };
  }
  const { temperature, topP, ...rest } = req.inferenceConfig;
  if ((temperature !== undefined || topP !== undefined) && /temperature|top_?p/i.test(message)) {
    return { ...req, inferenceConfig: rest };
  }
  if (req.system?.length && /system (?:messages?|prompts?|role|text)/i.test(message)) {
    const [first, ...others] = req.messages;
    const text = req.system.map((s) => s.text).join("\n\n");
    return {
      messages: first
        ? [{ ...first, content: [{ text }, ...first.content] }, ...others]
        : [{ role: "user", content: [{ text }] }],
      inferenceConfig: req.inferenceConfig,
      ...(req.toolConfig ? { toolConfig: req.toolConfig } : {}),
    };
  }
  return null;
}

// ── The models a region offers ──────────────────────────────────────────────

export type BedrockModel = { id: string; name: string; readsImages: boolean };

const baseModelId = (arn: string): string => arn.slice(arn.lastIndexOf("/") + 1);

/**
 * The chat models a region offers, as the picker lists them.
 *
 * A model is called by its own id where AWS serves it on demand there. Many,
 * the newest among them, are served only through an inference profile, whose
 * id is the model's with the group of regions in front (apac., eu., global.):
 * the bare id is refused, so the profile is listed in its place. A profile
 * beside a model served on demand is listed too: it has its own quota.
 */
export function bedrockModels(foundation: unknown, profiles: readonly unknown[]): BedrockModel[] {
  type Base = { name: string; readsImages: boolean; onDemand: boolean };
  const bases = new Map<string, Base>();
  const summaries = recordOf(foundation).modelSummaries;
  for (const s of Array.isArray(summaries) ? summaries : []) {
    const m = recordOf(s);
    const id = str(m.modelId);
    const outputs = Array.isArray(m.outputModalities) ? m.outputModalities : [];
    const inputs = Array.isArray(m.inputModalities) ? m.inputModalities : [];
    if (!id || !outputs.includes("TEXT") || !inputs.includes("TEXT")) continue;
    // On its way out: AWS stops new customers from using it, and then everyone.
    if (recordOf(m.modelLifecycle).status === "LEGACY") continue;
    const types = Array.isArray(m.inferenceTypesSupported) ? m.inferenceTypesSupported : [];
    const maker = str(m.providerName);
    const name = str(m.modelName) || id;
    bases.set(id, {
      name:
        maker && !name.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${name}` : name,
      readsImages: inputs.includes("IMAGE"),
      onDemand: types.includes("ON_DEMAND"),
    });
  }
  const out = new Map<string, BedrockModel>();
  for (const [id, b] of bases)
    if (b.onDemand) out.set(id, { id, name: b.name, readsImages: b.readsImages });
  for (const p of profiles) {
    const s = recordOf(p);
    const id = str(s.inferenceProfileId);
    if (!id || (str(s.status) && str(s.status) !== "ACTIVE")) continue;
    const models = Array.isArray(s.models) ? s.models : [];
    // Its own region's copy says what the model is; a global profile's list
    // may hold only other regions', and then its id does.
    const base =
      models.map((m) => bases.get(baseModelId(str(recordOf(m).modelArn)))).find(Boolean) ??
      bases.get(id.replace(/^[a-z-]+\./, ""));
    if (!base) continue;
    out.set(id, {
      id,
      name: str(s.inferenceProfileName) || base.name,
      readsImages: base.readsImages,
    });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
