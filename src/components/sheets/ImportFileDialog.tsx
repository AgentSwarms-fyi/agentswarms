// Bring an Excel workbook (.xlsx) or a CSV in: as a new workbook, or as more
// sheets of the one that is open. The file is read in the browser; what the
// server receives is the sheets, checked against the same rules as a save.
//
// A file too large for grid sheets (past GRID_FILE_MAX_BYTES, or cut at
// SHEETS_MAX_CELLS) comes in as a TABLE sheet instead (R690): the file is
// uploaded into a new lakehouse table, which holds as many rows as the
// lakehouse does, and the sheet reads it from there.

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { LAKEHOUSE_TABLE_NAME, LAKEHOUSE_TABLE_RULE } from "@/lib/lakehousePolicyInput";
import {
  fileSizeText,
  lakeTableName,
  lakeUploadFormat,
  tooLargeText,
  uploadToLakehouse,
  type LakeUploadProgress,
} from "@/lib/lakehouseUpload";
import { suggestTableName, tableNameProblem } from "@/lib/sheets/names";
import { decodeText, encodingLabel } from "@/lib/textEncoding";
import { xlsxSheetNames, type XlsxSheet } from "@/lib/xlsxSheetNames";
import { LakeUploadProgressBar } from "@/components/lakehouse/LakeUploadFields";
import { lakehouseUploadInfo } from "@/utils/lakehouseUpload.functions";
import { clickable } from "@/lib/clickable";
import type { GridData } from "@/lib/sheets/engine";
import { renameSheetInFormula } from "@/lib/sheets/formula/shift";
import { adjustNames, type DefinedName } from "@/lib/sheets/definedNames";
import { renameSheetsInGrid } from "@/lib/sheets/ops";
import { sheetsImportGrids, type SheetTabRow } from "@/utils/sheets.functions";

type Parsed = {
  sheets: {
    name: string;
    grid: GridData;
    cells: number;
    cachedFormulas: number;
    hidden?: boolean;
  }[];
  warnings: string[];
  /** The file's defined names (an .xlsx's; a CSV has none). */
  names?: DefinedName[];
  kind: "xlsx" | "csv";
  /** Rows were left out at SHEETS_MAX_CELLS. */
  truncated?: boolean;
};

/** How many of a sheet's cells carry a note (Excel's comments), R152. */
const noteCount = (grid: GridData) => Object.values(grid.cells).filter((c) => c.n).length;

const ACCEPT =
  ".xlsx,.xlsm,.csv,.tsv,.txt,.parquet,.json,.ndjson,.jsonl,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";

/**
 * Above this a file is not read into the page. A grid sheet holds at most
 * SHEETS_MAX_CELLS (200,000) cells, which a CSV or workbook this size is past
 * many times over; reading it whole only to say so could take the tab down.
 */
export const GRID_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** Why a file comes in as a table sheet, in the person's words. */
function tableReason(f: File, maxCells: number): string | null {
  const format = lakeUploadFormat(f.name);
  if (format === "parquet" || format === "json") {
    return `${f.name} is ${format === "parquet" ? "a Parquet" : "a JSON"} file, so it comes in as a table sheet: its rows go into a new lakehouse table, and the sheet reads them from there.`;
  }
  if (f.size > GRID_FILE_MAX_BYTES) {
    return `${f.name} is ${fileSizeText(f.size)}, more than grid sheets hold (${maxCells.toLocaleString()} cells each). It comes in as a table sheet: its rows go into a new lakehouse table, which holds as many rows as the lakehouse does.`;
  }
  return null;
}

/** A sheet name this workbook accepts: Excel's apostrophes and brackets dropped, made unique. */
function importSheetName(raw: string, taken: Set<string>): string {
  let n =
    raw
      .replace(/[\\/?*[\]:']/g, "")
      .trim()
      .slice(0, 100) || "Sheet";
  if (/^[A-Za-z]{1,3}\d+$/.test(n) || /^(true|false)$/i.test(n)) n = `${n} sheet`;
  let out = n;
  for (let k = 2; taken.has(out.toLowerCase()); k++) out = `${n} (${k})`;
  taken.add(out.toLowerCase());
  return out;
}

export function ImportFileDialog({
  open,
  onOpenChange,
  token,
  maxCells,
  workbookId,
  takenNames,
  initialFile,
  initialName,
  onImported,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  token: string;
  maxCells: number;
  /** Add to this workbook; without it, the import makes a new one. */
  workbookId?: string;
  takenNames?: string[];
  /** A file to start from, read as soon as the dialog opens (a sample workbook). */
  initialFile?: File;
  /** The new workbook's name for `initialFile`, in place of its file name. */
  initialName?: string;
  /** `names`: the file's names the workbook now has (into an open workbook). */
  onImported: (r: {
    workbookId: string;
    tabs: SheetTabRow[];
    names: DefinedName[];
    skippedNames: string[];
  }) => void;
}) {
  const importFn = useServerFn(sheetsImportGrids);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  // The table-sheet way in (R690): why, where the rows land, and how far.
  const [asTable, setAsTable] = useState<string | null>(null);
  const [lake, setLake] = useState<{ maxMb: number; excel: boolean; schemas: string[] } | null>(
    null,
  );
  const [lakeError, setLakeError] = useState<string | null>(null);
  const [schema, setSchema] = useState("");
  const [table, setTable] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [xlsxSheets, setXlsxSheets] = useState<XlsxSheet[] | null>(null);
  const [xlsxSheet, setXlsxSheet] = useState("");
  const [progress, setProgress] = useState<LakeUploadProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const uploadInfoFn = useServerFn(lakehouseUploadInfo);

  const read = async (f: File, as?: string) => {
    setFile(f);
    setParsed(null);
    setError(null);
    setName(as ?? f.name.replace(/\.(xlsx|xlsm|csv|tsv|txt|parquet|json|ndjson|jsonl)$/i, ""));
    setAsTable(null);
    setXlsxSheets(null);
    const why = tableReason(f, maxCells);
    if (why) {
      bringAsTable(f, why);
      return;
    }
    setReading(true);
    try {
      const lower = f.name.toLowerCase();
      if (/\.(xlsx|xlsm)$/.test(lower)) {
        const { readXlsx } = await import("@/lib/sheets/xlsx");
        const r = await readXlsx(await f.arrayBuffer(), { maxCells });
        setParsed({
          ...r,
          kind: "xlsx",
          truncated: r.warnings.some((w) => w.includes("SHEETS_MAX_CELLS")),
        });
      } else if (/\.(csv|tsv|txt)$/.test(lower)) {
        const { parseCsv, rowsToGrid } = await import("@/lib/sheets/csv");
        // In the file's own encoding: Excel on Windows saves CSV as
        // Windows-1252, which read as UTF-8 lost every é and £ (R690).
        const { text, encoding } = decodeText(new Uint8Array(await f.arrayBuffer()));
        const p = parseCsv(text, maxCells);
        const grid = rowsToGrid(p.rows);
        setParsed({
          kind: "csv",
          sheets: [
            {
              name: f.name.replace(/\.[^.]+$/, "") || "Sheet1",
              grid,
              cells: Object.keys(grid.cells).length,
              cachedFormulas: 0,
            },
          ],
          warnings: [
            ...(encoding !== "utf-8"
              ? [`Read as ${encodingLabel(encoding)}: the file was not saved as UTF-8.`]
              : []),
            ...(p.truncated
              ? [
                  `The file has more than ${maxCells.toLocaleString()} cells (SHEETS_MAX_CELLS); only the rows up to that would come in. Bring it in as a table sheet to keep every row.`,
                ]
              : []),
          ],
          truncated: p.truncated,
        });
      } else if (/\.xls$/.test(lower)) {
        setError(
          `${f.name} is an Excel 97–2003 workbook (.xls), which cannot be read here. Open it in Excel and save it as .xlsx, then import that.`,
        );
      } else {
        setError("Choose an Excel workbook (.xlsx) or a CSV file");
      }
    } catch (e) {
      const m = (e as Error).message;
      // An .xlsx is a zip; anything else fails there, in the zip reader's words.
      setError(
        /central directory|zip file|corrupted zip/i.test(m)
          ? `${f.name} is not an Excel workbook: its contents are not an .xlsx file. If it came from an older Excel, save it as .xlsx first.`
          : `Could not read ${f.name}: ${m}`,
      );
    } finally {
      setReading(false);
    }
  };

  // The table-sheet way: where it may land, and an Excel file's sheets.
  const bringAsTable = (f: File, why: string) => {
    setAsTable(why);
    setParsed(null);
    const base = f.name.replace(/\.[A-Za-z0-9]+$/, "");
    setTable(lakeTableName(base));
    setSheetName(suggestTableName(base, new Set((takenNames ?? []).map((n) => n.toLowerCase()))));
    setLakeError(null);
    uploadInfoFn({ data: { access_token: token } })
      .then((r) => {
        if (!r.ok) return setLakeError(r.error);
        if (!r.enabled) return setLakeError("The lakehouse is not set up on this server.");
        setLake({ maxMb: r.maxMb, excel: r.excel, schemas: r.schemas });
        setSchema((cur) => cur || r.schemas[0] || "");
      })
      .catch((e) => setLakeError((e as Error).message));
    if (lakeUploadFormat(f.name) === "excel") {
      xlsxSheetNames(f)
        .then((sheets) => {
          setXlsxSheets(sheets);
          setXlsxSheet((sheets.find((s) => !s.hidden) ?? sheets[0]).name);
        })
        .catch((e) => setLakeError((e as Error).message));
    }
  };

  useEffect(() => {
    if (initialFile) void read(initialFile, initialName);
    // Once, for the file the dialog was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The names the sheets will have here, shown before anything is saved.
  const previewNames = (() => {
    if (!parsed) return [];
    const taken = new Set((takenNames ?? []).map((n) => n.toLowerCase()));
    return parsed.sheets.map((s) => importSheetName(s.name, taken));
  })();

  const tableProblem = !asTable
    ? null
    : lakeError
      ? lakeError
      : !lake
        ? "Reading the lakehouse…"
        : file && file.size > lake.maxMb * 1024 * 1024
          ? tooLargeText(file.name, file.size, lake.maxMb)
          : lakeUploadFormat(file?.name ?? "") === "excel" && !lake.excel
            ? "This server can't read Excel files: save the sheet as CSV in Excel and import that."
            : !lake.schemas.length
              ? "You own no lakehouse schema to put the rows in; create one on the Lakehouse page first."
              : !schema
                ? "Pick the schema the rows land in"
                : !LAKEHOUSE_TABLE_NAME.test(table)
                  ? `The lakehouse table's name is ${LAKEHOUSE_TABLE_RULE}`
                  : (tableNameProblem(sheetName) ??
                    ((takenNames ?? []).some(
                      (n) => n.toLowerCase() === sheetName.trim().toLowerCase(),
                    )
                      ? `This workbook already has a sheet named "${sheetName.trim()}"`
                      : null));

  const submitTable = async () => {
    if (!file || tableProblem) return;
    setSaving(true);
    setError(null);
    const abort = new AbortController();
    abortRef.current = abort;
    setProgress({ stage: "sending", sent: 0, total: file.size });
    try {
      const done = await uploadToLakehouse({
        file,
        token,
        schema,
        table,
        sheet: xlsxSheets ? xlsxSheet : undefined,
        ...(workbookId ? { workbookId } : { newWorkbook: name.trim() || "Imported workbook" }),
        sheetName: sheetName.trim(),
        via: "sheets",
        onProgress: setProgress,
        signal: abort.signal,
      });
      toast.success(
        `Imported ${done.rows.toLocaleString()} rows into ${done.schema}.${done.table}`,
      );
      if (done.encoding) {
        toast.message(`Read ${file.name} as ${done.encoding}: it was not saved as UTF-8.`);
      }
      onImported({
        workbookId: done.workbookId ?? workbookId ?? "",
        tabs: done.tab ? [done.tab as SheetTabRow] : [],
        names: [],
        skippedNames: [],
      });
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      abortRef.current = null;
      setProgress(null);
      setSaving(false);
    }
  };

  const submit = async () => {
    if (asTable) return submitTable();
    if (!parsed) return;
    setSaving(true);
    setError(null);
    try {
      const taken = new Set((takenNames ?? []).map((n) => n.toLowerCase()));
      const named = parsed.sheets.map((s) => ({
        from: s.name,
        to: importSheetName(s.name, taken),
      }));
      // A name that had to change (an apostrophe, a clash) is changed in
      // every formula that uses it too, so cross-sheet references still work.
      const renamed = named.filter((n) => n.from !== n.to);
      const sheets = parsed.sheets.map((s, i) => ({
        name: named[i].to,
        // Cells and rules both (R149).
        grid: renamed.length ? renameSheetsInGrid(s.grid, renamed) : s.grid,
      }));
      // The file's names say its sheets' names too (R148).
      const names = adjustNames(parsed.names ?? [], (f) =>
        renamed.reduce((out, r) => renameSheetInFormula(out, r.from, r.to), f),
      );
      const r = await importFn({
        data: {
          access_token: token,
          ...(workbookId
            ? { workbook_id: workbookId }
            : { name: name.trim() || "Imported workbook" }),
          sheets,
          ...(names.length ? { names } : {}),
        },
      });
      if (!r.ok) return setError(r.error);
      const skipped = r.skipped_names ?? [];
      onImported({
        workbookId: r.workbook_id,
        tabs: r.tabs,
        names: names.filter((d) => !skipped.includes(d.name)),
        skippedNames: skipped,
      });
      onOpenChange(false);
    } catch (e) {
      setError(`Could not import: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (saving && !o ? undefined : onOpenChange(o))}>
      <DialogContent className="sm:max-w-lg" data-testid="import-file-dialog">
        <DialogHeader>
          <DialogTitle>
            {workbookId ? "Import sheets from a file" : "Import an Excel or CSV file"}
          </DialogTitle>
          <DialogDescription>
            An .xlsx workbook comes in with its formulas, formats, merged cells, links, notes,
            column widths and row heights. A CSV comes in as one sheet, its numbers and dates
            recognised. A file over {fileSizeText(GRID_FILE_MAX_BYTES)}, or a Parquet or JSON file,
            comes in as a table sheet over a new lakehouse table.
          </DialogDescription>
        </DialogHeader>
        <div
          {...clickable(() => inputRef.current?.click(), "Choose a file")}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-md border-2 border-dashed border-border p-6 text-center text-sm hover:bg-muted/50"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) void read(f);
          }}
          data-testid="import-drop"
        >
          <Upload className="h-5 w-5 text-muted-foreground" />
          {file ? (
            <span className="font-medium">{file.name}</span>
          ) : (
            <span>Drop a file here, or choose one</span>
          )}
          <span className="text-xs text-muted-foreground">
            {file
              ? fileSizeText(file.size)
              : ".xlsx, .xlsm, .csv, .tsv; as a table sheet also .parquet, .json"}
          </span>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            data-testid="import-file-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void read(f);
              e.target.value = "";
            }}
          />
        </div>
        {reading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading the file…
          </p>
        )}
        {parsed && (
          <div className="space-y-3" data-testid="import-preview">
            {!workbookId && (
              <div className="space-y-1">
                <Label htmlFor="import-name">Workbook name</Label>
                <Input id="import-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            )}
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-2 text-sm">
              {parsed.sheets.map((s, i) => (
                <li key={s.name} className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-primary" />
                  <span className="truncate font-medium">{previewNames[i]}</span>
                  {previewNames[i] !== s.name && (
                    <span
                      className="truncate text-xs text-muted-foreground"
                      title="A sheet name here cannot contain \ / ? * [ ] : or ', or repeat another's; formulas that name it follow"
                    >
                      (was {s.name})
                    </span>
                  )}
                  {s.hidden && (
                    <span className="text-xs text-muted-foreground">(hidden, as in Excel)</span>
                  )}
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                    {s.cells.toLocaleString()} {s.cells === 1 ? "cell" : "cells"}
                    {noteCount(s.grid) > 0 &&
                      ` · ${noteCount(s.grid)} ${noteCount(s.grid) === 1 ? "note" : "notes"}`}
                    {s.cachedFormulas > 0 && ` · ${s.cachedFormulas} kept at Excel's value`}
                  </span>
                </li>
              ))}
            </ul>
            {(parsed.names?.length ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground" data-testid="import-names">
                {parsed.names!.length} named range{parsed.names!.length === 1 ? "" : "s"} (
                {parsed
                  .names!.slice(0, 4)
                  .map((d) => d.name)
                  .join(", ")}
                {parsed.names!.length > 4 ? ", …" : ""}) come in with the sheets
                {workbookId ? "; a name this workbook already has keeps its own meaning" : ""}.
              </p>
            )}
            {parsed.sheets.some((s) => s.cachedFormulas > 0) && (
              <p className="text-xs text-muted-foreground">
                Formulas that use a function or a name Sheets does not compute yet show the value
                Excel last saved, and say so on hover. They are kept as written, so the file goes
                back to Excel unchanged.
              </p>
            )}
            {parsed.warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-400">
                {parsed.warnings.slice(0, 8).map((w, i) => (
                  <li key={i} className="flex gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {w}
                  </li>
                ))}
                {parsed.warnings.length > 8 && <li>…and {parsed.warnings.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
        {asTable && (
          <div className="space-y-3" data-testid="import-as-table">
            <p className="text-sm text-muted-foreground">{asTable}</p>
            {!workbookId && (
              <div className="space-y-1">
                <Label htmlFor="import-name">Workbook name</Label>
                <Input
                  id="import-name"
                  value={name}
                  maxLength={200}
                  disabled={saving}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label>Rows land in the lakehouse as</Label>
              <div className="flex gap-1">
                <Select value={schema} onValueChange={setSchema} disabled={saving}>
                  <SelectTrigger className="w-40" aria-label="Lakehouse schema">
                    <SelectValue placeholder="schema" />
                  </SelectTrigger>
                  <SelectContent>
                    {(lake?.schemas ?? []).map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  aria-label="Lakehouse table"
                  className="font-mono"
                  value={table}
                  maxLength={63}
                  disabled={saving}
                  onChange={(e) => setTable(e.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                A new table; an import never replaces one.
              </p>
            </div>
            {xlsxSheets && xlsxSheets.length > 1 && (
              <div className="space-y-1">
                <Label>Excel sheet</Label>
                <Select value={xlsxSheet} onValueChange={setXlsxSheet} disabled={saving}>
                  <SelectTrigger aria-label="Excel sheet" className="w-64">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {xlsxSheets.map((s) => (
                      <SelectItem key={s.name} value={s.name}>
                        {s.name}
                        {s.hidden ? " (hidden)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  One sheet becomes one table. An Excel sheet holds at most 1,048,576 rows.
                </p>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="import-sheet-name">Sheet name (used in formulas)</Label>
              <Input
                id="import-sheet-name"
                value={sheetName}
                maxLength={100}
                disabled={saving}
                onChange={(e) => setSheetName(e.target.value)}
              />
            </div>
            {tableProblem && (
              <p
                className={cn(
                  "text-xs",
                  tableProblem.startsWith("Reading") ? "text-muted-foreground" : "text-destructive",
                )}
              >
                {tableProblem}
              </p>
            )}
            <LakeUploadProgressBar progress={progress} />
          </div>
        )}
        {parsed?.truncated && file && !asTable && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              bringAsTable(
                file,
                `As a table sheet, every row of ${file.name} goes into a new lakehouse table, which holds as many rows as the lakehouse does.`,
              )
            }
          >
            Bring it in as a table sheet instead
          </Button>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={saving && progress?.stage === "loading"}
            onClick={() => {
              // A table upload still sending stops, and nothing is saved; once
              // the server has the file it finishes on its own.
              if (abortRef.current && progress?.stage === "sending") abortRef.current.abort();
              else onOpenChange(false);
            }}
          >
            {saving && progress?.stage === "sending" ? "Stop upload" : "Cancel"}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={saving || reading || (asTable ? Boolean(tableProblem) || !file : !parsed)}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {asTable
              ? workbookId
                ? "Add table sheet"
                : "Create workbook"
              : workbookId
                ? "Add sheets"
                : "Create workbook"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
