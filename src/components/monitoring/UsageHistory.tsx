// Usage over time on the Monitoring page (observability round O3): CPU,
// memory and network of every container of this install, from the bundled
// metrics store.
//
// Each chart draws ONE line, the install's total, and the table under it says
// which services make it up. An install runs a dozen services or more; a
// dozen coloured lines on one chart, in a palette of five colours, is a chart
// nobody can read. The tiles are the overview, the table is the detail and the
// text view at once.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { ChipButton } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  METRIC_CHARTS,
  METRIC_WINDOWS,
  type MetricChart,
  type MetricScope,
  type MetricWindow,
} from "@/lib/metricsQueries";
import {
  chartSummary,
  formatMetric,
  formatTick,
  serviceRows,
  totalOverTime,
  type ServiceRow,
  type TotalPoint,
} from "@/lib/metricsHistory";
import { usageHistory } from "@/utils/monitoring.functions";

type Reading = Awaited<ReturnType<typeof usageHistory>>;

const REFRESH_MS = 15_000;

/** The charts each view shows, in order. */
const VIEWS: Record<MetricScope, { label: string; charts: MetricChart[] }> = {
  platform: { label: "Platform services", charts: ["cpu", "memory", "network_in", "network_out"] },
  sandbox: { label: "Sandboxes", charts: ["containers", "cpu", "memory", "network_in"] },
};

function chartTitle(chart: MetricChart, scope: MetricScope): string {
  if (chart === "containers") return scope === "sandbox" ? "Sandboxes running" : "Containers";
  return METRIC_CHARTS[chart].title;
}

/** The newest collected value, or null when the range holds none. */
function latest(total: TotalPoint[]): TotalPoint | null {
  for (let i = total.length - 1; i >= 0; i--) if (total[i]!.v !== null) return total[i]!;
  return null;
}

/** A time of day, as the tiles show one. */
function clock(t: number): string {
  return new Date(t * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** A line of one figure over time, its newest point marked. Shared with the overview. */
export function Sparkline({ points, label }: { points: [number, number][]; label: string }) {
  const w = 120;
  const h = 28;
  if (points.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
  const t0 = points[0]![0];
  const t1 = points[points.length - 1]![0];
  const max = Math.max(...points.map((p) => p[1]));
  const x = (t: number) => (t1 === t0 ? w - 4 : 2 + ((t - t0) / (t1 - t0)) * (w - 8));
  const y = (v: number) => (max > 0 ? h - 4 - (v / max) * (h - 8) : h - 4);
  const d = points
    .map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`)
    .join("");
  const [lt, lv] = points[points.length - 1]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <path d={d} fill="none" stroke="var(--primary)" strokeWidth={1.5} strokeLinejoin="round" />
      <circle
        cx={x(lt)}
        cy={y(lv)}
        r={3}
        fill="var(--primary)"
        stroke="var(--card)"
        strokeWidth={1.5}
      />
    </svg>
  );
}

function TotalChart({
  chart,
  total,
  windowSeconds,
  height,
  summary,
}: {
  chart: MetricChart;
  total: TotalPoint[];
  windowSeconds: number;
  height: number;
  summary: string;
}) {
  const id = `usage-${chart}`;
  const hasData = total.some((p) => p.v !== null);
  const max = hasData ? Math.max(...total.map((p) => p.v ?? 0)) : 0;
  return (
    <div style={{ height }} role="img" aria-label={summary}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={total} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => formatTick(t, windowSeconds)}
            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={36}
          />
          <YAxis
            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
            tickFormatter={(v: number) => formatMetric(chart, v)}
            tickLine={false}
            axisLine={false}
            width={72}
            tickCount={3}
            // A quiet install still draws a floor-to-ceiling axis.
            domain={[0, max > 0 ? "auto" : 1]}
            allowDecimals={chart !== "containers"}
          />
          <Tooltip
            cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              fontSize: 12,
            }}
            labelStyle={{ color: "var(--muted-foreground)" }}
            labelFormatter={(t: number) =>
              new Date(t * 1000).toLocaleString(undefined, {
                weekday: windowSeconds > 24 * 3600 ? "short" : undefined,
                hour: "2-digit",
                minute: "2-digit",
              })
            }
            formatter={(v: unknown) => [
              typeof v === "number" ? formatMetric(chart, v) : "not collected",
              "Total",
            ]}
          />
          <Area
            type="monotone"
            dataKey="v"
            stroke="var(--primary)"
            strokeWidth={2}
            fill={`url(#${id})`}
            isAnimationActive={false}
            connectNulls={false}
            dot={false}
            activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function ServiceTable({
  rows,
  chart,
  title,
  windowLabel,
}: {
  rows: ServiceRow[];
  chart: MetricChart;
  title: string;
  windowLabel: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        Nothing ran here in the last {windowLabel}.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">
          {title} by service over the last {windowLabel}, busiest first
        </caption>
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th scope="col" className="px-4 py-2 font-medium">
              Service
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Last {windowLabel}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Now
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Peak
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.service}>
              <th scope="row" className="px-4 py-2 text-left font-normal">
                {r.label}
              </th>
              <td className="px-4 py-1.5">
                <Sparkline
                  points={r.points}
                  label={
                    r.live
                      ? `${r.label}: ${formatMetric(chart, r.now)} now, peak ${formatMetric(chart, r.peak)}`
                      : `${r.label}: last seen ${clock(r.at)}, peak ${formatMetric(chart, r.peak)}`
                  }
                />
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs tabular-nums">
                {/* Its newest value is old: say when it was last seen, never
                    pass that value off as what it uses now. */}
                {r.live ? (
                  formatMetric(chart, r.now)
                ) : (
                  <span
                    className="text-muted-foreground"
                    title={`Last value ${formatMetric(chart, r.now)}`}
                  >
                    last seen {clock(r.at)}
                  </span>
                )}
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                {formatMetric(chart, r.peak)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UsageHistory({
  token,
  auto,
  refreshKey,
  active = true,
}: {
  token: string;
  /** The page's Auto-refresh switch. */
  auto: boolean;
  /** Changes when the page's Refresh is pressed. */
  refreshKey: number;
  /**
   * Whether its tab is the one shown. A hidden tab keeps its choices but asks
   * the store nothing; shown again, it reads now at once.
   */
  active?: boolean;
}) {
  const [scope, setScope] = useState<MetricScope>("platform");
  const [range, setRange] = useState<MetricWindow>("1h");
  const [selected, setSelected] = useState<MetricChart>("cpu");
  const [readings, setReadings] = useState<Partial<Record<MetricChart, Reading>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the newest request's answer is drawn: a slow answer for the range
  // just left must not paint over the one just chosen.
  const ask = useRef(0);

  const charts = VIEWS[scope].charts;
  const shown = charts.includes(selected) ? selected : charts[0]!;
  const w = METRIC_WINDOWS[range];

  const load = useCallback(async () => {
    const n = ++ask.current;
    setLoading(true);
    try {
      const answers = await Promise.all(
        charts.map((chart) =>
          usageHistory({ data: { access_token: token, chart, window: range, scope } }).then(
            (r) => [chart, r] as const,
          ),
        ),
      );
      if (n !== ask.current) return;
      setReadings(Object.fromEntries(answers));
      setError(null);
    } catch (e) {
      if (n === ask.current) setError((e as Error).message);
    } finally {
      if (n === ask.current) setLoading(false);
    }
  }, [charts, token, range, scope]);

  // Charts end at now, so coming back to the tab reads them again; Refresh
  // pressed on another tab is picked up the same way.
  useEffect(() => {
    if (active) void load();
  }, [load, refreshKey, active]);

  useEffect(() => {
    if (!auto || !active) return;
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, active, load]);

  const totals = useMemo(() => {
    const out: Partial<Record<MetricChart, TotalPoint[]>> = {};
    for (const chart of charts) {
      const r = readings[chart];
      if (r?.ok) out[chart] = totalOverTime(r.series, r.start, r.end, r.step);
    }
    return out;
  }, [charts, readings]);

  const unavailable = charts
    .map((c) => readings[c])
    .find((r): r is Extract<Reading, { ok: false }> => r !== undefined && !r.ok);
  const selectedReading = readings[shown];
  // A newest point older than two steps (and a minute) is not "now".
  const staleBefore = Math.floor(Date.now() / 1000) - Math.max(60, w.step * 2);
  const rows = selectedReading?.ok ? serviceRows(selectedReading.series, staleBefore) : [];
  const firstLoad = Object.keys(readings).length === 0 && !error;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-muted/40 px-4 py-2.5">
        <div>
          <p className="text-sm font-semibold">Usage over time</p>
          <p className="text-[11px] text-muted-foreground">
            Every container of this install, collected every 15 seconds by the metrics store.
          </p>
        </div>
        {loading && !firstLoad && (
          <Loader2
            className="mt-1 h-3.5 w-3.5 animate-spin text-muted-foreground"
            aria-label="Updating"
          />
        )}
      </div>

      {/* One row of controls above the charts: what, and over how long. */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {(Object.keys(VIEWS) as MetricScope[]).map((s) => (
            <ChipButton
              key={s}
              variant={scope === s ? "default" : "outline"}
              aria-pressed={scope === s}
              onClick={() => setScope(s)}
            >
              {VIEWS[s].label}
            </ChipButton>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Time range">
          {(Object.keys(METRIC_WINDOWS) as MetricWindow[]).map((k) => (
            <ChipButton
              key={k}
              variant={range === k ? "default" : "outline"}
              aria-pressed={range === k}
              onClick={() => setRange(k)}
            >
              {METRIC_WINDOWS[k].label}
            </ChipButton>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="mx-4 mt-3 text-xs text-destructive">
          {error}
        </p>
      )}

      {unavailable ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{unavailable.reason}</p>
      ) : (
        <>
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            {charts.map((chart) => {
              const total = totals[chart] ?? [];
              const title = chartTitle(chart, scope);
              const now = latest(total);
              const values = total.map((p) => p.v).filter((v): v is number => v !== null);
              const peak = values.length ? Math.max(...values) : null;
              // The newest point is old when scraping stopped: say when it is from.
              const stale = now !== null && Date.now() / 1000 - now.t > Math.max(60, w.step * 2);
              return (
                <button
                  key={chart}
                  type="button"
                  aria-pressed={shown === chart}
                  onClick={() => setSelected(chart)}
                  className={cn(
                    "rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    shown === chart && "border-primary/60 ring-1 ring-primary/30",
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground">{title}</p>
                    {peak !== null && (
                      <p className="text-[10px] text-muted-foreground">
                        peak {formatMetric(chart, peak)}
                      </p>
                    )}
                  </div>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {firstLoad ? "…" : now ? formatMetric(chart, now.v!) : "—"}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {firstLoad
                      ? "reading the store"
                      : now === null
                        ? "nothing collected yet"
                        : stale
                          ? `last collected ${clock(now.t)}`
                          : "now"}
                  </p>
                  <div className="mt-2">
                    <TotalChart
                      chart={chart}
                      total={total}
                      windowSeconds={w.seconds}
                      height={110}
                      summary={chartSummary(title, w.label, chart, total)}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="border-t">
            <p className="px-4 pt-3 text-xs font-medium">
              {chartTitle(shown, scope)} by service{" "}
              <span className="font-normal text-muted-foreground">· busiest first</span>
            </p>
            {firstLoad ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">Reading the store…</p>
            ) : (
              <ServiceTable
                rows={rows}
                chart={shown}
                title={chartTitle(shown, scope)}
                windowLabel={w.label}
              />
            )}
          </div>
        </>
      )}
    </Card>
  );
}
