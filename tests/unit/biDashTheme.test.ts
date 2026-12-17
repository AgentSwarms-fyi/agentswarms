// The dashboard theme's tiles and charts (2026-12-17): what a saved theme may
// hold, and how it reaches the canvas as custom properties and attributes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  DASH_PALETTES,
  GRID_GAP_PX,
  dashGapPx,
  dashSurfaceAttrs,
  dashSurfaceStyle,
  isDarkColour,
  parseDashTheme,
} from "@/lib/biDashboards";
import type { Json } from "@/integrations/supabase/types";

const read = (p: string) => readFileSync(p, "utf8");

describe("a saved theme keeps only what it may hold", () => {
  it("keeps the tile settings it knows and drops the rest", () => {
    const t = parseDashTheme({
      accent: "#2563eb",
      palette: "vivid",
      tiles: {
        style: "raised",
        corners: "round",
        spacing: "roomy",
        color: "#0f172a",
        titleSize: "lg",
        titleWeight: "bold",
        titleAlign: "center",
        titleColor: "#111827",
        divider: true,
        gridlines: false,
        kpiAlign: "left",
        junk: "x",
      },
    } as unknown as Json);
    expect(t).toEqual({
      accent: "#2563eb",
      palette: "vivid",
      tiles: {
        style: "raised",
        corners: "round",
        spacing: "roomy",
        color: "#0f172a",
        titleSize: "lg",
        titleWeight: "bold",
        titleAlign: "center",
        titleColor: "#111827",
        divider: true,
        gridlines: false,
        kpiAlign: "left",
      },
    });
  });

  it("refuses values a style could be smuggled through", () => {
    const t = parseDashTheme({
      accent: "red; background:url(x)",
      palette: "nope",
      tiles: { style: "glow", color: "url(x)", titleColor: "#12", corners: 3 },
    } as unknown as Json);
    expect(t).toEqual({});
  });

  it("stores Classic as no palette at all", () => {
    expect(parseDashTheme({ palette: "classic" } as unknown as Json)).toEqual({});
  });
});

describe("the theme reaches the canvas", () => {
  it("sets the palette, accent and tile properties the cards read", () => {
    const style = dashSurfaceStyle({
      accent: "#2563eb",
      palette: "ocean",
      tiles: { corners: "square", color: "#ffffff", titleSize: "md", gridlines: false },
    }) as Record<string, string>;
    expect(style["--primary"]).toBe("#2563eb");
    expect(style["--bi-s1"]).toBe(DASH_PALETTES.ocean.colors[0]);
    expect(style["--bi-s8"]).toBe(DASH_PALETTES.ocean.colors[7]);
    expect(style["--bi-radius"]).toBe("0.25rem");
    expect(style["--bi-tile-bg"]).toBe("#ffffff");
    expect(style["--bi-title-size"]).toBe("16px");
    expect(style["--bi-grid"]).toBe("transparent");
  });

  it("leaves an untouched theme as it always drew", () => {
    expect(dashSurfaceStyle({})).toEqual({});
    expect(dashSurfaceAttrs({})).toEqual({});
    expect(dashGapPx({})).toBe(GRID_GAP_PX);
  });

  it("names the tile style, the KPI alignment and the ink a fill needs", () => {
    expect(dashSurfaceAttrs({ tiles: { style: "raised", kpiAlign: "left" } })).toEqual({
      "data-bi-tiles": "raised",
      "data-bi-kpi": "left",
    });
    expect(dashSurfaceAttrs({ tiles: { color: "#0f172a" } })["data-bi-tile-ink"]).toBe("light");
    expect(dashSurfaceAttrs({ tiles: { color: "#ffffff" } })["data-bi-tile-ink"]).toBeUndefined();
    expect(
      dashSurfaceAttrs({ mode: "dark", tiles: { color: "#ffffff" } })["data-bi-tile-ink"],
    ).toBe("dark");
    expect(dashGapPx({ tiles: { spacing: "compact" } })).toBe(8);
    expect(dashGapPx({ tiles: { spacing: "roomy" } })).toBe(20);
  });

  it("judges dark and light fills", () => {
    expect(isDarkColour("#111827")).toBe(true);
    expect(isDarkColour("#0e6ba8")).toBe(true);
    expect(isDarkColour("#f8fafc")).toBe(false);
    expect(isDarkColour("#fdfbf7")).toBe(false);
  });

  it("every palette has eight #rrggbb colours", () => {
    for (const p of Object.values(DASH_PALETTES)) {
      expect(p.colors).toHaveLength(8);
      for (const c of p.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe("every surface applies it", () => {
  it("the editor, the shared view and the embed spread the attributes and the gap", () => {
    for (const f of [
      "src/routes/_authenticated/bi_.$dashboardId.tsx",
      "src/routes/share.bi.$slug.tsx",
      "src/routes/embed.bi.$key.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toMatch(/\{\.\.\.dashSurfaceAttrs\(/);
      expect(src, f).toMatch(/gap=\{dashGapPx\(/);
    }
  });

  it("charts draw series from the theme's palette, falling back to Classic", () => {
    const render = read("src/components/bi/BiChartRender.tsx");
    expect(render).not.toMatch(/PIE_COLORS\[/);
    expect(render).toContain("var(--bi-grid, color-mix(in oklch, var(--border) 75%, transparent))");
    expect(read("src/components/bi/biChartData.ts")).toContain(
      "PIE_COLORS.map((c, i) => `var(--bi-s${i + 1}, ${c})`)",
    );
  });
});
