// The look of generated documents, beside the document buttons in Agent Chat.
//
// AgentSwarms teal on the deep-ink cover by default; Light or Dark, one of the
// app's six accents, or any colour typed in. The choice is remembered in this
// browser and applies to decks, reports and workbooks alike, in Fast and Deep
// mode (src/lib/docGen/theme.ts).
import { useState } from "react";
import { Check, Palette } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  DOC_ACCENTS,
  DOC_LOOKS,
  hexOf,
  resolveDocTheme,
  type DocThemeChoice,
} from "@/lib/docGen/theme";

export function DocThemePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: DocThemeChoice;
  onChange: (next: DocThemeChoice) => void;
  disabled?: boolean;
}) {
  const t = resolveDocTheme(value);
  const custom = DOC_ACCENTS.some((a) => a.id === value.accent) ? null : hexOf(value.accent);
  const [typed, setTyped] = useState(custom ? `#${custom}` : "");
  const typedHex = hexOf(typed);
  const lookLabel = DOC_LOOKS.find((l) => l.id === value.look)?.label ?? "AgentSwarms";
  const accentLabel =
    DOC_ACCENTS.find((a) => a.id === value.accent)?.label ?? (custom ? `#${custom}` : "Teal");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 text-xs"
          disabled={disabled}
          title="The look of generated documents: AgentSwarms by default"
          aria-label={`Document theme: ${lookLabel}, ${accentLabel}`}
        >
          <span
            aria-hidden
            className="h-3 w-3 rounded-full border border-border"
            style={{ background: `#${t.accent}` }}
          />
          <Palette className="h-3.5 w-3.5" /> Theme
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-3 p-3">
        <div>
          <p className="text-xs font-medium text-foreground">Document theme</p>
          <p className="text-[11px] text-muted-foreground">
            For decks, reports and workbooks, in Fast and Deep mode.
          </p>
        </div>

        {/* What the deck will look like: its cover beside a content slide. */}
        <div className="flex gap-1.5" aria-hidden>
          <div
            className="flex h-12 flex-1 flex-col justify-end rounded border border-border p-1.5"
            style={{ background: `#${t.cover.bg}` }}
          >
            <span className="mb-1 h-0.5 w-4" style={{ background: `#${t.cover.ring}` }} />
            <span className="h-1.5 w-12 rounded-sm" style={{ background: `#${t.cover.ink}` }} />
          </div>
          <div
            className="flex h-12 flex-1 items-end gap-0.5 rounded border border-border p-1.5"
            style={{ background: `#${t.slide.bg}` }}
          >
            {t.chart.slice(0, 4).map((c, i) => (
              <span
                key={c}
                className="w-2.5 rounded-t-sm"
                style={{ background: `#${c}`, height: `${[70, 45, 85, 55][i]}%` }}
              />
            ))}
          </div>
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-[11px] font-medium text-muted-foreground">Look</legend>
          <div className="grid grid-cols-3 gap-1">
            {DOC_LOOKS.map((l) => (
              <button
                key={l.id}
                type="button"
                title={l.hint}
                aria-pressed={value.look === l.id}
                onClick={() => onChange({ ...value, look: l.id })}
                className={cn(
                  "rounded border px-1.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  value.look === l.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {l.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="text-[11px] font-medium text-muted-foreground">Accent</legend>
          <div className="flex flex-wrap gap-1.5">
            {DOC_ACCENTS.map((a) => {
              const on = value.accent === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  title={a.label}
                  aria-label={a.label}
                  aria-pressed={on}
                  onClick={() => onChange({ ...value, accent: a.id })}
                  className="grid h-6 w-6 place-items-center rounded-full border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ background: `#${value.look === "dark" ? a.dark : a.light}` }}
                >
                  {on && <Check className="h-3.5 w-3.5 text-white" aria-hidden />}
                </button>
              );
            })}
          </div>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (typedHex) onChange({ ...value, accent: typedHex });
            }}
          >
            <label htmlFor="doc-theme-custom" className="text-[11px] text-muted-foreground">
              Your colour
            </label>
            <input
              id="doc-theme-custom"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="#1D4ED8"
              spellCheck={false}
              className="h-6 w-20 rounded border border-border bg-background px-1.5 font-mono text-[11px]"
              aria-invalid={typed !== "" && !typedHex}
            />
            <Button
              type="submit"
              size="sm"
              variant={custom && custom === typedHex ? "default" : "outline"}
              className="h-6 px-2 text-[11px]"
              disabled={!typedHex}
            >
              Use
            </Button>
          </form>
          {typed !== "" && !typedHex && (
            <p className="text-[11px] text-warning">Six hex digits, like #1D4ED8.</p>
          )}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
