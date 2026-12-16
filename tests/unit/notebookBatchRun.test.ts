// A notebook that is a workflow step (or a published call) runs through the
// image's batch_runner.py as plain Python, not in a kernel. These run that
// runner (see notebookKernelDriver.ts) on what a cell may hold that is not
// plain Python: display(), !cmd lines and % commands. Found on 8080: a
// notebook that called display() failed as a workflow step with NameError,
// and one with `!pip install` could not run in a workflow at all.
//
// NOTEBOOK_KERNEL_IMAGE names the image; without it these are SKIPPED.
import { describe, expect, it } from "vitest";

import { runInKernel } from "./notebookKernelDriver";

const accepted = runInKernel({
  batch: [
    "import pandas as pd",
    "%matplotlib inline",
    "%config InlineBackend.figure_formats = {'png'}",
    "display(pd.DataFrame({'city': ['Pune', 'Oslo'], 'n': [1, 2]}))",
    "display({'text/html': '<b>bold</b>', 'text/plain': 'bundle as text'}, raw=True)",
    "who = 'batch'",
    "!echo shell says {who}",
    "lines = !printf 'a\\nb\\n'",
    "print('captured', list(lines))",
    "%pip --version",
    // A % at the start of a line inside a string is text, as on the page.
    "note = '''",
    "% of revenue",
    "'''",
    "print('note', note.strip())",
  ].join("\n"),
});
const refused = runInKernel({ batch: "print('before')\n%timeit 1 + 1\nprint('after')" });
if (!accepted) {
  console.warn(
    "[notebookBatchRun] NOTEBOOK_KERNEL_IMAGE is not set: the batch runs are SKIPPED, not passed.",
  );
}

describe.skipIf(!accepted)("a notebook in a workflow run", () => {
  it("has display(), which prints a table into the run's logs", () => {
    const run = accepted!.batch!;
    expect(run.status, run.error).toBe("succeeded");
    expect(run.logs).toMatch(/city\s+n/);
    expect(run.logs).toContain("Pune");
    // A raw bundle prints its plain text, not the dict.
    expect(run.logs).toContain("bundle as text");
    expect(run.logs).not.toContain("<b>bold</b>");
  });

  it("runs !cmd lines with the cell's variables, and keeps their output", () => {
    const run = accepted!.batch!;
    expect(run.logs).toContain("shell says batch");
    expect(run.logs).toContain("captured ['a', 'b']");
  });

  it("runs %pip, passes over the display-only commands, and leaves % in a string alone", () => {
    const run = accepted!.batch!;
    expect(run.logs).toMatch(/pip \d+\.\d+/);
    expect(run.logs).toContain("note % of revenue");
  });

  it("stops at a page-only command and names it", () => {
    const run = refused!.batch!;
    expect(run.status).toBe("error");
    expect(run.error).toContain("%timeit works only on the notebook's page");
    expect(run.logs).toContain("before");
    expect(run.logs).not.toContain("after");
  });
});
