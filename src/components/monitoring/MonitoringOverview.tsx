// Monitoring → Overview: one look at every tab, and what needs attention.
//
// Each tile is its tab's headline figure, read the way that tab reads it, over
// the window it names, and opens the tab. What needs attention comes first:
// only what someone can act on (src/lib/monitoringOverview.ts). Everyone sees
// the tiles for Traces, Swarm traces and the Audit log; a superadmin sees the
// machines too.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Sparkline } from "@/components/monitoring/UsageHistory";
import { supabase } from "@/integrations/supabase/client";
import { useTokenRef } from "@/hooks/use-token-ref";
import { cn } from "@/lib/utils";
import { formatBytes, servicesSummary, type ServiceProbe } from "@/lib/serviceHealth";
import { formatMetric, serviceLabel, totalOverTime } from "@/lib/metricsHistory";
import type { MonitoringNavId } from "@/lib/monitoringTabs";
import { attentionItems, count, usd, type OverviewFigures } from "@/lib/monitoringOverview";
import {
  runSearchFrom,
  traceSearchFrom,
  type RunSearch,
  type TraceSearch,
} from "@/lib/statusFilters";
import { auditListEvents } from "@/utils/audit.functions";
import { logVolume, usageHistory } from "@/utils/monitoring.functions";

/** The overview's own figures are counts over a day: a minute between reads is plenty. */
const REFRESH_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;

/** A figure being read, read, or not readable (and why). Never 0 for "unknown". */
type Read<T> =
  { state: "loading" } | { state: "error"; reason: string } | { state: "ok"; value: T };
const LOADING = { state: "loading" } as const;

type Usage = { cpu: number | null; memory: number | null; points: [number, number][] };
type Stored = { bytes: number; datasets: number };
type Audit = { total: number; everyone: boolean };

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * A tab's address: /monitoring's own tabs by ?tab=, the rest are pages. With
 * `search`, Traces and Swarm traces open filtered to what was counted.
 */
function TabLink({
  tab,
  search,
  className,
  children,
}: {
  tab: MonitoringNavId;
  search?: TraceSearch | RunSearch;
  className?: string;
  children: ReactNode;
}) {
  if (tab === "traces")
    return (
      <Link to="/traces" search={traceSearchFrom(search ?? {})} className={className}>
        {children}
      </Link>
    );
  if (tab === "swarms")
    return (
      <Link
        to="/analytics/observability"
        search={runSearchFrom(search ?? {})}
        className={className}
      >
        {children}
      </Link>
    );
  if (tab === "audit")
    return (
      <Link to="/audit" className={className}>
        {children}
      </Link>
    );
  return (
    <Link to="/monitoring" search={{ tab }} className={className}>
      {children}
    </Link>
  );
}

function Tile({
  tab,
  label,
  read,
  figure,
  detail,
  extra,
}: {
  tab: MonitoringNavId;
  label: string;
  read: Read<unknown>;
  figure: () => ReactNode;
  detail: () => ReactNode;
  extra?: () => ReactNode;
}) {
  return (
    <TabLink
      tab={tab}
      className="group block rounded-lg border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums">
            {read.state === "ok" ? figure() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {read.state === "loading"
              ? "Reading…"
              : read.state === "error"
                ? `Could not be read: ${read.reason}`
                : detail()}
          </p>
        </div>
        {read.state === "ok" && extra?.()}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground group-hover:text-foreground">
        Open {label} →
      </p>
    </TabLink>
  );
}

export function MonitoringOverview({
  token,
  userId,
  isSuperadmin,
  services,
  servicesError,
  auto,
  refreshKey,
  active,
}: {
  token: string | undefined;
  userId: string | undefined;
  isSuperadmin: boolean;
  /** The page's own probes (a superadmin's), so the two never disagree. */
  services: ServiceProbe[];
  servicesError: boolean;
  auto: boolean;
  refreshKey: number;
  /** Whether this tab is shown: hidden, it asks nothing. */
  active: boolean;
}) {
  const { tokenRef, signedIn } = useTokenRef(token);
  const [traces, setTraces] = useState<Read<NonNullable<OverviewFigures["traces"]>>>(LOADING);
  const [runs, setRuns] = useState<Read<NonNullable<OverviewFigures["runs"]>>>(LOADING);
  const [audit, setAudit] = useState<Read<Audit>>(LOADING);
  const [usage, setUsage] = useState<Read<Usage>>(LOADING);
  const [logs, setLogs] = useState<Read<{ service: string; lines: number }[]>>(LOADING);
  const [stored, setStored] = useState<Read<Stored>>(LOADING);
  // Only the newest read is drawn: a slow answer must not paint over a newer one.
  const ask = useRef(0);

  const load = useCallback(async () => {
    const n = ++ask.current;
    const fresh = () => n === ask.current;
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const access_token = tokenRef.current;

    // What ran, read as Traces and Swarm traces read it (row-level security
    // decides whose), over the last 24 hours.
    const readTraces = async () => {
      const base = () =>
        supabase.from("execution_traces").select("id", { count: "exact", head: true });
      const [all, failed, rows] = await Promise.all([
        base().gte("created_at", since),
        base().gte("created_at", since).eq("status", "error"),
        supabase.from("execution_traces").select("cost_usd").gte("created_at", since).limit(1000),
      ]);
      const err = all.error ?? failed.error ?? rows.error;
      if (err) throw new Error(err.message);
      const total = all.count ?? 0;
      const got = (rows.data ?? []) as { cost_usd: number | null }[];
      // The cost is only said when every row was read: a sum of the first
      // thousand presented as the day's would be a smaller number than the truth.
      const cost =
        got.length === total ? got.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0) : null;
      return { total, failed: failed.count ?? 0, cost };
    };
    const readRuns = async () => {
      const base = () => supabase.from("swarm_runs").select("id", { count: "exact", head: true });
      const month = new Date(Date.now() - 30 * DAY_MS).toISOString();
      const [all, failed, waiting] = await Promise.all([
        base().gte("started_at", since),
        base().gte("started_at", since).eq("status", "error"),
        // Waiting is waiting however long ago it began: the 30 days Swarm
        // traces lists, not only today.
        base().gte("started_at", month).eq("status", "suspended"),
      ]);
      const err = all.error ?? failed.error ?? waiting.error;
      if (err) throw new Error(err.message);
      return { total: all.count ?? 0, failed: failed.count ?? 0, waiting: waiting.count ?? 0 };
    };
    const readAudit = async () => {
      const r = await auditListEvents({ data: { access_token, days: 1 } });
      if (!r.ok) throw new Error(r.error);
      return { total: r.total, everyone: r.is_admin };
    };
    const readUsage = async () => {
      const [cpu, mem] = await Promise.all(
        (["cpu", "memory"] as const).map((chart) =>
          usageHistory({ data: { access_token, chart, window: "1h", scope: "platform" } }),
        ),
      );
      if (!cpu.ok) throw new Error(cpu.reason);
      const now = (r: Awaited<ReturnType<typeof usageHistory>>) => {
        if (!r.ok) return null;
        const vals = totalOverTime(r.series, r.start, r.end, r.step).filter((p) => p.v !== null);
        return vals.length ? vals[vals.length - 1]!.v : null;
      };
      const points = totalOverTime(cpu.series, cpu.start, cpu.end, cpu.step)
        .filter((p): p is { t: number; v: number } => p.v !== null)
        .map((p) => [p.t, p.v] as [number, number]);
      return { cpu: now(cpu), memory: now(mem), points };
    };
    const readLogs = async () => {
      const r = await logVolume({ data: { access_token, window: "1h" } });
      if (!r.ok) throw new Error(r.reason);
      return r.services;
    };
    const readStored = async () => {
      // The same rows Stored data lists: this workspace's datasets.
      const { data, error } = await supabase
        .from("user_data_tables")
        .select("parquet_bytes")
        .eq("user_id", userId ?? "");
      if (error) throw new Error(error.message);
      const held = (data ?? []).filter((r) => (r.parquet_bytes ?? 0) > 0);
      return { bytes: held.reduce((s, r) => s + (r.parquet_bytes ?? 0), 0), datasets: held.length };
    };

    const settle = <T,>(p: Promise<T>, set: (r: Read<T>) => void) =>
      p.then(
        (value) => fresh() && set({ state: "ok", value }),
        (e) => fresh() && set({ state: "error", reason: reason(e) }),
      );
    const reads = [
      settle(readTraces(), setTraces),
      settle(readRuns(), setRuns),
      settle(readAudit(), setAudit),
    ];
    if (isSuperadmin) {
      reads.push(settle(readUsage(), setUsage), settle(readLogs(), setLogs));
      if (userId) reads.push(settle(readStored(), setStored));
    }
    await Promise.all(reads);
  }, [tokenRef, isSuperadmin, userId]);

  useEffect(() => {
    if (active && signedIn) void load();
  }, [active, signedIn, load, refreshKey]);

  useEffect(() => {
    if (!auto || !active || !signedIn) return;
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, active, signedIn, load]);

  const up = services.filter((s) => s.status === "up").length;
  const unhealthy = services.filter((s) => s.status === "degraded" || s.status === "down");
  const items = attentionItems({
    services:
      isSuperadmin && services.length > 0
        ? {
            total: services.length,
            unhealthy: unhealthy.length,
            down: unhealthy.filter((s) => s.status === "down").length,
          }
        : null,
    traces: traces.state === "ok" ? traces.value : null,
    runs: runs.state === "ok" ? runs.value : null,
  });
  // The verdict waits for every read it rests on, the service checks included.
  const servicesPending = isSuperadmin && services.length === 0 && !servicesError;
  const stillReading = servicesPending || [traces, runs].some((r) => r.state === "loading");
  const unread =
    [traces, runs].filter((r) => r.state === "error").length +
    (isSuperadmin && servicesError ? 1 : 0);

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <div className="border-b bg-muted/40 px-4 py-2">
          <p className="text-sm font-semibold">Needs attention</p>
        </div>
        {items.length > 0 ? (
          <ul className="divide-y">
            {items.map((it) => (
              <li key={it.id}>
                <TabLink
                  tab={it.tab}
                  search={it.search}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/40"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      it.tone === "critical" ? "bg-rose-500" : "bg-amber-500",
                    )}
                  />
                  <span className="sr-only">
                    {it.tone === "critical" ? "Problem: " : "Waiting: "}
                  </span>
                  <span className="min-w-0 flex-1">{it.text}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">Open →</span>
                </TabLink>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
            {stillReading ? (
              "Reading…"
            ) : unread > 0 ? (
              // Silence is not an answer when the reads failed: say which.
              "Not everything could be read; the tiles below say which."
            ) : (
              <>
                <CheckCircle2
                  className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                  aria-hidden
                />
                {isSuperadmin
                  ? "Nothing needs attention: every service answers, and nothing failed in the last 24 hours."
                  : "Nothing needs attention: nothing failed in the last 24 hours, and nothing is waiting for an approval."}
              </>
            )}
          </p>
        )}
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {isSuperadmin && (
          <Tile
            tab="health"
            label="Health"
            read={
              services.length > 0
                ? { state: "ok", value: services }
                : servicesError
                  ? { state: "error", reason: "the service checks did not answer" }
                  : LOADING
            }
            figure={() => (
              <>
                {up}{" "}
                <span className="text-base font-normal text-muted-foreground">
                  of {services.length}
                </span>
              </>
            )}
            detail={() =>
              `services healthy · ${servicesSummary({ services, unhealthy: unhealthy.length, errored: servicesError })}`
            }
          />
        )}
        {isSuperadmin && (
          <Tile
            tab="usage"
            label="Usage"
            read={usage}
            figure={() =>
              usage.state === "ok" && usage.value.cpu !== null
                ? formatMetric("cpu", usage.value.cpu)
                : "—"
            }
            detail={() =>
              usage.state === "ok"
                ? `CPU of every container now${
                    usage.value.memory !== null
                      ? `, ${formatMetric("memory", usage.value.memory)} of memory`
                      : ""
                  }`
                : ""
            }
            extra={() =>
              usage.state === "ok" && usage.value.points.length > 1 ? (
                <Sparkline
                  points={usage.value.points}
                  label="CPU of every container over the last hour"
                />
              ) : null
            }
          />
        )}
        {isSuperadmin && (
          <Tile
            tab="logs"
            label="Service logs"
            read={logs}
            figure={() =>
              logs.state === "ok"
                ? logs.value.reduce((s, x) => s + x.lines, 0).toLocaleString("en-US")
                : "—"
            }
            detail={() =>
              logs.state === "ok"
                ? `lines from ${count(logs.value.length, "service")} in the last hour${
                    logs.value[0] ? `, most from ${serviceLabel(logs.value[0].service)}` : ""
                  }`
                : ""
            }
          />
        )}
        <Tile
          tab="traces"
          label="Traces"
          read={traces}
          figure={() => (traces.state === "ok" ? traces.value.total.toLocaleString("en-US") : "—")}
          detail={() =>
            traces.state === "ok"
              ? `AI calls in the last 24 hours, ${traces.value.failed.toLocaleString("en-US")} failed${
                  traces.value.cost !== null ? ` · ${usd(traces.value.cost)}` : ""
                }`
              : ""
          }
        />
        <Tile
          tab="swarms"
          label="Swarm traces"
          read={runs}
          figure={() => (runs.state === "ok" ? runs.value.total.toLocaleString("en-US") : "—")}
          detail={() =>
            runs.state === "ok"
              ? `swarm runs in the last 24 hours, ${runs.value.failed.toLocaleString("en-US")} failed · ${count(
                  runs.value.waiting,
                  "run",
                )} waiting for an approval`
              : ""
          }
        />
        <Tile
          tab="audit"
          label="Audit log"
          read={audit}
          figure={() => (audit.state === "ok" ? audit.value.total.toLocaleString("en-US") : "—")}
          detail={() =>
            audit.state === "ok"
              ? `events in the last 24 hours, ${audit.value.everyone ? "everyone's" : "yours"}`
              : ""
          }
        />
        {isSuperadmin && (
          <Tile
            tab="storage"
            label="Stored data"
            read={stored}
            figure={() => (stored.state === "ok" ? formatBytes(stored.value.bytes) : "—")}
            detail={() =>
              stored.state === "ok"
                ? `held in columnar form, across ${count(stored.value.datasets, "dataset")}`
                : ""
            }
          />
        )}
      </div>
    </div>
  );
}
