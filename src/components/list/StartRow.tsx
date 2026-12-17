// The Start row a library opens with when people usually begin from a
// template (2026-12-17): a few tiles, each a small drawing and a line of what
// it makes, as the Sheets gallery opens with "Blank workbook" and its samples.
// Used where it earns its place — BI, swarms, MCP servers, pipelines — not on
// every list. The drawings are plain shapes in the theme's colours, so they
// sit in light and dark alike.
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export type StartItem = {
  id: string;
  title: string;
  detail: string;
  art: ReactNode;
  onClick: () => void;
};

// Up to four tiles stay one row: a tile that does not fit is left out rather
// than wrapped onto a row of its own, as a document gallery's start row does.
// Everything here is also offered by the page's New button, so nothing is lost.
// More than four is a gallery (ETL's patterns, MCP's templates): every tile
// shows, in rows of three, as the Sheets samples do — give it a multiple of 3.
const SHOWN_FROM = ["flex", "hidden @md:flex", "hidden @3xl:flex", "hidden @6xl:flex"];

export function StartRow({ items, label = "Start" }: { items: StartItem[]; label?: string }) {
  const gallery = items.length > SHOWN_FROM.length;
  const cols = gallery ? 3 : items.length;
  // Where each tile shows from: a layout rule, not a state, so it is worked
  // out here rather than as a condition in the tile's class.
  const shown = gallery ? items.map(() => "flex") : SHOWN_FROM;
  return (
    <section aria-label={label} className="@container space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </h2>
      <div
        className={cn(
          "grid gap-3",
          cols >= 2 && "@md:grid-cols-2",
          cols >= 3 && "@3xl:grid-cols-3",
          cols >= 4 && "@6xl:grid-cols-4",
        )}
      >
        {(gallery ? items : items.slice(0, SHOWN_FROM.length)).map((it, i) => (
          <button
            key={it.id}
            type="button"
            onClick={it.onClick}
            className={cn(
              shown[i],
              "group items-center gap-4 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
            )}
          >
            <span className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
              {it.art}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium group-hover:text-primary">
                {it.title}
              </span>
              <span className="line-clamp-2 text-sm text-muted-foreground">{it.detail}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Something new and empty: a faint grid and a plus. */
export function BlankArt() {
  return (
    <span className="relative block h-full w-full">
      <span
        className="absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
          <Plus className="h-4 w-4" />
        </span>
      </span>
    </span>
  );
}

/** Steps joined into a graph: a swarm or a workflow. */
export function GraphArt({ variant = 0 }: { variant?: number }) {
  const branchY = variant % 2 === 0 ? [14, 50] : [20, 44];
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <path
        d={`M22 32 C 34 32, 36 ${branchY[0]}, 46 ${branchY[0]} M22 32 C 34 32, 36 ${branchY[1]}, 46 ${branchY[1]} M58 ${branchY[0]} C 66 ${branchY[0]}, 66 32, 74 32 M58 ${branchY[1]} C 66 ${branchY[1]}, 66 32, 74 32`}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.45"
      />
      <rect x="8" y="26" width="14" height="12" rx="3" fill="var(--card)" stroke="var(--border)" />
      <rect
        x="46"
        y={branchY[0] - 6}
        width="12"
        height="12"
        rx="3"
        fill="var(--primary)"
        opacity="0.8"
      />
      <rect
        x="46"
        y={branchY[1] - 6}
        width="12"
        height="12"
        rx="3"
        fill="var(--card)"
        stroke="var(--border)"
      />
      <rect x="74" y="26" width="14" height="12" rx="3" fill="var(--card)" stroke="var(--border)" />
    </svg>
  );
}

/** A few lines of code: a server or a script. */
export function CodeArt() {
  return (
    <span className="flex h-[46px] w-[64px] flex-col justify-center gap-1 rounded-md border border-border bg-card px-2 shadow-sm">
      <span className="h-1 w-3/5 rounded-sm bg-primary/70" />
      <span className="ml-2 h-1 w-3/4 rounded-sm bg-muted-foreground/30" />
      <span className="ml-2 h-1 w-1/2 rounded-sm bg-muted-foreground/30" />
      <span className="h-1 w-2/5 rounded-sm bg-muted-foreground/30" />
    </span>
  );
}

/** Tables flowing into one: a pipeline or a preparation flow. */
export function FlowArt() {
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <rect x="10" y="12" width="22" height="14" rx="2" fill="var(--card)" stroke="var(--border)" />
      <rect x="10" y="38" width="22" height="14" rx="2" fill="var(--card)" stroke="var(--border)" />
      <rect x="62" y="25" width="24" height="14" rx="2" fill="var(--primary)" opacity="0.85" />
      <path
        d="M32 19 C 46 19, 48 32, 62 32 M32 45 C 46 45, 48 32, 62 32"
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity="0.5"
      />
    </svg>
  );
}

/** A page: a title bar, lines of text and a small table. */
export function PageArt() {
  return (
    <span className="flex h-[52px] w-[40px] flex-col gap-1 rounded-sm border border-border bg-card p-1.5 shadow-sm">
      <span className="h-1.5 w-3/4 rounded-sm bg-primary/70" />
      <span className="h-1 w-full rounded-sm bg-muted-foreground/25" />
      <span className="h-1 w-5/6 rounded-sm bg-muted-foreground/25" />
      <span className="mt-auto grid grid-cols-3 gap-0.5">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className="h-1 rounded-[1px] bg-muted-foreground/30" />
        ))}
      </span>
    </span>
  );
}
