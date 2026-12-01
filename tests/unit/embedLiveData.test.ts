// R576: an embedded dashboard (/embed/bi/<key>) takes new data while open.
//
// Before, the key-based embed loaded once and never again, however often the
// dashboard refreshed behind it. It now asks /api/embed when the data last
// changed ("stamp") and resolves again, quietly, only when it has. Two things
// would make that worse than not updating at all, and these tests pin both:
// - every minute's reload counted as another view, inflating usage; and
// - the checks and reloads shared the key's one resolve budget (60 a minute),
//   so an embed left open on a wall of screens turned new visitors away.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));

const state = vi.hoisted(() => ({
  keyRow: {
    id: "key-1",
    user_id: "owner",
    resource_type: "bi_dashboard",
    resource_id: "dash-1",
    allow_ai: false,
  } as Record<string, unknown>,
  dash: {
    id: "dash-1",
    user_id: "owner",
    updated_at: "2026-12-01T13:00:00+00:00",
    name: "Live readings",
    description: null,
    widgets: [],
    layout: [],
    pages: [],
    filters: [],
    theme: null,
    ai_model: null,
  } as Record<string, unknown> | null,
  decision: { kind: "open" } as { kind: string; message?: string },
  limited: false,
  buckets: [] as [string, number][],
  rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  touch: vi.fn(),
  stamp: vi.fn(async (id: string, docAt: string | null) => ({
    data_at: "2026-12-01T13:20:34+00:00",
    doc_at: docAt,
    schedule: { cadence: "5min", at_hour: 6, weekday: 1, next_run_at: "2026-12-01T13:25:00Z" },
    _for: id,
  })),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: state.dash, error: null });
      return chain;
    },
    rpc: state.rpc,
  },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock("@/utils/embed.server", () => ({
  validateEmbedKey: async () => ({ ok: true, row: state.keyRow }),
  touchEmbedKey: state.touch,
}));
vi.mock("@/utils/rateLimit.server", () => ({
  rateLimitedGlobal: async (bucket: string, perMinute: number) => {
    state.buckets.push([bucket, perMinute]);
    return state.limited;
  },
}));
vi.mock("@/utils/embedViewer.server", () => ({
  decideViewerScope: async () => state.decision,
}));
vi.mock("@/utils/bi/dataStamp.server", () => ({ dashboardDataStamp: state.stamp }));
vi.mock("@/utils/bi/results.server", () => ({
  hydrateDashboardAdmin: async (_id: string, d: Record<string, unknown>) => d,
}));

type Post = (ctx: { request: Request }) => Promise<Response>;
let POST: Post;

async function call(body: Record<string, unknown>) {
  if (!POST) {
    const { Route } = (await import("@/routes/api/embed")) as unknown as {
      Route: { options: { server: { handlers: { POST: Post } } } };
    };
    POST = Route.options.server.handlers.POST;
  }
  const res = await POST({
    request: new Request("http://app.test/api/embed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "pk_embed_test", parentOrigin: "https://host.test", ...body }),
    }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  state.keyRow = {
    id: "key-1",
    user_id: "owner",
    resource_type: "bi_dashboard",
    resource_id: "dash-1",
    allow_ai: false,
  };
  state.dash = {
    id: "dash-1",
    user_id: "owner",
    updated_at: "2026-12-01T13:00:00+00:00",
    name: "Live readings",
    description: null,
    widgets: [],
    layout: [],
    pages: [],
    filters: [],
    theme: null,
    ai_model: null,
  };
  state.decision = { kind: "open" };
  state.limited = false;
  state.buckets = [];
  state.rpc.mockClear();
  state.touch.mockClear();
  state.stamp.mockClear();
});

describe("stamp: when an embedded dashboard's data last changed", () => {
  it("answers with the dashboard's stamp, its document time included", async () => {
    const r = await call({ action: "stamp" });
    expect(r.status).toBe(200);
    expect(state.stamp).toHaveBeenCalledWith("dash-1", "2026-12-01T13:00:00+00:00");
    expect(r.body.stamp).toMatchObject({
      data_at: "2026-12-01T13:20:34+00:00",
      schedule: { cadence: "5min" },
    });
  });

  it("counts no view and touches no key", async () => {
    await call({ action: "stamp" });
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.touch).not.toHaveBeenCalled();
  });

  it("is for dashboards only", async () => {
    state.keyRow = { ...state.keyRow, resource_type: "agent" };
    const r = await call({ action: "stamp" });
    expect(r.status).toBe(400);
    expect(state.stamp).not.toHaveBeenCalled();
  });

  it("refuses a dashboard that is gone or no longer the key owner's", async () => {
    state.dash = null;
    expect((await call({ action: "stamp" })).status).toBe(404);
    state.dash = { id: "dash-1", user_id: "someone-else", updated_at: null };
    expect((await call({ action: "stamp" })).status).toBe(404);
    expect(state.stamp).not.toHaveBeenCalled();
  });

  it("refuses a viewer the dashboard refuses, as resolve does", async () => {
    state.decision = { kind: "refused", message: "This embed requires a signed viewer token." };
    const r = await call({ action: "stamp" });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("This embed requires a signed viewer token.");
    expect(state.stamp).not.toHaveBeenCalled();
  });
});

describe("a quiet resolve is the same view", () => {
  it("a first load counts a view and touches the key", async () => {
    const r = await call({ action: "resolve" });
    expect(r.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith("bi_touch_view", { _dashboard_id: "dash-1" });
    expect(state.touch).toHaveBeenCalledTimes(1);
  });

  it("a reload for new data does neither, and returns the same payload", async () => {
    const loud = await call({ action: "resolve" });
    state.rpc.mockClear();
    state.touch.mockClear();
    const quiet = await call({ action: "resolve", quiet: true });
    expect(quiet.status).toBe(200);
    expect(quiet.body).toEqual(loud.body);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.touch).not.toHaveBeenCalled();
  });

  it("only true is quiet", async () => {
    await call({ action: "resolve", quiet: "yes" });
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("rate limits", () => {
  it("checks and reloads draw on their own buckets, never on first loads'", async () => {
    await call({ action: "resolve" });
    await call({ action: "resolve", quiet: true });
    await call({ action: "stamp" });
    await call({ action: "ask", question: "?" }).catch(() => {});
    expect(state.buckets).toEqual([
      ["resolve:pk_embed_test", 60],
      ["refetch:pk_embed_test", 60],
      ["stamp:pk_embed_test", 600],
      ["ask:pk_embed_test", 10],
    ]);
  });

  it("a quiet flag on another action is no way round its bucket", async () => {
    await call({ action: "ask", question: "?", quiet: true }).catch(() => {});
    await call({ action: "stamp", quiet: true });
    expect(state.buckets).toEqual([
      ["ask:pk_embed_test", 10],
      ["stamp:pk_embed_test", 600],
    ]);
  });

  it("a stamp over its limit is refused before anything is read", async () => {
    state.limited = true;
    const r = await call({ action: "stamp" });
    expect(r.status).toBe(429);
    expect(state.stamp).not.toHaveBeenCalled();
  });

  it("still refuses an action it does not know", async () => {
    expect((await call({ action: "export" })).status).toBe(400);
    expect(state.buckets).toEqual([]);
  });
});

describe("the embed page", () => {
  const page = readFileSync("src/routes/embed.bi.$key.tsx", "utf8");

  it("asks while open, and reloads quietly only when the data or the dashboard moved", () => {
    expect(page).toContain("useDataPoll(pullNewData, cfg !== null && stoppedReason === null);");
    expect(page).toContain("const res = await embedStamp(key, isPreview, vt);");
    expect(page).toMatch(
      /if \(!docMoved && !hasNewerData\(res\.stamp\.data_at, shownWidgets\)\) return;\s*const next = await resolveEmbed\(key, isPreview, vt, true\);/,
    );
    // The viewer's filters stay: a reload sets the dashboard, not the filters.
    const pull = page.slice(page.indexOf("const pullNewData"), page.indexOf("useDataPoll("));
    expect(pull).not.toContain("setFilterState");
  });

  it("sends quiet only when asked", () => {
    const client = readFileSync("src/lib/embedClient.ts", "utf8");
    expect(client).toContain("...(quiet ? { quiet: true } : {}),");
  });
});

// Found on 8080: a view left open after its link was switched off kept
// naming a schedule that no longer reached it, and never said it had stopped.
// For a key embed it was worse: every refused check is audited against the
// owner's key, so a screen left open would log a denial each minute, forever.
describe("an embed refused for good while open", () => {
  const reply = (status: number, body: Record<string, unknown>) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );

  it("reads 403 and 404 as for good, anything else as for now", async () => {
    const { refusedForGood } = await import("@/lib/biLiveData");
    expect(refusedForGood(403)).toBe(true);
    expect(refusedForGood(404)).toBe(true);
    for (const s of [0, 400, 401, 408, 429, 500, 502, 503]) expect(refusedForGood(s)).toBe(false);
  });

  it("the check says why, and whether to ask again", async () => {
    vi.stubGlobal("document", { referrer: "" });
    const { embedStamp } = await import("@/lib/embedClient");
    try {
      reply(403, { error: "This embed has been disabled by its owner." });
      expect(await embedStamp("emk_x", false)).toEqual({
        ok: false,
        error: "This embed has been disabled by its owner.",
        gone: true,
      });
      reply(404, { error: "The embedded dashboard no longer exists." });
      expect(await embedStamp("emk_x", false)).toMatchObject({ ok: false, gone: true });
      reply(429, { error: "Rate limited — please slow down." });
      expect(await embedStamp("emk_x", false)).toMatchObject({ ok: false, gone: false });
      reply(503, {});
      expect(await embedStamp("emk_x", false)).toEqual({
        ok: false,
        error: "Embed error (503)",
        gone: false,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the page keeps what it shows, says why, and stops asking", () => {
    const page = readFileSync("src/routes/embed.bi.$key.tsx", "utf8");
    expect(page).toMatch(
      /if \(!res\.ok\) \{\s*if \(res\.gone\) setStoppedReason\(res\.error\);\s*return;\s*\}/,
    );
    expect(page).toContain(
      '{stoppedReason && <BiStoppedUpdating className="mb-3" reason={stoppedReason} />}',
    );
    // Nothing shown is cleared: the dashboard stays as it was.
    const pull = page.slice(page.indexOf("const pullNewData"), page.indexOf("useDataPoll("));
    expect(pull).not.toMatch(/setCfg\(null\)|setError\(/);
  });
});
