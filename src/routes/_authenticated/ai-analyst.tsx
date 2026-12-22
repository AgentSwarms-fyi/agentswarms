// AI Analyst — dedicated conversational analysis.
//
// Create ANALYSTS: each is a pinned (reasoning model, data scope) pair —
// nothing else to configure. Ask one a question and it plans, queries,
// CHECKS ITS OWN WORK, refines, and writes up the answer, with the whole
// trace (approach, per-step SQL, result samples, check verdicts) rendered
// and persisted. Transparency is the contract: every number in an answer
// traces to a step whose SQL a reader can re-run. Analyses export to PDF.
//
// The reasoning loop lives in lib/aiAnalyst (tested); this page is the
// shell: analyst CRUD (RLS owner-only), scope resolution (local DuckDB
// datasets or one warehouse connection), thread persistence, rendering.
import { confirmAsk, promptAsk } from "@/components/ui/confirm-dialog";

import { createFileRoute } from "@tanstack/react-router";

import { useServerFn } from "@tanstack/react-start";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { toast } from "sonner";

import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  BadgeCheck,
  CalendarClock,
  Database,
  FlaskConical,
  ThumbsDown,
  FileDown,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  History,
  MessageSquarePlus,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sheet,
  Trash2,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
  MoreHorizontal,
} from "lucide-react";

import { cn } from "@/lib/utils";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { BiChartRender } from "@/components/bi/BiChartRender";

import { widgetQueryColumns } from "@/lib/biQueryColumns";

import { fmtBiValue } from "@/components/bi/biChartData";

import { BiModelSelect } from "@/components/bi/BiModelSelect";

import { ShareAnalystDialog } from "@/components/bi/ShareAnalystDialog";

import { ScheduleAnalysisDialog } from "@/components/bi/ScheduleAnalysisDialog";

import { MarkdownMessage } from "@/components/playground/MarkdownMessage";

import { StarButton } from "@/components/StarButton";

import { Badge } from "@/components/ui/badge";

import { Button } from "@/components/ui/button";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { Input } from "@/components/ui/input";

import { Textarea } from "@/components/ui/textarea";

import { Label } from "@/components/ui/label";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useAuth } from "@/hooks/use-auth";

import { recordOpened } from "@/hooks/use-object-marks";

import { usePageIntent } from "@/hooks/use-page-intent";

import { supabase } from "@/integrations/supabase/client";

import {
  analystRunOf,
  cutOffQuestion,
  forgetQuestion,
  startAnalystRun,
  useAnalystRun,
} from "@/lib/analystRuns";
import { saveThread, threadById, threadsOf } from "@/lib/analystThreads";

import { readPageIntent, type PageIntent } from "@/lib/pageIntent";

import { clickable } from "@/lib/clickable";

import { readableCell } from "@/lib/readableNumbers";

import {
  analystModelsAllowed,
  analystNameOnEdit,
  ANALYST_ROW_CAP,
  describeModelChoice,
  isReasoningModelId,
  modelsUsedIn,
  rerunStep,
  resynthesizeTurn,
  runAnalystTurn,
  trimTurnForStorage,
  withStaleAnswer,
  type AnalystSource,
  type AnalystStep,
  type AnalystTurn,
  type GovernedModelFields,
  type ScorableModel,
} from "@/lib/aiAnalyst";

import { analystWorkbook, workbookFilename } from "@/lib/analystExport";

import { plainAssumption, splitAssumption, withAcceptedAssumption } from "@/lib/analystAssumption";

import { describeLineage, stepLineage } from "@/lib/analystLineage";

import {
  loadCatalogLineage,
  loadLineageIndex,
  type CatalogLineageEdge,
  type LineageIndex,
} from "@/lib/dataCatalog";

import { downloadXlsxWorkbook } from "@/lib/exportData";

import {
  describeVerification,
  findPriorVerdict,
  markTurn,
  verificationStatus,
  type VerificationState,
} from "@/lib/analystVerification";

import {
  buildScenario,
  describeScenario,
  scenarioDelta,
  scenarioLevers,
} from "@/lib/analystScenario";

import {
  ensureGovernedCatalog,
  generateSuggestedQuestions,
  governedCatalogFor,
  governedModelsKnown,
  loadSavedMetrics,
  loadSemantics,
  type SavedMetric,
  type SemanticEntry,
} from "@/lib/biAgent";

import { semanticRunQuery } from "@/utils/semantic.functions";

import {
  analystForecast,
  analystScorableModels,
  analystScoreRows,
  cellRow,
} from "@/utils/analystScore.functions";

import {
  appendWidgetToDashboard,
  listDashboards,
  widgetFromAnalystStep,
  type BiDashboardRow,
  type BiWidgetSource,
} from "@/lib/biDashboards";

import { exportAnalysisPdf } from "@/lib/biPdf";

import { listDatasets, loadDatasets, type DatasetMeta, type QueryResult } from "@/lib/sqlEngine";

import { useSingleFlight } from "@/lib/singleFlight";

import {
  fetchWarehouseSchema,
  runWarehouseQuery,
  sharedLakePin,
  warehouseTablesAsDatasets,
  type LakePin,
} from "@/lib/warehouseClient";

import { listWarehouseConnections } from "@/utils/warehouse.functions";

import { WAREHOUSE_LABELS, type WarehouseTable } from "@/utils/warehouse/types";

import type { WarehouseConnectionSummary } from "@/utils/warehouse/types";

import { reportFailure } from "@/lib/silentFailureNet";

import { moveToTrash } from "@/hooks/use-trash";

import { RESTORE_HINT } from "@/lib/trash";

export const Route = createFileRoute("/_authenticated/ai-analyst")({
  component: AiAnalystPage,
  head: () => ({ meta: [{ title: "AI Analyst — AgentSwarms" }] }),
  // `?new=1` starts a new analyst and `?open=<id>` selects one; `thread=<id>`
  // beside `open` opens one of that analyst's saved analyses — how search
  // results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => {
    const out: PageIntent & { thread?: string } = readPageIntent(s);
    if (typeof s.thread === "string" && s.thread.trim() && s.thread.length <= 400) {
      out.thread = s.thread;
    }
    return out;
  },
});

type AnalystRow = {
  id: string;
  name: string;
  model: string;
  source: AnalystSource;
  /** Predictive models it may use: null = any it can reach, a list = exactly those, [] = none. */
  ml_model_names: string[] | null;
  created_at: string;
  /** Owner. RLS also returns analysts shared with you, which are not yours. */
  user_id: string;
};

type ThreadRow = {
  id: string;
  analyst_id: string;
  title: string;
  turns: AnalystTurn[];
  updated_at?: string;
  /** Why it cannot be read, when its key is gone (R447). */
  unreadable?: string | null;
};

/** How many past analyses an analyst lists. Enough to find one, not a log. */
const ANALYST_THREAD_HISTORY = 50;

/** Auto-name from the data pick — the dialog stays two fields on purpose. */
function analystNameFor(source: AnalystSource, warehouses: WarehouseConnectionSummary[]): string {
  if (source.kind === "warehouse") {
    const w = warehouses.find((x) => x.id === source.connection_id);
    return `${w?.name ?? "Warehouse"} analyst`;
  }
  return source.tables.length === 1 ? `${source.tables[0]} analyst` : "Data analyst";
}

function sourceLabel(
  source: AnalystSource,
  warehouses: WarehouseConnectionSummary[],
): { icon: "wh" | "local"; text: string } {
  if (source.kind === "warehouse") {
    const w = warehouses.find((x) => x.id === source.connection_id);
    return {
      icon: "wh",
      text: w ? `${w.name} — ${WAREHOUSE_LABELS[w.provider]}` : "Warehouse (disconnected)",
    };
  }
  return {
    icon: "local",
    text: source.tables.length === 0 ? "All local datasets" : source.tables.join(", "),
  };
}

const STATUS_LABEL: Record<AnalystTurn["status"], string> = {
  planning: "Planning the analysis…",
  working: "Running the steps…",
  checking: "Checking its own work…",
  synthesizing: "Writing up the findings…",
  done: "Done",
  clarifying: "Waiting on you",
  error: "Failed",
};

function AiAnalystPage() {
  const { user, session } = useAuth();
  const token = session?.access_token;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  // The analyst a link asked for, readable by the first load (below) without
  // that load running again when the address changes.
  const askedOpen = useRef(search.open);
  askedOpen.current = search.open;
  const listWarehousesFn = useServerFn(listWarehouseConnections);
  // Compilation happens SERVER-side: that is where the full model, its row
  // filters and its column masks are. The browser only ever sees field names.
  const runSemanticFn = useServerFn(semanticRunQuery);
  const scorableModelsFn = useServerFn(analystScorableModels);
  const scoreRowsFn = useServerFn(analystScoreRows);
  const forecastFn = useServerFn(analystForecast);
  // Every trained model this user can reach — loaded like the governed
  // catalog, once a session exists. What a given analyst may use is its own
  // choice (`scorable`, below): empty means no step can be scored, and the
  // planner is not told about scoring at all.
  const [allModels, setAllModels] = useState<ScorableModel[]>([]);

  // ── Data the analysts can be scoped to ──────────────────────────────
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  /**
   * Every governed model this session can read, to look up the one a step
   * compiled against: its declared parameters are what a what-if scenario is
   * allowed to vary. What a QUESTION may plan with is narrower, the models
   * over the asking analyst's own tables, and is worked out when it is asked
   * (R582).
   *
   * STATE, not a memo. governedModelsKnown reads a module-level cache that
   * `ensureGovernedCatalog()` fills asynchronously, so a memo computed once
   * against an EMPTY cache never recomputed. Measured live: a model declaring
   * commission_rate showed "declares no parameters", which is the one thing
   * the empty state must never say wrongly — it reads as a fact about the
   * model.
   */
  const [knownModels, setKnownModels] = useState<GovernedModelFields[]>([]);
  const [semantics, setSemantics] = useState<Map<string, SemanticEntry>>(new Map());
  const [metrics, setMetrics] = useState<SavedMetric[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseConnectionSummary[]>([]);
  const whSchemaCache = useRef<Map<string, WarehouseTable[]>>(new Map());

  /**
   * Upstream evidence for the lineage panel.
   *
   * Loaded ONLY when a reader opens a lineage disclosure: the catalog lineage
   * table is read up to 20k rows, which is not a cost to pay on every visit to
   * a page whose main job is asking questions. The lineage that matters most —
   * which tables the SQL read — needs none of this and renders immediately.
   */
  const [lineageIndex, setLineageIndex] = useState<LineageIndex | null>(null);
  const [catalogEdges, setCatalogEdges] = useState<CatalogLineageEdge[] | null>(null);
  /**
   * A FAILED lookup is not an empty one. Falling back to an empty index would
   * make the panel say "nothing upstream records these tables" — a statement
   * about the catalog — when what happened is that we never managed to read it.
   */
  const [lineageFailed, setLineageFailed] = useState(false);
  const lineageRequested = useRef(false);
  const ensureLineage = useCallback(() => {
    if (lineageRequested.current) return;
    lineageRequested.current = true;
    (async () => {
      const [idx, edges] = await Promise.all([loadLineageIndex(), loadCatalogLineage()]);
      setLineageIndex(idx);
      setCatalogEdges(edges);
    })().catch(() => setLineageFailed(true));
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    (async () => {
      try {
        // The list only: an analyst's rows load when it is asked something (R566).
        const tables = await listDatasets();
        setDatasets(tables);
        const [sem, mets] = await Promise.all([
          loadSemantics(tables.map((d) => d.id)),
          loadSavedMetrics(),
          // Fill the governed cache BEFORE reading it, or the catalog is
          // whatever happened to be cached — usually nothing on a fresh load.
          ensureGovernedCatalog(),
        ]);
        setSemantics(sem);
        setMetrics(mets);
        setKnownModels(governedModelsKnown());
      } catch (e) {
        toast.error(`Could not load local datasets: ${(e as Error).message}`);
      }
    })();
  }, [user?.id]);

  useEffect(() => {
    if (!token) return;
    listWarehousesFn({ data: { access_token: token } }).then((res) => {
      if (res.ok) setWarehouses(res.connections.filter((c) => c.is_active));
    });
    // A failed read leaves the list empty, which only means "no scored
    // steps this session" — the analyst still answers, unscored.
    scorableModelsFn({ data: { accessToken: token } })
      .then((models) => setAllModels(models))
      .catch(() => setAllModels([]));
  }, [token, listWarehousesFn, scorableModelsFn]);

  // ── Analysts (RLS owner-only) ───────────────────────────────────────
  const [analysts, setAnalysts] = useState<AnalystRow[] | null>(null);
  // The list above was read successfully (a failed read leaves it empty).
  const [analystsRead, setAnalystsRead] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharingAnalyst, setSharingAnalyst] = useState<AnalystRow | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    supabase
      .from("ai_analysts")
      // user_id comes back so the list can tell OWNED from SHARED. RLS now
      // returns both, and an analyst someone shared with you must not offer
      // rename/edit/delete/share — controls that would fail at the policy and
      // read as a bug rather than as "this one is not yours".
      .select("id, name, model, source, ml_model_names, created_at, user_id")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) {
          toast.error(error.message);
          setAnalysts([]);
          return;
        }
        setAnalystsRead(true);
        const rows = (data ?? []).map((r) => ({ ...r, source: r.source as AnalystSource }));
        setAnalysts(rows as AnalystRow[]);
        // A link that asks for one analyst lands on that one. Landing on the
        // newest first and then switching would read the wrong analyst's
        // analyses and have its model write starter questions for nobody.
        const asked = rows.find((r) => r.id === askedOpen.current)?.id;
        setSelectedId((cur) => cur ?? asked ?? rows[0]?.id ?? null);
      });
  }, [user?.id]);

  const selected = analysts?.find((a) => a.id === selectedId) ?? null;
  // The selected analyst's predictive models — its own choice applied to
  // everything this user can reach. The server applies the same choice
  // again when a step scores, so the planner cannot out-argue it.
  const scorable = useMemo(
    () => analystModelsAllowed(allModels, selected?.ml_model_names),
    [allModels, selected?.ml_model_names],
  );

  // ── The selected analyst's thread ───────────────────────────────────
  const [thread, setThread] = useState<ThreadRow | null>(null);
  /** This analyst's past analyses, newest first. */
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  /**
   * The analyst whose analyses `threads` holds, once they have been read. A
   * link that asks for one analysis waits for this: an empty list says nothing
   * about an analysis until it is that analyst's own list.
   */
  const [threadsOwner, setThreadsOwner] = useState<string | null>(null);
  /**
   * The analysis a link asked for, held until its analyst's analyses are in
   * (see "Links into this page"). The ref is the same request, for the read
   * below to see when its reply lands.
   */
  const [askedThread, setAskedThread] = useState<{ analyst: string; thread: string } | null>(null);
  const askedThreadRef = useRef(askedThread);
  askedThreadRef.current = askedThread;
  const [threadLoading, setThreadLoading] = useState(false);
  // What this analyst is working on is held outside the page, so it is here
  // again after a look at another one (analystRuns.ts).
  const run = useAnalystRun(user?.id, selectedId);
  const liveTurn = run && run.threadId === (thread?.id ?? null) ? run.turn : null;
  const [working, setBusy] = useState(false);
  const busy = working || !!run;
  // Read again when an analysis this page did not start has ended.
  const [threadsAttempt, setThreadsAttempt] = useState(0);
  const startedHere = useRef(false);
  const hadRun = useRef<string | null>(null);
  useEffect(() => {
    const before = hadRun.current;
    hadRun.current = run ? run.analystId : null;
    if (!run && before && before === selectedId && !startedHere.current)
      setThreadsAttempt((n) => n + 1);
    if (!run) startedHere.current = false;
  }, [run, selectedId]);
  // What is on screen when a save comes back, which may be another analysis.
  const onScreen = useRef<{ analyst: string | null; thread: string | null }>({
    analyst: null,
    thread: null,
  });
  onScreen.current = { analyst: selectedId, thread: thread?.id ?? null };
  const [cutOff, setCutOff] = useState<string | null>(null);
  useEffect(() => {
    setCutOff(user?.id && selectedId && !run ? cutOffQuestion(user.id, selectedId) : null);
  }, [user?.id, selectedId, run]);
  const [question, setQuestion] = useState("");
  const threadRef = useRef<HTMLDivElement | null>(null);

  // EVERY analysis, not just the newest. Loading one meant each earlier
  // analysis was written to the database and then unreachable — the work was
  // kept and hidden, which is worse than not keeping it.
  useEffect(() => {
    setThread(null);
    setThreads([]);
    setThreadsOwner(null);
    if (!selectedId) return;
    setThreadLoading(true);
    // A link can select an analyst while another's analyses are still being
    // read. Whichever reply landed last used to win, which could leave one
    // analyst's analyses open under another's name — and the next question
    // saved into them. A reply for an analyst no longer selected is dropped.
    let live = true;
    // Through the server, which opens the sealed analyses (R447).
    void threadsOf(selectedId, ANALYST_THREAD_HISTORY).then(({ data, error }) => {
      if (!live) return;
      setThreadLoading(false);
      if (error) return toast.error(error.message);
      const rows = (data ?? []).map(
        (r) => ({ ...r, turns: (r.turns ?? []) as unknown as AnalystTurn[] }) as ThreadRow,
      );
      setThreads(rows);
      setThreadsOwner(selectedId);
      // The analysis a link asked for, when it is listed, rather than the
      // newest for a moment and then that one.
      const asked = askedThreadRef.current;
      const wanted =
        asked?.analyst === selectedId ? rows.find((t) => t.id === asked.thread) : undefined;
      // One being worked on is the one to come back to; a new one has no row yet.
      const going = user?.id ? analystRunOf(user.id, selectedId) : null;
      const first = wanted ?? (going ? rows.find((t) => t.id === going.threadId) : rows[0]);
      if (first) setThread(first);
    });
    return () => {
      live = false;
    };
  }, [selectedId, threadsAttempt, user?.id]);

  // Keep the newest content in view while a turn streams in.
  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [liveTurn, thread]);

  // ── The analyst's scope, resolved once and reused ────────────────────
  //
  // Asking a question and re-running one edited step need the SAME data
  // scope and the SAME executor. Resolving it in two places is how the two
  // paths drift into querying different things.
  type Scope = {
    datasets: DatasetMeta[];
    semantics: Map<string, SemanticEntry>;
    metrics: SavedMetric[];
    /** With `lake`, a lakehouse query reads that moment (R581); without, the lake as it is. */
    execute?: (sql: string, lake?: LakePin) => Promise<QueryResult>;
    dialect?: string;
    source: BiWidgetSource;
  };

  /**
   * `schemaOnly` is for work that reads the tables' columns and never their
   * rows, such as suggesting questions: it skips loading the rows.
   */
  const resolveScope = useCallback(
    async ({ schemaOnly = false } = {}): Promise<Scope | null> => {
      if (!selected || !user?.id) return null;
      if (selected.source.kind === "warehouse") {
        if (!token) {
          toast.error("Not signed in");
          return null;
        }
        const connId = selected.source.connection_id;
        const conn = warehouses.find((w) => w.id === connId);
        if (!conn) {
          toast.error("This analyst's warehouse connection is gone — recreate it.");
          return null;
        }
        try {
          let tables = whSchemaCache.current.get(connId);
          if (!tables) {
            tables = await fetchWarehouseSchema(token, connId);
            whSchemaCache.current.set(connId, tables);
          }
          return {
            datasets: warehouseTablesAsDatasets(connId, tables, user.id),
            semantics: new Map(),
            metrics: [],
            execute: (sql: string, lake?: LakePin) => runWarehouseQuery(token, connId, sql, lake),
            dialect: WAREHOUSE_LABELS[conn.provider],
            source: {
              kind: "warehouse",
              connection_id: connId,
              connection_name: conn.name,
              provider: conn.provider,
            },
          };
        } catch (e) {
          toast.error(`Could not load the warehouse schema: ${(e as Error).message}`);
          return null;
        }
      }
      const wanted = selected.source.tables;
      // Datasets are listed asynchronously, so `datasets` is EMPTY for the first
      // moments after the page opens. Reading it then and reporting what we
      // found was how an analyst scoped to a dataset that plainly exists got
      // told, on every load, that its data had been deleted — a false alarm
      // about the one thing that would make the analyst useless. So the list is
      // read here when it has not arrived yet.
      let available: DatasetMeta[];
      try {
        available = datasets.length > 0 ? datasets : await listDatasets();
      } catch (e) {
        toast.error(`Could not load local datasets: ${(e as Error).message}`);
        return null;
      }
      const scoped =
        wanted.length === 0 ? available : available.filter((d) => wanted.includes(d.name));
      if (scoped.length === 0) {
        toast.error(
          wanted.length === 0
            ? "No local datasets yet — upload data on the Data Catalog page first."
            : `The dataset "${wanted[0]}" no longer exists.`,
        );
        return null;
      }
      // The rows of the datasets in scope, and no others (R566). Opening the
      // page used to read every dataset's rows. The plan's prompt counts each
      // table's rows, so it gets the loaded ones, counts and all.
      let inScope: DatasetMeta[] = scoped;
      try {
        if (!schemaOnly) inScope = await loadDatasets(scoped.map((d) => d.name));
      } catch (e) {
        toast.error(`Could not load this analyst's data: ${(e as Error).message}`);
        return null;
      }
      const ids = new Set(inScope.map((d) => d.id));
      return {
        datasets: inScope,
        semantics: new Map([...semantics].filter(([id]) => ids.has(id))),
        metrics,
        source: { kind: "local" },
      };
    },
    [selected, user?.id, token, warehouses, datasets, semantics, metrics],
  );

  // A head start: the rows a question will need start loading when the
  // question box is focused rather than when Ask is pressed (R566). A failure
  // waits for the question, which says what it was.
  const warmScope = useCallback(() => {
    if (!selected || selected.source.kind === "warehouse" || datasets.length === 0) return;
    const wanted = selected.source.tables;
    void loadDatasets(wanted.length === 0 ? datasets.map((d) => d.name) : wanted).catch(
      () => undefined,
    );
  }, [selected, datasets]);

  /** Persist a thread's turns, creating the thread on the first answer. */
  const persistTurns = useCallback(
    async (nextTurns: AnalystTurn[], titleFrom: string) => {
      if (!selected || !user?.id) return;
      // A run can end after another analyst or analysis was opened: it is
      // saved all the same, and what is on screen is left alone.
      const showing = () =>
        onScreen.current.analyst === selected.id &&
        onScreen.current.thread === (thread?.id ?? null);
      const listed = () => onScreen.current.analyst === selected.id;
      // Sealed by the server (R447). A thread that could not be read is not
      // saved over: what follows it starts a new one.
      if (thread && !thread.unreadable && thread.id !== "unsaved") {
        const { error } = await saveThread({
          id: thread.id,
          analyst: selected.id,
          title: thread.title,
          turns: nextTurns,
        });
        if (error) toast.error(`The analysis ran but could not be saved: ${error.message}`);
        const updated = { ...thread, turns: nextTurns };
        if (showing()) setThread(updated);
        setThreads((cur) => cur.map((t) => (t.id === updated.id ? updated : t)));
        return;
      }
      const { data, error } = await saveThread({
        id: null,
        analyst: selected.id,
        title: titleFrom.slice(0, 80),
        turns: nextTurns,
      });
      if (error || !data) {
        toast.error(`The analysis ran but could not be saved: ${error?.message ?? "no row"}`);
        if (showing())
          setThread({ id: "unsaved", analyst_id: selected.id, title: titleFrom, turns: nextTurns });
      } else {
        const created = {
          ...data,
          turns: (data.turns ?? []) as unknown as AnalystTurn[],
        } as ThreadRow;
        if (showing()) setThread(created);
        if (listed()) setThreads((cur) => [created, ...cur]);
      }
    },
    [selected, user?.id, thread],
  );

  // ── Ask ─────────────────────────────────────────────────────────────
  // R216: `busy`, which disables the input, Ask and the starter chips, was set
  // only after `await resolveScope()`. A warehouse analyst's first question
  // fetches the schema there, so a second Enter got in: two analyst runs, two
  // warehouse queries, two saved threads. One guard now covers every path.
  const askQuestion = useSingleFlight(async (raw: string) => {
    const q = raw.trim();
    if (!q || busy || !selected || !user?.id) return;
    // Taken at once. The analyst's data is loaded first, which took seconds on a
    // page just opened: nothing on screen said the question was in, and a reload
    // meanwhile lost it (found on the page, 2026-12-22).
    setQuestion("");
    startedHere.current = true;
    const going = startAnalystRun(user.id, {
      analystId: selected.id,
      threadId: thread?.id ?? null,
      question: q,
    });
    try {
      const scope = await resolveScope();
      if (!scope) {
        // It has said why. The question goes back where it can be asked again.
        setQuestion((typed) => typed || q);
        return;
      }
      // One moment of the lake for the whole answer (R581): its steps, the
      // self-check's re-runs and its governed steps read the same snapshot, so
      // a total and the breakdown beside it cannot disagree over rows that
      // landed while the analyst worked. Steps run side by side, hence the
      // shared pin rather than one handed along.
      const moment = sharedLakePin();
      const execute = scope.execute;
      const lakeSql = scope.source.kind === "warehouse" && scope.source.provider === "lakehouse";
      // What the plan may compile against: the governed models over THIS
      // analyst's tables, on its own source (R582). Every model the user can
      // read used to be offered to every analyst, so a step could answer
      // from a table outside the analyst's scope, or from a local table for
      // a warehouse question. Read after the cache is filled: a cold first
      // question reading it empty could govern no step, and nothing would
      // say why.
      await ensureGovernedCatalog();
      const catalog = governedCatalogFor(scope.datasets);
      const turn = await runAnalystTurn({
        question: q,
        datasets: scope.datasets,
        semantics: scope.semantics,
        metrics: scope.metrics,
        priorTurns: thread?.turns ?? [],
        model: selected.model,
        // Another database's SQL runs as it comes: it has no moment to share.
        execute: execute
          ? lakeSql
            ? (sql) => moment.run((lake) => execute(sql, lake))
            : (sql) => execute(sql)
          : undefined,
        dialect: scope.dialect,
        catalog,
        // Trained models the plan may score with, and the scoring itself —
        // server-side, under this session, like governed compilation.
        models: scorable,
        // The ones this analyst could enable but has not, so a question
        // naming one is answered with the setting, not "no such model".
        modelsOutsideScope: allModels
          .filter((m) => !scorable.some((s) => s.name === m.name))
          .map((m) => m.name),
        scoreRows: token
          ? async (req) =>
              scoreRowsFn({
                data: {
                  accessToken: token,
                  analystId: selected.id,
                  model: req.model,
                  rows: req.rows.map(cellRow),
                },
              })
          : undefined,
        // A forecast step: the model's own periods, no SQL — same seam.
        forecast: token
          ? async (req) =>
              forecastFn({
                data: { accessToken: token, analystId: selected.id, model: req.model },
              })
          : undefined,
        runSemantic: token
          ? async (query) => {
              // A model over the lakehouse reads the answer's moment; any
              // other model ignores the pin.
              const res = await moment.runIfLake(async (lake) => {
                const r = (await runSemanticFn({
                  data: { accessToken: token, query, lakePin: lake.pin ?? "new" },
                })) as Awaited<ReturnType<typeof runSemanticFn>> & { lake_pin?: string };
                if (typeof r.lake_pin === "string") lake.pin = r.lake_pin;
                return r;
              });
              return {
                sql: res.sql,
                columns: res.columns,
                rows: res.rows as Record<string, unknown>[],
                rollup: res.rollup,
                access_note: res.access_note,
                truncated: res.truncated,
              };
            }
          : undefined,
        onUpdate: going.update,
      });
      // Persist the finished turn (including failures — the trace is the
      // record), then fold it into the rendered thread.
      await persistTurns([...(thread?.turns ?? []), trimTurnForStorage(turn)], q);
    } finally {
      going.end();
    }
  });

  const ask = useCallback(() => askQuestion(question), [askQuestion, question]);

  // ── Editing a step, and rewriting what was written about it ──────────
  const rerunStepAt = useCallback(
    async (turnIndex: number, stepIndex: number, sql: string) => {
      const turns = thread?.turns ?? [];
      const turn = turns[turnIndex];
      if (!turn || !selected) return;
      const scope = await resolveScope();
      if (!scope) return;
      try {
        const patched = await rerunStep({
          step: turn.steps[stepIndex],
          sql,
          execute: scope.execute,
        });
        const steps = turn.steps.map((s, i) => (i === stepIndex ? patched : s));
        const next = turns.map((t, i) =>
          i === turnIndex ? trimTurnForStorage(withStaleAnswer(t, steps)) : t,
        );
        await persistTurns(next, turn.question);
        toast.success("Step re-run — the findings now need a rewrite.");
      } catch (e) {
        toast.error((e as Error).message);
      }
    },
    [thread, selected, resolveScope, persistTurns],
  );

  /**
   * Re-run a governed step under changed assumptions.
   *
   * The scenario is stored ON the step beside the measured result and the
   * findings are left alone — deliberately. A what-if that rewrote the answer
   * would turn "what the data says" into "what the data would say if", with
   * nothing in the text to tell them apart.
   */
  const runScenarioAt = useCallback(
    async (
      turnIndex: number,
      stepIndex: number,
      paramOverrides: Record<string, string>,
      filterOverrides: Record<string, string>,
    ) => {
      const turns = thread?.turns ?? [];
      const turn = turns[turnIndex];
      const step = turn?.steps?.[stepIndex];
      if (!turn || !step?.semantic || !step.governed || !token) return;
      const scope = await resolveScope();
      if (!scope) return;
      const model = knownModels.find((m) => m.name === step.governed?.model);
      const plan = buildScenario({
        baseline: step.semantic,
        parameters: model?.parameters ?? [],
        paramOverrides,
        filterOverrides,
      });
      if (!plan) {
        toast.error("Nothing changed — a scenario has to vary an assumption or a filter value.");
        return;
      }
      try {
        const res = await runSemanticFn({ data: { accessToken: token, query: plan.query } });
        const patched: AnalystStep = {
          ...step,
          scenario: {
            changes: plan.changes,
            label: describeScenario(plan.changes),
            sql: res.sql,
            columns: res.columns,
            rows: (res.rows as Record<string, unknown>[]).slice(0, ANALYST_ROW_CAP),
            delta: scenarioDelta(
              step.semantic.metrics,
              step.rows ?? [],
              res.rows as Record<string, unknown>[],
            ),
          },
        };
        const steps = turn.steps.map((s, i) => (i === stepIndex ? patched : s));
        // NOT withStaleAnswer: the measured result is untouched, so the
        // findings still describe exactly what they described before.
        const next = turns.map((t, i) =>
          i === turnIndex ? trimTurnForStorage({ ...t, steps }) : t,
        );
        await persistTurns(next, turn.question);
      } catch (e) {
        toast.error(`The scenario could not be compiled: ${(e as Error).message}`);
      }
    },
    // FOUND IN R272: the model list was missing (and four values it never reads
    // were listed), so a thread opened before the list arrived kept the empty one:
    // its model had no parameters, and varying an assumption was "Nothing
    // changed".
    [thread, resolveScope, persistTurns, runSemanticFn, knownModels, token],
  );

  /** Record a human verdict on a finished analysis. */
  const verifyTurn = useCallback(
    async (turnIndex: number, state: VerificationState) => {
      const turns = thread?.turns ?? [];
      const turn = turns[turnIndex];
      if (!turn) return;
      // A flag needs a reason — markTurn refuses one without, so ask first
      // rather than letting the refusal look like a broken button.
      const note =
        state === "wrong"
          ? (
              await promptAsk({
                title: "What is wrong with this answer?",
                body: "This is recorded with the check, so say what a reader would need to know.",
                actionLabel: "Save",
                input: { placeholder: "What went wrong", required: true },
              })
            )?.trim()
          : (
              await promptAsk({
                title: "Anything to note about this check?",
                body: "Optional.",
                actionLabel: "Save",
                input: { placeholder: "Note (optional)" },
              })
            )?.trim();
      if (state === "wrong" && !note) {
        toast.error("A flag needs a reason — otherwise the next reader learns nothing from it.");
        return;
      }
      const marked = markTurn({
        turn,
        state,
        note,
        by: user?.email ?? undefined,
        at: new Date().toISOString(),
      });
      if (!marked) {
        toast.error("This analysis has no steps to vouch for.");
        return;
      }
      const next = turns.map((t, i) => (i === turnIndex ? marked : t));
      await persistTurns(next, turn.question);
      toast.success(state === "verified" ? "Marked verified." : "Flagged.");
    },
    [thread, persistTurns, user?.email],
  );

  /**
   * A prior verdict on the question being typed, offered rather than applied.
   *
   * Answering from it automatically would turn one person's one-time check
   * into a standing claim about data they have not seen since.
   */
  const priorVerdict = useMemo(
    () => (question.trim() ? findPriorVerdict(question, threads) : null),
    [question, threads],
  );

  const rewriteTurn = useCallback(
    async (turnIndex: number) => {
      const turns = thread?.turns ?? [];
      const turn = turns[turnIndex];
      if (!turn || !selected || busy) return;
      setBusy(true);
      try {
        const rewritten = await resynthesizeTurn({
          turn,
          priorTurns: turns.slice(0, turnIndex),
          model: selected.model,
          onUpdate: () => undefined,
        });
        const next = turns.map((t, i) => (i === turnIndex ? trimTurnForStorage(rewritten) : t));
        await persistTurns(next, turn.question);
        if (rewritten.error) toast.error(rewritten.error);
        else toast.success("Findings rewritten from the current results.");
      } catch (e) {
        reportFailure("rewrite the findings", e);
      } finally {
        setBusy(false);
      }
    },
    [thread, selected, busy, persistTurns],
  );

  // ── Pin a step's result to a dashboard ───────────────────────────────
  const [pinStep, setPinStep] = useState<{ turn: number; step: number } | null>(null);
  const [dashboards, setDashboards] = useState<BiDashboardRow[] | null>(null);
  const [pinning, setPinning] = useState(false);

  const openPin = useCallback((turnIndex: number, stepIndex: number) => {
    setPinStep({ turn: turnIndex, step: stepIndex });
    setDashboards(null);
    listDashboards()
      .then(setDashboards)
      .catch((e) => {
        toast.error((e as Error).message);
        setDashboards([]);
      });
  }, []);

  const pinToDashboard = useCallback(
    async (dashboardId: string) => {
      if (!pinStep || !selected) return;
      const turn = (thread?.turns ?? [])[pinStep.turn];
      const step = turn?.steps[pinStep.step];
      if (!turn || !step) return;
      const scope = await resolveScope();
      if (!scope) return;
      const widget = widgetFromAnalystStep(step, scope.source, turn.question);
      if (!widget) return toast.error("This step has no result to pin.");
      setPinning(true);
      try {
        await appendWidgetToDashboard(dashboardId, widget);
        toast.success("Added to the dashboard — it re-runs this SQL on refresh.");
        setPinStep(null);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setPinning(false);
      }
    },
    [pinStep, selected, thread, resolveScope],
  );

  // ── Starter questions for an analyst with nothing asked yet ──────────
  const [starters, setStarters] = useState<string[] | "loading" | null>(null);
  const startersFor = useRef<string | null>(null);

  useEffect(() => {
    if (!selected || thread || liveTurn || busy) return;
    // "Nothing asked yet" is known only once this analyst's analyses are read.
    // Before that `thread` is empty for every analyst, and the suggestions were
    // asked of the model on each open of one with past analyses, then never
    // shown (R566, measured on 8080).
    if (threadsOwner !== selected.id) return;
    if (startersFor.current === selected.id) return;
    startersFor.current = selected.id;
    setStarters("loading");
    (async () => {
      // The suggestions are written from the columns, so the rows wait for a
      // question. Loading them here read every row of an analyst with nothing
      // asked yet as its page opened (R566, measured on 8080).
      const scope = await resolveScope({ schemaOnly: true });
      if (!scope) return setStarters(null);
      try {
        setStarters(
          await generateSuggestedQuestions({
            datasets: scope.datasets,
            semantics: scope.semantics,
            metrics: scope.metrics,
            model: selected.model,
          }),
        );
      } catch {
        // Starters are a convenience; their absence is not an error worth
        // shouting about — the composer works either way.
        setStarters(null);
      }
    })();
  }, [selected, thread, threadsOwner, liveTurn, busy, resolveScope]);

  // ── Analyst CRUD ────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false);
  /**
   * The analyst rail on a phone-width screen: a full-width list behind a
   * button, closed again by picking an analyst. Measured live at a narrow
   * window: the rail kept its 256px, the header's six actions never
   * wrapped, the page container overflowed sideways under overflow-hidden,
   * and focusing the question box scrolled the rail out of view.
   */
  const [railOpen, setRailOpen] = useState(false);
  /** Non-null while the dialog is EDITING that analyst rather than creating. */
  const [editingAnalyst, setEditingAnalyst] = useState<AnalystRow | null>(null);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draftData, setDraftData] = useState("");
  /** Predictive models: null = any it can reach; a list = exactly those. */
  const [draftMlModels, setDraftMlModels] = useState<string[] | null>(null);

  /** The picker token ("wh:<id>" / "local:<name>" / "local:all") for a source. */
  function dataTokenFor(source: AnalystSource): string {
    if (source.kind === "warehouse") return `wh:${source.connection_id}`;
    return source.tables.length === 0 ? "local:all" : `local:${source.tables[0]}`;
  }

  function openEdit(a: AnalystRow) {
    setEditingAnalyst(a);
    setDraftModel(a.model);
    setDraftData(dataTokenFor(a.source));
    setDraftMlModels(a.ml_model_names ?? null);
    setCreateOpen(true);
  }

  function openShare(a: AnalystRow) {
    setSharingAnalyst(a);
    setShareOpen(true);
  }

  function openCreate() {
    setEditingAnalyst(null);
    setDraftModel(null);
    setDraftData("");
    setDraftMlModels(null);
    setCreateOpen(true);
  }

  async function saveAnalyst() {
    if (!user?.id || !draftModel || !draftData) return;
    const source: AnalystSource = draftData.startsWith("wh:")
      ? { kind: "warehouse", connection_id: draftData.slice(3) }
      : { kind: "local", tables: draftData === "local:all" ? [] : [draftData.slice(6)] };

    if (editingAnalyst) {
      const name = analystNameOnEdit({
        currentName: editingAnalyst.name,
        autoNameForOldSource: analystNameFor(editingAnalyst.source, warehouses),
        autoNameForNewSource: analystNameFor(source, warehouses),
      });
      const patch = {
        model: draftModel,
        source: source as never,
        name,
        ml_model_names: draftMlModels,
      };
      const { error } = await supabase
        .from("ai_analysts")
        .update(patch)
        .eq("id", editingAnalyst.id);
      if (error) return toast.error(error.message);
      setAnalysts((cur) =>
        (cur ?? []).map((x) => (x.id === editingAnalyst.id ? { ...x, ...patch, source } : x)),
      );
      setCreateOpen(false);
      setEditingAnalyst(null);
      toast.success(`${name} updated — it applies to your next question.`);
      return;
    }

    const name = analystNameFor(source, warehouses);
    const { data, error } = await supabase
      .from("ai_analysts")
      .insert({
        user_id: user.id,
        name,
        model: draftModel,
        source: source as never,
        ml_model_names: draftMlModels,
      })
      .select("id, name, model, source, ml_model_names, created_at, user_id")
      .single();
    if (error) return toast.error(error.message);
    const row = { ...data, source: data.source as AnalystSource } as AnalystRow;
    setAnalysts((cur) => [row, ...(cur ?? [])]);
    setSelectedId(row.id);
    setCreateOpen(false);
    setDraftModel(null);
    setDraftData("");
    toast.success(`${name} is ready — ask it something.`);
  }

  async function renameAnalyst(id: string, name: string) {
    const clean = name.trim();
    if (!clean) return;
    setAnalysts((cur) => (cur ?? []).map((a) => (a.id === id ? { ...a, name: clean } : a)));
    const { error } = await supabase.from("ai_analysts").update({ name: clean }).eq("id", id);
    if (error) toast.error(error.message);
  }

  async function deleteAnalyst(id: string) {
    const a = analysts?.find((x) => x.id === id);
    if (
      !(await confirmAsk({
        title: a ? `Move “${a.name}” to the trash?` : "Move this analyst to the trash?",
        body: `Its analyses go with it. ${RESTORE_HINT}`,
        actionLabel: "Move to trash",
      }))
    )
      return;
    const r = await moveToTrash({
      kind: "ai_analyst",
      id,
      name: a?.name ?? "",
      // Back in the list after an Undo (the list is read once, on sign-in).
      onRestored: () =>
        a && setAnalysts((cur) => (cur?.some((x) => x.id === id) ? cur : [a, ...(cur ?? [])])),
    });
    if (!r.ok) return;
    setAnalysts((cur) => (cur ?? []).filter((x) => x.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  // ── Links into this page ────────────────────────────────────────────
  // A link here can ask for a new analyst, for one analyst to be selected, or
  // (with `thread`) for one of that analyst's saved analyses to be opened.
  usePageIntent(search, {
    // Read, not merely answered: a failed read sets the list to empty, and an
    // analyst missing from a list that could not be read is not one that is gone.
    ready: analysts !== null && analystsRead,
    noun: "analyst",
    onNew: openCreate,
    onOpen: (id) => {
      if (!analysts?.some((a) => a.id === id)) return false;
      setSelectedId(id);
      setRailOpen(false);
      setAskedThread(search.thread ? { analyst: id, thread: search.thread } : null);
      void recordOpened("ai_analyst", id);
    },
  });

  // `thread` only means something beside `open`, and the hook above takes
  // `open` out of the address once it has acted. A `thread` left without it,
  // or one that arrived on its own, is taken out too.
  const strayThread = search.thread !== undefined && search.open === undefined;
  useEffect(() => {
    if (!strayThread) return;
    void navigate({ search: (prev) => ({ ...prev, thread: undefined }), replace: true });
  }, [strayThread, navigate]);

  // Opens the analysis a link asked for, the way picking it from the analyst's
  // past analyses does, once those have been read.
  useEffect(() => {
    if (!askedThread) return;
    // Another analyst was picked in the meantime: the request is over.
    if (askedThread.analyst !== selectedId) {
      setAskedThread(null);
      return;
    }
    if (threadsOwner !== askedThread.analyst) return;
    const listed = threads.find((t) => t.id === askedThread.thread);
    if (listed) {
      setAskedThread(null);
      setThread(listed);
      void recordOpened("analysis", listed.id);
      return;
    }
    // Only the newest analyses are listed and search reaches further back, so
    // one that is not listed is read by itself before it is called missing.
    let live = true;
    void threadById(askedThread.thread).then(({ data }) => {
      if (!live) return;
      setAskedThread(null);
      if (!data || data.analyst_id !== askedThread.analyst) {
        toast.error("That analysis is not here any more.");
        return;
      }
      setThread({ ...data, turns: (data.turns ?? []) as unknown as AnalystTurn[] } as ThreadRow);
      void recordOpened("analysis", data.id);
    });
    return () => {
      live = false;
    };
  }, [askedThread, selectedId, threadsOwner, threads]);

  function newAnalysis() {
    // The next question starts a fresh thread; older threads stay stored.
    setThread(null);
  }

  /**
   * Re-read the open thread from the database.
   *
   * A scheduled run (or "Run now") rewrites the stored turns SERVER-side, so
   * the page is holding numbers that are no longer what is saved. Showing the
   * old ones after telling the user it refreshed is the small lie that makes
   * people distrust the feature.
   */
  async function reloadThread() {
    if (!thread || thread.id === "unsaved") return;
    const { data, error } = await threadById(thread.id);
    if (error || !data) return;
    setThread({ ...data, turns: (data.turns ?? []) as unknown as AnalystTurn[] } as ThreadRow);
  }

  const turnsToRender = useMemo(() => {
    const list = [...(thread?.turns ?? [])];
    if (liveTurn) list.push(liveTurn);
    return list;
  }, [thread, liveTurn]);

  /**
   * The step results as a workbook — for continuing the work, where the PDF
   * is for reading it. Every qualifier travels in the cells, because a
   * spreadsheet leaves this app and the badges do not go with it.
   */
  async function saveWorkbook() {
    if (!selected) return;
    try {
      const sheets = analystWorkbook({
        analystName: selected.name,
        model: modelsUsedIn(turnsToRender, selected.model),
        sourceText: sourceLabel(selected.source, warehouses).text,
        turns: turnsToRender,
      });
      await downloadXlsxWorkbook(sheets, workbookFilename(thread?.title ?? selected.name));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function savePdf() {
    if (!selected) return;
    try {
      // The report is laid out from the TURN DATA (vector text — crisp and
      // selectable); only each turn's chart is rasterised from the DOM.
      await exportAnalysisPdf({
        title: thread?.title ?? selected.name,
        analystName: selected.name,
        // The models that actually ANSWERED, not whatever the analyst is set
        // to now — those differ the moment someone edits the analyst, and a
        // report naming the wrong model is a citation nobody can check.
        model: modelsUsedIn(turnsToRender, selected.model),
        sourceText: sourceLabel(selected.source, warehouses).text,
        turns: turnsToRender,
        // Every step's chart, not just the lead one — the report shows what
        // the thread shows.
        chartElFor: (turnIndex, stepIndex) =>
          threadRef.current?.querySelector<HTMLElement>(
            `[data-analysis-chart="${turnIndex}-${stepIndex}"]`,
          ) ?? null,
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const draftIsReasoning = useMemo(() => {
    if (!draftModel) return null;
    const id = draftModel.split("::").pop() ?? draftModel;
    return isReasoningModelId(id);
  }, [draftModel]);

  // ── Render ──────────────────────────────────────────────────────────
  return (
    // A pinned height, like every other canvas route — the transcript scrolls
    // inside it and the composer stays on screen. `h-full` here was height:100%
    // against an ancestor with only a min-height, so it collapsed to auto and
    // the whole document grew instead.
    <div className="h-canvas flex w-full min-h-0 overflow-hidden">
      {/* Analyst rail: full width behind a toggle on a phone, a fixed rail
          from md up (narrower below lg so the thread keeps its room). */}
      <div
        className={`${railOpen ? "flex w-full" : "hidden"} shrink-0 flex-col border-r border-border md:flex md:w-56 lg:w-64`}
      >
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <BrainCircuit className="h-4 w-4 text-primary" /> AI Analyst
          </span>
          <Button size="sm" className="h-7 gap-1 px-2 text-xs" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> New
          </Button>
        </div>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {analysts === null ? (
            <p className="p-3 text-xs text-muted-foreground">Loading…</p>
          ) : analysts.length === 0 ? (
            <p className="p-3 text-xs leading-relaxed text-muted-foreground">
              No analysts yet. An analyst is a reasoning model pinned to your data — create one and
              ask it questions in plain language.
            </p>
          ) : (
            analysts.map((a) => {
              const src = sourceLabel(a.source, warehouses);
              const on = a.id === selectedId;
              // A conversation list, not a stack of cards (2026-12-17): the
              // name and its data on two quiet lines; the model and the
              // predictive models it may use are in the tooltip and, for the
              // open analyst, in the header.
              return (
                <div
                  key={a.id}
                  className={cn(
                    "group/star flex items-center gap-0.5 rounded-md pr-1",
                    on ? "bg-muted" : "hover:bg-muted/60",
                  )}
                >
                  <button
                    type="button"
                    aria-current={on ? "true" : undefined}
                    aria-label={`Analyst ${a.name}`}
                    title={`${a.model.split("::").pop() ?? a.model} · ${describeModelChoice(a.ml_model_names, allModels.length)}`}
                    className="min-w-0 flex-1 px-2 py-1.5 text-left"
                    onClick={() => {
                      setSelectedId(a.id);
                      setRailOpen(false);
                      void recordOpened("ai_analyst", a.id);
                    }}
                  >
                    <span
                      className={cn(
                        "block truncate text-[13px]",
                        on ? "font-medium text-foreground" : "text-foreground/90",
                      )}
                    >
                      {a.name}
                    </span>
                    <span className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                      <Database className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="truncate">{src.text}</span>
                    </span>
                  </button>
                  <StarButton
                    kind="ai_analyst"
                    id={a.id}
                    name={a.name}
                    quiet="collapse"
                    className="h-6 w-6"
                  />
                  {/* Owner-only controls. A recipient pressing these would hit
                      the RLS policy and see a failure that reads like a bug
                      instead of "this analyst is not yours". */}
                  {a.user_id === user?.id ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-muted-foreground"
                          aria-label={`More actions for ${a.name}`}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuItem onSelect={() => openShare(a)}>
                          <Users className="mr-2 h-3.5 w-3.5" /> Share
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          title="Change this analyst's model or data"
                          onSelect={() => openEdit(a)}
                        >
                          <Pencil className="mr-2 h-3.5 w-3.5" /> Change model or data
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => void deleteAnalyst(a.id)}
                        >
                          <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete analyst
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="shrink-0 text-[10px] text-muted-foreground">Shared</span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Analysis pane */}
      <div className={`${railOpen ? "hidden md:flex" : "flex"} min-w-0 flex-1 flex-col`}>
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <BrainCircuit className="h-10 w-10 text-muted-foreground/50" />
            <div>
              <p className="text-sm font-medium">Your analytical partner, on your data</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                An analyst reasons through every question step by step — plans the analysis, writes
                and runs the SQL, checks its own work, and writes up the findings with every number
                traceable to a query. Create one to start.
              </p>
            </div>
            <Button size="sm" className="gap-1.5" onClick={openCreate}>
              <Plus className="h-4 w-4" /> New analyst
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2 md:px-4">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 md:hidden"
                onClick={() => setRailOpen(true)}
                title="Show analysts"
                aria-label="Show analysts"
              >
                <PanelLeft className="h-4 w-4" />
              </Button>
              {selected.user_id === user?.id ? (
                <Input
                  aria-label="Analyst name"
                  key={selected.id}
                  defaultValue={selected.name}
                  onBlur={(e) => void renameAnalyst(selected.id, e.target.value)}
                  className="h-7 w-40 min-w-0 border-transparent bg-transparent px-1 text-sm font-semibold focus-visible:border-input lg:w-56"
                />
              ) : (
                <span className="min-w-0 truncate px-1 text-sm font-semibold">{selected.name}</span>
              )}
              <Badge
                variant="secondary"
                className="hidden max-w-48 truncate font-mono text-[10px] sm:inline-flex"
              >
                {selected.model.split("::").pop()}
              </Badge>
              <span className="hidden min-w-0 truncate text-[11px] text-muted-foreground xl:inline">
                {sourceLabel(selected.source, warehouses).text}
              </span>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {/* The select and the star of the analysis it shows share the
                    room the select had alone. Beside it, the star pushed the
                    row's last button onto a second line. */}
                <div className="flex max-w-36 items-center gap-0.5 empty:hidden lg:max-w-52 [&>button:first-child]:min-w-0">
                  {threads.length > 1 && (
                    <Select
                      value={thread?.id ?? ""}
                      onValueChange={(id) => {
                        const pick = threads.find((t) => t.id === id);
                        if (pick) {
                          setThread(pick);
                          void recordOpened("analysis", pick.id);
                        }
                      }}
                    >
                      <SelectTrigger
                        aria-label="Past analyses"
                        className="h-7 max-w-36 gap-1 text-xs lg:max-w-52"
                        title="Past analyses"
                      >
                        <History className="h-3.5 w-3.5 shrink-0" />
                        <SelectValue placeholder="Past analyses" />
                      </SelectTrigger>
                      <SelectContent>
                        {threads.map((t) => (
                          <SelectItem key={t.id} value={t.id} className="text-xs">
                            {t.title || "Untitled analysis"}
                            {t.updated_at
                              ? ` · ${new Date(t.updated_at).toLocaleDateString()}`
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {thread && thread.id !== "unsaved" && (
                    <StarButton
                      kind="analysis"
                      id={thread.id}
                      name={thread.title || "Untitled analysis"}
                      className="h-6 w-6"
                    />
                  )}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={newAnalysis}
                  disabled={busy || (!thread && !liveTurn)}
                  title="Start a fresh analysis thread"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">New analysis</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setScheduleOpen(true)}
                  disabled={busy || !thread}
                  title="Re-run this analysis's queries on a cadence"
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Schedule</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => void saveWorkbook()}
                  disabled={busy || turnsToRender.length === 0}
                  title="Export the step results as an Excel workbook"
                >
                  <Sheet className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Export data</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => void savePdf()}
                  disabled={busy || turnsToRender.length === 0}
                  title="Save this analysis as a PDF"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Save as PDF</span>
                </Button>
              </div>
            </div>

            <div ref={threadRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {thread?.unreadable ? (
                // Stored under a key that is gone: the page says so, and what
                // is asked next starts a new analysis (R447).
                <p className="text-sm italic text-muted-foreground" data-thread-unreadable>
                  This analysis cannot be read: {thread.unreadable}
                </p>
              ) : null}
              {threadLoading ? (
                <p className="text-xs text-muted-foreground">Loading the last analysis…</p>
              ) : turnsToRender.length === 0 ? (
                <div className="mx-auto max-w-lg pt-10 text-center">
                  <p className="text-sm font-medium">Ask {selected.name} anything about its data</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    It will show its full working: the approach, each query it runs, the self-check
                    on every result, and the write-up.
                  </p>
                  {/* Starter questions written from THIS analyst's schema —
                      a blank composer is the hardest part of a blank page. */}
                  {starters === "loading" ? (
                    <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" /> Reading the schema for ideas…
                    </p>
                  ) : Array.isArray(starters) && starters.length > 0 ? (
                    <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                      {starters.map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={busy}
                          onClick={() => void askQuestion(q)}
                          className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                turnsToRender.map((t, ti) => (
                  <TurnView
                    key={ti}
                    turn={t}
                    index={ti}
                    busy={busy}
                    onRerunStep={rerunStepAt}
                    onRewrite={rewriteTurn}
                    onPin={openPin}
                    onAsk={(q) => void askQuestion(q)}
                    onScenario={runScenarioAt}
                    onVerify={verifyTurn}
                    catalog={knownModels}
                    upstream={{
                      index: lineageIndex,
                      edges: catalogEdges,
                      failed: lineageFailed,
                      ensure: ensureLineage,
                    }}
                  />
                ))
              )}
            </div>

            <div className="border-t border-border p-3">
              {/* Beside the box, not above the analysis: a long one opens at its
                  end, with its top out of sight. */}
              {cutOff && (
                <div
                  className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs"
                  data-testid="analyst-cut-off"
                >
                  <span className="min-w-0 flex-1">
                    This question stopped when the page was reloaded or closed: “{cutOff}”
                  </span>
                  <Button
                    size="sm"
                    className="h-7 text-xs"
                    disabled={busy}
                    onClick={() => void askQuestion(cutOff)}
                  >
                    Ask again
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => {
                      if (user?.id && selectedId) forgetQuestion(user.id, selectedId);
                      setCutOff(null);
                    }}
                  >
                    Dismiss
                  </Button>
                </div>
              )}
              {/* Someone has already judged this exact question. Offered, not
                  applied: the data has moved since, and nothing here knows by
                  how much. */}
              {priorVerdict && (
                <p
                  className={`mb-2 rounded-md border p-2 text-[11px] leading-relaxed ${
                    priorVerdict.verification.state === "verified"
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : "border-destructive/40 bg-destructive/5"
                  }`}
                >
                  <strong>
                    {priorVerdict.verification.state === "verified"
                      ? "You verified this question before."
                      : "This question was flagged as answered wrongly before."}
                  </strong>{" "}
                  {describeVerification({
                    kind: "active",
                    verification: priorVerdict.verification,
                  })}{" "}
                  It is in “{priorVerdict.threadTitle}”. Asking again re-runs the queries against
                  today&apos;s data — the earlier check does not carry over.
                </p>
              )}
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask();
                }}
              >
                <Input
                  aria-label="Ask the analyst"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onFocus={warmScope}
                  placeholder={
                    busy ? STATUS_LABEL[liveTurn?.status ?? "planning"] : "Ask the analyst…"
                  }
                  disabled={busy}
                  className="h-9 text-sm"
                />
                <Button type="submit" disabled={busy || !question.trim()} className="h-9 gap-1.5">
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Ask
                </Button>
              </form>
            </div>
          </>
        )}
      </div>

      {/* Pin a step onto a dashboard — the widget re-runs that step's SQL. */}
      <Dialog open={pinStep !== null} onOpenChange={(o) => !o && setPinStep(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add this step to a dashboard</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-muted-foreground">
            The widget keeps this step's SQL and chart, so a scheduled refresh re-runs it against{" "}
            {selected ? sourceLabel(selected.source, warehouses).text : "the same source"}.
          </p>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {dashboards === null ? (
              <p className="p-3 text-xs text-muted-foreground">Loading dashboards…</p>
            ) : dashboards.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">
                No dashboards yet — create one in the BI Workspace first.
              </p>
            ) : (
              dashboards.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  disabled={pinning}
                  onClick={() => void pinToDashboard(d.id)}
                  className="flex w-full items-center gap-2 rounded-md border border-border px-3 py-2 text-left text-xs transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                >
                  <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{d.name}</span>
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* New analyst — exactly two choices: the model and the data. */}
      <ShareAnalystDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        analyst={sharingAnalyst}
        accessToken={token ?? null}
      />

      <ScheduleAnalysisDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        // An unsaved thread has no row to hang a schedule on.
        threadId={thread && thread.id !== "unsaved" ? thread.id : null}
        userId={user?.id}
        turn={thread?.turns?.[(thread.turns?.length ?? 0) - 1]}
        accessToken={token ?? null}
        onRefreshed={() => void reloadThread()}
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingAnalyst ? "Edit analyst" : "New analyst"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reasoning model</Label>
              <BiModelSelect value={draftModel} onChange={setDraftModel} />
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Analysts think in steps — pick a <strong>reasoning model</strong> from your
                connected providers (o3, GPT-5, Claude Opus, DeepSeek-R1, Gemini 2.5 Pro…).
              </p>
              {draftIsReasoning === false && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-relaxed">
                  This doesn't look like a reasoning model. It will still work, but multi-step
                  analysis is usually sharper with one.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Data</Label>
              <Select value={draftData || undefined} onValueChange={setDraftData}>
                <SelectTrigger aria-label="Data" className="h-9 text-sm">
                  <SelectValue placeholder="Choose the data it analyses" />
                </SelectTrigger>
                <SelectContent>
                  {datasets.length > 0 && (
                    <SelectItem value="local:all" className="text-xs">
                      All local datasets &amp; uploads ({datasets.length})
                    </SelectItem>
                  )}
                  {datasets.map((d) => (
                    <SelectItem key={d.id} value={`local:${d.name}`} className="text-xs">
                      {d.name}
                    </SelectItem>
                  ))}
                  {warehouses.map((w) => (
                    <SelectItem key={w.id} value={`wh:${w.id}`} className="text-xs">
                      {w.name} — {WAREHOUSE_LABELS[w.provider]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {datasets.length === 0 && warehouses.length === 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Nothing to analyse yet — upload a file on the Data Catalog page or connect a
                  warehouse in Integrations.
                </p>
              )}
            </div>
            {/* The third choice: which trained models it may score or forecast
                with. Any it can reach (the default), or exactly the ones ticked —
                the same allow-list rule as an agent's ML tool, and enforced
                server-side when a step scores, not only advertised here. */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Predictive models</Label>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Trained models from <strong>ML Models</strong> the analyst may score or forecast
                with. It chooses among these by the question; a model outside this list is refused
                even if a plan names it.
              </p>
              {allModels.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  No trained models with a production version yet — train and promote one under ML
                  Models.
                </p>
              ) : (
                <div className="space-y-1.5 rounded-md border border-border/50 bg-background/40 p-2">
                  <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="radio"
                      name="analyst-ml-choice"
                      checked={draftMlModels === null}
                      onChange={() => setDraftMlModels(null)}
                    />
                    Any model it can use ({allModels.length})
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="radio"
                      name="analyst-ml-choice"
                      checked={draftMlModels !== null}
                      onChange={() => setDraftMlModels((cur) => cur ?? [])}
                    />
                    Only these
                  </label>
                  {draftMlModels !== null && (
                    <div className="max-h-40 space-y-1 overflow-y-auto pl-5">
                      {allModels.map((m) => {
                        const on = draftMlModels.includes(m.name);
                        const alert = !!m.health && /alert|Decay|Drift/.test(m.health);
                        return (
                          <label
                            key={m.name}
                            className="flex cursor-pointer items-start gap-2 text-[11px]"
                            title={m.health ?? undefined}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={on}
                              onChange={(e) =>
                                setDraftMlModels((cur) =>
                                  e.target.checked
                                    ? Array.from(new Set([...(cur ?? []), m.name]))
                                    : (cur ?? []).filter((n) => n !== m.name),
                                )
                              }
                            />
                            <span className="flex-1 truncate font-mono">{m.name}</span>
                            <Badge variant="outline" className="text-[9px]">
                              {m.task}
                              {m.target ? ` → ${m.target}` : ""}
                            </Badge>
                            {alert && <span className="text-[9px] text-amber-500">⚠</span>}
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    {describeModelChoice(draftMlModels, allModels.length)}
                    {draftMlModels !== null && draftMlModels.length === 0
                      ? " — tick at least one, or choose any."
                      : "."}
                  </p>
                </div>
              )}
            </div>
          </div>
          {editingAnalyst && (thread?.turns?.length ?? 0) > 0 && (
            <p className="rounded-md border border-border/60 bg-muted/40 p-2 text-[11px] leading-relaxed text-muted-foreground">
              Applies to your next question. Analyses already on this thread keep the model and data
              that produced them — they are not re-run, and their reports still name the model that
              answered them.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void saveAnalyst()} disabled={!draftModel || !draftData}>
              {editingAnalyst ? "Save changes" : "Create analyst"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Turn rendering (each block is a PDF export unit) ────────────────────

function CheckBadge({ verdict, note }: { verdict: string; note: string }) {
  const style =
    verdict === "pass"
      ? {
          cls: "border-emerald-500/40 bg-emerald-500/10",
          Icon: CheckCircle2,
          label: "Check passed",
        }
      : verdict === "refined"
        ? { cls: "border-sky-500/40 bg-sky-500/10", Icon: Wrench, label: "Self-corrected" }
        : { cls: "border-amber-500/40 bg-amber-500/10", Icon: AlertTriangle, label: "Flagged" };
  return (
    <p
      className={`flex items-start gap-1.5 rounded-md border p-2 text-[11px] leading-relaxed ${style.cls}`}
    >
      <style.Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        <strong>{style.label}.</strong> {note}
      </span>
    </p>
  );
}

function TurnView({
  turn,
  index,
  busy,
  onRerunStep,
  onRewrite,
  onPin,
  onAsk,
  onScenario,
  onVerify,
  catalog,
  upstream,
}: {
  turn: AnalystTurn;
  index: number;
  busy: boolean;
  /** Re-run one step with edited SQL. */
  onRerunStep: (turnIndex: number, stepIndex: number, sql: string) => Promise<void>;
  /** Rewrite stale findings from the current step results. */
  onRewrite: (turnIndex: number) => Promise<void>;
  /** Pin a step's result to a BI dashboard. */
  onPin: (turnIndex: number, stepIndex: number) => void;
  /** Ask a follow-up. */
  onAsk: (question: string) => void;
  /** Re-run a governed step under changed assumptions. */
  onScenario: (
    turnIndex: number,
    stepIndex: number,
    paramOverrides: Record<string, string>,
    filterOverrides: Record<string, string>,
  ) => Promise<void>;
  /** Governed models in scope — for their declared parameters. */
  catalog: GovernedModelFields[];
  /** Record a human verdict on this analysis. */
  onVerify: (turnIndex: number, state: VerificationState) => Promise<void>;
  /** Upstream evidence, loaded once for the thread when a reader asks for it. */
  upstream: {
    index: LineageIndex | null;
    edges: CatalogLineageEdge[] | null;
    failed: boolean;
    ensure: () => void;
  };
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [clarifyDraft, setClarifyDraft] = useState("");
  const [draftSql, setDraftSql] = useState("");
  const [running, setRunning] = useState(false);
  /** Which step's what-if panel is open, and the values typed into it. */
  const [scenarioAt, setScenarioAt] = useState<number | null>(null);
  const [paramDraft, setParamDraft] = useState<Record<string, string>>({});
  const [filterDraft, setFilterDraft] = useState<Record<string, string>>({});
  const [scenarioRunning, setScenarioRunning] = useState(false);
  // The question as asked, and what the user told the analyst to assume.
  const { asked, assumed } = splitAssumption(turn.question);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <div className="rounded-lg bg-primary/10 px-3 py-2">
        <p className="text-sm font-medium">{asked}</p>
        {assumed && (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            Going with the assumption: {assumed}
          </p>
        )}
      </div>

      {turn.approach && (
        <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Approach
          </p>
          <p className="mt-1 text-xs leading-relaxed">{turn.approach}</p>
        </div>
      )}

      {turn.steps.map((s, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-border/60 bg-card px-3 py-2">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 text-xs font-medium">
              <span className="text-muted-foreground">Step {i + 1} · </span>
              {s.goal}
              {["writing_sql", "running", "checking"].includes(s.status) && (
                <Loader2 className="ml-1.5 inline h-3 w-3 animate-spin text-muted-foreground" />
              )}
              {s.edited && (
                <Badge variant="secondary" className="ml-1.5 text-[9px]">
                  edited
                </Badge>
              )}
              {s.governed && (
                <Badge
                  variant="outline"
                  className="ml-1.5 border-primary/40 bg-primary/5 text-[9px] text-primary"
                  title={
                    `Compiled from the governed model "${s.governed.model}" — the SQL below ` +
                    `comes from its definitions, not from the analyst` +
                    (s.governed.rollup ? `, answered by rollup ${s.governed.rollup}` : "") +
                    (s.governed.accessNote ? `. ${s.governed.accessNote}` : "")
                  }
                >
                  <ShieldCheck className="mr-0.5 inline h-2.5 w-2.5" />
                  {s.governed.model}
                </Badge>
              )}
              {s.scored && (
                <Badge
                  variant="outline"
                  className="ml-1.5 border-violet-500/40 bg-violet-500/5 text-[9px] text-violet-500"
                  title={
                    `${s.scored.task === "forecast" ? "Forecast by" : "Scored by"} the trained model "${s.scored.model}"` +
                    (s.scored.version !== null ? ` v${s.scored.version}` : "") +
                    ` (${s.scored.task}${s.scored.algorithm ? `, ${s.scored.algorithm}` : ""}` +
                    `${s.scored.metric ? `, ${s.scored.metric}` : ""}) — the prediction columns ` +
                    `are the model's estimates, not observed values. ` +
                    (s.scored.task === "forecast"
                      ? "The rows are the model's projected periods with their interval."
                      : s.scored.keys
                        ? `Scored by key; the features were read from the model's feature view` +
                          (s.scored.featuresServedFrom ? ` (${s.scored.featuresServedFrom})` : "") +
                          "."
                        : "Scored from the row's own feature columns.") +
                    (s.scored.health ? ` ${s.scored.health}` : "")
                  }
                >
                  <Sparkles className="mr-0.5 inline h-2.5 w-2.5" />
                  {s.scored.model}
                </Badge>
              )}
            </p>
            {s.status === "done" && s.rows && s.columns && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  aria-label={`Add step ${i + 1} to a dashboard`}
                  type="button"
                  title="Add this result to a dashboard"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => onPin(index, i)}
                >
                  <LayoutDashboard className="h-3.5 w-3.5" />
                </button>
                {s.governed && (
                  <button
                    aria-label={`Re-run step ${i + 1} under a different assumption`}
                    type="button"
                    title="Re-run this step under a different assumption"
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => {
                      const open = scenarioAt === i ? null : i;
                      setScenarioAt(open);
                      setParamDraft({});
                      setFilterDraft({});
                    }}
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  aria-label={`Edit step ${i + 1}'s SQL and re-run it`}
                  type="button"
                  title="Edit this step's SQL and re-run it"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => {
                    setEditing(editing === i ? null : i);
                    setDraftSql(s.sql ?? "");
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {editing === i ? (
            <div className="space-y-1.5">
              <Textarea
                aria-label={`SQL for step ${i + 1}`}
                value={draftSql}
                onChange={(e) => setDraftSql(e.target.value)}
                spellCheck={false}
                className="min-h-32 font-mono text-[10px] leading-relaxed"
              />
              <div className="flex items-center gap-1.5">
                <Button
                  aria-label={`Run this step (step ${i + 1})`}
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={running || busy || !draftSql.trim()}
                  onClick={async () => {
                    setRunning(true);
                    try {
                      await onRerunStep(index, i, draftSql);
                      setEditing(null);
                    } finally {
                      setRunning(false);
                    }
                  }}
                >
                  {running ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  Run this step
                </Button>
                <Button
                  aria-label={`Cancel step ${i + 1}`}
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => setEditing(null)}
                >
                  Cancel
                </Button>
                <span className="text-[10px] text-muted-foreground">
                  SELECT only · the findings will need rewriting
                </span>
              </div>
            </div>
          ) : s.forecast && !s.sql ? (
            <p className="rounded bg-muted/60 p-2 font-mono text-[10px] leading-relaxed">
              forecast by the trained model {s.forecast.model}
              {s.forecast.horizon ? ` · horizon ${s.forecast.horizon}` : ""} — no SQL: the rows are
              the model&apos;s projected periods
            </p>
          ) : (
            s.sql && (
              <pre className="overflow-x-auto rounded bg-muted/60 p-2 font-mono text-[10px] leading-relaxed">
                {s.sql}
              </pre>
            )
          )}

          {/* What-if: the SAME governed query recompiled with one thing
              changed, so the difference is that change and nothing else. */}
          {scenarioAt === i &&
            s.governed &&
            (() => {
              const levers = scenarioLevers(
                s.semantic,
                catalog.find((m) => m.name === s.governed?.model)?.parameters ?? [],
              );
              const nothingToVary = levers.parameters.length === 0 && levers.filters.length === 0;
              return (
                <div className="space-y-2 rounded-md border border-border/60 bg-muted/30 p-2">
                  {nothingToVary ? (
                    // A control that cannot change anything teaches people the
                    // feature is broken rather than inapplicable.
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      <strong>{s.governed.model}</strong> declares no parameters and this step has
                      no filters, so there is nothing a scenario could vary. Declare a parameter on
                      the model in the Semantic Layer to test an assumption.
                    </p>
                  ) : (
                    <>
                      {levers.parameters.map((p) => (
                        <label key={p.name} className="flex items-center gap-2 text-[11px]">
                          <span className="w-40 shrink-0 truncate text-muted-foreground">
                            {p.label || p.name}
                          </span>
                          <Input
                            className="h-7 text-xs"
                            placeholder={String(p.default)}
                            value={paramDraft[p.name] ?? ""}
                            onChange={(e) =>
                              setParamDraft((d) => ({ ...d, [p.name]: e.target.value }))
                            }
                          />
                        </label>
                      ))}
                      {levers.filters.map((f) => (
                        <label key={f.field} className="flex items-center gap-2 text-[11px]">
                          <span className="w-40 shrink-0 truncate text-muted-foreground">
                            {f.field} {f.op}
                          </span>
                          <Input
                            className="h-7 text-xs"
                            placeholder={String(f.value ?? "")}
                            value={filterDraft[f.field] ?? ""}
                            onChange={(e) =>
                              setFilterDraft((d) => ({ ...d, [f.field]: e.target.value }))
                            }
                          />
                        </label>
                      ))}
                      <div className="flex items-center gap-1.5">
                        <Button
                          aria-label={`Run scenario for step ${i + 1}`}
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={scenarioRunning || busy}
                          onClick={async () => {
                            setScenarioRunning(true);
                            try {
                              await onScenario(index, i, paramDraft, filterDraft);
                            } finally {
                              setScenarioRunning(false);
                            }
                          }}
                        >
                          {scenarioRunning ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <FlaskConical className="h-3 w-3" />
                          )}
                          Run scenario
                        </Button>
                        <span className="text-[10px] text-muted-foreground">
                          Compiled from the same model — the findings above stay as measured
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

          {s.scenario && (
            <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2">
              <p className="text-[11px] font-semibold">
                {s.scenario.label}{" "}
                <span className="font-normal text-muted-foreground">
                  — not measured data; what the numbers would be under this assumption
                </span>
              </p>
              {s.scenario.delta.length > 0 && (
                <ul className="space-y-0.5 text-[11px]">
                  {s.scenario.delta.map((d) => (
                    <li key={d.metric}>
                      <strong>{d.metric}</strong>: {fmtBiValue(d.baseline)} →{" "}
                      {fmtBiValue(d.scenario)} ({d.change >= 0 ? "+" : ""}
                      {fmtBiValue(d.change)}
                      {d.pctChange === null ? "" : `, ${(d.pctChange * 100).toFixed(1)}%`})
                    </li>
                  ))}
                </ul>
              )}
              <pre className="overflow-x-auto rounded bg-muted/60 p-2 font-mono text-[10px] leading-relaxed">
                {s.scenario.sql}
              </pre>
            </div>
          )}

          {/* A rollup answering instead of the fact table, and a row filter
              narrowing what this viewer can see, both change what the number
              MEANS. The badge names the model; these say what it did. */}
          {(s.governed?.rollup || s.governed?.accessNote) && (
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {s.governed.rollup && (
                <>
                  Answered by the declared rollup <code>{s.governed.rollup}</code> rather than the
                  fact table.{" "}
                </>
              )}
              {s.governed.accessNote}
            </p>
          )}

          {/* A scored step's numbers are two kinds: what the query returned
              and what a model estimated. The badge names the model; this says
              how many rows it scored, from where, and what it could not find. */}
          {s.scored && (
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {s.scored.task === "forecast" ? (
                <>
                  Forecast {s.scored.rowsScored} {s.scored.forecast?.period ?? "period"}
                  {s.scored.rowsScored === 1 ? "" : "s"} with <strong>{s.scored.model}</strong>
                  {s.scored.version !== null ? ` v${s.scored.version}` : ""}
                  {s.scored.metric ? ` (${s.scored.metric})` : ""}
                  {s.scored.forecast?.lastObserved
                    ? `, after the last observed ${s.scored.forecast.period ?? "period"} ${s.scored.forecast.lastObserved}`
                    : ""}{" "}
                  — the forecast, lower and upper columns are the model&apos;s projection and its
                  interval, not observed values.
                </>
              ) : (
                <>
                  Scored {s.scored.rowsScored}
                  {(s.rowCount ?? 0) > s.scored.rowsScored ? ` of ${s.rowCount}` : ""} row
                  {s.scored.rowsScored === 1 ? "" : "s"} with <strong>{s.scored.model}</strong>
                  {s.scored.version !== null ? ` v${s.scored.version}` : ""}
                  {s.scored.metric ? ` (${s.scored.metric})` : ""} — the prediction columns are the
                  model&apos;s estimates, not observed values.
                  {s.scored.keys && s.scored.featuresServedFrom
                    ? ` Features read by key from the model's feature view (${s.scored.featuresServedFrom}).`
                    : ""}
                  {s.scored.keysNotFound.length > 0
                    ? ` Not found in the feature view: ${s.scored.keysNotFound.join(", ")}.`
                    : ""}
                  {s.scored.ranked
                    ? ` Ranked by ${s.scored.ranked.by} (${s.scored.ranked.desc ? "highest" : "lowest"} first)` +
                      (s.scored.ranked.limit
                        ? `, top ${s.scored.ranked.limit} of the ${s.scored.ranked.of} scored.`
                        : ".")
                    : ""}
                </>
              )}
              {s.scored.health ? (
                <>
                  {" "}
                  <span
                    className={
                      s.scored.health.includes("alert") ||
                      s.scored.health.includes("Decay") ||
                      s.scored.health.includes("Drift")
                        ? "text-amber-500"
                        : ""
                    }
                  >
                    {s.scored.health}
                  </span>
                </>
              ) : null}
            </p>
          )}
          {/* What the tool said about the model's columns — class meanings, group
              profiles, the trainer's warnings. The write-up reads the same notes. */}
          {s.scored?.notes && s.scored.notes.length > 0 && (
            <details className="text-[10px] text-muted-foreground">
              <summary className="cursor-pointer">Model notes ({s.scored.notes.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {s.scored.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </details>
          )}

          {/* Where the numbers came from. The tables are read out of the SQL
              that actually ran, so this cannot drift from the query the way a
              panel built from the model definition would. Upstream evidence
              (prep-flow inputs, warehouse lineage) costs a query, so it loads
              only when a reader opens this. */}
          {s.sql && (
            <details
              className="rounded-md border border-border/50 bg-muted/20 text-[10px]"
              onToggle={(e) => {
                if ((e.currentTarget as HTMLDetailsElement).open) upstream.ensure();
              }}
            >
              <summary className={`px-2 py-1 text-muted-foreground ${clickable}`}>
                Where these numbers came from
              </summary>
              <div className="space-y-1 border-t border-border/50 px-2 py-1.5">
                {(() => {
                  const lin = stepLineage(s, {
                    lineageIndex: upstream.index ?? undefined,
                    catalogEdges: upstream.edges ?? undefined,
                  });
                  return (
                    <>
                      <p className="leading-relaxed text-muted-foreground">
                        {describeLineage(lin) || "This step ran no query."}
                      </p>
                      {lin.origins.map((o) => (
                        <p key={o.table} className="leading-relaxed">
                          <code className="font-mono">{o.table}</code>
                          {o.derivedFrom.length > 0 && (
                            <span className="text-muted-foreground">
                              {" "}
                              — prepared from {o.derivedFrom.join(", ")}
                            </span>
                          )}
                          {o.upstream.length > 0 && (
                            <span className="text-muted-foreground">
                              {" "}
                              — upstream: {o.upstream.join(", ")}
                            </span>
                          )}
                        </p>
                      ))}
                      {/* Absence of evidence is not evidence of absence, and
                          a failed lookup is neither. Three distinct states,
                          because "nothing upstream" is a claim about the
                          catalog that only a successful read can support. */}
                      {upstream.failed ? (
                        <p className="text-muted-foreground">
                          Could not check for upstream sources.
                        </p>
                      ) : upstream.index === null ? (
                        <p className="text-muted-foreground">Looking for upstream sources…</p>
                      ) : (
                        lin.origins.every((o) => !o.derivedFrom.length && !o.upstream.length) && (
                          <p className="text-muted-foreground">
                            No prep flow or warehouse lineage records anything upstream of these
                            tables.
                          </p>
                        )
                      )}
                    </>
                  );
                })()}
              </div>
            </details>
          )}

          {s.error ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[11px]">
              {s.error}
            </p>
          ) : (
            s.rows &&
            s.columns && (
              <>
                <p className="text-[10px] text-muted-foreground">
                  {s.rowCount} row{s.rowCount === 1 ? "" : "s"}
                  {(s.rowCount ?? 0) > s.rows.length ? ` (showing ${s.rows.length})` : ""}
                </p>
                {/* Every step that HAS a visual shows it — the analysis ran
                    several queries and each one has something to say. */}
                {s.chart && s.chart.type !== "table" && (
                  <div
                    data-analysis-chart={`${index}-${i}`}
                    className="rounded-lg border border-border/60 bg-card p-2"
                  >
                    <BiChartRender
                      chart={s.chart}
                      rows={s.rows}
                      queryColumns={widgetQueryColumns(s)}
                    />
                  </div>
                )}
                <div className="max-h-44 overflow-auto rounded border border-border/50">
                  <table className="w-full text-left">
                    <thead>
                      <tr>
                        {s.columns.map((c) => (
                          <th
                            key={c}
                            className="sticky top-0 bg-muted px-2 py-1 text-[9px] font-medium uppercase tracking-wider text-muted-foreground"
                          >
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.rows.slice(0, 8).map((row, ri) => (
                        <tr key={ri} className="border-t border-border/40">
                          {s.columns!.map((c) => (
                            <td key={c} className="px-2 py-1 font-mono text-[10px]">
                              {readableCell(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )
          )}
          {s.check && <CheckBadge verdict={s.check.verdict} note={s.check.note} />}
        </div>
      ))}

      {turn.status === "clarifying" && turn.clarify && (
        <div className="space-y-2 rounded-lg border border-sky-500/40 bg-sky-500/5 px-3 py-2.5">
          <p className="flex items-start gap-1.5 text-xs font-medium">
            <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
            {turn.clarify}
          </p>
          {turn.assumption && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Otherwise it will assume: {plainAssumption(turn.assumption)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              aria-label="Your answer"
              value={clarifyDraft}
              onChange={(e) => setClarifyDraft(e.target.value)}
              placeholder="Answer it…"
              disabled={busy}
              className="h-7 flex-1 text-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter" && clarifyDraft.trim() && !busy) {
                  onAsk(`${turn.question}\n\nTo clarify: ${clarifyDraft.trim()}`);
                }
              }}
            />
            <Button
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={busy || !clarifyDraft.trim()}
              onClick={() => onAsk(`${turn.question}\n\nTo clarify: ${clarifyDraft.trim()}`)}
            >
              Answer
            </Button>
            {turn.assumption && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={busy}
                onClick={() => onAsk(withAcceptedAssumption(turn.question, turn.assumption!))}
              >
                Go with the assumption
              </Button>
            )}
          </div>
        </div>
      )}

      {turn.status !== "done" && turn.status !== "error" && turn.status !== "clarifying" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {STATUS_LABEL[turn.status]}
        </p>
      )}

      {turn.error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2">
          <p className="text-xs">{turn.error}</p>
        </div>
      )}

      {turn.answer && (
        <div
          className={`rounded-lg border bg-card px-3 py-2.5 ${
            turn.answerStale ? "border-amber-500/50" : "border-primary/25"
          }`}
        >
          <div className="flex items-center gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Findings
            </p>
            {turn.answerStale && (
              <>
                <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-[9px]">
                  written before a step was re-run
                </Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-6 gap-1 px-2 text-[10px]"
                  disabled={busy}
                  onClick={() => void onRewrite(index)}
                >
                  <RefreshCw className="h-3 w-3" /> Rewrite findings
                </Button>
              </>
            )}
          </div>
          {/* Said by the page, not left to the write-up: the reader of the
              findings may never have seen the question the analyst asked. */}
          {assumed && (
            <p className="mt-1.5 rounded-md border border-sky-500/30 bg-sky-500/5 px-2 py-1 text-[11px] leading-relaxed">
              Answered on an assumption: {assumed}
            </p>
          )}
          <div className="mt-1.5 text-sm">
            <MarkdownMessage content={turn.answer} />
          </div>

          {/* A human's verdict, and whether it still applies. A voided one is
              SHOWN rather than dropped: the reader needs to know a verdict
              existed and no longer covers these queries. */}
          {(() => {
            const status = verificationStatus(turn);
            const cls =
              status.kind === "void"
                ? "border-amber-500/40 bg-amber-500/5"
                : status.kind === "active" && status.verification.state === "verified"
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : "border-destructive/40 bg-destructive/5";
            return (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {status.kind !== "none" && (
                  <p className={`flex-1 rounded-md border p-2 text-[11px] leading-relaxed ${cls}`}>
                    {describeVerification(status)}
                  </p>
                )}
                {status.kind !== "active" && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 px-2 text-[10px]"
                      disabled={busy}
                      onClick={() => void onVerify(index, "verified")}
                    >
                      <BadgeCheck className="h-3 w-3" /> Mark verified
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 px-2 text-[10px]"
                      disabled={busy}
                      onClick={() => void onVerify(index, "wrong")}
                    >
                      <ThumbsDown className="h-3 w-3" /> Flag as wrong
                    </Button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {turn.status === "done" && (turn.followUps?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Ask next
          </span>
          {turn.followUps!.map((q) => (
            <button
              key={q}
              type="button"
              disabled={busy}
              onClick={() => onAsk(q)}
              className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
