import { describe, expect, it } from "vitest";
import { readResponsesRound } from "@/utils/chatgptPlan.server";

function sse(events: unknown[]): Response {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

describe("ChatGPT plan Responses adapter", () => {
  it("collects semantic text, function calls, output items, and usage", async () => {
    const round = await readResponsesRound(
      sse([
        { type: "response.output_text.delta", delta: "Hello" },
        {
          type: "response.output_item.done",
          item: {
            type: "function_call",
            id: "fc_1",
            call_id: "call_1",
            name: "calculator",
            arguments: '{"expression":"2+2"}',
          },
        },
        {
          type: "response.completed",
          response: {
            output: [],
            usage: { input_tokens: 12, output_tokens: 4 },
          },
        },
      ]),
    );

    expect(round.text).toBe("Hello");
    expect(round.functionCalls).toEqual([
      {
        type: "function_call",
        id: "fc_1",
        call_id: "call_1",
        name: "calculator",
        arguments: '{"expression":"2+2"}',
      },
    ]);
    expect(round.outputItems).toHaveLength(1);
    expect(round.usage).toEqual({ input_tokens: 12, output_tokens: 4 });
  });

  it("rejects a stream that never reaches response.completed", async () => {
    await expect(
      readResponsesRound(sse([{ type: "response.output_text.delta", delta: "partial" }])),
    ).rejects.toThrow("without response.completed");
  });
});
