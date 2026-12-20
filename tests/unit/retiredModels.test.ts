// A model the provider has retired does not take the first run with it.
//
// FOUND BY TESTERS on a fresh install: a new agent's first message, the
// lakehouse's Draft SQL and the Support Copilot example all failed, because
// the app named Google's retired 2.5 models in a dozen places, and the
// provider's whole answer, its account id included, was what people read.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// @ts-expect-error a plain script, run by CI without a build
import { modelProblems, namedModels } from "../../scripts/check-models.mjs";
import { classifyChatFailure } from "@/lib/chatFailure";
import { BUILTIN_DEFAULT_SPEC, NAMED_MODELS, OPENROUTER_PICKS } from "@/lib/openrouterModels";
import { modelSwap } from "@/lib/modelSwap";
import { providerErrorText, thrownProviderText } from "@/lib/providerErrorText";
import { REAL_TEMPLATES } from "@/lib/realTemplates";
import { SWARM_TEMPLATES } from "@/lib/swarmTemplates";
import { PROVIDER_MODELS } from "@/utils/providers/types";

describe("the models the app names itself", () => {
  it("come from one list, which the daily check reads whole", () => {
    expect([...namedModels()].sort()).toEqual([...NAMED_MODELS].sort());
    expect(NAMED_MODELS).toContain(BUILTIN_DEFAULT_SPEC.replace(/^openrouter\//, ""));
    for (const t of REAL_TEMPLATES)
      if (t.provider === "openrouter") expect(NAMED_MODELS, t.id).toContain(t.modelId);
    for (const t of SWARM_TEMPLATES)
      for (const n of t.nodes) {
        const m = (n.data as { model?: string }).model;
        // "openrouter/free" is OpenRouter's own router, not a model.
        if (m?.includes("/") && !m.startsWith("openrouter/"))
          expect(NAMED_MODELS, `${t.id}/${n.id}`).toContain(m);
      }
    const offered = PROVIDER_MODELS.openrouter.map((m) => m.id);
    for (const p of OPENROUTER_PICKS) expect(offered).toContain(p.id);
  });

  it("are typed nowhere else a picker or an example is", () => {
    for (const f of [
      "src/components/agents/AgentForm.tsx",
      "src/components/swarms/NodeInspector.tsx",
      "src/components/bi/BiModelSelect.tsx",
      "src/components/playground/ModelFallbackDialog.tsx",
      "src/routes/_authenticated/prompt-compare.tsx",
      "src/lib/swarmTemplates.ts",
      "src/lib/realTemplates.ts",
      "src/utils/providers/defaultModel.server.ts",
    ]) {
      const src = readFileSync(f, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "");
      const typed = [
        ...src.matchAll(/"((?:anthropic|google|meta-llama|deepseek|x-ai)\/[a-z0-9.-]+)"/g),
      ].map((m) => m[1]);
      expect(typed, f).toEqual([]);
    }
  });

  it("are reported when one is gone, or will be", () => {
    const served = [{ id: "a/one" }, { id: "a/two", expiration_date: "2027-02-09T00:00:00Z" }];
    expect(modelProblems(["a/one", "a/two", "a/gone"], served)).toEqual({
      gone: ["a/gone"],
      ending: ["a/two (until 2027-02-09)"],
    });
    expect(readFileSync(".github/workflows/model-check.yml", "utf8")).toMatch(
      /schedule:[\s\S]*node scripts\/check-models\.mjs/,
    );
  });
});

describe("a provider's refusal, for the person who was chatting", () => {
  const retired =
    '{"error":{"message":"google/gemini-2.5-flash is no longer available","code":404},"user_id":"user_2abcDEF345ghi"}';

  it("says the model is gone, and not the provider's answer", () => {
    const said = providerErrorText("openrouter", "google/gemini-2.5-flash", 404, retired);
    expect(said).toBe("OpenRouter no longer offers google/gemini-2.5-flash. Choose another model.");
    expect(thrownProviderText("openrouter", "m", `openrouter [404]: ${retired}`)).not.toMatch(
      /user_|\{|\[404\]/,
    );
    expect(thrownProviderText("bedrock", "m", "Bedrock error [403]: denied")).toMatch(
      /^Amazon Bedrock refused/,
    );
    expect(thrownProviderText("openrouter", "m", "The agent has no model")).toBeNull();
  });

  it("keeps what helps in a refused request, without ids or keys", () => {
    const said = providerErrorText(
      "openai",
      "gpt-x",
      400,
      '{"error":{"message":"Invalid value for org-Abcdefgh12345: key sk-live_abcdef123456 in req_0123456789ab"}}',
    );
    expect(said).toMatch(/^OpenAI did not accept the request: Invalid value for/);
    expect(said).not.toMatch(/Abcdefgh|sk-live|req_0/);
    expect(providerErrorText("openai", "m", 500, "<html>boom</html>")).not.toContain("<");
  });

  it("still opens the right dialog in the chat", () => {
    const kind = (status: number) =>
      classifyChatFailure(502, {}, providerErrorText("openrouter", "m", status, "{}"));
    expect(kind(402)).toBe("credits");
    expect(kind(429)).toBe("rate_limit");
    expect(kind(404)).toBe("error");
  });
});

describe("a turn another model answered", () => {
  const header = (v: unknown) => encodeURIComponent(JSON.stringify(v));

  it("says which model replied, which was asked for, and why", () => {
    expect(
      modelSwap(
        header({
          from: "openrouter/google/gemini-2.5-flash",
          to: "openrouter/openai/gpt-4o-mini",
          reason: "openrouter does not know the model google/gemini-2.5-flash",
        }),
      ),
    ).toEqual({
      from: "openrouter/google/gemini-2.5-flash",
      to: "openrouter/openai/gpt-4o-mini",
      reason: "Openrouter does not know the model google/gemini-2.5-flash",
    });
  });

  it("is silent when nothing was swapped, or the header is not one of ours", () => {
    for (const h of [null, "", "nonsense", "%E0%A4%A", header({ from: "a" }), header(null)])
      expect(modelSwap(h)).toBeNull();
  });

  it("is sent with both kinds of reply, and read by the chat", () => {
    const chat = readFileSync("src/routes/api/chat.ts", "utf8");
    expect(chat.match(/\.\.\.noteHeaders,\s+\.\.\.modelNote\(\),/g)).toHaveLength(2);
    expect(chat).toMatch(/Expose-Headers":\s+"[^"]*X-Model-Fallback/);
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain('modelSwap(resp.headers.get("x-model-fallback"))');
  });
});
