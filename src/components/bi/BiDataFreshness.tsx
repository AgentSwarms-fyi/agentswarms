// How old a dashboard's data is, and how often it refreshes (R576).
//
// The age moves as time passes (useNow), so "2m ago" becomes "3m ago" without
// a reload, and a dashboard that refreshes on a schedule says how often. The
// oldest widget decides the age, as on the shared page since it first showed
// one: a dashboard is only as fresh as its stalest tile.
import { CirclePause, Clock } from "lucide-react";

import { useNow } from "@/hooks/use-data-poll";
import { dashboardFreshness } from "@/lib/biFreshness";
import { cadenceText } from "@/lib/biScheduleCadence";
import { cn } from "@/lib/utils";

export type FreshnessSchedule = {
  cadence: string;
  at_hour: number;
  weekday: number;
  next_run_at: string;
} | null;

export function BiDataFreshness({
  widgets,
  schedule,
  className,
}: {
  widgets: { refreshed_at?: string | null }[];
  schedule?: FreshnessSchedule;
  className?: string;
}) {
  const now = useNow(30_000);
  const f = dashboardFreshness(widgets, now);
  const every = schedule ? cadenceText(schedule.cadence, schedule.at_hour, schedule.weekday) : null;
  const next = schedule ? Date.parse(schedule.next_run_at) : NaN;
  const title = [
    f ? `Oldest widget refreshed ${f.absolute}` : "No widget has been refreshed yet",
    every ? `Refreshes ${every}` : "No refresh schedule",
    Number.isFinite(next) && next > now
      ? `Next refresh ${new Date(next).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] tabular-nums",
        f?.stale
          ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
          : "border-border/60 bg-muted/50 text-muted-foreground",
        className,
      )}
      title={title}
      aria-label={title}
    >
      <Clock className="h-3 w-3" />
      {f ? `Data as of ${f.relative}` : "Data not refreshed yet"}
      {every && <span className="text-muted-foreground/80">· {every}</span>}
    </span>
  );
}

/**
 * Said by an open shared or embedded view when its checks for new data are
 * refused for good (R576): the link was switched off, the key disabled or
 * expired, the dashboard deleted. What is shown stays, and stops updating.
 */
export function BiStoppedUpdating({ reason, className }: { reason: string; className?: string }) {
  return (
    <p
      role="status"
      className={cn(
        "flex items-center gap-2 rounded-md border border-border/60 bg-muted/50 px-3 py-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <CirclePause className="h-3.5 w-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground">No longer updating.</span> {reason}
      </span>
    </p>
  );
}
