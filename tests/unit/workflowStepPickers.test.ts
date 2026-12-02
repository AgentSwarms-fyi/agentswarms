// Workflow steps: the name follows what the step runs, long names fit in the
// pickers, and a step's name is at most 120 characters.
//
// FOUND FROM THE UI.
//   - Picking a notebook (or swarm, pipeline, ML model, Kubeflow pipeline)
//     named the step only while its name was empty, so the first pick named
//     it and every later pick kept the first name.
//   - A picker's list was as wide as its longest name. A notebook's title
//     had no limit, so one long title ran the list past the panel and off the
//     screen. The swarm canvas's ML model and MCP server pickers did the same.
//   - The step's Label box took any length, and nothing checked it on save.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AUTO_LABEL_MAX, autoLabel } from "@/lib/autoLabel";
import {
  STEP_LABEL_MAX,
  clampStepLabel,
  stepLabelAfterPick,
  validateWorkflow,
  type WorkflowNode,
} from "@/lib/workflows";

const LISTED = ["Churn notebook", "Daily load", "Revenue model"];

describe("a step's name after a new pick", () => {
  it("is the picked one's name when the step has no name", () => {
    expect(stepLabelAfterPick("", LISTED, "Daily load")).toBe("Daily load");
    expect(stepLabelAfterPick("   ", LISTED, "Daily load")).toBe("Daily load");
  });

  it("follows a second pick: the bug", () => {
    expect(stepLabelAfterPick("Churn notebook", LISTED, "Daily load")).toBe("Daily load");
  });

  it("keeps a name somebody typed", () => {
    expect(stepLabelAfterPick("Nightly refresh", LISTED, "Daily load")).toBe("Nightly refresh");
  });

  it("takes at most 20 characters of a long name, with … where it was cut", () => {
    const long = "Quarterly customer churn analysis notebook";
    expect(stepLabelAfterPick("", [long], long)).toBe("Quarterly customer…");
    expect(Array.from(autoLabel("n".repeat(500)))).toHaveLength(AUTO_LABEL_MAX);
    expect(autoLabel("Daily load")).toBe("Daily load");
    expect(autoLabel("  Daily load  ")).toBe("Daily load");
  });

  it("still knows a cut name as picked, so the next pick replaces it", () => {
    const long = "Quarterly customer churn analysis notebook";
    expect(stepLabelAfterPick(autoLabel(long), [long], "Daily load")).toBe("Daily load");
    // Names given before they were cut to 20: whole, or cut to 120.
    expect(stepLabelAfterPick(long, [long], "Daily load")).toBe("Daily load");
    const huge = "n".repeat(500);
    expect(stepLabelAfterPick(clampStepLabel(huge), [huge], "Daily load")).toBe("Daily load");
  });

  it("cuts by characters, never through an emoji", () => {
    expect(Array.from(clampStepLabel("😀".repeat(200)))).toHaveLength(STEP_LABEL_MAX);
    expect(autoLabel("😀".repeat(30))).toBe(`${"😀".repeat(19)}…`);
  });
});

describe("saving a workflow", () => {
  const step = (label: string): WorkflowNode => ({ id: "a", kind: "wait", label, waitSeconds: 60 });
  const wf = (label: string) => ({ name: "Nightly", graph: { nodes: [step(label)], edges: [] } });

  it("accepts a step name of 120 characters", () => {
    expect(validateWorkflow(wf("x".repeat(STEP_LABEL_MAX)))).toBeNull();
  });

  it("refuses a longer one, and says which", () => {
    expect(validateWorkflow(wf("x".repeat(STEP_LABEL_MAX + 1)))).toMatch(
      /^A step's name is at most 120 characters: "x{40}…" is longer$/,
    );
  });
});

describe("the pickers", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const STEP = read("src/components/workflows/StepInspector.tsx");
  const ML = read("src/components/workflows/MlDeliveryFields.tsx");
  const KF = read("src/components/workflows/KubeflowStepFields.tsx");
  const SWARM = read("src/components/swarms/NodeInspector.tsx");

  it("name the step after the pick, and no longer only while it is empty", () => {
    for (const code of [STEP, ML, KF]) {
      expect(code).toContain("stepLabelAfterPick(");
      expect(code).not.toMatch(/label: node\.label \|\|/);
    }
  });

  it("keep a step on the canvas at most 16rem wide, the whole name on hover", () => {
    const page = read("src/routes/_authenticated/workflows.tsx");
    expect(page).toContain('"min-w-48 max-w-64 rounded-lg border-2 bg-card px-3 py-2 shadow-sm"');
    expect(page).toMatch(
      /className="truncate text-xs font-medium"\s*title=\{node\.label \|\| NODE_KIND_LABEL\[node\.kind\]\}/,
    );
  });

  it("limit the Label box to the same 120", () => {
    expect(STEP).toContain("maxLength={STEP_LABEL_MAX}");
  });

  it("cut a long name in every list, with the whole name on hover", () => {
    const cut = /<span className="block max-w-64 truncate">/g;
    expect(STEP.match(cut)).toHaveLength(1); // the shared Picker: 7 step kinds
    expect(ML.match(cut)).toHaveLength(1);
    expect(KF.match(cut)).toHaveLength(3); // connection, pipeline, version
    expect(SWARM.match(cut)).toHaveLength(2); // ML model, MCP server
    // Every one of those lists is also kept narrow (the swarm inspector's
    // agent picker already was: 1 + ML model + MCP server).
    const narrow = /<SelectContent className="max-w-80">/g;
    expect(STEP.match(narrow)).toHaveLength(1);
    expect(ML.match(narrow)).toHaveLength(1);
    expect(KF.match(narrow)).toHaveLength(3);
    expect(SWARM.match(narrow)).toHaveLength(3);
    expect(STEP).toContain("title={o.label}");
    expect(SWARM).toContain("title={`${m.name} · ${m.task}`}");
  });
});
