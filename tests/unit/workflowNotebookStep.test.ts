// A notebook as a workflow step: its parameters in, its outputs out
// (2026-12-16). Until now the step's only tests read the source, its params
// reached the notebook only as NB_INPUTS in the environment, and its result
// never reached the run view.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  error: null as unknown,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq", "in", "is", "order", "limit"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: db.row, error: db.error });
  return { supabaseAdmin: chain };
});

const { pollNode } = await import("@/utils/workflows/adapters.server");
const { cellCode, isParametersCell, notebookCode } = await import("@/lib/notebookEntrypoint");

const poll = () => pollNode({ userId: "u1", kind: "notebook", targetRunId: "sess-1" });

beforeEach(() => {
  db.row = null;
  db.error = null;
});

describe("a notebook step, polled", () => {
  it("is not done while its run starts or runs", async () => {
    for (const status of ["queued", "starting", "ready", "running"]) {
      db.row = { status, error: null, result: null };
      expect(await poll()).toEqual({ done: false });
    }
  });

  it("carries what the notebook recorded into the step's output", async () => {
    db.row = {
      status: "succeeded",
      error: null,
      result: { rows_written: 1200, table: "analytics.daily" },
    };
    expect(await poll()).toEqual({
      done: true,
      ok: true,
      output: { result: { rows_written: 1200, table: "analytics.daily" } },
    });
    db.row = { status: "succeeded", error: null, result: null };
    expect(await poll()).toEqual({ done: true, ok: true });
  });

  it("fails with the run's own error, or says it was stopped or is gone", async () => {
    db.row = { status: "error", error: "KeyError: 'region'", result: null };
    expect(await poll()).toEqual({ done: true, ok: false, error: "KeyError: 'region'" });
    db.row = { status: "stopped", error: null, result: null };
    expect(await poll()).toMatchObject({ ok: false, error: "The run was stopped" });
    db.row = null;
    expect(await poll()).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no longer there/),
    });
  });

  it("is recorded with its output when it finishes", () => {
    const run = readFileSync("src/utils/workflows/run.server.ts", "utf8");
    expect(run).toMatch(
      /finishNode\(row\.id, "succeeded", null, "output" in outcome \? outcome\.output : undefined\)/,
    );
    expect(run).toMatch(/\.\.\.\(output \? \{ output: output as Json \} : \{\}\)/);
  });
});

describe("the parameters cell", () => {
  it("is a Python cell that begins `# parameters`", () => {
    expect(isParametersCell({ type: "code", source: "# Parameters\nregion = 'EMEA'" })).toBe(true);
    expect(isParametersCell({ type: "code", source: "  #parameters\nx = 1" })).toBe(true);
    expect(isParametersCell({ type: "code", source: "x = 1  # parameters" })).toBe(false);
    expect(isParametersCell({ type: "markdown", source: "# parameters" })).toBe(false);
  });

  it("applies the run's values right after it, in a batch run as on the page", () => {
    const cells = [
      { type: "code", source: "# parameters\nregion = 'EMEA'\ntop_n = 5" },
      { type: "code", source: "print(region, top_n)" },
    ];
    expect(cellCode(cells[0])).toBe(
      "# parameters\nregion = 'EMEA'\ntop_n = 5\nimport agentswarms as _as_params\n_as_params.apply_parameters(globals())",
    );
    expect(notebookCode(cells)).toContain(
      "_as_params.apply_parameters(globals())\n\nprint(region, top_n)",
    );
  });

  it("and the runner returns the outputs when no entrypoint answers", () => {
    const runner = readFileSync("docker/notebook-runtime/batch_runner.py", "utf8");
    expect(runner).toContain('recorded = getattr(helper, "_OUTPUTS", None) if helper else None');
    const helper = readFileSync("docker/notebook-runtime/agentswarms_helper.py", "utf8");
    expect(helper).toMatch(/def apply_parameters\(namespace\):/);
    expect(helper).toMatch(/def output\(\*\*values\):/);
  });
});
