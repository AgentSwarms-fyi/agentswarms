import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// One bar for every page a visitor sees before signing in (2026-12-20). The
// front page said "Open dashboard" and had a More menu; the others said "Lab"
// and had neither.
const read = (p: string) => readFileSync(p, "utf8");
const bar = read("src/components/SiteBar.tsx");

describe("the bar on the public pages", () => {
  it("is the same set of links on the front page, the others and the handbook", () => {
    const chrome = read("src/components/SiteChrome.tsx");
    expect(chrome).toContain("<SiteActions />");
    expect(chrome).toContain("<SiteActions inDocs />");
    for (const page of [
      "index",
      "about",
      "architecture",
      "contact",
      "docs",
      "license",
      "privacy",
      "security",
      "terms",
    ])
      expect(read(`src/routes/${page}.tsx`), page).toMatch(
        /<SiteHeader( variant="docs"| over)? \/>/,
      );
    // Nobody draws a bar of its own: the front page's differed from the others'.
    expect(read("src/routes/index.tsx")).not.toContain("<nav");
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

  it("opens More on the bar's own ground, in a light theme too", () => {
    // FOUND ON 8080: the band set its text white and left the panel's colour to
    // the theme, so in a light one the menu was white on white.
    const css = readFileSync("src/styles.css", "utf8");
    const band = css.slice(css.indexOf(".landing-band-ink {"));
    const rule = band.slice(0, band.indexOf("}"));
    const lightness = (token: string) =>
      Number(new RegExp(`${token}: oklch\\(([\\d.]+)`).exec(rule)?.[1]);
    expect(lightness("--popover")).toBeLessThan(0.35);
    // And the bar stands out from the page: they were the same navy (2026-12-21).
    expect(lightness("--background") - lightness("--bar")).toBeGreaterThan(0.06);
    expect(lightness("--popover-foreground")).toBeGreaterThan(0.9);
  });
});

describe("what the public pages say of other products", () => {
  it("is what AgentSwarms works with, never how it compares", () => {
    // The user's decision, 2026-12-20: About had a section weighing it against
    // other tools by name.
    for (const page of ["index", "about", "architecture", "security", "license", "contact"]) {
      const text = read(`src/routes/${page}.tsx`);
      expect(text, page).not.toMatch(/langflow|flowise|\bdify\b/i);
      expect(text, page).not.toMatch(/beside other tools|alternatives? to|strong at|comparisons/i);
    }
  });
});
