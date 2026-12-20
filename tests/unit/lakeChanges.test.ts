// A pipeline's change-data-capture source on the built-in lakehouse
// (src/utils/lakehouse/lakeChanges.server.ts), on a real DuckLake: the events
// between two snapshots, applied in order, take a copy of the table to what it
// is now, whatever was done to it in between.
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const { lakeChangesSql } = await import("@/utils/lakehouse/lakeChanges.server");

let dir: string;
let c: DuckDBConnection;
const rows = async (sql: string) => (await (await c.run(sql)).getRows()) as unknown[][];
const deps = {
  accessibleSchemas: async () => [{ name: "shop" }, { name: "files", lake_source_id: "x" }],
  policedReadRefusal: async (_u: string, _s: string, table: string) =>
    table === "policed" ? "it has a policy" : null,
};
const spec = (table = "orders", snapshot = true) => ({
  label: "orders",
  schema: "shop",
  table,
  snapshot,
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "lake-changes-"));
  const fwd = dir.replace(/\\/g, "/");
  c = (await (await DuckDBInstance.create(":memory:")).connect()) as DuckDBConnection;
  await c.run("INSTALL ducklake; LOAD ducklake;");
  await c.run(`ATTACH 'ducklake:${fwd}/meta.ducklake' AS lake (DATA_PATH '${fwd}/data')`);
  await c.run("USE lake; CREATE SCHEMA shop;");
}, 120_000);
afterAll(() => {
  c.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

/** A copy of the table, kept by applying each read's events in order. */
async function apply(copy: Map<number, unknown>, sql: string): Promise<string[]> {
  const done: string[] = [];
  const out = await rows(
    `SELECT id, v, _cdc_action, _cdc_deleted, _cdc_seq FROM (${sql}) ORDER BY _cdc_seq`,
  );
  for (const [id, v, action, gone] of out) {
    done.push(`${action as string}${Number(id)}`);
    if (gone) copy.delete(Number(id));
    else copy.set(Number(id), v);
  }
  return done;
}
const now = async (table = "orders") =>
  new Map(
    (await rows(`SELECT id, v FROM shop.${table} ORDER BY id`)).map(([i, v]) => [Number(i), v]),
  );
const sorted = (m: Map<number, unknown>) => new Map([...m].sort((a, b) => a[0] - b[0]));

describe("a lakehouse table's changes between two runs", () => {
  it("reads the table first, then what changed, however it changed", async () => {
    await c.run(
      "CREATE TABLE shop.orders AS SELECT * FROM (VALUES (1, 'a'), (2, 'b'), (3, 'c')) t(id, v)",
    );
    const copy = new Map<number, unknown>();
    const first = await lakeChangesSql(c, "u", spec(), null, deps);
    expect(first.snapshot).toBe(true);
    expect(await apply(copy, first.sql)).toEqual(["I1", "I2", "I3"]);

    // Nothing new: no rows, the same columns, the same place.
    const quiet = await lakeChangesSql(c, "u", spec(), first.until, deps);
    expect(quiet.until).toBe(first.until);
    expect(await apply(copy, quiet.sql)).toEqual([]);

    await c.run("UPDATE shop.orders SET v = 'B' WHERE id = 2");
    await c.run("DELETE FROM shop.orders WHERE id = 1");
    await c.run("INSERT INTO shop.orders VALUES (4, 'd'), (1, 'again')");
    await c.run("UPDATE shop.orders SET id = 30 WHERE id = 3"); // a key that moved
    const next = await lakeChangesSql(c, "u", spec(), first.until, deps);
    expect(next.snapshot).toBe(false);
    const done = await apply(copy, next.sql);
    // An update is the row before, gone, then the row after.
    expect(done.slice(0, 2)).toEqual(["D2", "U2"]);
    expect(sorted(copy)).toEqual(await now());

    // A column added in between.
    await c.run("ALTER TABLE shop.orders ADD COLUMN extra INTEGER");
    await c.run("INSERT INTO shop.orders VALUES (5, 'e', 9)");
    const added = await lakeChangesSql(c, "u", spec(), next.until, deps);
    await apply(copy, added.sql);
    expect(sorted(copy)).toEqual(await now());

    // The table made again: the old one's rows go, the new one's come in.
    await c.run(
      "CREATE OR REPLACE TABLE shop.orders AS SELECT * FROM (VALUES (2, 'new'), (9, 'z')) t(id, v)",
    );
    const made = await lakeChangesSql(c, "u", spec(), added.until, deps);
    await apply(copy, made.sql);
    expect(sorted(copy)).toEqual(await now());
    expect(copy.size).toBe(2);
  }, 60_000);

  it("takes no rows on a first run with the snapshot off, and a sample for a preview", async () => {
    const off = await lakeChangesSql(c, "u", spec("orders", false), null, deps);
    expect(off.snapshot).toBe(false);
    expect(await rows(off.sql)).toEqual([]);
    const seen = await lakeChangesSql(c, "u", spec(), 1, deps, 1);
    expect(await rows(seen.sql)).toHaveLength(1);
  });

  it("refuses a mount, a policed table, a missing one, and snapshots already gone", async () => {
    const ask = (s: { schema?: string; table?: string }, since: number | null = null) =>
      lakeChangesSql(c, "u", { ...spec(), ...s }, since, deps);
    await expect(ask({ schema: "files" })).rejects.toThrow(/a mount has no changes/);
    await expect(ask({ schema: "theirs" })).rejects.toThrow(/No access/);
    await expect(ask({ table: "policed" })).rejects.toThrow(/has a policy/);
    await expect(ask({ table: "nope" })).rejects.toThrow(/does not exist/);
    await c.run("INSERT INTO shop.orders VALUES (10, 'x')");
    // Every snapshot but the newest, which the engine always keeps.
    await c.run("CALL ducklake_expire_snapshots('lake', older_than => now())");
    await expect(ask({}, 1)).rejects.toThrow(/no longer keeps snapshot/);
  });
});
