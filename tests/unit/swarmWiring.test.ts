// R603: the first line anyone builds on the swarm canvas answered with its
// own question. Measured on 8080: Input → Agent → Agent → Output from the
// palette, edges drawn, then the agents' Output variables named `notes` and
// `explainer`. The Output node read `input` (the palette's default) and
// `out_29_3` (the editor's old name, set by nothing any more), so the run's
// final output was "How a heat pump works", the question it was asked.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { inputsAfterConnect, PALETTE_DEFAULT_INPUTS, renameVarInInputs } from "@/lib/swarmWiring";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

describe("drawing an edge into a node", () => {
  it("reads the upstream step instead of the palette's default, when nothing fed it yet", () => {
    expect(inputsAfterConnect(["input"], "out_29_3", false)).toEqual(["out_29_3"]);
  });

  it("keeps the run's input for a step right after Input", () => {
    expect(inputsAfterConnect(["input"], "input", false)).toEqual(["input"]);
  });

  it("adds a second upstream step beside the first", () => {
    expect(inputsAfterConnect(["draft"], "review", true)).toEqual(["draft", "review"]);
  });

  it("keeps a default the author chose once something already feeds the node", () => {
    expect(inputsAfterConnect(["input"], "notes", true)).toEqual(["input", "notes"]);
  });

  it("leaves inputs the author set alone, and adds nothing twice", () => {
    expect(inputsAfterConnect(["input", "ticket"], "reply", false)).toEqual([
      "input",
      "ticket",
      "reply",
    ]);
    expect(inputsAfterConnect(["notes"], "notes", false)).toEqual(["notes"]);
  });

  it("keeps a single input the author chose, even when nothing feeds the node yet", () => {
    expect(inputsAfterConnect(["ticket"], "reply", false)).toEqual(["ticket", "reply"]);
  });

  it("reads a node with no inputs as having none", () => {
    expect(inputsAfterConnect(undefined, "notes", false)).toEqual(["notes"]);
    expect(inputsAfterConnect([], "notes", false)).toEqual(["notes"]);
  });

  it("starts from the palette's default of the run's input", () => {
    expect(PALETTE_DEFAULT_INPUTS).toEqual(["input"]);
  });
});

describe("renaming a step's output variable", () => {
  const line = () => [
    { id: "in", data: { outputVar: "input", inputs: [] as string[] } },
    { id: "res", data: { outputVar: "notes", inputs: ["input"] } },
    { id: "ed", data: { outputVar: "out_29_3", inputs: ["notes"] } },
    { id: "out", data: { outputVar: "out_78_4", inputs: ["out_29_3"] } },
  ];

  it("renames it wherever a later step read it", () => {
    const after = renameVarInInputs(line(), "ed", "out_29_3", "explainer");
    expect(after.find((n) => n.id === "out")!.data.inputs).toEqual(["explainer"]);
  });

  it("changes nothing else", () => {
    const before = line();
    const after = renameVarInInputs(before, "ed", "out_29_3", "explainer");
    expect(after.find((n) => n.id === "res")).toBe(before.find((n) => n.id === "res"));
    expect(after.find((n) => n.id === "ed")).toBe(before.find((n) => n.id === "ed"));
  });

  it("renames a step's reading of its own last value too", () => {
    const nodes = [
      { id: "draft", data: { outputVar: "draft", inputs: ["input", "draft"] } },
      { id: "out", data: { outputVar: "o", inputs: ["draft"] } },
    ];
    const after = renameVarInInputs(nodes, "draft", "draft", "revised");
    expect(after[0].data.inputs).toEqual(["input", "revised"]);
    expect(after[1].data.inputs).toEqual(["revised"]);
  });

  it("leaves a reading alone when another step also writes the old name", () => {
    const nodes = [...line(), { id: "dup", data: { outputVar: "out_29_3", inputs: ["input"] } }];
    const after = renameVarInInputs(nodes, "ed", "out_29_3", "explainer");
    expect(after.find((n) => n.id === "out")!.data.inputs).toEqual(["out_29_3"]);
  });

  it("does not list a name twice when the reader already had the new one", () => {
    const nodes = [
      { id: "a", data: { outputVar: "draft", inputs: [] as string[] } },
      { id: "b", data: { outputVar: "x", inputs: ["draft", "final"] } },
    ];
    expect(renameVarInInputs(nodes, "a", "draft", "final")[1].data.inputs).toEqual(["final"]);
  });

  it("does nothing for an empty or unchanged name", () => {
    const before = line();
    expect(renameVarInInputs(before, "ed", "out_29_3", "")).toEqual(before);
    expect(renameVarInInputs(before, "ed", "", "explainer")).toEqual(before);
    expect(renameVarInInputs(before, "ed", "notes", "notes")).toEqual(before);
  });
});

describe("where the canvas uses them", () => {
  const PAGE = flat("src/routes/_authenticated/swarms.tsx");
  const INSPECTOR = flat("src/components/swarms/NodeInspector.tsx");

  it("wires an edge by the rule, knowing whether the node was already fed", () => {
    expect(PAGE).toContain(
      "const targetHasIncoming = edges.some((e: Edge) => e.target === params.target);",
    );
    expect(PAGE).toContain(
      "const inputs = inputsAfterConnect(n.data.inputs, srcVar, targetHasIncoming);",
    );
    expect(PAGE).toContain("[setEdges, setNodes, nodes, edges],");
  });

  it("renames by the node that produced the name, not by the selection", () => {
    expect(PAGE).toContain(
      "setNodes((nds: Node<SwarmNodeData>[]) => renameVarInInputs(nds, producerId, from, to));",
    );
    expect(PAGE).toContain("onRenameOutputVar={renameOutputVar}");
    expect(INSPECTOR).toContain(
      "if (from && to && from !== to) onRenameOutputVar?.(node.id, from, to);",
    );
  });

  it("renames when the field is left or the inspector closes, not on each keystroke", () => {
    expect(INSPECTOR).toContain("onBlur={commitOutputVarRename}");
    expect(INSPECTOR).toContain('outputVarAtFocus.current = data.outputVar || "";');
    expect(INSPECTOR).toContain(
      "useEffect(() => () => commitOutputVarRename(), [commitOutputVarRename]);",
    );
  });
});
