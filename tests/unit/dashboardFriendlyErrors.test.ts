// The dashboard never shows a raw server or database error.
//
// FOUND FROM THE UI. Two places on /dashboard showed text written for a
// developer:
//   - a health chip that could not be read ("? open data incidents — could
//     not be read") had the database's message as its tooltip:
//     `relation "public.data_incidents" does not exist`,
//     `permission denied for table sql_models`, `TypeError: Failed to fetch`;
//   - the Spend & usage panel showed whatever dashboardOverview threw: the
//     database's message when the trace read failed ("canceling statement due
//     to statement timeout"), the auth client's text in brackets when the
//     caller could not be checked ("(fetch failed)"), or the browser's own
//     "Failed to fetch".
// The server's worded refusals ("Organisation-wide figures are available to
// superadmins only.") are meant to be read, and still are.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHECK_UNREAD_TEXT, checkErrorText } from "@/lib/dashboardStatus";
import { KIND_TEXT } from "@/lib/userError";
import { CALLER_CHECK_FAILED, callerFailure } from "@/utils/callerLookup.server";
import { SPEND_UNREAD_TEXT } from "@/utils/dashboard/scope";

// ── dashboardOverview, run for real against a stub database ──────────────────

const db = vi.hoisted(() => ({
  user: { data: { user: { id: "u-1" } }, error: null } as { data: unknown; error: unknown },
  traces: { data: [] as unknown[] | null, error: null as unknown },
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler: (h: (a: { data: unknown }) => unknown) => (opts: { data: unknown }) =>
        h({ data: validate(opts.data) }),
    };
    return b;
  },
}));

vi.mock("@/integrations/supabase/client.server", () => {
  /** A query builder for `table` that answers like PostgREST would. */
  const query = (table: string) => {
    const reply = () =>
      table === "execution_traces"
        ? db.traces
        : { data: table === "user_roles" ? null : [], error: null };
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gte", "lt", "order"]) q[m] = () => q;
    q.range = async () => reply();
    q.maybeSingle = async () => reply();
    q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(reply()).then(ok, bad);
    return q;
  };
  return {
    supabaseAdmin: {
      auth: {
        getUser: async () => db.user,
        admin: { listUsers: async () => ({ data: { users: [] } }) },
      },
      from: query,
    },
  };
});

const { dashboardOverview } = await import("@/utils/dashboard.functions");
const overview = (scope: string) =>
  (dashboardOverview as unknown as (o: { data: unknown }) => Promise<unknown>)({
    data: { access_token: "t", scope, range: "30d" },
  });

beforeEach(() => {
  db.user = { data: { user: { id: "u-1" } }, error: null };
  db.traces = { data: [], error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Spend & usage: the server says what failed in words", () => {
  it("a trace read the database refused is said plainly, and logged", async () => {
    db.traces = {
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    };
    const err = await overview("mine").catch((e: Error) => e);
    expect((err as Error).message).toBe(SPEND_UNREAD_TEXT);
    expect((err as Error).message).not.toMatch(/statement timeout/);
    expect(console.error).toHaveBeenCalled();
  });

  it("a caller check that failed carries no auth-client text", async () => {
    db.user = { data: { user: null }, error: new Error("fetch failed") };
    const err = await overview("mine").catch((e: Error) => e);
    expect((err as Error).message).toBe(CALLER_CHECK_FAILED);
    expect((err as Error).message).not.toContain("fetch failed");
  });

  it("still words its own refusals for the reader", async () => {
    const err = await overview("org").catch((e: Error) => e);
    expect((err as Error).message).toBe(
      "Organisation-wide figures are available to superadmins only.",
    );
  });

  it("still answers when nothing failed", async () => {
    const res = (await overview("mine")) as { totals: { runs: number } };
    expect(res.totals.runs).toBe(0);
  });
});

describe("callerFailure", () => {
  it("keeps the reason in the server log, out of the message", () => {
    const msg = callerFailure(new Error("Request rate limit reached"), "Unauthorized");
    expect(msg).toBe(CALLER_CHECK_FAILED);
    expect(console.error).toHaveBeenCalledWith(
      "Caller lookup failed:",
      "Request rate limit reached",
    );
  });
});

describe("a health chip that could not be read says why in words", () => {
  it("names what it can, and never the database's text", () => {
    expect(
      checkErrorText({ code: "42P01", message: 'relation "public.data_incidents" does not exist' }),
    ).toBe(KIND_TEXT.notSetUp);
    expect(
      checkErrorText({ code: "42501", message: "permission denied for table sql_models" }),
    ).toBe(KIND_TEXT.permission);
    expect(checkErrorText({ message: "TypeError: Failed to fetch" })).toBe(KIND_TEXT.offline);
    expect(checkErrorText({ code: "PGRST116", message: "JSON object requested" })).toBe(
      CHECK_UNREAD_TEXT,
    );
  });
});

describe("the wiring", () => {
  const page = readFileSync("src/routes/_authenticated/dashboard.tsx", "utf8");
  const panel = readFileSync("src/components/dashboard/SpendPanel.tsx", "utf8");

  it("the page puts words on the chips, not the database's message", () => {
    expect(page).toContain("checkErrorText(reads[k].error)");
    expect(page).not.toMatch(/reads\[k\]\.error\.message/);
  });

  it("the panel shows userErrorMessage, not the error's own text", () => {
    expect(panel).toContain("setError(userErrorMessage(e, SPEND_UNREAD_TEXT))");
    expect(panel).not.toMatch(/setError\(\(e as Error\)\.message\)/);
  });
});
