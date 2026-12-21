// The document research warning says a failed search in words.
//
// FOUND IN REVIEW (PR 214). Brave, Tavily and SerpAPI answer a refusal as
// "<status>: <their response>" (src/utils/tools/registry.server.ts), and
// gatherWebResearch put that through userErrorMessage, which keeps text that
// is not JSON: `401: {"error":"invalid key"}` was the warning above the
// document. The test before this read the source and passed with the leak;
// this one runs gatherWebResearch with each answer and reads its note.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  search: "" as string,
  browse: "" as string,
}));

vi.mock("@/utils/tools/registry.server", () => ({
  runWebSearch: async () => h.search,
  runWebBrowse: async () => h.browse,
}));

const { gatherWebResearch } = await import("@/utils/docGenWebResearch.server");
const ctx = { userId: "u-1", sb: {} } as never;
const research = () => gatherWebResearch(ctx, "latest pricing for compute instances");

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.browse = JSON.stringify({ markdown: "page" });
});

describe("the research note", () => {
  it("says a search service's refusal by its status, never its response", async () => {
    h.search = JSON.stringify({ provider: "brave", error: '401: {"error":"invalid key"}' });
    const { items, note } = await research();
    expect(items).toEqual([]);
    expect(note).toBe(
      "Brave Search did not accept the API key. Check it in the agent's tool settings in the Agent Builder.",
    );
    expect(note).not.toContain("invalid key");

    h.search = JSON.stringify({ provider: "tavily", error: "429: Too Many Requests" });
    expect((await research()).note).toBe(
      "Tavily is limiting requests right now. Try again in a minute.",
    );
  });

  it("keeps the search stack's own note when nothing failed", async () => {
    const own = "DuckDuckGo returned no summary. For richer results, link the Firecrawl connector.";
    h.search = JSON.stringify({ provider: "duckduckgo", note: own });
    expect((await research()).note).toBe(own);
  });

  it("says a page read that failed by its status, after what the search found", async () => {
    h.search = JSON.stringify({
      provider: "firecrawl",
      results: [{ title: "Pricing", url: "https://example.com/pricing", snippet: "…" }],
    });
    h.browse = JSON.stringify({ provider: "scrapingbee", error: "500: <html>Bad gateway</html>" });
    const { note } = await research();
    expect(note).toBe(
      "Search returned 1 result(s) but the pages could not be read. ScrapingBee had a problem on its side. Try again in a moment.",
    );
  });
});

describe("where it lives", () => {
  it("is a server module, not an export of docGen.functions.ts", () => {
    // FOUND BY THE BUILD. Exported from docGen.functions.ts for this test, it
    // was part of the module the browser loads (playground.tsx imports it),
    // and it took registry.server with it: the production build's import
    // protection refused it. Only server functions may be exported there.
    const functions = readFileSync("src/utils/docGen.functions.ts", "utf8");
    expect(functions).not.toMatch(/export (async )?function gatherWebResearch/);
    expect(functions).toContain(
      'import { gatherWebResearch } from "@/utils/docGenWebResearch.server";',
    );
  });
});
