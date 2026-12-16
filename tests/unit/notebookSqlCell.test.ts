// A notebook's SQL cell: the Python it runs as, read back from a file, and
// what a batch run executes (2026-12-16).
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { cellCode, notebookCode } from "@/lib/notebookEntrypoint";
import { cellsToIpynb, parseNotebookFile } from "@/lib/notebookFiles";
import {
  describeSqlSource,
  nextSqlName,
  parseSqlCellCode,
  sqlCellCode,
  sqlNameProblem,
  validSqlSource,
} from "@/lib/notebookSqlCell";
import { newPythonNotebookCells } from "@/lib/pythonNotebookTemplate";
import { notebookToScript, scriptToCells } from "@/utils/git/notebookSource";

const AWKWARD = [
  "SELECT 1",
  'SELECT "Order Date", \'it\'\'s\' FROM sales."Orders" WHERE x = "y"',
  "SELECT '\\d+' AS pattern, regexp_matches(a, '\\\\') FROM t",
  'SELECT """triple""" AS q, "tail"',
  "-- a comment\nSELECT *\nFROM t\nWHERE region = {{region}}\n",
];

describe("the Python a SQL cell runs as", () => {
  it("puts the result under the cell's name and shows it", () => {
    const code = sqlCellCode({ source: "SELECT 1", name: "orders", dataSource: "lakehouse" });
    expect(code).toBe(
      [
        "import agentswarms as _agentswarms",
        'orders = _agentswarms.sql("""SELECT 1""", source="lakehouse")',
        "orders",
      ].join("\n"),
    );
  });

  it("reads back exactly the SQL, name and source it was made from", () => {
    for (const source of AWKWARD) {
      for (const dataSource of ["lakehouse", "notebook", 'connection:Sales "EU" DB'] as const) {
        const back = parseSqlCellCode(sqlCellCode({ source, name: "r1", dataSource }));
        expect(back).toEqual({ source, name: "r1", dataSource });
      }
    }
  });

  it("is a Python string holding the SQL exactly, as Python itself reads it", () => {
    const probe = spawnSync("python", ["-c", "print(1)"], { encoding: "utf8" });
    if (probe.status !== 0) {
      console.warn("[notebookSqlCell] no local python: the Python round trip is SKIPPED");
      return;
    }
    const script = String.raw`
import ast, json, sys
cases = json.load(sys.stdin)
out = []
for code in cases:
    tree = ast.parse(code)
    call = tree.body[1].value
    out.append([ast.literal_eval(call.args[0]), ast.literal_eval(call.keywords[0].value)])
print(json.dumps(out))
`;
    const codes = AWKWARD.map((source) =>
      sqlCellCode({ source, name: "r1", dataSource: "connection:A 'b'" }),
    );
    const res = spawnSync("python", ["-I", "-c", script], {
      input: JSON.stringify(codes),
      encoding: "utf8",
    });
    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual(AWKWARD.map((s) => [s, "connection:A 'b'"]));
  });

  it("does not take code that only looks like a SQL cell", () => {
    expect(parseSqlCellCode("orders = 1\norders")).toBeNull();
    const code = sqlCellCode({ source: "SELECT 1", name: "a", dataSource: "lakehouse" });
    expect(parseSqlCellCode(code.replace("\na", "\nb"))).toBeNull();
    expect(parseSqlCellCode(code.replace('source="lakehouse"', 'source="elsewhere"'))).toBeNull();
  });
});

describe("a SQL cell's name and source", () => {
  it("takes a Python name that nothing else in the notebook relies on", () => {
    expect(sqlNameProblem("orders_2026")).toBeNull();
    for (const bad of ["", "2nd", "my-orders", "class", "pd", "_hidden", "a".repeat(61)]) {
      expect(sqlNameProblem(bad), bad).not.toBeNull();
    }
    expect(nextSqlName(["df1", "df2", "orders"])).toBe("df3");
  });

  it("runs on the lakehouse, the notebook's frames, or a named connection", () => {
    expect(validSqlSource("lakehouse")).toBe(true);
    expect(validSqlSource("notebook")).toBe(true);
    expect(validSqlSource("connection:Sales DB")).toBe(true);
    expect(validSqlSource("connection:")).toBe(false);
    expect(validSqlSource("connection:a\nb")).toBe(false);
    expect(validSqlSource("s3://bucket")).toBe(false);
    expect(describeSqlSource("connection:Sales DB")).toBe("Sales DB");
    expect(describeSqlSource(undefined)).toBe("Lakehouse");
  });

  it("falls back to a safe name and the lakehouse rather than writing bad code", () => {
    const code = sqlCellCode({ source: "SELECT 1", name: "class", dataSource: "nowhere" });
    expect(code).toContain('df = _agentswarms.sql("""SELECT 1""", source="lakehouse")');
  });
});

describe("a SQL cell in a notebook", () => {
  it("is in every new notebook, after the Libraries cell", () => {
    const cells = newPythonNotebookCells();
    expect(cells.map((c) => c.type)).toEqual(["libraries", "markdown", "sql", "code"]);
    expect(cells[2]).toMatchObject({ name: "df1", dataSource: "lakehouse" });
  });

  it("runs in a batch run as its Python, in order", () => {
    const cells = [
      { type: "sql", source: "SELECT 1 AS n", name: "one", dataSource: "lakehouse" },
      { type: "code", source: "print(one)" },
    ];
    expect(notebookCode(cells)).toBe(`${cellCode(cells[0])}\n\nprint(one)`);
  });

  it("survives a commit and a restore, and a .ipynb", () => {
    const cells = [
      { type: "sql" as const, source: AWKWARD[1], name: "orders", dataSource: "notebook" },
      { type: "code" as const, source: "orders.head()" },
    ];
    const back = scriptToCells(notebookToScript(cells, { id: "x", title: "T" }));
    expect(back).toEqual(cells);
    const nb = JSON.parse(cellsToIpynb(cells, { title: "T" }));
    expect(nb.cells[0].metadata).toEqual({ agentswarms: { kind: "sql" } });
    // Jupyter sees the Python, which runs anywhere the helper does.
    expect(nb.cells[0].source.join("")).toContain("_agentswarms.sql(");
    const read = parseNotebookFile("t.ipynb", JSON.stringify(nb));
    expect(read.ok && read.cells).toEqual(cells);
  });

  it("keeps a hand-edited SQL cell as code, rather than losing the edit", () => {
    const script = [
      "# %% [sql]",
      "import agentswarms as _agentswarms",
      'orders = _agentswarms.sql("""SELECT 1""", source="lakehouse")',
      "orders = orders.head(5)",
    ].join("\n");
    const cells = scriptToCells(script);
    expect(cells[0].type).toBe("code");
    expect(cells[0].source).toContain("orders.head(5)");
  });
});
