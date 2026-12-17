// Public iframe embed: BI dashboard at /embed/bi/<key>, with an optional
// "Ask AI" analyst when the embed key enables it. Rendering matches the
// public share page (snapshots + filters + cross-filtering); the analyst
// answers server-side from the stored dashboard using the owner's
// credentials and the publisher's reader model.
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send, ShieldCheck, Sparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import { BiFilterBar } from "@/components/bi/BiFilterBar";
import { BiStoppedUpdating } from "@/components/bi/BiDataFreshness";
import { BiWidgetCard } from "@/components/bi/BiWidgetCard";
import { BiViewContext, type BiViewState } from "@/components/bi/biParamContext";
import { fillTextTokens, pageIndexFor, resolveClick } from "@/lib/biInteract";
import { parseParams } from "@/lib/biParams";
import { DashboardGrid } from "@/components/bi/DashboardGrid";
import {
  dashSurfaceClass,
  dashGapPx,
  dashSurfaceAttrs,
  dashSurfaceStyle,
  defaultFilterState,
  filterWidgetRows,
  filtersEmptied,
  filtersSkipping,
  parseDashTheme,
  parseFilters,
  parseLayout,
  parsePages,
  parseWidgets,
  type BiCrossFilter,
  type BiFilterState,
} from "@/lib/biDashboards";
import { cn } from "@/lib/utils";
import type { Json } from "@/integrations/supabase/types";
import { EmbedErrorCard } from "@/routes/embed.agent.$key";
import { askEmbedDashboard, embedStamp, resolveEmbed, type EmbedResolve } from "@/lib/embedClient";
import { useDataPoll } from "@/hooks/use-data-poll";
import { hasNewerData } from "@/lib/biLiveData";

export const Route = createFileRoute("/embed/bi/$key")({
  head: () => ({ meta: [{ title: "Dashboard — AgentSwarms embed" }] }),
  validateSearch: (s: Record<string, unknown>) => ({
    preview: s.preview === "1" || s.preview === 1 ? ("1" as const) : undefined,
    // Signed viewer token, minted by the host's backend and placed in the
    // iframe src. It is readable by the browser by design — it is signed, not
    // secret — and useless without the host's HMAC key.
    vt: typeof s.vt === "string" && s.vt ? s.vt : undefined,
  }),
  component: EmbedBiPage,
});

type AskTurn = { question: string; answer?: string; error?: string };

function EmbedBiPage() {
  const { key } = Route.useParams();
  const { preview, vt } = Route.useSearch();
  const isPreview = preview === "1";
  const [cfg, setCfg] = useState<Extract<EmbedResolve, { type: "bi_dashboard" }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<BiFilterState>({});
  const [cross, setCross] = useState<BiCrossFilter>(null);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [askOpen, setAskOpen] = useState(false);
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    resolveEmbed(key, isPreview, vt).then((r) => {
      if (!r.ok) setError(r.error);
      else if (r.data.type !== "bi_dashboard") setError("This embed key is not for a dashboard.");
      else {
        setCfg(r.data);
        setFilterState(defaultFilterState(parseFilters(r.data.filters as Json)));
      }
    });
  }, [key, isPreview, vt]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  // New data while open (R576), as on a shared link: ask when the data or the
  // dashboard last changed, and resolve again, quietly (not another view),
  // only when it has. The viewer's filters, page and questions stay.
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  // Refused for good while open (key switched off or expired, dashboard
  // gone): what is shown stays, the page says why, and it stops asking, as
  // each refused ask is audited against the owner's key.
  const [stoppedReason, setStoppedReason] = useState<string | null>(null);
  const pullNewData = useCallback(async () => {
    const shown = cfgRef.current;
    if (!shown) return;
    const res = await embedStamp(key, isPreview, vt);
    if (!res.ok) {
      if (res.gone) setStoppedReason(res.error);
      return;
    }
    const top = parseWidgets(shown.widgets as Json);
    const shownWidgets = parsePages(
      shown.pages as Json,
      top,
      parseLayout(shown.layout as Json, top),
    ).flatMap((p) => p.widgets);
    const docMoved = Boolean(res.stamp.doc_at) && res.stamp.doc_at !== shown.updated_at;
    if (!docMoved && !hasNewerData(res.stamp.data_at, shownWidgets)) return;
    const next = await resolveEmbed(key, isPreview, vt, true);
    if (next.ok && next.data.type === "bi_dashboard") setCfg(next.data);
  }, [key, isPreview, vt]);
  useDataPoll(pullNewData, cfg !== null && stoppedReason === null);

  async function ask() {
    const q = question.trim();
    if (!q || busy) return;
    setQuestion("");
    setBusy(true);
    setTurns((prev) => [...prev, { question: q }]);
    try {
      const answer = await askEmbedDashboard({
        key,
        preview: isPreview,
        question: q,
        viewerToken: vt,
      });
      setTurns((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { question: q, answer };
        return copy;
      });
    } catch (e) {
      setTurns((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { question: q, error: (e as Error).message };
        return copy;
      });
    } finally {
      setBusy(false);
    }
  }

  if (error) return <EmbedErrorCard error={error} />;
  if (!cfg) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const theme = parseDashTheme(cfg.theme as Json);
  const filterConfigs = parseFilters(cfg.filters as Json);
  const topWidgets = parseWidgets(cfg.widgets as Json);
  const pages = parsePages(
    cfg.pages as Json,
    topWidgets,
    parseLayout(cfg.layout as Json, topWidgets),
  );
  const activePage = pages[Math.min(activePageIndex, pages.length - 1)] ?? pages[0];
  const widgets = activePage.widgets;
  const layout = activePage.layout;
  const widgetById = new Map(
    widgets.map((w) => [
      w.id,
      w.kind === "chart" && (w.rows?.length ?? 0) > 0
        ? { ...w, rows: filterWidgetRows(w, filterConfigs, filterState, cross) }
        : w,
    ]),
  );

  // R503: a click may open another page filtered to what was clicked, or a
  // link; titles and text fill in the parameters (at their defaults here)
  // and what is clicked; a #page= link switches page.
  const onWidgetClick = (id: string) => (column: string, value: string) => {
    const out = resolveClick(widgetById.get(id)?.clickAction, value, pages, activePage.id);
    if (out.kind === "none") return;
    if (out.kind === "url") {
      window.open(out.href, "_blank", "noopener,noreferrer");
      return;
    }
    if (out.kind === "page") {
      setActivePageIndex(out.index);
      setCross({ widgetId: id, column, value });
      return;
    }
    setCross((prev) =>
      prev && prev.column === column && prev.value === value
        ? null
        : { widgetId: id, column, value },
    );
  };
  const viewCtx: BiViewState = {
    params: parseParams(cfg.filters as Json),
    values: {},
    selected: cross?.value ?? null,
    openPage: (href) => {
      const i = pageIndexFor(pages, href);
      if (i < 0) return false;
      setActivePageIndex(i);
      setCross(null);
      return true;
    },
  };

  return (
    <div className="min-h-screen bg-background">
      <main
        className={cn("p-3", dashSurfaceClass(theme))}
        style={dashSurfaceStyle(theme)}
        {...dashSurfaceAttrs(theme)}
      >
        {stoppedReason && <BiStoppedUpdating className="mb-3" reason={stoppedReason} />}
        {pages.length > 1 && (
          <div className="mb-3 flex items-center gap-1 overflow-x-auto pb-1">
            {pages.map((p, i) => (
              <button
                aria-current={i === activePageIndex ? "page" : undefined}
                key={p.id}
                type="button"
                onClick={() => {
                  setActivePageIndex(i);
                  setCross(null);
                }}
                className={cn(
                  "h-8 shrink-0 rounded-md px-3 text-xs",
                  i === activePageIndex
                    ? "border border-border bg-background font-medium shadow-sm"
                    : "text-muted-foreground hover:bg-background/60",
                )}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
        {cfg.viewerScope && (
          // Every number below is one viewer's slice. Unlabelled, a subset
          // reads as the total — the same wrong answer a bug would produce.
          <div className="mb-2 flex items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3 w-3 shrink-0 text-primary" />
            {cfg.viewerScope}
          </div>
        )}
        <BiFilterBar
          configs={filterConfigs}
          widgets={widgets}
          state={filterState}
          onStateChange={setFilterState}
          cross={cross}
          onClearCross={() => setCross(null)}
          titleOf={(w) => fillTextTokens(w.title, viewCtx)}
        />
        <BiViewContext.Provider value={viewCtx}>
          <DashboardGrid
            layout={layout}
            editable={false}
            gap={dashGapPx(theme)}
            emptyState={
              <p className="py-20 text-center text-sm text-muted-foreground">
                This dashboard has no widgets yet.
              </p>
            }
            renderItem={(id) => {
              const w = widgetById.get(id);
              return w ? (
                <BiWidgetCard
                  widget={w}
                  unfilteredBy={filtersSkipping(w, filterConfigs, filterState, cross)}
                  noRowsMatch={filtersEmptied(
                    widgets.find((x) => x.id === id) ?? w,
                    w,
                    filterConfigs,
                    filterState,
                    cross,
                  )}
                  onElementClick={onWidgetClick(id)}
                />
              ) : null;
            }}
          />
        </BiViewContext.Provider>
      </main>

      {cfg.allowAi && (
        <>
          {!askOpen && (
            <Button
              className="fixed bottom-4 right-4 z-40 shadow-lg"
              size="sm"
              onClick={() => setAskOpen(true)}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" /> Ask AI
            </Button>
          )}
          {askOpen && (
            <div className="fixed bottom-4 right-4 z-40 flex max-h-[70vh] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <Sparkles className="h-3.5 w-3.5 text-primary" /> Ask AI · {cfg.name}
                </p>
                <button
                  type="button"
                  aria-label="Close the Ask AI panel"
                  title="Close"
                  onClick={() => setAskOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div ref={scrollRef} className="min-h-32 flex-1 space-y-2.5 overflow-y-auto p-3">
                {turns.length === 0 && (
                  <p className="py-6 text-center text-[11px] text-muted-foreground">
                    e.g. “Which region is underperforming?” — answers come from this dashboard's
                    data.
                  </p>
                )}
                {turns.map((t, i) => (
                  <div key={i} className="space-y-1.5">
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs">
                        {t.question}
                      </div>
                    </div>
                    {t.answer ? (
                      <div className="rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs">
                        <MarkdownMessage content={t.answer} />
                      </div>
                    ) : t.error ? (
                      <p className="text-[11px] text-destructive">{t.error}</p>
                    ) : (
                      <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" /> Analysing…
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex gap-1.5 border-t border-border/60 p-2">
                <input
                  aria-label="Ask about this dashboard"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask();
                    }
                  }}
                  placeholder="Ask about this dashboard…"
                  className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs focus:border-primary focus:outline-none"
                  disabled={busy}
                />
                <Button
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => void ask()}
                  disabled={busy || !question.trim()}
                  aria-label="Ask the question"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
