// R588: a column of whole numbers loads as BIGINT, so a year reads 2000.
//
// FOUND IN R573's UI test, left open there: the world health sample's
// heatmap and matrix labelled their years "2000.0", "2005.0", from
// `CAST(year AS STRING)` of a column every engine loaded as DOUBLE, and its
// narratives read "2000.0 24.52". The same DOUBLE made `year || '-01'` read
// "2000.0-01" and `make_date(year, 1, 1)` find no function. Both engines now
// load a numeric column of whole numbers only as BIGINT, by one shared rule,
// and a Parquet mirror written before that is read from its rows instead.
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";

import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { browserLoadStatements } from "@/lib/browserLoadSql";
import { arrowCellReader, cellNumber, isWholeNumberColumn } from "@/lib/duckdbValues";
import {
  mirrorTypesCurrent,
  runLocalSqlDuckDB,
  writeTableToParquet,
  type DuckTable,
} from "@/utils/data/duckdb.server";
import {
  MIRROR_TYPES_SINCE,
  mirrorTypesOutdated,
  noteOutdatedMirror,
} from "@/utils/data/parquet.server";

const require = createRequire(import.meta.url);

describe("what counts as a whole-number column", () => {
  it("reads a cell's number as both loaders do", () => {
    expect(cellNumber(2000)).toBe(2000);
    expect(cellNumber("1,234")).toBe(1234);
    expect(cellNumber(" 7 ")).toBe(7);
    expect(cellNumber("")).toBeNull();
    expect(cellNumber(null)).toBeNull();
    expect(cellNumber("n/a")).toBeNull();
    expect(cellNumber(Number.NaN)).toBeNull();
  });

  const col = (...values: unknown[]) => values.map((v) => ({ x: v }));

  it("whole numbers, as numbers or as text, with gaps", () => {
    expect(isWholeNumberColumn(col(2000, 2005, "2010", null, "", "1,234"), "x")).toBe(true);
    expect(isWholeNumberColumn(col(-3, 0, 4.0), "x")).toBe(true);
  });

  it("one fraction, or a number too large to hold exactly, keeps it DOUBLE", () => {
    expect(isWholeNumberColumn(col(2000, 2005, 24.52), "x")).toBe(false);
    expect(isWholeNumberColumn(col(1, 2 ** 53), "x")).toBe(false);
    expect(isWholeNumberColumn(col(1, Number.MAX_SAFE_INTEGER), "x")).toBe(true);
  });

  it("a column with no numbers at all stays as it was", () => {
    expect(isWholeNumberColumn(col(null, "", "n/a"), "x")).toBe(false);
    expect(isWholeNumberColumn([], "x")).toBe(false);
  });
});

// A slice of the world health sample, the shape R573 saw.
const health: DuckTable = {
  name: "world_health_indicators",
  columns: [
    { name: "region", type: "string" },
    { name: "year", type: "number" },
    { name: "infant_mortality_per_1k", type: "number" },
    { name: "population_m", type: "number" },
  ],
  rows: [
    { region: "Africa", year: 2000, infant_mortality_per_1k: 67.5, population_m: "1,234" },
    { region: "Africa", year: 2005, infant_mortality_per_1k: 58.25, population_m: 1300 },
    { region: "Europe", year: 2000, infant_mortality_per_1k: 6.5, population_m: 700 },
    { region: "Europe", year: 2005, infant_mortality_per_1k: 5.25, population_m: "" },
  ],
};

let dir = "";
let wasm: {
  query: (sql: string) => {
    schema: { fields: { name: string; type: unknown }[] };
    toArray: () => Record<string, unknown>[];
  };
  close: () => void;
};

beforeAll(async () => {
  // The engine reads and writes only under cacheDir() (its sandbox), so the
  // mirror fixtures live where real mirrors do.
  dir = await mkdtemp(path.join(tmpdir(), "whole-numbers-"));
  process.env.PARQUET_CACHE_DIR = dir;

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
  // The browser's own load statements, on the browser's engine.
  for (const sql of browserLoadStatements(health)) wasm.query(sql);
}, 120_000);

afterAll(async () => {
  wasm?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

function inBrowser(sql: string): Record<string, unknown>[] {
  const t = wasm.query(sql);
  const readers = t.schema.fields.map((f) => arrowCellReader(f.type));
  return t
    .toArray()
    .map((row) =>
      Object.fromEntries(t.schema.fields.map((f, i) => [f.name, readers[i](row[f.name])])),
    );
}

async function onServer(sql: string): Promise<Record<string, unknown>[]> {
  return (await runLocalSqlDuckDB(sql, [health])).rows;
}

describe("both engines load whole numbers as integers", { timeout: 60_000 }, () => {
  it("a year is 2000, as text, in a date and in a label", async () => {
    const sql =
      "SELECT typeof(year) AS t, CAST(year AS VARCHAR) AS y, year || '-01' AS ym, " +
      "CAST(make_date(year, 1, 1) AS VARCHAR) AS d, typeof(infant_mortality_per_1k) AS ti, " +
      "CAST(infant_mortality_per_1k AS VARCHAR) AS i, typeof(population_m) AS tp " +
      "FROM world_health_indicators ORDER BY year, region LIMIT 1";
    const server = await onServer(sql);
    expect(server).toEqual([
      {
        t: "BIGINT",
        y: "2000",
        ym: "2000-01",
        d: "2000-01-01",
        ti: "DOUBLE",
        i: "67.5",
        tp: "BIGINT",
      },
    ]);
    expect(inBrowser(sql)).toEqual(server);
  });

  it("the sample heatmap's query labels its years 2000 and 2005", async () => {
    // The sample's own SQL (migration 20260808000000), over the slice above.
    const sql =
      'SELECT CAST(year AS STRING) AS "Year", region AS "Region", ' +
      'ROUND(AVG(infant_mortality_per_1k),1) AS "Infant Mortality" FROM world_health_indicators ' +
      "WHERE year IN (2000,2005,2010,2015,2020,2022) GROUP BY CAST(year AS STRING), region " +
      "ORDER BY 1, 2";
    const server = await onServer(sql);
    expect(server.map((r) => r.Year)).toEqual(["2000", "2000", "2005", "2005"]);
    expect(inBrowser(sql)).toEqual(server);
  });

  it("arithmetic reads the same numbers as before", async () => {
    const sql =
      "SELECT SUM(year) AS s, AVG(year) AS a, MIN(year) / 3 AS third, MIN(year) * 1.5 AS half_again, " +
      "SUM(population_m) AS pop, COUNT(population_m) AS pop_n FROM world_health_indicators";
    const server = await onServer(sql);
    expect(server).toEqual([
      { s: 8010, a: 2002.5, third: 2000 / 3, half_again: 3000, pop: 3234, pop_n: 3 },
    ]);
    expect(inBrowser(sql)).toEqual(server);
  });
});

describe("a Parquet mirror carries the rules it was written under", { timeout: 60_000 }, () => {
  it("a new mirror is stamped, keeps the integer, and answers as the rows do", async () => {
    const file = path.join(dir, "health.parquet");
    await writeTableToParquet(health, file);
    expect(await mirrorTypesCurrent(file)).toBe(true);
    const sql = "SELECT CAST(year AS VARCHAR) AS y FROM world_health_indicators ORDER BY 1";
    const fromMirror = await runLocalSqlDuckDB(sql, [
      { name: health.name, columns: health.columns, rows: [], parquetPath: file },
    ]);
    expect(fromMirror.rows).toEqual((await runLocalSqlDuckDB(sql, [health])).rows);
  });

  it("a mirror from before R588 has no stamp, and is not read", async () => {
    const file = path.join(dir, "old.parquet").split("\\").join("/");
    const c = await (await DuckDBInstance.create(":memory:")).connect();
    await c.run(`COPY (SELECT 2000.0::DOUBLE AS year) TO '${file}' (FORMAT PARQUET)`);
    c.closeSync();
    expect(await mirrorTypesCurrent(file)).toBe(false);
  });

  it("the sweep rewrites mirrors synced before the rule, and ones found unstamped", () => {
    expect(mirrorTypesOutdated({ id: "a", parquet_synced_at: "2026-12-02T10:00:00Z" })).toBe(true);
    expect(mirrorTypesOutdated({ id: "a", parquet_synced_at: MIRROR_TYPES_SINCE })).toBe(false);
    expect(mirrorTypesOutdated({ id: "a", parquet_synced_at: "2026-12-04T10:00:00Z" })).toBe(false);
    noteOutdatedMirror("b", true);
    expect(mirrorTypesOutdated({ id: "b", parquet_synced_at: "2026-12-04T10:00:00Z" })).toBe(true);
    noteOutdatedMirror("b", false);
    expect(mirrorTypesOutdated({ id: "b", parquet_synced_at: "2026-12-04T10:00:00Z" })).toBe(false);
  });

  it("the query path checks the stamp before reading a mirror, and the sweep heals", () => {
    const src = readFileSync("src/utils/data/parquet.server.ts", "utf8");
    const read = src.slice(src.indexOf("export async function localParquetPath"));
    expect(read).toContain("current = await mirrorTypesCurrent(target);");
    expect(read).toContain("outdatedMirrors.add(meta.tableId);");
    const sweep = src.slice(src.indexOf("export async function sweepDatasetMirrors"));
    expect(sweep).toContain("!mirrorTypesOutdated(t)");
  });
});
