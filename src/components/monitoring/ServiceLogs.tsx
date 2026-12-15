// Service logs on the Monitoring page (observability round O4): what every
// platform service wrote, from the log store, newest first.
//
// The filters are lists and a search box; the search goes to the store as
// literal text, never as query syntax (src/lib/logsQueries.ts). Sandboxes are
// not here: their output is people's code and data.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ChipButton } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useTokenRef } from "@/hooks/use-token-ref";
import { METRIC_WINDOWS, type MetricWindow } from "@/lib/metricsQueries";
import {
  LOG_PAGE,
  LOG_SEARCH_MAX,
  logClock,
  noLinesText,
  type LogEntry,
  type LogStream,
} from "@/lib/logsQueries";
import { serviceLabel } from "@/lib/metricsHistory";
import { logServices, serviceLogs } from "@/utils/monitoring.functions";

const LIVE_MS = 5_000;
const ALL = "__all__";

const SHOW: { value: LogStream | undefined; label: string }[] = [
  { value: undefined, label: "All" },
  { value: "stdout", label: "Output" },
  { value: "stderr", label: "Errors" },
];

/** A level the line states, in words: colour only repeats what the word says. */
const LEVEL_CLASSES: Record<string, string> = {
  error: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  fatal: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  warning: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
};

function LogLine({ e }: { e: LogEntry }) {
  const level = e.level?.toLowerCase() ?? null;
  const { day, time } = logClock(e.time);
  const label = serviceLabel(e.service);
  return (
    <li className="grid grid-cols-[5.5rem_9rem_1fr] gap-3 px-4 py-1.5 font-mono text-[11px] leading-5">
      <time dateTime={e.time} title={e.time} className="tabular-nums text-muted-foreground">
        {day && <span className="block">{day}</span>}
        {time}
      </time>
      <span className="truncate text-muted-foreground" title={label}>
        {label}
      </span>
      <span className="min-w-0 whitespace-pre-wrap break-words">
        {level && (
          <span
            className={cn(
              "mr-1.5 rounded px-1 py-px text-[10px] uppercase",
              LEVEL_CLASSES[level] ?? "bg-muted text-muted-foreground",
            )}
          >
            {level}
          </span>
        )}
        {e.stream === "stderr" && !level && (
          <span className="mr-1.5 rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">
            stderr
          </span>
        )}
        {e.component && <span className="mr-1.5 text-muted-foreground">[{e.component}]</span>}
        {e.message}
      </span>
    </li>
  );
}

export function ServiceLogs({
  token,
  refreshKey,
  active = true,
}: {
  token: string;
  refreshKey: number;
  /**
   * Whether its tab is the one shown. Hidden, Live stops asking; shown again
   * with Live on, the newest page is read at once. The lines and filters stay
   * as they were, older pages included.
   */
  active?: boolean;
}) {
  const [range, setRange] = useState<MetricWindow>("1h");
  const [service, setService] = useState<string>(ALL);
  const [stream, setStream] = useState<LogStream | undefined>(undefined);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [live, setLive] = useState(false);
  const [services, setServices] = useState<string[]>([]);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // What the lines shown were read for. An empty list describes that, not
  // filters picked since whose answer is still on its way.
  const [asked, setAsked] = useState<Parameters<typeof noLinesText>[0] | null>(null);
  // The token is read at each call, not keyed on: a session refresh must not
  // re-read the newest page over the older ones someone paged back to.
  const { tokenRef, signedIn } = useTokenRef(token);
  // Only the newest request is drawn: a slow answer for the filters just
  // left must not paint over the ones just chosen.
  const ask = useRef(0);

  // The search is sent a moment after typing stops, not on every key.
  useEffect(() => {
    const id = setTimeout(() => setSearch(typed.trim()), 400);
    return () => clearTimeout(id);
  }, [typed]);

  const load = useCallback(
    async (before?: string) => {
      const n = ++ask.current;
      setLoading(true);
      try {
        const [page, list] = await Promise.all([
          serviceLogs({
            data: {
              access_token: tokenRef.current,
              window: range,
              service: service === ALL ? undefined : service,
              stream,
              search: search || undefined,
              before,
            },
          }),
          before
            ? Promise.resolve(null)
            : logServices({ data: { access_token: tokenRef.current, window: range } }),
        ]);
        if (n !== ask.current) return;
        if (!page.ok) {
          setProblem(page.reason);
          setEntries([]);
          setMore(false);
        } else {
          setProblem(null);
          setEntries((prev) => (before ? [...prev, ...page.entries] : page.entries));
          setMore(page.entries.length === LOG_PAGE);
          setAsked({
            service: service === ALL ? undefined : serviceLabel(service),
            stream,
            search: search || undefined,
            window: METRIC_WINDOWS[range].label,
          });
        }
        if (list?.ok) setServices(list.services);
        setLoaded(true);
      } catch (e) {
        if (n === ask.current) setProblem((e as Error).message);
      } finally {
        if (n === ask.current) setLoading(false);
      }
    },
    [tokenRef, range, service, stream, search],
  );

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load, refreshKey]);

  // Live: the newest page again every few seconds, while no older page is
  // open and the tab is shown.
  useEffect(() => {
    if (!live || !active) return;
    const id = setInterval(() => void load(), LIVE_MS);
    return () => clearInterval(id);
  }, [live, active, load]);

  // Back on the tab with Live on: now, not in five seconds. Without Live the
  // lines are left as they were, so older pages someone was reading stay.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && live) void load();
    wasActive.current = active;
  }, [active, live, load]);

  const oldest = entries.length ? entries[entries.length - 1]!.time : null;
  // In name order: the store answers busiest first, which reads as no order.
  const choices = (
    service !== ALL && !services.includes(service) ? [service, ...services] : services
  )
    .map((s) => ({ id: s, label: serviceLabel(s) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-muted/40 px-4 py-2.5">
        <div>
          <p className="text-sm font-semibold">Service logs</p>
          <p className="text-[11px] text-muted-foreground">
            What every platform service wrote, newest first. Sandboxes are not included: their
            output is people&apos;s code and data.
          </p>
        </div>
        {loading && loaded && (
          <Loader2
            className="mt-1 h-3.5 w-3.5 animate-spin text-muted-foreground"
            aria-label="Updating"
          />
        )}
      </div>

      {/* One row of controls: which service, which stream, what text, how far back. */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <Select value={service} onValueChange={setService}>
          <SelectTrigger className="h-8 w-52 text-xs" aria-label="Service">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All services</SelectItem>
            {choices.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex gap-1.5" role="group" aria-label="Show">
          {SHOW.map((o) => (
            <ChipButton
              key={o.label}
              variant={stream === o.value ? "default" : "outline"}
              aria-pressed={stream === o.value}
              onClick={() => setStream(o.value)}
            >
              {o.label}
            </ChipButton>
          ))}
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={LOG_SEARCH_MAX}
            placeholder="Search the lines"
            aria-label="Search the lines"
            className="h-8 w-56 pl-7 text-xs"
          />
        </div>
        <div
          className="ml-auto flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Time range"
        >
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
          <div className="ml-2 flex items-center gap-1.5">
            <Switch id="logs-live" checked={live} onCheckedChange={setLive} />
            <Label htmlFor="logs-live" className="text-xs text-muted-foreground">
              Live
            </Label>
          </div>
        </div>
      </div>

      {problem ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-6">
          <p className="text-sm text-muted-foreground">{problem}</p>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={loading}
            onClick={() => void load()}
          >
            Try again
          </Button>
        </div>
      ) : !loaded || !asked ? (
        <p className="px-4 py-6 text-xs text-muted-foreground">Reading the log store…</p>
      ) : entries.length === 0 ? (
        <p className="px-4 py-6 text-xs text-muted-foreground">{noLinesText(asked)}</p>
      ) : (
        <>
          <ol
            className="mt-3 max-h-[28rem] divide-y overflow-y-auto border-t"
            aria-label="Log lines, newest first"
          >
            {entries.map((e, i) => (
              <LogLine key={`${e.time}-${i}`} e={e} />
            ))}
          </ol>
          <div className="flex items-center justify-between border-t px-4 py-2 text-[11px] text-muted-foreground">
            <span>
              {entries.length} line{entries.length === 1 ? "" : "s"}, newest first
            </span>
            {more && oldest && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                disabled={loading}
                onClick={() => {
                  setLive(false);
                  void load(oldest);
                }}
              >
                Older
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
