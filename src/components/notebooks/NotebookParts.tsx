// The pieces a notebook output is drawn with: tables, Vega-Lite and plotly
// charts, HTML. Shared by a cell's own outputs (CellOutput.tsx) and by what a
// Streamlit cell draws (StreamlitOutput.tsx).
//
// Charts are drawn from the spec the kernel sends, never from HTML a library
// wrote: the page runs no script a cell produced. Vega-Lite is drawn by
// vega-embed in its CSP-safe mode, an expression interpreter in place of
// eval, which this app's policy forbids.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import { cellText } from "@/lib/tidyNumber";
import type { TableData } from "@/lib/notebookOutput";

// ── Tables ────────────────────────────────────────────────────────────────

export const TABLE_MIME = "application/vnd.agentswarms.table+json";

const NUMERIC = new Set(["integer", "number"]);

function compareCells(a: unknown, b: unknown): number {
  // Empty values last, whichever way the column is sorted.
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

export function OutputTable({ data }: { data: TableData }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return data.rows;
    return [...data.rows].sort((r1, r2) => {
      const c = compareCells(r1[sort.col], r2[sort.col]);
      // Empty values stay last when the order flips.
      const empty = r1[sort.col] == null || r2[sort.col] == null;
      return empty ? c : c * sort.dir;
    });
  }, [data.rows, sort]);
  const shown = data.rows.length;
  const index = new Set(data.index ?? []);

  return (
    <div className="space-y-1">
      <div className="max-h-[28rem] overflow-auto rounded-md border border-border/70">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
            <tr>
              {data.columns.map((col, i) => {
                const active = sort?.col === i;
                return (
                  <th
                    key={i}
                    scope="col"
                    aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                    className={cn(
                      "whitespace-nowrap border-b border-border/70 px-2.5 py-1.5 font-medium",
                      NUMERIC.has(col.type) ? "text-right" : "text-left",
                    )}
                  >
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-foreground"
                      title={`${col.type} · click to sort`}
                      onClick={() =>
                        setSort((s) =>
                          s?.col === i
                            ? s.dir === 1
                              ? { col: i, dir: -1 }
                              : null
                            : { col: i, dir: 1 },
                        )
                      }
                    >
                      {col.name}
                      {active ? (
                        sort.dir === 1 ? (
                          <ArrowUp className="h-3 w-3" aria-hidden />
                        ) : (
                          <ArrowDown className="h-3 w-3" aria-hidden />
                        )
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="border-b border-border/40 last:border-0 hover:bg-muted/40">
                {data.columns.map((col, c) => {
                  const v = row[c];
                  return (
                    <td
                      key={c}
                      className={cn(
                        "max-w-[24rem] truncate px-2.5 py-1 align-top",
                        NUMERIC.has(col.type) && "text-right tabular-nums",
                        index.has(col.name) && "font-medium text-muted-foreground",
                      )}
                      title={v == null ? undefined : String(v)}
                    >
                      {v == null ? (
                        <span className="text-muted-foreground/60">null</span>
                      ) : (
                        cellText(v)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {shown < data.total
          ? `First ${shown.toLocaleString()} of ${data.total.toLocaleString()} rows`
          : `${data.total.toLocaleString()} ${data.total === 1 ? "row" : "rows"}`}{" "}
        · {data.columns.length} {data.columns.length === 1 ? "column" : "columns"}
        {sort ? " · sorted here, not in the kernel" : ""}
      </p>
    </div>
  );
}

// ── Charts ────────────────────────────────────────────────────────────────

export function VegaLiteOutput({ spec, onFail }: { spec: unknown; onFail: (why: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const dark = theme === "dark";
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    let cancelled = false;
    let finalize: (() => void) | null = null;
    void (async () => {
      try {
        const [{ default: embed }, { expressionInterpreter }] = await Promise.all([
          import("vega-embed"),
          import("vega-interpreter"),
        ]);
        if (cancelled || !ref.current) return;
        const result = await embed(ref.current, spec as Parameters<typeof embed>[1], {
          actions: false,
          renderer: "svg",
          // No eval: expressions are parsed and interpreted (the page's CSP).
          ast: true,
          expr: expressionInterpreter,
          theme: dark ? "dark" : undefined,
          config: { background: "transparent" },
        });
        if (cancelled) result.finalize();
        else finalize = result.finalize;
      } catch (e) {
        if (!cancelled) failRef.current(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec, dark]);

  return <div ref={ref} className="max-w-full overflow-x-auto" data-output="vega-lite" />;
}

/** The part of plotly.js this page calls. */
type PlotlyApi = {
  newPlot: (...args: unknown[]) => Promise<unknown>;
  purge: (el: HTMLElement) => void;
};

export function PlotlyOutput({
  figure,
  onFail,
}: {
  figure: unknown;
  onFail: (why: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const dark = theme === "dark";
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    let cancelled = false;
    const el = ref.current;
    let plotly: PlotlyApi | null = null;
    void (async () => {
      try {
        const mod = (await import("plotly.js-dist-min")) as { default?: unknown };
        const api = (mod.default ?? mod) as PlotlyApi;
        plotly = api;
        if (cancelled || !el) return;
        const fig = (figure ?? {}) as { data?: unknown[]; layout?: Record<string, unknown> };
        const font = dark ? "#e5e7eb" : "#1f2937";
        await api.newPlot(
          el,
          fig.data ?? [],
          {
            ...(fig.layout ?? {}),
            autosize: true,
            paper_bgcolor: "rgba(0,0,0,0)",
            plot_bgcolor: "rgba(0,0,0,0)",
            font: { ...((fig.layout?.font as object) ?? {}), color: font },
          },
          { displaylogo: false, responsive: true },
        );
      } catch (e) {
        if (!cancelled) failRef.current(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      if (el && plotly) plotly.purge(el);
    };
  }, [figure, dark]);

  return <div ref={ref} className="w-full max-w-full" data-output="plotly" />;
}

// ── HTML ──────────────────────────────────────────────────────────────────

/**
 * HTML a library rendered (a styled frame, a model's summary), in a frame with
 * every permission withheld: no script, no form, no navigation, no access to
 * this page. It is drawn as a document, on white, as it was written to be.
 */
export function HtmlOutput({ html }: { html: string }) {
  return (
    <iframe
      title="HTML output from this cell"
      sandbox=""
      srcDoc={html}
      className="h-64 w-full resize-y rounded-md border border-border/70 bg-white"
    />
  );
}
