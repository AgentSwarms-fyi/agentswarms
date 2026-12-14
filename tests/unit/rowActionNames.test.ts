// A link or button drawn once per row says which row (R621).
//
// FOUND checking R619 on 8080: MCP Builder's list of servers had nine links
// all named "Open". A screen reader's list of links read "Open, Open, Open",
// and speech control, told "click Open", could not tell which. A scan of the
// source then found 181 more drawn once per row under one fixed name: Revoke
// on every key, Restore on every version, Delete on every document, Approve
// and Reject on every approval.
//
// Parsed with the TypeScript compiler. A link or button inside a .map()
// callback is flagged when its name is the same on every row: fixed visible
// text and no aria-label, a fixed aria-label, or (with no text) a fixed title.
//
// A ?: in the text counts as fixed when page state decides it: {busy ?
// <Loader2 /> : <Play />} is an icon on every row, and {syncing === s.id ?
// "Syncing…" : "Sync now"} says "Sync now" on every row but one. Only a ?:
// the row alone decides ({mode === "sql" ? "SQL" : "Fields"}, where mode is
// the row) gives each row its own name. FOUND on 8080 after the first pass:
// a notebook's cells still read "Run cell, Run cell, Run cell" and "Edit,
// Edit, Edit" (34 more, R621).
// Each now adds its row after the visible words ("Revoke Nightly export key",
// "Restore version 3"), so the words a sighted user sees still begin the name
// and speech control still matches them (WCAG 2.5.3, label in name).
//
// Not flagged:
//  - menu items. A row's menu opens from that row's own button, which names
//    the row, and only one menu is open at a time;
//  - a link whose text and destination are both fixed (href="/mcp",
//    to="/integrations"): the same name going to the same place is honest.
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ACTIONS = new Set(["Link", "a", "Button", "button"]);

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

/** Names a .map() callback binds for its row: its parameters and what its body declares. */
function rowBindings(fn: ts.Node): Set<string> {
  const names = new Set<string>();
  const bind = (b: ts.BindingName) => {
    if (ts.isIdentifier(b)) names.add(b.text);
    else b.elements.forEach((el) => !ts.isOmittedExpression(el) && bind(el.name));
  };
  const walk = (n: ts.Node) => {
    if (ts.isParameter(n) || ts.isVariableDeclaration(n)) bind(n.name);
    // a nested function's own names are its business; a nested .map() is scanned as its own loop
    if (n !== fn && ts.isFunctionLike(n)) return;
    ts.forEachChild(n, walk);
  };
  walk(fn);
  return names;
}

/** Does the row alone decide this condition? `mode === "sql"`, where `mode` is the
 * row, gives each row its own word. `syncing === s.id` or `open[r.id]` mixes in page
 * state: every row but one shows the same word, so the name repeats. */
function rowDecides(cond: ts.Expression, row: Set<string>): boolean {
  let mine = false;
  let other = false;
  const walk = (n: ts.Node) => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isMemberName =
        (ts.isPropertyAccessExpression(p) && p.name === n) ||
        (ts.isPropertyAssignment(p) && p.name === n);
      if (!isMemberName && n.text !== "undefined") {
        if (row.has(n.text)) mine = true;
        else other = true;
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(cond);
  return mine && !other;
}

type Text = { text: string } | null; // null: varies by row

/** The text an expression always shows, when it is built from fixed strings and icons.
 * Both sides of a ?: count when page state decides it ({busy ? <Loader2 /> : <Play />},
 * {busy ? "Saving" : "Save"}); when the row decides it, the text varies by row. */
function exprText(e: ts.Expression, sf: ts.SourceFile, row: Set<string>): Text {
  if (ts.isParenthesizedExpression(e)) return exprText(e.expression, sf, row);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { text: e.text };
  if (e.kind === ts.SyntaxKind.NullKeyword) return { text: "" };
  if (ts.isJsxSelfClosingElement(e)) return { text: "" }; // an icon: no text
  if (ts.isJsxElement(e) || ts.isJsxFragment(e)) return childrenText(e.children, sf, row);
  const branch = (cond: ts.Expression, a: Text, b: Text): Text => {
    if (!a || !b) return null;
    if (a.text === b.text) return a;
    if (rowDecides(cond, row)) return null;
    return { text: [a.text, b.text].filter(Boolean).join("/") };
  };
  if (ts.isConditionalExpression(e))
    return branch(e.condition, exprText(e.whenTrue, sf, row), exprText(e.whenFalse, sf, row));
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
    return branch(e.left, exprText(e.right, sf, row), { text: "" });
  return null;
}

function childrenText(
  children: ts.NodeArray<ts.JsxChild>,
  sf: ts.SourceFile,
  row: Set<string>,
): Text {
  let out = "";
  for (const c of children) {
    let t: Text = { text: "" };
    if (ts.isJsxText(c)) t = { text: c.getText(sf) };
    else if (ts.isJsxExpression(c)) t = c.expression ? exprText(c.expression, sf, row) : t;
    else if (ts.isJsxElement(c) || ts.isJsxFragment(c)) t = childrenText(c.children, sf, row);
    // a self-closing element is an icon: no text
    if (!t) return null;
    out += t.text;
  }
  return { text: out };
}

/** A string attribute that is the same on every row: "x", {"x"}, {`x`} with nothing
 * interpolated, or a ?: between such strings that page state decides ("Preview/Edit"). */
function literal(
  a: ts.JsxAttribute | undefined,
  sf?: ts.SourceFile,
  row: Set<string> = new Set(),
): string | null {
  const init = a?.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression && sf) {
    const t = exprText(init.expression, sf, row);
    return t && t.text ? t.text : null;
  }
  if (
    ts.isJsxExpression(init) &&
    init.expression &&
    (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))
  )
    return init.expression.text;
  return null;
}

/** The element's visible text when it is the same on every row; null when it varies. */
function fixedText(n: ts.JsxElement, sf: ts.SourceFile, row: Set<string>): string | null {
  const t = childrenText(n.children, sf, row);
  return t ? t.text.replace(/\s+/g, " ").trim() : null;
}

/** A link that goes to one fixed place whatever the row. */
function fixedDestination(sf: ts.SourceFile, el: ts.JsxOpeningLikeElement) {
  const to = literal(attr(sf, el, "to")) ?? literal(attr(sf, el, "href"));
  return (
    to !== null &&
    !attr(sf, el, "params") &&
    !attr(sf, el, "search") &&
    !attr(sf, el, "hash") &&
    !attr(sf, el, "onClick")
  );
}

/** Links and buttons inside a .map() callback whose name is the same on every row. */
function sameNameEveryRow(files: string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const sf = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    // row: the names the enclosing .map() callbacks bind; null outside any loop
    const visit = (n: ts.Node, row: Set<string> | null) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "map"
      ) {
        const fn = n.arguments[0];
        const own = fn && ts.isFunctionLike(fn) ? rowBindings(fn) : new Set<string>();
        row = new Set([...(row ?? []), ...own]);
      }
      const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
      const tag = el?.tagName.getText(sf) ?? "";
      if (el && row && ACTIONS.has(tag)) {
        const label = attr(sf, el, "aria-label");
        const spread = el.attributes.properties.some(ts.isJsxSpreadAttribute);
        let name: string | null = null;
        if (label) name = literal(label, sf, row);
        else if (!attr(sf, el, "aria-labelledby") && !spread && !attr(sf, el, "asChild")) {
          const text = ts.isJsxElement(n) ? fixedText(n, sf, row) : "";
          if (text) name = fixedDestination(sf, el) ? null : text;
          else if (text === "") name = literal(attr(sf, el, "title"), sf, row);
        }
        if (name) out.push(`${file.split("\\").join("/")} <${tag}> ${name}`);
      }
      const inner = row;
      ts.forEachChild(n, (c) => visit(c, inner));
    };
    visit(sf, null);
  }
  return out;
}

describe("links and buttons drawn once per row", () => {
  // Reads every page and component in the app: seconds alone, several times
  // that under the whole suite. A minute, as the other app-wide sweeps have.
  it("each say which row they act on", { timeout: 60_000 }, () => {
    // Each of these is drawn for one row at a time: the experiment run that
    // is expanded, the one CI snippet whose tab is open, and the one feature
    // view whose training-set form is open.
    expect(sameNameEveryRow(tsxFiles("src")).sort()).toEqual(
      [
        "src/components/ml/ExperimentsPanel.tsx <Button> Register as a version",
        "src/components/ml/ExperimentsPanel.tsx <Link> Jobs tab",
        "src/components/ml/ExperimentsPanel.tsx <Link> Open the model",
        "src/components/ml/FeatureViewsPanel.tsx <Button> Build",
        "src/components/ml/PipelineRepo.tsx <Button> Copy",
      ].sort(),
    );
  });

  it("the scan finds each fixed name and passes each way of naming a row", () => {
    // Guard the guard: a parser change that saw nothing would pass the test above.
    const probe = "tests/unit/.rowActionNames.probe.tsx";
    writeFileSync(
      probe,
      `export const A = ({ rows }: { rows: { id: string; name: string }[] }) => (
        <div>
          <Button>Not in a loop</Button>
          {rows.map((r) => (
            <div key={r.id}>
              <Button onClick={() => go(r)}><Trash2 /> Delete</Button>
              <Button aria-label="Remove" onClick={() => go(r)}><X /></Button>
              <button title="Edit" onClick={() => go(r)}><Pencil /></button>
              <Button title="Run cell" onClick={() => go(r)}>{busy ? <Loader2 /> : <Play />}</Button>
              <Button title={open[r.id] ? "Preview" : "Edit"} onClick={() => go(r)}><Pencil /></Button>
              <Button onClick={() => go(r)}>{busy ? "Saving" : "Save"}</Button>
              <Button onClick={() => go(r)}>{syncing === r.id ? "Syncing" : "Sync"}</Button>
              <Button onClick={() => go(r)}>{r.done ? <Check /> : r.name}</Button>
              <Button onClick={() => go(r)}>{r.kind === "sql" ? "SQL" : "Fields"}</Button>
              <Link to="/x/$id" params={{ id: r.id }}>Open</Link>
              <Button aria-label={\`Delete \${r.name}\`}><Trash2 /> Delete</Button>
              <Button>{r.name}</Button>
              <Button>Open {r.name}</Button>
              <a href="/mcp">/mcp</a>
              <Link to="/integrations">Connect one</Link>
              <Button asChild><Link to="/x/$id" params={{ id: r.id }}>Go</Link></Button>
              <DropdownMenuItem onClick={() => go(r)}>Delete</DropdownMenuItem>
            </div>
          ))}
        </div>
      );`,
    );
    try {
      expect(sameNameEveryRow([probe]).map((f) => f.replace(/^\S+ /, ""))).toEqual([
        "<Button> Delete",
        "<Button> Remove",
        "<button> Edit",
        "<Button> Run cell",
        "<Button> Preview/Edit",
        "<Button> Saving/Save",
        "<Button> Syncing/Sync",
        "<Link> Open",
        "<Link> Go",
      ]);
    } finally {
      unlinkSync(probe);
    }
  });
});
