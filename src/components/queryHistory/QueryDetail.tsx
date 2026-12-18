// One query, opened on the Query history page: the statement and what it
// cost, the plan its engine gives for it, and a faster version.
//
// The plan and the suggestion are kept with the query (query_log_insights)
// and read back here; asking again replaces them. Everything is asked for on
// demand: opening a query runs nothing.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Check, Copy, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { agoLabel } from "@/lib/agoLabel";
import { adviseQuery, type Advice } from "@/lib/queryAdvice";
import { engineLabel, formatUsd } from "@/lib/queryLog";
import {
  figureChange,
  isReadStatement,
  keepPlan,
  planFigureLines,
  planRoute,
  type PlanFigures,
  type QueryPlan,
} from "@/lib/queryPlan";
import type { RewriteCheck, Suggestion } from "@/lib/queryRewrite";
import { reportFailure } from "@/lib/silentFailureNet";
import { cn } from "@/lib/utils";
import {
  explainLoggedQuery,
  keepBrowserCheck,
  keepBrowserPlan,
  suggestFasterQuery,
} from "@/utils/queryInsights.functions";

export type DetailRow = {
  id: string;
  engine: string;
  connection_id: string | null;
  sql: string;
  row_count: number | null;
  duration_ms: number | null;
  bytes_scanned: number | null;
};

type Tab = "query" | "plan" | "faster";

/**
 * A dashboard widget's query, opened from the dashboard's Query performance
 * panel. The logged statement is what ran (often the widget's SQL inside the
 * dashboard's aggregation and filters); the faster version is of the
 * widget's own SQL, so it can replace it.
 */
export type WidgetFaster = {
  /** The widget's own SQL: what the tips read, and what a faster version replaces. */
  sql: string;
  /** Why it is not rewritten here (a semantic model's query, parameters), or null. */
  blocked: string | null;
  ask: () => Promise<
    { ok: true; suggestion: Suggestion; plan: QueryPlan | null } | { ok: false; error: string }
  >;
  /** Replace the widget's SQL with a checked faster version. */
  use: (sql: string) => Promise<void>;
};

export function QueryDetail({
  row,
  queryTab,
  onOpenSql,
  widget,
}: {
  row: DetailRow;
  /** The Query tab: the statement, its figures and its buttons, as drawn by the page. */
  queryTab: ReactNode;
  /** Open a statement in the workbench on the source this query ran on; null where it can't. */
  onOpenSql: ((sql: string) => void) | null;
  /** Set when the query is a dashboard widget's: the faster version is of its own SQL. */
  widget?: WidgetFaster;
}) {
  const [tab, setTab] = useState<Tab>("query");
  const [plan, setPlan] = useState<QueryPlan | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [keptNote, setKeptNote] = useState<string | null>(null);
  const explainFn = useServerFn(explainLoggedQuery);
  const keepPlanFn = useServerFn(keepBrowserPlan);
  const suggestFn = useServerFn(suggestFasterQuery);
  const keepCheckFn = useServerFn(keepBrowserCheck);

  const route = useMemo(() => planRoute(row), [row]);
  const widgetMode = Boolean(widget);
  const advice = useMemo(
    () =>
      adviseQuery({
        // A metric widget has no SQL of its own: the tips read what ran.
        sql: widget?.sql || row.sql,
        engine: row.engine,
        rowCount: row.row_count,
        durationMs: row.duration_ms,
        bytesScanned: row.bytes_scanned,
        plan: plan?.plan ?? null,
        figures: plan?.figures ?? null,
      }),
    [row, plan, widget?.sql],
  );

  // What was asked for before, kept with the query.
  useEffect(() => {
    let live = true;
    void supabase
      .from("query_log_insights")
      .select("plan, plan_figures, plan_how, explained_at, suggestion")
      .eq("query_id", row.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!live || !data) return;
        if (data.plan && data.explained_at) {
          setPlan({
            plan: data.plan,
            figures: (data.plan_figures ?? {}) as PlanFigures,
            how: data.plan_how ?? "",
            at: data.explained_at,
          });
        }
        // A widget's faster version is of its own SQL, asked for in its
        // panel; the one kept here is of the logged statement.
        if (data.suggestion && !widgetMode) {
          setSuggestion(data.suggestion as unknown as Suggestion);
        }
      });
    return () => {
      live = false;
    };
  }, [row.id, widgetMode]);

  /** The plan, read in the browser for a query that ran there. */
  const browserPlan = async (sql: string) => {
    const { explainQuery } = await import("@/lib/sqlEngine");
    return explainQuery(sql);
  };

  const explain = async () => {
    setPlanBusy(true);
    setPlanError(null);
    try {
      if (route.kind === "browser") {
        const p = await browserPlan(row.sql);
        const res = await keepPlanFn({
          data: {
            id: row.id,
            plan: keepPlan(p.plan),
            figures: { latency_ms: p.latency_ms, result_rows: p.result_rows },
          },
        });
        if (!res.ok) throw new Error(res.error);
        setPlan(res.plan);
        setKeptNote(res.kept ? null : (res.keptWhy ?? null));
      } else {
        const res = await explainFn({ data: { id: row.id } });
        if (!res.ok) throw new Error(res.error);
        setPlan(res.plan);
        setKeptNote(res.kept ? null : (res.keptWhy ?? null));
      }
    } catch (e) {
      setPlanError(e instanceof Error ? e.message : String(e));
    } finally {
      setPlanBusy(false);
    }
  };

  /** Check a suggestion in the browser, for a query that ran there. */
  const checkInBrowser = async (s: Suggestion, before: QueryPlan | null) => {
    if (!s.sql) return s;
    let original = before;
    let check: RewriteCheck;
    try {
      if (!original) {
        const p = await browserPlan(row.sql);
        const kept = await keepPlanFn({
          data: {
            id: row.id,
            plan: keepPlan(p.plan),
            figures: { latency_ms: p.latency_ms, result_rows: p.result_rows },
          },
        });
        if (kept.ok) {
          original = kept.plan;
          setPlan(kept.plan);
        }
      }
      const after = await browserPlan(s.sql);
      const was = original?.figures.result_rows;
      check = {
        status: "passed",
        how: "Your browser ran it once to measure it, as it did the original.",
        before: original?.figures ?? null,
        after: { latency_ms: after.latency_ms, result_rows: after.result_rows },
        same_rows:
          typeof was === "number" && typeof after.result_rows === "number"
            ? was === after.result_rows
            : null,
      };
    } catch (e) {
      check = {
        status: "failed",
        how: "Your browser refused it.",
        error: (e instanceof Error ? e.message : String(e)).slice(0, 600),
        before: original?.figures ?? null,
      };
    }
    const res = await keepCheckFn({
      data: {
        id: row.id,
        check: {
          status: check.status as "passed" | "failed",
          how: check.how,
          error: check.error ?? null,
          before: check.before ?? null,
          after: check.after ?? null,
          same_rows: check.same_rows ?? null,
        },
      },
    });
    return res.ok ? res.suggestion : { ...s, check };
  };

  const suggest = async () => {
    setSuggestBusy(true);
    setSuggestError(null);
    try {
      if (widget) {
        const asked = await widget.ask();
        if (!asked.ok) throw new Error(asked.error);
        setSuggestion(asked.suggestion);
        return;
      }
      const res = await suggestFn({ data: { id: row.id } });
      if (!res.ok) throw new Error(res.error);
      if (res.plan) setPlan(res.plan);
      setKeptNote(res.kept ? null : (res.keptWhy ?? null));
      const s =
        res.suggestion.check?.status === "browser"
          ? await checkInBrowser(res.suggestion, res.plan ?? plan)
          : res.suggestion;
      setSuggestion(s);
    } catch (e) {
      setSuggestError(e instanceof Error ? e.message : String(e));
    } finally {
      setSuggestBusy(false);
    }
  };

  const copy = (sql: string) =>
    navigator.clipboard
      .writeText(sql)
      .then(() => toast.success("SQL copied"))
      .catch((e) => reportFailure("copy the SQL", e));

  return (
    // w-0 min-w-full: the panel takes the table's width and never sets it, so
    // a plan's long lines scroll inside their box instead of widening the
    // whole history past the window (found on 8080).
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="w-0 min-w-full">
      <TabsList className="h-8">
        <TabsTrigger value="query" className="h-6 text-xs">
          Query
        </TabsTrigger>
        <TabsTrigger value="plan" className="h-6 text-xs">
          Plan
        </TabsTrigger>
        <TabsTrigger value="faster" className="h-6 gap-1.5 text-xs">
          Faster version
          {advice.length > 0 && (
            <span
              className="rounded-full bg-amber-100 px-1.5 text-[10px] font-medium tabular-nums text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
              aria-label={`${advice.length} ${advice.length === 1 ? "tip" : "tips"}`}
            >
              {advice.length}
            </span>
          )}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="query" className="mt-2">
        {queryTab}
      </TabsContent>

      <TabsContent value="plan" className="mt-2 space-y-3">
        {plan ? (
          <PlanView
            plan={plan}
            busy={planBusy}
            onAgain={route.kind === "none" ? null : () => void explain()}
          />
        ) : route.kind === "none" ? (
          <p className="text-xs text-muted-foreground">{route.why}</p>
        ) : (
          <div className="space-y-2">
            <p className="max-w-3xl text-xs text-muted-foreground">{route.how}</p>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={planBusy}
              onClick={() => void explain()}
            >
              {planBusy && <Loader2 aria-hidden className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {planBusy ? "Reading the plan…" : "Show the plan"}
            </Button>
          </div>
        )}
        {planError && <Problem>{planError}</Problem>}
        {keptNote && <p className="text-[11px] text-muted-foreground">{keptNote}</p>}
      </TabsContent>

      <TabsContent value="faster" className="mt-2 space-y-4">
        <TipList advice={advice} measured={Boolean(plan)} />
        <section aria-label="A faster version" className="space-y-2">
          <h4 className="text-xs font-semibold text-foreground">A faster version</h4>
          {widget?.blocked ? (
            <p className="max-w-3xl text-xs text-muted-foreground">{widget.blocked}</p>
          ) : !isReadStatement(widget?.sql || row.sql) ? (
            <p className="text-xs text-muted-foreground">
              Faster versions are suggested for reads. This statement changes data, so it is not
              rewritten.
            </p>
          ) : (
            <>
              <p className="max-w-3xl text-xs text-muted-foreground">
                {widget
                  ? "Your default model rewrites this widget's SQL to read less, and both are run and every row compared before you see it. One that returns the same rows can replace the widget's SQL."
                  : `Your default model rewrites the statement to read less without changing its answer, and the rewrite is checked on ${engineLabel(row.engine)} before you see it.`}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={suggestBusy}
                onClick={() => void suggest()}
              >
                {suggestBusy ? (
                  <Loader2 aria-hidden className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles aria-hidden className="mr-1.5 h-3.5 w-3.5" />
                )}
                {suggestBusy
                  ? "Asking the model and checking its answer…"
                  : suggestion
                    ? "Suggest again"
                    : "Suggest a faster version"}
              </Button>
            </>
          )}
          {suggestError && <Problem>{suggestError}</Problem>}
          {suggestion && (
            <SuggestionView
              s={suggestion}
              onCopy={copy}
              onOpen={widget ? null : onOpenSql}
              onUse={widget?.use ?? null}
              engine={row.engine}
            />
          )}
        </section>
      </TabsContent>
    </Tabs>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

function PlanView({
  plan,
  busy,
  onAgain,
}: {
  plan: QueryPlan;
  busy: boolean;
  onAgain: (() => void) | null;
}) {
  const lines = planFigureLines(plan.figures);
  return (
    <div className="space-y-2">
      {lines.length > 0 && (
        <dl
          aria-label="What the plan says"
          className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border bg-background px-3 py-2 sm:grid-cols-3 lg:grid-cols-6"
        >
          {lines.map((l) => (
            <div key={l.label} title={l.hint}>
              <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {l.label}
              </dt>
              <dd className="text-sm font-semibold tabular-nums text-foreground">{l.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <pre
        aria-label="The plan"
        className="max-h-96 overflow-auto whitespace-pre rounded-md border bg-background px-3 py-2 font-mono text-[11px] leading-4 text-foreground"
      >
        {plan.plan}
      </pre>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>{plan.how}</span>
        <span title={new Date(plan.at).toLocaleString()}>Read {agoLabel(plan.at)}</span>
        {onAgain && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={busy}
            onClick={onAgain}
          >
            {busy && <Loader2 aria-hidden className="mr-1 h-3 w-3 animate-spin" />}
            {busy ? "Reading…" : "Read it again"}
          </Button>
        )}
      </div>
    </div>
  );
}

const SEVERITY_DOT: Record<Advice["severity"], string> = {
  high: "bg-amber-600",
  medium: "bg-amber-400",
  low: "bg-muted-foreground/40",
};

function TipList({ advice, measured }: { advice: Advice[]; measured: boolean }) {
  return (
    <section aria-label="Tips" className="space-y-2">
      <h4 className="text-xs font-semibold text-foreground">Tips</h4>
      {advice.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nothing in this statement{measured ? " or its plan" : ""} is known to read more than it
          needs.
          {!measured && " Its plan may show more: open the Plan tab."}
        </p>
      ) : (
        <ul className="max-w-4xl space-y-2">
          {advice.map((a) => (
            <li key={a.id} className="flex gap-2.5">
              <span
                aria-hidden
                className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", SEVERITY_DOT[a.severity])}
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-foreground">{a.title}</p>
                <p className="text-xs text-muted-foreground">{a.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const sameRowsWords = (n: number | null | undefined) =>
  n === 1 ? "row" : `${(n ?? 0).toLocaleString("en-US")} rows`;

function CheckLine({ check }: { check: RewriteCheck }) {
  if (check.status === "failed") {
    return (
      <Problem>
        {check.how} {check.error}
      </Problem>
    );
  }
  if (check.status === "unchecked" || check.status === "browser") {
    return <p className="text-xs text-muted-foreground">{check.how}</p>;
  }
  if (check.same_results === false) {
    return (
      <Problem>
        It does not return the widget&apos;s answer. {check.results_note} Do not use it as it is.
      </Problem>
    );
  }
  if (check.same_rows === false) {
    return (
      <Problem>
        It returns a different number of rows from the original ({check.before?.result_rows ?? "?"}{" "}
        against {check.after?.result_rows ?? "?"}), so it does not answer the same question. Do not
        use it as it is.
      </Problem>
    );
  }
  const changes = figureChange(check.before, check.after);
  return (
    <div className="space-y-1.5">
      <p className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
        <Check aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Checked. {check.how}
          {check.same_results === true
            ? ` Both returned the same ${sameRowsWords(check.compared_rows)}, value for value.`
            : check.same_rows
              ? " Both returned the same number of rows."
              : ""}
        </span>
      </p>
      {check.same_results === null && check.results_note && (
        <p className="text-xs text-muted-foreground">
          Not compared row for row: {check.results_note}
        </p>
      )}
      {changes.length > 0 && (
        <table className="text-xs" aria-label="Before and after">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
              <th className="pr-6 font-medium"> </th>
              <th className="pr-6 text-right font-medium">Original</th>
              <th className="text-right font-medium">Faster version</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.label}>
                <td className="pr-6 text-muted-foreground">{c.label}</td>
                <td className="pr-6 text-right tabular-nums">{c.before}</td>
                <td
                  className={cn(
                    "text-right font-medium tabular-nums",
                    c.better === true && "text-emerald-700 dark:text-emerald-400",
                    c.better === false && "text-amber-800 dark:text-amber-300",
                  )}
                >
                  {c.after}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function SuggestionView({
  s,
  engine,
  onCopy,
  onOpen,
  onUse,
}: {
  s: Suggestion;
  engine: string;
  onCopy: (sql: string) => void;
  onOpen: ((sql: string) => void) | null;
  /** Replace a widget's SQL with it; offered only when every row matched. */
  onUse: ((sql: string) => Promise<void>) | null;
}) {
  const [using, setUsing] = useState<"idle" | "busy" | "done">("idle");
  const footer = (
    <p className="text-[11px] text-muted-foreground">
      Suggested by {s.model}
      {s.cost_usd !== null ? ` · ${formatUsd(s.cost_usd)}` : ""} ·{" "}
      <span title={new Date(s.at).toLocaleString()}>{agoLabel(s.at)}</span>
    </p>
  );
  if (!s.sql) {
    return (
      <div className="space-y-1 rounded-md border bg-background px-3 py-2">
        <p className="text-xs text-foreground">{s.note}</p>
        {footer}
      </div>
    );
  }
  const usable =
    s.check?.status !== "failed" && s.check?.same_rows !== false && s.check?.same_results !== false;
  // Only an answer shown to be the same, row for row, replaces a widget's SQL.
  const canUse = Boolean(onUse) && s.check?.status === "passed" && s.check.same_results === true;
  const use = async () => {
    if (!onUse || !s.sql) return;
    setUsing("busy");
    try {
      await onUse(s.sql);
      setUsing("done");
    } catch (e) {
      setUsing("idle");
      reportFailure("use the faster version", e);
    }
  };
  return (
    <div className="space-y-2 rounded-md border bg-background px-3 py-2">
      {s.check && <CheckLine check={s.check} />}
      <pre
        aria-label="The faster version"
        className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 px-3 py-2 font-mono text-xs leading-5 text-foreground"
      >
        {s.sql}
      </pre>
      {s.changes.length > 0 && (
        <ul className="max-w-4xl space-y-1">
          {s.changes.map((c, i) => (
            <li key={i} className="text-xs">
              <span className="font-medium text-foreground">
                {c.what}
                {/[.!?]$/.test(c.what) ? "" : "."}
              </span>
              {c.why && <span className="text-muted-foreground"> {c.why}</span>}
            </li>
          ))}
        </ul>
      )}
      {s.note && <p className="max-w-4xl text-xs text-muted-foreground">{s.note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canUse && (
          <Button
            size="sm"
            className="h-7 text-xs"
            disabled={using !== "idle"}
            onClick={() => void use()}
          >
            {using === "busy" ? (
              <Loader2 aria-hidden className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check aria-hidden className="mr-1.5 h-3.5 w-3.5" />
            )}
            {using === "done" ? "In use" : "Use the faster version"}
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onCopy(s.sql!)}>
          <Copy aria-hidden className="mr-1.5 h-3.5 w-3.5" />
          Copy SQL
        </Button>
        {onOpen && usable && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => onOpen(s.sql!)}
          >
            <ExternalLink aria-hidden className="mr-1.5 h-3.5 w-3.5" />
            Open in workbench
          </Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {canUse
          ? "Using it saves a version of the dashboard first, so History can bring the old SQL back."
          : onUse
            ? "It can replace the widget's SQL once a check shows it returns the same rows."
            : `Compare its answer with the original's on ${engineLabel(engine)} before you switch to it.`}
      </p>
      {footer}
    </div>
  );
}
