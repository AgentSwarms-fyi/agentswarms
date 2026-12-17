// A self-hosted install says what it is, not what the hosted site is.
//
// Found 2026-12-17 while taking README screenshots: a mistyped address on an
// install showed a tab titled "AgentSwarms — The Hands-On School for Agentic
// AI". The root route's default head, its structured data, the sign-in page
// and the site header's logo all still described the hosted learning site, so
// every page of a company's own install introduced itself as a school, and
// pointed social previews at an outside upload host.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const rd = (p: string) => readFileSync(p, "utf8");
const root = rd("src/routes/__root.tsx");

describe("a self-hosted install's own name", () => {
  it("names a page nothing matched, rather than showing the tagline", () => {
    expect(root).toContain('const NOT_FOUND_TITLE = "Page not found — AgentSwarms"');
    // The router marks the match a global 404 renders on as _notFound; a
    // loader's notFound() sets the status instead. Either names the page.
    expect(root).toMatch(/head: \(\{ matches \}\)/);
    expect(root).toMatch(/matches\.some\(\(m\) => m\._notFound \|\| m\.status === "notFound"\)/);
    expect(root).toContain('const SITE_TITLE = "AgentSwarms — Self-hosted data and AI platform"');
  });

  it("no longer calls itself a school, anywhere a visitor or a crawler reads", () => {
    const files = [
      ...readdirSync("src/routes")
        .filter((f) => f.endsWith(".tsx") && !f.startsWith("docs"))
        .map((f) => join("src/routes", f)),
      "src/components/SiteChrome.tsx",
    ];
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
    const offenders = files.filter((f) =>
      /Hands-On School|AI School|School for Agentic|EducationalOrganization|learning Agentic AI|learn Agentic AI/i.test(
        strip(rd(f)),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("serves its own preview image instead of an outside upload host", () => {
    for (const f of ["src/routes/__root.tsx", "src/routes/about.tsx", "src/routes/index.tsx"]) {
      expect(rd(f), f).not.toContain("gpt-engineer-file-uploads");
    }
    expect(root).toContain('{ property: "og:image", content: "/og-image.png" }');
  });
});
