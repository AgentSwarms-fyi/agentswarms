// A table's Security dialog can hide any column the table has (R677).
//
// FOUND READING THE DIALOG AGAINST THE SERVER. "Columns they can't read"
// lists every column; setLakehousePolicy checked each name against
// ^[a-z][a-z0-9_]{0,62}$, the pattern for names this app creates. A column a
// pipeline or a quoted CREATE TABLE kept as CustomerID, Email or _loaded_at
// was listed, and Apply security was refused for it.
//
// These tests hold the input (any name, up to the limits), the check against
// the table's own columns, and enforcement on a real engine: such columns are
// hidden from a reader, by the table's own names.
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  columnName,
  LAKEHOUSE_NAME,
  POLICY_MASKED_MAX,
  POLICY_TAG,
  POLICY_TAG_RULE,
  TablePolicyInput,
  matchColumns,
} from "@/lib/lakehousePolicyInput";
import { toReadableError } from "@/lib/readableValidatorErrors";
import { partitionEstimateSql, partitionKeySql } from "@/utils/lakehouse/partitioning";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: async () => {} }));

const { applyTablePolicies } = await import("@/utils/lakehouse/policies.server");

const REPORTED = ["CustomerID", "_loaded_at", "Email"];
const base = {
  access_token: "t",
  schema: "sales",
  table: "orders",
  row_filter: null,
  mask_style: "null" as const,
};

/** The sentence a refused input reaches the dialog as (R676). */
function refusal(input: unknown): string {
  const r = TablePolicyInput.safeParse(input);
  if (r.success) throw new Error("expected a refusal");
  return (toReadableError(new Error(r.error.message)) as Error).message;
}

describe("the names a policy may hide", () => {
  it("were refused before: the reported columns do not fit the app's own name pattern", () => {
    for (const name of REPORTED) expect(LAKEHOUSE_NAME.test(name)).toBe(false);
  });

  it("are any column's name now", () => {
    const r = TablePolicyInput.safeParse({ ...base, masked_columns: REPORTED });
    expect(r.success).toBe(true);
    expect(
      TablePolicyInput.safeParse({ ...base, masked_columns: ["Email Address", "order-total"] })
        .success,
    ).toBe(true);
  });

  it("say their limits by the dialog's labels", () => {
    expect(
      refusal({
        ...base,
        masked_columns: Array.from({ length: POLICY_MASKED_MAX + 1 }, (_, i) => `c${i}`),
      }),
    ).toBe(`Columns they can't read: up to ${POLICY_MASKED_MAX}`);
    expect(refusal({ ...base, masked_columns: [], row_filter: "x".repeat(4001) })).toBe(
      "Rows they can see: up to 4,000 characters",
    );
  });

  it("must be the table's own, matched as the masking matches them, kept as the table spells them", () => {
    const columns = ["id", "CustomerID", "_loaded_at", "Email"];
    expect(matchColumns(REPORTED, columns)).toEqual({ names: REPORTED, unknown: [] });
    // The masking compares case-blind; the dialog marks a column hidden by the
    // table's spelling, so that is what is stored, once.
    expect(matchColumns(["customerid", "phone", "Email", "CUSTOMERID"], columns)).toEqual({
      names: ["CustomerID", "Email"],
      unknown: ["phone"],
    });
  });

  it("are what the server checks, against the table, with that message", () => {
    const fn = readFileSync("src/utils/lakehouse.functions.ts", "utf8").replace(/\s+/g, " ");
    expect(fn).toContain(".validator((input: unknown) => TablePolicyInput.parse(input))");
    expect(fn).toContain("const { names, unknown } = matchColumns(masked, columns);");
    expect(fn).toContain("masked = names;");
    expect(fn).toContain("has no column");
    expect(fn).not.toContain("masked_columns: z.array(z.string().regex(TABLE_NAME))");
  });
});

// R678: the Partition and Layout dialogs list every column too, and their
// server functions refused the same names with the same pattern; on 8080,
// partitioning or clustering tutorial.r677_probe by CustomerID was refused.
describe("a partition or cluster key", () => {
  it("is any column's name, its limits said by the dialog's label", () => {
    for (const name of REPORTED) {
      expect(columnName("Partition key").safeParse(name).success).toBe(true);
    }
    const r = columnName("Cluster key").safeParse("");
    expect(r.success).toBe(false);
    expect((toReadableError(new Error(r.error!.message)) as Error).message).toBe(
      "Cluster key: pick a column",
    );
  });

  it("is what partitioning, its estimate and a clustered rewrite take", () => {
    const fn = readFileSync("src/utils/lakehouse.functions.ts", "utf8");
    expect(fn).not.toMatch(/column: z\.string\(\)\.regex\(TABLE_NAME\)/);
    expect(fn).not.toContain("z.array(z.string().regex(TABLE_NAME))");
    expect(fn.match(/column: columnName\("Partition key"\)/g)).toHaveLength(2);
    // Each is then checked against the table's own columns before any SQL.
    expect(fn).toContain("partitionKeyError(key, types.get(key.column))");
    expect(fn).toContain("partitionKeyError(k, types.get(k.column))");
    expect(readFileSync("src/utils/lakehouse/layout.server.ts", "utf8")).toContain(
      'if (!types.has(k)) throw new Error(`No column "${k}"',
    );
  });

  it("is quoted with its quotes doubled", () => {
    expect(partitionKeySql({ column: "CustomerID", transform: "identity" })).toBe('"CustomerID"');
    expect(partitionKeySql({ column: 'Order "Date"', transform: "day" })).toBe(
      'day("Order ""Date""")',
    );
  });
});

describe("a tag rule's tag", () => {
  it("is refused in words when it does not fit", () => {
    expect(POLICY_TAG.test("pii")).toBe(true);
    expect(POLICY_TAG.test("gdpr:special.category")).toBe(true);
    expect(POLICY_TAG.test("-pii")).toBe(false);
    expect(readFileSync("src/utils/lakehouse.functions.ts", "utf8")).toContain(
      "regex(TAG, POLICY_TAG_RULE)",
    );
    expect(POLICY_TAG_RULE.startsWith("Tag: ")).toBe(true);
  });
});

describe("enforcement, on a real engine", () => {
  let c: DuckDBConnection;
  beforeAll(async () => {
    const db = await DuckDBInstance.create(":memory:");
    c = await db.connect();
    await c.run(
      `CREATE SCHEMA sales;
       CREATE TABLE sales.orders AS SELECT * FROM (VALUES
         (1, 'C-100', TIMESTAMP '2026-12-01 10:00:00', 'ana@example.com'),
         (2, 'C-200', TIMESTAMP '2026-12-02 11:00:00', 'bo@example.com')
       ) t(id, "CustomerID", "_loaded_at", "Email")`,
    );
  }, 60_000);

  it("hides the reported columns from a reader, by the table's own names", async () => {
    const policies = new Map([
      [
        "sales.orders",
        {
          id: "p1",
          schema_name: "sales",
          table_name: "orders",
          row_filter: null,
          masked_columns: ["CustomerID", "_loaded_at", "Email"],
          mask_style: "hash" as const,
        },
      ],
    ]);
    const rewrite = await applyTablePolicies(
      c,
      "SELECT * FROM sales.orders ORDER BY id",
      policies,
      { id: "reader", email: null },
    );
    expect(rewrite).not.toBeNull();
    const rows = await (await c.run(rewrite!.sql)).getRowObjects();
    expect(rows).toHaveLength(2);
    // Text is scrambled to a digest; a timestamp cannot be, so it is blanked.
    expect(rows[0].CustomerID).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0].CustomerID).not.toBe("C-100");
    expect(rows[0].Email).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0]._loaded_at).toBeNull();
    expect(Number(rows[0].id)).toBe(1);
  });

  it("counts the partitions a key on such a column would make (R678)", async () => {
    await c.run(
      `ATTACH ':memory:' AS lake;
       CREATE SCHEMA lake.sales;
       CREATE TABLE lake.sales.orders AS SELECT * FROM sales.orders`,
    );
    const [byCustomer] = await (
      await c.run(
        partitionEstimateSql("sales", "orders", [{ column: "CustomerID", transform: "identity" }]),
      )
    ).getRows();
    expect(byCustomer.map(Number)).toEqual([2, 2]);
    const [byMonth] = await (
      await c.run(
        partitionEstimateSql("sales", "orders", [{ column: "_loaded_at", transform: "month" }]),
      )
    ).getRows();
    expect(byMonth.map(Number)).toEqual([2, 1]);
  });
});
