// R687: the ontology editor's list fields (a type's Also called, a value type's
// Allowed values, an Allowed values rule) showed the parsed list joined again,
// so a comma, a new line or a space typed at the end vanished before the next
// value could be typed. The text now stays as typed while it says the same list.
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { listText, parseList, sameList, textForList } from "@/lib/listText";
import { SPEC_MAX, valueTypeSchema } from "@/lib/ontology/spec";

const read = (p: string) => readFileSync(p, "utf8");

/** Types `text` one character at a time, as the old field and the new one would show it. */
function typeInto(text: string, sep: "," | "\n", keepTyped: boolean): string {
  let shown = "";
  let list: string[] = [];
  for (const ch of text) {
    const typed = shown + ch;
    list = parseList(typed, sep);
    shown = keepTyped ? textForList(typed, list, sep) : listText(list, sep);
  }
  return shown;
}

describe("typing a list", () => {
  it("the old field lost the comma and the space before the next word", () => {
    expect(typeInto("client, account", ",", false)).toBe("clientaccount");
    expect(typeInto("placed\npaid", "\n", false)).toBe("placedpaid");
    expect(typeInto("credit note", ",", false)).toBe("creditnote");
  });

  it("keeps what is typed, and the list it says", () => {
    expect(typeInto("client, account", ",", true)).toBe("client, account");
    expect(parseList("client, account", ",")).toEqual(["client", "account"]);
    expect(typeInto("placed\npaid\n", "\n", true)).toBe("placed\npaid\n");
    expect(parseList("placed\npaid\n", "\n")).toEqual(["placed", "paid"]);
    expect(typeInto("credit note, ", ",", true)).toBe("credit note, ");
  });

  it("shows the list written out when it changed some other way", () => {
    expect(textForList("client, ", ["account"], ",")).toBe("account");
    expect(textForList("a\nb\n", [], "\n")).toBe("");
    expect(textForList("", ["x", "y"], "\n")).toBe("x\ny");
  });

  it("keeps at most max items, as the schema does", () => {
    const many = Array.from({ length: SPEC_MAX.synonyms + 5 }, (_, i) => `w${i}`).join(", ");
    expect(parseList(many, ",", SPEC_MAX.synonyms)).toHaveLength(SPEC_MAX.synonyms);
    expect(sameList(["a"], ["a"])).toBe(true);
    expect(sameList(["a"], ["a", "b"])).toBe(false);
  });

  it("the values cap is the schema's", () => {
    const base = { name: "Status", base: "string" as const };
    const ok = Array.from({ length: SPEC_MAX.values }, (_, i) => `v${i}`);
    expect(valueTypeSchema.safeParse({ ...base, enum: ok }).success).toBe(true);
    expect(valueTypeSchema.safeParse({ ...base, enum: [...ok, "one more"] }).success).toBe(false);
  });
});

describe("the editors use the list fields", () => {
  it("a type's Also called", () => {
    const src = read("src/components/ontology/TypeEditor.tsx");
    expect(src).toMatch(/<CommaListInput\s+aria-label="Also called"/);
    expect(src).toContain("max={SPEC_MAX.synonyms}");
  });

  it("a value type's and a rule's Allowed values", () => {
    for (const f of [
      "src/components/ontology/ModelEditors.tsx",
      "src/components/ontology/RulesTab.tsx",
    ]) {
      const src = read(f);
      expect(src).toMatch(/<LineListTextarea\s+aria-label="Allowed values"/);
      expect(src).toContain("max={SPEC_MAX.values}");
      expect(src).not.toMatch(/value=\{\([a-z]\.(enum|values) \?\? \[\]\)\.join/);
    }
  });

  it("no ontology field shows a parsed list joined again", () => {
    for (const f of [
      "src/components/ontology/TypeEditor.tsx",
      "src/components/ontology/ModelEditors.tsx",
      "src/components/ontology/RulesTab.tsx",
      "src/components/ontology/ActionsTab.tsx",
      "src/components/ontology/ActionDialog.tsx",
    ]) {
      expect(read(f)).not.toMatch(/value=\{\([^)]*\?\? \[\]\)\.join\(/);
    }
  });
});

// R689: the same field in six more places: a swarm component's select options,
// a swarm form field's options, the n8n tool's allowed workflow IDs, an ETL
// rule's allowed values, a SQL model's accepted-values test and a sheet's
// conditional-format Applies to.
describe("every list typed as text keeps what is typed", () => {
  /** An input whose value is a list joined again and whose change splits, trims and drops empties. */
  function rejoinedLists(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith(".tsx")) {
          const src = read(full);
          for (const m of src.matchAll(/value=\{\(?[\w.]+(?: \?\? \[\])?\)?\.join\(/g)) {
            const next = src.slice(m.index!, m.index! + 700);
            if (/\.split\(/.test(next) && /\.filter\(Boolean\)/.test(next))
              out.push(`${full}:${src.slice(0, m.index!).split("\n").length}`);
          }
        }
      }
    };
    walk("src/components");
    walk("src/routes");
    return out;
  }

  it("none is left", () => {
    expect(rejoinedLists()).toEqual([]);
  });

  it("the six fields use the list field", () => {
    for (const [f, prop] of [
      ["src/components/swarms/ComponentLibraryDialog.tsx", "list={p.options ?? NO_ITEMS}"],
      ["src/components/swarms/NodeInspector.tsx", "list={f.options ?? NO_ITEMS}"],
      ["src/components/swarms/NodeInspector.tsx", "list={tc.n8n_workflow_ids ?? NO_ITEMS}"],
      ["src/routes/_authenticated/etl.tsx", "list={r.values ?? NO_ITEMS}"],
      ["src/routes/_authenticated/sql-models.tsx", "list={t.values ?? NO_ITEMS}"],
      ["src/components/sheets/CondFormatMenu.tsx", "list={cf.ranges}"],
    ] as const) {
      const src = read(f);
      expect(src, f).toContain("<CommaListInput");
      expect(src, f).toContain(prop);
    }
  });

  it("a range is upper-cased as it is parsed, and what was typed stays", () => {
    const upper = (s: string) => s.toUpperCase();
    expect(parseList("a1:b5, c2", ",", undefined, upper)).toEqual(["A1:B5", "C2"]);
    expect(textForList("a1:b5, ", ["A1:B5"], ",", undefined, upper)).toBe("a1:b5, ");
    expect(read("src/components/sheets/CondFormatMenu.tsx")).toContain("normalize={upperRange}");
  });
});
