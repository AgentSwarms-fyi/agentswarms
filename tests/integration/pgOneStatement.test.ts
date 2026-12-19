// A warehouse query reaches PostgreSQL as ONE statement, enforced by the server.
//
// Needs a throwaway PostgreSQL; skipped without one:
//
//   WAREHOUSE_PG_TEST_URL=postgres://user@host:5432/db npm run test:integration
//
// The read-only guard in front of a warehouse reads SQL text, and the E''
// report showed text that it read as one SELECT while PostgreSQL ran two
// statements (`SELECT E'\''; DROP TABLE t; --'`). The guard now reads with
// PostgreSQL's rules, and the driver no longer depends on it alone: it sends
// a query with the extended protocol, where the server refuses a second
// statement whatever the text looks like.
import { describe, expect, it } from "vitest";

import { oneStatementQuery, readOnlyQuery } from "@/utils/warehouse/drivers.server";

const URL = process.env.WAREHOUSE_PG_TEST_URL;

describe.skipIf(!URL)("PostgreSQL runs one statement per query", () => {
  it("refuses a second statement, and runs nothing of it", async () => {
    const { Client } = await import("pg");
    const client = new Client({ connectionString: URL });
    await client.connect();
    const table = `pg_one_statement_${process.pid}`;
    try {
      await client.query(`CREATE TEMP TABLE ${table} (id int)`);
      await expect(
        client.query(oneStatementQuery(`SELECT E'\\''; INSERT INTO ${table} VALUES (1); --'`)),
      ).rejects.toThrow(/multiple commands/);
      const rows = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(rows.rows[0].n).toBe(0);

      // The same text as plain text DID run both: the difference is the point.
      await client.query(`SELECT E'\\''; INSERT INTO ${table} VALUES (1); --'`);
      const after = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(after.rows[0].n).toBe(1);
    } finally {
      await client.end();
    }
  });

  it("still answers what a read-only query asks", async () => {
    const { Client } = await import("pg");
    const client = new Client({ connectionString: URL });
    await client.connect();
    try {
      for (const sql of [
        "SELECT E'it\\'s' AS a",
        "SELECT 1 AS a;",
        "SHOW server_version_num",
        "EXPLAIN SELECT 1",
      ]) {
        const res = await client.query(oneStatementQuery(sql));
        expect(res.rows.length, sql).toBeGreaterThan(0);
      }
    } finally {
      await client.end();
    }
  });
});

describe.skipIf(!URL)(
  "a warehouse query changes nothing, a SELECT that calls a function included",
  () => {
    it("refuses a write through a function or a sequence, and keeps the rows", async () => {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: URL });
      await client.connect();
      const table = `pg_read_only_${process.pid}`;
      try {
        await client.query(`CREATE TABLE ${table} (id serial PRIMARY KEY, amount int)`);
        await client.query(`INSERT INTO ${table} (amount) VALUES (1), (2), (3)`);
        await client.query(
          `CREATE FUNCTION ${table}_purge() RETURNS int LANGUAGE sql AS $$ WITH d AS (DELETE FROM ${table} RETURNING 1) SELECT count(*)::int FROM d $$`,
        );
        await expect(readOnlyQuery(client, `SELECT ${table}_purge()`)).rejects.toThrow(/read-only/);
        await expect(readOnlyQuery(client, `SELECT setval('${table}_id_seq', 1)`)).rejects.toThrow(
          /read-only/,
        );
        const left = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(left.rows[0].n).toBe(3);
        const seq = await client.query(`SELECT last_value::int AS v FROM ${table}_id_seq`);
        expect(seq.rows[0].v).toBe(3);

        // An ordinary read still answers.
        const read = await readOnlyQuery(client, `SELECT sum(amount)::int AS total FROM ${table}`);
        expect(read.rows).toEqual([{ total: 6 }]);
      } finally {
        await client.query(`DROP FUNCTION IF EXISTS ${table}_purge()`).catch(() => {});
        await client.query(`DROP TABLE IF EXISTS ${table}`).catch(() => {});
        await client.end();
      }
    });

    it("leaves the session as it found it: settings and locks", async () => {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: URL });
      const other = new Client({ connectionString: URL });
      await client.connect();
      await other.connect();
      try {
        const before = (await client.query("SHOW TimeZone")).rows[0].TimeZone;
        await readOnlyQuery(client, "SELECT set_config('TimeZone', 'Pacific/Kiritimati', false)");
        expect((await client.query("SHOW TimeZone")).rows[0].TimeZone).toBe(before);

        await readOnlyQuery(client, "SELECT pg_advisory_lock(424242)");
        const held = await other.query(
          "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = 424242",
        );
        expect(held.rows[0].n).toBe(0);
      } finally {
        await client.end();
        await other.end();
      }
    });
  },
);
