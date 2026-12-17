// ML Models — the registry. Every model the user owns or was granted, with
// its production version's headline metric, what it predicts from, and
// whether something is training right now.
import { FavouritesFilter } from "@/components/FavouritesFilter";

import { useFavouritesFilter } from "@/hooks/use-favourites-filter";

import { PageHeader } from "@/components/PageHeader";

import {
  Chip as ListChip,
  ListTable,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { StarButton } from "@/components/StarButton";

import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";

import { useServerFn } from "@tanstack/react-start";

import { useCallback, useEffect, useMemo, useState } from "react";

import { Brain, Plus, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import { EmptyState } from "@/components/ui/empty-state";

import { useAuth } from "@/hooks/use-auth";

import { cn } from "@/lib/utils";

import { mlListModels, type MlModelSummary } from "@/utils/ml.functions";

import {
  ML_PRIMARY_METRIC,
  ML_TASK_LABEL,
  ML_TASKS,
  type MlSource,
  type MlTask,
} from "@/utils/ml/types";

import { Chip, StageChip, TaskBadge } from "@/components/ml/mlUi";

import {
  JOB_STATUS_STYLE,
  fmtMetric,
  metricLabel,
  metricTone,
  relTime,
} from "@/components/ml/mlFormat";

export const Route = createFileRoute("/_authenticated/ml")({
  component: MlPage,
  // Experiments and Feature views were tabs here, linked as ?tab= (R527);
  // they are pages of their own in Data science now (R538), and an old link
  // lands on them.
  validateSearch: (s: Record<string, unknown>): { tab?: "experiments" | "features" } =>
    s.tab === "experiments" || s.tab === "features" ? { tab: s.tab } : {},
  beforeLoad: ({ search }) => {
    if (search.tab === "experiments") throw redirect({ to: "/ml/experiments" });
    if (search.tab === "features") throw redirect({ to: "/ml/features" });
  },
  head: () => ({
    meta: [
      { title: "ML Models — AgentSwarms" },
      {
        name: "description",
        content:
          "Train, register and govern classification, regression and forecasting models on your lakehouse data.",
      },
    ],
  }),
});

type ListResult = Awaited<ReturnType<typeof mlListModels>>;

/** What a model predicts, in a few words. */
function predicts(model: MlModelSummary): string {
  return model.task === "recommendation"
    ? `${model.item_column} for ${model.user_column}`
    : model.task === "clustering"
      ? "groups of rows"
      : model.task === "anomaly"
        ? "unusual rows"
        : (model.target_column ?? "");
}

function MlPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const navigate = useNavigate();
  const listFn = useServerFn(mlListModels);
  const [data, setData] = useState<ListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [task, setTask] = useState<"all" | MlTask>("all");

  const reload = useCallback(async () => {
    if (!token) return;
    try {
      setError(null);
      setData(await listFn({ data: { access_token: token } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token, listFn]);
  useEffect(() => {
    void reload();
  }, [reload]);
  // A model that is training changes on its own; keep the list honest.
  useEffect(() => {
    if (!data?.models.some((m) => m.live_job)) return;
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [data, reload]);

  const models = data?.models ?? null;
  const favourites = useFavouritesFilter(
    "ml_model",
    (models ?? []).map((m) => m.id),
  );
  const matched = useMemo(() => {
    if (!models) return [];
    const needle = q.trim().toLowerCase();
    return models.filter((m) => {
      if (task !== "all" && m.task !== task) return false;
      if (!needle) return true;
      const src = m.source as MlSource;
      return (
        m.name.toLowerCase().includes(needle) ||
        `${src.schema}.${src.table}`.toLowerCase().includes(needle) ||
        (m.target_column ?? m.item_column ?? "").toLowerCase().includes(needle)
      );
    });
  }, [models, q, task]);
  const filtered = matched.filter((m) => favourites.keep(m.id));

  const modelColumns: ListColumn<MlModelSummary>[] = [
    {
      id: "name",
      header: "Name",
      // No width: the name takes what the fixed columns leave.
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (m) => {
        const src = m.source as MlSource;
        return (
          <NameCell
            icon={<Brain />}
            name={m.name}
            description={`${src.schema}.${src.table} → ${predicts(m)}`}
            badge={m.shared ? <ListChip>Shared with you</ListChip> : null}
            link={(children) => (
              <Link
                to="/ml/$modelId"
                params={{ modelId: m.id }}
                className="min-w-0 truncate"
                aria-label={`Open ${m.name}`}
              >
                {children}
              </Link>
            )}
          />
        );
      },
    },
    {
      id: "task",
      header: "Task",
      width: "8.5rem",
      hideBelow: "md",
      sort: (a, b) => a.task.localeCompare(b.task),
      cell: (m) => <TaskBadge task={m.task} />,
    },
    {
      id: "score",
      header: "Score",
      width: "7.5rem",
      hideBelow: "sm",
      cell: (m) => {
        const v = m.production ?? m.latest;
        const primary = ML_PRIMARY_METRIC[m.task as MlTask];
        const value = v ? ((v.metrics as Record<string, number | null>)?.[primary] ?? null) : null;
        if (!v) return <span className="text-muted-foreground">No version yet</span>;
        return (
          // The figure over its measure: side by side they ran into the stage
          // column at 800px (seen on 8080).
          <span className="flex flex-col leading-tight">
            <span
              className={cn(
                "font-medium tabular-nums",
                metricTone(primary, value) === "good"
                  ? "text-emerald-700 dark:text-emerald-400"
                  : metricTone(primary, value) === "bad"
                    ? "text-red-600 dark:text-red-400"
                    : "",
              )}
            >
              {m.live_job && !value ? "…" : fmtMetric(primary, value)}
            </span>
            <span className="text-[11px] text-muted-foreground">{metricLabel(primary)}</span>
          </span>
        );
      },
    },
    {
      id: "stage",
      header: "Stage",
      width: "7.5rem",
      cell: (m) => {
        const v = m.production ?? m.latest;
        return m.live_job ? (
          <Chip label="training" style={JOB_STATUS_STYLE.running} pulse />
        ) : v ? (
          <span className="flex flex-col items-start gap-0.5">
            <StageChip stage={v.stage} status={v.status} />
            <span className="text-[11px] text-muted-foreground">v{v.version}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    },
    {
      id: "updated",
      header: "Updated",
      width: "7.5rem",
      hideBelow: "lg",
      sort: (a, b) => a.updated_at.localeCompare(b.updated_at),
      cell: (m) => (
        <span
          className="text-muted-foreground"
          title={`${m.versions_count} version${m.versions_count === 1 ? "" : "s"}`}
        >
          {relTime(m.updated_at)}
        </span>
      ),
    },
  ];

  const stats = useMemo(() => {
    if (!models) return null;
    return {
      total: models.length,
      production: models.filter((m) => m.production).length,
      training: models.filter((m) => m.live_job).length,
      shared: models.filter((m) => m.shared).length,
    };
  }, [models]);

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="ML Models"
        description="Train models on lakehouse tables without code, and promote the version agents and dashboards should predict with."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh
            </Button>
            <Button size="sm" asChild>
              <Link to="/ml/new">
                <Plus className="mr-1.5 h-4 w-4" /> Train a model
              </Link>
            </Button>
          </>
        }
      />

      <ListToolbar
        search={q}
        onSearch={setQ}
        placeholder="Search by name, table or target"
        filters={
          <>
            <Select value={task} onValueChange={(v) => setTask(v as "all" | MlTask)}>
              <SelectTrigger aria-label="Task" className="h-10 w-[170px] bg-card shadow-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All tasks</SelectItem>
                {ML_TASKS.map((t) => (
                  <SelectItem key={t} value={t}>
                    {ML_TASK_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FavouritesFilter filter={favourites} />
          </>
        }
      />

      {data === null && error !== null ? (
        <Card>
          <CardContent className="space-y-3 p-6">
            <p className="text-sm font-medium">Could not load models</p>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : data === null ? (
        <ListTable
          label="ML models"
          rows={[]}
          columns={modelColumns}
          rowKey={(m) => m.id}
          loading
          empty={null}
        />
      ) : !data.enabled ? (
        <Card>
          <CardContent className="space-y-2 p-6">
            <p className="text-sm font-medium">
              The lakehouse isn&apos;t configured on this deployment
            </p>
            <p className="text-sm text-muted-foreground">
              Models train on lakehouse tables. Set <code>LAKEHOUSE_CATALOG_URL</code> and{" "}
              <code>LAKEHOUSE_DATA_URL</code>, then come back — see the Lakehouse page in the docs.
            </p>
          </CardContent>
        </Card>
      ) : models !== null && models.length === 0 ? (
        <EmptyState
          icon={Brain}
          title="No models yet"
          description="Pick a lakehouse table, choose the column to predict, and the trainer finds the best model under a time budget. Every version keeps its metrics, its training snapshot and a passport."
          action={
            <Button asChild>
              <Link to="/ml/new">
                <Plus className="mr-1.5 h-4 w-4" /> Train your first model
              </Link>
            </Button>
          }
        />
      ) : (
        <ListTable
          label="ML models"
          rows={filtered}
          columns={modelColumns}
          rowKey={(m) => m.id}
          empty={null}
          noMatch={<p className="text-center text-sm text-muted-foreground">No models match.</p>}
          footer={
            stats
              ? `${filtered.length} of ${stats.total} ${stats.total === 1 ? "model" : "models"} · ${stats.production} in production${stats.training ? ` · ${stats.training} training now` : ""}${stats.shared ? ` · ${stats.shared} shared with you` : ""}`
              : null
          }
          actions={(m) => <StarButton kind="ml_model" id={m.id} name={m.name} />}
        />
      )}
    </div>
  );
}
