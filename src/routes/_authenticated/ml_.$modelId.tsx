// One model: what it predicts, how well, from what, and every version and
// job it has had. Polls while a job is live so training is watched, not
// waited for.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import * as Recharts from "recharts";
import {
  ArrowLeft,
  Copy,
  FileClock,
  Loader2,
  Play,
  RefreshCw,
  ScrollText,
  Share2,
  Trash2,
  XCircle,
  KeyRound,
  FileText,
  Info,
} from "lucide-react";
import { StarButton } from "@/components/StarButton";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { confirmAsk, promptAsk } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { cn } from "@/lib/utils";
import {
  mlCancelJob,
  mlDeleteModel,
  mlGetModel,
  mlPendingPromotions,
  mlPromoteVersion,
  mlTrainVersion,
  mlUpdateModel,
  type MlModelDetail,
} from "@/utils/ml.functions";
import type { MlJobRow, MlVersionRow } from "@/utils/ml/access.server";
import {
  ML_COUNT_METRICS,
  ML_JOB_LIVE,
  ML_PRIMARY_METRIC,
  ML_TUNINGS,
  ML_TUNING_LABEL,
  type MlTuning,
  type MlFeatureImportance,
  type MlFeatureSchemaEntry,
  type MlForecastPoint,
  type MlHistoryPoint,
  type MlLeaderboardRow,
  type MlSource,
  type MlTask,
  type MlClusterProfile,
  ML_PERIOD_PLURAL,
  forecastSeriesOf,
} from "@/utils/ml/types";
import { JobStatusChip, MetricTile, StageChip, TaskBadge } from "@/components/ml/mlUi";
import {
  fmtDuration,
  fmtInt,
  fmtMetric,
  metricDirection,
  metricLabel,
  metricTone,
  relTime,
} from "@/components/ml/mlFormat";
import { AccuracyPanel } from "@/components/ml/AccuracyPanel";
import { CalibrationPanel } from "@/components/ml/CalibrationPanel";
import { SelectionEvidence } from "@/components/ml/SelectionEvidence";
import { FairnessPanel } from "@/components/ml/FairnessPanel";
import { PromotionGate } from "@/components/ml/PromotionGate";
import { PredictionsPanel } from "@/components/ml/PredictionsPanel";
import { MlApiKeysDialog } from "@/components/ml/MlApiKeysDialog";
import { ModelCardDialog } from "@/components/ml/ModelCardDialog";
import { DeploymentPanel } from "@/components/ml/DeploymentPanel";
import { ModelFeatureView } from "@/components/ml/FeatureViewsPanel";
import { SchedulesPanel } from "@/components/ml/SchedulesPanel";
import { AlertPipelinesCard } from "@/components/ml/AlertPipelinesCard";
import { LiveTrafficCard } from "@/components/ml/LiveTrafficCard";
import { DriftHistoryCard } from "@/components/ml/DriftHistoryCard";
import { ModelLineageCard } from "@/components/ml/ModelLineageCard";
import { MlflowExportButton, MlflowImport } from "@/components/ml/MlflowControls";
import { MlflowTrackingStrip, MlflowVersionCell } from "@/components/ml/MlflowTracking";
import { parseModelTracking } from "@/lib/mlflowTracking";
import { MLFLOW_TASKS, importedFlavor, importedSkops } from "@/lib/mlflowTasks";
import { gpuLine, gpuReportOf } from "@/lib/mlGpu";
import { driversLine, type DriversMeta } from "@/lib/mlForecastDrivers";

// React 19's stricter JSX typing rejects recharts' class components — cast via any.
/* eslint-disable @typescript-eslint/no-explicit-any */
const ResponsiveContainer = Recharts.ResponsiveContainer as any;
const BarChart = Recharts.BarChart as any;
const Bar = Recharts.Bar as any;
const XAxis = Recharts.XAxis as any;
const YAxis = Recharts.YAxis as any;
const Tooltip = Recharts.Tooltip as any;
const ComposedChart = Recharts.ComposedChart as any;
const Line = Recharts.Line as any;
const CartesianGrid = Recharts.CartesianGrid as any;
const Legend = Recharts.Legend as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const MODEL_TABS = [
  "overview",
  "versions",
  "predictions",
  "accuracy",
  "jobs",
  "automation",
] as const;
type ModelTabName = (typeof MODEL_TABS)[number];

export const Route = createFileRoute("/_authenticated/ml_/$modelId")({
  component: ModelPage,
  // Model serving and ML operations link straight to the tab that holds a
  // row's detail (R538): ?tab=automation for an endpoint, jobs for a job.
  validateSearch: (s: Record<string, unknown>): { tab?: ModelTabName } =>
    MODEL_TABS.includes(s.tab as ModelTabName) ? { tab: s.tab as ModelTabName } : {},
  head: () => ({ meta: [{ title: "Model — AgentSwarms" }] }),
});

const LIVE = new Set<string>(ML_JOB_LIVE);

/** One row shaped like the production version's features, for the curl example. */
function exampleRowFor(
  model: { production_version_id: string | null; user_column: string | null; task: string },
  versions: MlVersionRow[],
): Record<string, unknown> {
  const prod = versions.find((v) => v.id === model.production_version_id);
  const schema = (prod?.feature_schema ?? []) as MlFeatureSchemaEntry[];
  const row: Record<string, unknown> = {};
  for (const e of schema) {
    if (e.role !== "feature") continue;
    row[e.name] =
      e.dtype === "numeric"
        ? (e.median ?? 0)
        : e.dtype === "boolean"
          ? true
          : e.dtype === "datetime"
            ? new Date().toISOString().slice(0, 10)
            : (e.categories?.[0] ?? "");
  }
  if (model.task === "recommendation" && model.user_column && !(model.user_column in row)) {
    row[model.user_column] = "";
  }
  return row;
}

function ModelPage() {
  const { modelId } = Route.useParams();
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const navigate = useNavigate();
  const getFn = useServerFn(mlGetModel);
  const trainFn = useServerFn(mlTrainVersion);
  const cancelFn = useServerFn(mlCancelJob);
  const promoteFn = useServerFn(mlPromoteVersion);
  // Whether this model's promotions need a second signature. Read here rather
  // than passed down, because the CONFIRM DIALOG has to say the right thing —
  // the button's own copy is where a gate is first visible.
  const pendingFn = useServerFn(mlPendingPromotions);
  const [gated, setGated] = useState(false);
  const [gateNonce, setGateNonce] = useState(0);
  useEffect(() => {
    let live = true;
    void pendingFn({ data: { access_token: token, model_id: modelId } })
      .then((r) => {
        if (live) setGated(r.approvers.length > 0);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pendingFn, token, modelId, gateNonce]);
  const updateFn = useServerFn(mlUpdateModel);
  const deleteFn = useServerFn(mlDeleteModel);

  const [detail, setDetail] = useState<MlModelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = Route.useSearch();
  const [tab, setTab] = useState<string>(search.tab ?? "overview");
  const [trainOpen, setTrainOpen] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [compare, setCompare] = useState<Set<string>>(new Set());
  const [notesOpen, setNotesOpen] = useState<Set<string>>(new Set());
  const [budget, setBudget] = useState<number | "">("");
  const [maxRows, setMaxRows] = useState<number | "">("");
  const [tuning, setTuning] = useState<MlTuning>("none");
  // Forecasting (R526): a retrain may project a different number of periods.
  const [horizon, setHorizon] = useState<number | "">("");
  const [busy, setBusy] = useState(false);
  const [logsFor, setLogsFor] = useState<MlJobRow | null>(null);

  const reload = useCallback(async () => {
    if (!token) return;
    try {
      setError(null);
      setDetail(await getFn({ data: { access_token: token, model_id: modelId } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token, getFn, modelId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useRecordOpened("ml_model", detail?.model.id);
  const liveJob = detail?.jobs.find((j) => LIVE.has(j.status)) ?? null;
  useEffect(() => {
    if (!liveJob) return;
    const t = setInterval(() => void reload(), 4000);
    return () => clearInterval(t);
  }, [liveJob, reload]);

  const focus = useMemo(() => {
    if (!detail) return null;
    const prod = detail.versions.find((v) => v.id === detail.model.production_version_id);
    return prod ?? detail.versions.find((v) => v.status === "ready") ?? detail.versions[0] ?? null;
  }, [detail]);

  const startTraining = async () => {
    setBusy(true);
    try {
      const r = await trainFn({
        data: {
          access_token: token,
          model_id: modelId,
          time_budget_minutes: budget === "" ? undefined : Number(budget),
          max_rows: maxRows === "" ? undefined : Number(maxRows),
          tuning,
          horizon: horizon === "" ? undefined : Number(horizon),
        },
      });
      if (!r.ok) toast.error(r.error);
      else {
        toast.success("Training started");
        setTrainOpen(false);
        setTab("overview");
      }
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const promote = async (
    v: MlVersionRow,
    stage: "production" | "staging" | "archived" | "candidate",
  ) => {
    // When a gate is on, this button ASKS. Saying "switch to it immediately"
    // and then raising a request would be a small lie told at the exact moment
    // somebody is deciding whether to press.
    const label =
      stage === "production"
        ? gated
          ? `Ask for v${v.version} to go into production? It keeps serving what it serves now until an approver agrees.`
          : `Promote v${v.version} to production? Agents and dashboards using this model switch to it immediately.`
        : stage === "archived"
          ? `Archive v${v.version}? It stays in the registry with its metrics and passport but is no longer offered.`
          : null;
    if (
      label &&
      !(await confirmAsk({
        title: label,
        actionLabel: stage === "production" ? (gated ? "Ask for approval" : "Promote") : "Archive",
      }))
    )
      return;
    const r = await promoteFn({ data: { access_token: token, version_id: v.id, stage } });
    if (!r.ok) toast.error(r.error);
    else if (r.pending)
      toast.success(`Asked for v${v.version}`, {
        description: "It goes into production when an approver agrees, and not before.",
      });
    else
      toast.success(
        stage === "production" ? `v${v.version} is now in production` : `v${v.version} → ${stage}`,
      );
    await reload();
  };

  const rename = async () => {
    if (!detail) return;
    const name = await promptAsk({
      title: "Rename model",
      input: { defaultValue: detail.model.name, required: true },
      actionLabel: "Rename",
    });
    if (!name || name === detail.model.name) return;
    const r = await updateFn({ data: { access_token: token, model_id: modelId, name } });
    if (!r.ok) toast.error(r.error);
    await reload();
  };

  const remove = async () => {
    if (!detail) return;
    if (
      !(await confirmAsk({
        title: `Delete "${detail.model.name}"?`,
        body: "Every version, its metrics and its training jobs are removed, and anything predicting with this model stops. This cannot be undone.",
        actionLabel: "Delete model",
      }))
    )
      return;
    await deleteFn({ data: { access_token: token, model_id: modelId } });
    toast.success("Model deleted");
    void navigate({ to: "/ml" });
  };

  const cancel = async (job: MlJobRow) => {
    if (!(await confirmAsk({ title: `Cancel this training job? The version stays as cancelled.` })))
      return;
    await cancelFn({ data: { access_token: token, job_id: job.id } });
    await reload();
  };

  if (detail === null && error !== null) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="space-y-3 p-6">
            <p className="text-sm font-medium">Could not load this model</p>
            <p className="text-sm text-muted-foreground">{error}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" asChild>
                <Link to="/ml">All models</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }
  if (detail === null) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96" />
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  const { model, shared, versions, jobs, jobs_truncated, limits } = detail;
  const src = model.source as MlSource;
  const task = model.task as MlTask;
  const primary = ML_PRIMARY_METRIC[task];

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/ml"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" /> ML Models
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold leading-7 tracking-[-0.012em]">
              {model.name}
            </h1>
            <StarButton kind="ml_model" id={model.id} name={model.name} />
            <TaskBadge task={model.task} />
            {focus ? <StageChip stage={focus.stage} status={focus.status} /> : null}
            {shared ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Share2 className="h-3 w-3" /> shared with you
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {model.task === "recommendation" ? (
              <>
                Recommends <span className="font-medium text-foreground">{model.item_column}</span>{" "}
                to <span className="font-medium text-foreground">{model.user_column}</span>{" "}
                from{" "}
              </>
            ) : model.task === "clustering" ? (
              <>Groups the rows of </>
            ) : model.task === "anomaly" ? (
              <>Flags unusual rows in </>
            ) : (
              <>
                Predicts <span className="font-medium text-foreground">{model.target_column}</span>{" "}
                from{" "}
              </>
            )}
            <span className="font-medium text-foreground">
              {src.schema}.{src.table}
            </span>
            {model.description ? ` — ${model.description}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!versions.some((v) => v.status === "ready")}
            onClick={() => setCardOpen(true)}
          >
            <FileText className="mr-1.5 h-3.5 w-3.5" /> Model card
          </Button>
          {!shared ? (
            <>
              <Button variant="outline" size="sm" onClick={() => void rename()}>
                Rename
              </Button>
              <Button variant="outline" size="sm" onClick={() => setApiOpen(true)}>
                <KeyRound className="mr-1.5 h-3.5 w-3.5" /> Publish as API
              </Button>
              <Button size="sm" disabled={Boolean(liveJob)} onClick={() => setTrainOpen(true)}>
                <Play className="mr-1.5 h-3.5 w-3.5" /> Train new version
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-red-600 hover:text-red-600"
                onClick={() => void remove()}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {!shared ? (
        <MlApiKeysDialog
          open={apiOpen}
          onOpenChange={setApiOpen}
          modelId={model.id}
          token={token}
          exampleRow={exampleRowFor(model, versions)}
        />
      ) : null}

      <ModelCardDialog
        open={cardOpen}
        onOpenChange={setCardOpen}
        token={token}
        modelId={model.id}
        modelName={model.name}
        versionId={focus?.status === "ready" ? focus.id : undefined}
      />

      {liveJob ? (
        <LiveJobBanner job={liveJob} onCancel={shared ? undefined : () => void cancel(liveJob)} />
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="versions">Versions ({versions.length})</TabsTrigger>
          <TabsTrigger value="predictions">Predictions</TabsTrigger>
          <TabsTrigger value="accuracy">Accuracy</TabsTrigger>
          {/* "20+" when the model has more jobs than the newest twenty listed:
              the count used to be the length of a capped list. */}
          <TabsTrigger value="jobs">
            Jobs ({jobs_truncated ? `${jobs.length}+` : jobs.length})
          </TabsTrigger>
          <TabsTrigger value="automation">Automation</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-4">
          {!focus || focus.status !== "ready" ? (
            <Card>
              <CardContent className="p-6 text-sm text-muted-foreground">
                {liveJob
                  ? "The first version is training. Metrics appear here the moment it finishes."
                  : focus?.status === "failed"
                    ? "The last training run failed — see the Jobs tab for the error, then train a new version."
                    : "No trained version yet."}
              </CardContent>
            </Card>
          ) : (
            <VersionOverview version={focus} task={task} primary={primary} model={model} />
          )}
          <ModelLineageCard modelId={modelId} token={token} />
        </TabsContent>

        <TabsContent value="versions" className="mt-4 space-y-4">
          <PromotionGate
            token={token}
            modelId={model.id}
            shared={shared}
            onChanged={() => setGateNonce((n) => n + 1)}
          />
          {compare.size >= 2 ? (
            <CompareVersions
              versions={versions.filter((v) => compare.has(v.id))}
              primary={primary}
              onClear={() => setCompare(new Set())}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              Tick two or more trained versions to compare them side by side.
            </p>
          )}
          {!shared && (MLFLOW_TASKS as readonly string[]).includes(model.task) ? (
            <MlflowImport
              token={token}
              modelId={model.id}
              onStarted={() => {
                void reload();
                setTab("jobs");
              }}
            />
          ) : null}
          {!shared && (MLFLOW_TASKS as readonly string[]).includes(model.task) ? (
            <MlflowTrackingStrip
              token={token}
              model={model}
              versions={versions}
              productionVersionId={model.production_version_id}
              onChanged={() => void reload()}
            />
          ) : null}
          <div className="overflow-hidden rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs">
                <tr>
                  <th className="w-8 px-3 py-2"></th>
                  <th className="px-3 py-2 font-medium">Version</th>
                  <th className="px-3 py-2 font-medium">State</th>
                  <th className="px-3 py-2 font-medium">Algorithm</th>
                  <th className="px-3 py-2 text-right font-medium">{metricLabel(primary)}</th>
                  <th className="px-3 py-2 text-right font-medium">Rows</th>
                  <th className="px-3 py-2 font-medium">Trained</th>
                  <th className="px-3 py-2 font-medium">Snapshot</th>
                  <th className="px-3 py-2 font-medium">Notes</th>
                  {!shared ? <th className="px-3 py-2 text-right font-medium">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => {
                  const value = (v.metrics as Record<string, number | null>)?.[primary] ?? null;
                  const notes = (v.warnings ?? []) as string[];
                  return (
                    <Fragment key={v.id}>
                      <tr className={cn("border-t", v.id === focus?.id && "bg-primary/5")}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Compare v${v.version}`}
                            disabled={v.status !== "ready"}
                            checked={compare.has(v.id)}
                            onChange={(e) =>
                              setCompare((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(v.id);
                                else next.delete(v.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2 font-medium">v{v.version}</td>
                        <td className="px-3 py-2">
                          <StageChip stage={v.stage} status={v.status} />
                        </td>
                        <td className="px-3 py-2">{v.algorithm ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {fmtMetric(primary, value)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {importedFlavor(v.config) ? "—" : fmtInt(v.training_rows)}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {v.trained_at ? relTime(v.trained_at) : "—"}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {v.training_snapshot_id ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          {notes.length ? (
                            <button
                              type="button"
                              className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                              aria-expanded={notesOpen.has(v.id)}
                              onClick={() =>
                                setNotesOpen((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(v.id)) next.delete(v.id);
                                  else next.add(v.id);
                                  return next;
                                })
                              }
                            >
                              {notes.length} {notes.length === 1 ? "note" : "notes"}
                            </button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        {!shared ? (
                          <td className="px-3 py-2 text-right">
                            {/* Two rows at most: the stage buttons, then the icons
                                (R534 UI test: the cell took three lines; the buttons still wrap
                                where the table is narrow, rather than being cut off). */}
                            <div className="flex flex-col items-end gap-1">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {v.status === "ready" && v.stage !== "production" ? (
                                  <Button
                                    aria-label={`Promote version ${v.version}`}
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void promote(v, "production")}
                                  >
                                    Promote
                                  </Button>
                                ) : null}
                                {v.status === "ready" &&
                                v.stage !== "archived" &&
                                v.stage !== "production" ? (
                                  <Button
                                    aria-label={`Archive version ${v.version}`}
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void promote(v, "archived")}
                                  >
                                    Archive
                                  </Button>
                                ) : null}
                                {v.status === "ready" && v.stage === "archived" ? (
                                  <Button
                                    aria-label={`Restore version ${v.version}`}
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void promote(v, "candidate")}
                                  >
                                    Restore
                                  </Button>
                                ) : null}
                              </div>
                              {(MLFLOW_TASKS as readonly string[]).includes(model.task) ? (
                                <span className="inline-flex items-center whitespace-nowrap">
                                  {v.status === "ready" && v.artifact_uri ? (
                                    <MlflowExportButton
                                      token={token}
                                      modelId={model.id}
                                      versionId={v.id}
                                      version={v.version}
                                    />
                                  ) : null}
                                  <MlflowVersionCell
                                    token={token}
                                    modelId={model.id}
                                    version={v}
                                    canSend={
                                      !shared &&
                                      Boolean(parseModelTracking(model.tracking)?.enabled)
                                    }
                                    onChanged={() => void reload()}
                                  />
                                </span>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                      {notesOpen.has(v.id) ? (
                        <tr className="border-t bg-amber-500/5">
                          <td colSpan={shared ? 9 : 10} className="px-3 py-2">
                            <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
                              {notes.map((w, i) => (
                                <li key={i}>{w}</li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="predictions" className="mt-4 space-y-4">
          {/* The summary before the runs: what online requests look like now
              (R545). The owner's only: it sums every caller's requests. */}
          {!shared ? <LiveTrafficCard token={token} modelId={model.id} /> : null}
          {/* The same measure over time (R548), batch runs and daily live traffic. */}
          {!shared ? <DriftHistoryCard token={token} modelId={model.id} /> : null}
          <PredictionsPanel token={token} model={model} versions={versions} shared={shared} />
        </TabsContent>

        {/* Next to Predictions rather than inside Automation: what the model
            SAID and whether it was RIGHT are read together, and separating
            them is how a drift badge gets mistaken for an accuracy report. */}
        <TabsContent value="accuracy" className="mt-4 space-y-6">
          <AccuracyPanel token={token} modelId={model.id} task={model.task} shared={shared} />
          {/* Between the two: both of the questions around it assume the
              confidence number is a probability, and for a tree ensemble it
              usually is not. Asking that here is what makes the answers above
              and below mean what they appear to mean. */}
          <CalibrationPanel token={token} modelId={model.id} task={model.task} shared={shared} />
          {/* Beneath, not beside: "is it right" is the question people ask
              first, and "is it right for everyone" is the one they forget. */}
          <FairnessPanel token={token} modelId={model.id} task={model.task} shared={shared} />
        </TabsContent>

        <TabsContent value="automation" className="mt-4 space-y-4">
          {/* Serving first: whether the endpoint is up changes what every
              prediction costs, which is the thing a reader wants before they
              think about when it retrains. */}
          {/* What the model needs as INPUT comes before how it is served:
              a key is a different contract from a row, and the panel below
              only makes sense once that is settled. */}
          <ModelFeatureView
            token={token}
            modelId={model.id}
            featureViewId={(model as { feature_view_id?: string | null }).feature_view_id ?? null}
            shared={shared}
          />
          <DeploymentPanel
            token={token}
            modelId={model.id}
            task={model.task}
            shared={shared}
            hasReadyVersion={versions.some((v) => v.status === "ready")}
            versions={versions}
          />
          <SchedulesPanel token={token} modelId={model.id} task={model.task} shared={shared} />
          {/* What acts on this model's alerts (R544): its owner's workflows only. */}
          {!shared ? <AlertPipelinesCard token={token} modelId={model.id} /> : null}
        </TabsContent>

        <TabsContent value="jobs" className="mt-4">
          <div className="overflow-hidden rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs">
                <tr>
                  <th className="px-3 py-2 font-medium">Started</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Duration</th>
                  <th className="px-3 py-2 font-medium">Outcome</th>
                  <th className="px-3 py-2 text-right font-medium">Logs</th>
                </tr>
              </thead>
              <tbody>
                {jobs.length === 0 ? (
                  <tr>
                    <td className="px-3 py-6 text-center text-muted-foreground" colSpan={5}>
                      No jobs yet.
                    </td>
                  </tr>
                ) : (
                  jobs.map((j) => {
                    const r = j.result as {
                      algorithm?: string;
                      primary_metric?: string;
                      metrics?: Record<string, number | null>;
                    } | null;
                    return (
                      <tr key={j.id} className="border-t">
                        <td className="px-3 py-2 text-muted-foreground">{relTime(j.created_at)}</td>
                        <td className="px-3 py-2">
                          <JobStatusChip status={j.status} />
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          {fmtDuration(j.started_at, j.finished_at)}
                        </td>
                        <td className="max-w-md px-3 py-2">
                          {j.error ? (
                            <span className="text-red-600 dark:text-red-400">
                              {j.error.slice(0, 200)}
                            </span>
                          ) : r?.algorithm && j.trigger === "import" ? (
                            // An import has no score of its own (R533).
                            <span>Imported from MLflow · {r.algorithm}</span>
                          ) : r?.algorithm ? (
                            <span>
                              {r.algorithm} · {metricLabel(r.primary_metric ?? "")}{" "}
                              {fmtMetric(
                                r.primary_metric ?? "",
                                r.metrics?.[r.primary_metric ?? ""],
                              )}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            aria-label={`View logs of the run from ${relTime(j.created_at)}`}
                            size="sm"
                            variant="ghost"
                            onClick={() => setLogsFor(j)}
                          >
                            <ScrollText className="mr-1 h-3.5 w-3.5" /> View
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {jobs_truncated ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                The newest {jobs.length} jobs. Older jobs exist and are not listed here.
              </p>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={trainOpen} onOpenChange={setTrainOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Train a new version</DialogTitle>
            <DialogDescription>
              Reads {src.schema}.{src.table} as of the current snapshot and trains v
              {(versions[0]?.version ?? 0) + 1}. The version you promote stays in production until
              you switch.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Time budget (minutes)</Label>
              <Input
                aria-label="Time budget (minutes)"
                type="number"
                min={1}
                placeholder={String(limits.train_time_budget_minutes)}
                value={budget}
                onChange={(e) => setBudget(e.target.value === "" ? "" : Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Max training rows</Label>
              <Input
                aria-label="Max training rows"
                type="number"
                min={100}
                placeholder={String(limits.train_max_rows)}
                value={maxRows}
                onChange={(e) => setMaxRows(e.target.value === "" ? "" : Number(e.target.value))}
              />
            </div>
            {model.task === "forecast" && (
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Periods ahead</Label>
                <Input
                  aria-label="Periods ahead"
                  type="number"
                  min={1}
                  max={1000}
                  placeholder={String(model.horizon ?? 12)}
                  value={horizon}
                  onChange={(e) =>
                    setHorizon(
                      e.target.value === ""
                        ? ""
                        : Math.min(1000, Math.max(1, Number(e.target.value))),
                    )
                  }
                />
                <p className="text-[11px] text-muted-foreground">
                  Leave blank to keep {model.horizon ?? 12}. A new number applies to this version
                  and the ones after it.
                </p>
              </div>
            )}
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Hyperparameter tuning</Label>
              <select
                aria-label="Hyperparameter tuning"
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                value={tuning}
                onChange={(e) => setTuning(e.target.value as MlTuning)}
              >
                {ML_TUNINGS.map((t) => (
                  <option key={t} value={t}>
                    {ML_TUNING_LABEL[t]}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground">
                Uses the model&apos;s saved data preparation. Tuning searches the two best
                candidates while at least 40% of the budget remains.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTrainOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void startTraining()}>
              {busy ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="mr-1.5 h-3.5 w-3.5" />
              )}
              Train
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={logsFor !== null} onOpenChange={(o) => !o && setLogsFor(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {logsFor?.trigger === "import" ? "Import log" : "Training logs"}
            </DialogTitle>
            <DialogDescription>
              {logsFor
                ? `${logsFor.status} · started ${relTime(logsFor.started_at ?? logsFor.created_at)}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 font-mono text-[11px] leading-relaxed">
            {[
              logsFor?.logs,
              logsFor?.error && !logsFor.logs?.includes(logsFor.error)
                ? `\n===== error =====\n${logsFor.error}`
                : "",
            ]
              .filter(Boolean)
              .join("\n") || "No output was captured."}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LiveJobBanner({ job, onCancel }: { job: MlJobRow; onCancel?: () => void }) {
  const tail = (job.logs ?? "").split("\n").filter(Boolean).slice(-6);
  return (
    <Card className="border-blue-500/30 bg-blue-500/5">
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            <span className="font-medium">Training in progress</span>
            <JobStatusChip status={job.status} />
            <span className="text-muted-foreground">
              {fmtDuration(job.started_at ?? job.created_at)}
            </span>
          </div>
          {onCancel ? (
            <Button size="sm" variant="outline" onClick={onCancel}>
              <XCircle className="mr-1 h-3.5 w-3.5" /> Cancel
            </Button>
          ) : null}
        </div>
        {tail.length ? (
          <pre className="max-h-32 overflow-auto rounded-md bg-background/60 p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {tail.join("\n")}
          </pre>
        ) : (
          <p className="text-xs text-muted-foreground">Starting the sandbox…</p>
        )}
      </CardContent>
    </Card>
  );
}

function VersionOverview({
  version,
  task,
  primary,
  model,
}: {
  version: MlVersionRow;
  task: MlTask;
  primary: string;
  model: MlModelDetail["model"];
}) {
  const metrics = (version.metrics ?? {}) as Record<
    string,
    number | null | { labels: string[]; matrix: number[][] }
  >;
  const scalar = Object.entries(metrics).filter(([, v]) => typeof v === "number" || v === null) as [
    string,
    number | null,
  ][];
  const ordered = [
    ...scalar.filter(([k]) => k === primary),
    // Counts, not scores: the leaderboard says how many windows (R526).
    ...scalar.filter(([k]) => k !== primary && !ML_COUNT_METRICS.has(k)),
  ].slice(0, 6);
  const cm = metrics.confusion_matrix as { labels: string[]; matrix: number[][] } | undefined;
  const clusters = (Array.isArray(metrics.clusters) ? metrics.clusters : []) as MlClusterProfile[];
  const importance = (version.feature_importance ?? []) as MlFeatureImportance[];
  const schema = (version.feature_schema ?? []) as MlFeatureSchemaEntry[];
  const leaderboard = (version.leaderboard ?? []) as MlLeaderboardRow[];
  const warnings = (version.warnings ?? []) as string[];
  const forecast = version.forecast as {
    points: MlForecastPoint[];
    history: MlHistoryPoint[];
    meta?: { period?: string; aggregation?: string; periods?: number; last_period?: string } | null;
  } | null;
  const usedFeatures = schema.filter((e) => e.role === "feature");
  // Clustering and anomaly detection have no held-out score to separate from a
  // selection score — there is no target to be right about — so the evidence
  // card would be describing a split that did not happen.
  const selected = task === "classification" || task === "regression";
  // Trained somewhere else: nothing was selected or held out here, so the
  // selection evidence and the leaderboard would describe runs that never
  // happened (the evidence card even said it was "trained before selection
  // and reporting were separated"; found in the R533 UI test).
  const imported = importedFlavor(version.config);
  const skopsTrusted = importedSkops(version.config);
  const gpu = gpuReportOf(version.config);

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {ordered.map(([k, v]) => (
          <MetricTile
            key={k}
            label={metricLabel(k)}
            value={fmtMetric(k, v)}
            hint={
              k === primary
                ? k === "anomaly_rate"
                  ? "primary · share of rows flagged"
                  : `primary · ${metricDirection(k)} is better`
                : undefined
            }
            tone={k === primary ? metricTone(k, v) : undefined}
          />
        ))}
      </div>

      {/* Directly under the tiles, because the tiles are the claim and this is
          the evidence for it. A score read without its spread invites a
          precision nobody measured. */}
      {imported ? (
        <Card className="border-dashed">
          <CardContent className="flex items-start gap-2 py-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Imported from MLflow ({imported}): it was trained somewhere else, so it has no
              leaderboard or held-out score here. The Accuracy tab checks its answers against real
              outcomes as they arrive.
              {skopsTrusted ? (
                <>
                  {" "}
                  Saved as skops, so it was opened type by type rather than unpickled:{" "}
                  {skopsTrusted.length === 0
                    ? "it needed none beyond the types skops trusts itself."
                    : `beyond the types skops trusts itself, this platform checked and admitted ${skopsTrusted.join(", ")}.`}
                </>
              ) : null}
            </span>
          </CardContent>
        </Card>
      ) : selected ? (
        <SelectionEvidence metrics={version.metrics} />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {task === "forecast" && forecast ? <ForecastCard forecast={forecast} /> : null}

        {clusters.length ? (
          <Card className="lg:col-span-2">
            <CardContent className="p-4">
              <p className="text-sm font-medium">Groups</p>
              <p className="mb-3 text-xs text-muted-foreground">
                Every group's size and its typical row: the mean of each number, the most common
                category.
              </p>
              <ClusterProfiles rows={clusters} />
            </CardContent>
          </Card>
        ) : null}

        {importance.length ? (
          <Card>
            <CardContent className="p-4">
              <p className="text-sm font-medium">What the model relies on</p>
              <p className="mb-3 text-xs text-muted-foreground">
                Permutation importance on the holdout set: how much the score drops when a column is
                shuffled.
              </p>
              <ImportanceChart rows={importance.slice(0, 15)} />
            </CardContent>
          </Card>
        ) : null}

        {cm ? (
          <Card>
            <CardContent className="p-4">
              <p className="text-sm font-medium">Confusion matrix</p>
              <p className="mb-3 text-xs text-muted-foreground">
                Rows are the truth, columns the prediction.
              </p>
              <ConfusionMatrix labels={cm.labels} matrix={cm.matrix} />
            </CardContent>
          </Card>
        ) : null}

        {imported ? null : (
          <Card>
            <CardContent className="p-4">
              <p className="text-sm font-medium">Leaderboard</p>
              <p className="mb-3 text-xs text-muted-foreground">
                {typeof metrics.backtest_windows === "number"
                  ? `Every candidate tried, scored over the same ${metrics.backtest_windows} backtest window${metrics.backtest_windows === 1 ? "" : "s"} of the most recent periods.`
                  : "Every candidate tried, scored on the same holdout."}
              </p>
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Algorithm</th>
                    <th className="py-1 text-right font-medium">
                      {leaderboard[0] ? metricLabel(leaderboard[0].metric) : "Score"}
                    </th>
                    <th className="py-1 text-right font-medium">Fit</th>
                    <th className="py-1 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((r) => (
                    <tr
                      key={r.algorithm}
                      className={cn("border-t", r.algorithm === version.algorithm && "font-medium")}
                    >
                      <td className="py-1">
                        {r.algorithm}
                        {r.device ? (
                          <span
                            className="ml-1.5 rounded border px-1 py-px text-[10px] font-normal uppercase tracking-wide text-muted-foreground"
                            title={
                              r.device === "gpu"
                                ? "Trained on the sandbox's GPU"
                                : "A GPU candidate that trained on the CPU"
                            }
                          >
                            {r.device}
                          </span>
                        ) : null}
                        {r.algorithm === version.algorithm ? " ★" : ""}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {fmtMetric(r.metric, r.value)}
                      </td>
                      <td className="py-1 text-right tabular-nums">
                        {r.fit_seconds ? `${r.fit_seconds}s` : "—"}
                      </td>
                      <td className="py-1 text-right text-muted-foreground">
                        {r.status}
                        {r.note ? ` · ${r.note}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="space-y-2 p-4 text-sm">
            <p className="font-medium">Lineage</p>
            <Detail k="Algorithm" v={version.algorithm ?? "—"} />
            {imported ? (
              <Detail k="Imported from" v={`MLflow (${imported})`} />
            ) : (
              <Detail
                k="Trained on"
                v={`${fmtInt(version.training_rows)} rows${version.training_sampled ? ` (sampled from ${fmtInt(version.training_total_rows)})` : ""}`}
              />
            )}
            {gpu ? <Detail k="GPU" v={gpuLine(gpu)} /> : null}
            <Detail
              k="Features"
              v={
                task === "forecast"
                  ? `${model.time_column} → ${model.target_column}`
                  : task === "recommendation"
                    ? `${model.user_column} × ${model.item_column}`
                    : `${usedFeatures.length} columns`
              }
            />
            <Detail
              k="Lakehouse snapshot"
              v={
                version.training_snapshot_id ? String(version.training_snapshot_id) : "not recorded"
              }
            />
            <Detail
              k="Decision id"
              v={
                version.decision_id ? (
                  <span className="inline-flex items-center gap-1 font-mono text-xs">
                    {version.decision_id.slice(0, 8)}…
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground"
                      aria-label="Copy the decision id"
                      title="Copy"
                      onClick={() => {
                        void navigator.clipboard?.writeText(version.decision_id ?? "");
                        toast.success("Decision id copied");
                      }}
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <Link
                      to="/traces"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      <FileClock className="h-3 w-3" /> audit
                    </Link>
                  </span>
                ) : (
                  "—"
                )
              }
            />
            <Detail
              k="Artifact"
              v={
                version.artifact_sha256
                  ? `sha256 ${version.artifact_sha256.slice(0, 12)}… · ${fmtInt(version.artifact_bytes)} bytes`
                  : "—"
              }
            />
            <Detail
              k={imported ? "Imported" : "Trained"}
              v={version.trained_at ? new Date(version.trained_at).toLocaleString() : "—"}
            />
            {warnings.length ? (
              <ul className="mt-2 space-y-1 rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Detail({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs text-muted-foreground">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

function ImportanceChart({ rows }: { rows: MlFeatureImportance[] }) {
  const data = rows.map((r) => ({ feature: r.feature, importance: Math.max(0, r.importance) }));
  return (
    <div style={{ height: Math.max(160, data.length * 24) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="feature" width={140} tick={{ fontSize: 11 }} />
          <Tooltip formatter={(v: number) => v.toFixed(4)} />
          <Bar dataKey="importance" fill="var(--chart-1)" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * The forecast, the total or one series (R526). A model with a series column
 * stored one projection per series beside the total; the picker shows each
 * with its own method and backtest error.
 */
function ForecastCard({
  forecast,
}: {
  forecast: {
    points: MlForecastPoint[];
    history: MlHistoryPoint[];
    meta?:
      | ({
          period?: string;
          aggregation?: string;
          periods?: number;
          last_period?: string;
          series_column?: string | null;
          series_count?: number | null;
          backtest_windows?: number;
        } & DriversMeta)
      | null;
  };
}) {
  const series = forecastSeriesOf(forecast);
  const [picked, setPicked] = useState("");
  const one = series.find((x) => x.key === picked) ?? null;
  const points = one ? one.forecast : forecast.points;
  const history = one ? one.history : forecast.history;
  const meta = forecast.meta;
  const unit = meta?.period ? (ML_PERIOD_PLURAL[meta.period] ?? "periods") : "periods";
  return (
    <Card className="lg:col-span-2">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-sm font-medium">Forecast</p>
          {series.length > 0 && (
            <select
              aria-label="Series to show"
              className="h-8 rounded-md border bg-background px-2 text-xs"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
            >
              <option value="">Total</option>
              {series.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.key}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          {meta?.period
            ? `${meta.aggregation === "mean" ? "Average" : "Total"} per ${meta.period}${one ? ` for ${one.key}` : ""} over ${one ? one.periods : (meta.periods ?? history.length)} ${unit} of history, projected ${points.length} ${unit} ahead from ${meta.last_period ?? "the last period"}. `
            : ""}
          {one
            ? `Its own method: ${one.algorithm.replace(/_/g, " ")}${one.rmse !== null ? `, backtest error (RMSE) ${one.rmse.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : ""}. `
            : series.length
              ? `One forecast per ${meta?.series_column ?? "series"}: ${series.length}${meta?.series_count && meta.series_count > series.length ? ` of ${meta.series_count}, the largest` : ""}. `
              : ""}
          History, the projected periods and a band from the backtest errors that widens with
          distance.
        </p>
        {/* What the known-ahead drivers were worth, for the total (R547). */}
        {!one && driversLine(meta) ? (
          <p className="mb-3 text-xs text-muted-foreground">{driversLine(meta)}</p>
        ) : null}
        <ForecastChart history={history} points={points} />
      </CardContent>
    </Card>
  );
}

function ForecastChart({
  history,
  points,
}: {
  history: MlHistoryPoint[];
  points: MlForecastPoint[];
}) {
  const data = [
    ...history.map((h) => ({ period: h.period, actual: h.y })),
    ...points.map((p) => ({ period: p.period, forecast: p.yhat, lo: p.lo, hi: p.hi })),
  ];
  return (
    <div style={{ height: 280 }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ left: 8, right: 16, top: 8, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="period" tick={{ fontSize: 10 }} minTickGap={24} />
          <YAxis tick={{ fontSize: 10 }} width={56} />
          <Tooltip />
          <Legend />
          <Line
            type="monotone"
            dataKey="actual"
            stroke="var(--chart-1)"
            dot={false}
            strokeWidth={2}
            name="actual"
          />
          <Line
            type="monotone"
            dataKey="forecast"
            stroke="var(--chart-2)"
            dot={false}
            strokeWidth={2}
            strokeDasharray="6 3"
            name="forecast"
          />
          <Line
            type="monotone"
            dataKey="hi"
            stroke="var(--chart-2)"
            dot={false}
            strokeWidth={1}
            strokeDasharray="2 3"
            legendType="none"
          />
          <Line
            type="monotone"
            dataKey="lo"
            stroke="var(--chart-2)"
            dot={false}
            strokeWidth={1}
            strokeDasharray="2 3"
            legendType="none"
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function ConfusionMatrix({ labels, matrix }: { labels: string[]; matrix: number[][] }) {
  return (
    <div className="overflow-auto">
      <table className="text-xs">
        <thead>
          <tr>
            <th className="p-1" />
            {labels.map((l) => (
              <th
                key={l}
                className="max-w-[6rem] truncate p-1 text-center font-medium text-muted-foreground"
              >
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => {
            const total = row.reduce((a, b) => a + b, 0) || 1;
            return (
              <tr key={labels[i]}>
                <th className="max-w-[6rem] truncate p-1 text-right font-medium text-muted-foreground">
                  {labels[i]}
                </th>
                {row.map((n, j) => {
                  const share = n / total;
                  return (
                    <td
                      key={j}
                      className={cn(
                        "h-8 w-12 text-center tabular-nums",
                        i === j ? "font-semibold" : "",
                      )}
                      style={{
                        background: `color-mix(in oklch, var(--chart-1) ${Math.round(share * 70)}%, transparent)`,
                      }}
                    >
                      {n}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ClusterProfiles({ rows }: { rows: MlClusterProfile[] }) {
  const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r.profile)))).slice(0, 10);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-1.5 pr-3 font-medium">Group</th>
            <th className="py-1.5 pr-3 font-medium">Rows</th>
            <th className="py-1.5 pr-3 font-medium">Share</th>
            {keys.map((k) => (
              <th key={k} className="py-1.5 pr-3 font-medium">
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.cluster} className="border-b last:border-0">
              <td className="py-1.5 pr-3 font-medium">Group {r.cluster}</td>
              <td className="py-1.5 pr-3 tabular-nums">{fmtInt(r.size)}</td>
              <td className="py-1.5 pr-3 tabular-nums">{(r.share * 100).toFixed(1)}%</td>
              {keys.map((k) => {
                const v = r.profile[k];
                return (
                  <td key={k} className="max-w-[10rem] truncate py-1.5 pr-3 tabular-nums">
                    {v === null || v === undefined
                      ? "—"
                      : typeof v === "number"
                        ? Number.isInteger(v)
                          ? fmtInt(v)
                          : v.toFixed(2)
                        : String(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Metrics of several versions side by side; the best value per row is marked. */
function CompareVersions({
  versions,
  primary,
  onClear,
}: {
  versions: MlVersionRow[];
  primary: string;
  onClear: () => void;
}) {
  const ordered = [...versions].sort((a, b) => a.version - b.version);
  const keys = Array.from(
    new Set(
      ordered.flatMap((v) =>
        Object.entries((v.metrics ?? {}) as Record<string, unknown>)
          .filter(([, val]) => typeof val === "number")
          .map(([k]) => k),
      ),
    ),
  ).filter((k) => !ML_COUNT_METRICS.has(k));
  const rows = [...keys.filter((k) => k === primary), ...keys.filter((k) => k !== primary)];
  const best = (k: string) => {
    const vals = ordered.map((v) => (v.metrics as Record<string, number | null>)?.[k] ?? null);
    const nums = vals.filter((x): x is number => typeof x === "number");
    if (!nums.length) return null;
    return metricDirection(k) === "lower" ? Math.min(...nums) : Math.max(...nums);
  };
  return (
    <Card>
      <CardContent className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Compare versions</p>
            <p className="text-xs text-muted-foreground">
              Every metric the versions share; the best value in each row is marked.
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 pr-3 font-medium"></th>
                {ordered.map((v) => (
                  <th key={v.id} className="py-1.5 pr-3 font-medium">
                    v{v.version}{" "}
                    <span className="font-normal">
                      · {v.algorithm ?? "—"} · {v.stage}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((k) => {
                const b = best(k);
                return (
                  <tr key={k} className="border-t">
                    <td className="py-1.5 pr-3 text-muted-foreground">
                      {metricLabel(k)}
                      {k === primary ? " · primary" : ""}
                    </td>
                    {ordered.map((v) => {
                      const val = (v.metrics as Record<string, number | null>)?.[k] ?? null;
                      const isBest =
                        typeof val === "number" && b !== null && val === b && ordered.length > 1;
                      return (
                        <td
                          key={v.id}
                          className={cn(
                            "py-1.5 pr-3 tabular-nums",
                            isBest && "font-semibold text-emerald-600 dark:text-emerald-400",
                          )}
                        >
                          {fmtMetric(k, val)}
                          {isBest ? " ★" : ""}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr className="border-t">
                <td className="py-1.5 pr-3 text-muted-foreground">Rows</td>
                {ordered.map((v) => (
                  <td key={v.id} className="py-1.5 pr-3 tabular-nums">
                    {importedFlavor(v.config) ? "—" : fmtInt(v.training_rows)}
                  </td>
                ))}
              </tr>
              <tr className="border-t">
                <td className="py-1.5 pr-3 text-muted-foreground">Tuning</td>
                {ordered.map((v) => (
                  <td key={v.id} className="py-1.5 pr-3">
                    {((v.config as { tuning?: string })?.tuning ?? "none") as string}
                  </td>
                ))}
              </tr>
              <tr className="border-t">
                <td className="py-1.5 pr-3 text-muted-foreground">Trained</td>
                {ordered.map((v) => (
                  <td key={v.id} className="py-1.5 pr-3 text-muted-foreground">
                    {v.trained_at ? relTime(v.trained_at) : "—"}
                  </td>
                ))}
              </tr>
              <tr className="border-t align-top">
                <td className="py-1.5 pr-3 text-muted-foreground">Warnings</td>
                {ordered.map((v) => {
                  const notes = (v.warnings ?? []) as string[];
                  return (
                    <td key={v.id} className="py-1.5 pr-3 text-xs">
                      {notes.length ? (
                        <ul className="list-disc space-y-0.5 pl-4 text-amber-700 dark:text-amber-300">
                          {notes.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-muted-foreground">none</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
