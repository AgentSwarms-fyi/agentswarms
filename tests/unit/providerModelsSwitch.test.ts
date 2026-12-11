// A model picker only ever offers the provider picked's models.
//
// FOUND: edit an agent, switch its provider from OpenRouter to Groq: until
// Groq's list arrived, the form offered OpenRouter's models under Groq (the
// suggestion chips and the model list both). useProviderModels kept its list
// bare, so the previous provider's stood in for the new one's. A model picked
// then was saved for a provider that does not have it, and the agent failed
// when it ran.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
  },
}));
const LISTS: Record<string, { id: string; free: boolean }[]> = {
  openrouter: [
    { id: "openai/gpt-4o-mini", free: false },
    { id: "google/gemini-2.0-flash-001", free: false },
  ],
  groq: [{ id: "llama-3.3-70b-versatile", free: false }],
};
vi.mock("@/utils/providerModels.functions", () => ({
  listProviderModels: async ({ data }: { data: { provider: string } }) => ({
    ok: true,
    models: LISTS[data.provider] ?? [],
  }),
}));

const { loadProviderModels, modelsFor, useProviderModels } =
  await import("@/hooks/use-provider-models");

const openrouter = LISTS.openrouter;
const groq = LISTS.groq;

describe("which list a picker shows", () => {
  it("not the previous provider's while the new one's loads: none yet", () => {
    // The switch: the list held was loaded for OpenRouter, Groq's not in yet.
    expect(modelsFor("groq", { provider: "openrouter", models: openrouter }, undefined)).toBeNull();
  });

  it("the new provider's straight away when it is cached", () => {
    expect(modelsFor("groq", { provider: "openrouter", models: openrouter }, groq)).toBe(groq);
  });

  it("the list loaded for this provider", () => {
    expect(modelsFor("groq", { provider: "groq", models: groq }, undefined)).toBe(groq);
    // A provider with no models is an empty list, not "still loading".
    expect(modelsFor("groq", { provider: "groq", models: [] }, undefined)).toEqual([]);
  });

  it("nothing to load without a provider", () => {
    expect(modelsFor("", null, undefined)).toEqual([]);
    expect(modelsFor(null, { provider: "groq", models: groq }, groq)).toEqual([]);
  });
});

describe("the hook", () => {
  /** What the hook gives on a component's first render for `provider`. */
  function firstRender(provider: string): unknown {
    function Probe() {
      return createElement("pre", null, JSON.stringify(useProviderModels(provider).models));
    }
    const html = renderToStaticMarkup(createElement(Probe));
    return JSON.parse(html.replace(/^<pre>|<\/pre>$/g, "").replace(/&quot;/g, '"'));
  }

  it("reads the shared cache for the provider asked, never another's", async () => {
    await loadProviderModels("openrouter");
    expect(firstRender("openrouter")).toEqual(openrouter);
    // Groq not loaded yet: still loading, not OpenRouter's list.
    expect(firstRender("groq")).toBeNull();
    await loadProviderModels("groq");
    expect(firstRender("groq")).toEqual(groq);
  });

  it("keeps each list with the provider it was loaded for", () => {
    const src = readFileSync("src/hooks/use-provider-models.ts", "utf8");
    const hook = src.slice(src.indexOf("export function useProviderModels("));
    expect(hook).toMatch(/useState<\{ provider: string; models: ProviderModelInfo\[\] \} \| null>/);
    expect(hook).toMatch(/setLoaded\(\{ provider, models: m \}\)/);
    expect(hook).toMatch(
      /const models = modelsFor\(provider, loaded, provider \? memory\.get\(provider\) : undefined\);/,
    );
    // The bare list is gone.
    expect(hook).not.toMatch(/setModels\(/);
  });
});
