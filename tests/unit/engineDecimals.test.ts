// R587: a DECIMAL reads the same in the browser's engine as in the server's.
//
// On the 8080 stack, the Workbench on "Local (in-browser)" over saas_sales:
//   SELECT "Segment", ROUND(SUM("Sales"), 2) AS sales_double,
//          CAST(SUM("Sales") AS DECIMAL(12,2)) AS sales_decimal,
//          SUM(CASE WHEN "Discount" > 0 THEN 1.0 ELSE 0 END) AS discounted_orders,
//          COUNT(*) AS orders, 0.1 AS rate …
// answered Enterprise 398837.61 | 39883761 | 9190 (of 1785 orders) | 1785 | 1.
// Arrow hands a DECIMAL over as its unscaled digits, and the shared value rule
// read those digits as the number. The server engine reads 398837.61, 919 and
// 0.1. This runs the wasm build the browser loads beside the server's engine
// and holds the browser's reading of each value to the server's.
import path from "node:path";
import { createRequire } from "node:module";

import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { arrowCellReader, arrowDecimalScale, decimalValue, toJsValue } from "@/lib/duckdbValues";

const require = createRequire(import.meta.url);

describe("reading a DECIMAL's digits at its scale", () => {
  it("places the point by the scale", () => {
    expect(decimalValue("1", 1)).toBe(0.1);
    expect(decimalValue("250", 2)).toBe(2.5);
    expect(decimalValue(BigInt(31416), 4)).toBe(3.1416);
    expect(decimalValue("39883761", 2)).toBe(398837.61);
  });

  it("pads short digits and keeps the sign", () => {
    expect(decimalValue("5", 3)).toBe(0.005);
    expect(decimalValue("-5", 3)).toBe(-0.005);
    expect(decimalValue("-25", 1)).toBe(-2.5);
    expect(decimalValue("0", 2)).toBe(0);
  });

  it("reads scale 0 as a whole number, kept as text past 2^53", () => {
    expect(decimalValue("4005", 0)).toBe(4005);
    expect(decimalValue("9007199254741001", 0)).toBe("9007199254741001");
  });

  it("leaves null as null, and anything but digits to the shared rule", () => {
    expect(decimalValue(null, 2)).toBeNull();
    expect(decimalValue(undefined, 2)).toBeNull();
    // Already scaled text is not divided again: the shared rule reads it.
    expect(decimalValue({ toString: () => "1.5" }, 2)).toBe(1.5);
    expect(decimalValue("1.5", 2)).toBe("1.5");
    expect(decimalValue("n/a", 2)).toBe("n/a");
  });

  it("knows a decimal column by its Arrow type, by id or by name", () => {
    const type = (typeId: number, name: string, scale?: number) => ({
      typeId,
      scale,
      toString: () => name,
    });
    expect(arrowDecimalScale(type(7, "Decimal[12e+2]", 2))).toBe(2);
    expect(arrowDecimalScale(type(999, "Decimal[38e0]", 0))).toBe(0);
    expect(arrowDecimalScale(type(3, "Float64"))).toBeNull();
    expect(arrowDecimalScale(type(2, "Int64"))).toBeNull();
    expect(arrowDecimalScale(null)).toBeNull();
    expect(arrowCellReader(type(7, "Decimal[12e+2]", 2))("39883761")).toBe(398837.61);
    expect(arrowCellReader(type(3, "Float64"))(398837.61)).toBe(398837.61);
  });
});

type WasmTable = {
  schema: { fields: { name: string; type: unknown }[] };
  toArray: () => Record<string, unknown>[];
};
type WasmConn = { query: (sql: string) => WasmTable; close: () => void };

let wasm: WasmConn;
let server: Awaited<ReturnType<DuckDBInstance["connect"]>>;

beforeAll(async () => {
  const entry = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs");
  const dist = path.dirname(entry);
  const duckdb = require(entry);
  const db = await duckdb.createDuckDB(
    {
      mvp: {
        mainModule: path.join(dist, "duckdb-mvp.wasm"),
        mainWorker: path.join(dist, "duckdb-node-mvp.worker.cjs"),
      },
      eh: {
        mainModule: path.join(dist, "duckdb-eh.wasm"),
        mainWorker: path.join(dist, "duckdb-node-eh.worker.cjs"),
      },
    },
    new duckdb.VoidLogger(),
    duckdb.NODE_RUNTIME,
  );
  await db.instantiate(() => {});
  wasm = db.connect();
  server = await (await DuckDBInstance.create(":memory:")).connect();
  const setup = [
    'CREATE TABLE sales ("Segment" VARCHAR, "Sales" DOUBLE, "Discount" DOUBLE)',
    "INSERT INTO sales VALUES ('Enterprise', 398000.5, 0.2), ('Enterprise', 837.11, 0), " +
      "('SMB', 1336948.28, 0.1), ('SMB', 0, 0.3), ('Strategic', 561415.97, 0)",
  ];
  for (const sql of setup) {
    wasm.query(sql);
    await server.run(sql);
  }
}, 120_000);

afterAll(() => {
  wasm?.close();
  server?.closeSync();
});

/** The browser engine's rows, read as runBrowserSql reads them. */
function inBrowser(sql: string): Record<string, unknown>[] {
  const t = wasm.query(sql);
  const readers = t.schema.fields.map((f) => arrowCellReader(f.type));
  return t
    .toArray()
    .map((row) =>
      Object.fromEntries(t.schema.fields.map((f, i) => [f.name, readers[i](row[f.name])])),
    );
}

/** The server engine's rows, read as runLocalSqlDuckDB reads them. */
async function onServer(sql: string): Promise<Record<string, unknown>[]> {
  const raw = (await server.runAndReadAll(sql)).getRowObjects();
  return raw.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, toJsValue(v)])),
  );
}

describe("the browser's engine reads a DECIMAL as the server's does", { timeout: 60_000 }, () => {
  it("the measured query: a cast total, a count of 1.0s and a literal rate", async () => {
    const sql =
      'SELECT "Segment", ROUND(SUM("Sales"), 2) AS sales_double, ' +
      'CAST(SUM("Sales") AS DECIMAL(12,2)) AS sales_decimal, ' +
      'SUM(CASE WHEN "Discount" > 0 THEN 1.0 ELSE 0 END) AS discounted_orders, ' +
      'COUNT(*) AS orders, 0.1 AS rate FROM sales GROUP BY "Segment" ORDER BY 1';
    const browser = inBrowser(sql);
    expect(browser).toEqual(await onServer(sql));
    expect(browser[0]).toEqual({
      Segment: "Enterprise",
      sales_double: 398837.61,
      sales_decimal: 398837.61,
      discounted_orders: 1,
      orders: 2,
      rate: 0.1,
    });
    expect(browser[1].discounted_orders).toBe(2);
  });

  it("literals, products and casts at every scale", async () => {
    const sql =
      "SELECT 0.1 AS r, 1.25 * 2 AS m, CAST(3.14159 AS DECIMAL(10,4)) AS d, -2.5 AS neg, " +
      "CAST(0.001 AS DECIMAL(5,3)) AS tiny, CAST(-0.05 AS DECIMAL(4,2)) AS small_neg";
    const browser = inBrowser(sql);
    expect(browser).toEqual(await onServer(sql));
    expect(browser[0]).toEqual({
      r: 0.1,
      m: 2.5,
      d: 3.1416,
      neg: -2.5,
      tiny: 0.001,
      small_neg: -0.05,
    });
  });

  it("wide decimals, negative ones and sums past 2^53", async () => {
    const sql =
      "SELECT CAST(123456789.123 AS DECIMAL(18,3)) AS big, " +
      "CAST(-123456789.123 AS DECIMAL(18,3)) AS big_neg, CAST(1 AS DECIMAL(38,10)) AS wide, " +
      "CAST(-98765432109876543210.5 AS DECIMAL(38,1)) AS widest_neg, " +
      "(SELECT SUM(x) FROM (VALUES (9007199254740991::BIGINT), (10::BIGINT)) t(x)) AS past_2_53, " +
      "CAST(NULL AS DECIMAL(10,2)) AS nothing";
    const browser = inBrowser(sql);
    expect(browser).toEqual(await onServer(sql));
    expect(browser[0].big).toBe(123456789.123);
    expect(browser[0].big_neg).toBe(-123456789.123);
    expect(browser[0].wide).toBe(1);
    expect(browser[0].past_2_53).toBe("9007199254741001");
    expect(browser[0].nothing).toBeNull();
  });

  it("leaves every other kind of column as it was", async () => {
    const sql =
      "SELECT 2.5::DOUBLE AS dbl, 7::INTEGER AS i, COUNT(*) AS n, 'x' AS s, " +
      "DATE '2022-01-01' AS day FROM sales";
    const browser = inBrowser(sql);
    expect(browser).toEqual(await onServer(sql));
    expect(browser[0]).toEqual({ dbl: 2.5, i: 7, n: 5, s: "x", day: "2022-01-01" });
  });
});
