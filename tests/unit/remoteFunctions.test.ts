// Remote functions on the lakehouse (SQL round 6).
//
// What must hold: only hosts the admin lists are called, checked at save and
// again at every call; a credential is never stored, only a secret reference,
// and never shows in an error even when an endpoint echoes it; rows go in
// batches, each distinct row once, a NULL argument never; answers are checked
// against the result type and kept for the function's hours; a statement may
// send no more values than the instance allows; a write keeps only the pass
// that had every answer. Run on a real DuckLake (localLake.ts) with a fake
// endpoint in place of safeFetch.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openLocalLake, type LocalLake } from "./localLake";

const store = vi.hoisted(() => ({
  fns: [] as Record<string, unknown>[],
  cache: new Map<string, { answer: string | null; expires_at: string }>(),
  hosts: ["scoring.example.com"] as string[],
  cap: 1000,
  audits: [] as Record<string, unknown>[],
  lookups: 0,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (k: string, v: unknown) => {
        filters[k] = v;
        return b;
      };
      b.in = (k: string, v: unknown[]) => {
        filters[k] = v;
        if (table === "lakehouse_remote_functions") {
          store.lookups++;
          return Promise.resolve({
            data: store.fns.filter((f) => v.includes(f.name)),
            error: null,
          });
        }
        return b;
      };
      b.gt = () => {
        const keys = (filters.key as string[]) ?? [];
        return Promise.resolve({
          data: keys
            .filter((k) => store.cache.has(k))
            .map((k) => ({ key: k, answer: store.cache.get(k)!.answer })),
          error: null,
        });
      };
      b.upsert = (rows: { key: string; answer: string | null; expires_at: string }[]) => {
        for (const r of rows)
          store.cache.set(r.key, { answer: r.answer, expires_at: r.expires_at });
        return Promise.resolve({ error: null });
      };
      return b;
    },
  },
}));
vi.mock("@/utils/notebookRuntime/config.server", () => ({
  getPlatformResources: async () => ({
    remoteFunctionHosts: store.hosts,
    remoteFunctionMaxRowsPerStatement: store.cap,
    aiSqlDefaultModel: "",
    aiSqlMaxCallsPerStatement: 200,
    aiSqlCacheTtlDays: 30,
  }),
}));
vi.mock("@/utils/secrets.server", () => ({
  resolveSecretRefs: async (_u: string, v: string) =>
    v.replace("{{secret:SCORING_KEY}}", "sek-123456"),
}));
vi.mock("@/utils/audit.server", () => ({
  auditEvent: (e: Record<string, unknown>) => store.audits.push(e),
}));

const lib = await import("@/lib/remoteFunctions");
const server = await import("@/utils/lakehouse/remoteFunctions.server");
const { runWithAiSql } = await import("@/utils/aiSql/run.server");

type Call = {
  url: string;
  headers: Record<string, string>;
  body: { function: string; rows: unknown[][] };
  init: Record<string, unknown>;
};
let calls: Call[] = [];
let answer: (body: Call["body"]) => {
  status?: number;
  json?: unknown;
  text?: string;
  throws?: string;
} = (b) => ({
  json: { results: b.rows.map((r) => (r[1] as number) / 100) },
});

const fetcher = async (url: string, init: Record<string, unknown>) => {
  const body = JSON.parse(String(init.body)) as Call["body"];
  calls.push({ url, headers: init.headers as Record<string, string>, body, init });
  const a = answer(body);
  if (a.throws) throw new Error(a.throws);
  return new Response(a.text ?? JSON.stringify(a.json), { status: a.status ?? 200 });
};

const fnRow = (over: Record<string, unknown> = {}) => ({
  name: "score_lead",
  params: [
    { name: "company", type: "VARCHAR" },
    { name: "employees", type: "INTEGER" },
  ],
  returns: "DOUBLE",
  url: "https://scoring.example.com/lead",
  header_name: "Authorization",
  header_value: "Bearer {{secret:SCORING_KEY}}",
  batch_size: 100,
  timeout_seconds: 15,
  cache_hours: 24,
  ...over,
});

let lake: LocalLake;
beforeEach(async () => {
  lake = await openLocalLake();
  await lake.c.run("CREATE SCHEMA crm");
  await lake.c.run(
    "CREATE TABLE crm.leads AS SELECT * FROM (VALUES (1, 'Acme', 120), (2, 'Initech', 40), (3, 'Acme', 120), (4, 'Hooli', NULL)) t(id, company, employees)",
  );
  store.fns = [fnRow()];
  store.cache = new Map();
  store.hosts = ["scoring.example.com"];
  store.cap = 1000;
  store.audits = [];
  store.lookups = 0;
  calls = [];
  answer = (b) => ({ json: { results: b.rows.map((r) => (r[1] as number) / 100) } });
});
afterEach(() => lake.close());

const rows = async (sql: string) =>
  (await (await lake.c.run(sql)).getRows()).map((r) =>
    r.map((v) => (v === null ? null : String(v))),
  );

/** A statement as runLakehouseStatement runs one: register, then the pass loop. */
async function run(sql: string, opts: { write?: boolean } = {}) {
  const remote = await server.registerRemoteFunctionsFor(lake.c, "u1", sql, { fetcher });
  return runWithAiSql(lake.c, "u1", sql, async () => rows(sql), { remote, write: opts.write });
}

const def = (over: Partial<import("@/lib/remoteFunctions").RemoteFunctionDef> = {}) => ({
  name: "score_lead",
  params: [{ name: "company", type: "VARCHAR" }],
  returns: "DOUBLE",
  url: "https://scoring.example.com/lead",
  headerName: "Authorization",
  headerValue: "Bearer {{secret:SCORING_KEY}}",
  batchSize: 100,
  timeoutSeconds: 15,
  cacheHours: 24,
  ...over,
});

describe("what may be saved", () => {
  const hosts = ["scoring.example.com", "*.models.example.net"];
  const why = (over: Parameters<typeof def>[0]) => lib.remoteFunctionShapeProblem(def(over), hosts);

  it("takes an HTTPS endpoint on the admin's list, with the credential from a secret", () => {
    expect(why({})).toBeNull();
    expect(why({ url: "https://eu.models.example.net/v1/score" })).toBeNull();
    expect(why({ headerName: null, headerValue: null })).toBeNull();
  });

  it("refuses a host the admin has not listed, and says where it is listed", () => {
    expect(why({ url: "https://evil.example.org/x" })).toMatch(
      /evil\.example\.org is not on this instance's list[\s\S]*Remote function hosts/,
    );
    expect(why({ url: "https://models.example.net/x" })).toMatch(/not on this instance's list/);
    expect(lib.remoteFunctionShapeProblem(def(), [])).toBe(lib.REMOTE_FUNCTIONS_OFF);
  });

  it("refuses plain HTTP, and a credential in the address", () => {
    expect(why({ url: "http://scoring.example.com/lead" })).toMatch(/must start with https:\/\//);
    expect(why({ url: "https://me:pw@scoring.example.com/lead" })).toMatch(
      /no user name or password/,
    );
    expect(why({ url: "scoring.example.com" })).toMatch(/not an address/);
  });

  it("stores a header value only as a secret reference", () => {
    expect(why({ headerValue: "Bearer sk-abc" })).toMatch(/use a saved secret/);
    expect(why({ headerValue: "{{secret:SCORING_KEY}}", headerName: "X-Api-Key" })).toBeNull();
    expect(why({ headerName: "Content-Type" })).toMatch(/set by the request itself/);
    expect(why({ headerName: "Bad Header" })).toMatch(/letters, digits and hyphens/);
  });

  it("checks the name, the types and the limits", () => {
    expect(why({ name: "ai_score" })).toMatch(/kept for the AI functions/);
    expect(why({ name: "Score" })).toMatch(/lower-case/);
    expect(why({ params: [] })).toMatch(/at least one value/);
    expect(why({ params: [{ name: "x", type: "any" }] })).toMatch(/choose a type/);
    expect(why({ returns: "any" })).toMatch(/Returns/);
    expect(why({ batchSize: 0 })).toMatch(/Rows per request: 1 to 1000/);
    expect(why({ timeoutSeconds: 500 })).toMatch(/1 to 120/);
    expect(why({ cacheHours: -1 })).toMatch(/0 asks every time/);
  });

  it("reads the admin's list as typed: commas, spaces, lines, wildcards", () => {
    expect(lib.parseRemoteHosts("scoring.example.com, *.models.example.net\napi.x.io")).toEqual({
      ok: true,
      hosts: ["scoring.example.com", "*.models.example.net", "api.x.io"],
    });
    expect(lib.parseRemoteHosts("*.com").ok).toBe(false);
    expect(lib.parseRemoteHosts("")).toEqual({ ok: true, hosts: [] });
  });
});

describe("an answer is checked against the result type", () => {
  it("converts what fits and refuses what does not", () => {
    expect(lib.answerText(0.5, "DOUBLE")).toEqual({ ok: true, text: "0.5" });
    expect(lib.answerText("12345678901234567890", "DECIMAL(38,10)")).toEqual({
      ok: true,
      text: "12345678901234567890",
    });
    expect(lib.answerText(1.5, "INTEGER")).toEqual({ ok: false });
    expect(lib.answerText("high", "DOUBLE")).toEqual({ ok: false });
    expect(lib.answerText(true, "BOOLEAN")).toEqual({ ok: true, text: "true" });
    expect(lib.answerText({ a: 1 }, "JSON")).toEqual({ ok: true, text: '{"a":1}' });
    expect(lib.answerText({ a: 1 }, "VARCHAR")).toEqual({ ok: false });
    expect(lib.answerText(null, "DATE")).toEqual({ ok: true, text: null });
    expect(lib.answerText("2026-01-31", "DATE")).toEqual({ ok: true, text: "2026-01-31" });
  });
});

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("a statement that calls one", { timeout: 60_000 }, () => {
  it("sends each distinct row once, never a NULL one, and reads the answers in order", async () => {
    const { result, remote } = await run(
      "SELECT id, score_lead(company, employees) AS score FROM crm.leads ORDER BY id",
    );
    expect(result).toEqual([
      ["1", "1.2"],
      ["2", "0.4"],
      ["3", "1.2"],
      ["4", null],
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://scoring.example.com/lead");
    expect(calls[0]!.body.function).toBe("score_lead");
    // Values as JSON: the number stays a number.
    expect(calls[0]!.body.rows.sort()).toEqual([
      ["Acme", 120],
      ["Initech", 40],
    ]);
    expect(calls[0]!.headers.Authorization).toBe("Bearer sek-123456");
    expect(calls[0]!.init.maxRedirects).toBe(0);
    expect(remote).toMatchObject({
      requests: 1,
      rows: 2,
      cached: 0,
      hosts: ["scoring.example.com"],
    });
    expect(store.audits.at(-1)).toMatchObject({
      action: "lakehouse.remote_functions",
      detail: { functions: ["score_lead"], requests: 1, rows: 2, passes: 2 },
    });
  });

  it("sends a date as its text and casts each answer to the result type", async () => {
    store.fns = [
      fnRow({
        name: "next_workday",
        params: [{ name: "d", type: "DATE" }],
        returns: "DATE",
      }),
    ];
    answer = (b) => ({ json: { results: b.rows.map(() => "2026-02-02") } });
    const { result } = await run("SELECT next_workday(DATE '2026-01-31') AS d");
    expect(calls[0]!.body.rows).toEqual([["2026-01-31"]]);
    expect(result).toEqual([["2026-02-02"]]);
    expect(await rows("SELECT typeof(DATE '2026-02-02')")).toEqual([["DATE"]]);
  });

  it("goes in batches of the function's size", async () => {
    store.fns = [fnRow({ batch_size: 2 })];
    await lake.c.run(
      "INSERT INTO crm.leads VALUES (5, 'Globex', 10), (6, 'Umbrella', 20), (7, 'Stark', 30)",
    );
    await run("SELECT score_lead(company, employees) FROM crm.leads");
    expect(calls.map((c) => c.body.rows.length).sort()).toEqual([1, 2, 2]);
  });

  it("answers a row it has seen from the cache, for the function's hours", async () => {
    await run("SELECT score_lead(company, employees) FROM crm.leads");
    calls = [];
    const { remote } = await run("SELECT score_lead(company, employees) FROM crm.leads");
    expect(calls).toHaveLength(0);
    expect(remote).toMatchObject({ requests: 0, cached: 2 });
    // 0 hours: asked every time, nothing kept.
    store.fns = [fnRow({ cache_hours: 0 })];
    store.cache = new Map();
    await run("SELECT score_lead(company, employees) FROM crm.leads");
    expect(store.cache.size).toBe(0);
  });

  it("refuses more values than the instance allows, before any call", async () => {
    store.cap = 1;
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /would send 2 values to remote functions; this instance allows 1 per statement/,
    );
    expect(calls).toHaveLength(0);
  });

  it("names the function when the endpoint answers wrongly, and never shows the secret", async () => {
    answer = () => ({ json: { results: [1] } });
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /score_lead\(\): scoring\.example\.com answered 1 result for 2 rows; it must answer one per row/,
    );
    answer = (b) => ({ json: { results: b.rows.map(() => "high") } });
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /answered "high" for a row, which is not DOUBLE/,
    );
    answer = () => ({ json: { scores: [] } });
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /answered without "results"/,
    );
    // One value where a list belongs, as an echo service answers a single one.
    answer = () => ({ json: { results: "high" } });
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /answered "results" as "high", not a list\. It should answer \{"results": \[\.\.\.\]\}/,
    );
    // An endpoint that echoes the request's header in its error.
    answer = () => ({ status: 401, text: "bad token: Bearer sek-123456" });
    const err = await run("SELECT score_lead(company, employees) FROM crm.leads").catch(
      (e: Error) => e,
    );
    expect((err as Error).message).toMatch(
      /answered 401, refusing the credential\. Check the header and its secret \(Edit\).*It said: bad token: •••/,
    );
    expect((err as Error).message).not.toContain("sek-123456");
  });

  it("calls a redirect a redirect: the host answered, it was not out of reach", async () => {
    // safeFetch follows no redirect for a remote function and throws instead.
    answer = () => ({ throws: "Too many redirects" });
    const err = await run("SELECT score_lead(company, employees) FROM crm.leads").catch(
      (e: Error) => e,
    );
    expect(calls[0]?.init.maxRedirects).toBe(0);
    expect((err as Error).message).toBe(
      "score_lead(): scoring.example.com answered with a redirect; a remote function's URL must answer itself, so put the address it sends you to in the URL (Edit).",
    );
    answer = () => ({ throws: "getaddrinfo ENOTFOUND scoring.example.com" });
    await expect(run("SELECT score_lead(company, employees) FROM crm.leads")).rejects.toThrow(
      /could not reach scoring\.example\.com: getaddrinfo ENOTFOUND/,
    );
  });

  it("says what each refusal means and what to change", async () => {
    const { remoteStatusProblem } = await import("@/lib/remoteFunctions");
    expect(remoteStatusProblem("f", "h.example.com", 403, "")).toBe(
      "f(): h.example.com answered 403, refusing the credential. Check the header and its secret (Edit), or whether the endpoint expects another header.",
    );
    expect(remoteStatusProblem("f", "h.example.com", 404, "")).toMatch(
      /no such address\. Check the URL's path/,
    );
    expect(remoteStatusProblem("f", "h.example.com", 413, "")).toMatch(/Lower Rows per request/);
    expect(remoteStatusProblem("f", "h.example.com", 429, "slow down")).toMatch(
      /too many requests\..*It said: slow down$/,
    );
    expect(remoteStatusProblem("f", "h.example.com", 502, "")).toMatch(
      /the endpoint itself failed/,
    );
    expect(remoteStatusProblem("f", "h.example.com", 400, "bad row")).toBe(
      "f(): h.example.com answered 400, refusing the request. It said: bad row",
    );
  });

  it("refuses a host taken off the admin's list since the function was saved", async () => {
    store.hosts = ["other.example.com"];
    await expect(
      server.registerRemoteFunctionsFor(lake.c, "u1", "SELECT score_lead('a', 1)", { fetcher }),
    ).rejects.toThrow(/score_lead\(\): URL: scoring\.example\.com is not on this instance's list/);
    store.hosts = [];
    await expect(
      server.registerRemoteFunctionsFor(lake.c, "u1", "SELECT score_lead('a', 1)", { fetcher }),
    ).rejects.toThrow(/Remote functions are off on this instance/);
  });

  it("registers nothing, and reads nothing, for a statement that calls none", async () => {
    expect(
      await server.registerRemoteFunctionsFor(
        lake.c,
        "u1",
        "SELECT upper(company) FROM crm.leads",
        {
          fetcher,
        },
      ),
    ).toBeNull();
    // Nor for a CTE, a join USING, an IN list or VALUES, which read as calls.
    expect(
      await server.registerRemoteFunctionsFor(
        lake.c,
        "u1",
        "WITH s AS (SELECT * FROM crm.leads) SELECT a.id FROM s a JOIN s b USING (id) WHERE a.id IN (1, 2) OR EXISTS (SELECT 1) OR (a.id, a.company) IN (VALUES (1, 'x'))",
        { fetcher },
      ),
    ).toBeNull();
    expect(store.lookups).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("applies a write once, with every answer, on the lakehouse", async () => {
    await lake.c.run("CREATE TABLE crm.scores (id INTEGER, score DOUBLE)");
    const sql =
      "INSERT INTO crm.scores SELECT id, score_lead(company, employees) FROM crm.leads WHERE employees IS NOT NULL";
    await run(sql, { write: true });
    expect(await rows("SELECT id, score FROM crm.scores ORDER BY id")).toEqual([
      ["1", "1.2"],
      ["2", "0.4"],
      ["3", "1.2"],
    ]);
  });
});

describe("the wiring", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");

  it("registers them in the statement path, and keeps them out of views, procedures, feeds and the cache", () => {
    expect(core).toContain("const remote = await registerRemoteFunctionsFor(c, userId, sql, {");
    expect(core).toMatch(/A view cannot call remote functions/);
    expect(core).toMatch(/A procedure cannot call remote functions/);
    expect(core).toMatch(/reads a change feed cannot call remote functions/);
    expect(core).toMatch(/!usesChanges &&[\s\S]{0,200}!remote &&/);
    expect(core).toContain("remote,\n            },");
  });

  it("refuses them in words where a statement's passes do not run", () => {
    for (const [file, words] of [
      [
        // Explain, for the Lakehouse and Query history alike.
        "src/utils/lakehouse/profile.server.ts",
        "Explain cannot run a statement that calls remote functions",
      ],
      [
        "src/utils/lakehouse/matviews.server.ts",
        "A materialized view cannot call remote functions",
      ],
      ["src/utils/sqlModels/run.server.ts", "A SQL model cannot call remote functions"],
      ["src/utils/lakehouse/sandboxLake.server.ts", "which a sandbox's read cannot"],
      // Saved definitions that could never call one: refused when saved.
      ["src/utils/sqlProcedures.functions.ts", "A procedure cannot call remote functions"],
      [
        "src/utils/sqlFunctions.functions.ts",
        "Body: a function of yours cannot call remote functions",
      ],
    ] as const) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toContain("refuseRemoteFunctionsIn(");
      expect(src, file).toContain(words);
    }
    // A materialized view that calls one is refused before it is saved, not
    // saved and then failed at its first build (found in the UI test).
    const mv = readFileSync("src/utils/lakehouse/matviews.server.ts", "utf8");
    const save = mv.slice(mv.indexOf("export async function saveMatviewForUser("));
    expect(save.indexOf("matviewRemoteRefusal")).toBeGreaterThan(0);
    expect(save.indexOf("matviewRemoteRefusal")).toBeLessThan(
      save.indexOf('.from("lakehouse_materialized_views")'),
    );
    const proc = readFileSync("src/utils/sqlProcedures.functions.ts", "utf8");
    const procSave = proc.slice(proc.indexOf("export const saveSqlProcedure"));
    expect(procSave.indexOf("refuseRemoteFunctionsIn(")).toBeGreaterThan(0);
    expect(procSave.indexOf("refuseRemoteFunctionsIn(")).toBeLessThan(
      procSave.indexOf('.from("lakehouse_procedures")'),
    );
    // Before the body check, which would say there is no such function.
    const fn = readFileSync("src/utils/sqlFunctions.functions.ts", "utf8");
    expect(fn.indexOf("refuseRemoteFunctionsIn(")).toBeGreaterThan(0);
    expect(fn.indexOf("refuseRemoteFunctionsIn(")).toBeLessThan(
      fn.indexOf("await functionProblem(c, def, others)"),
    );
  });

  it("refuses a name SQL keeps for itself when one is saved", () => {
    const save = readFileSync("src/utils/remoteFunctions.functions.ts", "utf8");
    expect(save).toContain("if ((await sqlWordNames(c)).has(def.name)) {");
    expect(save).toContain("is a word SQL keeps for itself");
  });

  // Asks the real engine's parser: quick alone, slow under the whole suite.
  it(
    "makes the typed front one statement the parser reads as one",
    { timeout: 60_000 },
    async () => {
      const sql = lib.remoteMacroSql({
        name: "score_lead",
        params: [
          { name: "company", type: "VARCHAR" },
          { name: "employees", type: "INTEGER" },
        ],
        returns: "DOUBLE",
      });
      expect((await lake.c.extractStatements(sql)).count).toBe(1);
    },
  );
});
