// `changes(...)` calls in a lakehouse statement (SQL round 2, 2026-12-13).
//
// The server replaces each call with the engine's change reader after checking
// the table, so finding the calls is part of a security boundary: a call the
// scanner misses is never checked, and one it invents breaks a statement. A
// call inside a string, a quoted name or a comment is not a call.
import { DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it } from "vitest";

import {
  CHANGES_USAGE,
  changesErrorInWords,
  findChangesCalls,
  parseChangesArgs,
  quoteChangesNames,
  replaceChangesCalls,
} from "@/utils/lakehouse/changesCall";

describe("finding the calls", () => {
  it("finds a call in FROM, with its exact span", () => {
    const sql = "SELECT * FROM changes('sales.orders', 120, 135) c WHERE change_type = 'insert'";
    const [call] = findChangesCalls(sql);
    expect(sql.slice(call!.start, call!.end)).toBe("changes('sales.orders', 120, 135)");
    expect(call!.args).toEqual({
      kind: "table",
      schema: "sales",
      table: "orders",
      since: { snapshot: 120 },
      until: { snapshot: 135 },
    });
  });

  it("finds calls in a MERGE's USING, case-insensitive, with named arguments", () => {
    const sql =
      "MERGE INTO sales.copy t USING CHANGES(feed => 'orders_feed') s ON t.id = s.id WHEN NOT MATCHED THEN INSERT BY NAME";
    const calls = findChangesCalls(sql);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toEqual({ kind: "feed", feed: "orders_feed" });
  });

  it("ignores the word inside literals, quoted names, comments and dotted names", () => {
    for (const sql of [
      "SELECT 'changes(1)' AS x",
      'SELECT "changes" FROM t',
      "SELECT 1 -- changes('a.b', 1)\n",
      "SELECT 1 /* changes('a.b', 1) */",
      "SELECT * FROM lake.changes('a.b', 1)",
      "SELECT changes FROM t",
    ]) {
      expect(findChangesCalls(sql), sql).toEqual([]);
    }
  });

  it("finds two calls and replaces both, leaving the rest as written", () => {
    const sql =
      "SELECT * FROM changes('a.t', 1, 2) x JOIN changes('b.u', since => 5) y ON x.id = y.id";
    const calls = findChangesCalls(sql);
    expect(calls.map((c) => c.args.kind)).toEqual(["table", "table"]);
    expect(replaceChangesCalls(sql, calls, ["R1", "R2"])).toBe(
      "SELECT * FROM R1 x JOIN R2 y ON x.id = y.id",
    );
  });

  it("refuses a call that is not closed", () => {
    expect(() => findChangesCalls("SELECT * FROM changes('a.t', 1")).toThrow(/not closed/);
  });
});

describe("the arguments", () => {
  it("accepts a time as the start, and no end (to now)", () => {
    expect(
      parseChangesArgs("'sales.orders', since => TIMESTAMPTZ '2026-12-01 00:00:00+00'"),
    ).toEqual({
      kind: "table",
      schema: "sales",
      table: "orders",
      since: { at: "2026-12-01 00:00:00+00" },
      until: null,
    });
  });

  it("explains each mistake in words", () => {
    const cases: [string, RegExp][] = [
      ["", /table goes first/],
      // Unquoted, the dot is not something a call takes: the usage, in full.
      ["sales.orders, 1", /changes\(\) takes a table and snapshots/],
      ["'Sales.Orders', 1", /not a lakehouse table name/],
      ["'orders', 1", /not a lakehouse table name/],
      ["'sales.orders'", /say where to start/],
      ["'sales.orders', NULL", /since cannot be NULL/],
      ["'sales.orders', 'yesterday'", /snapshot number or a timestamp/],
      ["'sales.orders', TIMESTAMPTZ 'soon'", /snapshot number or a timestamp/],
      ["'sales.orders', 1, 2, 3", new RegExp(CHANGES_USAGE.slice(0, 20).replace(/[()]/g, "\\$&"))],
      ["'sales.orders', since => 1, since => 2", /since is given twice/],
      ["'sales.orders', start => 1", /has no argument "start"/],
      ["feed => 'Orders Feed'", /single quotes, lower case/],
      ["feed => 'orders_feed', since => 1", /takes the feed's name alone/],
      [
        "'sales.orders', 1; DROP TABLE x",
        new RegExp(CHANGES_USAGE.slice(0, 20).replace(/[()]/g, "\\$&")),
      ],
    ];
    for (const [inner, msg] of cases) {
      expect(() => parseChangesArgs(inner), inner).toThrow(msg);
    }
  });
});

describe("table => (found in the UI test, 2026-12-13)", () => {
  // TABLE is reserved to the engine's parser: `changes(table => …)` failed
  // with "syntax error at or near table" before the call was ever expanded,
  // because the read check parses the statement as written.
  async function parses(sql: string): Promise<string | null> {
    const inst = await DuckDBInstance.create(":memory:");
    const c = await inst.connect();
    try {
      const lit = sql.replace(/'/g, "''");
      const r = await c.runAndReadAll(`SELECT json_serialize_sql('${lit}')::VARCHAR`);
      const j = JSON.parse(String(r.getRows()[0]![0])) as {
        error?: boolean;
        error_message?: string;
      };
      return j.error ? (j.error_message ?? "error") : null;
    } finally {
      c.closeSync();
    }
  }

  it("quotes the name, so the statement parses, and the call reads the same", async () => {
    const written =
      "SELECT * FROM changes(table => 'sales.orders', since => 120, until => 135) c WHERE c.change_type = 'insert'";
    expect(await parses(written)).toMatch(/syntax error at or near "table"/);
    const quoted = quoteChangesNames(written);
    expect(quoted).toBe(
      `SELECT * FROM changes("table" => 'sales.orders', since => 120, until => 135) c WHERE c.change_type = 'insert'`,
    );
    expect(await parses(quoted)).toBeNull();
    expect(findChangesCalls(quoted)[0]!.args).toEqual(findChangesCalls(written)[0]!.args);
  });

  it("takes the engine's other spelling, :=, and any case", async () => {
    const written = "SELECT * FROM CHANGES(TABLE := 'sales.orders', SINCE := 7)";
    const quoted = quoteChangesNames(written);
    expect(await parses(quoted)).toBeNull();
    expect(findChangesCalls(quoted)[0]!.args).toEqual({
      kind: "table",
      schema: "sales",
      table: "orders",
      since: { snapshot: 7 },
      until: null,
    });
  });

  it("touches nothing outside a call, in a literal or in a comment", () => {
    for (const sql of [
      "SELECT 'changes(table => 1)' AS s FROM sales.orders",
      "SELECT * FROM sales.orders -- changes(table => 'a.b', since => 1)",
      "SELECT * FROM changes('sales.orders', since => 1) WHERE note = 'table => x'",
      "SELECT * FROM changes(feed => 'orders_feed')",
    ]) {
      expect(quoteChangesNames(sql), sql).toBe(sql);
    }
  });

  it("leaves a call that does not parse as written, to be refused in words", () => {
    const sql = "SELECT * FROM changes(table => 'Not A Table', since => 1)";
    expect(quoteChangesNames(sql)).toBe(sql);
    expect(() => findChangesCalls(sql)).toThrow(/not a lakehouse table name/);
  });
});

describe("an engine error about a rewritten statement", () => {
  it("drops the excerpt of the rewrite and names the reader as written", () => {
    const engine =
      "Binder Error: No function matches the given name and argument types 'ducklake_table_insertions(VARCHAR, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE, INTEGER)'.\n\nLINE 1: SELECT snapshot_id FROM ducklake_table_changes('lake', 'sql_rounds', 'orders', TIME...\n                                ^";
    const said = changesErrorInWords(engine);
    expect(said).toBe(
      "Binder Error: No function matches the given name and argument types 'changes(VARCHAR, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE, INTEGER)'.",
    );
    expect(said).not.toMatch(/ducklake|'lake'|LINE/);
  });

  it("leaves a message with no excerpt as it was", () => {
    expect(changesErrorInWords('Binder Error: Referenced column "x" not found')).toBe(
      'Binder Error: Referenced column "x" not found',
    );
  });
});
