// A generated document's look: AgentSwarms by default, changeable in Agent Chat.
//
// The looks and accents are the app's own (src/hooks/use-theme.ts): Native
// (here "AgentSwarms": deep-ink cover and dividers, light slides), Light and
// Dark, with teal, blue, purple, rose, amber or green, or any colour typed in.
// The model used to pick a deck's accent (indigo by default), so no two decks
// looked like the same company's.
//
// A choice resolves here to every colour a builder draws with, once, and both
// builders take it: the browser's (build.ts) directly, the server renderer
// (docgen-service/renderer.py) as `plan.theme`. Neither keeps colours of its
// own, so Fast and Deep cannot drift apart.
//
// Chart colours are validated sets, not the accents in a row: the six accents
// side by side fail (teal and blue are 8 apart for full colour vision, green
// and rose 4 apart for deuteranopia). Each set is the dataviz reference
// palette's eight hues with the accent in its nearest hue's place, rotated so
// the accent is the first series; every set passes the lightness band, chroma
// floor, colour-blind separation and normal-vision floor checks
// (validate_palette.js, 2026-12-15) on a white slide and on the dark slide.

export type DocLook = "agentswarms" | "light" | "dark";
export type DocAccentId = "teal" | "blue" | "purple" | "rose" | "amber" | "green";

export const DOC_LOOKS: { id: DocLook; label: string; hint: string }[] = [
  { id: "agentswarms", label: "AgentSwarms", hint: "Deep-ink cover and dividers, light slides" },
  { id: "light", label: "Light", hint: "Light throughout" },
  { id: "dark", label: "Dark", hint: "Dark throughout" },
];

/**
 * The app's accents as documents use them: `light` is the app's own colour,
 * for marks on a light page, and `dark` its dark-mode step.
 */
export const DOC_ACCENTS: { id: DocAccentId; label: string; light: string; dark: string }[] = [
  { id: "teal", label: "Teal", light: "007B89", dark: "00BDBE" },
  { id: "blue", label: "Blue", light: "286CAB", dark: "60AAF3" },
  { id: "purple", label: "Purple", light: "7457A3", dark: "B191EA" },
  { id: "rose", label: "Rose", light: "B9454C", dark: "EB8182" },
  { id: "amber", label: "Amber", light: "A45F00", dark: "DEA143" },
  { id: "green", label: "Green", light: "357A3A", dark: "6DBA70" },
];

const CHARTS: Record<DocAccentId, { light: string[]; dark: string[] }> = {
  teal: {
    light: ["03919D", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647", "257DE0", "F47230"],
    dark: ["05A5B3", "D28E05", "E24D8B", "0AAC23", "9887EF", "EB6263", "338CED", "E76624"],
  },
  blue: {
    light: ["0D7DD4", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647"],
    dark: ["3496EF", "E76624", "00A888", "D28E05", "E24D8B", "0AAC23", "9887EF", "EB6263"],
  },
  purple: {
    light: ["8A5FC9", "EC4647", "257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17"],
    dark: ["A278E4", "EB6263", "338CED", "E76624", "00A888", "D28E05", "E24D8B", "0AAC23"],
  },
  rose: {
    light: ["C74A51", "257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2"],
    dark: ["E36368", "338CED", "E76624", "00A888", "D28E05", "E24D8B", "0AAC23", "9887EF"],
  },
  amber: {
    light: ["B87501", "EE7FAC", "008A17", "6A4CE2", "EC4647", "257DE0", "F47230", "00B894"],
    dark: ["C88004", "E24D8B", "0AAC23", "9887EF", "EB6263", "338CED", "E76624", "00A888"],
  },
  green: {
    light: ["299236", "6A4CE2", "EC4647", "257DE0", "F47230", "00B894", "F2A600", "EE7FAC"],
    dark: ["47AB4F", "9887EF", "EB6263", "338CED", "E76624", "00A888", "D28E05", "E24D8B"],
  },
};

/** The reference palette itself, for a colour typed in rather than picked. */
const REFERENCE = {
  light: ["257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647"],
  dark: ["338CED", "E76624", "00A888", "D28E05", "E24D8B", "0AAC23", "9887EF", "EB6263"],
};

/** What a person picks: a look, and an accent by name or as a hex colour. */
export type DocThemeChoice = { look: DocLook; accent: DocAccentId | string };

export const DEFAULT_DOC_THEME: DocThemeChoice = { look: "agentswarms", accent: "teal" };

/** Every colour a builder draws with, as 6-digit hex without "#". */
export type DocTheme = {
  look: DocLook;
  /** The accent marks are drawn in on this look's slides. */
  accent: string;
  /** The accent as text on the slides: readable at 4.5:1. */
  accentInk: string;
  /** A wash of the accent behind an insight bar. */
  accentTint: string;
  /** Cover and section dividers. */
  cover: { bg: string; ink: string; sub: string; accent: string; ring: string };
  /**
   * Content slides: `surface` is a card's face, `card` a quieter fill (table
   * stripes, panels), `shadow` the colour a card's shadow is cast in.
   */
  slide: {
    bg: string;
    surface: string;
    ink: string;
    body: string;
    sub: string;
    border: string;
    card: string;
    grid: string;
    shadow: string;
  };
  /** Chart series, in order. */
  chart: string[];
  font: string;
};

const LIGHT_SLIDE = {
  bg: "FFFFFF",
  surface: "FFFFFF",
  shadow: "9AA6B8",
  ink: "0F172A",
  body: "334155",
  sub: "64748B",
  border: "E7EBF0",
  card: "F8FAFC",
  grid: "EEF2F7",
};
const DARK_SLIDE = {
  bg: "12161B",
  surface: "1A1F26",
  shadow: "000000",
  ink: "F1F5F9",
  body: "CBD5E1",
  sub: "94A3B8",
  border: "2A313B",
  card: "171C22",
  grid: "232A33",
};

/** "#0f766e", "0F766E" → "0F766E"; anything else → null. */
export function hexOf(v: string | undefined | null): string | null {
  const h = (v ?? "").trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(h) ? h.toUpperCase() : null;
}

function rgb(h: string): [number, number, number] {
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function hex(c: [number, number, number]): string {
  return c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** Mix toward another colour: amt 0 keeps `a`, 1 gives `b`. */
export function mix(a: string, b: string, amt: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * amt) as [number, number, number]);
}

function luminance(h: string): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(h);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of two colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** The colour moved toward black or white until it reads at `min` on `bg`. */
export function readableOn(c: string, bg: string, min = 4.5): string {
  const toward = luminance(bg) > 0.4 ? "000000" : "FFFFFF";
  let out = c;
  for (let i = 1; i <= 20 && contrast(out, bg) < min; i++) out = mix(c, toward, i * 0.05);
  return out;
}

/** Hue in degrees (HSL), for finding the reference colour nearest a typed-in one. */
function hue(h: string): number {
  const [r, g, b] = rgb(h).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (raw * 60 + 360) % 360;
}

/**
 * A typed-in accent's chart colours, built as the named accents' were: the
 * accent takes the place of the reference hue nearest it, and the cycle
 * starts there. Without this a blue typed in was followed by the reference
 * blue, two series nearly the same colour.
 */
function customChart(accent: string, reference: string[]): string[] {
  const a = hue(accent);
  const dist = (h: string) => {
    const d = Math.abs(hue(h) - a);
    return Math.min(d, 360 - d);
  };
  let nearest = 0;
  reference.forEach((c, i) => {
    if (dist(c) < dist(reference[nearest]!)) nearest = i;
  });
  const cycle = reference.map((c, i) => (i === nearest ? accent : c));
  return [...cycle.slice(nearest), ...cycle.slice(0, nearest)];
}

/** A choice → the colours. An unknown look or accent reads as the default's. */
export function resolveDocTheme(choice: Partial<DocThemeChoice> | undefined): DocTheme {
  const look: DocLook = DOC_LOOKS.some((l) => l.id === choice?.look)
    ? (choice!.look as DocLook)
    : DEFAULT_DOC_THEME.look;
  const named = DOC_ACCENTS.find((a) => a.id === choice?.accent);
  const custom = named ? null : hexOf(choice?.accent);
  const base =
    named ?? (custom ? null : DOC_ACCENTS.find((a) => a.id === DEFAULT_DOC_THEME.accent)!);
  const dark = look === "dark";
  const slide = dark ? DARK_SLIDE : LIGHT_SLIDE;
  const accent = base ? (dark ? base.dark : base.light) : custom!;
  const chart = base
    ? CHARTS[base.id][dark ? "dark" : "light"]
    : customChart(custom!, REFERENCE[dark ? "dark" : "light"]);
  const coverBg = look === "agentswarms" ? "0F1319" : look === "dark" ? "0A0D11" : "FFFFFF";
  const coverInk = look === "light" ? LIGHT_SLIDE.ink : "FFFFFF";
  const coverAccent = look === "light" ? accent : base ? base.dark : mix(accent, "FFFFFF", 0.25);
  return {
    look,
    accent,
    accentInk: readableOn(accent, slide.bg),
    accentTint: dark ? mix(accent, slide.bg, 0.82) : mix(accent, "FFFFFF", 0.9),
    cover: {
      bg: coverBg,
      ink: coverInk,
      sub: look === "light" ? LIGHT_SLIDE.sub : "AEB8C6",
      accent: readableOn(coverAccent, coverBg, 3),
      ring: coverAccent,
    },
    slide,
    chart,
    font: "Segoe UI",
  };
}

const STORE_KEY = "agentswarms.docTheme";

/** The choice this browser last made, or the default. */
export function loadDocThemeChoice(): DocThemeChoice {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORE_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<DocThemeChoice>) : null;
    if (!v) return DEFAULT_DOC_THEME;
    const look = DOC_LOOKS.some((l) => l.id === v.look)
      ? (v.look as DocLook)
      : DEFAULT_DOC_THEME.look;
    const accent =
      DOC_ACCENTS.some((a) => a.id === v.accent) || hexOf(v.accent)
        ? String(v.accent)
        : DEFAULT_DOC_THEME.accent;
    return { look, accent };
  } catch {
    return DEFAULT_DOC_THEME;
  }
}

export function saveDocThemeChoice(choice: DocThemeChoice): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(choice));
  } catch {
    /* private mode: the choice lasts for this page */
  }
}
