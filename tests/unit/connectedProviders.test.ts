// The app warms the model lists of the providers the user has connected, the
// same providers the agent form lists as connected.
//
// FOUND: the warm-up (usePrefetchProviderModels) looked for integrations of
// type "llm" or of no type. integrations.type is never either, so it warmed
// nothing: every model picker fetched its list when first opened, and a
// provider switch in the agent form waited on the provider each time. It also
// never looked at provider_credentials, where most keys are kept.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALWAYS_CONNECTED, connectedLlmProviders } from "@/lib/connectedProviders";

const code = (p: string) => readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, "");

describe("which providers are connected", () => {
  it("OpenRouter always: it runs on the operator's key", () => {
    expect(ALWAYS_CONNECTED).toBe("openrouter");
    expect([...connectedLlmProviders(null, null)]).toEqual(["openrouter"]);
    expect([...connectedLlmProviders([], [])]).toEqual(["openrouter"]);
  });

  it("every provider with a key that is not turned off", () => {
    const got = connectedLlmProviders(
      [
        { provider: "groq", is_active: true },
        { provider: "mistral", is_active: null },
        { provider: "cohere", is_active: false },
        { provider: null, is_active: true },
      ],
      [],
    );
    expect([...got].sort()).toEqual(["groq", "mistral", "openrouter"]);
  });

  it("every LLM-provider integration that is not turned off, and no other kind", () => {
    const got = connectedLlmProviders(
      [],
      [
        { provider: "ollama", type: "llm_provider", is_active: true },
        { provider: "vllm", type: "llm_provider", is_active: false },
        { provider: "litellm", type: "llm_gateway", is_active: true },
        { provider: "slack", type: "notification", is_active: true },
        { provider: "n8n", type: "n8n", is_active: true },
      ],
    );
    expect([...got].sort()).toEqual(["ollama", "openrouter"]);
  });

  it("a provider with a key and an integration is listed once", () => {
    const got = connectedLlmProviders(
      [{ provider: "groq", is_active: true }],
      [{ provider: "groq", type: "llm_provider", is_active: true }],
    );
    expect([...got].sort()).toEqual(["groq", "openrouter"]);
  });

  it("Bedrock where the deployment lends its role, with no key and no row", () => {
    expect([...connectedLlmProviders([], [], { bedrock: true })].sort()).toEqual([
      "bedrock",
      "openrouter",
    ]);
    expect([...connectedLlmProviders([], [], { bedrock: false })]).toEqual(["openrouter"]);
  });

  it("asks for a type the table can hold", () => {
    // The warm-up asked for "llm" and for none; the table holds neither. Read
    // the type list from the last migration that sets it.
    const dir = "supabase/migrations";
    const last = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(`${dir}/${f}`, "utf8"))
      .filter((s) => s.includes("ADD CONSTRAINT integrations_type_check"))
      .at(-1)!;
    const allowed = /CHECK \(type IN \(([^)]*)\)\)/
      .exec(last)![1]
      .split(",")
      .map((s) => s.trim().replace(/'/g, ""));
    expect(allowed).toContain("llm_provider");
    expect(allowed).not.toContain("llm");
    expect(code("src/lib/connectedProviders.ts")).toMatch(/r\.type === "llm_provider"/);
  });
});

describe("both use the one rule", () => {
  it("the warm-up reads keys and integrations, and keeps no rule of its own", () => {
    const hook = code("src/hooks/use-provider-models.ts");
    const warm = hook.slice(
      hook.indexOf("export function usePrefetchProviderModels("),
      hook.indexOf("/** The live catalogue for one provider."),
    );
    expect(warm).toContain('supabase.from("provider_credentials").select("provider, is_active")');
    expect(warm).toContain('supabase.from("integrations").select("provider, type, is_active")');
    expect(warm).toContain("const providers = [...connectedLlmProviders(creds, integ, instance)];");
    expect(warm).not.toMatch(/r\.type === "llm"\b|r\.type === null/);
    // Still one at a time, and still skipping what is already cached.
    expect(warm).toMatch(
      /for \(const p of providers\) \{[\s\S]*?if \(memory\.has\(p\)\) continue;/,
    );
  });

  it("the agent form lists the same providers", () => {
    const form = code("src/components/agents/AgentForm.tsx");
    expect(form).toContain("const connected = connectedLlmProviders(creds, integ, instance);");
    expect(form).not.toContain('new Set<string>(["openrouter"]); // always available');
  });

  it("and so does a swarm's node", () => {
    expect(code("src/components/swarms/NodeInspector.tsx")).toContain(
      "connectedLlmProviders(creds, integ, instance)",
    );
  });
});
