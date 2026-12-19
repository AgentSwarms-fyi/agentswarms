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

import { oneStatementQuery } from "@/utils/warehouse/drivers.server";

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
