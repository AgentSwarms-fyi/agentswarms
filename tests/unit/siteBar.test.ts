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

  it("wears the theme's own colours, More's panel included", () => {
    // The bar used to stand on a dark band in both themes, and its panel took
    // the theme's colour: white on white in a light one (FOUND ON 8080).
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).not.toContain("landing-band-ink");
    const rule = css.slice(
      css.indexOf(".site-bar {"),
      css.indexOf("}", css.indexOf(".site-bar {")),
    );
    expect(rule).toContain("var(--background) 94%");
    // A shadow of the text's colour: a glow under it in the dark.
    expect(rule).toMatch(/box-shadow: [^;]*var\(--foreground\) 25%/);
  });

  it("floats over the same ground on every public page", () => {
    for (const page of [
      "index",
      "about",
      "architecture",
      "contact",
      "license",
      "privacy",
      "security",
      "terms",
    ]) {
      const text = read(`src/routes/${page}.tsx`);
      expect(text, page).toContain("<SilkBackdrop />");
      // The picture is a fixed layer: whatever is not above it is hidden by it.
      expect(text, page).toMatch(/<main[^>]*\bz-10\b/);
    }
    expect(read("src/components/SiteChrome.tsx")).toMatch(/<footer className="relative z-10 /);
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
