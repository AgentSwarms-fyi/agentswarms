// R604: the swarm canvas's Run panel named steps by internal id ("▶ start
// n_1796422278743_1") while the canvas called them Researcher and Editor.
// Seen on 8080 running the Swarm Canvas guide's first-swarm tutorial.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { stepName, stepNamesOf } from "@/lib/swarmRunNames";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

const node = (id: string, data: Record<string, unknown>) => ({ id, data });

describe("a step's name in the run's events", () => {
  it("is the label the canvas shows", () => {
    const names = stepNamesOf([
      node("n_1796422278743_1", { label: "Input", kind: "input", outputVar: "input" }),
      node("n_1796422279813_2", { label: "Researcher", kind: "agent", outputVar: "notes" }),
      node("n_1796422280992_3", { label: "Editor", kind: "agent", outputVar: "explainer" }),
    ]);
    expect(stepName(names, "n_1796422279813_2")).toBe("Researcher");
    expect(stepName(names, "n_1796422280992_3")).toBe("Editor");
  });

  it("tells apart steps that share a label by the variable their card shows", () => {
    const names = stepNamesOf([
      node("a", { label: "Agent", kind: "agent", outputVar: "out_13_2" }),
      node("b", { label: "Agent", kind: "agent", outputVar: "out_92_3" }),
      node("c", { label: "Output", kind: "output" }),
    ]);
    expect(names.a).toBe("Agent (out_13_2)");
    expect(names.b).toBe("Agent (out_92_3)");
    expect(names.c).toBe("Output");
  });

  it("falls back to the id for a shared label with no variable", () => {
    const names = stepNamesOf([
      node("x1", { label: "Merge", kind: "merge" }),
      node("x2", { label: "Merge", kind: "merge" }),
    ]);
    expect(names.x1).toBe("Merge (x1)");
  });

  it("goes by its kind with no label, and trims a label", () => {
    const names = stepNamesOf([
      node("k", { kind: "condition" }),
      node("t", { label: "  Router  ", kind: "router" }),
      node("blank", { label: "   " }),
    ]);
    expect(names.k).toBe("condition");
    expect(names.t).toBe("Router");
    expect(names.blank).toBe("blank");
  });

  it("is the id for a step the swarm no longer has", () => {
    expect(stepName(stepNamesOf([]), "n_gone_9")).toBe("n_gone_9");
    expect(stepName(undefined, "n_gone_9")).toBe("n_gone_9");
  });
});

describe("where the Run panel uses it", () => {
  const PANEL = flat("src/components/swarms/RunPanel.tsx");
  const PAGE = flat("src/routes/_authenticated/swarms.tsx");

  it("names every event line by step, keeping the id as a tooltip", () => {
    expect(PANEL).toContain(
      "const step = (id: string) => <span title={id}>{stepName(names, id)}</span>;",
    );
    for (const line of [
      '<span className="text-muted-foreground">start</span> {step(ev.nodeId)}',
      '<span className="text-muted-foreground">done</span> {step(ev.nodeId)}',
      "✗ error {step(ev.nodeId)}: {ev.error}",
      '<span className="text-muted-foreground">loop</span> {step(ev.nodeId)} iteration',
      "{step(ev.nodeId)} #{ev.iteration}",
    ]) {
      expect(PANEL).toContain(line);
    }
    expect(PANEL).not.toMatch(/<\/span> \{ev\.nodeId\}/);
  });

  it("names steps in the expanded run, and passes the names to every list", () => {
    expect(PANEL).toContain("{stepName(stepNames, ev.nodeId)}");
    expect(PANEL.match(/<EventLine key=\{i\} ev=\{e\} names=\{stepNames\} \/>/g)).toHaveLength(2);
    expect(PANEL.match(/stepNames=\{stepNames\}/g)).toHaveLength(2);
  });

  it("gets the names from the canvas's nodes", () => {
    expect(PAGE).toContain("const stepNames = useMemo(() => stepNamesOf(nodes), [nodes]);");
    expect(PAGE).toContain("stepNames={stepNames}");
  });
});
