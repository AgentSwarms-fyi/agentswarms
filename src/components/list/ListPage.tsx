// The one way a library page lists its things (agents, swarms, pipelines,
// models, dashboards…), so every one of them reads the same (2026-12-17).
//
//   <PageHeader title meta={<TitleCount>} description actions />  (as every page)
//   <ListTabs />        the page's sections: All, Owned by me, Shared with me…
//   <ListToolbar />     one row: a search, then a few filters and switches
//   <ListTable />       the name first (a link), a few facts, the owner, the
//                       date, then the row's own actions
//
// A list shows only what helps someone choose; the rest is one click away, on
// the thing's own page. Builders and editors open from the list, never beside
// it. Rows are a table, not cards: dense lists read faster in rows, and the
// eye finds the same column in the same place on every page.
//
// The surface matches the Sheets gallery (the user's bar, 2026-12-17): the
// table is a card on the page, with a hairline border and a soft shadow; the
// search is the toolbar's main control, with "/" to reach it; each name has a
// small tile, as each workbook has its thumbnail.
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { identityHue } from "@/lib/identityHue";
import { cn } from "@/lib/utils";

// ── Tabs ────────────────────────────────────────────────────────────────────

/** `count` may be text: "—" when a failed read leaves the number unknown. */
export type ListTab = { id: string; label: string; count?: number | string };

export function ListTabs({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: ListTab[];
  value: string;
  onChange: (id: string) => void;
  /** What the tabs choose between, for screen readers: "Which agents". */
  label: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        // The baseline is an inset shadow, not a border, so the active tab's underline
        // covers it without spilling out of a box that scrolls sideways.
        "flex gap-6 overflow-x-auto [scrollbar-width:none] shadow-[inset_0_-1px_0_var(--border)]",
        className,
      )}
    >
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 border-b-2 px-0.5 pb-2.5 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px text-[11px] font-medium tabular-nums",
                  on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                )}
              >
                {t.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

/** Typing here means "/" is text, not a request for the search box. */
function typingSomewhere(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filters,
  onFiltersClick,
  filtersActive,
  end,
  count,
  className,
}: {
  search: string;
  onSearch: (q: string) => void;
  /** Says what the search looks in: "Search by name, description or model". */
  placeholder: string;
  /** A few selects or toggles, to the right of the search. */
  filters?: ReactNode;
  /** When given, a filter button leads the row (for a page with more filters than fit). */
  onFiltersClick?: () => void;
  filtersActive?: boolean;
  /** Right-aligned, last: a view switch, an export. */
  end?: ReactNode;
  /** Beside the search: "12 agents", "3 of 12 agents". */
  count?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // "/" reaches the search from anywhere on the page, as in the Sheets gallery.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (typingSomewhere(e.target)) return;
      if (document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      {onFiltersClick ? (
        <button
          type="button"
          aria-label="Filters"
          aria-pressed={filtersActive}
          onClick={onFiltersClick}
          className={cn(
            "inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground",
            filtersActive && "border-foreground/40 text-foreground",
          )}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      ) : null}
      <div className="relative min-w-[14rem] max-w-xl flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          ref={ref}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && search) {
              e.preventDefault();
              onSearch("");
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-10 rounded-lg bg-card pl-9 pr-10 shadow-sm"
        />
        {search ? (
          <button
            type="button"
            onClick={() => {
              onSearch("");
              ref.current?.focus();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-muted px-1.5 font-mono text-[11px] text-muted-foreground sm:block">
            /
          </kbd>
        )}
      </div>
      {count !== undefined && count !== null ? (
        <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
          {count}
        </p>
      ) : null}
      {filters || end ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {filters}
          {end}
        </div>
      ) : null}
    </div>
  );
}

// ── Table ───────────────────────────────────────────────────────────────────

export type ListColumn<T> = {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** A CSS width for the column: "36%", "7rem". */
  width?: string;
  align?: "left" | "right";
  /** Given, the header sorts by it. */
  sort?: (a: T, b: T) => number;
  /** Hidden on narrow screens, below this breakpoint. */
  hideBelow?: "sm" | "md" | "lg";
};

const HIDE: Record<NonNullable<ListColumn<unknown>["hideBelow"]>, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
};

/** The table's card: what every list sits on. */
const SURFACE = "overflow-hidden rounded-xl border border-border bg-card shadow-sm";

export function ListTable<T>({
  rows,
  columns,
  rowKey,
  actions,
  loading,
  empty,
  noMatch,
  footer,
  label,
  defaultSort,
  actionsWidth = "7rem",
  className,
}: {
  rows: T[];
  columns: ListColumn<T>[];
  rowKey: (row: T) => string;
  /** The row's own buttons, right-aligned. Name the row in each aria-label. */
  actions?: (row: T) => ReactNode;
  loading?: boolean;
  /** When there is nothing at all yet: an invitation, with the page's create action. */
  empty: ReactNode;
  /** When the search or filters leave nothing; rows exist. */
  noMatch?: ReactNode;
  /** Under the table: "12 of 40 agents". */
  footer?: ReactNode;
  /** What the table lists, for screen readers: "Agents". */
  label: string;
  defaultSort?: { id: string; dir: "asc" | "desc" };
  /** Room for the row's buttons; wider when a row carries a labelled button. */
  actionsWidth?: string;
  className?: string;
}) {
  const [sort, setSort] = useState(defaultSort ?? null);
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.id === sort.id);
    if (!col?.sort) return rows;
    const out = [...rows].sort(col.sort);
    return sort!.dir === "desc" ? out.reverse() : out;
  }, [rows, columns, sort]);

  if (loading)
    return (
      <div className={cn(SURFACE, className)} aria-busy="true">
        <div className="h-10 border-b border-border" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b border-border px-4 py-3.5 last:border-0"
          >
            <div className="h-8 w-8 animate-pulse rounded-lg bg-muted" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-48 animate-pulse rounded bg-muted" />
              <div className="h-3 w-32 animate-pulse rounded bg-muted/70" />
            </div>
            <div className="ml-auto h-3.5 w-16 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    );

  return (
    <div className={className}>
      <div className={cn(SURFACE, "overflow-x-auto")}>
        <table className="w-full table-fixed border-collapse text-sm" aria-label={label}>
          {/* Widths sit on the header cells, not on a <colgroup>: a column hidden on a
            narrow screen must give its width up, and a <col> keeps it — every later
            column then slid one slot left and a blank one was left at the end. */}
          <thead>
            <tr className="border-b border-border">
              {columns.map((c) => {
                const dir = sort?.id === c.id ? sort.dir : null;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    style={c.width ? { width: c.width } : undefined}
                    aria-sort={
                      dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined
                    }
                    className={cn(
                      "px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
                      c.align === "right" && "text-right",
                      c.hideBelow && HIDE[c.hideBelow],
                    )}
                  >
                    {c.sort ? (
                      <button
                        type="button"
                        // A right-aligned column puts its arrow before the
                        // words, so the arrow sits by the figures' edge.
                        data-align={c.align}
                        className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground data-[align=right]:flex-row-reverse"
                        onClick={() =>
                          setSort(
                            sort?.id === c.id
                              ? { id: c.id, dir: sort.dir === "asc" ? "desc" : "asc" }
                              : { id: c.id, dir: "asc" },
                          )
                        }
                      >
                        {c.header}
                        {dir === "asc" ? (
                          <ArrowUp className="h-3 w-3" aria-hidden />
                        ) : dir === "desc" ? (
                          <ArrowDown className="h-3 w-3" aria-hidden />
                        ) : null}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
              {actions ? (
                <th scope="col" className="px-3 py-2.5" style={{ width: actionsWidth }}>
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr
                key={rowKey(row)}
                className="group/star border-b border-border/70 transition-colors last:border-0 hover:bg-muted/40"
              >
                {columns.map((c) => (
                  <td
                    key={c.id}
                    className={cn(
                      "px-4 py-3 align-middle",
                      c.align === "right" && "text-right tabular-nums",
                      c.hideBelow && HIDE[c.hideBelow],
                    )}
                  >
                    {c.cell(row)}
                  </td>
                ))}
                {actions ? (
                  <td className="px-3 py-2 text-right align-middle">
                    <div className="flex items-center justify-end gap-0.5">{actions(row)}</div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <div className="px-4 py-12">{noMatch ?? empty}</div> : null}
      </div>
      {footer ? <p className="mt-2.5 px-1 text-xs text-muted-foreground">{footer}</p> : null}
    </div>
  );
}

// ── Cells every page uses ───────────────────────────────────────────────────

/** The first column: a small tile, the name as the way in, a one-line description. */
export function NameCell({
  icon,
  name,
  description,
  link,
  badge,
}: {
  icon?: ReactNode;
  name: string;
  description?: string | null;
  /** The name, wrapped in the page's own Link (or a button) to the thing. */
  link: (children: ReactNode) => ReactNode;
  /** Something small after the name: a status, "Shared". */
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {icon ? (
        // Tinted from the name, as IdentityTile does on cards: twenty rows
        // are told apart at a glance, and a name keeps its colour everywhere.
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4",
            identityHue(name),
          )}
          aria-hidden
        >
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {link(
            <span className="truncate font-medium text-foreground hover:underline">{name}</span>,
          )}
          {badge}
        </div>
        {description ? (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}

/** A small, quiet label: a model id, a kind, a source. */
export function Chip({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return (
    <span
      className={cn(
        "inline-block max-w-full truncate rounded-full border border-border bg-muted/60 px-2 py-0.5 align-middle text-[11px] text-muted-foreground",
        mono && "font-mono",
      )}
    >
      {children}
    </span>
  );
}

/** A run's state as a dot and a word: calm for done, red only for failed. */
export function StatusText({ state, title }: { state: string | null | undefined; title?: string }) {
  if (!state) return <span className="text-muted-foreground">Never run</span>;
  const s = state.toLowerCase();
  const tone =
    s === "failed" || s === "error" || s === "timed_out" || s === "timeout"
      ? "bg-red-500"
      : s === "running" || s === "waiting" || s === "queued" || s === "pending" || s === "deploying"
        ? "bg-amber-500"
        : s === "succeeded" || s === "success" || s === "ok" || s === "completed" || s === "ready"
          ? "bg-emerald-500"
          : "bg-muted-foreground/50";
  const word = s.replace(/_/g, " ");
  return (
    <span className="inline-flex items-center gap-1.5" title={title}>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone)} aria-hidden />
      <span className="first-letter:uppercase">{word}</span>
    </span>
  );
}
