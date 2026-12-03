// R589: every value reads the same in the browser's engine as in the server's.
//
// Run on both engines, the same SELECT read (browser first):
//   INTERVAL 3 DAY             "0,0"              vs "3 days"
//   TIME '12:34:56'            45296000000        vs "12:34:56"
//   'abc'::BLOB                "97,98,99"         vs "abc"
//   list(d), d DECIMAL(8,2)    "[125,250,10]"     vs "[1.25, 2.50, 0.10]"
//   [DATE '2024-01-02']        "[1704153600000]"  vs "[2024-01-02]"
//   [NULL, 1]                  "[,1]"             vs "[NULL, 1]"
// and the server read the bytes '0042'::BLOB as the number 42. This runs the
// wasm build the browser loads beside the server's engine, reads each result
// the way each engine's own code reads it (readArrowTable, toJsValue), and
// requires the same rows.
import path from "node:path";
import { createRequire } from "node:module";

import type { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isArrowTextColumn, readArrowTable, readArrowTextColumn } from "@/lib/arrowCells";
import {
  blobText,
  dateTextFromDays,
  decimalText,
  intervalText,
  quotedText,
  timeTextFromMicros,
  timeTextFromNanos,
  timestampTextFromMicros,
} from "@/lib/duckdbText";
import { toJsValue } from "@/lib/duckdbValues";
import { loadDuckDbClient } from "@/utils/data/duckdbClient.server";

const require = createRequire(import.meta.url);

describe("DuckDB's text for values with no plain form", () => {
  it("writes a time span by its parts, or 00:00:00 when it has none", () => {
    expect(intervalText(0, 3, BigInt(0))).toBe("3 days");
    expect(intervalText(1, 2, BigInt(11045000000))).toBe("1 month 2 days 03:04:05");
    expect(intervalText(14, 1, BigInt(0))).toBe("1 year 2 months 1 day");
    expect(intervalText(-13, -1, BigInt(-500000))).toBe("-1 year -1 month -1 day -00:00:00.5");
    expect(intervalText(0, 0, BigInt(108000000000))).toBe("30:00:00");
    expect(intervalText(0, 0, BigInt(0))).toBe("00:00:00");
  });

  it("writes a time of day to the microsecond, without trailing zeros", () => {
    expect(timeTextFromMicros(BigInt(45296000000))).toBe("12:34:56");
    expect(timeTextFromMicros(BigInt(45296789000))).toBe("12:34:56.789");
    expect(timeTextFromMicros(BigInt(1))).toBe("00:00:00.000001");
    expect(timeTextFromNanos(BigInt(45296000000001))).toBe("12:34:56.000000001");
  });

  it("writes dates and timestamps across the calendar's edges", () => {
    expect(dateTextFromDays(19724)).toBe("2024-01-02");
    expect(dateTextFromDays(-1)).toBe("1969-12-31");
    expect(dateTextFromDays(-719162)).toBe("0001-01-01");
    expect(dateTextFromDays(-719163)).toBe("0000-12-31");
    expect(timestampTextFromMicros(BigInt("1704164645123456"), false)).toBe(
      "2024-01-02 03:04:05.123456",
    );
    expect(timestampTextFromMicros(BigInt(-1), true)).toBe("1969-12-31 23:59:59.999999+00");
    expect(timestampTextFromMicros(BigInt("9223372036854775807"), false)).toBe("infinity");
    expect(timestampTextFromMicros(BigInt("-9223372036854775807"), false)).toBe("-infinity");
  });

  it("writes bytes, decimals and quoted strings as DuckDB does", () => {
    expect(blobText([0x61, 0x62, 0x63])).toBe("abc");
    expect(blobText([0xaa, 0x00, 0x27, 0x22, 0x7f, 0x20])).toBe("\\xAA\\x00\\x27\\x22\\x7F ");
    expect(decimalText(BigInt(250), 2)).toBe("2.50");
    expect(decimalText(BigInt(-5), 2)).toBe("-0.05");
    expect(decimalText(BigInt(42), 0)).toBe("42");
    expect(quotedText("it's")).toBe("'it''s'");
  });

  it("reads only a DECIMAL as a number among the server's objects", () => {
    const text = (s: string, extra: object = {}) => ({ ...extra, toString: () => s });
    expect(toJsValue(text("42", { bytes: new Uint8Array([0x34, 0x32]) }))).toBe("42");
    expect(toJsValue(text("0101", { data: new Uint8Array([4, 0xf5]) }))).toBe("0101");
    expect(toJsValue(text("2.50", { value: BigInt(250), scale: 2, width: 3 }))).toBe(2.5);
    expect(toJsValue({ tag: "n", value: BigInt(7) })).toBe(7);
    expect(toJsValue(text("3 days"))).toBe("3 days");
  });

  it("reads the layouts Arrow has besides the ones DuckDB sends", () => {
    // DuckDB sends MONTH_DAY_NANO spans, microsecond times and day dates; the
    // other units are read as what they are, not as those.
    const column = (type: object, values: ArrayLike<number | bigint>) => ({
      data: [{ type, length: 1, values, children: [], getValid: () => true }],
    });
    const one = (type: object, values: ArrayLike<number | bigint>) =>
      readArrowTextColumn(column(type, values))[0];
    expect(one({ typeId: 11, unit: 0 }, Int32Array.of(14))).toBe("1 year 2 months");
    expect(one({ typeId: 11, unit: 1 }, Int32Array.of(3, 5000))).toBe("3 days 00:00:05");
    expect(one({ typeId: 9, unit: 0 }, Int32Array.of(45296))).toBe("12:34:56");
    expect(one({ typeId: 9, unit: 1 }, Int32Array.of(45296789))).toBe("12:34:56.789");
    expect(one({ typeId: -22, unit: 3 }, BigInt64Array.of(BigInt("45296000000001")))).toBe(
      "12:34:56.000000001",
    );
    expect(one({ typeId: -14, unit: 1 }, BigInt64Array.of(BigInt(1704153600000)))).toBe(
      "2024-01-02",
    );
    expect(
      one({ typeId: 10, unit: 0, timezone: "UTC" }, BigInt64Array.of(BigInt(1704164645))),
    ).toBe("2024-01-02 03:04:05+00");
  });

  it("knows which columns it reads", () => {
    for (const id of [4, 8, 9, 10, 11, 12, 13, 15, 16, 17, 19]) {
      expect(isArrowTextColumn({ typeId: id })).toBe(true);
    }
    for (const id of [2, 3, 5, 6, 7, 14, -1]) expect(isArrowTextColumn({ typeId: id })).toBe(false);
    expect(isArrowTextColumn(null)).toBe(false);
  });
});

type WasmConn = { query: (sql: string) => unknown; close: () => void };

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
  // The server engine's own client, as it loads it (R589: zoned timestamps in UTC).
  const { DuckDBInstance: Instance } = await loadDuckDbClient();
  server = await (await Instance.create(":memory:")).connect();
  // Dates held as text, as every loaded dataset holds them.
  const setup = [
    "SET TimeZone = 'UTC'",
    "CREATE TABLE tickets (team VARCHAR, opened VARCHAR, closed VARCHAR, cost DECIMAL(8,2), n BIGINT, x DOUBLE)",
    "INSERT INTO tickets VALUES " +
      "('a', '2024-01-02 09:00:00', '2024-01-03 10:30:15', 1.25, 1, 1.5), " +
      "('a', '2024-01-05 08:00:00', '2024-01-05 08:45:00.5', 2.50, 2, 2.5), " +
      "('b', '2024-02-01 23:00:00', '2024-02-04 01:00:00', 0.10, 3, 4)",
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

const inBrowser = (sql: string) => readArrowTable(wasm.query(sql)).rows;

async function onServer(sql: string): Promise<Record<string, unknown>[]> {
  const raw = (await server.runAndReadAll(sql)).getRowObjects();
  return raw.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, toJsValue(v)])),
  );
}

async function same(select: string): Promise<Record<string, unknown>[]> {
  const sql = `SELECT ${select}`;
  const browser = inBrowser(sql);
  const serverRows = await onServer(sql);
  expect(browser, sql).toEqual(serverRows);
  return serverRows;
}

describe("the browser's engine writes each value as the server's does", { timeout: 60_000 }, () => {
  it("time spans, including the average of a difference of text dates", async () => {
    const rows = await same(
      "INTERVAL 3 DAY AS a, INTERVAL '1 month 2 days 03:04:05.5' AS b, INTERVAL (-5) HOUR AS c, " +
        "INTERVAL 14 MONTH AS d, INTERVAL 0 SECOND AS e, -INTERVAL '1 year 1 day' AS f, " +
        "TIMESTAMP '2024-03-01 10:00' - TIMESTAMP '2024-02-28 08:30:15.25' AS g, NULL::INTERVAL AS h",
    );
    expect(rows[0].a).toBe("3 days");
    const avg = await same(
      "team, avg(CAST(closed AS TIMESTAMP) - CAST(opened AS TIMESTAMP)) AS took, " +
        "max(age(CAST(closed AS TIMESTAMP), CAST(opened AS TIMESTAMP))) AS longest " +
        "FROM tickets GROUP BY team ORDER BY team",
    );
    expect(avg[0].took).toBe("13:07:37.75");
  });

  it("times of day, bytes, and bytes that spell a number", async () => {
    const rows = await same(
      "TIME '12:34:56' AS a, TIME '00:00:00.000001' AS b, " +
        "CAST(TIMESTAMP '2024-01-02 03:04:05.5' AS TIME) AS c, 'abc'::BLOB AS d, " +
        "'\\xAA\\x00'::BLOB AS e, '0042'::BLOB AS f, 'a''b'::BLOB AS g, NULL::BLOB AS h",
    );
    expect(rows[0]).toMatchObject({ a: "12:34:56", d: "abc", f: "0042" });
  });

  it("timestamps to the microsecond, and the calendar's edges", async () => {
    const rows = await same(
      "TIMESTAMP '2024-01-02 03:04:05.123456' AS a, TIMESTAMPTZ '2024-01-02 03:04:05.5+00' AS b, " +
        "DATE '1969-12-31' AS c, DATE '0001-01-01' AS d, TIMESTAMP '1900-01-01 00:00:00.000001' AS e, " +
        "'infinity'::TIMESTAMP AS f, '-infinity'::TIMESTAMP AS g, 'infinity'::DATE AS h, " +
        "TIMESTAMP_NS '2024-01-02 03:04:05.123456789' AS i, TIMESTAMP_MS '2024-01-02 03:04:05.123' AS j, " +
        "TIMESTAMP_S '2024-01-02 03:04:05' AS k, [TIMESTAMPTZ '2024-01-02 03:04:05+00', 'infinity'::TIMESTAMP] AS l, " +
        "DATE '0044-03-15 (BC)' AS m, TIMESTAMP '0001-01-01 00:00:00' - INTERVAL 1 SECOND AS n",
    );
    // In UTC whatever zone the server process runs in (this one's is not UTC
    // on every machine the suite runs on).
    expect(rows[0]).toMatchObject({ b: "2024-01-02 03:04:05.5+00", f: "infinity" });
  });

  it("lists of every kind of value, NULLs and empty lists included", async () => {
    const rows = await same(
      "[1,2,3] AS a, ['a','b'] AS b, ['it''s'] AS c, [NULL, 1] AS d, []::INTEGER[] AS e, " +
        "[[1,2],[3]] AS f, [1.5, 2.25] AS g, [-0.05]::DECIMAL(4,2)[] AS h, [DATE '2024-01-02'] AS i, " +
        "[TIMESTAMP '2024-01-02 03:04:05.5'] AS j, [TIME '01:02:03'] AS k, " +
        "[INTERVAL 1 DAY, INTERVAL 2 HOUR] AS l, ['ab'::BLOB] AS m, [true, false] AS n, " +
        "[1.5::DOUBLE, NULL, 2::DOUBLE] AS o, [1::HUGEINT] AS p, [18446744073709551615::UBIGINT] AS q, " +
        "NULL::INTEGER[] AS r, [1,2,3]::INTEGER[3] AS s",
    );
    expect(rows[0]).toMatchObject({ d: "[NULL, 1]", g: "[1.50, 2.25]", i: "[2024-01-02]" });
  });

  it("records and maps, nested inside each other", async () => {
    await same(
      "{'a': 1, 'b': 'x'} AS a, {'d': 1.5, 'n': NULL} AS b, " +
        "{'l': [1,2], 's': {'x': DATE '2024-01-02', 't': INTERVAL 90 MINUTE}} AS c, " +
        "MAP {'k': 1} AS d, MAP {1: 'a', 2: NULL} AS e, [{'k': 1.25}] AS f, NULL::STRUCT(a INT) AS g",
    );
  });

  it("the aggregates that return lists and maps, over a table", async () => {
    const rows = await same(
      "list(cost ORDER BY n) AS costs, list(n ORDER BY n) AS ns, string_split('a,b', ',') AS parts, " +
        "quantile_cont(x, [0.25, 0.75]) AS quartiles, histogram(team) AS teams, " +
        "list({'team': team, 'cost': cost} ORDER BY n) AS rows, list(closed ORDER BY n) AS closes FROM tickets",
    );
    expect(rows[0].costs).toBe("[1.25, 2.50, 0.10]");
  });

  it("thousands of rows across the engine's batches", async () => {
    await same(
      "i, INTERVAL (i) SECOND + INTERVAL (i % 40) MONTH AS span, TIME '00:00:00' + INTERVAL (i) SECOND AS t, " +
        "[i, NULL] AS l, [i, i * 2]::BIGINT[2] AS fixed, " +
        "CASE WHEN i % 7 = 0 THEN NULL ELSE {'i': i} END AS s FROM range(5000) r(i) ORDER BY i",
    );
  });
});
