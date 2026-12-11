// Dataset upload modal — drag-and-drop CSV / TSV / JSON / NDJSON / Excel,
// streamed to the server, which parses and materialises it.
//
// The file is NOT parsed here any more. The old browser path capped a dataset
// at whatever fitted in a tab's memory and inserted rows one page at a time
// over RLS; a 200k-row CSV took minutes and a 2M-row one was impossible. The
// browser's job is now to send bytes and report progress.
//
// The schema preview therefore lands AFTER the upload rather than before it,
// which is the honest trade: we can't show a real schema without reading the
// whole file, and guessing from the first chunk would misreport types for any
// column whose interesting values come later. A mistaken upload is recoverable
// from the dataset's version history.
//
// R690: a file can go into a new LAKEHOUSE table instead, up to
// LAKEHOUSE_UPLOAD_MAX_MB (1 GB) with no row limit, queried on the server
// and added to the data catalog. A dataset lives in Postgres and is read
// into the browser to be queried, which is why it stops at 500,000 rows.
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LakeUploadProgressBar } from "@/components/lakehouse/LakeUploadFields";
import { useLakeUploadFile } from "@/components/lakehouse/useLakeUploadFile";
import { useAuth } from "@/hooks/use-auth";
import { LAKEHOUSE_TABLE_NAME, LAKEHOUSE_TABLE_RULE } from "@/lib/lakehousePolicyInput";
import {
  fileSizeText,
  LAKE_UPLOAD_ACCEPT,
  lakeTableName,
  lakeUploadFormat,
  uploadToLakehouse,
  type LakeUploadDone,
} from "@/lib/lakehouseUpload";
import { cn } from "@/lib/utils";
import { sheetsRegisterTable } from "@/utils/sheetsPublish.functions";
import { catalogChanged } from "@/lib/catalogChanged";
import { clickable } from "@/lib/clickable";
import {
  detectFormat,
  formatLabel,
  isStreamingFormat,
  safeTableName,
  UPLOAD_ACCEPT,
  type ColumnDef,
  type DatasetFormat,
} from "@/lib/datasetParse";

type UploadResult = {
  tableName: string;
  rowCount: number;
  columns: ColumnDef[];
  format: DatasetFormat;
  skipped: number;
  nulCellsCleaned: number;
};

export function CsvUploadDialog({
  open,
  onOpenChange,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Kept for call-site compatibility; the server derives the owner from the token. */
  userId?: string;
  onUploaded: () => void;
}) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const lake = useLakeUploadFile(token, open);
  const registerFn = useServerFn(sheetsRegisterTable);
  // Where the rows go: a dataset (Postgres, read into the browser to query)
  // or a new lakehouse table (Parquet, queried on the server).
  const [dest, setDest] = useState<"dataset" | "lakehouse">("dataset");
  const [schema, setSchema] = useState("");
  const [lakeTable, setLakeTable] = useState("");
  const [lakeResult, setLakeResult] = useState<LakeUploadDone | null>(null);
  const [catalogNote, setCatalogNote] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<DatasetFormat | null>(null);
  const [tableName, setTableName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentPct, setSentPct] = useState(0);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFile(null);
    lake.setFile(null);
    setLakeResult(null);
    setCatalogNote(null);
    setDest("dataset");
    setFormat(null);
    setTableName("");
    setBusy(false);
    setSentPct(0);
    setResult(null);
  }

  function handleFile(f: File) {
    const fmt = detectFormat(f.name, f.type);
    if (!fmt && !lakeUploadFormat(f.name)) {
      toast.error(
        f.name.toLowerCase().endsWith(".xls")
          ? "Legacy .xls isn't supported — re-save it as .xlsx."
          : "Unsupported file type. Use CSV, TSV, JSON, NDJSON, Excel (.xlsx) or Parquet.",
      );
      return;
    }
    setFile(f);
    lake.setFile(f);
    setLakeTable(lakeTableName(f.name));
    setFormat(fmt);
    setTableName(safeTableName(f.name.replace(/\.[^.]+$/, "")));
    setResult(null);
  }

  /**
   * XMLHttpRequest rather than fetch: it reports upload progress, and for a
   * large file "it's working" is the difference between waiting and reloading
   * the page. (fetch's request streaming has no progress events.)
   */
  function upload() {
    if (!file || !format || !session?.access_token) return;
    setBusy(true);
    setSentPct(0);

    const url =
      `/api/data/upload?filename=${encodeURIComponent(file.name)}` +
      `&name=${encodeURIComponent(tableName)}`;
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${session.access_token}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setSentPct(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      setBusy(false);
      let body: { error?: string } & Partial<UploadResult>;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        toast.error("The server returned an unreadable response.");
        return;
      }
      if (xhr.status !== 200) {
        toast.error(body.error ?? `Upload failed (${xhr.status})`);
        return;
      }
      setResult({
        tableName: body.tableName ?? tableName,
        rowCount: body.rowCount ?? 0,
        columns: body.columns ?? [],
        format: body.format ?? format,
        skipped: body.skipped ?? 0,
        nulCellsCleaned: body.nulCellsCleaned ?? 0,
      });
      onUploaded();
    };
    xhr.onerror = () => {
      setBusy(false);
      toast.error("The upload could not reach the server.");
    };
    xhr.send(file);
  }

  // Why a dataset can't take this file, when it can't: then the lakehouse
  // is the only way in, and the choice says so.
  const datasetUnavailable = !file
    ? null
    : !format
      ? `A ${lakeUploadFormat(file.name) === "parquet" ? "Parquet" : "file of this kind"} goes into the lakehouse only.`
      : lake.info && file.size > lake.info.datasetMaxMb * 1024 * 1024
        ? `${fileSizeText(file.size)} is over the ${fileSizeText(lake.info.datasetMaxMb * 1024 * 1024)} a dataset takes (UPLOAD_MAX_BYTES).`
        : null;
  const lakeUnavailable = !lake.info
    ? null
    : !lake.info.enabled
      ? "The lakehouse is not set up on this server."
      : !lake.info.schemas.length
        ? "You own no lakehouse schema to put a table in; create one on the Lakehouse page."
        : null;
  const target = datasetUnavailable ? "lakehouse" : dest;
  const pickedSchema = schema || lake.info?.schemas[0] || "";
  const lakeProblem =
    lakeUnavailable ??
    lake.problem ??
    (!pickedSchema
      ? "Pick the schema the table lands in"
      : !LAKEHOUSE_TABLE_NAME.test(lakeTable)
        ? `The lakehouse table's name is ${LAKEHOUSE_TABLE_RULE}`
        : null);

  async function uploadToLake() {
    if (!file || lakeProblem) return;
    setBusy(true);
    setCatalogNote(null);
    const abort = new AbortController();
    lake.abortRef.current = abort;
    lake.setProgress({ stage: "sending", sent: 0, total: file.size });
    try {
      const done = await uploadToLakehouse({
        file,
        token,
        schema: pickedSchema,
        table: lakeTable,
        sheet: lake.sheets ? lake.sheet : undefined,
        via: "catalog",
        onProgress: lake.setProgress,
        signal: abort.signal,
      });
      // Into the catalog now, not at the next crawl: this is the Data
      // Catalog's own upload, so the table should be in it when it is done.
      const reg = await registerFn({
        data: { access_token: token, schema: done.schema, table: done.table, via: "upload" },
      }).catch((e: Error) => ({ ok: false as const, error: e.message }));
      if (!reg.ok) {
        setCatalogNote(
          `The table is made, but it is not in the catalog yet (${reg.error}). The next crawl of the Lakehouse source adds it.`,
        );
      } else {
        catalogChanged();
      }
      setLakeResult(done);
      onUploaded();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      lake.abortRef.current = null;
      lake.setProgress(null);
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy && !o) return;
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {result ? "Dataset created" : lakeResult ? "Lakehouse table created" : "Upload data"}
          </DialogTitle>
        </DialogHeader>

        {lakeResult ? (
          <div className="space-y-4" data-testid="lake-upload-result">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3">
              <Check className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs">
                <p className="font-mono font-medium">
                  {lakeResult.schema}.{lakeResult.table}
                </p>
                <p className="text-muted-foreground">
                  {lakeResult.rows.toLocaleString()} rows · {lakeResult.columns.length} columns ·{" "}
                  {fileSizeText(lakeResult.bytes)}
                  {lakeResult.sheet && ` · sheet ${lakeResult.sheet}`}
                  {lakeResult.encoding && ` · read as ${lakeResult.encoding}`}
                </p>
              </div>
            </div>
            <div>
              <Label className="mb-1 block text-xs">Columns</Label>
              <div className="max-h-48 overflow-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <tbody>
                    {lakeResult.columns.map((c) => (
                      <tr key={c.name} className="border-b border-border/50 last:border-0">
                        <td className="px-2 py-1 font-mono">{c.name}</td>
                        <td className="px-2 py-1 text-right text-muted-foreground">{c.type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {catalogNote ??
                  "In the data catalog under the Lakehouse source, tagged upload. Query it in the Lakehouse, or open it in Sheets as a table sheet."}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={reset}>
                Upload another
              </Button>
              <Button size="sm" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : result ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3">
              <Check className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs">
                <p className="font-mono font-medium">{result.tableName}</p>
                <p className="text-muted-foreground">
                  {result.rowCount.toLocaleString()} rows · {result.columns.length} columns ·{" "}
                  {formatLabel(result.format)}
                  {result.skipped > 0 && ` · ${result.skipped.toLocaleString()} empty rows skipped`}
                  {result.nulCellsCleaned > 0 &&
                    ` · NUL characters removed from ${result.nulCellsCleaned.toLocaleString()} ` +
                      `${result.nulCellsCleaned === 1 ? "cell" : "cells"} (they cannot be stored)`}
                </p>
              </div>
            </div>

            <div>
              <Label className="mb-1 block text-xs">Detected schema</Label>
              <div className="max-h-48 overflow-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <tbody>
                    {result.columns.map((c) => (
                      <tr key={c.name} className="border-b border-border/50 last:border-0">
                        <td className="px-2 py-1 font-mono">{c.name}</td>
                        <td className="px-2 py-1 text-right text-muted-foreground">{c.type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                Wrong type on a column? Fix it in a data-prep flow — and if the whole file was
                wrong, the previous contents are in this dataset&rsquo;s version history.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={reset}>
                Upload another
              </Button>
              <Button size="sm" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : !file ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            // The file input behind this zone is display:none, so it cannot be
            // focused either — without this, uploading a CSV was mouse-only
            // end to end, not merely awkward.
            {...clickable(() => inputRef.current?.click(), "Choose a file to upload")}
            className={`cursor-pointer rounded-lg border-2 border-dashed p-10 text-center transition-colors ${
              dragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept={`${UPLOAD_ACCEPT},${LAKE_UPLOAD_ACCEPT}`}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
            <Upload className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium">Drop a file here, or click to browse</p>
            <p className="mt-1 text-xs text-muted-foreground">
              CSV, TSV, JSON, NDJSON, Excel (.xlsx) or Parquet. Up to{" "}
              {lake.info ? fileSizeText(lake.info.maxMb * 1024 * 1024) : "1 GB"} into a lakehouse
              table, which holds as many rows as the lakehouse does.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3">
              <FileText className="mt-0.5 h-4 w-4 text-primary" />
              <div className="min-w-0 text-xs">
                <p className="truncate font-medium">{file.name}</p>
                <p className="text-muted-foreground">
                  {fileSizeText(file.size)}
                  {format && ` · ${formatLabel(format)}`}
                  {target === "dataset" &&
                    format &&
                    !isStreamingFormat(format) &&
                    " · read whole-file"}
                </p>
              </div>
            </div>

            <div className="space-y-1.5" role="group" aria-label="Store as">
              <Label className="text-xs">Store as</Label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      id: "dataset",
                      title: "Dataset",
                      body: lake.info
                        ? `Up to ${fileSizeText(lake.info.datasetMaxMb * 1024 * 1024)} and ${lake.info.datasetMaxRows.toLocaleString()} rows, queried in your browser.`
                        : "Queried in your browser.",
                      off: datasetUnavailable,
                    },
                    {
                      id: "lakehouse",
                      title: "Lakehouse table",
                      body: lake.info
                        ? `Up to ${fileSizeText(lake.info.maxMb * 1024 * 1024)}, any number of rows, queried on the server.`
                        : "Any number of rows, queried on the server.",
                      off: lakeUnavailable,
                    },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={target === o.id}
                    disabled={busy || Boolean(o.off)}
                    onClick={() => setDest(o.id)}
                    className={cn(
                      "rounded-md border p-2.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      target === o.id
                        ? "border-primary bg-primary/5"
                        : "border-border hover:border-primary/40",
                    )}
                  >
                    <span className="block font-medium">{o.title}</span>
                    <span className="mt-0.5 block text-muted-foreground">{o.off ?? o.body}</span>
                  </button>
                ))}
              </div>
            </div>

            {target === "lakehouse" ? (
              <div className="space-y-3">
                <div>
                  <Label className="text-xs">Lakehouse table</Label>
                  <div className="mt-1 flex gap-1">
                    <Select value={pickedSchema} onValueChange={setSchema} disabled={busy}>
                      <SelectTrigger className="h-8 w-40" aria-label="Lakehouse schema">
                        <SelectValue placeholder="schema" />
                      </SelectTrigger>
                      <SelectContent>
                        {(lake.info?.schemas ?? []).map((sc) => (
                          <SelectItem key={sc} value={sc}>
                            {sc}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      aria-label="Lakehouse table name"
                      value={lakeTable}
                      maxLength={63}
                      onChange={(e) => setLakeTable(e.target.value.toLowerCase())}
                      disabled={busy}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    A new table; an upload never replaces one. It is added to the data catalog.
                  </p>
                </div>
                {lake.sheets && lake.sheets.length > 1 && (
                  <div>
                    <Label className="text-xs">Excel sheet</Label>
                    <Select value={lake.sheet} onValueChange={lake.setSheet} disabled={busy}>
                      <SelectTrigger className="mt-1 h-8" aria-label="Excel sheet">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {lake.sheets.map((sh) => (
                          <SelectItem key={sh.name} value={sh.name}>
                            {sh.name}
                            {sh.hidden ? " (hidden)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {lakeProblem && (
                  <p
                    className={cn(
                      "text-xs",
                      lakeProblem.startsWith("Reading")
                        ? "text-muted-foreground"
                        : "text-destructive",
                    )}
                  >
                    {lakeProblem}
                  </p>
                )}
                <LakeUploadProgressBar progress={lake.progress} />
              </div>
            ) : (
              <div>
                <Label className="text-xs">Table name</Label>
                <Input
                  aria-label="Table name"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  disabled={busy}
                  className="mt-1 font-mono text-xs"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Saved as <code>{safeTableName(tableName || "dataset")}</code>. An existing dataset
                  with this name is replaced — its current contents are kept as a restorable
                  version.
                </p>
              </div>
            )}

            {busy && target === "dataset" && (
              <div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-[width] duration-200"
                    style={{ width: `${sentPct}%` }}
                  />
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {sentPct < 100
                    ? `Uploading — ${sentPct}%`
                    : "Uploaded. Parsing and writing rows on the server…"}
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2">
              {busy && target === "lakehouse" && lake.progress?.stage === "sending" ? (
                <Button variant="ghost" size="sm" onClick={() => lake.abortRef.current?.abort()}>
                  Stop upload
                </Button>
              ) : (
                <Button variant="ghost" size="sm" onClick={reset} disabled={busy}>
                  Choose another
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => (target === "lakehouse" ? void uploadToLake() : upload())}
                disabled={
                  busy ||
                  (target === "lakehouse" ? Boolean(lakeProblem) : !tableName.trim() || !format)
                }
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                )}
                {target === "lakehouse" ? "Create table" : "Create dataset"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
