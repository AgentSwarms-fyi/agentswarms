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
// R629: the same look made by a class instead of a variant. The Data Catalog's
// Catalog / Workbench switch was a plain <button> whose class followed the
// open view; the scan read only `variant`, so it passed. Reading classes too
// found 64 more: lists where the picked row is tinted (agent versions, ML
// experiments, evaluation datasets and runs, an ontology's elements, SQL
// models), filters and one-of-a-set cards (Catalog's sources, the ML Models
// page's tasks, Analytics' presets, a new ML model's goal and task, ETL's
// mode and template, a monitor's kind), wizard steps, dashboard page tabs.
//
// The rule: a control you press whose look depends on a condition says that
// condition out loud — aria-pressed for an on/off or one of a set,
// aria-expanded for one that shows or hides something, aria-current for the
// current step, page or place. A menu or popover trigger (the child of a
// `…Trigger asChild`) is exempt: the menu library already says whether it is
// open, and what is chosen is read inside it. So is a control whose words
// change on the same condition ("Insert into dashboard" becoming "Insert
// again"), in its children or in the name it is given (aria-label, title).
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

const flat = (t: string) => t.replace(/\s+/g, " ");

/** Lines of pressable controls whose look follows a condition nobody is told. */
export function silentStates(file: string, src = readFileSync(file, "utf8")): number[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const strip = (e: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(e) ? strip(e.expression) : e;
  /** The conditions a look depends on: `a ? b : c`, `a && "class"`, inside cn(…) or `${…}`. */
  const conditions = (e: ts.Expression | undefined, out: string[] = []): string[] => {
    if (!e) return out;
    const x = strip(e);
    if (ts.isConditionalExpression(x)) out.push(x.condition.getText(sf));
    else if (
      ts.isBinaryExpression(x) &&
      x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      ts.isStringLiteralLike(strip(x.right))
    )
      out.push(x.left.getText(sf));
    else if (ts.isTemplateExpression(x))
      for (const span of x.templateSpans) conditions(span.expression, out);
    else if (ts.isCallExpression(x) && /^(cn|clsx|cx)$/.test(x.expression.getText(sf)))
      for (const a of x.arguments) conditions(a, out);
    return out;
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
      const expr = (name: string) => {
        const init = byName.get(name)?.initializer;
        return init && ts.isJsxExpression(init) ? init.expression : undefined;
      };
      // A `variant` that is a ternary (R627), or a class that follows a condition (R629).
      const variant = expr("variant");
      const conds = [
        ...(variant && ts.isConditionalExpression(strip(variant)) ? conditions(variant) : []),
        ...conditions(expr("className")),
      ].map(flat);
      // The words change on the same condition, so they say it: the children,
      // or the name the control is given.
      const words = [
        ts.isJsxElement(n) ? n.children.map((c) => c.getText(sf)).join("") : "",
        byName.get("aria-label")?.initializer?.getText(sf) ?? "",
        byName.get("title")?.initializer?.getText(sf) ?? "",
      ]
        .map(flat)
        .join(" | ");
      const wordsFollow = conds.some((c) => words.includes(`${c} ?`) || words.includes(`${c} &&`));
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
      if (conds.length > 0 && pressed && !says && !spread && !trigger && !wordsFollow)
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
        "or aria-current (the current step, page or place):\n  " +
        offenders.join("\n  "),
    ).toEqual([]);
  }, 60_000);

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

  it("reads a class that follows a condition the same way (R629)", () => {
    const src = [
      "export const X = () => (<>",
      '<button onClick={f} className={view === v ? "bg-background" : "text-muted"}>Tab</button>',
      '<button onClick={f} className={cn("px-2", picked && "bg-primary/10")}>Row</button>',
      '<button onClick={f} className={`px-2 ${on ? "border-primary" : ""}`}>Chip</button>',
      '<button onClick={f} aria-pressed={on} className={cn("px-2", on && "bg-primary/10")}>Ok</button>',
      '<button onClick={f} className={cn("px-2", busy ? "opacity-50" : "")}',
      '  title={busy ? "Saving…" : "Save"}>Save</button>',
      '<button onClick={f} className={cn("px-2", sel === null ? "font-medium" : "")}>',
      '  <span className="sr-only">{sel === null ? "Shown: " : ""}</span>Canvas</button>',
      '<button className={on ? "a" : "b"}>Not pressed</button>',
      "</>);",
    ].join("\n");
    expect(silentStates("x.tsx", src)).toEqual([2, 3, 4]);
  });

  it("keeps its emphasis list honest: each file listed still has the shape", () => {
    for (const f of Object.keys(EMPHASIS))
      expect(silentStates(join(ROOT, f)).length, f).toBeGreaterThan(0);
  });
});
