// A notebook's title is at most 120 characters, as an agent's, a swarm's and
// a knowledge base's name is.
//
// FOUND: the editor's title box took any length, and the table, written
// straight from the browser, held any length: the notebook list shows a title
// in full, so a long one made its card as tall as the page. An import from
// git cut titles to 200, a different number.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAMPLE_NOTEBOOKS } from "@/lib/sampleNotebooks";
import { clampName, NAME_MAX_LENGTH, nameLength } from "@/lib/visibleName";

const read = (p: string) => readFileSync(p, "utf8");
/** SQL without its comments. */
const sql = read("supabase/migrations/20261218000000_notebook_title_max_length.sql").replace(
  /--.*$/gm,
  "",
);
/** TypeScript without its line comments. */
const code = (p: string) => read(p).replace(/^\s*\/\/.*$/gm, "");
const editor = code("src/routes/_authenticated/notebooks.py.$pyNotebookId.tsx");
const git = code("src/utils/notebookGit.functions.ts");

describe("the table", () => {
  it("refuses a title over the limit the editor uses", () => {
    const m = /CHECK \(char_length\(title\) <= (\d+)\)/.exec(sql);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(NAME_MAX_LENGTH);
    expect(sql).toMatch(/ADD CONSTRAINT user_python_notebooks_title_max_length CHECK/);
  });

  it("fixes the titles it already holds first, so the rule is checked on every row", () => {
    // NOT VALID would leave old long titles in place, and every later save of
    // such a notebook would be refused.
    expect(sql).not.toMatch(/NOT VALID/i);
    const fix = sql.indexOf("UPDATE public.user_python_notebooks");
    expect(fix).toBeGreaterThan(-1);
    expect(fix).toBeLessThan(sql.indexOf("ADD CONSTRAINT"));
    expect(sql).toMatch(/WHERE char_length\(title\) > 120;/);
  });

  it("cuts a long title to the limit, and gives one left blank the editor's blank title", () => {
    expect(sql).toMatch(
      /WHEN left\(title, 120\) ~ '\\S' THEN left\(title, 120\)\s*ELSE 'Untitled notebook'/,
    );
    expect(editor).toMatch(/title\.trim\(\) \|\| "Untitled notebook"/);
  });

  it("can be run again", () => {
    expect(sql).toMatch(
      /DROP CONSTRAINT IF EXISTS user_python_notebooks_title_max_length;[\s\S]*ADD CONSTRAINT user_python_notebooks_title_max_length/,
    );
  });
});

describe("what writes a title stays within it", () => {
  it("the editor's title box stops at the limit", () => {
    expect(editor).toMatch(
      /<Input\s+value=\{title\}\s+onChange=\{\(e\) => setTitle\(e\.target\.value\)\}\s+maxLength=\{NAME_MAX_LENGTH\}[\s\S]*?aria-label="Notebook title"/,
    );
  });

  it("an import from git cuts to the same limit, not to 200", () => {
    expect(git).toMatch(
      /const title = clampName\(read\.title \|\| path\.split\("\/"\)\.pop\(\) \|\| "Notebook"\);/,
    );
    expect(git).not.toMatch(/\.slice\(0, 200\)/);
  });

  it("cutting keeps whole characters: an emoji counts as one, as the table counts", () => {
    const cut = clampName("🙂".repeat(NAME_MAX_LENGTH + 10));
    expect(nameLength(cut)).toBe(NAME_MAX_LENGTH);
    expect(cut).toBe("🙂".repeat(NAME_MAX_LENGTH));
  });

  it("the titles the app gives on its own fit: new, blank, imported, and every sample", () => {
    const own = [
      "My Python notebook",
      "Untitled notebook",
      "Notebook",
      ...SAMPLE_NOTEBOOKS.map((s) => s.title),
    ];
    for (const t of own) expect(nameLength(t), t).toBeLessThanOrEqual(NAME_MAX_LENGTH);
    expect(code("src/routes/_authenticated/notebooks.tsx")).toMatch(/title: "My Python notebook"/);
  });
});
