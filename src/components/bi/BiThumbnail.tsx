// A dashboard's thumbnail in the BI workspace: its first page as it is, drawn
// small.
//
// It used to be a sketch. Tiles sat at the layout's places, but each held the
// same five bars, the same pie wedge or two grey lines whatever the chart was,
// so every card looked alike and none looked like the dashboard it opened. The
// user, 2026-12-17: "the thumbnails look cartoonish. it should be exactly whats
// inside the dashboards", where a workbook's card in Sheets shows its cells.
//
// Each tile is now the dashboard's own card (BiWidgetCard) with its own
// snapshot (title, KPI figures, the chart drawn from its rows, the text, the
// picture) at the size it has on a desktop-wide canvas, in the dashboard's
// theme, and the canvas is scaled to the card. The rows are the stored
// results the dashboard opens with (bi_widget_results), merged in the same
// way; the dashboard row itself keeps none, so without them every chart said
// "No data snapshot". The cards are rendered to static
// markup, as a scheduled PDF renders the same components (R509): no effects
// run, so nothing is queried, nothing animates, and no chart measures the
// shrunken box and redraws itself tiny.
//
// Rendering is the expensive part, so it waits until the card is near the
// screen, runs one dashboard at a time with a pause between, and is kept for
// the session under the dashboard's id and last change.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import {
  THUMB_CANVAS_PX,
  thumbChartSize,
  thumbTileBoxes,
  type TileBox,
} from "@/components/bi/biThumbLayout";
import {
  dashGapPx,
  dashSurfaceAttrs,
  dashSurfaceClass,
  dashSurfaceStyle,
  fetchWidgetResults,
  mergeWidgetResults,
  parseDashTheme,
  parseLayout,
  parsePages,
  parseWidgets,
  type BiWidget,
} from "@/lib/biDashboards";
import type { Json } from "@/integrations/supabase/types";
import { cn } from "@/lib/utils";

/** The app's spacing unit in px (Tailwind's --spacing, which the density setting changes). */
function spacingPx(): number {
  if (typeof document === "undefined") return 4;
  const root = document.documentElement;
  const raw = getComputedStyle(root).getPropertyValue("--spacing").trim();
  const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
  if (raw.endsWith("rem")) return parseFloat(raw) * rem || 4;
  if (raw.endsWith("px")) return parseFloat(raw) || 4;
  return 4;
}

// ── Rendering, one dashboard at a time ─────────────────────────────────────

const rendered = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

/** The tiles' markup for one page, rendered after those asked for before it. */
function renderTiles(
  key: string,
  dashboardId: string,
  pageWidgets: BiWidget[],
  boxes: Map<string, TileBox>,
): Promise<string> {
  const done = rendered.get(key);
  if (done !== undefined) return Promise.resolve(done);
  const job = queue.then(async () => {
    const again = rendered.get(key);
    if (again !== undefined) return again;
    // A breath between dashboards, so scrolling stays smooth while cards fill.
    await new Promise((r) => setTimeout(r, 16));
    const [{ createElement }, { renderToStaticMarkup }, { BiWidgetCard }, { FixedChartSize }] =
      await Promise.all([
        import("react"),
        import("react-dom/server"),
        import("@/components/bi/BiWidgetCard"),
        import("@/components/bi/biChartSize"),
      ]);
    // The rows each chart was last refreshed with, as the dashboard loads them.
    const charts = pageWidgets.filter((w) => w.kind === "chart").map((w) => w.id);
    let widgets = pageWidgets;
    if (charts.length > 0) {
      try {
        const results = await fetchWidgetResults(dashboardId, charts);
        widgets = mergeWidgetResults(pageWidgets, results) as BiWidget[];
      } catch {
        /* the cards still draw, saying they have no rows */
      }
    }
    const unit = spacingPx();
    const parts: string[] = [];
    for (const w of widgets) {
      const box = boxes.get(w.id);
      if (!box) continue;
      let card: string;
      try {
        card = renderToStaticMarkup(
          createElement(
            FixedChartSize.Provider,
            { value: thumbChartSize(w, box, unit) },
            createElement(BiWidgetCard, { widget: w }),
          ),
        );
      } catch {
        // A card that cannot be drawn keeps its place, empty, as a frame.
        card = '<div class="bi-tile bi-tile-default h-full w-full"></div>';
      }
      parts.push(
        `<div style="position:absolute;left:${box.left}px;top:${box.top}px;` +
          `width:${box.width}px;height:${box.height}px">${card}</div>`,
      );
    }
    const html = parts.join("");
    rendered.set(key, html);
    return html;
  });
  queue = job.catch(() => undefined);
  return job;
}

export function BiThumbnail({
  dashboardId,
  cacheKey,
  widgets: widgetsJson,
  layout: layoutJson,
  pages: pagesJson,
  theme: themeJson,
  className,
}: {
  dashboardId: string;
  /** The dashboard's id and last change: a rendering is reused until it changes. */
  cacheKey: string;
  widgets: Json;
  layout: Json;
  /** The dashboard's pages, which are its content; the first is drawn. */
  pages?: Json;
  theme: Json;
  className?: string;
}) {
  const page = useMemo(() => {
    const mirrorWidgets = parseWidgets(widgetsJson);
    const first = parsePages(pagesJson, mirrorWidgets, parseLayout(layoutJson, mirrorWidgets))[0];
    const widgets = first?.widgets ?? [];
    const layout = first?.layout ?? [];
    const theme = parseDashTheme(themeJson);
    const boxes = thumbTileBoxes(layout, dashGapPx(theme));
    const canvasH = Math.max(0, ...[...boxes.values()].map((b) => b.top + b.height));
    return { widgets, layout, theme, boxes, canvasH };
  }, [pagesJson, widgetsJson, layoutJson, themeJson]);

  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [near, setNear] = useState(false);
  const [html, setHtml] = useState<string | null>(() => rendered.get(cacheKey) ?? null);

  // The card's width sets the scale; drawn only once it is near the screen.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!near || page.layout.length === 0) return;
    let live = true;
    renderTiles(cacheKey, dashboardId, page.widgets, page.boxes).then(
      (out) => live && setHtml(out),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [near, cacheKey, dashboardId, page]);

  if (page.layout.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-lg border border-border/50 bg-muted/30 text-[10px] text-muted-foreground",
          className,
        )}
      >
        Empty dashboard
      </div>
    );
  }

  const scale = width > 0 ? width / THUMB_CANVAS_PX : 0;
  const canvas: CSSProperties = {
    width: THUMB_CANVAS_PX,
    height: page.canvasH,
    transform: `scale(${scale})`,
    transformOrigin: "0 0",
    position: "relative",
  };
  return (
    <div
      ref={boxRef}
      className={cn(
        "relative overflow-hidden rounded-lg border border-border/50 bg-background",
        dashSurfaceClass(page.theme),
        className,
      )}
      style={dashSurfaceStyle(page.theme)}
      {...dashSurfaceAttrs(page.theme)}
      aria-hidden
    >
      {scale > 0 && (
        <>
          {html !== null ? (
            <div style={canvas} dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            // Until the cards are drawn: their frames, where they will be.
            <div style={canvas}>
              {page.layout.map((l) => {
                const b = page.boxes.get(l.i);
                return b ? (
                  <div
                    key={l.i}
                    className="bi-tile bi-tile-default absolute"
                    style={{ left: b.left, top: b.top, width: b.width, height: b.height }}
                  />
                ) : null;
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
