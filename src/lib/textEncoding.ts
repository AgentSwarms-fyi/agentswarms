// Which text encoding a file is in, and its text read that way.
//
// FOUND MEASURING (R690): every CSV path read a file as UTF-8 and nothing
// else. Excel on Windows saves "CSV (Comma delimited)" in the system code page
// (Windows-1252 in Western Europe and the Americas), so "Café" and "£12.50"
// arrived as "Caf�" and "�12.50": the browser's decoder swaps every
// byte it cannot read for U+FFFD and says nothing. Excel's "Unicode Text"
// is UTF-16 with a byte-order mark, and read as UTF-8 it was mostly NULs.
//
// The rule here: a byte-order mark decides; otherwise text that is valid
// UTF-8 is UTF-8 (ASCII included); otherwise it is Windows-1252, the code page
// nearly every non-UTF-8 CSV in these locales is in. Windows-1252 maps every
// byte to a character, so reading a file that way never loses a byte, and the
// caller says which encoding it used.

export type TextEncodingName = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/** How the person reads the name of an encoding. */
export function encodingLabel(e: TextEncodingName): string {
  switch (e) {
    case "utf-8":
      return "UTF-8";
    case "utf-16le":
    case "utf-16be":
      return "UTF-16";
    case "windows-1252":
      return "Windows-1252 (Western European)";
  }
}

/** The encoding a byte-order mark at the start names, and the mark's length. */
export function bomEncoding(
  head: Uint8Array,
): { encoding: TextEncodingName; length: number } | null {
  if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) {
    return { encoding: "utf-8", length: 3 };
  }
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) {
    return { encoding: "utf-16le", length: 2 };
  }
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) {
    return { encoding: "utf-16be", length: 2 };
  }
  return null;
}

/**
 * Whether bytes fed in order are valid UTF-8, without decoding them: one pass,
 * no allocation, a sequence split across two chunks carried over. The ranges
 * are the Unicode standard's (table 3-7), so overlong forms, surrogates and
 * code points past U+10FFFF are invalid, as a fatal TextDecoder finds them.
 */
export class Utf8Check {
  valid = true;
  /** Continuation bytes still owed by the sequence in progress. */
  private need = 0;
  /** The allowed range of the NEXT continuation byte. */
  private lo = 0x80;
  private hi = 0xbf;

  feed(bytes: Uint8Array): boolean {
    if (!this.valid) return false;
    let need = this.need;
    let lo = this.lo;
    let hi = this.hi;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (need === 0) {
        if (b < 0x80) continue;
        if (b >= 0xc2 && b <= 0xdf) {
          need = 1;
        } else if (b >= 0xe0 && b <= 0xef) {
          need = 2;
          if (b === 0xe0) lo = 0xa0;
          else if (b === 0xed) hi = 0x9f;
        } else if (b >= 0xf0 && b <= 0xf4) {
          need = 3;
          if (b === 0xf0) lo = 0x90;
          else if (b === 0xf4) hi = 0x8f;
        } else {
          this.valid = false;
          return false;
        }
        continue;
      }
      if (b < lo || b > hi) {
        this.valid = false;
        return false;
      }
      lo = 0x80;
      hi = 0xbf;
      need--;
    }
    this.need = need;
    this.lo = lo;
    this.hi = hi;
    return true;
  }

  /** Valid to the last byte: no sequence left unfinished. */
  end(): boolean {
    if (this.need !== 0) this.valid = false;
    return this.valid;
  }
}

/** The encoding of a whole file's bytes, by the rule above. */
export function detectEncoding(bytes: Uint8Array): {
  encoding: TextEncodingName;
  bomLength: number;
} {
  const bom = bomEncoding(bytes);
  if (bom) return { encoding: bom.encoding, bomLength: bom.length };
  const check = new Utf8Check();
  check.feed(bytes);
  return { encoding: check.end() ? "utf-8" : "windows-1252", bomLength: 0 };
}

/**
 * Bytes 0x80–0x9F in Windows-1252, as the WHATWG Encoding Standard's index
 * reads them; every other byte is the code point of the same number.
 */
const CP1252_80_9F = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
  0x0152, 0x008d, 0x017d, 0x008f, 0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

/**
 * Windows-1252 text, read by the table above rather than by TextDecoder.
 *
 * FOUND IN CI (Node 22.13): `new TextDecoder("windows-1252")` read bytes
 * 0x80–0x9F as the control characters U+0080–U+009F, as Latin-1 does, so
 * "€5" came out as U+0080 then "5". Node 24 and browsers read them by the
 * table, and the app supports Node 22.13. The encoding is one byte per
 * character, so the table is the whole decoder, the same everywhere.
 */
export function decodeWindows1252(bytes: Uint8Array): string {
  const SLICE = 8192;
  const units = new Uint16Array(Math.min(bytes.length, SLICE));
  let out = "";
  for (let start = 0; start < bytes.length; start += SLICE) {
    const end = Math.min(start + SLICE, bytes.length);
    for (let i = start; i < end; i++) {
      const b = bytes[i];
      units[i - start] = b >= 0x80 && b <= 0x9f ? CP1252_80_9F[b - 0x80] : b;
    }
    out += String.fromCharCode(...units.subarray(0, end - start));
  }
  return out;
}

/** Bytes read in a whole-file encoding: UTF-8, UTF-16 or Windows-1252. */
function decodeAs(encoding: TextEncodingName, bytes: Uint8Array): string {
  return encoding === "windows-1252"
    ? decodeWindows1252(bytes)
    : new TextDecoder(encoding).decode(bytes);
}

/** A file's text, read in the encoding it is in, and which one that was. */
export function decodeText(bytes: Uint8Array): { text: string; encoding: TextEncodingName } {
  const { encoding, bomLength } = detectEncoding(bytes);
  const text = decodeAs(encoding, bytes.subarray(bomLength));
  return { text, encoding };
}

/**
 * How many bytes at the end of `bytes` start a UTF-8 sequence the chunk
 * does not finish (0–3): the part to hold until the next chunk arrives.
 */
export function incompleteTail(bytes: Uint8Array): number {
  const len = bytes.length;
  for (let back = 1; back <= Math.min(3, len); back++) {
    const b = bytes[len - back];
    if ((b & 0xc0) === 0x80) continue; // a continuation byte: look further back
    if (b < 0xc0) return 0; // ASCII: nothing is open
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2;
    return back < need ? back : 0;
  }
  return 0;
}

/**
 * Text from bytes that arrive in chunks, by the same rule as detectEncoding,
 * decided as it goes: a byte-order mark decides at the start; otherwise the
 * text is UTF-8 until a byte that cannot be, and Windows-1252 from there. A
 * character split across two chunks is held until it is whole.
 *
 * FOUND IN R690: the dataset upload handed each network chunk to the CSV
 * parser, which turned it into text on its own, so an "é" or "€" whose bytes
 * straddled two chunks became two U+FFFD; how many depended on where the
 * network split the upload.
 */
export class TextStreamDecoder {
  /** The encoding in use; null until the first bytes are seen. */
  encoding: TextEncodingName | null = null;
  private head: Uint8Array | null = new Uint8Array(0);
  private carry: Uint8Array = new Uint8Array(0);
  private utf16: TextDecoder | null = null;
  private readonly fatal = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

  decode(chunk: Uint8Array): string {
    if (this.head) {
      const all = concat(this.head, chunk);
      if (all.length < 3) {
        this.head = all;
        return "";
      }
      this.head = null;
      const bom = bomEncoding(all);
      if (bom && bom.encoding !== "utf-8") {
        this.encoding = bom.encoding;
        this.utf16 = new TextDecoder(bom.encoding);
        return this.utf16.decode(all.subarray(bom.length), { stream: true });
      }
      this.encoding = "utf-8";
      return this.utf8(bom ? all.subarray(bom.length) : all);
    }
    if (this.utf16) return this.utf16.decode(chunk, { stream: true });
    if (this.encoding === "windows-1252") return decodeWindows1252(chunk);
    return this.utf8(chunk);
  }

  end(): string {
    if (this.head) {
      // Fewer than three bytes in all.
      const all = this.head;
      this.head = null;
      if (!all.length) return "";
      const d = detectEncoding(all);
      this.encoding = d.encoding;
      return decodeAs(d.encoding, all.subarray(d.bomLength));
    }
    if (this.utf16) return this.utf16.decode();
    const rest = this.carry;
    this.carry = new Uint8Array(0);
    if (!rest.length) return "";
    // A sequence the file never finished: its bytes as Windows-1252 read them.
    return decodeWindows1252(rest);
  }

  private utf8(chunk: Uint8Array): string {
    const bytes = this.carry.length ? concat(this.carry, chunk) : chunk;
    const tail = incompleteTail(bytes);
    const body = bytes.subarray(0, bytes.length - tail);
    try {
      const text = this.fatal.decode(body);
      this.carry = bytes.slice(bytes.length - tail);
      return text;
    } catch {
      // Not UTF-8 after all. What came before was (ASCII, almost always,
      // which both encodings read alike); from here it is Windows-1252.
      this.encoding = "windows-1252";
      this.carry = new Uint8Array(0);
      return decodeWindows1252(bytes);
    }
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
