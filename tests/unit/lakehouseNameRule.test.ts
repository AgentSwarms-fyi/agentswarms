// One rule for a lakehouse table's name, said in words (R680).
//
// Two findings. Every lakehouse server function refused a schema or table
// name with the bare pattern, so a typo in Save as view, New schema or New
// table came back as *Invalid string: must match pattern /^[a-z]…/*. And the
// Lakehouse pages took a table's name only with a letter first, while SQL
// models, feature views and ML scoring name tables starting with a letter or
// _ (`_stg_orders`), and data prep and scheduled or API scoring took output
// names up to 128 characters: each made a table the Lakehouse listed and
// could not open.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  LAKEHOUSE_NAME,
  LAKEHOUSE_TABLE_NAME,
  schemaName,
  tableName,
  TablePolicyInput,
} from "@/lib/lakehousePolicyInput";
import { MODEL_NAME_RE } from "@/lib/sqlModels";
import { VIEW_NAME_RE } from "@/lib/featureViews";
import { validatorErrorText } from "@/lib/validatorError";

const source = (p: string) => readFileSync(p, "utf8");

describe("a refused name", () => {
  it("says the rule after the field's label", () => {
    const r = tableName("Table name").safeParse("Daily Revenue");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(
      "Table name: lower-case letters, digits and _, not starting with a digit, up to 63 characters",
    );
    expect(schemaName("Schema name").safeParse("Sales").error?.issues[0].message).toBe(
      "Schema name: lower-case letters, digits and _, starting with a letter, up to 63 characters",
    );
  });

  it("reaches a dialog as that sentence, not as the issue JSON", () => {
    const input = z.object({ schema: schemaName("Schema"), table: tableName("Table name") });
    const r = input.safeParse({ schema: "sales", table: "2024 sales" });
    // What the transport carries: a ZodError's message, its issues as JSON.
    const carried = new Error(JSON.stringify(r.error?.issues));
    expect(validatorErrorText(carried)).toBe(
      "Table name: lower-case letters, digits and _, not starting with a digit, up to 63 characters",
    );
  });

  it("is never the bare pattern in a lakehouse server function", () => {
    for (const p of [
      "src/utils/lakehouse.functions.ts",
      "src/lib/lakehousePolicyInput.ts",
      "src/utils/ml.functions.ts",
      "src/utils/mlOps.functions.ts",
      "src/routes/api/ml.predict.batch.ts",
      "src/utils/dataPrep.functions.ts",
    ]) {
      expect(source(p), p).not.toMatch(
        /\.regex\((SCHEMA_NAME|TABLE_NAME|LAKEHOUSE_NAME|LAKEHOUSE_TABLE_NAME)\)/,
      );
    }
    const policy = TablePolicyInput.safeParse({ schema: "Sales", table: "_stg_orders" });
    expect(policy.error?.issues.find((i) => i.path[0] === "schema")?.message).toBe(
      "Schema: lower-case letters, digits and _, starting with a letter, up to 63 characters",
    );
    expect(policy.error?.issues.some((i) => i.path[0] === "table")).toBe(false);
  });
});

describe("a table's name", () => {
  it("takes a leading _, as SQL models and feature views name theirs", () => {
    for (const name of ["_stg_orders", "_scores", "orders", "daily_revenue_2024"]) {
      expect(LAKEHOUSE_TABLE_NAME.test(name), name).toBe(true);
      expect(MODEL_NAME_RE.test(name), name).toBe(true);
      expect(VIEW_NAME_RE.test(name), name).toBe(true);
    }
    for (const name of ["Orders", "2024_sales", "daily revenue", "a".repeat(64)]) {
      expect(LAKEHOUSE_TABLE_NAME.test(name), name).toBe(false);
    }
  });

  it("is every name a SQL model or a feature view may take, and no more", () => {
    // The two patterns the writers use are the table rule itself, so every
    // table they make opens.
    expect(MODEL_NAME_RE.source).toBe(LAKEHOUSE_TABLE_NAME.source);
    expect(VIEW_NAME_RE.source).toBe(LAKEHOUSE_TABLE_NAME.source);
  });

  it("is what ML scoring and data prep write to, held to 63", () => {
    expect(source("src/utils/ml.functions.ts")).toContain('table: tableName("Output table")');
    expect(source("src/utils/mlOps.functions.ts")).toContain(
      'output: z.object({ schema: IDENT, table: tableName("Output table") }).optional()',
    );
    expect(source("src/routes/api/ml.predict.batch.ts")).toContain(
      'output: z.object({ schema: IDENT, table: tableName("output.table") })',
    );
    expect(source("src/utils/dataPrep.functions.ts")).toContain('table: tableName("Table name")');
    expect(tableName("Output table").safeParse("p".repeat(64)).success).toBe(false);
    expect(tableName("Output table").safeParse("p".repeat(63)).success).toBe(true);
  });
});

describe("a schema's name", () => {
  it("still starts with a letter", () => {
    expect(LAKEHOUSE_NAME.test("_staging")).toBe(false);
    expect(LAKEHOUSE_NAME.test("staging")).toBe(true);
  });
});

describe("Save as view", () => {
  it("says the rule as the name is typed, with a name that fits", () => {
    const page = source("src/routes/_authenticated/lakehouse.tsx");
    const dialog = page.slice(
      page.indexOf("function SaveMatviewDialog("),
      page.indexOf("            Save and build"),
    );
    expect(dialog).toContain(
      'const nameUnfit = name.trim() !== "" && !LAKEHOUSE_TABLE_NAME.test(name.trim());',
    );
    expect(dialog).toContain("A table&apos;s name is {LAKEHOUSE_TABLE_RULE}");
    expect(dialog).toContain("onClick={() => setName(fittingTableName(name.trim()))}");
    expect(dialog).toContain("disabled={busy || !schema || !name.trim() || nameUnfit}");
  });
});
