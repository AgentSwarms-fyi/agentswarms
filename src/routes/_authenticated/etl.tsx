// ETL Pipelines — extract, transform and load on the sandboxed runtime.
//
// One route, master → detail in local state. The visual builder is a real DAG
// canvas (XYFlow, same engine as the swarm canvas): any number of sources,
// transforms that join and branch, any number of targets — configured in a
// side panel, with the compiled Python one toggle away. Code mode is a
// full-height editor with AI generate/refine through the shared
// provider+model picker, so IAM model rules apply here exactly as in BI.
import { createFileRoute, Link, useBlocker } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { BlankArt, StartRow } from "@/components/list/StartRow";
import { PatternArt } from "@/components/etl/PatternArt";
import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";
import { ago, matches, until } from "@/lib/listFormat";
import { EmptyState } from "@/components/ui/empty-state";
import { ResultValue } from "@/components/data/ResultValue";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { downloadBlob } from "@/lib/docGen/build";
import { useServerFn } from "@tanstack/react-start";

import { chainTargetsOf, describeChain } from "@/lib/etlChain";
import { exceptionLine } from "@/lib/runs";
import { listSchemaRegistries } from "@/utils/schemaRegistry.functions";
import { placeNode, shouldChain } from "@/lib/etlGraphEdit";
import { CANVAS_MIN_ZOOM } from "@/lib/swarmLayout";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { editorName } from "@/lib/editorName";
import { vscodeDark, vscodeLight } from "@uiw/codemirror-theme-vscode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  applyNodeChanges,
  type Edge as FlowEdge,
  type EdgeChange,
  type Node as FlowNode,
  type NodeChange,
  type NodeProps,
  type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Code2,
  Copy,
  Database as DatabaseIcon,
  Eye,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Radio,
  Square,
  Trash2,
  Workflow,
  MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import {
  isStreamSource,
  QUARANTINE_DAYS,
  validateStreamSource,
  type StreamSourceConfig,
} from "@/utils/etl/streaming";

import { FilterBuilder, type FilterConfig } from "@/components/etl/FilterBuilder";
import { CdcFields } from "@/components/etl/CdcFields";
import { MergeFields } from "@/components/etl/MergeFields";
import type { MergeOptions } from "@/lib/etlMerge";
import { mergeStrategiesFor, pipelineCapability } from "@/lib/etlProviders";
import {
  AggregationsEditor,
  ColumnChips,
  ColumnCombo,
  RenameEditor,
} from "@/components/etl/TransformFields";
import { knownSourceColumns, propagateColumns } from "@/lib/etlColumns";
import {
  SOURCE_TYPES,
  TARGET_TYPES,
  TRANSFORM_TYPES,
  defaultNodeConfig,
  typeLabel,
} from "@/utils/etl/nodeDefaults";
import { nodeTypeIcon } from "@/components/etl/nodeIcons";
import {
  CatalogAssetPicker,
  LakehousePicker,
  RegionPicker,
  SecretPicker,
  StoragePathPicker,
  StorageTargetPicker,
  WarehouseTablePicker,
} from "@/components/etl/SourcePickers";
import { SecretBindingsEditor } from "@/components/etl/SecretBindingsEditor";
import { TemplateText, type TemplateToken } from "@/components/templates/TemplateInsert";
import {
  ETL_PARAM_EMPTY,
  ETL_PARAM_HINT,
  etlColumnTokens,
  etlParamTokens,
  runParamsDraft,
} from "@/lib/etlParams";
import { secretBindingsError } from "@/lib/secretBindings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { CommaListInput } from "@/components/ListFields";
import { NO_ITEMS } from "@/lib/listText";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { FavouritesFilter } from "@/components/FavouritesFilter";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { StarButton } from "@/components/StarButton";
import { BiModelSelect } from "@/components/bi/BiModelSelect";
import { parseModelChoice } from "@/utils/providers/modelChoice";
import { listCatalogSources, type CatalogSource } from "@/lib/dataCatalog";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { usePageIntent } from "@/hooks/use-page-intent";
import { useTokenRef } from "@/hooks/use-token-ref";
import { useTheme } from "@/hooks/use-theme";
import { readPageIntent } from "@/lib/pageIntent";
import { noLogsYet } from "@/lib/etlRunLog";
import { useNow } from "@/hooks/use-data-poll";
import { cn } from "@/lib/utils";
import {
  AGG_FNS,
  cdcLineage,
  compileGraph,
  codeTemplate,
  dbFamily,
  graphParamRefs,
  nativeWarehouseTarget,
  normalizeGraph,
  requirementsFor,
  starterGraph,
  type EtlGraph,
  type EtlNode,
  type QualityRule,
} from "@/utils/etl/codegen";
import { ETL_TEMPLATES } from "@/lib/etlTemplates";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import { listSaasConnections } from "@/utils/saas.functions";
import { SAAS_TARGETS, isWritableVendor, type SaasTargetVendor } from "@/lib/saasTargets";
import { useSingleFlight } from "@/lib/singleFlight";
import { explainEtlError } from "@/utils/etl/explainError";
import type { WarehouseConnectionSummary } from "@/utils/warehouse/types";
import {
  cancelEtlRunFn,
  deleteEtlPipeline,
  duplicateEtlPipeline,
  getEtlOverview,
  getEtlPipeline,
  getEtlRunLogs,
  listEtlQuarantine,
  exportEtlQuarantine,
  deleteEtlQuarantine,
  checkEtlSchemaRegistry,
  listEtlPipelines,
  listEtlRuns,
  getEtlPreview,
  listEtlVersions,
  previewEtlNode,
  type EtlPreviewResult,
  restoreEtlVersion,
  rotateEtlTriggerToken,
  type EtlVersionSummary,
  runEtlPipeline,
  saveEtlPipeline,
  etlEngineStatus,
  etlChainCandidates,
  type EtlRecentRun,
  type EtlRunSummary,
} from "@/utils/etl.functions";

export const Route = createFileRoute("/_authenticated/etl")({
  component: EtlPage,
  head: () => ({ meta: [{ title: "ETL Pipelines — AgentSwarms" }] }),
  // `?new=1` starts a new pipeline and `?open=<id>` opens one in the editor —
  // how search results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => ({
    ...readPageIntent(s),
    // The tab a pipeline opened by link starts on: an alert about quarantined
    // messages links to its Quarantine tab. Every key is returned, undefined
    // when unknown, or the router keeps the raw value.
    tab: s.tab === "quarantine" || s.tab === "runs" ? (s.tab as "quarantine" | "runs") : undefined,
  }),
});

// ── Shared bits ─────────────────────────────────────────────────────────────

const RUN_STATUS_STYLE: Record<string, string> = {
  succeeded: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  failed: "bg-red-500/15 text-red-600 dark:text-red-400",
  running: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  queued: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  retrying: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  cancelled: "bg-muted text-muted-foreground",
};

function StatusChip({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">never ran</span>;
  return (
    <Badge variant="outline" className={cn("border-0 capitalize", RUN_STATUS_STYLE[status])}>
      {(status === "running" || status === "retrying") && (
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
      )}
      {status}
    </Badge>
  );
}

function fmtWhen(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "—";
}

function fmtDuration(start: string | null, end: string | null): string {
  if (!start) return "—";
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  if (ms < 1000) return "<1s";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * "1 row", "308 rows". FOUND IN R607 on 8080: the run that loaded the
 * tutorial's one new order said "1 rows".
 */
function countOf(n: number, noun: string): string {
  return `${n.toLocaleString()} ${n === 1 ? noun : `${noun}s`}`;
}

// ── Page ────────────────────────────────────────────────────────────────────

type OverviewData = Awaited<ReturnType<typeof getEtlOverview>>;
type OverviewPipeline = OverviewData["pipelines"][number];

function EtlPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const search = Route.useSearch();

  const overviewFn = useServerFn(getEtlOverview);
  const [data, setData] = useState<OverviewData | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<"quarantine" | "runs" | null>(null);
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<"pipelines" | "runs">("pipelines");
  const [query, setQuery] = useState("");
  /** The template a link asked to start from (the template gallery, R530). */
  const [creatingFrom, setCreatingFrom] = useState<string | null>(null);
  useRecordOpened("etl_pipeline", openId);
  const favourites = useFavouritesFilter(
    "etl_pipeline",
    (data?.pipelines ?? []).map((p) => p.id),
  );

  const reload = useCallback(async () => {
    if (!token) return;
    try {
      setData(await overviewFn({ data: { access_token: token } }));
    } catch (e) {
      toast.error(`Couldn't load pipelines: ${(e as Error).message}`);
    }
  }, [token, overviewFn]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Live dashboard: refresh while anything is running.
  useEffect(() => {
    if (!data || data.stats.running_now === 0) return;
    const t = setInterval(() => void reload(), 6000);
    return () => clearInterval(t);
  }, [data, reload]);

  // A link here can ask for a new pipeline or for one pipeline to be opened
  // (src/lib/pageIntent.ts), and it can arrive while another pipeline is in
  // the editor. The editor is left first, as "← Pipelines" leaves it. Its own
  // guard has asked about unsaved edits by then, because it asks before any
  // change of address, so nothing is dropped here that the reader did not
  // agree to drop.
  const asked = search.new === 1 ? "new" : (search.open ?? null);
  useEffect(() => {
    if (asked === null || !openId) return;
    setOpenId(null);
    void reload();
    // Keyed on the request alone: it must not run again when a pipeline is
    // opened afterwards, or when the session's token is renewed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // The request is acted on from the list, once the editor is gone. Taking it
  // out of the address is a change of address too, and with the editor still
  // open its guard would hold that and ask a second time.
  usePageIntent(openId ? {} : search, {
    ready: data !== null,
    noun: "pipeline",
    onNew: (from) => {
      if (from && !ETL_TEMPLATES.some((t) => t.id === from)) return false;
      setCreatingFrom(from ?? null);
      setCreating(true);
    },
    onOpen: (id) => {
      if (!data?.pipelines.some((p) => p.id === id)) return false;
      setOpenTab(search.tab ?? null);
      setOpenId(id);
    },
  });

  if (openId) {
    return (
      <PipelineEditor
        id={openId}
        initialTab={openTab ?? undefined}
        onBack={() => {
          setOpenId(null);
          setOpenTab(null);
          void reload();
        }}
      />
    );
  }

  const stats = data?.stats;
  const rate = stats?.success_rate_7d;
  const shownPipelines = (data?.pipelines ?? []).filter(
    (x) => favourites.keep(x.id) && matches(query, x.name, x.schedule, x.mode),
  );

  const pipelineColumns: ListColumn<OverviewPipeline>[] = [
    {
      id: "name",
      header: "Name",
      width: "32%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (x) => (
        <NameCell
          icon={x.mode === "visual" ? <Workflow /> : <Code2 />}
          name={x.name}
          description={x.mode === "visual" ? "Canvas" : "Code"}
          badge={
            <>
              {!x.is_active && <Chip>Paused</Chip>}
              {x.run_after && <Chip>Chained</Chip>}
              {describeChain(chainTargetsOf(x)) && (
                <span title="When a run succeeds, SQL models are built and ML schedules run as this pipeline's owner">
                  <Chip>{describeChain(chainTargetsOf(x))}</Chip>
                </span>
              )}
            </>
          }
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${x.name}`}
              onClick={() => setOpenId(x.id)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "schedule",
      header: "Schedule",
      width: "20%",
      hideBelow: "md",
      cell: (x) => <ScheduleCell p={x} />,
    },
    {
      id: "last",
      header: "Last run",
      width: "17%",
      sort: (a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? ""),
      cell: (x) => <LastRunCell p={x} />,
    },
    {
      id: "recent",
      header: "Recent",
      width: "13%",
      hideBelow: "lg",
      cell: (x) => <RunDots pulse={data?.per_pipeline[x.id]} />,
    },
    {
      id: "next",
      header: "Next run",
      width: "6.5rem",
      hideBelow: "lg",
      cell: (x) => (
        <span className="text-muted-foreground">
          {x.schedule !== "manual" && x.schedule !== "continuous" && x.is_active
            ? until(x.next_run_at)
            : "—"}
        </span>
      ),
    },
  ];

  const runColumns: ListColumn<EtlRecentRun>[] = [
    {
      id: "status",
      header: "Status",
      width: "14%",
      cell: (r) => <StatusChip status={r.status} />,
    },
    {
      id: "pipeline",
      header: "Pipeline",
      width: "40%",
      cell: (r) => (
        <button
          type="button"
          className="truncate text-left font-medium hover:underline"
          onClick={() => setOpenId(r.pipeline_id)}
        >
          {r.pipeline_name}
        </button>
      ),
    },
    {
      id: "duration",
      header: "Duration",
      width: "14%",
      align: "right",
      cell: (r) => fmtDuration(r.started_at, r.finished_at),
    },
    {
      id: "rows",
      header: "Rows",
      width: "14%",
      align: "right",
      hideBelow: "sm",
      cell: (r) => (r.rows_loaded > 0 ? countOf(r.rows_loaded, "row") : "—"),
    },
    {
      id: "when",
      header: "Started",
      width: "18%",
      hideBelow: "md",
      cell: (r) => (
        <span className="text-muted-foreground" title={fmtWhen(r.created_at)}>
          {ago(r.created_at)}
        </span>
      ),
    },
  ];

  return (
    <div className="w-full space-y-5 p-4 lg:p-6">
      <PageHeader
        title="ETL Pipelines"
        description="Move data from APIs, databases, warehouses and files into tables your catalog, dashboards and agents can query."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="mr-1 h-4 w-4" /> New pipeline
          </Button>
        }
      />

      {/* ── Health: one quiet strip, not seven cards (2026-12-17). ── */}
      <dl className="flex flex-wrap gap-x-10 gap-y-3 rounded-xl border border-border bg-card px-5 py-3 shadow-sm">
        <StatCard label="Pipelines" value={data ? String(data.pipelines.length) : "—"} />
        <StatCard
          label="Scheduled"
          value={
            data
              ? String(data.pipelines.filter((x) => x.is_active && x.schedule !== "manual").length)
              : "—"
          }
          hint="active, on a clock"
        />
        <StatCard
          label="Running now"
          value={stats ? String(stats.running_now) : "—"}
          tone={stats && stats.running_now > 0 ? "info" : undefined}
        />
        <StatCard label="Runs · 7d" value={stats ? String(stats.runs_7d) : "—"} />
        <StatCard
          label="Success rate · 7d"
          value={rate === null || rate === undefined ? "—" : `${Math.round(rate * 100)}%`}
          tone={
            rate === null || rate === undefined
              ? undefined
              : rate >= 0.9
                ? "good"
                : rate >= 0.5
                  ? "warn"
                  : "bad"
          }
          hint={stats ? `${stats.succeeded_7d} ok · ${stats.failed_7d} failed` : undefined}
        />
        <StatCard
          label="Rows loaded · 7d"
          value={stats ? stats.rows_loaded_7d.toLocaleString() : "—"}
        />
        <StatCard
          label="Runtime · 7d"
          value={stats ? fmtRuntime(stats.runtime_ms_7d) : "—"}
          hint="sandbox time across pipelines"
        />
      </dl>

      <StartRow
        items={[
          {
            id: "blank",
            title: "Blank pipeline",
            detail: "On the canvas, in Python, or drafted by a model from a brief",
            art: <BlankArt />,
            onClick: () => setCreating(true),
          },
          // Five patterns, the most asked-for first; a sixth (sessionization)
          // is in New pipeline with the rest. Six tiles make two rows of three.
          ...["watermark", "medallion", "scd2", "reconciliation", "fuzzy-dedupe"].flatMap((id) => {
            const t = ETL_TEMPLATES.find((x) => x.id === id);
            return t
              ? [
                  {
                    id: t.id,
                    title: t.name,
                    detail: t.description,
                    art: <PatternArt id={t.id} />,
                    onClick: () => {
                      setCreatingFrom(t.id);
                      setCreating(true);
                    },
                  },
                ]
              : [];
          }),
        ]}
      />

      <ListTabs
        label="Pipelines or their runs"
        value={view}
        onChange={(v) => setView(v as "pipelines" | "runs")}
        tabs={[
          { id: "pipelines", label: "Pipelines", count: data ? data.pipelines.length : undefined },
          { id: "runs", label: "Recent runs", count: data ? data.recent_runs.length : undefined },
        ]}
      />

      {view === "pipelines" ? (
        data !== null && data.pipelines.length === 0 ? (
          <EmptyState
            icon={Workflow}
            title="No pipelines yet"
            description="Create one: assemble it on the canvas, write the Python yourself, or let a model draft it from a brief."
            action={
              <Button onClick={() => setCreating(true)}>
                <Plus className="mr-1 h-4 w-4" /> New pipeline
              </Button>
            }
          />
        ) : (
          <>
            <ListToolbar
              search={query}
              onSearch={setQuery}
              placeholder="Search pipelines"
              filters={<FavouritesFilter filter={favourites} />}
            />
            <ListTable
              label="Pipelines"
              rows={shownPipelines}
              columns={pipelineColumns}
              rowKey={(x) => x.id}
              loading={data === null}
              empty={null}
              noMatch={
                <p className="text-center text-sm text-muted-foreground">
                  No pipelines match your search.
                </p>
              }
              footer={
                data
                  ? `${shownPipelines.length} of ${data.pipelines.length} ${data.pipelines.length === 1 ? "pipeline" : "pipelines"}`
                  : null
              }
              actionsWidth="10rem"
              actions={(x) => <PipelineActions p={x} onChanged={reload} />}
            />
          </>
        )
      ) : (
        <ListTable
          label="Recent runs"
          rows={data?.recent_runs ?? []}
          columns={runColumns}
          rowKey={(r) => r.id}
          loading={data === null}
          empty={
            <p className="text-center text-sm text-muted-foreground">
              Nothing has run yet — every run lands here with its status, duration and rows.
            </p>
          }
        />
      )}

      <NewPipelineDialog
        open={creating}
        from={creatingFrom}
        onClose={() => {
          setCreating(false);
          setCreatingFrom(null);
        }}
        onCreated={(id) => {
          setCreating(false);
          setCreatingFrom(null);
          setOpenId(id);
        }}
      />
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good" | "warn" | "bad" | "info";
}) {
  const toneCls =
    tone === "good"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "warn"
        ? "text-amber-600 dark:text-amber-400"
        : tone === "bad"
          ? "text-red-600 dark:text-red-400"
          : tone === "info"
            ? "text-sky-600 dark:text-sky-400"
            : "";
  return (
    <div className="min-w-[7rem]">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-lg font-semibold tabular-nums", toneCls)}>{value}</dd>
      {hint && <dd className="text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

const DOT_STYLE: Record<string, string> = {
  succeeded: "bg-emerald-500",
  failed: "bg-red-500",
  cancelled: "bg-muted-foreground/40",
  running: "bg-sky-500 animate-pulse",
  queued: "bg-amber-500",
  retrying: "bg-amber-500 animate-pulse",
};

/** CI-style pulse: one dot per recent run, oldest to newest. */
function RunDots({ pulse }: { pulse?: { recent: string[]; success_rate: number | null } }) {
  if (!pulse?.recent.length) {
    return <span className="text-[11px] text-muted-foreground">no runs yet</span>;
  }
  return (
    <span className="flex items-center gap-1" title="Recent runs, oldest → newest">
      {[...pulse.recent].reverse().map((status, i) => (
        <span
          key={i}
          className={cn("h-2 w-2 rounded-full", DOT_STYLE[status] ?? "bg-muted-foreground/40")}
          title={status}
        />
      ))}
      {pulse.success_rate !== null && (
        <span className="ml-1 text-[11px] tabular-nums text-muted-foreground">
          {Math.round(pulse.success_rate * 100)}%
        </span>
      )}
    </span>
  );
}

/** Human runtime: 47s, 12m 3s, 1h 12m. */
function fmtRuntime(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function scheduleLabel(p: OverviewPipeline): string {
  if (p.schedule === "continuous") {
    // Every target a lakehouse table: a tick's loads and positions commit
    // together, so a crash cannot replay. Anything else stays at-least-once.
    const once = p.exactly_once ? " · exactly-once" : "";
    return `continuous · poll ${p.poll_seconds ?? 5} s${once}`;
  }
  if (p.schedule === "cron") {
    return `cron ${p.cron_expr ?? "?"}${p.timezone ? ` (${p.timezone})` : ""}`;
  }
  return p.schedule;
}

/** How it starts, and a live stream's progress. */
function ScheduleCell({ p }: { p: OverviewPipeline }) {
  return (
    <div className="min-w-0 text-xs text-muted-foreground">
      <div className="truncate" title={scheduleLabel(p)}>
        {scheduleLabel(p)}
      </div>
      {p.live_run && p.schedule === "continuous" && (
        <span
          className="flex items-center gap-1 text-emerald-600"
          title={`Live since ${fmtWhen(p.live_run.started_at)} · last tick ${fmtWhen(p.live_run.last_tick_at)} loaded ${countOf(p.live_run.last_tick_rows, "row")}`}
        >
          <Radio className="h-3 w-3 animate-pulse" />
          streaming · {countOf(p.live_run.rows_loaded, "row")} · {countOf(p.live_run.ticks, "tick")}
        </span>
      )}
      {(p.retry_count ?? 0) > 0 && <div>retries: {p.retry_count}</div>}
    </div>
  );
}

/** The last run's verdict, when it was, and whether the pipeline moved since. */
function LastRunCell({ p }: { p: OverviewPipeline }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <StatusChip status={p.last_run_status} />
      {/* FOUND IN R183: the chip outlived the definition it vouched for. */}
      {p.changed_since_last_run && (
        <span
          className="text-[11px] text-amber-600 dark:text-amber-400"
          title="The pipeline changed after this run (an edit, or a newer version of the compiler): the next run executes something this status never checked."
        >
          changed since this run
        </span>
      )}
      {p.last_run_at ? (
        <span className="text-[11px] text-muted-foreground" title={fmtWhen(p.last_run_at)}>
          {ago(p.last_run_at)}
        </span>
      ) : null}
    </div>
  );
}

/** A pipeline row's own buttons: run or stop, favourite, duplicate, delete. */
function PipelineActions({ p, onChanged }: { p: OverviewPipeline; onChanged: () => void }) {
  const { session } = useAuth();
  const runFn = useServerFn(runEtlPipeline);
  const deleteFn = useServerFn(deleteEtlPipeline);
  const duplicateFn = useServerFn(duplicateEtlPipeline);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const cancelFn = useServerFn(cancelEtlRunFn);
  // A continuous pipeline's Stop: cancel its live run. The sweep will not
  // start another while the pipeline is paused; while it is active, it will.
  const stopLive = async () => {
    if (!p.live_run) return;
    setBusy(true);
    try {
      const res = await cancelFn({
        data: { access_token: session?.access_token ?? "", run_id: p.live_run.id },
      });
      if (!res.ok) {
        // FOUND FROM THE SURVEY (R78): this said "Stopping" whatever the
        // server answered.
        toast.error("Could not stop the run", {
          description: res.error ?? "The run could not be cancelled.",
        });
        return;
      }
      toast.success("Stopping — pause the pipeline too if it should stay stopped");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const res = await runFn({ data: { access_token: session?.access_token ?? "", id: p.id } });
      if (res.ok) toast.success(p.schedule === "continuous" ? "Streaming started" : "Run started");
      else toast.error(res.error ?? "Run did not start");
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async () => {
    try {
      const res = await duplicateFn({
        data: { access_token: session?.access_token ?? "", id: p.id },
      });
      toast.success(`Created "${res.name}"`);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <>
      {p.schedule === "continuous" && p.live_run ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          onClick={stopLive}
          disabled={busy}
          aria-label={`Stop ${p.name}`}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Square className="h-3.5 w-3.5" />
          )}
          <span className="ml-1">Stop</span>
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          onClick={runNow}
          disabled={busy}
          aria-label={`${p.schedule === "continuous" ? "Start" : "Run"} ${p.name}`}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          <span className="ml-1">{p.schedule === "continuous" ? "Start" : "Run"}</span>
        </Button>
      )}
      <StarButton kind="etl_pipeline" id={p.id} name={p.name} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={`More actions for ${p.name}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            onSelect={() => void duplicate()}
            title="A manual-schedule copy for staging or promotion"
          >
            <Copy className="mr-2 h-3.5 w-3.5" /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setConfirmDelete(true)}
          >
            <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{p.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The pipeline and its run history are removed. Data already loaded into the destination
              is not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                await deleteFn({
                  data: { access_token: session?.access_token ?? "", id: p.id },
                });
                toast.success("Pipeline deleted");
                onChanged();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ── New pipeline ────────────────────────────────────────────────────────────

function NewPipelineDialog({
  open,
  from,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** A template to start with chosen, and its name suggested. */
  from?: string | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { session } = useAuth();
  const saveFn = useServerFn(saveEtlPipeline);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"visual" | "code">("visual");
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Opened from a template link: that tile chosen, its name in the field.
  useEffect(() => {
    if (!open || !from) return;
    const t = ETL_TEMPLATES.find((x) => x.id === from);
    if (!t) return;
    setTemplateId(t.id);
    setName((cur) => cur || t.name);
  }, [open, from]);

  // R214: Enter in the name field skipped the button's in-flight guard.
  const create = useSingleFlight(async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const template = ETL_TEMPLATES.find((t) => t.id === templateId);
      const res = await saveFn({
        data: {
          access_token: session?.access_token ?? "",
          name: name.trim(),
          mode: template ? template.mode : mode,
          ...(template
            ? {
                description: template.description,
                requirements: template.requirements,
                ...(template.mode === "visual"
                  ? { graph: template.graph as unknown as Record<string, unknown> }
                  : { source_code: template.source_code }),
              }
            : mode === "visual"
              ? { graph: starterGraph() as unknown as Record<string, unknown> }
              : { source_code: codeTemplate() }),
        },
      });
      if ("stale" in res) throw new Error(res.error);
      onCreated(res.id);
      setName("");
      setTemplateId(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  });

  // Dismissing resets the form. Radix unmounts the content but not this
  // component, so without it a template stays selected across openings — and
  // since the tile TOGGLES, the next reader clicks the thing they want and
  // deselects it, ending up with a blank starter graph under a name they
  // chose for a sample. (Found doing exactly that.)
  const dismiss = () => {
    setName("");
    setTemplateId(null);
    setMode("visual");
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && dismiss()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New pipeline</DialogTitle>
          <DialogDescription>
            Start on the canvas and eject to code any time, or go straight to Python.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="etl-name">Name</Label>
            <Input
              id="etl-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="orders_daily"
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["visual", "Visual canvas", Workflow, "Sources → transforms → targets"],
                ["code", "Code", Code2, "Hand-written or AI-generated Python"],
              ] as const
            ).map(([value, label, Icon, hint]) => (
              <button
                aria-pressed={mode === value && !templateId}
                key={value}
                type="button"
                onClick={() => {
                  setMode(value);
                  setTemplateId(null);
                }}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors",
                  mode === value && !templateId
                    ? "border-primary bg-primary/5"
                    : "hover:border-primary/40",
                )}
              >
                <Icon className="mb-1 h-4 w-4" />
                <div className="text-sm font-medium">{label}</div>
                <div className="text-xs text-muted-foreground">{hint}</div>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">
              …or start from a sample pipeline (uses the bundled demo datasets)
            </Label>
            <div className="max-h-56 space-y-1.5 overflow-auto pr-1">
              {ETL_TEMPLATES.map((t) => (
                <button
                  aria-pressed={templateId === t.id}
                  key={t.id}
                  type="button"
                  onClick={() => setTemplateId(templateId === t.id ? null : t.id)}
                  className={cn(
                    "w-full rounded-lg border p-2.5 text-left transition-colors",
                    templateId === t.id ? "border-primary bg-primary/5" : "hover:border-primary/40",
                  )}
                >
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {t.mode === "visual" ? (
                      <Workflow className="h-3.5 w-3.5" />
                    ) : (
                      <Code2 className="h-3.5 w-3.5" />
                    )}
                    {t.name}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{t.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={dismiss}>
            Cancel
          </Button>
          <Button onClick={() => void create()} disabled={busy || !name.trim()}>
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Editor shell ────────────────────────────────────────────────────────────

type EditorPipeline = {
  id: string;
  name: string;
  description: string | null;
  mode: "visual" | "code";
  source_code: string;
  graph: EtlGraph | null;
  requirements: string;
  secret_refs: string;
  dest_catalog_source_id: string | null;
  schedule: "manual" | "hourly" | "daily" | "weekly" | "cron" | "continuous";
  /** Continuous only: seconds to wait after an empty tick before draining again. */
  poll_seconds: number;
  cron_expr: string | null;
  timezone: string | null;
  retry_count: number;
  alerts: {
    on_failure: boolean;
    on_success: boolean;
    on_recovery: boolean;
    on_data_issue?: boolean;
  } | null;
  allow_concurrent: boolean;
  default_params: Record<string, unknown> | null;
  run_after: string | null;
  /** null: none; []: every active model; names: these with their ancestors. */
  chain_sql_models: string[] | null;
  chain_ml_schedules: string[];
  is_active: boolean;
  timeout_minutes: number;
  /** pandas is what every pipeline was; spark is opt-in per pipeline. */
  engine: "pandas" | "spark";
};

function PipelineEditor({
  id,
  onBack,
  initialTab,
}: {
  id: string;
  onBack: () => void;
  /** The tab to start on, when a link asked for one. */
  initialTab?: "quarantine" | "runs";
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const { tokenRef, signedIn } = useTokenRef(token);
  const getFn = useServerFn(getEtlPipeline);
  const saveFn = useServerFn(saveEtlPipeline);
  const runFn = useServerFn(runEtlPipeline);

  const [p, setP] = useState<EditorPipeline | null>(null);
  const [dirty, setDirty] = useState(false);
  // The name the pipeline is saved under, for asking about unsaved edits: the
  // name in the editor may be one of them.
  const [savedName, setSavedName] = useState("");
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [tab, setTab] = useState<string>(initialTab ?? "build");
  // Runs started from this editor; the Runs tab reloads on each (R607).
  const [runsStarted, setRunsStarted] = useState(0);
  // The fingerprint of the definition this editor opened or last saved
  // (R287, sweep 9). Save sends it back and is refused when the stored
  // pipeline has moved on; then the editor says so.
  const fingerprintRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);

  // Loads the saved pipeline over the editor: on opening it, and after a
  // version is restored. Not when the session refreshes (R125): keyed on the
  // token, that put the saved copy back over unsaved edits every hour and
  // left Save enabled, so saving wrote the older copy.
  const reloadPipeline = useCallback(() => {
    // The session hydrates a beat after first render; firing with an empty
    // token would bounce the editor back to the list with a zod error.
    const token = tokenRef.current;
    if (!token) return;
    void (async () => {
      try {
        const res = await getFn({ data: { access_token: token, id } });
        const row = res.pipeline;
        fingerprintRef.current = row.fingerprint;
        setStale(false);
        setSavedName(row.name);
        setP({
          id: row.id,
          name: row.name,
          description: row.description,
          mode: row.mode as "visual" | "code",
          source_code: row.source_code,
          graph: normalizeGraph(row.graph),
          requirements: row.requirements,
          secret_refs: row.secret_refs,
          dest_catalog_source_id: row.dest_catalog_source_id,
          schedule: row.schedule as EditorPipeline["schedule"],
          cron_expr: row.cron_expr,
          timezone: row.timezone,
          retry_count: row.retry_count ?? 0,
          alerts: (row as { alerts?: EditorPipeline["alerts"] }).alerts ?? {
            on_failure: true,
            on_success: false,
            on_recovery: true,
            on_data_issue: true,
          },
          allow_concurrent: row.allow_concurrent ?? false,
          default_params: (row.default_params as Record<string, unknown> | null) ?? null,
          run_after: row.run_after,
          chain_sql_models: row.chain_sql_models ?? null,
          chain_ml_schedules: row.chain_ml_schedules ?? [],
          is_active: row.is_active,
          timeout_minutes: row.timeout_minutes,
          poll_seconds: row.poll_seconds ?? 5,
          engine: row.engine === "spark" ? "spark" : "pandas",
        });
      } catch (e) {
        toast.error((e as Error).message);
        onBack();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, signedIn]);
  useEffect(() => {
    reloadPipeline();
  }, [reloadPipeline]);

  const patch = (updates: Partial<EditorPipeline>) => {
    setP((prev) => (prev ? { ...prev, ...updates } : prev));
    setDirty(true);
  };

  const save = async (overwrite = false): Promise<boolean> => {
    if (!p) return false;
    // A binding the run would skip is refused here, where it can be fixed,
    // rather than found missing by the pipeline's code (R493). The server
    // refuses it too.
    const badBinding = secretBindingsError(p.secret_refs);
    if (badBinding) {
      toast.error(badBinding);
      setTab("settings");
      return false;
    }
    setSaving(true);
    try {
      const res = await saveFn({
        data: {
          access_token: token,
          id: p.id,
          name: p.name,
          description: p.description ?? undefined,
          mode: p.mode,
          source_code: p.source_code,
          graph:
            p.mode === "visual" && p.graph
              ? (p.graph as unknown as Record<string, unknown>)
              : undefined,
          requirements: p.requirements,
          secret_refs: p.secret_refs,
          dest_catalog_source_id: p.dest_catalog_source_id,
          schedule: p.schedule,
          cron_expr: p.cron_expr,
          timezone: p.timezone,
          retry_count: p.retry_count,
          alerts: p.alerts ?? undefined,
          allow_concurrent: p.allow_concurrent,
          default_params: p.default_params,
          run_after: p.run_after,
          chain_sql_models: p.chain_sql_models,
          chain_ml_schedules: p.chain_ml_schedules,
          is_active: p.is_active,
          timeout_minutes: p.timeout_minutes,
          poll_seconds: p.poll_seconds,
          engine: p.engine,
          // Overwriting is said in so many words: a save with neither is
          // refused, as a page opened before R287 would send (R303).
          ...(overwrite
            ? { overwrite: true as const }
            : { expected_fingerprint: fingerprintRef.current ?? undefined }),
        },
      });
      if ("stale" in res) {
        setStale(true);
        toast.error(res.error);
        return false;
      }
      fingerprintRef.current = res.fingerprint;
      setStale(false);
      setP((prev) => (prev ? { ...prev, source_code: res.source_code } : prev));
      setDirty(false);
      setSavedName(p.name);
      if (res.compile_error) {
        toast.warning(`Saved — but the graph can't run yet: ${res.compile_error}`);
      } else {
        toast.success("Saved");
      }
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const [paramsOpen, setParamsOpen] = useState(false);
  // The parameters the canvas's nodes read, for Run with parameters (R496).
  const paramReads = useMemo(
    () =>
      p?.mode === "visual"
        ? graphParamRefs(p.graph ?? starterGraph())
        : new Map<string, string | undefined>(),
    [p?.mode, p?.graph],
  );

  const runNow = async (params?: Record<string, unknown>) => {
    if (!p) return;
    if (dirty && !(await save())) return;
    setRunning(true);
    try {
      const res = await runFn({ data: { access_token: token, id: p.id, params } });
      if (res.ok) {
        toast.success("Run started");
        setRunsStarted((n) => n + 1);
        setTab("runs");
      } else toast.error(res.error ?? "Run did not start");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  /** Ask before unsaved edits are left behind; true when the editor may go. */
  async function mayLeave(what: string): Promise<boolean> {
    if (!dirty) return true;
    return Boolean(
      await confirmAsk({
        title: `Discard the changes to "${savedName}"?`,
        body: `They are not saved. ${what}`,
        actionLabel: "Discard changes",
      }),
    );
  }

  // FOUND IN R275: "← Pipelines", a link and a closed tab all dropped unsaved
  // edits without a word, though the editor knew it had them (Save was on).
  // The back button is the editor's own state, not a route, so it asks itself;
  // the blocker covers links and the tab.
  useBlocker({
    shouldBlockFn: async () => !(await mayLeave("Leaving the pipeline drops them.")),
    enableBeforeUnload: dirty,
    disabled: !dirty,
  });

  if (!p) {
    return (
      <div className="w-full space-y-3 p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[70vh] w-full" />
      </div>
    );
  }

  // A pipeline that reads a stream has a quarantine to show.
  const graphNodes = p.mode === "visual" ? (p.graph?.nodes ?? []) : [];
  const hasStreamSource = graphNodes.some(
    (n) => n.kind === "source" && isStreamSource(n.config as { type?: string }),
  );
  const nodeLabels = Object.fromEntries(graphNodes.map((n) => [n.id, n.label || n.id]));

  return (
    <div className="flex h-canvas w-full flex-col gap-3 p-3 md:p-4">
      {stale && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="pipeline-stale"
        >
          <span className="min-w-0 flex-1">
            This pipeline was changed in another tab or session, so Save did not write over it.
            Reload to see that version, dropping your edits here, or overwrite it with yours.
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => {
              setDirty(false);
              reloadPipeline();
            }}
          >
            Reload
          </Button>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void save(true)}>
            Overwrite with mine
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (await mayLeave("Going back to the list drops them.")) onBack();
            }}
          >
            ← Pipelines
          </Button>
          <Input
            aria-label="Pipeline name"
            value={p.name}
            onChange={(e) => patch({ name: e.target.value })}
            className="h-9 w-56 font-medium"
          />
          <Badge variant="outline" className="capitalize">
            {p.mode}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => void save()} disabled={saving || !dirty}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Save
          </Button>
          <Button onClick={() => runNow()} disabled={running}>
            {running ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-1 h-4 w-4" />
            )}
            Run now
          </Button>
          <Button
            variant="outline"
            size="icon"
            title="Run with parameters"
            onClick={() => setParamsOpen(true)}
            disabled={running}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <RunParamsDialog
        open={paramsOpen}
        defaults={p.default_params}
        reads={paramReads}
        onClose={() => setParamsOpen(false)}
        onRun={(params) => {
          setParamsOpen(false);
          void runNow(params);
        }}
      />

      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="w-fit">
          <TabsTrigger value="build">Build</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
          {(hasStreamSource || tab === "quarantine") && (
            <TabsTrigger value="quarantine">Quarantine</TabsTrigger>
          )}
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="build" className="mt-3 min-h-0 flex-1">
          {p.mode === "visual" ? (
            <CanvasBuilder
              pipelineId={p.id}
              destCatalogSourceId={p.dest_catalog_source_id}
              defaultParams={p.default_params}
              graph={p.graph ?? starterGraph()}
              beforePreview={() => (dirty ? save() : Promise.resolve(true))}
              onChange={(graph) => patch({ graph, requirements: requirementsFor(graph) })}
              onEject={(code) => {
                patch({ mode: "code", source_code: code });
                toast.info("Ejected to code — the canvas no longer applies.");
              }}
            />
          ) : (
            <CodeBuilder p={p} onPatch={patch} />
          )}
        </TabsContent>
        <TabsContent value="runs" className="mt-3 min-h-0 flex-1 overflow-auto">
          <RunsTab pipelineId={p.id} runsStarted={runsStarted} />
        </TabsContent>
        <TabsContent value="quarantine" className="mt-3 min-h-0 flex-1 overflow-auto">
          <QuarantineTab pipelineId={p.id} nodeLabels={nodeLabels} />
        </TabsContent>
        <TabsContent value="settings" className="mt-3 min-h-0 flex-1 overflow-auto">
          <SettingsTab p={p} onPatch={patch} onDeleted={onBack} onRestored={reloadPipeline} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/**
 * Run with parameters — the backfill door. Whatever JSON is entered reaches
 * entrypoint(inputs) merged over the pipeline's default params, and is pinned
 * on the run row so a re-run of "July 3-9" is forever attributable.
 */
function RunParamsDialog({
  open,
  defaults,
  reads,
  onClose,
  onRun,
}: {
  open: boolean;
  defaults: Record<string, unknown> | null;
  /** Parameters the canvas's nodes read, with the fallback written for each. */
  reads: Map<string, string | undefined>;
  onClose: () => void;
  onRun: (params: Record<string, unknown>) => void;
}) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (open) {
      // Opens on the keys this pipeline actually reads (R496): before, a
      // pipeline with no defaults opened on an example whose names nothing
      // read. The example stays for a pipeline whose canvas reads none (a code
      // pipeline reads `inputs` itself); one whose nodes read only names with
      // a fallback opens empty, with those names listed under the box.
      setText(
        JSON.stringify(
          runParamsDraft(defaults, reads) ??
            (reads.size ? {} : { start_date: "2026-08-01", end_date: "2026-08-07" }),
          null,
          2,
        ),
      );
    }
  }, [open, defaults, reads]);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run with parameters</DialogTitle>
          <DialogDescription>
            Delivered to entrypoint(inputs) on top of the pipeline defaults — the standard way to
            backfill a window or rerun one partition.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          className="font-mono text-xs"
          aria-label="Run parameters (JSON)"
        />
        {reads.size > 0 ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            This pipeline&apos;s nodes read{" "}
            {[...reads].map(([name, fallback], i) => (
              <span key={name}>
                {i ? ", " : ""}
                <code className="font-mono">{name}</code>
                {fallback !== undefined ? ` (falls back to "${fallback}")` : ""}
              </span>
            ))}
            . A name left out uses the pipeline&apos;s default parameter, else the fallback written
            in the field, else empty.
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              try {
                const parsed = JSON.parse(text) as Record<string, unknown>;
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                  throw new Error("Parameters must be a JSON object");
                }
                onRun(parsed);
              } catch (e) {
                toast.error(`Invalid JSON: ${(e as Error).message}`);
              }
            }}
          >
            <Play className="mr-1 h-4 w-4" /> Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Canvas builder ──────────────────────────────────────────────────────────

/**
 * Run this node on sampled sources in the sandbox and show the frame it
 * produces. Polls the preview session until it lands; the pipeline itself is
 * untouched (no loads, no watermark movement).
 */
/** Datasets already on the platform: uploads, prep outputs, connector syncs. */
function PlatformDatasetPicker({
  tableId,
  onPick,
}: {
  tableId: string;
  onPick: (t: { id: string; name: string }) => void;
}) {
  const [tables, setTables] = useState<{ id: string; name: string; parquet_rows: number | null }[]>(
    [],
  );
  useEffect(() => {
    void (async () => {
      const { data } = await supabase
        .from("user_data_tables")
        .select("id, name, parquet_rows")
        .order("name");
      setTables((data ?? []) as typeof tables);
    })();
  }, []);
  return (
    <Field label="Dataset">
      <Select
        value={tableId}
        onValueChange={(v) => {
          const t = tables.find((x) => x.id === v);
          if (t) onPick({ id: t.id, name: t.name });
        }}
      >
        <SelectTrigger aria-label="Dataset" className="h-8">
          <SelectValue placeholder="Choose a dataset" />
        </SelectTrigger>
        <SelectContent>
          {tables.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
              {t.parquet_rows != null ? ` (${countOf(t.parquet_rows, "row")})` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function NodePreview({
  pipelineId,
  nodeId,
  beforePreview,
  onColumns,
}: {
  pipelineId: string;
  nodeId: string;
  /** Saves unsaved edits first; the preview runs what is saved. */
  beforePreview?: () => Promise<boolean>;
  /** Column names this preview resolved, so the field editors can offer them. */
  onColumns?: (nodeId: string, columns: string[]) => void;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const startFn = useServerFn(previewEtlNode);
  const pollFn = useServerFn(getEtlPreview);
  const [state, setState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [result, setResult] = useState<EtlPreviewResult["preview"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const run = async () => {
    // The preview runs the saved pipeline: save edits first, as Run now does.
    // A save that fails has said why in its own toast.
    if (beforePreview && !(await beforePreview())) return;
    setState("running");
    setError(null);
    setResult(null);
    setOpen(true);
    try {
      const { session_id } = await startFn({
        data: { access_token: token, pipeline_id: pipelineId, node_id: nodeId },
      });
      const startedAt = Date.now();
      for (;;) {
        if (cancelled.current) return;
        if (Date.now() - startedAt > 180_000) throw new Error("Preview timed out after 3 minutes");
        await new Promise((r) => setTimeout(r, 2500));
        const res = await pollFn({ data: { access_token: token, session_id } });
        if (res.status === "succeeded" && res.preview) {
          setResult(res.preview);
          setState("done");
          // The run reports every ancestor's columns, not just this node's,
          // so configuring a transform doesn't require previewing its parent
          // first.
          for (const [id, cols] of Object.entries(res.preview.columns_by_node ?? {})) {
            onColumns?.(id, cols.map(String));
          }
          onColumns?.(
            nodeId,
            res.preview.columns.map((col) => String(col.name)),
          );
          return;
        }
        if (["error", "stopped"].includes(res.status)) {
          throw new Error(res.error ?? "Preview failed");
        }
      }
    } catch (e) {
      if (cancelled.current) return;
      setError((e as Error).message);
      setState("failed");
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className="h-7 w-full text-xs" onClick={run}>
        <Eye className="mr-1 h-3.5 w-3.5" /> Preview data
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-sm">
              Data preview
              {result ? (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {result.rows.length} of {countOf(result.total_sampled, "sampled row")}
                </span>
              ) : null}
            </DialogTitle>
          </DialogHeader>
          {state === "running" && (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Running sampled preview in the sandbox…
            </div>
          )}
          {state === "failed" && (
            <div className="whitespace-pre-wrap py-4 font-mono text-xs text-red-500">{error}</div>
          )}
          {state === "done" && result && (
            <div className="min-h-0 flex-1 overflow-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted">
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c.name} className="px-2 py-1.5 text-left font-medium">
                        {c.name}
                        <span className="ml-1 font-normal text-muted-foreground">{c.type}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r, i) => (
                    <tr key={i} className="border-t">
                      {result.columns.map((c) => (
                        <td key={c.name} className="px-2 py-1 font-mono">
                          <ResultValue value={r[c.name]} nullLabel="∅" className="max-w-56" />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

const QUALITY_CHECK_OPTIONS: { value: QualityRule["check"]; label: string }[] = [
  { value: "not_null", label: "Not null" },
  { value: "unique", label: "Unique" },
  { value: "range", label: "In range" },
  { value: "regex", label: "Matches regex" },
  { value: "allowed_values", label: "Allowed values" },
  { value: "row_count_min", label: "Min row count" },
];

/** Per-gate rule list: check, column/params, and what a violation does. */
function QualityRulesEditor({
  rules,
  onChange,
  columns,
}: {
  rules: QualityRule[];
  onChange: (rules: QualityRule[]) => void;
  /** Upstream columns, so the rule's column is picked rather than typed. */
  columns: string[];
}) {
  const patch = (i: number, p: Partial<QualityRule>) =>
    onChange(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-muted-foreground">Rules</div>
      {rules.map((r, i) => (
        <div key={i} className="space-y-1.5 rounded-md border p-2">
          <div className="grid grid-cols-2 gap-1.5">
            <Select
              value={r.check}
              onValueChange={(v) => patch(i, { check: v as QualityRule["check"] })}
            >
              <SelectTrigger aria-label={`Rule ${i + 1} check`} className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {QUALITY_CHECK_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={r.severity}
              onValueChange={(v) => patch(i, { severity: v as QualityRule["severity"] })}
            >
              <SelectTrigger aria-label={`Rule ${i + 1} on failure`} className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fail">Fail the run</SelectItem>
                <SelectItem value="warn">Warn and continue</SelectItem>
                {/* A row count has no offending rows to drop. Offering it
                    here was the reason a gate could be saved asking for
                    something the compiler quietly turned into "fail". */}
                {r.check !== "row_count_min" && <SelectItem value="drop">Drop bad rows</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          {r.check !== "row_count_min" && (
            <ColumnCombo
              value={r.column ?? ""}
              onChange={(v) => patch(i, { column: v })}
              columns={columns}
              className="w-full"
            />
          )}
          {(r.check === "range" || r.check === "row_count_min") && (
            <div className="grid grid-cols-2 gap-1.5">
              <Input
                aria-label={`Rule ${i + 1} minimum`}
                type="number"
                placeholder="min"
                className="h-7 font-mono text-xs"
                value={r.min ?? ""}
                onChange={(e) =>
                  patch(i, { min: e.target.value === "" ? undefined : Number(e.target.value) })
                }
              />
              {r.check === "range" && (
                <Input
                  aria-label={`Rule ${i + 1} maximum`}
                  type="number"
                  placeholder="max"
                  className="h-7 font-mono text-xs"
                  value={r.max ?? ""}
                  onChange={(e) =>
                    patch(i, { max: e.target.value === "" ? undefined : Number(e.target.value) })
                  }
                />
              )}
            </div>
          )}
          {r.check === "regex" && (
            <Input
              aria-label={`Rule ${i + 1} pattern`}
              placeholder="^[A-Z]{2}-\\d+$"
              className="h-7 font-mono text-xs"
              value={r.pattern ?? ""}
              onChange={(e) => patch(i, { pattern: e.target.value })}
            />
          )}
          {r.check === "allowed_values" && (
            <CommaListInput
              aria-label={`Rule ${i + 1} allowed values`}
              placeholder="comma,separated,values"
              className="h-7 font-mono text-xs"
              list={r.values ?? NO_ITEMS}
              onList={(values) => patch(i, { values })}
            />
          )}
          <Button
            aria-label={`Remove rule on ${r.column || `row ${i + 1}`}`}
            variant="ghost"
            size="sm"
            className="h-6 w-full text-xs text-muted-foreground"
            onClick={() => onChange(rules.filter((_, j) => j !== i))}
          >
            Remove rule
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="h-7 w-full text-xs"
        onClick={() => onChange([...rules, { check: "not_null", column: "", severity: "fail" }])}
      >
        Add rule
      </Button>
    </div>
  );
}

const NODE_STYLE: Record<EtlNode["kind"], { ring: string; chip: string; icon: typeof Shuffle }> = {
  source: {
    ring: "border-emerald-500/50",
    chip: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    icon: ArrowUpFromLine,
  },
  transform: {
    ring: "border-sky-500/50",
    chip: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    icon: Shuffle,
  },
  target: {
    ring: "border-violet-500/50",
    chip: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    icon: ArrowDownToLine,
  },
};

type FlowData = { node: EtlNode };

function EtlFlowNode({ data, selected }: NodeProps) {
  const node = (data as FlowData).node;
  const style = NODE_STYLE[node.kind];
  const Icon = nodeTypeIcon(node.kind, (node.config as { type: string }).type) ?? style.icon;
  return (
    <div
      className={cn(
        "min-w-40 rounded-lg border-2 bg-card px-3 py-2 shadow-sm",
        style.ring,
        selected && "ring-2 ring-primary",
      )}
    >
      {node.kind !== "source" && <Handle type="target" position={Position.Left} />}
      <div className="flex items-center gap-2">
        <span className={cn("rounded p-1", style.chip)}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-xs font-medium">{node.label || node.id}</div>
          <div className="truncate text-[10px] text-muted-foreground">{typeLabel(node)}</div>
        </div>
      </div>
      {node.kind !== "target" && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

const NODE_TYPES = { etl: EtlFlowNode };

function CanvasBuilder({
  graph,
  pipelineId,
  beforePreview,
  onChange,
  onEject,
  destCatalogSourceId,
  defaultParams,
}: {
  graph: EtlGraph;
  pipelineId: string;
  /** Saves unsaved edits first: a preview runs the saved pipeline. False when the save failed. */
  beforePreview?: () => Promise<boolean>;
  onChange: (g: EtlGraph) => void;
  onEject: (code: string) => void;
  /** The pipeline's default storage destination (Settings), for targets that pick no bucket. */
  destCatalogSourceId?: string | null;
  /** The pipeline's default parameters (Settings): what `{{params.x}}` offers. */
  defaultParams?: Record<string, unknown> | null;
}) {
  const paramTokens = useMemo(() => etlParamTokens(defaultParams, graph), [defaultParams, graph]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  // Column names each node's preview resolved. Kept here rather than inside
  // the preview dialog so configuring node B can offer the columns node A
  // produced — which is the only way a column picker is useful at all.
  const [columnsByNode, setColumnsByNode] = useState<Record<string, string[]>>({});
  const rememberColumns = useCallback(
    (nodeId: string, columns: string[]) =>
      setColumnsByNode((prev) => ({ ...prev, [nodeId]: columns })),
    [],
  );
  // Every node's columns: a preview's, else what a source picker kept on the
  // node, else worked out step by step from upstream (src/lib/etlColumns.ts),
  // so a picker two steps below a source lists columns before any preview.
  const knownColumns = useMemo(() => {
    const known: Record<string, string[]> = {};
    for (const n of graph.nodes) {
      const kept = knownSourceColumns(n);
      if (kept.length) known[n.id] = kept;
    }
    return propagateColumns(graph, { ...known, ...columnsByNode });
  }, [graph, columnsByNode]);
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const compiled = useMemo(() => {
    try {
      return { ok: true as const, code: compileGraph(graph) };
    } catch (e) {
      return { ok: false as const, error: (e as Error).message };
    }
  }, [graph]);

  // XYFlow in controlled mode sends `dimensions` (and other) changes that MUST
  // be applied back to the node array, or every node stays visibility:hidden
  // waiting to be measured. So the flow nodes live in their own state fed
  // through applyNodeChanges, and the graph is synced FROM that state for the
  // pieces it owns (positions, removals) — while a structural change in the
  // graph (add node, config edit) rebuilds the state, preserving measurements.
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]);
  useEffect(() => {
    setFlowNodes((prev) =>
      graph.nodes.map((n) => {
        const old = prev.find((f) => f.id === n.id);
        return {
          ...(old ?? {}),
          id: n.id,
          type: "etl",
          position: n.position ?? old?.position ?? { x: 100, y: 100 },
          data: { node: n },
          selected: n.id === selectedId,
        } as FlowNode;
      }),
    );
  }, [graph.nodes, selectedId]);

  const flowEdges: FlowEdge[] = useMemo(
    () =>
      graph.edges.map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        animated: true,
      })),
    [graph.edges],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setFlowNodes((nds) => applyNodeChanges(changes, nds));
      const removed = new Set(
        changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id),
      );
      const moved = changes.filter(
        (c): c is Extract<NodeChange, { type: "position" }> =>
          c.type === "position" && Boolean(c.position),
      );
      if (!removed.size && !moved.length) return;
      const positions = new Map(moved.map((c) => [c.id, c.position!]));
      const next: EtlGraph = {
        nodes: graph.nodes
          .filter((n) => !removed.has(n.id))
          .map((n) => (positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n)),
        edges: graph.edges.filter((e) => !removed.has(e.from) && !removed.has(e.to)),
      };
      if (removed.size && selectedId && removed.has(selectedId)) setSelectedId(null);
      onChange(next);
    },
    [graph, onChange, selectedId],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = new Set(
        changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id),
      );
      if (!removed.size) return;
      onChange({ ...graph, edges: graph.edges.filter((e) => !removed.has(e.id)) });
    },
    [graph, onChange],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      if (graph.edges.some((e) => e.from === conn.source && e.to === conn.target)) return;
      onChange({
        ...graph,
        edges: [
          ...graph.edges,
          { id: `e${Date.now().toString(36)}`, from: conn.source, to: conn.target },
        ],
      });
    },
    [graph, onChange],
  );

  /**
   * Add a node and, when one is selected, WIRE IT UP AND PUT IT AFTER IT.
   *
   * Every added node used to land on a fixed column at `80 + (count % 6) * 90`
   * and arrive unconnected, so a ten-step pipeline was nine hand-drags between
   * two 8px handles, over nodes that started overlapping at the seventh. The
   * graphs this product is for are longer than that, and the sample templates
   * were the only realistic way to get one.
   *
   * The rules are the ones the compiler already enforces, so an auto-edge can
   * never build a graph that will not compile: a source takes no input; a
   * target gives no output; and a target already holding its one input is not
   * extended. Anything the rules refuse simply lands unconnected, exactly as
   * before, and the canvas says so.
   */
  const addNode = (kind: EtlNode["kind"], type: string, label: string) => {
    const nextNum =
      graph.nodes.reduce((max, n) => {
        const m = /^n(\d+)$/.exec(n.id);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0) + 1;
    const id = `n${nextNum}`;
    const from = graph.nodes.find((n) => n.id === selectedId) ?? null;
    const chain = shouldChain(kind, from);
    const position = placeNode(kind, from, graph.nodes.length);
    onChange({
      ...graph,
      nodes: [...graph.nodes, { id, kind, label, config: defaultNodeConfig(kind, type), position }],
      edges: chain
        ? [...graph.edges, { id: `e${Date.now().toString(36)}`, from: from!.id, to: id }]
        : graph.edges,
    });
    setSelectedId(id);
  };

  const selected = graph.nodes.find((n) => n.id === selectedId) ?? null;
  const updateSelected = (config: EtlNode["config"], label?: string) => {
    if (!selected) return;
    onChange({
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === selected.id ? { ...n, config, ...(label !== undefined ? { label } : {}) } : n,
      ),
    });
  };

  return (
    <div className="flex h-full min-h-0 gap-3">
      <div className="relative min-w-0 flex-1 overflow-hidden rounded-lg border">
        {/* R664: one toolbar that wraps. The add menus and Code / Eject were
            two absolute groups pinned to opposite corners; once the inspector
            took half an 800px window they met, and Code sat on top of Target,
            so no target could be added (seen on 8080). Now Code / Eject drop
            to a second row instead. The row lets drags through to the canvas
            between the buttons. */}
        <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-wrap items-start gap-1">
          <div className="pointer-events-auto flex gap-1">
            <AddMenu
              kind="source"
              label="Source"
              items={SOURCE_TYPES}
              onPick={(t, l) => addNode("source", t, l)}
            />
            <AddMenu
              kind="transform"
              label="Transform"
              items={TRANSFORM_TYPES}
              onPick={(t, l) => addNode("transform", t, l)}
            />
            <AddMenu
              kind="target"
              label="Target"
              items={TARGET_TYPES}
              onPick={(t, l) => addNode("target", t, l)}
            />
          </div>
          <div className="pointer-events-auto ml-auto flex gap-1">
            <Button
              size="sm"
              variant={showCode ? "default" : "outline"}
              aria-pressed={showCode}
              onClick={() => setShowCode((v) => !v)}
            >
              <Code2 className="mr-1 h-3 w-3" /> Code
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!compiled.ok) {
                  toast.error(`Fix the graph first: ${compiled.error}`);
                  return;
                }
                onEject(compiled.code);
              }}
            >
              Eject to code
            </Button>
          </div>
        </div>
        {/* R664: starts right of the zoom controls (bottom left, 15px in, 26px
            wide). From left-2 it sat on top of Fit View, seen on 8080 with a
            target that had no input yet. */}
        {!compiled.ok && (
          <div className="absolute bottom-2 left-12 right-2 z-10 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400">
            {compiled.error}
          </div>
        )}
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={(_, n) => setSelectedId(n.id)}
          onPaneClick={() => setSelectedId(null)}
          onEdgeDoubleClick={(_, edge) =>
            onChange({ ...graph, edges: graph.edges.filter((e) => e.id !== edge.id) })
          }
          deleteKeyCode={["Backspace", "Delete"]}
          fitView
          // R667: Fit View stopped at React Flow's default 0.5 and cut the
          // graph at both edges beside the inspector in a narrow window (seen
          // on 8080 at 800px: six columns in about 445px). The swarm canvas
          // had the same fix.
          minZoom={CANVAS_MIN_ZOOM}
          fitViewOptions={{ minZoom: CANVAS_MIN_ZOOM }}
          proOptions={{ hideAttribution: true }}
          colorMode={isDark ? "dark" : "light"}
        >
          <Background gap={16} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {showCode && (
        <div className="w-[30rem] shrink-0 overflow-hidden rounded-lg border">
          <div className="border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">
            Generated Python — exactly what a run executes
          </div>
          <div className="h-[calc(100%-2rem)] overflow-auto">
            <CodeMirror
              value={compiled.ok ? compiled.code : `# ${compiled.error}\n`}
              extensions={[python(), editorName("Generated Python")]}
              theme={isDark ? vscodeDark : vscodeLight}
              editable={false}
              basicSetup={{ lineNumbers: true, foldGutter: false }}
            />
          </div>
        </div>
      )}

      {selected && !showCode && (
        <div className="w-80 shrink-0 overflow-auto rounded-lg border p-3">
          <NodePanel
            // Keyed by node: the panel holds draft state for fields a saved
            // config cannot represent mid-edit (a rename row with no "from"
            // yet), and that draft must not follow the reader to another node.
            key={selected.id}
            node={selected}
            graph={graph}
            pipelineId={pipelineId}
            beforePreview={beforePreview}
            destCatalogSourceId={destCatalogSourceId}
            paramTokens={paramTokens}
            columnsByNode={knownColumns}
            onColumns={rememberColumns}
            onChange={updateSelected}
            onDelete={() => {
              onChange({
                nodes: graph.nodes.filter((n) => n.id !== selected.id),
                edges: graph.edges.filter((e) => e.from !== selected.id && e.to !== selected.id),
              });
              setSelectedId(null);
            }}
          />
        </div>
      )}
    </div>
  );
}

function AddMenu({
  kind,
  label,
  items,
  onPick,
}: {
  kind: EtlNode["kind"];
  label: string;
  items: readonly { type: string; label: string }[];
  onPick: (type: string, label: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="mr-1 h-3 w-3" /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items.map((it) => {
          const Icon = nodeTypeIcon(kind, it.type);
          return (
            <DropdownMenuItem key={it.type} onClick={() => onPick(it.type, it.label)}>
              {Icon ? <Icon className="mr-2 h-3.5 w-3.5 text-muted-foreground" /> : null}
              {it.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── Node config panel ───────────────────────────────────────────────────────

/** "schema.table" → its parts; a bare name is a table with no schema. */
function qualifiedParts(fqn: string | undefined): { schema: string; table: string } {
  const s = (fqn ?? "").trim();
  const i = s.indexOf(".");
  return i < 0 ? { schema: "", table: s } : { schema: s.slice(0, i), table: s.slice(i + 1) };
}

function NodePanel({
  node,
  graph,
  pipelineId,
  beforePreview,
  onChange,
  onDelete,
  columnsByNode,
  onColumns,
  destCatalogSourceId,
  paramTokens,
}: {
  node: EtlNode;
  graph: EtlGraph;
  pipelineId: string;
  beforePreview?: () => Promise<boolean>;
  /** `{{params.x}}` this pipeline can reference (R496). */
  paramTokens: TemplateToken[];
  onChange: (config: EtlNode["config"], label?: string) => void;
  onDelete: () => void;
  /** Columns a preview has resolved, per node id. */
  columnsByNode: Record<string, string[]>;
  onColumns: (nodeId: string, columns: string[]) => void;
  destCatalogSourceId?: string | null;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const [storageSources, setStorageSources] = useState<CatalogSource[]>([]);
  const [connections, setConnections] = useState<WarehouseConnectionSummary[]>([]);
  const [saasConnections, setSaasConnections] = useState<
    { id: string; name: string; provider: string }[]
  >([]);
  // The list came back, so an empty one means none, not "not loaded yet".
  const [saasLoaded, setSaasLoaded] = useState(false);
  const listConnFn = useServerFn(listWarehouseConnections);
  const listSaasFn = useServerFn(listSaasConnections);

  const c = node.config as { type: string } & Record<string, unknown>;
  const TypeIcon = nodeTypeIcon(node.kind, c.type);
  const needsStorage = c.type === "object_storage";
  const needsDb = c.type === "database";
  const needsSaas = c.type === "saas";

  // A transform is configured against the columns arriving from upstream, not
  // its own output — those don't exist until it runs. Fall back to this node's
  // own known columns for a source, where input and output are the same thing.
  // The rows reaching this node are change events (a CDC source, through row-wise steps).
  const cdcInput = useMemo(() => {
    const from = graph.edges.find((e) => e.to === node.id)?.from;
    return !!from && cdcLineage(graph).ids.has(from);
  }, [graph, node.id]);
  // What Replace would leave in the table, when a run brings only part of it.
  const replaceNote = useMemo(() => {
    if (cdcInput)
      return "Change data capture brings only what changed, so Replace would leave the table with one run's changes. Choose Merge to keep a copy, or Append to keep every change.";
    const up = new Set([node.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const e of graph.edges)
        if (up.has(e.to) && !up.has(e.from)) {
          up.add(e.from);
          grew = true;
        }
    }
    return graph.nodes.some(
      (n) =>
        up.has(n.id) &&
        n.kind === "source" &&
        (n.config as { incremental?: { cursor_column?: string } }).incremental?.cursor_column,
    )
      ? "The source brings only the rows past its cursor, so each run leaves the table with the new rows alone. Choose Merge or Append to keep the earlier ones."
      : null;
  }, [cdcInput, graph, node.id]);
  const upstreamColumns = useMemo(() => {
    const ins = graph.edges.filter((e) => e.to === node.id).map((e) => e.from);
    const seen = new Set<string>();
    for (const id of ins) for (const col of columnsByNode[id] ?? []) seen.add(col);
    if (!seen.size) for (const col of columnsByNode[node.id] ?? []) seen.add(col);
    return [...seen];
  }, [graph.edges, node.id, columnsByNode]);

  useEffect(() => {
    if (needsStorage) {
      listCatalogSources()
        .then((all) => setStorageSources(all.filter((s) => s.kind === "object_storage")))
        .catch(() => {});
    }
    if (needsDb && session?.access_token) {
      listConnFn({ data: { access_token: session.access_token } })
        .then((res) => {
          if (res.ok) setConnections(res.connections);
        })
        .catch(() => {});
    }
    if (needsSaas && session?.access_token) {
      listSaasFn({ data: { access_token: session.access_token } })
        .then((rows) => {
          setSaasConnections(
            rows.map((r) => ({ id: r.id, name: r.name, provider: r.provider as string })),
          );
          setSaasLoaded(true);
        })
        .catch(() => {});
    }
    // The token belongs in here: without it a picker that ran before the
    // session was ready would stay empty for good rather than filling in when
    // it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsStorage, needsDb, needsSaas, node.id, session?.access_token]);

  const set = (updates: Record<string, unknown>) =>
    onChange({ ...node.config, ...updates } as EtlNode["config"]);
  // Columns a picker learned about what it picked: kept beside the preview's,
  // so the cursor, the merge keys and downstream transforms list them at once.
  const remember = (cols?: string[]) => {
    if (cols?.length) onColumns(node.id, cols);
  };
  // The same columns kept on the source node, so the next visit to the editor
  // still knows them (src/lib/etlColumns.ts). The run ignores them.
  const keep = (cols?: string[]) =>
    node.kind === "source" && cols?.length ? { known_columns: cols.slice(0, 500) } : {};

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Badge variant="outline" className="capitalize">
          {TypeIcon ? <TypeIcon className="mr-1 inline h-3 w-3" /> : null}
          {node.kind} · {typeLabel(node)}
        </Badge>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          aria-label={`Remove ${node.label || typeLabel(node)} from the pipeline`}
          title="Remove"
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div>
        <Label className="text-xs">Label</Label>
        <Input
          aria-label="Label"
          value={node.label ?? ""}
          onChange={(e) => onChange(node.config, e.target.value)}
          className="h-8"
        />
      </div>
      <NodePreview
        pipelineId={pipelineId}
        nodeId={node.id}
        beforePreview={beforePreview}
        onColumns={onColumns}
      />

      {needsStorage && (
        <div>
          <Label className="text-xs">Bucket (Data Catalog storage source)</Label>
          <Select
            value={(c.catalog_source_id as string) ?? ""}
            onValueChange={(v) => set({ catalog_source_id: v || undefined })}
          >
            <SelectTrigger aria-label="Bucket (Data Catalog storage source)" className="h-8">
              <SelectValue
                placeholder={node.kind === "target" ? "Pipeline destination" : "Choose a bucket"}
              />
            </SelectTrigger>
            <SelectContent>
              {storageSources.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {node.kind === "target" && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Empty = the pipeline destination chosen under Settings.
            </p>
          )}
        </div>
      )}
      {needsDb && (
        <div>
          <Label className="text-xs">Connection</Label>
          <Select
            value={(c.connection_id as string) ?? ""}
            onValueChange={(v) => {
              const conn = connections.find((x) => x.id === v);
              set({ connection_id: v || undefined, provider: conn?.provider });
            }}
          >
            <SelectTrigger aria-label="Connection" className="h-8">
              <SelectValue placeholder="Choose a connection" />
            </SelectTrigger>
            <SelectContent>
              {connections.map((x) => (
                <SelectItem key={x.id} value={x.id}>
                  {x.name} ({x.provider})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {typeof c.provider === "string" &&
            c.provider &&
            !(node.kind === "target"
              ? pipelineCapability(c.provider)?.target
              : pipelineCapability(c.provider)?.source) && (
              <p className="mt-1 text-[11px] text-red-500">
                {c.provider === "lakehouse"
                  ? `For the lakehouse, add a Lakehouse table ${node.kind} instead of this step.`
                  : `${c.provider} connections aren't pipeline ${node.kind}s yet; stage through object storage instead.`}
              </p>
            )}
          {typeof c.provider === "string" &&
            node.kind === "target" &&
            nativeWarehouseTarget(c.provider) && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Loads through the warehouse&apos;s native bulk path.
              </p>
            )}
          {typeof c.provider === "string" &&
            node.kind === "target" &&
            pipelineCapability(c.provider)?.targetNote && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {pipelineCapability(c.provider)?.targetNote}
              </p>
            )}
        </div>
      )}

      {c.type === "lakehouse" && (
        <>
          {node.kind === "source" ? (
            <>
              <Field label="Read">
                <Select
                  value={(c.mode as string) ?? "table"}
                  onValueChange={(v) => set({ mode: v })}
                >
                  <SelectTrigger aria-label="Read" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="table">Whole table</SelectItem>
                    <SelectItem value="query">SQL query</SelectItem>
                    <SelectItem value="cdc">Change data capture</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <LakehousePicker
                token={token}
                schema={(c.schema as string) ?? ""}
                table={(c.table as string) ?? ""}
                withTable={c.mode !== "query"}
                onChange={(v) => {
                  set({
                    ...(v.schema !== undefined ? { schema: v.schema } : {}),
                    ...(v.table !== undefined ? { table: v.table } : {}),
                    ...keep(v.columns),
                  });
                  remember(v.columns);
                }}
              />
              {c.mode === "query" ? (
                <Field label="Query (schema-qualified)">
                  <Textarea
                    aria-label="Query (schema-qualified)"
                    rows={3}
                    className="font-mono text-xs"
                    value={(c.query as string) ?? ""}
                    onChange={(e) => set({ query: e.target.value })}
                    placeholder="SELECT * FROM analytics.orders WHERE amount > 100"
                  />
                </Field>
              ) : c.mode === "cdc" ? (
                <CdcFields token={token} config={c} columns={upstreamColumns} onChange={set} />
              ) : null}
            </>
          ) : (
            <>
              <LakehousePicker
                token={token}
                schema={(c.schema as string) ?? ""}
                table={(c.table as string) ?? ""}
                allowNew
                onChange={(v) =>
                  set({
                    ...(v.schema !== undefined ? { schema: v.schema } : {}),
                    ...(v.table !== undefined ? { table: v.table } : {}),
                  })
                }
              />
              <Field label="Write mode">
                <Select
                  value={(c.write_mode as string) ?? "replace"}
                  onValueChange={(v) => set({ write_mode: v })}
                >
                  <SelectTrigger aria-label="Write mode" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="replace" disabled={cdcInput}>
                      Replace
                    </SelectItem>
                    <SelectItem value="append">Append</SelectItem>
                    <SelectItem value="merge">Merge (upsert)</SelectItem>
                  </SelectContent>
                </Select>
                {replaceNote && ((c.write_mode as string) ?? "replace") === "replace" && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                    {replaceNote}
                  </p>
                )}
              </Field>
              {c.write_mode === "merge" && (
                <MergeFields
                  merge={c.merge as MergeOptions | undefined}
                  primaryKey={(c.primary_key as string[]) ?? []}
                  columns={upstreamColumns}
                  where="lakehouse"
                  strategies={mergeStrategiesFor({ kind: "lakehouse" })}
                  cdc={cdcInput}
                  onChange={(patch) => set(patch)}
                />
              )}
            </>
          )}
          <p className="text-[11px] text-muted-foreground">
            {node.kind === "target"
              ? "Writes commit to the lakehouse as ACID snapshots. The pipeline owner must have access to the schema — share it from Admin → IAM."
              : "Read as the pipeline's owner, who must have access to the schema — share it from Admin → IAM."}
          </p>
        </>
      )}
      {isStreamSource(c as { type?: string }) && node.kind === "source" && (
        <StreamSourceFields cfg={c as unknown as StreamSourceConfig} set={set} />
      )}
      {c.type === "ingest" && node.kind === "source" && (
        <p className="text-[11px] text-muted-foreground">
          Drains rows pushed to <span className="font-mono">POST /api/etl/ingest</span> with this
          pipeline&apos;s trigger token (Settings → External trigger). Each run loads everything
          received since the last run — push, then trigger a run for near-real-time.
        </p>
      )}
      {c.type === "catalog_asset" && node.kind === "source" && (
        <>
          <CatalogAssetPicker
            token={token}
            assetId={(c.asset_id as string) ?? ""}
            onPick={(cfg, cols) => {
              onChange(
                {
                  ...cfg,
                  incremental: c.incremental as { cursor_column: string } | undefined,
                  ...keep(cols),
                } as EtlNode["config"],
                node.label && node.label !== "Data Catalog asset"
                  ? node.label
                  : cfg.fqn.replace(/\/(\*\*\/)?\*\.[a-z0-9]+$/i, ""),
              );
              remember(cols);
            }}
          />
          <p className="text-[11px] text-muted-foreground">
            Read the way the asset&apos;s source is read — a warehouse table through its connection,
            a bucket file through its storage source, a lakehouse table through the engine — with
            the same credentials and access checks. Lineage records the asset.
          </p>
        </>
      )}
      {c.type === "platform_dataset" && node.kind === "source" && (
        <PlatformDatasetPicker
          tableId={(c.table_id as string) ?? ""}
          onPick={(t) => set({ table_id: t.id, table_name: t.name })}
        />
      )}
      {c.type === "object_storage" && node.kind === "source" && (
        <>
          <StoragePathPicker
            token={token}
            sourceId={(c.catalog_source_id as string) || undefined}
            path={(c.path as string) ?? ""}
            format={(c.format as string) ?? "csv"}
            paramTokens={paramTokens}
            onChange={(v) => {
              set({
                ...(v.path !== undefined ? { path: v.path } : {}),
                ...(v.format ? { format: v.format } : {}),
                ...keep(v.columns),
              });
              remember(v.columns);
            }}
          />
          <Field label="Format">
            <Select value={c.format as string} onValueChange={(v) => set({ format: v })}>
              <SelectTrigger aria-label="Format" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["csv", "tsv", "json", "jsonl", "parquet", "xlsx"].map((f) => (
                  <SelectItem key={f} value={f}>
                    {f.toUpperCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
      {c.type === "database" && node.kind === "source" && (
        <>
          <Field label="Read">
            <Select
              value={c.mode as string}
              onValueChange={(v) =>
                set(
                  v !== "cdc"
                    ? { mode: v }
                    : // A source with no log to read takes its changes by column.
                      c.provider && !pipelineCapability(c.provider as string)?.cdc
                      ? { mode: v, cdc_method: "by_column", incremental: undefined }
                      : { mode: v, incremental: undefined },
                )
              }
            >
              <SelectTrigger aria-label="Read" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="table">Whole table</SelectItem>
                <SelectItem value="query">SQL query</SelectItem>
                <SelectItem value="cdc">Change data capture</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {c.mode === "table" || c.mode === "cdc" ? (
            <WarehouseTablePicker
              token={token}
              connectionId={(c.connection_id as string) || undefined}
              schema={(c.schema as string) || qualifiedParts(c.table as string).schema}
              table={qualifiedParts(c.table as string).table}
              onChange={(v) => {
                const schema =
                  v.schema ?? ((c.schema as string) || qualifiedParts(c.table as string).schema);
                const table = v.table ?? qualifiedParts(c.table as string).table;
                // The compiler reads `table`; it is qualified only once both are picked.
                set({
                  schema,
                  table: schema && table ? `${schema}.${table}` : "",
                  ...keep(v.columns),
                });
                remember(v.columns);
              }}
            />
          ) : (
            <Field label="Query">
              <Textarea
                aria-label="Query"
                rows={4}
                className="font-mono text-xs"
                value={(c.query as string) ?? ""}
                onChange={(e) => set({ query: e.target.value })}
                placeholder="SELECT * FROM orders WHERE created_at > now() - interval '1 day'"
              />
            </Field>
          )}
          {c.mode === "cdc" && (
            <CdcFields token={token} config={c} columns={upstreamColumns} onChange={set} />
          )}
        </>
      )}
      {c.type === "object_storage" && node.kind === "source" && (
        <>
          <div className="flex items-center gap-2">
            <Switch
              id={`${node.id}-new-files`}
              checked={Boolean(c.new_files_only)}
              onCheckedChange={(v) =>
                set({ new_files_only: v ? true : undefined, max_files_per_run: undefined })
              }
            />
            <Label htmlFor={`${node.id}-new-files`} className="text-xs">
              Only files not loaded before (auto-ingest)
            </Label>
          </div>
          {c.new_files_only ? (
            <Field label="Files per run">
              <Input
                aria-label="Files per run"
                className="h-8 w-28 text-xs"
                type="number"
                min={1}
                value={String((c.max_files_per_run as number | undefined) ?? 500)}
                onChange={(e) =>
                  set({ max_files_per_run: Math.max(1, Number(e.target.value) || 500) })
                }
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                The prefix is listed every run and only new files are read; the engine keeps a
                ledger of what it loaded. A file uploaded again loads again as a new version — a
                merge target with keys makes that idempotent. Makes the source continuous-eligible;
                sandbox engine only.
              </p>
            </Field>
          ) : null}
        </>
      )}
      {(c.type === "database" ||
        c.type === "object_storage" ||
        (c.type === "catalog_asset" &&
          Boolean(c.resolved) &&
          (c.resolved as { type?: string }).type !== "lakehouse")) &&
        node.kind === "source" &&
        c.mode !== "cdc" && (
          <Field label="Incremental cursor column (optional)">
            <ColumnCombo
              value={
                ((c.incremental as { cursor_column?: string } | undefined)?.cursor_column as
                  string | undefined) ?? ""
              }
              onChange={(v) =>
                set({ incremental: v.trim() ? { cursor_column: v.trim() } : undefined })
              }
              columns={upstreamColumns}
              placeholder="updated_at"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              Only rows above the stored watermark load; the engine advances it after each
              successful run.
            </p>
          </Field>
        )}
      {c.type === "http_api" && node.kind === "source" && (
        <>
          <Field label="URL">
            <TemplateText
              value={(c.url as string) ?? ""}
              onChange={(url) => set({ url })}
              tokens={paramTokens}
              ariaLabel="URL"
              menuLabel="Parameter"
              placeholder="https://api.example.com/orders?day={{params.day}}"
              emptyNote={ETL_PARAM_EMPTY}
              hint={ETL_PARAM_HINT}
              className="h-8"
            />
          </Field>
          <Field label="Records path (optional)">
            <Input
              aria-label="Records path (optional)"
              className="h-8 font-mono text-xs"
              value={(c.records_path as string) ?? ""}
              onChange={(e) => set({ records_path: e.target.value })}
              placeholder="data.items"
            />
          </Field>
        </>
      )}
      {c.type === "python" && (
        <Field label={node.kind === "source" ? "Body of extract()" : "Body — df in, df out"}>
          <Textarea
            aria-label={node.kind === "source" ? "Body of extract()" : "Body — df in, df out"}
            rows={6}
            className="font-mono text-xs"
            value={c.code as string}
            onChange={(e) => set({ code: e.target.value })}
          />
        </Field>
      )}
      {c.type === "filter" && (
        <Field label="Keep rows where">
          <FilterBuilder
            config={c as FilterConfig}
            columns={upstreamColumns}
            onChange={(patch) => set(patch)}
            textEditor={
              <TemplateText
                value={(c.expr as string) ?? ""}
                onChange={(expr) => set({ expr })}
                tokens={[...etlColumnTokens(upstreamColumns, "pandas"), ...paramTokens]}
                ariaLabel="Condition"
                menuLabel="Insert"
                menuAriaLabel="Insert a column or parameter into the condition"
                searchPlaceholder="Search columns and parameters…"
                placeholder="amount > 0 and country == 'DE'"
                emptyNote={<>Columns appear once a preview has run upstream. {ETL_PARAM_EMPTY}</>}
                hint={
                  <>
                    {ETL_PARAM_HINT} Quote it where the condition needs a string:{" "}
                    <code className="font-mono">{"country == '{{params.country}}'"}</code>.
                  </>
                }
                className="h-8"
              />
            }
          />
        </Field>
      )}
      {c.type === "select" && (
        <Field label="Columns to keep">
          <ColumnChips
            value={(c.columns as string[]) ?? []}
            onChange={(columns) => set({ columns })}
            columns={upstreamColumns}
            emptyMeans="Nothing picked yet — pick at least one column to keep."
          />
        </Field>
      )}
      {c.type === "rename" && (
        <Field label="Rename columns">
          <RenameEditor
            value={(c.mapping as Record<string, string>) ?? {}}
            onChange={(mapping) => set({ mapping })}
            columns={upstreamColumns}
          />
        </Field>
      )}
      {c.type === "derive" && (
        <>
          <Field label="New column">
            <Input
              aria-label="New column"
              className="h-8 font-mono text-xs"
              value={c.column as string}
              onChange={(e) => set({ column: e.target.value })}
            />
          </Field>
          <Field label="Expression">
            <TemplateText
              value={(c.expr as string) ?? ""}
              onChange={(expr) => set({ expr })}
              tokens={etlColumnTokens(upstreamColumns, "pandas")}
              ariaLabel="Expression"
              menuLabel="Column"
              placeholder="price * quantity"
              emptyNote="Columns appear once a preview has run upstream."
              className="h-8"
            />
          </Field>
        </>
      )}
      {c.type === "join" && (
        <>
          <Field label="Join type">
            <Select value={c.how as string} onValueChange={(v) => set({ how: v })}>
              <SelectTrigger aria-label="Join type" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["inner", "left", "right", "outer"].map((h) => (
                  <SelectItem key={h} value={h}>
                    {h}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Left side">
            <Select
              value={(c.left_node as string) ?? ""}
              onValueChange={(v) => set({ left_node: v || undefined })}
            >
              <SelectTrigger aria-label="Left side" className="h-8">
                <SelectValue placeholder="First connected input" />
              </SelectTrigger>
              <SelectContent>
                {graph.edges
                  .filter((e) => e.to === node.id)
                  .map((e) => {
                    const up = graph.nodes.find((n) => n.id === e.from);
                    return (
                      <SelectItem key={e.from} value={e.from}>
                        {up?.label || e.from}
                      </SelectItem>
                    );
                  })}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Left keys">
            <ColumnChips
              value={(c.left_on as string[]) ?? []}
              onChange={(left_on) => set({ left_on })}
              columns={upstreamColumns}
              emptyMeans="Pick the column(s) to match on."
            />
          </Field>
          <Field label="Right keys">
            <ColumnChips
              value={(c.right_on as string[]) ?? []}
              onChange={(right_on) => set({ right_on })}
              columns={upstreamColumns}
              emptyMeans="Defaults to the left keys when empty."
            />
          </Field>
        </>
      )}
      {c.type === "aggregate" && (
        <>
          <Field label="Group by">
            <ColumnChips
              value={(c.group_by as string[]) ?? []}
              onChange={(group_by) => set({ group_by })}
              columns={upstreamColumns}
              emptyMeans="No grouping — the aggregations run over every row."
            />
          </Field>
          <Field label="Aggregations">
            <AggregationsEditor
              value={(c.aggs as { column: string; fn: string; as: string }[]) ?? []}
              onChange={(aggs) => set({ aggs })}
              columns={upstreamColumns}
              functions={AGG_FNS}
            />
          </Field>
        </>
      )}
      {c.type === "sort" && (
        <>
          <Field label="Sort by">
            <ColumnChips
              value={(c.by as string[]) ?? []}
              onChange={(by) => set({ by })}
              columns={upstreamColumns}
              emptyMeans="Pick at least one column to sort on."
            />
          </Field>
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={Boolean(c.descending)}
              onCheckedChange={(v) => set({ descending: v })}
            />
            Descending
          </label>
        </>
      )}
      {(c.type === "dedupe" || c.type === "drop_nulls") && (
        <Field label="Columns">
          <ColumnChips
            value={(c.columns as string[]) ?? []}
            onChange={(columns) => set({ columns })}
            columns={upstreamColumns}
            emptyMeans={
              c.type === "dedupe"
                ? "Empty — a row counts as duplicate only if every column matches."
                : "Empty — a row is dropped if any column is null."
            }
          />
        </Field>
      )}
      {c.type === "fill_nulls" && (
        <>
          <Field label="Fill with">
            <Select
              value={(c.value_kind as string) ?? "auto"}
              onValueChange={(v) =>
                set({
                  value_kind: v === "auto" ? undefined : v,
                  ...(v === "true" || v === "false" ? { value: v } : {}),
                })
              }
            >
              <SelectTrigger aria-label="Fill with" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">A value (a number stays a number)</SelectItem>
                <SelectItem value="text">Text</SelectItem>
                <SelectItem value="number">A number</SelectItem>
                <SelectItem value="true">True</SelectItem>
                <SelectItem value="false">False</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {c.value_kind !== "true" && c.value_kind !== "false" ? (
            <Field label="Fill value">
              <Input
                aria-label="Fill value"
                className="h-8 font-mono text-xs"
                inputMode={c.value_kind === "number" ? "decimal" : undefined}
                value={(c.value as string) ?? ""}
                placeholder={
                  c.value_kind === "number"
                    ? "0"
                    : c.value_kind === "text"
                      ? "unknown"
                      : "0 or unknown"
                }
                onChange={(e) => set({ value: e.target.value })}
              />
            </Field>
          ) : null}
          <Field label="Columns">
            <ColumnChips
              value={(c.columns as string[]) ?? []}
              onChange={(columns) => set({ columns })}
              columns={upstreamColumns}
              emptyMeans="Empty — every column is filled."
            />
          </Field>
        </>
      )}
      {c.type === "limit" && (
        <Field label="Max rows">
          <Input
            aria-label="Max rows"
            type="number"
            className="h-8 font-mono text-xs"
            value={c.n as number}
            onChange={(e) => set({ n: Number(e.target.value) || 0 })}
          />
        </Field>
      )}
      {c.type === "quality_gate" && (
        <QualityRulesEditor
          rules={(c.rules as QualityRule[]) ?? []}
          onChange={(rules) => set({ rules })}
          columns={upstreamColumns}
        />
      )}
      {c.type === "sql" && (
        <Field label="SQL (input frame is table t)">
          <TemplateText
            rows={4}
            value={(c.query as string) ?? ""}
            onChange={(query) => set({ query })}
            tokens={[...etlColumnTokens(upstreamColumns, "sql"), ...paramTokens]}
            ariaLabel="SQL"
            menuLabel="Insert"
            menuAriaLabel="Insert a column or parameter into the SQL"
            searchPlaceholder="Search columns and parameters…"
            placeholder={"SELECT * FROM t WHERE day = '{{params.day}}'"}
            emptyNote={<>Columns appear once a preview has run upstream. {ETL_PARAM_EMPTY}</>}
            hint={
              <>
                {ETL_PARAM_HINT} Quote it where the SQL needs a string:{" "}
                <code className="font-mono">{"day = '{{params.day}}'"}</code>.
              </>
            }
          />
        </Field>
      )}

      {node.kind === "target" && c.type === "saas" && (
        <>
          <Field label="Connection">
            <Select
              value={(c.connection_id as string) ?? ""}
              onValueChange={(v) => {
                const conn = saasConnections.find((x) => x.id === v);
                set({
                  connection_id: v,
                  vendor: conn && isWritableVendor(conn.provider) ? conn.provider : undefined,
                  object: undefined,
                });
              }}
            >
              <SelectTrigger aria-label="Connection" className="h-8">
                <SelectValue placeholder="Pick a connected tool…" />
              </SelectTrigger>
              <SelectContent>
                {saasConnections
                  .filter((x) => isWritableVendor(x.provider))
                  .map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.name} · {SAAS_TARGETS[x.provider as SaasTargetVendor].label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          {/* FOUND IN R660: with no tool connected the list opened empty and
              nothing said where a connection comes from. */}
          {saasLoaded && saasConnections.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              No tools connected yet. Connect HubSpot or Salesforce under Integrations → Apps, then
              pick it here.
            </p>
          ) : saasConnections.length > 0 &&
            saasConnections.every((x) => !isWritableVendor(x.provider)) ? (
            <p className="text-[11px] text-muted-foreground">
              None of your connected tools can be written to. Writable destinations are HubSpot and
              Salesforce; the rest are read-only sources.
            </p>
          ) : null}
          {c.vendor ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Object">
                  <Select
                    value={(c.object as string) ?? ""}
                    onValueChange={(v) => set({ object: v })}
                  >
                    <SelectTrigger aria-label="Object" className="h-8">
                      <SelectValue placeholder="Pick…" />
                    </SelectTrigger>
                    <SelectContent>
                      {SAAS_TARGETS[c.vendor as SaasTargetVendor].objects.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Rows per request">
                  <Input
                    aria-label="Rows per request"
                    type="number"
                    className="h-8 font-mono text-xs"
                    value={
                      (c.batch_size as number) ??
                      SAAS_TARGETS[c.vendor as SaasTargetVendor].maxBatch
                    }
                    onChange={(e) => set({ batch_size: Number(e.target.value) || undefined })}
                  />
                </Field>
              </div>
              <Field label={SAAS_TARGETS[c.vendor as SaasTargetVendor].idLabel}>
                {/*
                  Picked from the known columns, or typed: an upstream node's
                  columns can be unknown until it runs (a Python source, a SQL
                  step), so the picker takes a name it does not list.
                */}
                <ColumnCombo
                  value={(c.id_column as string) ?? ""}
                  onChange={(id_column) => set({ id_column })}
                  columns={upstreamColumns}
                  placeholder="the column that identifies a record"
                  ariaLabel={SAAS_TARGETS[c.vendor as SaasTargetVendor].idLabel}
                  className="h-8"
                />
              </Field>
              <p className="text-[11px] text-muted-foreground">
                {SAAS_TARGETS[c.vendor as SaasTargetVendor].idHint}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Every other column is sent as a field. Batches are capped at{" "}
                {SAAS_TARGETS[c.vendor as SaasTargetVendor].maxBatch} records because the API
                rejects a larger one whole, and a response that reports rejected records fails the
                run rather than counting them as loaded.
              </p>
            </>
          ) : null}
        </>
      )}
      {node.kind === "target" && c.type === "http_api" && (
        <>
          <Field label="URL">
            <Input
              aria-label="URL"
              className="h-8 font-mono text-xs"
              value={(c.url as string) ?? ""}
              onChange={(e) => set({ url: e.target.value })}
              placeholder="https://api.example.com/records"
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Method">
              <Select
                value={(c.method as string) ?? "POST"}
                onValueChange={(v) => set({ method: v })}
              >
                <SelectTrigger aria-label="Method" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["POST", "PUT", "PATCH"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Rows per request">
              <Input
                aria-label="Rows per request"
                type="number"
                className="h-8 font-mono text-xs"
                value={(c.batch_size as number) ?? 500}
                onChange={(e) => set({ batch_size: Number(e.target.value) || 500 })}
              />
            </Field>
          </div>
          <Field label="Wrap key (optional)">
            <Input
              aria-label="Wrap key (optional)"
              className="h-8 font-mono text-xs"
              value={(c.wrap_key as string) ?? ""}
              onChange={(e) => set({ wrap_key: e.target.value })}
              placeholder="records"
            />
          </Field>
          <SecretPicker
            label="Bearer token secret (optional)"
            optional
            suggestedName="REVERSE_ETL_TOKEN"
            value={(c.auth_secret as string) ?? ""}
            onChange={(v) => set({ auth_secret: v || undefined, auth_env: undefined })}
          />
          {c.auth_env && !c.auth_secret ? (
            <p className="text-[11px] text-muted-foreground">
              Currently bound to the env var <span className="font-mono">{String(c.auth_env)}</span>{" "}
              from Settings → secret bindings; picking a secret above replaces it.
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            Sent as a Bearer Authorization header, resolved as the pipeline owner at run start and
            scrubbed from logs.
          </p>
        </>
      )}
      {node.kind === "target" &&
        c.type !== "http_api" &&
        c.type !== "saas" &&
        c.type !== "lakehouse" && (
          <>
            {c.type === "database" ? (
              <WarehouseTablePicker
                token={token}
                connectionId={(c.connection_id as string) || undefined}
                schema={(c.dataset as string) ?? ""}
                table={(c.table as string) ?? ""}
                allowNew
                onChange={(v) =>
                  set({
                    ...(v.schema !== undefined ? { dataset: v.schema } : {}),
                    ...(v.table !== undefined ? { table: v.table } : {}),
                  })
                }
              />
            ) : (
              <StorageTargetPicker
                token={token}
                sourceId={(c.catalog_source_id as string) || destCatalogSourceId || undefined}
                dataset={(c.dataset as string) ?? ""}
                table={(c.table as string) ?? ""}
                onChange={(v) =>
                  set({
                    ...(v.dataset !== undefined ? { dataset: v.dataset } : {}),
                    ...(v.table !== undefined ? { table: v.table } : {}),
                  })
                }
              />
            )}
            {c.type === "database" && c.provider === "athena" && (
              <Field label="Table location (optional)">
                <Input
                  aria-label="Table location"
                  className="h-8 font-mono text-xs"
                  placeholder="s3://bucket/path/to/table/"
                  value={(c.location as string) ?? ""}
                  onChange={(e) => set({ location: e.target.value })}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Where a new table is made. Empty: agentswarms-tables/&lt;schema&gt;/&lt;table&gt;/
                  in the bucket the connection writes query results to.
                </p>
              </Field>
            )}
            {c.type === "object_storage" && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Table format">
                  <Select
                    value={(c.table_format as string) ?? "none"}
                    onValueChange={(v) =>
                      set(
                        v === "none"
                          ? { table_format: "none" }
                          : { table_format: v, format: "parquet" },
                      )
                    }
                  >
                    <SelectTrigger aria-label="Table format" className="h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Plain files</SelectItem>
                      <SelectItem value="delta">Delta Lake</SelectItem>
                      <SelectItem value="iceberg">Iceberg</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="File format">
                  <Select
                    value={c.format as string}
                    onValueChange={(v) => set({ format: v })}
                    disabled={c.table_format === "delta" || c.table_format === "iceberg"}
                  >
                    <SelectTrigger aria-label="File format" className="h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["parquet", "csv", "jsonl"].map((f) => (
                        <SelectItem key={f} value={f}>
                          {f.toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            )}
            <Field label="Write mode">
              <Select value={c.write_mode as string} onValueChange={(v) => set({ write_mode: v })}>
                <SelectTrigger aria-label="Write mode" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="replace" disabled={cdcInput}>
                    Replace
                  </SelectItem>
                  <SelectItem value="append">Append</SelectItem>
                  <SelectItem value="merge">Merge (upsert)</SelectItem>
                </SelectContent>
              </Select>
              {replaceNote && c.write_mode === "replace" && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{replaceNote}</p>
              )}
            </Field>
            {c.write_mode === "merge" && c.type === "database" ? (
              <MergeFields
                merge={c.merge as MergeOptions | undefined}
                primaryKey={(c.primary_key as string[]) ?? []}
                columns={upstreamColumns}
                where="database"
                strategies={mergeStrategiesFor({
                  kind: "database",
                  provider: c.provider as string | undefined,
                })}
                dialect={pipelineCapability(c.provider as string | undefined)?.dialect ?? null}
                cdc={cdcInput}
                onChange={(patch) => set(patch)}
              />
            ) : c.write_mode === "merge" ? (
              <Field label="Primary key columns">
                <ColumnChips
                  value={(c.primary_key as string[]) ?? []}
                  onChange={(primary_key) => set({ primary_key })}
                  columns={upstreamColumns}
                  emptyMeans="Pick the column(s) rows are matched on."
                />
              </Field>
            ) : null}
            <Field label="Schema drift">
              <Select
                value={(c.schema_policy as string) ?? "evolve"}
                onValueChange={(v) => set({ schema_policy: v })}
              >
                <SelectTrigger aria-label="Schema drift" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="evolve">Evolve silently</SelectItem>
                  <SelectItem value="warn">Warn on drift</SelectItem>
                  <SelectItem value="strict">Fail on drift</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </>
        )}
    </div>
  );
}

/** The three stream sources: address, payload, where to start, the batch, the secrets. */
function StreamSourceFields({
  cfg,
  set,
}: {
  cfg: StreamSourceConfig;
  set: (updates: Record<string, unknown>) => void;
}) {
  const problem = validateStreamSource(cfg);
  const secretField = (label: string, key: string, value: string, placeholder: string) => (
    <SecretPicker
      label={label}
      value={value}
      onChange={(v) => set({ [key]: v })}
      placeholder={`e.g. ${placeholder}`}
      suggestedName={placeholder}
    />
  );
  return (
    <>
      {cfg.type === "kafka" && (
        <>
          <Field label="Brokers">
            <Input
              aria-label="Brokers"
              className="h-8 font-mono text-xs"
              value={cfg.brokers}
              onChange={(e) => set({ brokers: e.target.value })}
              placeholder="broker-1:9092,broker-2:9092"
            />
          </Field>
          <Field label="Topic">
            <Input
              aria-label="Topic"
              className="h-8 font-mono text-xs"
              value={cfg.topic}
              onChange={(e) => set({ topic: e.target.value })}
              placeholder="orders"
            />
          </Field>
          <Field label="Security">
            <Select value={cfg.security} onValueChange={(v) => set({ security: v })}>
              <SelectTrigger aria-label="Security" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="plaintext">Plaintext</SelectItem>
                <SelectItem value="ssl">TLS</SelectItem>
                <SelectItem value="sasl_plaintext">SASL (plaintext)</SelectItem>
                <SelectItem value="sasl_ssl">SASL over TLS</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {cfg.security.startsWith("sasl") && (
            <>
              <Field label="SASL mechanism">
                <Select
                  value={cfg.sasl_mechanism}
                  onValueChange={(v) => set({ sasl_mechanism: v })}
                >
                  <SelectTrigger aria-label="SASL mechanism" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PLAIN">PLAIN</SelectItem>
                    <SelectItem value="SCRAM-SHA-256">SCRAM-SHA-256</SelectItem>
                    <SelectItem value="SCRAM-SHA-512">SCRAM-SHA-512</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {secretField(
                "Username secret",
                "username_secret",
                cfg.username_secret,
                "KAFKA_USERNAME",
              )}
              {secretField(
                "Password secret",
                "password_secret",
                cfg.password_secret,
                "KAFKA_PASSWORD",
              )}
            </>
          )}
          <Field label="Start (first run)">
            <Select value={cfg.start} onValueChange={(v) => set({ start: v })}>
              <SelectTrigger aria-label="Start (first run)" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="earliest">Earliest retained message</SelectItem>
                <SelectItem value="latest">Only new messages</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
      {cfg.type === "kinesis" && (
        <>
          <Field label="Stream name">
            <Input
              aria-label="Stream name"
              className="h-8 font-mono text-xs"
              value={cfg.stream}
              onChange={(e) => set({ stream: e.target.value })}
              placeholder="orders-stream"
            />
          </Field>
          <RegionPicker value={cfg.region} onChange={(region) => set({ region })} />
          <Field label="Endpoint (optional)">
            <Input
              aria-label="Endpoint (optional)"
              className="h-8 font-mono text-xs"
              value={cfg.endpoint}
              onChange={(e) => set({ endpoint: e.target.value })}
              placeholder="https://kinesis.us-east-1.amazonaws.com"
            />
          </Field>
          {secretField(
            "Access key id secret",
            "access_key_secret",
            cfg.access_key_secret,
            "AWS_ACCESS_KEY_ID",
          )}
          {secretField(
            "Secret access key secret",
            "secret_key_secret",
            cfg.secret_key_secret,
            "AWS_SECRET_ACCESS_KEY",
          )}
          <Field label="Start (first run)">
            <Select value={cfg.start} onValueChange={(v) => set({ start: v })}>
              <SelectTrigger aria-label="Start (first run)" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="trim_horizon">Oldest retained record</SelectItem>
                <SelectItem value="latest">Only new records</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
      {cfg.type === "pubsub" && (
        <>
          <Field label="Project id">
            <Input
              aria-label="Project id"
              className="h-8 font-mono text-xs"
              value={cfg.project}
              onChange={(e) => set({ project: e.target.value })}
              placeholder="my-gcp-project"
            />
          </Field>
          <Field label="Subscription">
            <Input
              aria-label="Subscription"
              className="h-8 font-mono text-xs"
              value={cfg.subscription}
              onChange={(e) => set({ subscription: e.target.value })}
              placeholder="orders-sub"
            />
          </Field>
          {secretField(
            "Service-account JSON secret",
            "credentials_secret",
            cfg.credentials_secret,
            "GCP_SERVICE_ACCOUNT",
          )}
          <p className="text-[11px] text-muted-foreground">
            Pub/Sub has no replayable position: a message is acknowledged as it is read. Give the
            subscription a dead-letter topic, or use Kafka, when a failed run must not lose
            messages.
          </p>
        </>
      )}
      <Field label="Payload">
        <Select value={cfg.format} onValueChange={(v) => set({ format: v })}>
          <SelectTrigger aria-label="Payload" className="h-8">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="json">JSON object per message (keys become columns)</SelectItem>
            <SelectItem value="text">Text (one value column)</SelectItem>
            {cfg.type === "kafka" && (
              <SelectItem value="registry">
                Schema registry: Avro, Protobuf or JSON Schema
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </Field>
      {cfg.type === "kafka" && cfg.format === "registry" && (
        <>
          <RegistryChoice
            value={cfg.registry_builtin ?? ""}
            onChange={(id) => set({ registry_builtin: id })}
          />
          {!cfg.registry_builtin ? (
            <>
              <Field label="Schema registry URL">
                <Input
                  aria-label="Schema registry URL"
                  className="h-8 font-mono text-xs"
                  value={cfg.registry_url ?? ""}
                  onChange={(e) => set({ registry_url: e.target.value })}
                  placeholder="http://schema-registry:8081"
                />
              </Field>
              {secretField(
                "Registry username secret (optional)",
                "registry_username_secret",
                cfg.registry_username_secret ?? "",
                "REGISTRY_USERNAME",
              )}
              {secretField(
                "Registry password secret (optional)",
                "registry_password_secret",
                cfg.registry_password_secret ?? "",
                "REGISTRY_PASSWORD",
              )}
            </>
          ) : null}
          <RegistryCheckPanel cfg={cfg} />
        </>
      )}
      {cfg.format !== "text" && (
        <Field label="Unreadable messages">
          <Select
            value={cfg.bad_messages ?? "keep"}
            onValueChange={(v) => set({ bad_messages: v })}
          >
            <SelectTrigger aria-label="Unreadable messages" className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="quarantine">Set aside in the quarantine, and go on</SelectItem>
              <SelectItem value="fail">Stop the run</SelectItem>
              <SelectItem value="keep">Keep as text in a value column</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Messages per run">
          <Input
            aria-label="Messages per run"
            type="number"
            min={1}
            className="h-8 font-mono text-xs"
            value={cfg.max_messages}
            onChange={(e) => set({ max_messages: Number(e.target.value) })}
          />
        </Field>
        <Field label="Stop after quiet (ms)">
          <Input
            aria-label="Stop after quiet (ms)"
            type="number"
            min={0}
            className="h-8 font-mono text-xs"
            value={cfg.idle_ms}
            onChange={(e) => set({ idle_ms: Number(e.target.value) })}
          />
        </Field>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Each run reads from where the previous run durably loaded, up to the message cap or until
        the stream goes quiet, and stores the new positions as its watermark - a failed run re-reads
        the same messages. Rows carry the payload's fields plus _stream_* columns. The broker or
        service host must be on the sandbox egress allow-list (Admin → Developer runtime), and so
        must a schema registry named by its address; one picked from the Schema Registry page, kept
        there or connected, needs nothing more.
      </p>
      {problem && <p className="text-[11px] text-destructive">{problem}</p>}
    </>
  );
}

type RegistryCheckResult = Awaited<ReturnType<typeof checkEtlSchemaRegistry>>;

/**
 * "Check the registry": whether this pipeline can reach it, the topic's
 * subject, its compatibility level, and each recent version against the one
 * before (registryCheck.server.ts). Asked as the signed-in owner, held to the
 * egress rule a run is held to.
 */
/**
 * Which registry a Kafka node reads: one of the caller's built-in registries
 * (Data engineering -> Schema Registry), or another, by its address.
 */
function RegistryChoice({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const listFn = useServerFn(listSchemaRegistries);
  const [registries, setRegistries] = useState<
    { id: string; name: string; shared: boolean; connected: boolean }[] | null
  >(null);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void listFn({ data: { access_token: token } })
      .then((res) => {
        if (live && res.ok) {
          setRegistries(
            res.registries.map((r) => ({
              id: r.id,
              name: r.name,
              shared: r.access === "read",
              connected: r.kind === "connected",
            })),
          );
        }
      })
      .catch(() => live && setRegistries([]));
    return () => {
      live = false;
    };
  }, [listFn, token]);
  // Until the list arrives, a chosen registry is not yet "one you can no longer see".
  const known = !value || registries === null || registries.some((r) => r.id === value);
  return (
    <Field label="Registry">
      <Select value={value || "__url__"} onValueChange={(v) => onChange(v === "__url__" ? "" : v)}>
        <SelectTrigger aria-label="Registry" className="h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(registries ?? []).map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.name}
              {[r.connected ? "connected" : "", r.shared ? "shared with you" : ""]
                .filter(Boolean)
                .join(", ")
                .replace(/^(.+)$/, " ($1)")}
            </SelectItem>
          ))}
          {!known ? <SelectItem value={value}>A registry you can no longer see</SelectItem> : null}
          <SelectItem value="__url__">Another registry, by its address</SelectItem>
        </SelectContent>
      </Select>
      {registries && registries.length === 0 ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          Keep schemas here, or connect the registry you run, under{" "}
          <Link to="/schema-registry" className="underline">
            Data engineering → Schema Registry
          </Link>
          ; or name another registry&apos;s address.
        </p>
      ) : null}
    </Field>
  );
}

function RegistryCheckPanel({ cfg }: { cfg: Extract<StreamSourceConfig, { type: "kafka" }> }) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const checkFn = useServerFn(checkEtlSchemaRegistry);
  const [result, setResult] = useState<RegistryCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const ready = Boolean((cfg.registry_builtin || cfg.registry_url?.trim()) && cfg.topic.trim());
  const run = async () => {
    setChecking(true);
    try {
      setResult(
        await checkFn({
          data: cfg.registry_builtin
            ? { access_token: token, registry_builtin: cfg.registry_builtin, topic: cfg.topic }
            : {
                access_token: token,
                url: cfg.registry_url ?? "",
                topic: cfg.topic,
                username_secret: cfg.registry_username_secret ?? "",
                password_secret: cfg.registry_password_secret ?? "",
              },
        }),
      );
    } catch (e) {
      setResult({ ok: false, error: (e as Error).message });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="space-y-2 rounded-md border p-2">
      {/* Stacked, not side by side: the node panel is narrow, and the hint
          beside the button wrapped to a word a line. */}
      <div className="space-y-1.5">
        <p className="text-[11px] text-muted-foreground">
          {ready
            ? "Reach the registry and read the topic's schema history."
            : cfg.registry_builtin
              ? "Give the topic to check it."
              : "Give the topic and the registry URL to check them."}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="h-7 w-full"
          disabled={!ready || checking}
          onClick={() => void run()}
        >
          {checking ? "Checking…" : "Check the registry"}
        </Button>
      </div>
      {result && !result.ok && (
        <div className="space-y-1 text-[11px] text-destructive">
          <p>{result.error}</p>
          {"subjects" in result && result.subjects?.length ? (
            <p className="text-muted-foreground">
              Subjects it has: <span className="font-mono">{result.subjects.join(", ")}</span>
            </p>
          ) : null}
        </div>
      )}
      {result?.ok && (
        <div className="space-y-1.5">
          <p className="text-[11px]">
            <span className="font-mono">{result.subject}</span> ·{" "}
            {countOf(result.total_versions, "version")} · compatibility{" "}
            <span className="font-medium">{result.compatibility ?? "not given"}</span>
          </p>
          <ol className="space-y-1">
            {[...result.versions].reverse().map((v, i, all) => (
              <li key={v.version} className="rounded bg-muted/50 px-2 py-1 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Version {v.version}</span>
                  <span className="text-muted-foreground">
                    id {v.id} · {v.type}
                  </span>
                  {v.compatible === true && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px] text-emerald-600">
                      compatible with {all[i + 1] ? `version ${all[i + 1].version}` : "the last"}
                    </Badge>
                  )}
                  {v.compatible === false && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px] text-red-600">
                      not compatible with{" "}
                      {all[i + 1] ? `version ${all[i + 1].version}` : "the last"}
                    </Badge>
                  )}
                </div>
                {v.changes ? (
                  <p className="text-muted-foreground">{v.changes}</p>
                ) : v.field_count !== null ? (
                  <p className="text-muted-foreground">
                    {countOf(v.field_count, "field")}
                    {i === all.length - 1 ? "" : ", none changed"}
                  </p>
                ) : null}
                {v.messages.length > 0 && <p className="text-red-600">{v.messages[0]}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

// ── Code builder + AI ───────────────────────────────────────────────────────

function CodeBuilder({
  p,
  onPatch,
}: {
  p: EditorPipeline;
  onPatch: (u: Partial<EditorPipeline>) => void;
}) {
  const { session } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [brief, setBrief] = useState("");
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notes, setNotes] = useState("");

  const generate = async (refine: boolean) => {
    if (!brief.trim()) {
      toast.error(refine ? "Describe the change to make" : "Describe what the pipeline should do");
      return;
    }
    setGenerating(true);
    setNotes("");
    try {
      const parsed = parseModelChoice(modelChoice);
      const res = await fetch("/api/etl/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session?.access_token ?? ""}`,
        },
        body: JSON.stringify({
          brief,
          ...(refine ? { current_code: p.source_code } : {}),
          ...(parsed ? { provider: parsed.provider, model: parsed.model } : {}),
        }),
      });
      const out = (await res.json()) as {
        code?: string;
        requirements?: string;
        notes?: string;
        error?: string;
      };
      if (!res.ok || !out.code) throw new Error(out.error ?? "Generation failed");
      onPatch({
        source_code: out.code,
        ...(out.requirements ? { requirements: out.requirements } : {}),
      });
      setNotes(out.notes ?? "");
      setBrief("");
      toast.success(refine ? "Code refined — review and save" : "Draft ready — review and save");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 gap-3">
      <div className="min-w-0 flex-1 overflow-hidden rounded-lg border">
        <CodeMirror
          value={p.source_code}
          onChange={(v) => onPatch({ source_code: v })}
          extensions={[python(), editorName("Pipeline code")]}
          theme={isDark ? vscodeDark : vscodeLight}
          height="100%"
          style={{ height: "100%" }}
        />
      </div>
      <div className="flex w-80 shrink-0 flex-col gap-3 overflow-auto">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1 text-sm">
              <Sparkles className="h-4 w-4" /> AI assist
            </CardTitle>
            <CardDescription className="text-xs">
              Drafts follow the runtime contract — credentials from the environment, never in code.
              You review before anything runs.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea
              aria-label="What the code should do"
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              rows={4}
              placeholder="e.g. Pull the public GitHub events API, keep PushEvents, load as a table called github_pushes"
            />
            <BiModelSelect value={modelChoice} onChange={setModelChoice} allowUnset />
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" onClick={() => generate(false)} disabled={generating}>
                {generating ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="mr-1 h-3 w-3" />
                )}
                Generate
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => generate(true)}
                disabled={generating || !p.source_code.trim()}
              >
                <RefreshCw className="mr-1 h-3 w-3" /> Refine current
              </Button>
            </div>
            {notes && (
              <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">{notes}</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Requirements</CardTitle>
            <CardDescription className="text-xs">
              Python packages installed in the sandbox before the run.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              aria-label="Requirements"
              value={p.requirements}
              onChange={(e) => onPatch({ requirements: e.target.value })}
              rows={5}
              className="font-mono text-xs"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ── Runs tab ────────────────────────────────────────────────────────────────

/** The line worth reading first: a traceback's LAST line names the error. */
/** The line of a run's error that says why: a traceback's exception line, else the last. */
function lastErrorLine(err: string): string {
  const lines = err
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return exceptionLine(lines) ?? err;
}

function RunsTab({
  pipelineId,
  runsStarted = 0,
}: {
  pipelineId: string;
  /** Counts the runs this editor started; each one reloads the list. */
  runsStarted?: number;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const listFn = useServerFn(listEtlRuns);
  const logsFn = useServerFn(getEtlRunLogs);
  const cancelFn = useServerFn(cancelEtlRunFn);
  const [runs, setRuns] = useState<EtlRunSummary[] | null>(null);
  const [logsOf, setLogsOf] = useState<{ id: string; logs: string; error: string | null } | null>(
    null,
  );
  const now = useNow(1000);

  const load = useCallback(async () => {
    try {
      const res = await listFn({ data: { access_token: token, pipeline_id: pipelineId } });
      setRuns(res.runs);
    } catch {
      setRuns((prev) => prev ?? []);
    }
  }, [token, pipelineId, listFn]);

  // FOUND IN R607. The list loaded when the tab opened, and polled only while
  // a run it already showed was live. Run now from the Build or Settings tab
  // switched here and so loaded the new run; Run now with this tab open left
  // the list as it was, the new run unseen until the tab was opened again.
  useEffect(() => {
    void load();
  }, [load, runsStarted]);
  useEffect(() => {
    if (!runs?.some((r) => ["running", "queued", "retrying"].includes(r.status))) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [runs, load]);

  // Live log tail: while the dialog shows a running run, refresh its logs —
  // the sandbox posts partials every few seconds, so a long job narrates
  // itself instead of going dark until the end.
  useEffect(() => {
    if (!logsOf) return;
    const row = runs?.find((r) => r.id === logsOf.id);
    if (!row || !["running", "queued", "retrying"].includes(row.status)) return;
    const t = setInterval(() => {
      void logsFn({ data: { access_token: token, run_id: logsOf.id } })
        .then((res) => setLogsOf({ id: logsOf.id, logs: res.logs, error: res.error }))
        .catch(() => {});
    }, 4000);
    return () => clearInterval(t);
  }, [logsOf, runs, token, logsFn]);

  return (
    <Card>
      <CardContent className="p-0">
        {runs === null ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : runs.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No runs yet. “Run now” starts one; a schedule or the trigger endpoint starts the rest.
          </p>
        ) : (
          <div className="divide-y">
            {runs.map((r) => {
              const metrics = (r.metrics ?? {}) as {
                rows_loaded?: number;
                ticks?: number;
                targets?: { target: string; rows: number }[];
              };
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                  <StatusChip status={r.status} />
                  <span className="text-muted-foreground">{fmtWhen(r.created_at)}</span>
                  <Badge variant="outline" className="capitalize">
                    {r.trigger}
                  </Badge>
                  {(r.attempt ?? 1) > 1 && (
                    <Badge variant="outline" title="Retried after failure">
                      attempt {r.attempt}
                    </Badge>
                  )}
                  {r.status === "retrying" && r.retry_at && (
                    <span className="text-xs text-muted-foreground">
                      next try {fmtWhen(r.retry_at)}
                    </span>
                  )}
                  {r.params != null && (
                    <Badge
                      variant="outline"
                      title={JSON.stringify(r.params)}
                      className="cursor-help"
                    >
                      params
                    </Badge>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {fmtDuration(r.started_at, r.finished_at)}
                  </span>
                  {typeof metrics.rows_loaded === "number" && (
                    <span className="text-xs text-muted-foreground">
                      {countOf(metrics.rows_loaded, "row")}
                      {typeof metrics.ticks === "number"
                        ? ` · ${countOf(metrics.ticks, "tick")}`
                        : ""}
                      {metrics.targets?.length === 1 ? ` → ${metrics.targets[0].target}` : ""}
                    </span>
                  )}
                  {/* What each target got: the total says nothing of a fan-out's
                      split (the test team, 2026-12-22). */}
                  {(metrics.targets?.length ?? 0) > 1 && (
                    <span
                      className="flex flex-wrap gap-1"
                      data-testid="run-targets"
                      title={metrics
                        .targets!.map((t) => `${t.target}: ${countOf(t.rows, "row")}`)
                        .join("\n")}
                    >
                      {metrics.targets!.slice(0, 3).map((t, i) => (
                        <Badge
                          key={`${t.target}-${i}`}
                          variant="secondary"
                          className="max-w-56 font-normal"
                        >
                          <span className="truncate">{t.target}</span>
                          <span className="ml-1 shrink-0 tabular-nums">
                            {t.rows.toLocaleString("en-US")}
                          </span>
                        </Badge>
                      ))}
                      {metrics.targets!.length > 3 && (
                        <Badge variant="secondary" className="font-normal">
                          and {metrics.targets!.length - 3} more
                        </Badge>
                      )}
                    </span>
                  )}
                  {r.error && (
                    // The cause in words when it is a known one, as the Runs
                    // page shows it; the raw last line stays on hover and in Logs.
                    <span
                      className="max-w-xs truncate text-xs text-red-500"
                      title={lastErrorLine(r.error)}
                    >
                      {explainEtlError(r.error)?.summary ?? lastErrorLine(r.error)}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    {["running", "queued", "retrying"].includes(r.status) && (
                      <Button
                        aria-label={`Cancel the run from ${fmtWhen(r.created_at)}`}
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          // A cancel whose call never reached the server is
                          // as unsaid as one the server refused (R78).
                          try {
                            const res = await cancelFn({
                              data: { access_token: token, run_id: r.id },
                            });
                            if (!res.ok) {
                              toast.error("Could not cancel the run", {
                                description: res.error ?? "The run could not be cancelled.",
                              });
                            }
                          } catch (e) {
                            toast.error("Could not cancel the run", {
                              description: `${(e as Error).message}. It is still running.`,
                            });
                          }
                          void load();
                        }}
                      >
                        <Square className="mr-1 h-3 w-3" /> Cancel
                      </Button>
                    )}
                    <Button
                      aria-label={`Logs of the run from ${fmtWhen(r.created_at)}`}
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        const res = await logsFn({
                          data: { access_token: token, run_id: r.id },
                        });
                        setLogsOf({ id: r.id, logs: res.logs, error: res.error });
                      }}
                    >
                      Logs
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
      <Dialog open={Boolean(logsOf)} onOpenChange={(v) => !v && setLogsOf(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Run logs</DialogTitle>
            <DialogDescription>
              Sandbox output with secret values scrubbed — streamed live while the run executes,
              final on completion.
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs">
            {logsOf?.logs ||
              noLogsYet(
                runs?.find((r) => r.id === logsOf?.id),
                now,
              )}
            {logsOf?.error ? `\n\n--- error ---\n${logsOf.error}` : ""}
          </pre>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ── Quarantine tab ──────────────────────────────────────────────────────────

/** One message a stream source set aside, as listed: the message itself is fetched only to download. */
type QuarantineRow = {
  id: string;
  run_id: string | null;
  node_id: string;
  source: string | null;
  position: string;
  message_time: string | null;
  schema_id: number | null;
  reason: string;
  payload_bytes: number;
  kept: boolean;
  created_at: string;
};

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Messages the pipeline's stream sources could not read, set aside by its
 * runs (streamFindings.server.ts). Listed without their contents; Download
 * opens them, as JSON lines with the payload in base64, for fixing and
 * sending again. Kept 30 days.
 */
function QuarantineTab({
  pipelineId,
  nodeLabels,
}: {
  pipelineId: string;
  nodeLabels: Record<string, string>;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const listFn = useServerFn(listEtlQuarantine);
  const exportFn = useServerFn(exportEtlQuarantine);
  const deleteFn = useServerFn(deleteEtlQuarantine);
  const [data, setData] = useState<{ rows: QuarantineRow[]; total: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    // The session's token is empty for a moment on mount: asking then is
    // refused ("expected string to have >=1 characters") and showed as an
    // error, though the list loaded a moment later. Wait for it.
    if (!token) return;
    try {
      setData(await listFn({ data: { access_token: token, pipeline_id: pipelineId } }));
    } catch (e) {
      setData((prev) => prev ?? { rows: [], total: 0 });
      toast.error("Could not load the quarantine", { description: (e as Error).message });
    }
  }, [token, pipelineId, listFn]);
  useEffect(() => {
    void load();
  }, [load]);

  const download = async (ids?: string[]) => {
    setBusy(true);
    try {
      const res = await exportFn({ data: { access_token: token, pipeline_id: pipelineId, ids } });
      downloadBlob(
        new Blob([res.text], { type: "application/x-ndjson" }),
        ids?.length === 1
          ? `quarantined-message-${ids[0].slice(0, 8)}.jsonl`
          : `quarantined-messages-${pipelineId.slice(0, 8)}.jsonl`,
      );
      toast.success(`Downloaded ${countOf(res.count, "message")}`, {
        description: res.unreadable
          ? `${countOf(res.unreadable, "message")} could not be opened and ${res.unreadable === 1 ? "is" : "are"} listed without ${res.unreadable === 1 ? "its" : "their"} contents.`
          : "One JSON object per line; the payload is in base64.",
      });
    } catch (e) {
      toast.error("Could not download the messages", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (ids?: string[]) => {
    const n = ids?.length ?? data?.total ?? 0;
    const ok = await confirmAsk({
      title: ids?.length === 1 ? "Delete this message?" : `Delete ${countOf(n, "message")}?`,
      body:
        n === 1
          ? "It is deleted for good; the stream may no longer hold it. Download it first to keep a copy."
          : "They are deleted for good; the stream may no longer hold them. Download them first to keep a copy.",
      actionLabel: "Delete",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await deleteFn({ data: { access_token: token, pipeline_id: pipelineId, ids } });
      toast.success(`Deleted ${countOf(res.deleted, "message")}`);
      await load();
    } catch (e) {
      toast.error("Could not delete the messages", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const columns: ListColumn<QuarantineRow>[] = [
    {
      id: "when",
      header: "When",
      width: "11%",
      cell: (r) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground" title={r.created_at}>
          {ago(r.created_at)}
        </span>
      ),
      sort: (a, b) => a.created_at.localeCompare(b.created_at),
    },
    {
      // The position is how a message is found again, so it is never cut:
      // the topic (or the node, for a source without one) may be.
      id: "where",
      header: "From",
      width: "24%",
      cell: (r) => (
        <div className="min-w-0" title={nodeLabels[r.node_id] ?? r.node_id}>
          <div className="truncate text-xs font-medium">
            {r.source || nodeLabels[r.node_id] || r.node_id}
          </div>
          <div className="whitespace-nowrap font-mono text-[11px] text-muted-foreground">
            {r.position}
          </div>
        </div>
      ),
    },
    {
      id: "reason",
      header: "Why",
      width: "45%",
      cell: (r) => (
        <div className="min-w-0">
          <div className="line-clamp-2 text-xs" title={r.reason}>
            {r.reason}
          </div>
          {r.schema_id !== null && (
            <div className="text-[11px] text-muted-foreground">schema {r.schema_id}</div>
          )}
        </div>
      ),
    },
    {
      id: "size",
      header: "Size",
      width: "8%",
      align: "right",
      hideBelow: "md",
      cell: (r) => (
        <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {r.kept ? fmtBytes(r.payload_bytes) : "not kept"}
        </span>
      ),
      sort: (a, b) => a.payload_bytes - b.payload_bytes,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl space-y-1">
          <h3 className="text-sm font-medium">Messages set aside</h3>
          <p className="text-xs text-muted-foreground">
            Messages a stream source could not read: not in the schema registry&apos;s format, a
            schema the registry does not have, a payload that does not decode with its schema, or
            JSON that does not match. The run went on without them and moved past them. Each is kept{" "}
            {QUARANTINE_DAYS} days, sealed under your key; download them to fix and send again.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" /> Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void download()}
            disabled={busy || !data?.total}
          >
            <ArrowDownToLine className="mr-1 h-3.5 w-3.5" /> Download all
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void remove()}
            disabled={busy || !data?.total}
          >
            Delete all
          </Button>
        </div>
      </div>
      <ListTable
        label="Quarantined messages"
        rows={data?.rows ?? []}
        columns={columns}
        rowKey={(r) => r.id}
        loading={data === null}
        empty={
          <p className="text-center text-sm text-muted-foreground">
            Nothing set aside. A stream source set to quarantine what it cannot read puts those
            messages here.
          </p>
        }
        footer={
          data && data.total > data.rows.length
            ? `The newest ${data.rows.length} of ${data.total}; Download all has every one`
            : data
              ? countOf(data.total, "message")
              : null
        }
        actionsWidth="10rem"
        actions={(r) => (
          <div className="flex justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Download the message at ${r.position}`}
              disabled={busy || !r.kept}
              onClick={() => void download([r.id])}
            >
              Download
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Delete the message at ${r.position}`}
              disabled={busy}
              onClick={() => void remove([r.id])}
            >
              Delete
            </Button>
          </div>
        )}
      />
    </div>
  );
}

// ── Settings tab ────────────────────────────────────────────────────────────

/** Version history: one row per meaningful save, restore is one click. */
function VersionHistoryCard({
  pipelineId,
  onRestored,
}: {
  pipelineId: string;
  onRestored: () => void;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const listFn = useServerFn(listEtlVersions);
  const restoreFn = useServerFn(restoreEtlVersion);
  const [versions, setVersions] = useState<EtlVersionSummary[]>([]);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await listFn({ data: { access_token: token, pipeline_id: pipelineId } });
      setVersions(res.versions);
    } catch {
      /* the card stays empty; settings still work */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, pipelineId]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Version history</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        {versions.length === 0 && (
          <div className="text-xs text-muted-foreground">Versions appear after the next save.</div>
        )}
        {versions.map((v, i) => (
          <div
            key={v.version_no}
            className="flex items-center justify-between rounded-md border px-2 py-1.5"
          >
            <div className="flex items-center gap-2 text-xs">
              <Badge variant="outline">v{v.version_no}</Badge>
              <span className="text-muted-foreground">
                {new Date(v.created_at).toLocaleString()}
              </span>
              <Badge variant="secondary" className="text-[10px]">
                {v.mode}
              </Badge>
              {i === 0 && <span className="text-[10px] text-muted-foreground">current</span>}
            </div>
            {i !== 0 && (
              <Button
                aria-label={`Restore version ${v.version_no}`}
                size="sm"
                variant="outline"
                className="h-6 text-xs"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy(v.version_no);
                  try {
                    await restoreFn({
                      data: {
                        access_token: token,
                        pipeline_id: pipelineId,
                        version_no: v.version_no,
                      },
                    });
                    toast.success(`Restored v${v.version_no}`);
                    await load();
                    onRestored();
                  } catch (e) {
                    toast.error((e as Error).message);
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                Restore
              </Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function SettingsTab({
  p,
  onPatch,
  onDeleted,
  onRestored,
}: {
  p: EditorPipeline;
  onPatch: (u: Partial<EditorPipeline>) => void;
  onDeleted: () => void;
  onRestored: () => void;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const rotateFn = useServerFn(rotateEtlTriggerToken);
  const deleteFn = useServerFn(deleteEtlPipeline);
  const [sources, setSources] = useState<CatalogSource[]>([]);
  const [triggerToken, setTriggerToken] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [chainCandidates, setChainCandidates] = useState<{ id: string; name: string }[]>([]);
  const chainTargetsFn = useServerFn(etlChainCandidates);
  const [chainTargets, setChainTargets] = useState<Awaited<
    ReturnType<typeof chainTargetsFn>
  > | null>(null);
  const [paramsText, setParamsText] = useState(() =>
    p.default_params ? JSON.stringify(p.default_params, null, 2) : "",
  );
  const listPipelinesFn = useServerFn(listEtlPipelines);

  useEffect(() => {
    listCatalogSources()
      .then((all) => setSources(all.filter((s) => s.kind === "object_storage")))
      .catch(() => {});
    if (token) {
      chainTargetsFn({ data: { access_token: token } })
        .then(setChainTargets)
        .catch(() => setChainTargets({ sqlModels: [], mlSchedules: [] }));
      listPipelinesFn({ data: { access_token: token } })
        .then((res) =>
          setChainCandidates(
            res.pipelines.filter((x) => x.id !== p.id).map((x) => ({ id: x.id, name: x.name })),
          ),
        )
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Whether the Spark engine can be chosen here at all, so the picker can say
  // "no endpoint configured" rather than offer an option that fails at run
  // time. Only whether one exists and its host; never the URL, which may
  // carry a token.
  const engineStatusFn = useServerFn(etlEngineStatus);
  const [spark, setSpark] = useState<{
    configured: boolean;
    provider: "static" | "k8s";
    host: string | null;
  } | null>(null);
  useEffect(() => {
    if (!token) return;
    engineStatusFn({ data: { access_token: token } })
      .then((r) => setSpark(r.spark))
      .catch(() => setSpark({ configured: false, provider: "static", host: null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="grid max-w-6xl gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Run configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label className="text-xs">Description</Label>
            <Textarea
              aria-label="Description"
              value={p.description ?? ""}
              onChange={(e) => onPatch({ description: e.target.value })}
              rows={2}
            />
          </div>
          {/* Which engine runs it. The graph is the same either way; what
              changes is where the program executes. */}
          <div>
            <Label className="text-xs">Engine</Label>
            <Select
              value={p.engine ?? "pandas"}
              onValueChange={(engine) => onPatch({ engine: engine as EditorPipeline["engine"] })}
            >
              <SelectTrigger aria-label="Engine">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pandas">Sandbox (pandas) — the default</SelectItem>
                <SelectItem value="spark" disabled={!spark?.configured}>
                  Spark cluster
                  {spark && !spark.configured
                    ? spark.provider === "k8s"
                      ? " — this app is not running in Kubernetes"
                      : " — no endpoint configured"
                    : spark?.provider === "k8s"
                      ? " — one per run, on Kubernetes"
                      : spark?.host
                        ? ` — ${spark.host}`
                        : ""}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {p.engine === "spark"
                ? "Transforms and every table load — object storage, warehouses over JDBC, and the lakehouse — run on the cluster. HTTP and SaaS targets and Custom Python run in the sandbox on the collected result; a merge into object storage needs a Delta target. Preview always samples in the sandbox."
                : "One sandbox container running an in-memory pandas program — right for most pipelines. Pick the Spark cluster when a run's data does not fit one box."}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Schedule</Label>
              <Select
                value={p.schedule}
                onValueChange={(schedule) =>
                  onPatch({ schedule: schedule as EditorPipeline["schedule"] })
                }
              >
                <SelectTrigger aria-label="Schedule">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Manual only</SelectItem>
                  <SelectItem value="hourly">Hourly</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="cron">Cron expression</SelectItem>
                  <SelectItem value="continuous">Continuous (stream)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Timeout (minutes)</Label>
              <Input
                aria-label="Timeout (minutes)"
                type="number"
                value={p.timeout_minutes}
                onChange={(e) => onPatch({ timeout_minutes: Number(e.target.value) || 30 })}
              />
            </div>
          </div>
          {p.schedule === "continuous" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Poll every (seconds)</Label>
                <Input
                  aria-label="Poll every (seconds)"
                  type="number"
                  min={1}
                  value={p.poll_seconds}
                  onChange={(e) =>
                    onPatch({ poll_seconds: Math.max(1, Number(e.target.value) || 5) })
                  }
                />
              </div>
              <p className="self-end text-xs text-muted-foreground">
                One long-running sandbox drains the source, loads, persists its position, and goes
                again — after this pause only when a tick found nothing. Needs a Kafka, Kinesis or
                Pub/Sub stream, webhook ingest, CDC, a storage prefix watched for new files, or an
                incremental cursor. Stop it from the card; the sweep restarts it if it dies.
              </p>
            </div>
          )}
          {p.schedule === "cron" && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Cron (min hour day month weekday)</Label>
                <Input
                  aria-label="Cron (min hour day month weekday)"
                  className="font-mono"
                  value={p.cron_expr ?? ""}
                  onChange={(e) => onPatch({ cron_expr: e.target.value })}
                  placeholder="0 6 * * 1-5"
                />
              </div>
              <div>
                <Label className="text-xs">Timezone (IANA)</Label>
                <Input
                  aria-label="Timezone (IANA)"
                  value={p.timezone ?? ""}
                  onChange={(e) => onPatch({ timezone: e.target.value || null })}
                  placeholder="Europe/Berlin (empty = UTC)"
                />
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Retries on failure</Label>
              <Select
                value={String(p.retry_count)}
                onValueChange={(v) => onPatch({ retry_count: Number(v) })}
              >
                <SelectTrigger aria-label="Retries on failure">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n === 0 ? "None (fail fast)" : `${n} × exponential backoff`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Backoff doubles from 1 minute. A runtime that was briefly down counts as a retryable
                failure.
              </p>
            </div>
            <div>
              <Label className="text-xs">Run after (chaining)</Label>
              <Select
                value={p.run_after ?? "none"}
                onValueChange={(v) => onPatch({ run_after: v === "none" ? null : v })}
              >
                <SelectTrigger aria-label="Run after (chaining)">
                  <SelectValue placeholder="— none —" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— none —</SelectItem>
                  {chainCandidates.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Starts this pipeline when the selected one succeeds. Cycles are refused at save.
              </p>
            </div>
          </div>
          {/* Beyond pipelines: ingest → transform → train on one graph. */}
          <div className="space-y-3 rounded-md border p-2">
            <div>
              <p className="text-sm">After it succeeds, also…</p>
              <p className="text-xs text-muted-foreground">
                Build SQL models and run ML schedules as this pipeline&apos;s owner, the way their
                own schedules would. Each is its own run on its own page; a failure there never
                changes this run&apos;s outcome.
              </p>
            </div>
            <div>
              <Label className="text-xs">Build SQL models</Label>
              <Select
                value={
                  p.chain_sql_models === null
                    ? "none"
                    : p.chain_sql_models.length === 0
                      ? "all"
                      : "some"
                }
                onValueChange={(v) =>
                  onPatch({
                    chain_sql_models:
                      v === "none"
                        ? null
                        : v === "all"
                          ? []
                          : p.chain_sql_models?.length
                            ? p.chain_sql_models
                            : (chainTargets?.sqlModels.slice(0, 1).map((m) => m.name) ?? []),
                  })
                }
              >
                <SelectTrigger aria-label="Build SQL models">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— none —</SelectItem>
                  <SelectItem value="all">Every active model</SelectItem>
                  <SelectItem value="some">Only these models (with their ancestors)</SelectItem>
                </SelectContent>
              </Select>
              {p.chain_sql_models !== null && p.chain_sql_models.length >= 0 && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {p.chain_sql_models.length === 0
                    ? `Every active model you own is rebuilt in dependency order${chainTargets ? ` (${chainTargets.sqlModels.filter((m) => m.is_active).length} today)` : ""}.`
                    : "Pick the models below; everything they depend on is built first."}
                </p>
              )}
              {p.chain_sql_models !== null && p.chain_sql_models.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(chainTargets?.sqlModels ?? []).map((m) => {
                    const on = p.chain_sql_models?.includes(m.name) ?? false;
                    return (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() =>
                          onPatch({
                            chain_sql_models: on
                              ? (p.chain_sql_models ?? []).filter((n) => n !== m.name)
                              : [...(p.chain_sql_models ?? []), m.name],
                          })
                        }
                        className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                        aria-pressed={on}
                      >
                        {m.schema_name}.{m.name}
                      </button>
                    );
                  })}
                  {chainTargets && chainTargets.sqlModels.length === 0 && (
                    <span className="text-[11px] text-muted-foreground">
                      You have no SQL models yet.
                    </span>
                  )}
                </div>
              )}
            </div>
            <div>
              <Label className="text-xs">Run ML schedules</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {(chainTargets?.mlSchedules ?? []).map((s) => {
                  const on = p.chain_ml_schedules.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        onPatch({
                          chain_ml_schedules: on
                            ? p.chain_ml_schedules.filter((id) => id !== s.id)
                            : [...p.chain_ml_schedules, s.id],
                        })
                      }
                      className={`rounded-full border px-2 py-0.5 text-[11px] ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                      aria-pressed={on}
                      title={`${s.kind === "retrain" ? "Retrain" : "Batch predict"} · ${s.model_name}`}
                    >
                      {s.name}
                      <span className="ml-1 opacity-70">
                        · {s.kind === "retrain" ? "retrain" : "predict"} · {s.model_name}
                      </span>
                    </button>
                  );
                })}
                {chainTargets && chainTargets.mlSchedules.length === 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    No ML schedules yet — create one on a model&apos;s Operations tab.
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border p-2">
            <div>
              <p className="text-sm">Allow concurrent runs</p>
              <p className="text-xs text-muted-foreground">
                Off (default): a new start is refused while a run is queued, running or waiting on a
                retry — append targets double-load under overlap.
              </p>
            </div>
            <Switch
              aria-label="Allow concurrent runs"
              checked={p.allow_concurrent}
              onCheckedChange={(allow_concurrent) => onPatch({ allow_concurrent })}
            />
          </div>
          <div>
            <Label className="text-xs">Default parameters (JSON, sent to entrypoint)</Label>
            <Textarea
              value={paramsText}
              onChange={(e) => {
                setParamsText(e.target.value);
                try {
                  const parsed = e.target.value.trim() ? JSON.parse(e.target.value) : null;
                  onPatch({ default_params: parsed });
                } catch {
                  /* keep typing; save uses the last valid value */
                }
              }}
              rows={3}
              className="font-mono text-xs"
              placeholder='{"lookback_days": 7}'
              aria-label="Default parameters (JSON)"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              A JSON object. A canvas node reads one as{" "}
              <code className="font-mono">{"{{params.lookback_days}}"}</code> — a storage path, an
              HTTP URL, a filter condition and a SQL step list them in their menus. Run with
              parameters overrides them for one run.
            </p>
          </div>
          <div className="flex items-center justify-between rounded-md border p-2">
            <div>
              <p className="text-sm">Active</p>
              <p className="text-xs text-muted-foreground">
                Paused pipelines skip their schedule and refuse the trigger endpoint.
              </p>
            </div>
            <Switch
              aria-label="Active"
              checked={p.is_active}
              onCheckedChange={(is_active) => onPatch({ is_active })}
            />
          </div>
          <div>
            <Label className="text-xs">Default destination (storage source)</Label>
            <Select
              value={p.dest_catalog_source_id ?? "none"}
              onValueChange={(v) => onPatch({ dest_catalog_source_id: v === "none" ? null : v })}
            >
              <SelectTrigger aria-label="Default destination (storage source)">
                <SelectValue placeholder="Choose a bucket" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— none —</SelectItem>
                {sources.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">
              Used by storage targets that don&apos;t pick their own bucket, and by code-mode
              pipelines (as the documented environment variables). Re-crawled after every successful
              run so new tables appear in the Data Catalog. Add buckets under Data Catalog →
              Sources.
            </p>
          </div>
          <SecretBindingsEditor
            value={p.secret_refs}
            onChange={(secret_refs) => onPatch({ secret_refs })}
          />
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1 text-sm">
              <DatabaseIcon className="h-4 w-4" /> External trigger
            </CardTitle>
            <CardDescription className="text-xs">
              POST /api/etl/run with this bearer token starts a run — from a swarm http node, n8n,
              CI, anywhere.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {triggerToken ? (
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs">
                  {triggerToken}
                </code>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Copy the trigger token"
                  title="Copy"
                  onClick={() => {
                    void navigator.clipboard.writeText(triggerToken);
                    toast.success("Copied — it is not shown again");
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                The token is shown once at mint. Rotating invalidates the previous one.
              </p>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  const res = await rotateFn({ data: { access_token: token, id: p.id } });
                  setTriggerToken(res.token);
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              Mint / rotate token
            </Button>
            <pre className="overflow-auto rounded-md bg-muted p-2 text-xs">
              {`curl -X POST ${typeof window !== "undefined" ? window.location.origin : ""}/api/etl/run \\
  -H "Authorization: Bearer etl_…" \\
  -H "Content-Type: application/json" \\
  -d '{"pipeline_id": "${p.id}"}'`}
            </pre>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Alerts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Delivered in-app and to every notification channel connected on the Integrations page
              (Slack, Teams, Discord, webhooks).
            </p>
            {(
              [
                ["on_failure", "Run fails", "After every retry is exhausted."],
                ["on_recovery", "Run recovers", "First success after a failure."],
                ["on_success", "Every success", "Noisy on tight schedules — off by default."],
                [
                  "on_data_issue",
                  "Data issues",
                  "A new schema version, a change of shape a target logs, or messages set aside.",
                ],
              ] as const
            ).map(([key, label, hint]) => (
              <div key={key} className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium">{label}</div>
                  <div className="text-[11px] text-muted-foreground">{hint}</div>
                </div>
                <Switch
                  aria-label={label}
                  checked={p.alerts?.[key] ?? (key === "on_success" ? false : true)}
                  onCheckedChange={(v) =>
                    onPatch({
                      alerts: {
                        on_failure: p.alerts?.on_failure ?? true,
                        on_success: p.alerts?.on_success ?? false,
                        on_recovery: p.alerts?.on_recovery ?? true,
                        on_data_issue: p.alerts?.on_data_issue ?? true,
                        [key]: v,
                      },
                    })
                  }
                />
              </div>
            ))}
          </CardContent>
        </Card>

        <VersionHistoryCard pipelineId={p.id} onRestored={onRestored} />

        <Card className="border-red-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Danger zone</CardTitle>
          </CardHeader>
          <CardContent>
            <Button
              size="sm"
              variant="outline"
              className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="mr-1 h-4 w-4" /> Delete pipeline
            </Button>
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{p.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The pipeline and its run history are removed. Loaded data is not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                await deleteFn({ data: { access_token: token, id: p.id } });
                toast.success("Pipeline deleted");
                onDeleted();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
