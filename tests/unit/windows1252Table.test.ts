// Windows-1252 is read by its own table, the same on every Node version.
//
// FOUND IN CI: on Node 22.13, `new TextDecoder("windows-1252")` read bytes
// 0x80–0x9F as the control characters U+0080–U+009F, as Latin-1 does, so a
// Windows-1252 CSV's "€5" came out as U+0080 then "5" while Node 24 and 26
// passed. The app supports Node 22.13 (package.json engines), so
// src/lib/textEncoding.ts decodes the encoding itself. These tests hold on
// any Node because the decoder no longer asks TextDecoder.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { decodeText, decodeWindows1252, TextStreamDecoder } from "@/lib/textEncoding";

// The WHATWG Encoding Standard's index-windows-1252, bytes 0x80–0x9F.
const WHATWG_80_9F = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f" + "\u0090‘’“”•–—˜™š›œ\u009džŸ";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("Windows-1252 by its own table", () => {
  it("reads bytes 0x80–0x9F as the standard's index says", () => {
    const all = new Uint8Array(32).map((_, i) => 0x80 + i);
    expect(decodeWindows1252(all)).toBe(WHATWG_80_9F);
  });

  it("reads every other byte as the code point of its number", () => {
    const low = new Uint8Array(0x80).map((_, i) => i);
    const high = new Uint8Array(0x60).map((_, i) => 0xa0 + i);
    expect(decodeWindows1252(low)).toBe(String.fromCharCode(...low));
    expect(decodeWindows1252(high)).toBe(String.fromCharCode(...high));
  });

  it("reads the CSV that failed in CI", () => {
    // "Euro,€5" with € as 0x80, beside é (0xE9) and £ (0xA3).
    const csv = bytes(
      ...Buffer.from("name,price\nCaf"),
      0xe9,
      ...Buffer.from(",\n"),
      0xa3,
      ...Buffer.from("12.50\nEuro,"),
      0x80,
      ...Buffer.from("5\n"),
    );
    expect(decodeText(csv)).toEqual({
      text: "name,price\nCafé,\n£12.50\nEuro,€5\n",
      encoding: "windows-1252",
    });
  });

  it("keeps its place across slices longer than one", () => {
    // Past the 8,192-byte slice the decoder builds its text in.
    const long = new Uint8Array(20_000).map((_, i) => (i % 3 === 0 ? 0x80 : 0x41));
    const text = decodeWindows1252(long);
    expect(text).toBe(Array.from(long, (b) => (b === 0x80 ? "€" : "A")).join(""));
  });

  it("reads the same through the chunked decoder", () => {
    const d = new TextStreamDecoder();
    const out = d.decode(bytes(0x45, 0x75, 0x72, 0x6f)) + d.decode(bytes(0x80, 0x35)) + d.end();
    expect(out).toBe("Euro€5");
    expect(d.encoding).toBe("windows-1252");
  });

  it("never hands the encoding back to TextDecoder", () => {
    // The code only: the comments quote the call that went wrong.
    const src = readFileSync("src/lib/textEncoding.ts", "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(src).not.toMatch(/new TextDecoder\(\s*["'](windows-1252|latin1|iso-8859-1)["']/);
    // A decoder named by a variable appears once, in decodeAs, behind the
    // Windows-1252 branch; decodeText and the chunked decoder's short-file
    // path both go through it.
    expect(src.match(/new TextDecoder\(\s*(d\.)?encoding\s*\)/g)).toHaveLength(1);
    const decodeAs = src.slice(
      src.indexOf("function decodeAs"),
      src.indexOf("function decodeAs") + 300,
    );
    expect(decodeAs).toMatch(/encoding === "windows-1252"\s*\?\s*decodeWindows1252\(/);
    expect(src).not.toMatch(/new TextDecoder\(\s*d\.encoding\s*\)/);
  });
});
