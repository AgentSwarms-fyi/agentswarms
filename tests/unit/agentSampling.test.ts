// An agent's saved Temperature and Max tokens apply in Agent Chat.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM (the docs said these were the two
// settings that reach the model). Agent Chat sends the agent's id, provider,
// model and system prompt, not its temperature or reply cap, and /api/chat
// took both from the request alone, so every agent ran at the call's
// defaults there, while an embed of the same agent read its own row. And the
// form reopened an agent saved at 0 as 0.7 (`agent?.temperature || 0.7`), so
// saving it again for any other reason wrote 0.7 over the 0.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { effectiveSampling } from "@/utils/agents/agentSampling";

describe("the temperature and reply length a turn runs with", () => {
  it("is the agent's saved settings when the request gives none (Agent Chat)", () => {
    expect(effectiveSampling({}, { temperature: 0.2, max_tokens: 1200 })).toEqual({
      temperature: 0.2,
      maxTokens: 1200,
    });
  });

  it("keeps a temperature of 0 as 0", () => {
    expect(effectiveSampling({}, { temperature: 0, max_tokens: 4096 }).temperature).toBe(0);
    expect(effectiveSampling({ temperature: 0 }, { temperature: 0.9 }).temperature).toBe(0);
  });

  it("is the request's own value where it gives one (a swarm node's setting)", () => {
    expect(
      effectiveSampling({ temperature: 0.4, maxTokens: 8192 }, { temperature: 0, max_tokens: 500 }),
    ).toEqual({ temperature: 0.4, maxTokens: 8192 });
  });

  it("falls back past a value no provider accepts", () => {
    for (const bad of [3, -0.1, Number.NaN, Number.POSITIVE_INFINITY, "0.2", null, true]) {
      expect(effectiveSampling({ temperature: bad }, { temperature: 0.3 }).temperature).toBe(0.3);
      expect(effectiveSampling({}, { temperature: bad }).temperature).toBeUndefined();
    }
    for (const bad of [0, -5, 1.5, Number.NaN, "4096", null]) {
      expect(effectiveSampling({ maxTokens: bad }, { max_tokens: 700 }).maxTokens).toBe(700);
      expect(effectiveSampling({}, { max_tokens: bad }).maxTokens).toBeUndefined();
    }
    expect(effectiveSampling({}, { temperature: 2, max_tokens: 1 })).toEqual({
      temperature: 2,
      maxTokens: 1,
    });
  });

  it("is nothing at all with no agent and nothing in the request (the call's defaults)", () => {
    expect(effectiveSampling({}, null)).toEqual({ temperature: undefined, maxTokens: undefined });
  });
});

describe("where it is used", () => {
  const CHAT = readFileSync("src/routes/api/chat.ts", "utf8");

  it("/api/chat reads the two settings with the agent's row", () => {
    expect(CHAT).toMatch(/\.select\("name, tools, n8n_webhook_url, temperature, max_tokens"\)/);
    expect(CHAT).toMatch(/const sampling = effectiveSampling\(body, agentSampling\);/);
  });

  it("every model call and the trace use the effective values, not the request's", () => {
    expect(CHAT).not.toMatch(/body\.temperature|body\.maxTokens/);
    expect(CHAT.match(/temperature: sampling\.temperature/g)?.length).toBe(3);
    expect(CHAT.match(/maxTokens: sampling\.maxTokens/g)?.length).toBe(3);
  });

  it("the form reopens an agent saved at 0 at 0", () => {
    const FORM = readFileSync("src/components/agents/AgentForm.tsx", "utf8");
    expect(FORM).toContain("useState(agent?.temperature ?? 0.7)");
    expect(FORM).not.toMatch(/agent\?\.temperature \|\|/);
  });
});

describe("the Model tab offers only settings that reach the model (R597)", () => {
  const FORM = readFileSync("src/components/agents/AgentForm.tsx", "utf8");
  const CHAT = readFileSync("src/routes/api/chat.ts", "utf8");

  it("has no input for a setting nothing saves or sends", () => {
    // These four were inputs bound to no state: a value typed into them
    // vanished on Save and never reached a provider.
    for (const label of ["Top-P", "Frequency penalty", "Presence penalty", "Stop sequences"]) {
      expect(FORM).not.toContain(`<Label>${label}`);
    }
    // No uncontrolled number input left on the form: every one is bound.
    expect(FORM).not.toMatch(/<Input type="number" defaultValue=/);
  });

  it("says what a turn sends, and what is left to the provider", () => {
    // Read as the page reads it: the formatter may wrap a sentence anywhere.
    const words = FORM.replace(/\s+/g, " ");
    expect(words).toContain(
      "Temperature and Max tokens are the sampling settings sent with every turn.",
    );
    expect(words).toContain(
      "frequency and presence penalties and stop sequences stay at the provider&apos;s defaults.",
    );
  });

  it("and the turn indeed sends no other sampling setting", () => {
    expect(CHAT).not.toMatch(/\b(topP|top_p|frequencyPenalty|presencePenalty|stopSequences)\b/);
    expect(CHAT).toContain('.select("name, tools, n8n_webhook_url, temperature, max_tokens")');
  });
});
