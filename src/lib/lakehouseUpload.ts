// Files a person can upload into a new lakehouse table, and the browser side
// of the upload (POST /api/lakehouse/upload).
//
// The file is sent as the request body, as it is on disk: nothing is read
// into the page first, so a 1 GB file costs the tab no memory, and the
// server writes it to its own disk before the engine reads it (R690). The
// old Sheets upload read the whole file into a string and posted it inside a
// server-function call, which capped it at 50 MB and replaced every byte the
// browser could not read as UTF-8 with U+FFFD.

export type LakeUploadFormat = "csv" | "tsv" | "excel" | "parquet" | "json";

const BY_EXTENSION: Record<string, LakeUploadFormat> = {
  csv: "csv",
  txt: "csv",
  tsv: "tsv",
  tab: "tsv",
  xlsx: "excel",
  xlsm: "excel",
  parquet: "parquet",
  pq: "parquet",
  json: "json",
  ndjson: "json",
  jsonl: "json",
};

/** What a file name says the file is, or null for a file this cannot read. */
export function lakeUploadFormat(filename: string): LakeUploadFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase() ?? "";
  return BY_EXTENSION[ext] ?? null;
}

/** For an <input type="file" accept>. */
export const LAKE_UPLOAD_ACCEPT = Object.keys(BY_EXTENSION)
  .map((e) => `.${e}`)
  .join(",");

/** The formats in words, for a hint under a file picker. */
export const LAKE_UPLOAD_FORMATS_TEXT = "CSV, TSV, Excel (.xlsx), Parquet or JSON";

/** Formats whose bytes are text, and so have an encoding. */
export function isTextUpload(f: LakeUploadFormat): boolean {
  return f === "csv" || f === "tsv" || f === "json";
}

/** "1.2 GB", "340 MB", "12 KB": a file size the way people say it. */
export function fileSizeText(bytes: number): string {
  if (bytes >= 1024 ** 3)
    return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2)
    return `${(bytes / 1024 ** 2).toFixed(bytes >= 10 * 1024 ** 2 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

/** "Orders 2024.csv" → "orders_2024": a lakehouse table name for a file. */
export function lakeTableName(text: string): string {
  const n = text
    .replace(/\.[a-z0-9]+$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "");
  return (n || "sheet_import").slice(0, 63);
}

/** A refusal for a file over the limit, before a byte is sent. */
export function tooLargeText(name: string, bytes: number, maxMb: number): string {
  return `${name} is ${fileSizeText(bytes)}; an upload can be at most ${fileSizeText(maxMb * 1024 * 1024)} here. An administrator can raise the limit under Admin → Developer runtime (LAKEHOUSE_UPLOAD_MAX_MB).`;
}

export type LakeUploadDone = {
  ok: true;
  schema: string;
  table: string;
  rows: number;
  columns: { name: string; type: string }[];
  bytes: number;
  format: LakeUploadFormat;
  /** Set when the file was text in an encoding other than UTF-8. */
  encoding?: string;
  /** The Excel sheet read. */
  sheet?: string;
  /** The table sheet added, when the upload was for a workbook. */
  tab?: unknown;
  /** The workbook the sheet is in (a new one when newWorkbook was asked). */
  workbookId?: string;
};

export type LakeUploadProgress =
  { stage: "sending"; sent: number; total: number } | { stage: "loading"; seconds: number };

/**
 * Upload `file` into a new table `schema.table`. Resolves with what the
 * server made, or rejects with the server's own sentence.
 */
export async function uploadToLakehouse(args: {
  file: File;
  token: string;
  schema: string;
  table: string;
  /** The Excel sheet to read; the first one when not given. */
  sheet?: string;
  /** Add the table as a sheet of this workbook, named `sheetName`. */
  workbookId?: string;
  sheetName?: string;
  /** Or make a new workbook of this name, holding the table as its sheet. */
  newWorkbook?: string;
  /** Who asked, for the audit log: sheets, lakehouse or catalog. */
  via: "sheets" | "lakehouse" | "catalog";
  onProgress?: (p: LakeUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<LakeUploadDone> {
  const q = new URLSearchParams({
    filename: args.file.name,
    schema: args.schema,
    table: args.table,
    via: args.via,
  });
  if (args.sheet) q.set("sheet", args.sheet);
  if (args.workbookId) q.set("workbook_id", args.workbookId);
  if (args.sheetName) q.set("sheet_name", args.sheetName);
  if (args.newWorkbook) q.set("new_workbook", args.newWorkbook);
  // Every check first, with no file: a name already taken, a schema that is
  // not yours or a file over the limit is said before a byte is sent.
  const check = await fetch(
    `/api/lakehouse/upload?${q.toString()}&check=1&size=${args.file.size}`,
    { method: "POST", headers: { Authorization: `Bearer ${args.token}` }, signal: args.signal },
  );
  if (!check.ok) {
    const body = (await check.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The upload was refused (HTTP ${check.status})`);
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/lakehouse/upload?${q.toString()}`);
    xhr.setRequestHeader("Authorization", `Bearer ${args.token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    let seen = 0;
    let last: unknown = null;
    // The answer is one JSON object per line: "loading" while the engine
    // works (so no proxy between here and the server sees a silent socket),
    // then the result.
    const readLines = () => {
      const text = xhr.responseText;
      let nl = text.indexOf("\n", seen);
      while (nl !== -1) {
        const line = text.slice(seen, nl).trim();
        seen = nl + 1;
        if (line) {
          try {
            const msg = JSON.parse(line) as { stage?: string; seconds?: number };
            last = msg;
            if (msg.stage === "loading") {
              args.onProgress?.({ stage: "loading", seconds: msg.seconds ?? 0 });
            }
          } catch {
            /* a partial line; the next event completes it */
          }
        }
        nl = text.indexOf("\n", seen);
      }
    };
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        args.onProgress?.({ stage: "sending", sent: e.loaded, total: e.total });
      }
    };
    // Once every byte is sent the server goes on without this page: a drop
    // after that may still leave the table made.
    let sent = false;
    xhr.upload.onload = () => {
      sent = true;
      args.onProgress?.({ stage: "loading", seconds: 0 });
    };
    xhr.onprogress = readLines;
    xhr.onload = () => {
      readLines();
      const rest = xhr.responseText.slice(seen).trim();
      if (rest) {
        try {
          last = JSON.parse(rest);
        } catch {
          /* not JSON: said below */
        }
      }
      const body = last as { ok?: boolean; error?: string } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok) {
        resolve(body as LakeUploadDone);
        return;
      }
      reject(
        new Error(
          body?.error ??
            (xhr.status === 413
              ? "The file is larger than the upload limit"
              : `The upload failed (HTTP ${xhr.status})`),
        ),
      );
    };
    const afterSend = `The server had the whole file, so ${args.schema}.${args.table} may still have been made; look for it in the Lakehouse before you upload again.`;
    xhr.onerror = () =>
      reject(
        new Error(
          sent
            ? `The connection dropped while the file was loading. ${afterSend}`
            : "The connection dropped during the upload. Nothing was saved; try again.",
        ),
      );
    xhr.onabort = () =>
      reject(
        new Error(
          sent
            ? `Stopped waiting for the load. ${afterSend}`
            : "The upload was cancelled. Nothing was saved.",
        ),
      );
    args.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(args.file);
  });
}
