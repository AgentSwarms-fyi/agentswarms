// Agent Chat's attached images reach a model that reads them.
//
// FOUND 2026-12-15, fixing the attachment limits: /api/chat flattened every
// chat model's messages to text, so an attached photo reached the model as
// "[image: data:image/jpeg;base64,/9j/4AAQ…]", sixty characters of base64,
// and only image-generation models were ever sent the picture. Now the route
// sends images to a provider whose adapter can (IMAGE_PROVIDERS), for a model
// that reads them (lib/visionModels, OpenRouter's catalogue first); otherwise
// each image becomes a note saying why, and the response says so.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { modelReadsImages, readsImagesFromModality } from "@/lib/visionModels";
import {
  IMAGE_NOT_SENT,
  imagePartCount,
  parseDataUrl,
  textOnly,
  toAnthropicContent,
  toGeminiParts,
} from "@/utils/providers/imageParts";
import type { RichChatMessage } from "@/utils/providers/types";

const transport = vi.hoisted(() => ({
  value: { endpointUrl: "https://or.example/api/v1/chat/completions", apiKey: "k" } as {
    endpointUrl: string;
    apiKey?: string;
  } | null,
}));
vi.mock("@/utils/providers/credentials.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/credentials.server")>()),
  resolveOpenAICompatTransport: async () => transport.value,
}));

import { catalogueInputs, imageSupport } from "@/utils/providers/visionSupport.server";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const turn: RichChatMessage = {
  role: "user",
  content: [
    { type: "text", text: "what is in this?" },
    { type: "text", text: "[Attached image: harbour.jpg]" },
    { type: "image_url", image_url: { url: PNG } },
  ],
};

describe("which models read images", () => {
  it("reads a modality string by what goes in, not what comes out", () => {
    expect(readsImagesFromModality("text+image->text")).toBe(true);
    expect(readsImagesFromModality("text->text")).toBe(false);
    expect(readsImagesFromModality("text->image")).toBe(false);
    expect(readsImagesFromModality("")).toBeNull();
    expect(readsImagesFromModality(undefined)).toBeNull();
  });

  it("knows the common families by name, and says null when it cannot tell", () => {
    const cases: [string, string, boolean | null][] = [
      ["openai", "gpt-4o-mini", true],
      ["openai", "gpt-4.1", true],
      ["openai", "gpt-5-nano", true],
      ["openai", "o3-mini", false],
      ["openai", "gpt-3.5-turbo", false],
      ["openai", "my-fine-tune", null],
      ["anthropic", "claude-sonnet-4-5", true],
      ["anthropic", "claude-3-haiku-20240307", true],
      ["anthropic", "claude-2.1", false],
      ["gemini", "gemini-2.5-flash", true],
      ["gemini", "models/gemini-1.5-pro", true],
      ["grok", "grok-4", true],
      ["grok", "grok-3-mini", false],
      ["groq", "meta-llama/llama-4-scout-17b-16e-instruct", true],
      ["groq", "llama-3.3-70b-versatile", null],
      ["ollama", "llava:13b", true],
      ["ollama", "gemma3:4b", true],
      ["ollama", "llama3.1", null],
      ["qwen", "qwen-vl-max", true],
      ["qwen", "qwen-max", null],
      ["openrouter", "openai/gpt-4o", true],
      ["openrouter", "anthropic/claude-3.5-sonnet", true],
      ["openrouter", "google/gemma-3-27b-it:free", true],
      ["openrouter", "deepseek/deepseek-chat", null],
      ["openrouter", "~anthropic/claude-haiku-latest", true],
      ["bedrock", "anthropic.claude-3-5-sonnet", true],
      ["bedrock", "meta.llama3-1-70b-instruct-v1:0", null],
    ];
    for (const [provider, id, want] of cases) {
      expect(modelReadsImages(provider, id), `${provider} ${id}`).toBe(want);
    }
  });
});

describe("OpenRouter's catalogue is asked first", () => {
  beforeEach(() => {
    transport.value = { endpointUrl: "https://or.example/api/v1/chat/completions", apiKey: "k" };
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads input_modalities, or the modality string when that is all there is", () => {
    const inputs = catalogueInputs({
      data: [
        { id: "a/vision", architecture: { input_modalities: ["text", "image"] } },
        { id: "b/text", architecture: { input_modalities: ["text"] } },
        { id: "C/Old", architecture: { modality: "text+image->text" } },
        { id: "d/bare" },
      ],
    });
    expect(inputs.get("a/vision")).toBe(true);
    expect(inputs.get("b/text")).toBe(false);
    expect(inputs.get("c/old")).toBe(true);
    expect(inputs.get("d/bare")).toBeNull();
    expect(catalogueInputs("nonsense").size).toBe(0);
  });

  it("asks once per address and keeps the answer, with the caller's key", async () => {
    transport.value = { endpointUrl: "https://or-keep.example/v1/chat/completions", apiKey: "k1" };
    const asked: { url: string; auth: string | undefined }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      asked.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
      return Response.json({
        data: [
          { id: "deepseek/deepseek-chat", architecture: { input_modalities: ["text"] } },
          { id: "mistralai/pixtral-large", architecture: { input_modalities: ["text", "image"] } },
        ],
      });
    }) as unknown as typeof import("@/utils/ssrfGuard.server").providerFetch;
    const say = (model: string) =>
      imageSupport({ userId: "u", provider: "openrouter", model, fetcher });
    expect(await say("mistralai/pixtral-large")).toBe(true);
    // The catalogue's no beats the name rules' "cannot tell".
    expect(await say("deepseek/deepseek-chat")).toBe(false);
    expect(asked).toEqual([{ url: "https://or-keep.example/v1/models", auth: "Bearer k1" }]);
  });

  it("falls back to the name rules when the catalogue cannot be read", async () => {
    transport.value = { endpointUrl: "https://or-down.example/v1/chat/completions" };
    const fetcher = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof import("@/utils/ssrfGuard.server").providerFetch;
    expect(
      await imageSupport({ userId: "u", provider: "openrouter", model: "openai/gpt-4o", fetcher }),
    ).toBe(true);
    expect(
      await imageSupport({
        userId: "u",
        provider: "openrouter",
        model: "deepseek/deepseek-chat",
        fetcher,
      }),
    ).toBeNull();
  });

  it("judges other providers by name, without asking anything", async () => {
    const fetcher = vi.fn();
    expect(
      await imageSupport({
        userId: "u",
        provider: "openai",
        model: "gpt-4o",
        fetcher: fetcher as never,
      }),
    ).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("each provider's API gets images in its own shape", () => {
  it("counts image parts, and turns them into notes for a text-only adapter", () => {
    expect(imagePartCount([turn, { role: "assistant", content: "ok" }])).toBe(1);
    expect(textOnly([turn])[0]!.content).toBe(
      `what is in this?\n[Attached image: harbour.jpg]\n[${IMAGE_NOT_SENT}]`,
    );
    expect(textOnly([turn], "not sent: x does not read images")[0]!.content).toContain(
      "[not sent: x does not read images]",
    );
    // A message the route received as null text is empty, not "null".
    expect(textOnly([{ role: "user", content: null as unknown as string }])[0]!.content).toBe("");
  });

  it("reads a data URL, and nothing else", () => {
    expect(parseDataUrl(PNG)).toEqual({ mediaType: "image/png", data: "iVBORw0KGgo=" });
    expect(parseDataUrl("https://example.com/a.png")).toBeNull();
    expect(parseDataUrl("data:text/plain,hello")).toBeNull();
  });

  it("gives Anthropic image blocks", () => {
    expect(toAnthropicContent("hi")).toBe("hi");
    expect(toAnthropicContent(turn.content)).toEqual([
      { type: "text", text: "what is in this?" },
      { type: "text", text: "[Attached image: harbour.jpg]" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
    ]);
    expect(
      toAnthropicContent([{ type: "image_url", image_url: { url: "https://x/a.png" } }]),
    ).toEqual([{ type: "image", source: { type: "url", url: "https://x/a.png" } }]);
  });

  it("gives Gemini inline data, and a note for a link it cannot read", () => {
    expect(toGeminiParts("hi")).toEqual([{ text: "hi" }]);
    expect(toGeminiParts(turn.content)[2]).toEqual({
      inline_data: { mime_type: "image/png", data: "iVBORw0KGgo=" },
    });
    expect(toGeminiParts([{ type: "image_url", image_url: { url: "https://x/a.png" } }])).toEqual([
      { text: `[${IMAGE_NOT_SENT}]` },
    ]);
  });
});

describe("the wiring", () => {
  const chat = readFileSync("src/routes/api/chat.ts", "utf8");
  const creds = readFileSync("src/utils/providers/credentials.server.ts", "utf8");
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("sends images only for a model that reads them, and says why not otherwise", () => {
    const flat = chat.replace(/\s+/g, " ");
    expect(flat).toContain(
      "const reads = await imageSupport({ userId, provider: provider as ProviderId, model }); if (reads === true) sendImages = true;",
    );
    expect(chat).toContain(
      "const providerMessages: RichChatMessage[] = sendImages ? body.messages : flatMessages;",
    );
    // The tool loop carries them too, and both streamed answers say when not.
    expect(chat).toContain("userMessages: providerMessages,");
    expect(chat.split("...noteHeaders,").length - 1).toBe(2);
    expect(chat).toMatch(/"Access-Control-Expose-Headers": "X-Trace-Id, X-Images-Not-Sent[,"]/);
  });

  it("gives every text-only adapter notes in place of images", () => {
    const encrypted = creds.slice(creds.indexOf("const text = textOnly(messages);"));
    for (const adapter of [
      "vertexChatStream",
      "azureOpenAIChatStream",
      "ociChatStream",
      "claudeAwsChatStream",
    ]) {
      const call = encrypted.slice(encrypted.indexOf(`return ${adapter}({`));
      expect(call.slice(0, call.indexOf("});")), adapter).toContain("messages: text,");
    }
    const vllm = creds.slice(creds.indexOf("return vllmChatStream({"));
    expect(vllm.slice(0, vllm.indexOf("});"))).toContain("messages: textOnly(messages),");
  });

  it("has Gemini's and Anthropic's own adapters convert the parts", () => {
    const gemini = readFileSync("src/utils/providers/adapters/gemini.server.ts", "utf8");
    expect(gemini).toContain("parts: toGeminiParts(message.content),");
    const anthropic = readFileSync("src/utils/providers/adapters/anthropic.server.ts", "utf8");
    expect(anthropic).toContain("content: toAnthropicContent(m.content),");
  });

  it("names each image for the model, and tells the person when they were not sent", () => {
    expect(page).toContain('parts.push({ type: "text", text: `[Attached image: ${a.name}]` });');
    expect(page).toContain('const imagesNotSent = resp.headers.get("x-images-not-sent");');
    expect(page).toContain('toast.warning("The images were not sent to the model"');
  });
});
