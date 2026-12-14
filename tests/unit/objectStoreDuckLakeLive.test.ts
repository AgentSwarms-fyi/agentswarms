// The lakehouse's own table format against a real S3 server: a DuckLake whose
// files live in the store, through the life of a table.
//
// objectStoreLakeLive.test.ts proves the app's own S3 calls and a Parquet
// round trip; this is the rest of what the engine asks of the store when the
// lakehouse runs on it: many small writes, rewrites for UPDATE and DELETE,
// MERGE, reading an earlier snapshot, compaction rewriting files, and cleanup
// deleting the files no snapshot needs. Written when the bundled store moved
// from SILO to SeaweedFS; where the server is: tests/unit/liveObjectStore.ts.
//
// Skipped, loudly, when nothing answers: a suite that passes because its
// subject was absent proves nothing.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DuckDBConnection } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { signS3Request } from "@/utils/catalog/objectStore.server";
import { s3DeletePrefix, s3ListKeys, type S3Target } from "@/utils/lakehouse/presign.server";

import { LIVE_ENDPOINT, LIVE_KEY_ID, LIVE_SECRET, liveStoreAnswers } from "./liveObjectStore";

const TARGET: S3Target = {
  endpoint: LIVE_ENDPOINT,
  region: "us-east-1",
  useSsl: false,
  urlStyle: "path",
  bucket: "ducklake-live",
  accessKeyId: LIVE_KEY_ID,
  secretAccessKey: LIVE_SECRET,
};
const RUN = `run-${Date.now().toString(36)}`;

const live = await liveStoreAnswers();
if (!live) {
  console.warn(
    `\n[objectStoreDuckLakeLive] no S3 server on ${LIVE_ENDPOINT}: these tests are SKIPPED, not passed. ` +
      "They are the proof the lakehouse's tables work on the bundled store.\n",
  );
}
const withStore = (name: string, fn: () => Promise<void>, timeout = 240_000) =>
  it.skipIf(!live)(name, fn, timeout);

async function signed(method: "PUT" | "DELETE", path: string): Promise<Response> {
  const amzDate = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const headers = {
    host: LIVE_ENDPOINT,
    "x-amz-content-sha256": createHash("sha256").update("").digest("hex"),
    "x-amz-date": amzDate,
  };
  const { authorization } = signS3Request({
    method,
    canonicalUri: path,
    query: {},
    headers,
    region: TARGET.region,
    accessKeyId: TARGET.accessKeyId,
    secretAccessKey: TARGET.secretAccessKey,
  });
  const { host: _host, ...send } = headers;
  void _host;
  return fetch(`http://${LIVE_ENDPOINT}${path}`, {
    method,
    headers: { ...send, Authorization: authorization },
  });
}

let c: DuckDBConnection;
let dir = "";
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
async function one(sql: string): Promise<Record<string, unknown>> {
  return (await (await c.run(sql)).getRowObjects())[0]!;
}
const files = async () => (await s3ListKeys(TARGET, `${RUN}/`)).length;

beforeAll(async () => {
  if (!live) return;
  const made = await signed("PUT", `/${TARGET.bucket}`);
  if (!made.ok && made.status !== 409) throw new Error(`create bucket: ${made.status}`);
  dir = mkdtempSync(join(tmpdir(), "ducklake-live-")).replace(/\\/g, "/");
  const { DuckDBInstance } = await import("@duckdb/node-api");
  c = await (await DuckDBInstance.create(":memory:")).connect();
  await c.run("LOAD httpfs; LOAD ducklake; SET TimeZone = 'UTC';");
  await c.run(
    `CREATE SECRET lake (TYPE s3, KEY_ID ${q(TARGET.accessKeyId)}, SECRET ${q(TARGET.secretAccessKey)},
      ENDPOINT ${q(LIVE_ENDPOINT)}, REGION 'us-east-1', URL_STYLE 'path', USE_SSL false)`,
  );
  await c.run(
    `ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH 's3://${TARGET.bucket}/${RUN}/'); USE lake;`,
  );
}, 120_000);

afterAll(async () => {
  if (!live) return;
  c?.closeSync();
  if (dir) rmSync(dir, { recursive: true, force: true });
  await s3DeletePrefix(TARGET, `${RUN}/`).catch(() => 0);
});

describe("a lakehouse table whose files live in the store", () => {
  withStore("is created, appended to, updated, deleted from and merged into", async () => {
    await c.run(
      `CREATE TABLE orders AS SELECT i AS id, 'region-' || (i % 7) AS region, i * 2 AS amount
         FROM range(200000) t(i)`,
    );
    expect(Number((await one("SELECT count(*) AS n FROM orders")).n)).toBe(200000);
    expect(await files()).toBeGreaterThan(0);

    // Many small commits, as a stream of inserts makes.
    for (let b = 0; b < 10; b++) {
      await c.run(
        `INSERT INTO orders SELECT 200000 + ${b} * 100 + i, 'late', 1 FROM range(100) t(i)`,
      );
    }
    expect(Number((await one("SELECT count(*) AS n FROM orders")).n)).toBe(201000);

    await c.run("UPDATE orders SET amount = amount + 1 WHERE region = 'region-3'");
    await c.run("DELETE FROM orders WHERE id % 10 = 0");
    await c.run(`
      MERGE INTO orders AS t
      USING (SELECT i AS id, 'merged' AS region, 5 AS amount FROM range(199990, 200010) s(i)) AS s
      ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET region = s.region
      WHEN NOT MATCHED THEN INSERT VALUES (s.id, s.region, s.amount)`);

    // The same arithmetic on a table in memory says what the lake must hold.
    await c.run(`
      CREATE TABLE memory.expect AS SELECT i AS id, 'region-' || (i % 7) AS region, i * 2 AS amount
        FROM range(200000) t(i)`);
    for (let b = 0; b < 10; b++) {
      await c.run(
        `INSERT INTO memory.expect SELECT 200000 + ${b} * 100 + i, 'late', 1 FROM range(100) t(i)`,
      );
    }
    await c.run("UPDATE memory.expect SET amount = amount + 1 WHERE region = 'region-3'");
    await c.run("DELETE FROM memory.expect WHERE id % 10 = 0");
    await c.run(`
      MERGE INTO memory.expect AS t
      USING (SELECT i AS id, 'merged' AS region, 5 AS amount FROM range(199990, 200010) s(i)) AS s
      ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET region = s.region
      WHEN NOT MATCHED THEN INSERT VALUES (s.id, s.region, s.amount)`);
    const got = await one(
      "SELECT count(*) AS n, sum(amount)::BIGINT AS s, count(*) FILTER (region = 'merged') AS m FROM orders",
    );
    const want = await one(
      "SELECT count(*) AS n, sum(amount)::BIGINT AS s, count(*) FILTER (region = 'merged') AS m FROM memory.expect",
    );
    expect(String(got.n)).toBe(String(want.n));
    expect(String(got.s)).toBe(String(want.s));
    expect(String(got.m)).toBe(String(want.m));
  });

  withStore("reads an earlier snapshot as it was", async () => {
    const first = Number(
      (await one("SELECT min(snapshot_id) AS v FROM ducklake_snapshots('lake')")).v,
    );
    // Snapshot of the CREATE TABLE … AS: the table and its first 200,000 rows.
    const at = Number(
      (
        await one(
          "SELECT max(snapshot_id) AS v FROM ducklake_snapshots('lake') WHERE snapshot_id <= " +
            (first + 1),
        )
      ).v,
    );
    expect(Number((await one(`SELECT count(*) AS n FROM orders AT (VERSION => ${at})`)).n)).toBe(
      200000,
    );
  });

  withStore("compacts its files and keeps every row", async () => {
    const before = await one("SELECT count(*) AS n, sum(amount)::BIGINT AS s FROM orders");
    await c.run("CALL ducklake_merge_adjacent_files('lake')");
    const after = await one("SELECT count(*) AS n, sum(amount)::BIGINT AS s FROM orders");
    expect(String(after.n)).toBe(String(before.n));
    expect(String(after.s)).toBe(String(before.s));
  });

  withStore("deletes the files no snapshot needs, and still reads the table", async () => {
    const before = await files();
    const rows = await one("SELECT count(*) AS n, sum(amount)::BIGINT AS s FROM orders");
    await c.run("CALL ducklake_expire_snapshots('lake', older_than => now() + INTERVAL 1 SECOND)");
    await c.run("CALL ducklake_cleanup_old_files('lake', cleanup_all => true)");
    const after = await files();
    expect(after).toBeLessThan(before);
    const again = await one("SELECT count(*) AS n, sum(amount)::BIGINT AS s FROM orders");
    expect(String(again.n)).toBe(String(rows.n));
    expect(String(again.s)).toBe(String(rows.s));
  });

  withStore("takes a write far larger than one upload part", async () => {
    // About 80 MB of Parquet: DuckDB uploads it in many parts.
    await c.run(
      `CREATE TABLE wide AS SELECT i AS id, md5(i::VARCHAR) || md5((i * 7)::VARCHAR) AS a,
         md5((i * 13)::VARCHAR) AS b FROM range(1500000) t(i)`,
    );
    const r = await one("SELECT count(*) AS n, count(DISTINCT a) AS d FROM wide");
    expect(Number(r.n)).toBe(1500000);
    expect(Number(r.d)).toBe(1500000);
  });
});
