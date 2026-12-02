// R582: each analyst's governed catalog is its own.
//
// The AI Analyst page offered every analyst the governed models over EVERY
// local dataset, whatever the analyst was scoped to, and matched models to
// tables by name alone. So:
//   - an analyst scoped to one dataset could plan a governed step over another
//     dataset, outside its scope;
//   - a warehouse analyst was offered local models and none over its own
//     tables, and a governed step it planned answered from local data;
//   - a model over `public.orders` on one connection stood for
//     `public.orders` on any other.
// A model is now matched to the table it is built over on its own source,
// and each question's catalog comes from the asking analyst's own tables.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DatasetMeta } from "@/lib/sqlEngine";

let modelRows: Record<string, unknown>[] = [];
let selected = "";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: async (cols: string) => {
        selected = cols;
        return { data: modelRows, error: null };
      },
    }),
  },
}));

const {
  governedModelIsOver,
  governedCatalogFor,
  governedCatalogFrom,
  governedLinesFor,
  governedModelsKnown,
  ensureGovernedCatalog,
} = await import("@/lib/biAgent");

type Row = Parameters<typeof governedModelIsOver>[0];

const model = (over: Partial<Row> & { name: string }): Row => ({
  label: null,
  source_kind: "data_table",
  source_table: "orders",
  table_id: null,
  connection_id: null,
  dimensions: [{ name: "region", sql: "region", type: "categorical" }],
  metrics: [{ name: "revenue", agg: "sum", sql: "amount" }],
  ...over,
});

const local = (id: string, name: string) => ({ id, name, columns: [] }) as unknown as DatasetMeta;
// As warehouseTablesAsDatasets lists a warehouse table.
const table = (connection: string, name: string) =>
  ({ id: `${connection}:${name}`, name, columns: [] }) as unknown as DatasetMeta;

const SALES = "6a1f0c1e-0000-4000-8000-000000000001";
const SALES_COPY = "6a1f0c1e-0000-4000-8000-000000000002";
const PAYROLL = "6a1f0c1e-0000-4000-8000-000000000003";
const LAKE = "9b2e0d2f-0000-4000-8000-0000000000aa";
const PG = "9b2e0d2f-0000-4000-8000-0000000000bb";

const ROWS: Row[] = [
  model({ name: "sales_model", source_table: "saas_sales", table_id: SALES }),
  model({ name: "payroll_model", source_table: "hr_salaries", table_id: PAYROLL }),
  model({
    name: "readings_model",
    source_kind: "warehouse",
    source_table: "live_test.readings",
    connection_id: LAKE,
  }),
  model({
    name: "pg_orders_model",
    source_kind: "warehouse",
    source_table: "public.orders",
    connection_id: PG,
  }),
];

describe("which table a governed model is built over", () => {
  it("a local model: the dataset it names, not another one with the same name", () => {
    const m = ROWS[0];
    expect(governedModelIsOver(m, local(SALES, "saas_sales"))).toBe(true);
    expect(governedModelIsOver(m, local(SALES_COPY, "saas_sales"))).toBe(false);
  });

  it("a local model that names no dataset: a local dataset of its name, in any case", () => {
    const m = model({ name: "legacy", source_table: "Orders" });
    expect(governedModelIsOver(m, local(SALES, "orders"))).toBe(true);
    expect(governedModelIsOver(m, local(SALES, "orders_2024"))).toBe(false);
    // Never a warehouse table, whatever it is called.
    expect(governedModelIsOver(m, table(PG, "orders"))).toBe(false);
  });

  it("a warehouse model: its table on its own connection", () => {
    const m = ROWS[2];
    expect(governedModelIsOver(m, table(LAKE, "live_test.readings"))).toBe(true);
    expect(governedModelIsOver(m, table(LAKE, "LIVE_TEST.READINGS"))).toBe(true);
    expect(governedModelIsOver(m, table(PG, "live_test.readings"))).toBe(false);
    expect(governedModelIsOver(m, table(LAKE, "live_test.other"))).toBe(false);
    expect(governedModelIsOver(m, local(SALES, "live_test.readings"))).toBe(false);
  });

  it("a warehouse model that names no connection: nothing", () => {
    const m = model({ name: "orphan", source_kind: "warehouse", source_table: "public.orders" });
    expect(governedModelIsOver(m, table(PG, "public.orders"))).toBe(false);
  });
});

describe("what an analyst is offered", () => {
  const names = (ds: DatasetMeta[]) => governedCatalogFrom(ds, ROWS).map((m) => m.name);

  it("a local analyst: the models over its own datasets only", () => {
    expect(names([local(SALES, "saas_sales")])).toEqual(["sales_model"]);
    expect(names([local(SALES, "saas_sales"), local(PAYROLL, "hr_salaries")])).toEqual([
      "sales_model",
      "payroll_model",
    ]);
  });

  it("a warehouse analyst: the models on its connection, and no local ones", () => {
    const lakehouse = [table(LAKE, "live_test.readings"), table(LAKE, "public.orders")];
    expect(names(lakehouse)).toEqual(["readings_model"]);
    expect(names([table(PG, "public.orders")])).toEqual(["pg_orders_model"]);
  });

  it("describes in the prompt exactly the models it may compile", () => {
    // What the plan is told and what it may name come from one rule; if they
    // drift, the plan names a model it cannot use or uses one it was not shown.
    for (const ds of [
      [local(SALES, "saas_sales")],
      [table(LAKE, "live_test.readings")],
      [local(SALES_COPY, "saas_sales"), table(PG, "public.orders")],
    ]) {
      const described = governedLinesFor(ds, ROWS)
        .filter((l) => l.startsWith("MODEL "))
        .map((l) => l.split(" ")[1]);
      expect(described).toEqual(names(ds));
    }
  });
});

describe("the cache the page reads", () => {
  beforeEach(() => {
    modelRows = ROWS.map((r) => ({ ...r, parameters: [] }));
  });

  it("loads where each model lives, and scopes by it", async () => {
    await ensureGovernedCatalog();
    expect(selected).toMatch(/\btable_id\b/);
    expect(selected).toMatch(/\bconnection_id\b/);
    expect(governedCatalogFor([table(LAKE, "live_test.readings")]).map((m) => m.name)).toEqual([
      "readings_model",
    ]);
    expect(governedCatalogFor([local(SALES, "saas_sales")]).map((m) => m.name)).toEqual([
      "sales_model",
    ]);
    // The dataset it names, carried from the row: not one that shares its name.
    expect(governedCatalogFor([local(SALES_COPY, "saas_sales")])).toEqual([]);
  });

  it("still knows every model, to look up the one a step used", async () => {
    await ensureGovernedCatalog();
    expect(governedModelsKnown().map((m) => m.name)).toEqual([
      "sales_model",
      "payroll_model",
      "readings_model",
      "pg_orders_model",
    ]);
  });
});

describe("the analyst page", () => {
  const page = readFileSync("src/routes/_authenticated/ai-analyst.tsx", "utf8");
  const ask = page.slice(
    page.indexOf("const askQuestion = useSingleFlight"),
    page.indexOf("const ask = useCallback"),
  );

  it("plans each question with the asking analyst's own catalog", () => {
    expect(ask).toContain("const catalog = governedCatalogFor(scope.datasets);");
    expect(ask).toMatch(/^\s*catalog,$/m);
  });

  it("no longer hands every analyst the catalog of every local dataset", () => {
    expect(page).not.toContain("governedCatalogFor(tables)");
  });
});
