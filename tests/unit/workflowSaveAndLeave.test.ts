// Leaving /workflows with unsaved edits offers to save them.
//
// FOUND FROM THE UI. The question offered only "Discard changes" or Cancel, so
// keeping the edits meant cancelling, finding the Save button and leaving
// again. It now offers "Save and leave" too, and leads with it, as the swarm
// canvas does. A save that fails keeps the workflow open.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PAGE = readFileSync("src/routes/_authenticated/workflows.tsx", "utf8");
const between = (from: string, to: string) => {
  const a = PAGE.indexOf(from);
  const b = PAGE.indexOf(to, a);
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  return PAGE.slice(a, b);
};

describe("the question before unsaved edits are replaced", () => {
  const ask = between("async function mayDiscard(", "useBlocker({");

  it("offers Save beside Discard changes and Cancel", () => {
    expect(PAGE).toContain(
      'import { chooseAsk, confirmAsk } from "@/components/ui/confirm-dialog";',
    );
    expect(ask).toContain("const choice = await chooseAsk({");
    expect(ask).toContain('title: `Save the changes to "${savedName}"?`,');
    expect(ask).toContain('actionLabel: "Discard changes",');
    expect(ask).toContain("alternativeLabel: saveLabel,");
    expect(ask).toContain('saveLabel = "Save and leave"');
  });

  it("goes ahead only after the save worked, or a discard", () => {
    expect(ask).toContain('if (choice === "alternative") return save();');
    // Cancel (and Escape, and a click outside) is neither, so it stays.
    expect(ask).toContain('return choice === "action";');
  });

  it("says Save and leave when leaving the page, and Save and reload when reading it again", () => {
    expect(PAGE).toContain('!(await mayDiscard("Leaving this page drops them."))');
    expect(PAGE).toContain(
      'await mayDiscard("Reading it again replaces them.", "Save and reload")',
    );
  });
});

describe("a save says whether it saved", () => {
  const body = between(
    "async function save(overwrite = false): Promise<boolean> {",
    "async function startRun(",
  );

  it("is false on every way it can fail, and true only once saved", () => {
    expect(body).toContain("if (!selectedId) return false;");
    // A step left unset: the toast says why, and the workflow stays open.
    expect(body).toMatch(/if \(invalid\) \{\s*toast\.error\(invalid\);\s*return false;\s*\}/);
    // Refused by the server, or changed in another tab since it was opened.
    expect(body).toMatch(/toast\.error\(res\.error\);\s*return false;\s*\}/);
    expect(body).toMatch(/reportFailure\("save the workflow", e\);\s*return false;/);
    expect(body).toMatch(/toast\.success\("Saved"\);\s*void reload\(\);\s*return true;/);
    expect(body.match(/return true;/g)).toHaveLength(1);
    // No way out that says nothing: a bare return would read as "not saved"
    // by accident, and a leave would never know.
    expect(body).not.toMatch(/return;|return toast/);
  });
});
