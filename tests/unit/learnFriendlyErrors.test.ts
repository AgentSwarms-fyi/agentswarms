// The Learn page, and the tutorial guide it starts, never show a raw server
// or database error.
//
// FOUND FROM THE UI. On /learn:
//   - when the tutorials could not be read, the page showed the thrown error
//     as it was: the database's message (loadRuns threw `error.message`),
//     the auth middleware's "Unauthorized: …", or "Failed to fetch";
//   - "The steps could not be checked just now:" was followed by the thrown
//     error, on the page and in the guide;
//   - Start and Carry on toasted the database's text when the write failed,
//     and a rejected call toasted its raw message through reportFailure.
// reportFailure (and the net under unreported rejections) is shared by every
// page: it now says what happened in words, and logs the raw error.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { KIND_TEXT } from "@/lib/userError";

const h = vi.hoisted(() => ({
  runs: { data: [] as unknown[] | null, error: null as unknown },
  write: { error: null as unknown },
  rowsFail: null as unknown,
  toasts: [] as Array<{ title: string; description?: string }>,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, {
    error: (title: string, o?: { description?: string }) =>
      void h.toasts.push({ title, description: o?.description }),
    dismiss: () => {},
  }),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    /** A Supabase client whose answers the test sets. */
    const supabase = {
      from: () => {
        let op = "select";
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "neq", "is"]) q[m] = () => q;
        q.update = () => ((op = "write"), q);
        q.upsert = () => ((op = "write"), q);
        q.then = (ok: (v: unknown) => unknown) =>
          Promise.resolve(op === "select" ? h.runs : h.write).then(ok);
        return q;
      },
    };
    const b = {
      middleware: () => b,
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler:
        (fn: (a: { data: unknown; context: unknown }) => unknown) => (opts: { data?: unknown }) =>
          fn({ data: validate(opts?.data), context: { supabase, userId: "u-1" } }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/utils/tutorials/progress.server", () => ({
  loadTutorialRows: async () => {
    if (h.rowsFail) throw h.rowsFail;
    return {};
  },
  hasModelAccess: async () => false,
}));
vi.mock("@/utils/lakehouse/core.server", () => ({ lakehouseEnabled: () => false }));

const { failureToast, reportFailure, silentFailureToast } = await import("@/lib/silentFailureNet");
const tutorials = await import("@/utils/tutorials.functions");
const call = (fn: unknown, data: unknown = {}) =>
  (fn as (o: { data: unknown }) => Promise<unknown>)({ data });

beforeEach(() => {
  h.runs = { data: [], error: null };
  h.write = { error: null };
  h.rowsFail = null;
  h.toasts = [];
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the tutorial functions say what failed in words", () => {
  it("a refused read is thrown as words, and logged", async () => {
    h.runs = {
      data: null,
      error: { code: "42501", message: "permission denied for table tutorial_runs" },
    };
    await expect(call(tutorials.learnState)).rejects.toThrow(KIND_TEXT.permission);
    expect(console.error).toHaveBeenCalled();
  });

  it("a missing table is still 'needs a database update'", async () => {
    h.runs = {
      data: null,
      error: { code: "42P01", message: 'relation "public.tutorial_runs" does not exist' },
    };
    expect(await call(tutorials.learnState)).toMatchObject({ ready: false });
  });

  it("steps that could not be checked say so in words", async () => {
    h.runs = {
      data: [
        { tutorial_id: "ask_analyst", started_at: "2026-12-01", finished_at: null, hidden: false },
      ],
      error: null,
    };
    h.rowsFail = new TypeError("Cannot read properties of undefined (reading 'rows')");
    const state = (await call(tutorials.learnState)) as {
      started: Record<string, { error?: string }>;
    };
    expect(Object.values(state.started)[0]?.error).toBe("Try again in a moment.");
  });

  it("a refused start or resume is words; a missing table is the update notice", async () => {
    h.write = { error: { code: "57014", message: "canceling statement due to statement timeout" } };
    expect(await call(tutorials.startTutorial, { id: "ask_analyst" })).toEqual({
      ok: false,
      error: KIND_TEXT.timeout,
    });
    expect(await call(tutorials.resumeTutorial, { id: "ask_analyst" })).toEqual({
      ok: false,
      error: KIND_TEXT.timeout,
    });
    h.write = {
      error: { message: "Could not find the table 'public.tutorial_runs' in the schema cache" },
    };
    const res = (await call(tutorials.hideTutorial, { id: "ask_analyst" })) as { error: string };
    expect(res.error).toMatch(/database update/);
  });
});

describe("reportFailure and the net: words, with the raw error in the console", () => {
  it("names the action, and says what happened in words", () => {
    expect(failureToast("start the tutorial", new TypeError("Failed to fetch"))).toEqual({
      title: "Could not start the tutorial",
      description: KIND_TEXT.offline,
    });
    expect(
      failureToast("start the tutorial", new Error("permission denied for table tutorial_runs")),
    ).toEqual({ title: "Could not start the tutorial", description: KIND_TEXT.permission });
  });

  it("keeps the app's own words", () => {
    expect(failureToast("save it", new Error("Name is required"))?.description).toBe(
      "Name is required",
    );
  });

  it("logs the raw error it did not show", () => {
    const raw = new TypeError("Cannot read properties of null (reading 'id')");
    reportFailure("bring the tutorial back", raw);
    expect(h.toasts).toEqual([
      {
        title: "Could not bring the tutorial back",
        description: "Something went wrong. Try again in a moment.",
      },
    ]);
    expect(console.error).toHaveBeenCalledWith("Could not bring the tutorial back:", raw);
  });

  it("the net under unreported rejections says words too", () => {
    const said = silentFailureToast(new TypeError("Failed to fetch"), { message: "", at: 0 });
    expect(said).toEqual({ title: "That did not finish", description: KIND_TEXT.offline });
  });
});

describe("the page and the guide", () => {
  const page = readFileSync("src/routes/_authenticated/learn.tsx", "utf8");
  const guide = readFileSync("src/components/learn/TutorialGuide.tsx", "utf8");

  it("the page shows words, and logs the raw error", () => {
    expect(page).toMatch(
      /console\.error\("The tutorials could not be read", e\);\s*setFailed\(userErrorMessage\(e, TRY_AGAIN\)\);/,
    );
    expect(page).not.toMatch(/setFailed\(e instanceof Error \? e\.message/);
    expect(page).toContain("The tutorials could not be read. {failed}");
    expect(page).not.toMatch(/description: res\.error/);
    expect(page.match(/description: userErrorMessage\(res\.error, TRY_AGAIN\)/g)).toHaveLength(2);
  });

  it("the steps line is two sentences on the page and in the guide", () => {
    expect(page).toContain("The steps could not be checked just now. {s.error}");
    expect(guide).toContain("The steps could not be checked just now. {active.error}");
  });
});
