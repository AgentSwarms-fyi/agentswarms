// R576: what an open dashboard asks every minute, read for real against a fake
// client: the newest result, and the schedule only while it is on.
import { describe, expect, it, vi } from "vitest";

type Resp = { data: unknown; error: { message: string } | null };
const admin = vi.hoisted(() => ({
  responses: {} as Record<string, Resp>,
  calls: [] as { table: string; ops: string[] }[],
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const call = { table, ops: [] as string[] };
      admin.calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) {
        b[m] = (...args: unknown[]) => {
          call.ops.push(`${m}(${args.map((a) => JSON.stringify(a)).join(",")})`);
          return b;
        };
      }
      b.maybeSingle = () => Promise.resolve(admin.responses[table] ?? { data: null, error: null });
      return b;
    },
  },
}));

const { dashboardDataStamp } = await import("@/utils/bi/dataStamp.server");

const SCHEDULE = {
  enabled: true,
  cadence: "5min",
  at_hour: 6,
  weekday: 1,
  next_run_at: "2026-12-01T10:15:00+00:00",
};

describe("a dashboard's data stamp", () => {
  it("is its newest result and its schedule", async () => {
    admin.calls = [];
    admin.responses = {
      bi_widget_results: { data: { refreshed_at: "2026-12-01T10:10:02+00:00" }, error: null },
      bi_schedules: { data: SCHEDULE, error: null },
    };
    const s = await dashboardDataStamp("d1", "2026-12-01T10:10:03+00:00");
    expect(s).toEqual({
      data_at: "2026-12-01T10:10:02+00:00",
      doc_at: "2026-12-01T10:10:03+00:00",
      schedule: {
        cadence: "5min",
        at_hour: 6,
        weekday: 1,
        next_run_at: "2026-12-01T10:15:00+00:00",
      },
    });
    // One row: the newest, of this dashboard.
    const results = admin.calls.find((c) => c.table === "bi_widget_results")!;
    expect(results.ops).toEqual([
      'select("refreshed_at")',
      'eq("dashboard_id","d1")',
      'order("refreshed_at",{"ascending":false})',
      "limit(1)",
    ]);
  });

  it("has no schedule while the schedule is off, and no time before a refresh", async () => {
    admin.responses = {
      bi_widget_results: { data: null, error: null },
      bi_schedules: { data: { ...SCHEDULE, enabled: false }, error: null },
    };
    const s = await dashboardDataStamp("d1", null);
    expect(s).toEqual({ data_at: null, doc_at: null, schedule: null });
  });

  it("fails rather than say the data never changed", async () => {
    admin.responses = {
      bi_widget_results: { data: null, error: { message: "connection reset" } },
    };
    await expect(dashboardDataStamp("d1", null)).rejects.toThrow("connection reset");
  });
});
