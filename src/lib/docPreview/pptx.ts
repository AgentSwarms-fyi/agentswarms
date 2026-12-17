// A PowerPoint file read into slides a page can draw: boxes in points, each a
// shape with its text, a picture, a table or a chart, over the slide's
// background, with the master's and layout's decoration beneath.
//
// It reads what decks made here contain (pptxgenjs in the browser, the
// document service on the server): text boxes, rectangles, rounded
// rectangles, ellipses, lines, pictures (an SVG chart with its PNG beside it),
// tables, native charts and groups, in the theme's colours and fonts. Anything
// else in a file is drawn as its box, or left out, never guessed at.
import { unzipSync } from "fflate";

import { chartToSvg } from "@/lib/docGen/chartSvg";
import type { DocChart } from "@/lib/docGen/types";
import { child, childrenNamed, descendants, parseXml, path, textContent, type XNode } from "./xml";

/** Points per EMU (914,400 EMU to the inch, 72 points). */
const PT = 1 / 12700;

export type Fill =
  | { kind: "solid"; color: string }
  | { kind: "image"; src: string }
  | { kind: "gradient"; css: string }
  | null;

export type Run = {
  text: string;
  /** Points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  font?: string;
  /** A line break, not text. */
  br?: boolean;
};

export type Para = {
  runs: Run[];
  align?: "left" | "center" | "right" | "justify";
  bullet?: string;
  /** Points, from the box's inner left edge. */
  marginLeft?: number;
  indent?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** A multiple of single spacing. */
  lineSpacing?: number;
};

export type TextBody = {
  paras: Para[];
  anchor: "top" | "middle" | "bottom";
  /** Left, top, right, bottom, in points. */
  insets: [number, number, number, number];
  /** Shrink-on-overflow scale PowerPoint saved (1 = none). */
  fontScale: number;
  wrap: boolean;
};

export type Box = {
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
};

export type Line = { color: string; width: number; dash?: boolean } | null;

export type Cell = {
  text: TextBody | null;
  fill: Fill;
  colSpan: number;
  rowSpan: number;
  /** Covered by a neighbour's span: not drawn. */
  merged: boolean;
  borders: { l: Line; r: Line; t: Line; b: Line };
};

export type SlideElement =
  | {
      kind: "shape";
      box: Box;
      geom: "rect" | "roundRect" | "ellipse" | "line";
      /** Corner radius in points, for a rounded rectangle. */
      radius?: number;
      fill: Fill;
      line: Line;
      text: TextBody | null;
    }
  | { kind: "picture"; box: Box; src: string }
  | { kind: "table"; box: Box; cols: number[]; rows: { h: number; cells: Cell[] }[] }
  | { kind: "chart"; box: Box; svg: string };

export type SlideModel = { background: Fill; elements: SlideElement[] };

export type DeckModel = {
  /** The slide size, in points. */
  width: number;
  height: number;
  slides: SlideModel[];
};

// ── Package plumbing ───────────────────────────────────────────────────────

type Pkg = { files: Record<string, Uint8Array>; xml: Map<string, XNode | null> };

const utf8 = new TextDecoder("utf-8");

function readXml(pkg: Pkg, name: string): XNode | null {
  if (pkg.xml.has(name)) return pkg.xml.get(name) ?? null;
  const bytes = pkg.files[name];
  let node: XNode | null = null;
  if (bytes) {
    try {
      node = parseXml(utf8.decode(bytes));
    } catch {
      node = null;
    }
  }
  pkg.xml.set(name, node);
  return node;
}

function dirOf(part: string): string {
  const i = part.lastIndexOf("/");
  return i === -1 ? "" : part.slice(0, i + 1);
}

/** A relationship target, resolved against the part that names it. */
export function resolvePart(fromPart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (dirOf(fromPart) + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}

/** A part's relationships, by id. */
function relsOf(
  pkg: Pkg,
  part: string,
): Map<string, { type: string; target: string; external: boolean }> {
  const relsPart = `${dirOf(part)}_rels/${part.slice(dirOf(part).length)}.rels`;
  const root = readXml(pkg, relsPart);
  const out = new Map<string, { type: string; target: string; external: boolean }>();
  for (const r of childrenNamed(root ?? undefined, "Relationship")) {
    const external = r.attrs.TargetMode === "External";
    out.set(r.attrs.Id, {
      type: r.attrs.Type ?? "",
      target: external ? (r.attrs.Target ?? "") : resolvePart(part, r.attrs.Target ?? ""),
      external,
    });
  }
  return out;
}

function relOfType(
  rels: Map<string, { type: string; target: string }>,
  suffix: string,
): string | undefined {
  for (const r of rels.values()) if (r.type.endsWith(suffix)) return r.target;
  return undefined;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  webp: "image/webp",
};

export type MediaUrl = (part: string, bytes: Uint8Array, mime: string) => string;

// ── Colours ────────────────────────────────────────────────────────────────

type Theme = {
  colors: Record<string, string>;
  majorFont?: string;
  minorFont?: string;
};

function hex2rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6).padStart(6, "0"), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgb2hex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

/** A colour element (srgbClr, schemeClr, sysClr, prstClr) with its modifiers, as CSS. */
function colorOf(node: XNode | undefined, theme: Theme): string | undefined {
  if (!node) return undefined;
  const c =
    child(node, "srgbClr") ??
    child(node, "schemeClr") ??
    child(node, "sysClr") ??
    child(node, "prstClr");
  if (!c) return undefined;
  let hex: string | undefined;
  if (c.name === "srgbClr") hex = `#${c.attrs.val}`;
  else if (c.name === "sysClr")
    hex = `#${c.attrs.lastClr ?? (c.attrs.val === "window" ? "FFFFFF" : "000000")}`;
  else if (c.name === "prstClr") hex = c.attrs.val === "white" ? "#FFFFFF" : "#000000";
  else hex = theme.colors[c.attrs.val];
  if (!hex) return undefined;
  let [r, g, b] = hex2rgb(hex);
  let alpha = 1;
  for (const m of c.children) {
    const v = Number(m.attrs.val) / 100000;
    if (!Number.isFinite(v)) continue;
    if (m.name === "alpha") alpha = v;
    else if (m.name === "lumMod" || m.name === "lumOff") {
      const [h, s, l] = rgb2hsl(r, g, b);
      const l2 = m.name === "lumMod" ? l * v : l + v;
      [r, g, b] = hsl2rgb(h, s, Math.max(0, Math.min(1, l2)));
    } else if (m.name === "tint") {
      [r, g, b] = [r + (255 - r) * (1 - v), g + (255 - g) * (1 - v), b + (255 - b) * (1 - v)];
    } else if (m.name === "shade") {
      [r, g, b] = [r * v, g * v, b * v];
    }
  }
  const out = rgb2hex(r, g, b);
  return alpha < 1
    ? `${out}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, "0")}`
    : out;
}

function readTheme(pkg: Pkg, part: string | undefined, clrMap: Record<string, string>): Theme {
  const root = part ? readXml(pkg, part) : null;
  const scheme = path(root ?? undefined, "themeElements", "clrScheme");
  const base: Record<string, string> = {};
  for (const c of scheme?.children ?? []) {
    const v = child(c, "srgbClr")?.attrs.val ?? child(c, "sysClr")?.attrs.lastClr;
    if (v) base[c.name] = `#${v}`;
  }
  // The master's map says which scheme colour bg1, tx1, bg2 and tx2 are.
  const colors: Record<string, string> = { ...base };
  const map = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2", ...clrMap };
  for (const [alias, to] of Object.entries(map)) if (base[to]) colors[alias] = base[to];
  const fonts = path(root ?? undefined, "themeElements", "fontScheme");
  return {
    colors,
    majorFont: path(fonts, "majorFont", "latin")?.attrs.typeface,
    minorFont: path(fonts, "minorFont", "latin")?.attrs.typeface,
  };
}

// ── Reading one slide part ─────────────────────────────────────────────────

type Ctx = {
  pkg: Pkg;
  theme: Theme;
  part: string;
  rels: Map<string, { type: string; target: string; external: boolean }>;
  media: MediaUrl;
  /** Placeholder positions from the layout and master, by type and by index. */
  places: Map<string, Box>;
};

function boxOf(xfrm: XNode | undefined): Box | null {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  if (!off || !ext) return null;
  const box: Box = {
    x: Number(off.attrs.x) * PT,
    y: Number(off.attrs.y) * PT,
    w: Number(ext.attrs.cx) * PT,
    h: Number(ext.attrs.cy) * PT,
  };
  const rot = Number(xfrm?.attrs.rot ?? 0) / 60000;
  if (rot) box.rot = rot;
  if (xfrm?.attrs.flipH === "1") box.flipH = true;
  if (xfrm?.attrs.flipV === "1") box.flipV = true;
  return box;
}

function placeKey(ph: XNode | undefined): string[] {
  if (!ph) return [];
  const keys: string[] = [];
  if (ph.attrs.idx) keys.push(`idx:${ph.attrs.idx}`);
  keys.push(`type:${ph.attrs.type ?? "body"}`);
  return keys;
}

function fillOf(node: XNode | undefined, ctx: Ctx): Fill | undefined {
  if (!node) return undefined;
  if (child(node, "noFill")) return null;
  const solid = child(node, "solidFill");
  if (solid) {
    const color = colorOf(solid, ctx.theme);
    return color ? { kind: "solid", color } : undefined;
  }
  const grad = child(node, "gradFill");
  if (grad) {
    const stops = childrenNamed(child(grad, "gsLst"), "gs")
      .map((gs) => ({ pos: Number(gs.attrs.pos) / 1000, color: colorOf(gs, ctx.theme) }))
      .filter((s) => s.color);
    if (stops.length >= 2) {
      const angle = Number(child(grad, "lin")?.attrs.ang ?? 0) / 60000 + 90;
      return {
        kind: "gradient",
        css: `linear-gradient(${angle}deg, ${stops.map((s) => `${s.color} ${s.pos}%`).join(", ")})`,
      };
    }
  }
  const blip = path(node, "blipFill", "blip");
  if (blip) {
    const src = mediaSrc(blip, ctx);
    if (src) return { kind: "image", src };
  }
  return undefined;
}

function lineOf(ln: XNode | undefined, ctx: Ctx): Line {
  if (!ln || child(ln, "noFill")) return null;
  const color = colorOf(child(ln, "solidFill"), ctx.theme);
  if (!color) return null;
  const width = Math.max(0.5, Number(ln.attrs.w ?? 12700) * PT);
  const dash = child(ln, "prstDash")?.attrs.val;
  return { color, width, dash: !!dash && dash !== "solid" };
}

function mediaSrc(blip: XNode, ctx: Ctx): string | undefined {
  // An SVG picture keeps a PNG beside it; the SVG is drawn when it is there.
  const svg = descendants(blip, "svgBlip")[0];
  const ids = [svg?.attrs["r:embed"], blip.attrs["r:embed"]].filter(Boolean) as string[];
  for (const id of ids) {
    const rel = ctx.rels.get(id);
    if (!rel || rel.external) continue;
    const bytes = ctx.pkg.files[rel.target];
    const ext = rel.target.split(".").pop()?.toLowerCase() ?? "";
    const mime = MIME[ext];
    if (bytes && mime) return ctx.media(rel.target, bytes, mime);
  }
  return undefined;
}

function fontOf(typeface: string | undefined, theme: Theme): string | undefined {
  if (!typeface) return undefined;
  if (typeface.startsWith("+mj")) return theme.majorFont;
  if (typeface.startsWith("+mn")) return theme.minorFont;
  return typeface;
}

function runProps(rPr: XNode | undefined, ctx: Ctx, base: Omit<Run, "text">): Omit<Run, "text"> {
  if (!rPr) return base;
  const out = { ...base };
  if (rPr.attrs.sz) out.size = Number(rPr.attrs.sz) / 100;
  if (rPr.attrs.b) out.bold = rPr.attrs.b === "1" || rPr.attrs.b === "true";
  if (rPr.attrs.i) out.italic = rPr.attrs.i === "1" || rPr.attrs.i === "true";
  if (rPr.attrs.u) out.underline = rPr.attrs.u !== "none";
  const color = colorOf(child(rPr, "solidFill"), ctx.theme);
  if (color) out.color = color;
  const font = fontOf(child(rPr, "latin")?.attrs.typeface, ctx.theme);
  if (font) out.font = font;
  return out;
}

function textBodyOf(
  tx: XNode | undefined,
  ctx: Ctx,
  defaults: Omit<Run, "text"> = {},
): TextBody | null {
  if (!tx) return null;
  const bodyPr = child(tx, "bodyPr");
  const lvl1 = path(tx, "lstStyle", "lvl1pPr");
  const listDefault = runProps(child(lvl1, "defRPr"), ctx, defaults);
  const paras: Para[] = [];
  for (const p of childrenNamed(tx, "p")) {
    const pPr = child(p, "pPr");
    const paraDefault = runProps(child(pPr, "defRPr"), ctx, listDefault);
    const runs: Run[] = [];
    for (const r of p.children) {
      if (r.name === "r" || r.name === "fld") {
        runs.push({
          ...runProps(child(r, "rPr"), ctx, paraDefault),
          text: textContent(child(r, "t")),
        });
      } else if (r.name === "br") {
        runs.push({ ...paraDefault, text: "", br: true });
      }
    }
    const endProps = runProps(child(p, "endParaRPr"), ctx, paraDefault);
    if (runs.length === 0) runs.push({ ...endProps, text: "" });
    const algn = pPr?.attrs.algn;
    const para: Para = {
      runs,
      align:
        algn === "ctr"
          ? "center"
          : algn === "r"
            ? "right"
            : algn === "just"
              ? "justify"
              : algn === "l"
                ? "left"
                : undefined,
    };
    const bu = child(pPr, "buChar")?.attrs.char;
    if (bu && !child(pPr, "buNone")) para.bullet = bu;
    else if (child(pPr, "buAutoNum")) para.bullet = "•";
    if (pPr?.attrs.marL) para.marginLeft = Number(pPr.attrs.marL) * PT;
    if (pPr?.attrs.indent) para.indent = Number(pPr.attrs.indent) * PT;
    const pts = (n: XNode | undefined) =>
      child(n, "spcPts") ? Number(child(n, "spcPts")?.attrs.val) / 100 : undefined;
    para.spaceBefore = pts(child(pPr, "spcBef"));
    para.spaceAfter = pts(child(pPr, "spcAft"));
    const pct = child(child(pPr, "lnSpc"), "spcPct")?.attrs.val;
    if (pct) para.lineSpacing = Number(pct) / 100000;
    paras.push(para);
  }
  const anchor = bodyPr?.attrs.anchor;
  const ins = (k: string, d: number) => (bodyPr?.attrs[k] ? Number(bodyPr.attrs[k]) * PT : d);
  const scale = Number(child(bodyPr, "normAutofit")?.attrs.fontScale ?? 100000) / 100000;
  return {
    paras,
    anchor: anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top",
    insets: [ins("lIns", 7.2), ins("tIns", 3.6), ins("rIns", 7.2), ins("bIns", 3.6)],
    fontScale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    wrap: bodyPr?.attrs.wrap !== "none",
  };
}

const ROUND_DEFAULT = 16667;

/** Text that names no colour, size or font: the theme's text colour and body font, at 18 pt. */
function textDefaults(ctx: Ctx): Omit<Run, "text"> {
  return { color: ctx.theme.colors.tx1, size: 18, font: ctx.theme.minorFont };
}

function shapeOf(sp: XNode, ctx: Ctx, isTemplate: boolean): SlideElement | null {
  const ph = path(sp, "nvSpPr", "nvPr", "ph");
  // A layout's or master's placeholder is a prompt for a slide, not drawing.
  if (isTemplate && ph) return null;
  const spPr = child(sp, "spPr");
  let box = boxOf(child(spPr, "xfrm"));
  if (!box && ph) for (const k of placeKey(ph)) box ??= ctx.places.get(k) ?? null;
  if (!box) return null;
  const prst = child(spPr, "prstGeom")?.attrs.prst ?? "rect";
  const geom =
    prst === "roundRect"
      ? "roundRect"
      : prst === "ellipse"
        ? "ellipse"
        : prst === "line" || sp.name === "cxnSp"
          ? "line"
          : "rect";
  let radius: number | undefined;
  if (geom === "roundRect") {
    const gd = descendants(child(spPr, "prstGeom"), "gd")[0];
    const adj = Number(gd?.attrs.fmla?.replace("val ", "") ?? ROUND_DEFAULT);
    radius = (Math.min(box.w, box.h) * (Number.isFinite(adj) ? adj : ROUND_DEFAULT)) / 100000;
  }
  const styleLine = colorOf(path(sp, "style", "lnRef"), ctx.theme);
  const line =
    lineOf(child(spPr, "ln"), ctx) ??
    (geom === "line" && styleLine ? { color: styleLine, width: 1 } : null);
  const fill = fillOf(spPr, ctx) ?? null;
  return {
    kind: "shape",
    box,
    geom,
    radius,
    fill,
    line,
    text: textBodyOf(child(sp, "txBody"), ctx, textDefaults(ctx)),
  };
}

function pictureOf(pic: XNode, ctx: Ctx): SlideElement | null {
  const box = boxOf(path(pic, "spPr", "xfrm"));
  const blip = path(pic, "blipFill", "blip");
  if (!box || !blip) return null;
  const src = mediaSrc(blip, ctx);
  return src ? { kind: "picture", box, src } : null;
}

function tableOf(frame: XNode, box: Box, ctx: Ctx): SlideElement | null {
  const tbl = descendants(frame, "tbl")[0];
  if (!tbl) return null;
  const cols = childrenNamed(child(tbl, "tblGrid"), "gridCol").map((g) => Number(g.attrs.w) * PT);
  const rows = childrenNamed(tbl, "tr").map((tr) => ({
    h: Number(tr.attrs.h) * PT,
    cells: childrenNamed(tr, "tc").map((tc): Cell => {
      const tcPr = child(tc, "tcPr");
      const edge = (n: string) => lineOf(child(tcPr, n), ctx);
      const text = textBodyOf(child(tc, "txBody"), ctx, textDefaults(ctx));
      if (text && tcPr) {
        const m = (k: string, d: number) => (tcPr.attrs[k] ? Number(tcPr.attrs[k]) * PT : d);
        text.insets = [m("marL", 7.2), m("marT", 3.6), m("marR", 7.2), m("marB", 3.6)];
        text.anchor =
          tcPr.attrs.anchor === "ctr" ? "middle" : tcPr.attrs.anchor === "b" ? "bottom" : "top";
      }
      return {
        text,
        fill: fillOf(tcPr, ctx) ?? null,
        colSpan: Number(tc.attrs.gridSpan ?? 1),
        rowSpan: Number(tc.attrs.rowSpan ?? 1),
        merged: tc.attrs.hMerge === "1" || tc.attrs.vMerge === "1",
        borders: { l: edge("lnL"), r: edge("lnR"), t: edge("lnT"), b: edge("lnB") },
      };
    }),
  }));
  return { kind: "table", box, cols, rows };
}

/** A native chart's first plot, as the documents' own chart drawer draws it. */
export function chartFromXml(root: XNode): DocChart | null {
  const plot = path(root, "chart", "plotArea");
  const kinds = [
    "barChart",
    "bar3DChart",
    "lineChart",
    "areaChart",
    "pieChart",
    "doughnutChart",
    "pie3DChart",
  ];
  const node = plot?.children.find((c) => kinds.includes(c.name));
  if (!node) return null;
  const sers = childrenNamed(node, "ser");
  if (sers.length === 0) return null;
  const pts = (ref: XNode | undefined) => {
    // Categories come as a string or number cache, or (pptxgenjs) as a
    // multi-level one whose first level holds the labels.
    const cache =
      descendants(ref, "strCache")[0] ??
      descendants(ref, "numCache")[0] ??
      childrenNamed(descendants(ref, "multiLvlStrCache")[0], "lvl")[0];
    const out: string[] = [];
    for (const pt of childrenNamed(cache, "pt"))
      out[Number(pt.attrs.idx)] = textContent(child(pt, "v"));
    return out;
  };
  const categories = pts(child(sers[0], "cat")).map((c) => c ?? "");
  const series = sers.map((s, i) => ({
    name: textContent(descendants(child(s, "tx"), "v")[0]) || `Series ${i + 1}`,
    values: pts(child(s, "val")).map((v) => Number(v ?? 0)),
  }));
  const type: DocChart["type"] =
    node.name === "lineChart"
      ? "line"
      : node.name === "areaChart"
        ? "area"
        : node.name === "doughnutChart"
          ? "doughnut"
          : node.name.startsWith("pie")
            ? "pie"
            : child(node, "barDir")?.attrs.val === "bar"
              ? "bar"
              : "column";
  return { type, categories, series } as DocChart;
}

function chartOf(frame: XNode, box: Box, ctx: Ctx): SlideElement | null {
  const ref = descendants(frame, "chart")[0];
  const rel = ref ? ctx.rels.get(ref.attrs["r:id"] ?? ref.attrs.id) : undefined;
  const root = rel ? readXml(ctx.pkg, rel.target) : null;
  const chart = root ? chartFromXml(root) : null;
  if (!chart) return null;
  const accents = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"]
    .map((k) => ctx.theme.colors[k])
    .filter(Boolean) as string[];
  const svg = chartToSvg(
    chart,
    {
      palette: accents.length
        ? accents
        : ["#0b8a9c", "#3b82f6", "#f59e0b", "#10b981", "#8b5cf6", "#ef4444"],
      ink: "#1f2937",
      sub: "#6b7280",
      grid: "#e5e7eb",
    },
    Math.max(320, Math.round(box.w * 2)),
    Math.max(200, Math.round(box.h * 2)),
  );
  return svg ? { kind: "chart", box, svg } : null;
}

/** A shape tree's drawing, groups flattened into the slide's coordinates. */
function elementsOf(tree: XNode | undefined, ctx: Ctx, isTemplate: boolean): SlideElement[] {
  const out: SlideElement[] = [];
  for (const n of tree?.children ?? []) {
    if (n.name === "sp" || n.name === "cxnSp") {
      const el = shapeOf(n, ctx, isTemplate);
      if (el) out.push(el);
    } else if (n.name === "pic") {
      const el = pictureOf(n, ctx);
      if (el) out.push(el);
    } else if (n.name === "graphicFrame") {
      const box = boxOf(child(n, "xfrm"));
      if (!box) continue;
      const uri = path(n, "graphic", "graphicData")?.attrs.uri ?? "";
      const el = uri.endsWith("/table")
        ? tableOf(n, box, ctx)
        : uri.endsWith("/chart")
          ? chartOf(n, box, ctx)
          : null;
      if (el) out.push(el);
    } else if (n.name === "grpSp") {
      const xfrm = path(n, "grpSpPr", "xfrm");
      const g = boxOf(xfrm);
      const chOff = child(xfrm, "chOff");
      const chExt = child(xfrm, "chExt");
      const inner = elementsOf(n, ctx, isTemplate);
      if (!g || !chOff || !chExt) {
        out.push(...inner);
        continue;
      }
      const cx = Number(chOff.attrs.x) * PT;
      const cy = Number(chOff.attrs.y) * PT;
      const sx = g.w / Math.max(1e-6, Number(chExt.attrs.cx) * PT);
      const sy = g.h / Math.max(1e-6, Number(chExt.attrs.cy) * PT);
      for (const el of inner) {
        el.box = {
          ...el.box,
          x: g.x + (el.box.x - cx) * sx,
          y: g.y + (el.box.y - cy) * sy,
          w: el.box.w * sx,
          h: el.box.h * sy,
        };
        out.push(el);
      }
    }
  }
  return out;
}

function backgroundOf(root: XNode | null, ctx: Ctx): Fill | undefined {
  const bg = path(root ?? undefined, "cSld", "bg");
  if (!bg) return undefined;
  const bgPr = child(bg, "bgPr");
  if (bgPr) return fillOf(bgPr, ctx);
  const ref = child(bg, "bgRef");
  const color = colorOf(ref, ctx.theme);
  return color ? { kind: "solid", color } : undefined;
}

function placesOf(root: XNode | null, into: Map<string, Box>) {
  for (const sp of descendants(path(root ?? undefined, "cSld", "spTree"), "sp")) {
    const ph = path(sp, "nvSpPr", "nvPr", "ph");
    const box = boxOf(path(sp, "spPr", "xfrm"));
    if (!ph || !box) continue;
    for (const k of placeKey(ph)) if (!into.has(k)) into.set(k, box);
  }
}

// ── The deck ───────────────────────────────────────────────────────────────

/**
 * Read a deck. `media` turns a picture's bytes into a URL the page can show
 * (an object URL in the browser); the caller frees them when done.
 */
export function readPptx(data: Uint8Array, media: MediaUrl): DeckModel {
  const pkg: Pkg = { files: unzipSync(data), xml: new Map() };
  const presPart = "ppt/presentation.xml";
  const pres = readXml(pkg, presPart);
  if (!pres) throw new Error("This is not a PowerPoint file.");
  const size = child(pres, "sldSz");
  const width = Number(size?.attrs.cx ?? 12192000) * PT;
  const height = Number(size?.attrs.cy ?? 6858000) * PT;
  const presRels = relsOf(pkg, presPart);
  const slideParts = childrenNamed(child(pres, "sldIdLst"), "sldId")
    .map((s) => presRels.get(s.attrs["r:id"] ?? "")?.target)
    .filter((p): p is string => !!p);

  const slides: SlideModel[] = [];
  for (const part of slideParts) {
    const slide = readXml(pkg, part);
    if (!slide) continue;
    const rels = relsOf(pkg, part);
    const layoutPart = relOfType(rels, "/slideLayout");
    const layout = layoutPart ? readXml(pkg, layoutPart) : null;
    const layoutRels = layoutPart ? relsOf(pkg, layoutPart) : new Map();
    const masterPart = relOfType(layoutRels, "/slideMaster");
    const master = masterPart ? readXml(pkg, masterPart) : null;
    const masterRels = masterPart ? relsOf(pkg, masterPart) : new Map();
    const clrMap = child(master ?? undefined, "clrMap")?.attrs ?? {};
    const theme = readTheme(pkg, relOfType(masterRels, "/theme"), clrMap);

    const places = new Map<string, Box>();
    placesOf(layout, places);
    placesOf(master, places);
    const ctxFor = (p: string, r: Ctx["rels"]): Ctx => ({
      pkg,
      theme,
      part: p,
      rels: r,
      media,
      places,
    });
    const slideCtx = ctxFor(part, rels);
    const layoutCtx = layoutPart ? ctxFor(layoutPart, layoutRels) : slideCtx;
    const masterCtx = masterPart ? ctxFor(masterPart, masterRels) : slideCtx;

    const background =
      backgroundOf(slide, slideCtx) ??
      backgroundOf(layout, layoutCtx) ??
      backgroundOf(master, masterCtx) ??
      ({ kind: "solid", color: theme.colors.bg1 ?? "#FFFFFF" } as Fill);

    const elements: SlideElement[] = [];
    const showMaster = (n: XNode | null) => n?.attrs.showMasterSp !== "0";
    if (showMaster(slide) && showMaster(layout)) {
      elements.push(...elementsOf(path(master ?? undefined, "cSld", "spTree"), masterCtx, true));
    }
    if (showMaster(slide)) {
      elements.push(...elementsOf(path(layout ?? undefined, "cSld", "spTree"), layoutCtx, true));
    }
    elements.push(...elementsOf(path(slide, "cSld", "spTree"), slideCtx, false));
    slides.push({ background, elements });
  }
  return { width, height, slides };
}
