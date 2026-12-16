// The one way a library page lists its things (agents, swarms, pipelines,
// models, dashboards…), so every one of them reads the same (2026-12-17).
//
//   <PageHeader title meta={<TitleCount>} description actions />  (as every page)
//   <ListTabs />        the page's sections: All, Owned by me, Shared with me…
//   <ListToolbar />     one row: filters, search, a few selects
//   <ListTable />       a dense table: the name first (a link), a few signals,
//                       usage, owner, updated, then the row's own actions
//
// A list shows only what helps someone choose; the rest is one click away, on
// the thing's own page. Builders and editors open from the list, never beside
// it. Rows are a table, not cards: dense lists read faster in rows, and the
// eye finds the same column in the same place on every page.
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Search, SlidersHorizontal } from "lucide-react";

import { Input } from "@/components/ui/input";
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
      className={cn("flex gap-5 border-b border-border", className)}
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
              "-mb-px border-b-2 px-0.5 pb-2 pt-1 text-[13px] transition-colors",
              on
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span className="ml-1.5 tabular-nums text-muted-foreground">{t.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filters,
  onFiltersClick,
  filtersActive,
  end,
  className,
}: {
  search: string;
  onSearch: (q: string) => void;
  /** Says what the search looks in: "Search by name, description or model". */
  placeholder: string;
  /** A few selects or toggles, after the search box. */
  filters?: ReactNode;
  /** When given, a filter button leads the row (for a page with more filters than fit). */
  onFiltersClick?: () => void;
  filtersActive?: boolean;
  /** Right-aligned: a view switch, an export. */
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {onFiltersClick ? (
        <button
          type="button"
          aria-label="Filters"
          aria-pressed={filtersActive}
          onClick={onFiltersClick}
          className={cn(
            "inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground",
            filtersActive && "border-foreground/40 text-foreground",
          )}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      ) : null}
      <div className="relative min-w-[12rem] flex-1">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-8 pl-8 text-[13px]"
        />
      </div>
      {filters}
      {end ? <div className="ml-auto flex items-center gap-2">{end}</div> : null}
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
  actionsWidth = "6.5rem",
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
      <div
        className={cn("overflow-hidden rounded-lg border border-border", className)}
        aria-busy="true"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b border-border px-3 py-3 last:border-0"
          >
            <div className="h-4 w-4 animate-pulse rounded bg-muted" />
            <div className="h-3.5 w-1/3 animate-pulse rounded bg-muted" />
            <div className="ml-auto h-3.5 w-16 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    );

  return (
    <div className={className}>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full table-fixed border-collapse text-[13px]" aria-label={label}>
          <colgroup>
            {columns.map((c) => (
              <col key={c.id} style={c.width ? { width: c.width } : undefined} />
            ))}
            {actions ? <col style={{ width: actionsWidth }} /> : null}
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/30">
              {columns.map((c) => {
                const dir = sort?.id === c.id ? sort.dir : null;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={
                      dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined
                    }
                    className={cn(
                      "px-3 py-2 text-left text-xs font-medium text-muted-foreground",
                      c.align === "right" && "text-right",
                      c.hideBelow && HIDE[c.hideBelow],
                    )}
                  >
                    {c.sort ? (
                      <button
                        type="button"
                        className={cn(
                          "inline-flex items-center gap-1 hover:text-foreground",
                          c.align === "right" && "flex-row-reverse",
                        )}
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
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr
                key={rowKey(row)}
                className="group border-b border-border last:border-0 hover:bg-muted/40"
              >
                {columns.map((c) => (
                  <td
                    key={c.id}
                    className={cn(
                      "px-3 py-2.5 align-middle",
                      c.align === "right" && "text-right tabular-nums",
                      c.hideBelow && HIDE[c.hideBelow],
                    )}
                  >
                    {c.cell(row)}
                  </td>
                ))}
                {actions ? (
                  <td className="px-2 py-1.5 text-right align-middle">
                    <div className="flex items-center justify-end gap-0.5">{actions(row)}</div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <div className="px-4 py-10">{noMatch ?? empty}</div> : null}
      </div>
      {footer ? <p className="mt-2 text-xs text-muted-foreground">{footer}</p> : null}
    </div>
  );
}

// ── Cells every page uses ───────────────────────────────────────────────────

/** The first column: an icon, the name as the way in, a one-line description. */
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
    <div className="flex min-w-0 items-center gap-2.5">
      {icon ? (
        <span className="shrink-0 text-muted-foreground [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      ) : null}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {link(
            <span className="truncate font-medium text-foreground hover:underline">{name}</span>,
          )}
          {badge}
        </div>
        {description ? (
          <p className="truncate text-xs text-muted-foreground">{description}</p>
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
        "inline-block max-w-full truncate rounded-full bg-muted px-2 py-0.5 align-middle text-[11px] text-muted-foreground",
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
