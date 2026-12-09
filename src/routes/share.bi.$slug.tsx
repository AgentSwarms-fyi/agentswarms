// Public, read-only view of a published BI dashboard at /share/bi/<slug>.
// No sign-in required: the dashboard is fetched server-side by its
// unguessable slug (only if published) and rendered from stored snapshots.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { BarChart3 } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { BiFilterBar } from "@/components/bi/BiFilterBar";
import { BiWidgetCard } from "@/components/bi/BiWidgetCard";
import { BiViewContext, type BiViewState } from "@/components/bi/biParamContext";
import { fillTextTokens, pageIndexFor, resolveClick } from "@/lib/biInteract";
import { parseParams } from "@/lib/biParams";
import { DashboardGrid } from "@/components/bi/DashboardGrid";
import {
  dashSurfaceClass,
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
import {
  biGetPublicDashboard,
  biPublicDashboardStamp,
  type PublicDashboard,
} from "@/utils/bi.functions";
import {
  BiDataFreshness,
  BiStoppedUpdating,
  type FreshnessSchedule,
} from "@/components/bi/BiDataFreshness";
import { useDataPoll } from "@/hooks/use-data-poll";
import { cn } from "@/lib/utils";
import { hasNewerData } from "@/lib/biLiveData";

export const Route = createFileRoute("/share/bi/$slug")({
  head: () => ({
    meta: [{ title: "Shared dashboard — AgentSwarms" }],
  }),
  // ?embed=1 renders a chrome-less grid for <iframe> embedding.
  validateSearch: (s: Record<string, unknown>) => ({
    embed: s.embed === "1" || s.embed === 1 || s.embed === true ? ("1" as const) : undefined,
  }),
  component: PublicBiDashboardPage,
});

function PublicBiDashboardPage() {
  const { slug } = Route.useParams();
  const { embed } = Route.useSearch();
  const isEmbed = embed === "1";
  const fetchFn = useServerFn(biGetPublicDashboard);
  const [dashboard, setDashboard] = useState<PublicDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<BiFilterState>({});
  const [cross, setCross] = useState<BiCrossFilter>(null);
  const [activePageIndex, setActivePageIndex] = useState(0);

  useEffect(() => {
    fetchFn({ data: { slug } }).then((res) => {
      if (res.ok) {
        setDashboard(res.dashboard);
        // Apply the owner's saved filter defaults (presets resolve to today).
        setFilterState(defaultFilterState(parseFilters(res.dashboard.filters)));
      } else setError(res.error);
    });
  }, [slug, fetchFn]);

  // New data while open (R576): once a minute while on screen, ask when the
  // data or the dashboard last changed; reload it, quietly (not another
  // view), only when it has. The reader's filters and page stay as they are.
  const stampFn = useServerFn(biPublicDashboardStamp);
  const [schedule, setSchedule] = useState<FreshnessSchedule>(null);
  // Switched off while open: what is shown stays, the schedule it named no
  // longer reaches this page, and it stops asking.
  const [stopped, setStopped] = useState(false);
  const dashboardRef = useRef<PublicDashboard | null>(null);
  dashboardRef.current = dashboard;
  const pullNewData = useCallback(async () => {
    const shown = dashboardRef.current;
    if (!shown) return;
    const res = await stampFn({ data: { slug } });
    if (!res.ok) {
      if (res.gone) {
        setSchedule(null);
        setStopped(true);
      }
      return;
    }
    setSchedule(res.stamp.schedule);
    const top = parseWidgets(shown.widgets);
    const shownWidgets = parsePages(shown.pages, top, parseLayout(shown.layout, top)).flatMap(
      (p) => p.widgets,
    );
    const docMoved = Boolean(res.stamp.doc_at) && res.stamp.doc_at !== shown.updated_at;
    if (!docMoved && !hasNewerData(res.stamp.data_at, shownWidgets)) return;
    const next = await fetchFn({ data: { slug, quiet: true } });
    if (next.ok) setDashboard(next.dashboard);
  }, [slug, stampFn, fetchFn]);
  useDataPoll(pullNewData, dashboard !== null && !stopped);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background p-8 text-center">
        <BarChart3 className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Dashboard unavailable</h1>
        <p className="max-w-md text-sm text-muted-foreground">{error}</p>
        <Link to="/" className="text-sm text-primary underline-offset-4 hover:underline">
          Go to AgentSwarms
        </Link>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="mx-auto min-h-screen max-w-6xl space-y-4 bg-background p-6">
        <Skeleton className="h-10 w-80" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  const theme = parseDashTheme(dashboard.theme);
  const filterConfigs = parseFilters(dashboard.filters);
  // Multi-page: render one page at a time; pages come from `pages`, falling
  // back to the legacy top-level widgets/layout for pre-migration dashboards.
  const topWidgets = parseWidgets(dashboard.widgets);
  const pages = parsePages(dashboard.pages, topWidgets, parseLayout(dashboard.layout, topWidgets));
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
    params: parseParams(dashboard.filters),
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

  // Freshness is computed from EVERY widget on the dashboard, not just the
  // active page — a viewer switching pages shouldn't see the claim change.
  const allWidgets = pages.flatMap((p) => p.widgets).filter((w) => w.kind === "chart");

  return (
    <div className={isEmbed ? "min-h-screen bg-background" : "min-h-screen bg-muted/30"}>
      {!isEmbed && (
        <header className="border-b border-border bg-background px-6 py-5">
          <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-3">
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-primary">
                <BarChart3 className="h-3 w-3" /> AgentSwarms BI
              </p>
              <h1 className="text-3xl font-bold tracking-tight">{dashboard.name}</h1>
              {dashboard.description && (
                <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                  {dashboard.description}
                </p>
              )}
            </div>
            {/* The DATA's age, not the document's. This used to read
                `updated_at`, which changes when someone renames a tile — so a
                dashboard whose numbers were months old could claim to be
                current. The oldest widget decides: a dashboard is only as
                fresh as its stalest tile. */}
            <BiDataFreshness
              className="px-3 py-1 text-xs"
              widgets={allWidgets}
              schedule={schedule}
            />
          </div>
        </header>
      )}

      <main
        className={cn(isEmbed ? "p-3" : "mx-auto max-w-7xl p-6", dashSurfaceClass(theme))}
        style={{
          ...(isEmbed || theme.bg || theme.page
            ? {}
            : {
                backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
                backgroundSize: "22px 22px",
              }),
          ...dashSurfaceStyle(theme),
        }}
      >
        {stopped && (
          <BiStoppedUpdating className="mb-3" reason="The owner stopped sharing this dashboard." />
        )}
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

      {!isEmbed && (
        <footer className="border-t border-border/50 bg-background px-6 py-5 text-center text-xs text-muted-foreground">
          Built with{" "}
          <Link to="/" className="font-medium text-primary underline-offset-4 hover:underline">
            AgentSwarms
          </Link>{" "}
          — the self-hosted agentic AI platform
        </footer>
      )}
    </div>
  );
}
