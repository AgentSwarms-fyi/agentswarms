// The copies of an answer kept outside the chat leave out what its guardrail
// leaves out.
//
// FOUND IN R593. An agent set to redact personal data in answers gives the
// person chatting "Contact [REDACTED_EMAIL] for refunds." (guardrailStream),
// but the trace tap read the answer before the output guardrails ran, so the
// trace row (Traces & Logs, the OTEL exporter) kept "jane.doe@example.com",
// and the agent's n8n webhook was posted it. The prompt side was fixed for
// the same reason in R351 (`safeText`, guardrailTracePii.test.ts).
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_GUARDRAILS,
  answerForRecords,
  parseGuardrails,
  type Guardrails,
} from "@/utils/guardrails";

const ANSWER = "Contact jane.doe@example.com or +1 415 555 0100 for refunds.";
const g = (over: Partial<Guardrails>): Guardrails => ({ ...DEFAULT_GUARDRAILS, ...over });

describe("the answer as a stored copy keeps it", () => {
  it("leaves out what Redact leaves out of the answer", () => {
    const kept = answerForRecords(ANSWER, g({ piiMode: "redact", piiApplyTo: "both" }));
    expect(kept).toBe("Contact [REDACTED_EMAIL] or [REDACTED_PHONE] for refunds.");
  });

  it("masks under Block the turn too, rather than keep what was withheld", () => {
    const kept = answerForRecords(ANSWER, g({ piiMode: "block", piiApplyTo: "output" }));
    expect(kept).not.toContain("jane.doe");
    expect(kept).not.toContain("555");
  });

  it("keeps only the kinds the agent detects", () => {
    const kept = answerForRecords(
      ANSWER,
      g({ piiMode: "redact", piiApplyTo: "both", piiEntities: ["email"] }),
    );
    expect(kept).toBe("Contact [REDACTED_EMAIL] or +1 415 555 0100 for refunds.");
  });

  it("keeps the answer as it was when the policy is off, or on prompts only", () => {
    expect(answerForRecords(ANSWER, DEFAULT_GUARDRAILS)).toBe(ANSWER);
    expect(answerForRecords(ANSWER, g({ piiMode: "redact", piiApplyTo: "input" }))).toBe(ANSWER);
  });

  it("reads an agent saved before the policy existed as its legacy switch says", () => {
    // blockPII alone (no mode) is read as Redact, both directions.
    const legacy = parseGuardrails({ blockPII: true });
    expect(answerForRecords(ANSWER, legacy)).toBe(
      "Contact [REDACTED_EMAIL] or [REDACTED_PHONE] for refunds.",
    );
  });
});

describe("where the chat route keeps a copy", () => {
  const CHAT = readFileSync("src/routes/api/chat.ts", "utf8");

  it("sets the redactor from the turn's own guardrails, as soon as they are known", () => {
    const at = CHAT.indexOf("const effectiveGuardrails: Guardrails = tightenGuardrails(");
    const set = CHAT.indexOf(
      "trace.redactAnswer = (text) => answerForRecords(text, effectiveGuardrails);",
    );
    expect(at).toBeGreaterThan(0);
    expect(set).toBeGreaterThan(at);
    // Before the first point a turn can end and be recorded with an answer.
    expect(set).toBeLessThan(CHAT.indexOf("withTraceTap(upstreamWithTools.body"));
  });

  it("stores the trace's preview from the redacted answer, cut after redacting", () => {
    const record = CHAT.slice(CHAT.indexOf("async function recordTrace("));
    expect(record).toMatch(
      /const keptAnswer = trace\.redactAnswer \? trace\.redactAnswer\(assistantText\) : assistantText;/,
    );
    expect(record).toContain("{ preview: sanitizeTraceValue(keptAnswer.slice(0, 2000)) }");
    expect(record).not.toContain("assistantText.slice(0, 2000)");
    // Usage is still estimated from what the model produced.
    expect(record).toMatch(/traceUsage\(\{[\s\S]*?assistantText,/);
  });

  it("posts the redacted answer to the agent's n8n webhook", () => {
    const notify = CHAT.slice(CHAT.indexOf("const result = await notifyN8nWebhook({"));
    expect(notify).toMatch(
      /response: \(trace\.redactAnswer\s*\?\s*trace\.redactAnswer\(assistantText\)\s*:\s*assistantText\s*\)\.slice\(/,
    );
  });
});
