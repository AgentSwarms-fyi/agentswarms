// Starting a workflow when a change feed has new rows (SQL round 4).
//
// The sweep claims a due workflow by moving its next check (so two replicas
// cannot both start a run from one look), looks at the owner's feed, and
// starts a run only when changes are waiting; every look is noted on the
// workflow so "why did it not start?" has an answer. The workflow SQL step
// gets the Query tab's limits, so a scheduled write is not cut at 60 s.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workflows: [] as Record<string, unknown>[],
  feed: { id: "f-1", schema_name: "sales", table_name: "orders" } as Record<string, unknown> | null,
  claimWins: true,
  updates: [] as Record<string, unknown>[],
  started: [] as { id: string; trigger: string; detail: unknown }[],
  waiting: 3,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (table: string) => {
    let update: Record<string, unknown> | null = null;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "not", "order", "limit", "or", "lte"]) b[m] = () => b;
    b.update = (patch: Record<string, unknown>) => {
      update = patch;
      db.updates.push(patch);
      return b;
    };
    b.maybeSingle = () =>
      Promise.resolve({ data: table === "lakehouse_change_feeds" ? db.feed : null, error: null });
    b.then = (res: (v: unknown) => unknown) => {
      if (table === "workflows" && !update)
        return Promise.resolve({ data: db.workflows, error: null }).then(res);
      if (update && "feed_next_check_at" in update) {
        return Promise.resolve({ data: db.claimWins ? [{ id: "w" }] : [], error: null }).then(res);
      }
      return Promise.resolve({ data: null, error: null }).then(res);
    };
    return b;
  };
  return { supabaseAdmin: { from: (t: string) => chain(t) } };
});

vi.mock("@/utils/lakehouse/core.server", () => ({
  lakehouseConnection: async () => ({
    run: async () => ({ getRows: () => [[db.waiting]] }),
    closeSync: () => undefined,
  }),
}));
vi.mock("@/utils/lakehouse/changeFeeds.server", () => ({
  feedPosition: async () => 120,
  tableSince: async () => 100,
  latestSnapshot: async () => 140,
  readerSql: () => "reader",
}));
vi.mock("@/utils/workflows/run.server", () => ({
  startWorkflowRun: async (
    w: { id: string },
    trigger: string,
    opts: { triggerDetail: unknown },
  ) => {
    db.started.push({ id: w.id, trigger, detail: opts.triggerDetail });
    return { ok: true, runId: "run-1" };
  },
}));

const { processFeedTriggeredWorkflows } = await import("@/utils/workflows/feedTriggers.server");
const { feedTriggerOf, nextFeedCheckAt } = await import("@/lib/workflowFeeds");

const WF = {
  id: "w-1",
  user_id: "u-1",
  name: "copy orders",
  is_active: true,
  feed_trigger: { feed: "orders_feed", everyMinutes: 5 },
  feed_next_check_at: null,
};

beforeEach(() => {
  db.workflows = [WF];
  db.feed = { id: "f-1", schema_name: "sales", table_name: "orders" };
  db.claimWins = true;
  db.updates = [];
  db.started = [];
  db.waiting = 3;
});

describe("the sweep", () => {
  it("starts a run when the feed has changes waiting, and notes it", async () => {
    expect(await processFeedTriggeredWorkflows()).toBe(1);
    expect(db.started).toEqual([
      {
        id: "w-1",
        trigger: "change_feed",
        detail: { feed: "orders_feed", waiting: 3, position: 120, latest: 140 },
      },
    ]);
    const note = db.updates.find((u) => "feed_last" in u)?.feed_last as Record<string, unknown>;
    expect(note).toMatchObject({ waiting: 3, started: true, run_id: "run-1" });
  });

  it("starts nothing when the feed is empty, and says so", async () => {
    db.waiting = 0;
    expect(await processFeedTriggeredWorkflows()).toBe(0);
    expect(db.started).toEqual([]);
    const note = db.updates.find((u) => "feed_last" in u)?.feed_last as Record<string, unknown>;
    expect(note).toMatchObject({ waiting: 0, started: false, reason: "Nothing new in the feed." });
  });

  it("does nothing when another replica claimed the check first", async () => {
    db.claimWins = false;
    expect(await processFeedTriggeredWorkflows()).toBe(0);
    expect(db.started).toEqual([]);
    expect(db.updates.some((u) => "feed_last" in u)).toBe(false);
  });

  it("says when the feed is gone instead of starting", async () => {
    db.feed = null;
    expect(await processFeedTriggeredWorkflows()).toBe(0);
    const note = db.updates.find((u) => "feed_last" in u)?.feed_last as Record<string, unknown>;
    expect(note).toMatchObject({
      started: false,
      reason: 'There is no change feed named "orders_feed" any more.',
    });
  });

  it("moves the next check by the trigger's minutes", () => {
    expect(nextFeedCheckAt({ feed: "f", everyMinutes: 5 }, new Date("2026-12-13T10:00:00Z"))).toBe(
      "2026-12-13T10:05:00.000Z",
    );
  });
});

describe("the trigger", () => {
  it("reads only a well-formed one", () => {
    expect(feedTriggerOf({ feed: "orders_feed", everyMinutes: 5 })).toEqual({
      feed: "orders_feed",
      everyMinutes: 5,
    });
    for (const bad of [
      null,
      {},
      { feed: "Orders", everyMinutes: 5 },
      { feed: "f", everyMinutes: 0 },
      { feed: "f", everyMinutes: 2000 },
    ]) {
      expect(feedTriggerOf(bad)).toBeNull();
    }
  });
});

describe("the wiring", () => {
  it("rides the scheduler pass after the due schedules", () => {
    const pass = readFileSync("src/utils/bi/refresh.server.ts", "utf8");
    const due = pass.indexOf("m.processDueWorkflows(force)");
    const feeds = pass.indexOf("m.processFeedTriggeredWorkflows(force)");
    expect(due).toBeGreaterThan(-1);
    expect(feeds).toBeGreaterThan(due);
  });

  it("gives the workflow SQL step the Query tab's limits", () => {
    const adapters = readFileSync("src/utils/workflows/adapters.server.ts", "utf8");
    expect(adapters).toContain("? resources.lakehouseQueryTimeoutSeconds");
    expect(adapters).toContain(": resources.lakehouseWriteTimeoutSeconds;");
    expect(adapters).toContain("timeoutMs: limitSeconds * 1000,");
  });

  // FOUND IN THE UI TEST: a CALL step recorded "kind=dml row_count=1" only.
  it("records what a procedure called by the SQL step did", () => {
    const adapters = readFileSync("src/utils/workflows/adapters.server.ts", "utf8");
    expect(adapters).toMatch(
      /\.\.\.\(res\.procedure[\s\S]{0,120}procedure: `\$\{res\.procedure\.name\}\(\)`,\s*steps: procedureStepsInWords\(res\.procedure\.steps\)/,
    );
  });

  // FOUND IN THE UI TEST (SQL round 6): a CREATE TABLE AS of 2 rows recorded
  // row_count=1, the one row its count comes back in.
  it("records what a write wrote, not the one row its count comes back in", () => {
    const adapters = readFileSync("src/utils/workflows/adapters.server.ts", "utf8");
    expect(adapters).toContain(
      'const written = res.kind === "select" ? NaN : Number(res.rows[0]?.[0] ?? NaN);',
    );
    expect(adapters).toMatch(
      /res\.kind === "select"\s*\?\s*\{ row_count: res\.row_count \}\s*:\s*Number\.isFinite\(written\)\s*\?\s*\{ rows_written: written \}/,
    );
  });

  it("records the new trigger in the database", () => {
    const m = readFileSync(
      "supabase/migrations/20261226000000_workflow_change_feed_triggers.sql",
      "utf8",
    );
    expect(m).toContain(
      "CHECK (trigger IN ('manual', 'schedule', 'api', 'workflow', 'rerun', 'alert', 'change_feed'))",
    );
    expect(m).toContain("alert_trigger, feed_trigger");
  });
});

describe("how a run it started is labelled (found in the UI test)", () => {
  it("says a change feed started it, not a person", async () => {
    const { normalizeTrigger, TRIGGER_LABEL } = await import("@/lib/runs");
    expect(normalizeTrigger("change_feed")).toBe("change_feed");
    expect(TRIGGER_LABEL[normalizeTrigger("change_feed")!]).toBe("On new rows in a change feed");
    expect(normalizeTrigger("manual")).toBe("manual");
  });
});
