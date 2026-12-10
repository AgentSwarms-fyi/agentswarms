// A table every page can open (R679).
//
// FOUND ON 8080. The engine keeps a table's name as it is written, quoted or
// not: `CREATE TABLE tutorial.Orders` makes a table named Orders, while the
// statement classifier read the name as `orders`. Every page that opens a
// table takes a name in the app's own pattern (R680: ^[a-z_][a-z0-9_]{0,62}$),
// so such a table was listed, could be queried, and its tab stayed on the
// loading placeholder for good, with the pattern in a toast.
//
// These tests hold the premise on the engine, the refusal (with the name that
// fits), the rename that is still allowed, and the tab that says why.
import { DuckDBInstance } from "@duckdb/node-api";
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { fittingTableName, LAKEHOUSE_TABLE_NAME } from "@/lib/lakehousePolicyInput";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: async () => {} }));

const { classifyStatement } = await import("@/utils/lakehouse/core.server");

describe("the engine keeps a table's name as written", () => {
  it("unquoted too, and finds it by any case", async () => {
    const db = await DuckDBInstance.create(":memory:");
    const c = await db.connect();
    await c.run(`CREATE SCHEMA s; CREATE TABLE s.Orders AS SELECT 1 AS id`);
    const names = (
      await (
        await c.run(`SELECT table_name FROM information_schema.tables WHERE table_schema = 's'`)
      ).getRows()
    ).map((r) => String(r[0]));
    expect(names).toEqual(["Orders"]);
    expect(LAKEHOUSE_TABLE_NAME.test(names[0])).toBe(false);
    // ...and a rename is how such a table is brought back.
    await c.run(`ALTER TABLE s."Orders" RENAME TO orders`);
    const after = await (
      await c.run(`SELECT table_name FROM information_schema.tables WHERE table_schema = 's'`)
    ).getRows();
    expect(after.map((r) => String(r[0]))).toEqual(["orders"]);
  }, 60_000);
});

describe("a new table or view", () => {
  it("is refused under a name no page can open, with the name that would fit", () => {
    expect(() => classifyStatement("CREATE TABLE tutorial.Orders AS SELECT 1 AS id")).toThrow(
      "CREATE TABLE tutorial.Orders: a table's name here is lower-case letters, digits and _, not starting with a digit, up to 63 characters, so every page can open it. Write tutorial.orders",
    );
    expect(() => classifyStatement('CREATE TABLE tutorial."R679Probe" AS SELECT 1')).toThrow(
      "Write tutorial.r679probe",
    );
    expect(() =>
      classifyStatement('CREATE OR REPLACE VIEW sales."Daily Revenue" AS SELECT 1'),
    ).toThrow("Write sales.daily_revenue");
    expect(() =>
      classifyStatement("CREATE TABLE IF NOT EXISTS lake.sales.Orders (id INTEGER)"),
    ).toThrow("CREATE TABLE sales.Orders");
    expect(() => classifyStatement('CREATE TABLE sales."2024_sales" AS SELECT 1')).toThrow(
      "Write sales.t_2024_sales",
    );
    expect(() => classifyStatement(`CREATE TABLE sales.${"a".repeat(64)} AS SELECT 1`)).toThrow(
      `Write sales.${"a".repeat(63)}`,
    );
  });

  it("is taken under a name in the pattern, as before", () => {
    expect(classifyStatement("CREATE TABLE tutorial.orders AS SELECT 1 AS id")).toMatchObject({
      kind: "ddl",
      writeSchemas: ["tutorial"],
      writeTables: ["orders"],
    });
    expect(
      classifyStatement('CREATE OR REPLACE TABLE "sales"."daily_revenue" AS SELECT 1'),
    ).toMatchObject({
      writeTables: ["daily_revenue"],
    });
  });

  it("is taken with a leading _, as SQL models and feature views name theirs (R680)", () => {
    expect(
      classifyStatement("CREATE TABLE analytics._stg_orders AS SELECT 1 AS id").writeTables,
    ).toEqual(["_stg_orders"]);
    expect(classifyStatement("ALTER TABLE analytics.stg RENAME TO _stg").verb).toBe("ALTER TABLE");
  });

  it("can still take a column named with capitals", () => {
    expect(
      classifyStatement('CREATE TABLE tutorial.people AS SELECT 1 AS "CustomerID"').writeTables,
    ).toEqual(["people"]);
    expect(classifyStatement('ALTER TABLE tutorial.people ADD COLUMN "Email" VARCHAR').verb).toBe(
      "ALTER TABLE",
    );
    expect(
      classifyStatement('ALTER TABLE tutorial.people RENAME COLUMN email TO "Email"').verb,
    ).toBe("ALTER TABLE");
  });
});

describe("a rename", () => {
  it("brings such a table back, and cannot make another", () => {
    expect(classifyStatement('ALTER TABLE tutorial."R679Probe" RENAME TO r679probe')).toMatchObject(
      { writeSchemas: ["tutorial"], writeTables: ["R679Probe"] },
    );
    expect(() => classifyStatement("ALTER TABLE tutorial.orders RENAME TO Orders")).toThrow(
      "RENAME TO tutorial.Orders",
    );
    expect(() =>
      classifyStatement('ALTER TABLE lake.tutorial.orders RENAME TO "Orders 2"'),
    ).toThrow("Write tutorial.orders_2");
  });
});

describe("the name that would fit", () => {
  it.each([
    ["R679Probe", "r679probe"],
    ["Daily Revenue", "daily_revenue"],
    ["2024 sales", "t_2024_sales"],
    ["__Orders__", "_orders"],
    ["_Stg Orders", "_stg_orders"],
    ["!!!", "new_table"],
  ])("%s → %s", (from, to) => {
    expect(fittingTableName(from)).toBe(to);
    expect(LAKEHOUSE_TABLE_NAME.test(to)).toBe(true);
  });

  it("is never longer than the pattern allows", () => {
    const long = fittingTableName(`A${"b".repeat(80)}`);
    expect(long).toHaveLength(63);
    expect(LAKEHOUSE_TABLE_NAME.test(long)).toBe(true);
  });
});

describe("the table tab", () => {
  it("says why a table cannot be opened instead of loading for good", () => {
    const page = readFileSync("src/routes/_authenticated/lakehouse.tsx", "utf8");
    const tab = page.slice(page.indexOf("function TableTab("));
    // The error is checked before the placeholder, and a failed first read
    // sets it rather than only a toast.
    expect(tab.indexOf("if (!detail && openError !== null)")).toBeGreaterThan(-1);
    expect(tab.indexOf("if (!detail && openError !== null)")).toBeLessThan(
      tab.indexOf('if (!detail) return <Skeleton className="h-64 w-full" />;'),
    );
    expect(tab).toContain("else setOpenError((e as Error).message);");
    const card = page.slice(
      page.indexOf("function TableOpenError("),
      page.indexOf("function TableTab("),
    );
    expect(card).toContain("if (!LAKEHOUSE_TABLE_NAME.test(table))");
    expect(card).toContain("RENAME TO ${fittingTableName(table)}");
    // R683: the whole rule, so a name whose only fault is a leading digit
    // (2024_sales) is not told it is "outside lower-case letters, digits and _".
    expect(card).toContain("A table&apos;s name here is {LAKEHOUSE_TABLE_RULE}");
    expect(card).not.toContain("outside lower-case letters");
    expect(card).toContain("Put it in the editor");
    expect(card).toContain("Try again");
  });
});
