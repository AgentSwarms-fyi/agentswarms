// One chat turn as the trace views show it (R602).
//
// A turn that uses tools is several calls to the model: one per tool round,
// each recorded as its own row under the turn (parent_trace_id), and the
// answer, whose row is $0 by design when it replays the last round's text,
// so the spend is counted once, on the rounds. Agent Chat's Trace tab read the
// answer's row alone and said a three-round turn cost $0.00 with 0 tokens
// (measured: the rounds held 4,973 tokens in, 391 out, $0.0063). The Traces
// page already added the rounds up; both now use this one rule.
//
// A turn's `tool_calls` holds each call followed by its result (R354), so
// counting the entries counted every call twice ("Tool calls (6)" for three).
import { recordOf, textOf } from "@/lib/jsonRecord";

/** The spend columns of a trace row, as either view holds them. */
export type TurnRow = {
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | string | null;
  /** "true" when the model had no known price when it was recorded. */
  pricing_missing?: string | null;
};

export type TurnRollup = {
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  /** The tool rounds under the turn: calls to the model before its answer. */
  rounds: number;
  /** A round, or the answer, had no known price: the total is partial. */
  unpriced: boolean;
};

const n = (v: number | string | null | undefined): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/** The whole turn: the answer's row plus every tool round's. Null when it had no rounds. */
export function turnRollup(row: TurnRow, rounds: readonly TurnRow[]): TurnRollup | null {
  if (rounds.length === 0) return null;
  const all = [row, ...rounds];
  return {
    tokens_in: all.reduce((s, r) => s + n(r.tokens_in), 0),
    tokens_out: all.reduce((s, r) => s + n(r.tokens_out), 0),
    cost_usd: all.reduce((s, r) => s + n(r.cost_usd), 0),
    rounds: rounds.length,
    unpriced: all.some((r) => r.pricing_missing === "true"),
  };
}

export type TraceToolCall = { name: string; args: string };

/**
 * The calls in a trace's `tool_calls`, without their results: an entry typed
 * `tool_call`, or an untyped one (older rows kept `arguments` as an object).
 */
export function traceToolCallList(toolCalls: unknown): TraceToolCall[] {
  if (!Array.isArray(toolCalls)) return [];
  const out: TraceToolCall[] = [];
  for (const raw of toolCalls) {
    const tc = recordOf(raw);
    if (tc.type !== undefined && tc.type !== "tool_call") continue;
    const fn = recordOf(tc.function);
    const name = textOf(tc.name) || textOf(fn.name) || "tool";
    const args =
      tc.arguments !== undefined
        ? typeof tc.arguments === "string"
          ? tc.arguments
          : JSON.stringify(tc.arguments)
        : textOf(tc.args) || textOf(fn.arguments);
    out.push({ name, args });
  }
  return out;
}
