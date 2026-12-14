// Every page that names a lakehouse table takes the Lakehouse's one rule
// (R682).
//
// R680 let the Lakehouse open a table starting with _ (a SQL model's
// `_stg_orders`), but other pages kept a letter-first copy of the old pattern:
// Sheets refused such a name for an import or a save, an Iceberg publish,
// inspect, maintenance or time travel refused such a source, an Iceberg
// mount skipped such a catalog table, and a feature view's training set and
// an ML experiment's source refused such a table. Each said the bare pattern
// or "starting with a letter". Iceberg import went the other way: it named
// its new lakehouse table with the catalog's own pattern, capitals, hyphens
// and 128 characters included, so `Orders` or `daily-sales` became a table
// the Lakehouse listed and could not open.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { LAKEHOUSE_TABLE_RULE } from "@/lib/lakehousePolicyInput";
import { icebergViewName } from "@/utils/lakehouse/iceberg";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: async () => {} }));

const source = (p: string) => readFileSync(p, "utf8");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(name)) out.push(p.replace(/\\/g, "/"));
  }
  return out;
}

describe("the letter-first pattern", () => {
  it("is left only where it names a schema or a catalog, never a lakehouse table", () => {
    const LETTER_FIRST = "^[a-z][a-z0-9_]{0,62}$";
    const holders = sourceFiles("src")
      .filter((f) => source(f).includes(LETTER_FIRST))
      .sort();
    expect(holders).toEqual([
      "src/lib/lakehousePolicyInput.ts", // LAKEHOUSE_NAME: a schema
      "src/lib/ontology/sample.ts", // the sample's schema
      "src/lib/sqlFunctions.ts", // SQL_FUNCTION_NAME_RE: your own SQL function
      "src/lib/workflowFeeds.ts", // CHANGE_FEED_NAME_RE: a change feed
      "src/utils/lakehouse/iceberg.ts", // ICEBERG_NAME: a catalog's name
    ]);
  });
});

describe("Sheets", () => {
  it("imports or saves into a table named as the Lakehouse names tables", async () => {
    const { importTarget } = await import("@/utils/sheets/shared.server");
    expect(await importTarget("u-1", "sales", "Orders")).toBe(
      `A lakehouse table's name is ${LAKEHOUSE_TABLE_RULE}`,
    );
    for (const dialog of [
      "src/components/sheets/OpenTableDialog.tsx",
      "src/components/sheets/SaveToLakehouseDialog.tsx",
    ]) {
      const src = source(dialog);
      expect(src, dialog).toContain("const LAKE_NAME = LAKEHOUSE_TABLE_NAME;");
      expect(src, dialog).toContain("${LAKEHOUSE_TABLE_RULE}");
    }
  });
});

describe("Iceberg", () => {
  it("mounts a catalog table starting with _ instead of skipping it", () => {
    expect(icebergViewName("_events")).toBe("_events");
    expect(icebergViewName("Orders-2026")).toBe("orders_2026");
    expect(icebergViewName("9lives")).toBeNull();
  });

  it("imports into a lakehouse table only under the lakehouse's rule", async () => {
    const { importFromIceberg } = await import("@/utils/lakehouse/iceberg.server");
    for (const targetTable of ["Orders", "daily-sales", "t".repeat(64)]) {
      await expect(
        importFromIceberg({
          row: {} as never,
          namespace: "sales",
          table: "Orders",
          targetSchema: "sales",
          targetTable,
          mode: "create",
          userId: "u-1",
        }),
        targetTable,
      ).rejects.toThrow(`Lakehouse table: ${LAKEHOUSE_TABLE_RULE}`);
    }
    const fns = source("src/utils/icebergCatalogs.functions.ts");
    expect(fns).toContain('target_table: tableName("Lakehouse table"),');
    expect(fns).toContain('source_table: tableName("Table"),');
    expect(fns).not.toMatch(/regex\((NAME|LAKE_TABLE)\)/);
  });
});

describe("feature views and ML experiments", () => {
  it("take a label table, an output and a source as the Lakehouse names tables", () => {
    const fv = source("src/utils/featureViews.functions.ts");
    expect(fv).toContain('table_name: tableName("Label table"),');
    expect(fv).toContain(
      'output: z.object({ schema: schemaName("Schema"), table: tableName("Write to") }),',
    );
    expect(source("src/routes/api/ml.experiments.register.ts")).toContain(
      'table: tableName("source.table")',
    );
    expect(source("src/utils/ml/experimentArtifacts.server.ts")).toContain(
      "const TABLE_NAME = LAKEHOUSE_TABLE_NAME;",
    );
  });
});
