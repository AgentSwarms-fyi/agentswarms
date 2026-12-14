// Every example on the SQL reference page runs in the Query tab.
//
// The page (docs.lakehouse_.sql.tsx) shows src/lib/sqlReference.ts. Each
// example here goes through what the Query tab does with a statement: the
// lakehouse's statement classifier, then, for a read, the parse that finds
// every schema and table function it touches (it must read only `sales` and
// call no refused table function), and for a write the scan for table
// functions. Then it runs on a real DuckLake, the lakehouse's catalog. An example the
// guard refuses, or the engine cannot run, fails here instead of on the page.
import { type DuckDBConnection } from "@duckdb/node-api";
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { openLocalLake, type LocalLake } from "./localLake";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const { classifyStatement, readTableFunctionNames, selectReferencedSchemas } =
  await import("@/utils/lakehouse/core.server");
const { calledNames } = await import("@/utils/lakehouse/sqlRefs");
const { findChangesCalls, replaceChangesCalls } = await import("@/utils/lakehouse/changesCall");
const { SQL_EXAMPLES, SQL_GROUPS, SQL_REFERENCE_TABLES } = await import("@/lib/sqlReference");

let lake: LocalLake;
let c: DuckDBConnection;
let tableFns: Set<string>;

const SEED = [
  `INSERT INTO sales.orders VALUES
    (1, 'acme', 'emea', DATE '2026-01-03', 120.00, 'shipped', '{"sku":"A1","tags":["gift","rush"],"ship":{"city":"Paris"}}', TIMESTAMPTZ '2026-01-03 10:00:00+00'),
    (2, 'acme', 'emea', DATE '2026-01-05', 80.00, 'open', '{"sku":"B2","tags":["rush"],"ship":{"city":"Lyon"}}', TIMESTAMPTZ '2026-01-05 09:00:00+00'),
    (3, 'globex', 'amer', DATE '2026-01-04', 2000.00, 'shipped', '{"sku":"A1","tags":[],"ship":{"city":"Austin"}}', TIMESTAMPTZ '2026-01-04 15:30:00+00'),
    (4, 'globex', 'amer', DATE '2026-01-09', NULL, 'open', '{"sku":"C3","tags":["bulk"],"ship":null}', TIMESTAMPTZ '2026-01-09 23:45:00+00')`,
  `INSERT INTO sales.orders_staging VALUES
    (2, 'acme', 'emea', DATE '2026-01-05', 85.00, 'shipped', '{"sku":"B2","tags":["rush"],"ship":{"city":"Lyon"}}', TIMESTAMPTZ '2026-01-10 08:00:00+00'),
    (5, 'initech', 'apac', DATE '2026-01-10', 300.00, 'open', '{"sku":"D4","tags":[],"ship":{"city":"Pune"}}', TIMESTAMPTZ '2026-01-10 08:05:00+00'),
    (5, 'initech', 'apac', DATE '2026-01-10', 300.00, 'open', '{"sku":"D4","tags":[],"ship":{"city":"Pune"}}', TIMESTAMPTZ '2026-01-10 08:05:00+00')`,
  `INSERT INTO sales.customers VALUES
    ('acme', 'Acme Ltd', 'silver', TIMESTAMPTZ '2026-01-08 00:00:00+00'),
    ('globex', 'Globex', 'gold', TIMESTAMPTZ '2026-01-01 00:00:00+00'),
    ('hooli', 'Hooli', 'bronze', TIMESTAMPTZ '2026-01-02 00:00:00+00')`,
  `INSERT INTO sales.customers_history VALUES
    ('acme', 'Acme Ltd', 'bronze', TIMESTAMPTZ '2025-06-01 00:00:00+00', NULL, true),
    ('globex', 'Globex', 'gold', TIMESTAMPTZ '2025-01-01 00:00:00+00', NULL, true)`,
  `INSERT INTO sales.staff VALUES (1, NULL, 'Ana'), (2, 1, 'Ben'), (3, 2, 'Chloe'), (4, 1, 'Dev')`,
  // Copied before the feed's changes: the feed then deletes it at the source.
  `INSERT INTO sales.orders_copy VALUES (3, 'globex', 'shipped', 2000.00, false)`,
];

beforeAll(async () => {
  // On a real DuckLake, like lakehouse tables: plain tables allow SQL the
  // lakehouse refuses (a MERGE with two WHEN MATCHED actions).
  lake = await openLocalLake();
  c = lake.c;
  await c.run("CREATE SCHEMA sales");
  for (const t of SQL_REFERENCE_TABLES) await c.run(t.create);
  for (const s of SEED) await c.run(s);
  tableFns = await readTableFunctionNames(c);
  // A stand-in with the lakehouse change reader's columns: snapshot_id,
  // rowid, change_type, then the table's own.
  await c.run(
    `CREATE TABLE sales.orders_changes AS
     SELECT 2::BIGINT AS snapshot_id, 0::BIGINT AS rowid, 'insert' AS change_type, * FROM sales.orders WHERE id = 1
     UNION ALL SELECT 3, 1, 'update_preimage', * FROM sales.orders WHERE id = 2
     UNION ALL SELECT 3, 1, 'update_postimage', * REPLACE ('shipped' AS status) FROM sales.orders WHERE id = 2
     UNION ALL SELECT 4, 2, 'delete', * FROM sales.orders WHERE id = 3`,
  );
});

afterAll(() => lake?.close());

describe("the SQL reference", () => {
  it("has examples for every group, with unique ids", () => {
    const ids = SQL_EXAMPLES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of SQL_GROUPS) {
      expect(
        SQL_EXAMPLES.some((e) => e.group === g.id),
        g.id,
      ).toBe(true);
    }
  });

  it("gives every group a heading on the page, where search finds it", () => {
    const page = readFileSync("src/routes/docs.lakehouse_.sql.tsx", "utf8");
    for (const g of SQL_GROUPS) {
      expect(page, g.id).toContain(`<H2 id="sql-${g.id}">`);
      expect(page, g.id).toContain(`<SqlExamples group="${g.id}" />`);
    }
  });

  // In page order, so the writes see the rows the earlier examples left.
  for (const example of SQL_EXAMPLES) {
    it(`runs "${example.title}" through the Query tab's guard and the engine`, async () => {
      const classified = classifyStatement(example.sql);
      if (classified.kind === "select") {
        const schemas = await selectReferencedSchemas(c, example.sql);
        for (const s of schemas) expect(s, `${example.id} reads schema ${s}`).toBe("sales");
      } else {
        const refused = calledNames(example.sql).filter((n) => tableFns.has(n));
        expect(refused, example.id).toEqual([]);
      }
      // changes(...) is expanded by the lakehouse alone; here it reads the
      // stand-in with the reader's columns.
      const runnable = example.usesChanges
        ? replaceChangesCalls(
            example.sql,
            findChangesCalls(example.sql),
            findChangesCalls(example.sql).map(() => "sales.orders_changes"),
          )
        : example.sql;
      expect(!!example.usesChanges, example.id).toBe(findChangesCalls(example.sql).length > 0);
      await c.run(runnable);
    });
  }

  it("leaves the history table with one current row per customer after the two SCD steps", async () => {
    const rows = (
      await c.runAndReadAll(
        "SELECT code, count(*) FILTER (WHERE is_current) AS current, count(*) AS versions FROM sales.customers_history GROUP BY code ORDER BY code",
      )
    ).getRows();
    // acme changed (tier silver → gold after the upsert): two versions;
    // globex unchanged: one; hooli new: one.
    expect(rows.map((r) => [r[0], Number(r[1]), Number(r[2])])).toEqual([
      ["acme", 1, 2],
      ["globex", 1, 1],
      ["hooli", 1, 1],
    ]);
  });

  it("took the late update and the new order in the incremental load, once each", async () => {
    const rows = (
      await c.runAndReadAll(
        "SELECT id, amount, status FROM sales.orders WHERE id IN (2, 5) ORDER BY id",
      )
    ).getRows();
    expect(rows.map((r) => [r[0], Number(r[1]), r[2]])).toEqual([
      [2, 85, "shipped"],
      [5, 300, "open"],
    ]);
  });
});

describe("the change-feed example", () => {
  it("left the copy with each row's latest state, and the deleted row marked", async () => {
    // One WHEN MATCHED action on a lakehouse table (found in the UI test): the
    // delete is a flag in the same UPDATE, not a second action.
    const rows = (
      await c.runAndReadAll("SELECT id, status, deleted FROM sales.orders_copy ORDER BY id")
    ).getRows();
    // 1 inserted; 2 updated to shipped (its post-image); 3 deleted at the source.
    expect(rows).toEqual([
      [1, "shipped", false],
      [2, "shipped", false],
      [3, "shipped", true],
    ]);
  });
});

describe("a MERGE with two WHEN MATCHED actions (found in the UI test)", () => {
  it("is refused by the lakehouse, and the statement path says so in words", async () => {
    let engine = "";
    await c
      .run(
        `MERGE INTO sales.orders_copy AS t USING (SELECT 1 AS id, 'x' AS status) AS s ON t.id = s.id
         WHEN MATCHED AND s.status = 'x' THEN DELETE WHEN MATCHED THEN UPDATE SET status = s.status`,
      )
      .catch((e: Error) => {
        engine = e.message;
      });
    // The pattern the statement path matches must still match the engine's words.
    const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
    const pattern =
      /if \(\s*\/(.+?)\/i\.test\(message\)\s*\) \{\s*throw new Error\(MERGE_ONE_ACTION\);/.exec(
        core,
      );
    expect(pattern, "the statement path maps the refusal").not.toBeNull();
    expect(new RegExp(pattern![1]!.replace(/\\\//g, "/"), "i").test(engine), engine).toBe(true);
    const { MERGE_ONE_ACTION } = await import("@/utils/lakehouse/core.server");
    expect(MERGE_ONE_ACTION).toMatch(/one WHEN MATCHED action/);
    expect(MERGE_ONE_ACTION).toMatch(/Nothing was applied\.$/);
  });
});
