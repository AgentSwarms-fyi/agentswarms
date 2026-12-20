// The Trash page, and every delete that goes through the trash, never shows a
// raw database error.
//
// FOUND FROM THE UI. On /trash:
//   - "The trash could not be read." was followed by the database's text
//     printed as code ("permission denied for function my_trash", "TypeError:
//     Failed to fetch");
//   - Restore, Delete for good and Empty trash toasted "It could not be
//     restored: <database text>" when the database said no for a reason it
//     had not put into words. Moving something to the trash from any page
//     did the same.
// The trash functions' own refusals ("A bundled sample cannot be moved to the
// trash.") are words for the reader and are shown as they are.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { KIND_TEXT } from "@/lib/userError";

const h = vi.hoisted(() => ({
  reply: { data: null, error: null } as { data: unknown; error: unknown },
  toasts: [] as string[],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: async () => h.reply },
}));
vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, {
    error: (t: string) => void h.toasts.push(t),
    success: () => {},
    warning: () => {},
  }),
}));
vi.mock("@/hooks/use-object-index", () => ({ ensureObjectIndex: async () => {} }));

const { deleteFromTrash, listTrash, moveToTrash, restoreFromTrash } =
  await import("@/hooks/use-trash");

beforeEach(() => {
  h.reply = { data: null, error: null };
  h.toasts = [];
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("reading the trash", () => {
  it("says a refused read in words, and logs the database's text", async () => {
    h.reply = {
      data: null,
      error: { code: "42501", message: "permission denied for function my_trash" },
    };
    expect(await listTrash()).toEqual({ state: "error", error: KIND_TEXT.permission });
    expect(console.warn).toHaveBeenCalled();
  });

  it("says a dropped network in words", async () => {
    h.reply = { data: null, error: { code: "", message: "TypeError: Failed to fetch" } };
    expect(await listTrash()).toEqual({ state: "error", error: KIND_TEXT.offline });
  });

  it("an unknown failure is the plain fallback", async () => {
    h.reply = { data: null, error: { code: "XX000", message: "cache lookup failed for type 0" } };
    expect(await listTrash()).toEqual({ state: "error", error: "Try again in a moment." });
  });

  it("still tells a database without the trash from a failure", async () => {
    h.reply = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    expect(await listTrash()).toEqual({ state: "missing" });
  });
});

describe("moving, restoring and deleting", () => {
  it("a raw refusal is toasted in words", async () => {
    h.reply = {
      data: null,
      error: { code: "42501", message: "permission denied for function trash_object" },
    };
    await moveToTrash({ kind: "agent", id: "a-1", name: "Helper" });
    expect(h.toasts).toEqual([
      "It could not be moved to the trash. You don't have permission for this.",
    ]);

    h.reply = { data: null, error: { code: "", message: "TypeError: Failed to fetch" } };
    await restoreFromTrash("t-1");
    expect(h.toasts[1]).toBe(
      "It could not be restored. Could not reach the server. Check your connection and try again.",
    );

    h.reply = { data: null, error: { code: "XX000", message: "tuple concurrently updated" } };
    await deleteFromTrash();
    expect(h.toasts[2]).toBe("It could not be deleted. Try again in a moment.");
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it("the trash functions' own words are shown as they are", async () => {
    h.reply = {
      data: null,
      error: { code: "P0001", message: "A bundled sample cannot be moved to the trash." },
    };
    await moveToTrash({ kind: "agent", id: "a-1", name: "Helper" });
    expect(h.toasts).toEqual(["A bundled sample cannot be moved to the trash."]);
  });

  it("never shows the database's text", async () => {
    for (const message of [
      "permission denied for function restore_trash",
      'relation "public.trash" does not exist',
      "canceling statement due to statement timeout",
    ]) {
      h.reply = { data: null, error: { code: "", message } };
      await restoreFromTrash("t-1");
    }
    for (const t of h.toasts) {
      expect(t).not.toMatch(/permission denied|relation|statement timeout/);
    }
  });
});

describe("the page", () => {
  it("prints the read error as a sentence, not as code", () => {
    const page = readFileSync("src/routes/_authenticated/trash.tsx", "utf8");
    expect(page).not.toMatch(/font-mono[^>]*>\{list\.error\}/);
    expect(page).toContain('<p className="mt-1 text-sm text-muted-foreground">{list.error}</p>');
  });
});
