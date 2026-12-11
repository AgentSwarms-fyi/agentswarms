// A file uploaded into a new lakehouse table (R690).
//
// The request body goes to this server's disk as it arrives, never into
// memory, then the engine reads the file into a new DuckLake table: Parquet in
// object storage, which holds as many rows as the store does. MEASURED on the
// engine this app ships (DuckDB 1.5.5, 4 threads): a 747 MB CSV of 10,000,000
// rows read in 32 s with every row sampled for its types; a full Excel sheet
// of 1,048,575 rows in 12 s.
//
// Two things the engine does not do on its own, and this file does:
//   • TEXT ENCODINGS. read_csv takes UTF-8; a Windows-1252 CSV (what Excel on
//     Windows saves as "CSV") failed on its first "é" or "£". The bytes are
//     checked as they arrive, and a file that is not UTF-8 is rewritten as
//     UTF-8 before the engine reads it.
//   • EXCEL TYPES. read_xlsx types a column from its FIRST data row: a column
//     of numbers that turns to text further down failed the whole read
//     ("Could not convert string 'A2500' to DOUBLE"), and its ignore_errors
//     option blanked those cells instead. Every cell is read as text, and a
//     column keeps the first row's type only when every value fits it.

import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { finished, pipeline } from "node:stream/promises";

import type { DuckDBConnection } from "@duckdb/node-api";

import { qid } from "@/lib/sheets/sql/compile";
import { bomEncoding, Utf8Check, type TextEncodingName } from "@/lib/textEncoding";
import { fileSizeText, isTextUpload, type LakeUploadFormat } from "@/lib/lakehouseUpload";

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A path inside a SQL string literal. */
const sqlPath = (p: string) => `'${p.replace(/\\/g, "/").replace(/'/g, "''")}'`;

export type StagedUpload = {
  dir: string;
  /** The file the engine reads: UTF-8 when the upload was text. */
  path: string;
  bytes: number;
  /** The upload's encoding when it was text and not UTF-8. */
  convertedFrom?: TextEncodingName;
};

/**
 * Write the request body to a new temporary directory, refusing it past
 * `maxBytes` or when nothing arrives for `idleMs`. Text is checked for UTF-8
 * on the way and rewritten as UTF-8 when it is not. The caller removes `dir`.
 */
export async function stageUpload(
  body: ReadableStream<Uint8Array>,
  opts: { format: LakeUploadFormat; maxBytes: number; idleMs?: number },
): Promise<StagedUpload> {
  const dir = await mkdtemp(join(tmpdir(), "lake-upload-"));
  const raw = join(dir, "upload.bin");
  const text = isTextUpload(opts.format);
  const check = text ? new Utf8Check() : null;
  const head: number[] = [];
  let bytes = 0;
  const idleMs = opts.idleMs ?? 120_000;
  let idle: ReturnType<typeof setTimeout> | null = null;

  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > opts.maxBytes) {
        cb(
          new UploadError(
            `The file is larger than the ${fileSizeText(opts.maxBytes)} upload limit (LAKEHOUSE_UPLOAD_MAX_MB).`,
            413,
          ),
        );
        return;
      }
      for (let i = 0; head.length < 4 && i < chunk.length; i++) head.push(chunk[i]);
      check?.feed(chunk);
      armIdle();
      cb(null, chunk);
    },
  });
  const armIdle = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      counter.destroy(
        new UploadError(
          `The upload stopped: nothing arrived for ${Math.round(idleMs / 1000)} seconds. Nothing was saved; try again.`,
          408,
        ),
      );
    }, idleMs);
  };
  armIdle();
  try {
    await pipeline(
      Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]),
      counter,
      createWriteStream(raw),
    );
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    if (e instanceof UploadError) throw e;
    throw new UploadError(
      `The upload did not finish (${(e as Error).message}). Nothing was saved; try again.`,
    );
  } finally {
    if (idle) clearTimeout(idle);
  }
  if (bytes === 0) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw new UploadError("The file is empty.");
  }
  if (!text) return { dir, path: raw, bytes };

  // A byte-order mark decides; otherwise UTF-8 if every byte was, else
  // Windows-1252 (see lib/textEncoding).
  const bom = bomEncoding(Uint8Array.from(head));
  const encoding: TextEncodingName = bom ? bom.encoding : check!.end() ? "utf-8" : "windows-1252";
  if (encoding === "utf-8") return { dir, path: raw, bytes };
  const utf8 = join(dir, "upload-utf8.bin");
  await transcode(raw, utf8, encoding, bom?.length ?? 0);
  await rm(raw, { force: true }).catch(() => {});
  return { dir, path: utf8, bytes, convertedFrom: encoding };
}

/** Rewrite `src` (in `encoding`, after `skip` bytes of BOM) as UTF-8 at `dst`. */
export async function transcode(
  src: string,
  dst: string,
  encoding: TextEncodingName,
  skip: number,
): Promise<void> {
  const decoder = new TextDecoder(encoding);
  const out = createWriteStream(dst);
  for await (const chunk of createReadStream(src, { start: skip, highWaterMark: 1 << 20 })) {
    const s = decoder.decode(chunk as Buffer, { stream: true });
    if (s && !out.write(s, "utf8")) await once(out, "drain");
  }
  const tail = decoder.decode();
  if (tail) out.write(tail, "utf8");
  out.end();
  await finished(out);
}

// ── Reading the staged file ─────────────────────────────────────────────────

/**
 * The engine's reader for a staged text or Parquet file. Every row is
 * sampled for the column types (sample_size = -1, as Sheets imports always
 * did), so a value far down a column cannot break the load; a short row is
 * padded with empty cells rather than refused. A CSV is read on one thread
 * (parallel = false) so its rows reach the table in the file's order: see
 * uploadSelect.
 */
export function readerFor(format: Exclude<LakeUploadFormat, "excel">, path: string): string {
  const p = sqlPath(path);
  switch (format) {
    case "csv":
      return `read_csv(${p}, header = true, sample_size = -1, null_padding = true, parallel = false)`;
    case "tsv":
      return `read_csv(${p}, header = true, sample_size = -1, null_padding = true, parallel = false, delim = '\t')`;
    case "parquet":
      return `read_parquet(${p})`;
    case "json":
      return `read_json_auto(${p}, sample_size = -1)`;
  }
}

/** Larger than any file's rows: a LIMIT that keeps every one. */
const EVERY_ROW = "9223372036854775807";

/**
 * The SELECT a new table is made from, its rows in the file's own order.
 * FOUND IN THE UI TEST: a 10-million-row CSV opened in Sheets at order
 * 332,298. DuckLake's writer stores rows as each reading thread hands them
 * over, so a parallel read lands a file in blocks of about 122,880 rows out
 * of order, and an ORDER BY does not help. What keeps the order is a read
 * on one thread: a CSV with parallel = false, which is also faster here
 * (10 million rows in 43 s against 93 s: the writer is the bottleneck, not
 * the parsing), and a LIMIT in front of Parquet and JSON lines, whose rows
 * leave it in order (it holds them, spilling to disk past the memory
 * limit). Excel and a JSON array are read on one thread already.
 */
export function uploadSelect(format: Exclude<LakeUploadFormat, "excel">, path: string): string {
  const reader = readerFor(format, path);
  return format === "parquet" || format === "json"
    ? `SELECT * FROM ${reader} LIMIT ${EVERY_ROW}`
    : `SELECT * FROM ${reader}`;
}

/** What read_xlsx makes of a column from its first data row. */
export type ExcelHint = string;

/** A column's type once every value has been looked at. */
export type ExcelColumn = {
  name: string;
  hint: ExcelHint;
  type: "BIGINT" | "DOUBLE" | "DATE" | "TIMESTAMP" | "BOOLEAN" | "VARCHAR";
};

const DAY_ZERO = "DATE '1899-12-30'";

/** The cell's text, empty read as missing. */
const cell = (name: string) => `NULLIF(${qid(name)}, '')`;
const num = (name: string) => `TRY_CAST(${cell(name)} AS DOUBLE)`;

/**
 * One row of flags: for each column, whether every value fits each type its
 * hint allows. Read over the all-text read of the sheet.
 */
export function excelChecksSql(source: string, cols: { name: string; hint: ExcelHint }[]): string {
  const parts: string[] = [];
  cols.forEach((c, i) => {
    const v = cell(c.name);
    const n = num(c.name);
    parts.push(`coalesce(bool_and(${v} IS NULL OR ${n} IS NOT NULL), true) AS n${i}`);
    parts.push(
      `coalesce(bool_and(${v} IS NULL OR (${n} = floor(${n}) AND abs(${n}) < 9007199254740992)), true) AS i${i}`,
    );
    parts.push(`coalesce(bool_and(${v} IS NULL OR ${v} IN ('0', '1')), true) AS b${i}`);
  });
  return `SELECT ${parts.join(", ")} FROM ${source}`;
}

/**
 * Each column's type: the first row's, when every value fits it (a whole
 * number column becomes BIGINT), and text otherwise. A column read as text
 * from its first row stays text, so "00123" keeps its zeros.
 */
export function decideExcelTypes(
  cols: { name: string; hint: ExcelHint }[],
  flags: boolean[],
): ExcelColumn[] {
  return cols.map((c, i) => {
    const allNum = flags[i * 3] !== false;
    const allInt = flags[i * 3 + 1] !== false;
    const allBool = flags[i * 3 + 2] !== false;
    const hint = c.hint.toUpperCase();
    let type: ExcelColumn["type"] = "VARCHAR";
    if (hint === "DOUBLE" || /INT|DECIMAL|FLOAT|REAL/.test(hint)) {
      type = allNum ? (allInt ? "BIGINT" : "DOUBLE") : "VARCHAR";
    } else if (hint === "DATE") {
      type = allNum ? "DATE" : "VARCHAR";
    } else if (hint.startsWith("TIMESTAMP")) {
      type = allNum ? "TIMESTAMP" : "VARCHAR";
    } else if (hint === "BOOLEAN") {
      type = allBool ? "BOOLEAN" : "VARCHAR";
    }
    return { name: c.name, hint: c.hint, type };
  });
}

/** The column's value in its decided type, from the all-text read. */
export function excelValueSql(c: ExcelColumn): string {
  const v = cell(c.name);
  const n = num(c.name);
  const hint = c.hint.toUpperCase();
  switch (c.type) {
    case "BIGINT":
      return `CAST(${n} AS BIGINT)`;
    case "DOUBLE":
      return n;
    case "DATE":
      return `CAST(${DAY_ZERO} + CAST(floor(${n}) AS INTEGER) AS DATE)`;
    case "TIMESTAMP":
      return `CAST(${DAY_ZERO} AS TIMESTAMP) + to_microseconds(CAST(round(${n} * 86400000000) AS BIGINT))`;
    case "BOOLEAN":
      return `${v} = '1'`;
    case "VARCHAR":
      // A date column that also holds text: its dates as dates, not as the
      // day numbers Excel stores them as.
      if (hint === "DATE") {
        return `CASE WHEN ${n} IS NOT NULL THEN strftime(CAST(${DAY_ZERO} + CAST(floor(${n}) AS INTEGER) AS DATE), '%Y-%m-%d') ELSE ${v} END`;
      }
      if (hint.startsWith("TIMESTAMP")) {
        return `CASE WHEN ${n} IS NOT NULL THEN strftime(CAST(${DAY_ZERO} AS TIMESTAMP) + to_microseconds(CAST(round(${n} * 86400000000) AS BIGINT)), '%Y-%m-%d %H:%M:%S') ELSE ${v} END`;
      }
      return v;
  }
}

/** SELECT of the sheet with each column in its type, empty rows left out. */
export function excelSelectSql(source: string, cols: ExcelColumn[]): string {
  const values = cols.map((c) => `${excelValueSql(c)} AS ${qid(c.name)}`).join(", ");
  const any = cols.map((c) => cell(c.name)).join(", ");
  return `SELECT ${values} FROM ${source} WHERE coalesce(${any}) IS NOT NULL`;
}

/** read_xlsx over the whole sheet: a blank row does not end it. */
export function excelReader(path: string, sheet: string | undefined, allText: boolean): string {
  const args = [
    sqlPath(path),
    "header = true",
    "stop_at_empty = false",
    ...(allText ? ["all_varchar = true"] : []),
    ...(sheet ? [`sheet = '${sheet.replace(/'/g, "''")}'`] : []),
  ];
  return `read_xlsx(${args.join(", ")})`;
}

/** The SELECT that reads a staged Excel file with every value typed right. */
export async function excelSelect(
  c: DuckDBConnection,
  path: string,
  sheet: string | undefined,
): Promise<string> {
  const described = await (
    await c.run(`DESCRIBE SELECT * FROM ${excelReader(path, sheet, false)}`)
  ).getRows();
  const cols = described.map((r) => ({ name: String(r[0]), hint: String(r[1]) }));
  if (!cols.length) throw new UploadError("The sheet has no columns: its first row names them.");
  const source = excelReader(path, sheet, true);
  const flags = (await (await c.run(excelChecksSql(source, cols))).getRows())[0] ?? [];
  const decided = decideExcelTypes(
    cols,
    flags.map((f) => f !== false),
  );
  return excelSelectSql(source, decided);
}

/**
 * Create schema.table from the staged file and say what it holds. The
 * caller has checked that the table is new and the schema the caller's.
 */
export async function loadStaged(args: {
  schema: string;
  table: string;
  staged: StagedUpload;
  format: LakeUploadFormat;
  sheet?: string;
}): Promise<{ rows: number; columns: { name: string; type: string }[] }> {
  const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
  const c = await lakehouseConnection();
  try {
    const select =
      args.format === "excel"
        ? await excelSelect(c, args.staged.path, args.sheet)
        : uploadSelect(args.format, args.staged.path);
    const target = `${qid(args.schema)}.${qid(args.table)}`;
    await c.run(`CREATE TABLE ${target} AS ${select}`);
    const count = await (await c.run(`SELECT count(*) FROM ${target}`)).getRows();
    const described = await (await c.run(`DESCRIBE ${target}`)).getRows();
    return {
      rows: Number(count[0]?.[0] ?? 0),
      columns: described.map((r) => ({ name: String(r[0]), type: String(r[1]) })),
    };
  } finally {
    c.closeSync();
  }
}

/** Remove a staged upload's directory; never throws. */
export async function dropStaged(staged: Pick<StagedUpload, "dir"> | null): Promise<void> {
  if (staged) await rm(staged.dir, { recursive: true, force: true }).catch(() => {});
}
