// R602: Agent Chat's Trace tab said a turn that used tools cost $0.00 with 0
// tokens in and out, and listed six tool calls for three. Measured on 8080: a
// turn with Date & time and Calculator made three calls to the model, whose
// rows held 4,973 tokens in, 391 out and $0.0063 as the provider billed them;
// the answer's own row replays the last of them and is $0 by design. Its
// tool_calls column holds each call followed by its result.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { traceToolCallList, turnRollup } from "@/lib/traceTurn";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

// The rows of the measured turn (trace 74d35098…, 2026-12-04).
const ANSWER = { tokens_in: 0, tokens_out: 0, cost_usd: "0", pricing_missing: null };
const ROUNDS = [
  { tokens_in: 1495, tokens_out: 142, cost_usd: "0.00177582", pricing_missing: null },
  { tokens_in: 1692, tokens_out: 169, cost_usd: "0.002961404", pricing_missing: null },
  { tokens_in: 1786, tokens_out: 80, cost_usd: "0.001551594", pricing_missing: null },
];

describe("a turn's spend", () => {
  it("is the answer's row plus every tool round's", () => {
    const t = turnRollup(ANSWER, ROUNDS);
    expect(t).not.toBeNull();
    expect(t!.tokens_in).toBe(4973);
    expect(t!.tokens_out).toBe(391);
    expect(t!.cost_usd).toBeCloseTo(0.006288818, 9);
    expect(t!.rounds).toBe(3);
    expect(t!.unpriced).toBe(false);
  });

  it("counts an answer that was not replayed as well as its rounds", () => {
    const t = turnRollup({ tokens_in: 100, tokens_out: 20, cost_usd: 0.001 }, [
      { tokens_in: 50, tokens_out: 5, cost_usd: 0.0005 },
    ]);
    expect(t).toEqual({
      tokens_in: 150,
      tokens_out: 25,
      cost_usd: 0.0015,
      rounds: 1,
      unpriced: false,
    });
  });

  it("is nothing to roll up when the turn made no tool rounds", () => {
    expect(turnRollup(ANSWER, [])).toBeNull();
  });

  it("is partial when the answer or any round had no known price", () => {
    expect(
      turnRollup(ANSWER, [ROUNDS[0], { ...ROUNDS[1], pricing_missing: "true" }])!.unpriced,
    ).toBe(true);
    expect(turnRollup({ ...ANSWER, pricing_missing: "true" }, ROUNDS)!.unpriced).toBe(true);
  });

  it("reads missing or unreadable figures as nothing, not as NaN", () => {
    const t = turnRollup({ tokens_in: null, tokens_out: null, cost_usd: null }, [
      { tokens_in: 10, tokens_out: null, cost_usd: "not a number" },
    ]);
    expect(t).toEqual({ tokens_in: 10, tokens_out: 0, cost_usd: 0, rounds: 1, unpriced: false });
  });
});

describe("a turn's tool calls", () => {
  // As the column held them for the measured turn.
  const COLUMN = [
    { type: "tool_call", id: "datetime:0", name: "datetime", args: "{}" },
    {
      type: "tool_call",
      id: "calculator:0",
      name: "calculator",
      args: '{"expression":"0.15 * 2480"}',
    },
    { type: "tool_result", id: "datetime:0", name: "datetime", ok: true, preview: "{…}" },
    { type: "tool_result", id: "calculator:0", name: "calculator", ok: true, preview: "372" },
    { type: "tool_call", id: "calculator:1", name: "calculator", args: '{"expression":"31 - 4"}' },
    { type: "tool_result", id: "calculator:1", name: "calculator", ok: true, preview: "27" },
  ];

  it("are the calls, not the calls and their results", () => {
    expect(traceToolCallList(COLUMN)).toEqual([
      { name: "datetime", args: "{}" },
      { name: "calculator", args: '{"expression":"0.15 * 2480"}' },
      { name: "calculator", args: '{"expression":"31 - 4"}' },
    ]);
  });

  it("still reads older rows: an untyped call, with arguments as an object or under function", () => {
    expect(
      traceToolCallList([
        { name: "ml_list_models", arguments: { limit: 5 } },
        { function: { name: "web_search", arguments: '{"q":"x"}' } },
        { name: "plain", arguments: "a=1" },
        { type: "tool_result", name: "ml_list_models", ok: true },
      ]),
    ).toEqual([
      { name: "ml_list_models", args: '{"limit":5}' },
      { name: "web_search", args: '{"q":"x"}' },
      { name: "plain", args: "a=1" },
    ]);
  });

  it("are none when the column holds no list", () => {
    expect(traceToolCallList(null)).toEqual([]);
    expect(traceToolCallList({ sealed: "…" })).toEqual([]);
    expect(traceToolCallList(["not an object", 3])).toEqual([
      { name: "tool", args: "" },
      { name: "tool", args: "" },
    ]);
  });
});

describe("where the views read them", () => {
  const CHAT = flat("src/routes/_authenticated/playground.tsx");
  const TRACES = flat("src/routes/_authenticated/traces.tsx");
  const SERVER = flat("src/utils/traceLog.functions.ts");

  it("the detail read adds the turn's rounds, by its id and the caller's", () => {
    expect(SERVER).toContain(
      '"tokens_in, tokens_out, cost_usd, pricing_missing:request_payload->>pricing_missing", ) .eq("parent_trace_id", data.id) .eq("user_id", userId);',
    );
    expect(SERVER).toContain("turn: turnRollup(");
  });

  it("Agent Chat's Trace tab shows the whole turn and counts each call once", () => {
    expect(CHAT).toContain("const toolCalls = traceToolCallList(trace.tool_calls);");
    expect(CHAT).toContain(
      'value={`${formatUsd(turn ? turn.cost_usd : trace.cost_usd)}${turn?.unpriced ? "+?" : ""}`}',
    );
    expect(CHAT).toContain("value={String(turn ? turn.tokens_in : trace.tokens_in)}");
    expect(CHAT).toContain("value={String(turn ? turn.tokens_out : trace.tokens_out)}");
    expect(CHAT).toContain("data-trace-whole-turn");
    expect(CHAT).not.toContain("formatUsd(trace.cost_usd)}");
  });

  it("the Traces page's detail shows the whole turn, as its row in the table does", () => {
    // Measured: the row read 4,973 / 391 and $0.0063, its detail 0 / 0 / $0.00.
    expect(TRACES).toContain(
      "const turn = selected.turn ?? (selected as Trace & { rollup?: TurnRollup }).rollup ?? null;",
    );
    expect(TRACES).toContain(
      "value={(turn ? turn.tokens_in : selected.tokens_in).toLocaleString()}",
    );
    expect(TRACES).toContain(
      "value={(turn ? turn.tokens_out : selected.tokens_out).toLocaleString()}",
    );
    expect(TRACES).toContain("const amount = Number(turn ? turn.cost_usd : selected.cost_usd);");
    expect(TRACES).not.toContain("value={selected.tokens_in.toLocaleString()}");
  });

  it("the Traces page uses the same rule and counts calls in its header", () => {
    expect(TRACES).toContain("const rollup = turnRollup(t, kids);");
    expect(TRACES).toContain(
      "title={`Tool calls (${traceToolCallList(selected.tool_calls).length})`}",
    );
    expect(TRACES).not.toContain("Tool calls (${selected.tool_calls.length})");
  });
});
