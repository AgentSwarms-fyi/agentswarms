// Every form control in the app says what it is (R619).
//
// FOUND writing the paginated report tutorial: the report designer's own words
// sat beside its inputs as a <Label> that named nothing, so a screen reader
// read the heading's text box, a spacer's height, the page size and Max rows
// as "edit text" or "combo box", and a tutorial could not say "type in the
// Heading text box" about a box with no name to find. A scan of the whole app
// then found 749 such controls in 120 files: 449 with their label printed right
// beside them, and 300 whose name had to be chosen.
//
// Parsed with the TypeScript compiler. A control is named when it carries
// aria-label or aria-labelledby, when its id is the htmlFor of a label in the
// same file, or when it sits inside a <label> (or <Label>, which renders one),
// which names what it wraps. A spread may carry the name, so it is left alone.
// The shared primitives in src/components/ui pass names through and are not
// themselves uses.
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const CONTROLS = new Set([
  "Input",
  "Textarea",
  "SelectTrigger",
  "Checkbox",
  "Switch",
  "RadioGroupItem",
  "Slider",
  "input",
  "textarea",
  "select",
  // Draws its own text area; its name comes in as an extension (editorName).
  "CodeMirror",
  // A list typed as text (components/ListFields.tsx, R689): an Input or a
  // Textarea under another name.
  "CommaListInput",
  "LineListTextarea",
]);
// Not controls a person names: hidden, buttons by another name, and file pickers,
// which open from a named button.
const UNNAMED_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "file"]);
const WRAPPING_LABELS = new Set(["label", "Label", "FormLabel"]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return path === join("src", "components", "ui") ? [] : tsxFiles(path);
    return name.endsWith(".tsx") ? [path] : [];
  });
}

function attr(sf: ts.SourceFile, el: ts.JsxOpeningLikeElement, name: string) {
  return el.attributes.properties.find(
    (a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText(sf) === name,
  );
}

/** An attribute's value as written: the string, or the expression's source. */
function valueOf(sf: ts.SourceFile, a: ts.JsxAttribute | undefined): string | null {
  const init = a?.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression) {
    const e = init.expression;
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    return `{${e.getText(sf)}}`;
  }
  return null;
}

/**
 * Where a control's spread props come from. A plain identifier is the caller's
 * props passed on (`{...rest}`): the component is a wrapper, and each place
 * that uses it must name it. react-dropzone's getInputProps() is its hidden
 * file input. Anything else (`{...edit.inputProps}`) is the component's own
 * state, which carries no name, so the control must still be named.
 *
 * FOUND on 8080 after the first pass: the budget page's AmountInput passed
 * {...rest} to its Input, so the scan skipped it, and the cap's box had no
 * name while every Input in the file passed.
 */
function spreadOf(sf: ts.SourceFile, el: ts.JsxOpeningLikeElement) {
  const spreads = el.attributes.properties.filter(ts.isJsxSpreadAttribute);
  if (!spreads.length) return null;
  if (spreads.some((s) => ts.isIdentifier(s.expression))) return "caller";
  if (spreads.some((s) => s.expression.getText(sf).includes("getInputProps("))) return "file-drop";
  return "own";
}

/** The component a node is drawn by: the nearest named function, or const holding one. */
function ownerName(n: ts.Node): string | null {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if (
      ts.isVariableDeclaration(p) &&
      ts.isIdentifier(p.name) &&
      p.initializer &&
      (ts.isArrowFunction(p.initializer) ||
        ts.isFunctionExpression(p.initializer) ||
        ts.isCallExpression(p.initializer))
    )
      return p.name.text;
  }
  return null;
}

function parse(file: string) {
  return ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function jsxElements(sf: ts.SourceFile) {
  const out: { el: ts.JsxOpeningLikeElement; tag: string; inLabel: boolean }[] = [];
  const visit = (n: ts.Node, inLabel: boolean) => {
    const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    const tag = el?.tagName.getText(sf) ?? "";
    if (el) out.push({ el, tag, inLabel });
    ts.forEachChild(n, (c) => visit(c, inLabel || WRAPPING_LABELS.has(tag)));
  };
  visit(sf, false);
  return out;
}

/** Every control, or wrapper of one, in these files that nothing names. */
function unnamedControls(files: string[]): string[] {
  const parsed = files.map((file) => ({ file, sf: parse(file) }));

  // First pass: the components that hand their props on to a control.
  const wrappers = new Set<string>();
  for (const { sf } of parsed)
    for (const { el, tag } of jsxElements(sf))
      if (CONTROLS.has(tag) && spreadOf(sf, el) === "caller") {
        const owner = ownerName(el);
        if (owner) wrappers.add(owner);
      }

  const out: string[] = [];
  for (const { file, sf } of parsed) {
    const labelled = new Set<string>();
    const collect = (n: ts.Node) => {
      if (ts.isJsxAttribute(n) && n.name.getText(sf) === "htmlFor") {
        const v = valueOf(sf, n);
        if (v) labelled.add(v);
      }
      ts.forEachChild(n, collect);
    };
    collect(sf);

    for (const { el, tag, inLabel } of jsxElements(sf)) {
      if (inLabel || !(CONTROLS.has(tag) || wrappers.has(tag))) continue;
      const type = valueOf(sf, attr(sf, el, "type"));
      const skip = tag === "input" && type !== null && UNNAMED_INPUT_TYPES.has(type);
      const ariaLabel = valueOf(sf, attr(sf, el, "aria-label"));
      const id = valueOf(sf, attr(sf, el, "id"));
      const named =
        (ariaLabel !== null && ariaLabel.trim() !== "") ||
        attr(sf, el, "aria-labelledby") !== undefined ||
        (id !== null && labelled.has(id)) ||
        (tag === "CodeMirror" &&
          (valueOf(sf, attr(sf, el, "extensions")) ?? "").includes("editorName("));
      const spread = spreadOf(sf, el);
      if (!skip && !named && (spread === null || spread === "own")) {
        const line = sf.getLineAndCharacterOfPosition(el.getStart(sf)).line + 1;
        out.push(`${file.split("\\").join("/")}:${line} <${tag}>`);
      }
    }
  }
  return out;
}

describe("form controls, app-wide", () => {
  // Reads every page and component in the app: seconds alone, several times
  // that under the whole suite. A minute, as the other app-wide sweeps have.
  it("each have a name a screen reader can say", { timeout: 60_000 }, () => {
    const files = tsxFiles("src");
    expect(files.length).toBeGreaterThan(300);
    expect(unnamedControls(files)).toEqual([]);
  });

  it("the scan finds an unnamed control and passes each way of naming one", () => {
    // Guard the guard: a parser change that saw nothing would pass the test above.
    const probe = "tests/unit/.formControlNames.probe.tsx";
    writeFileSync(
      probe,
      `const Amount = ({ ...rest }: { min?: number }) => <Input type="number" {...rest} />;
      export const A = ({ p, edit }: { p: object; edit: { inputProps: object } }) => (
        <div>
          <Input value="" placeholder="Search" />
          <Input aria-label="" value="" />
          <Select><SelectTrigger><SelectValue /></SelectTrigger></Select>
          <label><Checkbox /> On</label>
          <Label>Size <Input value="" /></Label>
          <Switch aria-label="Sync" />
          <Label htmlFor="rows">Rows</Label><Input id="rows" />
          <Input id="orphan" />
          <Textarea aria-labelledby="t" />
          <Input {...p} />
          <Input {...edit.inputProps} />
          <input {...(getInputProps() as object)} />
          <Amount min={1} />
          <Amount aria-label="Cap" />
          <input type="hidden" />
          <input type="file" className="hidden" />
          <CodeMirror value="" extensions={[python()]} />
          <CodeMirror value="" extensions={[python(), editorName("Code")]} />
          <select><option>a</option></select>
        </div>
      );`,
    );
    try {
      const found = unnamedControls([probe]).map((f) => f.replace(/^.*:(\d+) /, ""));
      expect(found).toEqual([
        "<Input>",
        "<Input>",
        "<SelectTrigger>",
        "<Input>",
        "<Input>",
        "<Amount>",
        "<CodeMirror>",
        "<select>",
      ]);
    } finally {
      unlinkSync(probe);
    }
  });

  // A field drawn once per row with one fixed name reads as the same field
  // over and over: five "Property name" boxes, five "Type" lists. Each says
  // its row ("Type (row 3)") or the thing the row is ("Provider for Web
  // search"). Found on 8080 in the data prep aggregate step, then 33 more by
  // this scan.
  // Reads every page and component in the app, as the test above does: seconds
  // alone, past 20 s once under the whole suite. A minute, as the other sweeps have.
  it("drawn once per row, say which row", { timeout: 60_000 }, () => {
    const found = fixedNamesInLoops(tsxFiles("src"));
    // Each of these is drawn for one row at a time: the run that is expanded,
    // the view whose training-set form is open, a setting only one tool has.
    expect(found.sort()).toEqual(
      [
        "src/components/ml/ExperimentsPanel.tsx <select> Model to register into",
        "src/components/ml/FeatureViewsPanel.tsx <Input> As of (its time column)",
        "src/components/ml/FeatureViewsPanel.tsx <Input> Max feature age (days)",
        "src/components/ml/FeatureViewsPanel.tsx <Input> Write to",
        "src/components/swarms/NodeInspector.tsx <CommaListInput> Allowed workflow IDs (optional)",
      ].sort(),
    );
  });
});

/** Controls inside a .map() callback whose aria-label is the same text every time. */
function fixedNamesInLoops(files: string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const sf = parse(file);
    const visit = (n: ts.Node, inLoop: boolean) => {
      const loop =
        inLoop ||
        (ts.isCallExpression(n) &&
          ts.isPropertyAccessExpression(n.expression) &&
          n.expression.name.text === "map");
      const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
      const tag = el?.tagName.getText(sf) ?? "";
      if (el && loop && CONTROLS.has(tag)) {
        const init = attr(sf, el, "aria-label")?.initializer;
        const fixed =
          init &&
          (ts.isStringLiteral(init) ||
            (ts.isJsxExpression(init) &&
              init.expression &&
              (ts.isStringLiteral(init.expression) ||
                ts.isNoSubstitutionTemplateLiteral(init.expression))));
        if (fixed)
          out.push(
            `${file.split("\\").join("/")} <${tag}> ${valueOf(sf, attr(sf, el, "aria-label"))}`,
          );
      }
      ts.forEachChild(n, (c) => visit(c, loop));
    };
    visit(sf, false);
  }
  return out;
}

describe("the report designer's controls", () => {
  it("are named by the words beside them, so a tutorial can point at them", () => {
    const designer = readFileSync("src/routes/_authenticated/bi_.report.$reportId.tsx", "utf8");
    for (const name of [
      "Report name",
      "Heading text",
      "Heading level",
      "Spacer height (pt)",
      "Chart height (pt)",
      "Max rows (blank = every row)",
      "Size",
      "Orientation",
      "Margin (pt)",
    ])
      expect(designer).toContain(`aria-label="${name}"`);
    expect(readFileSync("src/components/bi/ReportsTab.tsx", "utf8")).toContain('aria-label="Name"');
  });

  // Seen on 8080: the preview's picture and barcode blocks were buttons with
  // no name, a table block's name was its every cell, and the list's five
  // "Move up" buttons could not be told apart.
  it("name each block, and the buttons that act on one say which", async () => {
    const { blockName } = await import("@/lib/biReports");
    expect(
      blockName({
        id: "a",
        kind: "image",
        src: "https://x.test/l.png",
        height: 40,
        alt: "R508 Supply logo",
      }),
    ).toBe("Picture · R508 Supply logo");
    expect(
      blockName({ id: "b", kind: "barcode", format: "code128", value: "{{order_id}}", height: 40 }),
    ).toBe("Barcode · {{order_id}}");
    expect(
      blockName({ id: "q", kind: "barcode", format: "qr", value: "{{order_id}}", height: 60 }),
    ).toBe("QR code · {{order_id}}");
    expect(
      blockName({ id: "c", kind: "heading", text: "Quarterly sales by region, every month" }),
    ).toBe("Heading · Quarterly sales by reg");
    expect(blockName({ id: "d", kind: "pagebreak" })).toBe("Page break");

    const designer = readFileSync("src/routes/_authenticated/bi_.report.$reportId.tsx", "utf8");
    for (const label of [
      "`Move ${blockName(b)} up`",
      "`Move ${blockName(b)} down`",
      "`Delete ${blockName(b)}`",
    ])
      expect(designer).toContain(`aria-label={${label}}`);
    expect(readFileSync("src/components/bi/ReportPagePreview.tsx", "utf8")).toContain(
      "aria-label={onSelect ? blockName(block) : undefined}",
    );
  });
});
