// Which workflow engines an agent calls, and the form saying so.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM. The Tools tab offers ten workflow
// and automation engines, each with a switch and its own settings, under
// "Connect open-source and hosted workflow engines". When the agent runs,
// the chat route reads the settings of one of them, n8n, for the n8n
// workflow tool; the other nine are saved with the agent and listed in its
// exported code, and nothing calls them. The form now says which is which,
// as the Guardrails tab does for its unenforced settings. This test holds
// both halves: if another engine gets a tool, it fails, and the sentence in
// the form is updated with it.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CHAT = readFileSync("src/routes/api/chat.ts", "utf8");
const FORM = readFileSync("src/components/agents/AgentForm.tsx", "utf8");

/** Every engine id the form offers, read from its list. */
const ENGINES = [
  ...FORM.slice(
    FORM.indexOf("const WORKFLOW_PROVIDERS"),
    FORM.indexOf("];", FORM.indexOf("const WORKFLOW_PROVIDERS")),
  ).matchAll(/^\s{4}id: "([a-z0-9_]+)",$/gm),
].map((m) => m[1]);

describe("the workflow engines an agent calls", () => {
  it("are read from the form's own list", () => {
    expect(ENGINES).toContain("n8n");
    expect(ENGINES.length).toBeGreaterThanOrEqual(8);
  });

  it("is n8n alone: the chat route reads no other engine's settings", () => {
    expect(CHAT).toContain("const n8nWf = tools.workflows?.n8n;");
    for (const id of ENGINES.filter((e) => e !== "n8n")) {
      expect(CHAT, id).not.toMatch(new RegExp(`workflows\\??\\.${id}\\b|workflows\\[["']${id}`));
    }
    // And no server code reads the per-engine on/off switches to call one.
    expect(CHAT).not.toMatch(/activeWorkflows\??\.[a-z]|activeWorkflows\[/);
  });

  it("the form says which are called and which are only saved", () => {
    const at = FORM.indexOf("data-workflows-disclosure");
    expect(at).toBeGreaterThan(0);
    const text = FORM.slice(at, at + 500).replace(/\s+/g, " ");
    expect(text).toContain("Called when the agent runs:");
    expect(text).toContain("n8n, through the n8n workflow tool above.");
    expect(text).toContain("Saved, not yet called:");
  });
});
