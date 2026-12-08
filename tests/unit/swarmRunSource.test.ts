// A swarm run on the server says what started it (R639).
//
// swarm_runs has no column for where a run came from: the server executor
// writes it after the swarm's name, "Refund triage (schedule)", and that name
// is what Swarm Traces, Recent runs and the Runs page show. There were two
// words for five callers, so on 8080 a run started by a workflow's Run now was
// titled "R634 knowledge and skill check (schedule)", and a batch evaluation
// or a notebook's run_swarm was titled "(api)" as if an API key had called it.
//
// The executor runs for real here with its tracer caught, so the first block
// fails if the name stops carrying the source; the second fails if a caller
// goes back to borrowing another caller's word.
import { readFileSync } from "node:fs";
import type { Edge, Node } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SwarmNodeData } from "@/lib/swarmRuntime";

const h = vi.hoisted(() => {
  const noRows = (): unknown => {
    const chain: unknown = new Proxy(function () {}, {
      get: (_t, prop) =>
        prop === "then"
          ? (ok: (v: unknown) => void) => ok({ data: null, error: null })
          : () => chain,
    });
    return chain;
  };
  /** The name each traced run was opened under. */
  const names: (string | undefined)[] = [];
  return { noRows, names };
});

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: h.noRows, rpc: h.noRows },
}));
vi.mock("@/utils/provenance/decision.server", () => ({ beginDecision: () => {} }));
vi.mock("@/utils/swarmCheckpoint.server", () => ({
  saveCheckpoint: async () => {},
  loadCheckpoint: async () => null,
  clearCheckpoint: async () => {},
}));
vi.mock("@/utils/observability/serverTracer.server", () => ({
  createServerSwarmTracer: async (opts: { swarmName?: string }) => {
    h.names.push(opts.swarmName);
    return {
      runId: "11111111-1111-4111-8111-111111111111",
      startStep: async () => {},
      finishStep: async () => {},
      recordEdge: async () => {},
      finish: async () => {},
    };
  },
}));

const { executeSwarmServer } = await import("@/utils/swarmExecute.server");

const node = (id: string, data: Partial<SwarmNodeData>) =>
  ({ id, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as Node<SwarmNodeData>;
const link = (source: string, target: string) =>
  ({ id: `${source}-${target}`, source, target }) as Edge;
const NODES = [
  node("in", { kind: "input" }),
  node("llm", { kind: "agent", inputs: ["input"], model: "openai/gpt-4o-mini" }),
  node("out", { kind: "output" }),
];
const EDGES = [link("in", "llm"), link("llm", "out")];

beforeEach(() => {
  h.names.length = 0;
  process.env.INTERNAL_RUN_SECRET = "test-internal-secret";
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`,
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.INTERNAL_RUN_SECRET;
});

describe("a server run's name", () => {
  for (const source of ["api", "schedule", "workflow", "evaluation", "notebook"] as const) {
    it(`ends "(${source})" when ${source === "api" ? "an API key" : `a ${source}`} starts it`, async () => {
      const r = await executeSwarmServer({
        swarm: { id: "s1", name: "Refund triage", nodes: NODES, edges: EDGES },
        userId: "u",
        origin: "http://localhost",
        input: "hi",
        rejectApprovals: true,
        source,
      });
      expect(r.status).toBe("success");
      expect(h.names).toEqual([`Refund triage (${source})`]);
    });
  }
});

describe("at an approval step, with approvals rejected (R640)", () => {
  const GATED = [
    node("in", { kind: "input" }),
    node("gate", { kind: "approval", label: "Refund sign-off", inputs: ["input"] }),
    node("out", { kind: "output" }),
  ];
  const GATED_EDGES = [link("in", "gate"), link("gate", "out")];
  const stopAt = (source: "evaluation" | "api") =>
    executeSwarmServer({
      swarm: { id: "s1", name: "Refund triage", nodes: GATED, edges: GATED_EDGES },
      userId: "u",
      origin: "http://localhost",
      input: "hi",
      rejectApprovals: true,
      source,
    });

  it("an evaluation's run ends as an error that does not send it to a switch it lacks", async () => {
    const r = await stopAt("evaluation");
    expect(r.status).toBe("error");
    expect(r.error).toContain('Stopped at human-approval step "Refund sign-off"');
    expect(r.error).toContain("A batch evaluation cannot wait for one.");
    expect(r.error).not.toContain("turn off");
  });

  it("an API key's run still points at the key's Reject approvals switch", async () => {
    const r = await stopAt("api");
    expect(r.status).toBe("error");
    expect(r.error).toContain('off "Reject approvals" on the API key or schedule');
  });
});

describe("each caller says what it is", () => {
  /** The `source:` an executeSwarmServer call in this file passes. */
  const sourcesIn = (file: string) => {
    const text = readFileSync(file, "utf8");
    const out: string[] = [];
    for (const m of text.matchAll(/executeSwarmServer\(\{/g)) {
      const call = text.slice(m.index, text.indexOf("});", m.index));
      const s = /\bsource:\s*("[a-z]+"|[\w.]+)/.exec(call);
      out.push(s ? s[1] : "(none)");
    }
    return out;
  };

  it("a workflow's swarm step: workflow, not schedule", () => {
    expect(sourcesIn("src/utils/workflows/adapters.server.ts")).toEqual(['"workflow"']);
  });

  it("a batch evaluation: evaluation, not api", () => {
    expect(sourcesIn("src/utils/evals.functions.ts")).toEqual(['"evaluation"']);
  });

  it("a notebook's run_swarm: notebook, not api", () => {
    expect(sourcesIn("src/routes/api/python-agent.ts")).toEqual(['"notebook"']);
  });

  it("a schedule and an API key keep their own words", () => {
    expect(sourcesIn("src/utils/swarmSchedules.server.ts")).toEqual(['"schedule"']);
    expect(sourcesIn("src/routes/api/swarm.run.ts")).toEqual(['"api"']);
  });

  it("a nested swarm passes its parent's on, and a resume keeps the run's first name", () => {
    const exec = readFileSync("src/utils/swarmExecute.server.ts", "utf8");
    // The child of an Execute Swarm node is not traced on its own (depth > 0),
    // so its source only matters for its checkpoint; it is the parent's.
    expect(sourcesIn("src/utils/swarmExecute.server.ts")).toEqual(["opts.source", '"api"']);
    // A resume reopens the parked run by id rather than opening a new one, so
    // the "api" it passes never reaches a name.
    expect(exec).toMatch(/resumeRunId: opts\.resume\?\.runId \?\? null/);
    expect(exec).toContain("swarmName: `${opts.swarm.name} (${opts.source})`");
  });
});
