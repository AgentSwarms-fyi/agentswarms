// A hint that sends you to a page names one the menu has (R628).
//
// An agent's SQL tool, with no tables yet, said "Upload a CSV in Data & SQL
// Agents". The menu has had no page by that name since the page became the
// Data Catalog; the upload is its Workbench's Upload data. The SQL tool told
// the model the same thing, so the agent sent people there too. The BI
// editor's AI pane, its Ontology tab, Generate dashboard and Generate report
// with AI said "upload data
// on the Data & SQL page", the warehouse list "available on the Data & SQL
// page", three knowledge hints "the Knowledge page" (Knowledge Base).
//
// The rule, over the words the app shows (string literals, template text, JSX
// text; never comments): "on / in / from / to / under the X page" names X as
// the menu does (lib/appNav.ts). A docs page may also name a docs page as the
// docs menu does. A name the menu says a page USED to have (its `formerly`,
// which search still finds) is never shown by the app; the docs may say what
// a page was called.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const GENERATED = new Set([
  "src/components/docs/docsIndex.ts",
  "src/utils/assistant/docsText.server.ts",
  "src/routeTree.gen.ts",
]);
const PAGE_REF =
  /\b(?:on|in|from|to|under|open|Open) (?:the )?((?:[A-Z][\w&’'.-]*)(?: (?:[A-Z&][\w&’'.-]*))*) page\b/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const quoted = (src: string, key: "title" | "label" | "formerly") =>
  [...src.matchAll(new RegExp(`\\b${key}: "([^"]+)"`, "g"))].map((m) => m[1]);

const APP_NAV = readFileSync(join(ROOT, "src/lib/appNav.ts"), "utf8");
const DOCS_NAV = readFileSync(join(ROOT, "src/components/docs/docsNav.ts"), "utf8");
export const MENU_PAGES = new Set(quoted(APP_NAV, "title"));
export const DOCS_PAGES = new Set(quoted(DOCS_NAV, "label"));
export const FORMER_NAMES = quoted(APP_NAV, "formerly");

/** The menu itself, which records what each page used to be called. */
const RECORDS_FORMER = "src/lib/appNav.ts";

type Shown = { text: string; line: number; inner: string[] };
const words = (t: string) =>
  t
    .replace(/&amp;/g, "&")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");

/**
 * Each run of words the file shows, with the line it starts on. An element's
 * `inner` holds its child elements' words, which are reported on their own.
 */
function shownText(file: string, src: string): Shown[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: Shown[] = [];
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const jsxText = (el: ts.JsxElement): string => {
    let t = "";
    for (const c of el.children) {
      if (ts.isJsxText(c)) t += c.text;
      else if (ts.isJsxExpression(c) && c.expression && ts.isStringLiteralLike(c.expression))
        t += c.expression.text;
      else if (ts.isJsxElement(c)) t += jsxText(c);
      else t += " ";
    }
    return t;
  };
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n)) out.push({ text: n.text, line: lineOf(n), inner: [] });
    else if (ts.isTemplateExpression(n)) {
      out.push({ text: n.head.text, line: lineOf(n), inner: [] });
      for (const s of n.templateSpans)
        out.push({ text: s.literal.text, line: lineOf(s), inner: [] });
    } else if (ts.isJsxElement(n)) {
      // The element's words joined, so a name split across a <span> or a
      // <strong> is read whole. A name wholly inside a child element is that
      // child's to report, so the elements around it do not repeat it.
      const inner = n.children.filter(ts.isJsxElement).map((c) => words(jsxText(c)));
      out.push({ text: words(jsxText(n)), line: lineOf(n), inner });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** "line: what is wrong" for each page name the menus do not have. */
export function strayPageNames(file: string, src = readFileSync(file, "utf8")): string[] {
  const rel = file.replace(/\\/g, "/");
  const docs = /(^|\/)routes\/docs[._]/.test(rel);
  // Most files name no page at all: skip them before parsing.
  const flat = words(src);
  if (!/ page\b/.test(flat) && !FORMER_NAMES.some((old) => flat.includes(old))) return [];
  const found = new Set<string>();
  for (const { text, line, inner } of shownText(file, src)) {
    const own = (phrase: string) => !inner.some((t) => t.includes(phrase));
    for (const m of text.matchAll(PAGE_REF)) {
      const name = m[1];
      if (MENU_PAGES.has(name) || (docs && DOCS_PAGES.has(name)) || !own(m[0])) continue;
      found.add(`${line}: "the ${name} page" is not a page in the menu`);
    }
    if (docs || rel.endsWith(RECORDS_FORMER)) continue;
    for (const old of FORMER_NAMES) {
      const at = new RegExp(`(^|[^\\w])${old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w]|$)`);
      if (at.test(text) && own(old))
        found.add(`${line}: "${old}" is what a page used to be called`);
    }
  }
  return [...found];
}

describe("a hint that sends you to a page names one the menu has", () => {
  it("reads the menus it checks against", () => {
    expect(MENU_PAGES.size).toBeGreaterThan(40);
    expect(MENU_PAGES.has("Data Catalog")).toBe(true);
    expect(MENU_PAGES.has("Knowledge Base")).toBe(true);
    expect(DOCS_PAGES.has("Training")).toBe(true);
    // The Data Catalog was "Data & SQL"; search finds it by that, the app never shows it.
    expect(FORMER_NAMES).toContain("Data & SQL");
  });

  it("finds no page by a name the menu does not have, across the app and the docs", () => {
    const stray: string[] = [];
    for (const file of sourceFiles(join(ROOT, "src"))) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      if (GENERATED.has(rel)) continue;
      for (const s of strayPageNames(rel, readFileSync(file, "utf8"))) stray.push(`${rel}:${s}`);
    }
    expect(stray).toEqual([]);
  }, 60_000);

  it("reads the words, not the comments, and a name split across elements", () => {
    const src = [
      `// upload data on the Data & SQL page first`,
      `const a = "No local datasets — upload data on the Data & SQL page first.";`,
      `const b = <p>No tables yet. Upload a CSV in <span>Data &amp; SQL Agents</span>.</p>;`,
      `const c = "Open it on the Lakehouse page.";`,
      "const d = `create one on the Knowledge page ${x}`;",
      `const e = "upload data on the Data Catalog page first.";`,
    ].join("\n");
    expect(strayPageNames("src/components/x.tsx", src)).toEqual([
      `2: "the Data & SQL page" is not a page in the menu`,
      `2: "Data & SQL" is what a page used to be called`,
      `3: "Data & SQL" is what a page used to be called`,
      `5: "the Knowledge page" is not a page in the menu`,
    ]);
  });

  it("lets the docs name a docs page, and say what a page used to be called", () => {
    const src = [
      `const a = <P>See A search across several sandboxes on the Training page.</P>;`,
      `const b = <P>The AI Model Catalog was called the Model Registry.</P>;`,
    ].join("\n");
    expect(strayPageNames("src/routes/docs.ml_.operations.tsx", src)).toEqual([]);
    expect(strayPageNames("src/components/x.tsx", src)).toEqual([
      `1: "the Training page" is not a page in the menu`,
      `2: "Model Registry" is what a page used to be called`,
    ]);
  });
});
