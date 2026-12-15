// R690: files of up to 1 GB, in any common encoding, into a new lakehouse
// table, from Sheets, the Lakehouse page and the Data Catalog.
//
// Found on the way, each pinned here:
//   • every CSV path read UTF-8 only: Excel's Windows "CSV" is Windows-1252,
//     and "Café,£12.50" arrived as "Caf�,�12.50";
//   • the dataset upload's parser turned each network chunk into text on its
//     own, so a character split across two chunks became two U+FFFD;
//   • read_xlsx types a column from its first row: numbers then text failed
//     the whole read, and ignore_errors blanked the text instead;
//   • DuckLake's writer stores rows as each reading thread hands them over,
//     so a 10-million-row CSV opened in Sheets at order 332,298.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { zipSync, strToU8 } from "fflate";
import type { DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  bomEncoding,
  decodeText,
  detectEncoding,
  incompleteTail,
  TextStreamDecoder,
  Utf8Check,
} from "@/lib/textEncoding";
import {
  fileSizeText,
  lakeTableName,
  lakeUploadFormat,
  LAKE_UPLOAD_ACCEPT,
} from "@/lib/lakehouseUpload";
import { sheetsFromWorkbookXml, xlsxSheetNames } from "@/lib/xlsxSheetNames";
import {
  decideExcelTypes,
  excelChecksSql,
  excelReader,
  excelSelectSql,
  readerFor,
  stageUpload,
  uploadSelect,
  UploadError,
} from "@/utils/lakehouse/upload.server";
import { streamDelimited } from "@/utils/data/ingest.server";
import { loadDuckDbClient } from "@/utils/data/duckdbClient.server";

/** "Café,£12.50,€5" as Excel on Windows saves it: one byte a character. */
const CP1252 = Uint8Array.from([
  ...new TextEncoder().encode("name,price\nCaf"),
  0xe9,
  ...new TextEncoder().encode(","),
  0xa3,
  ...new TextEncoder().encode("12.50\nEuro,"),
  0x80,
  ...new TextEncoder().encode("5\n"),
]);

const streamOfBytes = (chunks: Uint8Array[]): ReadableStream<Uint8Array> => {
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (i < chunks.length) c.enqueue(chunks[i++]);
      else c.close();
    },
  });
};

/** `bytes` cut into pieces of `size`. */
const pieces = (bytes: Uint8Array, size: number): Uint8Array[] => {
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) out.push(bytes.slice(at, at + size));
  return out;
};

describe("which encoding a file is in", () => {
  it("UTF-8 when every byte is, Windows-1252 when one is not, a BOM decides", () => {
    expect(detectEncoding(new TextEncoder().encode("plain ascii")).encoding).toBe("utf-8");
    expect(detectEncoding(new TextEncoder().encode("Café £ € 中文")).encoding).toBe("utf-8");
    expect(detectEncoding(CP1252).encoding).toBe("windows-1252");
    expect(bomEncoding(Uint8Array.from([0xff, 0xfe, 0x41, 0]))).toEqual({
      encoding: "utf-16le",
      length: 2,
    });
    expect(bomEncoding(Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]))?.encoding).toBe("utf-8");
  });

  it("reads a Windows-1252 CSV with its é, £ and €", () => {
    const { text, encoding } = decodeText(CP1252);
    expect(encoding).toBe("windows-1252");
    expect(text).toBe("name,price\nCafé,£12.50\nEuro,€5\n");
  });

  it("checks UTF-8 exactly as a fatal decoder does, across any split", () => {
    const fatal = new TextDecoder("utf-8", { fatal: true });
    // Every overlong, surrogate and out-of-range lead the standard names.
    const samples: number[][] = [
      [0xc0, 0x80],
      [0xc2, 0x80],
      [0xe0, 0x80, 0x80],
      [0xe0, 0xa0, 0x80],
      [0xed, 0xa0, 0x80],
      [0xed, 0x9f, 0xbf],
      [0xf0, 0x80, 0x80, 0x80],
      [0xf0, 0x90, 0x80, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf4, 0x8f, 0xbf, 0xbf],
      [0xf5, 0x80, 0x80, 0x80],
      [0x80],
      [0xe2, 0x82],
    ];
    for (const s of samples) {
      const bytes = Uint8Array.from([0x41, ...s, 0x42]);
      let expected = true;
      try {
        fatal.decode(bytes);
      } catch {
        expected = false;
      }
      for (let cut = 0; cut <= bytes.length; cut++) {
        const c = new Utf8Check();
        c.feed(bytes.subarray(0, cut));
        c.feed(bytes.subarray(cut));
        expect(c.end(), `${s.map((b) => b.toString(16)).join(" ")} cut at ${cut}`).toBe(expected);
      }
    }
  });

  it("knows how much of a chunk's end is a character still open", () => {
    const euro = new TextEncoder().encode("€"); // e2 82 ac
    expect(incompleteTail(Uint8Array.from([0x41, euro[0]]))).toBe(1);
    expect(incompleteTail(Uint8Array.from([0x41, euro[0], euro[1]]))).toBe(2);
    expect(incompleteTail(Uint8Array.from([0x41, ...euro]))).toBe(0);
    expect(incompleteTail(new TextEncoder().encode("abc"))).toBe(0);
  });
});

describe("text from bytes that arrive in chunks", () => {
  const decodeAll = (chunks: Uint8Array[]) => {
    const d = new TextStreamDecoder();
    return { text: chunks.map((c) => d.decode(c)).join("") + d.end(), encoding: d.encoding };
  };

  it("keeps a character split across two chunks whole, at every split", () => {
    const text = "région,montant\nÎle-de-France,€1 234\n北京,¥5\n😀,1\n";
    const bytes = new TextEncoder().encode(text);
    for (let size = 1; size <= 7; size++) {
      expect(decodeAll(pieces(bytes, size)), `chunks of ${size}`).toEqual({
        text,
        encoding: "utf-8",
      });
    }
  });

  it("goes over to Windows-1252 at the first byte that cannot be UTF-8", () => {
    for (let size = 1; size <= 5; size++) {
      expect(decodeAll(pieces(CP1252, size)).text, `chunks of ${size}`).toBe(
        "name,price\nCafé,£12.50\nEuro,€5\n",
      );
    }
  });

  it("reads UTF-16 with its byte-order mark, split at odd bytes", () => {
    const text = "a\tb\r\nCafé\t1\r\n";
    const le = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Buffer.from(text, "utf16le"))]);
    expect(decodeAll(pieces(le, 3))).toEqual({ text, encoding: "utf-16le" });
  });
});

describe("the dataset upload's CSV stream (ingest.server)", () => {
  const rowsOf = async (chunks: Uint8Array[]) => {
    const rows: Record<string, unknown>[] = [];
    await streamDelimited(
      streamOfBytes(chunks),
      "csv",
      { push: async (r) => void rows.push(r) },
      1 << 30,
    );
    return rows;
  };

  it("no longer turns a split character into U+FFFD", async () => {
    const bytes = new TextEncoder().encode("city,price\nZürich,€12\nKraków,€7\n");
    for (let size = 1; size <= 6; size++) {
      expect(await rowsOf(pieces(bytes, size)), `chunks of ${size}`).toEqual([
        { city: "Zürich", price: "€12" },
        { city: "Kraków", price: "€7" },
      ]);
    }
  });

  it("reads a Windows-1252 CSV", async () => {
    expect(await rowsOf(pieces(CP1252, 4))).toEqual([
      { name: "Café", price: "£12.50" },
      { name: "Euro", price: "€5" },
    ]);
  });
});

describe("what a lakehouse upload may be", () => {
  it("reads the format from the file's name", () => {
    expect(lakeUploadFormat("Orders 2024.CSV")).toBe("csv");
    expect(lakeUploadFormat("export.txt")).toBe("csv");
    expect(lakeUploadFormat("x.tsv")).toBe("tsv");
    expect(lakeUploadFormat("book.xlsx")).toBe("excel");
    expect(lakeUploadFormat("part-0.parquet")).toBe("parquet");
    expect(lakeUploadFormat("events.ndjson")).toBe("json");
    expect(lakeUploadFormat("old.xls")).toBeNull();
    expect(lakeUploadFormat("noext")).toBeNull();
    expect(LAKE_UPLOAD_ACCEPT).toContain(".parquet");
  });

  it("suggests a table name the lakehouse takes", () => {
    expect(lakeTableName("Orders 2024.csv")).toBe("orders_2024");
    expect(lakeTableName("2024 sales.xlsx")).toBe("sales");
    expect(lakeTableName("???.csv")).toBe("sheet_import");
    expect(lakeTableName(`${"a".repeat(80)}.csv`)).toHaveLength(63);
  });

  it("says sizes the way people do", () => {
    expect(fileSizeText(1024 * 1024 * 1024)).toBe("1.0 GB");
    expect(fileSizeText(747_027_647)).toBe("712 MB");
    expect(fileSizeText(36_139_690)).toBe("34 MB");
    expect(fileSizeText(2048)).toBe("2 KB");
  });
});

describe("an Excel file's sheets, from its index alone", () => {
  const workbookXml = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/><sheet name="Q&amp;A" sheetId="2" r:id="rId2"/><sheet name="Lookup" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>`;

  it("parses the names, entities and hidden state from workbook.xml", () => {
    expect(sheetsFromWorkbookXml(workbookXml)).toEqual([
      { name: "Orders", hidden: false },
      { name: "Q&A", hidden: false },
      { name: "Lookup", hidden: true },
    ]);
  });

  it("finds xl/workbook.xml in the zip, compressed or stored", async () => {
    for (const level of [0, 6] as const) {
      const zip = zipSync(
        {
          "[Content_Types].xml": strToU8("<Types/>"),
          "xl/worksheets/sheet1.xml": strToU8("<worksheet/>".repeat(5000)),
          "xl/workbook.xml": strToU8(workbookXml),
        },
        { level },
      );
      const sheets = await xlsxSheetNames(new Blob([zip as BlobPart]));
      expect(sheets.map((s) => s.name)).toEqual(["Orders", "Q&A", "Lookup"]);
    }
  });

  it("says so when the file is not a workbook", async () => {
    await expect(xlsxSheetNames(new Blob(["just,a,csv\n"]))).rejects.toThrow(/not an Excel/);
    const zip = zipSync({ "a.txt": strToU8("x") });
    await expect(xlsxSheetNames(new Blob([zip as BlobPart]))).rejects.toThrow(/no xl\/workbook/);
  });
});

describe("staging an upload on the server's disk", () => {
  it("writes a UTF-8 file as it came, and refuses past the limit", async () => {
    const bytes = new TextEncoder().encode("a,b\n1,2\n");
    const staged = await stageUpload(streamOfBytes(pieces(bytes, 3)), {
      format: "csv",
      maxBytes: 1024,
    });
    try {
      expect(staged.bytes).toBe(bytes.length);
      expect(staged.convertedFrom).toBeUndefined();
      expect(readFileSync(staged.path, "utf8")).toBe("a,b\n1,2\n");
    } finally {
      rmSync(staged.dir, { recursive: true, force: true });
    }
    await expect(
      stageUpload(streamOfBytes([new Uint8Array(2048)]), { format: "csv", maxBytes: 1024 }),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      stageUpload(streamOfBytes([]), { format: "csv", maxBytes: 1024 }),
    ).rejects.toBeInstanceOf(UploadError);
  });

  it("rewrites Windows-1252 and UTF-16 as UTF-8 before the engine reads them", async () => {
    const le = new Uint8Array([0xff, 0xfe, ...Buffer.from("a\tb\r\nCafé\t1\r\n", "utf16le")]);
    for (const [bytes, from, text] of [
      [CP1252, "windows-1252", "name,price\nCafé,£12.50\nEuro,€5\n"],
      [le, "utf-16le", "a\tb\r\nCafé\t1\r\n"],
    ] as const) {
      const staged = await stageUpload(streamOfBytes(pieces(bytes, 5)), {
        format: from === "utf-16le" ? "tsv" : "csv",
        maxBytes: 1 << 20,
      });
      try {
        expect(staged.convertedFrom).toBe(from);
        expect(readFileSync(staged.path, "utf8")).toBe(text);
      } finally {
        rmSync(staged.dir, { recursive: true, force: true });
      }
    }
  });

  it("checks no encoding on Parquet or Excel bytes", async () => {
    const staged = await stageUpload(streamOfBytes([Uint8Array.from([0x80, 0xff, 0x00])]), {
      format: "parquet",
      maxBytes: 1024,
    });
    expect(staged.convertedFrom).toBeUndefined();
    rmSync(staged.dir, { recursive: true, force: true });
  });
});

describe("the engine reads what the upload staged", () => {
  let c: DuckDBConnection;
  let dir: string;
  beforeAll(async () => {
    const { DuckDBInstance } = await loadDuckDbClient();
    c = await (await DuckDBInstance.create(":memory:")).connect();
    dir = mkdtempSync(join(tmpdir(), "r690-"));
    // The engine's first load can take most of a minute on a busy machine.
  }, 60_000);
  afterAll(() => {
    c?.closeSync();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const rows = async (sql: string) =>
    (await (await c.run(sql)).getRows()).map((r) =>
      r.map((v) => (typeof v === "bigint" ? Number(v) : v)),
    );

  it("types a CSV column from every row and pads a short row", async () => {
    const p = join(dir, "late.csv");
    // A text value on the last row: sampling only the first rows would have
    // typed the column as a number and failed the load there.
    writeFileSync(
      p,
      `id,code\n${Array.from({ length: 30_000 }, (_, i) => `${i},${i}`).join("\n")}\n30000,A1\n30001\n`,
    );
    const types = await rows(
      `SELECT typeof(code), count(*) FROM ${readerFor("csv", p)} GROUP BY 1`,
    );
    expect(types).toEqual([["VARCHAR", 30_002]]);
    expect(await rows(`SELECT code FROM ${readerFor("csv", p)} WHERE id = 30001`)).toEqual([
      [null],
    ]);
  });

  it("decides each Excel column over all of its values", async () => {
    // What read_xlsx(all_varchar = true) gives: every cell as text, dates as
    // Excel's day numbers, booleans as 1 and 0, a blank row in the middle.
    await c.run(`CREATE TABLE sheet AS SELECT * FROM (VALUES
      ('1', '2498', '45293', '1', 'note 1', '45293'),
      ('2', 'A2500', '45294.5', '0', NULL, 'not yet'),
      (NULL, NULL, NULL, NULL, NULL, NULL),
      ('3', '00123', '45295', NULL, '', '45295')
    ) t(id, code, "when", flag, note, due)`);
    const cols = [
      { name: "id", hint: "DOUBLE" },
      { name: "code", hint: "DOUBLE" },
      { name: "when", hint: "DATE" },
      { name: "flag", hint: "BOOLEAN" },
      { name: "note", hint: "VARCHAR" },
      { name: "due", hint: "DATE" },
    ];
    const flags = (await rows(excelChecksSql("sheet", cols)))[0].map((f) => f !== false);
    const decided = decideExcelTypes(cols, flags);
    expect(decided.map((d) => d.type)).toEqual([
      "BIGINT",
      "VARCHAR",
      "DATE",
      "BOOLEAN",
      "VARCHAR",
      "VARCHAR",
    ]);
    await c.run(`CREATE TABLE typed AS ${excelSelectSql("sheet", decided)}`);
    expect(
      await rows(
        `SELECT id, code, strftime("when", '%Y-%m-%d'), flag, note, due FROM typed ORDER BY id`,
      ),
    ).toEqual([
      [1, "2498", "2024-01-02", true, "note 1", "2024-01-02"],
      [2, "A2500", "2024-01-03", false, null, "not yet"],
      // "00123" was text in a numeric column, so the column is text: kept as typed.
      [3, "00123", "2024-01-04", null, null, "2024-01-04"],
    ]);
  });

  it("reads the whole sheet: a blank row does not end it", () => {
    expect(excelReader("/x/book.xlsx", "Q'1", true)).toBe(
      "read_xlsx('/x/book.xlsx', header = true, stop_at_empty = false, all_varchar = true, sheet = 'Q''1')",
    );
  });
});

describe("a refusal comes before the file is sent", () => {
  // Found re-reading R690: the route refused a name already taken before it
  // read the body, but the page was sending the body all the same, so the
  // refusal arrived after the whole file had gone.
  it("the page asks the route's checks first, with no file", () => {
    const client = readFileSync("src/lib/lakehouseUpload.ts", "utf8");
    const check = client.indexOf("&check=1&size=${args.file.size}");
    const send = client.indexOf("xhr.send(args.file)");
    expect(check).toBeGreaterThan(0);
    expect(send).toBeGreaterThan(check);
  });

  it("the route answers a check after every check and before reading a byte", () => {
    const route = readFileSync("src/routes/api/lakehouse.upload.ts", "utf8");
    const answer = route.indexOf("if (checkOnly) return json(200, { ok: true });");
    expect(answer).toBeGreaterThan(route.indexOf("importTarget(userId, schema, table)"));
    expect(answer).toBeGreaterThan(route.indexOf('requireAccess(userId, workbookId, "own"'));
    expect(answer).toBeGreaterThan(route.indexOf("declared > maxBytes"));
    expect(answer).toBeLessThan(route.indexOf("stageUpload(request.body"));
    // A check is not an upload: it does not spend the per-minute allowance.
    expect(route).toMatch(/!checkOnly &&\s*\(await rateLimitedGlobal/);
  });
});

// A one-minute budget: each test reads 400,000 rows into a real DuckLake, 0.7 to
// 3 s alone (2026-12-15), 3 to 4 times that under the whole suite. A real hang
// still fails, at a minute (see vitest.config.ts).
describe("a file lands in the lakehouse in its own order", { timeout: 60_000 }, () => {
  // FOUND IN THE UI TEST: 10 million CSV rows opened in a table sheet at
  // order 332,298. A parallel read hands DuckLake's writer blocks of about
  // 122,880 rows in whatever order the threads finish them, and an ORDER BY
  // does not change that; rowid is a row's place in the table's files, which
  // is the order a table sheet with no sort reads.
  let c: DuckDBConnection;
  let dir = "";
  const ROWS = 400_000;
  beforeAll(async () => {
    const { DuckDBInstance } = await loadDuckDbClient();
    dir = mkdtempSync(join(tmpdir(), "r690-order-")).replace(/\\/g, "/");
    // Four threads, as a server has: one thread would keep any order.
    c = await (await DuckDBInstance.create(":memory:", { threads: "4" })).connect();
    const rows = `SELECT i AS order_id, 'note ' || i AS note, (i % 1000) / 10.0 AS amount FROM range(${ROWS}) t(i)`;
    await c.run(`COPY (${rows}) TO '${dir}/in.csv' (HEADER)`);
    await c.run(`COPY (${rows}) TO '${dir}/in.tsv' (HEADER, DELIMITER '\t')`);
    await c.run(`COPY (${rows}) TO '${dir}/in.parquet' (ROW_GROUP_SIZE 50000)`);
    await c.run(`COPY (${rows}) TO '${dir}/in.ndjson' (FORMAT json)`);
    await c.run(`COPY (${rows}) TO '${dir}/in.json' (FORMAT json, ARRAY true)`);
    await c.run(
      `LOAD ducklake; ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data/')`,
    );
  }, 120_000);
  afterAll(() => {
    c?.closeSync();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const outOfPlace = async (table: string) => {
    const r = await (
      await c.run(`SELECT count(*) FROM lake.main.${table} WHERE order_id::BIGINT <> rowid`)
    ).getRows();
    return Number(r[0][0]);
  };

  it.each([
    ["csv", "in.csv"],
    ["tsv", "in.tsv"],
    ["parquet", "in.parquet"],
    ["json", "in.ndjson"],
    ["json", "in.json"],
  ] as const)(
    "%s (%s)",
    async (format, file) => {
      const table = `t_${file.replace(".", "_")}`;
      await c.run(`CREATE TABLE lake.main.${table} AS ${uploadSelect(format, `${dir}/${file}`)}`);
      const n = await (await c.run(`SELECT count(*) FROM lake.main.${table}`)).getRows();
      expect(Number(n[0][0])).toBe(ROWS);
      expect(await outOfPlace(table)).toBe(0);
    },
    60_000,
  );
});

describe("the catalog shows an upload at once", () => {
  // FOUND IN THE UI TEST: Upload data said the new lakehouse table was "in
  // the data catalog", but the Catalog pane, mounted behind the Workbench,
  // re-read only local datasets on the way back in, so the table was missing
  // until the page was reloaded.
  it("the dialog says so once the table is registered", () => {
    const dialog = readFileSync("src/components/data-sql/CsvUploadDialog.tsx", "utf8");
    const register = dialog.indexOf('via: "upload"');
    expect(register).toBeGreaterThan(0);
    expect(dialog.indexOf("catalogChanged();", register)).toBeGreaterThan(register);
  });

  it("the Catalog re-reads everything after a change made elsewhere", () => {
    const view = readFileSync("src/components/catalog/CatalogView.tsx", "utf8");
    expect(view).toContain("window.addEventListener(CATALOG_CHANGED_EVENT, onChange)");
    expect(view).toMatch(
      /if \(changedElsewhere\.current\) \{\s*changedElsewhere\.current = false;\s*void reload\(\);/,
    );
  });
});
