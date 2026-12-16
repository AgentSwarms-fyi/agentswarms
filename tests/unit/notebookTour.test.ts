// The example notebook in the repo, examples/notebooks/data-notebook-tour.ipynb:
// the notebook every part of the 2026-12-16 notebooks work was tested with.
//
// Read here as the app reads it (parseNotebookFile) and written back as the
// app writes it, byte for byte. With NOTEBOOK_KERNEL_IMAGE set it also runs:
// every cell that needs no platform, in a real kernel from the image, and the
// whole notebook as a batch run with a workflow's parameters, as
// batch_runner.py would. Without the image those two are SKIPPED, and say so.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { cellCode, isParametersCell, notebookCode, picksStreamlit } from "@/lib/notebookEntrypoint";
import { cellsToIpynb, parseNotebookFile } from "@/lib/notebookFiles";
import { parseLibrariesCode } from "@/lib/notebookLibraries";
import { usesStreamlit } from "@/lib/notebookStreamlit";
import { getSampleNotebook } from "@/lib/sampleNotebooks";
import { runInKernel, type KernelOut } from "./notebookKernelDriver";

const PATH = "examples/notebooks/data-notebook-tour.ipynb";
const TEXT = readFileSync(PATH, "utf8");
const parsed = parseNotebookFile(PATH, TEXT);
if (!parsed.ok) throw new Error(parsed.error);
const CELLS = parsed.cells;

describe("the tour, as the app reads it", () => {
  it("is written exactly as the app writes a notebook", () => {
    expect(cellsToIpynb(CELLS, { title: parsed.title })).toBe(TEXT);
    expect(parsed.title).toBe("Data notebook tour");
  });

  it("has every kind of cell, in order", () => {
    expect(CELLS[0].type).toBe("libraries");
    expect(parseLibrariesCode(CELLS[0].source).libraries).toEqual([
      "agentswarms",
      "pandas",
      "numpy",
      "polars",
      "duckdb",
      "matplotlib",
      "seaborn",
      "altair",
      "plotly",
      "streamlit",
    ]);
    const sql = CELLS.filter((c) => c.type === "sql");
    expect(sql.map((c) => [c.name, c.dataSource])).toEqual([
      ["by_region", "notebook"],
      ["top_months", "notebook"],
      ["lake_check", "lakehouse"],
    ]);
    expect(CELLS.filter((c) => isParametersCell(c))).toHaveLength(1);
    expect(CELLS.filter((c) => c.type === "code" && usesStreamlit(c.source, true))).toHaveLength(1);
    expect(picksStreamlit(CELLS)).toBe(true);
  });

  it("is a sample in the app, from this file", () => {
    const sample = getSampleNotebook("data-tour");
    expect(sample?.title).toBe("Data notebook tour");
    expect(sample?.cells.map((c) => c.type)).toEqual(CELLS.map((c) => c.type));
  });
});

// The cells that need no platform: everything but the lakehouse SQL cell
// (the write cell, with no schema named, only prints).
const LOCAL = CELLS.filter(
  (c) => !(c.type === "sql" && c.dataSource !== "notebook") && c.type !== "markdown",
);
const kernel = runInKernel({
  cells: LOCAL.map((c) => cellCode(c, { streamlit: true })),
  batch: notebookCode([
    ...CELLS.filter((c) => !(c.type === "sql" && c.dataSource === "lakehouse")),
    // The call the lake cell makes once a scratch schema is named: a workflow
    // run once failed on it with NameError (found on 8080).
    { type: "code", source: "display(by_region.head(2))" },
  ]),
  inputs: { trigger: "workflow", params: { region_filter: "APJ", top_n: "3" } },
});
if (!kernel) {
  console.warn(
    "[notebookTour] NOTEBOOK_KERNEL_IMAGE is not set: the kernel runs are SKIPPED, not passed.",
  );
}

function outsOf(match: (source: string, name?: string) => boolean): KernelOut[] {
  const i = LOCAL.findIndex((c) => match(c.source, c.name));
  return kernel?.cells[i] ?? [];
}
const TABLE = "application/vnd.agentswarms.table+json";
type Table = { columns: { name: string }[]; rows: unknown[][]; total: number };

describe.skipIf(!kernel)("the tour, run in a kernel", () => {
  it("runs every cell without an error", () => {
    const errors = kernel!.cells.flatMap((outs, i) =>
      outs.filter((o) => o.type === "error").map((o) => `cell ${i}: ${o.ename}: ${o.evalue}`),
    );
    expect(errors).toEqual([]);
  });

  it("draws the frame, the SQL results, the figure and the charts", () => {
    const table = (outs: KernelOut[]) =>
      outs.find((o) => o.mimes?.includes(TABLE))?.data?.[TABLE] as Table;
    expect(table(outsOf((s) => s.includes("sales.head(8)"))).rows).toHaveLength(8);
    const byRegion = table(outsOf((_s, name) => name === "by_region"));
    expect(byRegion.columns.map((c) => c.name)).toEqual(["region", "revenue", "months"]);
    expect(byRegion.total).toBe(4);
    const top = table(outsOf((_s, name) => name === "top_months"));
    // {{top_n}} is 5 and {{region_filter}} EMEA by default.
    expect(top.total).toBe(5);
    expect(
      outsOf((s) => s.includes("sns.lineplot")).some((o) => o.mimes?.includes("image/png")),
    ).toBe(true);
    expect(
      outsOf((s) => s.includes("alt.Chart")).some((o) =>
        o.mimes?.some((m) => m.startsWith("application/vnd.vegalite.")),
      ),
    ).toBe(true);
    expect(
      outsOf((s) => s.includes("px.line")).some((o) =>
        o.mimes?.includes("application/vnd.plotly.v1+json"),
      ),
    ).toBe(true);
    expect(table(outsOf((s) => s.includes("pl.from_pandas"))).columns.map((c) => c.name)).toEqual([
      "region",
      "mean_amount",
      "best_month",
    ]);
  });

  it("skips the lakehouse write with no schema named, and draws the Streamlit cell", () => {
    const write = outsOf((s) => s.includes("if scratch_schema:"));
    expect(write.map((o) => o.text ?? "").join("")).toContain("Name a schema you may write");
    const st = outsOf((s) => s.includes("st.selectbox"));
    const tree = st.find((o) => o.mimes?.includes("application/vnd.agentswarms.streamlit+json"))
      ?.data?.["application/vnd.agentswarms.streamlit+json"] as {
      main: { t: string; kind?: string }[];
    };
    expect(tree.main.map((e) => (e.t === "widget" ? `widget/${e.kind}` : e.t))).toEqual([
      "widget/selectbox",
      "metric",
      "vega_lite",
    ]);
  });

  it("as a workflow step: takes its parameters and records its outputs", () => {
    const batch = kernel!.batch!;
    expect(batch.status, batch.error).toBe("succeeded");
    expect(batch.logs).toContain("Parameters: region_filter='APJ', top_n=3");
    // display() in a workflow run prints the frame into the run's logs.
    expect(batch.logs).toMatch(/region\s+revenue/);
    // The Streamlit cell says what it drew in a line, not as a page of JSON.
    expect(batch.logs).toMatch(/<Streamlit: \d+ elements>/);
    expect(batch.logs).not.toContain("application/vnd.agentswarms.streamlit+json");
    // With no entrypoint, the run's result is what agentswarms.output() recorded.
    const outputs = batch.result as Record<string, unknown>;
    expect(outputs).toMatchObject({ regions: 4 });
    expect(typeof outputs.top_region).toBe("string");
    expect(outputs.revenue).toBeGreaterThan(0);
  });
});
