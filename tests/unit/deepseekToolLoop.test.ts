import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<{ messages: Record<string, unknown>[]; stream?: boolean }> = [];
let replies: Response[] = [];

vi.mock("@/utils/ssrfGuard.server", () => ({
  SsrfRefusedError: class SsrfRefusedError extends Error {},
  providerFetch: vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { messages: Record<string, unknown>[]; stream?: boolean };
    sent.push(body);
    const next = replies.shift();
    if (!next) throw new Error("no synthetic reply left");
    return next;
  }),
}));

const { streamChatWithTools } = await import("@/utils/tools/loop.server");

const tool = {
  type: "function" as const,
  function: { name: "calculator", description: "Calculate", parameters: { type: "object" } },
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  sent.length = 0;
  replies = [];
});

describe("DeepSeek tool-call transcript compatibility", () => {
  it("replays reasoning_content with the assistant tool call", async () => {
    replies = [
      json({
        choices: [
          {
            message: {
              role: "assistant",
              content: "",
              reasoning_content: "Need the calculator result before answering.",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "calculator", arguments: '{"expression":"2+2"}' },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      json({
        choices: [{ message: { role: "assistant", content: "The result is 4." } }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      }),
    ];

    await streamChatWithTools({
      apiKey: "fake-deepseek-key",
      model: "deepseek-flash",
      userMessages: [{ role: "user", content: "What is 2+2?" }],
      tools: [tool],
      handlers: new Map([["calculator", async () => "4"]]),
      toolCtx: { userId: "test-user" } as never,
      endpointUrl: "https://deepseek.test/chat/completions",
    });

    expect(sent).toHaveLength(2);
    expect(sent[1]?.messages).toContainEqual({
      role: "assistant",
      content: "",
      reasoning_content: "Need the calculator result before answering.",
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "calculator", arguments: '{"expression":"2+2"}' },
        },
      ],
    });
    expect(sent[1]?.messages).toContainEqual({
      role: "tool",
      tool_call_id: "call_1",
      name: "calculator",
      content: "4",
    });
  });
});
