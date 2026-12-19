// Filter rows as conditions (src/lib/etlFilter.ts) and the columns each node
// gives (src/lib/etlColumns.ts): the condition text both engines accept, a
// typed condition read back into rows, and pickers that know a step's
// columns before any preview has run.
import { beforeAll, describe, expect, it } from "vitest";

import {
  prepareRunner,
  PYTHON_START_TIMEOUT_MS,
  pythonRunner,
  pythonTimeoutMs,
  runPython,
} from "../fixtures/runtimeImage";

import { knownSourceColumns, propagateColumns } from "@/lib/etlColumns";
import {
  conditionReady,
  FILTER_OPS,
  filterExpr,
  literal,
  parseFilterExpr,
  type FilterCondition,
  type FilterSpec,
} from "@/lib/etlFilter";
import type { EtlGraph } from "@/utils/etl/codegen";
import { toSparkSql } from "@/utils/etl/sparkExpr";

const one = (c: FilterCondition): string => filterExpr({ combine: "and", conditions: [c] });

/** One condition per operator, as a person would fill the row. */
const EVERY: FilterCondition[] = [
  { column: "amount", op: "eq", value: "10" },
  { column: "country", op: "ne", value: "DE" },
  { column: "amount", op: "gt", value: "5" },
  { column: "amount", op: "ge", value: "5" },
  { column: "amount", op: "lt", value: "20.5" },
  { column: "amount", op: "le", value: "20" },
  { column: "amount", op: "between", value: "5", value2: "20" },
  { column: "country", op: "in", value: "DE, FR" },
  { column: "country", op: "not_in", value: "DE, 'US'" },
  { column: "name", op: "contains", value: "a.b" },
  { column: "name", op: "starts", value: "An" },
  { column: "name", op: "ends", value: "'s" },
  { column: "amount", op: "null" },
  { column: "amount", op: "not_null" },
  { column: "is valid", op: "true" },
  { column: "is valid", op: "false" },
];

describe("conditions as text", () => {
  it("covers every operator", () => {
    expect(new Set(EVERY.map((c) => c.op))).toEqual(new Set(FILTER_OPS.map((o) => o.op)));
  });

  it("writes each operator as the step's condition syntax", () => {
    expect(EVERY.map(one)).toEqual([
      "amount == 10",
      "country != 'DE'",
      "amount > 5",
      "amount >= 5",
      "amount < 20.5",
      "amount <= 20",
      "(amount >= 5 and amount <= 20)",
      "country in ['DE', 'FR']",
      "country not in ['DE', 'US']",
      "name.fillna('').str.contains('a\\\\.b')",
      "name.fillna('').str.startswith('An')",
      "name.fillna('').str.endswith('\\'s')",
      "amount.isnull()",
      "amount.notnull()",
      "`is valid` == True",
      "`is valid` == False",
    ]);
  });

  it("types values: numbers, booleans, quoted text, parameters", () => {
    expect(literal("42")).toBe("42");
    expect(literal("-3.5")).toBe("-3.5");
    expect(literal("TRUE")).toBe("True");
    expect(literal("'42'")).toBe("'42'");
    expect(literal('"DE"')).toBe("'DE'");
    expect(literal("it's")).toBe("'it\\'s'");
    expect(literal("{{params.min|0}}")).toBe("{{params.min|0}}");
    expect(literal("{{params.country}}")).toBe("'{{params.country}}'");
  });

  it("joins ready rows with the chosen word, and leaves unfinished rows out", () => {
    const spec: FilterSpec = {
      combine: "or",
      conditions: [
        { column: "a", op: "eq", value: "1" },
        { column: "", op: "eq", value: "2" },
        { column: "b", op: "gt", value: "" },
        { column: "c", op: "null" },
      ],
    };
    expect(spec.conditions.map(conditionReady)).toEqual([true, false, false, true]);
    expect(filterExpr(spec)).toBe("a == 1 or c.isnull()");
    expect(filterExpr({ combine: "and", conditions: [] })).toBe("");
  });

  it("every operator's text is one the Spark engine translates", () => {
    for (const c of EVERY) expect(() => toSparkSql(one(c)), one(c)).not.toThrow();
    expect(toSparkSql(one({ column: "name", op: "contains", value: "a.b" }))).toContain("RLIKE");
  });
});

describe("a typed condition read back into rows", () => {
  it("reads back what the rows write, operator by operator", () => {
    for (const c of EVERY) {
      const back = parseFilterExpr(one(c));
      expect(back, one(c)).not.toBeNull();
      expect(filterExpr(back!), one(c)).toBe(one(c));
    }
  });

  it("reads the shipped templates' conditions", () => {
    expect(parseFilterExpr("is_valid")).toEqual({
      combine: "and",
      conditions: [{ column: "is_valid", op: "true" }],
    });
    expect(parseFilterExpr("not is_valid")?.conditions).toEqual([
      { column: "is_valid", op: "false" },
    ]);
    expect(parseFilterExpr("recon_status == 'ok'")?.conditions).toEqual([
      { column: "recon_status", op: "eq", value: "ok" },
    ]);
    expect(parseFilterExpr("amount > 0 and country == 'DE'")).toEqual({
      combine: "and",
      conditions: [
        { column: "amount", op: "gt", value: "0" },
        { column: "country", op: "eq", value: "DE" },
      ],
    });
  });

  it("keeps text that looks like a number as text", () => {
    expect(parseFilterExpr("zip == '0123'")?.conditions[0]).toEqual({
      column: "zip",
      op: "eq",
      value: "'0123'",
    });
    expect(one({ column: "zip", op: "eq", value: "'0123'" })).toBe("zip == '0123'");
  });

  it("leaves what rows cannot hold as text", () => {
    for (const expr of [
      "a > 1 and b < 2 or c == 3",
      "(a > 1 or b < 2) and c == 3",
      "a + b > 3",
      "name.str.contains('^A.*')",
      "a > b",
      "a.str.len() > 3",
    ]) {
      expect(parseFilterExpr(expr), expr).toBeNull();
    }
  });
});

describe("the conditions, run by pandas", () => {
  const RUNNER = pythonRunner("import pandas");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it("each operator keeps the rows it says", { timeout: pythonTimeoutMs(RUNNER) }, async () => {
    if (!RUNNER) {
      console.warn("no pandas and no runtime image; the filter conditions were not run");
      return;
    }
    const lines = [
      "import pandas as pd",
      "df = pd.DataFrame({",
      "  'amount': [10, 5, 20, None, 30],",
      "  'country': ['DE', 'FR', 'US', None, 'DE'],",
      "  'name': ['Ann', 'a.b', \"Bob's\", None, 'axb'],",
      "  'is valid': [True, False, None, True, False],",
      "})",
      "for q in [",
      ...EVERY.map((c) => `  ${JSON.stringify(one(c))},`),
      "]:",
      "  print(sorted(df.query(q).index.tolist()))",
    ];
    const out = (await runPython(RUNNER, lines.join("\n"))).trim().split(/\r?\n/);
    expect(out).toEqual([
      "[0]", // amount == 10
      "[1, 2, 3]", // country != 'DE' (an empty cell is not 'DE')
      "[0, 2, 4]", // amount > 5
      "[0, 1, 2, 4]", // >= 5
      "[0, 1, 2]", // < 20.5
      "[0, 1, 2]", // <= 20
      "[0, 1, 2]", // between 5 and 20
      "[0, 1, 4]", // in DE, FR
      "[1, 3]", // none of DE, US (an empty cell is none of them)
      "[1]", // contains "a.b" literally, not axb
      "[0]", // starts with An
      "[2]", // ends with 's
      "[3]", // is empty
      "[0, 1, 2, 4]", // is not empty
      "[0, 3]", // is true
      "[1, 4]", // is false
    ]);
  });
});

describe("the columns each node gives", () => {
  const graph: EtlGraph = {
    nodes: [
      {
        id: "s1",
        kind: "source",
        config: {
          type: "lakehouse",
          schema: "a",
          table: "orders",
          known_columns: ["id", "amount", "country"],
        } as never,
      },
      {
        id: "s2",
        kind: "source",
        config: { type: "lakehouse", schema: "a", table: "customers" } as never,
      },
      { id: "f", kind: "transform", config: { type: "filter", expr: "amount > 0" } },
      { id: "r", kind: "transform", config: { type: "rename", mapping: { country: "cc" } } },
      {
        id: "d",
        kind: "transform",
        config: { type: "derive", column: "big", expr: "amount > 100" },
      },
      {
        id: "j",
        kind: "transform",
        config: { type: "join", how: "left", left_on: ["id"], right_on: ["id"], left_node: "d" },
      },
      {
        id: "g",
        kind: "transform",
        config: {
          type: "aggregate",
          group_by: ["cc"],
          aggs: [{ column: "amount", fn: "sum", as: "total" }],
        },
      },
      { id: "q", kind: "transform", config: { type: "sql", query: "select 1" } },
      {
        id: "t",
        kind: "target",
        config: {
          type: "lakehouse",
          schema: "a",
          table: "out",
          write_mode: "append",
          primary_key: [],
        } as never,
      },
    ],
    edges: [
      { from: "s1", to: "f" },
      { from: "f", to: "r" },
      { from: "r", to: "d" },
      { from: "d", to: "j" },
      { from: "s2", to: "j" },
      { from: "j", to: "g" },
      { from: "g", to: "q" },
      { from: "q", to: "t" },
    ],
  } as EtlGraph;

  it("follows each step from what a source picker saw", () => {
    const known = { s1: knownSourceColumns(graph.nodes[0]), s2: ["id", "name", "country"] };
    const cols = propagateColumns(graph, known);
    expect(cols.f).toEqual(["id", "amount", "country"]);
    expect(cols.r).toEqual(["id", "amount", "cc"]);
    expect(cols.d).toEqual(["id", "amount", "cc", "big"]);
    expect(cols.j).toEqual(["id", "amount", "cc", "big", "name", "country"]);
    expect(cols.g).toEqual(["cc", "total"]);
    expect(cols.q).toEqual([]);
    expect(cols.t).toEqual([]);
  });

  it("names a join's clashing columns as pandas does", () => {
    const g2 = {
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === "j"
          ? {
              ...n,
              config: {
                type: "join",
                how: "inner",
                left_on: ["id"],
                right_on: ["customer_id"],
                left_node: "d",
              },
            }
          : n,
      ),
    } as EtlGraph;
    const cols = propagateColumns(g2, { s1: ["id", "amount"], s2: ["customer_id", "id", "name"] });
    expect(cols.j).toEqual(["id_x", "amount", "big", "customer_id", "id_y", "name"]);
  });

  it("lets a preview's columns win over the worked-out ones", () => {
    const cols = propagateColumns(graph, { s1: ["id"], q: ["one"] });
    expect(cols.q).toEqual(["one"]);
    expect(cols.t).toEqual(["one"]);
  });
});

describe("aggregate and join as the editor says", () => {
  const RUNNER = pythonRunner("import pandas");
  beforeAll(() => prepareRunner(RUNNER), PYTHON_START_TIMEOUT_MS);

  it(
    "runs an aggregate over every row, and one that gives its groups",
    { timeout: pythonTimeoutMs(RUNNER) },
    async () => {
      if (!RUNNER) {
        console.warn("no pandas and no runtime image; the aggregate shapes were not run");
        return;
      }
      const out = await runPython(
        RUNNER,
        [
          "import pandas as pd",
          "f_n1 = pd.DataFrame({'country': ['DE', 'FR', 'DE', None], 'amount': [1, 2, 3, 4]})",
          "a = f_n1.assign(_all=0).groupby('_all').agg(total=('amount', 'sum'), n=('amount', 'count')).reset_index(drop=True)",
          "print(list(a.columns), a.values.tolist())",
          "g = f_n1.groupby(['country'], dropna=False).size().reset_index()[['country']]",
          "print(list(g.columns), sorted(g['country'].fillna('-').tolist()))",
        ].join("\n"),
      );
      expect(out.trim().split(/\r?\n/)).toEqual([
        "['total', 'n'] [[10, 4]]",
        "['country'] ['-', 'DE', 'FR']",
      ]);
    },
  );
});
