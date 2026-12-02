// R581: one analyst answer reads the lake at one moment.
//
// An answer runs up to four queries, three at a time, then a self-check that
// may run some again. Over a lakehouse that keeps filling, each read the
// table as it was when its own query ran, so a total and the breakdown
// beside it could disagree in one answer. Dashboards (R578) and reports
// (R579) already read one moment; their pin is handed along a loop that runs
// one query at a time, and an analyst's steps run side by side.
//
// These tests pin:
//   - the shared pin: the first query asks, the others wait for its pin;
//   - the analyst page: a whole answer, through the real query client, reads
//     one snapshot while rows land between requests;
//   - the embedded analyst and the scheduled refresh on the server: one
//     moment per answer or refresh, read once, only over the lakehouse.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Fakes for the server-side paths ─────────────────────────────────────

const CONNECTIONS: Record<string, { provider: string }> = {
  "lake-1": { provider: "lakehouse" },
  "pg-1": { provider: "postgres" },
};
let analystSource: { kind: "warehouse"; connection_id: string } = {
  kind: "warehouse",
  connection_id: "lake-1",
};
const executed: { connection: string; sql: string; asOf?: string; via?: string }[] = [];
let snapshotReads = 0;

vi.mock("@/utils/lakehouse/core.server", () => ({
  // The lake moves on between reads: each read of "the current snapshot"
  // names a newer one, as it would with rows landing all the time.
  lakehouseSnapshotId: async () => String(500 + ++snapshotReads),
}));
vi.mock("@/utils/warehouse/connections.server", () => ({
  loadWarehouseConnectionForUser: async (_sb: unknown, ref: { connectionId: string }) => ({
    id: ref.connectionId,
    name: ref.connectionId,
    provider: CONNECTIONS[ref.connectionId].provider,
    config: { ...CONNECTIONS[ref.connectionId], id: ref.connectionId },
  }),
}));
vi.mock("@/utils/warehouse/drivers.server", () => ({
  executeWarehouseQuery: async (
    config: { id: string },
    sql: string,
    _max: number,
    opts: { asOfSnapshot?: string; log?: { via?: string } },
  ) => {
    executed.push({ connection: config.id, sql, asOf: opts.asOfSnapshot, via: opts.log?.via });
    return { columns: [{ name: "n" }], rows: [{ n: 1 }], row_count: 1, truncated: false };
  },
}));
vi.mock("@/utils/bi/refresh.server", () => ({
  runLocalSqlForUser: async () => ({ columns: ["n"], rows: [{ n: 1 }] }),
  computeNextRun: () => new Date(),
}));
vi.mock("@/utils/ml/scoreRows.server", () => ({
  scorableModelsForUser: async () => [],
  scoreRowsForAnalyst: async () => ({ ok: false, error: "none" }),
  forecastForAnalyst: async () => ({ ok: false, error: "none" }),
}));
vi.mock("@/utils/semantic/query.server", () => ({
  runSemanticQuery: async () => {
    throw new Error("no governed step in these tests");
  },
}));

// The analyst's model, scripted: three steps, one query each, a passing
// self-check and a write-up.
function scripted<T>(a: { systemPrompt: string; userPrompt: string }): T {
  const p = a.systemPrompt + a.userPrompt;
  if (/"approach"/.test(p) && /"steps"/.test(p)) {
    return {
      approach: "three counts",
      steps: [{ goal: "count step A" }, { goal: "count step B" }, { goal: "count step C" }],
    } as T;
  }
  if (/writing up findings/.test(a.systemPrompt)) {
    return { answer: "Counted (steps 1–3).", follow_ups: [] } as T;
  }
  if (/"sql"/.test(p)) {
    const step = /count step ([ABC])/.exec(a.userPrompt)?.[1] ?? "X";
    return { sql: `SELECT count(*) AS n_${step} FROM live.readings` } as T;
  }
  if (/checks/i.test(p) && /verdict/i.test(p)) {
    return {
      checks: [0, 1, 2].map(() => ({ verdict: "pass", note: "ok" })),
      headline: 0,
    } as T;
  }
  return {} as T;
}

vi.mock("@/utils/bi/llmJson.server", () => ({
  llmJsonServer: async (o: { systemPrompt: string; userPrompt: string }) => ({
    ok: true,
    result: scripted(o),
  }),
}));

const threadTurns: unknown[] = [];
let storedTurns: unknown = null;
vi.mock("@/utils/chat/sealedThreads.server", () => ({
  openAnalystTurns: async () => threadTurns,
  openAnalystTitle: async () => "Readings",
  sealJson: async (v: unknown) => {
    storedTurns = v;
    return v;
  },
  threadWhere: { analystTurns: (id: string) => ({ id }) },
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const rowFor = (table: string) =>
    table === "ai_analyst_threads"
      ? { id: "t-1", user_id: "owner-1", title: "Readings", turns: [], analyst_id: "a-1" }
      : {
          id: "a-1",
          user_id: "owner-1",
          name: "Readings analyst",
          model: "openai::test-model",
          source: analystSource,
          ml_model_names: [],
        };
  const chain = (table: string) => {
    const eq = () => ({
      single: async () => ({ data: rowFor(table), error: null }),
      maybeSingle: async () => ({ data: rowFor(table), error: null }),
      then: (ok: (v: { error: null }) => unknown) => ok({ error: null }),
    });
    return {
      select: () => ({ eq, or: async () => ({ data: [], error: null }) }),
      update: () => ({ eq }),
    };
  };
  return { supabaseAdmin: { from: chain } };
});

const { sharedLakePin, runWarehouseQuery } = await import("@/lib/warehouseClient");
const { runAnalystTurn } = await import("@/lib/aiAnalyst");
const { runAnalystTurnServer } = await import("@/utils/analyst/run.server");
const { refreshAnalysisServer } = await import("@/utils/analyst/schedule.server");

type LakePin = { pin: string | null };

beforeEach(() => {
  executed.length = 0;
  snapshotReads = 0;
  analystSource = { kind: "warehouse", connection_id: "lake-1" };
  storedTurns = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── The shared pin ──────────────────────────────────────────────────────

/**
 * A lake server as the query route behaves: "new" (no pin) reads the
 * current snapshot and hands back a pin for it; a pin reads its snapshot.
 * Rows land with every request, so a fresh read is always a newer moment.
 */
function lakeServer(opts: { signs?: boolean; latency?: number } = {}) {
  let current = 100;
  const sent: (string | null)[] = [];
  const query = async (lake: LakePin): Promise<number> => {
    const pin = lake.pin;
    sent.push(pin);
    const at = pin ? Number(pin.slice(1)) : current;
    current++;
    await new Promise((r) => setTimeout(r, opts.latency ?? 5));
    if (!pin && opts.signs !== false) lake.pin = `p${at}`;
    return at;
  };
  return { query, sent };
}

describe("the shared pin", () => {
  it("lets three queries that start together read one moment", async () => {
    const server = lakeServer();
    const moment = sharedLakePin();
    const read = await Promise.all([1, 2, 3].map(() => moment.run(server.query)));
    expect(read).toEqual([100, 100, 100]);
    // The first asked; the others waited for its pin.
    expect(server.sent).toEqual([null, "p100", "p100"]);
  });

  it("is needed: a pin handed to queries that start together gives each its own moment", async () => {
    const server = lakeServer();
    const lake: LakePin = { pin: null };
    const read = await Promise.all([1, 2, 3].map(() => server.query(lake)));
    expect(new Set(read).size).toBe(3);
  });

  it("hands the asking on when the first query fails", async () => {
    const server = lakeServer();
    const moment = sharedLakePin();
    const failing = moment.run(async () => {
      await new Promise((r) => setTimeout(r, 5));
      throw new Error("Binder Error: no such column");
    });
    const rest = [1, 2].map(() => moment.run(server.query));
    await expect(failing).rejects.toThrow("Binder Error");
    expect(await Promise.all(rest)).toEqual([100, 100]);
    expect(server.sent).toEqual([null, "p100"]);
  });

  it("lets the rest run as they come when the lake answers without a pin", async () => {
    // A server with no secret to sign with: no moment can be shared, and
    // holding the queries back would only make the answer slower.
    const server = lakeServer({ signs: false, latency: 20 });
    const moment = sharedLakePin();
    await moment.run(server.query);
    const started: number[] = [];
    const t0 = Date.now();
    await Promise.all(
      [1, 2, 3].map(() =>
        moment.run(async (lake) => {
          started.push(Date.now() - t0);
          return server.query(lake);
        }),
      ),
    );
    expect(Math.max(...started)).toBeLessThan(15);
    expect(server.sent).toEqual([null, null, null, null]);
  });

  it("is not given up by a governed step over another database", async () => {
    // The metric's model sits elsewhere, so it comes back without a pin. That
    // says nothing about the lake: the lake steps still share one moment.
    const server = lakeServer();
    const moment = sharedLakePin();
    await moment.runIfLake(async () => "metric over another database");
    const read = await Promise.all([1, 2].map(() => moment.run(server.query)));
    expect(read).toEqual([100, 100]);
    expect(server.sent).toEqual([null, "p100"]);
  });

  it("shares the moment a governed step over the lake brought back", async () => {
    const server = lakeServer();
    const moment = sharedLakePin();
    const [metric, step] = await Promise.all([
      moment.runIfLake(server.query),
      moment.run(server.query),
    ]);
    expect([metric, step]).toEqual([100, 100]);
    expect(server.sent).toEqual([null, "p100"]);
  });
});

// ── The analyst page ────────────────────────────────────────────────────

describe("an answer on the analyst page", () => {
  /** /api/warehouse/query over a lake that keeps filling, as the route answers. */
  function stubQueryRoute() {
    let current = 900;
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        // The governed catalog's read, and anything else: nothing to find.
        if (!String(url).endsWith("/api/warehouse/query")) {
          return new Response("[]", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        const body = JSON.parse(String(init?.body)) as { sql: string; lake_pin?: string };
        sent.push(body.lake_pin);
        const at =
          body.lake_pin && body.lake_pin !== "new" ? Number(body.lake_pin.slice(1)) : current;
        current++;
        await new Promise((r) => setTimeout(r, 5));
        const column = /AS (n_[A-Z])/.exec(body.sql)?.[1] ?? "n";
        return new Response(
          JSON.stringify({
            columns: [{ name: column }],
            rows: [{ [column]: at }],
            row_count: 1,
            ...(body.lake_pin ? { lake_pin: `p${at}` } : {}),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    return sent;
  }

  const ask = (execute: (sql: string) => Promise<import("@/lib/sqlEngine").QueryResult>) =>
    runAnalystTurn({
      question: "how many readings",
      datasets: [],
      semantics: new Map(),
      metrics: [],
      priorTurns: [],
      dialect: "Lakehouse",
      execute,
      llm: async <T>(o: { systemPrompt: string; userPrompt: string }) => scripted<T>(o),
      onUpdate: () => {},
    });

  it("reads every step at the moment the first one asked for", async () => {
    const sent = stubQueryRoute();
    const moment = sharedLakePin();
    const turn = await ask((sql) =>
      moment.run((lake) => runWarehouseQuery("token", "lake-1", sql, lake)),
    );
    expect(turn.status).toBe("done");
    const read = turn.steps.map((s) => Object.values(s.rows?.[0] ?? {})[0]);
    expect(read).toEqual([900, 900, 900]);
    expect(sent).toEqual(["new", "p900", "p900"]);
  });

  it("read three moments before, with rows landing between the steps", async () => {
    stubQueryRoute();
    const turn = await ask((sql) => runWarehouseQuery("token", "lake-1", sql));
    const read = turn.steps.map((s) => Object.values(s.rows?.[0] ?? {})[0]);
    expect(new Set(read).size).toBe(3);
  });

  it("is wired that way: one moment per question, lake SQL and governed steps through it", () => {
    const page = readFileSync("src/routes/_authenticated/ai-analyst.tsx", "utf8");
    const askFn = page.slice(
      page.indexOf("const askQuestion = useSingleFlight"),
      page.indexOf("const ask = useCallback"),
    );
    expect(askFn).toContain("const moment = sharedLakePin();");
    expect(askFn).toContain(
      'const lakeSql = scope.source.kind === "warehouse" && scope.source.provider === "lakehouse";',
    );
    expect(askFn.replace(/\s+/g, " ")).toContain(
      "execute: execute ? lakeSql ? (sql) => moment.run((lake) => execute(sql, lake)) : (sql) => execute(sql) : undefined,",
    );
    expect(askFn).toContain("moment.runIfLake(");
    expect(askFn).toContain('lakePin: lake.pin ?? "new"');
    expect(askFn).toContain('if (typeof r.lake_pin === "string") lake.pin = r.lake_pin;');
    // The warehouse runner hands the pin to the query route.
    expect(page).toContain("runWarehouseQuery(token, connId, sql, lake)");
  });

  it("re-runs one edited step at the lake as it is, like a single widget", () => {
    const page = readFileSync("src/routes/_authenticated/ai-analyst.tsx", "utf8");
    const rerun = page.slice(
      page.indexOf("const rerunStepAt"),
      page.indexOf("const runScenarioAt"),
    );
    expect(rerun).toContain("execute: scope.execute,");
    expect(rerun).not.toContain("sharedLakePin");
  });
});

// ── The server: an embedded analyst, and a scheduled refresh ────────────

describe("an embedded analyst's answer", () => {
  const answer = () =>
    runAnalystTurnServer({
      analystId: "a-1",
      ownerId: "owner-1",
      question: "how many readings",
      priorTurns: [],
    });

  it("reads one moment of the lake for every step, read once", async () => {
    const out = await answer();
    expect(out.ok).toBe(true);
    expect(executed).toHaveLength(3);
    expect(executed.map((q) => q.asOf)).toEqual(["501", "501", "501"]);
    expect(snapshotReads).toBe(1);
  });

  it("gives each answer a moment of its own", async () => {
    await answer();
    await answer();
    expect([...new Set(executed.map((q) => q.asOf))]).toEqual(["501", "502"]);
  });

  it("reads another database as it is and never asks the lake", async () => {
    analystSource = { kind: "warehouse", connection_id: "pg-1" };
    await answer();
    expect(executed).toHaveLength(3);
    expect(executed.every((q) => q.asOf === undefined)).toBe(true);
    expect(snapshotReads).toBe(0);
  });
});

describe("a scheduled refresh of an analysis", () => {
  function analysisWithSteps(n: number) {
    threadTurns.length = 0;
    threadTurns.push({
      question: "how many readings",
      status: "done",
      answer: "Counted.",
      steps: Array.from({ length: n }, (_, i) => ({
        goal: `count ${i}`,
        sql: `SELECT count(*) AS n FROM live.readings WHERE site = ${i}`,
        status: "done",
        columns: ["n"],
        rows: [{ n: 0 }],
      })),
    });
  }

  it("re-runs every step at one moment of the lake", async () => {
    analysisWithSteps(3);
    await refreshAnalysisServer("t-1");
    expect(executed).toHaveLength(3);
    expect(executed.map((q) => q.asOf)).toEqual(["501", "501", "501"]);
    expect(executed.every((q) => q.via === "schedule")).toBe(true);
    expect(snapshotReads).toBe(1);
    expect(storedTurns).not.toBeNull();
  });

  it("takes a new moment each refresh", async () => {
    analysisWithSteps(2);
    await refreshAnalysisServer("t-1");
    await refreshAnalysisServer("t-1");
    expect(executed.map((q) => q.asOf)).toEqual(["501", "501", "502", "502"]);
  });

  it("reads another database as it is", async () => {
    analystSource = { kind: "warehouse", connection_id: "pg-1" };
    analysisWithSteps(2);
    await refreshAnalysisServer("t-1");
    expect(executed.every((q) => q.asOf === undefined)).toBe(true);
    expect(snapshotReads).toBe(0);
  });
});
