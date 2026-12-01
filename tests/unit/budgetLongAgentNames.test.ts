// A long agent name cannot break the Agent-specific limits table on
// /budgets, on a wide screen or on a phone.
//
// FOUND FROM THE UI. One agent named with a single 120-character word (the
// longest name the database allows) was wider than the page. The table
// scrolled sideways, the two columns on the right were squeezed until the
// amount box (34px in Chrome) was too narrow to show its number, and their
// headers broke over three or four lines. On a phone the table scrolled
// sideways too, which hid the name of the agent each row was for.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PAGE = readFileSync("src/routes/_authenticated/budgets.tsx", "utf8");
const start = PAGE.indexOf("Agent-specific limits");
const end = PAGE.indexOf("</Table>", start);
const TABLE = PAGE.slice(start, end);

describe("Agent-specific limits table", () => {
  it("is found", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });

  it("keeps the right columns at their widths, whatever the names are", () => {
    expect(TABLE).toContain('<Table className="table-fixed @max-xl:block">');
    // A fixed layout takes its widths from the header row.
    expect(TABLE).toContain('<TableHead className="w-[180px]">Max spend / day</TableHead>');
    expect(TABLE).toContain(
      '<TableHead className="w-[200px] text-center">Auto-disable on limit</TableHead>',
    );
  });

  it("cuts a long name with …, and shows the full name on hover", () => {
    expect(TABLE).toContain('<div className="flex min-w-0 items-center gap-2">');
    expect(TABLE).toMatch(
      /<span className="min-w-0 truncate font-medium text-sm" title=\{a\.name\}>\s*\{a\.name\}\s*<\/span>/,
    );
  });

  it("never squeezes the Active / Inactive badge", () => {
    const badges = TABLE.match(/<Badge[\s\S]*?>/g) ?? [];
    expect(badges).toHaveLength(2);
    for (const b of badges) expect(b).toContain("shrink-0");
  });
});

describe("on a narrow card (a phone, or a small window with the sidebar open)", () => {
  it("measures the card, not the screen", () => {
    expect(TABLE).toContain('<CardContent className="p-0 @container">');
  });

  it("puts the name on its own line, and the two settings under it", () => {
    expect(TABLE).toContain('<TableHeader className="@max-xl:hidden">');
    expect(TABLE).toContain('<TableBody className="@max-xl:block">');
    expect(TABLE).toContain(
      'className="@max-xl:grid @max-xl:grid-cols-[minmax(0,1fr)_auto] @max-xl:items-center @max-xl:gap-x-3"',
    );
    expect(TABLE).toContain('<TableCell className="@max-xl:col-span-2 @max-xl:pb-0">');
  });

  it("labels each setting there, since the header row is hidden", () => {
    expect(TABLE).toMatch(/className="hidden shrink-0 [^"]*@max-xl:inline"\s*>\s*Max \/ day/);
    expect(TABLE).toMatch(/className="hidden [^"]*@max-xl:inline"\s*>\s*Auto-disable\s*</);
  });

  it("names each control for a screen reader, on every screen", () => {
    expect(TABLE).toContain("aria-label={`Max spend per day for ${a.name}`}");
    expect(TABLE).toContain("aria-label={`Auto-disable ${a.name} on limit`}");
  });
});
