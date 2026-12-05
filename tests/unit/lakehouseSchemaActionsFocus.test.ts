// The Lakehouse Object explorer's schema actions ("New table in this schema",
// "Drop schema" / "Remove the mount") were shown on hover only. FOUND on 8080:
// Tab from the search box reached the analytics schema's "New table" button
// with :focus-visible true and the actions' computed opacity "0" — a keyboard
// user was pressing a button they could not see, next to a destructive one.
//
// The rule now: the actions show on hover, when the keyboard is anywhere in
// the row (the schema's own toggle or an action), and always on a screen with
// no hover. Only keyboard focus counts — a click leaves focus on the toggle,
// and :focus-within would keep the actions up after the pointer left.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/routes/_authenticated/lakehouse.tsx", "utf8");

/** The opening tag of the element whose className holds the schema actions. */
function actionsTag(): string {
  const at = page.indexOf("<NewTableDialog schema={s.name}");
  expect(at, "the schema row renders NewTableDialog").toBeGreaterThan(-1);
  const open = page.lastIndexOf("<div className=", at);
  return page.slice(open, page.indexOf(">", open) + 1);
}

/** The schema row: the element marked `group` that holds the toggle and the actions. */
function rowTag(): string {
  const at = page.indexOf(actionsTag());
  const open = page.lastIndexOf('<div className="group ', at);
  return page.slice(open, page.indexOf(">", open) + 1);
}

describe("Lakehouse schema actions", () => {
  it("are hidden until wanted, and show on hover", () => {
    expect(actionsTag()).toContain("opacity-0");
    expect(actionsTag()).toContain("group-hover:opacity-100");
  });

  it("show when keyboard focus is anywhere in the schema's row", () => {
    expect(actionsTag()).toContain("group-has-[:focus-visible]:opacity-100");
    // The row is the group the variant refers to, and it marks itself too.
    expect(rowTag()).toMatch(/className="group\b/);
    expect(rowTag()).toContain("has-[:focus-visible]:bg-muted");
  });

  it("do not stay up after a click (only keyboard focus reveals them)", () => {
    expect(actionsTag()).not.toMatch(/focus-within:opacity-100/);
  });

  it("show always where there is no hover (touch screens)", () => {
    expect(actionsTag()).toContain("[@media(hover:none)]:opacity-100");
  });

  it("name the schema they act on, for a screen reader", () => {
    expect(page).toContain("aria-label={`New table in ${schema}`}");
    expect(page).toMatch(/`Remove the mount \$\{s\.name\}`\s*:\s*`Drop schema \$\{s\.name\}`/);
  });

  it("the schema toggle says whether it is open", () => {
    expect(page).toMatch(/aria-expanded=\{open\}\s*onClick=\{\(\) =>\s*setOpenSchemas/);
  });
});
