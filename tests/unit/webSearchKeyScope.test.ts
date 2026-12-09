// R668: whose Firecrawl key the Web search tab saves.
//
// Integrations → Web search said its key powers web_search and web_browse
// "for every agent on this instance", and the guide called it "one
// workspace-wide Firecrawl key". It is the saver's own `integrations` row
// (RLS: auth.uid() = user_id), read for the run's user, so another person's
// agents never see it. The tab also said web_browse "is unavailable" without
// a key, while the tool falls back to the built-in reader.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const TAB = flat("src/routes/_authenticated/integrations.tsx");
const GUIDE = flat("src/routes/docs.integrations.tsx");
const REGISTRY = flat("src/utils/tools/registry.server.ts");

describe("the Web search key's scope", () => {
  it("is read for the run's user, after a per-agent key and the env var", () => {
    expect(REGISTRY).toMatch(
      /if \(custom\) return custom; if \(process\.env\.FIRECRAWL_API_KEY\) return process\.env\.FIRECRAWL_API_KEY; return \(await loadFirecrawlIntegrationKey\(ctx\)\) \|\| undefined;/,
    );
    const load = REGISTRY.slice(REGISTRY.indexOf("async function loadFirecrawlIntegrationKey"));
    expect(load.slice(0, 400)).toContain('ownedBy( ctx, ctx.sb .from("integrations")');
    const policy = flat(
      "supabase/migrations/20260416100227_80aed3d9-4ec4-4cd4-8f72-3d8b50d48191.sql",
    );
    expect(policy).toContain(
      'CREATE POLICY "Users manage own integrations" ON public.integrations FOR ALL USING (auth.uid() = user_id)',
    );
  });

  it("is what the tab says", () => {
    expect(TAB).toContain(
      "tools for agents running as you. Everyone on this instance sets their own.",
    );
    expect(TAB).not.toContain("every agent on this instance. Get a key");
    expect(TAB).not.toContain("is unavailable. A key set here");
    expect(TAB).toContain("to a built-in reader that cannot run JavaScript");
  });

  it("is what the guide says", () => {
    expect(GUIDE).toContain("tools for agents running as you. It is yours alone");
    expect(GUIDE).not.toContain("one workspace-wide Firecrawl key");
    expect(GUIDE).toContain(
      '["This tab", "Agents running as you", "Nothing — it is the fallback"]',
    );
    expect(GUIDE).toContain("<strong>Validate &amp; Save</strong> tests a newly picked key");
    expect(TAB).toContain('"Validate & Save"');
  });
});
