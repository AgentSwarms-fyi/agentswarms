// Change feeds and changes(...) on the lakehouse engine (SQL round 2).
//
// What must hold: a call is only ever rewritten into the engine's change
// reader after the reader is checked (schema access, not a mount, not someone
// else's policed table, the table's rename boundary); a feed reads from one
// past where it stopped to the newest snapshot; and a write that reads a feed
// moves it in its own transaction, only if nobody moved it meanwhile, so each
// change is consumed exactly once. The connection is a fake that answers by
// the SQL it is given; the guard half runs on a real DuckDB.
import { DuckDBInstance } from "@duckdb/node-api";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const feedRows = vi.hoisted(() => ({
  row: null as null | { id: string; schema_name: string; table_name: string },
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = () => Promise.resolve({ data: feedRows.row, error: null });
      return b;
    },
  },
}));

const { expandChanges, advanceFeeds, inFeedTransaction, POSITIONS_TABLE } =
  await import("@/utils/lakehouse/changeFeeds.server");

type Answer = unknown[][];

/** A connection that answers by the first rule whose pattern the SQL matches, and records every statement. */
function fakeConn(rules: [RegExp, Answer | (() => Answer)][]) {
  const ran: string[] = [];
  const conn = {
    ran,
    run: async (sql: string) => {
      ran.push(sql);
      const rule = rules.find(([re]) => re.test(sql));
      const rows = rule ? (typeof rule[1] === "function" ? rule[1]() : rule[1]) : [];
      return { getRows: () => rows };
    },
  };
  return conn as unknown as Parameters<typeof expandChanges>[0] & { ran: string[] };
}

const LAKE = (position = 120): [RegExp, Answer][] => [
  [/lake\.snapshots\(\)/, [[140]]],
  [/__ducklake_metadata_lake/, [["7", "sales.orders", 100, true]]],
  [/SELECT last_snapshot FROM/, [[position]]],
];

const deps = (over: Partial<Parameters<typeof expandChanges>[3]> = {}) => ({
  accessibleSchemas: async () => [
    { name: "sales" },
    { name: "lakefiles", lake_source_id: "src-1" },
  ],
  policedReadRefusal: async () => null,
  ...over,
});

beforeEach(() => {
  feedRows.row = {
    id: "11111111-1111-1111-1111-111111111111",
    schema_name: "sales",
    table_name: "orders",
  };
});

describe("changes('schema.table', …)", () => {
  it("becomes the engine's reader over the lakehouse catalog, up to the newest snapshot", async () => {
    const c = fakeConn(LAKE());
    const out = await expandChanges(
      c,
      "u1",
      "SELECT * FROM changes('sales.orders', 120) x",
      deps(),
    );
    expect(out.sql).toBe(
      "SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 120, 140) x",
    );
    expect(out.feeds).toEqual([]);
    expect(out.used).toBe(true);
  });

  it("turns a time into the snapshot it names, so the reader always gets two numbers", async () => {
    // Found in the UI test: a time `since` with no `until` paired a TIMESTAMPTZ
    // with the newest snapshot number, which the engine's reader refuses.
    const c = fakeConn([[/snapshot_time >=/, [[125]]], [/snapshot_time <=/, [[133]]], ...LAKE()]);
    const out = await expandChanges(
      c,
      "u1",
      "SELECT * FROM changes('sales.orders', since => TIMESTAMPTZ '2026-12-01 00:00:00+00')",
      deps(),
    );
    expect(out.sql).toBe(
      "SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 125, 140)",
    );
    const both = await expandChanges(
      c,
      "u1",
      "SELECT * FROM changes('sales.orders', 120, until => TIMESTAMPTZ '2026-12-02 00:00:00')",
      deps(),
    );
    expect(both.sql).toBe(
      "SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 120, 133)",
    );
  });

  it("reads a time before the rename from the rename, and a time with nothing after it as no rows", async () => {
    const early = fakeConn([[/snapshot_time >=/, [[50]]], ...LAKE()]);
    const fromRename = await expandChanges(
      early,
      "u1",
      "SELECT * FROM changes('sales.orders', since => TIMESTAMPTZ '2020-01-01 00:00:00+00')",
      deps(),
    );
    expect(fromRename.sql).toBe(
      "SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 100, 140)",
    );
    const later = fakeConn([[/snapshot_time >=/, [[null]]], ...LAKE()]);
    const nothing = await expandChanges(
      later,
      "u1",
      "SELECT * FROM changes('sales.orders', since => TIMESTAMPTZ '2099-01-01 00:00:00+00')",
      deps(),
    );
    expect(nothing.sql).toBe(
      "SELECT * FROM (SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 140, 140) WHERE false)",
    );
  });

  it("leaves a statement with no call exactly as written", async () => {
    const c = fakeConn(LAKE());
    const sql = "SELECT 'changes(x)' AS t";
    expect(await expandChanges(c, "u1", sql, deps())).toEqual({ sql, feeds: [], used: false });
    expect(c.ran).toEqual([]);
  });

  it("refuses a schema the reader cannot reach, a mount, a policed table, and before the rename", async () => {
    const cases: [string, Parameters<typeof deps>[0], RegExp][] = [
      ["SELECT * FROM changes('hr.salaries', 1)", {}, /No access to schema hr/],
      ["SELECT * FROM changes('lakefiles.raw', 1)", {}, /is a mount, and a mount has no changes/],
      [
        "SELECT * FROM changes('sales.orders', 120)",
        { policedReadRefusal: async () => "sales.orders has a row filter for you." },
        /row filter for you/,
      ],
      [
        "SELECT * FROM changes('sales.orders', 99)",
        {},
        /since snapshot 100; its changes start there/,
      ],
    ];
    for (const [sql, over, msg] of cases) {
      await expect(expandChanges(fakeConn(LAKE()), "u1", sql, deps(over)), sql).rejects.toThrow(
        msg,
      );
    }
  });
});

describe("changes(feed => …)", () => {
  it("reads from one past the feed's place to the newest snapshot, and remembers both", async () => {
    const c = fakeConn(LAKE(120));
    const out = await expandChanges(
      c,
      "u1",
      "SELECT * FROM changes(feed => 'orders_feed')",
      deps(),
    );
    expect(out.sql).toBe(
      "SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 121, 140)",
    );
    expect(out.feeds).toEqual([
      {
        feedId: "11111111-1111-1111-1111-111111111111",
        name: "orders_feed",
        prev: 120,
        until: 140,
      },
    ]);
  });

  it("reads nothing, with the reader's columns, when the feed is up to date", async () => {
    const c = fakeConn(LAKE(140));
    const out = await expandChanges(
      c,
      "u1",
      "SELECT * FROM changes(feed => 'orders_feed')",
      deps(),
    );
    expect(out.sql).toBe(
      "SELECT * FROM (SELECT * FROM ducklake_table_changes('lake', 'sales', 'orders', 140, 140) WHERE false)",
    );
    expect(out.feeds[0]).toMatchObject({ prev: 140, until: 140 });
  });

  it("says when there is no such feed, and checks the owner can still read its table", async () => {
    feedRows.row = null;
    await expect(
      expandChanges(fakeConn(LAKE()), "u1", "SELECT * FROM changes(feed => 'nope')", deps()),
    ).rejects.toThrow(/no change feed named "nope"/);
    feedRows.row = { id: "x", schema_name: "hr", table_name: "salaries" };
    await expect(
      expandChanges(fakeConn(LAKE()), "u1", "SELECT * FROM changes(feed => 'old')", deps()),
    ).rejects.toThrow(/No access to schema hr/);
  });

  it("refuses reading one feed twice in a statement", async () => {
    await expect(
      expandChanges(
        fakeConn(LAKE()),
        "u1",
        "SELECT * FROM changes(feed => 'f') a JOIN changes(feed => 'f') b USING (rowid)",
        deps(),
      ),
    ).rejects.toThrow(/reads the change feed "f" twice/);
  });
});

describe("moving a feed with the write that read it", () => {
  const use = { feedId: "fid", name: "orders_feed", prev: 120, until: 140 };

  it("moves it only from the place it was read at", async () => {
    const c = fakeConn([[/UPDATE/, [[1]]]]);
    await advanceFeeds(c, [use]);
    expect(c.ran).toEqual([
      `UPDATE ${POSITIONS_TABLE} SET last_snapshot = 140, updated_at = now() WHERE feed_id = 'fid' AND last_snapshot = 120`,
    ]);
  });

  it("fails when another statement moved it meanwhile, and the write is rolled back", async () => {
    const c = fakeConn([[/UPDATE/, [[0]]]]);
    await expect(inFeedTransaction(c, [use], async () => "rows")).rejects.toThrow(
      /was read by another statement while this one ran, so nothing was applied/,
    );
    expect(c.ran[0]).toBe("BEGIN TRANSACTION");
    expect(c.ran.at(-1)).toBe("ROLLBACK");
    expect(c.ran).not.toContain("COMMIT");
  });

  it("commits the write and the move together", async () => {
    const c = fakeConn([[/UPDATE/, [[1]]]]);
    const order: string[] = [];
    const result = await inFeedTransaction(c, [use], async () => {
      order.push("write");
      return "rows";
    });
    expect(result).toBe("rows");
    expect(c.ran[0]).toBe("BEGIN TRANSACTION");
    expect(c.ran[1]).toMatch(/^UPDATE/);
    expect(c.ran[2]).toBe("COMMIT");
    expect(order).toEqual(["write"]);
  });
});

describe("the statement path", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");

  it("lets the guard pass an unqualified changes() and nothing else new", async () => {
    vi.resetModules();
    const { selectReferencedSchemas } = await import("@/utils/lakehouse/core.server");
    const inst = await DuckDBInstance.create(":memory:");
    const c = await inst.connect();
    try {
      await expect(
        selectReferencedSchemas(c, "SELECT * FROM changes('sales.orders', 1, 2)"),
      ).resolves.toEqual([]);
      await expect(
        selectReferencedSchemas(c, "SELECT * FROM lake.changes('sales.orders', 1, 2)"),
      ).rejects.toThrow(/changes\(\) is not available here/);
      await expect(selectReferencedSchemas(c, "SELECT * FROM read_csv('x.csv')")).rejects.toThrow(
        /read_csv\(\) is not available here/,
      );
    } finally {
      c.closeSync();
    }
  });

  it("never caches a statement that reads changes, and expands inside the retry loop", () => {
    expect(core).toContain("const usesChanges = findChangesCalls(sql).length > 0;");
    expect(core).toMatch(/!asOf &&\s*!usesChanges &&/);
    const loop = core.indexOf("for (let attempt = 0; ; attempt++)");
    const expand = core.indexOf("const expanded = await expandChanges(c, userId, effectiveSql");
    expect(loop).toBeGreaterThan(-1);
    expect(expand).toBeGreaterThan(loop);
  });

  it("moves feeds only for a write, in the feed transaction", () => {
    expect(core).toContain('feedUses = classified.kind === "select" ? [] : expanded.feeds;');
    expect(core.replace(/\s+/g, " ")).toContain(
      "return inFeedTransaction(conn, feedUses, () => conn.runAndReadUntil(text, rowCap + 1),",
    );
  });
});

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("on a real lakehouse (the engine judges the rewrite)", { timeout: 60_000 }, () => {
  it("reads by time, by snapshot and by both, and never pairs a time with a number", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lake-changes-")).replace(/\\/g, "/");
    const inst = await DuckDBInstance.create(":memory:");
    const c = await inst.connect();
    try {
      await c.run(
        `LOAD ducklake; ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data'); USE lake;`,
      );
      await c.run("CREATE SCHEMA sales");
      await c.run("CREATE TABLE sales.orders (id INTEGER, amount INTEGER)");
      await c.run("INSERT INTO sales.orders VALUES (1, 10), (2, 20)");
      await c.run("UPDATE sales.orders SET amount = 25 WHERE id = 2");
      await c.run("INSERT INTO sales.orders VALUES (3, 30)");
      const snaps = (
        await (
          await c.run("SELECT snapshot_id, snapshot_time::VARCHAR FROM lake.snapshots() ORDER BY 1")
        ).getRows()
      ).map((r) => ({ id: Number(r[0]), at: String(r[1]) }));
      const update = snaps[snaps.length - 2]!;
      const run = async (sql: string) => {
        const out = await expandChanges(c, "u1", sql, deps());
        return (await (await c.run(out.sql)).getRows()).map((r) => r.map(String));
      };
      // Since the update's time, to now: the update's two sides and the last insert.
      expect(
        await run(
          `SELECT change_type, id, amount FROM changes('sales.orders', since => TIMESTAMPTZ '${update.at}') ORDER BY snapshot_id, change_type`,
        ),
      ).toEqual([
        ["update_postimage", "2", "25"],
        ["update_preimage", "2", "20"],
        ["insert", "3", "30"],
      ]);
      // A snapshot start and a time end: only the update.
      expect(
        await run(
          `SELECT change_type FROM changes('sales.orders', ${update.id}, until => TIMESTAMPTZ '${update.at}') ORDER BY change_type`,
        ),
      ).toEqual([["update_postimage"], ["update_preimage"]]);
      // By name, after the server quotes TABLE (changesCall.ts), from the
      // snapshot that created the table: two inserts, both sides of the update, one insert.
      const { quoteChangesNames } = await import("@/utils/lakehouse/changesCall");
      expect(
        await run(
          quoteChangesNames(
            `SELECT count(*) FROM changes(table => 'sales.orders', since => ${update.id - 2})`,
          ),
        ),
      ).toEqual([["5"]]);
      // A time after the newest snapshot: no rows, with the reader's columns.
      const none = await expandChanges(
        c,
        "u1",
        "SELECT * FROM changes('sales.orders', since => TIMESTAMPTZ '2099-01-01 00:00:00+00')",
        deps(),
      );
      const res = await c.run(none.sql);
      expect(await res.getRows()).toEqual([]);
      expect(res.columnNames()).toEqual(
        expect.arrayContaining(["snapshot_id", "rowid", "change_type", "id", "amount"]),
      );
    } finally {
      c.closeSync();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
