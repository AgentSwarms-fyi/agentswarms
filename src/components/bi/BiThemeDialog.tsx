// Dashboard theme dialog: the canvas (background image, client-side
// compressed to a data URL so public pages and PDF export need no storage
// bucket; colour, pattern, font), and since 2026-12-17 the tiles (style,
// corners, spacing, fill, titles) and the charts (accent, palette, gridlines,
// where a KPI's figure sits), beside a live preview drawn with the same
// classes and custom properties the dashboard uses. Owner-only.
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ImagePlus, Loader2, Palette, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BiColourPick } from "@/components/bi/BiColourPick";
import {
  DASH_FONTS,
  DASH_PALETTES,
  dashGapPx,
  dashSurfaceAttrs,
  dashSurfaceClass,
  dashSurfaceStyle,
  patternUrl,
  type BiDashTheme,
  type BiTileTheme,
  type PatternKind,
} from "@/lib/biDashboards";
import { cn } from "@/lib/utils";

const PATTERNS: [PatternKind, string][] = [
  ["grid", "Grid"],
  ["fine", "Fine grid"],
  ["diagonal", "Diagonal"],
];

/** Accent swatches: the palettes' leading colours and the app's own teal. */
const ACCENTS: [string, string][] = [
  ["#0f766e", "Teal"],
  ["#257de0", "Blue"],
  ["#2563eb", "Royal blue"],
  ["#0e6ba8", "Ocean"],
  ["#7c3aed", "Violet"],
  ["#db2777", "Pink"],
  ["#ea580c", "Orange"],
  ["#16a34a", "Green"],
  ["#111827", "Charcoal"],
];

const TILE_SWATCHES: [string, string][] = [
  ["#ffffff", "White"],
  ["#f8fafc", "Mist"],
  ["#fdfbf7", "Paper"],
  ["#0f172a", "Navy"],
  ["#111827", "Charcoal"],
];

const MAX_EDGE = 1600;
const MAX_DATA_URL_BYTES = 900_000; // ~0.9MB after compression — keeps rows sane

/** Downscale + JPEG-compress an image file into a data URL. */
async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if (url.length <= MAX_DATA_URL_BYTES) return url;
  }
  throw new Error("Image is too large even after compression — try a smaller image.");
}

/** A small uppercase field label, as every dialog in BI uses. */
function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <Label
      htmlFor={htmlFor}
      className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
    >
      {children}
    </Label>
  );
}

/** One choice of a few, as a segmented control. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <FieldLabel>{label}</FieldLabel>
      <ToggleGroup
        type="single"
        value={value}
        onValueChange={(v) => v && onChange(v as T)}
        aria-label={label}
        className="w-full justify-start rounded-lg border border-border bg-muted/30 p-0.5"
      >
        {options.map(([v, name]) => (
          <ToggleGroupItem
            key={v}
            value={v}
            className="h-7 flex-1 px-2 text-xs data-[state=on]:bg-background data-[state=on]:shadow-sm"
          >
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** The dashboard in miniature, drawn the way the canvas draws it. */
function ThemePreview({ theme }: { theme: BiDashTheme }) {
  const gap = dashGapPx(theme);
  const grid = "var(--bi-grid, color-mix(in oklch, var(--border) 75%, transparent))";
  const tile = (title: string, body: ReactNode, className?: string) => (
    <div className={cn("bi-tile bi-tile-default flex flex-col overflow-hidden", className)}>
      <div className="bi-tile-head flex h-9 shrink-0 items-center px-3">
        <span className="bi-tile-title min-w-0 flex-1 truncate">{title}</span>
      </div>
      <div className="min-h-0 flex-1 px-3 pb-3">{body}</div>
    </div>
  );
  const bars = [62, 88, 45, 74];
  const mix = [
    [40, 25, 20, 15],
    [30, 35, 20, 15],
    [25, 30, 30, 15],
  ];
  return (
    <div
      className={cn("rounded-lg border border-border p-3", dashSurfaceClass(theme))}
      style={{ backgroundColor: "var(--muted)", ...dashSurfaceStyle(theme) }}
      {...dashSurfaceAttrs(theme)}
      aria-label="Preview of the theme"
    >
      <div className="grid grid-cols-2" style={{ gap }}>
        {tile(
          "Revenue",
          <div className="bi-kpi flex h-full flex-col items-center justify-center py-1">
            <span className="text-[1.6rem] font-semibold leading-none tracking-tight tabular-nums">
              $2.3M
            </span>
            <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              ▲ 12% <span className="font-normal text-muted-foreground">vs last month</span>
            </span>
          </div>,
          "h-28",
        )}
        {tile(
          "Orders",
          <div className="bi-kpi flex h-full flex-col items-center justify-center py-1">
            <span className="text-[1.6rem] font-semibold leading-none tracking-tight tabular-nums">
              5.0k
            </span>
            <span className="mt-1 text-[11px] text-muted-foreground">this quarter</span>
          </div>,
          "h-28",
        )}
        {tile(
          "Sales by region",
          <svg viewBox="0 0 160 90" className="h-full w-full" aria-hidden>
            {[20, 45, 70].map((y) => (
              <line key={y} x1="0" x2="160" y1={y} y2={y} stroke={grid} />
            ))}
            {bars.map((h, i) => (
              <rect
                key={i}
                x={14 + i * 38}
                y={88 - h}
                width="22"
                height={h}
                rx="3"
                fill="var(--primary)"
              />
            ))}
          </svg>,
          "h-40",
        )}
        {tile(
          "Channel mix",
          <svg viewBox="0 0 160 90" className="h-full w-full" aria-hidden>
            {[20, 45, 70].map((y) => (
              <line key={y} x1="0" x2="160" y1={y} y2={y} stroke={grid} />
            ))}
            {mix.map((parts, col) => {
              let y = 88;
              return parts.map((p, i) => {
                const h = p * 0.85;
                y -= h;
                return (
                  <rect
                    key={`${col}-${i}`}
                    x={20 + col * 48}
                    y={y}
                    width="28"
                    height={h - 1.5}
                    fill={`var(--bi-s${i + 1}, ${DASH_PALETTES.classic.colors[i]})`}
                  />
                );
              });
            })}
          </svg>,
          "h-40",
        )}
      </div>
    </div>
  );
}

export function BiThemeDialog({
  open,
  onOpenChange,
  theme,
  onSave,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  theme: BiDashTheme;
  onSave: (theme: BiDashTheme) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<BiDashTheme>(theme);
  const [busy, setBusy] = useState(false);
  const [patternColor, setPatternColor] = useState("#e10600");
  const fileRef = useRef<HTMLInputElement>(null);

  // Re-seed the draft each time the dialog opens.
  const [seenOpen, setSeenOpen] = useState(false);
  if (open && !seenOpen) {
    setDraft(theme);
    setSeenOpen(true);
  } else if (!open && seenOpen) {
    setSeenOpen(false);
  }

  const tiles = draft.tiles ?? {};
  const setTiles = (patch: Partial<BiTileTheme>) =>
    setDraft((d) => ({ ...d, tiles: { ...(d.tiles ?? {}), ...patch } }));

  async function pickImage(file: File) {
    if (!file.type.startsWith("image/")) return toast.error("Pick an image file");
    setBusy(true);
    try {
      const url = await compressImage(file);
      setDraft((d) => ({ ...d, bg: { url, fit: d.bg?.fit ?? "cover", dim: d.bg?.dim ?? 0.25 } }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      await onSave(draft);
      toast.success("Dashboard theme saved");
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-h-[90vh] max-w-4xl gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Palette className="h-4 w-4 text-primary" /> Dashboard theme
          </DialogTitle>
          <DialogDescription className="text-xs">
            Applies wherever this dashboard renders: the editor, shared views and the public link. A
            widget's own appearance settings still win over these.
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <Tabs defaultValue="tiles" className="min-h-0">
            <TabsList className="mx-5 mt-4 grid w-auto grid-cols-3">
              <TabsTrigger value="tiles">Tiles</TabsTrigger>
              <TabsTrigger value="charts">Charts</TabsTrigger>
              <TabsTrigger value="canvas">Canvas</TabsTrigger>
            </TabsList>
            <div className="max-h-[58vh] overflow-y-auto px-5 pb-5 pt-4">
              <TabsContent value="tiles" className="mt-0 space-y-4">
                <Choice
                  label="Tile style"
                  value={tiles.style ?? "flat"}
                  options={[
                    ["flat", "Flat"],
                    ["raised", "Raised"],
                    ["outlined", "Outlined"],
                    ["borderless", "Borderless"],
                  ]}
                  onChange={(style) => setTiles({ style })}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Choice
                    label="Corners"
                    value={tiles.corners ?? "soft"}
                    options={[
                      ["square", "Square"],
                      ["soft", "Soft"],
                      ["round", "Round"],
                    ]}
                    onChange={(corners) => setTiles({ corners })}
                  />
                  <Choice
                    label="Spacing"
                    value={tiles.spacing ?? "comfortable"}
                    options={[
                      ["compact", "Tight"],
                      ["comfortable", "Even"],
                      ["roomy", "Airy"],
                    ]}
                    onChange={(spacing) => setTiles({ spacing })}
                  />
                </div>
                <div className="space-y-1.5">
                  <FieldLabel>Tile colour</FieldLabel>
                  <BiColourPick
                    label="Tile colour"
                    value={tiles.color}
                    presets={TILE_SWATCHES}
                    onChange={(color) => setTiles({ color })}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Text on a tile turns light or dark to suit its colour.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Choice
                    label="Title size"
                    value={tiles.titleSize ?? "sm"}
                    options={[
                      ["sm", "S"],
                      ["md", "M"],
                      ["lg", "L"],
                    ]}
                    onChange={(titleSize) => setTiles({ titleSize })}
                  />
                  <Choice
                    label="Title weight"
                    value={tiles.titleWeight ?? "semibold"}
                    options={[
                      ["regular", "Light"],
                      ["semibold", "Medium"],
                      ["bold", "Bold"],
                    ]}
                    onChange={(titleWeight) => setTiles({ titleWeight })}
                  />
                </div>
                <Choice
                  label="Title alignment"
                  value={tiles.titleAlign ?? "left"}
                  options={[
                    ["left", "Left"],
                    ["center", "Centred"],
                  ]}
                  onChange={(titleAlign) => setTiles({ titleAlign })}
                />
                <div className="space-y-1.5">
                  <FieldLabel>Title colour</FieldLabel>
                  <BiColourPick
                    label="Title colour"
                    value={tiles.titleColor}
                    presets={ACCENTS}
                    onChange={(titleColor) => setTiles({ titleColor })}
                  />
                </div>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <span className="text-sm">Line under each title</span>
                  <Switch
                    aria-label="Line under each title"
                    checked={tiles.divider === true}
                    onCheckedChange={(divider) => setTiles({ divider: divider || undefined })}
                  />
                </label>
              </TabsContent>

              <TabsContent value="charts" className="mt-0 space-y-4">
                <div className="space-y-1.5">
                  <FieldLabel>Accent colour</FieldLabel>
                  <BiColourPick
                    label="Accent colour"
                    value={draft.accent}
                    presets={ACCENTS}
                    onChange={(accent) => setDraft((d) => ({ ...d, accent }))}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Single-measure charts, sparklines and highlights.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel>Palette</FieldLabel>
                  <div role="radiogroup" aria-label="Palette" className="grid gap-1.5">
                    {Object.entries(DASH_PALETTES).map(([id, p]) => {
                      const on = (draft.palette ?? "classic") === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() =>
                            setDraft((d) => ({ ...d, palette: id === "classic" ? undefined : id }))
                          }
                          className={cn(
                            "flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                            on
                              ? "border-primary bg-primary/5"
                              : "border-border hover:border-foreground/30",
                          )}
                        >
                          <span>{p.label}</span>
                          <span className="flex gap-0.5" aria-hidden>
                            {p.colors.map((c) => (
                              <span
                                key={c}
                                className="h-4 w-3 rounded-[2px]"
                                style={{ background: c }}
                              />
                            ))}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    For charts with several series. All but Classic are checked to stay apart for
                    colour-blind readers.
                  </p>
                </div>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <span className="text-sm">Gridlines</span>
                  <Switch
                    aria-label="Gridlines"
                    checked={tiles.gridlines !== false}
                    onCheckedChange={(on) => setTiles({ gridlines: on ? undefined : false })}
                  />
                </label>
                <Choice
                  label="KPI figures"
                  value={tiles.kpiAlign ?? "center"}
                  options={[
                    ["center", "Centred"],
                    ["left", "Left"],
                  ]}
                  onChange={(kpiAlign) => setTiles({ kpiAlign })}
                />
              </TabsContent>

              <TabsContent value="canvas" className="mt-0 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2 space-y-1">
                    <FieldLabel>Canvas</FieldLabel>
                    <Select
                      value={draft.mode ?? "app"}
                      onValueChange={(v) =>
                        setDraft((d) => ({ ...d, mode: v === "dark" ? "dark" : undefined }))
                      }
                    >
                      <SelectTrigger className="h-8 text-xs" aria-label="Canvas">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="app" className="text-xs">
                          Follow the app (light or dark)
                        </SelectItem>
                        <SelectItem value="dark" className="text-xs">
                          Always dark
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-2 space-y-1">
                    <FieldLabel>Canvas colour</FieldLabel>
                    <BiColourPick
                      label="Canvas colour"
                      value={draft.page}
                      onChange={(page) => setDraft((d) => ({ ...d, page }))}
                    />
                  </div>
                </div>

                {/* Background image */}
                <div className="space-y-1.5">
                  <FieldLabel>Background image</FieldLabel>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void pickImage(f);
                      e.target.value = "";
                    }}
                  />
                  {draft.bg ? (
                    <div
                      className="relative h-28 overflow-hidden rounded-lg border border-border"
                      style={dashSurfaceStyle({ bg: draft.bg })}
                    >
                      <div className="absolute inset-x-2 bottom-2 flex justify-between">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 gap-1 text-xs"
                          onClick={() => fileRef.current?.click()}
                          disabled={busy}
                        >
                          <ImagePlus className="h-3 w-3" /> Replace
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 gap-1 text-xs text-destructive"
                          onClick={() => setDraft((d) => ({ ...d, bg: undefined }))}
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="flex h-20 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground"
                      onClick={() => fileRef.current?.click()}
                      disabled={busy}
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-4 w-4" />
                      )}
                      Upload an image (compressed to ≤0.9MB, stays with the dashboard)
                    </button>
                  )}
                  {draft.bg && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <FieldLabel>Fit</FieldLabel>
                        <Select
                          value={draft.bg.fit}
                          onValueChange={(v) =>
                            setDraft((d) => ({ ...d, bg: { ...d.bg!, fit: v as "cover" } }))
                          }
                        >
                          <SelectTrigger aria-label="Fit" className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="cover" className="text-xs">
                              Cover
                            </SelectItem>
                            <SelectItem value="contain" className="text-xs">
                              Contain
                            </SelectItem>
                            <SelectItem value="tile" className="text-xs">
                              Tile
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <FieldLabel>Darken · {Math.round((draft.bg.dim ?? 0) * 100)}%</FieldLabel>
                        <Slider
                          aria-label="Darken"
                          value={[Math.round((draft.bg.dim ?? 0) * 100)]}
                          min={0}
                          max={80}
                          step={5}
                          onValueChange={([v]) =>
                            setDraft((d) => ({ ...d, bg: { ...d.bg!, dim: v / 100 } }))
                          }
                          className="pt-2"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Pattern (R500): a tiled line pattern as the background. */}
                <div className="space-y-1.5">
                  <FieldLabel>Pattern</FieldLabel>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PATTERNS.map(([kind, name]) => (
                      <button
                        key={kind}
                        type="button"
                        className="h-10 w-16 rounded-md border border-border text-[10px] text-muted-foreground hover:border-primary/60"
                        style={{
                          backgroundColor: draft.page ?? "#000000",
                          backgroundImage: `url(${patternUrl(kind, patternColor)})`,
                        }}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            bg: { url: patternUrl(kind, patternColor), fit: "tile", dim: 0 },
                          }))
                        }
                      >
                        <span className="rounded bg-background/80 px-1">{name}</span>
                      </button>
                    ))}
                    <input
                      type="color"
                      aria-label="Pattern colour"
                      value={patternColor}
                      onChange={(e) => setPatternColor(e.target.value)}
                      className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent"
                    />
                  </div>
                </div>

                {/* Font */}
                <div className="space-y-1.5">
                  <FieldLabel>Dashboard font</FieldLabel>
                  <Select
                    value={draft.font ?? "default"}
                    onValueChange={(v) =>
                      setDraft((d) => ({ ...d, font: v === "default" ? undefined : v }))
                    }
                  >
                    <SelectTrigger aria-label="Dashboard font" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(DASH_FONTS).map(([id, f]) => (
                        <SelectItem key={id} value={id} className="text-xs">
                          <span style={f.stack ? { fontFamily: f.stack } : undefined}>
                            {f.label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </TabsContent>
            </div>
          </Tabs>

          <div className="hidden border-l border-border bg-muted/20 p-5 md:block">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Preview
            </p>
            <ThemePreview theme={draft} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-muted-foreground"
            onClick={() =>
              setDraft((d) => ({ ...d, tiles: undefined, accent: undefined, palette: undefined }))
            }
            disabled={busy}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset tiles and charts
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save theme"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
