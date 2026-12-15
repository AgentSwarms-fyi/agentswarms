// The top of every Monitoring tab: the page's title, what the open tab is
// for, and the tab bar. Shared by /monitoring and by the three tabs that are
// pages at their own addresses (/traces, /analytics/observability, /audit), so
// moving between them reads as one page.
//
// Links, not a tab widget: three of the tabs are other pages, and an address
// per tab is what lets a bookmark, a doc or another page open one.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  Database,
  FileClock,
  LineChart,
  Network,
  ScrollText,
  Server,
} from "lucide-react";

import { PageHeader } from "@/components/PageHeader";
import { useIamState } from "@/hooks/use-iam";
import { cn } from "@/lib/utils";
import { monitoringNavFor, type MonitoringNavId } from "@/lib/monitoringTabs";

const ICONS: Record<MonitoringNavId, typeof Activity> = {
  health: Activity,
  usage: LineChart,
  logs: Server,
  traces: ScrollText,
  swarms: Network,
  audit: FileClock,
  storage: Database,
};

// Tighter than the shared tab strip (px-2, not px-3): seven tabs fit a page
// 800 px wide with the menu closed (measured: 761 px of tabs in 730 at px-3).
const TAB_CLASS =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const ACTIVE_CLASS = "bg-background text-foreground shadow";
const IDLE_CLASS = "hover:text-foreground";

/** Services needing attention, for the Health tab's label: a number, red when one is down. */
export type HealthCount = { count: number; anyDown: boolean };

export function MonitoringHeader({
  current,
  description,
  meta,
  actions,
  health,
}: {
  current: MonitoringNavId;
  description: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Only /monitoring reads service health; elsewhere the label has no count. */
  health?: HealthCount;
}) {
  const { isSuperadmin } = useIamState();
  const tabs = monitoringNavFor(isSuperadmin);
  return (
    <div className="mb-4">
      <PageHeader
        title="Monitoring"
        description={description}
        meta={meta}
        actions={actions}
        className="mb-4"
      />
      {/* Seven tabs do not fit a phone's width: the bar scrolls on its own
          rather than pushing the page sideways. */}
      <nav aria-label="Monitoring" className="max-w-full overflow-x-auto">
        <div className="inline-flex h-9 items-center rounded-lg bg-muted p-1 text-muted-foreground">
          {tabs.map((t) => {
            const Icon = ICONS[t.id];
            const active = t.id === current;
            const label = (
              <>
                <Icon className="h-3.5 w-3.5" aria-hidden /> {t.label}
                {t.id === "health" && health && health.count > 0 && (
                  <>
                    <span
                      aria-hidden
                      className={cn(
                        "rounded-full px-1.5 text-[10px] font-semibold tabular-nums",
                        health.anyDown
                          ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400",
                      )}
                    >
                      {health.count}
                    </span>
                    <span className="sr-only">
                      , {health.count} {health.count === 1 ? "service needs" : "services need"}{" "}
                      attention
                    </span>
                  </>
                )}
              </>
            );
            const className = cn(TAB_CLASS, active ? ACTIVE_CLASS : IDLE_CLASS);
            return "tab" in t ? (
              // Between /monitoring's own tabs the address is replaced, not
              // pushed: Back leaves the page rather than stepping through tabs.
              <Link
                key={t.id}
                to="/monitoring"
                search={{ tab: t.tab }}
                replace={
                  current === "health" ||
                  current === "usage" ||
                  current === "logs" ||
                  current === "storage"
                }
                aria-current={active ? "page" : undefined}
                className={className}
              >
                {label}
              </Link>
            ) : (
              <Link
                key={t.id}
                to={t.to}
                aria-current={active ? "page" : undefined}
                className={className}
              >
                {label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
