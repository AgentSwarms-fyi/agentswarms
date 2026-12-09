// A chat's title in the chat list gets the whole row while Rename and Delete
// are hidden, a chat opens from the keyboard, and a touch screen shows both
// buttons.
//
// FOUND (Agent Chat, 256 px list): each row kept a column for Rename and
// Delete even while they were invisible, so a title had 155 of the row's
// 239 px and 6 of 10 sample titles were cut ("Sales forecast by reg…").
// The row was a div with an onClick: Tab reached only Rename and Delete, so
// a chat could not be opened from the keyboard. On a touch screen Delete
// showed but Rename did not, and a tap beside Delete landed on the invisible
// Rename and started a rename instead of opening the chat.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The file with its comments taken out, so a sentence about the code is not the code. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const page = code("src/routes/_authenticated/playground.tsx");
const list = page.slice(
  page.indexOf("function ChatSidebar("),
  page.indexOf("\nfunction MessageBubble("),
);
/** One chat's row, from its opening tag to the end of the map. */
const row = list.slice(
  list.indexOf("{g.chats.map((c) => ("),
  list.indexOf("))}\n", list.indexOf("{g.chats.map((c) => (")),
);

/** The className of the first element after `marker`. */
function classAfter(marker: string): string {
  const at = row.indexOf(marker);
  expect(at, `not found: ${marker}`).toBeGreaterThan(-1);
  const m = /className=(?:"([^"]*)"|\{`([^`]*)`)/.exec(row.slice(at));
  expect(m, `no className after ${marker}`).not.toBeNull();
  return (m![1] ?? m![2]).replace(/\s+/g, " ");
}

const rowClass = classAfter("key={c.id}");
const titleClass = classAfter("onClick={() => onSelect(c.id)}");
const actionsClass = classAfter("{editingId !== c.id && (");
const buttonClasses = [
  ...row.matchAll(/aria-label=\{`(?:Rename|Delete) \$\{c\.title\}`\}[\s\S]*?className="([^"]*)"/g),
]
  .map((m) => m[1])
  // The rename box carries a Rename label too; only the two buttons count.
  .filter((c) => c.includes("h-8 w-8"));

/** Tailwind spacing to px (one unit is 4 px). */
const px = (cls: string, prefix: string) => {
  const m = new RegExp(`(?:^| )${prefix}-(\\d+(?:\\.\\d+)?)(?= |$)`).exec(cls);
  expect(m, `${prefix}-* not in "${cls}"`).not.toBeNull();
  return Number(m![1]) * 4;
};

describe("the title has the row while Rename and Delete are hidden", () => {
  it("the row keeps no column for them: one column, and they float over its end", () => {
    expect(rowClass).toMatch(/(^| )grid( |$)/);
    expect(rowClass).toContain("grid-cols-[minmax(0,1fr)]");
    expect(rowClass).toMatch(/(^| )relative( |$)/);
    expect(actionsClass).toMatch(/^absolute inset-y-0 right-1 /);
  });

  it("the title gives up the corner only while they show, and enough for both", () => {
    expect(titleClass).toMatch(/(^| )pr-2( |$)/);
    // Pointed at, holding the focus, or a touch screen (where they always
    // show): each time enough for both buttons and their gap from the edge.
    expect(buttonClasses).toHaveLength(2);
    const needed =
      buttonClasses.reduce((sum, c) => sum + px(c, "w"), 0) + px(actionsClass, "right");
    for (const when of ["group-hover", "group-focus-within", "[@media(hover:none)]"]) {
      const escaped = when.replace(/[[\]():]/g, "\\$&");
      const m = new RegExp(`(?:^| )${escaped}:pr-(\\d+)(?= |$)`).exec(titleClass);
      expect(m, `${when}:pr-* not on the title`).not.toBeNull();
      expect(Number(m![1]) * 4, when).toBeGreaterThanOrEqual(needed);
    }
  });

  it("the rename box gets the row too: the buttons are put away while it is open", () => {
    expect(row).toMatch(/\{editingId !== c\.id && \(\s*<div/);
    expect(classAfter("aria-label={`Rename ${c.title}`}")).toMatch(/^mx-1 min-w-0 /);
  });
});

describe("Rename and Delete show together", () => {
  it("hidden only on a screen that can point, and shown when pointed at or focused", () => {
    expect(actionsClass).toContain("[@media(hover:hover)]:opacity-0");
    expect(actionsClass).toContain("group-hover:opacity-100");
    expect(actionsClass).toContain("group-focus-within:opacity-100");
    // Hidden on every screen would hide them on a touch screen too.
    expect(actionsClass).not.toMatch(/(^| )opacity-0( |$)/);
  });

  it("neither button hides on its own (Rename stayed invisible on a touch screen)", () => {
    for (const c of buttonClasses) expect(c).not.toMatch(/opacity/);
  });
});

describe("a chat opens from the keyboard", () => {
  it("the title is a button that opens the chat, and says which chat is open", () => {
    const at = row.indexOf("onClick={() => onSelect(c.id)}");
    expect(row.lastIndexOf("<button", at)).toBeGreaterThan(row.lastIndexOf("<span", at));
    expect(row.slice(row.lastIndexOf("<button", at), at)).toContain('type="button"');
    expect(row).toMatch(/aria-current=\{activeConvo === c\.id \? "true" : undefined\}/);
    expect(titleClass).toContain("focus-visible:ring-2");
  });

  it("the row itself is no longer the thing clicked", () => {
    const rowTag = row.slice(row.indexOf("<div"), row.indexOf(">", row.indexOf("key={c.id}")));
    expect(rowTag).not.toContain("onClick");
    expect(rowClass).not.toContain("cursor-pointer");
  });
});
