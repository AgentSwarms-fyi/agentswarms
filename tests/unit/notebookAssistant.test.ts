// A notebook's assistant: what it is told and the cells it proposes
// (src/lib/notebookAssistant.ts, 2026-12-16).
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  FRAMES_PROBE,
  assistantSystemPrompt,
  fixPrompt,
  parseFramesProbe,
  parseProposedCells,
} from "@/lib/notebookAssistant";
import { librariesCode } from "@/lib/notebookLibraries";

const ESTATE = {
  tables: [
    { table: "sales.orders", columns: "order_id BIGINT, region VARCHAR, amount DOUBLE" },
    { table: "sales.customers", columns: "customer_id BIGINT, name VARCHAR" },
  ],
  moreTables: 3,
  connections: [
    { name: "CRM Postgres", provider: "postgres", owned: true },
    { name: "Finance DW", provider: "trino", owned: false },
  ],
  problems: [],
};

describe("what the assistant is told", () => {
  it("names the data, the libraries, the frames and the cells, with errors", () => {
    const prompt = assistantSystemPrompt({
      estate: ESTATE,
      cells: [
        { type: "libraries", source: librariesCode(["agentswarms", "pandas", "altair"], []) },
        {
          type: "sql",
          source: "SELECT * FROM sales.orders",
          name: "orders",
          dataSource: "lakehouse",
        },
        { type: "code", source: "orders.groupby('regin').sum()", error: "KeyError: 'regin'" },
      ],
      frames: [{ name: "orders", rows: 120, columns: ["order_id int64", "region object"] }],
    });
    expect(prompt).toContain("- sales.orders: order_id BIGINT, region VARCHAR, amount DOUBLE");
    expect(prompt).toContain("(2, and 3 more not listed)");
    expect(prompt).toContain("- Finance DW (trino, shared with them: read only)");
    expect(prompt).toContain("import pandas as pd; import altair as alt");
    expect(prompt).toContain("- orders (120 rows): order_id int64, region object");
    expect(prompt).toContain("#2 SQL, result orders, on Lakehouse:");
    expect(prompt).toContain("(last run failed: KeyError: 'regin')");
    expect(prompt).toMatch(/never invent a name/);
  });

  it("says so when the kernel is not running or the data could not be read", () => {
    const prompt = assistantSystemPrompt({ estate: null, cells: [], frames: null });
    expect(prompt).toContain("the kernel is not running");
    expect(prompt).toContain("could not be read");
  });

  it("keeps a long notebook within bounds", () => {
    const cells = Array.from({ length: 40 }, () => ({
      type: "code",
      source: "x = 1\n".repeat(400),
    }));
    expect(assistantSystemPrompt({ estate: ESTATE, cells, frames: [] }).length).toBeLessThan(
      20_000,
    );
  });
});

describe("the cells it proposes", () => {
  it("reads typed blocks in order, and leaves other blocks as text", () => {
    const reply = [
      "Here is a start.",
      "```sql name=monthly source=lakehouse",
      "SELECT date_trunc('month', order_date) AS m, sum(amount) AS total FROM sales.orders GROUP BY 1",
      "```",
      "```python",
      "alt.Chart(monthly).mark_line().encode(x='m', y='total')",
      "```",
      "```bash",
      "pip install nothing",
      "```",
      "```markdown",
      "## Notes",
      "```",
    ].join("\n");
    const cells = parseProposedCells(reply);
    expect(cells.map((c) => c.type)).toEqual(["sql", "code", "markdown"]);
    expect(cells[0]).toMatchObject({ name: "monthly", dataSource: "lakehouse" });
  });

  it("gives a SQL block a free, valid name and a known source", () => {
    const reply = [
      "```sql name=class source=nowhere",
      "SELECT 1",
      "```",
      "```sql name=orders",
      "SELECT 2",
      "```",
      "```sql source=connection:CRM Postgres",
      "SELECT 3",
      "```",
    ].join("\n");
    const cells = parseProposedCells(reply, ["df1", "orders"]);
    expect(cells.map((c) => (c.type === "sql" ? [c.name, c.dataSource] : null))).toEqual([
      ["df2", "lakehouse"],
      ["df3", "lakehouse"],
      ["df4", "connection:CRM"],
    ]);
  });

  it("forgives how a model writes the attributes", () => {
    const reply = [
      "```sql name=monthly, source=notebook",
      "SELECT 1",
      "```",
      "```sql result=orders on=lakehouse",
      "SELECT 2",
      "```",
      '```sql name="by region" source="connection:CRM Postgres"',
      "SELECT 3",
      "```",
    ].join("\n");
    const cells = parseProposedCells(reply);
    expect(cells.map((c) => (c.type === "sql" ? [c.name, c.dataSource] : null))).toEqual([
      ["monthly", "notebook"],
      ["orders", "lakehouse"],
      // A name with a space is not a Python name: the next free one.
      ["df1", "connection:CRM Postgres"],
    ]);
  });

  it("is told how to reuse a SQL cell's result and query the notebook's frames", () => {
    const prompt = assistantSystemPrompt({ estate: ESTATE, cells: [], frames: [] });
    expect(prompt).toContain("```sql name=monthly source=notebook");
    expect(prompt).toContain("agentswarms.lake.sql runs on the lakehouse only");
  });

  it("keeps a fixed cell's own name, when it is not taken by another", () => {
    const cells = parseProposedCells("```sql name=orders source=lakehouse\nSELECT 1\n```", ["df1"]);
    expect(cells[0]).toMatchObject({ name: "orders" });
  });

  it("asks for a fix with the cell and its error", () => {
    const ask = fixPrompt(
      {
        type: "sql",
        source: "SELEC 1",
        name: "x",
        dataSource: "notebook",
        error: "Parser Error: syntax error at or near SELEC",
      },
      4,
    );
    expect(ask).toContain("Cell #5 (SQL) failed");
    expect(ask).toContain("```sql name=x source=notebook\nSELEC 1\n```");
    expect(ask).toContain("Parser Error");
  });
});

describe("the kernel's frames", () => {
  it("are read from the probe's line, and nothing else", () => {
    const out =
      'noise\n@@FRAMES@@[{"name": "df1", "rows": 2, "columns": ["a int64"]}, {"bad": 1}]\n';
    expect(parseFramesProbe(out)).toEqual([{ name: "df1", rows: 2, columns: ["a int64"] }]);
    expect(parseFramesProbe("nothing")).toBeNull();
    expect(parseFramesProbe("@@FRAMES@@not json")).toBeNull();
  });

  it("probe is Python that lists frames and leaves no name behind", () => {
    const probe = spawnSync("python", ["-c", "print(1)"], { encoding: "utf8" });
    if (probe.status !== 0) {
      console.warn("[notebookAssistant] no local python: the probe check is SKIPPED");
      return;
    }
    const script = [
      "class DataFrame:",
      "    shape = (3, 2)",
      "    columns = ['region', 'amount']",
      "    dtypes = ['object', 'float64']",
      "orders = DataFrame()",
      "_hidden = DataFrame()",
      "before = set(globals())",
      FRAMES_PROBE,
      "assert set(globals()) == before | {'before'} or set(globals()) == before, set(globals()) - before",
    ].join("\n");
    const res = spawnSync("python", ["-I", "-c", script], { encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
    expect(parseFramesProbe(res.stdout)).toEqual([
      { name: "orders", rows: 3, columns: ["region object", "amount float64"] },
    ]);
  });
});
