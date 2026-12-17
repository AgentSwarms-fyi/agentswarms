// Client-side builders that turn a plan into a real, fully-editable Office file.
// Each library is dynamically imported so its (large) bundle only loads when the
// user actually generates a document.
import type { Cell, SheetData } from "write-excel-file/browser";

import { listDatasets, runQueryUnlimited, type DatasetMeta } from "@/lib/sqlEngine";
import {
  answerFromData,
  materializePptxWithBI,
  outsidePick,
  pickIsConnectionsOnly,
  type DocDataScope,
} from "./biData";
import { chartToSvg, svgToDataUri } from "./chartSvg";
import { diagramToSvg } from "./diagramSvg";
import {
  DEFAULT_DOC_THEME,
  contrast,
  mix,
  readableOn,
  resolveDocTheme,
  type DocTheme,
} from "./theme";
import { docxThumbUri, pptxThumbUri, xlsxThumbUri } from "./docThumb";
import { withComputedValues } from "./xlsxValues";

/** A generated document: the file blob, its filename, and an SVG-data-URI
 * thumbnail of the first slide/page/sheet (shown in chat before download). */
export type BuiltDoc = {
  blob: Blob;
  filename: string;
  thumb: string;
  /** What the reader should know about the file: visuals that could not be filled, the review's outcome. */
  notes?: string[];
};
import type {
  DocChart,
  DocScope,
  DocTable,
  DocxPlan,
  MaterializedXlsxPlan,
  PptxPlan,
  PptxSlide,
  XlsxCell,
  XlsxComputedColumn,
  XlsxLiteralSheet,
  XlsxPlan,
  XlsxTotalsRow,
} from "./types";
import { isXlsxDataSheet } from "./types";
import { alignColumnAggregates, resolveSheetPlaceholders } from "./xlsxRepair";

function withExt(name: string, ext: string): string {
  const base = (name || "document").trim() || "document";
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── PowerPoint (pptxgenjs) — a modern, data-filled deck ───────────────────────
// Segoe-UI typography, a deep-ink cover with layered accent rings, section
// dividers with a large index watermark, soft-shadow KPI cards (accent rule +
// delta pill), native editable charts filled from REAL data (materializePptxWithBI
// runs each slide's analytical question through the BI analyst), styled tables,
// per-slide "key insight" bars, and a master with footer + slide numbers.

const PPTX_FONT = "Segoe UI";

/**
 * The deck's colours: the theme the person chose in Agent Chat (theme.ts),
 * resolved by the caller into `plan.theme`; AgentSwarms teal when none came.
 * The model no longer picks an accent.
 */
export function themeOf(plan: { theme?: DocTheme }): DocTheme {
  return plan.theme ?? resolveDocTheme(DEFAULT_DOC_THEME);
}

/** A figure as people write one: 1234, "$3.0M", "48K", "43.2%", "(12)", "3x". */
export function looksNumeric(v: unknown): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  return /^[-+(]?[$£€]?\s?[\d,]+(\.\d+)?\s?(?:[KMBkmb]|bn|mn)?\s?[%)x×]?$/.test(
    String(v ?? "").trim(),
  );
}

/**
 * At most `limit` characters, cut at a word with an ellipsis. A cut in the
 * middle of a word ("churn doubled af") read as a fault in the deck.
 */
export function clipText(text: string | undefined, limit: number): string {
  const t = (text ?? "").split(/\s+/).filter(Boolean).join(" ");
  if (t.length <= limit) return t;
  let cut = t.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  if (space > limit * 0.6) cut = cut.slice(0, space);
  return `${cut.replace(/[\s,;:-]+$/, "")}…`;
}

/** A chart is renderable only when it actually has categories + series values. */
function chartHasData(c?: DocChart): c is DocChart {
  return (
    !!c &&
    (c.categories?.length ?? 0) > 0 &&
    (c.series?.length ?? 0) > 0 &&
    (c.series ?? []).some((sr) => (sr.values?.length ?? 0) > 0)
  );
}

function pptxEffectiveLayout(s: PptxSlide): NonNullable<PptxSlide["layout"]> {
  if (s.layout) return s.layout;
  if (s.kpis?.length) return "kpi";
  if (chartHasData(s.chart)) return "chart";
  if (s.table) return "table";
  return "bullets";
}

function pptxTableRows(t: DocTable, theme: DocTheme) {
  const header = t.columns.map((c) => ({
    text: String(c),
    options: {
      bold: true,
      fill: { color: theme.accent },
      color: contrast("FFFFFF", theme.accent) >= 3 ? "FFFFFF" : theme.slide.ink,
      fontFace: PPTX_FONT,
    },
  }));
  const body = (t.rows ?? []).map((r, ri) =>
    r.map((cell) => ({
      text: cell === null || cell === undefined ? "" : String(cell),
      options: {
        fill: { color: ri % 2 === 0 ? theme.slide.surface : theme.slide.card },
        color: theme.slide.body,
        fontFace: PPTX_FONT,
        // Figures align right, so their digits line up: "$3.0M" and "43.2%"
        // alike, not only bare numbers.
        ...(looksNumeric(cell) ? { align: "right" as const } : {}),
      },
    })),
  );
  return [header, ...body];
}

/**
 * Attach a pre-rendered SVG to every diagram slide (used by the server-side
 * renderer, which rasterises it). Mirrors the palette/colours buildPptx uses.
 */
export function attachDiagramSvgs(plan: PptxPlan): void {
  const t = themeOf(plan);
  for (const s of plan.slides ?? []) {
    if (s.diagram && !s.diagramSvg) {
      const svg = diagramToSvg(
        s.diagram,
        {
          palette: t.chart,
          ink: t.slide.ink,
          sub: t.slide.body,
          card: t.slide.surface,
          border: t.slide.border,
          accent: t.accentInk,
          bg: t.slide.bg,
        },
        1160,
        470,
      );
      if (svg) s.diagramSvg = svg;
    }
  }
}

export async function buildPptx(
  plan: PptxPlan,
  filename: string,
  opts: { model?: string; skipMaterialize?: boolean } = {},
): Promise<BuiltDoc> {
  // Fill charts + KPIs from the user's REAL data via the BI analyst pipeline.
  // (Skipped when the caller already materialised — e.g. the server-side path
  // that pre-fills the plan before trying the render service.)
  if (!opts.skipMaterialize) await materializePptxWithBI(plan, { model: opts.model });

  const PptxGen = (await import("pptxgenjs")).default;
  const pptx = new PptxGen();
  pptx.layout = "LAYOUT_WIDE"; // 13.333 × 7.5 in
  type Slide = ReturnType<typeof pptx.addSlide>;

  const theme = themeOf(plan);
  const accent = theme.accent;
  const accentTint = theme.accentTint;
  // The accent as text on the content slides, readable at 4.5:1.
  const accentInk = theme.accentInk;
  // The validated chart colours for this accent and look (theme.ts).
  const palette = theme.chart;
  const PPTX_INK = theme.slide.ink;
  const PPTX_SUB = theme.slide.sub;
  const PPTX_BODY = theme.slide.body;
  const PPTX_BORDER = theme.slide.border;
  const PPTX_CARD = theme.slide.card;
  const PPTX_GRID = theme.slide.grid;
  const PPTX_SURFACE = theme.slide.surface;
  const PPTX_SHADOW = {
    type: "outer" as const,
    color: theme.slide.shadow,
    blur: 11,
    offset: 3,
    angle: 90,
    opacity: theme.look === "dark" ? 0.35 : 0.22,
  };
  const cover = theme.cover;
  const deckTitle = plan.title || "Untitled";
  const deckDate = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const CW = 13.333;
  const M = 0.6;
  const CONTENT_W = CW - M * 2;

  pptx.defineSlideMaster({
    title: "AGS_CONTENT",
    background: { color: theme.slide.bg },
    objects: [
      { rect: { x: 0, y: 0, w: 0.16, h: 7.5, fill: { color: accent } } },
      {
        text: {
          text: deckTitle,
          options: {
            x: 0.5,
            y: 7.08,
            w: 9,
            h: 0.32,
            fontSize: 8,
            color: PPTX_SUB,
            fontFace: PPTX_FONT,
            valign: "middle",
          },
        },
      },
    ],
    slideNumber: {
      x: 12.4,
      y: 7.08,
      w: 0.6,
      h: 0.32,
      fontSize: 8,
      color: PPTX_SUB,
      fontFace: PPTX_FONT,
      align: "right",
    },
  });

  const card = (
    slide: Slide,
    b: { x: number; y: number; w: number; h: number },
    topRule = false,
  ) => {
    slide.addShape("roundRect", {
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      fill: { color: PPTX_SURFACE },
      line: { color: PPTX_BORDER, width: 1 },
      rectRadius: 0.08,
      shadow: PPTX_SHADOW,
    });
    if (topRule)
      slide.addShape("rect", { x: b.x, y: b.y, w: b.w, h: 0.09, fill: { color: accent } });
  };

  // Header: a small uppercase kicker (the current section), the title, an accent
  // tick + hairline rule, and optional right-aligned context.
  const titleBar = (slide: Slide, title: string, kicker?: string, subtitle?: string) => {
    if (kicker) {
      slide.addText(kicker.toUpperCase().slice(0, 60), {
        x: M,
        y: 0.4,
        w: CONTENT_W,
        h: 0.26,
        fontSize: 10.5,
        bold: true,
        color: accentInk,
        fontFace: PPTX_FONT,
        charSpacing: 2.5,
      });
    }
    slide.addText(title || "", {
      x: M - 0.02,
      y: kicker ? 0.64 : 0.5,
      w: subtitle ? CONTENT_W - 3.6 : CONTENT_W,
      h: 0.62,
      fontSize: (title || "").length > 60 ? 20 : 24,
      bold: true,
      color: PPTX_INK,
      fontFace: PPTX_FONT,
      fit: "shrink",
    });
    if (subtitle) {
      slide.addText(subtitle, {
        x: M + CONTENT_W - 3.5,
        y: kicker ? 0.78 : 0.64,
        w: 3.5,
        h: 0.34,
        align: "right",
        fontSize: 11.5,
        color: PPTX_SUB,
        fontFace: PPTX_FONT,
      });
    }
    slide.addShape("rect", { x: M, y: 1.3, w: 0.5, h: 0.05, fill: { color: accent } });
    slide.addShape("rect", {
      x: M + 0.6,
      y: 1.322,
      w: CONTENT_W - 0.6,
      h: 0.012,
      fill: { color: PPTX_BORDER },
    });
  };

  const takeawayBar = (slide: Slide, text: string) => {
    slide.addShape("roundRect", {
      x: M,
      y: 6.4,
      w: CONTENT_W,
      h: 0.58,
      fill: { color: accentTint },
      rectRadius: 0.08,
    });
    slide.addShape("roundRect", {
      x: M,
      y: 6.4,
      w: 0.11,
      h: 0.58,
      fill: { color: accent },
      rectRadius: 0.04,
    });
    slide.addText(
      [
        { text: "KEY INSIGHT    ", options: { bold: true, color: accentInk, charSpacing: 1 } },
        { text: clipText(text, 240), options: { color: PPTX_INK } },
      ],
      {
        x: M + 0.32,
        y: 6.4,
        w: CONTENT_W - 0.6,
        h: 0.58,
        valign: "middle",
        fontSize: 12,
        fontFace: PPTX_FONT,
        fit: "shrink",
      },
    );
  };

  // Charts are rendered by OUR OWN SVG renderer and embedded as an image (with a
  // pptxgenjs-generated PNG fallback). We moved off pptxgenjs native charts
  // because they sometimes embedded a chart frame with axes + gridlines but no
  // plotted series — an empty-looking visual. Drawing the SVG ourselves
  // guarantees the bars/lines/slices are always visible when data exists.
  const addChart = (
    slide: Slide,
    chart: DocChart,
    box: { x: number; y: number; w: number; h: number },
  ) => {
    const inset = { x: box.x + 0.22, y: box.y + 0.22, w: box.w - 0.44, h: box.h - 0.44 };
    const svg = chartToSvg(
      chart,
      { palette, ink: PPTX_INK, sub: PPTX_SUB, grid: PPTX_GRID, bg: PPTX_SURFACE },
      960,
      Math.max(360, Math.round((960 * inset.h) / inset.w)),
    );
    if (!svg) return; // nothing plottable (guarded upstream by chartHasData)
    card(slide, box);
    slide.addImage({ data: svgToDataUri(svg), x: inset.x, y: inset.y, w: inset.w, h: inset.h });
  };

  const addBullets = (
    slide: Slide,
    bullets: string[],
    box: { x: number; y: number; w: number; h: number },
  ) => {
    // A short list is set larger and wider-spaced, as the server renderer
    // sets it (renderer.py _bullets), so three bullets do not sit in a corner
    // of an empty slide.
    const chars = bullets.reduce((n, b) => n + b.length, 0);
    const wide = box.w > 8;
    const [size, gap] =
      wide && bullets.length <= 3 && chars <= 260
        ? [24, 26]
        : wide && bullets.length <= 4 && chars <= 360
          ? [20, 20]
          : [18, 15];
    slide.addText(
      bullets.map((b) => ({
        text: b,
        options: {
          bullet: { characterCode: "25AA", indent: 22 },
          fontSize: size,
          color: PPTX_BODY,
          fontFace: PPTX_FONT,
          paraSpaceAfter: gap,
        },
      })),
      { ...box, valign: "top", fit: "shrink" },
    );
  };

  // ── Cover: deep-ink canvas with layered translucent accent rings ──
  {
    const s = pptx.addSlide();
    s.background = { color: cover.bg };
    // Concentric accent rings bleeding off the top-right corner for depth.
    s.addShape("ellipse", {
      x: 8.9,
      y: -2.6,
      w: 7.4,
      h: 7.4,
      fill: { color: cover.ring, transparency: 80 },
    });
    s.addShape("ellipse", {
      x: 10.3,
      y: -1.0,
      w: 5.2,
      h: 5.2,
      fill: { color: mix(cover.ring, "000000", 0.22), transparency: 74 },
    });
    s.addShape("ellipse", {
      x: 11.5,
      y: 3.3,
      w: 3.6,
      h: 3.6,
      fill: { color: cover.ink, transparency: 92 },
    });
    // Accent eyebrow: a short rule + spaced uppercase meta.
    s.addShape("rect", { x: 0.9, y: 2.02, w: 0.62, h: 0.09, fill: { color: cover.ring } });
    s.addText(`REPORT · ${deckDate.toUpperCase()}`, {
      x: 1.64,
      y: 1.82,
      w: 8,
      h: 0.4,
      fontSize: 11.5,
      bold: true,
      color: cover.accent,
      fontFace: PPTX_FONT,
      charSpacing: 3,
    });
    s.addText(deckTitle, {
      x: 0.85,
      y: 2.45,
      w: 9.6,
      h: 2.3,
      fontSize: deckTitle.length > 48 ? 36 : 46,
      bold: true,
      color: cover.ink,
      fontFace: PPTX_FONT,
      valign: "top",
      lineSpacingMultiple: 0.98,
      fit: "shrink",
    });
    if (plan.subtitle) {
      s.addText(plan.subtitle, {
        x: 0.9,
        y: 4.95,
        w: 8.6,
        h: 1.0,
        fontSize: 18,
        color: cover.sub,
        fontFace: PPTX_FONT,
      });
    }
    s.addShape("rect", {
      x: 0.9,
      y: 6.45,
      w: 3.0,
      h: 0.02,
      fill: { color: mix(cover.ink, cover.bg, 0.78) },
    });
    s.addText(`${(plan.slides ?? []).length} slides · Generated ${deckDate}`, {
      x: 0.9,
      y: 6.6,
      w: 8,
      h: 0.4,
      fontSize: 11,
      color: mix(cover.sub, cover.bg, 0.2),
      fontFace: PPTX_FONT,
    });
  }

  // ── Content slides ──
  let sectionNo = 0;
  let currentSection = ""; // drives the small kicker above each slide title
  for (const s of plan.slides ?? []) {
    const layout = pptxEffectiveLayout(s);

    if (layout === "section") {
      sectionNo += 1;
      currentSection = s.title || `Section ${sectionNo}`;
      const slide = pptx.addSlide();
      slide.background = { color: cover.bg };
      // Oversized, faint index bleeding off the bottom-right (readable on dark).
      slide.addText(String(sectionNo).padStart(2, "0"), {
        x: 6.4,
        y: 1.1,
        w: 6.6,
        h: 6.2,
        fontSize: 300,
        bold: true,
        color: cover.ring,
        transparency: 86,
        align: "right",
        valign: "bottom",
        fontFace: PPTX_FONT,
      });
      slide.addShape("rect", {
        x: 0.9,
        y: 2.72,
        w: 0.62,
        h: 0.09,
        fill: { color: cover.ring },
      });
      slide.addText(`SECTION ${String(sectionNo).padStart(2, "0")}`, {
        x: 1.64,
        y: 2.52,
        w: 8,
        h: 0.4,
        fontSize: 11.5,
        bold: true,
        color: cover.accent,
        fontFace: PPTX_FONT,
        charSpacing: 3,
      });
      slide.addText(s.title || "", {
        x: 0.9,
        y: 3.02,
        w: 9.4,
        h: 1.5,
        fontSize: (s.title || "").length > 42 ? 30 : 38,
        bold: true,
        color: cover.ink,
        fontFace: PPTX_FONT,
        valign: "top",
        fit: "shrink",
      });
      if (s.subtitle) {
        slide.addText(s.subtitle, {
          x: 0.92,
          y: 4.6,
          w: 8.8,
          h: 0.8,
          fontSize: 15,
          color: cover.sub,
          fontFace: PPTX_FONT,
        });
      }
      if (s.notes) slide.addNotes(s.notes);
      continue;
    }

    const slide = pptx.addSlide({ masterName: "AGS_CONTENT" });
    titleBar(slide, s.title, currentSection || deckTitle, s.subtitle);
    let bottom = s.takeaway ? 6.25 : 6.95;
    if (s.visualNote) {
      // The fill could not read this slide's figures: say so where they would
      // have been, rather than leave a gap or unrelated data (biData.ts).
      bottom -= 0.42;
      slide.addText(
        [
          {
            text: "FIGURE NOT AVAILABLE    ",
            options: { bold: true, color: PPTX_SUB, charSpacing: 1 },
          },
          { text: clipText(s.visualNote, 220), options: { color: PPTX_SUB } },
        ],
        {
          x: M,
          y: bottom + 0.06,
          w: CONTENT_W,
          h: 0.34,
          valign: "middle",
          fontSize: 10.5,
          fontFace: PPTX_FONT,
          fit: "shrink",
        },
      );
    }
    const top = 1.55;
    const hasChart = chartHasData(s.chart);

    // A SmartArt-style diagram takes the whole content area (drawn as a designed
    // SVG image with its own cards/connectors).
    const diagramSvg = s.diagram
      ? diagramToSvg(
          s.diagram,
          {
            palette,
            ink: PPTX_INK,
            sub: PPTX_BODY,
            card: PPTX_SURFACE,
            border: PPTX_BORDER,
            accent: accentInk,
            bg: theme.slide.bg,
          },
          1160,
          Math.max(360, Math.round((1160 * (bottom - top)) / CONTENT_W)),
        )
      : "";

    if (diagramSvg) {
      slide.addImage({
        data: svgToDataUri(diagramSvg),
        x: M,
        y: top,
        w: CONTENT_W,
        h: bottom - top,
      });
    } else if (layout === "kpi" && s.kpis?.length) {
      const kpis = s.kpis.slice(0, 5);
      const gap = 0.28;
      const cardW = (CONTENT_W - gap * (kpis.length - 1)) / kpis.length;
      const cardY = 1.95;
      const cardH = 2.3;
      kpis.forEach((k, i) => {
        const x = M + i * (cardW + gap);
        // Card with a thin accent top rule.
        card(slide, { x, y: cardY, w: cardW, h: cardH }, true);
        // Uppercase muted label.
        slide.addText((k.label ?? "").toUpperCase(), {
          x: x + 0.26,
          y: cardY + 0.34,
          w: cardW - 0.5,
          h: 0.7,
          fontSize: 10.5,
          bold: true,
          color: PPTX_SUB,
          fontFace: PPTX_FONT,
          charSpacing: 1.2,
          valign: "top",
        });
        // Big value.
        slide.addText(k.value ?? "", {
          x: x + 0.24,
          y: cardY + 0.9,
          w: cardW - 0.42,
          h: 0.9,
          fontSize: 33,
          bold: true,
          color: PPTX_INK,
          fontFace: PPTX_FONT,
          valign: "middle",
        });
        // Delta as a soft colour pill.
        if (k.delta) {
          const good = k.positive !== false;
          slide.addShape("roundRect", {
            x: x + 0.26,
            y: cardY + cardH - 0.62,
            w: Math.min(cardW - 0.5, 0.42 + k.delta.length * 0.11),
            h: 0.34,
            fill: { color: good ? "DCFCE7" : "FEE2E2" },
            rectRadius: 0.17,
          });
          slide.addText(k.delta, {
            x: x + 0.26,
            y: cardY + cardH - 0.62,
            w: Math.min(cardW - 0.5, 0.42 + k.delta.length * 0.11),
            h: 0.34,
            align: "center",
            valign: "middle",
            fontSize: 10.5,
            bold: true,
            color: good ? "047857" : "B91C1C",
            fontFace: PPTX_FONT,
          });
        }
      });
      if (s.bullets?.length)
        addBullets(slide, s.bullets, { x: M, y: 4.55, w: CONTENT_W, h: bottom - 4.55 });
    } else {
      // A VISUAL (chart preferred; else the real data table the materializer
      // leaves when a chart can't be built) plus optional text beside it. This
      // keeps the visual area filled — a data slide never shows an empty gap.
      const drawTable = (x: number, w: number, fontSize: number) =>
        slide.addTable(pptxTableRows(s.table!, theme), {
          x,
          y: top,
          w,
          fontSize,
          border: { type: "solid", color: PPTX_BORDER, pt: 1 },
          color: PPTX_BODY,
          autoPage: false,
          valign: "middle",
        });
      const hasVisual = hasChart || !!s.table;
      const hasText = !!(s.bullets?.length || s.paragraph);
      if (hasVisual && hasText) {
        // Visual on the left, narrative on the right.
        if (hasChart && s.chart)
          addChart(slide, s.chart, { x: M, y: top, w: 7.3, h: bottom - top });
        else drawTable(M, 7.3, 12);
        let ty = top + 0.05;
        if (s.paragraph) {
          slide.addText(s.paragraph, {
            x: 8.2,
            y: ty,
            w: 4.5,
            h: 1.6,
            fontSize: 14,
            color: PPTX_BODY,
            fontFace: PPTX_FONT,
            fit: "shrink",
          });
          ty += 1.7;
        }
        if (s.bullets?.length)
          addBullets(slide, s.bullets, { x: 8.2, y: ty, w: 4.5, h: bottom - ty });
      } else if (hasVisual) {
        if (hasChart && s.chart)
          addChart(slide, s.chart, { x: M, y: top, w: CONTENT_W, h: bottom - top });
        else drawTable(M, CONTENT_W, 13);
      } else {
        let y = top;
        if (s.paragraph) {
          slide.addText(s.paragraph, {
            x: M,
            y,
            w: CONTENT_W,
            h: 1.6,
            fontSize: 16,
            color: PPTX_BODY,
            fontFace: PPTX_FONT,
            fit: "shrink",
          });
          y += 1.7;
        }
        if (s.bullets?.length)
          addBullets(slide, s.bullets, { x: M, y, w: CONTENT_W, h: bottom - y });
      }
    }

    if (s.takeaway) takeawayBar(slide, s.takeaway);
    if (s.notes) slide.addNotes(s.notes);
  }

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;
  return { blob, filename: withExt(filename, "pptx"), thumb: pptxThumbUri(plan) };
}

// ── Word (docx) — headings, paragraphs, bullet lists, tables ──────────────────
export async function buildDocx(plan: DocxPlan, filename: string): Promise<BuiltDoc> {
  const docx = await import("docx");
  const {
    Document,
    Packer,
    Paragraph,
    HeadingLevel,
    Table,
    TableRow,
    TableCell,
    WidthType,
    TextRun,
    BorderStyle,
    ShadingType,
    TableLayoutType,
  } = docx;

  const headingFor = (lvl: 1 | 2 | 3) =>
    lvl === 1
      ? HeadingLevel.HEADING_1
      : lvl === 2
        ? HeadingLevel.HEADING_2
        : HeadingLevel.HEADING_3;

  // Table styling: full page width, FIXED layout with explicit column widths (so
  // columns don't collapse and the data is visible), light shaded header, thin
  // borders on every cell, and padding. USABLE = Letter width minus 1" margins.
  const USABLE = 9360;
  const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: "D9DEE5" };
  const cellMargins = { top: 60, bottom: 60, left: 110, right: 110 };

  // Section children mix Paragraph + Table; keep it loose and cast at the end.
  // The deck's theme, as a report takes it: the accent for the title, the
  // top-level headings and the table headers. Pages stay white whatever the
  // look, so a report prints and reads as a document.
  const theme = themeOf(plan);
  const onPage = readableOn(theme.accent, "FFFFFF");
  const wash = mix(theme.accent, "FFFFFF", 0.88);
  const children: unknown[] = [];
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: plan.title || "Untitled", color: onPage })],
    }),
  );

  let seenH1 = false; // start each major (level-1) section on a fresh page
  for (const b of plan.blocks ?? []) {
    // One malformed block must not cost the whole document. A planner can emit
    // a "bullets" block with no items or a "table" block with no table, and
    // every field below is then read off undefined — which threw and lost a
    // report that was otherwise complete.
    if (!b || typeof b !== "object") continue;
    if (b.type === "heading" && !String(b.text ?? "").trim()) continue;
    if (b.type === "paragraph" && !String(b.text ?? "").trim()) continue;
    if (b.type === "bullets" && !Array.isArray(b.items)) continue;
    if (b.type === "table" && !Array.isArray(b.table?.columns)) continue;
    if (b.type === "heading") {
      const isH1 = b.level === 1;
      children.push(
        new Paragraph({
          heading: headingFor(b.level),
          pageBreakBefore: isH1 && seenH1,
          spacing: { before: 240, after: 120 },
          children: [new TextRun({ text: b.text, color: isH1 ? onPage : "1F2937" })],
        }),
      );
      if (isH1) seenH1 = true;
    } else if (b.type === "paragraph") {
      children.push(
        new Paragraph({ children: [new TextRun(b.text)], spacing: { after: 160, line: 300 } }),
      );
    } else if (b.type === "bullets") {
      for (const item of b.items) {
        children.push(new Paragraph({ text: item, bullet: { level: 0 }, spacing: { after: 60 } }));
      }
    } else if (b.type === "table") {
      const cols = Math.max(1, b.table.columns.length);
      const colW = Math.floor(USABLE / cols);
      const headerRow = new TableRow({
        tableHeader: true,
        children: b.table.columns.map(
          (c) =>
            new TableCell({
              width: { size: colW, type: WidthType.DXA },
              margins: cellMargins,
              shading: { type: ShadingType.CLEAR, fill: wash, color: "auto" },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: String(c), bold: true, color: onPage })],
                }),
              ],
            }),
        ),
      });
      const bodyRows = (b.table.rows ?? []).map(
        (row) =>
          new TableRow({
            children: Array.from({ length: cols }, (_, ci) => {
              const cell = row[ci];
              return new TableCell({
                width: { size: colW, type: WidthType.DXA },
                margins: cellMargins,
                children: [new Paragraph(cell === null || cell === undefined ? "" : String(cell))],
              });
            }),
          }),
      );
      children.push(
        new Table({
          width: { size: USABLE, type: WidthType.DXA },
          columnWidths: Array.from({ length: cols }, () => colW),
          layout: TableLayoutType.FIXED,
          borders: {
            top: cellBorder,
            bottom: cellBorder,
            left: cellBorder,
            right: cellBorder,
            insideHorizontal: cellBorder,
            insideVertical: cellBorder,
          },
          rows: [headerRow, ...bodyRows],
        }),
      );
      children.push(new Paragraph({ text: "", spacing: { after: 140 } }));
    }
  }

  const doc = new Document({ sections: [{ children: children as never }] });
  const blob = await Packer.toBlob(doc);
  return { blob, filename: withExt(filename, "docx"), thumb: docxThumbUri(plan) };
}

// ── Excel materialization — turn data-bound sheets into literal ones ───────────
// A data-bound sheet declares a `sourceSql`; here we run it over the user's
// hydrated tables (ALL rows in `full` scope, capped in `sample`), then append
// any computed columns and totals row as live Excel formulas resolved against
// the real, now-known row ranges. Literal sheets pass straight through.

const SCOPE_ROW_CAP: Record<DocScope, number> = { sample: 100, full: 100_000 };

/** 0 → "A", 25 → "Z", 26 → "AA". */
function colLetter(index0: number): string {
  let n = index0;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** Resolve {col:Header} / {row} / {first} / {last} tokens in a formula template. */
/** A column name as the planner and the data may spell it differently: "Total Revenue", "total_revenue", "TotalRevenue". */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Where a named column is among the headers: the exact name, else the one
 * header spelled the same but for case, spaces and punctuation. -1 when there
 * is none, or more than one could be meant.
 *
 * FOUND 2026-12-18 on 8080, in the document preview: a sheet's columns came
 * back as "TotalRevenue" while its totals named "Total Revenue". Matched
 * exactly, every total was skipped without a word, and the sheet ended in a
 * "Total" label with nothing beside it.
 */
export function headerIndex(headers: string[], name: string): number {
  const exact = headers.indexOf(name.trim());
  if (exact >= 0) return exact;
  const key = nameKey(name);
  const hits = headers.flatMap((h, i) => (nameKey(h) === key ? [i] : []));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return -1;
  // A plan may name a column by its letter, as Excel does ("B"): the
  // workbook's totals came back that way on 8080 (2026-12-18). A header that
  // IS called "B" was matched above.
  const letters = name.trim();
  if (/^[A-Z]{1,3}$/.test(letters)) {
    const i = [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return i < headers.length ? i : -1;
  }
  return -1;
}

function resolveFormula(
  tmpl: string,
  headers: string[],
  ctx: { row?: number; first?: number; last?: number },
): string {
  return tmpl
    .replace(/\{col:([^}]+)\}/g, (_m, h: string) => {
      const i = headerIndex(headers, h);
      return i >= 0 ? colLetter(i) : "A";
    })
    .replace(/\{row\}/g, ctx.row != null ? String(ctx.row) : "")
    .replace(/\{first\}/g, ctx.first != null ? String(ctx.first) : "")
    .replace(/\{last\}/g, ctx.last != null ? String(ctx.last) : "")
    .replace(WHOLE_COLUMN, (m, a: string, b: string) =>
      ctx.first != null && ctx.last != null ? `${a}${ctx.first}:${b}${ctx.last}` : m,
    );
}

/**
 * A whole-column range ("B:B", "$B:$C"). FOUND 2026-12-18 on 8080: a
 * computed "Total Revenue" column was =SUM(B:B), which counts the sheet's own
 * totals row, so once totals landed it showed twice the real sum. Bounded to
 * the data rows, as the plan's {first}/{last} ranges are.
 */
const WHOLE_COLUMN = /(?<![A-Za-z0-9_$])(\$?[A-Z]{1,3}):(\$?[A-Z]{1,3})(?![A-Za-z0-9_(])/g;

const NUMBER_FORMATS: Record<NonNullable<XlsxComputedColumn["format"]>, string> = {
  number: "#,##0.00",
  currency: "$#,##0.00",
  percent: "0.00%",
};

/** Coerce an arbitrary query value into a literal spreadsheet cell. */
function toLiteral(v: unknown): XlsxCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

/** The headers a formula template names with {col:...}. */
function columnsNamedIn(formula: string): string[] {
  return [...formula.matchAll(/\{col:([^}]+)\}/g)].map((m) => m[1].trim());
}

function quoted(names: string[]): string {
  return [...new Set(names)].map((n) => `"${n}"`).join(", ");
}

/**
 * The computed columns whose formulas name only columns the sheet has, its
 * data's or another kept computed column's. Dropping one can strand another
 * that named it, so this repeats until nothing more goes.
 */
export function withKnownColumns(
  sheet: string,
  columns: string[],
  computed: XlsxComputedColumn[],
  repairs?: string[],
): XlsxComputedColumn[] {
  let kept = computed;
  for (;;) {
    const known = [...columns, ...kept.map((c) => c.header)];
    const next = kept.filter((c) => {
      const missing = columnsNamedIn(c.formula).filter((h) => headerIndex(known, h) < 0);
      if (missing.length === 0) return true;
      repairs?.push(
        `${sheet}: left out the column "${c.header}", whose formula used ${quoted(missing)}, which the data does not have`,
      );
      return false;
    });
    if (next.length === kept.length) return kept;
    kept = next;
  }
}

function noteSheet(name: string, message: string): XlsxLiteralSheet {
  return { name, headers: ["Note"], rows: [[message]] };
}

async function materializeDataSheet(
  name: string,
  sourceSql: string,
  computed: XlsxComputedColumn[],
  totals: XlsxTotalsRow | undefined,
  cap: number,
  opts: {
    model?: string;
    repairs?: string[];
    notes?: string[];
    scope?: DocDataScope;
    listed?: DatasetMeta[];
  } = {},
): Promise<XlsxLiteralSheet> {
  // A dataset the agent's pick leaves out is not read, and not swapped for
  // another table either (2026-12-17): the sheet says which, and why, and so
  // does the card.
  const outside = outsidePick(sourceSql, opts.listed ?? [], opts.scope?.tables ?? null);
  if (outside.length > 0) {
    const why =
      `This sheet's query reads ${outside.join(", ")}, which this agent may not read. ` +
      `Ask an agent whose SQL tables include it, or add it to this agent's tables in Agent Builder.`;
    opts.notes?.push(`${name}: ${why}`);
    return noteSheet(name, why);
  }
  // An agent whose pick is a connection has no uploaded table to run the
  // planner's SQL over: the analyst answers the sheet from the connection.
  const fromConnection = pickIsConnectionsOnly(opts.scope);
  const question = `Rows for a spreadsheet sheet named "${name}". It was meant to be: ${sourceSql}`;

  let result: { columns: string[]; rows: Record<string, unknown>[] };
  if (fromConnection) {
    const answer = await answerFromData(question, { model: opts.model, scope: opts.scope });
    if (!answer) {
      const why =
        `This agent reads its warehouse connection, and this sheet could not be answered from it. ` +
        `Regenerate, naming the table the figures should come from.`;
      opts.notes?.push(`${name}: ${why}`);
      return noteSheet(name, why);
    }
    result = { columns: answer.columns, rows: answer.rows.slice(0, cap) };
  } else {
    try {
      result = await runQueryUnlimited(sourceSql, cap);
    } catch (e) {
      const message = (e as Error).message;
      // A table the planner named that is not in the data (measured on 8080,
      // 2026-12-15: "SalesData", with saas_sales connected). The BI analyst,
      // which reads the real schemas, answers what the sheet was for instead.
      const answer = /does not exist|catalog error/i.test(message)
        ? await answerFromData(question, { model: opts.model, scope: opts.scope })
        : null;
      if (!answer) {
        return noteSheet(
          name,
          `Could not run query: ${message}. The plan referenced a table that isn't in ` +
            `your data — regenerate, and if the figures should come from the internet, say so in the ` +
            `prompt (e.g. "using prices from the web").`,
        );
      }
      opts.repairs?.push(
        `${name}: its query named a table that is not in your data, so the sheet was answered from your datasets instead`,
      );
      result = { columns: answer.columns, rows: answer.rows.slice(0, cap) };
    }
  }

  // A formula naming a column the data does not have used to resolve to
  // column A. FOUND 2026-12-17 on 8080: a sheet the analyst answered had
  // "region" and "total_revenue", the plan's "Total Revenue" formula named
  // the planned SQL's column, and every cell computed from the region names,
  // blank in the preview. Such a column, and such a total, is left out, and
  // the card says so.
  const kept = withKnownColumns(name, result.columns, computed, opts.repairs);
  const headers = [...result.columns, ...kept.map((c) => c.header)];

  const first = 2; // row 1 is the header
  const last = 1 + result.rows.length;

  const dataRows: XlsxCell[][] = result.rows.map((r, i) => {
    const excelRow = first + i;
    const base: XlsxCell[] = result.columns.map((c) => toLiteral(r[c]));
    const calc: XlsxCell[] = kept.map((c) => ({
      formula: resolveFormula(c.formula, headers, { row: excelRow, first, last }),
      ...(c.format ? { format: NUMBER_FORMATS[c.format] } : {}),
    }));
    return [...base, ...calc];
  });

  const rows = [...dataRows];
  if (totals && result.rows.length > 0 && (totals.label || totals.cells?.length)) {
    const totalRow: XlsxCell[] = headers.map(() => null);
    if (totals.label) totalRow[0] = totals.label;
    let placed = 0;
    for (const cell of totals.cells ?? []) {
      const idx = headerIndex(headers, cell.column);
      if (idx < 0) {
        opts.repairs?.push(
          `${name}: left out the total under "${cell.column}", a column the sheet does not have`,
        );
        continue;
      }
      if (idx === 0 && totals.label) {
        // The row's first cell says what the row is; a total there would
        // overwrite it.
        opts.repairs?.push(
          `${name}: left out the total under "${cell.column}", whose cell holds the row's label`,
        );
        continue;
      }
      const missing = columnsNamedIn(cell.formula).filter((h) => headerIndex(headers, h) < 0);
      if (missing.length > 0) {
        opts.repairs?.push(
          `${name}: left out the total under "${cell.column}", whose formula used ${quoted(missing)}, which the data does not have`,
        );
        continue;
      }
      totalRow[idx] = { formula: resolveFormula(cell.formula, headers, { first, last }) };
      placed++;
    }
    // A totals row is its totals: with none placed, a lone label reads as a
    // sum that came to nothing.
    if (placed > 0 || !totals.cells?.length) rows.push(totalRow);
  }

  return { name, headers, rows };
}

/**
 * Resolve a plan's data-bound sheets against the user's real data. Hydrates the
 * in-browser SQL engine once (only when needed). Never throws for a single bad
 * sheet — that sheet becomes a small note so the rest of the workbook still
 * generates.
 */
export async function materializeXlsxPlan(
  plan: XlsxPlan,
  scope: DocScope,
  opts: { model?: string; data?: DocDataScope } = {},
): Promise<MaterializedXlsxPlan> {
  const cap = SCOPE_ROW_CAP[scope] ?? SCOPE_ROW_CAP.sample;
  const hasData = (plan.sheets ?? []).some(isXlsxDataSheet);
  let listed: DatasetMeta[] = [];
  if (hasData) {
    try {
      // A new list, so each sheet's query reads its datasets afresh (R566).
      listed = await listDatasets();
    } catch {
      /* queries will surface a clear per-sheet note if tables are missing */
    }
  }

  // Sequential rather than Promise.all: each sheet's query runs on the same
  // single DuckDB-Wasm connection, so firing them together would queue inside
  // the worker anyway while making a failure harder to attribute to a sheet.
  const sheets: XlsxLiteralSheet[] = [];
  const repairs: string[] = [];
  const notes: string[] = [];
  for (const s of plan.sheets ?? []) {
    if (isXlsxDataSheet(s)) {
      sheets.push(
        await materializeDataSheet(
          s.name || "Sheet1",
          s.sourceSql,
          s.computedColumns ?? [],
          s.totals,
          cap,
          { model: opts.model, repairs, notes, scope: opts.data, listed },
        ),
      );
    } else {
      sheets.push({ name: s.name || "Sheet1", headers: s.headers ?? [], rows: s.rows ?? [] });
    }
  }

  // Put each column's total under that column. Data sheets already place totals
  // by header name, so this is a no-op for them; literal sheets are authored
  // positionally and the totals row lands in column B whatever it sums.
  const aligned = sheets.map((s) => {
    const { sheet, moves } = alignColumnAggregates(s);
    for (const m of moves) repairs.push(`${sheet.name}: moved ${m}`);
    return sheet;
  });

  // Placeholders a hand-written sheet's formulas point at another sheet with.
  const resolved = resolveSheetPlaceholders(aligned);
  repairs.push(...resolved.repairs);
  return { sheets: resolved.sheets, repairs, ...(notes.length ? { notes } : {}) };
}

// ── Excel (write-excel-file) — real cells + live formulas ─────────────────────
function toXlsxCell(v: XlsxCell): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "object" && "formula" in v) {
    return {
      type: "Formula",
      value: v.formula,
      ...(v.format ? { format: v.format } : {}),
    } as unknown as Cell;
  }
  if (typeof v === "number") return Number.isFinite(v) ? { type: Number, value: v } : null;
  if (typeof v === "boolean") return { type: Boolean, value: v };
  return { type: String, value: String(v) };
}

export async function buildXlsx(plan: MaterializedXlsxPlan, filename: string): Promise<BuiltDoc> {
  const writeXlsxFile = (await import("write-excel-file/browser")).default;
  const sheets = (plan.sheets ?? []).filter((s) => s && (s.headers?.length || s.rows?.length));
  if (sheets.length === 0) throw new Error("The plan produced no sheets");

  // Header rows in the theme's accent, as the server renderer draws them:
  // text readable on white, over a light wash of it. Grids stay white.
  const theme = themeOf(plan);
  const headerText = `#${readableOn(theme.accent, "FFFFFF")}`;
  const headerFill = `#${mix(theme.accent, "FFFFFF", 0.88)}`;
  const built = sheets.map((s) => {
    const header: Cell[] = (s.headers ?? []).map((h) => ({
      type: String,
      value: String(h),
      fontWeight: "bold" as const,
      textColor: headerText,
      backgroundColor: headerFill,
    }));
    const body: Cell[][] = (s.rows ?? []).map((row) => row.map(toXlsxCell));
    const data: SheetData = header.length ? [header, ...body] : body;
    return {
      data,
      sheet: (s.name || "Sheet1").replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1",
    };
  });

  const blob =
    built.length === 1
      ? await writeXlsxFile(built[0].data, { sheet: built[0].sheet }).toBlob()
      : await writeXlsxFile(built).toBlob();
  // The thumbnail shows what each formula computes: drawn from the plan
  // alone, every computed column was blank on the chat's card.
  return {
    blob,
    filename: withExt(filename, "xlsx"),
    thumb: xlsxThumbUri(withComputedValues(plan).plan),
  };
}
