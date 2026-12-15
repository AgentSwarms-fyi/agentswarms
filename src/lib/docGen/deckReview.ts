// Deep mode's slide review: a vision model looks at the rendered slides and may
// ask for a few constrained fixes, which are applied to the plan before the
// final render. The model can only shrink a title, trim bullets or drop a
// visual, so a bad suggestion cannot corrupt the deck.
//
// R405 (VA-2026-10-25-37): this used to run inside the doc-gen container, on
// the container's own OpenRouter key and with whatever model the request
// named, untraced and outside every budget. It now runs in the app as the
// user, through the internal chat channel; only the rendering stays in the
// container.
import type { PptxPlan, PptxSlide } from "./types";

export type DeckFixAction = "shrink_title" | "trim_bullets" | "drop_visual";

export type DeckFix = {
  /** 1-based over the content slides; the cover the renderer adds is not counted. */
  slide: number;
  action: DeckFixAction;
  reason?: string;
};

/** At most this many fixes are applied from one review. */
export const MAX_DECK_FIXES = 6;
/** At most this many slide images are shown to the model. */
export const MAX_REVIEW_IMAGES = 10;

export const DECK_REVIEW_PROMPT =
  "You are a presentation design reviewer. These are rendered slides of a deck. Each " +
  'image is preceded by its label: "Cover", "Contents page", or "Content slide N: <title>". ' +
  "Identify ONLY real problems: text overflowing its box, text clipped/cut off, unreadable " +
  "low contrast, or an empty/blank visual area. A slide reading FIGURE NOT AVAILABLE has " +
  "no visual by design: leave it. Never drop a chart, table or diagram that is drawn. " +
  'Return STRICT JSON: {"fixes":[{"slide":<N from the "Content slide N" label of the slide ' +
  'you mean>,"action":"shrink_title"|"trim_bullets"|"drop_visual","reason":"..."}]}. ' +
  `The cover and the contents page cannot be fixed. If the deck looks good, return ` +
  `{"fixes":[]}. Max ${MAX_DECK_FIXES} fixes.`;

/**
 * What each rendered image is, in order, as the review is told: the cover,
 * the contents page when the server renderer adds one (three or more
 * sections, renderer.py _contents), then the plan's slides by the number a
 * fix uses. Unlabelled, a model counted wrong: measured on 8080 (2026-12-15),
 * it meant the slide with no figure and dropped the charts of the next two.
 */
export function reviewLabels(plan: PptxPlan): string[] {
  const slides = plan.slides ?? [];
  const sections = slides.filter((s) => s.layout === "section" && s.title).length;
  return [
    "Cover",
    ...(sections >= 3 ? ["Contents page"] : []),
    ...slides.map((s, i) => `Content slide ${i + 1}: ${String(s.title ?? "").slice(0, 120)}`),
  ];
}

const ACTIONS: ReadonlySet<string> = new Set(["shrink_title", "trim_bullets", "drop_visual"]);

/**
 * The fixes in a model's answer. Tolerates a fenced block or prose around the
 * JSON; anything that is not a known action on a whole slide number is dropped.
 */
export function parseDeckFixes(text: string): DeckFix[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (raw as { fixes?: unknown } | null)?.fixes;
  if (!Array.isArray(list)) return [];
  const out: DeckFix[] = [];
  for (const f of list) {
    if (out.length >= MAX_DECK_FIXES) break;
    const slide = Number((f as { slide?: unknown })?.slide);
    const action = String((f as { action?: unknown })?.action ?? "");
    if (!Number.isInteger(slide) || slide < 1 || !ACTIONS.has(action)) continue;
    const reason = (f as { reason?: unknown }).reason;
    out.push({
      slide,
      action: action as DeckFixAction,
      ...(typeof reason === "string" ? { reason: reason.slice(0, 200) } : {}),
    });
  }
  return out;
}

/** Does the slide still say something once its visual is gone? */
function hasText(s: PptxSlide): boolean {
  return Boolean(s.bullets?.length || s.paragraph || s.table || s.kpis?.length);
}

/** Apply the fixes to the plan in place. True when anything changed. */
export function applyDeckFixes(plan: PptxPlan, fixes: DeckFix[]): boolean {
  const slides = Array.isArray(plan.slides) ? plan.slides : [];
  let changed = false;
  for (const fix of fixes.slice(0, MAX_DECK_FIXES)) {
    const s = slides[fix.slide - 1];
    if (!s) continue;
    // A fix that leaves the slide as it was is not a change: re-rendering an
    // identical deck only costs the caller another render of its slides.
    if (fix.action === "shrink_title" && s.title) {
      const title = s.title.slice(0, 70);
      if (title !== s.title) {
        s.title = title;
        changed = true;
      }
    } else if (fix.action === "trim_bullets" && s.bullets?.length) {
      const bullets = s.bullets.slice(0, 4).map((b) => String(b).slice(0, 90));
      if (JSON.stringify(bullets) !== JSON.stringify(s.bullets)) {
        s.bullets = bullets;
        changed = true;
      }
    } else if (fix.action === "drop_visual" && (s.chart || s.diagram || s.diagramSvg)) {
      // On a slide whose only content IS the visual, dropping it would leave a
      // title over white space. A diagram's own points become its bullets (a
      // timeline's steps, a matrix's quadrants); failing that the notes or the
      // takeaway become body text. Measured on 8080 (2026-12-15): a dropped
      // timeline left "Review milestones" with one line of notes on an empty
      // slide, its four dated steps gone. With nothing to promote, keep the
      // visual, since a weak one beats a blank slide.
      if (!hasText(s)) {
        const points = diagramPoints(s.diagram);
        const body = String(s.notes ?? "").trim() || String(s.takeaway ?? "").trim();
        if (points.length >= 2) s.bullets = points;
        else if (body) s.paragraph = body.slice(0, 600);
        else continue;
      }
      delete s.chart;
      delete s.diagram;
      delete s.diagramSvg;
      changed = true;
    }
  }
  return changed;
}

/**
 * A diagram's headline points as bullets: each step's, card's, stage's,
 * tier's, quadrant's, phase's or node's title (with its detail), as the
 * server renderer's no-picture fallback reads them (renderer.py _diagram_text).
 */
export function diagramPoints(diagram: unknown): string[] {
  if (!diagram || typeof diagram !== "object") return [];
  const d = diagram as Record<string, unknown>;
  const out: string[] = [];
  for (const key of ["steps", "cards", "stages", "tiers", "quadrants", "phases", "nodes", "sets"]) {
    const items = Array.isArray(d[key]) ? (d[key] as unknown[]) : [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const it = item as Record<string, unknown>;
      const label = String(it.title ?? it.label ?? "").trim();
      const detail = String(it.detail ?? it.date ?? "").trim();
      if (label) out.push(detail ? `${label} — ${detail}` : label);
    }
  }
  for (const col of Array.isArray(d.columns) ? (d.columns as unknown[]) : []) {
    if (col && typeof col === "object") {
      const c = col as Record<string, unknown>;
      const head = String(c.heading ?? c.title ?? "").trim();
      if (head) out.push(head);
    }
  }
  return out.slice(0, 6).map((t) => (t.length > 110 ? `${t.slice(0, 109)}…` : t));
}

/**
 * The note shown with the deck, saying what the review did, and how many
 * slides it saw when it could not see them all.
 */
/**
 * The review's fixes this deck will take. A chart or table filled from data is
 * native to the file and drawn from figures the deck holds, so the review
 * cannot rightly find it blank; a "drop the visual" on such a slide is left
 * out, and only a diagram (a picture, which can fail to draw) can be dropped.
 * Measured on 8080 (2026-12-15): a review model dropped two drawn charts as
 * "not displaying correctly" on two runs in a row.
 */
export function usableFixes(plan: PptxPlan, fixes: DeckFix[]): DeckFix[] {
  const slides = plan.slides ?? [];
  return fixes.filter((f) => {
    if (f.action !== "drop_visual") return true;
    const s = slides[f.slide - 1];
    const chart = !!s?.chart?.categories?.length && !!s.chart.series?.some((x) => x.values?.length);
    const table = !!s?.table?.columns?.length && !!s.table.rows?.length;
    return !chart && !table;
  });
}

export function reviewNote(
  model: string,
  applied: DeckFix[],
  changed: boolean,
  seen?: { reviewed: number; total: number },
): string {
  const who =
    seen && seen.reviewed < seen.total
      ? `Reviewed by ${model} (the first ${seen.reviewed} of ${seen.total} slides)`
      : `Reviewed by ${model}`;
  if (!applied.length) return `${who}: no problems found.`;
  if (!changed) return `${who}: its suggestions did not apply to this deck.`;
  const n = applied.length;
  return `${who}: ${n} fix${n === 1 ? "" : "es"} applied.`;
}
