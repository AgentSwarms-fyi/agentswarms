// R564: scheduled work runs once a minute, and never because a page asked.
//
// - The notification bell POSTed /api/bi/cron on every full page load with the
//   user's token, and the route ran a whole pass of every tenant's scheduled
//   work inside that request (4.5 s measured on the 8080 stack), on whichever
//   replica served it, including the web replicas the deployment templates
//   turn the scheduler off on. The answer gave the user the fleet's counts and
//   every failed step's error.
// - The lease stopped two passes overlapping but not one following another:
//   after one worker was restarted on 8080, passes began twice a minute.
//
// The fleet is simulated against the real lease code (one module instance per
// runner, so one holder each) over the in-memory PostgREST stand-in.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakePostgrest, type FakeDb } from "../fixtures/fakePostgrest";

const h = vi.hoisted(() => ({
  db: null as FakeDb | null,
  getUser: null as unknown as (t: string) => Promise<unknown>,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (name: string) => h.db!.client.from(name),
    auth: { getUser: (t: string) => h.getUser(t) },
  },
}));

type Lock = typeof import("@/utils/cronLock.server");

async function freshRunner(): Promise<Lock> {
  vi.resetModules();
  return import("@/utils/cronLock.server");
}

const T0 = Date.parse("2026-11-29T17:00:00.000Z");

type Start = { at: number; runner: number; forced: boolean };

/**
 * Each runner ticks every minute at its offset; the operator's cron (its own
 * runner) fires at `cronAt`. A pass that starts holds the lease for `passMs`,
 * then releases it as runCronPass does.
 */
async function fleet(opts: {
  offsets: number[];
  passMs: number;
  minutes: number;
  cronAt?: number[];
}): Promise<Start[]> {
  h.db = fakePostgrest({
    cron_locks: [
      {
        name: "scheduler",
        locked_until: null,
        holder: null,
        updated_at: new Date(T0 - 3_600_000).toISOString(),
      },
    ],
  });
  const runners: Lock[] = [];
  for (let i = 0; i <= opts.offsets.length; i++) runners.push(await freshRunner());
  const cronRunner = opts.offsets.length;
  type Ev = { at: number; kind: "tick" | "cron" | "end"; runner: number; began?: number };
  const events: Ev[] = [];
  opts.offsets.forEach((o, runner) => {
    for (let m = 0; m < opts.minutes; m++) {
      events.push({ at: T0 + o + m * 60_000, kind: "tick", runner });
    }
  });
  for (const at of opts.cronAt ?? [])
    events.push({ at: T0 + at, kind: "cron", runner: cronRunner });
  const starts: Start[] = [];
  while (events.length) {
    // A pass that ends at the same moment as a tick has released first.
    events.sort((a, b) => a.at - b.at || (a.kind === "end" ? -1 : b.kind === "end" ? 1 : 0));
    const e = events.shift()!;
    vi.setSystemTime(e.at);
    const lock = runners[e.runner];
    if (e.kind === "end") {
      await lock.releaseCronLease("scheduler", { passBegan: e.began });
      continue;
    }
    const forced = e.kind === "cron";
    const claim = await lock.claimCronLease("scheduler", undefined, { force: forced });
    if (claim === "held") {
      starts.push({ at: e.at - T0, runner: e.runner, forced });
      events.push({ at: e.at + opts.passMs, kind: "end", runner: e.runner, began: e.at });
    }
  }
  return starts;
}

const gaps = (s: Start[]) => s.slice(1).map((x, i) => x.at - s[i].at);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("one pass a minute for the whole fleet (R564)", () => {
  it("eight workers ticking a fraction of a second apart, on a fast database: one pass a minute, not eight", async () => {
    const starts = await fleet({
      offsets: [0, 150, 300, 450, 600, 750, 900, 1050],
      passMs: 100,
      minutes: 10,
    });
    expect(starts).toHaveLength(10);
    const { SCHEDULER_PASS_SPACING_MS } = await import("@/utils/cronLock.server");
    expect(Math.min(...gaps(starts))).toBeGreaterThanOrEqual(SCHEDULER_PASS_SPACING_MS);
  });

  it("a worker restarted 18 s off the others, as measured on 8080: still one a minute, not two", async () => {
    const starts = await fleet({ offsets: [0, 0, 0, 18_300], passMs: 4_500, minutes: 10 });
    expect(starts).toHaveLength(10);
  });

  it("two instances half a minute apart: one a minute between them", async () => {
    const starts = await fleet({ offsets: [5_000, 35_000], passMs: 2_000, minutes: 10 });
    expect(starts).toHaveLength(10);
  });

  it("counts from when a pass BEGAN: a 30 s pass does not push the next minute's out", async () => {
    const starts = await fleet({ offsets: [0], passMs: 30_000, minutes: 10 });
    expect(starts.map((s) => s.at)).toEqual([...Array(10).keys()].map((m) => m * 60_000));
  });

  it("a pass longer than the spacing: the next starts at the first tick after it ends", async () => {
    const starts = await fleet({ offsets: [0, 30_000], passMs: 55_000, minutes: 4 });
    // Each pass ends 55 s in, past its 50 s, so it opens at once; runner 1's
    // ticks, 30 s into each minute, always find one running.
    expect(starts.map((s) => s.at)).toEqual([0, 60_000, 120_000, 180_000]);
  });

  it("while a pass runs, nobody starts another (as before)", async () => {
    const starts = await fleet({ offsets: [0, 2_000], passMs: 5_000, minutes: 5 });
    expect(starts.every((s) => s.runner === 0)).toBe(true);
    expect(starts).toHaveLength(5);
  });

  it("the operator's cron may start a pass sooner, never during one", async () => {
    const starts = await fleet({
      offsets: [0],
      passMs: 1_000,
      minutes: 3,
      cronAt: [500, 20_000],
    });
    // 500: runner 0's pass still holds the lease. 20 s: released, too soon for
    // a tick, not for the cron. The next ordinary pass counts from 20 s.
    expect(starts.map((s) => [s.at, s.forced])).toEqual([
      [0, false],
      [20_000, true],
      [120_000, false],
    ]);
  });

  it("a released lease has no holder, and stays closed until 50 s after the pass began", async () => {
    await fleet({ offsets: [0], passMs: 10_000, minutes: 1 });
    const row = h.db!.tables.cron_locks[0];
    expect(row.holder).toBeNull();
    expect(row.locked_until).toBe(new Date(T0 + 50_000).toISOString());
  });

  it("…and opens at once when the pass outlasted that", async () => {
    await fleet({ offsets: [0], passMs: 70_000, minutes: 1 });
    expect(h.db!.tables.cron_locks[0].locked_until).toBeNull();
  });

  it("the pass claims with its force and releases with when it began", () => {
    const src = readFileSync("src/utils/bi/refresh.server.ts", "utf8");
    const pass = src.slice(
      src.indexOf("export async function runCronPass("),
      src.indexOf("// ── In-process scheduler"),
    );
    expect(pass).toMatch(
      /const began = Date\.now\(\);\s*const claim = await claimCronLease\("scheduler", undefined, \{ force \}\);/,
    );
    expect(pass).toContain('await releaseCronLease("scheduler", { passBegan: began });');
  });
});

describe("/api/bi/cron runs a pass only for the scheduler (R564)", () => {
  const run = vi.fn();
  const ensure = vi.fn();
  let handler: (a: { request: Request }) => Promise<Response>;
  const saved = {
    cron: process.env.BI_CRON_TOKEN,
    boot: process.env.AGENTSWARMS_BOOT_TOKEN,
  };

  beforeEach(async () => {
    vi.resetModules();
    vi.doMock("@tanstack/react-router", () => ({
      createFileRoute: () => (options: unknown) => ({ options }),
    }));
    vi.doMock("@/utils/bi/refresh.server", () => ({ ensureScheduler: ensure, runCronPass: run }));
    run.mockReset();
    ensure.mockReset();
    run.mockResolvedValue({
      ran: true,
      errors: ["etl-schedules: connect ECONNREFUSED"],
      etl_runs: 3,
    });
    h.getUser = async (t: string) => ({
      data: { user: t === "a-user-session" ? { id: "u1" } : null },
      error: null,
    });
    process.env.BI_CRON_TOKEN = "c".repeat(64);
    process.env.AGENTSWARMS_BOOT_TOKEN = "b".repeat(64);
    const mod = (await import("@/routes/api/bi.cron")) as unknown as {
      Route: { options: { server: { handlers: { POST: typeof handler } } } };
    };
    handler = mod.Route.options.server.handlers.POST;
  });
  afterEach(() => {
    vi.doUnmock("@tanstack/react-router");
    vi.doUnmock("@/utils/bi/refresh.server");
    process.env.BI_CRON_TOKEN = saved.cron;
    process.env.AGENTSWARMS_BOOT_TOKEN = saved.boot;
    if (saved.cron === undefined) delete process.env.BI_CRON_TOKEN;
    if (saved.boot === undefined) delete process.env.AGENTSWARMS_BOOT_TOKEN;
  });

  const call = (bearer?: string) =>
    handler({
      request: new Request("http://app.test/api/bi/cron", {
        method: "POST",
        headers: bearer === undefined ? {} : { Authorization: `Bearer ${bearer}` },
      }),
    });

  it("a signed-in user's token runs nothing and learns nothing", async () => {
    const res = await call("a-user-session");
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(run).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toMatch(/etl|ECONNREFUSED|errors/);
    expect(body.error).toMatch(/BI_CRON_TOKEN/);
  });

  it("nor does no token, or a wrong one", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("c".repeat(63))).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("the operator's cron forces a pass and gets the whole result", async () => {
    const res = await call("c".repeat(64));
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledWith({ force: true });
    expect(await res.json()).toMatchObject({ ok: false, etl_runs: 3, skipped: false });
  });

  it("a worker's boot call runs an ordinary catch-up pass", async () => {
    const res = await call("b".repeat(64));
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledWith({ force: false });
  });

  it("every call still makes sure this worker's tick is running", async () => {
    await call("a-user-session");
    expect(ensure).toHaveBeenCalledTimes(1);
  });
});

describe("no page asks for a pass (R564)", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });

  it("the bell no longer calls it", () => {
    const bell = readFileSync("src/components/NotificationBell.tsx", "utf8");
    expect(bell).not.toMatch(/fetch\(\s*["'`]\/api\/bi\/cron/);
  });

  it("nothing in the browser's code fetches it", () => {
    const callers = files("src").filter((f) =>
      /fetch\(\s*["'`]\/api\/bi\/cron/.test(readFileSync(f, "utf8")),
    );
    expect(callers).toEqual([]);
  });
});
