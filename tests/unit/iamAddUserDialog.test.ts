// IAM's Add user dialog, as a screen reader meets it (R626).
//
// Found opening the dialog on 8080: the two ways of adding someone, "Invite
// by email" and "Set a password", were plain buttons that only changed colour,
// so nothing said which was chosen; and the button beside Generate that copies
// the temporary password was read as "button". The page-wide sweep never saw
// either: the dialog is not in the page until Add user is pressed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(process.cwd(), "src/routes/_authenticated/admin.iam.tsx"), "utf8");
const dialog = src.slice(
  src.indexOf("{/* Add user dialog */}"),
  src.indexOf("{/* Manage groups dialog */}"),
);

describe("Add user dialog", () => {
  it("is the slice this test reads", () => {
    expect(dialog).toContain("<DialogTitle>Add user</DialogTitle>");
  });

  it("says which way of adding someone is chosen", () => {
    expect(dialog).toMatch(/aria-pressed=\{mode === "invite"\}[\s\S]{0,80}setMode\("invite"\)/);
    expect(dialog).toMatch(/aria-pressed=\{mode === "password"\}[\s\S]{0,80}setMode\("password"\)/);
  });

  it("names the button that copies the temporary password", () => {
    expect(dialog).toContain('aria-label={copied ? "Password copied" : "Copy the password"}');
  });
});
