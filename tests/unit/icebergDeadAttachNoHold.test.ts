/**
 * R697: an Iceberg catalog that does not answer holds up no other statement.
 *
 * R562 moved the routine catalog sync onto a connection of its own, on the
 * measurement that an ATTACH waiting on a dead endpoint does not hold up the
 * engine's other connections. R697 doubted it: a refused write took 30 s on
 * the 8080 stack while a dead catalog's attach was retrying, and a probe then
 * showed statements held up to 2.2 s across a writable attach. Measured again
 * on a quiet host, the hold was gone, for every kind of statement and for the
 * writable attach the app makes as for a read-only one: the earlier probe
 * (and that dead attach, which took 27 s instead of 8.8) ran while the host
 * was starved. In the app, editor runs and the explorer kept their times
 * through every worker's retry of three dead catalogs.
 *
 * This pins the premise against an engine upgrade: a writable attach to a
 * server that accepts and never answers runs for six seconds, and statements
 * on other connections, opened as the app opens them, keep flowing through it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDuckDbClient } from "@/utils/data/duckdbClient.server";
import { icebergAttachSql } from "@/utils/lakehouse/iceberg";

describe("an Iceberg catalog that does not answer holds up no other statement (R697)", () => {
  let instance: DuckDBInstance;
  let admin: DuckDBConnection;
  let server: Server;
  const sockets: Socket[] = [];
  let endpoint = "";
  let dir = "";

  beforeAll(async () => {
    // Accepts the connection and never answers: the engine waits out its
    // timeout, as it does for a catalog behind a firewall that drops packets.
    server = createServer((s) => sockets.push(s));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    endpoint = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

    const { DuckDBInstance } = await loadDuckDbClient();
    dir = mkdtempSync(join(tmpdir(), "r697-hold-")).replace(/\\/g, "/");
    instance = await DuckDBInstance.create(":memory:", { threads: "4" });
    admin = await instance.connect();
    await admin.run("LOAD ducklake; LOAD httpfs; LOAD iceberg;");
    await admin.run(`ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data/')`);
    await admin.run(
      "USE lake; CREATE SCHEMA s; CREATE TABLE s.t AS SELECT range AS id FROM range(100000)",
    );
    // Six seconds, once: long enough that a statement held behind the attach
    // could not hide, short enough for the suite.
    await admin.run("SET http_timeout = 6; SET http_retries = 0;");
  }, 180_000);

  afterAll(() => {
    for (const s of sockets) s.destroy();
    server?.close();
    admin?.closeSync();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("statements on other connections keep flowing while a writable attach waits", async () => {
    // The ATTACH the app makes for a catalog row with no secret.
    const attachSql = icebergAttachSql("ice_00000000000000000000000000000697", {
      name: "dead",
      endpoint,
      warehouse: "warehouse",
      auth_type: "none",
      token_secret: "",
      client_id_secret: "",
      client_secret_secret: "",
      oauth2_server_uri: "",
      storage: "vended",
    });
    expect(attachSql).toContain("READ_ONLY false");

    // The statements an app request makes: a table read, the column list the
    // explorer reads, the function list, the snapshot list.
    const kinds = [
      "SELECT * FROM s.t LIMIT 5 OFFSET 500",
      "SELECT table_schema, table_name, count(*) FROM information_schema.columns WHERE table_catalog = 'lake' GROUP BY 1, 2",
      "SELECT count(*) FROM duckdb_functions() WHERE function_type = 'table'",
      "SELECT max(snapshot_id) FROM lake.snapshots()",
    ];
    const t0 = Date.now();
    let attachMs = 0;
    let attachError = "";
    const attach = admin.run(attachSql).then(
      () => (attachMs = Date.now() - t0),
      (e: Error) => {
        attachMs = Date.now() - t0;
        attachError = e.message;
      },
    );
    const during: number[] = [];
    while (!attachMs) {
      const s = Date.now();
      const c = await instance.connect();
      try {
        await c.run("USE lake");
        await c.runAndReadAll(kinds[during.length % kinds.length]);
      } finally {
        c.closeSync();
      }
      if (!attachMs) during.push(Date.now() - s);
      await new Promise((r) => setTimeout(r, 100));
    }
    await attach;

    // The attach did wait on the silent server, and failed on its timeout.
    expect(attachError).toMatch(/Timeout|timed out/i);
    expect(attachMs).toBeGreaterThan(4_000);
    // Held behind it, a statement would take the rest of the attach and few
    // would start; measured: about 40 statements, none over 0.1 s.
    expect(during.length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...during)).toBeLessThan(attachMs / 2);
  }, 120_000);
});
