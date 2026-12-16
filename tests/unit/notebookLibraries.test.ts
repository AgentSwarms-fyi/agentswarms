// A notebook's Libraries cell: the chips its owner clicks, the code they
// become, and the same cell read back from a file (2026-12-16).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_LIBRARIES,
  NOTEBOOK_LIBRARIES,
  checkPackage,
  importLinesFor,
  librariesCode,
  missingLibraryFor,
  parseLibrariesCode,
  undefinedName,
} from "@/lib/notebookLibraries";
import { notebookCode } from "@/lib/notebookEntrypoint";
import { cellsToIpynb, parseNotebookFile } from "@/lib/notebookFiles";
import { librariesCell, newPythonNotebookCells } from "@/lib/pythonNotebookTemplate";
import { notebookToScript, scriptToCells } from "@/utils/git/notebookSource";

describe("the code a pick becomes", () => {
  it("imports the chosen libraries in the catalogue's order, the helper first", () => {
    const code = librariesCode(["altair", "pandas", "agentswarms"], []);
    const lines = code.split("\n");
    expect(lines[0]).toMatch(/^# Libraries/);
    expect(lines.slice(1)).toEqual([
      "import agentswarms",
      "import pandas as pd",
      "import altair as alt",
    ]);
  });

  it("installs packages before any import, through the helper", () => {
    const withHelper = librariesCode(["pandas", "agentswarms"], ["rich==13.9.4", "tabulate"]);
    expect(withHelper.split("\n").slice(1)).toEqual([
      "import agentswarms",
      'agentswarms.install("rich==13.9.4", "tabulate")',
      "import pandas as pd",
    ]);
    // Without the helper picked, its install comes under its own name, so
    // the helper's chip does not read back as on.
    const without = librariesCode(["pandas"], ["rich"]);
    expect(without.split("\n").slice(1)).toEqual([
      "from agentswarms import install as _install_packages",
      '_install_packages("rich")',
      "import pandas as pd",
    ]);
    expect(parseLibrariesCode(without)).toEqual({ libraries: ["pandas"], packages: ["rich"] });
  });

  it("reads back the same picks from the code, so a cell from a file keeps its chips", () => {
    for (const libs of [[], DEFAULT_LIBRARIES, NOTEBOOK_LIBRARIES.map((l) => l.key)]) {
      const pkgs = ["rich==13.9.4", "pandas-gbq[tqdm]>=0.20,<1"];
      const back = parseLibrariesCode(librariesCode(libs, pkgs));
      expect(new Set(back.libraries)).toEqual(new Set(libs));
      expect(back.packages).toEqual(pkgs);
    }
  });

  it("writes each line once, even when two libraries share it", () => {
    const code = librariesCode(["langchain", "llamaindex", "agentswarms"], []);
    const lines = code.split("\n");
    expect(new Set(lines).size).toBe(lines.length);
  });

  it("knows the lines a library turned on adds to a running kernel", () => {
    expect(importLinesFor("plotly")).toBe(
      "import plotly.express as px\nimport plotly.graph_objects as go",
    );
    expect(importLinesFor("nope")).toBe("");
  });

  it("offers only libraries the kernel image has, so a pick downloads nothing", () => {
    const image = [
      readFileSync("docker/notebook-runtime/requirements.txt", "utf8"),
      readFileSync("docker/notebook-runtime/requirements-notebook.txt", "utf8"),
      readFileSync("docker/notebook-runtime/requirements-nodeps.txt", "utf8"),
    ].join("\n");
    const dist: Record<string, string> = {
      agentswarms: "", // the helper, baked in
      pandas: "pandas",
      numpy: "numpy",
      polars: "polars",
      duckdb: "duckdb",
      pyarrow: "pyarrow",
      matplotlib: "matplotlib",
      seaborn: "seaborn",
      altair: "altair",
      plotly: "plotly",
      streamlit: "streamlit",
      sklearn: "scikit-learn",
      scipy: "scipy",
      statsmodels: "statsmodels",
      lightgbm: "lightgbm",
      xgboost: "xgboost",
      langchain: "langchain",
      langgraph: "langgraph",
      llamaindex: "llama-index",
    };
    for (const lib of NOTEBOOK_LIBRARIES) {
      expect(lib.key in dist, `${lib.key} has no distribution listed here`).toBe(true);
      const name = dist[lib.key];
      if (name)
        expect(image, `${name} is not in the kernel image`).toMatch(new RegExp(`^${name}\\b`, "m"));
    }
  });
});

describe("a package typed in", () => {
  it("takes names, extras and versions, tidied", () => {
    expect(checkPackage(" rich == 13.9.4 ")).toEqual({ ok: true, spec: "rich==13.9.4" });
    expect(checkPackage("pandas-gbq[tqdm] >= 0.20, < 1")).toEqual({
      ok: true,
      spec: "pandas-gbq[tqdm]>=0.20,<1",
    });
  });

  it("refuses what pip would read as something else", () => {
    for (const bad of [
      "",
      "-e .",
      "--index-url https://evil.example/simple",
      "git+https://github.com/x/y",
      "https://x/y.whl",
      "../local",
      "rich; os_name=='nt'",
      'rich")\nimport os',
      "a".repeat(101),
    ]) {
      expect(checkPackage(bad).ok, bad).toBe(false);
    }
  });

  it("is checked again in the kernel, against the same rule", () => {
    const helper = readFileSync("docker/notebook-runtime/agentswarms_helper.py", "utf8");
    expect(helper).toMatch(/def install\(\*packages\)/);
    expect(helper).toContain("if not _PACKAGE.match(spec)");
  });
});

describe("the Libraries cell in a notebook", () => {
  it("opens every new notebook, first, with pandas, NumPy and the helper", () => {
    const cells = newPythonNotebookCells();
    expect(cells[0].type).toBe("libraries");
    expect(parseLibrariesCode(cells[0].source).libraries.sort()).toEqual(
      [...DEFAULT_LIBRARIES].sort(),
    );
  });

  it("runs first in a batch run, as code", () => {
    const cells = [
      librariesCell(["pandas"]),
      { id: "m", type: "markdown" as const, source: "# Title" },
      { id: "c", type: "code" as const, source: "print(pd.__version__)" },
    ];
    expect(notebookCode(cells)).toBe(`${cells[0].source}\n\nprint(pd.__version__)`);
  });

  it("survives a commit and a restore as a percent file", () => {
    const cells = [librariesCell(["altair"], ["rich"]), { type: "code" as const, source: "x = 1" }];
    const script = notebookToScript(cells, { id: "abc", title: "T" });
    expect(script).toContain("# %% [libraries]");
    const back = scriptToCells(script);
    expect(back.map((c) => c.type)).toEqual(["libraries", "code"]);
    expect(back[0].source).toBe(cells[0].source);
  });

  it("survives a .ipynb, where Jupyter runs it as an ordinary code cell", () => {
    const cells = [librariesCell(["numpy"]), { type: "code" as const, source: "np.zeros(2)" }];
    const text = cellsToIpynb(cells, { title: "T" });
    const nb = JSON.parse(text);
    expect(nb.cells[0].cell_type).toBe("code");
    expect(nb.cells[0].metadata).toEqual({ agentswarms: { kind: "libraries" } });
    const back = parseNotebookFile("t.ipynb", text);
    expect(back.ok && back.cells.map((c) => c.type)).toEqual(["libraries", "code"]);
    const py = parseNotebookFile("t.py", notebookToScript(cells, { id: "x", title: "T" }));
    expect(py.ok && py.cells[0].type).toBe("libraries");
  });
});

describe("a cell that needs a library the notebook does not pick", () => {
  const err = (name: string) =>
    `Traceback (most recent call last)\n----> 4 x\n\nNameError: name '${name}' is not defined`;

  it("names the library behind the missing name, when it is not picked", () => {
    expect(missingLibraryFor(err("pl"), ["pandas"])?.key).toBe("polars");
    expect(missingLibraryFor(err("px"), [])?.key).toBe("plotly");
    expect(missingLibraryFor(err("go"), [])?.key).toBe("plotly");
    expect(missingLibraryFor(err("chat_model"), [])?.key).toBe("langchain");
    expect(missingLibraryFor(err("stats"), [])?.key).toBe("scipy");
    expect(undefinedName(err("pl"))).toBe("pl");
  });

  it("says nothing when the library is picked, the name is unknown, or the error is another", () => {
    expect(missingLibraryFor(err("pl"), ["polars"])).toBeNull();
    expect(missingLibraryFor(err("my_frame"), [])).toBeNull();
    expect(missingLibraryFor("ValueError: bad", [])).toBeNull();
    expect(missingLibraryFor(null, [])).toBeNull();
  });
});
