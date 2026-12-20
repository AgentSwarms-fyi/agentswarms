// A web tool's hint names the page its key is on, and says what a run uses
// (R681).
//
// The agent form told people to "Connect Firecrawl once in Connectors", and a
// swarm agent node said it "Uses the workspace Firecrawl key from Connectors".
// No page is called Connectors: the key is saved under Integrations → Web
// search, and it is each person's own. These tests hold the hint to what the
// tool does: the server's key, else the runner's, else DuckDuckGo's instant
// answers for search and the built-in reader for browsing; and a provider that
// takes a key, picked with none, runs as built-in Firecrawl.
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BuiltInWebToolHint, MissingWebToolKeyHint } from "@/components/agents/WebToolHints";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: async () => {} }));

const { runWebSearch, runWebBrowse } = await import("@/utils/tools/registry.server");

// A person with no Firecrawl integration: the lookup finds no row.
const noIntegration = {
  from: () => ({
    select: () => ({
      eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    }),
  }),
};
const ctx = { userId: "u-1", sb: noIntegration } as never;

const DDG = JSON.stringify({ Heading: "Ada Lovelace", AbstractText: "English mathematician." });

describe("the hints", () => {
  it("name Integrations → Web search, and no Connectors page", () => {
    const search = renderToStaticMarkup(
      createElement(BuiltInWebToolHint, { tool: "web_search", className: "x" }),
    );
    expect(search).toContain("Integrations → Web search");
    expect(search).toContain("the person running the agent");
    expect(search).toContain("DuckDuckGo");
    expect(search).toContain("Bedrock AgentCore on AWS, then Firecrawl or Tavily");
    const browse = renderToStaticMarkup(
      createElement(BuiltInWebToolHint, { tool: "web_browse", className: "x" }),
    );
    expect(browse).toContain("does not run JavaScript");
    expect(
      renderToStaticMarkup(createElement(MissingWebToolKeyHint, { className: "x" })),
    ).toContain("uses what the app is set up with");
    for (const file of [
      "src/components/agents/AgentForm.tsx",
      "src/components/swarms/NodeInspector.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/Firecrawl[\s\S]{0,300}Connectors/);
      expect(src, file).toContain("<BuiltInWebToolHint");
      expect(src, file).toContain("<MissingWebToolKeyHint");
    }
  });
});

describe("what a run uses", () => {
  const saved = process.env.FIRECRAWL_API_KEY;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    delete process.env.FIRECRAWL_API_KEY;
    fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.startsWith("https://api.duckduckgo.com/")) return new Response(DDG, { status: 200 });
      if (u === "https://api.firecrawl.dev/v2/search")
        return new Response(JSON.stringify({ data: { web: [] } }), { status: 200 });
      throw new Error(`unexpected fetch ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (saved === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = saved;
  });

  it("searches DuckDuckGo's instant answers with no key anywhere", async () => {
    const out = JSON.parse(await runWebSearch(ctx, { query: "Ada Lovelace" }));
    expect(out.provider).toBe("duckduckgo");
  });

  it("runs a keyless Brave pick exactly as built-in Firecrawl", async () => {
    const builtIn = JSON.parse(await runWebSearch(ctx, { query: "Ada Lovelace" }));
    const brave = JSON.parse(
      await runWebSearch(ctx, { query: "Ada Lovelace" }, { provider: "brave", api_key: "" }),
    );
    expect(brave).toEqual(builtIn);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain(
      expect.stringContaining("brave.com"),
    );
  });

  it("uses the key the server is set up with before anything else", async () => {
    process.env.FIRECRAWL_API_KEY = "fc-server";
    await runWebSearch(ctx, { query: "Ada Lovelace" });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("firecrawl"));
    expect(call, "Firecrawl was not called").toBeDefined();
    const headers = (call![1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer fc-server");
  });

  it("reads a page with the built-in reader when no Firecrawl key is found", () => {
    // The page is fetched for real there, so this holds the branch itself.
    const src = readFileSync("src/utils/tools/registry.server.ts", "utf8");
    const browse = src.slice(src.indexOf("export async function runWebBrowse"));
    const noKey = browse.slice(
      browse.indexOf("if (!key) {"),
      browse.indexOf("try {", browse.indexOf("if (!key) {")),
    );
    expect(noKey).toContain("return await nativeBrowse(url);");
    // A keyless ScrapingBee pick goes the same way: its branch needs a key.
    expect(browse).toContain('if (provider === "scrapingbee" && userKey) {');
  });
});
