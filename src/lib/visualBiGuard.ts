// Visual BI under the agent's guardrails (R615).
//
// Visual BI answers a data question with the BI analyst: plan, SQL, chart and
// a sentence written from the result. In Agent Chat that answer arrives
// INSTEAD of the agent's, and in an embed it arrives beside it. Either way it
// answers for the agent, so the agent's guardrails have to hold for it.
//
// They did not. In Agent Chat the question went to the analyst's model as
// typed, before /api/chat (where the agent's guardrails live) was ever asked:
// a topic the agent refuses was answered, an address the agent removes before
// the model was sent to it and kept in the analyst's trace, and an answer the
// agent masks came back unmasked. In an embed the text answer was guarded,
// but the chart beside it was asked the visitor's original words.
//
// Pure, so the playground (in the browser) and the embed (on the server) run
// the one rule.

import {
  applyOutputGuardrails,
  evaluateInputGuardrails,
  piiPolicy,
  redactHistoryPII,
  redactPII,
  type Guardrails,
} from "@/utils/guardrails";

/** A prior turn as the chat stores it, oldest first. */
export type GuardedTurn = { role: "user" | "assistant"; content: string };

export type GuardedQuestion =
  | {
      /** The agent refuses this question: Visual BI must not answer it. */
      run: false;
      reason: string;
    }
  | {
      run: true;
      /** The question as the guardrail lets the model see it. */
      question: string;
      /** The conversation before it, under the same policy. */
      history: GuardedTurn[];
      redactions: Record<string, number>;
    };

/**
 * The question Visual BI may ask, or why it may not ask it.
 *
 * A refusal is not answered here: the caller hands the turn to the agent,
 * which refuses in its own words and records the turn, exactly as it does with
 * Visual BI off.
 */
export function guardVisualBiQuestion(
  question: string,
  history: readonly GuardedTurn[],
  g: Guardrails,
): GuardedQuestion {
  const decision = evaluateInputGuardrails(question, g);
  if (!decision.allowed) {
    return { run: false, reason: decision.reason ?? "This agent's guardrails refused it." };
  }
  return {
    run: true,
    question: decision.outboundText,
    history: redactHistoryPII(history, g).messages,
    redactions: decision.redactions,
  };
}

function addCounts(into: Record<string, number>, from: Record<string, number>): void {
  for (const [k, n] of Object.entries(from)) into[k] = (into[k] ?? 0) + n;
}

/**
 * A chart's rows as the answer's personal-data guardrail lets them out.
 *
 * The rows are what the chart draws: its labels, its tooltips, its table
 * view. A guardrail that masks an address in the sentence above a chart and
 * leaves it on the chart's axis has masked nothing. Text cells only; numbers
 * and dates are left as they are, as the detectors would not match them.
 */
export function guardRowsForAnswer<R extends Record<string, unknown>>(
  rows: readonly R[],
  g: Guardrails,
): { rows: R[]; counts: Record<string, number> } {
  const policy = piiPolicy(g);
  const counts: Record<string, number> = {};
  if (!policy.onOutput) return { rows: [...rows], counts };
  const out = rows.map((row) => {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "string") {
        const r = redactPII(v, policy.entities);
        addCounts(counts, r.counts);
        if (r.text !== v) changed = true;
        next[k] = r.text;
      } else {
        next[k] = v;
      }
    }
    return changed ? (next as R) : row;
  });
  return { rows: out, counts };
}

function summary(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([k, n]) => `${k.replace(/_/g, " ")}: ${n}`)
    .join(", ");
}

/** The parts of a widget this module reads and may rewrite. */
type RowWidget = { rows?: Record<string, unknown>[] };

export type GuardedAnswer<W> = {
  /** The sentence to show, as the agent's output guardrails let it out. */
  text: string;
  /** The charts to show: none when the answer was withheld. */
  widgets: W[];
  /** What the guardrails did, for the line under the answer. */
  warnings: string[];
  blocked: boolean;
};

/**
 * A Visual BI answer as the agent's output guardrails let it out: the sentence
 * through the same checks as an agent answer, and each chart's rows through
 * its personal-data guardrail. When either is withheld, the charts go with it:
 * they draw the figures the sentence was withheld for.
 */
export function guardVisualBiAnswer<W extends RowWidget>(
  narrative: string,
  widgets: readonly W[],
  g: Guardrails,
): GuardedAnswer<W> {
  // No knowledge-base search ran: the analyst answers from tables, so the
  // citation and grounding checks, which ask for a knowledge-base number, do
  // not apply (they test hadCitations).
  const decision = applyOutputGuardrails(narrative, g, { hadCitations: false });
  if (decision.blocked) {
    return { text: decision.text, widgets: [], warnings: decision.warnings, blocked: true };
  }

  const rowCounts: Record<string, number> = {};
  const guarded = widgets.map((w) => {
    if (!Array.isArray(w.rows)) return w;
    const r = guardRowsForAnswer(w.rows, g);
    if (Object.keys(r.counts).length === 0) return w;
    addCounts(rowCounts, r.counts);
    return { ...w, rows: r.rows };
  });
  const found = Object.keys(rowCounts).length > 0;
  if (found && piiPolicy(g).mode === "block") {
    const s = summary(rowCounts);
    return {
      text:
        "[This response was withheld because its chart contained personal or sensitive data " +
        `(${s}), which this agent is configured never to return.]`,
      widgets: [],
      warnings: [
        ...decision.warnings,
        `Response withheld — its chart contained personal data (${s}).`,
      ],
      blocked: true,
    };
  }
  const warnings = [...decision.warnings];
  if (found) warnings.push(`PII redacted from the chart (${summary(rowCounts)}).`);
  return { text: decision.text, widgets: guarded, warnings, blocked: false };
}
