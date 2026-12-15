import { TitleCount } from "@/components/PageHeader";
import { MonitoringHeader } from "@/components/monitoring/MonitoringHeader";
import { formatUsd } from "@/lib/usd";
import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { listClaim, UNKNOWN_COUNT } from "@/lib/listClaim";
import { countHeadline, windowComplete } from "@/lib/traceWindow";
import { SWARM_TRACES_DESCRIPTION } from "@/lib/swarmRunsKept";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RUN_STATUSES,
  RUN_STATUS_LABELS,
  runNoun,
  runSearchFrom,
  runsEmptyText,
} from "@/lib/statusFilters";
import { format } from "date-fns";
import { QualityTrends } from "@/components/observability/QualityTrends";

export const Route = createFileRoute("/_authenticated/analytics_/observability")({
  // ?status= sets the Status filter, so Monitoring → Overview's "2 swarm runs
  // failed" and "44 are waiting for an approval" open on those runs.
  validateSearch: runSearchFrom,
  component: ObservabilityList,
  head: () => ({ meta: [{ title: "Swarm traces — Monitoring — AgentSwarms" }] }),
});

type Run = {
  id: string;
  swarm_name: string | null;
  status: string;
  started_at: string;
  finished_at: string | null;
  total_latency_ms: number;
  total_tokens_in: number;
  total_tokens_out: number;
  total_cost_usd: number;
  step_count: number;
  error_count: number;
};

function ObservabilityList() {
  const { user, loading: authLoading } = useAuth();
  const [runs, setRuns] = useState<Run[] | null>(null);
  // Why the run list could not be read, or null. Without it a 403 left `runs`
  // at [] and the page said "0 swarm runs" and "No swarm runs yet. Execute a
  // swarm from the Swarms canvas" — to an account holding 26.
  const [loadError, setLoadError] = useState<string | null>(null);
  const location = useLocation();
  const isDetailRoute = location.pathname.startsWith("/analytics/observability/");
  const { status } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setStatus = (v: string) =>
    void navigate({
      search: (prev) => ({ ...prev, status: runSearchFrom({ status: v }).status }),
      replace: true,
      resetScroll: false,
    });

  const [exactTotal, setExactTotal] = useState(0);
  // Which read is current: a slower answer for the filter before is dropped.
  const asked = useRef(0);
  useEffect(() => {
    if (!user) return;
    const ask = ++asked.current;
    void (async () => {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      // The exact count for the same window, read before the rows. Without it
      // the header presents the first page as the population — "200 swarm
      // runs" to an account that made a thousand this month, which is the
      // defect this page's sibling (/traces) already fixed.
      // The Status filter is part of the question, not a pass over the 200
      // rows read, so its count is exact past them too.
      let countQuery = supabase
        .from("swarm_runs")
        .select("id", { count: "exact", head: true })
        .gte("started_at", since);
      let rowsQuery = supabase
        .from("swarm_runs")
        .select(
          "id, swarm_name, status, started_at, finished_at, total_latency_ms, total_tokens_in, total_tokens_out, total_cost_usd, step_count, error_count",
        )
        .gte("started_at", since);
      if (status) {
        countQuery = countQuery.eq("status", status);
        rowsQuery = rowsQuery.eq("status", status);
      }
      const { count: exact, error: countError } = await countQuery;
      const { data, error } = await rowsQuery.order("started_at", { ascending: false }).limit(200);
      if (ask !== asked.current) return; // the filter changed while this was read
      if (error) {
        setLoadError(error.message);
        setRuns([]);
        return;
      }
      setLoadError(null);
      const rows = (data ?? []) as Run[];
      setRuns(rows);
      // A failed count is not worth failing the page over — rows on screen beat
      // a perfect label — but then the label claims only what it holds.
      setExactTotal(countError ? rows.length : (exact ?? rows.length));
    })();
  }, [user, status]);

  if (isDetailRoute) return <Outlet />;

  // A count and an empty state are claims only a completed read may make.
  const claim = listClaim({
    loaded: runs !== null,
    error: loadError,
    count: runs?.length ?? 0,
  });

  if (authLoading || !runs) {
    return (
      <div className="p-6 space-y-3">
        <MonitoringHeader current="swarms" description={SWARM_TRACES_DESCRIPTION} />
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <div>
        {/* A tab of Monitoring (Observability → Monitoring → Swarm traces),
            at its own address: a run's own page is under it. */}
        <MonitoringHeader
          current="swarms"
          description={SWARM_TRACES_DESCRIPTION}
          meta={
            <TitleCount>
              {claim.message === "error"
                ? `${UNKNOWN_COUNT} swarm runs`
                : countHeadline({ fetched: runs.length, total: exactTotal }, runNoun(status))}
            </TitleCount>
          }
        />
        {claim.message !== "error" &&
          !windowComplete({ fetched: runs.length, total: exactTotal }) && (
            <p className="mt-0.5 text-xs text-warning">
              Only the most recent {runs.length.toLocaleString()} are listed — anything below covers
              these, not all {exactTotal.toLocaleString()}.
            </p>
          )}
        <p className="text-muted-foreground mt-1 text-xs">
          Looking for single-agent or playground traces? See{" "}
          <Link to="/traces" className="underline">
            Traces
          </Link>
          . User activity lives in the{" "}
          <Link to="/audit" className="underline">
            Audit log
          </Link>
          .
        </p>
      </div>

      <QualityTrends />

      <div className="flex items-center gap-2">
        <Select value={status ?? "all"} onValueChange={setStatus}>
          <SelectTrigger aria-label="Status" className="h-9 w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {RUN_STATUSES.map((st) => (
              <SelectItem key={st} value={st}>
                {RUN_STATUS_LABELS[st]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Swarm</TableHead>
              <TableHead className="text-center">Status</TableHead>
              <TableHead className="text-right">Steps</TableHead>
              <TableHead className="text-right">Errors</TableHead>
              <TableHead
                className="text-right"
                title="Time the run's steps spent working, added up. A run that waited for an approval can take hours and work for none of them."
              >
                Step time
              </TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {claim.message === "error" && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm" role="alert">
                  <span className="text-warning">
                    Your swarm runs could not be loaded — {loadError}.
                  </span>
                  <span className="block text-muted-foreground">
                    Any runs you have are still recorded; this page just cannot list them right now.
                  </span>
                </TableCell>
              </TableRow>
            )}
            {claim.message === "empty" && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-8">
                  {runsEmptyText(status)}
                </TableCell>
              </TableRow>
            )}
            {runs.map((r) => (
              <TableRow key={r.id} className="hover:bg-muted/40">
                <TableCell className="text-xs font-mono text-muted-foreground p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {format(new Date(r.started_at), "MMM dd HH:mm:ss")}
                  </Link>
                </TableCell>
                <TableCell className="text-sm p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {r.swarm_name ?? "Untitled swarm"}
                  </Link>
                </TableCell>
                <TableCell className="text-center p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    <Badge
                      variant="outline"
                      className={
                        r.status === "success"
                          ? "border-emerald-500/40 text-emerald-500"
                          : r.status === "error"
                            ? "border-red-500/40 text-red-500"
                            : r.status === "running"
                              ? "border-amber-500/40 text-amber-500"
                              : "border-border text-muted-foreground"
                      }
                    >
                      {r.status}
                    </Badge>
                  </Link>
                </TableCell>
                <TableCell className="text-right text-xs font-mono p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {r.step_count}
                  </Link>
                </TableCell>
                <TableCell className="text-right text-xs font-mono p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {r.error_count}
                  </Link>
                </TableCell>
                <TableCell className="text-right text-xs font-mono p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {r.total_latency_ms}ms
                  </Link>
                </TableCell>
                <TableCell className="text-right text-xs font-mono p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {r.total_tokens_in}/{r.total_tokens_out}
                  </Link>
                </TableCell>
                <TableCell className="text-right text-xs font-mono p-0">
                  <Link
                    to="/analytics/observability/$runId"
                    params={{ runId: r.id }}
                    className="block p-2"
                  >
                    {formatUsd(r.total_cost_usd ?? 0)}
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
