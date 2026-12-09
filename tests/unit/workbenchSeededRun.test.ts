// R658, found on 8080 while taking the Workbench's docs shot: the Catalog's
// first "Query in Workbench" mounts the Workbench and runs its query in the
// same instant. useAuth() keeps its own state, empty on every mount, so the
// run's history row, audit event and query-log entry all returned early on
// `if (!user?.id) return;` — the query ran and nothing recorded it.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const PAGE = flat("src/routes/_authenticated/data-sql.tsx");
const HISTORY = flat("src/components/data-sql/QueryHistoryPanel.tsx");

function body(name: string): string {
  const start = PAGE.indexOf(`function ${name}(`);
  expect(start, `${name} is defined`).toBeGreaterThan(-1);
  // Up to the next function at the same level is enough for a pin.
  const next = PAGE.indexOf(" function ", start + 10);
  return PAGE.slice(start, next > -1 ? next : undefined);
}

describe("a run the Catalog starts as the Workbench mounts", () => {
  it("asks the stored session for the user when the hook has not caught up", () => {
    const fn = body("signedInUserId");
    expect(fn).toContain("if (user?.id) return user.id;");
    expect(fn).toContain("await supabase.auth.getSession()");
    expect(fn).toContain("return data.session?.user.id ?? null;");
  });

  it("records history through it, not through the hook's user", () => {
    const fn = body("remember");
    expect(fn).not.toContain("if (!user?.id) return;");
    expect(fn).toContain("signedInUserId().then(");
    expect(body("saveRun")).toContain("recordQuery(userId, {");
  });

  it("writes the audit event through it, not through the hook's user", () => {
    const fn = body("auditLocalQuery");
    expect(fn).not.toContain("if (!user?.id) return;");
    expect(fn).toContain("signedInUserId().then(");
    expect(fn).toContain("user_id: userId,");
  });

  it("is still recorded by the seeded effect", () => {
    const seeded = PAGE.slice(PAGE.indexOf("// Apply a query seeded from the Catalog tab"));
    expect(seeded).toContain("auditLocalQuery(seed.sql);");
    expect(seeded).toContain("remember( seed.sql,");
  });
});

describe("row counts in the Workbench", () => {
  it("say 1 row, not 1 rows", () => {
    expect(HISTORY).toContain('{e.row_count === 1 ? "row" : "rows"}');
    expect(PAGE).toContain('{d.row_count === 1 ? "row" : "rows"}');
  });
});

// R662, found on 8080 testing R657/R658: after Query in Workbench on
// gp_schedule, the badge beside SQL editor still read saas_sales. The seed
// never named its table, and the first load of the table list (which ends
// after the seeded query starts) put the sample on the badge. Save as metric
// files a metric under the badge's table, so it went to the wrong one.
describe("the table badge after Query in Workbench", () => {
  const CATALOG = flat("src/components/catalog/CatalogView.tsx");

  it("is named by the Catalog's seed for a local table", () => {
    expect(CATALOG).toContain(
      'sql: `SELECT * FROM "${a.name}" LIMIT 10`, dataSource: "local", autorun: true, table: a.name,',
    );
    expect(PAGE).toContain(
      'if (seed.dataSource === "local" && seed.table) setActiveTable(seed.table);',
    );
  });

  it("is not overwritten by the first load of the table list", () => {
    expect(PAGE).toContain(
      "setActiveTable( (cur) => cur ?? tables.find((t) => t.name === SAMPLE_TABLE_NAME)?.name ?? tables[0].name, );",
    );
    expect(PAGE).toContain("setActiveTable((cur) => cur ?? SAMPLE_TABLE_NAME);");
    // No other path puts the sample on the badge unconditionally.
    expect(PAGE).not.toMatch(/setActiveTable\(SAMPLE_TABLE_NAME\)/);
  });

  it("is what a saved metric is filed under", () => {
    expect(PAGE).toContain("tableId: activeDataset?.id ?? null,");
  });
});
