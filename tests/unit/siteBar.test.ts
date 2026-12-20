import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// One bar for every page a visitor sees before signing in (2026-12-20). The
// front page said "Open dashboard" and had a More menu; the others said "Lab"
// and had neither.
const read = (p: string) => readFileSync(p, "utf8");
const bar = read("src/components/SiteBar.tsx");

describe("the bar on the public pages", () => {
  it("is the same set of links on the front page, the others and the handbook", () => {
    expect(read("src/routes/index.tsx")).toContain("<SiteActions />");
    expect(read("src/components/SiteChrome.tsx")).toContain("<SiteActions inDocs={docs} />");
    for (const page of [
      "about",
      "architecture",
      "contact",
      "docs",
      "license",
      "privacy",
      "security",
      "terms",
    ])
      expect(read(`src/routes/${page}.tsx`), page).toMatch(/<SiteHeader( variant="docs")? \/>/);
  });

  it("says Sign in, or Open dashboard once you are, and nothing while it is not known", () => {
    expect(bar).toMatch(/Open dashboard <ArrowRight/);
    expect(bar).toMatch(/Sign in <ArrowRight/);
    expect(bar).toMatch(/\{loading \? \(\s*<span aria-hidden/);
    expect(bar).not.toContain("Get started");
  });

  it("has the pages behind More in a phone's menu as well, from one list", () => {
    expect(bar.match(/PAGES\.map\(/g)).toHaveLength(2);
    for (const to of ["/architecture", "/security", "/license", "/about", "/contact"])
      expect(bar).toContain(`to: "${to}"`);
  });

  it("is not called Lab anywhere", () => {
    for (const f of readdirSync("src/routes").filter((f) => f.endsWith(".tsx")))
      expect(read(`src/routes/${f}`), f).not.toMatch(/<LayoutDashboard[^>]*\/> Lab\b/);
    expect(read("src/components/SiteChrome.tsx")).not.toMatch(/\bLab\b/);
  });
});
