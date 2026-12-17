// Data engineering -> SQL Models: a transformation layer over the lakehouse.
//
// A model is one SELECT that may name other models with ref('name'). The page
// is built around the two questions that matter and that a list of queries
// cannot answer: what order does this build in, and what broke downstream when
// something failed.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Link, createFileRoute, useBlocker } from "@tanstack/react-router";

import { useServerFn } from "@tanstack/react-start";

import { toast } from "sonner";

import {
  AlertTriangle,
  Check,
  History,
  Loader2,
  Pause,
  Play,
  Plus,
  Table2,
  Trash2,
  X,
  ArrowLeft,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";

import { useRecordOpened } from "@/hooks/use-object-marks";

import { usePageIntent } from "@/hooks/use-page-intent";

import { announceTrashed } from "@/hooks/use-trash";

import { PageHeader } from "@/components/PageHeader";

import {
  Chip,
  ListTable,
  ListTabs,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";

import { ago, matches } from "@/lib/listFormat";

import { EmptyState } from "@/components/ui/empty-state";

import { StarButton } from "@/components/StarButton";

import { Badge } from "@/components/ui/badge";

import { Button } from "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import { Input } from "@/components/ui/input";

import { CommaListInput } from "@/components/ListFields";

import { NO_ITEMS } from "@/lib/listText";

import { Label } from "@/components/ui/label";

import { Textarea } from "@/components/ui/textarea";

import { confirmAsk } from "@/components/ui/confirm-dialog";

import { relTime } from "@/components/ml/mlFormat";

import { readPageIntent } from "@/lib/pageIntent";

import { RESTORE_HINT } from "@/lib/trash";

import { cn } from "@/lib/utils";

import {
  TEST_LABELS,
  buildPlan,
  describeTest,
  refNames,
  modelBuildState,
  keepsTable,
  validateModelName,
  type BuildState,
  type Materialization,
  type SqlModel,
  type SqlModelTest,
  type SqlModelTestKind,
} from "@/lib/sqlModels";

import {
  sqlModelDelete,
  sqlModelPreview,
  sqlModelRunsList,
  sqlModelSave,
  sqlModelToggle,
  sqlModelsBuild,
  sqlModelsList,
  type SqlModelListed,
  type SqlModelRunRow,
} from "@/utils/sqlModels.functions";

import type { ModelResult, SqlModelRow } from "@/utils/sqlModels/run.server";

import { reportFailure } from "@/lib/silentFailureNet";

export const Route = createFileRoute("/_authenticated/sql-models")({
  head: () => ({
    meta: [
      { title: "SQL Models — AgentSwarms" },
      {
        name: "description",
        content:
          "Define lakehouse tables as SQL models that reference each other, built in dependency order on a schedule, with tests that stop a broken model reaching everything downstream.",
      },
    ],
  }),
  component: SqlModelsPage,
  // `?new=1` starts a new model and `?open=<id>` opens one in the editor — how
  // search results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

const SCHEDULES = ["manual", "hourly", "daily", "weekly", "cron", "fresh"] as const;

/** How each rebuild choice reads in the select. */
const SCHEDULE_LABELS: Record<(typeof SCHEDULES)[number], string> = {
  manual: "only when asked",
  hourly: "hourly",
  daily: "daily",
  weekly: "weekly",
  cron: "cron",
  fresh: "keep fresh (when what it reads changes)",
};
type Schedule = (typeof SCHEDULES)[number];

const TEST_KINDS: SqlModelTestKind[] = [
  "not_null",
  "unique",
  "accepted_values",
  "range",
  "row_count_min",
];

const STARTER_SQL = `-- A model is one SELECT. Name another model with ref('its_name')
-- and it is built first.
select
  *
from ref('stg_orders')
where status = 'complete'
`;

type Draft = {
  id: string | null;
  name: string;
  description: string;
  schema_name: string;
  sql: string;
  materialization: Materialization;
  tests: SqlModelTest[];
  schedule: Schedule;
  cron_expr: string;
  timezone: string;
  is_active: boolean;
  /** incremental/history (SQL round 3). */
  unique_key: string[];
  updated_column: string;
  /** Held as text so a half-typed number does not save. */
  lookback_hours: string;
  fresh_within_minutes: string;
};

function emptyDraft(schema: string): Draft {
  return {
    id: null,
    name: "",
    description: "",
    schema_name: schema,
    sql: STARTER_SQL,
    materialization: "table",
    tests: [],
    schedule: "manual",
    cron_expr: "",
    timezone: "UTC",
    is_active: true,
    unique_key: [],
    updated_column: "",
    lookback_hours: "0",
    fresh_within_minutes: "15",
  };
}

function draftOf(m: SqlModelRow): Draft {
  return {
    id: m.id,
    name: m.name,
    description: m.description ?? "",
    schema_name: m.schema_name,
    sql: m.sql,
    materialization: m.materialization,
    tests: m.tests ?? [],
    schedule: m.schedule,
    cron_expr: m.cron_expr ?? "",
    timezone: m.timezone ?? "UTC",
    is_active: m.is_active,
    unique_key: m.unique_key ?? [],
    updated_column: m.updated_column ?? "",
    lookback_hours: String(m.lookback_hours ?? 0),
    fresh_within_minutes: String(m.fresh_within_minutes ?? 15),
  };
}

// Takes the STATE, not last_status: a model edited since its last build has
// a last_status of "built" that describes the previous definition, and the
// dot must not vouch for it (modelBuildState).
function StatusDot({ state, active }: { state: BuildState; active: boolean }) {
  if (!active) return <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/40" />;
  const tone =
    state === "built"
      ? "bg-emerald-500"
      : state === "failed"
        ? "bg-destructive"
        : state === "skipped" || state === "edited"
          ? "bg-amber-500"
          : "bg-muted-foreground/40";
  return (
    <span
      className={cn("h-2 w-2 shrink-0 rounded-full", tone)}
      title={state === "edited" ? "Edited since its last build" : undefined}
    />
  );
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  if (outcome === "built" || outcome === "success") {
    return <Badge className="bg-emerald-600 hover:bg-emerald-600">{outcome}</Badge>;
  }
  if (outcome === "failed" || outcome === "error")
    return <Badge variant="destructive">{outcome}</Badge>;
  if (outcome === "partial" || outcome === "skipped") {
    return <Badge className="bg-amber-600 hover:bg-amber-600">{outcome}</Badge>;
  }
  return <Badge variant="secondary">{outcome}</Badge>;
}

/**
 * The build graph as levels: everything on one row can build at the same time,
 * and a row only starts once the one above it is done. It is the plan the
 * runner actually follows, drawn — not a separate idea of the graph that could
 * disagree with it.
 */
function BuildGraph({ models, deps }: { models: SqlModelRow[]; deps: Record<string, string[]> }) {
  const levels = useMemo(() => {
    const active = models.filter((m) => m.is_active);
    const depth = new Map<string, number>();
    const of = (name: string, seen: Set<string>): number => {
      if (depth.has(name)) return depth.get(name) as number;
      if (seen.has(name)) return 0; // a cycle is refused on save; do not hang here
      seen.add(name);
      const d = (deps[name] ?? []).reduce((acc, p) => Math.max(acc, of(p, seen) + 1), 0);
      depth.set(name, d);
      return d;
    };
    const out = new Map<number, SqlModelRow[]>();
    for (const m of active) {
      const d = of(m.name, new Set());
      out.set(d, [...(out.get(d) ?? []), m]);
    }
    return [...out.entries()].sort((a, b) => a[0] - b[0]);
  }, [models, deps]);

  if (levels.length === 0) {
    return <p className="text-sm text-muted-foreground">No active models to build.</p>;
  }
  return (
    <div className="space-y-3">
      {levels.map(([depth, group]) => (
        <div key={depth} className="space-y-1">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {depth === 0 ? "Built first" : `After step ${depth}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {group.map((m) => (
              <span
                key={m.id}
                className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs"
                title={
                  (deps[m.name] ?? []).length
                    ? `reads ${(deps[m.name] ?? []).join(", ")}`
                    : "reads no other model"
                }
              >
                <StatusDot state={modelBuildState(m)} active={m.is_active} />
                {m.name}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Why a model in a build log reads the way it does, as one sentence.
 *
 * The reason and the failing tests used to render as two adjacent expressions
 * and ran together with no separator — "…failed: 1 row(s)row_count_min failed
 * (1)". A `warn` test that failed is still worth naming even when the model
 * built, so both parts stay; they are now joined.
 */
function whyLine(m: ModelResult): string {
  const parts: string[] = [];
  if (m.blocked_by) parts.push(`skipped because ${m.blocked_by} failed`);
  else if (m.error) parts.push(m.error);
  const broken = (m.tests ?? [])
    .filter((t) => t.status !== "pass")
    .map((t) => `${t.kind} ${t.status === "error" ? "could not run" : `failed (${t.failing})`}`);
  // The model-level error already names the test that failed it; only add a
  // test line when it says something the error does not.
  for (const b of broken) if (!parts.some((p) => p.includes(b.split(" ")[0]))) parts.push(b);
  return parts.join(" · ");
}

function SqlModelsPage() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const search = Route.useSearch();
  const listFn = useServerFn(sqlModelsList);
  const saveFn = useServerFn(sqlModelSave);
  const deleteFn = useServerFn(sqlModelDelete);
  const buildFn = useServerFn(sqlModelsBuild);
  const runsFn = useServerFn(sqlModelRunsList);
  const previewFn = useServerFn(sqlModelPreview);
  const toggleFn = useServerFn(sqlModelToggle);

  const [models, setModels] = useState<SqlModelListed[]>([]);
  const [schemas, setSchemas] = useState<{ name: string; writable: boolean }[]>([]);
  const [deps, setDeps] = useState<Record<string, string[]>>({});
  const [missing, setMissing] = useState<Record<string, string[]>>({});
  const [runs, setRuns] = useState<SqlModelRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  // The models and schemas have been read. `loading` cannot say this: it also
  // ends when the read fails, and a model missing from a list that never
  // arrived is not a model that is gone.
  const [listed, setListed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"editor" | "graph" | "runs">("editor");
  const [draft, setDraft] = useState<Draft | null>(null);
  // A draft is only ever opened by the reader; a new one has no id until saved.
  useRecordOpened("sql_model", draft?.id ?? null);
  // The draft as it was opened or last saved, so the editor can tell what is
  // unsaved (R275-R276, sweep 8). A new model's empty draft counts as saved
  // until something is typed into it.
  const [savedDraft, setSavedDraft] = useState<string | null>(null);
  const unsaved = draft !== null && savedDraft !== JSON.stringify(draft);
  // The fingerprint of the definition the open draft came from (R285, sweep 9).
  // Save sends it back and is refused when the stored definition has moved on.
  const fingerprintRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  /** Open a draft in the editor as the saved state. */
  const openDraft = (d: Draft | null, fingerprint: string | null = null) => {
    setDraft(d);
    setSavedDraft(d ? JSON.stringify(d) : null);
    fingerprintRef.current = fingerprint;
    setStale(false);
  };
  const [preview, setPreview] = useState<{
    columns: { name: string; type: string }[];
    rows: unknown[][];
  } | null>(null);

  const writable = useMemo(() => schemas.filter((s) => s.writable), [schemas]);

  const reload = useCallback(async () => {
    if (!token) return;
    const [l, r] = await Promise.all([
      listFn({ data: { access_token: token } }),
      runsFn({ data: { access_token: token, limit: 25 } }),
    ]);
    if (l.ok) {
      setModels(l.models);
      setSchemas(l.schemas);
      setDeps(l.deps);
      setMissing(l.missing);
      setListed(true);
    } else toast.error(l.error);
    if (r.ok) setRuns(r.runs);
    setLoading(false);
    return l.ok ? l.models : null;
  }, [listFn, runsFn, token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const [query, setQuery] = useState("");
  const shownModels = models.filter((m) => matches(query, m.name, m.schema_name, m.description));
  const modelColumns: ListColumn<SqlModelListed>[] = [
    {
      id: "name",
      header: "Name",
      width: "34%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (m) => (
        <NameCell
          icon={<Table2 />}
          name={m.name}
          description={m.description}
          badge={
            <>
              {!m.is_active ? <Chip>Paused</Chip> : null}
              {missing[m.name]?.length ? (
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                  title={`Reads ${missing[m.name].join(", ")}, which no model makes`}
                >
                  <AlertTriangle className="h-3 w-3" /> Missing ref
                </span>
              ) : null}
            </>
          }
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Open ${m.name}`}
              onClick={() => void openModel(m)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "target",
      header: "Builds into",
      width: "22%",
      hideBelow: "lg",
      cell: (m) => (
        <span className="block truncate font-mono text-xs text-muted-foreground">
          {m.schema_name}.{m.name}
        </span>
      ),
    },
    {
      id: "kind",
      header: "Kind",
      width: "12%",
      hideBelow: "md",
      cell: (m) => <Chip>{m.materialization}</Chip>,
    },
    {
      id: "built",
      header: "Last build",
      width: "9.5rem",
      sort: (a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? ""),
      cell: (m) => {
        const state = modelBuildState(m);
        // Two lines, the state then when: one line broke into four in a narrow column.
        const [what, when] =
          state === "edited"
            ? ["edited", "not built since"]
            : state === "never"
              ? ["never built", null]
              : [state, m.last_run_at ? ago(m.last_run_at) : null];
        return (
          <span className="flex items-start gap-2 text-muted-foreground">
            {/* In a flex box: the dot is a bare span, sized only as a flex item. */}
            <span className="flex h-5 items-center">
              <StatusDot state={modelBuildState(m)} active={m.is_active} />
            </span>
            <span className="min-w-0 leading-5">
              <span className="block text-foreground/80">{what}</span>
              {when ? <span className="block text-xs">{when}</span> : null}
            </span>
          </span>
        );
      },
    },
    {
      id: "rows",
      header: "Rows",
      width: "10%",
      align: "right",
      hideBelow: "sm",
      sort: (a, b) => (a.last_row_count ?? -1) - (b.last_row_count ?? -1),
      cell: (m) =>
        m.last_row_count != null && modelBuildState(m) !== "edited"
          ? m.last_row_count.toLocaleString()
          : "—",
    },
  ];
  const selected = draft?.id ? models.find((m) => m.id === draft.id) : null;
  const selectedState = selected ? modelBuildState(selected) : null;
  const draftRefs = draft ? refNames(draft.sql) : [];
  const unknownRefs = draftRefs.filter(
    (r) => !models.some((m) => m.name === r && m.id !== draft?.id),
  );

  /**
   * Ask before unsaved edits are replaced or left; true when it may go ahead.
   * FOUND IN R276: Close, another model, New model, a link and a closed tab all
   * dropped the draft without a word.
   */
  async function mayDiscard(what: string): Promise<boolean> {
    if (!unsaved) return true;
    const savedName = models.find((m) => m.id === draft?.id)?.name;
    return Boolean(
      await confirmAsk({
        title: savedName ? `Discard the changes to "${savedName}"?` : "Discard the new model?",
        // A model's changes are "them"; a new model is "it".
        body: savedName ? `They are not saved. ${what} them.` : `It is not saved. ${what} it.`,
        actionLabel: "Discard changes",
      }),
    );
  }

  useBlocker({
    shouldBlockFn: async () => !(await mayDiscard("Leaving the page drops")),
    enableBeforeUnload: unsaved,
    disabled: !unsaved,
  });

  /** Start a new model in the editor: the "New model" button, or a link. */
  async function startNew() {
    if (!(await mayDiscard("Starting a new model replaces"))) return;
    setPreview(null);
    openDraft(emptyDraft(writable[0]?.name ?? ""));
    setTab("editor");
  }

  /** Open a model in the editor: a click on it in the list, or a link. */
  async function openModel(m: SqlModelListed) {
    if (!(await mayDiscard("Opening another model replaces"))) return;
    setPreview(null);
    openDraft(draftOf(m), m.fingerprint);
    setTab("editor");
  }

  // A link here can ask for a new model or for one model to be opened
  // (src/lib/pageIntent.ts), and it can arrive while this page is already
  // open on a draft with unsaved edits. The guard above has asked about those
  // by then, because it asks before any change of address, and the reader
  // chose to drop them. So they are dropped here, once, as the request
  // arrives. Asking a second time would also stop the request being taken out
  // of the address, which is itself a change of address the guard would hold.
  const asked = search.new === 1 ? "new" : (search.open ?? null);
  useEffect(() => {
    if (asked !== null && unsaved) openDraft(null);
    // Keyed on the request alone: edits made after it arrived are not its to
    // drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // The request waits for the list: a new model starts in the first schema the
  // reader can write to, which is not known before then. It also waits while
  // there are unsaved edits, so that it never runs under the guard.
  usePageIntent(listed && !unsaved ? search : {}, {
    ready: listed,
    noun: "SQL model",
    onNew: () => {
      // With no schema to build into the button is off, and the page says why.
      if (writable.length > 0) void startNew();
    },
    onOpen: (id) => {
      const model = models.find((m) => m.id === id);
      if (!model) return false;
      if (model.id === draft?.id) setTab("editor");
      else void openModel(model);
    },
  });

  async function save(overwrite = false) {
    if (!draft) return;
    const nameError = validateModelName(draft.name);
    if (nameError) return toast.error(nameError);
    if (!draft.schema_name) return toast.error("Choose a schema to build into");
    setBusy(true);
    try {
      const res = await saveFn({
        data: {
          access_token: token,
          id: draft.id,
          name: draft.name,
          description: draft.description || null,
          schema_name: draft.schema_name,
          sql: draft.sql,
          materialization: draft.materialization,
          tests: draft.tests,
          is_active: draft.is_active,
          schedule: draft.schedule,
          cron_expr: draft.cron_expr || null,
          timezone: draft.timezone,
          unique_key: draft.unique_key,
          updated_column: draft.updated_column.trim() || null,
          lookback_hours: Number(draft.lookback_hours.trim() || "0"),
          fresh_within_minutes:
            draft.schedule === "fresh" ? Number(draft.fresh_within_minutes.trim() || "0") : null,
          // Overwriting is said in so many words: a save with neither is
          // refused, as a page opened before R285 would send (R303).
          ...(overwrite
            ? { overwrite: true as const }
            : { expected_fingerprint: fingerprintRef.current ?? undefined }),
        },
      });
      if (!res.ok) {
        if (res.stale) setStale(true);
        return toast.error(res.error);
      }
      fingerprintRef.current = res.fingerprint;
      setStale(false);
      toast.success(draft.id ? `Saved ${draft.name}` : `Created ${draft.name}`);
      await reload();
      setDraft((d) => (d ? { ...d, id: res.id } : d));
      setSavedDraft(JSON.stringify({ ...draft, id: res.id }));
    } catch (e) {
      reportFailure("save the model", e);
    } finally {
      setBusy(false);
    }
  }

  async function build(names?: string[], fullRefresh?: string[]) {
    setBusy(true);
    try {
      const res = await buildFn({
        data: { access_token: token, selected: names, full_refresh: fullRefresh },
      });
      if (!res.ok) return toast.error(res.error);
      const built = res.models.filter((m: ModelResult) => m.outcome === "built").length;
      const failed = res.models.filter((m: ModelResult) => m.outcome === "failed").length;
      const skipped = res.models.filter((m: ModelResult) => m.outcome === "skipped").length;
      if (res.status === "success") toast.success(`Built ${built} model${built === 1 ? "" : "s"}`);
      else if (res.error) toast.error(res.error);
      else {
        toast.error(`${failed} failed, ${skipped} skipped, ${built} built`, {
          description: res.models.find((m: ModelResult) => m.outcome === "failed")?.error,
        });
      }
      setTab("runs");
      await reload();
    } catch (e) {
      reportFailure("build the models", e);
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    if (!draft) return;
    setBusy(true);
    setPreview(null);
    try {
      const res = await previewFn({
        data: { access_token: token, sql: draft.sql, limit: 50 },
      });
      if (!res.ok) return toast.error(res.error);
      setPreview({ columns: res.columns, rows: res.rows as unknown[][] });
      toast.success(`${res.rows.length} row${res.rows.length === 1 ? "" : "s"}`);
    } catch (e) {
      reportFailure("run the preview", e);
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: SqlModelRow) {
    const ok = await confirmAsk({
      title: `Move “${m.name}” to the trash?`,
      body: `The definition goes; the table it built stays where it is, because a dashboard or an agent may still be reading it. Drop the table from the Lakehouse page if you want it gone. ${RESTORE_HINT}`,
      actionLabel: "Move to trash",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await deleteFn({ data: { access_token: token, id: m.id } });
      if (!res.ok) return toast.error(res.error);
      announceTrashed(m.name, res.trashId, () => void reload());
      if (res.dependants.length) {
        toast.warning(`${m.name} is still referenced`, {
          description: `${res.dependants.join(", ")} still ref it and will fail until you edit them.`,
          duration: 10000,
        });
      }
      setDraft(null);
      await reload();
    } catch (e) {
      reportFailure("delete the model", e);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(m: SqlModelRow) {
    setBusy(true);
    try {
      const res = await toggleFn({
        data: { access_token: token, id: m.id, is_active: !m.is_active },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success(m.is_active ? `Paused ${m.name}` : `Resumed ${m.name}`);
      const fresh = await reload();
      // FOUND IN R285: the open draft kept the old setting, so the next Save
      // resumed a paused model. The draft, its saved record and its
      // fingerprint take the new setting; other unsaved edits stay.
      const row = fresh?.find((x) => x.id === m.id);
      if (row && draft?.id === m.id) {
        setDraft((d) => (d ? { ...d, is_active: row.is_active } : d));
        setSavedDraft((s) =>
          s ? JSON.stringify({ ...JSON.parse(s), is_active: row.is_active }) : s,
        );
        fingerprintRef.current = row.fingerprint;
      }
    } catch (e) {
      reportFailure("pause or resume the model", e);
    } finally {
      setBusy(false);
    }
  }

  const cycleWarning = useMemo(() => {
    if (!draft?.name || !draft.sql) return null;
    const others = models.filter((m) => m.id !== draft.id);
    try {
      buildPlan([
        ...others,
        {
          id: draft.id ?? "new",
          name: draft.name,
          schema_name: draft.schema_name,
          sql: draft.sql,
          materialization: draft.materialization,
          tests: draft.tests,
          is_active: draft.is_active,
        } as SqlModel,
      ]);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [draft, models]);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="SQL Models"
        description={
          <>
            Each model is one SELECT that becomes a lakehouse table. Name another model with{" "}
            <code className="font-mono text-xs">ref(&apos;name&apos;)</code> to build it first.
          </>
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || models.length === 0}
              onClick={() => void build()}
            >
              {busy ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="mr-1 h-3.5 w-3.5" />
              )}
              Build all
            </Button>
            <Button size="sm" disabled={writable.length === 0} onClick={() => void startNew()}>
              <Plus className="mr-1 h-3.5 w-3.5" /> New model
            </Button>
          </>
        }
      />

      {writable.length === 0 && !loading ? (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            A model needs a lakehouse schema you own to build into. Create one on the Lakehouse page
            first — a mounted data lake is read-only and cannot hold a model.
          </CardContent>
        </Card>
      ) : null}

      {draft ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 h-8 gap-1 text-muted-foreground"
          onClick={async () => {
            if (await mayDiscard("Going back to the list drops")) openDraft(null);
          }}
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All models
        </Button>
      ) : (
        <ListTabs
          label="Models, their build order, or their builds"
          value={tab}
          onChange={(v) => setTab(v as "editor" | "graph" | "runs")}
          tabs={[
            { id: "editor", label: "Models", count: listed ? models.length : undefined },
            { id: "graph", label: "Build order" },
            { id: "runs", label: "Builds", count: listed ? runs.length : undefined },
          ]}
        />
      )}

      <div className="space-y-4">
        {!draft && tab === "editor" ? (
          listed && models.length === 0 ? (
            <EmptyState
              icon={Table2}
              title="No models yet"
              description="A first one usually reads a table you already have and gives it a name your dashboards can rely on. Models are built in dependency order, so a staging table is always rebuilt before the fact that reads it."
              action={
                <Button disabled={writable.length === 0} onClick={() => void startNew()}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> New model
                </Button>
              }
            />
          ) : (
            <>
              <ListToolbar
                search={query}
                onSearch={setQuery}
                placeholder="Search models by name, schema, or description"
              />
              <ListTable
                label="SQL models"
                rows={shownModels}
                columns={modelColumns}
                rowKey={(m) => m.id}
                loading={loading}
                empty={null}
                noMatch={
                  <p className="text-center text-sm text-muted-foreground">
                    No models match your search.
                  </p>
                }
                footer={`${shownModels.length} of ${models.length} ${models.length === 1 ? "model" : "models"}`}
                actions={(m) => <StarButton kind="sql_model" id={m.id} name={m.name} />}
              />
            </>
          )
        ) : null}

        {!draft && tab === "graph" ? (
          <Card>
            <CardContent className="p-4">
              <BuildGraph models={models} deps={deps} />
              {Object.keys(missing).length > 0 ? (
                <div className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
                  <p className="font-medium">Refs that name no model</p>
                  {Object.entries(missing).map(([name, refs]) => (
                    <p key={name} className="text-muted-foreground">
                      {name} reads {refs.join(", ")} — the build will fail until these exist.
                    </p>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {!draft && tab === "runs" ? (
          <Card>
            <CardContent className="p-0">
              {runs.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No builds yet.</p>
              ) : (
                <div className="divide-y">
                  {runs.map((r) => (
                    <div key={r.id} className="space-y-2 p-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <OutcomeBadge outcome={r.status} />
                        <span className="text-muted-foreground">
                          {r.trigger} · {relTime(r.started_at)}
                          {r.duration_ms != null ? ` · ${(r.duration_ms / 1000).toFixed(1)}s` : ""}
                        </span>
                        {r.selected.length ? (
                          <span className="text-xs text-muted-foreground">
                            selected {r.selected.join(", ")}
                          </span>
                        ) : null}
                      </div>
                      {r.error ? <p className="text-xs text-destructive">{r.error}</p> : null}
                      {(r.models ?? []).length ? (
                        <div className="overflow-x-auto rounded border">
                          <table className="w-full text-xs">
                            <tbody>
                              {(r.models ?? []).map((m) => (
                                <tr key={m.name} className="border-t first:border-t-0">
                                  <td className="px-2 py-1.5 font-medium">{m.name}</td>
                                  <td className="px-2 py-1.5">
                                    <OutcomeBadge outcome={m.outcome} />
                                  </td>
                                  <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                                    {m.rows != null ? `${m.rows.toLocaleString()} rows` : "—"}
                                    {m.full ? " · rebuilt in full" : ""}
                                  </td>
                                  <td className="px-2 py-1.5 text-muted-foreground">
                                    {whyLine(m)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        {draft ? (
          draft ? (
            <Card>
              <CardContent className="space-y-4 p-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="m-name">Name</Label>
                    <Input
                      id="m-name"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder="stg_orders"
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Also the table name, and what other models ref.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="m-schema">Schema</Label>
                    <select
                      id="m-schema"
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      value={draft.schema_name}
                      onChange={(e) => setDraft({ ...draft, schema_name: e.target.value })}
                    >
                      {writable.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="m-mat">Stored as</Label>
                    <select
                      id="m-mat"
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      value={draft.materialization}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          materialization: e.target.value as Materialization,
                        })
                      }
                    >
                      <option value="table">Table — rows written at build time</option>
                      <option value="view">View — the query runs on every read</option>
                      <option value="incremental">
                        Incremental — adds or updates only the new rows
                      </option>
                      <option value="history">History — keeps every version of each row</option>
                    </select>
                  </div>
                </div>

                {keepsTable(draft.materialization) ? (
                  <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="m-key">
                        Unique key{draft.materialization === "incremental" ? " (optional)" : ""}
                      </Label>
                      <CommaListInput
                        id="m-key"
                        name="m-key"
                        list={draft.unique_key}
                        onList={(unique_key) => setDraft({ ...draft, unique_key })}
                        max={8}
                        placeholder="order_id"
                        className="font-mono"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        The columns that identify a row, separated by commas.
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="m-updated">
                        Updated-at column
                        {draft.materialization === "history" ? " (optional)" : ""}
                      </Label>
                      <Input
                        id="m-updated"
                        name="m-updated"
                        value={draft.updated_column}
                        onChange={(e) => setDraft({ ...draft, updated_column: e.target.value })}
                        placeholder="updated_at"
                        className="font-mono"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {draft.materialization === "history"
                          ? "When each version began; without it, the build's time."
                          : "A DATE or timestamp saying when a row last changed."}
                      </p>
                    </div>
                    {draft.materialization === "incremental" ? (
                      <div className="space-y-1">
                        <Label htmlFor="m-lookback">Lookback (hours)</Label>
                        <Input
                          id="m-lookback"
                          name="m-lookback"
                          inputMode="numeric"
                          value={draft.lookback_hours}
                          onChange={(e) => setDraft({ ...draft, lookback_hours: e.target.value })}
                          className="tabular-nums"
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Read this far behind the newest loaded row again, so rows that arrive late
                          are still taken. Needs a unique key.
                        </p>
                      </div>
                    ) : (
                      <p className="text-[11px] text-muted-foreground sm:pt-6">
                        Adds valid_from, valid_to and is_current. A key that leaves the SELECT has
                        its current version closed.
                      </p>
                    )}
                  </div>
                ) : null}

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="m-sql">SQL</Label>
                    <span className="text-[11px] text-muted-foreground">
                      {draftRefs.length ? `reads ${draftRefs.join(", ")}` : "reads no model"}
                    </span>
                  </div>
                  <Textarea
                    id="m-sql"
                    value={draft.sql}
                    onChange={(e) => setDraft({ ...draft, sql: e.target.value })}
                    rows={14}
                    className="font-mono text-xs"
                  />
                  {unknownRefs.length ? (
                    <p className="text-xs text-amber-600 dark:text-amber-500">
                      ref({unknownRefs.map((r) => `'${r}'`).join(", ")}) names no model yet.
                    </p>
                  ) : null}
                  {cycleWarning ? <p className="text-xs text-destructive">{cycleWarning}</p> : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="m-schedule">Rebuild</Label>
                    <select
                      id="m-schedule"
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      value={draft.schedule}
                      onChange={(e) => setDraft({ ...draft, schedule: e.target.value as Schedule })}
                    >
                      {SCHEDULES.map((s) => (
                        <option key={s} value={s}>
                          {SCHEDULE_LABELS[s]}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-muted-foreground">
                      A rebuild also rebuilds everything this model reads.
                    </p>
                  </div>
                  {draft.schedule === "cron" ? (
                    <>
                      <div className="space-y-1">
                        <Label htmlFor="m-cron">Cron</Label>
                        <Input
                          id="m-cron"
                          value={draft.cron_expr}
                          onChange={(e) => setDraft({ ...draft, cron_expr: e.target.value })}
                          placeholder="0 6 * * *"
                          className="font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="m-tz">Timezone</Label>
                        <Input
                          id="m-tz"
                          value={draft.timezone}
                          onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
                          placeholder="UTC"
                        />
                      </div>
                    </>
                  ) : draft.schedule === "fresh" ? (
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="m-fresh">Check every (minutes)</Label>
                      <Input
                        id="m-fresh"
                        name="m-fresh"
                        inputMode="numeric"
                        value={draft.fresh_within_minutes}
                        onChange={(e) =>
                          setDraft({ ...draft, fresh_within_minutes: e.target.value })
                        }
                        className="w-28 tabular-nums"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        5 to 1,440. Each check builds the model only if a table it reads changed
                        since its last build, so it is never more than this far behind.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="m-desc">Description</Label>
                      <Input
                        id="m-desc"
                        value={draft.description}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                        placeholder="One line on what this model is for"
                      />
                    </div>
                  )}
                </div>

                {/* Tests */}
                <div className="space-y-2 rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">Tests</p>
                    <select
                      aria-label="Test to add"
                      className="h-8 rounded-md border bg-background px-2 text-xs"
                      value=""
                      onChange={(e) => {
                        const kind = e.target.value as SqlModelTestKind;
                        if (!kind) return;
                        setDraft({
                          ...draft,
                          tests: [
                            ...draft.tests,
                            {
                              kind,
                              column: kind === "row_count_min" ? null : "",
                              severity: "error",
                              ...(kind === "accepted_values" ? { values: [] } : {}),
                              ...(kind === "row_count_min" ? { count: 1 } : {}),
                              ...(kind === "range" ? { min: null, max: null } : {}),
                            },
                          ],
                        });
                        e.target.value = "";
                      }}
                    >
                      <option value="">Add a test…</option>
                      {TEST_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {TEST_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {draft.tests.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No tests. A model with none always counts as built, however wrong the rows
                      are.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {draft.tests.map((t, i) => (
                        <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="w-32 shrink-0 font-medium">{TEST_LABELS[t.kind]}</span>
                          {t.kind !== "row_count_min" ? (
                            <Input
                              aria-label={`${TEST_LABELS[t.kind]} test column`}
                              className="h-8 w-40 font-mono text-xs"
                              placeholder="column"
                              value={t.column ?? ""}
                              onChange={(e) => {
                                const tests = [...draft.tests];
                                tests[i] = { ...t, column: e.target.value };
                                setDraft({ ...draft, tests });
                              }}
                            />
                          ) : null}
                          {t.kind === "accepted_values" ? (
                            <CommaListInput
                              aria-label={`Accepted values (test ${i + 1})`}
                              className="h-8 w-56 text-xs"
                              placeholder="one, two, three"
                              list={t.values ?? NO_ITEMS}
                              onList={(values) => {
                                const tests = [...draft.tests];
                                tests[i] = { ...t, values };
                                setDraft({ ...draft, tests });
                              }}
                            />
                          ) : null}
                          {t.kind === "range" ? (
                            <>
                              <Input
                                aria-label={`Lowest value (test ${i + 1})`}
                                className="h-8 w-24 text-xs"
                                type="number"
                                placeholder="min"
                                value={t.min ?? ""}
                                onChange={(e) => {
                                  const tests = [...draft.tests];
                                  tests[i] = {
                                    ...t,
                                    min: e.target.value === "" ? null : Number(e.target.value),
                                  };
                                  setDraft({ ...draft, tests });
                                }}
                              />
                              <Input
                                aria-label={`Highest value (test ${i + 1})`}
                                className="h-8 w-24 text-xs"
                                type="number"
                                placeholder="max"
                                value={t.max ?? ""}
                                onChange={(e) => {
                                  const tests = [...draft.tests];
                                  tests[i] = {
                                    ...t,
                                    max: e.target.value === "" ? null : Number(e.target.value),
                                  };
                                  setDraft({ ...draft, tests });
                                }}
                              />
                            </>
                          ) : null}
                          {t.kind === "row_count_min" ? (
                            <Input
                              aria-label={`Minimum row count (test ${i + 1})`}
                              className="h-8 w-28 text-xs"
                              type="number"
                              value={t.count ?? 0}
                              onChange={(e) => {
                                const tests = [...draft.tests];
                                tests[i] = { ...t, count: Number(e.target.value) };
                                setDraft({ ...draft, tests });
                              }}
                            />
                          ) : null}
                          <select
                            aria-label={`${TEST_LABELS[t.kind]} test severity`}
                            className="h-8 rounded-md border bg-background px-2 text-xs"
                            value={t.severity}
                            onChange={(e) => {
                              const tests = [...draft.tests];
                              tests[i] = {
                                ...t,
                                severity: e.target.value as SqlModelTest["severity"],
                              };
                              setDraft({ ...draft, tests });
                            }}
                          >
                            <option value="error">error — stop the downstream models</option>
                            <option value="warn">warn — record it and carry on</option>
                          </select>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2"
                            aria-label={`Remove test ${i + 1} (${TEST_LABELS[t.kind]})`}
                            title="Remove"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                tests: draft.tests.filter((_, j) => j !== i),
                              })
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {preview ? (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">Preview</p>
                    <div className="max-h-64 overflow-auto rounded border">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-muted text-left">
                          <tr>
                            {preview.columns.map((c) => (
                              <th key={c.name} className="px-2 py-1 font-medium">
                                {c.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {preview.rows.map((row, i) => (
                            <tr key={i} className="border-t">
                              {row.map((cell, j) => (
                                <td key={j} className="px-2 py-1 font-mono">
                                  {cell === null ? "—" : String(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}

                {stale && (
                  <div
                    className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
                    data-testid="model-stale"
                  >
                    <span className="min-w-0 flex-1">
                      This model was changed in another tab or session, so Save did not write over
                      it. Reload to see that version, dropping your edits here, or overwrite it with
                      yours.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void reload().then((fresh) => {
                          const row = fresh?.find((x) => x.id === draft.id);
                          if (row) openDraft(draftOf(row), row.fingerprint);
                        })
                      }
                    >
                      Reload
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void save(true)}
                    >
                      Overwrite with mine
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={() => void save()} disabled={busy}>
                    {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                    {draft.id ? "Save" : "Create"}
                  </Button>
                  <Button variant="outline" onClick={() => void runPreview()} disabled={busy}>
                    Preview
                  </Button>
                  {draft.id ? (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void build([draft.name])}
                    >
                      <Play className="mr-1 h-3.5 w-3.5" /> Build this and what it reads
                    </Button>
                  ) : null}
                  {selected && keepsTable(selected.materialization) ? (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      title="Drop the table and build it again from the whole SELECT"
                      onClick={async () => {
                        const ok = await confirmAsk({
                          title: `Rebuild ${selected.schema_name}.${selected.name} in full?`,
                          body:
                            selected.materialization === "history"
                              ? "The table is dropped and built again from the whole SELECT, as its first version. Every earlier version it kept is lost; it stays readable in the table's snapshots for as long as retention keeps them."
                              : "The table is dropped and built again from the whole SELECT. Rows the SELECT no longer returns are gone; the old table stays readable in its snapshots for as long as retention keeps them.",
                          actionLabel: "Rebuild in full",
                        });
                        if (ok) void build([selected.name], [selected.name]);
                      }}
                    >
                      Rebuild in full
                    </Button>
                  ) : null}
                  {selected ? (
                    <>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => void toggle(selected)}
                      >
                        {selected.is_active ? (
                          <>
                            <Pause className="mr-1 h-3.5 w-3.5" /> Pause
                          </>
                        ) : (
                          <>
                            <Play className="mr-1 h-3.5 w-3.5" /> Resume
                          </>
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        disabled={busy}
                        onClick={() => void remove(selected)}
                      >
                        <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                      </Button>
                    </>
                  ) : null}
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      if (await mayDiscard("Closing the editor drops")) openDraft(null);
                    }}
                    disabled={busy}
                  >
                    Close
                  </Button>
                </div>

                {selected ? (
                  <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <StatusDot state={selectedState ?? "never"} active={selected.is_active} />
                      {/* FOUND FROM THE UI. This read last_status, which a
                            save never touches, so a model whose SQL had just
                            been replaced still said "built · 9,994 rows" —
                            the previous definition's build, presented as this
                            one's. The database now marks a definition change
                            and the runner clears the mark only for a build
                            that read it; while the mark stands, the last
                            build is named as the previous definition's. */}
                      {selectedState === "edited" && selected.definition_changed_at
                        ? `edited ${relTime(selected.definition_changed_at)} · not built since`
                        : (selected.last_status ?? "never built")}
                      {selectedState !== "edited" && selected.last_run_at
                        ? ` · ${relTime(selected.last_run_at)}`
                        : ""}
                    </span>
                    {selectedState === "edited" && selected.last_status ? (
                      <span>
                        last build, of the previous definition: {selected.last_status}
                        {selected.last_row_count != null
                          ? ` · ${selected.last_row_count.toLocaleString()} rows`
                          : ""}
                        {selected.last_run_at ? ` · ${relTime(selected.last_run_at)}` : ""}
                      </span>
                    ) : selected.last_row_count != null ? (
                      <span>{selected.last_row_count.toLocaleString()} rows</span>
                    ) : null}
                    <span>
                      builds into {selected.schema_name}.{selected.name}
                    </span>
                    {/* The next step after a model exists, and the one thing
                          nothing in the product used to point at: a table is
                          rows, a semantic model is what those rows mean. Shown
                          only once it has been built, because there is nothing
                          to describe until then. */}
                    {selected.last_status === "built" ? (
                      <Link
                        to="/semantics"
                        search={{
                          source: "lakehouse",
                          schema: selected.schema_name,
                          table: selected.name,
                          create: true,
                        }}
                        className="text-primary hover:underline"
                        title="Name what these columns mean, so dashboards, the AI Analyst and agents all compute them the same way"
                      >
                        Define metrics on this
                      </Link>
                    ) : null}
                    {selected.last_error ? (
                      <span className="text-destructive">{selected.last_error}</span>
                    ) : null}
                    {(draft.tests ?? []).length ? (
                      <span className="flex items-center gap-1">
                        <Check className="h-3 w-3" />
                        {draft.tests.map(describeTest).join("; ")}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null
        ) : null}
      </div>
    </div>
  );
}
