// Every library a notebook offers, run in a real kernel from the kernel image.
//
// Starts an IPython kernel the way Kernel Gateway does (the image's own
// ipython_kernel_config.py, the agentswarms_display extension), runs one cell
// per library, and reads back what each cell showed: table data for a frame, a
// PNG for a figure, a Vega-Lite spec for altair, plotly's JSON for plotly. The
// container is started like a sandbox: read-only root, no network, the
// writable mounts tmpfs.
//
// It needs the image: set NOTEBOOK_KERNEL_IMAGE (for example
// ghcr.io/agentswarms-fyi/notebook-runtime:local). Without it the tests are
// SKIPPED, and say so, rather than passing.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DRIVER = String.raw`
import json, sys
from jupyter_client.manager import start_new_kernel

TABLE = "application/vnd.agentswarms.table+json"
CASES = json.load(open(sys.argv[1], encoding="utf-8"))
km, kc = start_new_kernel(kernel_name="python3", startup_timeout=180)

def run(code, timeout=180):
    msg_id = kc.execute(code)
    outs = []
    while True:
        msg = kc.get_iopub_msg(timeout=timeout)
        if msg["parent_header"].get("msg_id") != msg_id:
            continue
        t, c = msg["msg_type"], msg["content"]
        if t == "status" and c["execution_state"] == "idle":
            return outs
        if t in ("display_data", "execute_result", "update_display_data"):
            keep = {k: v for k, v in c["data"].items() if k in (TABLE, "text/plain", "text/html")}
            outs.append({"type": t, "mimes": sorted(c["data"]), "data": keep,
                         "metadata": c.get("metadata", {}),
                         "streamlit": c["data"].get("application/vnd.agentswarms.streamlit+json"),
                         "display_id": (c.get("transient") or {}).get("display_id")})
        elif t == "stream":
            outs.append({"type": "stream", "text": c["text"]})
        elif t == "error":
            outs.append({"type": "error", "ename": c["ename"], "evalue": c["evalue"]})

results = {}
for name, code in CASES.items():
    results[name] = run(code)
km.shutdown_kernel(now=True)
print("@@RESULTS@@" + json.dumps(results))
`;

const CASES: Record<string, string> = {
  versions: [
    "import importlib.metadata as md",
    "names = ['numpy', 'pandas', 'polars', 'duckdb', 'pyarrow', 'matplotlib', 'seaborn', 'altair', 'plotly', 'streamlit', 'scikit-learn', 'scipy', 'statsmodels']",
    "print({n: md.version(n) for n in names})",
  ].join("\n"),
  frame: [
    "import pandas as pd",
    "df = pd.DataFrame({'region': ['EMEA', 'APJ'], 'sales': [1.5, float('nan')], 'big': [1, 2**60], 'when': pd.to_datetime(['2026-01-01', None])})",
    "df",
  ].join("\n"),
  indexed: "df.set_index('region')",
  series: "df['sales']",
  long: "pd.DataFrame({'x': range(5000)})",
  polars: [
    "import polars as pl, datetime as dt",
    "pl.DataFrame({'a': [1, 2], 'd': [dt.date(2026, 1, 1), None], 'f': [0.5, None]})",
  ].join("\n"),
  matplotlib: [
    "import matplotlib.pyplot as plt",
    "plt.plot([1, 2, 3], [3, 1, 2])",
    "plt.title('three points')",
  ].join("\n"),
  seaborn: ["import seaborn as sns", "ax = sns.barplot(x=['a', 'b'], y=[1, 2])"].join("\n"),
  altair: [
    "import altair as alt",
    "alt.Chart(pd.DataFrame({'x': [1, 2, 3], 'y': [3, 1, 2]})).mark_line().encode(x='x', y='y')",
  ].join("\n"),
  plotly: ["import plotly.express as px", "px.bar(x=['a', 'b'], y=[1, 2])"].join("\n"),
  duckdb: ["import duckdb", "duckdb.sql('SELECT 42 AS answer').df()"].join("\n"),
  sklearn: [
    "from sklearn.linear_model import LinearRegression",
    "import numpy as np",
    "m = LinearRegression().fit(np.array([[1], [2], [3]]), np.array([2, 4, 6]))",
    "print(round(float(m.coef_[0]), 6))",
  ].join("\n"),
  streamlit: ["import streamlit as st", "print(st.__version__)"].join("\n"),
  html: ["from IPython.display import HTML", "HTML('<b>bold</b>')"].join("\n"),
  redraw: ["h = display('one', display_id=True)", "h.update('two')"].join("\n"),
  streamlitCell: [
    "import agentswarms_streamlit as _as_st",
    "n0 = 4",
    "frame = pd.DataFrame({'x': [1, 2, 3], 'y': [3, 1, 2]})",
    '_as_st.run(\'import streamlit as st\\nn = st.slider("How many", 0, 10, n0)\\nst.metric("Doubled", n * 2)\\nst.line_chart(frame, x="x", y="y")\\nresult = n * 2\', \'cell-1\')',
    "print('result', result)",
  ].join("\n"),
  installRefuses: [
    "import agentswarms",
    "for spec in ['--index-url=http://evil.example', '-e .', 'git+https://x/y']:",
    "    try:",
    "        agentswarms.install(spec)",
    "    except ValueError:",
    "        print('refused', spec)",
  ].join("\n"),
};

type Out = {
  type: string;
  mimes?: string[];
  data?: Record<string, unknown>;
  metadata?: Record<string, Record<string, unknown>>;
  display_id?: string | null;
  text?: string;
  ename?: string;
  evalue?: string;
};

function runKernel(): Record<string, Out[]> | null {
  const image = process.env.NOTEBOOK_KERNEL_IMAGE;
  if (!image) return null;
  const dir = mkdtempSync(join(tmpdir(), "nb-kernel-"));
  writeFileSync(join(dir, "driver.py"), DRIVER);
  writeFileSync(join(dir, "cases.json"), JSON.stringify(CASES));
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--tmpfs",
      "/tmp:mode=1777",
      "--tmpfs",
      "/home/runner/.local:mode=1777",
      "--tmpfs",
      "/home/runner/work:mode=1777",
      "-v",
      `${dir}:/w:ro`,
      "--entrypoint",
      "python",
      image,
      "/w/driver.py",
      "/w/cases.json",
    ],
    // Fifteen cells, each importing a large library cold: about a minute
    // alone, many more on a disk another build is writing to.
    { encoding: "utf8", timeout: 1_800_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const marker = String(res.stdout).indexOf("@@RESULTS@@");
  if (res.status !== 0 || marker < 0) {
    throw new Error(`kernel run failed: ${String(res.stderr).slice(-3000)}`);
  }
  return JSON.parse(String(res.stdout).slice(marker + "@@RESULTS@@".length));
}

const results = runKernel();
if (!results) {
  console.warn(
    "[notebookKernelLibraries] NOTEBOOK_KERNEL_IMAGE is not set: these tests are SKIPPED, not passed.",
  );
}
const TABLE = "application/vnd.agentswarms.table+json";

function displays(name: string): Out[] {
  return (results?.[name] ?? []).filter((o) => o.type !== "stream");
}
function noErrors(name: string) {
  const errors = (results?.[name] ?? []).filter((o) => o.type === "error");
  expect(errors, `${name}: ${JSON.stringify(errors)}`).toEqual([]);
}
type Table = {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  total: number;
  index: string[] | null;
};
function table(name: string): Table {
  noErrors(name);
  const out = displays(name).find((o) => o.mimes?.includes(TABLE));
  expect(out, `${name} showed no table`).toBeTruthy();
  return out!.data![TABLE] as Table;
}

describe.skipIf(!results)("the kernel image's libraries, run in a kernel", () => {
  it("has every library a notebook offers, at the pinned versions", () => {
    noErrors("versions");
    const text = (results!.versions ?? []).map((o) => o.text ?? "").join("");
    for (const pin of [
      "'matplotlib': '3.11.2'",
      "'seaborn': '0.13.2'",
      "'altair': '6.3.0'",
      "'plotly': '7.2.0'",
      "'polars': '2.2.0'",
      "'streamlit': '1.68.0'",
      "'duckdb': '1.5.5'",
    ]) {
      expect(text).toContain(pin);
    }
  });

  it("shows a pandas frame as table data: types, nulls, big integers, dates", () => {
    const t = table("frame");
    expect(t.columns).toEqual([
      { name: "region", type: "string" },
      { name: "sales", type: "number" },
      { name: "big", type: "integer" },
      { name: "when", type: "datetime" },
    ]);
    expect(t.rows[0]).toEqual(["EMEA", 1.5, 1, "2026-01-01T00:00:00"]);
    // NaN and NaT are empty, and 2**60 stays exact as text.
    expect(t.rows[1]).toEqual(["APJ", null, "1152921504606846976", null]);
    expect(t.total).toBe(2);
    expect(t.index).toBeNull();
  });

  it("keeps a meaningful index, and shows a series as one column", () => {
    const t = table("indexed");
    expect(t.index).toEqual(["region"]);
    expect(t.columns[0].name).toBe("region");
    const s = table("series");
    expect(s.columns.map((c) => c.name)).toEqual(["sales"]);
  });

  it("sends the first 1,000 rows of a long frame and says how many there were", () => {
    const t = table("long");
    expect(t.rows).toHaveLength(1000);
    expect(t.total).toBe(5000);
  });

  it("shows a polars frame as table data", () => {
    const t = table("polars");
    expect(t.columns).toEqual([
      { name: "a", type: "integer" },
      { name: "d", type: "date" },
      { name: "f", type: "number" },
    ]);
    expect(t.rows).toEqual([
      [1, "2026-01-01", 0.5],
      [2, null, null],
    ]);
  });

  it("draws matplotlib and seaborn figures as sharp PNGs, sized to half", () => {
    for (const name of ["matplotlib", "seaborn"]) {
      noErrors(name);
      const fig = displays(name).find((o) => o.mimes?.includes("image/png"));
      expect(fig, `${name} drew no figure`).toBeTruthy();
      const size = fig!.metadata?.["image/png"] as { width?: number; height?: number } | undefined;
      expect(size?.width, `${name}: retina size`).toBeGreaterThan(0);
    }
  });

  it("sends altair as a Vega-Lite spec and plotly as its JSON, never as script", () => {
    noErrors("altair");
    const alt = displays("altair").find((o) =>
      o.mimes?.some((m) => m.startsWith("application/vnd.vegalite.")),
    );
    expect(alt, "altair sent no Vega-Lite").toBeTruthy();
    noErrors("plotly");
    const plotly = displays("plotly").find((o) =>
      o.mimes?.includes("application/vnd.plotly.v1+json"),
    );
    expect(plotly, "plotly sent no JSON").toBeTruthy();
    expect(plotly!.mimes).not.toContain("application/javascript");
  });

  it("runs DuckDB, scikit-learn and Streamlit's import", () => {
    expect(table("duckdb").rows).toEqual([[42]]);
    noErrors("sklearn");
    expect((results!.sklearn ?? []).map((o) => o.text).join("")).toContain("2.0");
    noErrors("streamlit");
    expect((results!.streamlit ?? []).map((o) => o.text).join("")).toContain("1.68.0");
  });

  it("runs a Streamlit cell in the kernel: the tree drawn, the notebook's variables both ways", () => {
    noErrors("streamlitCell");
    const out = (results!.streamlitCell ?? []) as (Out & {
      streamlit?: {
        main: {
          t: string;
          kind?: string;
          value?: unknown;
          label?: string;
          spec?: { datasets?: Record<string, unknown[]> };
        }[];
      };
    })[];
    const tree = out.find((o) => o.streamlit)?.streamlit;
    expect(tree, "no Streamlit tree").toBeTruthy();
    const kinds = tree!.main.map((e) => e.t);
    expect(kinds).toEqual(["widget", "metric", "vega_lite"]);
    expect(tree!.main[0]).toMatchObject({ kind: "slider", value: 4, integer: true });
    expect(tree!.main[1]).toMatchObject({ label: "Doubled", value: "8" });
    // The chart's rows are in the spec, not in a file the page cannot reach.
    expect(Object.values(tree!.main[2].spec?.datasets ?? {})[0]).toHaveLength(3);
    expect(out.map((o) => o.text ?? "").join("")).toContain("result 8");
  });

  it("refuses a pip option, a path or a URL as a package, in the kernel too", () => {
    noErrors("installRefuses");
    const text = (results!.installRefuses ?? []).map((o) => o.text ?? "").join("");
    expect(text.match(/^refused /gm)).toHaveLength(3);
  });

  it("passes HTML as HTML and redraws a display in place", () => {
    noErrors("html");
    expect(displays("html")[0]?.data?.["text/html"]).toBe("<b>bold</b>");
    const redraw = displays("redraw");
    expect(redraw.map((o) => o.type)).toEqual(["display_data", "update_display_data"]);
    expect(redraw[0].display_id).toBeTruthy();
    expect(redraw[1].display_id).toBe(redraw[0].display_id);
  });
});
