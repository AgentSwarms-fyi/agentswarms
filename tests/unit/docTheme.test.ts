// Generated documents follow the AgentSwarms theme, and the person can change it.
//
// Until 2026-12-15 the model picked each deck's accent (indigo by default), so
// no two decks looked like the same company's, and nobody could ask for
// another. Documents now take the app's own looks and accents, chosen beside
// the document buttons in Agent Chat (DocThemePicker), resolved once
// (theme.ts) and handed to both builders.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_DOC_THEME,
  DOC_ACCENTS,
  DOC_LOOKS,
  contrast,
  hexOf,
  loadDocThemeChoice,
  resolveDocTheme,
} from "@/lib/docGen/theme";

describe("the default", () => {
  it("is AgentSwarms teal on the deep-ink cover", () => {
    expect(DEFAULT_DOC_THEME).toEqual({ look: "agentswarms", accent: "teal" });
    const t = resolveDocTheme(DEFAULT_DOC_THEME);
    expect(t.accent).toBe("007B89"); // the app's own teal (use-theme.ts)
    expect(t.cover.bg).toBe("0F1319"); // the app's Native chrome
    expect(t.slide.bg).toBe("FFFFFF");
    expect(t.chart[0]).toBe("03919D");
  });

  it("is what an unknown look or accent reads as", () => {
    expect(resolveDocTheme({ look: "neon" as never, accent: "chartreuse" })).toEqual(
      resolveDocTheme(DEFAULT_DOC_THEME),
    );
    expect(resolveDocTheme(undefined)).toEqual(resolveDocTheme(DEFAULT_DOC_THEME));
  });
});

describe("every look and accent", () => {
  const combos = DOC_LOOKS.flatMap((l) => DOC_ACCENTS.map((a) => ({ look: l.id, accent: a.id })));

  it("reads: body text, accent text and cover text clear their contrast", () => {
    for (const c of combos) {
      const t = resolveDocTheme(c);
      const name = `${c.look} ${c.accent}`;
      expect(contrast(t.slide.ink, t.slide.bg), name).toBeGreaterThanOrEqual(7);
      expect(contrast(t.slide.body, t.slide.bg), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.accentInk, t.slide.bg), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.cover.ink, t.cover.bg), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.cover.accent, t.cover.bg), name).toBeGreaterThanOrEqual(3);
    }
  });

  it("leads its charts with the accent's own series, eight distinct colours", () => {
    for (const c of combos) {
      const t = resolveDocTheme(c);
      expect(new Set(t.chart).size, `${c.look} ${c.accent}`).toBe(8);
    }
    // The light and dark sets differ: a dark slide gets the dark steps.
    expect(resolveDocTheme({ look: "dark", accent: "teal" }).chart[0]).toBe("05A5B3");
    expect(resolveDocTheme({ look: "light", accent: "teal" }).chart[0]).toBe("03919D");
  });

  it("draws a dark deck on dark slides, with cards and shadows to match", () => {
    const t = resolveDocTheme({ look: "dark", accent: "amber" });
    expect(t.slide.bg).toBe("12161B");
    expect(t.slide.surface).not.toBe("FFFFFF");
    expect(t.slide.shadow).toBe("000000");
  });
});

describe("a colour typed in", () => {
  it("is used as given, and takes the place of the reference hue nearest it", () => {
    const t = resolveDocTheme({ look: "agentswarms", accent: "#1d4ed8" });
    expect(t.accent).toBe("1D4ED8");
    expect(t.chart[0]).toBe("1D4ED8");
    // The reference blue would have followed it, nearly the same colour.
    expect(t.chart).not.toContain("257DE0");
    expect(t.chart).toHaveLength(8);
  });

  it("is read only as six hex digits", () => {
    expect(hexOf("#0f766e")).toBe("0F766E");
    expect(hexOf("0F766E")).toBe("0F766E");
    for (const bad of ["", "#fff", "teal", "#12345G", null, undefined])
      expect(hexOf(bad)).toBeNull();
  });
});

describe("the choice is remembered in this browser", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stub(raw: string | null) {
    vi.stubGlobal("localStorage", {
      getItem: () => raw,
      setItem: vi.fn(),
    });
  }

  it("comes back as it was saved", () => {
    stub(JSON.stringify({ look: "dark", accent: "rose" }));
    expect(loadDocThemeChoice()).toEqual({ look: "dark", accent: "rose" });
    stub(JSON.stringify({ look: "light", accent: "#1D4ED8" }));
    expect(loadDocThemeChoice()).toEqual({ look: "light", accent: "#1D4ED8" });
  });

  it("falls back to the default for anything it cannot read", () => {
    for (const raw of [null, "not json", JSON.stringify({ look: "neon", accent: "x" })]) {
      stub(raw);
      expect(loadDocThemeChoice(), String(raw)).toEqual(DEFAULT_DOC_THEME);
    }
  });
});

describe("both builders take the same theme", () => {
  const renderer = readFileSync("docgen-service/renderer.py", "utf8");

  it("the server renderer's fallback is what the app resolves the default to", () => {
    // Without a theme in the plan (an older caller) the server renderer draws
    // its own DEFAULT_THEME; it must be the app's default, or Fast and Deep
    // differ for the same plan.
    const t = resolveDocTheme(DEFAULT_DOC_THEME);
    const block = renderer.slice(
      renderer.indexOf("DEFAULT_THEME = {"),
      renderer.indexOf("def _theme("),
    );
    const flat = block.replace(/\s+/g, " ");
    expect(flat).toContain(`"accent": "${t.accent}"`);
    expect(flat).toContain(`"accentInk": "${t.accentInk}"`);
    expect(flat).toContain(`"accentTint": "${t.accentTint}"`);
    for (const [k, v] of Object.entries(t.cover))
      expect(flat, `cover.${k}`).toContain(`"${k}": "${v}"`);
    for (const [k, v] of Object.entries(t.slide))
      expect(flat, `slide.${k}`).toContain(`"${k}": "${v}"`);
    expect(flat).toContain(`"chart": [${t.chart.map((c) => `"${c}"`).join(", ")}]`);
  });

  it("neither keeps colours of its own any more, and the model picks none", () => {
    expect(readFileSync("src/lib/docGen/build.ts", "utf8")).not.toMatch(
      /4F46E5|PPTX_DEFAULT_ACCENT/,
    );
    expect(renderer).not.toMatch(/4F46E5|CHART_PALETTE|INK_DEEP/);
    expect(readFileSync("src/lib/docGen/plan.ts", "utf8")).not.toMatch(/"accent"\?: string/);
  });

  it("Agent Chat stamps the chosen theme on every plan it builds", () => {
    const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");
    expect(page).toContain("(plan as { theme?: unknown }).theme = resolveDocTheme(docTheme);");
    expect(page).toContain("theme: resolveDocTheme(docTheme),");
    expect(page).toContain("saveDocThemeChoice(next);");
    const bar = readFileSync("src/components/playground/DocGenBar.tsx", "utf8");
    expect(bar).toContain(
      "<DocThemePicker value={theme} onChange={onThemeChange} disabled={busy} />",
    );
  });
});

describe("the card's thumbnail", () => {
  it("is drawn in the document's theme, not the old indigo", async () => {
    const { pptxThumb, xlsxThumb } = await import("@/lib/docGen/docThumb");
    const dark = resolveDocTheme({ look: "dark", accent: "amber" });
    const svg = pptxThumb({ title: "Q3", slides: [], theme: dark });
    expect(svg).toContain(`fill="#${dark.cover.bg}"`);
    expect(svg).toContain(`#${dark.cover.ring}`);
    expect(svg).not.toContain("4F46E5");
    const plain = pptxThumb({ title: "Q3", slides: [] });
    expect(plain).toContain("#0F1319");
    const book = xlsxThumb({ sheets: [{ name: "S", headers: ["a"], rows: [[1]] }] });
    expect(book).not.toContain("#217346");
  });
});
