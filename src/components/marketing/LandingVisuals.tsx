import type { ReactNode } from "react";
import {
  BadgeCheck,
  CheckCircle2,
  Database,
  EyeOff,
  FileText,
  Filter,
  Inbox,
  Mail,
  Plus,
  Presentation,
  Shield,
  ShieldCheck,
  Sigma,
  TriangleAlert,
  UserCheck,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

// Small pictures for the front page (2026-12-17), one per team and two for
// security and licensing. Each is an example of what that team sees, drawn in
// the theme's own colours so it reads in light and dark, and marked Example:
// the figures in them are made up, and say so. They are decorative to a
// screen reader (aria-hidden); the card beside each says the same in words.

/** The frame every picture sits in, with its Example mark. */
function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "relative h-[190px] overflow-hidden rounded-xl border border-border bg-background/80 p-3.5",
        className,
      )}
    >
      <span className="absolute right-2.5 top-2.5 rounded-full border border-border bg-card px-1.5 py-px text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
        Example
      </span>
      {children}
    </div>
  );
}

function Chip({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
      {Icon ? <Icon className="size-3" /> : null}
      {children}
    </span>
  );
}

/** Finance: a month-end pack that arrives as a PDF. */
export function FinanceVisual() {
  const bars = [38, 44, 41, 52, 49, 58, 55, 61, 57, 66, 63, 72];
  return (
    <Frame>
      <p className="text-[11px] font-semibold">Monthly results · November</p>
      <div className="mt-1.5">
        <Chip icon={Mail}>PDF to the leadership list · 1st, 07:00</Chip>
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {[
          ["Revenue", "4.82m", "+3.1%"],
          ["Margin", "41.2%", "+0.8 pt"],
          ["Cash", "12.6m", "+1.4%"],
        ].map(([label, value, change]) => (
          <div key={label} className="rounded-lg border border-border bg-card px-2 py-1.5">
            <p className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="text-sm font-semibold tabular-nums">{value}</p>
            <p className="text-[9px] tabular-nums text-emerald-600 dark:text-emerald-400">
              {change}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex h-10 items-end gap-1">
        {bars.map((h, i) => (
          <span
            key={i}
            className="flex-1 rounded-t-[3px] bg-primary/35 last:bg-primary"
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
    </Frame>
  );
}

/** Sales: a revenue forecast with its band, and customers likely to leave. */
export function SalesVisual() {
  // Twelve months actual, then six forecast, in the chart's own units.
  const actual = [62, 58, 60, 55, 57, 52, 50, 51, 46, 44, 45, 40];
  const forecast = [40, 38, 36, 35, 33, 31, 30];
  const x = (i: number) => 8 + i * 15;
  const line = (ys: number[], from: number) =>
    ys.map((y, i) => `${i === 0 ? "M" : "L"}${x(from + i)} ${y}`).join(" ");
  const band =
    forecast.map((y, i) => `${i === 0 ? "M" : "L"}${x(11 + i)} ${y - 3 - i * 1.6}`).join(" ") +
    " " +
    forecast
      .map((y, i) => [x(11 + i), y + 3 + i * 1.6] as const)
      .reverse()
      .map(([px, py]) => `L${px} ${py}`)
      .join(" ") +
    " Z";
  return (
    <Frame>
      <p className="text-[11px] font-semibold">Monthly revenue · next 6 months</p>
      <div className="mt-1 flex gap-3 text-[9px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 rounded bg-primary" /> Actual
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 rounded border-t border-dashed border-primary" /> Forecast
        </span>
      </div>
      <svg viewBox="0 0 280 78" className="mt-1 h-[86px] w-full" preserveAspectRatio="none">
        {[20, 40, 60].map((y) => (
          <line key={y} x1={0} x2={280} y1={y} y2={y} style={{ stroke: "var(--border)" }} />
        ))}
        <path d={band} style={{ fill: "color-mix(in oklch, var(--primary) 14%, transparent)" }} />
        <line
          x1={x(11)}
          x2={x(11)}
          y1={4}
          y2={76}
          style={{ stroke: "var(--muted-foreground)", strokeDasharray: "2 3" }}
        />
        <path
          d={line(
            actual.map((v) => 78 - v),
            0,
          )}
          style={{ stroke: "var(--primary)", strokeWidth: 2, fill: "none" }}
        />
        <path
          d={line(
            forecast.map((v) => 78 - v),
            11,
          )}
          style={{ stroke: "var(--primary)", strokeWidth: 2, fill: "none", strokeDasharray: "5 4" }}
        />
      </svg>
      <div className="mt-1.5">
        <Chip icon={Users}>14 customers likely to leave</Chip>
      </div>
    </Frame>
  );
}

function FlowStep({
  icon: Icon,
  title,
  detail,
  tone = "plain",
  action,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  tone?: "plain" | "ok";
  action?: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1">
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : "text-primary",
        )}
      />
      <span className="text-[11px] font-medium">{title}</span>
      <span className="truncate text-[10px] text-muted-foreground">{detail}</span>
      {action ? (
        <span className="ml-auto rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
          {action}
        </span>
      ) : null}
    </div>
  );
}

/** The short line between two steps of a flow. */
const Joint = () => <span className="ml-[15px] block h-1.5 w-px bg-primary/40" />;

/** Customer support: a ticket answered from help articles, held for approval. */
export function SupportVisual() {
  return (
    <Frame>
      <div className="pr-14">
        <FlowStep icon={Inbox} title="Ticket #4821" detail="Billing · refund" />
      </div>
      <Joint />
      <FlowStep icon={FileText} title="Draft reply" detail="from 3 help articles" />
      <Joint />
      <FlowStep icon={CheckCircle2} title="Checked" detail="every claim has a source" tone="ok" />
      <Joint />
      <FlowStep icon={UserCheck} title="Waiting for you" detail="" action="Approve" />
    </Frame>
  );
}

/** Operations: a nightly pipeline with checks, and a monitor that opened an incident. */
export function OpsVisual() {
  const nodes: [LucideIcon, string][] = [
    [Database, "Orders"],
    [Filter, "Clean"],
    [ShieldCheck, "Checks"],
    [Warehouse, "Lakehouse"],
  ];
  return (
    <Frame>
      <p className="text-[11px] font-semibold">Nightly orders load</p>
      <div className="mt-2.5 flex items-center">
        {nodes.map(([Icon, label], i) => (
          <div key={label} className="flex flex-1 items-center last:flex-none">
            <div className="flex w-14 flex-col items-center gap-1 rounded-lg border border-border bg-card py-1.5">
              <Icon className="size-3.5 text-primary" />
              <span className="text-[9.5px]">{label}</span>
            </div>
            {i < nodes.length - 1 ? <span className="h-px flex-1 bg-primary/40" /> : null}
          </div>
        ))}
      </div>
      <p className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground">
        <CheckCircle2 className="size-3 text-emerald-600 dark:text-emerald-400" />
        Ran at 02:00 · 1.2m rows · all checks passed
      </p>
      <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div>
          <p className="text-[11px] font-medium">Refunds above their usual range</p>
          <p className="text-[10px] text-muted-foreground">Incident opened · 06:12</p>
        </div>
      </div>
    </Frame>
  );
}

/** Data team: a metric defined once and certified, used everywhere. */
export function DataVisual() {
  return (
    <Frame>
      <div className="rounded-lg border border-border bg-card p-2.5 pr-14">
        <div className="flex items-center gap-1.5">
          <Sigma className="size-3.5 text-primary" />
          <span className="text-[11px] font-semibold">Net revenue</span>
          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/10 px-1.5 py-px text-[9px] font-medium text-emerald-700 dark:text-emerald-400">
            <BadgeCheck className="size-2.5" /> Certified
          </span>
        </div>
        <p className="mt-1 font-mono text-[10px] text-muted-foreground">
          sum(amount) − sum(refunds)
        </p>
      </div>
      <p className="mt-2.5 text-[9px] uppercase tracking-wide text-muted-foreground">Used by</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {["Sales dashboard", "AI analyst", "Board pack", "Churn model"].map((u) => (
          <span
            key={u}
            className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px]"
          >
            {u}
          </span>
        ))}
      </div>
      <p className="mt-2.5 text-[9px] uppercase tracking-wide text-muted-foreground">
        Table versions
      </p>
      <div className="mt-1 flex items-center gap-1">
        {["Today", "3 Dec", "28 Nov", "21 Nov"].map((v, i) => (
          <span
            key={v}
            className="flex items-center gap-1 text-[10px] text-muted-foreground first:font-medium first:text-foreground"
          >
            {i > 0 ? <span className="h-px w-2 bg-border" /> : null}
            <span className="size-1.5 rounded-full bg-primary" />
            {v}
          </span>
        ))}
      </div>
    </Frame>
  );
}

/** Leadership: a dashboard exported as a branded deck. */
export function LeadershipVisual() {
  return (
    <Frame>
      <div className="relative mx-auto mt-6 h-[100px] w-[74%]">
        <div className="absolute inset-0 translate-x-4 -translate-y-1 rounded-md border border-border bg-card/60" />
        <div className="absolute inset-0 translate-x-2 rounded-md border border-border bg-card/80" />
        <div className="absolute inset-0 flex flex-col rounded-md border border-border bg-card p-2.5 shadow-sm">
          <div className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-primary" />
            <span className="text-[10px] font-semibold">Q4 review</span>
          </div>
          <div className="mt-1.5 flex flex-1 items-end gap-3">
            <div>
              <p className="text-lg font-semibold leading-none tabular-nums">4.82m</p>
              <p className="mt-0.5 text-[9px] text-muted-foreground">Revenue, +3.1%</p>
            </div>
            <div className="flex h-10 flex-1 items-end gap-0.5">
              {[40, 55, 48, 62, 70, 66, 80].map((h, i) => (
                <span
                  key={i}
                  className="flex-1 rounded-t-[2px] bg-primary/60"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
          </div>
          <span className="mt-1.5 h-0.5 w-full rounded bg-primary/70" />
        </div>
      </div>
      <div className="mt-3 flex justify-center">
        <Chip icon={Presentation}>PowerPoint in your brand · or PDF</Chip>
      </div>
    </Frame>
  );
}

/** Security: one table as one viewer sees it, rows filtered and a column masked. */
export function AccessVisual() {
  const rows = [
    { region: "West", customer: "Acme Ltd", revenue: "48,200", shown: true },
    { region: "East", customer: "Birch & Co", revenue: "31,950", shown: false },
    { region: "West", customer: "Cedar Foods", revenue: "27,400", shown: true },
    { region: "East", customer: "Dune Retail", revenue: "19,880", shown: false },
  ];
  return (
    <Frame className="h-auto p-5">
      <div className="flex flex-wrap items-center gap-2 pr-14">
        <span className="text-xs font-semibold">Customers</span>
        <span className="text-[11px] text-muted-foreground">as the West sales team sees it</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Chip icon={Filter}>Row filter: region is West</Chip>
        <Chip icon={EyeOff}>Column mask: email</Chip>
      </div>
      <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
        <div className="grid grid-cols-[0.8fr_1.3fr_1.3fr_0.9fr] border-b border-border bg-muted/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          <span>Region</span>
          <span>Customer</span>
          <span>Email</span>
          <span className="text-right">Revenue</span>
        </div>
        {rows.map((r) => (
          <div
            key={r.customer}
            data-shown={r.shown}
            className="grid grid-cols-[0.8fr_1.3fr_1.3fr_0.9fr] items-center border-b border-border px-3 py-1.5 text-[11px] last:border-b-0 data-[shown=false]:text-muted-foreground/50 data-[shown=false]:line-through"
          >
            <span>{r.region}</span>
            <span className="truncate">{r.customer}</span>
            <span className="font-mono tracking-wider">••••@•••••</span>
            <span className="text-right tabular-nums">{r.revenue}</span>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[10px] text-muted-foreground">
        East rows never leave the database for this viewer; struck through here only to show what
        the filter removes.
      </p>
    </Frame>
  );
}

/** Licensing: the free administrator, the seats in use, and a key's year. */
export function SeatsVisual() {
  const people = ["AK", "MR", "JS", "LP"];
  return (
    <Frame className="h-auto p-5">
      <p className="text-xs font-semibold">Seats on a 6-seat licence</p>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <div className="flex flex-col items-center gap-1">
          <span className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Shield className="size-4" />
          </span>
          <span className="text-[10px] font-medium">Admin</span>
          <span className="text-[9px] text-muted-foreground">free</span>
        </div>
        <span className="mt-1 h-8 w-px bg-border" />
        {people.map((p) => (
          <div key={p} className="flex flex-col items-center gap-1">
            <span className="flex size-12 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-[11px] font-semibold text-primary">
              {p}
            </span>
            <span className="text-[10px]">Seat</span>
          </div>
        ))}
        {[0, 1].map((i) => (
          <div key={i} className="flex flex-col items-center gap-1">
            <span className="flex size-12 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground">
              <Plus className="size-4" />
            </span>
            <span className="text-[10px] text-muted-foreground">Free</span>
          </div>
        ))}
      </div>
      <div className="mt-5">
        <div className="flex h-7 overflow-hidden rounded-md text-[10px] font-medium">
          <span className="flex w-[14%] items-center justify-center bg-primary/20 text-primary">
            Trial
          </span>
          <span className="flex flex-1 items-center bg-primary/35 px-2 text-foreground">
            Licence term
          </span>
          <span className="flex w-[20%] items-center justify-center bg-amber-500/25 text-amber-800 dark:text-amber-300">
            Reminders
          </span>
        </div>
        <div className="mt-1 flex justify-between text-[9px] text-muted-foreground">
          <span>30 days</span>
          <span>weekly from 60 days before the end</span>
          <span>renew: seats kept</span>
        </div>
      </div>
    </Frame>
  );
}
