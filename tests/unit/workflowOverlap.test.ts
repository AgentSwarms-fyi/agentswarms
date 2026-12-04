// R596: a workflow's overlap setting decides what its schedule does while
// its last run is still going. `queue` was stored, offered in workflow files
// and the API, and read by nothing: the clock moved on and the start was
// refused as "already running", exactly as `skip` does. These drive the real
// scheduler pass against an in-memory database.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  seq: 0,
  /** Hide live runs from the next "which are running" read, as a run that
   *  begins between that read and the claim would be. */
  hideLiveOnce: false,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  type F = (r: Record<string, unknown>) => boolean;
  // `overlap.neq.queue,id.not.in.(a,b)`: the one PostgREST `or` the sweep sends.
  const orFilter = (expr: string): F => {
    const parts: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of expr) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    parts.push(cur);
    const preds = parts.map((p): F => {
      const m = p.match(/^(\w+)\.(not\.)?(eq|neq|in)\.(.*)$/);
      if (!m) throw new Error(`fake db cannot read or(${p})`);
      const [, col, not, op, raw] = m;
      const base: F =
        op === "in"
          ? (r) =>
              raw
                .replace(/^\(|\)$/g, "")
                .split(",")
                .includes(String(r[col]))
          : op === "eq"
            ? (r) => String(r[col]) === raw
            : (r) => String(r[col]) !== raw;
      return not ? (r) => !base(r) : base;
    });
    return (r) => preds.some((f) => f(r));
  };
  class Q {
    filters: F[] = [];
    op: "select" | "update" | "insert" = "select";
    patch: Record<string, unknown> = {};
    rows: Record<string, unknown>[] = [];
    orderBy: string | null = null;
    max: number | null = null;
    liveRead = false;
    constructor(public table: string) {}
    select() {
      return this;
    }
    eq(c: string, v: unknown) {
      if (this.table === "workflow_runs" && c === "state" && v === "running") this.liveRead = true;
      this.filters.push((r) => r[c] === v);
      return this;
    }
    neq(c: string, v: unknown) {
      this.filters.push((r) => r[c] !== v);
      return this;
    }
    lte(c: string, v: string) {
      this.filters.push((r) => typeof r[c] === "string" && (r[c] as string) <= v);
      return this;
    }
    is(c: string, v: null) {
      this.filters.push((r) => (r[c] ?? null) === v);
      return this;
    }
    in(c: string, vs: unknown[]) {
      this.filters.push((r) => vs.includes(r[c]));
      return this;
    }
    or(expr: string) {
      this.filters.push(orFilter(expr));
      return this;
    }
    order(c: string) {
      this.orderBy = c;
      return this;
    }
    limit(n: number) {
      this.max = n;
      return this;
    }
    update(p: Record<string, unknown>) {
      this.op = "update";
      this.patch = p;
      return this;
    }
    insert(r: Record<string, unknown> | Record<string, unknown>[]) {
      this.op = "insert";
      this.rows = Array.isArray(r) ? r : [r];
      return this;
    }
    exec(): Record<string, unknown>[] {
      const t = (db.tables[this.table] ??= []);
      if (this.op === "insert") {
        const made = this.rows.map((r) => ({ id: `row-${++db.seq}`, ...r }));
        t.push(...made);
        return made;
      }
      if (this.op === "select" && this.liveRead && db.hideLiveOnce) {
        db.hideLiveOnce = false;
        return [];
      }
      let hit = t.filter((r) => this.filters.every((f) => f(r)));
      if (this.op === "update") {
        for (const r of hit) Object.assign(r, this.patch);
        return hit;
      }
      if (this.orderBy) {
        const c = this.orderBy;
        hit = [...hit].sort((a, b) => String(a[c] ?? "").localeCompare(String(b[c] ?? "")));
      }
      // Copies, as a database returns: a later update must not reach back
      // into a row the caller already holds.
      const out = hit.map((r) => ({ ...r }));
      return this.max === null ? out : out.slice(0, this.max);
    }
    async maybeSingle() {
      return { data: this.exec()[0] ?? null, error: null };
    }
    async single() {
      const rows = this.exec();
      return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "none" } };
    }
    then(res: (v: unknown) => void, rej: (e: unknown) => void) {
      try {
        res({ data: this.exec(), error: null });
      } catch (e) {
        rej(e);
      }
    }
  }
  return { supabaseAdmin: { from: (t: string) => new Q(t) } };
});
vi.mock("@/utils/audit.server", () => ({ auditEvent: vi.fn() }));
// A step that never finishes: the run stays `running` until a test ends it.
vi.mock("@/utils/workflows/adapters.server", () => ({
  DETACHED: "detached",
  startNode: vi.fn(async () => ({ ok: true, targetRunId: "target-1" })),
  pollNode: vi.fn(async () => ({ done: false })),
}));

import { dueAction, WORKFLOW_OVERLAP_LABEL } from "@/lib/workflows";
import { processDueWorkflows } from "@/utils/workflows/run.server";

const PAST = "2026-12-04T08:00:00.000Z";
const graph = {
  nodes: [{ id: "n1", kind: "notify", label: "Say so", text: "hello" }],
  edges: [],
  params: [],
};

function workflow(id: string, overlap: "skip" | "queue", nextRunAt = PAST): Row {
  return {
    id,
    user_id: "u1",
    name: `Workflow ${id}`,
    description: null,
    graph,
    schedule: "hourly",
    cron_expr: null,
    timezone: null,
    params: [],
    overlap,
    notify_on: "never",
    timeout_minutes: 720,
    next_run_at: nextRunAt,
    is_active: true,
    last_run_at: null,
    last_run_status: null,
  };
}

const runsOf = (id: string) => (db.tables.workflow_runs ?? []).filter((r) => r.workflow_id === id);
const nextRunOf = (id: string) => db.tables.workflows.find((w) => w.id === id)!.next_run_at;
const liveRun = (id: string): Row => ({
  id: `live-${id}`,
  workflow_id: id,
  user_id: "u1",
  state: "running",
  graph,
  params: {},
  branches: {},
  started_at: new Date().toISOString(),
});

beforeEach(() => {
  db.tables = {};
  db.seq = 0;
  db.hideLiveOnce = false;
});
afterEach(() => {
  delete process.env.WORKFLOW_RUNS_PER_SWEEP;
});

describe("dueAction — what a due workflow does while its last run is going", () => {
  it("starts when nothing of it is running, whatever the setting", () => {
    expect(dueAction("skip", false)).toBe("start");
    expect(dueAction("queue", false)).toBe("start");
  });
  it("skip drops the start; queue waits for the run", () => {
    expect(dueAction("skip", true)).toBe("skip");
    expect(dueAction("queue", true)).toBe("wait");
  });
  it("an unknown value is read as the safe default, skip", () => {
    expect(dueAction("", true)).toBe("skip");
    expect(dueAction("QUEUE", true)).toBe("skip");
  });
  it("the editor's words for the two settings", () => {
    expect(WORKFLOW_OVERLAP_LABEL).toEqual({
      skip: "Skip that start",
      queue: "Start it once the run finishes",
    });
  });
});

describe("the scheduler pass honours the setting", () => {
  it("queue: while a run is going the clock is left alone and nothing starts", async () => {
    db.tables.workflows = [workflow("q", "queue")];
    db.tables.workflow_runs = [liveRun("q")];
    expect(await processDueWorkflows()).toBe(0);
    expect(nextRunOf("q")).toBe(PAST);
    expect(runsOf("q")).toHaveLength(1);
  });

  it("queue: the pass after the run ends starts the waiting one, and the clock moves on", async () => {
    db.tables.workflows = [workflow("q", "queue")];
    db.tables.workflow_runs = [liveRun("q")];
    await processDueWorkflows();
    db.tables.workflow_runs[0].state = "succeeded";
    expect(await processDueWorkflows()).toBe(1);
    const runs = runsOf("q");
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({ state: "running", trigger: "schedule" });
    expect(String(nextRunOf("q")) > new Date().toISOString()).toBe(true);
  });

  it("queue: several starts that come due while waiting become one run", async () => {
    db.tables.workflows = [workflow("q", "queue")];
    db.tables.workflow_runs = [liveRun("q")];
    for (let i = 0; i < 3; i++) await processDueWorkflows();
    db.tables.workflow_runs[0].state = "succeeded";
    await processDueWorkflows();
    await processDueWorkflows();
    expect(runsOf("q")).toHaveLength(2);
  });

  it("skip: the start is claimed and dropped — the clock moves on, no second run", async () => {
    db.tables.workflows = [workflow("s", "skip")];
    db.tables.workflow_runs = [liveRun("s")];
    expect(await processDueWorkflows()).toBe(0);
    expect(String(nextRunOf("s")) > new Date().toISOString()).toBe(true);
    expect(runsOf("s")).toHaveLength(1);
  });

  it("nothing running: either setting starts it", async () => {
    db.tables.workflows = [workflow("q", "queue"), workflow("s", "skip")];
    expect(await processDueWorkflows()).toBe(2);
    expect(runsOf("q")).toHaveLength(1);
    expect(runsOf("s")).toHaveLength(1);
  });

  it("queue: a run that began after the check puts the clock back, so the start still waits", async () => {
    db.tables.workflows = [workflow("q", "queue")];
    db.tables.workflow_runs = [liveRun("q")];
    db.hideLiveOnce = true;
    expect(await processDueWorkflows()).toBe(0);
    expect(nextRunOf("q")).toBe(PAST);
    db.tables.workflow_runs[0].state = "succeeded";
    expect(await processDueWorkflows()).toBe(1);
  });

  it("skip: the same race drops the start, as skip says", async () => {
    db.tables.workflows = [workflow("s", "skip")];
    db.tables.workflow_runs = [liveRun("s")];
    db.hideLiveOnce = true;
    await processDueWorkflows();
    expect(nextRunOf("s")).not.toBe(PAST);
  });

  it("a waiting workflow does not take the place of one that can start", async () => {
    process.env.WORKFLOW_RUNS_PER_SWEEP = "1";
    // The waiting one is due earlier, so it would be first in line.
    db.tables.workflows = [
      workflow("q", "queue", "2026-12-04T07:00:00.000Z"),
      workflow("s", "skip", "2026-12-04T07:30:00.000Z"),
    ];
    db.tables.workflow_runs = [liveRun("q")];
    expect(await processDueWorkflows()).toBe(1);
    expect(runsOf("s")).toHaveLength(1);
    expect(nextRunOf("q")).toBe("2026-12-04T07:00:00.000Z");
  });
});

describe("the editor offers it", () => {
  const src = readFileSync(
    path.resolve(__dirname, "../../src/routes/_authenticated/workflows.tsx"),
    "utf8",
  );
  it("a scheduled workflow's settings carry the choice, saved with the rest", () => {
    expect(src).toContain("If the last run is still going when it is due");
    expect(src).toContain('<SelectItem value="queue">{WORKFLOW_OVERLAP_LABEL.queue}</SelectItem>');
    expect(src).toContain('{settings.schedule !== "manual" ? (');
    expect(src).toContain('overlap: settings.overlap as "skip" | "queue",');
  });
});
