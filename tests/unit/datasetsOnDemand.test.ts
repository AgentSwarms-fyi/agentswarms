// R566: a page lists the datasets; a query loads the ones it names.
//
// MEASURED on the 8080 stack: opening the AI Analyst page, with nothing asked,
// read every row of all 50 datasets the account can see into the browser —
// 36,894 rows, 13 MB of row JSON, 104 requests, the slowest 2.8 s. The Data
// Catalog, the workbench, a dashboard and the report designer did the same on
// every open, to show a list of names and columns.
//
// Behavioural: the real sqlEngine over a fake database and a fake browser
// engine, counting what is read and when.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { datasetsNamedIn } from "@/lib/namedDatasets";

type Listed = Record<string, unknown> & { id: string; name: string };

const h = vi.hoisted(() => ({
  direct: [] as Array<Record<string, unknown>>,
  listError: null as null | { message: string },
  /** Rows per dataset id. */
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  /** Window reads per dataset id. */
  reads: {} as Record<string, number>,
  /** Dataset ids whose reads fail. */
  failing: new Set<string>(),
  /** Reads in flight per dataset id, and the most seen at once. */
  inFlight: {} as Record<string, number>,
  maxInFlight: {} as Record<string, number>,
  /** Holds every window read until released, when set. */
  gate: null as null | Promise<void>,
  registered: [] as string[],
  queries: [] as string[],
  prewarms: 0,
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      validator: () => b,
      inputValidator: () => b,
      middleware: () => b,
      handler: () => async () => ({ ok: true }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => ({
    // A save: no dataset of that name yet, a new one created, its rows written.
    insert: () =>
      table === "user_data_tables"
        ? { select: () => ({ single: async () => ({ data: { id: "new" }, error: null }) }) }
        : Promise.resolve({ error: null }),
    // A delete that worked.
    delete: () => ({
      eq: (_c: string, id: string) => ({ select: async () => ({ data: [{ id }], error: null }) }),
    }),
    select: (cols: string, opts?: { head?: boolean }) => {
      if (table === "user_data_tables" && cols === "id") {
        return { eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
      }
      if (table === "user_data_tables") {
        return {
          not: () => ({
            order: async () =>
              h.listError ? { data: null, error: h.listError } : { data: h.direct, error: null },
          }),
        };
      }
      if (opts?.head) {
        return {
          eq: async (_c: string, id: string) => ({ count: (h.rows[id] ?? []).length, error: null }),
        };
      }
      return {
        eq: (_c: string, id: string) => ({
          order: () => ({
            range: async (from: number, to: number) => {
              h.reads[id] = (h.reads[id] ?? 0) + 1;
              h.inFlight[id] = (h.inFlight[id] ?? 0) + 1;
              h.maxInFlight[id] = Math.max(h.maxInFlight[id] ?? 0, h.inFlight[id]);
              try {
                if (h.gate) await h.gate;
                await new Promise((r) => setTimeout(r, 5));
                if (h.failing.has(id)) return { data: null, error: { message: "read refused" } };
                return {
                  data: (h.rows[id] ?? []).slice(from, to + 1).map((row) => ({ row })),
                  error: null,
                };
              } finally {
                h.inFlight[id] -= 1;
              }
            },
          }),
        }),
      };
    },
  });
  return {
    supabase: {
      from,
      rpc: async (name: string) => {
        if (name === "shared_datasets") return { data: [], error: null };
        throw new Error(`unexpected rpc ${name}`);
      },
      auth: {
        getSession: async () => ({
          data: { session: { access_token: "tok", user: { id: "me" } } },
        }),
      },
    },
  };
});
vi.mock("@/utils/datasetRows.functions", () => ({
  datasetRowsGoThroughServer: async () => ({ ok: true, through: false }),
  readDatasetWindow: async () => ({ ok: true, rows: [] }),
  readSharedDataset: async () => ({ ok: true, rows: [] }),
  writeDatasetBatch: async () => ({ ok: true }),
}));
vi.mock("@/lib/browserDuckdb", () => ({
  dropBrowserTable: async () => {},
  isBrowserTableRegistered: (name: string) => h.registered.includes(name),
  prewarmBrowserEngine: () => {
    h.prewarms += 1;
  },
  registerBrowserTables: async (t: Array<{ name: string }>) => {
    h.registered.push(...t.map((x) => x.name));
  },
  // As the real one does: loads in flight go first (R210).
  runBrowserSql: async (sql: string) => {
    const { waitForLoads } = await import("@/lib/queryGate");
    await waitForLoads();
    h.queries.push(sql);
    return { rows: [], columns: [] };
  },
}));

const col = (name: string, type = "string") => ({ name, type });
const dataset = (id: string, name: string, over: Record<string, unknown> = {}): Listed => ({
  id,
  name,
  source_filename: null,
  columns: [col("id", "number"), col("region")],
  is_sample: false,
  user_id: "me",
  data_loaded_at: null,
  parquet_bytes: null,
  created_at: "2026-11-01T00:00:00Z",
  ...over,
});
const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, region: "north" }));

let engine: typeof import("@/lib/sqlEngine");

beforeEach(async () => {
  h.direct = [dataset("o", "orders"), dataset("c", "customers"), dataset("p", "payroll")];
  h.listError = null;
  h.rows = { o: rowsOf(3), c: rowsOf(2), p: rowsOf(4) };
  h.reads = {};
  h.failing = new Set();
  h.inFlight = {};
  h.maxInFlight = {};
  h.gate = null;
  h.registered = [];
  h.queries = [];
  h.prewarms = 0;
  // A fresh engine per test: its list, generation and loads are module state.
  vi.resetModules();
  engine = await import("@/lib/sqlEngine");
});

describe("listing", () => {
  it("reads names and columns and no rows", async () => {
    const list = await engine.listDatasets();
    expect(list.map((d) => d.name)).toEqual(["orders", "customers", "payroll"]);
    expect(list[0].columns.map((c) => c.name)).toEqual(["id", "region"]);
    expect(h.reads).toEqual({});
    expect(h.registered).toEqual([]);
  });

  it("does not know a count it has not read", async () => {
    const list = await engine.listDatasets();
    expect(list.every((d) => d.row_count === null)).toBe(true);
  });

  it("starts the engine as the page opens, so a first query does not wait for it", async () => {
    // The docs promise this; the engine is one cached file, the rows were the cost.
    h.listError = { message: "offline" };
    await expect(engine.listDatasets()).rejects.toThrow();
    expect(h.prewarms).toBe(1);
  });

  it("says why when the list cannot be read, as before", async () => {
    h.listError = { message: "permission denied" };
    await expect(engine.listDatasets()).rejects.toThrow(
      /could not list datasets: permission denied/,
    );
  });
});

describe("a query", () => {
  it("loads the datasets it names, and only those", async () => {
    await engine.listDatasets();
    await engine.runQuery("SELECT region, count(*) FROM orders GROUP BY region");
    expect(h.registered).toEqual(["orders"]);
    expect(Object.keys(h.reads)).toEqual(["o"]);
    expect(h.queries).toHaveLength(1);
  });

  it("loads every dataset a join names", async () => {
    await engine.listDatasets();
    await engine.runQueryUnlimited(
      'SELECT * FROM "orders" o JOIN main.customers c ON c.id = o.id',
      100,
    );
    expect(h.registered.sort()).toEqual(["customers", "orders"]);
    expect(h.reads.p).toBeUndefined();
  });

  it("starts the engine when it loads, too", async () => {
    await engine.listDatasets();
    h.prewarms = 0;
    await engine.runQuery("SELECT * FROM orders");
    expect(h.prewarms).toBeGreaterThan(0);
  });

  it("reads a dataset once for every query on the same page", async () => {
    await engine.listDatasets();
    await engine.runQuery("SELECT * FROM orders");
    await engine.runQuery("SELECT count(*) FROM orders");
    await engine.runQueryUnlimited("SELECT id FROM orders", 10);
    expect(h.reads.o).toBe(1);
    expect(h.queries).toHaveLength(3);
  });

  it("reads it again after the next list, as a page opening reads afresh", async () => {
    await engine.listDatasets();
    await engine.runQuery("SELECT * FROM orders");
    await engine.listDatasets();
    await engine.runQuery("SELECT * FROM orders");
    expect(h.reads.o).toBe(2);
  });

  it("lists first when nothing has listed yet", async () => {
    await engine.runQuery("SELECT * FROM customers");
    expect(h.registered).toEqual(["customers"]);
  });

  it("runs on what is here when the list cannot be read", async () => {
    h.listError = { message: "offline" };
    await engine.runQuery("SELECT 1");
    expect(h.queries).toEqual(["SELECT 1"]);
    expect(h.reads).toEqual({});
  });

  it("says why when a dataset it names cannot be read", async () => {
    h.failing.add("o");
    await engine.listDatasets();
    await expect(engine.runQuery("SELECT * FROM orders")).rejects.toThrow(/read refused/);
    expect(h.queries).toEqual([]);
  });

  it("names nothing it does not have", async () => {
    await engine.listDatasets();
    await engine.runQuery("SELECT 1 AS orders_total");
    expect(h.reads).toEqual({});
  });
});

describe("loads of one table", () => {
  it("are shared by queries that ask at once", async () => {
    await engine.listDatasets();
    await Promise.all([
      engine.runQuery("SELECT * FROM orders"),
      engine.runQuery("SELECT count(*) FROM orders"),
      engine.loadDatasets(["ORDERS"]),
    ]);
    expect(h.reads.o).toBe(1);
    expect(h.registered).toEqual(["orders"]);
  });

  it("never overlap, even across a new list", async () => {
    let release!: () => void;
    h.gate = new Promise((r) => {
      release = r;
    });
    await engine.listDatasets();
    const first = engine.runQuery("SELECT * FROM orders");
    await new Promise((r) => setTimeout(r, 10));
    await engine.listDatasets();
    const second = engine.runQuery("SELECT * FROM orders");
    await new Promise((r) => setTimeout(r, 10));
    release();
    await Promise.all([first, second]);
    // The second page's query read the rows again, after the first load.
    expect(h.reads.o).toBe(2);
    expect(h.maxInFlight.o).toBe(1);
    expect(h.registered).toEqual(["orders", "orders"]);
  });
});

describe("while a table loads", () => {
  it("a query that does not name it waits for it, as with a full load (R210)", async () => {
    let release!: () => void;
    h.gate = new Promise((r) => {
      release = r;
    });
    await engine.listDatasets();
    const load = engine.loadDatasets(["orders"]);
    const query = engine.runQuery("SELECT 1");
    await new Promise((r) => setTimeout(r, 15));
    expect(h.queries).toEqual([]);
    release();
    await Promise.all([load, query]);
    expect(h.queries).toEqual(["SELECT 1"]);
  });
});

describe("a dataset written in this tab", () => {
  const columns = [col("id", "number"), col("region")];

  it("is queried from what was written, not read back", async () => {
    await engine.listDatasets();
    await engine.saveDataset({
      userId: "me",
      tableName: "uploads",
      sourceFilename: "uploads.csv",
      rows: rowsOf(2),
      columns,
    });
    await engine.runQuery("SELECT * FROM uploads");
    expect(h.reads.new).toBeUndefined();
    expect(h.registered).toEqual(["uploads"]);
    expect(h.queries).toEqual(["SELECT * FROM uploads"]);
  });

  it("is forgotten once deleted, and not read again", async () => {
    await engine.listDatasets();
    await engine.deleteDataset("o", "orders");
    await engine.runQuery("SELECT * FROM orders");
    expect(h.reads.o).toBeUndefined();
  });
});

describe("loadDatasets", () => {
  it("gives each dataset with its count, and leaves out names it does not have", async () => {
    await engine.listDatasets();
    const got = await engine.loadDatasets(["payroll", "nonesuch"]);
    expect(got.map((d) => [d.name, d.row_count])).toEqual([["payroll", 4]]);
  });
});

describe("hydrateFromSupabase", () => {
  it("still loads every dataset, for a caller that wants them all, with counts", async () => {
    const all = await engine.hydrateFromSupabase();
    expect(h.registered.sort()).toEqual(["customers", "orders", "payroll"]);
    expect(all.map((d) => [d.name, d.row_count])).toEqual([
      ["orders", 3],
      ["customers", 2],
      ["payroll", 4],
    ]);
  });
});

describe("which datasets a statement names", () => {
  const names = ["orders", "customers", "orders_2023", "Ventes"];

  it("finds a name as a whole word, in any case, quoted or qualified", () => {
    expect(datasetsNamedIn("select * from ORDERS", names)).toEqual(["orders"]);
    expect(datasetsNamedIn('select * from "customers"', names)).toEqual(["customers"]);
    expect(datasetsNamedIn("select * from main.orders_2023", names)).toEqual(["orders_2023"]);
    expect(datasetsNamedIn("select * from ventes", names)).toEqual(["Ventes"]);
  });

  it("does not take part of a longer word for a name", () => {
    expect(datasetsNamedIn("select * from orders_2023", names)).toEqual(["orders_2023"]);
    expect(datasetsNamedIn("select order_id from preorders", names)).toEqual([]);
    expect(datasetsNamedIn("select ordersé from x", names)).toEqual([]);
  });

  it("finds a name after a part of it that is not one", () => {
    expect(datasetsNamedIn("select orders_x, 1 from orders", names)).toEqual(["orders"]);
  });

  it("errs towards reading: a column or a string of the same name counts", () => {
    expect(datasetsNamedIn("select customers from t", names)).toEqual(["customers"]);
    expect(datasetsNamedIn("select 'orders' as label", names)).toEqual(["orders"]);
  });

  it("finds a name at either end of the statement", () => {
    expect(datasetsNamedIn("orders", names)).toEqual(["orders"]);
  });

  it("gives a name once however often it appears", () => {
    expect(datasetsNamedIn("select orders.id from orders", names)).toEqual(["orders"]);
  });

  it("ignores an empty name", () => {
    expect(datasetsNamedIn("select 1", [""])).toEqual([]);
  });
});

describe("the pages", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  const PAGES = [
    "src/routes/_authenticated/ai-analyst.tsx",
    "src/routes/_authenticated/bi_.$dashboardId.tsx",
    "src/routes/_authenticated/bi_.report.$reportId.tsx",
    "src/routes/_authenticated/data-sql.tsx",
    "src/components/catalog/CatalogView.tsx",
    "src/components/bi/DataPrepTab.tsx",
    "src/components/bi/BiExploreDialog.tsx",
    "src/lib/chatBi.ts",
    "src/lib/docGen/biData.ts",
    "src/lib/docGen/build.ts",
  ];

  it("list datasets and none loads every one", () => {
    for (const f of PAGES) expect(read(f), f).not.toContain("hydrateFromSupabase");
  });

  it("the analyst loads its scope's datasets before a question, and starts on focus", () => {
    const src = read("src/routes/_authenticated/ai-analyst.tsx");
    expect(src).toContain("inScope = await loadDatasets(scoped.map((d) => d.name));");
    expect(src).toContain("datasets: inScope,");
    expect(src).toContain("onFocus={warmScope}");
  });

  it("the analyst's suggested questions read no rows", () => {
    // Found on 8080: the starter questions were worked out as the page opened,
    // and resolving their scope loaded every row of the analyst's dataset (11
    // requests for 9,994 rows) though they read only columns.
    const src = read("src/routes/_authenticated/ai-analyst.tsx");
    expect(src).toContain("if (!schemaOnly) inScope = await loadDatasets(");
    const starters = src.slice(src.indexOf("const startersFor = useRef"));
    const call = starters.slice(0, starters.indexOf("generateSuggestedQuestions({"));
    expect(call).toContain("await resolveScope({ schemaOnly: true });");
    // Only there: asking, re-running and charting a step need the rows.
    expect(src.split("schemaOnly: true").length - 1).toBe(1);
  });

  it("an analyst with past analyses is not sent for suggestions as it opens", () => {
    // Found on 8080 after the fix above: the suggestions are for an analyst
    // with nothing asked yet, but `thread` is empty for every analyst until
    // its analyses are read, so each open of one with history asked the model
    // (3.1 s) for questions the page then never showed.
    const src = read("src/routes/_authenticated/ai-analyst.tsx");
    const effect = src.slice(src.indexOf("const startersFor = useRef"));
    const guards = effect.slice(0, effect.indexOf('setStarters("loading")'));
    expect(guards).toContain("if (threadsOwner !== selected.id) return;");
    // The effect re-runs when the analyses land, or it never offers any.
    expect(effect).toContain("}, [selected, thread, threadsOwner, liveTurn, busy, resolveScope]);");
  });
});
