// R699: a statement run from the Lakehouse Query editor may take as long as
// its limit allows. The editor ran each one inside the page's request and
// interrupted it at a fixed 60 s, so a CREATE TABLE … AS over a large table
// could not be built from it at all, and any proxy in front of the app cut a
// request held open for minutes anyway. Now the server runs the statement on
// its own: a quick one answers in the first reply, a longer one is handed back
// and checked on; Cancel reaches the worker holding it; a worker that goes
// quiet leaves a run reported as lost, never one that spins forever.
import { readFileSync } from "node:fs";

import { DuckDBInstance } from "@duckdb/node-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LOST_MESSAGE,
  NO_ANSWER_GRACE_MS,
  NO_ANSWER_NOTHING_RAN,
  STATEMENT_LOST_AFTER_MS,
  STATEMENT_MAX_LIVE_PER_USER,
  durationWords,
  elapsedWords,
  isLost,
  isNoAnswer,
  newRunId,
  nextCheckMs,
  parseLiveRun,
  stoppedMessage,
} from "@/lib/statementRun";

// ── A small stand-in for the one table the runs live in ─────────────────────

type Row = Record<string, unknown>;
const db = {
  rows: [] as Row[],
  missingTable: false,
  missingFunction: false,
  calls: [] as string[],
};

type Filter = (r: Row) => boolean;

function query(table: string) {
  const filters: Filter[] = [];
  let op: "select" | "insert" | "update" | "delete" = "select";
  let patch: Row = {};
  let returning = false;
  const missing = () =>
    db.missingTable && table === "lakehouse_statement_runs"
      ? { code: "42P01", message: 'relation "public.lakehouse_statement_runs" does not exist' }
      : null;
  const matched = () => db.rows.filter((r) => filters.every((f) => f(r)));
  const exec = (): { data: unknown; error: unknown } => {
    const err = missing();
    if (err) return { data: null, error: err };
    db.calls.push(op);
    if (op === "select") return { data: matched().map((r) => ({ ...r })), error: null };
    if (op === "delete") {
      const gone = new Set(matched());
      db.rows = db.rows.filter((r) => !gone.has(r));
      return { data: null, error: null };
    }
    if (op === "update") {
      const hit = matched();
      for (const r of hit) Object.assign(r, patch);
      return { data: returning ? hit.map((r) => ({ ...r })) : null, error: null };
    }
    return { data: null, error: null };
  };
  const b = {
    select: () => {
      returning = true;
      return b;
    },
    insert: (row: Row) => {
      const err = missing();
      if (err) return Promise.resolve({ error: err });
      if (db.rows.some((r) => r.id === row.id)) {
        return Promise.resolve({ error: { code: "23505", message: "duplicate key" } });
      }
      db.rows.push({ cancel_requested: false, result: null, error: null, ...row });
      db.calls.push("insert");
      return Promise.resolve({ error: null });
    },
    update: (p: Row) => {
      op = "update";
      patch = p;
      return b;
    },
    delete: () => {
      op = "delete";
      return b;
    },
    eq: (col: string, v: unknown) => {
      filters.push((r) => r[col] === v);
      return b;
    },
    lt: (col: string, v: string) => {
      filters.push((r) => String(r[col]) < v);
      return b;
    },
    in: (col: string, vs: unknown[]) => {
      filters.push((r) => vs.includes(r[col]));
      return b;
    },
    maybeSingle: () => {
      const out = exec();
      const data = Array.isArray(out.data) ? (out.data[0] ?? null) : out.data;
      return Promise.resolve({ data, error: out.error });
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
      try {
        return Promise.resolve(ok(exec()));
      } catch (e) {
        return bad ? Promise.resolve(bad(e)) : Promise.reject(e);
      }
    },
  };
  return b;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => query(t),
    // start_lakehouse_statement: one step, so nothing comes between its count
    // and its insert (measured on PostgreSQL 17: 8 sent together, 3 start).
    rpc: async (name: string, a: Row) => {
      if (db.missingFunction || db.missingTable)
        return { data: null, error: { code: "PGRST202", message: `no function ${name}` } };
      const since = Date.now() - Number(a.p_lost_after_seconds) * 1000;
      const running = db.rows.filter(
        (r) =>
          r.user_id === a.p_user_id &&
          r.status === "running" &&
          Date.parse(String(r.heartbeat_at)) > since,
      ).length;
      if (running >= Number(a.p_max_running)) return { data: running, error: null };
      const { error } = await query("lakehouse_statement_runs").insert({
        id: a.p_id,
        user_id: a.p_user_id,
        sql: a.p_sql,
        kind: a.p_kind,
        status: "running",
        worker: a.p_worker,
        heartbeat_at: new Date().toISOString(),
        limit_seconds: a.p_limit_seconds,
      });
      return { data: error ? null : -1, error };
    },
  },
}));

vi.mock("@/utils/notebookRuntime/config.server", () => ({
  getPlatformResources: async () => ({
    lakehouseQueryTimeoutSeconds: 600,
    lakehouseWriteTimeoutSeconds: 7200,
  }),
}));

vi.mock("@/utils/lakehouse/sparkQuery.server", () => ({
  capResultBytes: <T>(r: T) => r,
}));

/** What runLakehouseStatement was asked, and how each call should end. */
const engine = {
  calls: [] as { sql: string; opts: Record<string, unknown> }[],
  /** ms the statement takes; Infinity runs until stopped. */
  takes: 0,
  fail: null as string | null,
};

vi.mock("@/utils/lakehouse/core.server", () => ({
  classifyStatement: (sql: string) => {
    if (!sql.trim()) throw new Error("Empty statement");
    return { kind: /^\s*select/i.test(sql) ? "select" : /^\s*create/i.test(sql) ? "ddl" : "dml" };
  },
  runLakehouseStatement: (_u: string, sql: string, opts: Record<string, unknown>) => {
    engine.calls.push({ sql, opts });
    const signal = opts.signal as AbortSignal | undefined;
    const kind = /^\s*select/i.test(sql) ? "select" : "dml";
    return new Promise((resolve, reject) => {
      const done = () =>
        engine.fail
          ? reject(new Error(engine.fail))
          : resolve({
              columns: [{ name: "n", type: "BIGINT" }],
              rows: [[42]],
              row_count: 1,
              truncated: false,
              duration_ms: engine.takes,
              kind,
            });
      const t = Number.isFinite(engine.takes) ? setTimeout(done, engine.takes) : undefined;
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(
          new Error(
            kind === "select"
              ? "Cancelled."
              : "Cancelled. Nothing from this statement was applied.",
          ),
        );
      });
    });
  },
}));

const runs = await import("@/utils/lakehouse/statementRuns.server");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const until = async (ok: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};

beforeEach(() => {
  db.rows = [];
  db.missingTable = false;
  db.missingFunction = false;
  db.calls = [];
  engine.calls = [];
  engine.takes = 0;
  engine.fail = null;
});
afterEach(() => {
  vi.useRealTimers();
});

// ── The run itself ──────────────────────────────────────────────────────────

describe("a statement from the Query editor", () => {
  it("answers a quick one in the first reply, and keeps no rows for it", async () => {
    engine.takes = 5;
    const id = newRunId();
    const out = await runs.startStatementRun(USER, id, "SELECT 42", { handbackMs: 1000 });
    expect(out.status).toBe("succeeded");
    expect(out.status === "succeeded" && out.result.rows).toEqual([[42]]);
    const row = db.rows.find((r) => r.id === id)!;
    expect(row.status).toBe("succeeded");
    // The page already has them: storing them again would only cost space.
    expect(row.result).toBeNull();
    expect(row.user_id).toBe(USER);
    expect(runs.liveRunsHere()).toBe(0);
  });

  it("hands a long one back and keeps its rows for the page that checks", async () => {
    engine.takes = 80;
    const id = newRunId();
    const out = await runs.startStatementRun(USER, id, "CREATE TABLE a.b AS SELECT 1", {
      handbackMs: 10,
    });
    expect(out).toEqual({ id, status: "running", limit_seconds: 7200 });
    expect((await runs.getStatementRun(USER, id))?.status).toBe("running");
    await until(() => db.rows.find((r) => r.id === id)?.status === "succeeded");
    const view = await runs.getStatementRun(USER, id);
    expect(view?.result?.rows).toEqual([[42]]);
    expect(view?.duration_ms).toBeGreaterThanOrEqual(0);
    expect(view?.kind).toBe("ddl");
  });

  it("gives a read the read limit and a write the write limit, and says where to change them", async () => {
    await runs.startStatementRun(USER, newRunId(), "SELECT 1");
    await runs.startStatementRun(USER, newRunId(), "INSERT INTO a.b VALUES (1)");
    expect(engine.calls.map((c) => c.opts.timeoutMs)).toEqual([600_000, 7_200_000]);
    for (const c of engine.calls) {
      expect(c.opts.limitWhere).toMatch(/Admin → Developer runtime → Data platform/);
      expect(c.opts.auditVia).toBe("ui");
      expect(c.opts.signal).toBeInstanceOf(AbortSignal);
    }
    expect(db.rows.map((r) => r.limit_seconds)).toEqual([600, 7200]);
  });

  it("throws a quick failure as the editor always showed it, and records it", async () => {
    engine.fail = 'Schema "theirs" is not yours';
    const id = newRunId();
    await expect(runs.startStatementRun(USER, id, "SELECT * FROM theirs.t")).rejects.toThrow(
      'Schema "theirs" is not yours',
    );
    const row = db.rows.find((r) => r.id === id)!;
    expect(row.status).toBe("failed");
    expect(row.error).toBe('Schema "theirs" is not yours');
  });

  it("refuses an empty statement before anything is written", async () => {
    await expect(runs.startStatementRun(USER, newRunId(), "   ")).rejects.toThrow(
      "Empty statement",
    );
    expect(db.rows).toHaveLength(0);
  });

  it("refuses a run id already taken, without touching that run", async () => {
    engine.takes = 5;
    const id = newRunId();
    await runs.startStatementRun(USER, id, "SELECT 1");
    await expect(runs.startStatementRun(OTHER, id, "SELECT 2")).rejects.toThrow(
      "That run was already started",
    );
    expect(db.rows.filter((r) => r.id === id)).toHaveLength(1);
    expect(db.rows[0].user_id).toBe(USER);
  });

  it("of eight sent together, starts exactly as many as are allowed", async () => {
    engine.takes = Infinity;
    const sent = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        runs.startStatementRun(USER, newRunId(), "SELECT 1", { handbackMs: 5 }),
      ),
    );
    expect(sent.filter((r) => r.status === "fulfilled")).toHaveLength(STATEMENT_MAX_LIVE_PER_USER);
    expect(db.rows).toHaveLength(STATEMENT_MAX_LIVE_PER_USER);
    for (const r of db.rows) await runs.cancelStatementRun(USER, String(r.id));
    await until(() => runs.liveRunsHere() === 0);
  });

  it("counts for itself on a database one migration behind", async () => {
    db.missingFunction = true;
    const r = await runs.startStatementRun(USER, newRunId(), "SELECT 1");
    expect(r.status).toBe("succeeded");
    expect(db.calls).toContain("insert");
  });

  it(`lets one person run at most ${STATEMENT_MAX_LIVE_PER_USER} at once, counting only live ones`, async () => {
    engine.takes = Number.POSITIVE_INFINITY;
    const ids = [newRunId(), newRunId(), newRunId()];
    for (const id of ids) {
      await runs.startStatementRun(USER, id, "INSERT INTO a.b SELECT 1", { handbackMs: 1 });
    }
    await expect(
      runs.startStatementRun(USER, newRunId(), "SELECT 1", { handbackMs: 1 }),
    ).rejects.toThrow(`You already have ${STATEMENT_MAX_LIVE_PER_USER} statements running`);
    // Someone else is not held up by them.
    await runs.startStatementRun(OTHER, newRunId(), "SELECT 1", { handbackMs: 1 });
    // A run whose worker went quiet no longer counts.
    db.rows.find((r) => r.id === ids[0])!.heartbeat_at = new Date(
      Date.now() - STATEMENT_LOST_AFTER_MS - 1000,
    ).toISOString();
    const fourth = newRunId();
    await runs.startStatementRun(USER, fourth, "SELECT 1", { handbackMs: 1 });
    for (const id of [...ids, fourth]) await runs.cancelStatementRun(USER, id);
    await until(() => runs.liveRunsHere() === 1);
    for (const r of db.rows.filter((x) => x.user_id === OTHER)) {
      await runs.cancelStatementRun(OTHER, String(r.id));
    }
    await until(() => runs.liveRunsHere() === 0);
  });

  it("runs in the request, as before, where the table has not been created yet", async () => {
    db.missingTable = true;
    engine.takes = 5;
    const out = await runs.startStatementRun(USER, newRunId(), "SELECT 1", { handbackMs: 1 });
    expect(out.status).toBe("succeeded");
    expect(engine.calls[0].opts.timeoutMs).toBe(600_000);
  });

  it("removes the person's runs older than a week when they start another", async () => {
    db.rows.push(
      { id: "old", user_id: USER, status: "succeeded", created_at: "2026-01-01T00:00:00.000Z" },
      { id: "theirs", user_id: OTHER, status: "succeeded", created_at: "2026-01-01T00:00:00.000Z" },
    );
    await runs.startStatementRun(USER, newRunId(), "SELECT 1");
    await until(() => !db.rows.some((r) => r.id === "old"));
    expect(db.rows.some((r) => r.id === "theirs")).toBe(true);
  });
});

describe("Cancel", () => {
  it("stops a run on this worker at once, and the run says it was cancelled", async () => {
    engine.takes = Number.POSITIVE_INFINITY;
    const id = newRunId();
    await runs.startStatementRun(USER, id, "INSERT INTO a.b SELECT 1", { handbackMs: 5 });
    expect(await runs.cancelStatementRun(OTHER, id)).toBe(false);
    expect(await runs.cancelStatementRun(USER, id)).toBe(true);
    await until(() => db.rows.find((r) => r.id === id)?.status === "cancelled");
    const view = await runs.getStatementRun(USER, id);
    expect(view?.error).toBe("Cancelled. Nothing from this statement was applied.");
  });

  it("stops a quick-path run too: Cancel during the first reply's wait ends it", async () => {
    engine.takes = Number.POSITIVE_INFINITY;
    const id = newRunId();
    const first = runs.startStatementRun(USER, id, "SELECT 1", { handbackMs: 5000 });
    await until(() => runs.liveRunsHere() === 1);
    expect(await runs.cancelStatementRun(USER, id)).toBe(true);
    await expect(first).rejects.toThrow("Cancelled.");
    expect(db.rows.find((r) => r.id === id)?.status).toBe("cancelled");
  });

  it("leaves the request on the row for a run another worker holds, and only its owner's", async () => {
    db.rows.push({
      id: "elsewhere",
      user_id: USER,
      status: "running",
      cancel_requested: false,
      heartbeat_at: new Date().toISOString(),
    });
    expect(await runs.cancelStatementRun(OTHER, "elsewhere")).toBe(false);
    expect(db.rows[0].cancel_requested).toBe(false);
    expect(await runs.cancelStatementRun(USER, "elsewhere")).toBe(true);
    expect(db.rows[0].cancel_requested).toBe(true);
    // A finished run cannot be cancelled.
    db.rows[0].status = "succeeded";
    db.rows[0].cancel_requested = false;
    expect(await runs.cancelStatementRun(USER, "elsewhere")).toBe(false);
  });

  it("is read by the worker holding the run on its next heartbeat", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    engine.takes = Number.POSITIVE_INFINITY;
    const id = newRunId();
    await runs.startStatementRun(USER, id, "INSERT INTO a.b SELECT 1", { handbackMs: 5 });
    // As another worker would: only the row changes.
    db.rows.find((r) => r.id === id)!.cancel_requested = true;
    await vi.advanceTimersByTimeAsync(3_100);
    vi.useRealTimers();
    await until(() => db.rows.find((r) => r.id === id)?.status === "cancelled");
  });
});

describe("checking on a run", () => {
  it("is for its owner only", async () => {
    engine.takes = 5;
    const id = newRunId();
    await runs.startStatementRun(USER, id, "SELECT 1");
    expect(await runs.getStatementRun(OTHER, id)).toBeNull();
    expect(await runs.getStatementRun(USER, id)).not.toBeNull();
  });

  it("reports a run whose worker went quiet as lost, and records it", async () => {
    db.rows.push({
      id: "quiet",
      user_id: USER,
      status: "running",
      kind: "dml",
      heartbeat_at: new Date(Date.now() - STATEMENT_LOST_AFTER_MS - 5000).toISOString(),
      created_at: new Date().toISOString(),
      limit_seconds: 7200,
    });
    const view = await runs.getStatementRun(USER, "quiet");
    expect(view?.status).toBe("lost");
    expect(view?.error).toBe(LOST_MESSAGE);
    expect(db.rows[0].status).toBe("lost");
  });

  it("gives a run taken for lost its real ending when it does end", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    engine.takes = 200;
    const id = newRunId();
    await runs.startStatementRun(USER, id, "INSERT INTO a.b SELECT 1", { handbackMs: 5 });
    const row = db.rows.find((r) => r.id === id)!;
    row.status = "lost";
    await vi.advanceTimersByTimeAsync(300);
    vi.useRealTimers();
    await until(() => row.status === "succeeded");
  });
});

// ── The words and the clock ─────────────────────────────────────────────────

describe("what the editor says", () => {
  it("names a limit in words", () => {
    expect(durationWords(1)).toBe("1 second");
    expect(durationWords(45)).toBe("45 seconds");
    expect(durationWords(60)).toBe("1 minute");
    expect(durationWords(90)).toBe("1 minute 30 seconds");
    expect(durationWords(600)).toBe("10 minutes");
    expect(durationWords(3600)).toBe("1 hour");
    expect(durationWords(5400)).toBe("1 hour 30 minutes");
    expect(durationWords(7200)).toBe("2 hours");
    expect(durationWords(86_400)).toBe("24 hours");
  });

  it("shows a running clock", () => {
    expect(elapsedWords(8_400)).toBe("8 s");
    expect(elapsedWords(72_000)).toBe("1 min 12 s");
    expect(elapsedWords(2 * 3_600_000 + 5 * 60_000)).toBe("2 h 05 min");
  });

  it("checks often while an answer may be close, rarely on a long build", () => {
    expect(nextCheckMs(0)).toBe(1000);
    expect(nextCheckMs(29_000)).toBe(1000);
    expect(nextCheckMs(60_000)).toBe(2000);
    expect(nextCheckMs(10 * 60_000)).toBe(5000);
  });

  it("says why a statement stopped, and that a stopped write left nothing", () => {
    expect(stoppedMessage("cancel", "select", 600)).toBe("Cancelled.");
    expect(stoppedMessage("cancel", "ddl", 7200)).toBe(
      "Cancelled. Nothing from this statement was applied.",
    );
    expect(stoppedMessage("timeout", "select", 600)).toBe(
      "Stopped after 10 minutes, the longest a query may run here.",
    );
    expect(stoppedMessage("timeout", "dml", 7200, "Change it there.")).toBe(
      "Stopped after 2 hours, the longest a write may run here. Nothing from it was applied. Change it there.",
    );
  });

  it("takes a run whose worker is silent past the limit for lost, and nothing else", () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    const ago = (ms: number) => new Date(now - ms).toISOString();
    expect(isLost("running", ago(STATEMENT_LOST_AFTER_MS + 1), now)).toBe(true);
    expect(isLost("running", ago(STATEMENT_LOST_AFTER_MS - 1), now)).toBe(false);
    expect(isLost("succeeded", ago(10 * STATEMENT_LOST_AFTER_MS), now)).toBe(false);
    expect(isLost("running", null, now)).toBe(false);
  });
});

describe("the run a browser remembers", () => {
  const live = {
    id: "r-1",
    userId: USER,
    startedAt: Date.parse("2026-12-12T10:00:00Z"),
    sql: "SELECT 1",
  };
  const now = live.startedAt + 60_000;

  it("is picked back up by the same person", () => {
    expect(parseLiveRun(JSON.stringify(live), USER, now)).toEqual({
      ...live,
      limitSeconds: undefined,
    });
    expect(
      parseLiveRun(JSON.stringify({ ...live, limitSeconds: 7200 }), USER, now)?.limitSeconds,
    ).toBe(7200);
  });

  it("is never followed by someone else signed in on the same browser", () => {
    expect(parseLiveRun(JSON.stringify(live), OTHER, now)).toBeNull();
  });

  it("is dropped when it could not still be running, or is not a run", () => {
    expect(parseLiveRun(JSON.stringify(live), USER, live.startedAt + 26 * 3_600_000)).toBeNull();
    expect(parseLiveRun("{not json", USER, now)).toBeNull();
    expect(parseLiveRun(JSON.stringify({ id: 1 }), USER, now)).toBeNull();
    expect(parseLiveRun(null, USER, now)).toBeNull();
    expect(parseLiveRun(JSON.stringify(live), "", now)).toBeNull();
  });

  it("gets an id the server's UUID check takes, even where randomUUID does not exist", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(newRunId()).toMatch(uuid);
    const real = globalThis.crypto.randomUUID;
    try {
      // A page opened over plain http on a LAN address.
      Object.defineProperty(globalThis.crypto, "randomUUID", {
        value: undefined,
        configurable: true,
      });
      const ids = new Set(Array.from({ length: 200 }, () => newRunId()));
      expect(ids.size).toBe(200);
      for (const id of ids) expect(id).toMatch(uuid);
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: real, configurable: true });
    }
  });
});

// ── The engine side ─────────────────────────────────────────────────────────

describe("the engine stops a statement it is asked to", () => {
  it("interrupts a running statement, and an interrupted CREATE TABLE … AS leaves no table", async () => {
    const inst = await DuckDBInstance.create(":memory:");
    const c = await inst.connect();
    try {
      // interrupt() does nothing until the statement is running, and a loaded
      // machine can take longer than any one delay to start it: ask until it
      // stops. range() reads on one thread and checks between chunks, so the
      // stop lands within milliseconds and nothing big is held meanwhile.
      const t = setInterval(() => c.interrupt(), 100);
      try {
        await expect(
          c.run(
            "CREATE TABLE big AS SELECT range % 1000 AS k, count(*) AS n FROM range(100000000000) GROUP BY 1",
          ),
        ).rejects.toThrow(/interrupt/i);
      } finally {
        clearInterval(t);
      }
      const tables = await c.runAndReadAll(
        "SELECT count(*) FROM information_schema.tables WHERE table_name = 'big'",
      );
      expect(Number(tables.getRows()[0][0])).toBe(0);
    } finally {
      c.closeSync();
    }
  });

  it("explains a stop in words in runLakehouseStatement, and listens for Cancel there", () => {
    const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
    const fn = core.slice(core.indexOf("export async function runLakehouseStatement("));
    expect(fn).toMatch(/signal\?: AbortSignal;/);
    expect(fn).toMatch(/opts\?\.signal\?\.addEventListener\("abort", onAbort/);
    expect(fn).toMatch(/opts\?\.signal\?\.removeEventListener\("abort", onAbort\)/);
    // A stop is reported for what it was before any retry or raw engine text.
    const caught = fn.slice(fn.indexOf("} catch (e) {"));
    expect(caught.indexOf("if (stopped)")).toBeGreaterThan(-1);
    expect(caught.indexOf("if (stopped)")).toBeLessThan(caught.indexOf("isWriteConflict(message)"));
    // A cancelled run does not start again after losing a commit race.
    expect(fn).toMatch(
      /if \(opts\?\.signal\?\.aborted\) \{\s*throw new Error\(stoppedMessage\("cancel"/,
    );
  });

  it("caps both limits at a day, because a longer timer fires at once", () => {
    const cfg = readFileSync("src/utils/notebookRuntime/config.server.ts", "utf8");
    expect(cfg).toMatch(/lakehouseQueryTimeoutSeconds: Math\.min\([\s\S]*?86_400,\s*\)/);
    expect(cfg).toMatch(/lakehouseWriteTimeoutSeconds: Math\.min\([\s\S]*?86_400,\s*\)/);
    const mig = readFileSync(
      "supabase/migrations/20261220000000_lakehouse_statement_runs.sql",
      "utf8",
    );
    expect(mig).toMatch(/lakehouse_query_timeout_seconds BETWEEN 1 AND 86400/);
    expect(mig).toMatch(/lakehouse_write_timeout_seconds BETWEEN 1 AND 86400/);
  });

  it("keeps the runs owner-readable and server-written", () => {
    const mig = readFileSync(
      "supabase/migrations/20261220000000_lakehouse_statement_runs.sql",
      "utf8",
    );
    expect(mig).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(mig).toMatch(/FOR SELECT\s+USING \(auth\.uid\(\) = user_id\)/);
    expect(mig).toMatch(
      /REVOKE INSERT, UPDATE, DELETE ON public\.lakehouse_statement_runs FROM anon, authenticated;/,
    );
    expect(mig).not.toMatch(/FOR (ALL|INSERT|UPDATE|DELETE)/);
  });
});

// ── The page ────────────────────────────────────────────────────────────────

describe("the Query tab while a statement runs", () => {
  const page = readFileSync("src/routes/_authenticated/lakehouse.tsx", "utf8");

  it("hides the previous result once the Running line shows", () => {
    // FOUND IN THE UI TEST: "Running · 8 s · Cancel · 1 row(s) · 311 ms", the
    // row count and time being the statement before's.
    expect(page).toContain("const runShown = !!liveRun && Date.now() - liveRun.startedAt >= 2000;");
    expect(page).toContain("{liveRun && runShown && (");
    expect(page).toContain("{result && !runShown && (");
    // Both the row count beside the buttons and the grid below them.
    expect(page.match(/\{result && !runShown && \(/g)).toHaveLength(2);
    expect(page).not.toMatch(/\{result && \(/);
  });

  it("puts a resumed statement back in an empty editor", () => {
    // FOUND IN THE UI TEST: after a reload, "Running · 36 s" above an empty
    // editor, with nothing saying what was running.
    const resume = page.slice(page.indexOf("parseLiveRun(localStorage.getItem(LIVE_RUN_KEY)"));
    expect(resume.slice(0, 600)).toContain("if (!sql.trim()) setSql(saved.sql);");
  });

  it("forgets only its own run when it ends, not one another tab started since", () => {
    // Two tabs share the one remembered run. A run ending in the first tab
    // used to clear the second tab's, so reloading the second lost its wait.
    expect(page).not.toMatch(/localStorage\.removeItem\(LIVE_RUN_KEY\);\s*\} catch/);
    const end = page.slice(page.indexOf("const endLiveRun = (id: string) => {"));
    expect(end.slice(0, 400)).toMatch(
      /if \(raw && \(JSON\.parse\(raw\) as \{ id\?: unknown \}\)\.id === id\) \{\s*localStorage\.removeItem\(LIVE_RUN_KEY\);/,
    );
    expect(page).toContain("endLiveRun(live.id);");
    expect(page).not.toContain("setLiveRun(null)");
  });

  it("keeps the run through a reload in its first 12 seconds", () => {
    // FOUND IN THE UI TEST: reloading 3 s into a statement cut its first
    // reply; the going page took the failed request for the statement failing
    // and forgot the run, so the reloaded page showed nothing running while
    // the server ran it to the end.
    const shownAt = page.indexOf("shown.current = ac;");
    const effect = page.slice(shownAt, shownAt + 500);
    expect(effect).toContain('window.addEventListener("pagehide", leaving);');
    expect(effect).toContain("if (!e.persisted) ac.abort();");
    expect(effect).toContain('window.removeEventListener("pagehide", leaving);');
    // And a first reply that never came is followed by id, not reported.
    const start = page.slice(page.indexOf("startFn({ data: { access_token: token, id: live.id"));
    expect(start.slice(0, 1400)).toMatch(
      /\(e: unknown\) => \{[\s\S]*?if \(!isNoAnswer\(e\)\) throw e;\s*return follow\(live, signal, true\);/,
    );
  });

  it("tells a request that got no answer from one that was refused", () => {
    expect(isNoAnswer(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNoAnswer(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isNoAnswer(new TypeError("Load failed"))).toBe(true);
    expect(isNoAnswer(new TypeError("fetch failed"))).toBe(true);
    // Answers: the server said no, or said why it failed.
    expect(
      isNoAnswer(new Error(`You already have ${STATEMENT_MAX_LIVE_PER_USER} statements running.`)),
    ).toBe(false);
    expect(isNoAnswer(new Error("Failed to fetch"))).toBe(false);
    expect(isNoAnswer(new TypeError("Cannot read properties of undefined"))).toBe(false);
    expect(isNoAnswer("Failed to fetch")).toBe(false);
    expect(isNoAnswer(null)).toBe(false);
  });

  it("says plainly when a dropped statement never reached the server, after a moment's grace", () => {
    // FOUND IN THE UI TEST: the network changed under the fourth tab's first
    // reply. Followed by id, a run the server never got has no row; a busy
    // server may not have written it yet either, so the page asks a few times.
    const body = page.slice(page.indexOf("const follow = async ("));
    const check = body.slice(0, body.indexOf('if (v.status === "running") continue;'));
    expect(check).toContain(
      'if (!afterNoAnswer) throw new Error("The server has no record of this statement.");',
    );
    expect(check).toContain("if (Date.now() - since < NO_ANSWER_GRACE_MS) continue;");
    expect(check).toContain("throw new Error(NO_ANSWER_NOTHING_RAN);");
    expect(NO_ANSWER_GRACE_MS).toBeGreaterThanOrEqual(5_000);
    expect(NO_ANSWER_NOTHING_RAN).toMatch(/did not reach the server.*run it again\.$/);
  });
});
