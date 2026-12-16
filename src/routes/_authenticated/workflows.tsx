// Data engineering → Workflows: one graph over work that kept its own clocks.
//
// The canvas is the same @xyflow/react surface the ETL builder uses, so the
// gesture an operator already knows — drag from a handle to join two steps,
// double-click an arrow to remove it — is the gesture here. What differs is
// what a node IS: not a step inside one pipeline, but a whole pipeline, model
// build, retrain, notebook, swarm, dashboard refresh, or the control flow that
// decides which of them happen.
//
// Layout: the palette is a COLUMN down the left, grouped by what a family of
// steps is for. It was a row of buttons above the canvas, which stopped
// working the moment there were more than about six kinds — fifteen buttons
// wrapped over three lines, pushed the canvas down the screen, and said
// nothing about which of them belonged together.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createFileRoute, useBlocker } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  applyNodeChanges,
  type Connection,
  type Edge as FlowEdge,
  type EdgeChange,
  type Node as FlowNode,
  type NodeChange,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import { clickedNodeCornerInView } from "@/lib/canvasPlacement";
import "@xyflow/react/dist/style.css";
import {
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  KeyRound,
  Loader2,
  MinusCircle,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  XCircle,
} from "lucide-react";

import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { chooseAsk, confirmAsk } from "@/components/ui/confirm-dialog";
import { StarButton } from "@/components/StarButton";
import { AlertTriggerFields } from "@/components/workflows/AlertTriggerFields";
import { FeedTriggerFields } from "@/components/workflows/FeedTriggerFields";
import { feedTriggerOf, type FeedNote, type FeedTrigger } from "@/lib/workflowFeeds";
import { StepInspector } from "@/components/workflows/StepInspector";
import { WorkflowPalette } from "@/components/workflows/WorkflowPalette";
import { KIND_STYLE, stepRunLink } from "@/components/workflows/nodeStyles";
import { NotebookRunLogsButton } from "@/components/workflows/NotebookRunLogs";
import { useAuth } from "@/hooks/use-auth";
import { recordOpened } from "@/hooks/use-object-marks";
import { usePageIntent } from "@/hooks/use-page-intent";
import { useTokenRef } from "@/hooks/use-token-ref";
import { useTheme } from "@/hooks/use-theme";
import { announceTrashed } from "@/hooks/use-trash";
import { readPageIntent } from "@/lib/pageIntent";
import { RESTORE_HINT } from "@/lib/trash";
import { cn } from "@/lib/utils";
import {
  NODE_KIND_LABEL,
  WORKFLOW_OVERLAP_LABEL,
  autoLayout,
  newNodeId,
  parentsOf,
  referencedParams,
  savedForm,
  topoOrder,
  validateWorkflow,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowNodeKind,
  type WorkflowNodeState,
  type WorkflowParam,
} from "@/lib/workflows";
import {
  alertNoteOf,
  alertRunLine,
  alertTriggerOf,
  modelsInGraph,
  type AlertNote,
  type AlertTrigger,
} from "@/lib/workflowAlerts";
import { TRIGGER_LABEL, normalizeTrigger } from "@/lib/runs";
import {
  workflowCandidates,
  workflowCreate,
  workflowDelete,
  workflowGet,
  workflowRerun,
  workflowRevokeToken,
  workflowRotateToken,
  workflowRunCancel,
  workflowRunGet,
  workflowRunNow,
  workflowRunsList,
  workflowSave,
  workflowsList,
  type WorkflowCandidates,
  type WorkflowNodeRunDto,
  type WorkflowRunDto,
  type WorkflowRowDto,
} from "@/utils/workflows.functions";
import { reportFailure } from "@/lib/silentFailureNet";

/** Below this many saved workflows, a search box is furniture rather than help. */
const WORKFLOW_SEARCH_FROM = 5;

export const Route = createFileRoute("/_authenticated/workflows")({
  head: () => ({
    meta: [
      { title: "Workflows — AgentSwarms" },
      {
        name: "description",
        content:
          "One graph over pipelines, models, retrains, notebooks and swarms, with branching, retries, approvals and an API trigger.",
      },
    ],
  }),
  component: WorkflowsPage,
  // `?new=1` starts a new workflow and `?open=<id>` opens one — how search
  // results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

/** The run's colours, kept apart from the kind's so both can show at once. */
const STATE_STYLE: Record<WorkflowNodeState, { ring: string; label: string; icon: typeof Play }> = {
  pending: { ring: "border-muted-foreground/30", label: "waiting", icon: CircleDashed },
  running: { ring: "border-primary", label: "running", icon: Loader2 },
  succeeded: { ring: "border-emerald-500", label: "succeeded", icon: CheckCircle2 },
  failed: { ring: "border-destructive", label: "failed", icon: XCircle },
  skipped: { ring: "border-amber-500", label: "skipped", icon: MinusCircle },
};

type FlowData = { node: WorkflowNode; state?: WorkflowNodeState; attempt?: number };

function WorkflowFlowNode({ data, selected }: NodeProps) {
  const { node, state, attempt } = data as FlowData;
  const kind = KIND_STYLE[node.kind];
  const Icon = kind.icon;
  const run = state ? STATE_STYLE[state] : null;
  const RunIcon = run?.icon;
  return (
    <div
      className={cn(
        // At most 16rem wide: a long name is cut, the whole on hover. A step
        // took the width of its name, so a long one went across the canvas.
        "min-w-48 max-w-64 rounded-lg border-2 bg-card px-3 py-2 shadow-sm",
        run ? run.ring : kind.ring,
        selected && "ring-2 ring-primary",
      )}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center gap-2">
        <span className={cn("rounded p-1", kind.chip)}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div
            className="truncate text-xs font-medium"
            title={node.label || NODE_KIND_LABEL[node.kind]}
          >
            {node.label || NODE_KIND_LABEL[node.kind]}
          </div>
          <div className="truncate text-[10px] text-muted-foreground">
            {NODE_KIND_LABEL[node.kind]}
            {node.retries ? ` · ${node.retries} retries` : ""}
            {node.continueOnFailure ? " · continues on failure" : ""}
          </div>
        </div>
        {attempt && attempt > 1 ? (
          <Badge variant="outline" className="shrink-0 text-[9px]">
            try {attempt}
          </Badge>
        ) : null}
        {RunIcon && run ? (
          <RunIcon
            className={cn("h-3.5 w-3.5 shrink-0", state === "running" && "animate-spin")}
            aria-label={run.label}
          />
        ) : null}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const NODE_TYPES = { workflow: WorkflowFlowNode };

function WorkflowsPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const { tokenRef, signedIn } = useTokenRef(token);
  const search = Route.useSearch();
  const listFn = useServerFn(workflowsList);
  const getFn = useServerFn(workflowGet);
  const createFn = useServerFn(workflowCreate);
  const deleteFn = useServerFn(workflowDelete);
  const saveFn = useServerFn(workflowSave);
  const runFn = useServerFn(workflowRunNow);
  const rerunFn = useServerFn(workflowRerun);
  const runsFn = useServerFn(workflowRunsList);
  const runGetFn = useServerFn(workflowRunGet);
  const cancelFn = useServerFn(workflowRunCancel);
  const candidatesFn = useServerFn(workflowCandidates);
  const rotateFn = useServerFn(workflowRotateToken);
  const revokeFn = useServerFn(workflowRevokeToken);

  const [workflows, setWorkflows] = useState<WorkflowRowDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState("");
  const [settings, setSettings] = useState({
    name: "",
    schedule: "manual",
    cronExpr: "",
    timezone: "UTC",
    overlap: "skip",
    notifyOn: "failure",
    timeoutMinutes: 720,
    isActive: true,
    hasToken: false,
    alertTrigger: null as AlertTrigger | null,
    alertLast: null as AlertNote | null,
    feedTrigger: null as FeedTrigger | null,
    feedLast: null as FeedNote | null,
  });
  const [graph, setGraph] = useState<WorkflowGraph>({ nodes: [], edges: [], params: [] });
  // What the open workflow is saved as (savedForm), set when it loads and when
  // a save lands; null while nothing is open.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  // The version (updated_at) this page read or last saved for the open
  // workflow (R289, sweep 9). Save lands only on it; refused, the page says so
  // and offers Reload or Overwrite with mine. A Reload re-runs the load.
  const versionRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const unsaved = useMemo(
    () => savedAs !== null && savedAs !== savedForm(settings, graph),
    [savedAs, settings, graph],
  );
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [runParams, setRunParams] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState("");
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<WorkflowCandidates>({
    pipelines: [],
    mlSchedules: [],
    notebooks: [],
    swarms: [],
    prepFlows: [],
    dashboards: [],
    monitors: [],
    workflows: [],
    models: [],
    mlModels: [],
    secrets: [],
  });
  const [runs, setRuns] = useState<WorkflowRunDto[]>([]);
  const [openRun, setOpenRun] = useState<{
    run: WorkflowRunDto;
    nodes: WorkflowNodeRunDto[];
  } | null>(null);

  // The list was read. A read that failed leaves it unknown, which is not the
  // same as empty: a link asking for one workflow waits rather than being told
  // the workflow is gone.
  const [listed, setListed] = useState(false);

  const reload = useCallback(async () => {
    if (!token) return;
    const res = await listFn({ data: { accessToken: token } });
    if (!res.ok) toast.error(res.error);
    else {
      setListed(true);
      setWorkflows(res.workflows);
      setSelectedId((cur) => cur ?? res.workflows[0]?.id ?? null);
    }
    setLoading(false);
  }, [listFn, token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void candidatesFn({ data: { accessToken: token, exclude: selectedId ?? undefined } }).then(
      (res) => {
        // FOUND FROM THE UI. The server excludes the workflow being edited, but
        // a reply for the PREVIOUS selection could still land after this one
        // and put the open workflow back in its own sub-workflow picker. The
        // save refuses it either way; offering it at all is the bug.
        if (!live || !res.ok) return;
        setCandidates({ ...res, workflows: res.workflows.filter((w) => w.id !== selectedId) });
      },
    );
    return () => {
      live = false;
    };
  }, [candidatesFn, token, selectedId]);

  const loadRuns = useCallback(
    async (id: string) => {
      const res = await runsFn({ data: { accessToken: tokenRef.current, workflowId: id } });
      if (res.ok) setRuns(res.runs);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runsFn, signedIn],
  );

  // The selected workflow loads into the editor when it is picked, not when
  // the session refreshes (R125): keyed on the token, that put the saved graph
  // and settings back over unsaved steps and a new name every hour, and wiped
  // a trigger token shown once after Rotate.
  useEffect(() => {
    const token = tokenRef.current;
    if (!token || !selectedId) return;
    // FOUND FROM THE UI. Picking a workflow while the previous one is still
    // loading used to leave whichever response landed LAST in the editor, so
    // you could be looking at one workflow's graph under another's name — and
    // Save would then write it over. A newer selection cancels the older read.
    let live = true;
    void (async () => {
      const res = await getFn({ data: { accessToken: token, id: selectedId } });
      if (!live) return;
      if (!res.ok) return toast.error(res.error);
      const w = res.workflow;
      const loaded = {
        name: w.name,
        schedule: w.schedule,
        cronExpr: w.cron_expr ?? "",
        timezone: w.timezone ?? "UTC",
        overlap: w.overlap,
        notifyOn: w.notify_on,
        timeoutMinutes: w.timeout_minutes,
        isActive: w.is_active,
        hasToken: w.has_trigger_token,
        alertTrigger: alertTriggerOf(w.alert_trigger),
        alertLast: alertNoteOf(w.alert_last),
        feedTrigger: feedTriggerOf(w.feed_trigger),
        feedLast: (w.feed_last as FeedNote | null) ?? null,
      };
      const loadedGraph = autoLayout(
        (w.graph ?? { nodes: [], edges: [] }) as unknown as WorkflowGraph,
      );
      versionRef.current = w.updated_at || null;
      setStale(false);
      setSettings(loaded);
      setGraph(loadedGraph);
      setSavedAs(savedForm(loaded, loadedGraph));
      setNodeId(null);
      setOpenRun(null);
      setMintedToken(null);
      void loadRuns(selectedId);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getFn, signedIn, selectedId, loadRuns, loadNonce]);

  // While a run is live, keep asking. The server nudges the run along on read,
  // so this is what makes a manual run visibly move rather than sit still.
  useEffect(() => {
    if (!openRun || openRun.run.state !== "running") return;
    const t = setInterval(() => {
      void runGetFn({ data: { accessToken: token, runId: openRun.run.id } }).then((res) => {
        if (res.ok) setOpenRun({ run: res.run, nodes: res.nodes });
        if (res.ok && res.run.state !== "running" && selectedId) {
          void loadRuns(selectedId);
          // The card carries the last run's status, so it goes stale the
          // moment this run ends unless the list is reloaded too.
          void reload();
        }
      });
    }, 3000);
    return () => clearInterval(t);
  }, [openRun, runGetFn, token, selectedId, loadRuns, reload]);

  const statesByNode = useMemo(() => {
    const out: Record<string, { state: WorkflowNodeState; attempt: number }> = {};
    for (const n of openRun?.nodes ?? []) {
      out[n.node_id] = { state: n.state as WorkflowNodeState, attempt: n.attempt };
    }
    return out;
  }, [openRun]);

  const selected = workflows.find((w) => w.id === selectedId) ?? null;
  // The search box only appears once the list is long enough to need it, so
  // the filter must only APPLY while it is on screen.
  //
  // FOUND FROM THE UI. Deleting workflows until the list dropped back below
  // the threshold took the box away and left its text still filtering: "0 of
  // 4", no rows, and nothing left to clear it with.
  const searchable = workflows.length > WORKFLOW_SEARCH_FROM;
  const shownWorkflows = useMemo(() => {
    const q = searchable ? listQuery.trim().toLowerCase() : "";
    if (!q) return workflows;
    return workflows.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.schedule.toLowerCase().includes(q) ||
        (w.cron_expr ?? "").toLowerCase().includes(q),
    );
  }, [workflows, listQuery, searchable]);
  const node = graph.nodes.find((n) => n.id === nodeId) ?? null;
  const declared = graph.params ?? [];
  const undeclared = referencedParams(graph).filter((p) => !declared.some((d) => d.name === p));

  // FOUND FROM THE UI. A step clicked in from the palette went to a fixed spot
  // that moved right with every step (x 60 + 40 per step), wherever the
  // canvas was panned or zoomed. On a moved or zoomed canvas it appeared out
  // of sight and had to be scrolled to. Now it lands in the middle of what
  // you can see (the canvas works it out, src/lib/canvasPlacement.ts, the
  // same as the swarm canvas), a step down-right past any step already there.
  const placeNewStep = useRef<(() => { x: number; y: number } | null) | null>(null);

  const addNode = (kind: WorkflowNodeKind) => {
    // The old spot only while the canvas is not ready to say where it is.
    const spot = placeNewStep.current?.() ?? {
      x: 60 + graph.nodes.length * 40,
      y: 60 + (graph.nodes.length % 5) * 90,
    };
    const n: WorkflowNode = {
      id: newNodeId(),
      kind,
      // Deliberately unnamed: picking what it runs is what names it, and a
      // default label would block that and leave four steps all called
      // "SQL models".
      label: "",
      models: kind === "sql_models" ? [] : undefined,
      waitSeconds: kind === "wait" ? 60 : undefined,
      http: kind === "http" ? { method: "POST", url: "" } : undefined,
      kubeflow: kind === "kubeflow_run" ? { integrationId: "", pipelineId: "" } : undefined,
      // Promote only when better, and serve production: the safe defaults.
      ml:
        kind === "ml_promote"
          ? { onlyIfBetter: true }
          : kind === "ml_deploy"
            ? { mode: "production" }
            : undefined,
      x: spot.x,
      y: spot.y,
    };
    setGraph((g) => ({ ...g, nodes: [...g.nodes, n] }));
    setNodeId(n.id);
  };

  const patchNode = (patch: Partial<WorkflowNode>) => {
    if (!nodeId) return;
    setGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    }));
  };

  /** Save the open workflow; true when it was saved (a leave waits on it). */
  async function save(overwrite = false): Promise<boolean> {
    if (!selectedId) return false;
    const invalid = validateWorkflow({ name: settings.name, graph });
    if (invalid) {
      toast.error(invalid);
      return false;
    }
    // What this save sends: an edit made while it is in flight stays unsaved.
    const sent = savedForm(settings, graph);
    setSaving(true);
    try {
      const res = await saveFn({
        data: {
          accessToken: token,
          id: selectedId,
          name: settings.name,
          schedule: settings.schedule as "manual" | "hourly" | "daily" | "weekly" | "cron",
          cronExpr: settings.cronExpr || null,
          timezone: settings.timezone || null,
          overlap: settings.overlap as "skip" | "queue",
          notifyOn: settings.notifyOn as "never" | "failure" | "always",
          timeoutMinutes: settings.timeoutMinutes,
          alertTrigger: settings.alertTrigger,
          feedTrigger: settings.feedTrigger,
          isActive: settings.isActive,
          nodes: graph.nodes,
          edges: graph.edges,
          params: graph.params ?? [],
          // Overwriting is said in so many words: a save with neither is
          // refused, as a page opened before R289 would send (R303).
          ...(overwrite
            ? { overwrite: true as const }
            : { expectedUpdatedAt: versionRef.current ?? undefined }),
        },
      });
      if (!res.ok) {
        if (res.stale) setStale(true);
        toast.error(res.error);
        return false;
      } else {
        versionRef.current = res.updatedAt;
        setStale(false);
        setSavedAs(sent);
        toast.success("Saved");
        void reload();
        return true;
      }
    } catch (e) {
      reportFailure("save the workflow", e);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function startRun(params: Record<string, string>) {
    if (!selectedId) return;
    setRunning(true);
    try {
      const res = await runFn({ data: { accessToken: token, id: selectedId, params } });
      if (!res.ok) return toast.error(res.error);
      toast.success("Run started");
      const detail = await runGetFn({ data: { accessToken: token, runId: res.runId } });
      if (detail.ok) setOpenRun({ run: detail.run, nodes: detail.nodes });
      void loadRuns(selectedId);
    } catch (e) {
      reportFailure("start the run", e);
    } finally {
      setRunning(false);
    }
  }

  /**
   * Ask before something replaces unsaved edits in the editor; true when it may
   * go ahead. Saving is offered beside discarding, as on the swarm canvas: the
   * question used to offer only Discard changes or Cancel, so keeping the edits
   * meant cancelling, finding the Save button and leaving again. A save that
   * fails (a step left unset, a change made in another tab) keeps the workflow
   * open, with its reason in a toast.
   */
  async function mayDiscard(what: string, saveLabel = "Save and leave"): Promise<boolean> {
    if (!unsaved) return true;
    // By the name it is saved under: the name in the editor may be one of the changes.
    const savedName = workflows.find((w) => w.id === selectedId)?.name ?? settings.name;
    const choice = await chooseAsk({
      title: `Save the changes to "${savedName}"?`,
      body: `They are not saved. ${what}`,
      actionLabel: "Discard changes",
      alternativeLabel: saveLabel,
    });
    if (choice === "alternative") return save();
    return choice === "action";
  }

  // Leaving the page by a link asks as picking another workflow does, and
  // closing or reloading the tab gets the browser's own question. FOUND IN
  // R269 (queued by R268): either one dropped unsaved edits without a word.
  //
  // A link that asks this page to open or start a workflow stays on this page,
  // and so does taking that request out of the address afterwards. Neither is
  // leaving, so neither asks here: opening and creating ask for themselves.
  useBlocker({
    shouldBlockFn: async ({ current, next }) =>
      current.pathname !== next.pathname && !(await mayDiscard("Leaving this page drops them.")),
    enableBeforeUnload: unsaved,
    disabled: !unsaved,
  });

  async function pick(id: string) {
    if (id === selectedId) return;
    if (!(await mayDiscard("Opening another workflow replaces them."))) return;
    setSelectedId(id);
    // Recorded here, not from the selection: the first workflow is opened on
    // load, and visiting the page is not opening one.
    void recordOpened("workflow", id);
  }

  // A link here can ask for a new workflow or for one to be opened. Opening
  // goes the way a click in the list does, so unsaved edits are asked about
  // before another workflow replaces them.
  usePageIntent(search, {
    ready: !loading && listed,
    noun: "workflow",
    onNew: () => setCreateOpen(true),
    onOpen: (id) => {
      if (!workflows.some((w) => w.id === id)) return false;
      void pick(id);
      // A link to the workflow already on screen still asked for it, and is
      // read again: it can come from a change made somewhere else (an
      // approved suggestion pausing it, R553), and showing the version
      // loaded before that change would show it still running. Unsaved
      // edits are asked about first, as opening another one does.
      if (id === selectedId) {
        void recordOpened("workflow", id);
        void (async () => {
          // Saving first stays on this workflow, so the button says reload.
          if (!(await mayDiscard("Reading it again replaces them.", "Save and reload"))) return;
          setLoadNonce((n) => n + 1);
          void reload();
        })();
      }
    },
  });

  async function removeWorkflow(w: WorkflowRowDto) {
    const ok = await confirmAsk({
      title: `Move “${w.name}” to the trash?`,
      body: `The graph and its run history go with it. The pipelines, models and notebooks it orchestrated are untouched. ${RESTORE_HINT}`,
      actionLabel: "Move to trash",
    });
    if (!ok) return;
    const res = await deleteFn({ data: { accessToken: token, id: w.id } });
    if (!res.ok) return toast.error(res.error);
    announceTrashed(w.name, res.trashId, () => void reload());
    // FOUND IN R268: deleting ANOTHER workflow from the list emptied the
    // editor too, unsaved edits and all, and the reload then opened the first
    // workflow in the list. Only deleting the open one empties it.
    if (w.id === selectedId) {
      setSelectedId(null);
      setRuns([]);
      setOpenRun(null);
      setGraph({ nodes: [], edges: [], params: [] });
      setNodeId(null);
      setSavedAs(null);
    }
    void reload();
  }

  if (loading) return <Skeleton className="m-6 h-96" />;

  return (
    // FOUND IN R655: below the lg breakpoint the three columns stack inside
    // this fixed-height page, and the graph — the flex-1 box under the
    // toolbar — was the one that gave way: 0px tall at an 800px window, so
    // the page showed a toolbar and no graph. Narrow now scrolls the page,
    // and the graph keeps a height of its own; lg and up is unchanged.
    <div className="flex h-canvas w-full min-h-0 flex-col gap-3 overflow-y-auto p-4 lg:overflow-hidden">
      <PageHeader
        title="Workflows"
        description="Join your pipelines, models, retrains, notebooks and swarms into one graph, with branches, retries and approval steps."
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> New workflow
          </Button>
        }
      />

      <div className="grid shrink-0 gap-3 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-[248px_1fr_300px]">
        {/* Left: the saved workflows, then the palette.
            The list is deliberately CAPPED rather than allowed to grow: an
            unbounded list pushes the palette off the bottom of the card, so
            the twentieth workflow you save is the one that hides the buttons
            you need to edit it. Five rows and a search box instead. */}
        <Card className="flex max-h-[26rem] min-h-0 flex-col overflow-hidden lg:max-h-none">
          <CardContent className="flex min-h-0 flex-1 flex-col gap-2 p-2">
            <div className="flex shrink-0 flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Workflows
                </p>
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {shownWorkflows.length === workflows.length
                    ? workflows.length || ""
                    : `${shownWorkflows.length} of ${workflows.length}`}
                </span>
              </div>

              {/* The search appears once the list is long enough to need it —
                  a filter box above two rows is furniture, not help. */}
              {searchable ? (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={listQuery}
                    onChange={(e) => setListQuery(e.target.value)}
                    placeholder="Search workflows"
                    aria-label="Search workflows"
                    className="h-7 pl-7 text-xs"
                  />
                </div>
              ) : null}

              {workflows.length === 0 ? (
                <p className="p-2 text-xs text-muted-foreground">
                  No workflows yet. Create one and drop in the work you already run.
                </p>
              ) : null}
              {workflows.length > 0 && shownWorkflows.length === 0 ? (
                <p className="p-2 text-xs text-muted-foreground">
                  No workflow is called anything like that.
                </p>
              ) : null}

              <div className="max-h-[218px] space-y-1 overflow-y-auto overflow-x-hidden">
                {shownWorkflows.map((w) => (
                  <div
                    key={w.id}
                    className={cn(
                      "group/star flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs",
                      selectedId === w.id && "border-primary bg-primary/5",
                    )}
                  >
                    <button className="min-w-0 flex-1 text-left" onClick={() => void pick(w.id)}>
                      <span className="block truncate font-medium">{w.name}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {w.schedule === "cron" ? w.cron_expr : w.schedule}
                        {w.last_run_at
                          ? ` · ${formatDistanceToNow(new Date(w.last_run_at), { addSuffix: true })}`
                          : " · never run"}
                      </span>
                      {/* FOUND IN R184: the status outlived the graph it vouched for. */}
                      {w.changed_since_last_run && (
                        <span
                          className="block truncate text-[10px] text-amber-600 dark:text-amber-400"
                          title="The steps changed after this run: the next run executes something this status never checked."
                        >
                          changed since this run
                        </span>
                      )}
                    </button>
                    {w.last_run_status ? (
                      <Badge
                        variant={w.last_run_status === "failed" ? "destructive" : "outline"}
                        className="shrink-0 text-[9px]"
                      >
                        {w.last_run_status}
                      </Badge>
                    ) : null}
                    <StarButton
                      kind="workflow"
                      id={w.id}
                      name={w.name}
                      quiet="collapse"
                      className="h-6 w-6"
                    />
                    <button
                      aria-label={`Delete workflow ${w.name}`}
                      title="Delete workflow"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => void removeWorkflow(w)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {selected ? (
              <div className="flex min-h-0 flex-1 flex-col border-t pt-2">
                <p className="shrink-0 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Add a step
                </p>
                <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                  <WorkflowPalette onAdd={addNode} />
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Centre: the graph. Stacked (narrow), it takes most of a window
            of its own; side by side, the row's height. */}
        <div className="flex h-[max(24rem,70dvh)] min-h-0 flex-col gap-2 lg:h-auto">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Workflow name"
                  className="h-8 w-52 font-medium"
                  value={settings.name}
                  onChange={(e) => setSettings((s) => ({ ...s, name: e.target.value }))}
                />
                <Badge variant="outline" className="text-[10px]">
                  {settings.schedule === "cron" ? settings.cronExpr || "cron" : settings.schedule}
                </Badge>
                {settings.hasToken ? (
                  <Badge variant="secondary" className="gap-1 text-[10px]">
                    <KeyRound className="h-3 w-3" /> API
                  </Badge>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings2 className="mr-1 h-3.5 w-3.5" /> Settings
                </Button>
                <div className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={running}
                    onClick={() => {
                      if (declared.length) {
                        setRunParams(
                          Object.fromEntries(declared.map((p) => [p.name, p.default ?? ""])),
                        );
                        setRunOpen(true);
                      } else {
                        void startRun({});
                      }
                    }}
                  >
                    {running ? (
                      <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="mr-1 h-3.5 w-3.5" />
                    )}
                    Run now
                  </Button>
                  {stale && (
                    <span
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs"
                      title="This workflow was changed in another tab or session, so Save did not write over it."
                      data-testid="workflow-stale"
                    >
                      Changed elsewhere, not saved
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-xs"
                        disabled={saving}
                        onClick={() => setLoadNonce((n) => n + 1)}
                      >
                        Reload
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-xs"
                        disabled={saving}
                        onClick={() => void save(true)}
                      >
                        Overwrite with mine
                      </Button>
                    </span>
                  )}
                  {unsaved && (
                    <span
                      className="text-xs text-amber-600 dark:text-amber-400"
                      title="Save to keep them. Run now runs the saved version."
                      data-testid="workflow-unsaved"
                    >
                      Unsaved changes
                    </span>
                  )}
                  <Button size="sm" disabled={saving} onClick={() => void save()}>
                    {saving ? (
                      <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="mr-1 h-3.5 w-3.5" />
                    )}
                    Save
                  </Button>
                </div>
              </div>

              {undeclared.length ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Used but not declared: {undeclared.join(", ")}. Add them under Settings →
                  Parameters, or they stay as written.
                </p>
              ) : null}

              <WorkflowCanvas
                graph={graph}
                onChange={setGraph}
                selectedId={nodeId}
                onSelect={setNodeId}
                states={statesByNode}
                showingRun={openRun?.run.state ?? null}
                placeNewStep={placeNewStep}
              />
            </>
          ) : (
            <Card className="flex flex-1 items-center justify-center">
              <CardContent className="py-16 text-center text-sm text-muted-foreground">
                Pick a workflow, or create one.
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right: the step, and the runs. */}
        <Card className="min-h-0 overflow-y-auto">
          <CardContent className="p-3">
            <Tabs defaultValue="step">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="step" className="text-xs">
                  Step
                </TabsTrigger>
                <TabsTrigger value="runs" className="text-xs">
                  Runs
                </TabsTrigger>
              </TabsList>

              <TabsContent value="step" className="mt-3">
                {node ? (
                  <StepInspector
                    node={node}
                    candidates={candidates}
                    params={graph.params ?? []}
                    hasParents={parentsOf(graph, node.id).length > 0}
                    onChange={patchNode}
                    onDelete={() => {
                      setGraph((g) => ({
                        ...g,
                        nodes: g.nodes.filter((n) => n.id !== node.id),
                        edges: g.edges.filter((e) => e.from !== node.id && e.to !== node.id),
                      }));
                      setNodeId(null);
                    }}
                  />
                ) : (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Add a step from the palette, then drag from its right edge to another
                    step&apos;s left edge to say &ldquo;after&rdquo;. Double-click an arrow to
                    remove it. A step with two arrows into it waits for both, unless you change its
                    trigger rule.
                  </p>
                )}
              </TabsContent>

              <TabsContent value="runs" className="mt-3 space-y-2">
                {runs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No runs yet.</p>
                ) : null}
                {runs.map((r) => (
                  <button
                    aria-pressed={openRun?.run.id === r.id}
                    key={r.id}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-[11px]",
                      openRun?.run.id === r.id && "border-primary bg-primary/5",
                    )}
                    onClick={() =>
                      void runGetFn({ data: { accessToken: token, runId: r.id } }).then((res) => {
                        if (res.ok) setOpenRun({ run: res.run, nodes: res.nodes });
                        else toast.error(res.error);
                      })
                    }
                  >
                    <Badge
                      variant={
                        r.state === "failed"
                          ? "destructive"
                          : r.state === "succeeded"
                            ? "default"
                            : "outline"
                      }
                      className="text-[9px]"
                    >
                      {r.state}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {formatDistanceToNow(new Date(r.started_at), { addSuffix: true })} ·{" "}
                      {r.trigger === "alert"
                        ? alertRunLine(r.trigger_detail as Parameters<typeof alertRunLine>[0])
                        : TRIGGER_LABEL[normalizeTrigger(r.trigger) ?? "manual"]}
                    </span>
                  </button>
                ))}

                {openRun ? (
                  <RunDetail
                    detail={openRun}
                    getToken={() => tokenRef.current}
                    onCancel={async () => {
                      const res = await cancelFn({
                        data: { accessToken: token, runId: openRun.run.id },
                      });
                      if (!res.ok) return toast.error(res.error);
                      toast.success("Run cancelled");
                      const again = await runGetFn({
                        data: { accessToken: token, runId: openRun.run.id },
                      });
                      if (again.ok) setOpenRun({ run: again.run, nodes: again.nodes });
                      if (selectedId) void loadRuns(selectedId);
                      void reload();
                    }}
                    onRerun={async (fromFailed) => {
                      const res = await rerunFn({
                        data: { accessToken: token, runId: openRun.run.id, fromFailed },
                      });
                      if (!res.ok) return toast.error(res.error);
                      toast.success(fromFailed ? "Re-running the failed steps" : "Re-running");
                      const detail = await runGetFn({
                        data: { accessToken: token, runId: res.runId },
                      });
                      if (detail.ok) setOpenRun({ run: detail.run, nodes: detail.nodes });
                      if (selectedId) void loadRuns(selectedId);
                    }}
                  />
                ) : null}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New workflow</DialogTitle>
            <DialogDescription>
              A workflow orchestrates work you already have. Nothing new runs here — it decides
              when, and records what happened as one run instead of several.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input
              aria-label="Name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nightly load and retrain"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!newName.trim()) return toast.error("Give the workflow a name");
                if (!(await mayDiscard("Creating a workflow opens it in their place."))) return;
                const res = await createFn({
                  data: { accessToken: token, name: newName.trim() },
                });
                if (!res.ok) return toast.error(res.error);
                setCreateOpen(false);
                setNewName("");
                await reload();
                setSelectedId(res.id);
                void recordOpened("workflow", res.id);
              }}
            >
              Create workflow
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        setSettings={setSettings}
        params={declared}
        onParamsChange={(params) => setGraph((g) => ({ ...g, params }))}
        models={candidates.mlModels}
        suggestedModels={modelsInGraph(graph, candidates.mlSchedules)}
        mintedToken={mintedToken}
        workflowId={selectedId}
        onRotate={async () => {
          if (!selectedId) return;
          const res = await rotateFn({ data: { accessToken: token, id: selectedId } });
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          setMintedToken(res.token);
          setSettings((s) => ({ ...s, hasToken: true }));
          void reload();
        }}
        onRevoke={async () => {
          if (!selectedId) return;
          const res = await revokeFn({ data: { accessToken: token, id: selectedId } });
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          setMintedToken(null);
          setSettings((s) => ({ ...s, hasToken: false }));
          toast.success("Token revoked");
          void reload();
        }}
      />

      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Run with parameters</DialogTitle>
            <DialogDescription>
              These are pinned onto the run, so what it used stays readable after the defaults
              change.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {declared.map((p) => (
              <div key={p.name} className="space-y-1">
                <Label className="text-xs">
                  {p.name}
                  {p.description ? (
                    <span className="pl-1 font-normal text-muted-foreground">
                      — {p.description}
                    </span>
                  ) : null}
                </Label>
                <Input
                  aria-label={p.name}
                  className="h-8 text-xs"
                  value={runParams[p.name] ?? ""}
                  onChange={(e) => setRunParams((prev) => ({ ...prev, [p.name]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRunOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setRunOpen(false);
                void startRun(runParams);
              }}
            >
              Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WorkflowCanvas({
  graph,
  onChange,
  selectedId,
  onSelect,
  states,
  showingRun,
  placeNewStep,
}: {
  graph: WorkflowGraph;
  onChange: (g: WorkflowGraph) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  states: Record<string, { state: WorkflowNodeState; attempt: number }>;
  showingRun: string | null;
  /** Set here, read by the palette: where a clicked step should go. */
  placeNewStep: RefObject<(() => { x: number; y: number } | null) | null>;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  // The middle of the visible canvas, in canvas coordinates, so pan and
  // zoom are counted; null until React Flow is ready.
  const areaRef = useRef<HTMLDivElement | null>(null);
  const flowRef = useRef<ReactFlowInstance | null>(null);
  useEffect(() => {
    placeNewStep.current = () => {
      const area = areaRef.current?.getBoundingClientRect();
      const flow = flowRef.current;
      return area && flow ? clickedNodeCornerInView(area, flow) : null;
    };
    return () => {
      placeNewStep.current = null;
    };
  }, [placeNewStep]);

  // Node state lives here and the graph is synced FROM it, because ReactFlow
  // stores measured dimensions on the node objects and rebuilding them every
  // render throws those away — the same reason the ETL canvas does it.
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]);
  useEffect(() => {
    setFlowNodes((prev) =>
      graph.nodes.map((n) => {
        const old = prev.find((f) => f.id === n.id);
        return {
          ...(old ?? {}),
          id: n.id,
          type: "workflow",
          position: { x: n.x ?? old?.position?.x ?? 100, y: n.y ?? old?.position?.y ?? 100 },
          data: { node: n, state: states[n.id]?.state, attempt: states[n.id]?.attempt },
          selected: n.id === selectedId,
        } as FlowNode;
      }),
    );
  }, [graph.nodes, selectedId, states]);

  const edgeId = (e: WorkflowEdge) => `${e.from}>${e.to}>${e.branch ?? ""}`;

  const flowEdges: FlowEdge[] = useMemo(
    () =>
      graph.edges.map((e) => ({
        id: edgeId(e),
        source: e.from,
        target: e.to,
        animated: true,
        label: e.branch ? e.branch : undefined,
        labelBgPadding: [4, 2] as [number, number],
        style: e.branch
          ? { stroke: e.branch === "true" ? "#22c55e" : "#f43f5e", strokeWidth: 2 }
          : undefined,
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
      onChange({
        ...graph,
        nodes: graph.nodes
          .filter((n) => !removed.has(n.id))
          .map((n) => {
            const m = moved.find((c) => c.id === n.id);
            return m?.position ? { ...n, x: m.position.x, y: m.position.y } : n;
          }),
        edges: graph.edges.filter((e) => !removed.has(e.from) && !removed.has(e.to)),
      });
    },
    [graph, onChange],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = new Set(
        changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id),
      );
      if (!removed.size) return;
      onChange({ ...graph, edges: graph.edges.filter((e) => !removed.has(edgeId(e))) });
    },
    [graph, onChange],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      const from = graph.nodes.find((n) => n.id === c.source);
      // A condition's arrows carry a side. The first one out is the true
      // branch and the second the false one, which is the order somebody
      // draws them in and saves a second click.
      const existing = graph.edges.filter((e) => e.from === c.source);
      const branch =
        from?.kind === "condition"
          ? existing.some((e) => e.branch === "true")
            ? ("false" as const)
            : ("true" as const)
          : undefined;
      if (
        graph.edges.some((e) => e.from === c.source && e.to === c.target && e.branch === branch)
      ) {
        return;
      }
      const next: WorkflowEdge[] = [...graph.edges, { from: c.source, to: c.target, branch }];
      // ONLY the cycle check here. FOUND FROM THE UI: this ran the whole
      // validator, so drawing an arrow was refused because some unrelated
      // step further up the canvas had not been filled in yet — which is
      // exactly the order people build a graph in. A cycle is different: it
      // is caused by THIS arrow, and the arrow is under the cursor now and
      // will not be later.
      if (!topoOrder({ ...graph, edges: next })) {
        toast.error("These steps would form a loop, so the workflow could never finish");
        return;
      }
      onChange({ ...graph, edges: next });
    },
    [graph, onChange],
  );

  return (
    <div ref={areaRef} className="relative min-h-0 flex-1 overflow-hidden rounded-lg border">
      <ReactFlow
        onInit={(instance) => {
          flowRef.current = instance;
        }}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, n) => onSelect(n.id)}
        onPaneClick={() => onSelect(null)}
        onEdgeDoubleClick={(_, edge) =>
          onChange({ ...graph, edges: graph.edges.filter((e) => edgeId(e) !== edge.id) })
        }
        deleteKeyCode={["Backspace", "Delete"]}
        fitView
        proOptions={{ hideAttribution: true }}
        colorMode={isDark ? "dark" : "light"}
      >
        <Background gap={16} />
        <Controls showInteractive={false} />
        {graph.nodes.length > 6 ? <MiniMap pannable zoomable className="!bg-card" /> : null}
      </ReactFlow>
      {showingRun ? (
        <Badge variant="outline" className="absolute right-2 top-2 z-10 bg-card text-[10px]">
          Showing run · {showingRun}
        </Badge>
      ) : null}
      {graph.nodes.length === 0 ? (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
          Pick a step from the palette to begin.
        </p>
      ) : null}
    </div>
  );
}

function SettingsDialog({
  open,
  onOpenChange,
  settings,
  setSettings,
  params,
  onParamsChange,
  models,
  suggestedModels,
  mintedToken,
  workflowId,
  onRotate,
  onRevoke,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  settings: {
    schedule: string;
    cronExpr: string;
    timezone: string;
    overlap: string;
    notifyOn: string;
    timeoutMinutes: number;
    isActive: boolean;
    hasToken: boolean;
    name: string;
    alertTrigger: AlertTrigger | null;
    alertLast: AlertNote | null;
    feedTrigger: FeedTrigger | null;
    feedLast: FeedNote | null;
  };
  setSettings: React.Dispatch<React.SetStateAction<typeof settings>>;
  params: WorkflowParam[];
  onParamsChange: (p: WorkflowParam[]) => void;
  models: WorkflowCandidates["mlModels"];
  suggestedModels: string[];
  mintedToken: string | null;
  workflowId: string | null;
  onRotate: () => Promise<void>;
  onRevoke: () => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Workflow settings</DialogTitle>
          <DialogDescription>
            When it runs, what it takes as input, and who can start it from outside.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Schedule</Label>
              <Select
                value={settings.schedule}
                onValueChange={(v) => setSettings((s) => ({ ...s, schedule: v }))}
              >
                <SelectTrigger aria-label="Schedule" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Manual</SelectItem>
                  <SelectItem value="hourly">Hourly</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="cron">Cron expression</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-end gap-2 pb-1 text-xs">
              <Switch
                checked={settings.isActive}
                onCheckedChange={(v) => setSettings((s) => ({ ...s, isActive: v }))}
              />
              Active
            </label>
          </div>

          {settings.schedule === "cron" ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Expression</Label>
                <Input
                  aria-label="Expression"
                  className="h-8 font-mono text-xs"
                  placeholder="0 7 * * 1-5"
                  value={settings.cronExpr}
                  onChange={(e) => setSettings((s) => ({ ...s, cronExpr: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Timezone</Label>
                <Input
                  aria-label="Timezone"
                  className="h-8 text-xs"
                  placeholder="Europe/London"
                  value={settings.timezone}
                  onChange={(e) => setSettings((s) => ({ ...s, timezone: e.target.value }))}
                />
              </div>
            </div>
          ) : null}

          {/* R596: stored, offered in workflow files and the API, and until
              now neither shown here nor read by the scheduler. */}
          {settings.schedule !== "manual" ? (
            <div className="space-y-1">
              <Label className="text-xs">If the last run is still going when it is due</Label>
              <Select
                value={settings.overlap === "queue" ? "queue" : "skip"}
                onValueChange={(v) => setSettings((s) => ({ ...s, overlap: v }))}
              >
                <SelectTrigger
                  aria-label="If the last run is still going when it is due"
                  className="h-8 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="skip">{WORKFLOW_OVERLAP_LABEL.skip}</SelectItem>
                  <SelectItem value="queue">{WORKFLOW_OVERLAP_LABEL.queue}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {settings.overlap === "queue"
                  ? "It waits, and starts within a minute of the run finishing. Starts that come due meanwhile are folded into that one."
                  : "That start is dropped, and the next one comes at its usual time."}{" "}
                Two runs of one workflow never overlap either way.
              </p>
            </div>
          ) : null}

          <AlertTriggerFields
            value={settings.alertTrigger}
            onChange={(alertTrigger) => setSettings((s) => ({ ...s, alertTrigger }))}
            models={models}
            suggested={suggestedModels}
            last={settings.alertLast}
          />

          <FeedTriggerFields
            value={settings.feedTrigger}
            onChange={(feedTrigger) => setSettings((s) => ({ ...s, feedTrigger }))}
            last={settings.feedLast}
          />

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Notify me</Label>
              <Select
                value={settings.notifyOn}
                onValueChange={(v) => setSettings((s) => ({ ...s, notifyOn: v }))}
              >
                <SelectTrigger aria-label="Notify me" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="never">Never</SelectItem>
                  <SelectItem value="failure">When a run fails</SelectItem>
                  <SelectItem value="always">Every run</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Give up after (minutes)</Label>
              <Input
                aria-label="Give up after (minutes)"
                className="h-8 text-xs"
                type="number"
                min={1}
                value={settings.timeoutMinutes}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    timeoutMinutes: Math.max(1, Number(e.target.value) || 720),
                  }))
                }
              />
            </div>
          </div>

          <div className="space-y-1 border-t pt-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs">Parameters</Label>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-6 text-[11px]"
                onClick={() => onParamsChange([...params, { name: `param_${params.length + 1}` }])}
              >
                <Plus className="mr-1 h-3 w-3" /> Add
              </Button>
            </div>
            {params.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                None. A declared parameter can be filled at run time and used as{" "}
                <code>{"{{ params.name }}"}</code> in a SQL statement, an HTTP request, a condition
                or a notification.
              </p>
            ) : null}
            {params.map((p, i) => (
              <div key={i} className="flex gap-1">
                <Input
                  aria-label={`Parameter ${i + 1} name`}
                  className="h-7 w-32 font-mono text-[11px]"
                  value={p.name}
                  onChange={(e) =>
                    onParamsChange(
                      params.map((x, j) => (i === j ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  aria-label={`Default for ${p.name}`}
                  className="h-7 flex-1 text-[11px]"
                  placeholder="default"
                  value={p.default ?? ""}
                  onChange={(e) =>
                    onParamsChange(
                      params.map((x, j) => (i === j ? { ...x, default: e.target.value } : x)),
                    )
                  }
                />
                <button
                  className="px-1 text-muted-foreground hover:text-destructive"
                  aria-label={p.name ? `Remove the parameter ${p.name}` : "Remove this parameter"}
                  title="Remove"
                  onClick={() => onParamsChange(params.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>

          <div className="space-y-1 border-t pt-2">
            <Label className="text-xs">Start it from outside</Label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              A bearer token for <code>POST /api/workflows/run</code>. Shown once — it is stored as
              a hash, so a lost token is rotated rather than recovered.
            </p>
            {mintedToken ? (
              <Textarea
                aria-label="Bearer token"
                readOnly
                rows={2}
                className="font-mono text-[11px]"
                value={mintedToken}
                onFocus={(e) => e.currentTarget.select()}
              />
            ) : null}
            {mintedToken && workflowId ? (
              <Textarea
                aria-label="Example request"
                readOnly
                rows={4}
                className="font-mono text-[10px]"
                value={`curl -X POST "$APP_ORIGIN/api/workflows/run" \\\n  -H "Authorization: Bearer ${mintedToken}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"workflow_id":"${workflowId}"}'`}
              />
            ) : null}
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => void onRotate()}>
                <KeyRound className="mr-1 h-3.5 w-3.5" />
                {settings.hasToken ? "Rotate token" : "Create token"}
              </Button>
              {settings.hasToken ? (
                <Button size="sm" variant="ghost" onClick={() => void onRevoke()}>
                  Revoke
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RunDetail({
  detail,
  getToken,
  onCancel,
  onRerun,
}: {
  detail: { run: WorkflowRunDto; nodes: WorkflowNodeRunDto[] };
  getToken: () => string;
  onCancel: () => void;
  onRerun: (fromFailed: boolean) => void;
}) {
  const failed = detail.nodes.some((n) => n.state === "failed");
  return (
    <div className="space-y-1 border-t pt-2">
      <div className="flex flex-wrap items-center gap-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          This run
        </p>
        {detail.run.state === "running" ? (
          <Button size="sm" variant="ghost" className="ml-auto h-6 text-[11px]" onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <div className="ml-auto flex gap-1">
            {failed ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 text-[11px]"
                onClick={() => onRerun(true)}
              >
                <RotateCcw className="mr-1 h-3 w-3" /> From failed
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[11px]"
              onClick={() => onRerun(false)}
            >
              <RotateCcw className="mr-1 h-3 w-3" /> Re-run
            </Button>
          </div>
        )}
      </div>
      {detail.nodes.map((n) => {
        const style = STATE_STYLE[n.state as WorkflowNodeState] ?? STATE_STYLE.pending;
        const Icon = style.icon;
        const kind = KIND_STYLE[n.kind as WorkflowNodeKind];
        const KindIcon = kind?.icon;
        const output = n.output as Record<string, unknown> | null;
        const link = stepRunLink(n.kind as WorkflowNodeKind, n.target_run_id, output);
        return (
          <div key={n.id} className="rounded-md border px-2 py-1 text-[11px]">
            <div className="flex items-center gap-1.5">
              {KindIcon ? (
                <span className={cn("rounded p-0.5", kind.chip)}>
                  <KindIcon className="h-3 w-3" />
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate font-medium">{n.label}</span>
              {n.attempt > 1 ? (
                <Badge variant="outline" className="text-[9px]">
                  try {n.attempt}
                </Badge>
              ) : null}
              {n.branch ? (
                <Badge variant="secondary" className="text-[9px]">
                  {n.branch}
                </Badge>
              ) : null}
              <Icon className={cn("h-3 w-3", n.state === "running" && "animate-spin")} />
            </div>
            {output && Object.keys(output).length ? (
              <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                {Object.entries(output)
                  // A url that is the link below is not repeated as text.
                  .filter(([k]) => !(link?.external && k === "url"))
                  .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                  .join("  ")}
              </p>
            ) : null}
            {n.error ? <p className="mt-0.5 text-destructive">{n.error}</p> : null}
            {n.kind === "notebook" && n.target_run_id ? (
              <NotebookRunLogsButton
                sessionId={String(n.target_run_id)}
                stepLabel={n.label}
                getToken={getToken}
              />
            ) : null}
            {link ? (
              <a
                href={link.href}
                className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-primary hover:underline"
                title={`Run ${n.target_run_id}`}
                {...(link.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              >
                <ExternalLink className="h-2.5 w-2.5" />
                {link.label}
                <span className="font-mono opacity-60">
                  {String(n.target_run_id)
                    .replace(/^(retrain|batch_predict):/, "")
                    .replace(/^kubeflow:[0-9a-f-]{36}:/i, "")
                    .slice(0, 8)}
                </span>
              </a>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
