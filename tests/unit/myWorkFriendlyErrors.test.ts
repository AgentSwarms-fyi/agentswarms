// My work never shows a raw server or database error.
//
// FOUND FROM THE UI. On /my-work:
//   - "Your work could not be read." was followed by the error itself, printed
//     as code: the server's database message (objectIndex returned
//     `e.message`), the auth middleware's "Unauthorized: …", or the browser's
//     "Failed to fetch";
//   - the line under the list said "Your favourites could not be read:
//     permission denied for table object_marks";
//   - a star that could not be saved, and "Clear what I opened" when it
//     failed, toasted the database's text.
// All of these are words for a person now (src/lib/userError.ts); the raw
// error goes to the console or the server log. Search and the palette read
// the same index, so they get the same words.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { KIND_TEXT } from "@/lib/userError";

const h = vi.hoisted(() => ({ fail: null as unknown }));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      middleware: () => b,
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler:
        (fn: (a: { data: unknown; context: unknown }) => unknown) => (opts: { data?: unknown }) =>
          fn({ data: validate(opts?.data), context: { supabase: {}, userId: "u-1" } }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/utils/lakehouse/tables.server", () => ({
  listLakehouseTablesForUser: async () => ({ tables: [], schemas: [] }),
}));
vi.mock("@/utils/objectSearch/extras.server", () => ({
  indexExtrasFor: () => ({}),
  SEALED_NAMES: {},
}));
vi.mock("@/utils/objectSearch/sources.server", () => ({
  BY_ID_CAP: 200,
  loadObjectIndex: async () => {
    if (h.fail) throw h.fail;
    return { entries: [], capped: [], failed: [] };
  },
  readObjectsByIds: async () => [],
  searchCappedKinds: async () => [],
}));

const { objectIndex } = await import("@/utils/objectSearch.functions");
const run = () => (objectIndex as unknown as (o: object) => Promise<unknown>)({});

beforeEach(() => {
  h.fail = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("objectIndex says what failed in words", () => {
  it("a database failure is not sent to the page, and is logged", async () => {
    h.fail = Object.assign(new Error("permission denied for table agents"), { code: "42501" });
    expect(await run()).toEqual({ ok: false, error: KIND_TEXT.permission });
    expect(console.error).toHaveBeenCalled();
  });

  it("a crash is the plain fallback", async () => {
    h.fail = new TypeError("Cannot read properties of undefined (reading 'map')");
    expect(await run()).toEqual({ ok: false, error: "Try again in a moment." });
  });

  it("still answers when nothing failed", async () => {
    expect(await run()).toEqual({ ok: true, entries: [], capped: [], failed: [] });
  });
});

describe("the pages", () => {
  const myWork = readFileSync("src/routes/_authenticated/my-work.tsx", "utf8");
  const search = readFileSync("src/routes/_authenticated/search.tsx", "utf8");

  it("print the index error as a sentence, not as code", () => {
    for (const page of [myWork, search]) {
      expect(page).not.toMatch(/font-mono[^>]*>\{index\.error\}/);
      expect(page).toMatch(/text-sm text-muted-foreground">\{index\.error\}/);
    }
  });

  it("My work says the favourites failure as two sentences", () => {
    expect(myWork).toContain("`Your favourites could not be read. ${marks.error}`");
  });
});
