// BI project editor — an editable dashboard under the BI Workspace.
// Owners compose widgets (manual SQL charts, AI-generated visuals, markdown
// text), arrange them on the grid, refresh data snapshots and publish.
// Users the project is shared with (IAM grants) get a read-only view.
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  BarChart3,
  Copy,
  ChevronDown,
  FileDown,
  FileType2,
  Gauge,
  Globe,
  History,
  Loader2,
  MoreVertical,
  MousePointerClick,
  SlidersHorizontal,
  SearchCode,
  Sigma,
  Pencil,
  Plus,
  CalendarClock,
  Mail,
  Palette,
  Radar,
  RefreshCw,
  Share2,
  ShieldCheck,
  Wand2,
  Sparkles,
  Trash2,
  Type,
  Image as ImageIcon,
} from "lucide-react";

import { StarButton } from "@/components/StarButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { BiWidgetAppearance } from "@/components/bi/BiWidgetAppearance";
import { BiTextWidgetDialog } from "@/components/bi/BiTextWidgetDialog";
import { BiClickActionDialog } from "@/components/bi/BiClickActionDialog";
import { BiBuilderPane, type BuilderTab } from "@/components/bi/BiBuilderPane";
import { BiExploreDialog } from "@/components/bi/BiExploreDialog";
import { extractBaseTable } from "@/components/bi/exploreSql";
import type { DrillEntry } from "@/lib/biChartMath";
import { BiFilterBar } from "@/components/bi/BiFilterBar";
import { BiHistoryDialog } from "@/components/bi/BiHistoryDialog";
import { DashboardQueryPanel, type PanelWidget } from "@/components/bi/DashboardQueryPanel";
import { useBiModelPref } from "@/components/bi/biModelPref";
import { BiWidgetCard } from "@/components/bi/BiWidgetCard";
import { DashboardGrid } from "@/components/bi/DashboardGrid";
import { PublishDialog } from "@/components/bi/PublishDialog";
import { ScheduleDialog } from "@/components/bi/ScheduleDialog";
import { ReportScheduleDialog } from "@/components/bi/ReportScheduleDialog";
import { notDrawnTitles } from "@/lib/biReportSchedule";
import { BiThemeDialog } from "@/components/bi/BiThemeDialog";
import { GenerateDashboardDialog } from "@/components/bi/GenerateDashboardDialog";
import { InsightSweepDialog } from "@/components/bi/InsightSweepDialog";
import type { BiDataContext } from "@/components/bi/biDataContext";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { supabase } from "@/integrations/supabase/client";
import { saveFailureText, useSaveBeforeLeave } from "@/hooks/use-save-before-leave";
import { biDashboardDataStamp, biGetSharedWidgetResults } from "@/utils/bi.functions";
import { Toolbar, ToolbarButton, ToolbarSeparator, ToolbarText } from "@/components/ui/toolbar";
import { BiDataFreshness, type FreshnessSchedule } from "@/components/bi/BiDataFreshness";
import { useDataPoll } from "@/hooks/use-data-poll";
import { hasNewerData, mergeNewerResults } from "@/lib/biLiveData";
import type { Json } from "@/integrations/supabase/types";
import {
  generateWidgetInsight,
  loadSavedMetrics,
  loadSemantics,
  type SavedMetric,
  type SemanticEntry,
} from "@/lib/biAgent";
import {
  AUTO_SNAPSHOT_MS,
  addWidgetToLayout,
  applyRowFilters,
  compactLayout,
  dashGapPx,
  dashSurfaceAttrs,
  dashSurfaceStyle,
  parseDashTheme,
  dashSurfaceClass,
  filterWidgetRows,
  filtersEmptied,
  filtersSkipping,
  getDashboard,
  getMyDashboardRowFilters,
  defaultFilterState,
  latestDashboardVersionAt,
  parseFilters,
  parseLayout,
  parsePages,
  parseWidgets,
  makeEmptyPage,
  metricWidgetQuery,
  pushDown,
  maskWidgets,
  mergeWidgetResults,
  fetchWidgetResults,
  markResultsSynced,
  saveDashboardVersion,
  syncWidgetResults,
  snapshotRows,
  widgetForLiveResult,
  widgetRowCap,
  touchDashboardView,
  updateDashboard,
  DashboardConflictError,
  editorCarried,
  type BiCrossFilter,
  type BiRowFilter,
  type BiDashboardRow,
  type BiFilterConfig,
  type BiFilterState,
  type BiLayoutItem,
  type BiPage,
  type BiDashTheme,
  type BiWidget,
  type BiWidgetSource,
  type BiWidgetTheme,
} from "@/lib/biDashboards";
import { restateWidgetNote } from "@/lib/biTitleClaims";
import { restateWidgetNarrative } from "@/lib/biNumericClaims";
import { isAggregatableChart } from "@/lib/biAggregate";
import { exportDashboardPdf } from "@/lib/biPdf";
import { BiDeckDialog } from "@/components/bi/BiDeckDialog";
import { downloadCsv, downloadXlsx } from "@/lib/exportData";
import { listPrepFlows } from "@/lib/dataPrep";
import {
  fetchWarehouseSchema,
  runWarehouseQuery,
  runBiDirectQuery,
  type LakePin,
} from "@/lib/warehouseClient";
import type { DirectFilter } from "@/lib/biDirectQuery";
import {
  listDatasets,
  runQueryUnlimited,
  type DatasetMeta,
  type QueryResult,
} from "@/lib/sqlEngine";
import { BiParamContext, BiViewContext } from "@/components/bi/biParamContext";
import { fillTextTokens, pageIndexFor, resolveClick, withTokensFilled } from "@/lib/biInteract";
import {
  atDefaults,
  defaultParamValues,
  joinFiltersColumn,
  parseParams,
  resolveParamValues,
  substituteParams,
  usesParams,
  type BiParamConfig,
  type BiParamValues,
} from "@/lib/biParams";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import { semanticListModels, semanticRunQuery } from "@/utils/semantic.functions";
import { recordBrowserQuery } from "@/utils/queryLog.functions";
import type { SemanticQuery } from "@/lib/semanticLayer";
import type { WarehouseConnectionSummary, WarehouseTable } from "@/utils/warehouse/types";

export const Route = createFileRoute("/_authenticated/bi_/$dashboardId")({
  head: () => ({
    meta: [{ title: "BI project — AgentSwarms" }],
  }),
  component: BiProjectPage,
});

/** Convert active dashboard filters into pushdown-able DirectFilter[] for a
 *  direct-query widget (the server applies them safely as a WHERE clause). */
function toDirectFilters(configs: BiFilterConfig[], state: BiFilterState): DirectFilter[] {
  const out: DirectFilter[] = [];
  for (const c of configs) {
    const s = state[c.id];
    if (!s) continue;
    if (c.kind === "select" && s.values && s.values.length) {
      out.push({ column: c.column, kind: "select", values: s.values });
    } else if (c.kind === "daterange" && (s.from || s.to)) {
      out.push({ column: c.column, kind: "daterange", from: s.from, to: s.to });
    } else if (c.kind === "numrange" && (s.min != null || s.max != null)) {
      out.push({ column: c.column, kind: "numrange", min: s.min, max: s.max });
    }
  }
  return out;
}

// Page tabs strip shown above the dashboard grid. Owners can switch, add,
// rename (double-click), and delete pages; viewers just switch.
function BiPageTabs({
  pages,
  activePageId,
  readOnly,
  onSwitch,
  onAdd,
  onRename,
  onDelete,
}: {
  pages: BiPage[];
  activePageId: string;
  readOnly: boolean;
  onSwitch: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // Viewers of a single-page dashboard see no tab chrome.
  if (readOnly && pages.length <= 1) return null;
  return (
    <div className="mb-3 flex items-center gap-1 overflow-x-auto pb-1">
      {pages.map((p) => {
        const active = p.id === activePageId;
        if (!readOnly && editingId === p.id) {
          return (
            <input
              aria-label={`New name for ${p.name}`}
              key={p.id}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                onRename(p.id, draft);
                setEditingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onRename(p.id, draft);
                  setEditingId(null);
                } else if (e.key === "Escape") {
                  setEditingId(null);
                }
              }}
              className="h-8 w-36 shrink-0 rounded-md border border-primary bg-background px-2 text-xs outline-none"
            />
          );
        }
        return (
          <div
            key={p.id}
            role="button"
            tabIndex={0}
            onClick={() => onSwitch(p.id)}
            onDoubleClick={() => {
              if (!readOnly) {
                setDraft(p.name);
                setEditingId(p.id);
              }
            }}
            title={readOnly ? p.name : "Click to open · double-click to rename"}
            className={cn(
              "group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs",
              active
                ? "border border-border bg-background font-medium shadow-sm"
                : "text-muted-foreground hover:bg-background/60",
            )}
          >
            <span className="max-w-[10rem] truncate">{p.name}</span>
            {!readOnly && pages.length > 1 && (
              <button
                type="button"
                className="text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100"
                title="Delete page"
                aria-label={`Delete page ${p.name}`}
                onClick={async (e) => {
                  e.stopPropagation();
                  if (
                    await confirmAsk({
                      title: `Delete "${p.name}" and its widgets?`,
                      body: "This cannot be undone.",
                      actionLabel: "Delete",
                    })
                  ) {
                    onDelete(p.id);
                  }
                }}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 shrink-0 gap-1 text-xs text-muted-foreground"
          onClick={onAdd}
        >
          <Plus className="h-3.5 w-3.5" /> Add page
        </Button>
      )}
    </div>
  );
}

function BiProjectPage() {
  const { dashboardId } = Route.useParams();
  const { user, session } = useAuth();
  const token = session?.access_token ?? null;

  const [row, setRow] = useState<BiDashboardRow | "missing" | null>(null);
  // Multi-page: `widgets`/`layout` are the live editing copy of the ACTIVE page;
  // `pages` holds every page (its active entry is synced on save / page-switch).
  const [widgets, setWidgets] = useState<BiWidget[]>([]);
  const [layout, setLayout] = useState<BiLayoutItem[]>([]);
  const [pages, setPages] = useState<BiPage[]>([]);
  const [activePageId, setActivePageId] = useState<string>("");
  const pagesRef = useRef<BiPage[]>([]);
  pagesRef.current = pages;
  const activePageIdRef = useRef<string>("");
  activePageIdRef.current = activePageId;
  const [name, setName] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error" | "conflict">("saved");
  // Optimistic-concurrency guard for content saves. `versionRef` holds the
  // last version we successfully loaded/wrote; `conflictRef` latches once a
  // concurrent save is detected so we stop clobbering until the user reloads.
  const versionRef = useRef(0);
  const conflictRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What a save still owes (R281, sweep 8): the pages the debounced save will
  // write, and filters whose save has not come back. Cleared only by the save
  // that wrote exactly them, so a failed save leaves them owed and leaving asks.
  // The save state cannot say this: the filters' save sets "saved" while a
  // pages save is still waiting on its timer.
  const owedPagesRef = useRef<BiPage[] | null>(null);
  // The whole saved list: filters, then parameters (R501).
  const owedFiltersRef = useRef<unknown[] | null>(null);
  const [owed, setOwed] = useState(false);
  const syncOwed = useCallback(() => {
    setOwed(owedPagesRef.current !== null || owedFiltersRef.current !== null);
  }, []);

  // Connected data (owner only — viewers render snapshots).
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [semantics, setSemantics] = useState<Map<string, SemanticEntry>>(new Map());
  const [metrics, setMetrics] = useState<SavedMetric[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseConnectionSummary[]>([]);
  const [whTables, setWhTables] = useState<Record<string, WarehouseTable[] | "loading" | "error">>(
    {},
  );
  const [preparedTables, setPreparedTables] = useState<Set<string>>(new Set());
  const listWarehousesFn = useServerFn(listWarehouseConnections);

  // Builder pane + dialogs
  const [pane, setPane] = useState<BuilderTab | null>(null);
  const [builderInitial, setBuilderInitial] = useState<BiWidget | null>(null);
  const [textOpen, setTextOpen] = useState(false);
  const [textInitial, setTextInitial] = useState<BiWidget | null>(null);
  const [imageOpen, setImageOpen] = useState(false);
  const [imageInitial, setImageInitial] = useState<BiWidget | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  // R510: emailing the dashboard as a PDF on a schedule (Export menu).
  const [sendScheduleOpen, setSendScheduleOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Query performance (the dashboard's queries from the query history): open,
  // and the widget to open first when it came from that widget's menu.
  const [perfOpen, setPerfOpen] = useState(false);
  const [perfFocus, setPerfFocus] = useState<string | null>(null);
  const [sweepOpen, setSweepOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  refreshingRef.current = refreshing;
  const widgetsRef = useRef<BiWidget[]>([]);
  widgetsRef.current = widgets;
  // How often the dashboard refreshes on its own, for the freshness pill (R576).
  const [liveSchedule, setLiveSchedule] = useState<FreshnessSchedule>(null);
  const [exporting, setExporting] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [insightBusyId, setInsightBusyId] = useState<string | null>(null);
  const [biModel, setBiModel] = useBiModelPref();
  const gridWrapRef = useRef<HTMLDivElement>(null);

  // Dashboard filters: definitions persist, selections are runtime-only.
  const [filterConfigs, setFilterConfigs] = useState<BiFilterConfig[]>([]);
  const [filterState, setFilterState] = useState<BiFilterState>({});
  // Parameters (R501): definitions persist with the filters; picked values
  // are runtime-only. Widgets whose SQL reads a parameter re-run when it
  // changes; their re-run rows overlay the saved snapshot, which stays at the
  // defaults (what every refresh writes and every viewer first sees).
  const [paramConfigs, setParamConfigs] = useState<BiParamConfig[]>([]);
  const paramConfigsRef = useRef<BiParamConfig[]>([]);
  paramConfigsRef.current = paramConfigs;
  const [paramValues, setParamValues] = useState<BiParamValues>({});
  const [paramRows, setParamRows] = useState<
    Map<string, { columns: string[]; rows: Record<string, unknown>[]; truncated: boolean }>
  >(new Map());
  const [paramBusy, setParamBusy] = useState(false);
  // Live results for Direct-query widgets, keyed by widget id. `sig` says
  // which filters, click and parameters a result answers (R503): one kept
  // from before a change is still drawn, marked as updating.
  const [directRows, setDirectRows] = useState<
    Map<
      string,
      | { columns: string[]; rows: Record<string, unknown>[]; truncated: boolean; sig: string }
      | "loading"
      | "error"
    >
  >(new Map());
  // Drill-through target — non-null opens the explore dialog.
  const [exploreWidget, setExploreWidget] = useState<BiWidget | null>(null);
  // The widget whose click action is being set (R503).
  const [clickWidget, setClickWidget] = useState<BiWidget | null>(null);
  const [crossFilter, setCrossFilter] = useState<BiCrossFilter>(null);
  // Where each widget's chart is currently drilled to. Deliberately NOT
  // persisted: it is where the reader is looking, not part of the dashboard.
  const [drillPaths, setDrillPaths] = useState<Record<string, DrillEntry[]>>({});

  const dashTheme = useMemo(
    () => parseDashTheme(row !== null && row !== "missing" ? row.theme : undefined),
    [row],
  );

  // One content save through the optimistic-concurrency guard. Bumps the
  // tracked version on success so back-to-back saves stay in step.
  const commitPatch = useCallback(
    async (patch: Parameters<typeof updateDashboard>[1]) => {
      const next = await updateDashboard(dashboardId, patch, {
        expectedVersion: versionRef.current,
      });
      if (typeof next === "number") versionRef.current = next;
    },
    [dashboardId],
  );

  // Shared save-error handler. A concurrent-write conflict latches (we stop
  // autosaving so we never clobber the other session) and prompts a reload;
  // anything else is a transient error.
  const onSaveError = useCallback((e: unknown) => {
    if (e instanceof DashboardConflictError) {
      conflictRef.current = true;
      setSaveState("conflict");
      toast.error("This dashboard was changed in another session.", {
        description: "Reload to get the latest version before editing further.",
        action: { label: "Reload", onClick: () => window.location.reload() },
        duration: Infinity,
      });
      return;
    }
    setSaveState("error");
    toast.error(`Save failed: ${(e as Error).message}`);
  }, []);

  async function saveTheme(t: BiDashTheme) {
    if (row === null || row === "missing") return;
    try {
      await commitPatch({ theme: t as Json });
      setRow({ ...row, theme: t as Json });
    } catch (e) {
      onSaveError(e);
    }
  }

  function setWidgetTheme(id: string, patch: Partial<BiWidgetTheme>) {
    const next = widgets.map((w) =>
      w.id === id ? { ...w, theme: { ...(w.theme ?? {}), ...patch } } : w,
    );
    persist(next, layout);
  }

  const isOwner = row !== null && row !== "missing" && row.user_id === user?.id;
  const readOnly = !isOwner;

  // The dashboard as currently edited (persisted row + local edits) — what a
  // manual version save should snapshot. Mirrored into a ref so debounced
  // save callbacks always see the latest state.
  const liveRow: BiDashboardRow | null =
    row !== null && row !== "missing"
      ? {
          ...row,
          name,
          widgets: widgets as unknown as Json,
          layout: layout as unknown as Json,
          pages: pages.map((p) =>
            p.id === activePageId ? { ...p, widgets, layout } : p,
          ) as unknown as Json,
          filters: joinFiltersColumn(filterConfigs, paramConfigs) as unknown as Json,
        }
      : null;
  const liveRowRef = useRef<BiDashboardRow | null>(null);
  liveRowRef.current = liveRow;

  // ── Version history: throttled auto-snapshots ───────────────────────
  // On each autosave we snapshot the state as of the start of the current
  // 10-minute window (originalRef), so History can rewind past a session.
  const originalRef = useRef<BiDashboardRow | null>(null);
  const lastSnapshotAt = useRef(Number.MAX_SAFE_INTEGER); // blocked until seeded

  const maybeAutoSnapshot = useCallback(() => {
    const base = originalRef.current;
    if (!base || Date.now() - lastSnapshotAt.current < AUTO_SNAPSHOT_MS) return;
    lastSnapshotAt.current = Date.now();
    originalRef.current = liveRowRef.current;
    void saveDashboardVersion(base, null).catch(() => {});
  }, []);

  // ── Load dashboard (also re-run after a version restore) ────────────
  const loadDashboard = useCallback(() => {
    getDashboard(dashboardId)
      .then(async (r) => {
        if (!r) return setRow("missing");
        // Grantee path: a viewer whose grant carries a row filter or column
        // mask cannot read bi_widget_results directly (RLS admits only
        // unrestricted grants), so their data comes through the server
        // function that filters and masks it first. maskWidgets also runs over
        // the document itself, so legacy rows still embedded there can never
        // show a masked column.
        const { data: sessionData } = await supabase.auth.getSession();
        const me = sessionData.session?.user.id;
        const accessToken = sessionData.session?.access_token;
        if (me && accessToken && r.user_id !== me) {
          try {
            const shared = await biGetSharedWidgetResults({
              data: { access_token: accessToken, dashboard_id: dashboardId },
            });
            if (shared.ok) {
              const mask = shared.masked_columns;
              r.widgets = maskWidgets(mergeWidgetResults(r.widgets, shared.results), mask) as Json;
              r.pages = (
                Array.isArray(r.pages)
                  ? (r.pages as Record<string, unknown>[]).map((p) => ({
                      ...p,
                      widgets: maskWidgets(mergeWidgetResults(p.widgets, shared.results), mask),
                    }))
                  : r.pages
              ) as Json;
            }
          } catch {
            /* fall back to whatever RLS surfaced */
          }
        }
        setRow(r);
        versionRef.current = r.version ?? 0;
        conflictRef.current = false;
        // What is shown now is what is stored (a restore included): nothing
        // is owed, and a waiting save must not write over it.
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = null;
        owedPagesRef.current = null;
        owedFiltersRef.current = null;
        setOwed(false);
        setName(r.name);
        const w = parseWidgets(r.widgets);
        const pgs = parsePages(r.pages, w, parseLayout(r.layout, w));
        setPages(pgs);
        pagesRef.current = pgs;
        setActivePageId(pgs[0].id);
        activePageIdRef.current = pgs[0].id;
        setWidgets(pgs[0].widgets);
        setLayout(pgs[0].layout);
        const cfgs = parseFilters(r.filters);
        setFilterConfigs(cfgs);
        setFilterState(defaultFilterState(cfgs));
        const ps = parseParams(r.filters);
        setParamConfigs(ps);
        paramConfigsRef.current = ps;
        setParamValues(defaultParamValues(ps));
        setParamRows(new Map());
        originalRef.current = r;
      })
      .catch((e) => {
        toast.error((e as Error).message);
        setRow("missing");
      });
  }, [dashboardId]);

  useEffect(() => loadDashboard(), [loadDashboard]);

  // ── New data while open (R576) ──────────────────────────────────────
  // Once a minute while the page is on screen, ask when the data last
  // changed; when it is newer than anything shown, take the new rows into
  // every page, and nothing else: unsaved edits, filters and drills stay.
  // A refresh this page is running itself is left to finish first.
  const loaded = row !== null && row !== "missing";
  const ownerId = loaded ? row.user_id : null;
  const pullNewData = useCallback(async () => {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    const me = sessionData.session?.user.id;
    if (!accessToken || !ownerId) return;
    const res = await biDashboardDataStamp({
      data: { access_token: accessToken, dashboard_id: dashboardId },
    });
    if (!res.ok) return;
    setLiveSchedule(res.stamp.schedule);
    if (refreshingRef.current) return;
    const shown = [
      ...pagesRef.current.flatMap((p) => (p.id === activePageIdRef.current ? [] : p.widgets)),
      ...widgetsRef.current,
    ];
    if (!hasNewerData(res.stamp.data_at, shown)) return;
    let results;
    let mask: string[] = [];
    if (me === ownerId) {
      results = await fetchWidgetResults(dashboardId);
    } else {
      // A grantee's rows come filtered and masked, as when the page opened.
      const shared = await biGetSharedWidgetResults({
        data: { access_token: accessToken, dashboard_id: dashboardId },
      });
      if (!shared.ok) return;
      results = shared.results;
      mask = shared.masked_columns;
    }
    if (refreshingRef.current) return;
    const took = new Set<string>();
    const take = (list: BiWidget[]): BiWidget[] => {
      const m = mergeNewerResults(list, results);
      if (m.changed.length === 0) return list;
      for (const id of m.changed) took.add(id);
      return mask.length ? (maskWidgets(m.widgets, mask) as BiWidget[]) : m.widgets;
    };
    const nextActive = take(widgetsRef.current);
    const nextPages = pagesRef.current.map((p) =>
      p.id === activePageIdRef.current
        ? { ...p, widgets: nextActive }
        : { ...p, widgets: take(p.widgets) },
    );
    pagesRef.current = nextPages;
    setPages(nextPages);
    if (nextActive !== widgetsRef.current) setWidgets(nextActive);
    // These rows came from the store: an autosave has nothing of them to send.
    // Only these: a widget this page refreshed itself still has its rows to send.
    markResultsSynced(
      dashboardId,
      nextPages.flatMap((p) => p.widgets).filter((w) => took.has(w.id)),
    );
  }, [dashboardId, ownerId]);
  useDataPoll(pullNewData, loaded);

  // Seed the snapshot throttle from the newest stored version so frequent
  // short sessions don't each mint a version.
  useEffect(() => {
    if (!isOwner) return;
    latestDashboardVersionAt(dashboardId)
      .then((t) => (lastSnapshotAt.current = t))
      .catch(() => (lastSnapshotAt.current = 0));
  }, [isOwner, dashboardId]);

  // Usage analytics: count each dashboard open once (owners and grantees
  // alike). Keyed by id — the route component is reused across param changes.
  const viewTouched = useRef<string | null>(null);
  useEffect(() => {
    if (viewTouched.current === dashboardId || row === null || row === "missing" || !user?.id)
      return;
    viewTouched.current = dashboardId;
    touchDashboardView(dashboardId);
  }, [row, user?.id, dashboardId]);
  useRecordOpened("dashboard", row !== null && row !== "missing" ? row.id : null);

  // Row-level security: viewers get the row filters attached to their IAM
  // grants (null = unrestricted). Applied to every widget snapshot before
  // rendering and to the filter options.
  const [rowFilters, setRowFilters] = useState<BiRowFilter[] | null>(null);
  // Viewers wait for their grant filters before any data renders, so
  // restricted rows never flash unfiltered while the query is in flight.
  const [filtersReady, setFiltersReady] = useState(false);
  useEffect(() => {
    setRowFilters(null); // never carry filters across dashboards
    setFiltersReady(false);
    if (row === null || row === "missing" || !user?.id) return;
    if (row.user_id === user.id) return setFiltersReady(true);
    getMyDashboardRowFilters(dashboardId)
      .then((f) => {
        setRowFilters(f);
        setFiltersReady(true);
      })
      .catch(() => setFiltersReady(true));
  }, [row, user?.id, dashboardId]);

  // ── Load connected data sources (owner only) ────────────────────────
  useEffect(() => {
    if (!isOwner || !user?.id) return;
    (async () => {
      try {
        // The list only. A widget's query loads the datasets it names (R566).
        const tables = await listDatasets();
        setDatasets(tables);
        setDatasetsError(null);
        const [sem, mets] = await Promise.all([
          loadSemantics(tables.map((d) => d.id)),
          loadSavedMetrics(),
        ]);
        setSemantics(sem);
        setMetrics(mets);
      } catch (e) {
        toast.error(`Could not load local datasets: ${(e as Error).message}`);
        setDatasetsError((e as Error).message);
      }
      listPrepFlows()
        .then((fs) =>
          setPreparedTables(
            new Set(fs.map((f) => f.output_table_name).filter((n): n is string => Boolean(n))),
          ),
        )
        .catch(() => {});
    })();
  }, [isOwner, user?.id]);

  useEffect(() => {
    if (!isOwner || !token) return;
    listWarehousesFn({ data: { access_token: token } }).then((res) => {
      if (res.ok) setWarehouses(res.connections.filter((c) => c.is_active));
    });
  }, [isOwner, token, listWarehousesFn]);

  const ensureSchema = useCallback(
    (connId: string) => {
      setWhTables((s) => {
        if (s[connId] && s[connId] !== "error") return s;
        if (token) {
          fetchWarehouseSchema(token, connId)
            .then((tables) => setWhTables((cur) => ({ ...cur, [connId]: tables })))
            .catch((e) => {
              setWhTables((cur) => ({ ...cur, [connId]: "error" }));
              toast.error((e as Error).message);
            });
        }
        return { ...s, [connId]: "loading" };
      });
    },
    [token],
  );

  const recordBrowserFn = useServerFn(recordBrowserQuery);
  const runSql = useCallback(
    async (
      source: BiWidgetSource,
      rawSql: string,
      lake?: LakePin,
      /** The widget it runs for, so the query log says which (Query performance). */
      widgetId?: string,
    ): Promise<QueryResult> => {
      // {{parameters}} run at their defaults (R501): what a refresh stores.
      const ps = paramConfigsRef.current;
      const sql = substituteParams(rawSql, ps, defaultParamValues(ps));
      const forWidget = widgetId ? { dashboard_id: dashboardId, widget_id: widgetId } : undefined;
      if (source.kind === "warehouse") {
        if (!token) throw new Error("Not signed in");
        return runWarehouseQuery(token, source.connection_id, sql, lake, forWidget);
      }
      // NOT `runQuery` — that applies PLAYGROUND_ROW_CAP (50), which is a
      // preview cap for the workbench, not a widget cap. A widget snapshot is
      // governed by `widgetRowCap()` (500, raisable to 100k), and the SERVER's
      // scheduled refresh already uses that number. Running the two paths at
      // different caps meant a 364-day line chart drew 50 points here and 364
      // after a scheduled refresh — the same widget telling two stories, with
      // the browser's version ending the year 12x short of the real total.
      const t0 = performance.now();
      // A widget's run in the browser goes into its owner's query history,
      // as the server's refresh of it does; a builder preview does not.
      const record = (ok: boolean, extra: { rowCount?: number; error?: string }) => {
        if (!forWidget) return;
        void recordBrowserFn({
          data: {
            sql: sql.slice(0, 20_000),
            ok,
            error: extra.error?.slice(0, 2_000) ?? null,
            rowCount: extra.rowCount ?? null,
            durationMs: Math.round(performance.now() - t0),
            for: forWidget,
          },
        }).catch(() => {});
      };
      let res: Awaited<ReturnType<typeof runQueryUnlimited>>;
      try {
        res = await runQueryUnlimited(sql, widgetRowCap());
      } catch (e) {
        record(false, { error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
      record(true, { rowCount: res.total });
      return {
        columns: res.columns,
        rows: res.rows,
        row_count: res.rows.length,
        total_matched: res.total,
        capped: res.capped,
        duration_ms: Math.round(performance.now() - t0),
      };
    },
    [token, dashboardId, recordBrowserFn],
  );

  // Governed metric source for the builder: list models + run a metric
  // query, both under the caller's JWT — the same server functions the
  // Semantic Layer runner uses, so the builder can never answer differently.
  const runSemanticFn = useServerFn(semanticRunQuery);
  const listModelsFn = useServerFn(semanticListModels);
  const runMetricFn = runSemanticFn;
  const listMetricModels = useCallback(async () => {
    if (!token) throw new Error("Not signed in");
    const rows = (await listModelsFn({ data: { accessToken: token } })) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      name: String(r.name ?? ""),
      label: (r.label as string) ?? null,
      dimensions: Array.isArray(r.dimensions)
        ? (r.dimensions as Array<{ name: string; type?: string }>).map((d) => ({
            name: d.name,
            type: d.type,
          }))
        : [],
      metrics: Array.isArray(r.metrics)
        ? (
            r.metrics as Array<{ name: string; agg: string; format?: string; currency?: string }>
          ).map((m) => ({ name: m.name, agg: m.agg, format: m.format, currency: m.currency }))
        : [],
      // The server attaches viewer_policy to SHARED models with a restrictive
      // policy so consumers can disclose the scoping; dropping it here would
      // leave a grantee previewing scoped numbers with nothing saying so.
      scoped: Boolean(r.viewer_policy),
    }));
  }, [token, listModelsFn]);

  const runMetric = useCallback(
    async (query: SemanticQuery, lake?: LakePin, widgetId?: string) => {
      if (!token) throw new Error("Not signed in");
      const res = (await runMetricFn({
        data: {
          accessToken: token,
          query,
          ...(lake ? { lakePin: lake.pin ?? "new" } : {}),
          ...(widgetId ? { for: { dashboard_id: dashboardId, widget_id: widgetId } } : {}),
        },
      })) as {
        columns: string[];
        rows: Record<string, unknown>[];
        sql: string;
        truncated?: boolean;
        rollup?: string;
        access_note?: string;
        lake_pin?: string;
      };
      if (lake && typeof res.lake_pin === "string") lake.pin = res.lake_pin;
      return res;
    },
    [token, runMetricFn, dashboardId],
  );

  const ctx: BiDataContext = useMemo(
    () => ({
      userId: user?.id ?? null,
      datasets,
      datasetsError,
      preparedTables,
      model: biModel,
      onModelChange: setBiModel,
      semantics,
      metrics,
      warehouses,
      whTables,
      ensureSchema,
      runSql,
      params: paramConfigs,
      listMetricModels,
      runMetric,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      user?.id,
      datasets,
      datasetsError,
      preparedTables,
      biModel,
      semantics,
      metrics,
      warehouses,
      whTables,
      ensureSchema,
      runSql,
      paramConfigs,
      listMetricModels,
      runMetric,
    ],
  );

  // ── Persistence (debounced autosave) ────────────────────────────────
  // Write the whole `pages` array; also mirror page 1 into the legacy
  // widgets/layout columns so older readers keep working.
  // Writes these pages, and clears what is owed if they are still the latest.
  const writePages = useCallback(
    async (nextPages: BiPage[]) => {
      // Data first, then the definition: updateDashboard strips rows from
      // the document, so the results store is where a reload will find them.
      // Sync failures don't block the save — the fallback is stale data, and
      // the next refresh repairs it.
      void syncWidgetResults(
        dashboardId,
        nextPages.flatMap((p) => p.widgets),
      ).catch(() => {});
      await commitPatch({
        pages: nextPages as unknown as Json,
        widgets: (nextPages[0]?.widgets ?? []) as unknown as Json,
        layout: (nextPages[0]?.layout ?? []) as unknown as Json,
      });
      if (owedPagesRef.current === nextPages) owedPagesRef.current = null;
      syncOwed();
      setSaveState("saved");
      maybeAutoSnapshot();
    },
    [commitPatch, maybeAutoSnapshot, dashboardId, syncOwed],
  );

  const savePages = useCallback(
    (nextPages: BiPage[]) => {
      if (readOnly || conflictRef.current) return;
      owedPagesRef.current = nextPages;
      syncOwed();
      setSaveState("saving");
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        writePages(nextPages).catch(onSaveError);
      }, 700);
    },
    [readOnly, writePages, onSaveError, syncOwed],
  );

  // Saves whatever is owed now: for a link taken inside the 700 ms, or after
  // a save that failed. Resolves null once saved, else why it was not.
  const saveNow = useCallback(async (): Promise<string | null> => {
    if (conflictRef.current) return "this dashboard was changed in another session";
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    try {
      const owedPages = owedPagesRef.current;
      if (owedPages) await writePages(owedPages);
      const owedFilters = owedFiltersRef.current;
      if (owedFilters) {
        await commitPatch({ filters: owedFilters as unknown as Json });
        if (owedFiltersRef.current === owedFilters) owedFiltersRef.current = null;
        syncOwed();
      }
      return null;
    } catch (e) {
      onSaveError(e);
      return saveFailureText(e);
    }
  }, [writePages, commitPatch, onSaveError, syncOwed]);

  // FOUND IN R281: a closed tab inside the 700 ms, or any way out after
  // "Save failed", dropped the edit without a question.
  useSaveBeforeLeave({
    unsaved: owed && !readOnly,
    saveNow,
    name: row !== null && row !== "missing" ? row.name : "",
  });

  const persist = useCallback(
    (nextWidgets: BiWidget[], nextLayout: BiLayoutItem[]) => {
      setWidgets(nextWidgets);
      setLayout(nextLayout);
      const nextPages = pagesRef.current.map((p) =>
        p.id === activePageIdRef.current ? { ...p, widgets: nextWidgets, layout: nextLayout } : p,
      );
      setPages(nextPages);
      pagesRef.current = nextPages;
      savePages(nextPages);
    },
    [savePages],
  );

  // Capture the active page's live edits back into the pages array.
  const captureActivePage = useCallback(
    (): BiPage[] =>
      pagesRef.current.map((p) =>
        p.id === activePageIdRef.current ? { ...p, widgets, layout } : p,
      ),
    [widgets, layout],
  );

  const switchPage = useCallback(
    // `carry` (R503): a click on another page that opens this one, filtered
    // to what was clicked. A tab or a page link opens it unfiltered.
    (targetId: string, carry: BiCrossFilter = null) => {
      if (targetId === activePageIdRef.current) return;
      const captured = captureActivePage();
      const target = captured.find((p) => p.id === targetId);
      if (!target) return;
      setPages(captured);
      pagesRef.current = captured;
      setActivePageId(targetId);
      activePageIdRef.current = targetId;
      setWidgets(target.widgets);
      setLayout(target.layout);
      setCrossFilter(carry);
      setPane(null);
    },
    [captureActivePage],
  );

  const addPage = useCallback(() => {
    if (readOnly) return;
    const np = makeEmptyPage(`Page ${pagesRef.current.length + 1}`);
    const nextPages = [...captureActivePage(), np];
    setPages(nextPages);
    pagesRef.current = nextPages;
    setActivePageId(np.id);
    activePageIdRef.current = np.id;
    setWidgets([]);
    setLayout([]);
    setCrossFilter(null);
    setPane(null);
    savePages(nextPages);
  }, [readOnly, captureActivePage, savePages]);

  const renamePage = useCallback(
    (id: string, nextName: string) => {
      const nm = nextName.trim();
      if (readOnly || !nm) return;
      const nextPages = captureActivePage().map((p) => (p.id === id ? { ...p, name: nm } : p));
      setPages(nextPages);
      pagesRef.current = nextPages;
      savePages(nextPages);
    },
    [readOnly, captureActivePage, savePages],
  );

  const deletePage = useCallback(
    (id: string) => {
      if (readOnly || pagesRef.current.length <= 1) return;
      const captured = captureActivePage();
      const idx = captured.findIndex((p) => p.id === id);
      const nextPages = captured.filter((p) => p.id !== id);
      setPages(nextPages);
      pagesRef.current = nextPages;
      if (id === activePageIdRef.current) {
        const fallback = nextPages[Math.max(0, idx - 1)];
        setActivePageId(fallback.id);
        activePageIdRef.current = fallback.id;
        setWidgets(fallback.widgets);
        setLayout(fallback.layout);
        setCrossFilter(null);
        setPane(null);
      }
      savePages(nextPages);
    },
    [readOnly, captureActivePage, savePages],
  );

  function persistFilterColumn(nextFilters: BiFilterConfig[], nextParams: BiParamConfig[]) {
    if (readOnly || conflictRef.current) return;
    // The whole saved list: the filters, then the parameters (R501).
    const next = joinFiltersColumn(nextFilters, nextParams);
    owedFiltersRef.current = next;
    syncOwed();
    setSaveState("saving");
    commitPatch({ filters: next as unknown as Json })
      .then(() => {
        if (owedFiltersRef.current === next) owedFiltersRef.current = null;
        syncOwed();
        setSaveState("saved");
      })
      .catch(onSaveError);
  }

  function persistFilterConfigs(next: BiFilterConfig[]) {
    setFilterConfigs(next);
    persistFilterColumn(next, paramConfigsRef.current);
  }

  /** Parameters changed in the filter bar (R501): save, and keep valid picks. */
  function persistParams(next: BiParamConfig[]) {
    setParamConfigs(next);
    paramConfigsRef.current = next;
    setParamValues((cur) => resolveParamValues(next, cur));
    persistFilterColumn(filterConfigs, next);
  }

  async function saveName() {
    if (row === null || row === "missing" || readOnly) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === row.name) return setName(row.name);
    try {
      await commitPatch({ name: trimmed });
      setRow({ ...row, name: trimmed });
    } catch (e) {
      if (e instanceof DashboardConflictError) return onSaveError(e);
      toast.error((e as Error).message);
      setName(row.name);
    }
  }

  // ── Widget operations ───────────────────────────────────────────────
  const addWidget = (w: BiWidget) => persist([...widgets, w], addWidgetToLayout(layout, w));

  const replaceWidget = (w: BiWidget) =>
    persist(
      widgets.map((x) => (x.id === w.id ? w : x)),
      layout,
    );

  // ── A faster version of a widget's SQL (Query performance) ──────────
  // Replacing it may need its page opened first, then a render before the
  // widget can be replaced, then another before it can be refreshed with
  // its new SQL; the steps ride the widgets' state through one effect.
  // `then`: what to say once the widget has re-run. Said after the refresh,
  // not before it: the refresh's own message covered the Undo (found on 8080).
  const fasterRef = useRef<{
    widgetId: string;
    sql: string;
    stage: "replace" | "refresh";
    then: () => void;
  } | null>(null);
  const [fasterTick, setFasterTick] = useState(0);
  const latestActions = useRef({ replaceWidget, refreshAll });
  latestActions.current = { replaceWidget, refreshAll };
  useEffect(() => {
    const f = fasterRef.current;
    if (!f) return;
    const w = widgets.find((x) => x.id === f.widgetId);
    if (!w) return; // its page is still opening
    if (f.stage === "replace") {
      fasterRef.current = { ...f, stage: "refresh" };
      if (w.sql !== f.sql) latestActions.current.replaceWidget({ ...w, sql: f.sql });
      else setFasterTick((t) => t + 1);
      return;
    }
    if (w.sql === f.sql) {
      fasterRef.current = null;
      void latestActions.current.refreshAll(f.widgetId).finally(f.then);
    }
  }, [widgets, fasterTick]);

  /** Put `sql` in a widget, on whichever page it is, re-run it, then `then`. */
  const setWidgetSql = (widgetId: string, sql: string, then: () => void) => {
    const page = pagesRef.current.find((p) =>
      p.id === activePageIdRef.current
        ? widgetsRef.current.some((w) => w.id === widgetId)
        : p.widgets.some((w) => w.id === widgetId),
    );
    if (!page) throw new Error("That widget is not on the dashboard any more.");
    fasterRef.current = { widgetId, sql, stage: "replace", then };
    if (page.id !== activePageIdRef.current) switchPage(page.id);
    setFasterTick((t) => t + 1);
  };

  /**
   * Use a checked faster version of a widget's SQL: a version of the
   * dashboard is saved first, so History (or Undo here) brings the old SQL
   * back.
   */
  const adoptFasterSql = async (widgetId: string, sql: string) => {
    const live = liveRowRef.current;
    const old =
      widgetsRef.current.find((w) => w.id === widgetId) ??
      pagesRef.current.flatMap((p) => p.widgets).find((w) => w.id === widgetId);
    if (!live || !old?.sql) throw new Error("That widget is not on the dashboard any more.");
    const title = shownTitle(old.title) || "The widget";
    await saveDashboardVersion(live, `Before the faster query for ${title}`);
    const oldSql = old.sql;
    setWidgetSql(widgetId, sql, () =>
      toast.success(`${title} now runs the faster query`, {
        description: "A version was saved first: History brings the old SQL back too.",
        duration: 15_000,
        action: {
          label: "Undo",
          onClick: () =>
            setWidgetSql(widgetId, oldSql, () =>
              toast.success(`${title} runs its earlier SQL again`),
            ),
        },
      }),
    );
  };

  /**
   * The widgets Query performance lists: every page's, as the dashboard titles
   * them. Called from the JSX, never during the body above it: shownTitle
   * reads viewCtx, declared further down (calling it here crashed the page).
   */
  const perfWidgets = (): PanelWidget[] =>
    (pages.length > 1
      ? pages.flatMap((p) =>
          (p.id === activePageId ? widgets : p.widgets).map((w) => ({ w, page: p.name })),
        )
      : widgets.map((w) => ({ w, page: null as string | null }))
    )
      .filter(({ w }) => w.kind === "chart")
      .map(({ w, page }) => ({
        id: w.id,
        title: shownTitle(w.title) || "Untitled widget",
        sql: w.sql ?? null,
        sourceKind: w.source?.kind ?? "local",
        page,
      }));

  const removeWidget = (id: string) =>
    persist(
      widgets.filter((w) => w.id !== id),
      layout.filter((l) => l.i !== id),
    );

  // Toggle a warehouse widget between Import (snapshot) and Direct query (live).
  // Use the ORIGINAL stored widget (widgetById may have swapped in live rows),
  // so switching mode never overwrites the saved snapshot.
  // Move a widget's aggregation between SQL and the browser.
  //
  // Turning it ON clears `truncated` and the stale snapshot rows: the old rows
  // are a capped raw extract whose client-side totals are exactly the partial
  // sums we are fixing, so leaving them on screen until the next refresh would
  // keep showing the wrong number under a badge that now says it is fine.
  function toggleAggPushdown(w: BiWidget) {
    const orig = widgets.find((x) => x.id === w.id) ?? w;
    const on = !orig.agg_pushdown;
    replaceWidget({
      ...orig,
      agg_pushdown: on,
      ...(on ? { rows: [], truncated: false } : {}),
    });
    toast.success(
      on
        ? "Aggregating in SQL — refresh the widget to load complete totals."
        : "Aggregating in the browser — refresh to reload the row snapshot.",
    );
  }

  function setWidgetQueryMode(w: BiWidget, mode: "import" | "direct") {
    const orig = widgets.find((x) => x.id === w.id) ?? w;
    replaceWidget({ ...orig, query_mode: mode });
    setDirectRows((prev) => {
      const next = new Map(prev);
      next.delete(w.id);
      return next;
    });
    toast.success(
      mode === "direct"
        ? "Direct query on — live data from the warehouse"
        : "Using the in-memory engine (cached snapshot)",
    );
  }

  const duplicateWidget = (id: string) => {
    const src = widgets.find((w) => w.id === id);
    if (!src) return;
    const copy: BiWidget = { ...src, id: crypto.randomUUID(), title: `${src.title} (copy)` };
    persist([...widgets, copy], addWidgetToLayout(layout, copy));
  };

  // ── Per-widget parameter overrides (semantic widgets) ────────────────────
  // The keys are the ones pinned when the widget was added; editing a value
  // RE-RUNS the governed query with the new overrides, so the stored SQL,
  // rows and the pinned params can never disagree with each other.
  const [paramsWidget, setParamsWidget] = useState<BiWidget | null>(null);
  const [paramsDraft, setParamsDraft] = useState<Record<string, string>>({});
  const [paramsBusy, setParamsBusy] = useState(false);

  const openWidgetParams = (w: BiWidget) => {
    if (w.source?.kind !== "semantic" || !w.source.params) return;
    setParamsDraft(
      Object.fromEntries(Object.entries(w.source.params).map(([k, v]) => [k, String(v)])),
    );
    setParamsWidget(w);
  };

  const saveWidgetParams = async () => {
    const w = paramsWidget;
    if (!w || w.source?.kind !== "semantic" || !token) return;
    const orig = widgets.find((x) => x.id === w.id) ?? w;
    if (orig.source?.kind !== "semantic") return;
    const prior = orig.source.params ?? {};
    // Keep each pinned key's declared type: a value that was a number stays
    // numeric, so the compiler's number-parameter check still holds.
    const params: Record<string, string | number> = {};
    for (const [k, was] of Object.entries(prior)) {
      const raw = (paramsDraft[k] ?? "").trim();
      if (raw === "") return toast.error(`"${k}" needs a value — it is pinned on this widget`);
      if (typeof was === "number") {
        const n = Number(raw);
        if (!Number.isFinite(n)) return toast.error(`"${k}" must be a number`);
        params[k] = n;
      } else {
        params[k] = raw;
      }
    }
    setParamsBusy(true);
    try {
      const res = (await runSemanticFn({
        data: {
          accessToken: token,
          query: {
            model: orig.source.model,
            metrics: orig.source.metrics ?? [],
            dimensions: orig.source.dimensions ?? [],
            grains: orig.source.grains,
            filters: orig.source.filters,
            compare: orig.source.compare,
            params,
            // The widget's own cap, not 100: the scheduled refresh keeps up to
            // widgetRowCap() rows, and a parameter change must not quietly
            // shrink the widget to a tenth of that.
            limit: widgetRowCap(),
          },
        },
      })) as {
        columns: string[];
        rows: Record<string, unknown>[];
        sql: string;
        truncated?: boolean;
      };
      replaceWidget({
        ...orig,
        source: { ...orig.source, params },
        sql: res.sql,
        columns: res.columns,
        rows: snapshotRows(res.rows),
        // The runner says whether it cut the result; before, this re-run
        // kept whatever `truncated` the widget had, over rows it had just
        // replaced.
        truncated: res.truncated ?? false,
        refreshed_at: new Date().toISOString(),
      });
      setParamsWidget(null);
      toast.success("Parameters updated — the widget re-ran with the new values");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Query failed");
    } finally {
      setParamsBusy(false);
    }
  };

  // `onlyId` refreshes one widget, from its menu (R576).
  async function refreshAll(onlyId?: string) {
    const chartWidgets = widgets.filter(
      (w) =>
        w.kind === "chart" &&
        (w.sql || w.source?.kind === "semantic") &&
        (onlyId === undefined || w.id === onlyId),
    );
    if (chartWidgets.length === 0) return toast.info("No chart widgets to refresh");
    setRefreshing(true);
    let failures = 0;
    const next = [...widgets];
    // One moment of the lake for the whole refresh (R578): the first lake
    // query is answered at the snapshot then current, and the rest read it.
    const lake: LakePin = { pin: null };
    for (const w of chartWidgets) {
      try {
        // A governed metric re-runs its query against the model as it is now
        // (R579), as the scheduled refresh does; the SQL it was compiled to
        // once is only a record of that run.
        const metric =
          w.source?.kind === "semantic"
            ? await runMetric(metricWidgetQuery(w.source, widgetRowCap()), lake, w.id)
            : null;
        const res: Pick<QueryResult, "columns" | "rows" | "capped"> = metric
          ? { columns: metric.columns, rows: metric.rows, capped: metric.truncated ?? false }
          : await runSql(w.source ?? { kind: "local" }, w.sql!, lake, w.id);
        const idx = next.findIndex((x) => x.id === w.id);
        const rows = snapshotRows(res.rows);
        const capped = res.capped || res.rows.length > widgetRowCap();
        // Same restatement the scheduled refresh does. Both paths replace the
        // rows, so both have to re-check whatever sentence was counting them —
        // one of the two doing it would just make the widget's caveat depend
        // on which button the owner pressed.
        const restated = restateWidgetNote({
          title: next[idx].title,
          sql: metric?.sql ?? w.sql,
          chart: next[idx].chart,
          reconcile_note: next[idx].reconcile_note,
          rows,
          truncated: capped,
        });
        // Same check the scheduled refresh runs, for the same reason both run
        // the note restatement: a caveat that depends on which button was
        // pressed is not a caveat.
        const staleProse = restateWidgetNarrative({
          narrative: next[idx].narrative,
          columns: res.columns,
          rows,
          truncated: capped,
        });
        next[idx] = {
          ...next[idx],
          ...(restated ? { title: restated.title, reconcile_note: restated.reconcile_note } : {}),
          ...(staleProse ? { narrative: undefined } : {}),
          ...(metric ? { sql: metric.sql } : {}),
          columns: res.columns,
          rows,
          // Carry the engine's own verdict. Refreshing used to clear nothing
          // and set nothing, so a widget that came back capped was stored as
          // complete and lost its badge.
          truncated: capped,
          refreshed_at: new Date().toISOString(),
        };
      } catch (e) {
        failures++;
        toast.error(`"${shownTitle(w.title)}": ${(e as Error).message}`);
      }
    }
    persist(next, layout);
    setRefreshing(false);
    if (failures === 0) {
      toast.success(
        onlyId === undefined
          ? "All widget data refreshed"
          : `Refreshed "${shownTitle(chartWidgets[0].title)}"`,
      );
    }
  }

  function editWidget(w: BiWidget) {
    if (w.source?.kind === "semantic") {
      toast.info("This widget is backed by a governed metric — edit it in the Semantic Layer.");
      return;
    }
    if (w.kind === "text") {
      setTextInitial(w);
      setTextOpen(true);
    } else {
      setBuilderInitial(w);
      setPane("build");
    }
  }

  /** Generate an AI insight card and place it directly below the visual. */
  async function addInsight(w: BiWidget) {
    if (!w.rows || w.rows.length === 0) {
      return toast.error("No data snapshot — run or refresh this widget first");
    }
    setInsightBusyId(w.id);
    try {
      const insight = await generateWidgetInsight({
        title: shownTitle(w.title),
        sql: w.sql,
        columns: w.columns ?? [],
        rows: w.rows,
        // Without this the card cannot tell a whole result from the first
        // page of one, and says "the total" about a prefix.
        truncated: w.truncated,
        model: biModel ?? undefined,
      });
      const widget: BiWidget = {
        id: crypto.randomUUID(),
        kind: "text",
        title: `Insight — ${w.title}`,
        text: insight,
      };
      const anchor = layout.find((l) => l.i === w.id);
      let nextLayout: BiLayoutItem[];
      if (anchor) {
        const item: BiLayoutItem = {
          i: widget.id,
          x: anchor.x,
          y: anchor.y + anchor.h,
          w: anchor.w,
          h: 3,
        };
        nextLayout = compactLayout(pushDown([...layout, item], item));
      } else {
        nextLayout = addWidgetToLayout(layout, widget);
      }
      persist([...widgets, widget], nextLayout);
      toast.success("AI insight added below the visual");
    } catch (e) {
      toast.error(`Insight failed: ${(e as Error).message}`);
    } finally {
      setInsightBusyId(null);
    }
  }

  function downloadWidgetCsv(w: BiWidget) {
    // Uses the shared writer in lib/exportData rather than a local one. The
    // copy that used to live here had drifted three ways: it did not escape
    // the HEADER row at all, its escape test was /[",\n]/ and so missed a bare
    // carriage return, and it had no guard against spreadsheet formula
    // injection. A second implementation of an escaper is a second set of
    // holes, and this one had them.
    downloadCsv(
      w.columns ?? [],
      w.rows ?? [],
      `${shownTitle(w.title).replace(/[^\w-]+/g, "_") || "widget"}.csv`,
    );
  }

  async function downloadWidgetPng(w: BiWidget) {
    const el = gridWrapRef.current?.querySelector(
      `[data-widget-id="${w.id}"]`,
    ) as HTMLElement | null;
    if (!el) return toast.error("Widget not found on the grid");
    const { default: html2canvas } = await import("html2canvas-pro");
    const canvas = await html2canvas(el, { backgroundColor: null, scale: 2, logging: false });
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${shownTitle(w.title).replace(/[^\w-]+/g, "_") || "widget"}.png`;
    a.click();
  }

  async function handleExport() {
    if (row === null || row === "missing" || !gridWrapRef.current) return;
    setExporting(true);
    // Snapshot every page (with the active page's live edits) so the export
    // loop can render each in turn without capturing/mutating state.
    const restore = { id: activePageId, widgets, layout };
    const exportPages: BiPage[] = pages.map((p) =>
      p.id === activePageId ? { ...p, widgets, layout } : p,
    );
    try {
      await exportDashboardPdf({
        title: row.name,
        description: row.description,
        pageCount: exportPages.length,
        preparePage: async (i) => {
          const pg = exportPages[i];
          // Make this page the live grid, then let it (and its charts) render.
          setActivePageId(pg.id);
          activePageIdRef.current = pg.id;
          setWidgets(pg.widgets);
          setLayout(pg.layout);
          await new Promise((r) => setTimeout(r, 550));
          if (!gridWrapRef.current) throw new Error("Dashboard grid isn't ready");
          return {
            container: gridWrapRef.current,
            name: exportPages.length > 1 ? pg.name : undefined,
          };
        },
      });
      toast.success("PDF downloaded");
    } catch (e) {
      toast.error(`Export failed: ${(e as Error).message}`);
    } finally {
      // Restore the page the user was on (with its live edits).
      setActivePageId(restore.id);
      activePageIdRef.current = restore.id;
      setWidgets(restore.widgets);
      setLayout(restore.layout);
      setExporting(false);
    }
  }

  // Live "Direct query" widgets: re-run against the warehouse (server-side, as
  // the dashboard owner) whenever the direct widgets or the filters change.
  // Import widgets keep their snapshot. This route only ever renders for an
  // authenticated owner/grantee — public share/embed routes render snapshots.
  // NOTE: this hook must stay above the early returns below so it runs on every
  // render (Rules of Hooks).
  const directWidgetIds = widgets
    .filter((w) => w.query_mode === "direct" && w.source?.kind === "warehouse" && w.sql)
    .map((w) => w.id);
  const activeDirectFilters = toDirectFilters(filterConfigs, filterState);
  const directSig = JSON.stringify([
    directWidgetIds,
    activeDirectFilters,
    crossFilter,
    paramValues,
  ]);
  useEffect(() => {
    if (!token || directWidgetIds.length === 0) return;
    let cancelled = false;
    setDirectRows((prev) => {
      const next = new Map(prev);
      for (const id of directWidgetIds) if (!next.has(id)) next.set(id, "loading");
      return next;
    });
    void Promise.all(
      directWidgetIds.map(async (id) => {
        const perWidget: DirectFilter[] =
          crossFilter && crossFilter.widgetId !== id
            ? [
                ...activeDirectFilters,
                { column: crossFilter.column, kind: "select", values: [crossFilter.value] },
              ]
            : activeDirectFilters;
        try {
          const res = await runBiDirectQuery(token, {
            dashboardId,
            widgetId: id,
            filters: perWidget,
            // The server checks each value against the saved definitions.
            params: paramValues,
          });
          if (!cancelled) {
            setDirectRows((prev) =>
              new Map(prev).set(id, {
                columns: res.columns,
                rows: res.rows,
                truncated: res.capped,
                sig: directSig,
              }),
            );
          }
        } catch {
          if (!cancelled) setDirectRows((prev) => new Map(prev).set(id, "error"));
        }
      }),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directSig, token, dashboardId]);

  // Import widgets that read a parameter (R501): re-run with the picked values
  // and shown over the saved snapshot; at the defaults the snapshot is the
  // answer. Only the owner can run the query this way — a viewer's picks reach
  // the data through Direct-query widgets, which the server re-runs as the
  // owner (the effect above).
  const paramWidgetIds = widgets
    .filter(
      (w) =>
        w.kind === "chart" && w.sql && w.query_mode !== "direct" && usesParams(w.sql, paramConfigs),
    )
    .map((w) => w.id);
  const paramSig = JSON.stringify([paramWidgetIds, paramValues]);
  useEffect(() => {
    if (paramWidgetIds.length === 0) return;
    let cancelled = false;
    const targets = widgets.filter((w) => paramWidgetIds.includes(w.id));
    const atDefault = targets
      .filter((w) => atDefaults(w.sql, paramConfigs, paramValues))
      .map((w) => w.id);
    if (atDefault.length > 0) {
      setParamRows((prev) => {
        const next = new Map(prev);
        for (const id of atDefault) next.delete(id);
        return next;
      });
    }
    const toRun = targets.filter((w) => !atDefault.includes(w.id));
    if (toRun.length === 0 || readOnly) return;
    setParamBusy(true);
    void Promise.all(
      toRun.map(async (w) => {
        try {
          const res = await runSql(
            w.source ?? { kind: "local" },
            substituteParams(w.sql!, paramConfigs, paramValues),
            undefined,
            w.id,
          );
          if (!cancelled) {
            setParamRows((prev) =>
              new Map(prev).set(w.id, {
                columns: res.columns,
                rows: snapshotRows(res.rows),
                truncated: res.capped || res.rows.length > widgetRowCap(),
              }),
            );
          }
        } catch (e) {
          if (!cancelled) toast.error(`"${shownTitle(w.title)}": ${(e as Error).message}`);
        }
      }),
    ).finally(() => {
      if (!cancelled) setParamBusy(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramSig]);

  // ── Render ──────────────────────────────────────────────────────────
  if (row === null) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (row === "missing") {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-16 text-center">
        <BarChart3 className="h-10 w-10 text-muted-foreground" />
        <p className="font-medium">
          This BI project doesn&apos;t exist or you don&apos;t have access.
        </p>
        <Button asChild variant="secondary">
          <Link to="/bi">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Back to BI Workspace
          </Link>
        </Button>
      </div>
    );
  }

  // Grant row filters must be resolved before a viewer sees any data.
  if (readOnly && !filtersReady) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  // Mandatory grant row filters first (viewers can't clear them), then
  // dashboard filters + the cross-filter. securedWidgets also feeds the
  // filter bar, so restricted rows never reach the viewer's UI.
  const securedWidgets = rowFilters
    ? widgets.map((w) =>
        w.kind === "chart" && (w.rows?.length ?? 0) > 0
          ? { ...w, rows: applyRowFilters(w.rows ?? [], rowFilters) }
          : w,
      )
    : widgets;
  const widgetById = new Map(
    securedWidgets.map((w) => {
      // Direct-query widget: prefer the live, server-filtered warehouse result;
      // fall back to the snapshot while it loads or if the live query errored.
      if (w.query_mode === "direct" && w.source?.kind === "warehouse" && w.sql) {
        const live = directRows.get(w.id);
        if (live && live !== "loading" && live !== "error") {
          // Carry truncation through so a live result that hit the row ceiling
          // gets the same "Partial" badge a capped snapshot does — and derive
          // the two SENTENCES from the live rows rather than the snapshot's.
          // A direct widget draws a result its stored rows know nothing about,
          // so the refresh-time restatements never reach it: the card could
          // read "The data has 3 rows, not 5." above five live bars.
          return [w.id, widgetForLiveResult(w, live)] as const;
        }
        // Until then, the snapshot narrowed in the browser as an Import widget
        // is (R503): a detail page opened by a click used to draw every
        // station's rows under a title naming one, for as long as the query ran.
        return [
          w.id,
          w.kind === "chart" && (w.rows?.length ?? 0) > 0
            ? { ...w, rows: filterWidgetRows(w, filterConfigs, filterState, crossFilter) }
            : w,
        ] as const;
      }
      // Re-run for picked parameter values (R501), over the saved snapshot.
      const picked = paramRows.get(w.id);
      const base = picked
        ? { ...w, columns: picked.columns, rows: picked.rows, truncated: picked.truncated }
        : w;
      return [
        w.id,
        base.kind === "chart" && (base.rows?.length ?? 0) > 0
          ? { ...base, rows: filterWidgetRows(base, filterConfigs, filterState, crossFilter) }
          : base,
      ] as const;
    }),
  );
  // Live widgets still waiting on a query for what is picked now (R503).
  const busyIds = new Set(
    directWidgetIds.filter((id) => {
      if (!token) return false;
      const live = directRows.get(id);
      return (
        live === undefined || live === "loading" || (live !== "error" && live.sig !== directSig)
      );
    }),
  );

  // A click filters this page, unless the widget says otherwise (R503): open
  // another page filtered to the value, or open a link built from it. A page
  // that has since been deleted falls back to filtering this one.
  const handleElementClick = (widgetId: string) => (column: string, value: string) => {
    const out = resolveClick(
      widgets.find((x) => x.id === widgetId)?.clickAction,
      value,
      pagesRef.current,
      activePageIdRef.current,
    );
    if (out.kind === "none") return;
    if (out.kind === "url") {
      window.open(out.href, "_blank", "noopener,noreferrer");
      return;
    }
    if (out.kind === "page") {
      switchPage(out.pageId, { widgetId, column, value });
      return;
    }
    setCrossFilter((prev) =>
      prev && prev.column === column && prev.value === value ? null : { widgetId, column, value },
    );
  };

  // What titles and text fill in, and where a #page= link goes (R503).
  const viewCtx = {
    params: paramConfigs,
    values: paramValues,
    selected: crossFilter?.value ?? null,
    openPage: (href: string) => {
      const all = pagesRef.current;
      const i = pageIndexFor(all, href);
      if (i < 0) {
        toast.error("This dashboard has no page by that name");
        return false;
      }
      switchPage(all[i].id);
      return true;
    },
    // The owner is told how to set up what a visual lacks, such as streets.
    canEdit: !readOnly,
  };
  // A title as people see it, tokens filled, for labels, toasts, dialogs and
  // file names. What is saved keeps its tokens.
  function shownTitle(t: string | undefined): string {
    return fillTextTokens(t ?? "", viewCtx);
  }

  // What Controls visuals read and set (R501).
  const paramCtx = {
    params: paramConfigs,
    values: paramValues,
    setValue: (name: string, v: string) => setParamValues((cur) => ({ ...cur, [name]: v })),
    busy: paramBusy,
  };

  return (
    <BiParamContext.Provider value={paramCtx}>
      <BiViewContext.Provider value={viewCtx}>
        {/* Bounded to the viewport (same pattern as /data-sql) so the canvas and
        the builder pane scroll independently instead of the whole page. */}
        <div className="flex h-canvas flex-col overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-background px-3 py-2.5">
            <Button
              asChild
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground"
              title="Back to BI Workspace"
            >
              <Link to="/bi">
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="flex min-w-0 items-center gap-2">
              <Link
                to="/bi"
                className="hidden shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground sm:block"
              >
                BI Workspace
              </Link>
              <span className="hidden text-xs text-muted-foreground/50 sm:block">/</span>
              {readOnly ? (
                <h1 className="min-w-0 truncate text-[15px] font-semibold">{row.name}</h1>
              ) : (
                <Input
                  aria-label="Dashboard name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => void saveName()}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  className="h-8 min-w-[10rem] max-w-[32rem] rounded-md border-transparent bg-transparent px-2 text-[15px] font-semibold shadow-none [field-sizing:content] hover:bg-muted/60 focus:bg-background focus-visible:border-border md:text-[15px]"
                />
              )}
              <StarButton kind="dashboard" id={row.id} name={row.name} />
            </div>
            {row.published && (
              <Badge className="gap-1 border-0 bg-emerald-500/15 text-[10px] font-medium text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400">
                <Globe className="h-2.5 w-2.5" /> Published
              </Badge>
            )}
            {readOnly && (
              <Badge variant="outline" className="text-[10px] font-medium">
                Read-only
              </Badge>
            )}
            {readOnly && rowFilters && (
              <Badge
                className="gap-1 border-0 bg-sky-500/15 text-[10px] font-medium text-sky-600 hover:bg-sky-500/15 dark:text-sky-400"
                title={`Your administrator limited this view to: ${rowFilters
                  .map((f) => `${f.column} ∈ ${f.values.join(", ")}`)
                  .join(" · ")}`}
              >
                <ShieldCheck className="h-2.5 w-2.5" /> Filtered view
              </Badge>
            )}

            {/*
          WRAPS. The row around this already wraps, but that never helped: this
          group was one atomic flex item, so twelve buttons formed a single
          unbreakable line that simply overflowed the viewport. Measured at
          1000px wide, five actions were unreachable — Scan, Theme, History,
          Export PDF and Publish & share — which meant a dashboard could not be
          published at all on a laptop, with nothing on screen saying why.
          Since 2026-12-17 the title bar holds only the status and the two
          whole-dashboard actions; the rest is the toolbar under it.
        */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
              {/* R576: how old the data is, moving, and how often it refreshes. */}
              <BiDataFreshness
                className="mr-2"
                widgets={[
                  ...pages.flatMap((p) => (p.id === activePageId ? [] : p.widgets)),
                  ...widgets,
                ].filter((w) => w.kind === "chart" && w.sql)}
                schedule={liveSchedule}
              />
              {!readOnly && (
                <span
                  className="mr-2 flex items-center gap-1.5 text-[11px] text-muted-foreground"
                  title="Changes save automatically"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      saveState === "saving" || (saveState === "saved" && owed)
                        ? "animate-pulse bg-amber-500"
                        : saveState === "error" || saveState === "conflict"
                          ? "bg-destructive"
                          : "bg-emerald-500"
                    }`}
                  />
                  {saveState === "saving" || (saveState === "saved" && owed)
                    ? "Saving"
                    : saveState === "conflict"
                      ? "Changed elsewhere — reload"
                      : saveState === "error"
                        ? "Save failed"
                        : "Saved"}
                </span>
              )}
              {!readOnly && (
                <>
                  {/* The two controls that act on the WHOLE dashboard, kept
                  together and away from the per-widget actions below. */}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 px-3 text-xs"
                    onClick={() => setGenerateOpen(true)}
                    title="Generate a whole dashboard from a goal with AI"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-primary" /> Generate entire dashboard
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 gap-1.5 px-3 text-xs"
                    onClick={() => setPublishOpen(true)}
                  >
                    <Share2 className="h-3.5 w-3.5" /> Publish &amp; share
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* The toolbar (2026-12-17): one bar, its controls in groups — what
              goes on the page, the data behind it, how it looks — then Export. */}
          <Toolbar label="Dashboard" className="border-b border-border bg-card px-2">
            {!readOnly && (
              <>
                <ToolbarButton
                  onClick={() => {
                    setBuilderInitial(null);
                    setPane("build");
                  }}
                >
                  <Plus /> Chart
                </ToolbarButton>
                <ToolbarButton onClick={() => setPane("ai")}>
                  <Sparkles className="text-primary" /> AI analyst
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => {
                    setTextInitial(null);
                    setTextOpen(true);
                  }}
                >
                  <Type /> Text
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => {
                    setImageInitial(null);
                    setImageOpen(true);
                  }}
                >
                  <ImageIcon /> Image
                </ToolbarButton>
                <ToolbarSeparator />
                {/* Narrow, these five keep only their icons; the names stay as
                  labels and tooltips. */}
                <ToolbarButton
                  onClick={() => void refreshAll()}
                  disabled={refreshing}
                  aria-label="Refresh"
                  title="Refresh every widget's data"
                >
                  {refreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  <ToolbarText>Refresh</ToolbarText>
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => setScheduleOpen(true)}
                  aria-label="Schedule"
                  title="Schedule: scheduled refresh & data alerts"
                >
                  <CalendarClock /> <ToolbarText>Schedule</ToolbarText>
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => setSweepOpen(true)}
                  aria-label="Scan"
                  title="Scan the snapshots for trends, outliers and concentration — computed, no model call"
                >
                  <Radar className="text-primary" /> <ToolbarText>Scan</ToolbarText>
                </ToolbarButton>
                <ToolbarSeparator />
                <ToolbarButton
                  onClick={() => setThemeOpen(true)}
                  aria-label="Theme"
                  title="Theme: background image & font"
                >
                  <Palette /> <ToolbarText>Theme</ToolbarText>
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => setHistoryOpen(true)}
                  aria-label="History"
                  title="Version history — snapshots & restore"
                >
                  <History /> <ToolbarText>History</ToolbarText>
                </ToolbarButton>
                <ToolbarButton
                  onClick={() => {
                    setPerfFocus(null);
                    setPerfOpen(true);
                  }}
                  aria-label="Performance"
                  title="Query performance: what each widget's queries take, with plans and faster versions"
                >
                  <Gauge /> <ToolbarText>Performance</ToolbarText>
                </ToolbarButton>
                <ToolbarSeparator />
              </>
            )}
            {/* One Export control with two destinations. Two side-by-side
              buttons would cost a toolbar slot, and the choice belongs
              together: they are the same intent with different output. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ToolbarButton
                  disabled={exporting || layout.length === 0}
                  title="Export this dashboard"
                >
                  {exporting ? <Loader2 className="animate-spin" /> : <FileDown />}
                  Export
                  <ChevronDown className="!h-3 !w-3 opacity-60" />
                </ToolbarButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onClick={() => void handleExport()}>
                  <FileDown className="mr-2 h-3.5 w-3.5" />
                  <span className="flex-1">Export PDF</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setDeckOpen(true)}>
                  <FileType2 className="mr-2 h-3.5 w-3.5" />
                  <span className="flex-1">Export to PowerPoint</span>
                </DropdownMenuItem>
                {/* R510: the PDF, by email, on a schedule. The owner's: it
                  runs as them and sends to people they choose. */}
                {isOwner && (
                  <DropdownMenuItem onClick={() => setSendScheduleOpen(true)}>
                    <Mail className="mr-2 h-3.5 w-3.5" />
                    <span className="flex-1">Email on a schedule…</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </Toolbar>

          <div className="flex min-h-0 flex-1">
            {/* A plain page under the tiles, as the dashboards it is compared
                with have; the dotted grid read as a drawing board, not a report. */}
            <div className="min-w-0 flex-1 overflow-y-auto bg-muted/40 p-5">
              <BiPageTabs
                pages={pages}
                activePageId={activePageId}
                readOnly={readOnly}
                onSwitch={switchPage}
                onAdd={addPage}
                onRename={renamePage}
                onDelete={deletePage}
              />
              <BiFilterBar
                configs={filterConfigs}
                widgets={securedWidgets}
                state={filterState}
                onStateChange={setFilterState}
                cross={crossFilter}
                onClearCross={() => setCrossFilter(null)}
                editable={!readOnly}
                onConfigsChange={persistFilterConfigs}
                params={paramConfigs}
                paramValues={paramValues}
                onParamValue={(name, v) => setParamValues((cur) => ({ ...cur, [name]: v }))}
                onParamsChange={persistParams}
                paramBusy={paramBusy}
                titleOf={(w) => shownTitle(w.title)}
              />
              <div
                ref={gridWrapRef}
                className={cn("rounded-xl", dashSurfaceClass(dashTheme))}
                style={dashSurfaceStyle(dashTheme)}
                {...dashSurfaceAttrs(dashTheme)}
              >
                <DashboardGrid
                  layout={layout}
                  editable={!readOnly}
                  gap={dashGapPx(dashTheme)}
                  onLayoutChange={(next) => persist(widgets, next)}
                  emptyState={
                    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border/70 py-20 text-center">
                      <BarChart3 className="h-8 w-8 text-muted-foreground" />
                      <p className="text-sm font-medium">This dashboard is empty</p>
                      {!readOnly && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            className="gap-1.5"
                            onClick={() => {
                              setBuilderInitial(null);
                              setPane("build");
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" /> Add a chart
                          </Button>
                          <Button size="sm" className="gap-1.5" onClick={() => setPane("ai")}>
                            <Sparkles className="h-3.5 w-3.5" /> Generate with AI
                          </Button>
                        </div>
                      )}
                    </div>
                  }
                  renderItem={(id) => {
                    const w = widgetById.get(id);
                    if (!w) return null;
                    return (
                      <BiWidgetCard
                        widget={w}
                        busy={busyIds.has(id)}
                        unfilteredBy={filtersSkipping(w, filterConfigs, filterState, crossFilter)}
                        noRowsMatch={filtersEmptied(
                          securedWidgets.find((x) => x.id === id) ?? w,
                          w,
                          filterConfigs,
                          filterState,
                          crossFilter,
                        )}
                        onElementClick={handleElementClick(id)}
                        onDrillChange={(path) =>
                          setDrillPaths((prev) =>
                            // Same path → same object, so an unchanged drill does
                            // not re-render every widget on the page.
                            (prev[id]?.length ?? 0) === path.length &&
                            (prev[id] ?? []).every(
                              (e, i) => e.field === path[i].field && e.value === path[i].value,
                            )
                              ? prev
                              : { ...prev, [id]: path },
                          )
                        }
                        selectedValue={
                          crossFilter && crossFilter.widgetId === id ? crossFilter.value : null
                        }
                        actions={
                          readOnly ? undefined : (
                            <div className="flex items-center gap-1">
                              {w.source?.kind === "semantic" && (
                                <Badge
                                  variant="secondary"
                                  className="h-5 px-1.5 text-[10px]"
                                  title="Backed by a governed semantic metric — edit it in the Semantic Layer"
                                >
                                  Metric
                                </Badge>
                              )}
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 w-6 shrink-0 p-0"
                                    aria-label={`Actions for ${shownTitle(w.title)}`}
                                  >
                                    <MoreVertical className="h-3.5 w-3.5" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {w.source?.kind === "semantic" ? (
                                    <DropdownMenuItem disabled>
                                      <Pencil className="mr-2 h-3.5 w-3.5" /> Edit in Semantic Layer
                                    </DropdownMenuItem>
                                  ) : (
                                    <DropdownMenuItem onClick={() => editWidget(w)}>
                                      <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" && w.sql && (
                                    <DropdownMenuItem
                                      disabled={refreshing}
                                      onClick={() => void refreshAll(w.id)}
                                    >
                                      <RefreshCw className="mr-2 h-3.5 w-3.5" /> Refresh
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" &&
                                    (w.sql || w.source?.kind === "semantic") && (
                                      <DropdownMenuItem
                                        onClick={() => {
                                          setPerfFocus(w.id);
                                          setPerfOpen(true);
                                        }}
                                      >
                                        <Gauge className="mr-2 h-3.5 w-3.5" /> Query performance
                                      </DropdownMenuItem>
                                    )}
                                  {w.source?.kind === "semantic" &&
                                    w.source.params &&
                                    Object.keys(w.source.params).length > 0 && (
                                      <DropdownMenuItem onClick={() => openWidgetParams(w)}>
                                        <SlidersHorizontal className="mr-2 h-3.5 w-3.5" />
                                        Parameters…
                                      </DropdownMenuItem>
                                    )}
                                  {w.source?.kind === "warehouse" && (
                                    <DropdownMenuItem
                                      onClick={() =>
                                        setWidgetQueryMode(
                                          w,
                                          w.query_mode === "direct" ? "import" : "direct",
                                        )
                                      }
                                    >
                                      <SearchCode className="mr-2 h-3.5 w-3.5" />
                                      {w.query_mode === "direct"
                                        ? "Use in-memory engine (snapshot)"
                                        : "Use direct query (live)"}
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" && w.chart?.type !== "controls" && (
                                    <DropdownMenuItem onClick={() => setClickWidget(w)}>
                                      <MousePointerClick className="mr-2 h-3.5 w-3.5" />
                                      {w.clickAction?.kind === "page"
                                        ? "Click opens a page…"
                                        : w.clickAction?.kind === "url"
                                          ? "Click opens a link…"
                                          : "Click action…"}
                                    </DropdownMenuItem>
                                  )}
                                  {isAggregatableChart(w.chart) && (
                                    <DropdownMenuItem onClick={() => toggleAggPushdown(w)}>
                                      <Sigma className="mr-2 h-3.5 w-3.5" />
                                      {w.agg_pushdown
                                        ? "Aggregate in the browser (snapshot)"
                                        : "Aggregate in SQL (complete totals)"}
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" && (
                                    <DropdownMenuItem
                                      disabled={insightBusyId !== null}
                                      onClick={() => void addInsight(w)}
                                    >
                                      {insightBusyId === w.id ? (
                                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Sparkles className="mr-2 h-3.5 w-3.5 text-primary" />
                                      )}
                                      AI insight
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" && extractBaseTable(w.sql) && (
                                    <DropdownMenuItem onClick={() => setExploreWidget(w)}>
                                      <SearchCode className="mr-2 h-3.5 w-3.5" /> Explore data
                                    </DropdownMenuItem>
                                  )}
                                  {w.kind === "chart" && (w.rows?.length ?? 0) > 0 && (
                                    <DropdownMenuSub>
                                      <DropdownMenuSubTrigger>
                                        <FileDown className="mr-2 h-3.5 w-3.5" /> Export data
                                      </DropdownMenuSubTrigger>
                                      <DropdownMenuPortal>
                                        <DropdownMenuSubContent>
                                          <DropdownMenuItem
                                            onClick={() =>
                                              downloadCsv(
                                                w.columns ?? [],
                                                w.rows ?? [],
                                                shownTitle(w.title) || "widget",
                                              )
                                            }
                                          >
                                            CSV (.csv)
                                          </DropdownMenuItem>
                                          <DropdownMenuItem
                                            onClick={() =>
                                              void downloadXlsx(
                                                w.columns ?? [],
                                                w.rows ?? [],
                                                shownTitle(w.title) || "widget",
                                                {
                                                  sheet: shownTitle(w.title) || "Data",
                                                  columnFormats: w.chart?.columnFormats,
                                                },
                                              )
                                            }
                                          >
                                            Excel (.xlsx)
                                          </DropdownMenuItem>
                                        </DropdownMenuSubContent>
                                      </DropdownMenuPortal>
                                    </DropdownMenuSub>
                                  )}
                                  <DropdownMenuItem onClick={() => duplicateWidget(w.id)}>
                                    <Copy className="mr-2 h-3.5 w-3.5" /> Duplicate
                                  </DropdownMenuItem>
                                  <BiWidgetAppearance
                                    theme={w.theme}
                                    onChange={(patch) => setWidgetTheme(w.id, patch)}
                                  />
                                  {w.kind === "chart" && (w.rows?.length ?? 0) > 0 && (
                                    <DropdownMenuItem onClick={() => downloadWidgetCsv(w)}>
                                      <FileDown className="mr-2 h-3.5 w-3.5" /> Download CSV
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem onClick={() => void downloadWidgetPng(w)}>
                                    <FileDown className="mr-2 h-3.5 w-3.5" /> Download PNG
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    onClick={() => removeWidget(w.id)}
                                  >
                                    <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          )
                        }
                      />
                    );
                  }}
                />
              </div>
            </div>

            {!readOnly && pane !== null && (
              <BiBuilderPane
                ctx={ctx}
                tab={pane}
                onTabChange={setPane}
                initial={builderInitial}
                onSubmit={(w) => {
                  if (builderInitial) {
                    replaceWidget(w);
                    setBuilderInitial(null);
                  } else {
                    addWidget(w);
                  }
                }}
                onInsertAi={addWidget}
                onClose={() => {
                  setPane(null);
                  setBuilderInitial(null);
                }}
              />
            )}
          </div>

          {!readOnly && (
            <>
              <BiTextWidgetDialog
                open={textOpen}
                onOpenChange={setTextOpen}
                initial={textInitial}
                onSubmit={(w) => (textInitial ? replaceWidget(w) : addWidget(w))}
              />
              <ImageWidgetDialog
                open={imageOpen}
                onOpenChange={setImageOpen}
                initial={imageInitial}
                onSubmit={(w) => (imageInitial ? replaceWidget(w) : addWidget(w))}
              />
              <PublishDialog
                open={publishOpen}
                onOpenChange={setPublishOpen}
                dashboard={row}
                accessToken={token}
                onUpdated={(patch) => setRow({ ...row, ...patch })}
              />
              {user?.id && (
                <ScheduleDialog
                  open={scheduleOpen}
                  onOpenChange={setScheduleOpen}
                  dashboardId={row.id}
                  userId={user.id}
                  widgets={widgets}
                  onScheduleChange={setLiveSchedule}
                />
              )}
              <InsightSweepDialog open={sweepOpen} onOpenChange={setSweepOpen} widgets={widgets} />
              <GenerateDashboardDialog
                open={generateOpen}
                onOpenChange={setGenerateOpen}
                ctx={ctx}
                onDone={(newWidgets) => {
                  // Executive summary first (full width), then KPIs, charts,
                  // tables at the bottom.
                  const rank = (w: BiWidget) => {
                    if (w.kind === "text") return -1;
                    const t = w.chart?.type;
                    return t === "kpi" || t === "gauge" ? 0 : t === "table" ? 2 : 1;
                  };
                  const sorted = [...newWidgets].sort((a, b) => rank(a) - rank(b));
                  let lay = layout;
                  for (const w of sorted) {
                    lay = addWidgetToLayout(
                      lay,
                      w,
                      w.kind === "text" ? { w: 12, h: 3 } : undefined,
                    );
                  }
                  persist([...widgets, ...sorted], lay);
                }}
              />
              <BiThemeDialog
                open={themeOpen}
                onOpenChange={setThemeOpen}
                theme={dashTheme}
                onSave={saveTheme}
              />
              {liveRow && (
                <BiHistoryDialog
                  open={historyOpen}
                  onOpenChange={setHistoryOpen}
                  row={liveRow}
                  onRestored={loadDashboard}
                />
              )}
              <DashboardQueryPanel
                open={perfOpen}
                onOpenChange={setPerfOpen}
                dashboardId={dashboardId}
                widgets={perfOpen ? perfWidgets() : []}
                focusId={perfFocus}
                onUse={adoptFasterSql}
              />
            </>
          )}

          {row && isOwner && token && (
            <ReportScheduleDialog
              open={sendScheduleOpen}
              onOpenChange={setSendScheduleOpen}
              token={token}
              target={{ kind: "dashboard", id: dashboardId, name: row.name }}
              params={paramConfigs}
              notDrawn={notDrawnTitles(
                pages.flatMap((p) => (p.id === activePageId ? widgets : p.widgets)),
              )}
              pages={pages.map((p) => ({ id: p.id, name: p.name }))}
              // A schedule sends what is saved; the editor autosaves, so only
              // a save in flight or one that failed leaves the two apart.
              unsaved={saveState !== "saved"}
            />
          )}
          {row && (
            <BiDeckDialog
              open={deckOpen}
              onOpenChange={setDeckOpen}
              dashboardName={row.name}
              dashboardDescription={row.description}
              /* The ACTIVE page carries unsaved edits in local state, so it is
             spliced in here rather than read from `pages` — otherwise a widget
             the user just added would be missing from the deck it is visibly
             on screen for. Same substitution the PDF path makes. */
              pages={pages.map((p) => {
                const pg = p.id === activePageId ? { ...p, widgets, layout } : p;
                // {{name}} titles say what is picked now (R503); a click
                // selection belongs to one page, not to the whole deck.
                return {
                  ...pg,
                  widgets: withTokensFilled(pg.widgets, {
                    params: paramConfigs,
                    values: paramValues,
                    selected: null,
                  }),
                };
              })}
            />
          )}

          {!readOnly && (
            <BiClickActionDialog
              open={clickWidget !== null}
              onOpenChange={(o) => !o && setClickWidget(null)}
              title={shownTitle(clickWidget?.title)}
              initial={clickWidget?.clickAction}
              pages={pages.map((p) => ({ id: p.id, name: p.name }))}
              currentPageId={activePageId}
              onSave={(a) => {
                const orig = widgets.find((x) => x.id === clickWidget?.id);
                if (!orig) return;
                const next: BiWidget = { ...orig };
                if (a) next.clickAction = a;
                else delete next.clickAction;
                replaceWidget(next);
                toast.success(
                  !a
                    ? "A click filters this page"
                    : a.kind === "page"
                      ? `A click opens ${pages.find((p) => p.id === a.pageId)?.name ?? "the page"}`
                      : "A click opens the link",
                );
              }}
            />
          )}

          {!readOnly && (
            <BiExploreDialog
              widget={exploreWidget}
              context={crossFilter}
              drillPath={exploreWidget ? (drillPaths[exploreWidget.id] ?? []) : []}
              onClose={() => setExploreWidget(null)}
            />
          )}

          {/* Per-widget parameter overrides: edit the pinned {{name}} values and
          re-run the governed query, so SQL, rows and params stay one story. */}
          <Dialog open={paramsWidget !== null} onOpenChange={(o) => !o && setParamsWidget(null)}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Widget parameters</DialogTitle>
                <DialogDescription>
                  Pinned overrides for &ldquo;{shownTitle(paramsWidget?.title)}&rdquo; — the
                  scheduled refresh re-runs the metric with these values.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                {Object.entries(paramsDraft).map(([k, v]) => (
                  <div key={k} className="space-y-1">
                    <Label htmlFor={`wp-${k}`} className="font-mono text-xs">
                      {"{{" + k + "}}"}
                    </Label>
                    <Input
                      id={`wp-${k}`}
                      value={v}
                      className="h-8 font-mono text-xs"
                      onChange={(e) => setParamsDraft((d) => ({ ...d, [k]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setParamsWidget(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={() => void saveWidgetParams()} disabled={paramsBusy}>
                  {paramsBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                  Save & re-run
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </BiViewContext.Provider>
    </BiParamContext.Provider>
  );
}

const IMAGE_UPLOAD_MAX_BYTES = 3 * 1024 * 1024; // 3 MB — kept inline in the dashboard JSON

function ImageWidgetDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: BiWidget | null;
  onSubmit: (w: BiWidget) => void;
}) {
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"upload" | "url">("url");
  const [src, setSrc] = useState(""); // data-URI (upload) or external URL
  const [fit, setFit] = useState<"contain" | "cover">("contain");
  const [href, setHref] = useState("");
  const [alt, setAlt] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(initial?.title ?? "");
    const img = initial?.image;
    setSrc(img?.src ?? "");
    setMode(img?.src?.startsWith("data:") ? "upload" : "url");
    setFit(img?.fit ?? "contain");
    setHref(img?.href ?? "");
    setAlt(img?.alt ?? "");
  }, [open, initial]);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("Please choose an image file");
    if (file.size > IMAGE_UPLOAD_MAX_BYTES) {
      return toast.error("Image is larger than 3 MB — use a smaller file or paste a URL instead");
    }
    const reader = new FileReader();
    reader.onload = () => setSrc(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => toast.error("Could not read that file");
    reader.readAsDataURL(file);
  }

  function submit() {
    if (!title.trim()) return toast.error("Give the image a title");
    if (!src.trim())
      return toast.error(mode === "upload" ? "Choose an image file" : "Enter an image URL");
    if (mode === "url" && !/^https?:\/\//i.test(src.trim())) {
      return toast.error("Image URL must start with http:// or https://");
    }
    onSubmit({
      id: initial?.id ?? crypto.randomUUID(),
      kind: "image",
      title: title.trim(),
      image: { src: src.trim(), fit, href: href.trim() || undefined, alt: alt.trim() || undefined },
      // The card's appearance is set from its menu; editing must not reset it.
      ...editorCarried(initial),
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit image" : "Add image"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Title</Label>
            <Input
              aria-label="Title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Company logo"
            />
          </div>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={mode === "url" ? "default" : "outline"}
              aria-pressed={mode === "url"}
              onClick={() => setMode("url")}
            >
              From URL
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "upload" ? "default" : "outline"}
              aria-pressed={mode === "upload"}
              onClick={() => setMode("upload")}
            >
              Upload
            </Button>
          </div>
          {mode === "url" ? (
            <div className="space-y-1.5">
              <Label>Image URL</Label>
              <Input
                aria-label="Image URL"
                value={src.startsWith("data:") ? "" : src}
                onChange={(e) => setSrc(e.target.value)}
                placeholder="https://my-bucket.s3.amazonaws.com/logo.png"
              />
              <p className="text-[11px] text-muted-foreground">
                Any public image URL (e.g. a public S3 object). Loaded by the viewer&apos;s browser.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label>Image file (max 3 MB)</Label>
              <Input
                aria-label="Image file (max 3 MB)"
                type="file"
                accept="image/*"
                onChange={onFile}
              />
              {src.startsWith("data:") && (
                <p className="text-[11px] text-muted-foreground">
                  Image loaded — stored with the dashboard.
                </p>
              )}
            </div>
          )}
          {src && (
            <div className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/30">
              <img src={src} alt="" className="h-full w-full" style={{ objectFit: fit }} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Fit</Label>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={fit === "contain" ? "default" : "outline"}
                  aria-pressed={fit === "contain"}
                  onClick={() => setFit("contain")}
                >
                  Contain
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={fit === "cover" ? "default" : "outline"}
                  aria-pressed={fit === "cover"}
                  onClick={() => setFit("cover")}
                >
                  Cover
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Link (optional)</Label>
              <Input
                aria-label="Link (optional)"
                value={href}
                onChange={(e) => setHref(e.target.value)}
                placeholder="https://…"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit}>{initial ? "Save" : "Add to dashboard"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
