// R698: each worker starts its lakehouse engine as it boots, not on its first
// lakehouse request.
//
// FOUND WHILE MEASURING R697. After a restart the Lakehouse page's first call
// took 4.8 s on the 8080 stack with nothing else running (14.1 s once, just
// after an image build), against 1.0-1.7 s afterwards: the engine starts per
// worker, and it waited for that worker's first lakehouse request. server.mjs
// now asks for it in-process as each worker starts listening, with the
// per-boot token, the way it starts the scheduler.
//
// FOUND ON THE FIRST BUILD: after a full stack start the catalog Postgres was
// still starting ("the database system is starting up"), both warm-ups
// failed, and the first page waited again. serverWarm.mjs now tries again on
// a widening interval.
//
// FOUND ON THE SECOND BUILD: that retry counted tries (7, 90 s of waits).
// After a Docker restart the catalog answered 6 minutes after the workers
// listened; both made it on their last try only because each failed try took
// about 50 s. The limit is now time: ten minutes, measured on a fake clock
// below, slow failures included.
import { readFileSync } from "node:fs";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@/utils/lakehouse/core.server", () => ({
  warmLakehouseEngine: vi.fn(async () => ({ state: "ready", ms: 1234 })),
}));

import { warmLakehouseEngine } from "@/utils/lakehouse/core.server";

import {
  shortReason,
  WARM_BUDGET_MS,
  WARM_RETRY_DELAYS_MS,
  warmLakehouseAtBoot,
} from "../../serverWarm.mjs";

type Handler = (a: { request: Request }) => Promise<Response>;
let POST: Handler;
beforeAll(async () => {
  const { Route } = (await import("@/routes/api/lakehouse.warm")) as unknown as {
    Route: { options: { server: { handlers: Record<string, Handler> } } };
  };
  POST = Route.options.server.handlers.POST;
}, 120_000);

const BOOT = "b".repeat(64);
const CRON = "c".repeat(64);
const warm = (bearer?: string) =>
  POST({
    request: new Request("http://app.test/api/lakehouse/warm", {
      method: "POST",
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    }),
  });

beforeEach(() => {
  vi.stubEnv("AGENTSWARMS_BOOT_TOKEN", BOOT);
  vi.stubEnv("BI_CRON_TOKEN", CRON);
  vi.mocked(warmLakehouseEngine).mockClear();
});

describe("who may warm the engine", () => {
  it("the server itself, with the per-boot token", async () => {
    const res = await warm(BOOT);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "ready", ms: 1234 });
    expect(warmLakehouseEngine).toHaveBeenCalledTimes(1);
  });

  it("nobody else: no token, the operator's cron token, a near miss", async () => {
    for (const bearer of [undefined, CRON, "b".repeat(63), "someone-else"]) {
      const res = await warm(bearer);
      expect(res.status, String(bearer)).toBe(401);
    }
    expect(warmLakehouseEngine).not.toHaveBeenCalled();
  });

  it("nobody at all when the boot token is unset", async () => {
    vi.stubEnv("AGENTSWARMS_BOOT_TOKEN", "");
    expect((await warm("")).status).toBe(401);
    expect(warmLakehouseEngine).not.toHaveBeenCalled();
  });

  it("is a POST only", () => {
    const route = readFileSync("src/routes/api/lakehouse.warm.ts", "utf8");
    expect(route).not.toMatch(/\bGET:/);
  });
});

describe("the warm-up is the engine a request would start", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
  const fn = core.slice(
    core.indexOf("export async function warmLakehouseEngine"),
    core.indexOf("/** Whether the engine loaded the Iceberg extension at boot. */"),
  );

  it("goes through lakehouseEngine, so a request meanwhile shares the same boot", () => {
    expect(fn).toContain("await lakehouseEngine();");
    expect(fn).not.toContain("createEngine(");
  });

  it("is off without a lakehouse, and never throws", () => {
    expect(fn).toContain('if (!lakehouseEnabled()) return { state: "off" };');
    expect(fn).toMatch(/catch \(e\) \{[\s\S]*return \{ state: "failed", reason:/);
  });

  it("a failed boot leaves nothing behind, so the next request tries again", () => {
    const engine = core.slice(core.indexOf("export async function lakehouseEngine"));
    expect(engine).toContain(
      "enginePromise = null; // a failed boot must not poison every later call",
    );
  });
});

describe("each worker asks for it as it starts listening", () => {
  const srv = readFileSync("server.mjs", "utf8");
  const flat = (s: string) => s.replace(/\s+/g, " ");
  const start = srv.indexOf("/api/lakehouse/warm");

  it("in-process, with the per-boot token, after the worker listens", () => {
    expect(start).toBeGreaterThan(srv.indexOf("console.log(`[agentswarms] ${who} listening on"));
    expect(flat(srv)).toContain("new Request(`http://${HOSTNAME}:${PORT}/api/lakehouse/warm`, {");
    const call = flat(srv.slice(start, start + 400));
    expect(call).toContain('method: "POST"');
    expect(call).toContain("Authorization: `Bearer ${process.env.AGENTSWARMS_BOOT_TOKEN}`");
  });

  it("not awaited, so neither readiness nor the SIGTERM handler waits for the engine", () => {
    const block = srv.lastIndexOf("void warmLakehouseAtBoot({", start);
    expect(block).toBeGreaterThan(srv.indexOf("/api/bi/cron"));
    expect(block).toBeLessThan(start);
    expect(start).toBeLessThan(srv.indexOf("installDrain({ server, who });"));
  });

  it("every server module server.mjs loads is copied into the image", () => {
    // A module left out of the Dockerfile's COPY fails the container at boot
    // with ERR_MODULE_NOT_FOUND, and no unit test that imports it would see.
    const docker = readFileSync("Dockerfile", "utf8");
    const copy = docker.split("\n").find((l) => l.startsWith("COPY --from=build /app/server.mjs"));
    expect(copy).toBeDefined();
    const seen = new Set<string>();
    const queue = ["server.mjs"];
    while (queue.length) {
      const file = queue.shift()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const m of readFileSync(file, "utf8").matchAll(/from "\.\/(server[A-Za-z]*\.mjs)"/g)) {
        queue.push(m[1]);
      }
    }
    expect(seen.has("serverWarm.mjs")).toBe(true);
    for (const file of seen) expect(copy, file).toContain(`/app/${file}`);
  });
});

describe("the boot warm-up, driven", () => {
  type Reply = { ok: boolean; status: number; body: unknown };
  const failed = (reason: string): Reply => ({
    ok: true,
    status: 200,
    body: { state: "failed", reason },
  });
  const ready = (ms: number): Reply => ({ ok: true, status: 200, body: { state: "ready", ms } });
  const STARTING =
    'IO Error: Failed to attach DuckLake MetaData "__ducklake_metadata_lake" at path + "postgres:dbname=lakehouse_catalog host=agentswarms-lakehouse-catalog port=5432 user=lakehouse password=[redacted]\nto connect to Postgres at "dbname=lakehouse_catalog host=agentswarms-lakehouse-catalog port=5432 user=lakehouse password=[redacted]\nconnection to server at "agentswarms-lakehouse-catalog" (172.19.0.7), port 5432 failed: FATAL:  the database system is starting up\n';

  /** The replies in order; the last one repeats. */
  const inTurn =
    (replies: Array<Reply | Error>) =>
    (n: number): Reply | Error =>
      replies[Math.min(n - 1, replies.length - 1)];

  /**
   * Runs the warm-up on a fake clock: a wait moves it on by the wait, a call
   * by `callMs`. `reply` sees the try number and the time the try started.
   */
  function rig(
    reply: (n: number, t: number) => Reply | Error,
    { draining = () => false, callMs = 0 }: { draining?: () => boolean; callMs?: number } = {},
  ) {
    let t = 0;
    const starts: number[] = [];
    const slept: number[] = [];
    const lines: string[] = [];
    const log = {
      log: (l: string) => lines.push(`log ${l}`),
      warn: (l: string) => lines.push(`warn ${l}`),
    };
    const run = warmLakehouseAtBoot({
      who: "worker 7",
      log,
      draining,
      now: () => t,
      sleep: async (ms: number) => {
        slept.push(ms);
        t += ms;
      },
      call: async () => {
        starts.push(t);
        const next = reply(starts.length, t);
        t += callMs;
        if (next instanceof Error) throw next;
        return next;
      },
    });
    return { run, starts, slept, lines };
  }

  it("ready at once: one call, no wait, one line with the time", async () => {
    const r = rig(inTurn([ready(4321)]));
    expect(await r.run).toEqual({ state: "ready", tries: 1 });
    expect(r.slept).toEqual([]);
    expect(r.lines).toEqual(["log [agentswarms] worker 7 lakehouse engine ready in 4.3 s"]);
  });

  it("no lakehouse: one call and nothing in the log", async () => {
    const r = rig(inTurn([{ ok: true, status: 200, body: { state: "off" } }]));
    expect(await r.run).toEqual({ state: "off", tries: 1 });
    expect(r.lines).toEqual([]);
  });

  it("a catalog still starting: tries again until it answers", async () => {
    const r = rig(
      inTurn([failed(STARTING), new Error("fetch failed"), failed(STARTING), ready(900)]),
    );
    expect(await r.run).toEqual({ state: "ready", tries: 4 });
    expect(r.slept).toEqual(WARM_RETRY_DELAYS_MS.slice(0, 3));
    expect(r.lines).toEqual([
      "log [agentswarms] worker 7 lakehouse engine ready in 0.9 s (try 4, 14 s after the worker started)",
    ]);
  });

  it("the waits widen to a minute and stay there", () => {
    expect(WARM_RETRY_DELAYS_MS).toEqual([...WARM_RETRY_DELAYS_MS].sort((a, b) => a - b));
    expect(WARM_RETRY_DELAYS_MS.at(-1)).toBe(60_000);
    expect(WARM_BUDGET_MS).toBe(10 * 60_000);
  });

  it("never answers: gives up after ten minutes with one short line", async () => {
    const r = rig(inTurn([failed(STARTING)]));
    const out = await r.run;
    expect(out.state).toBe("failed");
    // 2, 4, 8, 16, 30 s, then a minute each, up to the tenth minute.
    expect(r.slept).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, ...Array(9).fill(60_000)]);
    expect(out.tries).toBe(15);
    expect(Math.max(...r.starts)).toBeLessThanOrEqual(WARM_BUDGET_MS);
    expect(r.lines).toHaveLength(1);
    const [line] = r.lines;
    expect(line).toMatch(
      /^warn \[agentswarms\] worker 7 did not start the lakehouse engine at boot after 15 tries in 600 s \(/,
    );
    expect(line).toContain("the database system is starting up");
    expect(line).toContain("it starts on the first lakehouse request instead");
    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThan(500);
  });

  it("slow failures count against the ten minutes: no try starts after them", async () => {
    const r = rig(inTurn([failed(STARTING)]), { callMs: 50_000 });
    const out = await r.run;
    expect(out.state).toBe("failed");
    expect(out.tries).toBe(8);
    expect(r.starts.every((t) => t <= WARM_BUDGET_MS)).toBe(true);
    // The next try would have started past the limit.
    expect(r.starts.at(-1)! + 50_000 + 60_000).toBeGreaterThan(WARM_BUDGET_MS);
  });

  it("the Docker restart from the second build: catalog up 6 min in, slow tries", async () => {
    const catalogUp = 6 * 60_000;
    const r = rig((_n, t) => (t >= catalogUp ? ready(82_700) : failed(STARTING)), {
      callMs: 50_000,
    });
    expect(await r.run).toEqual({ state: "ready", tries: 7 });
    expect(r.lines).toEqual([
      "log [agentswarms] worker 7 lakehouse engine ready in 82.7 s (try 7, 470 s after the worker started)",
    ]);
  });

  it("the same restart with fast failures: still caught, where 90 s of tries was not", async () => {
    const catalogUp = 6 * 60_000;
    const r = rig((_n, t) => (t >= catalogUp ? ready(2_500) : failed(STARTING)));
    const out = await r.run;
    expect(out.state).toBe("ready");
    // The first try after the catalog came up, and within a minute of it.
    expect(r.starts.at(-1)).toBeGreaterThanOrEqual(catalogUp);
    expect(r.starts.at(-1)! - catalogUp).toBeLessThanOrEqual(60_000);
    expect(r.starts.filter((t) => t <= 90_000).length).toBeLessThan(out.tries);
  });

  it("a refused call is not retried", async () => {
    const r = rig(inTurn([{ ok: false, status: 401, body: { error: "Not allowed." } }]));
    expect(await r.run).toEqual({ state: "failed", tries: 1 });
    expect(r.slept).toEqual([]);
    expect(r.lines).toEqual([
      "warn [agentswarms] worker 7 did not start the lakehouse engine at boot (Not allowed.); it starts on the first lakehouse request instead",
    ]);
  });

  it("stops, quietly, once the worker drains", async () => {
    let n = 0;
    const r = rig(inTurn([failed(STARTING)]), { draining: () => ++n > 2 });
    expect(await r.run).toEqual({ state: "stopped", tries: 2 });
    expect(r.starts).toHaveLength(2);
    expect(r.lines).toEqual([]);
  });

  it("shortReason keeps the start and the cause at the end", () => {
    expect(shortReason("  a\n  b ")).toBe("a b");
    const s = shortReason(STARTING);
    expect(s.length).toBeLessThanOrEqual(300);
    expect(s.startsWith("IO Error: Failed to attach DuckLake")).toBe(true);
    expect(s.endsWith("the database system is starting up")).toBe(true);
  });
});
