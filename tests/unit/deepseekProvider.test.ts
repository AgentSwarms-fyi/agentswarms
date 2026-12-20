import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Keep provider tests deterministic and offline. The SSRF guard resolves the
// configured hostname before it calls fetch, so give it a fixed public address.
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

import { modelReadsImages } from "@/lib/visionModels";
import { runProviderTest } from "@/utils/integrations/testAdapters.server";
import { openAICompatChatStream } from "@/utils/providers/adapters/openai-compat.server";

const realFetch = globalThis.fetch;

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[];

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(response: Response): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input instanceof Request ? input.url : input), init });
    return response;
  }) as typeof fetch;
}

describe("DeepSeek OpenAI-compatible transport", () => {
  it("uses the base URL without adding an unwanted /v1 suffix", async () => {
    stubFetch(new Response("data: [DONE]\n\n", { status: 200 }));

    await openAICompatChatStream({
      baseUrl: "https://deepseek.test///",
      apiKey: "  Bearer fake-deepseek-key  ",
      modelId: "deepseek-flash",
      systemPrompt: "Be concise.",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://deepseek.test/chat/completions");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe(
      "Bearer fake-deepseek-key",
    );

    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      model: string;
      stream: boolean;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe("deepseek-flash");
    expect(body.stream).toBe(true);
    expect(body.messages).toEqual([
      { role: "system", content: "Be concise." },
      { role: "user", content: "hello" },
    ]);
  });

  it("fails with the upstream status and body when the chat request is rejected", async () => {
    stubFetch(Response.json({ error: { message: "invalid test key" } }, { status: 401 }));

    await expect(
      openAICompatChatStream({
        baseUrl: "https://deepseek.test",
        apiKey: "fake-deepseek-key",
        modelId: "deepseek-flash",
        messages: [{ role: "user", content: "hello" }],
      }),
    ).rejects.toThrow('OpenAI-compatible error [401]: {"error":{"message":"invalid test key"}}');
  });
});

describe("DeepSeek connection test", () => {
  it("checks /models with a bearer key and reports the model count", async () => {
    stubFetch(Response.json({ data: [{ id: "deepseek-flash" }, { id: "deepseek-v4-pro" }] }));

    const result = await runProviderTest("deepseek", {
      api_key: "fake-deepseek-key",
      base_url: "https://deepseek.test///",
    });

    expect(result).toMatchObject({
      ok: true,
      detail:
        "Authenticated against DeepSeek (2 models available) — direct to 93.184.216.34 (public)",
      path: {
        host: "deepseek.test",
        proxied: false,
        privateAddress: false,
        addresses: ["93.184.216.34"],
        summary: "direct to 93.184.216.34 (public)",
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://deepseek.test/models");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe(
      "Bearer fake-deepseek-key",
    );
  });

  it("does not make a network request when the key is missing", async () => {
    stubFetch(Response.json({ data: [] }));

    await expect(runProviderTest("deepseek", {})).resolves.toEqual({
      ok: false,
      detail: "API key is required",
    });
    expect(calls).toEqual([]);
  });

  it("surfaces an authenticated endpoint error without exposing a real secret", async () => {
    stubFetch(Response.json({ error: { message: "invalid test key" } }, { status: 401 }));

    const result = await runProviderTest("deepseek", { api_key: "fake-deepseek-key" });

    expect(result).toEqual({
      ok: false,
      status: 401,
      detail: "DeepSeek 401: invalid test key",
    });
  });
});

describe("DeepSeek vision model rules", () => {
  it("recognizes Flash as vision-capable and leaves V4 Pro unknown", () => {
    expect(modelReadsImages("deepseek", "deepseek-flash")).toBe(true);
    expect(modelReadsImages("deepseek", "deepseek-flash-preview")).toBe(true);
    expect(modelReadsImages("deepseek", "deepseek-v4-pro")).toBeNull();
  });
});
