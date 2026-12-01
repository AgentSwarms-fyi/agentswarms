// Builder controls for the visuals and styles added in R500 (see
// lib/biVisualOpts): card templates with their pictures, the start and end
// of a range, a colour column for lines, rank charts and radial bars, end
// labels and shaded bands, the heatmap's diverging scale, striped tables;
// since R505 a 100% stack, where the legend sits, notes pinned to points and
// a treemap coloured by a second measure; since R506 a combo's measures as
// bars or lines, and a map of countries or US states; since R575 how rows
// that share a bar or a period combine.
// Templates take their {{column}} values from a menu, as other templates do.
// Owns no state.
import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TemplateText, type TemplateToken } from "@/components/templates/TemplateInsert";
import type { BiParamConfig } from "@/lib/biParams";
import { COMBINE_LABELS, isCombine, type Combine } from "@/lib/biCombine";
import {
  COLOR_FIELD_VISUALS,
  COMBINE_VISUALS,
  LEGEND_VISUALS,
  chooseChartCombine,
  chooseMeasureCombine,
  combineChoice,
  MAX_NOTES,
  NOTE_CHARS,
  NOTE_VISUALS,
  type VisualOpts,
} from "@/lib/biVisualOpts";
import { cn } from "@/lib/utils";

const small = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";
const NONE = "__none";

function ColumnSelect({
  label,
  value,
  onChange,
  columns,
  optional,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  columns: string[];
  optional?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label className={small}>{label}</Label>
      <Select
        value={value || (optional ? NONE : undefined)}
        onValueChange={(v) => onChange(v === NONE ? "" : v)}
      >
        <SelectTrigger className="h-8 text-xs" aria-label={label}>
          <SelectValue placeholder="Pick a column" />
        </SelectTrigger>
        <SelectContent>
          {optional && (
            <SelectItem value={NONE} className="text-xs">
              None
            </SelectItem>
          )}
          {columns.map((c) => (
            <SelectItem key={c} value={c} className="text-xs">
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function BiVisualOptions({
  type,
  opts,
  setOpts,
  columns,
  params = [],
  stacks = false,
  extras = [],
  combineMeasures = [],
}: {
  type: string;
  opts: VisualOpts;
  setOpts: (o: VisualOpts) => void;
  columns: string[];
  /** The dashboard's parameters, for a Controls visual (R501). */
  params?: BiParamConfig[];
  /** This chart's parts stack, so they can show as shares of 100% (R505). */
  stacks?: boolean;
  /** The chart's extra measures: a combo draws each as bars or a line (R506). */
  extras?: string[];
  /**
   * The chart's measures, each with what "Automatic" combines it by, read
   * from its rows (R575). With more than one, each gets its own (R577).
   */
  combineMeasures?: { field: string; auto?: Combine }[];
}) {
  const set = (patch: Partial<VisualOpts>) => setOpts({ ...opts, ...patch });
  const tokens: TemplateToken[] = columns.flatMap((c) => [
    { insert: `{{${c}}}`, label: c, group: "Columns" },
  ]);
  const template = (
    key: "heading" | "title" | "body" | "lead" | "value",
    label: string,
    placeholder: string,
    rows?: number,
  ) => (
    <div className="space-y-1">
      <Label className={small}>{label}</Label>
      <TemplateText
        value={opts[key]}
        onChange={(v) => set({ [key]: v })}
        tokens={tokens}
        rows={rows}
        ariaLabel={label}
        menuLabel="Column"
        searchPlaceholder="Search columns…"
        placeholder={placeholder}
      />
    </div>
  );

  const parts: ReactNode[] = [];

  if (type === "cards") {
    parts.push(
      <div key="cards" className="col-span-2 space-y-2 rounded-md border border-border/60 p-2">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className={small}>Layout</Label>
            <Select
              value={opts.cardsLayout}
              onValueChange={(v) => set({ cardsLayout: v as VisualOpts["cardsLayout"] })}
            >
              <SelectTrigger className="h-8 text-xs" aria-label="Card layout">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tiles" className="text-xs">
                  Side by side (a podium)
                </SelectItem>
                <SelectItem value="rows" className="text-xs">
                  One row each (a list)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className={small}>Cards shown</Label>
            <Input
              value={opts.max}
              onChange={(e) => set({ max: e.target.value })}
              placeholder={opts.cardsLayout === "rows" ? "6" : "4"}
              inputMode="numeric"
              aria-label="Cards shown"
              className="h-8 text-xs"
            />
          </div>
          <ColumnSelect
            label="Picture"
            value={opts.imageField}
            onChange={(v) => set({ imageField: v })}
            columns={columns}
            optional
          />
          <div className="space-y-1">
            <Label className={small}>Small pictures</Label>
            <div className="flex flex-wrap gap-1">
              {columns.map((c) => {
                const on = opts.iconFields.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set({
                        iconFields: on
                          ? opts.iconFields.filter((x) => x !== c)
                          : [...opts.iconFields, c],
                      })
                    }
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px]",
                      on ? "border-primary bg-primary/10 text-primary" : "border-border/60",
                    )}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {opts.cardsLayout === "tiles" && template("heading", "Heading", "**{{position}}** Place")}
        {opts.cardsLayout === "rows" && template("lead", "Number at the start", "{{position}}")}
        {template("title", "Title", "{{given_name}} **{{family_name}}**")}
        {template("body", "Lines under it", "{{race_time}}\n**{{points}}** points", 2)}
        {opts.cardsLayout === "rows" && template("value", "Value at the end", "{{points}} pts")}
        <p className="text-[10px] text-muted-foreground">
          **bold** sets text bold; {"{{column|ordinal}}"} writes 1 as 1st.
        </p>
      </div>,
    );
  }

  if (type === "range") {
    parts.push(
      <div
        key="range"
        className="col-span-2 grid grid-cols-2 gap-2 rounded-md border border-border/60 p-2"
      >
        <ColumnSelect
          label="Each row is"
          value={opts.categoryField}
          onChange={(v) => set({ categoryField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Label beside it"
          value={opts.labelField}
          onChange={(v) => set({ labelField: v })}
          columns={columns}
          optional
        />
        <ColumnSelect
          label="Started at"
          value={opts.startField}
          onChange={(v) => set({ startField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Finished at"
          value={opts.endField}
          onChange={(v) => set({ endField: v })}
          columns={columns}
        />
        <Label className="col-span-2 flex cursor-pointer items-center gap-2 text-xs font-normal">
          <Checkbox
            checked={opts.higherIsBetter}
            onCheckedChange={(v) => set({ higherIsBetter: v === true })}
          />
          Higher is better (otherwise a lower number, like a position, is better)
        </Label>
      </div>,
    );
  }

  if (type === "pointmap") {
    parts.push(
      <div
        key="pointmap"
        className="col-span-2 grid grid-cols-2 gap-2 rounded-md border border-border/60 p-2"
      >
        <ColumnSelect
          label="Latitude"
          value={opts.latField}
          onChange={(v) => set({ latField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Longitude"
          value={opts.lngField}
          onChange={(v) => set({ lngField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Colour by"
          value={opts.colorField}
          onChange={(v) => set({ colorField: v })}
          columns={columns}
          optional
        />
        <ColumnSelect
          label="Size by"
          value={opts.sizeField}
          onChange={(v) => set({ sizeField: v })}
          columns={columns}
          optional
        />
        <ColumnSelect
          label="Name on hover"
          value={opts.labelField}
          onChange={(v) => set({ labelField: v })}
          columns={columns}
          optional
        />
        <p className="col-span-2 text-[10px] leading-snug text-muted-foreground">
          Colour by a category, or by a column of #rrggbb colours. Double-click or Ctrl + scroll to
          zoom; drag to move.
        </p>
      </div>,
    );
  }

  if (type === "journey") {
    parts.push(
      <div
        key="journey"
        className="col-span-2 grid grid-cols-2 gap-2 rounded-md border border-border/60 p-2"
      >
        <ColumnSelect
          label="Each pin is"
          value={opts.categoryField}
          onChange={(v) => set({ categoryField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Value in the pin"
          value={opts.measureField}
          onChange={(v) => set({ measureField: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Pin colour from column"
          value={opts.colorField}
          onChange={(v) => set({ colorField: v })}
          columns={columns}
          optional
        />
        <p className="col-span-2 text-[10px] leading-snug text-muted-foreground">
          Pins follow the road in the order the query returns its rows: ORDER BY sets the route.
        </p>
      </div>,
    );
  }

  // R502: Pareto, calendar, small multiples, pictogram.
  if (type === "pareto" || type === "calendar" || type === "pictogram") {
    parts.push(
      <div
        key="r502"
        className="col-span-2 grid grid-cols-2 gap-2 rounded-md border border-border/60 p-2"
      >
        {type === "calendar" ? (
          <ColumnSelect
            label="Date"
            value={opts.dateField}
            onChange={(v) => set({ dateField: v })}
            columns={columns}
          />
        ) : (
          <ColumnSelect
            label={type === "pareto" ? "Each bar is" : "Each row is"}
            value={opts.categoryField}
            onChange={(v) => set({ categoryField: v })}
            columns={columns}
          />
        )}
        <ColumnSelect
          label={type === "calendar" ? "Colour by" : "Value"}
          value={opts.measureField}
          onChange={(v) => set({ measureField: v })}
          columns={columns}
        />
        {type === "pictogram" && (
          <>
            <div className="space-y-1">
              <Label className={small}>Picture</Label>
              <Select
                value={opts.icon}
                onValueChange={(v) => set({ icon: v as VisualOpts["icon"] })}
              >
                <SelectTrigger className="h-8 text-xs" aria-label="Picture">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    [
                      ["person", "A person"],
                      ["bike", "A bicycle"],
                      ["car", "A car"],
                      ["house", "A house"],
                      ["coin", "A coin"],
                      ["box", "A box"],
                    ] as const
                  ).map(([v, l]) => (
                    <SelectItem key={v} value={v} className="text-xs">
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className={small}>One picture is</Label>
              <Input
                aria-label="One picture is"
                value={opts.unit}
                onChange={(e) => set({ unit: e.target.value })}
                inputMode="decimal"
                placeholder="chosen from the data"
                className="h-8 text-xs"
              />
            </div>
          </>
        )}
        <p className="col-span-2 text-[10px] leading-snug text-muted-foreground">
          {type === "pareto"
            ? "Bars largest first; the line is the running share of the total, with 80% marked."
            : type === "calendar"
              ? "One square per day, a column per week. Values on the same day are added up; a day with no row is grey."
              : "Rows of pictures, one per unit of the value; the remainder is a part of a picture."}
        </p>
      </div>,
    );
  }

  if (type === "smallmultiples") {
    parts.push(
      <div
        key="sm"
        className="col-span-2 grid grid-cols-2 gap-2 rounded-md border border-border/60 p-2"
      >
        <ColumnSelect
          label="Along (x)"
          value={opts.smX}
          onChange={(v) => set({ smX: v })}
          columns={columns}
        />
        <ColumnSelect
          label="Value (y)"
          value={opts.smY}
          onChange={(v) => set({ smY: v })}
          columns={columns}
        />
        <ColumnSelect
          label="One panel per"
          value={opts.splitField}
          onChange={(v) => set({ splitField: v })}
          columns={columns}
        />
        <div className="space-y-1">
          <Label className={small}>Each panel</Label>
          <Select value={opts.smKind} onValueChange={(v) => set({ smKind: v as "line" | "bar" })}>
            <SelectTrigger className="h-8 text-xs" aria-label="Each panel">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="line" className="text-xs">
                A line
              </SelectItem>
              <SelectItem value="bar" className="text-xs">
                Columns
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <p className="col-span-2 text-[10px] leading-snug text-muted-foreground">
          Every panel shares one scale, so they compare at a glance; up to 12 panels, largest first.
        </p>
      </div>,
    );
  }

  // R502: a moving average, a log axis and a zoom bar for lines and columns.
  if (type === "line" || type === "bar") {
    parts.push(
      <div key="r502line" className="col-span-2 flex flex-wrap items-end gap-x-4 gap-y-2">
        {type === "line" && (
          <div className="space-y-1">
            <Label className={small}>Moving average over</Label>
            <Input
              aria-label="Moving average over"
              value={opts.maWindow}
              onChange={(e) => set({ maWindow: e.target.value })}
              inputMode="numeric"
              placeholder="e.g. 7 points"
              className="h-8 w-28 text-xs"
            />
            {/* Like the trend and forecast, it smooths a line with one series. */}
            <p className="text-[10px] text-muted-foreground">Drawn on a line with one series</p>
          </div>
        )}
        <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal">
          <Checkbox
            checked={opts.logScale}
            onCheckedChange={(v) => set({ logScale: v === true })}
          />
          Log scale
        </Label>
        <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal">
          <Checkbox checked={opts.zoomBar} onCheckedChange={(v) => set({ zoomBar: v === true })} />
          Zoom bar
        </Label>
      </div>,
    );
  }

  if (type === "controls") {
    parts.push(
      <div key="controls" className="col-span-2 space-y-2 rounded-md border border-border/60 p-2">
        <Label className={small}>Parameters shown</Label>
        {params.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            This dashboard has no parameters yet. Add one with <strong>Add parameter</strong> in the
            filter bar, then pick it here.
          </p>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {params.map((p) => (
              <Label
                key={p.id}
                className="flex cursor-pointer items-center gap-1.5 text-xs font-normal"
              >
                <Checkbox
                  aria-label={`Show ${p.label}`}
                  checked={opts.params.includes(p.name)}
                  onCheckedChange={(v) =>
                    set({
                      params:
                        v === true
                          ? params
                              .map((x) => x.name)
                              .filter((n) => n === p.name || opts.params.includes(n))
                          : opts.params.filter((n) => n !== p.name),
                    })
                  }
                />
                {p.label}
              </Label>
            ))}
          </div>
        )}
        <Label className={small}>Above the controls (Markdown)</Label>
        <Textarea
          aria-label="Above the controls"
          value={opts.intro}
          onChange={(e) => set({ intro: e.target.value })}
          rows={3}
          className="text-xs"
          placeholder="You can use the controls below to see…"
        />
      </div>,
    );
  }

  // R505: a treemap's tiles coloured by a second measure.
  if (type === "treemap") {
    parts.push(
      <ColumnSelect
        key="colorMeasure"
        label="Colour tiles by"
        value={opts.colorMeasure}
        onChange={(v) => set({ colorMeasure: v })}
        columns={columns}
        optional
      />,
    );
    if (opts.colorMeasure) {
      parts.push(
        <div key="tileScale" className="space-y-1">
          <Label className={small}>Colours</Label>
          <Select
            value={opts.heatScale}
            onValueChange={(v) => set({ heatScale: v as VisualOpts["heatScale"] })}
          >
            <SelectTrigger className="h-8 text-xs" aria-label="Tile colours">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sequential" className="text-xs">
                Low to high
              </SelectItem>
              <SelectItem value="diverging" className="text-xs">
                Split at zero
              </SelectItem>
            </SelectContent>
          </Select>
        </div>,
      );
      if (opts.heatScale === "diverging") {
        parts.push(
          <Label
            key="tileLower"
            className="col-span-2 flex cursor-pointer items-center gap-2 text-xs font-normal"
          >
            <Checkbox
              checked={opts.lowerIsBetter}
              onCheckedChange={(v) => set({ lowerIsBetter: v === true })}
            />
            Below zero is good (green), above it red
          </Label>,
        );
      }
    }
  }

  if (COLOR_FIELD_VISUALS.has(type) && !(type === "treemap" && opts.colorMeasure)) {
    parts.push(
      <ColumnSelect
        key="color"
        label="Colour from column"
        value={opts.colorField}
        onChange={(v) => set({ colorField: v })}
        columns={columns}
        optional
      />,
    );
  }

  if (type === "line") {
    parts.push(
      <Label
        key="endLabels"
        className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs font-normal"
      >
        <Checkbox
          checked={opts.endLabels}
          onCheckedChange={(v) => set({ endLabels: v === true })}
        />
        Name each line at its end
      </Label>,
    );
  }

  if (type === "line" || type === "bump") {
    parts.push(
      <div key="bands" className="col-span-2 space-y-1">
        <div className="flex items-center justify-between">
          <Label className={small}>Shaded spans</Label>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-[11px]"
            onClick={() => set({ bands: [...opts.bands, { from: "", to: "", label: "" }] })}
          >
            <Plus className="h-3 w-3" /> Add span
          </Button>
        </div>
        {opts.bands.map((b, i) => (
          <div key={i} className="flex items-center gap-1">
            {(["from", "to", "label"] as const).map((k) => (
              <Input
                key={k}
                value={b[k]}
                onChange={(e) =>
                  set({
                    bands: opts.bands.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)),
                  })
                }
                placeholder={k === "from" ? "From" : k === "to" ? "To" : "Caption"}
                aria-label={`Span ${i + 1} ${k}`}
                className={cn("h-7 text-xs", k === "label" ? "flex-1" : "w-16")}
              />
            ))}
            <button
              type="button"
              aria-label={`Remove span ${i + 1}`}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => set({ bands: opts.bands.filter((_, j) => j !== i) })}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>,
    );
  }

  if (type === "heatmap") {
    parts.push(
      <div key="heat" className="space-y-1">
        <Label className={small}>Colours</Label>
        <Select
          value={opts.heatScale}
          onValueChange={(v) => set({ heatScale: v as VisualOpts["heatScale"] })}
        >
          <SelectTrigger className="h-8 text-xs" aria-label="Heatmap colours">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="sequential" className="text-xs">
              Low to high
            </SelectItem>
            <SelectItem value="diverging" className="text-xs">
              Green below zero, red above
            </SelectItem>
          </SelectContent>
        </Select>
      </div>,
    );
  }

  // R506: each extra measure of a combo as bars or a line, and its axes.
  if (type === "combo") {
    const lineSet = new Set(opts.comboLines);
    const bars = 1 + extras.filter((m) => !lineSet.has(m)).length;
    parts.push(
      <div key="combo" className="col-span-2 space-y-1.5">
        {extras.length > 0 && <Label className={small}>Draw each value as</Label>}
        {extras.map((m) => (
          <div key={m} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[11px]" title={m}>
              {m}
            </span>
            {(["Bars", "Line"] as const).map((kind) => {
              const on = (kind === "Line") === lineSet.has(m);
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={on}
                  aria-label={`Draw ${m} as ${kind === "Bars" ? "bars" : "a line"}`}
                  onClick={() =>
                    set({
                      comboLines:
                        kind === "Line"
                          ? [...opts.comboLines.filter((x) => x !== m), m]
                          : opts.comboLines.filter((x) => x !== m),
                    })
                  }
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px]",
                    on
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {kind}
                </button>
              );
            })}
          </div>
        ))}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {bars > 1 && (
            <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal">
              <Checkbox
                checked={opts.stackBars}
                onCheckedChange={(v) => set({ stackBars: v === true })}
              />
              Stack the bars
            </Label>
          )}
          <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal">
            <Checkbox
              checked={opts.linesLeft}
              onCheckedChange={(v) => set({ linesLeft: v === true })}
            />
            Lines use the bars&apos; axis (same units)
          </Label>
        </div>
      </div>,
    );
  }

  if (type === "map" || type === "bubblemap") {
    parts.push(
      <div key="region" className="space-y-1">
        <Label className={small}>Map of</Label>
        <Select
          value={opts.region}
          onValueChange={(v) => set({ region: v as VisualOpts["region"] })}
        >
          <SelectTrigger className="h-8 text-xs" aria-label="Map of">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto" className="text-xs">
              Chosen from the values
            </SelectItem>
            <SelectItem value="world" className="text-xs">
              Countries
            </SelectItem>
            <SelectItem value="us" className="text-xs">
              US states
            </SelectItem>
          </SelectContent>
        </Select>
      </div>,
    );
  }

  // R505: the parts of each column as shares of 100%.
  if (stacks && ["scolumn", "shbar", "bar", "area"].includes(type)) {
    parts.push(
      <Label
        key="percentStack"
        className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs font-normal"
      >
        <Checkbox
          checked={opts.percentStack}
          onCheckedChange={(v) => set({ percentStack: v === true })}
        />
        Show as 100%
      </Label>,
    );
  }

  // R505: where the legend sits, or none.
  if (LEGEND_VISUALS.has(type)) {
    parts.push(
      <div key="legend" className="space-y-1">
        <Label className={small}>Legend</Label>
        <Select
          value={opts.legend}
          onValueChange={(v) => set({ legend: v as VisualOpts["legend"] })}
        >
          <SelectTrigger className="h-8 text-xs" aria-label="Legend">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="bottom" className="text-xs">
              Below the chart
            </SelectItem>
            <SelectItem value="top" className="text-xs">
              Above the chart
            </SelectItem>
            <SelectItem value="right" className="text-xs">
              To the right
            </SelectItem>
            <SelectItem value="none" className="text-xs">
              Hidden
            </SelectItem>
          </SelectContent>
        </Select>
      </div>,
    );
  }

  // R505: notes pinned to an x value, as the chart shows it.
  if (NOTE_VISUALS.has(type)) {
    parts.push(
      <div key="notes" className="col-span-2 space-y-1">
        <div className="flex items-center justify-between">
          <Label className={small}>Notes on the chart</Label>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-[11px]"
            disabled={opts.notes.length >= MAX_NOTES}
            onClick={() => set({ notes: [...opts.notes, { x: "", text: "" }] })}
          >
            <Plus className="h-3 w-3" /> Add note
          </Button>
        </div>
        {opts.notes.map((n, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              value={n.x}
              onChange={(e) =>
                set({
                  notes: opts.notes.map((x, j) => (j === i ? { ...x, x: e.target.value } : x)),
                })
              }
              placeholder="At (x value)"
              aria-label={`Note ${i + 1} at`}
              className="h-7 w-28 text-xs"
            />
            <Input
              value={n.text}
              maxLength={NOTE_CHARS}
              onChange={(e) =>
                set({
                  notes: opts.notes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
                })
              }
              placeholder="Note"
              aria-label={`Note ${i + 1} text`}
              className="h-7 flex-1 text-xs"
            />
            <button
              type="button"
              aria-label={`Remove note ${i + 1}`}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => set({ notes: opts.notes.filter((_, j) => j !== i) })}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {opts.notes.length > 0 && (
          <p className="text-[10px] text-muted-foreground">
            Type the x value as the chart shows it, such as 2026-07 or Mon. A note whose value is
            not on the chart is not drawn.
          </p>
        )}
      </div>,
    );
  }

  if (type === "table") {
    parts.push(
      <Label key="striped" className="flex cursor-pointer items-center gap-2 text-xs font-normal">
        <Checkbox checked={opts.striped} onCheckedChange={(v) => set({ striped: v === true })} />
        Shade alternate rows
      </Label>,
    );
  }

  // R575: how rows that share a bar, a slice or a period become one value.
  // R577: each measure on its own, where the chart draws several.
  if (COMBINE_VISUALS.has(type)) {
    const menu = (
      value: "auto" | Combine,
      onChange: (v: "auto" | Combine) => void,
      ariaLabel: string,
      auto: Combine | undefined,
      className?: string,
    ) => (
      <Select value={value} onValueChange={(v) => onChange(isCombine(v) ? v : "auto")}>
        <SelectTrigger className={cn("h-8 text-xs", className)} aria-label={ariaLabel}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto" className="text-xs">
            {auto ? `Automatic · ${COMBINE_LABELS[auto].toLowerCase()}` : "Automatic"}
          </SelectItem>
          {(Object.keys(COMBINE_LABELS) as Combine[]).map((c) => (
            <SelectItem key={c} value={c} className="text-xs">
              {COMBINE_LABELS[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
    const several = combineMeasures.length > 1;
    const first = combineMeasures[0];
    parts.push(
      <div key="combine" className="col-span-2 space-y-1">
        <Label className={small}>Combine rows</Label>
        {several ? (
          <div className="space-y-1.5">
            {combineMeasures.map((m) => (
              <div key={m.field} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs" title={m.field}>
                  {m.field}
                </span>
                {menu(
                  combineChoice(opts, m.field),
                  (v) =>
                    set(
                      chooseMeasureCombine(
                        opts,
                        combineMeasures.map((x) => x.field),
                        m.field,
                        v,
                      ),
                    ),
                  `Combine rows: ${m.field}`,
                  m.auto,
                  "w-44 shrink-0",
                )}
              </div>
            ))}
          </div>
        ) : (
          menu(
            combineChoice(opts, first?.field),
            (v) => set(chooseChartCombine(opts, first?.field, v)),
            "Combine rows",
            first?.auto,
          )
        )}
        <p className="text-[10px] leading-snug text-muted-foreground">
          {type === "kpi"
            ? "When several rows fall in one period."
            : "When several rows share a bar, a slice or a point."}
          {several ? " Each measure on its own." : ""} Automatic reads the query, then the
          column&apos;s name and values.
        </p>
      </div>,
    );
  }

  return parts.length ? <>{parts}</> : null;
}
