// What the SQL query tool may read: tables and connections, one rule.
//
// FOUND IN R613. Turning on SQL query gives an agent two kinds of data: the
// uploaded tables (sql_query) and, when its owner has any, the warehouse
// connections, the lakehouse among them (list_warehouse_tables and
// warehouse_query). The picker listed only tables, and a pick bounded only
// tables: an agent narrowed to one sample table, with "Agent will only see 1
// selected table" under the picker, could still query every warehouse and the
// lakehouse its owner had connected. On a swarm run, as the owner, for anyone
// who could start it.
//
// Now one pick covers both. No pick at all keeps the old widest setting (every
// table and every connection the caller can read), so agents saved without a
// pick behave as before. Any pick means exactly what is picked: tables only
// means no connection, a connection only means no uploaded table.
//
// Pure and import-free: the registry enforces it and both pickers word their
// hint with it, so the promise and the behaviour cannot drift apart.

export type SqlToolScope = {
  /** Uploaded tables the agent may read by name, or null for every one. */
  tables: string[] | null;
  /** Warehouse connections the agent may query by name, or null for every one. */
  connections: string[] | null;
};

function clean(list: readonly unknown[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export function sqlToolScope(
  tableNames?: readonly unknown[] | null,
  connectionNames?: readonly unknown[] | null,
): SqlToolScope {
  const tables = clean(tableNames);
  const connections = clean(connectionNames);
  if (tables.length === 0 && connections.length === 0) return { tables: null, connections: null };
  return { tables, connections };
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The line under a picker. `who` is "The agent" or "The node".
 */
export function sqlScopeHint(scope: SqlToolScope, who: string): string {
  if (scope.tables === null || scope.connections === null) {
    return `No selection: ${who.toLowerCase()} can query every table and every connection you can read.`;
  }
  const t = scope.tables.length;
  const c = scope.connections.length;
  const tables = count(t, "table", "tables");
  const conns = count(c, "connection", "connections");
  if (t > 0 && c > 0) return `${who} will only see ${tables} and ${conns}.`;
  if (t > 0) return `${who} will only see ${tables}, and no connection.`;
  return `${who} will only see ${conns}, and no uploaded table.`;
}
