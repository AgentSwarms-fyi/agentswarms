// R688: the action type dialog saved what the Problems list then refused. A
// create switched to a change kept its key chip on, disabled so it could not be
// turned off; a duplicate name and a create without its key saved silently.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { actionForKind, actionTypeProblems } from "@/lib/ontology/edit";
import { MEMBER_NAME_RULE, type ActionType } from "@/lib/ontology/spec";
import { validateSpec } from "@/lib/ontology/validate";
import { sampleSpec } from "@/lib/ontology/sample";

const base: ActionType = {
  name: "add_customer",
  objectType: "Customer",
  kind: "create",
  parameters: [
    { name: "customer_id", property: "customer_id", required: true },
    { name: "name", property: "name" },
  ],
  requiresApproval: true,
  agentMode: "propose",
};
const KEY = ["customer_id"];

describe("actionForKind", () => {
  it("a change drops the key it cannot set", () => {
    const a = actionForKind(base, "modify", KEY);
    expect(a.kind).toBe("modify");
    expect(a.parameters.map((p) => p.property)).toEqual(["name"]);
  });

  it("a delete sets nothing", () => {
    expect(actionForKind(base, "delete", KEY).parameters).toEqual([]);
  });

  it("a create makes the key it sets required", () => {
    const change = { ...base, kind: "modify" as const, parameters: [base.parameters[1]] };
    const back = actionForKind(
      {
        ...change,
        parameters: [...change.parameters, { name: "customer_id", property: "customer_id" }],
      },
      "create",
      KEY,
    );
    expect(back.parameters.find((p) => p.property === "customer_id")?.required).toBe(true);
    expect(back.parameters.find((p) => p.property === "name")?.required).toBeUndefined();
  });
});

describe("actionTypeProblems", () => {
  it("says what is wrong with the name", () => {
    expect(actionTypeProblems({ ...base, name: "Add customer" }, [], KEY).name).toBe(
      `A name is ${MEMBER_NAME_RULE}.`,
    );
    expect(actionTypeProblems(base, ["add_customer"], KEY).name).toBe(
      "Another action is called add_customer.",
    );
    expect(actionTypeProblems({ ...base, name: "" }, [], KEY).name).toBeUndefined();
    expect(actionTypeProblems(base, ["other"], KEY)).toEqual({});
  });

  it("a create needs its key, a change cannot set it", () => {
    expect(
      actionTypeProblems({ ...base, parameters: [base.parameters[1]] }, [], KEY).parameters,
    ).toBe("Creating one needs its key: customer_id.");
    expect(actionTypeProblems({ ...base, kind: "modify" }, [], KEY).parameters).toBe(
      "A change cannot set the key: turn off customer_id.",
    );
  });

  it("agrees with the Problems list on the sample's actions", () => {
    const spec = sampleSpec("ontology_sample");
    for (const a of spec.actionTypes) {
      const t = spec.objectTypes.find((x) => x.name === a.objectType);
      const others = spec.actionTypes.filter((x) => x !== a).map((x) => x.name);
      expect(actionTypeProblems(a, others, t?.primaryKey ?? [])).toEqual({});
    }
    expect(
      validateSpec(spec).issues.filter(
        (i) => i.level === "error" && i.path.startsWith("actionTypes"),
      ),
    ).toEqual([]);
  });
});

describe("the dialog", () => {
  const src = readFileSync("src/components/ontology/ActionsTab.tsx", "utf8");
  it("reshapes the parameters when Does changes", () => {
    expect(src).toContain('setA((x) => actionForKind(x, v as ActionType["kind"], key))');
  });
  it("shows the problems under their fields and keeps Save off", () => {
    expect(src).toContain('<Field label="Name" hint="snake_case" error={problems.name}>');
    expect(src).toContain("error={problems.parameters}");
    expect(src).toMatch(/!problems\.name &&\s+!problems\.parameters/);
  });
  it("the Does menu is in sentence case, like the field", () => {
    expect(src).not.toContain('<SelectItem key={k} value={k} className="capitalize">');
  });
  it("a key chip that is on can be turned off", () => {
    expect(src).toContain('disabled={a.kind === "modify" && isKey && !on}');
  });
});
