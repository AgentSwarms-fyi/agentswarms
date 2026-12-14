// SQL models that keep their table between builds (SQL round 3).
//
// Run on DuckDB, the lakehouse's engine, build after build: what an
// incremental model reads and writes (late rows taken, an older copy never
// winning, one row per key, appends never doubling), and what a history
// model keeps (a version per change, a closed version for a key that left,
// no version for a new timestamp alone). The guards that refuse a spec that
// cannot work are checked in words.
import { type DuckDBConnection } from "@duckdb/node-api";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openLocalLake, type LocalLake } from "./localLake";

import {
  columnsChanged,
  historyBuildSql,
  historyCreateSql,
  incrementalSourceSql,
  incrementalWriteSql,
  keptTableProblem,
  type KeptTableSpec,
  type SourceColumn,
} from "@/lib/sqlModelIncremental";

let lake: LocalLake;
let c: DuckDBConnection;

beforeEach(async () => {
  // A real DuckLake, the catalog lakehouse tables live in (localLake.ts).
  lake = await openLocalLake();
  c = lake.c;
  await c.run("CREATE SCHEMA m");
  await c.run(
    "CREATE TABLE m.src (id INTEGER, status VARCHAR, amount INTEGER, updated_at TIMESTAMPTZ)",
  );
});
afterEach(() => lake.close());

const rows = async (sql: string) => (await c.runAndReadAll(sql)).getRows();
const cols = async (sql: string): Promise<SourceColumn[]> =>
  (await rows(`DESCRIBE ${sql}`)).map((r) => ({ name: String(r[0]), type: String(r[1]) }));
const BODY = "SELECT id, status, amount, updated_at FROM m.src";
const T = '"m"."tgt"';

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("an incremental model with a key and an updated-at column", { timeout: 60_000 }, () => {
  const spec: KeptTableSpec = { uniqueKey: ["id"], updatedColumn: "updated_at", lookbackHours: 24 };

  async function build() {
    const exists = (
      await rows("SELECT count(*) FROM duckdb_tables() WHERE table_name = 'tgt'")
    )[0]![0];
    if (!Number(exists)) {
      await c.run(`CREATE TABLE ${T} AS ${BODY}`);
      return;
    }
    const source = incrementalSourceSql(BODY, T, spec);
    await c.run(incrementalWriteSql(T, await cols(BODY), spec, source));
  }

  it("takes new rows, newer versions and late arrivals, and never lets an older copy win", async () => {
    await c.run(`INSERT INTO m.src VALUES
      (1, 'open', 10, TIMESTAMPTZ '2026-12-10 10:00:00+00'),
      (2, 'open', 20, TIMESTAMPTZ '2026-12-10 11:00:00+00')`);
    await build();
    // Next batch: 1 changes, 3 is new, 4 arrives late (inside the 24-hour lookback),
    // and an OLD copy of 2 turns up.
    await c.run("DELETE FROM m.src");
    await c.run(`INSERT INTO m.src VALUES
      (1, 'shipped', 10, TIMESTAMPTZ '2026-12-11 09:00:00+00'),
      (3, 'open', 30, TIMESTAMPTZ '2026-12-11 09:30:00+00'),
      (4, 'open', 40, TIMESTAMPTZ '2026-12-10 20:00:00+00'),
      (2, 'cancelled', 0, TIMESTAMPTZ '2026-12-09 08:00:00+00')`);
    await build();
    expect(await rows(`SELECT id, status FROM ${T} ORDER BY id`)).toEqual([
      [1, "shipped"],
      [2, "open"],
      [3, "open"],
      [4, "open"],
    ]);
  });

  it("keeps one row per key from a batch that holds two copies", async () => {
    await c.run("INSERT INTO m.src VALUES (1, 'open', 10, TIMESTAMPTZ '2026-12-10 10:00:00+00')");
    await build();
    await c.run(`INSERT INTO m.src VALUES
      (5, 'open', 50, TIMESTAMPTZ '2026-12-11 10:00:00+00'),
      (5, 'paid', 50, TIMESTAMPTZ '2026-12-11 11:00:00+00')`);
    await build();
    expect(await rows(`SELECT id, status FROM ${T} WHERE id = 5`)).toEqual([[5, "paid"]]);
  });

  it("reads only rows past the newest loaded one, less the lookback", () => {
    expect(incrementalSourceSql(BODY, T, spec)).toBe(
      `SELECT * FROM (${BODY}) AS src WHERE (SELECT max("updated_at") FROM ${T}) IS NULL OR src."updated_at" > (SELECT max("updated_at") FROM ${T}) - INTERVAL 24 HOUR QUALIFY row_number() OVER (PARTITION BY src."id" ORDER BY src."updated_at" DESC NULLS LAST) = 1`,
    );
  });
});

// A minute, as above: real DuckLake work in the test itself.
describe("an incremental model that appends", { timeout: 60_000 }, () => {
  const spec: KeptTableSpec = { uniqueKey: [], updatedColumn: "updated_at", lookbackHours: 0 };

  it("adds only rows newer than any already in the table", async () => {
    await c.run("INSERT INTO m.src VALUES (1, 'a', 1, TIMESTAMPTZ '2026-12-10 10:00:00+00')");
    await c.run(`CREATE TABLE ${T} AS ${BODY}`);
    await c.run("INSERT INTO m.src VALUES (2, 'b', 2, TIMESTAMPTZ '2026-12-10 11:00:00+00')");
    const write = incrementalWriteSql(
      T,
      await cols(BODY),
      spec,
      incrementalSourceSql(BODY, T, spec),
    );
    expect(write.startsWith(`INSERT INTO ${T} BY NAME`)).toBe(true);
    await c.run(write);
    await c.run(write); // a second build with nothing new adds nothing
    expect(await rows(`SELECT id FROM ${T} ORDER BY id`)).toEqual([[1], [2]]);
  });
});

// A minute, as above: real DuckLake work in the test itself.
describe("a history model", { timeout: 60_000 }, () => {
  const spec: KeptTableSpec = { uniqueKey: ["id"], updatedColumn: "updated_at", lookbackHours: 0 };

  it("keeps a version per change, closes a key that left, and ignores a new timestamp alone", async () => {
    await c.run(`INSERT INTO m.src VALUES
      (1, 'open', 10, TIMESTAMPTZ '2026-12-10 10:00:00+00'),
      (2, 'open', 20, TIMESTAMPTZ '2026-12-10 10:00:00+00'),
      (3, 'open', 30, TIMESTAMPTZ '2026-12-10 10:00:00+00')`);
    await c.run(historyCreateSql(T, BODY, spec));
    // 1 changes; 2 only gets a new timestamp; 3 leaves; 4 is new.
    await c.run("DELETE FROM m.src");
    await c.run(`INSERT INTO m.src VALUES
      (1, 'shipped', 10, TIMESTAMPTZ '2026-12-11 09:00:00+00'),
      (2, 'open', 20, TIMESTAMPTZ '2026-12-11 09:00:00+00'),
      (4, 'open', 40, TIMESTAMPTZ '2026-12-11 09:00:00+00')`);
    await c.run("BEGIN TRANSACTION");
    for (const sql of historyBuildSql(T, await cols(BODY), spec, BODY)) await c.run(sql);
    await c.run("COMMIT");
    const out = await rows(
      `SELECT id, status, valid_from::VARCHAR, valid_to IS NULL, is_current FROM ${T} ORDER BY id, valid_from`,
    );
    expect(out).toEqual([
      [1, "open", "2026-12-10 10:00:00+00", false, false],
      [1, "shipped", "2026-12-11 09:00:00+00", true, true],
      [2, "open", "2026-12-10 10:00:00+00", true, true],
      [3, "open", "2026-12-10 10:00:00+00", false, false],
      [4, "open", "2026-12-11 09:00:00+00", true, true],
    ]);
    // The old version of 1 ended when the new one began.
    expect(
      await rows(`SELECT valid_to::VARCHAR FROM ${T} WHERE id = 1 AND NOT is_current`),
    ).toEqual([["2026-12-11 09:00:00+00"]]);
  });

  it("is a no-op when nothing changed", async () => {
    await c.run("INSERT INTO m.src VALUES (1, 'open', 10, TIMESTAMPTZ '2026-12-10 10:00:00+00')");
    await c.run(historyCreateSql(T, BODY, spec));
    for (const sql of historyBuildSql(T, await cols(BODY), spec, BODY)) await c.run(sql);
    expect(await rows(`SELECT count(*) FROM ${T}`)).toEqual([[1n]]);
  });
});

describe("what a spec must have", () => {
  const columns: SourceColumn[] = [
    { name: "id", type: "INTEGER" },
    { name: "status", type: "VARCHAR" },
    { name: "updated_at", type: "TIMESTAMP WITH TIME ZONE" },
  ];
  const ok = (m: "incremental" | "history", spec: Partial<KeptTableSpec>) =>
    keptTableProblem(m, columns, { uniqueKey: [], updatedColumn: null, lookbackHours: 0, ...spec });

  it("accepts the shapes that work", () => {
    expect(ok("incremental", { uniqueKey: ["id"] })).toBeNull();
    expect(ok("incremental", { updatedColumn: "updated_at" })).toBeNull();
    expect(
      ok("incremental", { uniqueKey: ["id"], updatedColumn: "updated_at", lookbackHours: 72 }),
    ).toBeNull();
    expect(ok("history", { uniqueKey: ["id"] })).toBeNull();
  });

  it("explains each one that does not", () => {
    expect(ok("incremental", {})).toMatch(/needs an updated-at column, a unique key, or both/);
    expect(ok("incremental", { uniqueKey: ["nope"] })).toBe(
      'Unique key: the SELECT has no column "nope".',
    );
    expect(ok("incremental", { updatedColumn: "status" })).toMatch(
      /"status" is VARCHAR; it must be a DATE, TIMESTAMP or TIMESTAMPTZ/,
    );
    expect(ok("incremental", { uniqueKey: ["id"], lookbackHours: 5 })).toMatch(
      /needs an updated-at column to count back from/,
    );
    expect(ok("incremental", { updatedColumn: "updated_at", lookbackHours: 5 })).toMatch(
      /would be added twice/,
    );
    expect(
      ok("incremental", { uniqueKey: ["id"], updatedColumn: "updated_at", lookbackHours: 9000 }),
    ).toMatch(/0 to 8,760/);
    expect(ok("history", {})).toMatch(/needs a unique key/);
    expect(
      keptTableProblem("history", [...columns, { name: "is_current", type: "BOOLEAN" }], {
        uniqueKey: ["id"],
        updatedColumn: null,
        lookbackHours: 0,
      }),
    ).toMatch(/"is_current", which a history model adds itself/);
  });

  it("says what changed in the SELECT's shape, and that a full rebuild takes it", () => {
    expect(
      columnsChanged(
        [...columns, { name: "region", type: "VARCHAR" }],
        [...columns.slice(0, 2), { name: "updated_at", type: "TIMESTAMP" }],
        "incremental",
      ),
    ).toBe(
      'The model\'s SELECT added "region"; changed the type of "updated_at" since its table was made. Rebuild it in full to take the new shape.',
    );
    expect(
      columnsChanged(
        columns,
        [...columns, { name: "valid_from", type: "TIMESTAMP WITH TIME ZONE" }],
        "history",
      ),
    ).toBeNull();
  });
});
