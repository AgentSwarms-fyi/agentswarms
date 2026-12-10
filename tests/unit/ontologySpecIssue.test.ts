// R685: the ontology editor checks what the save checks, and a refusal says
// which field, in words.
//
// FOUND FROM THE UI. Model → the link Order.placed_by → "Name, read from the
// To side" typed as "Customer orders": every autosave failed with
// `Not saved: linkTypes.0.inverseName — snake_case, starting with a lowercase
// letter`. The field was saved as typed; the From-side name next to it was
// checked on leaving the field. Text fields had no cap while the schema had
// one, and a click on "Not saved" reloaded the model and dropped every edit.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ruleForKind } from "@/lib/ontology/edit";
import { sampleSpec } from "@/lib/ontology/sample";
import {
  MEMBER_NAME_RULE,
  ontologySpecSchema,
  SPEC_MAX,
  type OntologyRule,
  type OntologySpec,
} from "@/lib/ontology/spec";
import { specIssueInWords, specIssuePlace } from "@/lib/ontology/specIssue";
import { parseAndValidate } from "@/lib/ontology/validate";

const read = (p: string) => readFileSync(p, "utf8");

function sample(): OntologySpec {
  return structuredClone(sampleSpec("ontology_sample"));
}

/** The first schema refusal of `spec`, in words. */
function refusal(spec: unknown): string {
  const r = ontologySpecSchema.safeParse(spec);
  expect(r.success).toBe(false);
  if (r.success) return "";
  return specIssueInWords(spec, r.error.issues[0]);
}

describe("a refused model, in words", () => {
  it("names the link and the To-side field, and the rule for a name", () => {
    const s = sample();
    const i = s.linkTypes.findIndex((l) => l.from === "Order" && l.name === "placed_by");
    s.linkTypes[i] = { ...s.linkTypes[i], inverseName: "Customer orders" };
    expect(refusal(s)).toBe(
      `The link Order.placed_by: Name, read from the To side must be ${MEMBER_NAME_RULE}`,
    );
  });

  it("says a label is over its cap, by the label the editor shows", () => {
    const s = sample();
    const t = s.objectTypes.find((x) => x.name === "Order")!;
    t.label = "x".repeat(SPEC_MAX.label + 1);
    expect(refusal(s)).toBe(`The type Order: Label is longer than ${SPEC_MAX.label} characters`);
  });

  it("names a property by its type and name", () => {
    const s = sample();
    const t = s.objectTypes.find((x) => x.name === "Order")!;
    t.properties[0] = { ...t.properties[0], description: "x".repeat(SPEC_MAX.description + 1) };
    expect(refusal(s)).toBe(
      `The property Order.${t.properties[0].name}: Description is longer than ${SPEC_MAX.description} characters`,
    );
  });

  it("says an emptied metric expression is empty", () => {
    const s = sample();
    const t = s.objectTypes.find((x) => x.name === "Customer")!;
    t.metrics[0] = { ...t.metrics[0], expression: "" };
    expect(refusal(s)).toBe("The metric Customer.customer_count: Expression is empty");
  });

  it("says a key holds at most eight properties", () => {
    const s = sample();
    const t = s.objectTypes.find((x) => x.name === "Order")!;
    t.primaryKey = Array.from({ length: SPEC_MAX.keyParts + 1 }, (_, n) => `k${n}`);
    expect(refusal(s)).toBe(`The type Order: Key is at most ${SPEC_MAX.keyParts} properties`);
  });

  it("names a rule by its name and the field by the dialog's label", () => {
    const s = sample();
    s.rules[0] = { ...s.rules[0], statement: "" };
    expect(refusal(s)).toBe("The rule “Order totals are not negative”: In words is empty");
  });

  it("names the ontology's own fields without a path", () => {
    const s = { ...sample(), name: "" };
    expect(refusal(s)).toBe("The ontology's name is empty");
  });

  it("says where an unnamed item is by its place in the list", () => {
    expect(specIssuePlace({ linkTypes: [{}, { name: "" }] }, ["linkTypes", 1, "label"])).toEqual({
      where: "link 2",
      field: "Label",
    });
  });

  it("puts the words in the Problems list and keeps the path for placing them", () => {
    const s = sample();
    s.objectTypes[0] = { ...s.objectTypes[0], domain: "x".repeat(SPEC_MAX.domain + 1) };
    const { spec, result } = parseAndValidate(s);
    expect(spec).toBeNull();
    expect(result.issues[0].path).toBe("objectTypes.0.domain");
    expect(result.issues[0].message).toBe(
      `The type ${s.objectTypes[0].name}: Domain is longer than ${SPEC_MAX.domain} characters`,
    );
  });
});

describe("the caps the editors use are the schema's", () => {
  it.each([
    ["label", SPEC_MAX.label],
    ["description", SPEC_MAX.description],
    ["domain", SPEC_MAX.domain],
    ["aiInstructions", SPEC_MAX.description],
  ] as const)("a type's %s keeps %i characters and refuses one more", (field, max) => {
    const s = sample();
    (s.objectTypes[0] as Record<string, unknown>)[field] = "x".repeat(max);
    expect(ontologySpecSchema.safeParse(s).success).toBe(true);
    (s.objectTypes[0] as Record<string, unknown>)[field] = "x".repeat(max + 1);
    expect(ontologySpecSchema.safeParse(s).success).toBe(false);
  });

  it("a link sentence keeps its cap and refuses one more", () => {
    const s = sample();
    s.linkTypes[0].verbalization = "x".repeat(SPEC_MAX.verbalization);
    expect(ontologySpecSchema.safeParse(s).success).toBe(true);
    s.linkTypes[0].verbalization = "x".repeat(SPEC_MAX.verbalization + 1);
    expect(ontologySpecSchema.safeParse(s).success).toBe(false);
  });
});

describe("the editors stop at what the save refuses", () => {
  const modelEditors = read("src/components/ontology/ModelEditors.tsx");
  const typeEditor = read("src/components/ontology/TypeEditor.tsx");
  const rules = read("src/components/ontology/RulesTab.tsx");
  const actions = read("src/components/ontology/ActionsTab.tsx");

  it("checks the To-side link name when the field is left, not on every keystroke", () => {
    expect(modelEditors).toContain("onChange={(e) => setInverseDraft(e.target.value)}");
    expect(modelEditors).toContain("onBlur={commitInverse}");
    expect(modelEditors).not.toContain("update({ inverseName: e.target.value || undefined })");
    expect(modelEditors).toMatch(/if \(n && !MEMBER_NAME\.test\(n\)\)/);
  });

  it("checks an interface property's name when the field is left", () => {
    expect(modelEditors).toContain("<MemberNameInput");
    expect(modelEditors).not.toContain("j === idx ? { ...q, name: e.target.value } : q");
  });

  it("caps every free-text field at the schema's number", () => {
    for (const cap of [
      "SPEC_MAX.label",
      "SPEC_MAX.description",
      "SPEC_MAX.domain",
      "SPEC_MAX.expression",
    ])
      expect(typeEditor).toContain(`maxLength={${cap}}`);
    for (const cap of ["SPEC_MAX.verbalization", "SPEC_MAX.pattern", "SPEC_MAX.unit"])
      expect(modelEditors).toContain(`maxLength={${cap}}`);
    for (const cap of ["SPEC_MAX.ruleName", "SPEC_MAX.statement", "SPEC_MAX.expression"])
      expect(rules).toContain(`maxLength={${cap}}`);
    for (const cap of ["SPEC_MAX.label", "SPEC_MAX.expression", "SPEC_MAX.actionDescription"])
      expect(actions).toContain(`maxLength={${cap}}`);
  });

  it("refuses a ninth key property before it reaches the save", () => {
    expect(typeEditor).toContain("t.primaryKey.length >= SPEC_MAX.keyParts");
  });
});

describe("the save says it in words, and a failed save is tried again", () => {
  const fns = read("src/utils/ontology.functions.ts");
  const page = read("src/routes/_authenticated/ontology_.$ontologyId.tsx");
  const ossie = read("src/lib/ontology/ossie.ts");

  it("words every server refusal: save, create and propose", () => {
    expect(fns).not.toMatch(/path\.join\("\."\)/);
    expect(fns.match(/specIssueInWords\(data\.spec, i\)/g)?.length).toBe(3);
    expect(ossie).toContain("specIssueInWords(spec, i)");
  });

  it("checks the draft in the browser before sending it, with one toast", () => {
    expect(page).toContain("const checked = ontologySpecSchema.safeParse(next);");
    expect(page).toContain("id: SAVE_TOAST");
  });

  it("a click on Not saved saves again; only a conflict reloads", () => {
    expect(page).toMatch(/state === "error"\s*\?\s*\{ run: onSaveAgain/);
    expect(page).toContain("Changes not saved here are dropped.");
  });
});

describe("a rule keeps only what its kind reads", () => {
  // The dialog opens on "Condition must hold" with an empty condition; picking
  // another kind kept `predicate: ""`, and the model never saved again. Found
  // on 8080: New rule → Must be filled in → country → Save rule → *Not saved:
  // rules.4.predicate — Too small: expected string to have >=1 characters*.
  const fromDialog: OntologyRule = {
    id: "rule-probe",
    name: " Every customer has a country ",
    statement: "Every customer has a country.",
    objectType: "Customer",
    kind: "required",
    property: "country",
    predicate: "",
    pattern: "",
    values: [],
    severity: "warning",
    enabled: true,
  };

  it("drops the empty condition a new rule opens with", () => {
    const r = ruleForKind(fromDialog);
    expect(r).toEqual({
      id: "rule-probe",
      name: "Every customer has a country",
      statement: "Every customer has a country.",
      objectType: "Customer",
      kind: "required",
      property: "country",
      severity: "warning",
      enabled: true,
    });
    const s = sample();
    s.rules.push(r);
    expect(ontologySpecSchema.safeParse(s).success).toBe(true);
    s.rules[s.rules.length - 1] = fromDialog;
    expect(refusal(s)).toBe(
      "The rule “ Every customer has a country ”: Condition every object meets is empty",
    );
  });

  it("keeps each kind's own fields", () => {
    expect(
      ruleForKind({ ...fromDialog, kind: "predicate", predicate: " total >= 0 " }),
    ).toMatchObject({ kind: "predicate", predicate: "total >= 0" });
    expect(ruleForKind({ ...fromDialog, kind: "range", min: 1, max: 5 })).toMatchObject({
      property: "country",
      min: 1,
      max: 5,
    });
    expect(ruleForKind({ ...fromDialog, kind: "allowed_values", values: ["a"] }).values).toEqual([
      "a",
    ]);
    const link = ruleForKind({ ...fromDialog, kind: "referential", link: "placed_by" });
    expect(link.link).toBe("placed_by");
    expect(link.property).toBeUndefined();
  });

  it("is what Save rule stores", () => {
    expect(read("src/components/ontology/RulesTab.tsx")).toContain("props.onSave(ruleForKind(r))");
  });
});
