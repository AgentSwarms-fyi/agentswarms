// R700: a write that calls ai_* functions is applied once, answered.
//
// A statement with AI calls runs in passes: the first answers each miss with
// NULL and writes it down, the misses are answered, and the statement runs
// again. Each pass ran as its own statement, so for a write each pass also
// COMMITTED on its own. FOUND WRITING THE AI SQL DOCS: the page's own example,
// CREATE TABLE … AS SELECT …, ai_classify(…), left a table of NULLs behind
// and then failed on "already exists"; an INSERT … SELECT inserted its rows
// twice, once with NULLs. And a Cancel that came while the model was being
// asked interrupted nothing, so the next pass ran and the write was applied
// under a page that said nothing was.
import { readFileSync } from "node:fs";

import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const modelCalls: string[] = [];
let onModelCall: (() => void) | null = null;

vi.mock("@/integrations/supabase/client.server", () => {
  // The durable answer cache, empty: every answer comes from the model.
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    gt: () => Promise.resolve({ data: [], error: null }),
    upsert: () => Promise.resolve({ error: null }),
  };
  return { supabaseAdmin: { from: () => chain } };
});
vi.mock("@/utils/notebookRuntime/config.server", () => ({
  getPlatformResources: async () => ({
    aiSqlDefaultModel: "",
    aiSqlMaxCallsPerStatement: 200,
    aiSqlCacheTtlDays: 30,
  }),
}));
vi.mock("@/utils/providers/defaultModel.server", () => ({
  chooseModel: async () => ({ ok: true, spec: "openai/gpt-4o-mini", fellBack: null }),
  parseModelSpec: () => null,
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => undefined }));
vi.mock("@/utils/internalChat.server", () => ({
  internalChatText: async (args: { user: string }) => {
    modelCalls.push(args.user);
    onModelCall?.();
    const zone = /Paris|Berlin/.test(args.user)
      ? "emea"
      : /Tokyo/.test(args.user)
        ? "apac"
        : "americas";
    return { text: zone, cost: null };
  },
}));

const { runWithAiSql } = await import("@/utils/aiSql/run.server");

let inst: DuckDBInstance;
let conn: DuckDBConnection;

beforeEach(async () => {
  modelCalls.length = 0;
  onModelCall = null;
  inst = await DuckDBInstance.create(":memory:");
  conn = await inst.connect();
  await conn.run(
    "CREATE TABLE cities AS SELECT * FROM (VALUES ('Paris'), ('Tokyo'), ('Boston'), ('Berlin')) t(city)",
  );
});
afterEach(() => {
  conn.closeSync();
});

const count = async (sql: string) =>
  Number((await conn.runAndReadAll(sql)).getRows()[0][0] as number | bigint);

const run = (sql: string, opts: { write?: boolean; stopped?: () => boolean } = {}) =>
  runWithAiSql(conn, "u1", sql, () => conn.runAndReadAll(sql), opts);

describe("a write with AI calls", () => {
  it("CREATE TABLE … AS builds the table once, every row answered", async () => {
    const out = await run(
      "CREATE TABLE zoned AS SELECT city, ai_classify(city, 'americas, emea, apac') AS zone FROM cities",
      { write: true },
    );
    expect(out.ai?.calls).toBe(4);
    expect(await count("SELECT count(*) FROM zoned")).toBe(4);
    expect(await count("SELECT count(*) FROM zoned WHERE zone IS NULL")).toBe(0);
    const rows = (await conn.runAndReadAll("SELECT city, zone FROM zoned ORDER BY city")).getRows();
    expect(rows).toEqual([
      ["Berlin", "emea"],
      ["Boston", "americas"],
      ["Paris", "emea"],
      ["Tokyo", "apac"],
    ]);
  });

  it("INSERT … SELECT inserts each row once, not once with NULLs and once answered", async () => {
    await conn.run("CREATE TABLE zones (city VARCHAR, zone VARCHAR)");
    await run(
      "INSERT INTO zones SELECT city, ai_classify(city, 'americas, emea, apac') FROM cities",
      { write: true },
    );
    expect(await count("SELECT count(*) FROM zones")).toBe(4);
    expect(await count("SELECT count(*) FROM zones WHERE zone IS NULL")).toBe(0);
  });

  it("was applied twice before, which is what the transaction is for", async () => {
    // The old behaviour, kept as the reason: no transaction, two inserts.
    await conn.run("CREATE TABLE zones (city VARCHAR, zone VARCHAR)");
    await run(
      "INSERT INTO zones SELECT city, ai_classify(city, 'americas, emea, apac') FROM cities",
    );
    expect(await count("SELECT count(*) FROM zones")).toBe(8);
    expect(await count("SELECT count(*) FROM zones WHERE zone IS NULL")).toBe(4);
  });

  it("leaves nothing, and no open transaction, when a pass fails", async () => {
    await conn.run("CREATE TABLE zones (city VARCHAR, zone VARCHAR NOT NULL)");
    // A miss is NULL on the first pass, which the NOT NULL column refuses.
    await expect(
      run("INSERT INTO zones SELECT city, ai_classify(city, 'north, south') FROM cities", {
        write: true,
      }),
    ).rejects.toThrow(/NOT NULL/i);
    expect(await count("SELECT count(*) FROM zones")).toBe(0);
    // And the connection is usable afterwards: no transaction left open.
    await conn.run("INSERT INTO zones VALUES ('x', 'y')");
    expect(await count("SELECT count(*) FROM zones")).toBe(1);
  });

  it("stops asking the model, and applies nothing, once the caller has stopped", async () => {
    let stop = false;
    onModelCall = () => {
      stop = true;
    };
    await expect(
      run(
        "CREATE TABLE zoned AS SELECT city, ai_classify(city, 'americas, emea, apac') AS zone FROM cities",
        { write: true, stopped: () => stop },
      ),
    ).rejects.toThrow(/Stopped between passes/);
    // Four calls in flight at most; none started after the stop.
    expect(modelCalls.length).toBeLessThanOrEqual(4);
    const tables = await count(
      "SELECT count(*) FROM information_schema.tables WHERE table_name = 'zoned'",
    );
    expect(tables).toBe(0);
  });

  it("asks nothing more of the model once stopped, with more misses than calls in flight", async () => {
    await conn.run("CREATE TABLE many AS SELECT 'city ' || range AS city FROM range(40)");
    let stop = false;
    onModelCall = () => {
      stop = true;
    };
    await expect(
      run(
        "CREATE TABLE zoned AS SELECT city, ai_classify(city, 'americas, emea, apac') AS zone FROM many",
        { write: true, stopped: () => stop },
      ),
    ).rejects.toThrow(/Stopped between passes/);
    // 40 misses; each of the 4 workers took one before it saw the stop.
    expect(modelCalls.length).toBeLessThanOrEqual(4);
  });
});

describe("a read with AI calls", () => {
  it("runs without a transaction, as before", async () => {
    const out = await run(
      "SELECT city, ai_classify(city, 'americas, emea, apac') AS zone FROM cities ORDER BY city",
    );
    expect(out.result.getRows().map((r) => r[1])).toEqual(["emea", "americas", "emea", "apac"]);
  });
});

describe("the lakehouse and the local engine pass what the runner needs", () => {
  it("tells the runner a write is a write, and when the statement was stopped", () => {
    const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
    expect(core).toContain('write: classified.kind !== "select",');
    expect(core).toContain("stopped: () => stopped !== null,");
    // A stop while nothing ran on the engine is honoured before it starts again.
    expect(core).toContain('if (stopped) throw new Error("Stopped before it ran.");');
    // A signal already aborted when the listener is added.
    expect(core).toContain('if (opts?.signal?.aborted) stop("cancel");');
  });

  it("lets the local engine's time limit stop the passes too", () => {
    const local = readFileSync("src/utils/data/duckdb.server.ts", "utf8");
    expect(local).toContain("stopped: () => timedOut,");
  });
});
