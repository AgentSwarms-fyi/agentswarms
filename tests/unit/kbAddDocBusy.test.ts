// R686: Add documents stays busy until the documents are indexed. Found on
// 8080 while testing R684: the button came back as soon as the rows were saved,
// while the embedding (about 15 s for one short document) was still running,
// and a second click added the same document again — two copies, both indexed.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const page = readFileSync("src/routes/_authenticated/knowledge.tsx", "utf8");

function addDocBody(): string {
  const start = page.indexOf("async function addDoc()");
  expect(start).toBeGreaterThan(-1);
  const end = page.indexOf("const onDropFiles", start);
  expect(end).toBeGreaterThan(start);
  return page.slice(start, end);
}

describe("Add documents", () => {
  it("refuses a second run while one is in flight", () => {
    const body = addDocBody();
    const guard = body.indexOf("if (addingRef.current) return;");
    const take = body.indexOf("addingRef.current = true;");
    const insert = body.indexOf(".insert(rows)");
    expect(guard).toBeGreaterThan(-1);
    expect(take).toBeGreaterThan(guard);
    expect(insert).toBeGreaterThan(take);
  });

  it("stays busy through the embedding, and is released only in finally", () => {
    const body = addDocBody();
    const indexing = body.indexOf('setAdding("indexing")');
    const embed = body.indexOf("embedFn(");
    const fin = body.indexOf("} finally {");
    const release = body.indexOf("setAdding(null)");
    expect(indexing).toBeGreaterThan(-1);
    expect(embed).toBeGreaterThan(indexing);
    expect(fin).toBeGreaterThan(embed);
    expect(release).toBeGreaterThan(fin);
    // Released once, so no early return leaves the button off or turns it
    // back on before the documents are indexed.
    expect(body.split("setAdding(null)").length - 1).toBe(1);
    expect(body.split("addingRef.current = false").length - 1).toBe(1);
    expect(body.indexOf("addingRef.current = false")).toBeGreaterThan(fin);
  });

  it("the button is off while busy and says which step it is on", () => {
    expect(page).toContain("<Button onClick={addDoc} disabled={adding !== null}");
    expect(page).toContain('{adding === "saving" ? "Adding…" : "Indexing…"}');
    expect(page).not.toMatch(/setUploading\(/);
  });
});
