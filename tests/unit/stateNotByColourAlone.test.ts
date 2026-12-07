// A choice shown by colour alone is a choice a screen reader cannot see (R627).
//
// Found in IAM's Add user dialog (R626): "Invite by email" and "Set a
// password" were two buttons, the chosen one filled in, the other outlined.
// Nothing else said which was chosen. A scan for the same shape — a control
// you press whose `variant` depends on a condition — found 29 more: the
// lakehouse's masking style and table-from-file choice, a dashboard picture's
// From URL / Upload and Contain / Cover, the BI date presets, a deployment's
// Mirror only / Send real traffic, Catalog's "personal data only" and
// "certified only", Traces' "notebooks only", the model registry's filters.
//
// The rule: a control you press whose look depends on a condition says that
// condition out loud — aria-pressed for an on/off or one of a set,
// aria-expanded for one that shows or hides something, aria-current for the
// current step. A menu or popover trigger (the child of a `…Trigger asChild`)
// is exempt: the menu library already says whether it is open, and what is
// chosen is read inside it. So is a control whose words change on the same
// condition ("Insert into dashboard" becoming "Insert again"): the words say it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** Looks that follow something other than the control's own state: emphasis, not a choice. */
const EMPHASIS: Record<string, string> = {
  "src/routes/login.tsx":
    "the single sign-on button is filled when it is the only way in, outlined beside a password form",
};
const PRESSABLE = new Set(["Button", "button", "ChipButton"]);
const SAYS_STATE = [
  "aria-pressed",
  "aria-expanded",
  "aria-selected",
  "aria-checked",
  "aria-current",
  "role",
];

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

/** Lines of pressable controls whose look follows a condition nobody is told. */
export function silentStates(file: string, src = readFileSync(file, "utf8")): number[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const conditional = (e: ts.Expression | undefined): boolean => {
    if (!e) return false;
    if (ts.isParenthesizedExpression(e)) return conditional(e.expression);
    return ts.isConditionalExpression(e);
  };
  const visit = (n: ts.Node) => {
    const opening = ts.isJsxElement(n)
      ? n.openingElement
      : ts.isJsxSelfClosingElement(n)
        ? n
        : null;
    if (opening && PRESSABLE.has(opening.tagName.getText(sf))) {
      const attrs = opening.attributes.properties.filter(ts.isJsxAttribute);
      const byName = new Map(attrs.map((a) => [a.name.getText(sf), a]));
      const variant = byName.get("variant")?.initializer;
      const looksFollow =
        !!variant && ts.isJsxExpression(variant) && conditional(variant.expression);
      // The words change on the same condition, so they say it.
      let wordsFollow = false;
      if (looksFollow && ts.isJsxElement(n) && variant && ts.isJsxExpression(variant)) {
        let e = variant.expression as ts.Expression;
        while (ts.isParenthesizedExpression(e)) e = e.expression;
        const cond = (e as ts.ConditionalExpression).condition.getText(sf);
        const body = n.children.map((c) => c.getText(sf)).join("");
        wordsFollow = body.includes(`${cond} ?`) || body.includes(`${cond} &&`);
      }
      const pressed = byName.has("onClick");
      const says = SAYS_STATE.some((k) => byName.has(k));
      const spread = opening.attributes.properties.some(ts.isJsxSpreadAttribute);
      // The child of a Radix `…Trigger asChild` takes aria-expanded from it.
      const parent = ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) ? n.parent : undefined;
      const trigger =
        !!parent &&
        ts.isJsxElement(parent) &&
        /Trigger$/.test(parent.openingElement.tagName.getText(sf)) &&
        parent.openingElement.attributes.properties.some(
          (p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "asChild",
        );
      if (looksFollow && pressed && !says && !spread && !trigger && !wordsFollow)
        lines.push(sf.getLineAndCharacterOfPosition(opening.getStart(sf)).line + 1);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lines;
}

describe("a pressed control's state is said, not only shown", () => {
  it("every control whose look follows a condition says that condition", () => {
    const offenders: string[] = [];
    for (const f of tsxFiles(join(ROOT, "src"))) {
      const rel = relative(ROOT, f).replace(/\\/g, "/");
      if (rel in EMPHASIS) continue;
      for (const line of silentStates(f)) offenders.push(`${rel}:${line}`);
    }
    expect(
      offenders,
      "give these aria-pressed (on/off, one of a set), aria-expanded (shows or hides something) " +
        "or aria-current (the current step):\n  " +
        offenders.join("\n  "),
    ).toEqual([]);
  });

  it("finds the shape it is looking for, and leaves the ones that are fine", () => {
    const src = [
      'import { Button } from "@/components/ui/button";',
      "export const X = () => (<>",
      '<Button variant={m === "a" ? "default" : "outline"} onClick={() => set("a")}>A</Button>',
      '<Button variant={m === "a" ? "default" : "outline"} aria-pressed={m === "a"} onClick={f}>A</Button>',
      '<Button variant="outline" onClick={f}>Plain</Button>',
      '<Button variant={(on ? "default" : "ghost")} onClick={f}>Paren</Button>',
      '<PopoverTrigger asChild><Button variant={on ? "secondary" : "outline"} onClick={f}>T</Button></PopoverTrigger>',
      '<ChipButton variant={on ? "default" : "outline"} onClick={f}>Chip</ChipButton>',
      '<Button variant={done ? "secondary" : "default"} onClick={f}>{done ? "Again" : "Insert"}</Button>',
      "</>);",
    ].join("\n");
    expect(silentStates("x.tsx", src)).toEqual([3, 6, 8]);
  });

  it("keeps its emphasis list honest: each file listed still has the shape", () => {
    for (const f of Object.keys(EMPHASIS))
      expect(silentStates(join(ROOT, f)).length, f).toBeGreaterThan(0);
  });
});

describe("a badge you press is a button", () => {
  it("ChipButton renders a real button, so the keyboard reaches it", () => {
    const badge = readFileSync(join(ROOT, "src/components/ui/badge.tsx"), "utf8");
    expect(badge).toMatch(/function ChipButton[\s\S]*?<button\s+type=\{type\}/);
  });
});
