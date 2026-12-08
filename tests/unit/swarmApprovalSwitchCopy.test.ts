// What the Deploy dialog tells an operator the "Reject approvals" switch does,
// pinned to what the executor actually does at a human-approval gate.
//
// FOUND FROM THE SURVEY (R91). The warning said that turning the switch OFF
// made the swarm auto-approve every approval step and bypass human oversight.
// It is the other way round: ON throws at the gate, so nobody is ever asked;
// OFF parks the run with a checkpoint and puts the request in front of a
// person. Told the old story, the operator who wants human sign-off leaves ON,
// the one setting under which no human ever sees the request.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { approvalStopMessage, type SwarmRunSource } from "@/lib/swarmRunSource";
import { docsFamily } from "./docsPages";

const SOURCES: SwarmRunSource[] = ["api", "schedule", "workflow", "evaluation", "notebook"];

const dialog = readFileSync("src/components/swarms/SwarmDeployDialog.tsx", "utf8");
const ex = readFileSync("src/utils/swarmExecute.server.ts", "utf8");
const swarmDocs = docsFamily("swarms");

const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  expect(i, `missing anchor: ${start}`).toBeGreaterThan(-1);
  const j = src.indexOf(end, i);
  expect(j, `missing anchor: ${end}`).toBeGreaterThan(-1);
  return src.slice(i, j);
};

// Flattened, so that re-wrapping this copy cannot silently drop a clause.
const flat = (s: string) => s.replace(/\s+/g, " ");

const warning = flat(between(dialog, "{approvalNodes.length > 0 && (", "{!swarmId ? ("));
const gate = between(ex, 'if (kind === "approval") {', "const pending = gatherInputs(");

describe("what the executor does at a human-approval gate", () => {
  it("rejectApprovals ON throws there, so nobody is ever asked", () => {
    expect(gate).toContain("if (opts.rejectApprovals) {");
    expect(gate).toContain("throw new Error(approvalStopMessage(d.label, opts.source));");
    for (const source of SOURCES) {
      expect(approvalStopMessage("Refund sign-off", source)).toContain(
        'Stopped at human-approval step "Refund sign-off": this run has nobody to approve it.',
      );
    }
  });

  it("and its own message says OFF is what parks the run for a person", () => {
    for (const source of ["api", "schedule"] as const) {
      const said = approvalStopMessage("Refund sign-off", source);
      expect(said).toContain('off "Reject approvals" on the API key or schedule');
      expect(said).toContain("the run will then park");
      expect(said).toContain("resume when someone approves it");
    }
  });

  // R640. A workflow step, an evaluation and a notebook have no such switch:
  // sending them to it sent people looking for a setting their run lacks.
  it("a caller with no switch is not told to turn one off", () => {
    const who = {
      workflow: "A workflow's swarm step cannot wait for one.",
      evaluation: "A batch evaluation cannot wait for one.",
      notebook: "A notebook's run_swarm cannot wait for one.",
    } as const;
    for (const [source, line] of Object.entries(who)) {
      const said = approvalStopMessage("Refund sign-off", source as keyof typeof who);
      expect(said).toContain(line);
      expect(said).toContain("Remove the approval step from the swarm");
      expect(said).not.toContain("turn off");
      expect(said).not.toContain("the run will then park");
    }
  });

  it("the OFF path parks with a checkpoint rather than approving anything", () => {
    expect(ex).toContain('return await finish("suspended", parked.pending, null);');
  });
});

describe("the Deploy dialog's warning about approval steps", () => {
  it("no longer claims OFF auto-approves, or that it bypasses oversight", () => {
    const claim = warning.slice(warning.indexOf("<p className="));
    expect(claim).not.toContain("<strong>auto-approve</strong>");
    expect(claim).not.toContain("human oversight is bypassed");
  });

  it("says ON ends the run at the step, with nobody asked", () => {
    expect(warning).toContain("ends it as an <strong>error</strong>");
    expect(warning).toContain("nobody is asked");
  });

  it("says OFF parks the run and waits for someone to decide", () => {
    expect(warning).toContain("OFF <strong>parks</strong> the run instead");
    expect(warning).toContain("lands in your Pending approvals (the inbox icon at the top)");
    expect(warning).toContain("once someone decides");
  });

  it("warns that a parked run answers a caller with suspended and no output", () => {
    expect(warning).toContain("status: suspended");
    expect(warning).toContain("needs its answer in one call");
  });
});

describe("the evaluations note in the swarms docs", () => {
  // R640: it said that with the switch off a case parks and waits for a
  // person. The case ended as an error either way; only its run was left
  // parked, with a request nobody's decision could bring back. The switch is
  // gone, and the note says what happens.
  it("says a case at an approval step ends as an error and leaves no request", () => {
    const note = flat(
      between(swarmDocs, "A case whose swarm reaches an approval step", "Open trace"),
    );
    expect(note).toContain("ends as an error that names the step");
    expect(note).toContain("never leaves a request in Pending approvals");
    expect(swarmDocs).not.toContain("auto-rejected by default");
    expect(swarmDocs).not.toContain("<C>suspended</C> and waits for a person");
  });
});
