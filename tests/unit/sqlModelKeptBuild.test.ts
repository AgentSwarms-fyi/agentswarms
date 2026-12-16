// Building incremental and history SQL models, and keeping models fresh
// (SQL round 3). buildKept runs on a real DuckDB; the upstream check, which
// reads the lakehouse catalog's own tables, on a fake that answers by SQL.
import { type DuckDBConnection } from "@duckdb/node-api";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openLocalLake, type LocalLake } from "./localLake";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const { buildKept, upstreamChangedSince } = await import("@/utils/sqlModels/kept.server");
const { nextModelRunAt } = await import("@/utils/sqlModels/run.server");
const { sqlModelDefinition } = await import("@/lib/sqlModels");

let lake: LocalLake;
let c: DuckDBConnection;
const T = '"m"."tgt"';
const BODY = "SELECT id, status, updated_at FROM m.src";

beforeEach(async () => {
  // A real DuckLake, the catalog lakehouse tables live in (localLake.ts).
  lake = await openLocalLake();
  c = lake.c;
  await c.run("CREATE SCHEMA m");
  await c.run("CREATE TABLE m.src (id INTEGER, status VARCHAR, updated_at TIMESTAMPTZ)");
  await c.run(`INSERT INTO m.src VALUES (1, 'open', TIMESTAMPTZ '2026-12-10 10:00:00+00')`);
});
afterEach(() => lake.close());

const rows = async (sql: string) => (await c.runAndReadAll(sql)).getRows();
const incremental = {
  materialization: "incremental" as const,
  unique_key: ["id"],
  updated_column: "updated_at",
  lookback_hours: 0,
};

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("buildKept", { timeout: 60_000 }, () => {
  it("makes the table on the first build, then merges what is new", async () => {
    expect(
      await buildKept(c, {
        model: incremental,
        target: T,
        body: BODY,
        exists: false,
        fullRefresh: false,
      }),
    ).toEqual({ created: true, changed: null });
    await c.run(`INSERT INTO m.src VALUES (2, 'open', TIMESTAMPTZ '2026-12-11 10:00:00+00')`);
    await c.run(
      `UPDATE m.src SET status = 'paid', updated_at = TIMESTAMPTZ '2026-12-11 11:00:00+00' WHERE id = 1`,
    );
    const second = await buildKept(c, {
      model: incremental,
      target: T,
      body: BODY,
      exists: true,
      fullRefresh: false,
    });
    expect(second.created).toBe(false);
    expect(second.changed).toBe(2);
    expect(await rows(`SELECT id, status FROM ${T} ORDER BY id`)).toEqual([
      [1, "paid"],
      [2, "open"],
    ]);
  });

  it("refuses a spec that cannot work before it writes anything", async () => {
    await expect(
      buildKept(c, {
        model: { ...incremental, unique_key: [], updated_column: null },
        target: T,
        body: BODY,
        exists: false,
        fullRefresh: false,
      }),
    ).rejects.toThrow(/needs an updated-at column, a unique key, or both/);
    expect(await rows("SELECT count(*) FROM duckdb_tables() WHERE table_name = 'tgt'")).toEqual([
      [0n],
    ]);
  });

  it("says a changed SELECT needs a full rebuild, and a full rebuild takes it", async () => {
    await buildKept(c, {
      model: incremental,
      target: T,
      body: BODY,
      exists: false,
      fullRefresh: false,
    });
    const wider = "SELECT id, status, updated_at, 'x' AS region FROM m.src";
    await expect(
      buildKept(c, {
        model: incremental,
        target: T,
        body: wider,
        exists: true,
        fullRefresh: false,
      }),
    ).rejects.toThrow(/added "region" since its table was made\. Rebuild it in full/);
    expect(
      await buildKept(c, {
        model: incremental,
        target: T,
        body: wider,
        exists: true,
        fullRefresh: true,
      }),
    ).toEqual({ created: true, changed: null });
    expect((await rows(`DESCRIBE ${T}`)).map((r) => r[0])).toContain("region");
  });

  it("refuses a history model over a SELECT that repeats a key, naming one", async () => {
    await c.run(`INSERT INTO m.src VALUES (1, 'dup', TIMESTAMPTZ '2026-12-11 10:00:00+00')`);
    await expect(
      buildKept(c, {
        model: {
          materialization: "history",
          unique_key: ["id"],
          updated_column: null,
          lookback_hours: 0,
        },
        target: T,
        body: BODY,
        exists: false,
        fullRefresh: false,
      }),
    ).rejects.toThrow(/returns some keys more than once \(for example id = 1\)/);
  });

  it("asks for a full rebuild to start history over a table built plain", async () => {
    await c.run(`CREATE TABLE ${T} AS ${BODY}`);
    await expect(
      buildKept(c, {
        model: {
          materialization: "history",
          unique_key: ["id"],
          updated_column: null,
          lookback_hours: 0,
        },
        target: T,
        body: BODY,
        exists: true,
        fullRefresh: false,
      }),
    ).rejects.toThrow(/built without history columns \(as a plain table\)\. Rebuild it in full/);
  });
});

// A minute, as above: real DuckLake work in the test itself.
describe("a model kept fresh", { timeout: 60_000 }, () => {
  type Answer = unknown[][];
  const fake = (rules: [RegExp, Answer][]) =>
    ({
      run: async (sql: string) => ({
        getRows: () => rules.find(([re]) => re.test(sql))?.[1] ?? [],
      }),
    }) as unknown as DuckDBConnection;

  it("builds when a table it reads has a newer snapshot, and not otherwise", async () => {
    const tables = [{ schema: "sales", table: "orders" }];
    const lake = (newer: number) =>
      fake([
        [/ducklake_table t/, [["7"]]],
        [/lake\.snapshots\(\) WHERE snapshot_id > 120/, [[newer]]],
      ]);
    expect(await upstreamChangedSince(lake(1), tables, 120)).toBe(true);
    expect(await upstreamChangedSince(lake(0), tables, 120)).toBe(false);
  });

  it("builds when it was never built, or a table it read is gone", async () => {
    expect(await upstreamChangedSince(fake([]), [{ schema: "a", table: "b" }], null)).toBe(true);
    expect(
      await upstreamChangedSince(
        fake([[/ducklake_table t/, []]]),
        [{ schema: "a", table: "b" }],
        5,
      ),
    ).toBe(true);
  });

  it("checks every N minutes", () => {
    const from = new Date("2026-12-13T10:00:00Z");
    expect(nextModelRunAt("fresh", from, null, "UTC", 10)).toBe("2026-12-13T10:10:00.000Z");
  });

  it("skips the build when nothing upstream changed, in the sweep", () => {
    const runner = readFileSync("src/utils/sqlModels/run.server.ts", "utf8");
    expect(runner).toContain(
      "const names = await withoutUnchangedFresh(userId, claimedNames, freshClaimed);",
    );
    expect(runner).toContain(
      "if (!(await upstreamChangedSince(c, tables, model.built_at_snapshot))) unchanged.add(name);",
    );
  });
});

describe("saving", () => {
  it("leaves a model saved before these fields with the fingerprint its page holds", () => {
    const old = {
      name: "orders",
      description: null,
      schema_name: "sales",
      sql: "select 1",
      materialization: "table" as const,
      tests: [],
      tags: [],
      is_active: true,
      schedule: "daily",
      cron_expr: null,
      timezone: "UTC",
    };
    expect(Object.keys(sqlModelDefinition(old)).sort()).toEqual([
      "cron_expr",
      "description",
      "is_active",
      "materialization",
      "name",
      "schedule",
      "schema_name",
      "sql",
      "tags",
      "tests",
      "timezone",
    ]);
    expect(
      sqlModelDefinition({
        ...old,
        materialization: "incremental",
        unique_key: ["id"],
        updated_column: "u",
        lookback_hours: 3,
      }),
    ).toMatchObject({ unique_key: ["id"], updated_column: "u", lookback_hours: 3 });
  });

  it("refuses a spec that cannot build, at the save, in words", () => {
    const fns = readFileSync("src/utils/sqlModels.functions.ts", "utf8");
    expect(fns).toContain('"Keep fresh: say how often to check, in minutes (5 to 1,440)."');
    expect(fns).toContain('"A history model needs a unique key: the columns that identify a row."');
    expect(fns).toContain('materialization: z.enum(["table", "view", "incremental", "history"])');
  });
});

describe("before migration 20261225010000 (found in the UI test)", () => {
  // Every save wrote the round's four columns and the scheduler named one, so
  // on a database without the migration no model could be saved, every
  // successful build failed its stamp, and the scheduled pass read nothing.
  const fns = readFileSync("src/utils/sqlModels.functions.ts", "utf8");
  const run = readFileSync("src/utils/sqlModels/run.server.ts", "utf8");

  it("recognises both ways the database says a column is missing", () => {
    const re = new RegExp(/const MISSING_COLUMN = \/(.+)\/i;/.exec(fns)![1]!, "i");
    expect(
      re.test(
        "Could not find the 'fresh_within_minutes' column of 'sql_models' in the schema cache",
      ),
    ).toBe(true);
    expect(re.test('column "unique_key" of relation "sql_models" does not exist')).toBe(true);
    expect(re.test("duplicate key value violates unique constraint")).toBe(false);
  });

  it("saves a model that uses none of them without them, and names the migration for one that does", () => {
    expect(fns).toMatch(
      /if \(error && MISSING_COLUMN\.test\(error\.message\)\) \{\s*if \(usesKept\) \{/,
    );
    expect(fns).toContain("need migration 20261225010000. Apply it, then save again.");
    expect(fns).toMatch(
      /\(\{ data: row, error \} = await write\(patch\)\.select\("id"\)\.maybeSingle\(\)\);/,
    );
  });

  it("stamps the snapshot only for a model kept fresh, and the scheduler names no new column", () => {
    expect(run).toContain(
      'outcome === "built" && model.schedule === "fresh" ? builtAt : undefined,',
    );
    expect(run).not.toMatch(/\.select\("[^"]*fresh_within_minutes[^"]*"\)/);
  });
});

// A minute, as above: real DuckLake work in the test itself.
describe("keep fresh on a real lakehouse (found in the UI test)", { timeout: 60_000 }, () => {
  // The hourly flush of small writes into files, and file compaction, each
  // make a snapshot naming the table, though no row changed. Counted as a
  // change, every model kept fresh was rebuilt once an hour.
  it("is not woken by a flush or a compaction, and is by a real write", async () => {
    const { DuckDBInstance } = await import("@duckdb/node-api");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "fresh-")).replace(/\\/g, "/");
    const inst = await DuckDBInstance.create(":memory:");
    const db = await inst.connect();
    try {
      await db.run(
        `LOAD ducklake; ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data', DATA_INLINING_ROW_LIMIT 100); USE lake;`,
      );
      await db.run("CREATE SCHEMA s");
      await db.run("CREATE TABLE s.t (id INTEGER)");
      for (let i = 0; i < 3; i++) await db.run(`INSERT INTO s.t VALUES (${i})`);
      const newest = async () =>
        Number(
          (await (await db.run("SELECT max(snapshot_id) FROM lake.snapshots()")).getRows())[0]![0],
        );
      const built = await newest();
      const tables = [{ schema: "s", table: "t" }];
      await db.run("CALL ducklake_flush_inlined_data('lake')");
      await db.run("CALL ducklake_merge_adjacent_files('lake')");
      expect(await newest()).toBeGreaterThan(built);
      expect(await upstreamChangedSince(db, tables, built)).toBe(false);
      await db.run("INSERT INTO s.t VALUES (9)");
      expect(await upstreamChangedSince(db, tables, built)).toBe(true);
    } finally {
      db.closeSync();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
