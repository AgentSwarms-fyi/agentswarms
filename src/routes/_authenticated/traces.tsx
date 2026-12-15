import { TitleCount } from "@/components/PageHeader";
import { MonitoringHeader } from "@/components/monitoring/MonitoringHeader";
import { formatUsd } from "@/lib/usd";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { traceCountHeadline, windowComplete } from "@/lib/traceWindow";
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { formatMs } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Search,
  ScrollText,
  ChevronLeft,
  ChevronRight,
  Wrench,
  BookOpen,
  Download,
  Lock,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  getExecutionTraceDetail,
  getExecutionTraces,
  type ExecutionTraceRow,
} from "@/utils/traceLog.functions";
import {
  getDecision,
  getPassportForDecision,
  replayDecision,
  type DecisionChain,
} from "@/utils/provenance.functions";
import {
  DEFAULT_TRACE_RANGE,
  TRACE_STATUSES,
  TRACE_STATUS_LABELS,
  traceSearchFrom,
  type TraceRange,
  type TraceSearch,
  type TraceStatus,
} from "@/lib/statusFilters";
import { digestFormatOf, isDataRead, reproducibility } from "@/utils/provenance/actions";
import { recordOf, textOf } from "@/lib/jsonRecord";
import { traceToolCallList, turnRollup, type TurnRollup } from "@/lib/traceTurn";
import type { ReplayResult } from "@/utils/provenance/replay.server";

export const Route = createFileRoute("/_authenticated/traces")({
  // ?status= and ?range= set the Status and Date range filters, so a link
  // (Monitoring → Overview's "1 AI call failed in the last 24 hours") opens
  // on the calls it counted. Picking either writes it back, so a reload keeps it.
  validateSearch: traceSearchFrom,
  component: TracesPage,
  head: () => ({ meta: [{ title: "Traces — Monitoring — AgentSwarms" }] }),
});

// "Source", not "Agent": a row is any AI call, and most are not an agent's:
// Agent Chat ("Playground"), a swarm ("Swarm: <name>"), the assistant, a
// knowledge base ("KB: Embedding"), the gateway ("Gateway: <key>").
const TRACES_DESCRIPTION = "Every AI call, with its source, model, tokens, time and cost.";

type Trace = ExecutionTraceRow;

/** Why the chosen model could not run, from the trace's request payload. */
function fallbackReason(payload: unknown): string {
  return textOf(recordOf(recordOf(payload).model_fallback).reason);
}

const PAGE_SIZE = 25;

function TracesPage() {
  const { user, session } = useAuth();
  const fetchTraces = useServerFn(getExecutionTraces);
  const fetchTraceDetail = useServerFn(getExecutionTraceDetail);
  const fetchDecision = useServerFn(getDecision);
  const fetchPassport = useServerFn(getPassportForDecision);
  const runReplay = useServerFn(replayDecision);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const address = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const rangeFilter: TraceRange = address.range ?? DEFAULT_TRACE_RANGE;
  const statusFilter: TraceStatus | "all" = address.status ?? "all";
  const setAddress = (next: TraceSearch) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true, resetScroll: false });
  const setRangeFilter = (v: string) =>
    setAddress({ range: traceSearchFrom({ range: v }).range ?? DEFAULT_TRACE_RANGE });
  const setStatusFilter = (v: string) =>
    setAddress({ status: traceSearchFrom({ status: v }).status });
  const [notebooksOnly, setNotebooksOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Trace | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  // "Where did this come from?" — everything the decision touched, keyed by
  // the id stamped on this trace. Loaded per selection, never blocks the sheet.
  const [chain, setChain] = useState<DecisionChain | null>(null);
  // Counted with the SAME predicate the passport uses, so the screen and the
  // exported document can never disagree about how many reads there were.
  const readCount = chain?.events.filter((e) => isDataRead(e.action)).length ?? 0;
  // R612: judged read by read. A recorded snapshot alone used to badge a
  // knowledge-base answer "reproducible", while Replay re-ran nothing.
  const rep = chain ? reproducibility(chain.decision.lakehouse_snapshot_id, chain.events) : null;
  const [replay, setReplay] = useState<ReplayResult | null>(null);
  const [replaying, setReplaying] = useState(false);
  useEffect(() => {
    const id = selected?.decision_id;
    setChain(null);
    setReplay(null);
    if (!id) return;
    let live = true;
    fetchDecision({ data: { decisionId: id } })
      .then((c) => {
        if (live) setChain(c);
      })
      .catch(() => {
        if (live) setChain(null);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.decision_id]);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The exact row count for the active range. The fetch is capped (PostgREST
  // max-rows), so without this the header presents the loaded window as the
  // population — "1,000 traces" to an account holding 2,773.
  const [exactTotal, setExactTotal] = useState(0);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    const days =
      rangeFilter === "1d" ? 1 : rangeFilter === "7d" ? 7 : rangeFilter === "30d" ? 30 : 90;
    const since = new Date(Date.now() - days * 86400000).toISOString();
    if (!session?.access_token) {
      setTraces([]);
      setLoadError("Your session is still loading. Please retry in a moment.");
      setLoading(false);
      return;
    }
    try {
      const result = await fetchTraces({ data: { accessToken: session.access_token, days } });
      if (result.ok) {
        setTraces(result.traces as Trace[]);
        setExactTotal(result.total);
      } else {
        throw new Error(result.error);
      }
    } catch (serverError) {
      // This read is the browser's, which holds no key, so it leaves the prompts
      // out (R448): the row's figures still show, and opening one asks the server.
      const { data, error } = await supabase
        .from("execution_traces")
        .select(
          "id, agent_name, llm_provider, llm_model, latency_ms, tokens_in, tokens_out, cost_usd, status, error_message, created_at, parent_trace_id, pricing_missing:request_payload->>pricing_missing, fell_back_from:request_payload->model_fallback->>from",
        )
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) {
        console.error("Failed to load traces", serverError, error);
        setLoadError(error.message);
        setTraces([]);
      } else {
        setTraces((data ?? []).map((t) => ({ ...t, prompt: null })) as Trace[]);
        // Fallback path: same honesty, from the client. A failed count is not
        // worth failing the page over — rows on screen beat a perfect label —
        // but then the label claims only what it holds.
        const { count } = await supabase
          .from("execution_traces")
          .select("id", { count: "exact", head: true })
          .gte("created_at", since);
        setExactTotal(count ?? (data ?? []).length);
      }
    }
    setLoading(false);
  };

  const openTrace = async (trace: Trace) => {
    setSelected(trace);
    setDetailError(null);
    if (!session?.access_token) return;
    setDetailLoading(true);
    try {
      const result = await fetchTraceDetail({
        data: { accessToken: session.access_token, id: trace.id },
      });
      if (result.ok && result.trace) {
        setSelected(result.trace as Trace);
      } else if (!result.ok) {
        setDetailError(result.error);
      }
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Couldn’t load trace details");
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    load();
    // a load per user, token
    // and range; load is recreated each render and is not a reason to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, session?.access_token, rangeFilter]);

  const models = useMemo(
    () => Array.from(new Set(traces.map((t) => t.llm_model))).sort(),
    [traces],
  );
  const agents = useMemo(
    () => Array.from(new Set(traces.map((t) => t.agent_name))).sort(),
    [traces],
  );

  const isNotebookTrace = (name: string) =>
    name.startsWith("Notebook[") || name === "Notebook: AI Chat" || name === "Notebook: Embeddings";

  const notebookCount = useMemo(
    () => traces.filter((t) => isNotebookTrace(t.agent_name)).length,
    [traces],
  );

  const filtered = useMemo(() => {
    const s = search.toLowerCase();
    const matches = (t: Trace, kids: Trace[]) => {
      // A turn matches a status when it, or any call it made using tools,
      // ended so: a failed tool round is listed under its turn, not hidden.
      if (
        statusFilter !== "all" &&
        t.status !== statusFilter &&
        !kids.some((k) => k.status === statusFilter)
      )
        return false;
      if (notebooksOnly && !isNotebookTrace(t.agent_name)) return false;
      if (modelFilter !== "all" && t.llm_model !== modelFilter) return false;
      if (agentFilter !== "all" && t.agent_name !== agentFilter) return false;
      if (s && !`${t.agent_name} ${t.llm_model} ${t.prompt ?? ""}`.toLowerCase().includes(s))
        return false;
      return true;
    };
    // Child traces (tool rounds inside a chat turn) render indented under
    // their parent rather than interleaved with unrelated turns. A child
    // whose parent isn't in the loaded window falls back to a normal row.
    const loadedIds = new Set(traces.map((t) => t.id));
    const childrenOf = new Map<string, Trace[]>();
    for (const t of traces) {
      const pid = (t as Trace & { parent_trace_id?: string | null }).parent_trace_id;
      if (pid && loadedIds.has(pid)) {
        const list = childrenOf.get(pid) ?? [];
        list.push(t);
        childrenOf.set(pid, list);
      }
    }
    const out: (Trace & {
      isChild?: boolean;
      rollup?: {
        tokens_in: number;
        tokens_out: number;
        cost_usd: number;
        rounds: number;
        unpriced: boolean;
      };
    })[] = [];
    for (const t of traces) {
      const pid = (t as Trace & { parent_trace_id?: string | null }).parent_trace_id;
      if (pid && loadedIds.has(pid)) continue; // rendered under its parent
      const kids = (childrenOf.get(t.id) ?? []).slice().reverse(); // oldest round first
      if (!matches(t, kids)) continue;
      // Parent rows show the WHOLE TURN: their own usage plus every tool
      // round's. Billing-wise the split is deliberate (replayed finals keep
      // the parent's columns at zero so children carry the cost exactly
      // once); without this display roll-up an agent turn looked like it
      // cost nothing. A turn with any unpriced round is marked partial. The
      // same rule as Agent Chat's Trace tab (src/lib/traceTurn.ts, R602).
      const rollup = turnRollup(t, kids);
      if (rollup) {
        out.push({ ...t, rollup });
      } else {
        out.push(t);
      }
      for (const k of kids) out.push({ ...k, isChild: true });
    }
    return out;
  }, [traces, search, modelFilter, agentFilter, notebooksOnly, statusFilter]);

  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const hasClientFilters =
    search.trim() !== "" ||
    modelFilter !== "all" ||
    agentFilter !== "all" ||
    notebooksOnly ||
    statusFilter !== "all";
  const rangeLabel =
    rangeFilter === "1d"
      ? "the last day"
      : rangeFilter === "7d"
        ? "the last 7 days"
        : rangeFilter === "30d"
          ? "the last 30 days"
          : "the last 90 days";

  useEffect(() => {
    setPage(0);
  }, [search, modelFilter, agentFilter, rangeFilter, notebooksOnly, statusFilter]);

  if (loading && traces.length === 0) {
    return (
      <div className="p-6 space-y-4">
        <MonitoringHeader current="traces" description={TRACES_DESCRIPTION} />
        <Skeleton className="h-12" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (!loading && traces.length === 0) {
    return (
      <div className="p-6">
        <MonitoringHeader current="traces" description={TRACES_DESCRIPTION} />
        <EmptyState
          icon={ScrollText}
          title={loadError ? "Couldn’t load traces" : "No traces yet"}
          description={
            loadError
              ? loadError
              : "Traces are captured automatically when you run agents in the Playground. Swarm runs are on the Swarm traces tab."
          }
          action={
            <Button variant="outline" onClick={load} disabled={loading}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <div>
        {/* A tab of Monitoring (Observability → Monitoring → Traces), at its
            own address so every link here still works. */}
        <MonitoringHeader
          current="traces"
          description={`${TRACES_DESCRIPTION} Click a row for details.`}
          meta={
            <TitleCount>
              {hasClientFilters
                ? `${filtered.length.toLocaleString()} of the ${traces.length.toLocaleString()} loaded traces match`
                : traceCountHeadline({ fetched: traces.length, total: exactTotal }, rangeLabel)}
            </TitleCount>
          }
        />
        {!windowComplete({ fetched: traces.length, total: exactTotal }) && (
          <p className="mt-0.5 text-xs text-warning">
            Only the most recent {traces.length.toLocaleString()} are loaded — filters and counts
            below cover these, not all {exactTotal.toLocaleString()}. Narrow the date range for a
            complete window.
          </p>
        )}
      </div>

      {/* Filters */}
      <Card className="p-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Search prompt, source, model"
              placeholder="Search prompt, source, model..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-9"
            />
          </div>
          <Select value={agentFilter} onValueChange={setAgentFilter}>
            <SelectTrigger aria-label="Source" className="h-9 w-40">
              <SelectValue placeholder="Source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              {agents.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={modelFilter} onValueChange={setModelFilter}>
            <SelectTrigger aria-label="Model" className="h-9 w-48">
              <SelectValue placeholder="Model" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All models</SelectItem>
              {models.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger aria-label="Status" className="h-9 w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {TRACE_STATUSES.map((st) => (
                <SelectItem key={st} value={st}>
                  {TRACE_STATUS_LABELS[st]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={rangeFilter} onValueChange={setRangeFilter}>
            <SelectTrigger aria-label="Date range" className="h-9 w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1d">Last 24h</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant={notebooksOnly ? "default" : "outline"}
            aria-pressed={notebooksOnly}
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => setNotebooksOnly((v) => !v)}
            title="Show only traces from notebooks"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Notebooks
            {notebookCount > 0 && (
              <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px]">
                {notebookCount}
              </Badge>
            )}
          </Button>
        </div>
      </Card>

      {/* Table */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:h-9 [&_th]:text-[11px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
              <TableHead className="w-[140px]">Timestamp</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Model</TableHead>
              <TableHead className="text-right">Latency</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-center w-[90px]">Status</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.map((t) => (
              <TableRow
                key={t.id}
                onClick={() => void openTrace(t)}
                className="cursor-pointer border-b border-border/40 transition-colors odd:bg-muted/20 hover:bg-primary/5"
              >
                <TableCell className="text-xs text-muted-foreground font-mono tabular-nums">
                  {format(new Date(t.created_at), "MMM dd HH:mm:ss")}
                </TableCell>
                <TableCell
                  className={
                    (t as Trace & { isChild?: boolean }).isChild
                      ? "pl-8 text-xs text-muted-foreground"
                      : "text-sm font-medium"
                  }
                >
                  {(t as Trace & { isChild?: boolean }).isChild
                    ? `↳ ${t.agent_name}`
                    : t.agent_name}
                </TableCell>
                <TableCell className="text-xs font-mono text-muted-foreground">
                  {t.llm_model}
                  {t.fell_back_from && (
                    <Badge
                      variant="outline"
                      className="ml-1.5 border-amber-500/50 px-1 py-0 font-sans text-[10px] text-amber-700 dark:text-amber-400"
                      title={`${t.fell_back_from} could not run; this call ran on the default model`}
                    >
                      fallback
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="text-right text-xs font-mono tabular-nums">
                  {formatMs(t.latency_ms)}
                </TableCell>
                <TableCell
                  className="text-right text-xs font-mono tabular-nums"
                  title={
                    (t as { rollup?: { rounds: number } }).rollup
                      ? `Whole turn incl. ${(t as { rollup: { rounds: number } }).rollup.rounds} tool round(s)`
                      : undefined
                  }
                >
                  <span className="text-muted-foreground">
                    {(t as { rollup?: { tokens_in: number } }).rollup?.tokens_in ?? t.tokens_in}
                  </span>
                  <span className="text-muted-foreground/50 mx-0.5">/</span>
                  <span>
                    {(t as { rollup?: { tokens_out: number } }).rollup?.tokens_out ?? t.tokens_out}
                  </span>
                </TableCell>
                <TableCell className="text-center">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      t.status === "success"
                        ? "bg-success/10 text-success"
                        : t.status === "cancelled"
                          ? "bg-muted text-muted-foreground"
                          : "bg-destructive/10 text-destructive"
                    }`}
                  >
                    {t.status === "success" ? "ok" : t.status === "cancelled" ? "stopped" : "error"}
                  </span>
                </TableCell>
                <TableCell className="text-right text-xs font-mono tabular-nums">
                  {(() => {
                    const rollup = (t as { rollup?: { cost_usd: number; unpriced: boolean } })
                      .rollup;
                    const unpriced = rollup ? rollup.unpriced : t.pricing_missing === "true";
                    const amount = Number(rollup?.cost_usd ?? t.cost_usd);
                    // $0.0000 for a call nothing knew how to price reads as
                    // "free", and budgets summed exactly that. Label the gap.
                    if (unpriced && amount === 0) {
                      return (
                        <span
                          className="text-amber-600 dark:text-amber-400"
                          title="No price is known for this model — the amount is missing, not zero. The maintenance pass re-prices it once a rate is known."
                        >
                          unpriced
                        </span>
                      );
                    }
                    return (
                      <span
                        title={
                          unpriced
                            ? "Partial: this turn includes calls whose model has no known price."
                            : undefined
                        }
                      >
                        {formatUsd(amount)}
                        {unpriced ? "+?" : ""}
                      </span>
                    );
                  })()}
                </TableCell>
              </TableRow>
            ))}
            {paged.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-sm text-muted-foreground">
                  No traces match these filters
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border">
            <span className="text-xs text-muted-foreground">
              Page {page + 1} of {totalPages} · {filtered.length} results
            </span>
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="sm"
                aria-label="Previous page"
                title="Previous page"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                aria-label="Next page"
                title="Next page"
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Detail Sheet */}
      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full sm:max-w-2xl p-0 flex flex-col h-full">
          {selected && (
            <>
              <SheetHeader className="border-b border-border p-4 shrink-0">
                <SheetTitle className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${selected.status === "success" ? "bg-emerald-500" : selected.status === "cancelled" ? "bg-muted-foreground" : "bg-red-500"}`}
                  />
                  Trace details
                  <Badge variant="outline" className="ml-2 text-[10px] font-mono">
                    {selected.id.slice(0, 8)}
                  </Badge>
                  {selected.body_sealed && (
                    <Badge
                      variant="outline"
                      data-trace-sealed
                      className="text-[10px]"
                      title="Its prompt, messages, tool calls and reply are stored encrypted under your key."
                    >
                      <Lock className="mr-1 h-2.5 w-2.5" /> Encrypted under your key
                    </Badge>
                  )}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  {selected.agent_name} · {selected.llm_model} ·{" "}
                  {format(new Date(selected.created_at), "PPpp")}
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 min-h-0 overflow-y-auto">
                <div className="p-4 space-y-4 min-w-0">
                  {/* Metrics row: the whole turn when it made tool rounds, as
                      its row in the table says. The detail read showed the
                      answer's own row, $0 with 0 tokens for a replayed answer
                      (R602). */}
                  {(() => {
                    const turn =
                      selected.turn ?? (selected as Trace & { rollup?: TurnRollup }).rollup ?? null;
                    const unpriced = turn ? turn.unpriced : selected.pricing_missing === "true";
                    const amount = Number(turn ? turn.cost_usd : selected.cost_usd);
                    return (
                      <>
                        <div className="grid grid-cols-4 gap-2">
                          <Metric label="Latency" value={formatMs(selected.latency_ms)} />
                          <Metric
                            label="Tokens in"
                            value={(turn ? turn.tokens_in : selected.tokens_in).toLocaleString()}
                          />
                          <Metric
                            label="Tokens out"
                            value={(turn ? turn.tokens_out : selected.tokens_out).toLocaleString()}
                          />
                          <Metric
                            label="Cost"
                            value={
                              unpriced && amount === 0
                                ? "unpriced"
                                : `${formatUsd(amount)}${unpriced ? "+?" : ""}`
                            }
                          />
                        </div>
                        {turn && (
                          <p data-trace-whole-turn className="text-xs text-muted-foreground">
                            The whole turn: this answer and the {turn.rounds} call
                            {turn.rounds === 1 ? "" : "s"} to the model it made while using tools,
                            each listed under it in the table.
                          </p>
                        )}
                      </>
                    );
                  })()}

                  {selected.fell_back_from && (
                    <Section title="Model fallback">
                      <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
                        Ran on <span className="font-mono">{selected.llm_model}</span>, the default
                        model, because <span className="font-mono">{selected.fell_back_from}</span>{" "}
                        could not run
                        {fallbackReason(selected.request_payload)
                          ? `: ${fallbackReason(selected.request_payload)}`
                          : "."}
                      </p>
                    </Section>
                  )}

                  {selected.error_message && (
                    <Section title="Error">
                      <pre className="bg-destructive/10 border border-destructive/30 rounded-md p-3 text-xs text-destructive font-mono whitespace-pre-wrap break-all">
                        {selected.error_message}
                      </pre>
                    </Section>
                  )}

                  {selected.body_unreadable && (
                    <Section title="Text">
                      <p
                        data-trace-unreadable
                        className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs"
                      >
                        This trace's text cannot be read: {selected.body_unreadable}
                      </p>
                    </Section>
                  )}

                  {selected.body_dropped && (
                    <Section title="Text">
                      <p
                        data-trace-dropped
                        className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs"
                      >
                        Recorded without its text, because the owner's key could not be had at the
                        time.
                      </p>
                    </Section>
                  )}

                  {selected.prompt && (
                    <Section title="Prompt">
                      <div className="bg-muted/40 rounded-md p-3 text-xs whitespace-pre-wrap break-words">
                        {selected.prompt}
                      </div>
                    </Section>
                  )}

                  {chain && (
                    <Section title="Provenance">
                      <div className="space-y-2 text-xs">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-mono text-muted-foreground">
                            decision {chain.decision.id.slice(0, 8)}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5">
                            {chain.decision.kind.replace("_", " ")}
                          </span>
                          {rep?.reproducible ? (
                            <span
                              data-testid="provenance-reproducible"
                              className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400"
                              title={`Every data read went to the lakehouse and can be re-run as of snapshot ${chain.decision.lakehouse_snapshot_id}.`}
                            >
                              reproducible · snapshot {chain.decision.lakehouse_snapshot_id}
                            </span>
                          ) : rep && rep.rerunnable > 0 ? (
                            <span
                              data-testid="provenance-reproducible"
                              className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-400"
                              title={`${rep.rerunnable} of the ${rep.reads} reads went to the lakehouse and can be re-run as of snapshot ${chain.decision.lakehouse_snapshot_id}. The others went to stores that keep no history.`}
                            >
                              partly reproducible · {rep.rerunnable} of {rep.reads} reads · snapshot{" "}
                              {chain.decision.lakehouse_snapshot_id}
                            </span>
                          ) : (
                            <span
                              data-testid="provenance-reproducible"
                              className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-400"
                              title={
                                !rep?.snapshot
                                  ? "No lakehouse snapshot was recorded, so this answer is recorded but cannot be re-run as of that moment."
                                  : rep.reads > 0
                                    ? "None of this answer's reads went to the lakehouse, the one store here that keeps snapshot history, so none can be re-run as it was. What it read is listed below."
                                    : "This answer recorded no read that could be re-run."
                              }
                            >
                              recorded, not reproducible
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {chain.traces.length} model turn
                            {chain.traces.length === 1 ? "" : "s"} · {readCount} data read
                            {readCount === 1 ? "" : "s"}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            onClick={async () => {
                              try {
                                const p = await fetchPassport({
                                  data: { decisionId: chain.decision.id },
                                });
                                if (!p) return toast.error("Passport unavailable");
                                // The SIGNED bytes are what gets saved, with the
                                // signature beside them — a recipient must be able
                                // to verify without this instance re-deriving
                                // anything, so the canonical form is the artifact.
                                const file = JSON.stringify(
                                  {
                                    passport: JSON.parse(p.canonical),
                                    signature: p.signature,
                                    algorithm: p.algorithm,
                                    canonical: p.canonical,
                                  },
                                  null,
                                  2,
                                );
                                const url = URL.createObjectURL(
                                  new Blob([file], { type: "application/json" }),
                                );
                                const a = document.createElement("a");
                                a.href = url;
                                a.download = `answer-passport-${chain.decision.id.slice(0, 8)}.json`;
                                a.click();
                                URL.revokeObjectURL(url);
                                toast.success(
                                  p.signature
                                    ? "Passport downloaded (signed)"
                                    : "Passport downloaded (unsigned)",
                                );
                              } catch (e) {
                                toast.error((e as Error).message);
                              }
                            }}
                          >
                            <Download className="mr-1 h-3 w-3" /> Passport
                          </Button>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            disabled={replaying || readCount === 0}
                            onClick={async () => {
                              setReplaying(true);
                              try {
                                const r = await runReplay({
                                  data: { decisionId: chain.decision.id },
                                });
                                setReplay(r);
                                if (!r) toast.error("Replay unavailable");
                                else if (r.summary.unfaithful > 0)
                                  toast.error(
                                    `${r.summary.unfaithful} read(s) do not match the record`,
                                  );
                                else if (r.summary.nondeterministic > 0)
                                  toast.warning(
                                    `${r.summary.nondeterministic} read(s) use a query that does not answer the same way twice`,
                                  );
                                else if (r.summary.movedSince > 0)
                                  toast.warning(
                                    `${r.summary.movedSince} read(s) return different data today`,
                                  );
                                else if (r.summary.orderUnknown > 0)
                                  toast.info(
                                    `${r.summary.orderUnknown} older read(s) could not be checked: see why under each one`,
                                  );
                                else if (r.summary.replayed > 0)
                                  toast.success("Replayed — the data still matches");
                                else toast.info("Nothing on this decision could be replayed");
                              } catch (e) {
                                toast.error((e as Error).message);
                              } finally {
                                setReplaying(false);
                              }
                            }}
                          >
                            <RotateCcw className="mr-1 h-3 w-3" />
                            {replaying ? "Replaying…" : "Replay reads"}
                          </Button>
                          <span className="text-[10px] text-muted-foreground">
                            re-runs the recorded queries — against the original snapshot, and
                            against today
                          </span>
                        </div>
                        {replay && (
                          <div className="space-y-1 rounded-md border border-dashed p-2">
                            {replay.reads.map((r) => (
                              <div key={r.eventId} className="text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold">{r.action}</span>
                                  {r.asOf?.matchesRecord === true && (
                                    <span className="text-green-600 dark:text-green-500">
                                      matches the record
                                    </span>
                                  )}
                                  {r.asOf?.matchesRecord === false && (
                                    <span className="font-semibold text-destructive">
                                      does NOT match the record
                                    </span>
                                  )}
                                  {r.asOf?.nondeterministic && (
                                    <span className="text-amber-600 dark:text-amber-500">
                                      query is not deterministic — cannot be checked
                                    </span>
                                  )}
                                  {r.asOf?.orderUnknown && (
                                    <span className="text-muted-foreground">
                                      older record, order not fixed — cannot be checked
                                    </span>
                                  )}
                                  {r.asOf?.matchesRecord === null &&
                                    !r.asOf.error &&
                                    !r.asOf.nondeterministic &&
                                    !r.asOf.orderUnknown && (
                                      <span className="text-muted-foreground">
                                        re-ran; nothing to compare against
                                      </span>
                                    )}
                                  {/* No as-of run can mean two different things: the
                                      read could not run at all, or it ran against
                                      today only because its store keeps no history.
                                      Calling the second "not replayable" would hide a
                                      check that did happen. */}
                                  {!r.asOf && r.current && (
                                    <span className="text-muted-foreground">
                                      checked against today only
                                    </span>
                                  )}
                                  {!r.asOf && !r.current && (
                                    <span className="text-muted-foreground">not replayable</span>
                                  )}
                                </div>
                                {r.current?.matchesRecord === false &&
                                  !r.current.nondeterministic && (
                                    <div className="text-amber-600 dark:text-amber-500">
                                      returns different data today than when the answer was given
                                    </div>
                                  )}
                                {r.current?.matchesRecord === true && (
                                  <div className="text-muted-foreground">
                                    unchanged since the answer was given
                                  </div>
                                )}
                                {/* Only when the fingerprint itself is the obstacle. A
                                    non-deterministic query also leaves this null, and
                                    saying "older format" about a current-format digest
                                    would be simply untrue. */}
                                {r.current?.matchesRecord === null &&
                                  !r.current.error &&
                                  !r.current.nondeterministic &&
                                  r.recordedDigest !== null &&
                                  digestFormatOf(r.recordedDigest) === null && (
                                    <div className="text-muted-foreground">
                                      the fingerprint recorded for this read is in an older format,
                                      so today&rsquo;s result cannot be compared to it
                                    </div>
                                  )}
                                {(r.reason || r.current?.error) && (
                                  <div className="text-muted-foreground">
                                    {r.reason ?? r.current?.error}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {chain.events.length > 0 && (
                          <div className="space-y-1">
                            {chain.events.map((e) => {
                              const d = (e.detail ?? {}) as Record<string, unknown>;
                              const tables = Array.isArray(d.tables) ? (d.tables as string[]) : [];
                              return (
                                <div key={e.id} className="rounded-md bg-muted/40 p-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono font-semibold">
                                      {e.action}
                                      {!isDataRead(e.action) && (
                                        <span className="ml-1 font-sans text-[10px] font-normal text-muted-foreground">
                                          (not a data read)
                                        </span>
                                      )}
                                    </span>
                                    <span className="text-muted-foreground">
                                      {e.resource_name ?? e.resource_type ?? ""}
                                    </span>
                                  </div>
                                  {(tables.length > 0 || typeof d.via === "string") && (
                                    <div className="mt-0.5 text-[10px] text-muted-foreground">
                                      {tables.length > 0 && <>tables: {tables.join(", ")}</>}
                                      {tables.length > 0 && typeof d.via === "string" && " · "}
                                      {typeof d.via === "string" && <>via {d.via}</>}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {readCount === 0 && (
                          <div className="text-muted-foreground">
                            No data reads were recorded for this decision.
                          </div>
                        )}
                      </div>
                    </Section>
                  )}

                  {detailLoading && (
                    <div className="space-y-2">
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="h-24 w-full" />
                    </div>
                  )}

                  {detailError && (
                    <Section title="Details">
                      <div className="bg-destructive/10 border border-destructive/30 rounded-md p-3 text-xs text-destructive font-mono whitespace-pre-wrap break-all">
                        {detailError}
                      </div>
                    </Section>
                  )}

                  {Array.isArray(selected.tool_calls) && selected.tool_calls.length > 0 && (
                    <Section
                      title={`Tool calls (${traceToolCallList(selected.tool_calls).length})`}
                    >
                      <div className="space-y-1.5">
                        {selected.tool_calls.map((raw, i) => {
                          // Two shapes: the agent loop's events — a `tool_call`
                          // with a JSON `args` string, then a `tool_result` with
                          // `ok` and a preview — and older rows that kept
                          // `arguments` as an object. Each read as the object
                          // it should be (R353).
                          const tc = recordOf(raw);
                          const isResult = tc.type === "tool_result";
                          const body = isResult
                            ? String(tc.preview ?? "")
                            : tc.arguments !== undefined
                              ? JSON.stringify(tc.arguments, null, 2)
                              : textOf(tc.args);
                          return (
                            <div
                              key={i}
                              className="flex items-start gap-2 bg-muted/40 rounded-md p-2"
                            >
                              <Wrench
                                className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${
                                  isResult
                                    ? tc.ok
                                      ? "text-emerald-500"
                                      : "text-destructive"
                                    : "text-amber-500"
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-mono font-semibold break-all">
                                  {textOf(tc.name)}
                                  {isResult ? (tc.ok ? " · result" : " · failed") : ""}
                                </p>
                                {body && (
                                  <pre className="text-[10px] text-muted-foreground font-mono mt-0.5 whitespace-pre-wrap break-all">
                                    {body}
                                  </pre>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </Section>
                  )}

                  {selected.request_payload !== undefined && (
                    <Section title="Request payload">
                      <pre className="bg-background border border-border rounded-md p-3 text-[10px] leading-relaxed font-mono whitespace-pre-wrap break-all max-w-full">
                        {JSON.stringify(selected.request_payload, null, 2)}
                      </pre>
                    </Section>
                  )}

                  {selected.response_payload !== undefined && (
                    <Section title="Response payload">
                      <pre className="bg-background border border-border rounded-md p-3 text-[10px] leading-relaxed font-mono whitespace-pre-wrap break-all max-w-full">
                        {JSON.stringify(selected.response_payload, null, 2)}
                      </pre>
                    </Section>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-muted/40 rounded-md p-2">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className="text-sm font-mono font-semibold mt-0.5">{value}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
        {title}
      </h4>
      {children}
    </div>
  );
}
