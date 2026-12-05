// R613: the SQL query tool's pick bounds tables AND connections.
//
// Turning on SQL query gives an agent the uploaded tables (sql_query) and,
// when its owner has any, the warehouse connections, the lakehouse among them
// (list_warehouse_tables, warehouse_query). The picker listed only tables and
// a pick bounded only tables: an agent narrowed to one sample table, with
// "Agent will only see 1 selected table" under the picker, was still offered
// every connection and could query them. On a swarm run that is the owner's
// data, for anyone who can start the run.
//
// What is real here: the registry, the scope rule, the refusal. What is fake:
// the database (answering the two reads the way PostgREST would) and the
// warehouse driver, which must never be reached for a refused connection.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const executed = vi.fn();
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (table: string) => fakeSb().from(table) },
}));
vi.mock("@/utils/warehouse/connections.server", () => ({
  loadWarehouseConnectionForUser: async (_sb: unknown, ref: { name?: string }) => ({
    id: "c",
    name: ref.name,
    provider: ref.name === "Lakehouse" ? "lakehouse" : "snowflake",
    config: {},
  }),
}));
vi.mock("@/utils/warehouse/drivers.server", () => ({
  executeWarehouseQuery: async (...a: unknown[]) => {
    executed(...a);
    return { columns: [{ name: "n" }], rows: [{ n: 1 }], row_count: 1, truncated: false };
  },
  listWarehouseTables: async () => [],
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: vi.fn() }));

import { sqlScopeHint, sqlToolScope } from "@/lib/sqlToolScope";
import { resolveAgentTools, type ToolConfigs } from "@/utils/tools/registry.server";

const USER = "00000000-0000-4000-8000-0000000000a1";
const TABLES = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "orders",
    columns: [],
    user_id: USER,
    is_sample: false,
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "saas_sales",
    columns: [],
    user_id: null,
    is_sample: true,
  },
];
const CONNECTIONS = [
  { name: "Lakehouse", provider: "lakehouse" },
  { name: "Snowflake prod", provider: "snowflake" },
];

function fakeSb() {
  return {
    from(table: string) {
      const result = () => {
        if (table === "user_data_tables") return { data: TABLES, error: null };
        if (table === "data_warehouse_connections") return { data: CONNECTIONS, error: null };
        if (table === "iam_group_members" || table === "iam_resource_grants")
          return { data: [], error: null };
        throw new Error(`unexpected read of ${table}`);
      };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "not", "or", "order", "limit", "eq", "in"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve().then(result).then(ok, bad);
      return q;
    },
  };
}

async function resolve(cfg: ToolConfigs) {
  return resolveAgentTools(
    { userId: USER, sb: fakeSb() as never },
    { enabledTools: ["sql_query"], toolConfigs: cfg },
  );
}

const names = (r: Awaited<ReturnType<typeof resolve>>) => r.tools.map((t) => t.function.name);
const describe_ = (r: Awaited<ReturnType<typeof resolve>>, tool: string) =>
  r.tools.find((t) => t.function.name === tool)?.function.description ?? "";

beforeEach(() => executed.mockReset());

describe("sqlToolScope", () => {
  it("nothing picked is everything, as before", () => {
    expect(sqlToolScope(undefined, undefined)).toEqual({ tables: null, connections: null });
    expect(sqlToolScope([], [" "])).toEqual({ tables: null, connections: null });
  });

  it("any pick is exactly what is picked, of both kinds", () => {
    expect(sqlToolScope(["saas_sales"], undefined)).toEqual({
      tables: ["saas_sales"],
      connections: [],
    });
    expect(sqlToolScope([], ["Lakehouse"])).toEqual({ tables: [], connections: ["Lakehouse"] });
    expect(sqlToolScope([" a ", "a", 3], ["L"])).toEqual({ tables: ["a"], connections: ["L"] });
  });

  it("words the picker's hint from the same rule", () => {
    expect(sqlScopeHint(sqlToolScope([], []), "The agent")).toBe(
      "No selection: the agent can query every table and every connection you can read.",
    );
    expect(sqlScopeHint(sqlToolScope(["saas_sales"], []), "The agent")).toBe(
      "The agent will only see 1 table, and no connection.",
    );
    expect(sqlScopeHint(sqlToolScope(["a", "b"], ["Lakehouse"]), "The node")).toBe(
      "The node will only see 2 tables and 1 connection.",
    );
    expect(sqlScopeHint(sqlToolScope([], ["Lakehouse"]), "The agent")).toBe(
      "The agent will only see 1 connection, and no uploaded table.",
    );
  });
});

describe("the registry offers what the pick allows", () => {
  it("nothing picked: every table and every connection", async () => {
    const r = await resolve({});
    expect(names(r)).toEqual(
      expect.arrayContaining(["sql_query", "list_warehouse_tables", "warehouse_query"]),
    );
    expect(describe_(r, "warehouse_query")).toContain('"Lakehouse" (lakehouse)');
    expect(describe_(r, "warehouse_query")).toContain('"Snowflake prod" (snowflake)');
  });

  it("a table picked: that table and NO connection (the R613 case)", async () => {
    const r = await resolve({ sql_table_names: ["saas_sales"] });
    expect(names(r)).toContain("sql_query");
    expect(describe_(r, "sql_query")).toContain("saas_sales");
    expect(describe_(r, "sql_query")).not.toContain("orders");
    expect(names(r)).not.toContain("warehouse_query");
    expect(names(r)).not.toContain("list_warehouse_tables");
  });

  it("a connection picked: that connection and no uploaded table", async () => {
    const r = await resolve({ sql_connection_names: ["Lakehouse"] });
    expect(names(r)).not.toContain("sql_query");
    expect(describe_(r, "warehouse_query")).toContain('"Lakehouse" (lakehouse)');
    expect(describe_(r, "warehouse_query")).not.toContain("Snowflake");
  });

  it("both picked: exactly those", async () => {
    const r = await resolve({ sql_table_names: ["orders"], sql_connection_names: ["Lakehouse"] });
    expect(describe_(r, "sql_query")).toContain("orders");
    expect(describe_(r, "sql_query")).not.toContain("saas_sales");
    expect(describe_(r, "warehouse_query")).not.toContain("Snowflake");
  });

  it("refuses a connection the model names but was not given, before any query", async () => {
    // The description only shapes the prompt; a model can type any name.
    const r = await resolve({ sql_connection_names: ["Lakehouse"] });
    const ctx = { userId: USER, sb: fakeSb() as never };
    const out = await r.handlers.get("warehouse_query")!(ctx, {
      connection: "Snowflake prod",
      sql: "SELECT * FROM payroll",
    });
    expect(JSON.parse(out).error).toBe(
      'This agent may not use the connection "Snowflake prod". It may use: Lakehouse.',
    );
    const listed = await r.handlers.get("list_warehouse_tables")!(ctx, {
      connection: "Snowflake prod",
    });
    expect(JSON.parse(listed).error).toMatch(/may not use the connection "Snowflake prod"/);
    expect(executed).not.toHaveBeenCalled();

    const ok = await r.handlers.get("warehouse_query")!(ctx, {
      connection: "Lakehouse",
      sql: "SELECT 1 AS n",
    });
    expect(JSON.parse(ok).rows).toEqual([{ n: 1 }]);
    expect(executed).toHaveBeenCalledTimes(1);
  });
});

describe("every reader of the pick uses the rule", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("chat carries connections, and a node's pick replaces both lists", () => {
    const chat = read("src/routes/api/chat.ts");
    expect(chat).toContain("connection_names");
    expect(chat).toMatch(
      /if \(callTables\.length > 0 \|\| callConns\.length > 0\) \{\s*merged\.sql_table_names = callTables;\s*merged\.sql_connection_names = callConns;/,
    );
  });

  it("an agent imported into a swarm keeps its connections", () => {
    expect(read("src/lib/agentToSwarmNode.ts")).toContain("out.sql_connection_names = sqlConns");
  });

  it("both pickers list connections and word the hint from the rule", () => {
    for (const [file, who] of [
      ["src/components/agents/AgentForm.tsx", '"The agent"'],
      ["src/components/swarms/NodeInspector.tsx", '"The node"'],
    ]) {
      const src = read(file);
      expect(src).toContain('.from("data_warehouse_connections")');
      expect(src).toContain('.select("id, name, provider")');
      expect(src).toMatch(/sqlScopeHint\(\s*sqlToolScope\(/);
      expect(src).toContain(who);
      // The old promise, made while connections stayed open, is gone.
      expect(src).not.toMatch(/will only see \$\{.*selected table/);
    }
  });

  it("document generation and the dataset page follow it too", () => {
    expect(read("src/utils/docGen.functions.ts")).toMatch(/sqlToolScope\(/);
    expect(read("src/lib/datasetPage.ts")).toMatch(/sqlToolScope\(/);
  });
});
