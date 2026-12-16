// Main IDE route for /data-sql.
// 3-pane layout: Database Explorer · SQL Editor (light) + Results · Agent Chat
import { createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { summarizeTablesForPrompt } from "@/lib/sqlSchemaSummary";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { usePageIntent } from "@/hooks/use-page-intent";
import { readPageIntent } from "@/lib/pageIntent";
import { DeleteDatasetDialog } from "@/components/bi/DeleteDatasetDialog";
import { StarButton } from "@/components/StarButton";
import { datasetDependents, type DatasetDependents } from "@/utils/dataPrep.functions";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  Database,
  Play,
  Wand2,
  Upload,
  Download,
  RefreshCw,
  Loader2,
  ChevronRight,
  Table as TableIcon,
  Trash2,
  Send,
  Bot,
  User,
  Wrench,
  ChevronDown,
  AlertTriangle,
  Sparkles,
  BookOpen,
  BarChart3,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Server,
  Table2,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import { catalogListStorageTables } from "@/utils/catalog.functions";
import { listCatalogSources } from "@/lib/dataCatalog";
import type { ObjectStoreTable } from "@/utils/catalog/objectStoreQuery.server";
import {
  WAREHOUSE_LABELS,
  type WarehouseConnectionSummary,
  type WarehouseTable,
} from "@/utils/warehouse/types";
import {
  listDatasets,
  runQuery,
  runQueryUnlimited,
  deleteDataset,
  type DatasetMeta,
  type QueryResult,
} from "@/lib/sqlEngine";
import {
  exportFileName,
  exportMessage,
  resultCountLabel,
  workbenchExportRows,
} from "@/lib/workbenchExport";
import { SqlEngineStatus } from "@/components/data/SqlEngineStatus";
import { ResultValue } from "@/components/data/ResultValue";
import { downloadCsv, downloadXlsx } from "@/lib/exportData";
import { ensureSampleDataset, SAMPLE_TABLE_NAME } from "@/lib/sampleData";
import { CsvUploadDialog } from "@/components/data-sql/CsvUploadDialog";
import { QueryHistoryPanel } from "@/components/data-sql/QueryHistoryPanel";
import { recordQuery } from "@/lib/queryHistory";
import { recordBrowserQuery } from "@/utils/queryLog.functions";
import { lakehouseUploadInfo } from "@/utils/lakehouseUpload.functions";
import { fileSizeText } from "@/lib/lakehouseUpload";
import { useSingleFlight } from "@/lib/singleFlight";
import { readChatStream } from "@/lib/chatStream";
import { settledToolCalls, withToolEvent, type ChatToolCall } from "@/lib/chatToolCalls";
import { losesUnrunQuery } from "@/lib/sqlDraft";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  loadSemantics,
  loadSavedMetrics,
  runBiTurn,
  generateSuggestedQuestions,
  saveMetric,
  deleteMetric,
  type BiTurn,
  type SemanticEntry,
  type SavedMetric,
} from "@/lib/biAgent";
import { BiChatMessage } from "@/components/data-sql/BiChatMessage";
import { AddToDashboardDialog } from "@/components/bi/AddToDashboardDialog";
import { BiModelSelect } from "@/components/bi/BiModelSelect";
import { useBiModelPref } from "@/components/bi/biModelPref";
import type { BiWidgetSource } from "@/lib/biDashboards";
import { SuggestedQuestions } from "@/components/data-sql/SuggestedQuestions";
import {
  readAgentPanelOpen,
  readExplorerOpen,
  workbenchFit,
  writeAgentPanelOpen,
  writeExplorerOpen,
} from "@/lib/workbenchPanel";
import { SemanticLayerEditor } from "@/components/data-sql/SemanticLayerEditor";
import { CatalogView } from "@/components/catalog/CatalogView";
import { extractTableRefs } from "@/lib/dataCatalog";

export const Route = createFileRoute("/_authenticated/data-sql")({
  head: () => ({
    meta: [
      { title: "Data Catalog — AgentSwarms" },
      {
        name: "description",
        content:
          "Catalog every data source — crawl warehouses and buckets, browse schemas, and query with SQL + AI agents.",
      },
    ],
  }),
  component: DataCatalogRoute,
  // `?open=<dataset id>` shows one dataset and `?new=1` starts adding data —
  // how search results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => ({
    ...readPageIntent(s),
    // A dataset's page asks for a first query on it (R519).
    ...(typeof s.query === "string" && s.query.trim() && s.query.length <= 200
      ? { query: s.query }
      : {}),
  }),
});

// Seed passed from the Catalog's "Query data" into the IDE below.
type WorkbenchSeed = {
  sql: string;
  dataSource: string;
  autorun?: boolean;
  /** The local table a Catalog query reads: the editor's badge names it (R662). */
  table?: string;
  nonce: number;
};

/** SQL another page hands the workbench to open, unrun (Query history, R531). */
export type WorkbenchDraft = { sql: string; source: string };

/**
 * Page shell: Catalog (sources, crawled assets, governance) and the
 * original Data & SQL workbench (database explorer + SQL editor + BI
 * agent / SQL chat) as sibling views. Both stay mounted once visited so
 * chat history and editor state survive switching.
 */
function DataCatalogRoute() {
  const search = Route.useSearch();
  const [view, setView] = useState<"catalog" | "workbench">("catalog");
  const [wbMounted, setWbMounted] = useState(false);
  const [seed, setSeed] = useState<WorkbenchSeed | null>(null);
  const navigateData = useNavigate();

  // Query history's "Open in workbench" (R531) hands the SQL over in the
  // navigation's state: SQL can be long, and the address is no place for it.
  // It is written into the editor with its source chosen and NOT run, since
  // running a warehouse query again costs again. Then the state is cleared,
  // so coming back to the page does not write it in a second time.
  const handedDraft = useRouterState({
    select: (st) => (st.location.state as { workbenchDraft?: WorkbenchDraft }).workbenchDraft,
  });
  useEffect(() => {
    if (!handedDraft?.sql) return;
    setSeed({
      sql: handedDraft.sql,
      dataSource: handedDraft.source || "local",
      autorun: false,
      nonce: Date.now(),
    });
    setWbMounted(true);
    setView("workbench");
    void navigateData({
      to: "/data-sql",
      search: (prev: Record<string, unknown>) => prev,
      state: {},
      replace: true,
    } as never);
  }, [handedDraft]); // eslint-disable-line react-hooks/exhaustive-deps

  // A dataset's page sends "Query" here: the Workbench, with a first query on
  // that dataset written and run, as the Catalog's own "Query" does. Then the
  // address forgets it, so a reload does not run it again.
  useEffect(() => {
    const q = search.query;
    if (!q) return;
    setSeed({
      sql: `SELECT * FROM "${q.replace(/"/g, '""')}" LIMIT 100`,
      dataSource: "local",
      autorun: true,
      nonce: Date.now(),
    });
    setWbMounted(true);
    setView("workbench");
    void navigateData({
      to: "/data-sql",
      search: (prev: Record<string, unknown>) => {
        const { query: _q, ...rest } = prev;
        return rest;
      },
      replace: true,
    } as never);
  }, [search.query]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link that asks for one dataset is answered by the Catalog: it holds the
  // list of datasets. So the Catalog is the pane to show when one arrives, and
  // the request is handed down to it below rather than acted on here.
  useEffect(() => {
    if (search.open !== undefined) setView("catalog");
  }, [search.open]);

  // A link that asks for a NEW dataset means an upload — that is what makes
  // one. The upload dialog belongs to the Workbench, so that pane is shown and
  // told to open it. (The Catalog's own "Add" connects a warehouse or a
  // bucket, which adds a source, not a dataset.)
  const [uploadAsk, setUploadAsk] = useState(0);
  usePageIntent(
    { new: search.new },
    {
      ready: true,
      noun: "dataset",
      onNew: () => {
        setWbMounted(true);
        setView("workbench");
        setUploadAsk((n) => n + 1);
      },
    },
  );

  const switchBtn = (v: "catalog" | "workbench", icon: React.ReactNode, label: string) => (
    <button
      type="button"
      aria-pressed={view === v}
      onClick={() => {
        if (v === "workbench") setWbMounted(true);
        setView(v);
      }}
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
        view === v
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="flex h-canvas flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-border bg-background px-3 py-1.5">
        <h1 className="text-sm font-semibold">Data Catalog</h1>
        <div className="flex rounded-lg border border-border bg-muted/50 p-0.5">
          {switchBtn("catalog", <BookOpen className="h-3.5 w-3.5" />, "Catalog")}
          {switchBtn("workbench", <Wrench className="h-3.5 w-3.5" />, "Workbench")}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <div className={view === "catalog" ? "h-full" : "hidden"}>
          {/* Both panes stay MOUNTED and are toggled with `hidden`, so the
              Catalog never re-runs its mount effect. Uploading a dataset in
              the Workbench then switching back showed the pre-upload row count
              for the rest of the session. `active` lets it re-read on the way
              in. */}
          <CatalogView
            active={view === "catalog"}
            intent={{ open: search.open }}
            onQueryAsset={(s) => {
              setSeed({ ...s, nonce: Date.now() });
              setWbMounted(true);
              setView("workbench");
            }}
          />
        </div>
        {wbMounted && (
          <div className={view === "workbench" ? "h-full" : "hidden"}>
            <DataSqlPage seed={seed} uploadAsk={uploadAsk} />
          </div>
        )}
      </div>
    </div>
  );
}

/** What a SQL Chat tool chip says about its call. */
const TOOL_CALL_STATUS: Record<ChatToolCall["status"], string> = {
  running: "Running",
  ok: "Success",
  error: "Error",
  none: "No result",
};

type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ChatToolCall[] };

// ────────────────────────────────────────────────────────────────────────────
// Lightweight SQL syntax highlighter — overlay rendered behind a transparent
// textarea. Pure regex, no editor dependency, ~1 KB.
// ────────────────────────────────────────────────────────────────────────────
const SQL_KEYWORDS = new Set([
  "select",
  "from",
  "where",
  "group",
  "by",
  "order",
  "having",
  "limit",
  "offset",
  "join",
  "left",
  "right",
  "inner",
  "outer",
  "full",
  "cross",
  "on",
  "as",
  "and",
  "or",
  "not",
  "in",
  "is",
  "null",
  "distinct",
  "with",
  "case",
  "when",
  "then",
  "else",
  "end",
  "union",
  "all",
  "asc",
  "desc",
  "exists",
  "between",
  "like",
  "ilike",
  "over",
  "partition",
]);
const SQL_FUNCS = new Set([
  "sum",
  "count",
  "avg",
  "min",
  "max",
  "coalesce",
  "cast",
  "extract",
  "date",
  "date_part",
  "round",
  "abs",
  "length",
  "lower",
  "upper",
  "substr",
  "substring",
  "concat",
  "now",
]);

// The run handler accepts Ctrl and Cmd alike; the hint should name the one
// this keyboard actually has.
const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || "");

// A side panel that does not fit beside the editor opens over it (workbenchFit).
// It keeps its own width, never more than leaves a strip of the editor showing
// so the page underneath still reads as there, and lifts off it with a shadow:
// a hairline alone does not say that something is on top.
const FLOATING_PANEL =
  "absolute inset-y-0 z-30 max-w-[calc(100%-3rem)] shadow-xl shadow-slate-900/10 dark:shadow-black/40";

/** "1 GB", "100 MB": a size limit in megabytes, the way people say it. */
function sizeWords(mb: number): string {
  return fileSizeText(mb * 1024 * 1024).replace(/\.0 /, " ");
}

function highlightSql(src: string): string {
  // Escape HTML first
  const esc = src.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // Tokenize: comments, strings, numbers, identifiers
  return esc.replace(
    /(--[^\n]*)|('(?:[^']|'')*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)/g,
    (match, comment, str, num, ident) => {
      if (comment)
        return `<span class="text-slate-400 dark:text-muted-foreground italic">${comment}</span>`;
      if (str) return `<span class="text-emerald-600 dark:text-emerald-400">${str}</span>`;
      if (num) return `<span class="text-amber-600 dark:text-amber-400">${num}</span>`;
      if (ident) {
        const low = ident.toLowerCase();
        if (SQL_KEYWORDS.has(low))
          return `<span class="text-primary font-semibold">${ident}</span>`;
        if (SQL_FUNCS.has(low))
          return `<span class="text-fuchsia-600 dark:text-fuchsia-400">${ident}</span>`;
        return `<span class="text-slate-700 dark:text-foreground">${ident}</span>`;
      }
      return match;
    },
  );
}

function DataSqlPage({
  seed,
  uploadAsk = 0,
}: {
  seed?: WorkbenchSeed | null;
  /** Counts requests to open the upload dialog; each new count opens it. */
  uploadAsk?: number;
}) {
  const { user, session } = useAuth();
  const { tokenRef } = useTokenRef(session?.access_token);
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  const [loadingTables, setLoadingTables] = useState(true);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [sql, setSql] = useState("");
  const sqlRef = useRef(sql);
  sqlRef.current = sql;
  // FOUND IN R304. The text that is kept somewhere: the last query run, which
  // is in Recent queries, or the last text this page put in the editor.
  const keptSqlRef = useRef("");
  /**
   * Put a table's query, a pick from Recent queries or the Catalog's query in
   * the editor. A query typed there and never run is replaced with a way back:
   * the editor is a controlled textarea, so Ctrl+Z cannot restore it.
   */
  const replaceSql = (next: string) => {
    const previous = sqlRef.current;
    const lost = losesUnrunQuery(previous, keptSqlRef.current, next);
    keptSqlRef.current = next;
    setSql(next);
    if (!lost) return;
    toast("The query you had not run was replaced", {
      description: "It never ran, so it is not in Recent queries.",
      action: { label: "Undo", onClick: () => setSql(previous) },
      duration: 15_000,
    });
  };
  const [result, setResult] = useState<QueryResult | null>(null);
  // The query that produced `result`, which a download runs again on the
  // local engine: the editor's text may have changed since (R599).
  const [ranQuery, setRanQuery] = useState<{ sql: string; local: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  useEffect(() => {
    if (uploadAsk > 0) setUploadOpen(true);
  }, [uploadAsk]);
  // What Upload data takes, from the server's own settings, for the line
  // under the button: it said "in-memory tables, capped at 50 rows" when a
  // file can go into a lakehouse table up to LAKEHOUSE_UPLOAD_MAX_MB.
  const uploadInfoFn = useServerFn(lakehouseUploadInfo);
  const [uploadLimits, setUploadLimits] = useState<{
    lakehouse: boolean;
    maxMb: number;
    datasetMaxMb: number;
  } | null>(null);
  useEffect(() => {
    const token = tokenRef.current;
    if (!user?.id || !token) return;
    let cancelled = false;
    uploadInfoFn({ data: { access_token: token } })
      .then((r) => {
        if (!cancelled && r.ok)
          setUploadLimits({ lakehouse: r.enabled, maxMb: r.maxMb, datasetMaxMb: r.datasetMaxMb });
      })
      // The line then names the formats only; the dialog says the rest.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user?.id, uploadInfoFn, tokenRef]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);

  // BI Agent state
  const [rightTab, setRightTab] = useState<"sql" | "bi">("bi");
  // The panel can be hidden, and the choice is kept per browser. Read after mount:
  // the server renders this page open, and a class that differs from the server's
  // HTML is not applied on hydration, so reading it in useState would leave the
  // panel showing with the toggle saying it was hidden. It stays mounted while
  // hidden, so a chat in progress, its scroll and a half-typed question survive.
  const [agentPanelOpen, setAgentPanelOpen] = useState(true);
  const [explorerOpen, setExplorerOpen] = useState(true);
  useLayoutEffect(() => {
    setAgentPanelOpen(readAgentPanelOpen());
    setExplorerOpen(readExplorerOpen());
  }, []);

  // NARROW WINDOWS. Both side panels have fixed widths, and the editor between
  // them took what was left: 96px at 1024px with the app menu open. So the
  // Workbench measures itself, and a side panel that would leave the editor under
  // 20rem is closed until it is asked for, then floats over the editor instead of
  // squeezing it (workbenchFit). The choices above stay the desktop's: closing a
  // floating panel writes nothing, and a wide window shows what was chosen there.
  const workbenchRef = useRef<HTMLDivElement>(null);
  const [workbenchWidth, setWorkbenchWidth] = useState(0);
  useLayoutEffect(() => {
    const el = workbenchRef.current;
    if (!el) return;
    // A hidden pane (the Catalog showing) measures 0: keep the last real width.
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWorkbenchWidth(Math.round(w));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = workbenchFit(workbenchWidth, explorerOpen);
  // Whether each panel floats open. Only one floats at a time, and both start
  // closed whenever the window gets narrow again.
  const [agentFloatOpen, setAgentFloatOpen] = useState(false);
  const [explorerFloatOpen, setExplorerFloatOpen] = useState(false);
  useEffect(() => {
    if (fit.agentBeside) setAgentFloatOpen(false);
  }, [fit.agentBeside]);
  useEffect(() => {
    if (fit.explorerBeside) setExplorerFloatOpen(false);
  }, [fit.explorerBeside]);
  const agentShown = fit.agentBeside ? agentPanelOpen : agentFloatOpen;
  const agentFloating = !fit.agentBeside && agentFloatOpen;
  const explorerFloating = !fit.explorerBeside && explorerFloatOpen;
  const explorerShown = fit.explorerBeside ? explorerOpen : explorerFloatOpen;
  const agentToggleRef = useRef<HTMLButtonElement>(null);
  const explorerToggleRef = useRef<HTMLButtonElement>(null);
  const agentPanelRef = useRef<HTMLElement>(null);
  const explorerPanelRef = useRef<HTMLElement>(null);

  const toggleAgentPanel = () => {
    if (!fit.agentBeside) {
      setExplorerFloatOpen(false);
      setAgentFloatOpen(!agentFloatOpen);
      return;
    }
    const next = !agentPanelOpen;
    setAgentPanelOpen(next);
    writeAgentPanelOpen(next);
  };
  const toggleExplorer = () => {
    if (!fit.explorerBeside) {
      setAgentFloatOpen(false);
      setExplorerFloatOpen(!explorerFloatOpen);
      return;
    }
    const next = !explorerOpen;
    setExplorerOpen(next);
    writeExplorerOpen(next);
  };
  // A floating panel takes the keyboard when it opens, so Escape closes it from
  // where focus is; closing hands focus back to the button that opened it.
  useEffect(() => {
    if (agentFloating) agentPanelRef.current?.focus({ preventScroll: true });
  }, [agentFloating]);
  useEffect(() => {
    if (explorerFloating) explorerPanelRef.current?.focus({ preventScroll: true });
  }, [explorerFloating]);
  const closeFloatOnEscape = (e: React.KeyboardEvent<HTMLElement>, which: "agent" | "explorer") => {
    if (e.key !== "Escape") return;
    // A select or menu inside the panel renders in a portal elsewhere in the
    // page, and its Escape still bubbles here through React: that one is its own.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (which === "agent" && agentFloating) {
      setAgentFloatOpen(false);
      agentToggleRef.current?.focus();
    } else if (which === "explorer" && explorerFloating) {
      setExplorerFloatOpen(false);
      explorerToggleRef.current?.focus();
    }
  };
  const [biTurns, setBiTurns] = useState<BiTurn[]>([]);
  const [biInput, setBiInput] = useState("");
  const [biBusy, setBiBusy] = useState(false);
  const [semantics, setSemantics] = useState<Map<string, SemanticEntry>>(new Map());
  const [savedMetrics, setSavedMetrics] = useState<SavedMetric[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [semEditorOpen, setSemEditorOpen] = useState(false);
  const [semEditorTable, setSemEditorTable] = useState<DatasetMeta | null>(null);
  const [saveMetricOpen, setSaveMetricOpen] = useState(false);
  const [pendingMetric, setPendingMetric] = useState<{ sql: string; question: string } | null>(
    null,
  );
  const [metricName, setMetricName] = useState("");
  const [metricDescription, setMetricDescription] = useState("");
  const biScrollRef = useRef<HTMLDivElement>(null);
  // Which source each BI turn ran against (index-aligned with biTurns), so
  // "Add to dashboard" records the right one even if the user switches later.
  const biTurnSourcesRef = useRef<BiWidgetSource[]>([]);
  const [addToDash, setAddToDash] = useState<{ turn: BiTurn; source: BiWidgetSource } | null>(null);
  // Text model used by the BI agent (NL → SQL, chart, narrative).
  const [biModel, setBiModel] = useBiModelPref();

  // External data warehouses (connected under /integrations → Data Warehouses).
  // dataSource: "local" (in-browser AlaSQL) or a warehouse connection id.
  const listWarehousesFn = useServerFn(listWarehouseConnections);
  const listStorageTablesFn = useServerFn(catalogListStorageTables);
  const recordBrowserFn = useServerFn(recordBrowserQuery);
  const dependentsFn = useServerFn(datasetDependents);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [warehouses, setWarehouses] = useState<WarehouseConnectionSummary[]>([]);
  /** Object-store sources the catalog has crawled, offered as a query engine. */
  const [buckets, setBuckets] = useState<{ id: string; name: string; provider: string }[]>([]);
  const [bucketTables, setBucketTables] = useState<Record<string, ObjectStoreTable[]>>({});
  const [whTables, setWhTables] = useState<Record<string, WarehouseTable[] | "loading" | "error">>(
    {},
  );
  const [dataSource, setDataSource] = useState<string>("local");
  // Bumped after each run so the history panel refetches.
  const [historyNonce, setHistoryNonce] = useState(0);

  // The explorer needs to show what a bucket exposes, or the user is typing
  // table names blind. Fetched once per source and cached — this reads
  // catalog_assets, not S3, but a request per keystroke would still be rude.
  useEffect(() => {
    const token = session?.access_token;
    const id = dataSource.startsWith("storage:") ? dataSource.slice("storage:".length) : null;
    if (!token || !id || bucketTables[id]) return;
    listStorageTablesFn({ data: { access_token: token, source_id: id } })
      .then((res) => {
        if (res.ok) setBucketTables((prev) => ({ ...prev, [id]: res.tables }));
      })
      .catch(() => {});
  }, [dataSource, session?.access_token, listStorageTablesFn, bucketTables]);

  useEffect(() => {
    const token = session?.access_token;
    if (!token) return;
    listWarehousesFn({ data: { access_token: token } }).then((res) => {
      if (res.ok) setWarehouses(res.connections.filter((c) => c.is_active));
    });
    // Object-store sources become a query engine too. Only the caller's own —
    // listCatalogSources goes through RLS — and only those already crawled,
    // since the queryable tables come from catalog_assets.
    listCatalogSources()
      .then((sources) =>
        setBuckets(
          sources
            .filter((src) => src.kind === "object_storage")
            .map((src) => ({
              id: src.id,
              name: src.name,
              provider: (src.config as { provider?: string } | null)?.provider ?? "s3",
            })),
        ),
      )
      .catch(() => {
        // A failed source list must not break the Workbench; the engine picker
        // simply offers one fewer option.
      });
  }, [session?.access_token, listWarehousesFn]);

  // Session hydration can lag the first render — arriving straight from the
  // Catalog's "Query data" link mounts this page (and fires the seeded query
  // effect) while useAuth() is still restoring the session, so reading
  // `session?.access_token` at that instant yields "" and the API 401s
  // ("Sign in to browse warehouses" → "Failed to load — retry" until a manual
  // retry). getSession() awaits supabase-js' own storage hydration, so this
  // always resolves the real token.
  async function authToken(): Promise<string> {
    if (session?.access_token) return session.access_token;
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? "";
  }

  async function loadWarehouseSchema(connId: string) {
    const existing = whTables[connId];
    if (existing && existing !== "error") return;
    setWhTables((s) => ({ ...s, [connId]: "loading" }));
    try {
      const resp = await fetch("/api/warehouse/schema", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await authToken()}`,
        },
        body: JSON.stringify({ connection_id: connId }),
      });
      const j = (await resp.json()) as {
        tables?: WarehouseTable[];
        message?: string;
        error?: string;
      };
      if (!resp.ok) throw new Error(j.message || j.error || "Failed to load schema");
      setWhTables((s) => ({ ...s, [connId]: j.tables ?? [] }));
    } catch (e) {
      setWhTables((s) => ({ ...s, [connId]: "error" }));
      toast.error((e as Error).message);
    }
  }

  /** `storage:<id>` identifies a bucket; anything else is local or a warehouse. */
  const bucketIdOf = (v: string) => (v.startsWith("storage:") ? v.slice("storage:".length) : null);

  /**
   * Run SQL against an object-store source.
   *
   * The server materialises bounded rows from the referenced files and runs the
   * query in the SANDBOXED engine — see utils/catalog/objectStoreQuery.server
   * for why the engine that can reach s3:// must never see user SQL.
   */
  async function runBucketSql(sourceId: string, sqlText: string): Promise<QueryResult> {
    const t0 = performance.now();
    const resp = await fetch("/api/objectstore/query", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await authToken()}`,
      },
      body: JSON.stringify({ source_id: sourceId, sql: sqlText }),
    });
    const j = (await resp.json()) as {
      columns?: string[];
      rows?: Record<string, unknown>[];
      truncated?: string[];
      error?: string;
    };
    if (!resp.ok) throw new Error(j.error || "Object store query failed");
    // A file whose read hit the per-object cap makes the ANSWER partial, not
    // just the display. Say which file, where the user is looking.
    if (j.truncated?.length) {
      toast.warning(
        `Read only the first rows of ${j.truncated.join(", ")} — this result is over a prefix, not the whole file.`,
      );
    }
    return {
      columns: j.columns ?? [],
      rows: j.rows ?? [],
      row_count: (j.rows ?? []).length,
      total_matched: (j.rows ?? []).length,
      // NOT `capped` — that renders "truncated from N", where N is the result
      // size, and the observed output was the nonsense "10 rows · truncated
      // from 10". The result was complete; it was the SOURCE FILE that was
      // read only in part, which is a different fact and the toast above says
      // it precisely, naming the file.
      capped: false,
      duration_ms: Math.round(performance.now() - t0),
    };
  }

  async function runWarehouseSql(connId: string, sqlText: string): Promise<QueryResult> {
    const resp = await fetch("/api/warehouse/query", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await authToken()}`,
      },
      body: JSON.stringify({ connection_id: connId, sql: sqlText }),
    });
    const j = (await resp.json()) as {
      columns?: { name: string }[];
      rows?: Record<string, unknown>[];
      row_count?: number;
      truncated?: boolean;
      duration_ms?: number;
      message?: string;
      error?: string;
    };
    if (!resp.ok) throw new Error(j.message || j.error || "Warehouse query failed");
    return {
      columns: (j.columns ?? []).map((c) => c.name),
      rows: j.rows ?? [],
      row_count: j.row_count ?? 0,
      total_matched: j.row_count ?? 0,
      capped: Boolean(j.truncated),
      // A warehouse says it stopped at its limit, never how many rows there
      // were: "truncated from 1000" for a 1,000-row page was that page again,
      // posing as a total (R599).
      total_known: !j.truncated,
      duration_ms: j.duration_ms ?? 0,
    };
  }

  // Apply a query seeded from the Catalog tab (source + SQL), optionally
  // executing it right away so results show without another click.
  useEffect(() => {
    if (!seed) return;
    setDataSource(seed.dataSource);
    replaceSql(seed.sql);
    // FOUND IN R662: the badge beside SQL editor names the table the editor
    // is about, and Save as metric files a metric under it. A query the
    // Catalog opened left it on whatever was there (the sample, on a first
    // visit), so a metric saved from that query went to the wrong table.
    if (seed.dataSource === "local" && seed.table) setActiveTable(seed.table);
    if (seed.dataSource !== "local" && !bucketIdOf(seed.dataSource)) {
      void loadWarehouseSchema(seed.dataSource);
    }
    if (!seed.autorun) return;
    (async () => {
      setRunning(true);
      setQueryError(null);
      setResult(null);
      const started = Date.now();
      try {
        let r: QueryResult;
        if (seed.dataSource === "local") {
          // The query loads the datasets it names, even when the workbench
          // mounts straight into it (R566).
          r = await runQuery(seed.sql);
          auditLocalQuery(seed.sql);
        } else {
          const bucket = bucketIdOf(seed.dataSource);
          r = bucket
            ? await runBucketSql(bucket, seed.sql)
            : await runWarehouseSql(seed.dataSource, seed.sql);
        }
        setResult(r);
        setRanQuery({ sql: seed.sql, local: seed.dataSource === "local" });
        // A run the Catalog started is a run like any other: it was missing
        // from Recent queries (found in R531).
        remember(
          seed.sql,
          { rowCount: r.row_count, durationMs: r.duration_ms ?? Date.now() - started },
          seed.dataSource,
        );
      } catch (e) {
        setQueryError((e as Error).message);
        remember(
          seed.sql,
          { durationMs: Date.now() - started, error: (e as Error).message },
          seed.dataSource,
        );
      } finally {
        setRunning(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.nonce]);

  const activeWarehouse =
    dataSource !== "local" ? (warehouses.find((w) => w.id === dataSource) ?? null) : null;

  // Warehouse tables presented in DatasetMeta shape so the BI agent can plan
  // and write SQL against them exactly like local tables.
  const warehouseDatasets: DatasetMeta[] = useMemo(() => {
    if (!activeWarehouse) return [];
    const tables = whTables[activeWarehouse.id];
    if (!tables || tables === "loading" || tables === "error") return [];
    return tables.map((t) => ({
      id: `${activeWarehouse.id}:${t.schema}.${t.name}`,
      // Queried live in the warehouse — nothing was loaded here, so there is
      // no local load time to claim.
      data_loaded_at: null,
      parquet_bytes: null,
      name: `${t.schema}.${t.name}`,
      source_filename: null,
      is_sample: false,
      user_id: user?.id ?? null,
      columns: t.columns.map((c) => ({
        name: c.name,
        type: /INT|NUM|DEC|FLOAT|DOUBLE|REAL|LONG|BIGNUMERIC/i.test(c.type)
          ? ("number" as const)
          : /DATE|TIME/i.test(c.type)
            ? ("date" as const)
            : ("string" as const),
      })),
      row_count: 0,
    }));
  }, [activeWarehouse, whTables, user?.id]);

  // Initial load: hydrate engine, then auto-seed sample if user has nothing.
  useEffect(() => {
    if (!user?.id) return;
    (async () => {
      setLoadingTables(true);
      try {
        // The list first, so the page is usable at once. A table's rows load
        // when a query names it (R566): this used to read every dataset's rows.
        let tables = await listDatasets();
        setDatasets(tables);
        setTablesError(null);
        // A table the Catalog's query already named (R662) is kept: this
        // load finishes after the seeded query, and picking the sample here
        // put saas_sales on the badge over a query reading gp_schedule.
        if (tables.length > 0) {
          setActiveTable(
            (cur) =>
              cur ?? tables.find((t) => t.name === SAMPLE_TABLE_NAME)?.name ?? tables[0].name,
          );
        }
        setLoadingTables(false);

        // If the user has nothing, seed the samples in the background and refresh.
        if (tables.length === 0) {
          const seeded = await ensureSampleDataset(user.id);
          if (seeded) {
            toast.success("Loaded sample datasets");
            tables = await listDatasets();
            setDatasets(tables);
            setActiveTable((cur) => cur ?? SAMPLE_TABLE_NAME);
          }
        } else {
          // User already has tables — make sure every sample exists for shared use.
          // Runs in background; never blocks UI. A failure is logged, not toasted:
          // nothing on the page depends on it and this person cannot fix it.
          ensureSampleDataset(user.id).catch((e) => {
            console.warn("[data-sql] could not add missing samples:", (e as Error).message);
          });
        }
      } catch (e) {
        toast.error(`Could not load datasets: ${(e as Error).message}`);
        setTablesError((e as Error).message);
      } finally {
        setLoadingTables(false);
      }
    })();
  }, [user?.id]);

  async function refreshTables() {
    setLoadingTables(true);
    // MEASURED by driving the page with every user_data_rows read rejected:
    // the mount path above catches a failed hydration and toasts it, but this
    // handler had no try at all. The rejection went unhandled, the spinner
    // never cleared, and nothing said the refresh had failed — the datasets
    // stayed as they were, which was right, but a control that silently does
    // nothing under failure is a control the user keeps pressing. Datasets are
    // deliberately left untouched here: a failed refresh is not an empty
    // account, and the list on screen is still the last good read.
    try {
      // A new list, and a new generation: each table's rows are read again
      // the next time a query names it (R566).
      const tables = await listDatasets();
      setDatasets(tables);
      setTablesError(null);
    } catch (e) {
      toast.error(`Could not refresh datasets: ${(e as Error).message}`);
      setTablesError((e as Error).message);
    } finally {
      setLoadingTables(false);
    }
  }

  // FOUND IN R658: useAuth() starts empty on every mount, and the Catalog's
  // first "Query in Workbench" mounts this page and runs its query in the same
  // instant. That run left no Recent queries row, no audit event and no
  // query-log entry. supabase-js waits for its own stored session, so ask it
  // when the hook has not caught up.
  async function signedInUserId(): Promise<string | null> {
    if (user?.id) return user.id;
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  }

  // Audit trail: local queries never touch the server, so the browser
  // records them itself (RLS only allows inserting your own events).
  function auditLocalQuery(sqlText: string) {
    void signedInUserId().then(async (userId) => {
      if (!userId) return;
      await supabase.from("audit_events").insert({
        user_id: userId,
        action: "dataset.query",
        resource_type: "dataset",
        resource_name: extractTableRefs(sqlText).join(", ").slice(0, 200) || null,
        detail: { sql: sqlText.slice(0, 200) },
      });
    });
  }

  /** Save the run to the user's history — successes and failures alike, since
   *  re-running the query that broke is exactly what history is for. */
  function remember(
    sqlText: string,
    outcome: { rowCount?: number | null; durationMs?: number | null; error?: string | null },
    /** The source it ran on, when the state has not caught up (a seeded run). */
    source: string = dataSource,
  ) {
    void signedInUserId().then((userId) => {
      if (userId) saveRun(userId, sqlText, outcome, source);
    });
  }

  function saveRun(
    userId: string,
    sqlText: string,
    outcome: { rowCount?: number | null; durationMs?: number | null; error?: string | null },
    source: string,
  ) {
    const bucket = bucketIdOf(source);
    void recordQuery(userId, {
      source: source === "local" ? "local" : "warehouse",
      // An object-store source is not a warehouse connection, and its id
      // ("storage:<id>") does not fit this column, a uuid: the insert failed
      // in silence and those runs never showed here (found in R531). It is
      // named instead of linked.
      connectionId: source === "local" || bucket ? null : source,
      connectionName:
        warehouses.find((w) => w.id === source)?.name ??
        (bucket ? (buckets.find((b) => b.id === bucket)?.name ?? null) : null),
      sql: sqlText,
      ...outcome,
    })
      .then(() => setHistoryNonce((n) => n + 1))
      .catch(() => {});
    // The server never sees a query the browser runs; it is told, so the
    // query log (R531) holds every query, not only the ones it ran.
    if (source === "local") {
      void recordBrowserFn({
        data: {
          sql: sqlText.slice(0, 20_000),
          ok: !outcome.error,
          error: outcome.error ? outcome.error.slice(0, 2_000) : null,
          rowCount: outcome.rowCount ?? null,
          durationMs: outcome.durationMs == null ? null : Math.round(outcome.durationMs),
        },
      }).catch(() => {});
    }
  }

  // R213: Run Query was disabled={running}, but Ctrl+Enter in the editor
  // called this with no check, so a double Ctrl+Enter ran the query twice:
  // two warehouse queries, two history rows, two audit rows. One guard now
  // covers the button and the key.
  const handleRun = useSingleFlight(async () => {
    if (!sql.trim()) return;
    // Run or refused, it goes into Recent queries below.
    keptSqlRef.current = sql;
    setRunning(true);
    setQueryError(null);
    const started = Date.now();
    try {
      const r =
        dataSource === "local"
          ? await runQuery(sql)
          : bucketIdOf(dataSource)
            ? await runBucketSql(bucketIdOf(dataSource)!, sql)
            : await runWarehouseSql(dataSource, sql);
      if (dataSource === "local") auditLocalQuery(sql);
      setResult(r);
      setRanQuery({ sql, local: dataSource === "local" });
      remember(sql, {
        rowCount: r.row_count,
        durationMs: r.duration_ms ?? Date.now() - started,
      });
    } catch (e) {
      setQueryError((e as Error).message);
      setResult(null);
      remember(sql, { durationMs: Date.now() - started, error: (e as Error).message });
    } finally {
      setRunning(false);
    }
  });

  function handleFormat() {
    const keywords = [
      "SELECT",
      "FROM",
      "WHERE",
      "GROUP BY",
      "ORDER BY",
      "HAVING",
      "LIMIT",
      "JOIN",
      "LEFT JOIN",
      "RIGHT JOIN",
      "INNER JOIN",
      "ON",
      "AS",
      "AND",
      "OR",
      "WITH",
    ];
    let out = sql.replace(/\s+/g, " ").trim();
    keywords.forEach((kw) => {
      const re = new RegExp(`\\b${kw}\\b`, "gi");
      out = out.replace(re, kw);
    });
    ["FROM", "WHERE", "GROUP BY", "ORDER BY", "HAVING", "LIMIT"].forEach((kw) => {
      out = out.replace(new RegExp(` ${kw} `, "g"), `\n${kw} `);
    });
    setSql(out);
  }

  /**
   * Write the query's rows, not the grid's: the grid shows 50 from the local
   * engine, and the buttons used to write those 50 under a plain file name
   * (R599). A partial file says so in its name and in the message.
   */
  async function handleDownload(kind: "csv" | "xlsx") {
    if (!result || !ranQuery || exporting) return;
    setExporting(true);
    try {
      const out = await workbenchExportRows(result, ranQuery, runQueryUnlimited);
      const name = exportFileName(out);
      if (kind === "csv") downloadCsv(out.columns, out.rows, name);
      else await downloadXlsx(out.columns, out.rows, name, { sheet: "Query result" });
      const msg = exportMessage(out);
      if (msg.kind === "success") toast.success(msg.text);
      else toast.warning(msg.text, { duration: 12_000 });
    } catch (e) {
      toast.error(`The download was not made: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }

  /**
   * Impact list for the delete dialog (server-resolved under the user's JWT).
   * Stable across session refreshes (R125): the dialog reloads it whenever it
   * changes, which cleared the dataset name being typed to confirm.
   */
  const loadDependents = useCallback(
    async (tableId: string): Promise<DatasetDependents> => {
      const token = tokenRef.current;
      if (!token) throw new Error("Not signed in");
      return (await dependentsFn({ data: { accessToken: token, tableId } })) as DatasetDependents;
    },
    // tokenRef is the same object for the page's life: listing it reloads nothing.
    [tokenRef, dependentsFn],
  );

  async function confirmDeleteDataset(target: { id: string; name: string }) {
    await deleteDataset(target.id, target.name);
    await refreshTables();
    toast.success(`Deleted ${target.name}`);
  }

  // Chat — sends to /api/chat with sql_query enabled.
  async function handleSend() {
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    setChatInput("");
    const userMsg: ChatMessage = { role: "user", content: text };
    const nextChat = [...chat, userMsg];
    setChat([...nextChat, { role: "assistant", content: "" }]);
    setChatBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      // The same budgeted listing the agent tool carries (sqlSchemaSummary.ts).
      const tableSummary = summarizeTablesForPrompt(datasets).text;
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sessionData.session?.access_token
            ? { Authorization: `Bearer ${sessionData.session.access_token}` }
            : {}),
        },
        body: JSON.stringify({
          provider: "openrouter",
          model: "google/gemini-3-flash-preview",
          systemPrompt:
            "You are a data analyst with access to the user's local CSV-derived tables via the sql_query tool. " +
            "Always run SQL via the tool when answering quantitative questions. Then explain the result in plain English. " +
            `Available tables: ${tableSummary || "(none)"}.`,
          temperature: 0.2,
          messages: nextChat
            .filter((m) => m.content)
            .map((m) => ({ role: m.role, content: m.content })),
          enabledTools: ["sql_query"],
        }),
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`Chat failed (${resp.status})`);
      }
      // The shared reader (chatStream.ts): the tool calls arrive as `event:
      // tool` blocks, which a reader of this page's own never saw (R347).
      let assistantText = "";
      let toolCalls: ChatToolCall[] = [];
      const show = (content: string, calls: ChatToolCall[]) =>
        setChat((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: "assistant", content, toolCalls: calls };
          return copy;
        });
      await readChatStream(resp.body, {
        delta: (d) => {
          assistantText += d;
          show(assistantText, toolCalls);
        },
        tool: (e) => {
          toolCalls = withToolEvent(toolCalls, e);
          show(assistantText, toolCalls);
        },
      });
      show(assistantText || "(no response)", settledToolCalls(toolCalls));
    } catch (e) {
      toast.error((e as Error).message);
      setChat((prev) => prev.slice(0, -1));
    } finally {
      setChatBusy(false);
    }
  }

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [chat]);

  useEffect(() => {
    biScrollRef.current?.scrollTo({ top: biScrollRef.current.scrollHeight, behavior: "smooth" });
  }, [biTurns]);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.name === activeTable) ?? null,
    [datasets, activeTable],
  );

  // ── BI Agent: load semantics + saved metrics + suggestions ──────────
  useEffect(() => {
    if (datasets.length === 0) return;
    (async () => {
      const [sem, mets] = await Promise.all([
        loadSemantics(datasets.map((d) => d.id)),
        loadSavedMetrics(),
      ]);
      setSemantics(sem);
      setSavedMetrics(mets);
    })();
  }, [datasets]);

  // The SAME tables the turn will actually run against.
  //
  // These used to be generated from `datasets` — the LOCAL tables — regardless
  // of the selected source, while handleBiSend below runs the question against
  // `activeWarehouse ? warehouseDatasets : datasets`. Select a warehouse and
  // the chips still offered questions about the local HR sample. Clicking one
  // sent "How many hires were made in Engineering this year?" to a connection
  // holding only TPC-DS and TPC-H, and the model did what models do with an
  // unanswerable question: it invented a plausible query. The observed result
  // was C_CUSTKEY (a TPC-H column) selected from TPCDS_SF10TCL.CUSTOMER (whose
  // key is C_CUSTOMER_SK) — `customer` exists in six schemas on that
  // connection with two different key columns, so the wrong guess was an easy
  // one. Snowflake rejected it, which is the honest outcome, but the question
  // should never have been offered.
  const suggestionDatasets = activeWarehouse ? warehouseDatasets : datasets;

  const refreshSuggestions = useCallback(async () => {
    if (suggestionDatasets.length === 0) return;
    setSuggestionsLoading(true);
    try {
      const qs = await generateSuggestedQuestions({
        datasets: suggestionDatasets,
        semantics,
        metrics: savedMetrics,
        model: biModel ?? undefined,
      });
      setSuggestions(qs);
    } catch {
      /* ignore */
    } finally {
      setSuggestionsLoading(false);
    }
  }, [suggestionDatasets, semantics, savedMetrics, biModel]);

  // Switching source invalidates the chips immediately, rather than leaving
  // the previous source's questions on screen while new ones are fetched —
  // that window is exactly when one gets clicked.
  useEffect(() => {
    setSuggestions([]);
  }, [dataSource]);

  // A model call, so not while the panel that shows the chips is hidden: someone
  // who hid it should not pay for questions they cannot see. Opening it loads them.
  // On a narrow window the panel starts closed, so this waits for it there too.
  useEffect(() => {
    if (
      agentShown &&
      suggestionDatasets.length > 0 &&
      suggestions.length === 0 &&
      !suggestionsLoading
    ) {
      void refreshSuggestions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentShown, suggestionDatasets.length, suggestions.length]);

  async function handleBiSend(question?: string) {
    const q = (question ?? biInput).trim();
    if (!q || biBusy) return;
    setBiInput("");
    setBiBusy(true);
    biTurnSourcesRef.current.push(
      activeWarehouse
        ? {
            kind: "warehouse",
            connection_id: activeWarehouse.id,
            connection_name: activeWarehouse.name,
            provider: activeWarehouse.provider,
          }
        : { kind: "local" },
    );
    setBiTurns((prev) => [...prev, { question: q, status: "planning" }]);
    try {
      await runBiTurn({
        question: q,
        datasets: activeWarehouse ? warehouseDatasets : datasets,
        semantics,
        metrics: savedMetrics,
        execute: activeWarehouse
          ? (generated) => runWarehouseSql(activeWarehouse.id, generated)
          : undefined,
        dialect: activeWarehouse ? WAREHOUSE_LABELS[activeWarehouse.provider] : undefined,
        model: biModel ?? undefined,
        onUpdate: (turn) => {
          setBiTurns((prev) => {
            const copy = [...prev];
            copy[copy.length - 1] = turn;
            return copy;
          });
        },
      });
    } finally {
      setBiBusy(false);
    }
  }

  function handleOpenSemantics(d: DatasetMeta) {
    setSemEditorTable(d);
    setSemEditorOpen(true);
  }

  function handleAskSaveMetric(sql: string, question: string) {
    setPendingMetric({ sql, question });
    setMetricName("");
    setMetricDescription("");
    setSaveMetricOpen(true);
  }

  async function handleConfirmSaveMetric() {
    if (!pendingMetric || !user?.id || !metricName.trim()) return;
    try {
      await saveMetric({
        userId: user.id,
        tableId: activeDataset?.id ?? null,
        name: metricName.trim(),
        description: metricDescription.trim() || null,
        sql_expression: pendingMetric.sql,
        example_question: pendingMetric.question,
      });
      const mets = await loadSavedMetrics();
      setSavedMetrics(mets);
      toast.success(`Saved metric "${metricName}"`);
      setSaveMetricOpen(false);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function handleDeleteMetric(id: string) {
    try {
      await deleteMetric(id);
      setSavedMetrics((prev) => prev.filter((m) => m.id !== id));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  // Sync scroll between textarea and highlight overlay
  function handleEditorScroll(e: React.UIEvent<HTMLTextAreaElement>) {
    const target = e.currentTarget;
    if (editorScrollRef.current) {
      editorScrollRef.current.scrollTop = target.scrollTop;
      editorScrollRef.current.scrollLeft = target.scrollLeft;
    }
  }

  const lineCount = Math.max(sql.split("\n").length, 1);

  return (
    <div
      ref={workbenchRef}
      className="relative flex h-full w-full max-w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-background dark:text-foreground"
    >
      {/* ── Left: the explorer folded to a rail ─────────────────── */}
      {!(fit.explorerBeside && explorerOpen) && (
        <div className="flex w-10 shrink-0 flex-col items-center border-r border-slate-200 bg-white py-2 dark:border-border dark:bg-card">
          <Button
            ref={explorerToggleRef}
            size="icon"
            variant="ghost"
            onClick={toggleExplorer}
            aria-expanded={explorerShown}
            aria-controls="workbench-explorer"
            aria-label="Show database explorer"
            title="Show database explorer"
            className="h-7 w-7 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-foreground"
          >
            <PanelLeftOpen className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* ── Left: Database Explorer ─────────────────────────────── */}
      <aside
        id="workbench-explorer"
        ref={explorerPanelRef}
        tabIndex={explorerFloating ? -1 : undefined}
        aria-label="Database explorer"
        onKeyDown={(e) => closeFloatOnEscape(e, "explorer")}
        className={`w-64 shrink-0 border-r border-slate-200 bg-white outline-none dark:border-border dark:bg-card flex-col ${
          explorerShown ? "flex" : "hidden"
        } ${explorerFloating ? FLOATING_PANEL + " left-0" : ""}`}
      >
        <div className="px-3 py-3 border-b border-slate-200 dark:border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-foreground">
              Database explorer
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 text-slate-500 hover:text-slate-900 dark:text-muted-foreground dark:hover:text-foreground"
              onClick={refreshTables}
              title="Refresh"
            >
              <RefreshCw className={`h-3 w-3 ${loadingTables ? "animate-spin" : ""}`} />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 text-slate-500 hover:text-slate-900 dark:text-muted-foreground dark:hover:text-foreground"
              onClick={() => {
                toggleExplorer();
                // The rail's button is where the explorer comes back from.
                requestAnimationFrame(() => explorerToggleRef.current?.focus());
              }}
              aria-label="Hide database explorer"
              title="Hide database explorer"
            >
              <PanelLeftClose className="h-3 w-3" />
            </Button>
          </div>
        </div>

        <ScrollArea className="flex-1">
          <div className="p-2">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-muted-foreground px-2 py-1">
              Local tables
            </p>
            {tablesError && datasets.length > 0 ? (
              <p
                className="px-2 py-1 text-[11px] text-amber-700 dark:text-amber-400"
                data-testid="tables-stale"
              >
                Last refresh failed: {tablesError} — showing the previous list.
              </p>
            ) : null}
            {loadingTables && datasets.length === 0 ? (
              <div className="px-2 py-3 text-xs text-slate-500 flex items-center gap-2">
                <Loader2 className="h-3 w-3 animate-spin" /> Loading…
              </div>
            ) : datasets.length === 0 && tablesError ? (
              <div
                className="px-2 py-3 text-xs text-amber-700 dark:text-amber-400"
                data-testid="tables-error"
              >
                Datasets could not be loaded: {tablesError}{" "}
                <button type="button" className="underline" onClick={refreshTables}>
                  Retry
                </button>
              </div>
            ) : datasets.length === 0 ? (
              <div className="px-2 py-3 text-xs text-slate-500">
                No tables yet. Upload a file to get started.
              </div>
            ) : (
              datasets.map((d) => (
                <Collapsible key={d.id} defaultOpen={d.name === activeTable}>
                  <div
                    className={`flex items-center gap-1 rounded-md px-1 py-0.5 group group/star ${
                      d.name === activeTable
                        ? "bg-teal-100/60 dark:bg-teal-500/10"
                        : "hover:bg-slate-100 dark:hover:bg-muted"
                    }`}
                  >
                    <CollapsibleTrigger asChild>
                      <button className="flex items-center gap-1 flex-1 min-w-0 px-1 py-1 text-left">
                        <ChevronRight className="h-3 w-3 text-slate-400 dark:text-muted-foreground transition-transform data-[state=open]:rotate-90 group-data-[state=open]:rotate-90" />
                        <TableIcon
                          className={`h-3 w-3 ${d.name === activeTable ? "text-teal-600 dark:text-teal-400" : "text-slate-500 dark:text-muted-foreground"}`}
                        />
                        <span
                          className={`text-xs truncate font-mono ${
                            d.name === activeTable
                              ? "text-teal-700 dark:text-teal-300"
                              : "text-slate-700 dark:text-foreground"
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveTable(d.name);
                          }}
                        >
                          {d.name}
                        </span>
                        {d.is_sample && (
                          <Badge
                            variant="outline"
                            className="text-[8px] h-4 px-1 border-teal-300 text-teal-600 dark:border-teal-500/30 dark:text-teal-400"
                          >
                            sample
                          </Badge>
                        )}
                        {/* Lineage: a materialised prep output says so, and
                            names the flow that produces it — otherwise the
                            table looks hand-uploaded and gets edited/deleted
                            as if nothing rebuilds it. */}
                        {d.source_filename?.startsWith("prep:") && (
                          <Badge
                            variant="outline"
                            className="text-[8px] h-4 px-1 border-violet-300 text-violet-600 dark:border-violet-500/30 dark:text-violet-400"
                            title={`Rebuilt by the "${d.source_filename.slice(5)}" data-prep flow — edits here are overwritten on refresh`}
                          >
                            prep: {d.source_filename.slice(5)}
                          </Badge>
                        )}
                        {!d.is_sample && d.user_id !== user?.id && (
                          <Badge
                            variant="outline"
                            className="text-[8px] h-4 px-1 border-sky-300 text-sky-600 dark:border-sky-500/30 dark:text-sky-400"
                          >
                            shared
                          </Badge>
                        )}
                      </button>
                    </CollapsibleTrigger>
                    <StarButton
                      kind="dataset"
                      id={d.id}
                      name={d.name}
                      quiet="fade"
                      className="h-6 w-6"
                    />
                    <button
                      onClick={() => handleOpenSemantics(d)}
                      className="opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 p-1 text-slate-400 hover:text-primary dark:text-muted-foreground"
                      title="Edit semantic layer"
                      aria-label={`Edit the semantic layer of ${d.name}`}
                    >
                      <BookOpen className="h-3 w-3" />
                    </button>
                    {!d.is_sample && d.user_id === user?.id && (
                      <button
                        onClick={() => setDeleteTarget({ id: d.id, name: d.name })}
                        className="opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 p-1 text-slate-400 hover:text-red-600 dark:text-muted-foreground dark:hover:text-red-400"
                        title="Delete"
                        aria-label={`Delete ${d.name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <CollapsibleContent>
                    <div className="ml-7 mr-1 mb-1 border-l border-slate-200 dark:border-border pl-2 py-0.5">
                      {d.columns.map((c) => (
                        <div
                          key={c.name}
                          className="flex items-center justify-between text-[10px] py-0.5"
                        >
                          <span className="font-mono text-slate-500 dark:text-muted-foreground truncate">
                            {c.name}
                          </span>
                          <span className="text-slate-400 dark:text-muted-foreground ml-2">
                            {c.type}
                          </span>
                        </div>
                      ))}
                      {d.row_count !== null && (
                        <p className="text-[9px] text-slate-400 dark:text-muted-foreground mt-1">
                          {d.row_count.toLocaleString()} {d.row_count === 1 ? "row" : "rows"}
                        </p>
                      )}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              ))
            )}

            {/* External warehouses — connected under /integrations */}
            {warehouses.length > 0 && (
              <div className="mt-3 border-t border-slate-200 dark:border-border pt-2">
                <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-muted-foreground">
                  External warehouses
                </p>
                {warehouses.map((w) => {
                  const tables = whTables[w.id];
                  const selected = dataSource === w.id;
                  return (
                    <div key={w.id}>
                      <button
                        aria-pressed={selected}
                        type="button"
                        onClick={() => {
                          setDataSource(selected ? "local" : w.id);
                          if (!selected) void loadWarehouseSchema(w.id);
                        }}
                        className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs transition-colors ${
                          selected
                            ? "bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300"
                            : "text-slate-600 hover:bg-slate-100 dark:text-foreground dark:hover:bg-accent"
                        }`}
                        title={WAREHOUSE_LABELS[w.provider]}
                      >
                        <Server className="h-3 w-3 shrink-0" />
                        <span className="flex-1 truncate font-medium">{w.name}</span>
                        <span className="text-[9px] text-slate-400 dark:text-muted-foreground">
                          {WAREHOUSE_LABELS[w.provider].split(" ")[0]}
                        </span>
                      </button>
                      {selected && (
                        <div className="ml-4 mr-1 mb-1 border-l border-slate-200 dark:border-border pl-2 py-0.5">
                          {tables === "loading" ? (
                            <p className="flex items-center gap-1 py-1 text-[10px] text-slate-400 dark:text-muted-foreground">
                              <Loader2 className="h-3 w-3 animate-spin" /> Loading tables…
                            </p>
                          ) : tables === "error" ? (
                            <button
                              aria-label={`Failed to load — retry ${w.name}`}
                              type="button"
                              className="py-1 text-[10px] text-red-500 underline-offset-2 hover:underline"
                              onClick={() => void loadWarehouseSchema(w.id)}
                            >
                              Failed to load — retry
                            </button>
                          ) : (
                            (tables ?? []).slice(0, 100).map((t) => (
                              <button
                                key={`${t.schema}.${t.name}`}
                                type="button"
                                className="flex w-full items-center gap-1 py-0.5 text-left"
                                title={t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}
                                onClick={() =>
                                  replaceSql(`SELECT * FROM ${t.schema}.${t.name} LIMIT 50;`)
                                }
                              >
                                <TableIcon className="h-2.5 w-2.5 shrink-0 text-slate-400 dark:text-muted-foreground" />
                                <span className="truncate font-mono text-[10px] text-slate-600 dark:text-foreground">
                                  {t.schema}.{t.name}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </ScrollArea>

        <div className="max-h-56 shrink-0 border-t border-slate-200 p-2 dark:border-border">
          <QueryHistoryPanel
            userId={user?.id}
            nonce={historyNonce}
            onPick={(e) => {
              replaceSql(e.sql);
              // Put the source back too — replaying a warehouse query against
              // the local engine would just fail confusingly.
              if (e.source === "warehouse" && e.connection_id) {
                setDataSource(e.connection_id);
                void loadWarehouseSchema(e.connection_id);
              } else if (e.source === "local") {
                setDataSource("local");
              }
            }}
          />
        </div>

        <div className="border-t border-slate-200 dark:border-border p-2 space-y-1">
          <Button
            size="sm"
            variant="outline"
            className="w-full justify-start h-8 text-xs bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-teal-700 dark:bg-muted dark:border-border dark:text-foreground dark:hover:bg-accent dark:hover:text-teal-300"
            onClick={() => setUploadOpen(true)}
          >
            <Upload className="h-3 w-3 mr-1.5" /> Upload data
          </Button>
          <p className="text-[9px] text-slate-400 dark:text-muted-foreground px-1 pt-1 leading-snug">
            {uploadLimits === null
              ? "CSV, Excel, JSON or Parquet"
              : uploadLimits.lakehouse
                ? `CSV, Excel, JSON or Parquet · up to ${sizeWords(uploadLimits.maxMb)} as a lakehouse table`
                : `CSV, Excel or JSON · up to ${sizeWords(uploadLimits.datasetMaxMb)} as a dataset`}
          </p>
        </div>
      </aside>

      {/* ── Center: SQL Editor + Results ─────────────────── */}
      <main className="flex-1 flex flex-col min-w-0 bg-white dark:bg-background">
        {/* SQL editor */}
        <div
          className="border-b border-slate-200 bg-slate-50 dark:border-border dark:bg-muted/40 flex flex-col"
          style={{ height: "45%" }}
        >
          {/*
            WRAPS RATHER THAN OVERFLOWING. A flex item defaults to
            `min-width: auto`, so neither group below would shrink and this row
            spilled past the editor column — 413px of toolbar in a 310px column
            at a 1238px viewport. `overflow: visible` let it paint underneath
            the AI panel, which sits later in the DOM and so painted on top:
            RUN QUERY, the primary action of the workbench, was unclickable at
            any viewport under about 1340px. That includes 1366x768.
            `flex-wrap` lets the controls drop to a second line, `min-w-0` lets
            the dataset badge truncate, and `shrink-0` keeps the buttons intact.
          */}
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white dark:border-border dark:bg-card flex flex-wrap items-center justify-between gap-y-2">
            <div className="flex items-center gap-2 min-w-0 flex-auto">
              <div className="h-6 w-6 shrink-0 rounded-md bg-primary/10 border border-primary/20 flex items-center justify-center">
                <Wand2 className="h-3 w-3 text-primary" />
              </div>
              <span className="text-sm font-semibold text-slate-800 dark:text-foreground shrink-0">
                SQL editor
              </span>
              {activeDataset && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-5 max-w-[12rem] truncate border-slate-200 bg-slate-50 text-slate-600 dark:border-border dark:bg-muted dark:text-foreground font-mono"
                >
                  {activeDataset.name}
                </Badge>
              )}
              {/* In the title row, which always has room: the group of controls wraps
                  on a narrow window, and a row of its own would come out of the editor. */}
              <Button
                size="sm"
                variant="ghost"
                onClick={toggleAgentPanel}
                aria-expanded={agentShown}
                aria-controls="workbench-agent-panel"
                aria-label={
                  agentShown ? "Hide BI agent and SQL chat" : "Show BI agent and SQL chat"
                }
                title={agentShown ? "Hide BI agent and SQL chat" : "Show BI agent and SQL chat"}
                ref={agentToggleRef}
                className="ml-auto h-7 shrink-0 px-1.5 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-foreground dark:hover:text-foreground dark:hover:bg-accent"
              >
                {agentShown ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <>
                    <PanelRightOpen className="h-3.5 w-3.5 mr-1.5" /> BI agent
                  </>
                )}
              </Button>
            </div>
            {/*
              This group wraps INTERNALLY. `shrink-0` here was what kept it at
              its full 413px inside a 310px column: wrapping the toolbar alone
              was not enough, because a single flex item cannot be split, so the
              group still overflowed as one piece. The source select was 192px
              of that 413 — over half the column on its own — so it is now
              width-capped and allowed to shrink.
            */}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              {(warehouses.length > 0 || buckets.length > 0) && (
                <Select
                  value={dataSource}
                  onValueChange={(v) => {
                    setDataSource(v);
                    if (v !== "local" && !bucketIdOf(v)) void loadWarehouseSchema(v);
                  }}
                >
                  <SelectTrigger
                    aria-label="Data source"
                    className="h-8 w-48 min-w-0 max-w-full shrink text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="local">Local (in-browser)</SelectItem>
                    {warehouses.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name} · {WAREHOUSE_LABELS[w.provider].split(" ")[0]}
                      </SelectItem>
                    ))}
                    {buckets.map((b) => (
                      <SelectItem key={b.id} value={`storage:${b.id}`}>
                        {b.name} · {b.provider}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={handleFormat}
                disabled={!sql.trim()}
                className="h-8 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-foreground dark:hover:text-foreground dark:hover:bg-accent"
              >
                <Wand2 className="h-3.5 w-3.5 mr-1.5" /> Format
              </Button>
              <Button
                size="sm"
                onClick={() => void handleRun()}
                disabled={running || !sql.trim()}
                className="h-8 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium shadow-sm"
              >
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 mr-1.5" />
                )}
                Run query
              </Button>
            </div>
          </div>

          <div className="flex-1 relative overflow-hidden bg-white dark:bg-background">
            <div className="absolute inset-0 flex">
              {/* Line numbers gutter */}
              <div className="select-none w-12 shrink-0 bg-slate-50 border-r border-slate-200 dark:bg-muted/40 dark:border-border text-right pr-2 py-3 font-mono text-xs text-slate-400 dark:text-muted-foreground leading-6 overflow-hidden">
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>

              {/* Editor area: highlight overlay + transparent textarea */}
              <div className="flex-1 relative">
                <div
                  ref={editorScrollRef}
                  aria-hidden
                  className="absolute inset-0 overflow-auto pointer-events-none px-4 py-3 font-mono text-sm leading-6 whitespace-pre text-slate-700 dark:text-foreground"
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
                  dangerouslySetInnerHTML={{
                    __html: sql ? highlightSql(sql) + "\n" : "",
                  }}
                />
                {!sql && (
                  <div className="absolute inset-0 px-4 py-3 font-mono text-sm leading-6 text-slate-400 dark:text-muted-foreground pointer-events-none">
                    -- Write a SELECT query, e.g.
                    {"\n"}-- SELECT * FROM {activeDataset?.name ?? "your_table"} LIMIT 10;
                  </div>
                )}
                <textarea
                  aria-label="SQL editor"
                  value={sql}
                  onChange={(e) => setSql(e.target.value)}
                  onScroll={handleEditorScroll}
                  spellCheck={false}
                  className="absolute inset-0 w-full h-full resize-none bg-transparent text-transparent caret-primary selection:bg-primary/30 selection:text-transparent p-0 px-4 py-3 outline-none border-0 leading-6 font-mono text-sm"
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleRun();
                    }
                  }}
                />
              </div>
            </div>
            <div className="absolute bottom-2 right-3 text-[10px] text-slate-400 dark:text-muted-foreground font-mono pointer-events-none bg-white/80 dark:bg-card/80 px-1.5 py-0.5 rounded">
              {IS_MAC ? "⌘" : "Ctrl"} + ↵ to run
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 flex flex-col bg-white dark:bg-background min-h-0">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-800 dark:text-foreground">
                Results
              </span>
              {result && (
                <>
                  <Badge
                    variant="outline"
                    className="text-[10px] h-5 border-slate-200 bg-slate-50 text-slate-600 dark:border-border dark:bg-muted dark:text-foreground"
                  >
                    {resultCountLabel(result)}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="text-[10px] h-5 border-slate-200 bg-slate-50 text-slate-600 dark:border-border dark:bg-muted dark:text-foreground"
                  >
                    {result.duration_ms}ms
                  </Badge>
                </>
              )}
            </div>
            {result && result.row_count > 0 && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={exporting}
                  title="Download the query's rows as CSV"
                  onClick={() => void handleDownload("csv")}
                  className="h-7 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-foreground dark:hover:text-foreground dark:hover:bg-accent"
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" /> CSV
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={exporting}
                  title="Download the query's rows as Excel"
                  onClick={() => void handleDownload("xlsx")}
                  className="h-7 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-foreground dark:hover:text-foreground dark:hover:bg-accent"
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" /> Excel
                </Button>
              </>
            )}
          </div>
          {/* Renders nothing once the engine is ready — it exists to explain
              the one-off WebAssembly download, and to say so plainly if a CSP
              or proxy blocked it rather than leaving Run looking broken. */}
          <SqlEngineStatus className="mx-3 mb-2" />
          <div className="flex-1 min-w-0 w-full overflow-auto bg-slate-50/30 dark:bg-muted/30">
            {queryError ? (
              <div className="p-4">
                <Card className="bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-900/40 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="font-mono">{queryError}</span>
                </Card>
              </div>
            ) : !result ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Table2 className="h-5 w-5" />
                </div>
                <div>
                  Press{" "}
                  <kbd className="mx-1 rounded border border-border bg-accent px-1.5 py-0.5 text-foreground shadow-sm">
                    Run query
                  </kbd>
                  {agentShown ? " or ask the BI agent →" : ""}
                </div>
              </div>
            ) : result.row_count === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-muted-foreground">
                No rows returned
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-slate-200 dark:border-border hover:bg-transparent">
                    {result.columns.map((c) => (
                      <TableHead
                        key={c}
                        className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-muted-foreground font-semibold sticky top-0 bg-white dark:bg-background border-b border-slate-200 dark:border-border"
                      >
                        {c}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.rows.map((row, i) => (
                    <TableRow
                      key={i}
                      className="border-slate-100 dark:border-border hover:bg-primary/5"
                    >
                      {result.columns.map((c) => (
                        <TableCell
                          key={c}
                          className="text-xs text-slate-700 dark:text-foreground font-mono"
                        >
                          <ResultValue value={row[c]} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </div>
      </main>

      {/* ── Right: Agent panel (BI + SQL chat tabs) ─────────────── */}
      <aside
        id="workbench-agent-panel"
        ref={agentPanelRef}
        tabIndex={agentFloating ? -1 : undefined}
        aria-label="BI agent and SQL chat"
        onKeyDown={(e) => closeFloatOnEscape(e, "agent")}
        className={`w-[26rem] shrink-0 border-l border-slate-200 bg-white outline-none dark:border-border dark:bg-card flex-col ${
          agentShown ? "flex" : "hidden"
        } ${agentFloating ? FLOATING_PANEL + " right-0" : ""}`}
      >
        <Tabs
          value={rightTab}
          onValueChange={(v) => setRightTab(v as "sql" | "bi")}
          className="flex-1 flex flex-col min-h-0"
        >
          <div className="px-3 py-2 border-b border-slate-200 dark:border-border">
            <div className="flex items-center gap-1.5">
              <TabsList className="grid w-full grid-cols-2 h-8">
                <TabsTrigger value="bi" className="text-xs gap-1.5">
                  <Sparkles className="h-3 w-3" /> BI agent
                </TabsTrigger>
                <TabsTrigger value="sql" className="text-xs gap-1.5">
                  <Bot className="h-3 w-3" /> SQL chat
                </TabsTrigger>
              </TabsList>
              {/* Floating, the panel covers the editor's own toggle, so it carries one. */}
              {agentFloating && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setAgentFloatOpen(false);
                    agentToggleRef.current?.focus();
                  }}
                  aria-label="Hide BI agent and SQL chat"
                  title="Hide BI agent and SQL chat"
                  className="h-8 w-8 shrink-0 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-foreground"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            <p className="text-[9px] text-slate-400 dark:text-muted-foreground mt-1.5 px-1 leading-snug">
              {rightTab === "bi"
                ? "Plan → SQL → chart → narrative, from the semantic layer"
                : "Free-form chat with sql_query tool"}
            </p>
          </div>

          {/* BI Agent tab */}
          <TabsContent
            value="bi"
            className="flex-1 flex flex-col min-h-0 m-0 data-[state=inactive]:hidden"
          >
            <SuggestedQuestions
              questions={suggestions}
              loading={suggestionsLoading}
              onPick={(q) => handleBiSend(q)}
              onRefresh={refreshSuggestions}
            />

            {savedMetrics.length > 0 && (
              <div className="px-3 py-1.5 border-b border-slate-200 dark:border-border bg-slate-50/40 dark:bg-muted/30">
                <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 mb-1">
                  <BarChart3 className="h-2.5 w-2.5 text-emerald-500" /> Saved metrics
                </div>
                <div className="flex flex-wrap gap-1">
                  {savedMetrics.map((m) => (
                    <Badge
                      key={m.id}
                      variant="outline"
                      className="text-[10px] h-5 px-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300 group"
                      title={m.description ?? m.sql_expression}
                    >
                      {/* The chip holds its own delete button, so the name is the
                          button that asks the metric's question (R627: the chip
                          was a div, reached by the mouse alone). */}
                      {m.example_question ? (
                        <button
                          type="button"
                          className="cursor-pointer rounded-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          onClick={() => handleBiSend(m.example_question ?? undefined)}
                          aria-label={`${m.name}: ask ${m.example_question}`}
                        >
                          {m.name}
                        </button>
                      ) : (
                        m.name
                      )}
                      <button
                        aria-label={`Delete the saved metric ${m.name}`}
                        title="Delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteMetric(m.id);
                        }}
                        className="ml-1 opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100 hover:text-red-600"
                      >
                        <Trash2 className="h-2 w-2" />
                      </button>
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div ref={biScrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
              {biTurns.length === 0 && !biBusy && (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 text-slate-500">
                  <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center mb-3">
                    <Sparkles className="h-5 w-5 text-primary" />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-foreground font-medium mb-1">
                    Ask a business question
                  </p>
                  <p className="text-[10px] text-slate-500 leading-relaxed max-w-[16rem]">
                    Get a chart, narrative, and SQL — all from natural language.
                  </p>
                </div>
              )}
              {biTurns.map((t, i) => (
                <BiChatMessage
                  key={i}
                  turn={t}
                  onSaveMetric={handleAskSaveMetric}
                  onAddToDashboard={() =>
                    setAddToDash({
                      turn: t,
                      source: biTurnSourcesRef.current[i] ?? { kind: "local" },
                    })
                  }
                />
              ))}
            </div>

            <div className="border-t border-slate-200 dark:border-border p-2">
              <div className="mb-1.5">
                <BiModelSelect value={biModel} onChange={setBiModel} className="w-full" />
              </div>
              <div className="flex gap-1">
                <input
                  aria-label="Ask a business question"
                  value={biInput}
                  onChange={(e) => setBiInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleBiSend();
                    }
                  }}
                  placeholder="e.g. Top 5 customers by revenue this quarter…"
                  className="flex-1 bg-white border border-slate-200 rounded px-2 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-primary dark:bg-background dark:border-border dark:text-foreground dark:placeholder:text-muted-foreground dark:focus:border-primary/60"
                  disabled={biBusy}
                />
                <Button
                  size="icon"
                  className="h-7 w-7 bg-primary hover:bg-primary/90 text-primary-foreground"
                  onClick={() => handleBiSend()}
                  disabled={biBusy || !biInput.trim()}
                  aria-label="Ask the question"
                >
                  {biBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Send className="h-3 w-3" />
                  )}
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* SQL Chat tab (existing free-form agent) */}
          <TabsContent
            value="sql"
            className="flex-1 flex flex-col min-h-0 m-0 data-[state=inactive]:hidden"
          >
            <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
              {chat.length === 0 && !chatBusy && (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 text-slate-500">
                  <div className="h-10 w-10 rounded-full bg-violet-100 dark:bg-violet-500/10 flex items-center justify-center mb-3">
                    <Bot className="h-5 w-5 text-violet-600 dark:text-violet-400" />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-foreground font-medium mb-1">
                    Ask anything about your data
                  </p>
                  <p className="text-[10px] text-slate-500 leading-relaxed max-w-[14rem]">
                    The agent can write and run SQL against your tables. Try:{" "}
                    <span className="text-slate-700 dark:text-foreground">
                      "Top 5 products by profit"
                    </span>
                  </p>
                </div>
              )}
              {chat.map((m, i) => (
                <div
                  key={i}
                  className={`flex gap-2 ${m.role === "user" ? "flex-row-reverse" : ""}`}
                >
                  <div
                    className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 ${
                      m.role === "user"
                        ? "bg-slate-200 dark:bg-accent"
                        : "bg-violet-100 dark:bg-violet-500/20"
                    }`}
                  >
                    {m.role === "user" ? (
                      <User className="h-3 w-3 text-slate-700 dark:text-foreground" />
                    ) : (
                      <Bot className="h-3 w-3 text-violet-600 dark:text-violet-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0 && (
                      <div className="space-y-1">
                        {m.toolCalls.map((tc, j) => (
                          <Collapsible key={j}>
                            <CollapsibleTrigger className="w-full">
                              <div className="rounded border border-teal-200 bg-teal-50 dark:border-teal-900/40 dark:bg-teal-950/30 px-2 py-1 flex items-center gap-1.5 text-[10px] text-teal-700 dark:text-teal-300">
                                <Wrench className="h-2.5 w-2.5" />
                                <span className="font-mono">{tc.name}</span>
                                <Badge
                                  variant="outline"
                                  className={`text-[8px] h-3.5 px-1 ml-auto ${
                                    tc.status === "error"
                                      ? "border-red-300 text-red-700 dark:border-red-700/50 dark:text-red-400"
                                      : "border-teal-300 text-teal-700 dark:border-teal-700/50 dark:text-teal-400"
                                  }`}
                                >
                                  {TOOL_CALL_STATUS[tc.status]}
                                </Badge>
                                <ChevronDown className="h-2.5 w-2.5" />
                              </div>
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <div className="mt-1 rounded border border-slate-200 bg-slate-50 dark:border-border dark:bg-background/60 p-2 text-[10px] font-mono text-slate-600 dark:text-muted-foreground max-h-32 overflow-auto">
                                {typeof tc.args.sql === "string" && (
                                  <div className="text-teal-700 dark:text-teal-400 mb-1 whitespace-pre-wrap break-all">
                                    {tc.args.sql}
                                  </div>
                                )}
                                <div className="whitespace-pre-wrap break-all">
                                  {tc.preview || (tc.status === "running" ? "Running…" : "")}
                                </div>
                              </div>
                            </CollapsibleContent>
                          </Collapsible>
                        ))}
                      </div>
                    )}
                    {m.content && (
                      <div
                        className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
                          m.role === "user"
                            ? "bg-slate-200 text-slate-900 dark:bg-accent dark:text-foreground ml-auto inline-block"
                            : "bg-slate-100 text-slate-800 dark:bg-muted dark:text-foreground"
                        }`}
                      >
                        {m.content}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {chatBusy && (
                <div className="flex items-center gap-2 text-[10px] text-slate-500 px-2">
                  <Loader2 className="h-3 w-3 animate-spin" /> Thinking…
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-border p-2">
              <div className="flex gap-1">
                <input
                  aria-label="Ask about your data"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Ask about your data…"
                  className="flex-1 bg-white border border-slate-200 rounded px-2 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-violet-500 dark:bg-background dark:border-border dark:text-foreground dark:placeholder:text-muted-foreground dark:focus:border-violet-500/50"
                  disabled={chatBusy}
                />
                <Button
                  size="icon"
                  className="h-7 w-7 bg-violet-600 hover:bg-violet-500 dark:bg-violet-500 dark:hover:bg-violet-400"
                  aria-label="Send the message"
                  title="Send"
                  onClick={handleSend}
                  disabled={chatBusy || !chatInput.trim()}
                >
                  <Send className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </aside>

      <CsvUploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        userId={user?.id || ""}
        onUploaded={refreshTables}
      />

      {/* Insert a generated visual into a BI project */}
      <AddToDashboardDialog
        open={addToDash !== null}
        onOpenChange={(o) => !o && setAddToDash(null)}
        turn={addToDash?.turn ?? null}
        source={addToDash?.source ?? { kind: "local" }}
        userId={user?.id ?? null}
      />

      {/* Semantic layer editor */}
      <SemanticLayerEditor
        open={semEditorOpen}
        onOpenChange={setSemEditorOpen}
        dataset={semEditorTable}
        semantic={semEditorTable ? (semantics.get(semEditorTable.id) ?? null) : null}
        userId={user?.id || ""}
        onSaved={async () => {
          if (datasets.length > 0) {
            const sem = await loadSemantics(datasets.map((d) => d.id));
            setSemantics(sem);
          }
        }}
      />

      {/* Save-as-metric dialog */}
      <Dialog open={saveMetricOpen} onOpenChange={setSaveMetricOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Plus className="h-4 w-4 text-emerald-600" /> Save as metric
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Name</Label>
              <Input
                aria-label="Name"
                value={metricName}
                onChange={(e) => setMetricName(e.target.value)}
                placeholder="e.g. Top 5 customers by revenue"
                className="mt-1 text-xs"
                autoFocus
              />
            </div>
            <div>
              <Label className="text-xs">Description (optional)</Label>
              <Textarea
                aria-label="Description (optional)"
                value={metricDescription}
                onChange={(e) => setMetricDescription(e.target.value)}
                placeholder="What this metric represents…"
                className="mt-1 text-xs min-h-[60px]"
              />
            </div>
            {pendingMetric && (
              <div>
                <Label className="text-xs">SQL</Label>
                <pre className="mt-1 rounded border border-slate-200 bg-slate-50 dark:border-border dark:bg-background/60 p-2 text-[10px] font-mono text-teal-700 dark:text-teal-300 whitespace-pre-wrap break-all max-h-32 overflow-auto">
                  {pendingMetric.sql}
                </pre>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSaveMetricOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleConfirmSaveMetric} disabled={!metricName.trim()}>
              Save metric
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeleteDatasetDialog
        target={deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        loadDependents={loadDependents}
        onConfirm={confirmDeleteDataset}
      />
    </div>
  );
}
