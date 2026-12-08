// The canvas and the deployment must be the same swarm.
//
// Two executors walk the same graph: swarmRuntime.ts drives the canvas, where
// people build and test, and swarmExecute.server.ts runs headless for the
// public API, schedules and deployed swarms. If they disagree, "it worked when
// I tried it" and "it is wrong in production" are the same swarm — and nobody
// goes looking, because the canvas run is the evidence.
//
// swarmExecute.server says the intent plainly: "Graph semantics live in ONE
// place, shared with the canvas runtime, so the deployed run can't quietly mean
// something different from the one you tested." This checks that claim.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  clampIters,
  FOREACH_DEFAULT_ITEMS,
  FOREACH_MAX_ITEMS,
  LOOP_DEFAULT_ITERS,
  LOOP_MAX_ITERS,
  MAX_SUBSWARM_DEPTH,
  MAX_RETRIES,
} from "@/lib/swarmGraph";

const canvas = readFileSync("src/lib/swarmRuntime.ts", "utf8");
const server = readFileSync("src/utils/swarmExecute.server.ts", "utf8");

const NODE_KINDS = [
  "tool",
  "condition",
  "router",
  "loop",
  "foreach",
  "merge",
  "input",
  "output",
  "http",
  "function",
  "set_var",
  "extract",
  "evaluate",
  "retrieve",
  "approval",
  "subswarm",
];

describe("both executors handle the same node kinds", () => {
  it("has no kind only one of them knows about", () => {
    // A kind the canvas runs and the server does not is a swarm that works in
    // the builder and silently does nothing once deployed.
    for (const kind of NODE_KINDS) {
      const inCanvas = new RegExp(`kind === "${kind}"`).test(canvas);
      const inServer = new RegExp(`kind === "${kind}"`).test(server);
      expect(inCanvas, `${kind} missing from the canvas runtime`).toBe(true);
      expect(inServer, `${kind} missing from the server executor`).toBe(true);
    }
  });
});

describe("iteration bounds are shared, not written out twice", () => {
  // These were bare literals in both files — Math.min(maxIters ?? 3, 6) in one
  // and again in the other. They agreed when checked, but nothing made them,
  // and a loop that runs six times while you watch and three times when
  // deployed is a difference nobody thinks to look for.
  it("clamps to a floor of 1, the node's value, then the ceiling", () => {
    expect(clampIters(undefined, LOOP_DEFAULT_ITERS, LOOP_MAX_ITERS)).toBe(LOOP_DEFAULT_ITERS);
    expect(clampIters(4, LOOP_DEFAULT_ITERS, LOOP_MAX_ITERS)).toBe(4);
    expect(clampIters(999, LOOP_DEFAULT_ITERS, LOOP_MAX_ITERS)).toBe(LOOP_MAX_ITERS);
    expect(clampIters(0, LOOP_DEFAULT_ITERS, LOOP_MAX_ITERS)).toBe(1);
    expect(clampIters(-5, LOOP_DEFAULT_ITERS, LOOP_MAX_ITERS)).toBe(1);
  });

  it("keeps 0 as a real request rather than falling back to the default", () => {
    // `?? ` not `||`: a node set to 0 means "as few as possible", which clamps
    // to 1. Coercing it to the default would run it three times instead.
    expect(clampIters(0, 3, 6)).toBe(1);
    expect(clampIters(0, 25, 100)).toBe(1);
  });

  it("uses the same ceilings for for-each", () => {
    expect(clampIters(undefined, FOREACH_DEFAULT_ITEMS, FOREACH_MAX_ITEMS)).toBe(25);
    expect(clampIters(5_000, FOREACH_DEFAULT_ITEMS, FOREACH_MAX_ITEMS)).toBe(100);
  });

  it("is called by both executors instead of re-deriving the arithmetic", () => {
    for (const [name, src] of [
      ["canvas", canvas],
      ["server", server],
    ] as const) {
      expect(src, `${name} does not use clampIters`).toContain("clampIters(");
      expect(src, `${name} re-derives an iteration clamp inline`).not.toMatch(
        /Math\.min\((?:node\.data|d)\.maxIters/,
      );
    }
  });
});

describe("the bounds that stop a swarm running forever", () => {
  it("caps nesting, iterations and retries at sane values", () => {
    // Asserted as ranges, not exact numbers: the point is that a ceiling
    // exists and is small, not that it is any particular figure.
    expect(MAX_SUBSWARM_DEPTH).toBeGreaterThan(0);
    expect(MAX_SUBSWARM_DEPTH).toBeLessThanOrEqual(10);
    expect(LOOP_MAX_ITERS).toBeGreaterThanOrEqual(LOOP_DEFAULT_ITERS);
    expect(FOREACH_MAX_ITEMS).toBeGreaterThanOrEqual(FOREACH_DEFAULT_ITEMS);
    expect(MAX_RETRIES).toBeLessThanOrEqual(10);
  });

  it("enforces the nesting depth in the executor that can recurse", () => {
    // Only the server executor runs sub-swarms headlessly, and unbounded
    // recursion there is a self-calling swarm consuming the account.
    expect(server).toContain("depth >= MAX_SUBSWARM_DEPTH");
  });
});

describe("graph semantics come from one module", () => {
  it("the server imports them rather than reimplementing", () => {
    // Each of these decides what the graph MEANS: which nodes run at a level,
    // how a branch prunes the rest, whether a failure stops the run, and how
    // a judge's answer becomes an edge.
    //
    // Checked against the IMPORT BLOCKS, not the whole file. A first version
    // asserted the name appeared anywhere in the source, which a call site
    // satisfies on its own — so deleting the import and defining a local copy
    // would have passed.
    const imported = new Set(
      [...server.matchAll(/import\s*\{([^}]+)\}\s*from\s*"@\/lib\/swarm(?:Runtime|Graph)"/g)]
        .flatMap((m) => m[1].split(","))
        .map((s) => s.replace(/^\s*type\s+/, "").trim())
        .filter(Boolean),
    );
    for (const fn of [
      "topoLevels",
      "gatherInputs",
      "decideYesNo",
      "interpolate",
      "resolveStatePath",
      "SkipTracker",
      "canContinueOnError",
      "retryPolicyOf",
    ]) {
      expect(imported.has(fn), `${fn} is not imported from the shared modules`).toBe(true);
    }
  });

  it("defines the yes/no judge in exactly one place", () => {
    expect(canvas).toContain("export function decideYesNo");
    expect(server, "the server has its own copy of the judge").not.toContain(
      "function decideYesNo",
    );
  });
});

describe("a step records the tools it called, on both paths", () => {
  // Measured live (ADVERSARIAL_LOG R3): the same node run from the canvas
  // carried its tool_call/tool_result events; run from a schedule it carried
  // `tool_calls: []` with the same output. The server read the stream for
  // text and cost and dropped every `tool` event; its tracer had no field.
  const tracer = readFileSync("src/utils/observability/serverTracer.server.ts", "utf8");

  it("the server reads the stream through the shared reader, with a tool handler", () => {
    expect(server).toMatch(
      /readChatStream\(res\.body, \{\s*usage: args\.onUsage,\s*tool: args\.onToolEvent,/,
    );
    expect(server).toContain("onToolEvent: (e) => recordToolEvents(a.node.id, [e]),");
  });

  it("a tool node and a retrieve node record their own call and result", () => {
    expect(server.match(/toolNodeEvents\(\{/g) ?? []).toHaveLength(2);
  });

  it("the step is finished with them, and the server tracer writes them where the canvas tracer does", () => {
    expect(server).toContain("toolCalls: nodeToolCalls.get(node.id) ?? [],");
    expect(tracer).toContain("tool_calls: args.toolCalls ?? [],");
    expect(canvas).toContain("toolCalls: toolCallsByNode.get(e.nodeId) ?? [],");
  });
});

// FOUND IN R637. A step's sources and reasoning were recorded by the canvas
// only. The same node, grounded in the same knowledge base, kept its
// numbered passages in `rag_chunks` when run on the canvas and `[]` when a
// workflow, schedule or API key ran it, so its trace could not show what the
// answer was based on.
describe("a step records its sources and reasoning, on both paths", () => {
  const tracer = readFileSync("src/utils/observability/serverTracer.server.ts", "utf8");
  const store = readFileSync("src/utils/observability/swarmTraceStore.server.ts", "utf8");

  it("the server hands the stream's citations and reasoning to the step", () => {
    expect(server).toMatch(/citations: args\.onCitations,\s*thinking: args\.onThinking,/);
    expect(server).toContain("onCitations: (c) =>");
    expect(server).toContain("onThinking: (t) =>");
    expect(server).toContain("ragChunks: nodeRagChunks.get(node.id) ?? [],");
    expect(server).toContain("thinking: nodeThinking.get(node.id) || null,");
  });

  it("the canvas reads the same event and records the same fields", () => {
    expect(canvas).toContain('currentEvent === "citations"');
    expect(canvas).toContain("ragChunks: ragChunksByNode.get(e.nodeId) ?? [],");
    expect(canvas).toContain("thinking: thinkingByNode.get(e.nodeId) || null,");
  });

  it("both writers store them under the same body rule", () => {
    expect(tracer).toContain("thinking: bodyText(args.thinking ?? null),");
    expect(tracer).toContain("rag_chunks: bodyCitations(args.ragChunks ?? []),");
    expect(store).toContain("thinking: bodyText(data.thinking ?? null),");
    expect(store).toContain("rag_chunks: bodyCitations(data.ragChunks ?? []),");
  });
});

// FOUND IN R633. A node's Timeout was read by the canvas only: a deployed run
// gave each model call whatever was left of the run's ten minutes, so a node
// set to 30 seconds while testing could hang for ten once deployed. The
// canvas's a2a_remote call ignored it too, though the inspector offers it there.
describe("a node's Timeout holds on both executors", () => {
  it("the canvas takes each model call's limit from the shared rule", () => {
    expect(canvas).toContain("const timeoutMs = nodeCallTimeoutMs(node.data);");
    expect(canvas).not.toMatch(/node\.data\.nodeTimeoutMs/);
  });

  it("a remote agent's call on the canvas stops at the node's Timeout as well", () => {
    // R652: the same limit is also sent to the proxy, so it is named once.
    expect(canvas).toContain("const callLimitMs = nodeCallTimeoutMs(node.data);");
    expect(canvas).toMatch(
      /signal: AbortSignal\.any\(\[\s*\.\.\.\(signal \? \[signal\] : \[\]\),\s*AbortSignal\.timeout\(callLimitMs\),\s*\]\)/,
    );
  });

  it("the server gives each attempt the node's limit as well as the run's deadline", () => {
    expect(server).toMatch(
      /withNodeRetry\(a\.node\.data, \(\) =>\s*serverChat\(\{[^]*?signal: AbortSignal\.any\(\[ac\.signal, AbortSignal\.timeout\(nodeCallTimeoutMs\(a\.node\.data\)\)\]\)/,
    );
  });
});

// FOUND IN R633 as well. The canvas wraps every node in its Retries; the
// server retried model calls, http, tool and retrieve nodes only, so a
// function or Execute Swarm node's Retries did nothing once deployed.
describe("a node's Retries hold on both executors", () => {
  it("the canvas runs every node through its retry policy", () => {
    expect(canvas).toMatch(/const runNodeWithPolicy = async \(node: Node<SwarmNodeData>\) => \{/);
  });

  it("the server retries a function node and a sub-swarm too", () => {
    const fn = server.slice(server.indexOf('if (kind === "function") {'));
    expect(fn).toMatch(
      /const result = await withNodeRetry\(d, async \(\) => \{\s*const r = await runSandboxedServer\(/,
    );
    const sub = server.slice(server.indexOf('if (kind === "subswarm") {'));
    expect(sub).toMatch(
      /const subResult = await withNodeRetry\(d, async \(\) => \{\s*const r = await executeSwarmServer\(\{/,
    );
    expect(sub).toContain(
      'if (r.status === "error") throw new Error(`Sub-swarm failed: ${r.error}`);',
    );
  });
});

// FOUND IN R635. An evaluate or extract node with no temperature ran at 0.1
// on the canvas and 0.4 deployed or embedded, and the inspector said 0.40.
describe("a node's temperature is one rule everywhere", () => {
  const embed = readFileSync("src/routes/api/embed.chat.ts", "utf8");
  const inspector = readFileSync("src/components/swarms/NodeInspector.tsx", "utf8");

  it("every path that runs or shows a node reads nodeTemperature", () => {
    expect(canvas.match(/temperature: nodeTemperature\(node\.data\),/g)?.length).toBe(3);
    expect(server).toMatch(/temperature: nodeTemperature\(d\),/);
    expect(embed).toMatch(/temperature: nodeTemperature\(d\),/);
    expect(inspector).toMatch(
      /label=\{`Temperature: \$\{nodeTemperature\(data\)\.toFixed\(2\)\}`\}/,
    );
    expect(inspector).toMatch(/value=\{\[nodeTemperature\(data\)\]\}/);
  });

  it("none keeps a default of its own", () => {
    for (const src of [canvas, server, embed]) {
      expect(src).not.toMatch(
        /typeof (node\.data|d)\.temperature === "number" \? (node\.data|d)\.temperature : 0\.\d/,
      );
    }
    expect(inspector).not.toMatch(/data\.temperature \?\? 0\.4/);
  });
});
