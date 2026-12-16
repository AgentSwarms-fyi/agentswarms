// What a Streamlit cell drew, drawn by the page (src/lib/notebookStreamlit.ts,
// docker/notebook-runtime/agentswarms_streamlit.py).
//
// Each element is drawn with the app's own components; the charts with the
// notebook's chart pieces. A widget sends its new value up when the reader
// lets go of it (a slider), leaves it (a text box) or picks (a select), and
// the cell's script runs again with it, as a Streamlit app does. An element
// with no drawing here is named, never dropped in silence.
import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronRight } from "lucide-react";

import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import { OutputTable, PlotlyOutput, VegaLiteOutput } from "@/components/notebooks/NotebookParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tableData } from "@/lib/notebookOutput";
import type { StreamlitElement, StreamlitTree, StreamlitWidget } from "@/lib/notebookStreamlit";
import { cn } from "@/lib/utils";

type OnWidget = ((id: string, value: unknown) => void) | undefined;

export function StreamlitOutput({
  tree,
  onWidget,
  busy,
}: {
  tree: StreamlitTree;
  onWidget: OnWidget;
  busy: boolean;
}) {
  return (
    <div
      className="space-y-3 rounded-lg border border-border/70 bg-background p-4 text-sm"
      data-output="streamlit"
    >
      {tree.sidebar.length ? (
        <aside className="space-y-3 rounded-md border border-border/60 bg-muted/40 p-3">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Sidebar
          </p>
          <Elements items={tree.sidebar} onWidget={onWidget} busy={busy} />
        </aside>
      ) : null}
      <Elements items={tree.main} onWidget={onWidget} busy={busy} />
      {!tree.main.length && !tree.sidebar.length ? (
        <p className="text-xs text-muted-foreground">The script drew nothing.</p>
      ) : null}
    </div>
  );
}

function Elements({
  items,
  onWidget,
  busy,
}: {
  items: StreamlitElement[];
  onWidget: OnWidget;
  busy: boolean;
}) {
  return (
    <>
      {items.map((el, i) => (
        <Element
          key={el.t === "widget" ? `${el.id}:${JSON.stringify(el.value)}` : i}
          el={el}
          onWidget={onWidget}
          busy={busy}
        />
      ))}
    </>
  );
}

const ALERT_STYLE: Record<string, string> = {
  success: "border-emerald-500/40 bg-emerald-500/10",
  info: "border-sky-500/40 bg-sky-500/10",
  warning: "border-amber-500/40 bg-amber-500/10",
  error: "border-red-500/40 bg-red-500/10",
};

function Element({
  el,
  onWidget,
  busy,
}: {
  el: StreamlitElement;
  onWidget: OnWidget;
  busy: boolean;
}) {
  switch (el.t) {
    case "title":
      return <h2 className="text-xl font-semibold tracking-tight">{el.body}</h2>;
    case "header":
      return <h3 className="text-lg font-semibold">{el.body}</h3>;
    case "subheader":
      return <h4 className="text-base font-medium">{el.body}</h4>;
    case "markdown":
      return (
        <div className="prose prose-sm dark:prose-invert max-w-none">
          <MarkdownMessage content={el.body} />
        </div>
      );
    case "caption":
      return <p className="text-xs text-muted-foreground">{el.body}</p>;
    case "text":
      return <p className="whitespace-pre-wrap font-mono text-xs">{el.body}</p>;
    case "code":
    case "latex":
      return (
        <pre className="overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-xs">
          {el.body}
        </pre>
      );
    case "json":
      return (
        <pre className="overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-xs">
          {prettyJson(el.body)}
        </pre>
      );
    case "divider":
      return <hr className="border-border/70" />;
    case "alert":
      return (
        <div className={cn("rounded-md border px-3 py-2 text-sm", ALERT_STYLE[el.kind])}>
          <MarkdownMessage content={el.body} />
        </div>
      );
    case "exception":
      return (
        <pre className="whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
          {el.body}
        </pre>
      );
    case "metric":
      return <Metric label={el.label} value={el.value} delta={el.delta} />;
    case "table": {
      const data = tableData(el.data);
      return data ? <OutputTable data={data} /> : null;
    }
    case "vega_lite":
      return (
        <div className="w-full">
          <VegaLiteOutput spec={el.spec} onFail={() => {}} />
        </div>
      );
    case "plotly":
      return <PlotlyOutput figure={el.figure} onFail={() => {}} />;
    case "images":
      return (
        <div className="flex flex-wrap gap-2">
          {el.images.map((img, i) => (
            <img
              key={i}
              src={`data:${img.mime};base64,${img.data}`}
              alt="Image from this Streamlit cell"
              className="h-auto max-w-full rounded bg-white"
            />
          ))}
        </div>
      );
    case "widget":
      return <Widget w={el} onWidget={onWidget} busy={busy} />;
    case "columns":
      return (
        <div
          className="grid gap-4"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, el.columns.length)}, minmax(0, 1fr))`,
          }}
        >
          {el.columns.map((col, i) => (
            <div key={i} className="min-w-0 space-y-3">
              <Elements items={col.children} onWidget={onWidget} busy={busy} />
            </div>
          ))}
        </div>
      );
    case "column":
    case "block":
      return (
        <div className="space-y-3">
          <Elements items={el.children} onWidget={onWidget} busy={busy} />
        </div>
      );
    case "tabs":
      return <Tabs tabs={el.tabs} onWidget={onWidget} busy={busy} />;
    case "expander":
      return (
        <details className="group rounded-md border border-border/70">
          <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-2 text-sm font-medium">
            <ChevronRight className="h-3.5 w-3.5 transition group-open:rotate-90" aria-hidden />
            {el.label}
          </summary>
          <div className="space-y-3 border-t border-border/60 px-3 py-3">
            <Elements items={el.children} onWidget={onWidget} busy={busy} />
          </div>
        </details>
      );
    case "unsupported":
      return (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          <code className="font-mono">st.{el.name}</code> is not drawn in a notebook cell.
        </p>
      );
    default:
      return null;
  }
}

function prettyJson(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function Metric({ label, value, delta }: { label: string; value: string; delta: string }) {
  const d = delta.trim();
  const down = d.startsWith("-");
  const none = !d || /^[-+]?0(\.0+)?%?$/.test(d);
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {d ? (
        <p
          className={cn(
            "inline-flex items-center gap-0.5 rounded px-1.5 text-xs tabular-nums",
            none
              ? "text-muted-foreground"
              : down
                ? "bg-red-500/10 text-red-600 dark:text-red-400"
                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
          )}
        >
          {none ? null : down ? (
            <ArrowDownRight className="h-3 w-3" aria-hidden />
          ) : (
            <ArrowUpRight className="h-3 w-3" aria-hidden />
          )}
          {d}
        </p>
      ) : null}
    </div>
  );
}

function Tabs({
  tabs,
  onWidget,
  busy,
}: {
  tabs: { label: string; children: StreamlitElement[] }[];
  onWidget: OnWidget;
  busy: boolean;
}) {
  const [active, setActive] = useState(0);
  return (
    <div>
      <div className="flex gap-1 border-b border-border/70" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === active}
            onClick={() => setActive(i)}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              i === active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="space-y-3 pt-3" role="tabpanel">
        <Elements items={tabs[active]?.children ?? []} onWidget={onWidget} busy={busy} />
      </div>
    </div>
  );
}

// ── Widgets ───────────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-foreground/80">{label}</span>
      {children}
    </label>
  );
}

function asNumber(v: string, integer: boolean | undefined): number | null {
  const n = integer ? Number.parseInt(v, 10) : Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

const SELECT =
  "h-8 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60";

function Widget({ w, onWidget, busy }: { w: StreamlitWidget; onWidget: OnWidget; busy: boolean }) {
  const disabled = busy || !!w.disabled || !onWidget;
  const send = (value: unknown) => onWidget?.(w.id, value);
  const [draft, setDraft] = useState<unknown>(w.value);

  switch (w.kind) {
    case "slider": {
      if (Array.isArray(w.value)) {
        const pair = (draft as number[]) ?? (w.value as number[]);
        return (
          <Field label={w.label}>
            <div className="flex items-center gap-2">
              {[0, 1].map((i) => (
                <Input
                  key={i}
                  type="number"
                  aria-label={`${w.label} ${i === 0 ? "from" : "to"}`}
                  value={String(pair[i] ?? "")}
                  min={w.min}
                  max={w.max}
                  step={w.step}
                  disabled={disabled}
                  className="h-8 w-28"
                  onChange={(e) => {
                    const next = [...pair];
                    next[i] = asNumber(e.target.value, w.integer) ?? next[i];
                    setDraft(next);
                  }}
                  onBlur={() => send(draft)}
                />
              ))}
            </div>
          </Field>
        );
      }
      const value = Number(draft ?? w.value);
      return (
        <Field label={`${w.label}: ${value}`}>
          <input
            type="range"
            aria-label={w.label}
            className="w-full accent-[hsl(var(--primary))]"
            min={w.min}
            max={w.max}
            step={w.step ?? (w.integer ? 1 : "any")}
            value={value}
            disabled={disabled}
            onChange={(e) => setDraft(Number(e.target.value))}
            onPointerUp={() => send(Number(draft))}
            onKeyUp={() => send(Number(draft))}
          />
        </Field>
      );
    }
    case "select_slider":
    case "selectbox":
      return (
        <Field label={w.label}>
          <select
            className={SELECT}
            aria-label={w.label}
            value={String(w.value ?? "")}
            disabled={disabled}
            onChange={(e) => send(e.target.value)}
          >
            {(w.options ?? []).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Field>
      );
    case "radio":
      return (
        <fieldset className="space-y-1">
          <legend className="text-xs font-medium text-foreground/80">{w.label}</legend>
          {(w.options ?? []).map((o) => (
            <label key={o} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={w.id}
                checked={String(w.value) === o}
                disabled={disabled}
                onChange={() => send(o)}
              />
              {o}
            </label>
          ))}
        </fieldset>
      );
    case "multiselect": {
      const chosen = new Set((Array.isArray(w.value) ? w.value : []).map(String));
      return (
        <fieldset className="space-y-1">
          <legend className="text-xs font-medium text-foreground/80">{w.label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {(w.options ?? []).map((o) => (
              <label key={o} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={chosen.has(o)}
                  disabled={disabled}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(o);
                    else next.delete(o);
                    send((w.options ?? []).filter((x) => next.has(x)));
                  }}
                />
                {o}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case "checkbox":
    case "toggle":
      return (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            role={w.kind === "toggle" ? "switch" : undefined}
            checked={Boolean(w.value)}
            disabled={disabled}
            onChange={(e) => send(e.target.checked)}
          />
          {w.label}
        </label>
      );
    case "text_input":
    case "number_input":
      return (
        <Field label={w.label}>
          <Input
            aria-label={w.label}
            type={w.kind === "number_input" ? "number" : "text"}
            value={String(draft ?? "")}
            min={w.min}
            max={w.max}
            step={w.step}
            disabled={disabled}
            className="h-8"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() =>
              send(w.kind === "number_input" ? asNumber(String(draft), w.integer) : draft)
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </Field>
      );
    case "text_area":
      return (
        <Field label={w.label}>
          <Textarea
            aria-label={w.label}
            value={String(draft ?? "")}
            disabled={disabled}
            rows={3}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => send(draft)}
          />
        </Field>
      );
    case "date_input":
      return (
        <Field label={w.label}>
          <Input
            aria-label={w.label}
            type="date"
            value={String(w.value ?? "").slice(0, 10)}
            disabled={disabled}
            className="h-8 w-44"
            onChange={(e) => e.target.value && send(e.target.value)}
          />
        </Field>
      );
    case "color_picker":
      return (
        <Field label={w.label}>
          <input
            type="color"
            aria-label={w.label}
            value={String(draft ?? "#000000")}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => send(draft)}
          />
        </Field>
      );
    case "button":
      return (
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => send(true)}>
          {w.label}
        </Button>
      );
    default:
      return (
        <p className="text-xs text-muted-foreground">
          <code className="font-mono">st.{w.kind}</code> is not drawn in a notebook cell.
        </p>
      );
  }
}
