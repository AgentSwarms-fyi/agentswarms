import { PageHeader, TitleCount } from "@/components/PageHeader";
import { formatUsd } from "@/lib/usd";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { listClaim } from "@/lib/listClaim";
import { pageTraces, traceCountHeadline, windowComplete } from "@/lib/traceWindow";
import {
  KPI_DAYS,
  analyticsLoadSince,
  chartGapNote,
  coverageOf,
  customRangeEnd,
  kpiQualifier,
  lastDays,
  loadWindowLabel,
  meanLatencyMs,
  needsReload,
  spendBuckets,
} from "@/lib/analyticsWindow";
import { TeamSpend } from "@/components/observability/TeamSpend";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import {
  DollarSign,
  Cpu,
  Gauge,
  Bot,
  TrendingUp,
  TrendingDown,
  Sparkles,
  CalendarIcon,
  type LucideIcon,
} from "lucide-react";
import {
  format,
  subDays,
  subHours,
  subMonths,
  startOfMonth,
  differenceInHours,
  differenceInDays,
} from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useServerFn } from "@tanstack/react-start";
import { seedTraces } from "@/utils/observability.functions";
import { toast } from "sonner";
import type { DateRange } from "react-day-picker";
import { formatSpend, spendCaveat, spendTrend, sumSpend } from "@/lib/spendCompleteness";

type RangePreset = "24h" | "7d" | "1m" | "6m" | "custom";
const PRESETS: { id: RangePreset; label: string }[] = [
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "1m", label: "1m" },
  { id: "6m", label: "6m" },
  { id: "custom", label: "Custom" },
];

export const Route = createFileRoute("/_authenticated/analytics")({
  component: AnalyticsPage,
  head: () => ({ meta: [{ title: "Analytics — AgentSwarms" }] }),
});

// One line for all three headers (data, no data yet, a failed read), so the
// page says what it is for whichever one is showing.
const ANALYTICS_DESCRIPTION =
  "What your agents cost, how fast they answer and how often they fail.";

type Trace = {
  id: string;
  agent_name: string;
  llm_provider: string;
  llm_model: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  status: string;
  created_at: string;
  /** Text, not boolean: Postgres `->>` yields "true". */
  pricing_missing?: string | null;
};

const PROVIDER_COLORS: Record<string, string> = {
  openai: "hsl(142 71% 45%)",
  anthropic: "hsl(25 95% 55%)",
  google: "hsl(217 91% 60%)",
  local: "hsl(280 65% 60%)",
  openrouter: "hsl(190 90% 50%)",
  deepseek: "hsl(35 90% 55%)",
};

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  local: "Local",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
};

// Theme chart ramp (resolves per-theme; provider colours above stay semantic
// because a provider's identity colour carries meaning a ramp would erase).
const AGENT_COLORS = [
  "var(--chart-1)",
  "var(--chart-4)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-5)",
  "var(--nexus-glow)",
];

const tooltipStyle = {
  background: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--foreground)",
} as const;

function AnalyticsPage() {
  const { user } = useAuth();
  const seedFn = useServerFn(seedTraces);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  // Why the read failed, or null — every KPI on this page is derived from
  // `traces`, and the empty state offers a WRITE (the sample-data seeder), so
  // a failed read must never be allowed to impersonate an empty account.
  const [loadError, setLoadError] = useState<string | null>(null);
  // Exact row count for the same 30-day filter, so the header can say when
  // the fetched window is not the whole story.
  const [exactTotal, setExactTotal] = useState(0);
  const [preset, setPreset] = useState<RangePreset>("1m");
  const [customRange, setCustomRange] = useState<DateRange | undefined>();
  // Where the rows on hand start (R598): the earlier of the chart's range and
  // the cards' windows. A longer chart range reads further back; a shorter
  // one keeps what is loaded, since every figure filters to its own window.
  const [loadedSince, setLoadedSince] = useState<Date | null>(null);
  const [loadLabel, setLoadLabel] = useState("the last 30 days");
  const [fetching, setFetching] = useState(false);
  // Only the latest read may land: picking 6m and then a custom range must
  // not let the slower first read overwrite the second.
  const loadSeq = useRef(0);

  // Resolve active range
  const { rangeStart, rangeEnd, granularity, rangeLabel } = useMemo(() => {
    const now = new Date();
    let start: Date;
    let end: Date = now;
    let label = "";
    if (preset === "24h") {
      start = subHours(now, 24);
      label = "Last 24 hours";
    } else if (preset === "7d") {
      start = subDays(now, 7);
      label = "Last 7 days";
    } else if (preset === "1m") {
      start = subDays(now, 30);
      label = "Last 30 days";
    } else if (preset === "6m") {
      start = subMonths(now, 6);
      label = "Last 6 months";
    } else {
      start = customRange?.from ?? subDays(now, 7);
      end = customRangeEnd(customRange?.to, now);
      label = `${format(start, "MMM d")} – ${format(end, "MMM d, yyyy")}`;
    }
    const hours = differenceInHours(end, start);
    const days = differenceInDays(end, start);
    let g: "hour" | "day" | "week" = "day";
    if (hours <= 36) g = "hour";
    else if (days > 60) g = "week";
    return { rangeStart: start, rangeEnd: end, granularity: g, rangeLabel: label };
  }, [preset, customRange]);
  const wantedSince = useMemo(() => analyticsLoadSince(rangeStart, new Date()), [rangeStart]);

  const load = async (since: Date) => {
    const seq = ++loadSeq.current;
    const sinceDate = since.toISOString();
    setLoadError(null);
    setFetching(true);

    // Exact count first: the fetch below is paged and capped, and the header
    // must not present a page as the population. MEASURED before this change:
    // .limit(2000) was silently capped to 1,000 rows by PostgREST max-rows,
    // and the page said "1,000 traces over the last 30 days" to an account
    // holding 2,731 — spend, tokens and agent counts all inherited the
    // truncation, and average latency was biased 32% high.
    const { count, error: countError } = await supabase
      .from("execution_traces")
      .select("id", { count: "exact", head: true })
      .gte("created_at", sinceDate);
    if (seq !== loadSeq.current) return;
    if (countError) {
      setLoadError(countError.message);
      setLoading(false);
      setFetching(false);
      return;
    }

    // Page through in server-cap-sized steps. PAGE matches the PostgREST
    // max-rows default, so each .range() is one full page; MAX_ROWS bounds
    // the client work on very large accounts, and the header + KPI qualifier
    // say so when it bites (windowComplete goes false).
    // PAGE matches the PostgREST max-rows default so each range() is one full
    // page; MAX_ROWS bounds client work on very large accounts, and the header
    // + KPI qualifier say so when it bites (windowComplete goes false). The
    // loop lives in lib/traceWindow so its correctness is tested, not just
    // inspected — an errored page throws, aborting the load rather than
    // letting a fragment be summed as if whole.
    const PAGE = 1000;
    const MAX_ROWS = 5000;
    try {
      const all = await pageTraces<Trace>(
        async (offset, pageSize) => {
          const { data, error } = await supabase
            .from("execution_traces")
            .select(
              // pricing_missing rides along so the spend card can say when its total is
              // a floor. Same `->>` read the Traces page uses; Postgres returns it as
              // the text "true", not a boolean.
              "id, agent_name, llm_provider, llm_model, latency_ms, tokens_in, tokens_out, cost_usd, status, created_at, pricing_missing:request_payload->>pricing_missing",
            )
            .gte("created_at", sinceDate)
            .order("created_at", { ascending: false })
            .range(offset, offset + pageSize - 1);
          if (error) throw new Error(error.message);
          return { rows: (data ?? []) as Trace[] };
        },
        { pageSize: PAGE, maxRows: MAX_ROWS },
      );
      if (seq !== loadSeq.current) return;
      // Rows, count and window land together, so no render pairs one
      // window's rows with another's count or label.
      setTraces(all);
      setExactTotal(count ?? 0);
      setLoadedSince(since);
      setLoadLabel(loadWindowLabel(since, new Date()));
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setLoadError(e instanceof Error ? e.message : "Could not read traces");
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setFetching(false);
      }
    }
  };

  // Keyed on the user's id, not the object: a session refresh hands out a
  // new object and would re-read everything (R220).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    // Already reaching back far enough: every figure filters what it needs.
    if (!needsReload(loadedSince, wantedSince)) return;
    void load(wantedSince);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, wantedSince]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const result = await seedFn();
      if (result.seeded) {
        toast.success(`Seeded ${result.count} example traces`);
        await load(loadedSince ?? wantedSince);
      } else {
        toast.info(result.message);
      }
    } catch {
      toast.error("Seed failed");
    }
    setSeeding(false);
  };

  // KPI calculations
  const now = new Date();
  const monthStart = startOfMonth(now).getTime();
  const lastWeekStart = subDays(now, 7).getTime();
  const prevWeekStart = subDays(now, 14).getTime();
  // What the rows on hand reach back to: all of the read's window, or only
  // as far as the oldest row when the read stopped at its ceiling.
  const coverage = coverageOf(
    traces,
    windowComplete({ fetched: traces.length, total: exactTotal }),
  );
  // The cards and donuts that say "last 30 days" read exactly that, however
  // far back the chart made the page read (R598).
  const last30 = lastDays(traces, KPI_DAYS, now);

  // Totalled through sumSpend rather than a bare reduce so the card can say
  // when it is a floor. A call on a model with no known rate is recorded at $0
  // — correct on the row, silently under-counted once summed.
  const mtd = sumSpend(traces.filter((t) => new Date(t.created_at).getTime() >= monthStart));

  // Through sumSpend for the same reason the MTD total above is: a call on a
  // model with no known rate is recorded at $0, so a bare reduce produces a
  // floor that looks like an answer. These two fed a PERCENTAGE printed on the
  // very card whose value already carries a "+?" — one card saying both "this
  // total is at least this much" and "spend is down 40%", where the 40% could
  // be entirely an artifact of which week had the unpriced calls.
  const lastWeek = sumSpend(
    traces.filter((t) => new Date(t.created_at).getTime() >= lastWeekStart),
  );
  const prevWeek = sumSpend(
    traces.filter((t) => {
      const ts = new Date(t.created_at).getTime();
      return ts >= prevWeekStart && ts < lastWeekStart;
    }),
  );
  const trend = spendTrend(lastWeek, prevWeek);

  const totalTokensIn = last30.reduce((a, t) => a + t.tokens_in, 0);
  const totalTokensOut = last30.reduce((a, t) => a + t.tokens_out, 0);
  const avgLatency = meanLatencyMs(last30);
  const activeAgents = new Set(last30.map((t) => t.agent_name)).size;
  const kpiNote = kpiQualifier(coverage, now, traces.length);

  // Spend chart data, bucketed by granularity. The true figures: rounding the
  // data to 4 places drew a sub-cent cost as 0 (R202); the tooltip formats
  // it. A bucket the read does not reach is null, a gap, never $0 (R598).
  const spendChart = useMemo(
    () => spendBuckets(traces, { start: rangeStart, end: rangeEnd, granularity }, coverage),
    // `coverage` is derived from these two each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [traces, exactTotal, rangeStart, rangeEnd, granularity],
  );
  const chartNote = fetching ? null : chartGapNote(coverage, rangeStart, traces.length);

  // Cost by provider, over the 30 days its card names
  const costByProvider = useMemo(() => {
    const m: Record<string, number> = {};
    lastDays(traces, KPI_DAYS, new Date()).forEach((t) => {
      m[t.llm_provider] = (m[t.llm_provider] ?? 0) + Number(t.cost_usd);
    });
    return Object.entries(m).map(([name, value]) => ({
      name: PROVIDER_LABELS[name] ?? name,
      rawName: name,
      value,
    }));
  }, [traces]);

  // Cost by agent, over the same 30 days
  const costByAgent = useMemo(() => {
    const m: Record<string, number> = {};
    lastDays(traces, KPI_DAYS, new Date()).forEach((t) => {
      m[t.agent_name] = (m[t.agent_name] ?? 0) + Number(t.cost_usd);
    });
    return Object.entries(m)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [traces]);

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  const claim = listClaim({ loaded: !loading, error: loadError, count: traces.length });

  if (claim.message === "error") {
    return (
      <div className="p-6">
        <PageHeader title="Analytics" description={ANALYTICS_DESCRIPTION} className="mb-6" />
        <Card role="alert" className="p-12 text-center border-dashed border-warning/40">
          <h3 className="text-lg font-semibold mb-2 text-warning">
            Your traces could not be loaded
          </h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
            {loadError}. Your execution history has not gone anywhere — this page just cannot read
            it right now. Sample data is deliberately not offered here: seeding from a failed read
            would mix example traces into an account that may hold real ones.
          </p>
          <Button variant="outline" onClick={() => void load(wantedSince)}>
            Try again
          </Button>
        </Card>
      </div>
    );
  }

  if (traces.length === 0) {
    return (
      <div className="p-6">
        <PageHeader title="Analytics" description={ANALYTICS_DESCRIPTION} className="mb-6" />
        <Card className="p-12 text-center border-dashed">
          <Sparkles className="h-12 w-12 text-primary mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No execution data yet</h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
            Once your agents start running, traces will appear here automatically. Want to explore
            the dashboard with realistic sample data?
          </p>
          <Button onClick={handleSeed} disabled={seeding}>
            {seeding ? "Seeding..." : "Generate sample data"}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div>
        <PageHeader
          title="Analytics"
          description={ANALYTICS_DESCRIPTION}
          meta={
            <TitleCount>
              {traceCountHeadline({ fetched: traces.length, total: exactTotal }, loadLabel)}
            </TitleCount>
          }
        />
        {kpiNote && <p className="mt-0.5 text-xs text-warning">{kpiNote}</p>}
      </div>

      {/* Admin-only: instance-wide spend by user and group */}
      <TeamSpend />

      {/* KPI Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          icon={DollarSign}
          label="Spend (MTD)"
          value={formatSpend(mtd)}
          // Both caveats, because they are different facts: one about this
          // month's total, one about whether last week can be compared at all.
          subtext={[spendCaveat(mtd), trend.caveat].filter(Boolean).join(" ") || undefined}
          // Absent rather than zero. A 0% arrow is a claim that nothing
          // changed, which is not what "cannot be compared" means.
          trend={trend.pct ?? undefined}
          trendLabel="vs last week"
        />
        <KpiCard
          icon={Cpu}
          label="Total tokens"
          value={`${((totalTokensIn + totalTokensOut) / 1000).toFixed(1)}K`}
          subtext={`${(totalTokensIn / 1000).toFixed(0)}K in · ${(totalTokensOut / 1000).toFixed(0)}K out, last 30 days`}
        />
        <KpiCard
          icon={Gauge}
          label="Avg latency"
          value={`${avgLatency}ms`}
          subtext="mean across all models, last 30 days"
        />
        <KpiCard
          icon={Bot}
          label="Active agents"
          value={String(activeAgents)}
          subtext="ran in last 30 days"
        />
      </div>

      {/* Spend over time */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base">Spend over time</CardTitle>
            <p className="text-xs text-muted-foreground">
              {rangeLabel} · bucketed by {granularity}
              {fetching ? " · loading…" : ""}
            </p>
            {chartNote && <p className="mt-0.5 text-xs text-warning">{chartNote}</p>}
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <div className="inline-flex rounded-md border border-border bg-background p-0.5">
              {PRESETS.map((p) => (
                <button
                  aria-pressed={preset === p.id}
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={cn(
                    "px-2.5 py-1 text-xs font-medium rounded transition-colors",
                    preset === p.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset === "custom" && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 text-xs">
                    <CalendarIcon className="h-3.5 w-3.5 mr-1.5" />
                    {customRange?.from
                      ? customRange.to
                        ? `${format(customRange.from, "MMM d")} – ${format(customRange.to, "MMM d")}`
                        : format(customRange.from, "MMM d, yyyy")
                      : "Pick dates"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="end">
                  <Calendar
                    mode="range"
                    selected={customRange}
                    onSelect={setCustomRange}
                    numberOfMonths={2}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={spendChart}>
              <defs>
                <linearGradient id="costGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.4} />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
              <YAxis
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                tickFormatter={(v: number) => `$${v.toFixed(2)}`}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelStyle={{ color: "var(--foreground)" }}
                itemStyle={{ color: "var(--foreground)" }}
                formatter={(v: unknown) => [
                  typeof v === "number" ? formatUsd(v) : "not loaded",
                  "Cost",
                ]}
              />
              <Area
                type="monotone"
                dataKey="cost"
                // A bucket the read did not reach is a gap, not a fall to $0.
                connectNulls={false}
                stroke="var(--primary)"
                strokeWidth={2}
                fill="url(#costGradient)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Donut charts */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cost by provider</CardTitle>
            <p className="text-xs text-muted-foreground">Last 30 days</p>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={costByProvider}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={90}
                  paddingAngle={2}
                  stroke="var(--card)"
                  strokeWidth={2}
                  cornerRadius={4}
                >
                  {costByProvider.map((e) => (
                    <Cell key={e.rawName} fill={PROVIDER_COLORS[e.rawName] ?? "var(--muted)"} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={{ color: "var(--foreground)" }}
                  itemStyle={{ color: "var(--foreground)" }}
                  formatter={(v: number) => formatUsd(v)}
                />
                <Legend
                  wrapperStyle={{ fontSize: 11 }}
                  iconType="circle"
                  iconSize={8}
                  formatter={(value: string) => (
                    <span style={{ color: "var(--foreground)" }}>{value}</span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cost by agent</CardTitle>
            <p className="text-xs text-muted-foreground">Top 6 spenders, last 30 days</p>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={costByAgent}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={90}
                  paddingAngle={2}
                  stroke="var(--card)"
                  strokeWidth={2}
                  cornerRadius={4}
                >
                  {costByAgent.map((_, i) => (
                    <Cell key={i} fill={AGENT_COLORS[i % AGENT_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={{ color: "var(--foreground)" }}
                  itemStyle={{ color: "var(--foreground)" }}
                  formatter={(v: number) => formatUsd(v)}
                />
                <Legend
                  wrapperStyle={{ fontSize: 11 }}
                  iconType="circle"
                  iconSize={8}
                  formatter={(value: string) => (
                    <span style={{ color: "var(--foreground)" }}>{value}</span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  trend,
  trendLabel,
  subtext,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  trend?: number;
  trendLabel?: string;
  subtext?: string;
}) {
  const isUp = (trend ?? 0) > 0;
  const isDown = (trend ?? 0) < 0;
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-muted-foreground">{label}</span>
          <Icon className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="text-2xl font-bold tracking-tight">{value}</div>
        {trend !== undefined ? (
          <div className="flex items-center gap-1 mt-1.5">
            <Badge
              variant="outline"
              className={`text-[10px] px-1.5 py-0 h-4 ${
                isUp
                  ? "text-red-400 border-red-500/30 bg-red-500/5"
                  : isDown
                    ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/5"
                    : "text-muted-foreground"
              }`}
            >
              {isUp ? (
                <TrendingUp className="h-2.5 w-2.5 mr-0.5" />
              ) : isDown ? (
                <TrendingDown className="h-2.5 w-2.5 mr-0.5" />
              ) : null}
              {(trend > 0 ? "+" : "") + trend.toFixed(1)}%
            </Badge>
            <span className="text-[10px] text-muted-foreground">{trendLabel}</span>
          </div>
        ) : (
          <p className="text-[10px] text-muted-foreground mt-1.5">{subtext}</p>
        )}
      </CardContent>
    </Card>
  );
}
