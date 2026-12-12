// Every migration has a version of its own.
//
// FOUND WHEN TWO BRANCHES MET: a merged pull request added
// 20261218000000_notebook_title_max_length.sql while a local branch had
// 20261218000000_lakehouse_upload_default.sql. A database records one
// migration per version, so `supabase db push` treats the second file of a
// version as already applied and skips it without a word: on the install
// that had applied the upload fix, the notebook-title constraint would
// never have been created. The upload fix moved to 20261219000000.
//
// A version is the file name's digits before the first underscore.
import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

const FILES = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql"));

describe("migration versions", () => {
  it("are found", () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it("each name one file only", () => {
    const byVersion = new Map<string, string[]>();
    for (const f of FILES) {
      const version = f.split("_")[0];
      byVersion.set(version, [...(byVersion.get(version) ?? []), f]);
    }
    const shared = [...byVersion.values()].filter((files) => files.length > 1);
    expect(shared, "these files share a version; give the newer one a later one").toEqual([]);
  });

  it("are fourteen digits", () => {
    const odd = FILES.filter((f) => !/^\d{14}_[^_].*\.sql$/.test(f));
    expect(odd).toEqual([]);
  });
});
