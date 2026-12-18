// Your own SQL functions on the lakehouse (SQL round 5).
//
// What must hold: a body reads nothing but its parameters (a macro expands
// after the statement's read check, so a body that read a table would be read
// unchecked); arguments are cast to their parameter types; a statement gets
// only the functions it calls, dependencies first, on its own connection; a
// built-in name is never shadowed; and an edited body is never answered from
// the result cache. Run on a real DuckLake (localLake.ts).
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openLocalLake, type LocalLake } from "./localLake";

const store = vi.hoisted(() => ({
  rows: [] as { name: string; params: unknown; body: string; returns: string | null }[],
  calls: 0,
  missing: false,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => {
        store.calls++;
        return Promise.resolve(
          store.missing
            ? {
                data: null,
                error: { message: 'relation "public.lakehouse_functions" does not exist' },
              }
            : { data: store.rows, error: null },
        );
      };
      return b;
    },
  },
}));

const lib = await import("@/lib/sqlFunctions");
const server = await import("@/utils/lakehouse/userFunctions.server");
const { calledNames } = await import("@/utils/lakehouse/sqlRefs");

let lake: LocalLake;
beforeEach(async () => {
  lake = await openLocalLake();
  await lake.c.run("CREATE SCHEMA hr");
  await lake.c.run("CREATE TABLE hr.salaries AS SELECT 'ana' AS who, 100000 AS pay");
  store.rows = [];
  store.calls = 0;
  store.missing = false;
});
afterEach(() => lake.close());

const def = (over: Partial<import("@/lib/sqlFunctions").SqlFunctionDef> = {}) => ({
  name: "net_amount",
  params: [
    { name: "amount", type: "DECIMAL(18,2)" },
    { name: "tax_rate", type: "DOUBLE" },
  ],
  body: "amount * (1 - tax_rate)",
  returns: null,
  ...over,
});

const rows = async (sql: string) =>
  (await (await lake.c.run(sql)).getRows()).map((r) =>
    r.map((v) => (v === null ? null : String(v))),
  );

// On a real DuckLake, in the test itself: a few seconds alone, several times
// that while the whole suite runs (up to 17 s measured on a busy machine),
// against the 20 s default. A minute here; a real hang still fails.
describe("a body reads nothing but its parameters", { timeout: 60_000 }, () => {
  const problem = (body: string, others: string[] = []) =>
    server.functionProblem(
      lake.c,
      def({ body }),
      new Map(others.map((n) => [n, def({ name: n, body: "1" })])),
    );

  it("takes an expression over its parameters and built-ins", async () => {
    expect(await problem("amount * (1 - tax_rate)")).toBeNull();
    expect(await problem("round(coalesce(amount, 0) * (1 - tax_rate), 2)")).toBeNull();
    expect(await problem("CASE WHEN tax_rate > 0.5 THEN NULL ELSE amount END")).toBeNull();
    // The parser's own constructors (main.list_value, main.struct_pack, main.row) and lambdas.
    expect(await problem("[amount, tax_rate]")).toBeNull();
    expect(await problem("{'gross': amount, 'rate': tax_rate}")).toBeNull();
    expect(await problem("list_sum(list_transform([1, 2], x -> x * amount))")).toBeNull();
    expect(await problem("list_transform([1, 2], x -> y * amount)")).toMatch(/"y" is not one of/);
  });

  it("refuses a subquery, even one that reads a table the caller can read", async () => {
    expect(await problem("(SELECT max(pay) FROM hr.salaries) * tax_rate")).toMatch(
      /cannot read a table/,
    );
    expect(await problem("amount + (SELECT 1)")).toMatch(/cannot read a table/);
  });

  it("refuses a column that is not a parameter, and says what the parameters are", async () => {
    expect(await problem("pay * tax_rate")).toMatch(
      /"pay" is not one of the parameters \(amount, tax_rate\)/,
    );
  });

  it("refuses text that closes the expression to add a FROM or a second statement", async () => {
    expect(await problem("1) FROM hr.salaries WHERE (1")).toMatch(/one expression/);
    expect(await problem("1); DROP TABLE hr.salaries; SELECT (1")).toMatch(/one expression|Body:/);
    expect(await problem("amount FROM hr.salaries")).toMatch(/^Body:/);
  });

  it("calls built-ins and your other functions, never itself or an unknown one", async () => {
    expect(await problem("vat(amount)", ["vat"])).toBeNull();
    expect(await problem("net_amount(amount, 0)")).toMatch(/cannot call itself/);
    expect(await problem("no_such_fn(amount)")).toMatch(/no function named no_such_fn/);
    expect(await problem("lake.main.lower(amount)")).toMatch(/by its name alone/);
    expect(await problem("other.vat(amount)", ["vat"])).toMatch(/by its name alone/);
  });

  it("refuses a name the engine already uses, so no built-in is ever hidden", async () => {
    expect(await server.functionProblem(lake.c, def({ name: "lower" }), new Map())).toMatch(
      /lower\(\) is a built-in function/,
    );
  });

  it("refuses a word SQL keeps for itself, which could never be called", async () => {
    for (const name of ["values", "using", "exists"]) {
      expect(await server.functionProblem(lake.c, def({ name }), new Map())).toMatch(
        new RegExp(`${name} is a word SQL keeps for itself`),
      );
    }
  });

  it("refuses functions that would call each other in a circle", async () => {
    const others = new Map([
      ["vat", def({ name: "vat", params: [{ name: "x", type: "any" }], body: "net_amount(x, 0)" })],
    ]);
    expect(await server.functionProblem(lake.c, def({ body: "vat(amount)" }), others)).toMatch(
      /call each other in a circle/,
    );
  });

  it("checks the shape in words", () => {
    expect(lib.sqlFunctionShapeProblem(def({ name: "Net" }))).toMatch(/^Name:/);
    expect(lib.sqlFunctionShapeProblem(def({ params: [{ name: "a", type: "INT" }] }))).toMatch(
      /Parameter 1: choose a type/,
    );
    expect(
      lib.sqlFunctionShapeProblem(
        def({
          params: [
            { name: "a", type: "any" },
            { name: "a", type: "any" },
          ],
        }),
      ),
    ).toMatch(/"a" is used twice/);
    expect(lib.sqlFunctionShapeProblem(def({ returns: "any" }))).toMatch(/^Returns:/);
    expect(lib.isSqlFunctionType("DECIMAL(10,4)")).toBe(true);
    expect(lib.isSqlFunctionType("DECIMAL(4,10)")).toBe(false);
  });
});

// A minute, as above: real DuckLake work in the test itself.
describe("on a statement's connection", { timeout: 60_000 }, () => {
  it("casts each argument to its type, and the result to the return type", async () => {
    for (const s of lib.registerSql(def())) await lake.c.run(s);
    expect(await rows("SELECT net_amount(10, 0.2), net_amount('5', '0.5')")).toEqual([
      ["8", "2.5"],
    ]);
    await expect(lake.c.run("SELECT net_amount('x', 1)")).rejects.toThrow(/DECIMAL\(18,2\)/);
    for (const s of lib.registerSql(def({ name: "net_int", returns: "INTEGER" })))
      await lake.c.run(s);
    expect(await rows("SELECT net_int(10, 0.25)")).toEqual([["8"]]);
  });

  it("registers only what the statement calls, its dependencies first, and reads the database only then", async () => {
    store.rows = [
      { name: "vat", params: [{ name: "x", type: "DOUBLE" }], body: "x * 0.2", returns: null },
      { name: "gross", params: [{ name: "x", type: "DOUBLE" }], body: "x + vat(x)", returns: null },
      { name: "unused", params: [], body: "1", returns: null },
    ];
    const none = await server.registerFunctionsFor(
      lake.c,
      "u1",
      "SELECT lower('A'), count(*) FROM hr.salaries",
    );
    expect(none).toEqual({ used: [], tag: "" });
    expect(store.calls).toBe(0);
    // AS (, USING (, IN (, EXISTS ( and VALUES ( read as calls, but none can
    // be a function of yours: no look-up for a CTE or an IN list either.
    expect(
      await server.registerFunctionsFor(
        lake.c,
        "u1",
        "WITH s AS (SELECT * FROM hr.salaries) SELECT a.who FROM s a JOIN s b USING (who) WHERE a.pay IN (1, 2) OR EXISTS (SELECT 1) OR (a.who, a.pay) IN (VALUES ('x', 1))",
      ),
    ).toEqual({
      used: [],
      tag: "",
    });
    expect(store.calls).toBe(0);
    const used = await server.registerFunctionsFor(
      lake.c,
      "u1",
      "SELECT gross(pay) FROM hr.salaries",
    );
    expect(used.used.map((d) => d.name)).toEqual(["vat", "gross"]);
    expect(await rows("SELECT gross(pay) FROM hr.salaries")).toEqual([["120000"]]);
    expect(
      await rows("SELECT count(*) FROM duckdb_functions() WHERE function_name = 'unused'"),
    ).toEqual([["0"]]);
    expect(store.calls).toBe(1);
  });

  it("changes the cache tag when a body changes", async () => {
    store.rows = [
      { name: "vat", params: [{ name: "x", type: "DOUBLE" }], body: "x * 0.2", returns: null },
    ];
    const a = await server.registerFunctionsFor(lake.c, "u1", "SELECT vat(1)");
    store.rows = [
      { name: "vat", params: [{ name: "x", type: "DOUBLE" }], body: "x * 0.25", returns: null },
    ];
    const b = await server.registerFunctionsFor(lake.c, "u1", "SELECT vat(1)");
    expect(a.tag).not.toBe("");
    expect(a.tag).not.toBe(b.tag);
  });

  it("refuses a saved function that now has a built-in's name", async () => {
    store.rows = [{ name: "upper", params: [], body: "1", returns: null }];
    // upper is built in, so a statement calling it never asks the database:
    // nothing of the user's can shadow it.
    expect(await server.registerFunctionsFor(lake.c, "u1", "SELECT upper('a')")).toEqual({
      used: [],
      tag: "",
    });
    expect(await rows("SELECT upper('a')")).toEqual([["A"]]);
  });

  it("runs as before when the table is not there yet", async () => {
    store.missing = true;
    expect(await server.registerFunctionsFor(lake.c, "u1", "SELECT vat(1)")).toEqual({
      used: [],
      tag: "",
    });
  });

  it("finds called names through bodies", () => {
    expect(calledNames("x + vat(x)")).toContain("vat");
  });
});

describe("the wiring", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");
  const models = readFileSync("src/utils/sqlModels/run.server.ts", "utf8");
  const fns = readFileSync("src/utils/lakehouse.functions.ts", "utf8");

  it("registers on the statement's own connection, before the read, and keys the cache on the definitions", () => {
    const conn = core.indexOf("c = await lakehouseConnection();");
    const reg = core.indexOf("const fnUse = await registerFunctionsFor(c, userId, sql);");
    expect(conn).toBeGreaterThan(-1);
    expect(reg).toBeGreaterThan(conn);
    expect(core).toContain("${fnUse.tag}|${effectiveSql}");
  });

  it("refuses a view that calls them, in the Query tab and as a model", () => {
    expect(core).toMatch(/fnUse\.used\.length && classified\.verb === "CREATE VIEW"/);
    expect(models).toMatch(/fnUse\.used\.length && model\.materialization === "view"/);
  });

  it("registers them on every connection that runs an owner's SQL (materialized views found in the UI test)", () => {
    // A path that opens its own connection and runs the owner's SQL must
    // register the owner's functions, or a call fails as "does not exist".
    for (const [file, call] of [
      [
        "src/utils/lakehouse/matviews.server.ts",
        "await registerFunctionsFor(c, view.user_id, view.sql);",
      ],
      [
        "src/utils/lakehouse/sandboxLake.server.ts",
        "await registerFunctionsFor(c, args.userId, body);",
      ],
      ["src/utils/sqlModels/run.server.ts", "await registerFunctionsFor(c, userId, rendered);"],
      // Explain, for the Lakehouse and Query history alike.
      ["src/utils/lakehouse/profile.server.ts", "await registerFunctionsFor(c, userId, sql);"],
    ] as const) {
      expect(readFileSync(file, "utf8"), file).toContain(call);
    }
  });

  it("gives Explain the same functions", () => {
    // The Lakehouse's Explain runs lakehouse/profile.server, which Query
    // history's Plan tab shares.
    expect(fns).toContain('await import("@/utils/lakehouse/profile.server")');
    expect(readFileSync("src/utils/lakehouse/profile.server.ts", "utf8")).toContain(
      "await registerFunctionsFor(c, userId, sql);",
    );
  });
});
