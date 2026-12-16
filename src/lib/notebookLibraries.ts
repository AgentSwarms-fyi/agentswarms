// The libraries a notebook can pick, and the code a pick becomes.
//
// A notebook's first cell is its Libraries cell: chips its owner clicks, not
// code they type. What they pick is imported when the kernel starts, before
// any other cell, and by every batch run of the notebook (a workflow step, a
// published API call), because the cell is stored as the import lines it
// stands for. Every library here is in the kernel image
// (docker/notebook-runtime/requirements*.txt), so picking one downloads
// nothing; "Packages" adds others from PyPI, installed as the kernel starts.
//
// Pure: no network, no React.

export type LibraryGroup = "Data" | "Charts" | "Apps" | "Machine learning" | "AI" | "Platform";

export type NotebookLibrary = {
  key: string;
  label: string;
  group: LibraryGroup;
  /** The lines this library adds to the Libraries cell, in order. */
  imports: string[];
  /** One line on what it is for, shown on the chip. */
  about: string;
};

export const LIBRARY_GROUPS: LibraryGroup[] = [
  "Platform",
  "Data",
  "Charts",
  "Apps",
  "Machine learning",
  "AI",
];

export const NOTEBOOK_LIBRARIES: NotebookLibrary[] = [
  {
    key: "agentswarms",
    label: "AgentSwarms",
    group: "Platform",
    imports: ["import agentswarms"],
    about: "Your lakehouse, connections, models, knowledge bases and agents, from Python",
  },
  {
    key: "pandas",
    label: "pandas",
    group: "Data",
    imports: ["import pandas as pd"],
    about: "Data frames",
  },
  {
    key: "numpy",
    label: "NumPy",
    group: "Data",
    imports: ["import numpy as np"],
    about: "Arrays and maths",
  },
  {
    key: "polars",
    label: "Polars",
    group: "Data",
    imports: ["import polars as pl"],
    about: "Fast data frames",
  },
  {
    key: "duckdb",
    label: "DuckDB",
    group: "Data",
    imports: ["import duckdb"],
    about: "SQL over frames and files",
  },
  {
    key: "pyarrow",
    label: "PyArrow",
    group: "Data",
    imports: ["import pyarrow as pa"],
    about: "Arrow tables and Parquet",
  },
  {
    key: "matplotlib",
    label: "Matplotlib",
    group: "Charts",
    imports: ["import matplotlib.pyplot as plt"],
    about: "Figures of every kind",
  },
  {
    key: "seaborn",
    label: "seaborn",
    group: "Charts",
    imports: ["import seaborn as sns"],
    about: "Statistical charts",
  },
  {
    key: "altair",
    label: "Altair",
    group: "Charts",
    imports: ["import altair as alt"],
    about: "Interactive charts, drawn in the page",
  },
  {
    key: "plotly",
    label: "Plotly",
    group: "Charts",
    imports: ["import plotly.express as px", "import plotly.graph_objects as go"],
    about: "Interactive charts with zoom and hover",
  },
  {
    key: "streamlit",
    label: "Streamlit",
    group: "Apps",
    imports: ["import streamlit as st"],
    about: "Widgets and app elements in a cell",
  },
  {
    key: "sklearn",
    label: "scikit-learn",
    group: "Machine learning",
    imports: ["import sklearn"],
    about: "Models, pipelines and metrics",
  },
  {
    key: "scipy",
    label: "SciPy",
    group: "Machine learning",
    imports: ["import scipy", "from scipy import stats"],
    about: "Statistics and optimisation",
  },
  {
    key: "statsmodels",
    label: "statsmodels",
    group: "Machine learning",
    imports: ["import statsmodels.api as sm"],
    about: "Regression and time series",
  },
  {
    key: "lightgbm",
    label: "LightGBM",
    group: "Machine learning",
    imports: ["import lightgbm as lgb"],
    about: "Gradient boosting",
  },
  {
    key: "xgboost",
    label: "XGBoost",
    group: "Machine learning",
    imports: ["import xgboost as xgb"],
    about: "Gradient boosting",
  },
  {
    key: "langchain",
    label: "LangChain",
    group: "AI",
    imports: [
      "from agentswarms import chat_model",
      "from langchain_core.messages import HumanMessage, SystemMessage",
    ],
    about: "Chains over your account's models",
  },
  {
    key: "langgraph",
    label: "LangGraph",
    group: "AI",
    imports: ["from langgraph.graph import StateGraph, START, END"],
    about: "Agent graphs",
  },
  {
    key: "llamaindex",
    label: "LlamaIndex",
    group: "AI",
    imports: [
      "from agentswarms import llama_llm, kb_retriever",
      "from llama_index.core import Document",
    ],
    about: "Retrieval over your knowledge bases",
  },
];

/** What a new notebook starts with. */
export const DEFAULT_LIBRARIES = ["agentswarms", "pandas", "numpy"];

const BY_KEY = new Map(NOTEBOOK_LIBRARIES.map((l) => [l.key, l]));

export function libraryByKey(key: string): NotebookLibrary | undefined {
  return BY_KEY.get(key);
}

/** At most this many extra packages, each at most this long. */
export const MAX_PACKAGES = 20;
const MAX_PACKAGE_CHARS = 100;

// A distribution name with optional extras and version clauses, as PyPI and
// PEP 508 spell them: `rich`, `pandas-gbq[tqdm]>=0.20,<1`. Nothing else: no
// URL, no path, no `-e`, no `--index-url` (an option would be a pip option),
// no environment marker.
const NAME = String.raw`[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?`;
const VERSION = String.raw`(?:===|==|~=|!=|>=|<=|>|<)\s*[A-Za-z0-9.*+!_-]+`;
const PACKAGE = new RegExp(
  String.raw`^${NAME}(?:\[\s*${NAME}(?:\s*,\s*${NAME})*\s*\])?(?:\s*${VERSION}(?:\s*,\s*${VERSION})*)?$`,
);

/** The package spec, tidied, or why it is refused. */
export function checkPackage(
  spec: string,
): { ok: true; spec: string } | { ok: false; why: string } {
  const s = spec.trim().replace(/\s+/g, " ");
  if (!s) return { ok: false, why: "Type a package name, for example rich or rich==13.9.4" };
  if (s.length > MAX_PACKAGE_CHARS) {
    return { ok: false, why: `A package is at most ${MAX_PACKAGE_CHARS} characters` };
  }
  if (!PACKAGE.test(s)) {
    return {
      ok: false,
      why: "A package is a PyPI name with an optional version, such as rich==13.9.4; not a URL, a path or a pip option",
    };
  }
  return { ok: true, spec: s.replace(/\s*([=<>!~]=?|===|,)\s*/g, "$1") };
}

/** The install function's name when the helper itself is not picked. */
const INSTALL_ALIAS = "_install_packages";

/** A Python string literal that holds `s` exactly (package specs only hold safe characters). */
function pyString(s: string): string {
  return JSON.stringify(s);
}

/**
 * The code a Libraries cell runs: packages first (an import may need one),
 * then the chosen libraries' import lines in the catalogue's order, each once.
 */
export function librariesCode(libraries: string[], packages: string[]): string {
  const lines: string[] = ["# Libraries, chosen above the cells. Imported when the kernel starts."];
  const pkgs = packages.map((p) => checkPackage(p)).flatMap((r) => (r.ok ? [r.spec] : []));
  const chosen = new Set(libraries);
  const helper = chosen.has("agentswarms");
  if (helper) lines.push(...(libraryByKey("agentswarms")?.imports ?? []));
  if (pkgs.length) {
    const args = pkgs.map(pyString).join(", ");
    // Without the helper picked, its install function comes under a name of
    // its own: an `import agentswarms` line would read back as the chip on.
    if (helper) lines.push(`agentswarms.install(${args})`);
    else
      lines.push(
        `from agentswarms import install as ${INSTALL_ALIAS}`,
        `${INSTALL_ALIAS}(${args})`,
      );
  }
  const seen = new Set(lines);
  for (const lib of NOTEBOOK_LIBRARIES) {
    if (lib.key === "agentswarms" || !chosen.has(lib.key)) continue;
    for (const line of lib.imports) {
      if (!seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
  }
  return lines.join("\n");
}

/**
 * The libraries and packages a Libraries cell's code stands for: how a cell
 * read back from a file (a .ipynb, a committed .py) gets its chips. A library
 * counts when all its lines are there.
 */
export function parseLibrariesCode(source: string): { libraries: string[]; packages: string[] } {
  const lines = new Set(source.split("\n").map((l) => l.trim()));
  const libraries = NOTEBOOK_LIBRARIES.filter((lib) => lib.imports.every((i) => lines.has(i))).map(
    (lib) => lib.key,
  );
  const packages: string[] = [];
  const install = new RegExp(`^(?:agentswarms\\.install|${INSTALL_ALIAS})\\((.*)\\)$`);
  for (const line of lines) {
    const m = install.exec(line);
    if (!m) continue;
    for (const lit of m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      const r = checkPackage(JSON.parse(`"${lit[1]}"`) as string);
      if (r.ok && !packages.includes(r.spec)) packages.push(r.spec);
    }
  }
  return { libraries, packages };
}

/** The import lines turning `key` on adds to a kernel that is already running. */
export function importLinesFor(key: string): string {
  return (libraryByKey(key)?.imports ?? []).join("\n");
}

/** The names a library's import lines define: `pd` for pandas, `chat_model` for LangChain. */
function namesDefinedBy(lib: NotebookLibrary): string[] {
  const out: string[] = [];
  for (const line of lib.imports) {
    const as = /^import\s+[\w.]+\s+as\s+(\w+)$/.exec(line);
    if (as) out.push(as[1]);
    else if (/^import\s+([\w.]+)$/.test(line)) out.push(line.split(/\s+/)[1].split(".")[0]);
    const from = /^from\s+[\w.]+\s+import\s+(.+)$/.exec(line);
    if (from)
      out.push(
        ...from[1].split(",").map(
          (n) =>
            n
              .trim()
              .split(/\s+as\s+/)
              .pop() ?? "",
        ),
      );
  }
  return out.filter(Boolean);
}

const BY_NAME = new Map<string, NotebookLibrary>();
for (const lib of NOTEBOOK_LIBRARIES) {
  for (const name of namesDefinedBy(lib)) if (!BY_NAME.has(name)) BY_NAME.set(name, lib);
}

/**
 * The library a failed cell needed and the notebook does not pick: a
 * `NameError` for `pl` when Polars is off. Null when the error is something
 * else, or the name is not one a library defines, or that library is picked
 * (the kernel just has not imported it yet).
 */
export function missingLibraryFor(
  error: string | null | undefined,
  picked: Iterable<string>,
): NotebookLibrary | null {
  const m = error ? /NameError: name '(\w+)' is not defined/.exec(error) : null;
  if (!m) return null;
  const lib = BY_NAME.get(m[1]);
  if (!lib) return null;
  return new Set(picked).has(lib.key) ? null : lib;
}

/** The name a `NameError` was about, for the hint's words. */
export function undefinedName(error: string | null | undefined): string | null {
  return (error && /NameError: name '(\w+)' is not defined/.exec(error)?.[1]) || null;
}
