// A control that appears only under the pointer is a control the keyboard
// works blind.
//
// `opacity-0 group-hover:opacity-100` hides a button until the mouse is over
// its row. Tab still reaches it — opacity does not take anything out of the
// tab order — so a keyboard user lands on a button they cannot see, and
// presses it. FOUND on 8080 (R608): Tab from the Lakehouse search box focused
// the analytics schema's "New table", then its "Drop schema", each with
// :focus-visible true and the row's actions at computed opacity "0". The same
// pattern sat on 24 more controls: delete buttons on datasets, folders,
// dashboard pages, notebooks, chats, MCP servers and query history; a notebook
// cell's whole toolbar; a chat message's copy and edit. A touch screen, with
// no hover at all, showed none of them; and the landing page's "More" menu,
// `invisible` until hovered, could not be opened from the keyboard at all.
//
// The rule: whatever hover reveals, keyboard focus reveals too. The recipe —
//
//   opacity-0 group-hover:opacity-100
//   group-has-[:focus-visible]:opacity-100   ← keyboard focus anywhere in the row
//   [@media(hover:none)]:opacity-100         ← a screen with no hover
//
// — reveals on :focus-visible rather than :focus-within, because a click also
// leaves focus behind, and the actions would stay up after the pointer left.
// A control revealing itself may use focus:/focus-visible: on itself; a menu
// that must open on a click uses group-focus-within (the landing page's More).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(p)) out.push(p);
  }
  return out;
}

/** A class that shows something on hover: on its group's hover, or its own. */
const REVEAL =
  /(?:^|[\s"'`])(?:group-hover(?:\/[\w-]+)?:|hover:)(?:opacity-100|visible|block|flex|inline-flex|grid)\b/;
/** A class that hides it until then. */
const HIDE = /(?:^|[\s"'`])(?:opacity-0|invisible|hidden)(?=[\s"'`]|$)/;
/** A class that shows it for the keyboard as well. */
const FOCUS =
  /(?:group-has-\[:focus-visible\](?:\/[\w-]+)?|group-focus-within(?:\/[\w-]+)?|group-focus-visible(?:\/[\w-]+)?|focus-within|focus-visible|focus):(?:opacity-100|visible|block|flex|inline-flex|grid)\b/;

/**
 * The text of every `className=` value, as [start, end) ranges: a string, or a
 * braced expression (cn(...), a template) read to its closing brace, so a
 * class list split over lines is judged as one.
 */
function classNameRanges(src: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /className=/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const open = src[start];
    if (open === '"' || open === "'") {
      const end = src.indexOf(open, start + 1);
      if (end > 0) out.push([start, end + 1]);
      continue;
    }
    if (open !== "{") continue;
    let depth = 0;
    let quote: string | null = null;
    for (let j = start; j < src.length; j++) {
      const c = src[j];
      if (quote) {
        if (c === quote && src[j - 1] !== "\\") quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        out.push([start, j + 1]);
        break;
      }
    }
  }
  return out;
}

/** Every class list in `src` that hides on hover and forgets the keyboard. */
export function hoverOnlyReveals(src: string): string[] {
  const out: string[] = [];
  const ranges = classNameRanges(src);
  const seen = new Set<string>();
  const lines = src.split("\n");
  let offset = 0;
  for (const line of lines) {
    if (REVEAL.test(line)) {
      const at = offset + line.search(REVEAL);
      // The whole class list the reveal sits in, or the line (a class string
      // kept in a constant) when it is in none.
      const range = ranges.find(([s, e]) => at >= s && at < e);
      const text = range ? src.slice(range[0], range[1]) : line;
      if (!seen.has(text) && HIDE.test(text) && !FOCUS.test(text)) out.push(text.trim());
      seen.add(text);
    }
    offset += line.length + 1;
  }
  return out;
}

/**
 * Known sites, each with why. Not excused forever: a reason here is a claim a
 * reviewer can check.
 */
const KNOWN: Record<string, string> = {
  "components/sheets/ChartFrame.tsx":
    "the corner a chart is resized by dragging: aria-hidden, a pointer gesture with nothing to press",
};

function offendingFiles(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of walk(resolve("src"))) {
    const found = hoverOnlyReveals(readFileSync(file, "utf8"));
    if (found.length) out.set(file.replace(/\\/g, "/").split("/src/")[1], found);
  }
  return out;
}

describe("the scanner can see what it claims to scan", () => {
  it("finds the plain case", () => {
    expect(
      hoverOnlyReveals(`<button className="opacity-0 group-hover:opacity-100">x</button>`),
    ).toHaveLength(1);
  });

  it("finds a named group", () => {
    expect(
      hoverOnlyReveals(`<button className="opacity-0 transition group-hover/hist:opacity-100">`),
    ).toHaveLength(1);
  });

  it("finds a class list split over lines in cn()", () => {
    const src = `<div
  className={cn(
    "flex items-center opacity-0",
    big && "text-lg",
    "group-hover:opacity-100",
  )}
>`;
    expect(hoverOnlyReveals(src)).toHaveLength(1);
  });

  it("finds a menu kept invisible until hovered", () => {
    expect(
      hoverOnlyReveals(
        `<div className="invisible opacity-0 group-hover:visible group-hover:opacity-100">`,
      ),
    ).toHaveLength(1);
  });

  it("finds a control that reveals itself on its own hover", () => {
    expect(hoverOnlyReveals(`<a className="opacity-0 hover:opacity-100">#</a>`)).toHaveLength(1);
  });

  it("accepts the recipe, a split one included", () => {
    expect(
      hoverOnlyReveals(
        `<div className="opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100">`,
      ),
    ).toEqual([]);
    expect(
      hoverOnlyReveals(`<div className={cn(
  "opacity-0 group-hover/x:opacity-100",
  "group-has-[:focus-visible]/x:opacity-100",
)}>`),
    ).toEqual([]);
  });

  it("accepts focus on the control itself, and a menu that opens on focus", () => {
    expect(
      hoverOnlyReveals(`<a className="opacity-0 focus:opacity-100 group-hover:opacity-100">#</a>`),
    ).toEqual([]);
    expect(
      hoverOnlyReveals(
        `<div className="invisible opacity-0 group-hover:visible group-focus-within:visible">`,
      ),
    ).toEqual([]);
  });

  it("does not take a hover that shows nothing hidden for a reveal", () => {
    expect(hoverOnlyReveals(`<div className="flex group-hover:flex">`)).toEqual([]);
    expect(hoverOnlyReveals(`<div className="hover:opacity-100 opacity-80">`)).toEqual([]);
  });
});

describe("what hover reveals, the keyboard reveals too", () => {
  it("introduces no new hover-only control", () => {
    const unexpected = [...offendingFiles()].filter(([f]) => !(f in KNOWN));
    expect(
      unexpected.map(([f, found]) => `${f}\n    ${found.join("\n    ")}`),
      "these show something only under the pointer. Add\n" +
        "  group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100\n" +
        "(with the group's /name if it has one), or focus-visible: on a control that reveals itself",
    ).toEqual([]);
  });

  it("keeps the known list honest — a fixed file must leave it", () => {
    const still = offendingFiles();
    const stale = Object.keys(KNOWN).filter((f) => !still.has(f));
    expect(stale, `fixed — delete these from KNOWN:\n  ${stale.join("\n  ")}`).toEqual([]);
  });

  it("the Lakehouse schema row, where it was found, keeps the recipe", () => {
    expect(offendingFiles().has("routes/_authenticated/lakehouse.tsx")).toBe(false);
  });

  // FOUND IN R609 on 8080: once Tab could open the home page's More menu,
  // Escape did nothing; only moving focus or the pointer away closed it, and
  // it covers the page beneath. What opens on focus closes on Escape where
  // it is, focus going back to the button.
  it("the home page's More menu closes on Escape and gives focus back to More", () => {
    const src = readFileSync(resolve("src/routes/index.tsx"), "utf8");
    const menu = src.slice(
      src.indexOf("function HoverMoreMenu"),
      src.indexOf("export const Route"),
    );
    expect(menu).toMatch(/e\.key !== "Escape"/);
    expect(menu).toMatch(/setDismissed\(true\);\s*trigger\.current\?\.focus\(\)/);
    // Closed stays closed while focus stays: no reveal class in that branch.
    const closed = menu.match(/dismissed\s*\?\s*"(invisible[^"]*)"/);
    expect(closed?.[1]).toBeDefined();
    expect(closed?.[1]).not.toMatch(/group-(hover|focus-within):/);
    // Leaving, by pointer or by focus, re-arms it; More pressed opens it.
    expect(menu).toMatch(/onMouseLeave=\{\(\) => setDismissed\(false\)\}/);
    expect(menu).toMatch(/relatedTarget[\s\S]{0,40}setDismissed\(false\)/);
    expect(menu).toMatch(/onClick=\{\(\) => setDismissed\(false\)\}/);
  });
});
