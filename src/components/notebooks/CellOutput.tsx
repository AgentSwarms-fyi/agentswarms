// What a notebook cell showed, drawn: printed text, tables, charts, figures,
// HTML and errors, in the order the cell produced them (src/lib/notebookOutput.ts).
//
// Charts are drawn here from the spec the kernel sends, never from HTML a
// library wrote: the page runs no script a cell produced. Vega-Lite (altair,
// Streamlit's charts) is drawn by vega-embed in its CSP-safe mode, an
// expression interpreter in place of eval, which this app's policy forbids.
// When a renderer fails to load or draw, the next representation down is
// shown with a line saying why, rather than nothing.
import { useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";

import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import {
  HtmlOutput,
  OutputTable,
  PlotlyOutput,
  TABLE_MIME,
  VegaLiteOutput,
} from "@/components/notebooks/NotebookParts";
import { StreamlitOutput } from "@/components/notebooks/StreamlitOutput";
import { pickMime, tableData, type CellOutputItem, type MimeBundle } from "@/lib/notebookOutput";
import { STREAMLIT_MIME, streamlitTree } from "@/lib/notebookStreamlit";

export type StreamlitHooks = {
  /** A Streamlit widget the reader changed: run the cell's script again with it. */
  onWidget: (id: string, value: unknown) => void;
  /** The cell is running: its widgets wait. */
  busy: boolean;
};

export function CellOutputView({
  items,
  durationMs,
  streamlit,
}: {
  items: CellOutputItem[];
  /** Shown under the outputs once the cell has finished. */
  durationMs?: number;
  streamlit?: StreamlitHooks;
}) {
  return (
    <div className="space-y-2 border-t border-border/60 px-4 py-2.5 text-xs">
      {items.map((item, i) =>
        item.kind === "stream" ? (
          <pre key={i} className="whitespace-pre-wrap font-mono text-foreground/90">
            {item.text}
          </pre>
        ) : item.kind === "error" ? (
          <pre key={i} className="whitespace-pre-wrap font-mono text-destructive">
            {item.text}
          </pre>
        ) : (
          <DisplayOutput
            // A redrawn output keeps its place but is drawn afresh.
            key={item.displayId ? `${i}:${item.displayId}` : i}
            bundle={item.bundle}
            metadata={item.metadata}
            trimmed={item.trimmed ?? null}
            streamlit={streamlit}
          />
        ),
      )}
      {items.length === 0 ? <span className="text-muted-foreground">No output.</span> : null}
      {durationMs !== undefined ? (
        <div className="text-[10px] text-muted-foreground">{durationMs} ms</div>
      ) : null}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
      <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function DisplayOutput({
  bundle,
  metadata,
  trimmed,
  streamlit,
}: {
  bundle: MimeBundle;
  metadata?: Record<string, unknown>;
  trimmed: string | null;
  streamlit?: StreamlitHooks;
}) {
  // Representations this page tried and could not draw, with why.
  const [failed, setFailed] = useState<Record<string, string>>({});
  const table = useMemo(() => tableData(bundle[TABLE_MIME]), [bundle]);
  const cannot = useMemo(() => {
    const out = new Set(Object.keys(failed));
    // Table data that does not parse falls through to the frame's text.
    if (TABLE_MIME in bundle && !table) out.add(TABLE_MIME);
    return out;
  }, [failed, bundle, table]);
  const mime = pickMime(bundle, cannot);
  const fail = (m: string) => (why: string) => setFailed((f) => ({ ...f, [m]: why }));
  const value = mime ? bundle[mime] : undefined;
  const meta = (mime && metadata?.[mime]) as { width?: number; height?: number } | undefined;

  let body: React.ReactNode = null;
  if (mime === STREAMLIT_MIME) {
    const tree = streamlitTree(value);
    body = tree ? (
      <StreamlitOutput tree={tree} onWidget={streamlit?.onWidget} busy={streamlit?.busy ?? false} />
    ) : null;
  } else if (mime === TABLE_MIME) {
    body = table ? <OutputTable data={table} /> : null;
  } else if (mime?.startsWith("application/vnd.vegalite.")) {
    body = <VegaLiteOutput spec={value} onFail={fail(mime)} />;
  } else if (mime === "application/vnd.plotly.v1+json") {
    body = <PlotlyOutput figure={value} onFail={fail(mime)} />;
  } else if (mime === "image/png" || mime === "image/jpeg") {
    body =
      typeof value === "string" ? (
        <img
          src={`data:${mime};base64,${value}`}
          alt="Figure from this cell"
          width={meta?.width}
          height={meta?.height}
          className="h-auto max-w-full rounded bg-white"
        />
      ) : null;
  } else if (mime === "image/svg+xml") {
    // As an image, an SVG's scripts never run.
    body =
      typeof value === "string" ? (
        <img
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}`}
          alt="Figure from this cell"
          className="h-auto max-w-full rounded bg-white"
        />
      ) : null;
  } else if (mime === "text/html") {
    body = typeof value === "string" ? <HtmlOutput html={value} /> : null;
  } else if (mime === "text/markdown") {
    body =
      typeof value === "string" ? (
        <div className="prose prose-sm dark:prose-invert max-w-none">
          <MarkdownMessage content={value} />
        </div>
      ) : null;
  } else if (mime === "text/plain") {
    body =
      typeof value === "string" ? (
        <pre className="whitespace-pre-wrap font-mono text-primary">{value}</pre>
      ) : null;
  }

  return (
    <div className="space-y-1">
      {Object.entries(failed).map(([m, why]) => (
        <Notice key={m}>
          This {describeMime(m)} could not be drawn here ({why}), so its text is shown.
        </Notice>
      ))}
      {body}
      {trimmed ? <Notice>{trimmed}</Notice> : null}
    </div>
  );
}

function describeMime(mime: string): string {
  if (mime.startsWith("application/vnd.vegalite.")) return "chart";
  if (mime === "application/vnd.plotly.v1+json") return "plotly chart";
  if (mime === "application/vnd.agentswarms.table+json") return "table";
  if (mime === STREAMLIT_MIME) return "Streamlit output";
  return mime;
}
