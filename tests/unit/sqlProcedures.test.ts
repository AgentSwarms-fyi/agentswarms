// Procedures: lakehouse statements saved under one name and run as one, all
// or nothing (SQL round 5).
//
// What must hold: the body splits only at a ";" that separates statements;
// an argument is always a value (it can never become SQL); the statements run
// in one transaction, so a failure in any of them leaves nothing applied; a
// call with the wrong number of values is refused in words. The transaction
// runs on a real DuckLake (localLake.ts); the statement path's checks are
// runLakehouseStatement's own and are stood in for here by running each
// statement on the shared connection, which is what `shared` means.
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  proc: null as null | { name: string; params: unknown; body: string },
  inst: null as unknown,
  ran: [] as string[],
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = () => Promise.resolve({ data: state.proc, error: null });
      return b;
    },
  },
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => undefined }));
vi.mock("@/utils/lakehouse/core.server", () => ({
  WRITE_RETRIES: 0,
  retryDelayMs: () => 0,
  isWriteConflict: () => false,
  lakehouseConnection: async () => {
    const c = await (state.inst as DuckDBInstance).connect();
    await c.run("USE lake");
    return c;
  },
  // The statement path, as a procedure uses it: on the shared connection.
  runLakehouseStatement: async (
    _u: string,
    sql: string,
    opts: { shared?: { connection: DuckDBConnection } },
  ) => {
    state.ran.push(sql);
    const c = opts.shared?.connection ?? (await (state.inst as DuckDBInstance).connect());
    const r = await c.runAndReadAll(sql);
    const rows = r
      .getRows()
      .map((row) =>
        row.map((v) => (v === null ? null : typeof v === "bigint" ? Number(v) : String(v))),
      );
    const kind = /^\s*(SELECT|WITH|FROM)/i.test(sql) ? "select" : "dml";
    return {
      columns: r.columnNames().map((name) => ({ name, type: "" })),
      rows,
      row_count: rows.length,
      truncated: false,
      duration_ms: 0,
      kind,
    };
  },
}));

const lib = await import("@/lib/sqlProcedures");
const { runProcedureCall } = await import("@/utils/lakehouse/procedures.server");

let dir: string;
let main: DuckDBConnection;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "procs-")).replace(/\\/g, "/");
  const inst = await DuckDBInstance.create(":memory:");
  state.inst = inst;
  main = await inst.connect();
  await main.run(
    `LOAD ducklake; ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data'); USE lake;`,
  );
  await main.run("CREATE SCHEMA s");
  await main.run("CREATE TABLE s.orders (id INTEGER, note VARCHAR, day DATE)");
  await main.run("CREATE TABLE s.log (msg VARCHAR)");
  state.ran = [];
});
afterEach(() => {
  main.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

const rows = async (sql: string) =>
  (await (await main.run(sql)).getRows()).map((r) => r.map((v) => (v === null ? null : String(v))));

describe("the body and the call", () => {
  it("says what each statement of a run did, in order", () => {
    expect(
      lib.procedureStepsInWords([
        { verb: "DELETE", rows: 4 },
        { verb: "INSERT", rows: 1200 },
        { verb: "CREATE", rows: null },
      ]),
    ).toBe(`1. DELETE 4 · 2. INSERT ${(1200).toLocaleString()} · 3. CREATE`);
  });

  it("splits only at a ; between statements", () => {
    expect(
      lib.splitStatements(
        "INSERT INTO s.log VALUES ('a; b');\n-- one; two\nDELETE FROM s.log WHERE msg = ';' ; /* x; */ ;",
      ),
    ).toEqual([
      "INSERT INTO s.log VALUES ('a; b')",
      "-- one; two\nDELETE FROM s.log WHERE msg = ';'",
    ]);
  });

  it("finds and binds $name outside literals only", () => {
    const stmt =
      "INSERT INTO s.log SELECT 'cost $amt' || $amt::VARCHAR WHERE $day > DATE '2026-01-01'";
    expect(lib.paramRefs(stmt).sort()).toEqual(["amt", "day"]);
    expect(
      lib.bindParams(
        stmt,
        new Map([
          ["amt", "CAST('5' AS INTEGER)"],
          ["day", "NULL"],
        ]),
      ),
    ).toBe(
      "INSERT INTO s.log SELECT 'cost $amt' || CAST('5' AS INTEGER)::VARCHAR WHERE NULL > DATE '2026-01-01'",
    );
  });

  it("writes a value as a quoted literal, so it can never be SQL", () => {
    expect(lib.literalFor("x'); DROP TABLE s.orders; --", "VARCHAR")).toBe(
      "CAST('x''); DROP TABLE s.orders; --' AS VARCHAR)",
    );
    expect(lib.literalFor(null, "DATE")).toBe("NULL");
  });

  it("reads a call's values, commas inside strings and calls kept", () => {
    expect(lib.parseCall("CALL refresh_orders(DATE '2026-12-01', 'a, b', round(1.5, 0));")).toEqual(
      {
        name: "refresh_orders",
        args: ["DATE '2026-12-01'", "'a, b'", "round(1.5, 0)"],
      },
    );
    expect(lib.parseCall("CALL p()")).toEqual({ name: "p", args: [] });
    expect(lib.parseCall("CALL p(1); DROP TABLE s.orders")).toBeNull();
  });

  it("checks the shape in words", () => {
    const def = { name: "p", params: [{ name: "day", type: "DATE" }], body: "DELETE FROM s.log" };
    expect(lib.sqlProcedureShapeProblem(def)).toBeNull();
    expect(lib.sqlProcedureShapeProblem({ ...def, params: [{ name: "x", type: "any" }] })).toMatch(
      /choose a type/,
    );
    expect(
      lib.sqlProcedureShapeProblem({ ...def, body: "DELETE FROM s.log WHERE x = $nope" }),
    ).toMatch(/\$nope is not one of the parameters \(day\)/);
    expect(lib.sqlProcedureShapeProblem({ ...def, body: "CALL q()" })).toMatch(
      /cannot CALL another/,
    );
  });
});

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("a call", { timeout: 60_000 }, () => {
  const proc = (body: string, params: { name: string; type: string }[] = []) => {
    state.proc = { name: "load_day", params, body };
  };

  it("runs every statement, with its values, in one transaction", async () => {
    proc(
      "INSERT INTO s.orders VALUES (1, $note, $day); INSERT INTO s.log VALUES ('loaded ' || $day::VARCHAR); SELECT count(*) AS n FROM s.orders",
      [
        { name: "note", type: "VARCHAR" },
        { name: "day", type: "DATE" },
      ],
    );
    const res = await runProcedureCall("u1", "CALL load_day('it''s; fine', DATE '2026-12-01')", {});
    expect(await rows("SELECT id, note, day FROM s.orders")).toEqual([
      ["1", "it's; fine", "2026-12-01"],
    ]);
    expect(await rows("SELECT msg FROM s.log")).toEqual([["loaded 2026-12-01"]]);
    expect(res.procedure).toEqual({
      name: "load_day",
      steps: [
        { verb: "INSERT", rows: 1 },
        { verb: "INSERT", rows: 1 },
        { verb: "SELECT", rows: 1 },
      ],
    });
    expect(res.rows).toEqual([[1]]);
  });

  it("applies nothing when a later statement fails, and says which", async () => {
    proc("INSERT INTO s.orders VALUES (2, 'kept?', NULL); INSERT INTO s.nope VALUES (1)");
    await expect(runProcedureCall("u1", "CALL load_day()", {})).rejects.toThrow(
      /load_day\(\), statement 2 of 2: [\s\S]*Nothing of the procedure was applied\./,
    );
    expect(await rows("SELECT count(*) FROM s.orders")).toEqual([["0"]]);
  });

  // FOUND IN THE UI TEST: "…3 columns but 2 values were supplied Nothing of…".
  it("ends the engine's sentence before its own", async () => {
    proc("INSERT INTO s.orders SELECT 3, 'x'");
    const err = await runProcedureCall("u1", "CALL load_day()", {}).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/supplied\. Nothing of the procedure was applied\.$/);
    // An engine message with its "LINE 1:" excerpt keeps the caret's line to itself.
    proc("INSERT INTO s.orders SELECT * FROM s.nope");
    const err2 = await runProcedureCall("u1", "CALL load_day()", {}).catch((e: Error) => e);
    expect((err2 as Error).message).toMatch(/\^\nNothing of the procedure was applied\.$/);
  });

  it("refuses the wrong number of values, and a procedure that is not there", async () => {
    proc("DELETE FROM s.log", [{ name: "day", type: "DATE" }]);
    await expect(runProcedureCall("u1", "CALL load_day()", {})).rejects.toThrow(
      /load_day\(\) takes 1 value \(day DATE\); the call gives 0\./,
    );
    state.proc = null;
    await expect(runProcedureCall("u1", "CALL missing()", {})).rejects.toThrow(
      /You have no procedure named missing\(\)/,
    );
  });

  it("evaluates each value as a read before anything runs, cast to its type", async () => {
    proc("INSERT INTO s.orders VALUES (3, 'x', $day)", [{ name: "day", type: "DATE" }]);
    await expect(runProcedureCall("u1", "CALL load_day('not a date')", {})).rejects.toThrow(
      /The arguments of load_day\(\)/,
    );
    expect(state.ran[0]).toMatch(
      /^SELECT CAST\(CAST\(\('not a date'\) AS DATE\) AS VARCHAR\) AS a0$/,
    );
    expect(await rows("SELECT count(*) FROM s.orders")).toEqual([["0"]]);
  });
});

describe("the wiring", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
  it("sends a CALL to the procedure runner, and gives a procedure's statements every check", () => {
    expect(core).toMatch(
      /if \(classified\.verb === "CALL"\) \{[\s\S]{0,400}runProcedureCall\(userId, sql, opts \?\? \{\}\)/,
    );
    expect(core).toContain("c = shared ? shared.connection : await lakehouseConnection();");
    // No retry, cache or close of a procedure's connection by one statement.
    expect(core).toMatch(/const retryable =\s*!shared &&/);
    expect(core).toMatch(/opts\?\.useCache !== false &&\s*!shared &&/);
    expect(core).toContain("if (!shared) c?.closeSync();");
    // The write checks sit before the attempt loop and are not skipped for shared.
    const checks = core.indexOf("assertSchemasAllowed(classified.writeSchemas, allowed);");
    const loop = core.indexOf("for (let attempt = 0; ; attempt++)");
    expect(checks).toBeGreaterThan(-1);
    expect(checks).toBeLessThan(loop);
    expect(core.slice(checks - 200, checks)).not.toMatch(/shared/);
  });
});
