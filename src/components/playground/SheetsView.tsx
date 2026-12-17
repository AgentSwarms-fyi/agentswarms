// A workbook drawn as a spreadsheet: one sheet at a time, its tabs beneath,
// as Excel shows them.
//
// Read by the same code that imports an .xlsx into Sheets (readXlsx), and
// every formula worked out by the Sheets engine, so a workbook written
// without saved results (as the in-browser builder writes them) shows its
// numbers rather than blank cells. Values are shown in each cell's number
// format, with its font, fill, alignment and the sheet's column widths.
import { useMemo, useState, type CSSProperties } from "react";

import { cellKey, colLetters } from "@/lib/sheets/a1";
import { WorkbookEngine, type CellInput, type GridData } from "@/lib/sheets/engine";
import { formatValue } from "@/lib/sheets/format";
import type { ImportedSheet } from "@/lib/sheets/xlsx";
import { cn } from "@/lib/utils";

/** Rows and columns drawn at most; a larger sheet says how much more there is. */
const MAX_ROWS = 500;
const MAX_COLS = 52;
const DEFAULT_COL_PX = 96;
const DEFAULT_ROW_PX = 22;

type Span = { rows: number; cols: number };

function mergesOf(grid: GridData): { anchors: Map<string, Span>; covered: Set<string> } {
  const anchors = new Map<string, Span>();
  const covered = new Set<string>();
  for (const m of grid.merges ?? []) {
    const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(m);
    if (!match) continue;
    const col = (s: string) =>
      [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const r0 = Number(match[2]) - 1;
    const c0 = col(match[1]);
    const r1 = Number(match[4]) - 1;
    const c1 = col(match[3]);
    anchors.set(cellKey(r0, c0), { rows: r1 - r0 + 1, cols: c1 - c0 + 1 });
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) if (r !== r0 || c !== c0) covered.add(cellKey(r, c));
  }
  return { anchors, covered };
}

function extent(grid: GridData): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const k of Object.keys(grid.cells)) {
    const [r, c] = k.split(",").map(Number);
    if (r + 1 > rows) rows = r + 1;
    if (c + 1 > cols) cols = c + 1;
  }
  return { rows, cols };
}

function cellStyle(input: CellInput | undefined, isNumber: boolean): CSSProperties {
  const s = input?.s;
  const style: CSSProperties = { textAlign: s?.align ?? (isNumber ? "right" : "left") };
  if (!s) return style;
  if (s.b) style.fontWeight = 700;
  if (s.i) style.fontStyle = "italic";
  if (s.u || s.st)
    style.textDecoration = [s.u && "underline", s.st && "line-through"].filter(Boolean).join(" ");
  if (s.color) style.color = s.color;
  if (s.bg) style.background = s.bg;
  if (s.sz) style.fontSize = `${Math.round((s.sz * 4) / 3)}px`;
  if (s.font) style.fontFamily = `"${s.font}", Calibri, Arial, sans-serif`;
  if (s.wrap) style.whiteSpace = "pre-wrap";
  if (s.va) style.verticalAlign = s.va === "middle" ? "middle" : s.va;
  return style;
}

export function SheetsView({ sheets }: { sheets: ImportedSheet[] }) {
  const visible = useMemo(
    () => sheets.map((s, i) => ({ s, i })).filter(({ s }) => !s.hidden),
    [sheets],
  );
  const [active, setActive] = useState(visible[0]?.i ?? 0);
  const engine = useMemo(() => {
    try {
      return new WorkbookEngine(
        sheets.map((s, i) => ({ id: `s${i}`, name: s.name, kind: "grid" as const, grid: s.grid })),
      );
    } catch {
      return null;
    }
  }, [sheets]);

  const sheet = sheets[active];
  const grid = useMemo<GridData>(() => sheet?.grid ?? { cells: {} }, [sheet]);
  const size = useMemo(() => extent(grid), [grid]);
  const merges = useMemo(() => mergesOf(grid), [grid]);
  const rows = Math.min(Math.max(size.rows, 1), MAX_ROWS);
  const cols = Math.min(Math.max(size.cols, 1), MAX_COLS);
  const hiddenRows = new Set(grid.hiddenRows ?? []);
  const hiddenCols = new Set(grid.hiddenCols ?? []);
  const colIdx = Array.from({ length: cols }, (_, c) => c).filter((c) => !hiddenCols.has(c));
  const rowIdx = Array.from({ length: rows }, (_, r) => r).filter((r) => !hiddenRows.has(r));
  const gridline = grid.hideGrid ? "transparent" : "var(--border)";

  const valueOf = (r: number, c: number): { text: string; isNumber: boolean } => {
    const input = grid.cells[cellKey(r, c)];
    if (!input) return { text: "", isNumber: false };
    const v = engine ? engine.getValue(`s${active}`, r, c) : (input.c ?? input.i);
    return { text: formatValue(v ?? null, input.f), isNumber: typeof v === "number" };
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto bg-background">
        <table
          className="border-separate border-spacing-0 font-sans text-[13px] tabular-nums text-foreground"
          style={{ tableLayout: "fixed" }}
        >
          <colgroup>
            <col style={{ width: 44 }} />
            {colIdx.map((c) => (
              <col key={c} style={{ width: grid.colWidths?.[String(c)] ?? DEFAULT_COL_PX }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 border-b border-r border-border bg-muted" />
              {colIdx.map((c) => (
                <th
                  key={c}
                  className="sticky top-0 z-10 border-b border-r border-border bg-muted px-1 text-center text-[11px] font-medium text-muted-foreground"
                >
                  {colLetters(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowIdx.map((r) => (
              <tr key={r} style={{ height: grid.rowHeights?.[String(r)] ?? DEFAULT_ROW_PX }}>
                <th className="sticky left-0 z-10 border-b border-r border-border bg-muted px-1 text-right text-[11px] font-medium text-muted-foreground">
                  {r + 1}
                </th>
                {colIdx.map((c) => {
                  const key = cellKey(r, c);
                  if (merges.covered.has(key)) return null;
                  const span = merges.anchors.get(key);
                  const { text, isNumber } = valueOf(r, c);
                  return (
                    <td
                      key={c}
                      colSpan={span?.cols}
                      rowSpan={span?.rows}
                      className="overflow-hidden text-ellipsis whitespace-nowrap px-1.5"
                      style={{
                        borderRight: `1px solid ${gridline}`,
                        borderBottom: `1px solid ${gridline}`,
                        ...cellStyle(grid.cells[key], isNumber),
                      }}
                      title={text.length > 12 ? text : undefined}
                    >
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {(size.rows > MAX_ROWS || size.cols > MAX_COLS) && (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            Showing the first {Math.min(size.rows, MAX_ROWS).toLocaleString()} rows and{" "}
            {Math.min(size.cols, MAX_COLS)} columns of {size.rows.toLocaleString()} × {size.cols}.
            Download the file for the rest.
          </p>
        )}
      </div>
      <div
        role="tablist"
        aria-label="Sheets"
        className="flex shrink-0 gap-0.5 overflow-x-auto border-t border-border bg-muted/50 px-2"
      >
        {visible.map(({ s, i }) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === active}
            onClick={() => setActive(i)}
            className={cn(
              "-mt-px shrink-0 border-x border-b border-transparent px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground",
              i === active && "border-border bg-background font-medium text-foreground",
            )}
          >
            {s.name}
          </button>
        ))}
      </div>
    </div>
  );
}
