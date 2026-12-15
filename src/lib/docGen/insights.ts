// A deck's words, written from its figures.
//
// The planner writes every slide's title, bullets and key insight before any
// data is read: it has only the question each chart will answer. So a takeaway
// could say revenue rose over a chart that shows it falling, and nothing
// checked. Once the BI analyst has filled the charts and figures, this pass
// rewrites each data slide's words from what the slide actually shows (an
// action title that states the finding, bullets that cite figures, a "so
// what"), and opens the deck with an executive summary of the real findings.
//
// Guarded: every number in the new words must be one of the slide's figures,
// or a share, a change or a total worked out from them. A bullet with a number
// that cannot be traced is dropped; a title or takeaway with one keeps the
// planner's. If the pass cannot run, the planner's words stay and the card
// says so.
import { llmJson, type LlmJsonFn } from "@/lib/biAgent";

import type { PptxPlan, PptxSlide } from "./types";

/** A bullet as a bullet: "1. Total sales…" loses the number the list already shows. */
function unnumbered(b: string): string {
  return b.trim().replace(/^\(?\d{1,2}[.)]\s+/, "");
}

/** What a slide names: its categories, series, scorecard labels, first table column. */
function namesOf(s: PptxSlide): string[] {
  const names = [
    ...(s.chart?.categories ?? []),
    ...(s.chart?.series ?? []).map((x) => x.name),
    ...(s.kpis ?? []).map((k) => k.label),
    ...(s.table?.rows ?? []).map((r) => r[0]),
  ];
  return names.map((n) => String(n ?? "").trim()).filter((n) => n.length >= 3 && !/^\d/.test(n));
}

function mentions(text: string, name: string): boolean {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w])${esc}($|[^\\w])`, "i").test(text);
}

type SlideWords = { id: number; title?: string; bullets?: string[]; takeaway?: string };
type InsightReply = {
  slides?: SlideWords[];
  summary?: { title?: string; bullets?: string[] };
};

export type InsightReport = {
  /** Data slides whose words were rewritten from their figures. */
  rewritten: number;
  /** Bullets dropped because they cited a number the figures do not hold. */
  dropped: number;
  /** Whether an executive summary slide was added. */
  summary: boolean;
  error?: string;
};

/**
 * The figures a slide shows, as the model and the guard see them: the text the
 * model reads, and the numbers in groups (a chart's series, a table's numeric
 * columns, a scorecard), because shares and changes are worked out within one.
 */
function figuresOf(s: PptxSlide): { text: string; groups: number[][] } | null {
  const lines: string[] = [];
  const groups: number[][] = [];
  const cats = s.chart?.categories ?? [];
  const series = s.chart?.series ?? [];
  if (cats.length && series.some((x) => x.values?.length)) {
    lines.push(`${s.chart!.type} chart`);
    for (const ser of series.slice(0, 4)) {
      const pairs = cats.slice(0, 16).map((c, i) => `${c}: ${ser.values?.[i] ?? "?"}`);
      lines.push(`${ser.name}: ${pairs.join(", ")}`);
      groups.push((ser.values ?? []).filter((v) => Number.isFinite(v)));
    }
  }
  if (s.kpis?.length) {
    for (const k of s.kpis) lines.push(`${k.label}: ${k.value}`);
    groups.push(s.kpis.flatMap((k) => numbersIn(k.value)));
  }
  if (s.table?.columns?.length && s.table.rows?.length) {
    lines.push(`table: ${s.table.columns.join(" | ")}`);
    const rows = s.table.rows.slice(0, 12);
    for (const r of rows) lines.push(r.map((v) => String(v ?? "")).join(" | "));
    s.table.columns.forEach((_, ci) => {
      const col = rows.flatMap((r) => {
        const v = r[ci];
        return typeof v === "number" ? [v] : numbersIn(String(v ?? ""));
      });
      if (col.length) groups.push(col);
    });
  }
  const filled = groups.filter((g) => g.length);
  return lines.length && filled.length ? { text: lines.join("\n"), groups: filled } : null;
}

const UNIT = /(-?\d[\d,]*(?:\.\d+)?)\s*(k|m|bn|b|million|billion|thousand)?\b/gi;

function scaled(m: RegExpMatchArray): number {
  const n = Number(m[1]!.replace(/,/g, ""));
  const unit = (m[2] ?? "").toLowerCase();
  const k =
    unit === "k" || unit === "thousand"
      ? 1e3
      : unit === "m" || unit === "million"
        ? 1e6
        : unit === "b" || unit === "bn" || unit === "billion"
          ? 1e9
          : 1;
  return n * k;
}

/** The numbers written in a piece of text, "$4.3M" as 4.3 million, "39%" as 39. */
export function numbersIn(text: string): number[] {
  return [...text.matchAll(UNIT)].map(scaled).filter((n) => Number.isFinite(n));
}

function near(a: number, b: number): boolean {
  if (a === b) return true;
  const tol = Math.max(Math.abs(a), Math.abs(b)) * 0.02;
  return Math.abs(a - b) <= Math.max(tol, 0.051);
}

const pct = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : NaN);

/**
 * What can honestly be said from the figures: the comparisons people make, not
 * every pair. Deriving every pairwise change from nine monthly figures matched
 * almost any percentage a model could write ("12% on the prior year" passed).
 */
function derivations(groups: number[][]): number[] {
  const out: number[] = [];
  const add = (v: number) => {
    if (!Number.isFinite(v)) return;
    out.push(v);
    for (const k of [1e3, 1e6, 1e9]) out.push(v / k, v * k);
  };
  const flat = groups.flat();
  const grand = flat.reduce((a, b) => a + b, 0);
  add(grand);
  if (flat.length) add(grand / flat.length);
  for (const g of groups) {
    const total = g.reduce((a, b) => a + b, 0);
    add(total);
    add(total / g.length);
    if (grand) add((total / grand) * 100);
    for (const v of g) {
      add(v);
      if (total) add((v / total) * 100);
      if (grand) add((v / grand) * 100);
    }
    // The largest few together: "the top two make three quarters".
    let cum = 0;
    for (const v of [...g].sort((a, b) => b - a)) {
      cum += v;
      if (total) add((cum / total) * 100);
    }
    for (let i = 1; i < g.length; i++) {
      add(pct(g[i]!, g[i - 1]!));
      add(g[i]! - g[i - 1]!);
    }
    if (g.length > 1) {
      const lo = Math.min(...g);
      const hi = Math.max(...g);
      const pairs: [number, number][] = [
        [g[g.length - 1]!, g[0]!],
        [hi, lo],
        [lo, hi],
      ];
      for (const [a, b] of pairs) {
        add(pct(a, b));
        add(a - b);
        if (b) add(a / b);
      }
    }
    if (g.length <= 6) {
      for (const a of g)
        for (const b of g) {
          if (a === b) continue;
          add(pct(a, b));
          add(a - b);
          if (b) add(a / b);
        }
    }
  }
  // Series of one chart compared point by point ("enterprise is twice SMB").
  for (let x = 0; x < groups.length; x++)
    for (let y = 0; y < groups.length; y++) {
      if (x === y || groups[x]!.length !== groups[y]!.length) continue;
      groups[x]!.forEach((a, i) => {
        const b = groups[y]![i]!;
        add(pct(a, b));
        add(a - b);
        if (b) add(a / b);
      });
    }
  return out;
}

/** "above $3M", "nearly 40%": a round threshold beside a comparing word. */
const COMPARING =
  /(above|below|over|under|more than|less than|at least|at most|nearly|almost|about|around|roughly|exceed\w*|top\w*|beyond|past|close to|up to)\s*[$£€]?$/i;

function roundNumber(n: number): boolean {
  const a = Math.abs(n);
  if (!a) return true;
  const mag = 10 ** Math.floor(Math.log10(a));
  return Math.abs(a / mag - Math.round((a / mag) * 2) / 2) < 1e-9;
}

/**
 * Whether every number in `text` can be traced to the figures (see
 * `derivations`). A round threshold beside a comparing word passes when it is
 * within the figures' range; small whole numbers (a count, "top 3") and years
 * pass as words, not claims.
 */
export function traceable(text: string, groups: number[][] | number[]): boolean {
  const gs: number[][] = (
    groups.length && Array.isArray(groups[0]) ? (groups as number[][]) : [groups as number[]]
  ).map((g) => g.filter((v) => Number.isFinite(v)));
  const flat = gs.flat();
  const all = flat.length ? derivations(gs) : [];
  const lo = flat.length ? Math.min(...flat.map(Math.abs)) : 0;
  const hi = flat.length ? Math.max(...flat.map(Math.abs)) : 0;
  return [...text.matchAll(UNIT)].every((m) => {
    const n = scaled(m);
    if (!Number.isFinite(n)) return true;
    if (Number.isInteger(n) && Math.abs(n) <= 12) return true;
    if (Number.isInteger(n) && n >= 1900 && n <= 2100) return true;
    if (!flat.length) return false;
    if (all.some((d) => near(Math.abs(n), Math.abs(d)))) return true;
    const before = text.slice(Math.max(0, m.index! - 14), m.index);
    if (COMPARING.test(before) && roundNumber(n)) {
      return [1, 1e3, 1e6, 1e9].some(
        (k) => Math.abs(n) >= (lo * k) / 2 && Math.abs(n) <= hi * k * 2,
      );
    }
    return false;
  });
}

const SYSTEM = [
  "You write the words of a business slide deck from its REAL figures, after the data was read.",
  "For each data slide you are given its id, its current title, and the figures it shows.",
  'Return JSON: { "slides": [{ "id": number, "title": string, "bullets": string[], "takeaway": string }], "summary": { "title": string, "bullets": string[] } }.',
  'title: an ACTION title stating the finding, not the topic ("Enterprise drove 59% of revenue", not "Revenue by segment"), at most 12 words.',
  "bullets: 2 to 4, each citing at least one figure from THAT slide, at most 16 words each: the pattern, the outlier, the comparison that matters.",
  "takeaway: one sentence, at most 22 words: what the reader should conclude or do.",
  "summary: an executive summary of the whole deck: a title and 3 to 5 bullets, each a finding with its number, most important first.",
  "RULES: Use ONLY the figures given. Never invent a number, a change, a prior period, a cause or a target the figures do not show. Shares, totals and differences you work out from the figures are fine; round sensibly. If a slide's figures do not support a strong claim, say what they do show. Plain business English, no hype.",
].join("\n");

/**
 * Rewrite each data slide's words from its figures and add an executive
 * summary. Changes `plan` in place; returns what it did.
 */
export async function writeInsights(
  plan: PptxPlan,
  opts: { model?: string; prompt?: string; llm?: LlmJsonFn } = {},
): Promise<InsightReport> {
  const report: InsightReport = { rewritten: 0, dropped: 0, summary: false };
  const slides = plan.slides ?? [];
  // A slide whose figures could not be read keeps only words that claim no
  // figure: the planner wrote its bullets blind, and on 8080 (2026-12-15) one
  // said "Region A leads in sales, contributing 40% of total revenue" beside
  // its FIGURE NOT AVAILABLE line.
  for (const s of slides) {
    if (!s.visualNote) continue;
    const before = s.bullets?.length ?? 0;
    if (s.bullets) s.bullets = s.bullets.filter((b) => traceable(b, []));
    report.dropped += before - (s.bullets?.length ?? 0);
    if (s.takeaway && !traceable(s.takeaway, [])) {
      delete s.takeaway;
      report.dropped++;
    }
  }
  const data = slides
    .map((s, i) => ({ s, i, f: s.layout === "section" ? null : figuresOf(s) }))
    .filter(
      (d): d is { s: PptxSlide; i: number; f: { text: string; groups: number[][] } } => !!d.f,
    );
  if (!data.length) return report;

  const userPrompt = [
    `DECK: ${plan.title}${opts.prompt ? `\nASKED FOR: ${opts.prompt}` : ""}`,
    ...data.map((d) => `\n[slide ${d.i}] current title: ${d.s.title}\n${d.f.text}`),
  ].join("\n");
  let reply: InsightReply;
  try {
    reply = await (opts.llm ?? llmJson)<InsightReply>({
      systemPrompt: SYSTEM,
      userPrompt,
      model: opts.model,
      temperature: 0.2,
      maxTokens: 4000,
      stage: "narrative",
    });
  } catch (e) {
    report.error = (e as Error).message || "the model did not answer";
    return report;
  }

  const byId = new Map(data.map((d) => [d.i, d]));
  for (const w of reply.slides ?? []) {
    const d = byId.get(Number(w.id));
    if (!d) continue;
    const ok = (t: unknown): t is string =>
      typeof t === "string" && t.trim().length > 0 && traceable(t, d.f.groups);
    let changed = false;
    if (ok(w.title) && w.title.length <= 110) {
      d.s.title = w.title.trim();
      changed = true;
    }
    if (Array.isArray(w.bullets)) {
      const kept = w.bullets.filter((b) => typeof b === "string" && b.trim());
      const good = kept.filter((b) => traceable(b, d.f.groups)).map(unnumbered);
      report.dropped += kept.length - good.length;
      if (good.length >= 1) {
        d.s.bullets = good.slice(0, 4);
        changed = true;
      }
    }
    if (ok(w.takeaway)) {
      d.s.takeaway = w.takeaway.trim();
      changed = true;
    }
    if (changed) report.rewritten++;
  }

  const sum = reply.summary;
  const sumBullets = (sum?.bullets ?? [])
    .filter((b): b is string => typeof b === "string" && !!b.trim())
    .filter((b) => {
      // Against one slide's figures at a time: pooled, the figures of a whole
      // deck matched almost any number (a summary said EMEA was 55% of sales;
      // its slide showed 45.4%, measured on 8080, 2026-12-15).
      // And a finding that names something a slide shows (a region, a
      // product) must trace to that slide: "EMEA was 55%" once passed on the
      // product slide's top-two share of units (55.7%).
      const named = data.filter((d) => namesOf(d.s).some((n) => mentions(b, n)));
      const pass = (named.length ? named : data).some((d) => traceable(b, d.f.groups));
      if (!pass) report.dropped++;
      return pass;
    })
    .map(unnumbered)
    .slice(0, 5);
  if (sumBullets.length >= 2) {
    slides.unshift({
      title:
        typeof sum?.title === "string" && sum.title.trim() ? sum.title.trim() : "Executive summary",
      layout: "bullets",
      bullets: sumBullets,
      notes: "The deck's findings, each with the figure behind it.",
    });
    plan.slides = slides;
    report.summary = true;
  }
  return report;
}
