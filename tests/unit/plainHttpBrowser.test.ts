// Pages on plain HTTP, where the browser leaves out crypto.randomUUID, the
// clipboard and crypto.subtle (testers, on an install before its certificate).
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { fingerprintOf } from "@/lib/definitionFingerprint";
import { restoreForPlainHttp, uuidV4 } from "@/lib/plainHttpBrowser";
import { sha256Bytes } from "@/lib/sha256";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("crypto.randomUUID on plain HTTP", () => {
  it("is put back, from the random source such a page does have", () => {
    const crypto = {
      getRandomValues: (b: Uint8Array) => b.map((_, i) => i * 17),
    } as never as Crypto;
    restoreForPlainHttp({ crypto });
    expect(crypto.randomUUID()).toBe("00112233-4455-4677-8899-aabbccddeeff");
    const real = Array.from({ length: 50 }, () =>
      uuidV4((b) => globalThis.crypto.getRandomValues(b)),
    );
    for (const id of real) expect(id).toMatch(V4);
    expect(new Set(real).size).toBe(50);
  });

  it("leaves the browser's own alone", () => {
    const own = () => "own";
    const crypto = { randomUUID: own } as never as Crypto;
    restoreForPlainHttp({ crypto });
    expect(crypto.randomUUID).toBe(own);
  });

  it("is in place before any screen: the router imports it ahead of the routes", () => {
    const src = readFileSync("src/router.tsx", "utf8");
    expect(src.indexOf('import "./lib/plainHttpBrowser"')).toBeGreaterThan(0);
    expect(src.indexOf('import "./lib/plainHttpBrowser"')).toBeLessThan(
      src.indexOf("./routeTree.gen"),
    );
  });
});

describe("copying on plain HTTP", () => {
  const page = (works: boolean) => {
    const added: { value: string }[] = [];
    const document = {
      activeElement: null,
      createElement: () => ({ value: "", style: {}, setAttribute() {}, select() {}, remove() {} }),
      body: { appendChild: (b: { value: string }) => added.push(b) },
      execCommand: vi.fn(() => works),
    };
    vi.stubGlobal("document", document);
    const navigator = {} as Navigator;
    restoreForPlainHttp({ navigator, document: document as never });
    return { navigator, added };
  };

  it("copies through a selection, and says so when it cannot", async () => {
    const ok = page(true);
    await ok.navigator.clipboard.writeText("docker compose up");
    expect(ok.added[0].value).toBe("docker compose up");
    await expect(page(false).navigator.clipboard.writeText("x")).rejects.toThrow(/HTTPS/);
    vi.unstubAllGlobals();
  });
});

describe("SHA-256 without crypto.subtle", () => {
  it("is the standard one, at every length around a block", () => {
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
      const b = new Uint8Array(randomBytes(n));
      expect(Buffer.from(sha256Bytes(b)).toString("hex"), `${n} bytes`).toBe(
        createHash("sha256").update(b).digest("hex"),
      );
    }
  });

  it("gives the same fingerprint with and without it", async () => {
    const def = { b: [1, { z: null, a: "é" }], a: "x" };
    const withSubtle = await fingerprintOf(def);
    vi.stubGlobal("crypto", {});
    expect(await fingerprintOf(def)).toBe(withSubtle);
    vi.unstubAllGlobals();
  });
});

describe("a file imported only for what it does", () => {
  it("is on package.json's sideEffects list, or the build drops it", () => {
    // FOUND IN A UI TEST (2026-12-20): the file above was imported first by the
    // router, tested, and in no browser: the list named one other file, so the
    // bundler took this one to do nothing. Opening the app at its network
    // address showed crypto.randomUUID still missing.
    const kept = JSON.parse(readFileSync("package.json", "utf8")).sideEffects as string[];
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : /\.tsx?$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      );
    const needed = new Set<string>();
    for (const f of files("src")) {
      for (const m of readFileSync(f, "utf8").matchAll(/^import "((?:@|\.{1,2})\/[^"]+)";/gm)) {
        if (/\.css(\?|$)/.test(m[1])) continue;
        const at = m[1].startsWith("@/")
          ? `src/${m[1].slice(2)}`
          : posix.join(posix.dirname(f.replace(/\\/g, "/")), m[1]);
        needed.add(`./${at}.ts`);
      }
    }
    expect([...needed].sort()).toEqual(["./src/lib/plainHttpBrowser.ts", "./src/lib/zodNoEval.ts"]);
    for (const f of needed) expect(kept, f).toContain(f);
  });
});
