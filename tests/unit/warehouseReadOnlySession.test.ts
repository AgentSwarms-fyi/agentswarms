// A warehouse query on the postgres family runs in a READ ONLY transaction
// that is always rolled back, and leaves the pooled session as it found it.
//
// THE REPORT. The text check in front of a warehouse reads words, and a plain
// SELECT can still change things through what it calls. Measured on
// PostgreSQL 18, through the guard and the driver as they were:
//
//   SELECT purge_orders()                       a function that deletes: ran
//   SELECT setval('orders_id_seq', 1)           ran
//   SELECT set_config('TimeZone', 'x', false)   the next user of the pooled
//                                               session got shifted times
//   SELECT pg_advisory_lock(42)                 held after the query ended
//
// The last two hold with a SELECT-only role too. The engine half of this is
// tests/integration/pgOneStatement.test.ts, against a real server.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { readOnlyQuery, type PgSession } from "@/utils/warehouse/drivers.server";

/** A session that records what it was sent, and fails where told to. */
function recorder(fail: { on?: RegExp; unlock?: boolean } = {}) {
  const sent: string[] = [];
  const session: PgSession = {
    query: async (q) => {
      const text =
        typeof q === "string" ? q : `${q.text} [${(q as { queryMode?: string }).queryMode}]`;
      sent.push(text);
      if (fail.on?.test(text)) throw new Error("permission denied for table orders");
      if (fail.unlock && /pg_advisory_unlock_all/.test(text)) {
        throw new Error("unknown function: pg_advisory_unlock_all()");
      }
      return { fields: [{ name: "n", dataTypeID: 23 }], rows: [{ n: 1 }] };
    },
  };
  return { sent, session };
}

describe("readOnlyQuery", () => {
  it("wraps the statement in a READ ONLY transaction, rolls it back and releases locks", async () => {
    const { sent, session } = recorder();
    const res = await readOnlyQuery(session, "SELECT count(*) AS n FROM orders");
    expect(res.rows).toEqual([{ n: 1 }]);
    expect(sent).toEqual([
      "BEGIN READ ONLY",
      "SELECT count(*) AS n FROM orders [extended]",
      "ROLLBACK",
      "SELECT pg_advisory_unlock_all()",
    ]);
  });

  it("rolls back and releases locks when the statement fails, then reports the failure", async () => {
    const { sent, session } = recorder({ on: /purge_orders/ });
    await expect(readOnlyQuery(session, "SELECT purge_orders()")).rejects.toThrow(
      /permission denied/,
    );
    expect(sent.slice(-2)).toEqual(["ROLLBACK", "SELECT pg_advisory_unlock_all()"]);
  });

  it("still answers on an engine without advisory locks", async () => {
    const { session } = recorder({ unlock: true });
    await expect(readOnlyQuery(session, "SELECT 1 AS n")).resolves.toMatchObject({
      rows: [{ n: 1 }],
    });
  });
});

describe("the wiring", () => {
  const drivers = readFileSync("src/utils/warehouse/drivers.server.ts", "utf8");
  const pg = drivers.slice(drivers.indexOf("async function pgQuery("));
  const body = pg.slice(0, pg.indexOf("\n}\n"));

  it("sends both the pooled and the one-off connection through readOnlyQuery", () => {
    expect(body).toMatch(
      /const client = await pool\.connect\(\);[\s\S]*?readOnlyQuery\(client, sql\)/,
    );
    expect(body.match(/readOnlyQuery\(client, sql\)/g)).toHaveLength(2);
    expect(body, "a statement sent outside the transaction").not.toMatch(
      /\.query\(oneStatementQuery/,
    );
  });

  it("does not put a session that failed back in the pool", () => {
    expect(body).toMatch(/catch \(e\) \{[\s\S]*?client\.release\(true\);[\s\S]*?throw e;/);
  });
});
