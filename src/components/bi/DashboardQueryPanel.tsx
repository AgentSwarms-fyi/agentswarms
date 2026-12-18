// A dashboard's Query performance panel: what each widget's queries took over
// the query history's window (refreshes, live views, the editor's runs), and,
// opened, the plan of its latest query, tips, and a faster version of the
// widget's own SQL that can replace it once a check shows it returns the same
// rows.
//
// Read from the owner's own query history (query_log, RLS: owner only), by
// the dashboard each query ran for (migration 20261231020000). Opening the
// panel runs nothing; every plan and suggestion is asked for.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, Gauge, Loader2 } from "lucide-react";

import {
  QueryDetail,
  type DetailRow,
  type WidgetFaster,
} from "@/components/queryHistory/QueryDetail";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { supabase } from "@/integrations/supabase/client";
import { agoLabel } from "@/lib/agoLabel";
import { paramNamesIn } from "@/lib/biParams";
import { howItRan } from "@/lib/widgetQueryText";
import { adviseQuery } from "@/lib/queryAdvice";
import { engineLabel, formatBytes, formatMs } from "@/lib/queryLog";
import { cn } from "@/lib/utils";
import { suggestFasterWidgetQuery } from "@/utils/biQueryPerformance.functions";

/** The migration that records which widget each query ran for. */
export const QUERY_SOURCE_MIGRATION = "20261231020000_query_log_source.sql";

export type PanelWidget = {
  id: string;
  /** As the dashboard shows it, {{parameters}} filled. */
  title: string;
  sql: string | null;
  sourceKind: string;
  /** The page it is on, when the dashboard has more than one. */
  page: string | null;
};

type Line = {
  item: string | null;
  queries: number;
  failed: number;
  typical_ms: number | null;
  slowest_ms: number | null;
  bytes_scanned: number;
  latest_id: string;
  latest_at: string;
};

type Latest = DetailRow & { status: string; error: string | null; created_at: string };

const DEFAULT_DAYS = 7;

export function DashboardQueryPanel({
  open,
  onOpenChange,
  dashboardId,
  widgets,
  focusId,
  onUse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dashboardId: string;
  widgets: PanelWidget[];
  /** A widget to open first (from its own menu). */
  focusId: string | null;
  /** Replace a widget's SQL with a checked faster version. */
  onUse: (widgetId: string, sql: string) => Promise<void>;
}) {
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [latest, setLatest] = useState<Map<string, Latest>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const askFn = useServerFn(suggestFasterWidgetQuery);
  const ask = useCallback(
    (widgetId: string, queryId: string) => askFn({ data: { dashboardId, widgetId, queryId } }),
    [askFn, dashboardId],
  );

  useEffect(() => {
    if (open) setOpenId(focusId);
  }, [open, focusId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    setLines(null);
    void (async () => {
      const { data: kept } = await supabase.rpc("query_history_retention_days");
      const keptDays = typeof kept === "number" && kept > 0 ? kept : DEFAULT_DAYS;
      if (live) setDays(keptDays);
      const since = new Date(Date.now() - keptDays * 86_400_000).toISOString();
      const { data, error: e } = await supabase.rpc("query_log_by_source", {
        p_source: dashboardId,
        p_since: since,
      });
      if (!live) return;
      if (e) {
        setError(
          /query_log_by_source|schema cache|does not exist|PGRST202/i.test(`${e.code} ${e.message}`)
            ? `Not in the database yet: apply migration ${QUERY_SOURCE_MIGRATION} to see which widget ran each query. Every dashboard query is in Query history meanwhile, under Dashboard.`
            : e.message,
        );
        return;
      }
      const rows = (data ?? []) as Line[];
      const ids = rows.map((r) => r.latest_id).filter(Boolean);
      const byId = new Map<string, Latest>();
      if (ids.length) {
        const { data: qs } = await supabase
          .from("query_log")
          .select(
            "id, engine, connection_id, sql, row_count, duration_ms, bytes_scanned, status, error, created_at",
          )
          .in("id", ids);
        for (const q of (qs ?? []) as Latest[]) byId.set(q.id, q);
      }
      if (!live) return;
      setLatest(byId);
      setLines(rows);
    })();
    return () => {
      live = false;
    };
  }, [open, dashboardId]);

  const byItem = useMemo(() => {
    const m = new Map<string | null, Line>();
    for (const l of lines ?? []) m.set(l.item, l);
    return m;
  }, [lines]);

  const queried = widgets.filter((w) => w.sql || w.sourceKind === "semantic");
  const ran = queried
    .filter((w) => byItem.has(w.id))
    .sort((a, b) => (byItem.get(b.id)!.typical_ms ?? 0) - (byItem.get(a.id)!.typical_ms ?? 0));
  const notRun = queried.filter((w) => !byItem.has(w.id));
  const whole = byItem.get(null);
  // Queries for widgets no longer on the dashboard.
  const gone = (lines ?? []).filter(
    (l) => l.item !== null && !queried.some((w) => w.id === l.item),
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <SheetHeader className="space-y-1 border-b px-5 py-4 text-left">
          <SheetTitle className="flex items-center gap-2">
            <Gauge aria-hidden className="h-4 w-4 text-muted-foreground" />
            Query performance
          </SheetTitle>
          <SheetDescription>
            What this dashboard&apos;s queries took in the last {days} {days === 1 ? "day" : "days"}
            : refreshes, live views and the editor&apos;s runs. Open a widget for its plan, tips and
            a faster version.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <p className="text-sm text-muted-foreground">{error}</p>
          ) : lines === null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> Reading the query history…
            </p>
          ) : (
            <>
              {ran.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No widget on this dashboard has run a query in the last {days}{" "}
                  {days === 1 ? "day" : "days"}. Refresh it, and each widget&apos;s query is
                  measured here.
                </p>
              ) : (
                <ul aria-label="Widgets by their typical time" className="space-y-2">
                  {ran.map((w) => (
                    <WidgetLine
                      key={w.id}
                      w={w}
                      line={byItem.get(w.id)!}
                      latest={latest.get(byItem.get(w.id)!.latest_id) ?? null}
                      open={openId === w.id}
                      onToggle={() => setOpenId((cur) => (cur === w.id ? null : w.id))}
                      faster={fasterFor(w, byItem.get(w.id)!.latest_id, ask, onUse)}
                    />
                  ))}
                </ul>
              )}
              {notRun.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not run in the last {days} {days === 1 ? "day" : "days"}:{" "}
                  {notRun.map((w) => w.title).join(", ")}. A refresh measures them.
                </p>
              )}
              {whole && (
                <p className="text-xs text-muted-foreground">
                  Alert checks for the dashboard as a whole: {whole.queries.toLocaleString("en-US")}{" "}
                  {whole.queries === 1 ? "query" : "queries"}, typically{" "}
                  {formatMs(whole.typical_ms)}.
                </p>
              )}
              {gone.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {gone.length === 1 ? "One widget" : `${gone.length} widgets`} no longer on the
                  dashboard ran queries in this time; they are in Query history.
                </p>
              )}
            </>
          )}
          <p className="border-t pt-3 text-xs text-muted-foreground">
            Every query is also in{" "}
            <Link
              to="/query-history"
              search={{ via: "dashboard" } as never}
              className="text-foreground underline underline-offset-2"
            >
              Query history
            </Link>
            , under Dashboard.
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}

type Ask = (widgetId: string, queryId: string) => ReturnType<typeof suggestFasterWidgetQuery>;

function fasterFor(
  w: PanelWidget,
  queryId: string,
  ask: Ask,
  onUse: (widgetId: string, sql: string) => Promise<void>,
): WidgetFaster | undefined {
  if (w.sourceKind === "semantic") {
    return {
      sql: "",
      blocked:
        "This widget's query is written by its semantic model, so it is not rewritten here. The tips apply to the model's SQL.",
      ask: async () => ({ ok: false, error: "Not rewritten here." }),
      use: async () => {},
    };
  }
  if (!w.sql) return undefined;
  const params = paramNamesIn(w.sql);
  return {
    sql: w.sql,
    blocked: params.length
      ? `This widget's SQL reads the dashboard's parameters (${params.map((p) => `{{${p}}}`).join(", ")}), so a faster version could only be checked at one value of them.`
      : null,
    ask: async () => {
      const res = await ask(w.id, queryId);
      return res.ok ? { ok: true, suggestion: res.suggestion, plan: res.plan } : res;
    },
    use: (sql: string) => onUse(w.id, sql),
  };
}

function WidgetLine({
  w,
  line,
  latest,
  open,
  onToggle,
  faster,
}: {
  w: PanelWidget;
  line: Line;
  latest: Latest | null;
  open: boolean;
  onToggle: () => void;
  faster: WidgetFaster | undefined;
}) {
  const tips = useMemo(
    () =>
      latest
        ? adviseQuery({
            sql: faster?.sql || latest.sql,
            engine: latest.engine,
            rowCount: latest.row_count,
            durationMs: latest.duration_ms,
            bytesScanned: latest.bytes_scanned,
          }).length
        : 0,
    [latest, faster?.sql],
  );
  const facts = [
    latest ? engineLabel(latest.engine) : null,
    `${line.queries.toLocaleString("en-US")} ${line.queries === 1 ? "run" : "runs"}`,
    line.slowest_ms !== null ? `slowest ${formatMs(line.slowest_ms)}` : null,
    line.bytes_scanned > 0 ? `${formatBytes(line.bytes_scanned)} read` : null,
    w.page,
  ].filter(Boolean);
  const asRan = latest && w.sql ? howItRan(latest.sql, w.sql) : null;
  return (
    <li className="rounded-md border bg-card">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{w.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {facts.join(" · ")}
            {line.failed > 0 && (
              <span className="text-amber-800 dark:text-amber-300"> · {line.failed} failed</span>
            )}
          </span>
        </span>
        {tips > 0 && (
          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
            {tips} {tips === 1 ? "tip" : "tips"}
          </span>
        )}
        <span className="w-20 shrink-0 text-right">
          <span className="block text-sm font-semibold tabular-nums text-foreground">
            {formatMs(line.typical_ms)}
          </span>
          <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
            typical
          </span>
        </span>
      </button>
      {open && (
        <div className="border-t px-3 py-3">
          {latest ? (
            <QueryDetail
              row={latest}
              onOpenSql={null}
              widget={faster}
              queryTab={
                <div className="space-y-2">
                  {asRan && (
                    <p className="max-w-3xl text-xs text-muted-foreground">
                      As it ran: {asRan}. A faster version is of the widget&apos;s own SQL.
                    </p>
                  )}
                  <pre
                    aria-label="The latest query, as it ran"
                    className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 px-3 py-2 font-mono text-xs leading-5 text-foreground"
                  >
                    {latest.sql}
                  </pre>
                  <p className="text-[11px] text-muted-foreground">
                    <span title={new Date(latest.created_at).toLocaleString()}>
                      Ran {agoLabel(latest.created_at)}
                    </span>
                    {latest.row_count !== null &&
                      ` · ${latest.row_count.toLocaleString("en-US")} ${latest.row_count === 1 ? "row" : "rows"}`}
                    {` · ${formatMs(latest.duration_ms)}`}
                    {latest.status !== "ok" && latest.error ? ` · ${latest.error}` : ""}
                  </p>
                </div>
              }
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              Its latest query is no longer in the history.
            </p>
          )}
        </div>
      )}
    </li>
  );
}
