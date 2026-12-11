// The sheets an .xlsx file holds, read without reading the file (R690).
//
// An .xlsx is a zip, and its sheet names are in xl/workbook.xml. A zip says
// where each entry is in its central directory at the END of the file, so
// three small slices answer: the last 64 KB (the directory's location), the
// directory, and the one compressed entry. A 1 GB workbook costs the page a
// few hundred KB, where reading it whole to list its sheets would cost 1 GB.

export type XlsxSheet = { name: string; hidden: boolean };

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) + u32(b, at + 4) * 2 ** 32;

async function bytes(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** The sheets named in a workbook.xml, in the workbook's order. */
export function sheetsFromWorkbookXml(xml: string): XlsxSheet[] {
  const out: XlsxSheet[] = [];
  for (const m of xml.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)) {
    const attrs = m[1];
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1];
    if (name === undefined) continue;
    const state = /\bstate="([^"]*)"/.exec(attrs)?.[1];
    out.push({ name: unescapeXml(name), hidden: state === "hidden" || state === "veryHidden" });
  }
  return out;
}

/**
 * The sheets of an .xlsx file, or throw with a sentence when the file is not
 * one. ZIP64 (a zip past 4 GB, or with its directory past 4 GB) is read too.
 */
export async function xlsxSheetNames(file: Blob): Promise<XlsxSheet[]> {
  const notXlsx = "This file is not an Excel workbook (.xlsx): its contents are not a zip.";
  const tailStart = Math.max(0, file.size - (65_535 + 22));
  const tail = await bytes(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(notXlsx);
  let entries = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || entries === 0xffff) {
    // ZIP64: a locator 20 bytes before points at the 64-bit record.
    const loc = eocd - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new Error(notXlsx);
    const recAt = u64(tail, loc + 8);
    const rec = await bytes(file, recAt, recAt + 56);
    if (u32(rec, 0) !== 0x06064b50) throw new Error(notXlsx);
    entries = u64(rec, 32);
    cdSize = u64(rec, 40);
    cdOffset = u64(rec, 48);
  }
  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  let at = 0;
  for (let n = 0; n < entries && at + 46 <= cd.length; n++) {
    if (u32(cd, at) !== 0x02014b50) break;
    const method = u16(cd, at + 10);
    let compSize = u32(cd, at + 20);
    const nameLen = u16(cd, at + 28);
    const extraLen = u16(cd, at + 30);
    const commentLen = u16(cd, at + 32);
    let localAt = u32(cd, at + 42);
    const name = new TextDecoder().decode(cd.subarray(at + 46, at + 46 + nameLen));
    if (name === "xl/workbook.xml") {
      // A ZIP64 extra field holds the 64-bit sizes the fixed fields could not.
      const extra = cd.subarray(at + 46 + nameLen, at + 46 + nameLen + extraLen);
      for (let e = 0; e + 4 <= extra.length;) {
        const id = u16(extra, e);
        const len = u16(extra, e + 2);
        if (id === 0x0001) {
          let p = e + 4;
          if (u32(cd, at + 24) === 0xffffffff) p += 8;
          if (compSize === 0xffffffff) {
            compSize = u64(extra, p);
            p += 8;
          }
          if (localAt === 0xffffffff) localAt = u64(extra, p);
        }
        e += 4 + len;
      }
      const local = await bytes(file, localAt, localAt + 30);
      if (u32(local, 0) !== 0x04034b50) throw new Error(notXlsx);
      const dataAt = localAt + 30 + u16(local, 26) + u16(local, 28);
      const raw = await bytes(file, dataAt, dataAt + compSize);
      const xml = new TextDecoder().decode(method === 8 ? await inflateRaw(raw) : raw);
      const sheets = sheetsFromWorkbookXml(xml);
      if (!sheets.length) throw new Error("This workbook lists no sheets.");
      return sheets;
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("This file is a zip but not an Excel workbook: it has no xl/workbook.xml.");
}
