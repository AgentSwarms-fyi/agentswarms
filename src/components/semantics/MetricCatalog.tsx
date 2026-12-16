// The metric catalog: the Metrics tab of the Semantic Layer (it was the
// /metrics page until 2026-12-17; that address now opens this tab).
//
// A semantic layer earns its keep when someone hunting for "revenue" can find
// the one everybody else uses and tell, in one glance, whether to trust it.
// That is this tab: search across names, labels, descriptions and SYNONYMS,
// then per metric the three signals that actually decide the question —
// certification, freshness, and where it is already in use.
//
// Each signal is worded as what it really covers. Certification belongs to the
// MODEL. Freshness is when the DATA loaded, not when the metric ran, because a
// metric is a definition and is not computed until asked. Usage is evidence of
// use and never proof of disuse, so the tab never prints "unused" — it names
// what was searched, because deprecating a metric on the strength of an
// incomplete scan is the expensive mistake here.
import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, Sigma, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { FavouritesFilter } from "@/components/FavouritesFilter";
import { StarButton } from "@/components/StarButton";
import {
  Chip,
  ListTable,
  ListToolbar,
  NameCell,
  type ListColumn,
} from "@/components/list/ListPage";
import { EmptyState } from "@/components/ui/empty-state";
import { useFavouritesFilter } from "@/hooks/use-favourites-filter";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { selectAllPages, type PagedResult } from "@/lib/pagedSelect";
import { readSharedDatasets, type SharedDataset } from "@/lib/sharedDatasetList";
import {
  catalogSummary,
  dataFreshness,
  describeCertification,
  describeFreshness,
  describeUsage,
  flattenMetrics,
  matchesQuery,
  metricUsageInDashboards,
  qualifiedName,
  type SemanticModelRow,
} from "@/lib/metricsCatalog";

type DashboardRow = { id: string; name: string; widgets: unknown; pages: unknown };
type TableRow = { name: string; data_loaded_at: string | null };
type MetricRow = ReturnType<typeof flattenMetrics>[number];

export function MetricCatalog({
  metric,
  onMetricTaken,
}: {
  /** A metric a link named, as `<model>.<metric>`; it goes into the search. */
  metric?: string;
  /** Called once the named metric has been put into the search. */
  onMetricTaken?: () => void;
}) {
  const { user } = useAuth();
  const [models, setModels] = useState<SemanticModelRow[] | null>(null);
  // The semantic layer was read. `models` cannot say this on its own: a failed
  // read leaves it empty too, and a metric missing from a list that never
  // arrived is not a metric that is gone.
  const [loaded, setLoaded] = useState(false);
  const [dashboards, setDashboards] = useState<DashboardRow[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [query, setQuery] = useState("");
  /** The dashboard read hit its row ceiling, so "no references" is not a fact. */
  const [scanTruncated, setScanTruncated] = useState(false);

  const load = useCallback(async () => {
    if (!user?.id) return;
    // RLS returns the caller's models plus any shared with them, which is
    // exactly the set they may legitimately build on.
    //
    // PAGED, not a bare select. PostgREST caps one response at 1000 rows
    // silently (see lib/pagedSelect), and this tab's whole promise is that a
    // usage scan is honest about its own reach. Truncation only ever REMOVES
    // references, never adds them, so a capped read pushes every metric toward
    // "no dashboard widget references it" — the one direction that gets a
    // metric deprecated, which the file header names as the expensive mistake.
    let m: PagedResult<SemanticModelRow>;
    let d: PagedResult<DashboardRow>;
    let t: PagedResult<TableRow>;
    let shares: SharedDataset[] | null;
    try {
      [m, d, t, shares] = await Promise.all([
        selectAllPages<SemanticModelRow>(() =>
          supabase.from("semantic_models").select("*").order("name"),
        ),
        selectAllPages<DashboardRow>(() =>
          // `pages` too: the top-level widgets only mirror page 1 (R510).
          supabase.from("bi_dashboards").select("id, name, widgets, pages").order("id"),
        ),
        selectAllPages<TableRow>(() =>
          supabase.from("user_data_tables").select("name, data_loaded_at").order("name"),
        ),
        // A share with a column mask is not in the direct read (R491).
        readSharedDatasets(supabase),
      ]);
    } catch (e) {
      // A read that FAILED is not an empty semantic layer. Reporting it, and
      // leaving models as [] only after saying so, is what stops the tab
      // rendering "No governed metrics yet" over a network error.
      toast.error(e instanceof Error ? e.message : "Could not read the semantic layer");
      setModels([]);
      return;
    }
    setModels(m.rows);
    setLoaded(true);
    setDashboards(d.rows);
    const named = new Set(t.rows.map((r) => r.name));
    setTables([
      ...t.rows,
      ...(shares ?? [])
        .filter((s) => !named.has(s.name))
        .map(({ name, data_loaded_at }) => ({ name, data_loaded_at })),
    ]);
    // If the ceiling stopped the read, the usage scan is genuinely incomplete
    // and must say so rather than report a clean "no references".
    setScanTruncated(d.truncated);
  }, [user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => flattenMetrics(models ?? []), [models]);
  const favourites = useFavouritesFilter("metric", metrics.map(qualifiedName));

  // A link here names one metric. There is no detail view to open, so the
  // name goes into the search box, which narrows the list to that metric and
  // shows the reader why the list is short. Nothing is typed for a name that
  // matches no metric: that would leave an empty list under a filter the
  // reader did not write.
  useEffect(() => {
    if (!loaded || !metric) return;
    if (metrics.some((m) => qualifiedName(m) === metric)) {
      // The metric asked for is listed even when it is not a favourite.
      if (!favourites.keep(metric)) favourites.toggle();
      setQuery(metric);
    } else {
      toast.error(`No metric named ${metric}`);
    }
    onMetricTaken?.();
    // Once per link: the favourites filter and the callback are not its keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, metric]);

  const matched = useMemo(() => metrics.filter((m) => matchesQuery(m, query)), [metrics, query]);
  const shown = matched.filter((m) => favourites.keep(qualifiedName(m)));
  const summary = useMemo(() => catalogSummary(metrics), [metrics]);
  const now = Date.now();

  const columns: ListColumn<MetricRow>[] = [
    {
      id: "metric",
      header: "Metric",
      width: "38%",
      sort: (a, b) => (a.label || a.name).localeCompare(b.label || b.name),
      cell: (m) => (
        <NameCell
          icon={<Sigma />}
          name={m.label || m.name}
          description={
            [m.description, m.synonyms.length ? `also called ${m.synonyms.join(", ")}` : ""]
              .filter(Boolean)
              .join(" · ") || null
          }
          badge={
            <>
              {/* One source of truth for this string: it is both what the row
                  publishes and what the search must match. */}
              <code className="truncate rounded bg-muted px-1 font-mono text-[10px] font-normal text-muted-foreground">
                {qualifiedName(m)}
              </code>
              {m.status === "certified" && (
                <BadgeCheck
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-label="Certified"
                />
              )}
              {m.status === "deprecated" && (
                <TriangleAlert
                  className="h-3.5 w-3.5 shrink-0 text-amber-500"
                  aria-label="Deprecated"
                />
              )}
            </>
          }
          link={(children) => (
            <span className="min-w-0 truncate" title={m.formula || undefined}>
              {children}
            </span>
          )}
        />
      ),
    },
    {
      id: "agg",
      header: "Aggregation",
      width: "11%",
      hideBelow: "md",
      cell: (m) => <Chip>{m.agg}</Chip>,
    },
    {
      id: "trust",
      header: "Certification",
      width: "17%",
      hideBelow: "lg",
      cell: (m) => (
        <span
          className="block truncate text-xs text-muted-foreground"
          title={describeCertification(m.status)}
        >
          {describeCertification(m.status)}
        </span>
      ),
    },
    {
      id: "fresh",
      header: "Data loaded",
      width: "14%",
      hideBelow: "sm",
      cell: (m) => {
        const fresh = describeFreshness(dataFreshness(m.model, models ?? [], tables), now);
        // null freshness is UNKNOWN, and must not read as "never".
        return (
          <span className="block truncate text-xs text-muted-foreground">
            {fresh ?? "unknown for this source"}
          </span>
        );
      },
    },
    {
      id: "usage",
      header: "Used in",
      width: "20%",
      hideBelow: "md",
      cell: (m) => {
        const usage = metricUsageInDashboards(dashboards, m.model, m.name);
        const text = describeUsage(usage, scanTruncated);
        return (
          <span
            className={
              scanTruncated
                ? "block truncate text-xs text-amber-600 dark:text-amber-400"
                : "block truncate text-xs text-muted-foreground"
            }
            title={text}
          >
            {text}
          </span>
        );
      },
    },
  ];

  if (models !== null && metrics.length === 0)
    return (
      <EmptyState
        icon={Sigma}
        title="No governed metrics yet"
        description="Define metrics on a semantic model and they appear here — with their certification, the freshness of the data behind them, and where they are already used."
      />
    );

  return (
    <div className="space-y-3">
      <ListToolbar
        search={query}
        onSearch={setQuery}
        placeholder="Search names, descriptions and synonyms"
        filters={<FavouritesFilter filter={favourites} />}
        end={
          <p className="text-[11px] text-muted-foreground">
            {models === null
              ? "Reading the semantic layer…"
              : `${summary.total} metric${summary.total === 1 ? "" : "s"} in ${summary.models} model${
                  summary.models === 1 ? "" : "s"
                } · ${summary.certified} certified · ${summary.draft} draft · ${summary.deprecated} deprecated`}
          </p>
        }
      />
      <ListTable
        label="Metrics"
        rows={shown}
        columns={columns}
        rowKey={(m) => qualifiedName(m)}
        loading={models === null}
        empty={null}
        noMatch={
          <p className="text-center text-sm text-muted-foreground">
            {/* The second sentence is about every metric, so it is not said of favourites alone. */}
            {favourites.on ? (
              <>None of your favourites matches “{query}”.</>
            ) : (
              <>
                Nothing matches “{query}”. Synonyms are searched too, so a metric with no match here
                genuinely has none of these words.
              </>
            )}
          </p>
        }
        actions={(m) => <StarButton kind="metric" id={qualifiedName(m)} name={m.label || m.name} />}
      />
    </div>
  );
}
