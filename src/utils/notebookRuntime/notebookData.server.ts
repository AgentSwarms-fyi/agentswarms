// A notebook's data, from its kernel: the lakehouse and the owner's
// connections, read and written as the notebook's owner (2026-12-16).
//
// The kernel holds no lakehouse credential and no connection's credential.
// It asks the app over its own session channel (/api/notebook/runtime/source,
// `part: "nb_*"`), and each call is answered as the session's owner, with the
// same rules the Lakehouse editor and the SQL workbench apply to them:
//
//   nb_lake_query   a SELECT runs through governSelect (schema grants and the
//                   owners' policies) and comes back as Parquet behind a
//                   presigned URL, the path ETL reads take (sandboxLake);
//                   any other statement (CREATE, INSERT, MERGE, DELETE…) runs
//                   through runLakehouseStatement, as from the editor, under
//                   its read and write time limits.
//   nb_lake_tables  the tables the owner may read, with their columns.
//   nb_lake_stage   presigned PUTs for a frame bound for one table, and
//   nb_lake_commit  its load, checked again (writeRefusal) when it lands.
//   nb_conn_list    the connections the owner may use: their own and those
//                   shared with them through an IAM grant.
//   nb_conn_query   a read-only query on one, brokered: the credential stays
//                   on the server, and the driver's row cap applies.
//   nb_conn_url     a SQLAlchemy URL for a write, for a connection the owner
//                   OWNS only, of a family a URL can carry: the rule ETL
//                   targets follow (only secrets the owner owns resolve).
//
// Unlike an ETL run, a notebook declares nothing in advance: its owner types
// the query as it goes. So each call builds a one-off LakeManifest from the
// request and its owner's rights, and sandboxLake applies them as it always
// does. Nothing here widens what the owner could do in the editor.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { auditEvent } from "@/utils/audit.server";
import type { LakeManifest, LakeWrite, LakeWriteMode } from "@/utils/lakehouse/sandboxLake.server";

export type NotebookSession = { sessionId: string; userId: string };

/** The parts this module answers; anything else is not its call. */
export const NOTEBOOK_DATA_PARTS = new Set([
  "nb_lake_query",
  "nb_lake_tables",
  "nb_lake_stage",
  "nb_lake_commit",
  "nb_conn_list",
  "nb_conn_query",
  "nb_conn_url",
]);

/** A statement or a query, at most this long. */
const MAX_SQL_CHARS = 200_000;
/** Rows a lake read stages unless the cell asks for another bound (max_rows). */
export const NOTEBOOK_LAKE_DEFAULT_ROWS = 1_000_000;

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });

function text(v: unknown, field: string, max = MAX_SQL_CHARS): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${field} is required`);
  if (v.length > max) throw new Error(`${field} is longer than ${max} characters`);
  return v;
}

/** `schema.table`, both plain identifiers or double-quoted ones, as the lakehouse names them. */
export function parseTableName(v: unknown): { schema: string; table: string } {
  const s = text(v, "table", 300).trim();
  const part = String.raw`(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))`;
  const m = new RegExp(`^${part}\\.${part}$`).exec(s);
  if (!m) {
    throw new Error(
      `"${s}" is not a lakehouse table name: write it as schema.table, for example analytics.orders`,
    );
  }
  const unq = (quoted: string | undefined, bare: string | undefined) =>
    quoted !== undefined ? quoted.replace(/""/g, '"') : (bare ?? "");
  return { schema: unq(m[1], m[2]), table: unq(m[3], m[4]) };
}

const MODES: LakeWriteMode[] = ["append", "replace", "upsert"];

function writeSpec(body: Record<string, unknown>): LakeWrite {
  const { schema, table } = parseTableName(body.table);
  const mode = (typeof body.mode === "string" ? body.mode : "append") as LakeWriteMode;
  if (!MODES.includes(mode)) throw new Error(`mode is one of ${MODES.join(", ")}`);
  const key = Array.isArray(body.key)
    ? body.key.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 255)
    : [];
  if (mode === "upsert" && !key.length) {
    throw new Error("An upsert needs key=[...]: the columns that identify a row");
  }
  return {
    label: `${schema}.${table}`,
    schema,
    table,
    mode,
    primaryKey: key,
  };
}

/** A manifest that allows exactly the one thing this call asks for. */
function readManifest(sql: string, maxRows: number | null): LakeManifest {
  return {
    reads: { q: { label: "notebook query", sql } },
    writes: {},
    ...(maxRows ? { rowLimit: maxRows } : {}),
  };
}

function writeManifest(w: LakeWrite): LakeManifest {
  return { reads: {}, writes: { w } };
}

function maxRowsOf(v: unknown): number | null {
  if (v === null) return null; // "all of it", asked for in so many words
  if (v === undefined) return NOTEBOOK_LAKE_DEFAULT_ROWS;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
    throw new Error("max_rows is a whole number of rows, or None for all of them");
  }
  return v;
}

async function lakeQuery(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const sql = text(body.sql, "sql");
  const core = await import("@/utils/lakehouse/core.server");
  const kind = core.classifyStatement(core.stripSqlComments(sql)).kind;
  if (kind === "select" && /^\s*(SELECT|WITH|FROM|\()/i.test(core.stripSqlComments(sql))) {
    const lake = await import("@/utils/lakehouse/sandboxLake.server");
    const out = await lake.lakeRead({
      userId: s.userId,
      sessionId: s.sessionId,
      manifest: readManifest(sql, maxRowsOf(body.max_rows)),
      id: "q",
      via: `notebook:${s.sessionId}`,
    });
    return ok({ kind: "rows", ...out });
  }
  // Everything else runs as the Lakehouse editor runs it, with its limits:
  // a DESCRIBE or SHOW answers rows, a write answers its count.
  const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
  const resources = await getPlatformResources();
  const seconds =
    kind === "select"
      ? resources.lakehouseQueryTimeoutSeconds
      : resources.lakehouseWriteTimeoutSeconds;
  const sr = await import("@/lib/statementRun");
  const res = await core.runLakehouseStatement(s.userId, sql, {
    auditVia: `notebook:${s.sessionId}`,
    timeoutMs: seconds * 1000,
    limitWhere: sr.EDITOR_LIMIT_WHERE,
    log: { via: "notebook" },
  });
  return ok({
    kind: "statement",
    statement: res.kind,
    columns: res.columns,
    rows: res.rows,
    row_count: res.row_count,
    truncated: res.truncated,
  });
}

export type LakeTableInfo = {
  schema: string;
  table: string;
  columns: { name: string; type: string }[];
};

/**
 * The lakehouse tables `userId` may read, each with its columns: the schemas
 * accessibleSchemas grants, read from the catalog's information_schema.
 * Shared by a notebook's `lake.tables()` and its assistant's context.
 */
export async function lakeTablesFor(
  userId: string,
  schema?: string | null,
): Promise<LakeTableInfo[]> {
  const core = await import("@/utils/lakehouse/core.server");
  const allowed = await core.accessibleSchemas(userId);
  const only = schema ? schema.toLowerCase() : null;
  const names = allowed
    .map((r) => r.name)
    .filter((n) => !only || n.toLowerCase() === only)
    .slice(0, 500);
  if (!names.length) return [];
  const c = await core.lakehouseConnection();
  try {
    const list = names.map((n) => `'${n.replace(/'/g, "''")}'`).join(", ");
    const rows = await (
      await c.run(
        `SELECT table_schema, table_name, column_name, data_type
         FROM information_schema.columns
         WHERE table_catalog = current_database() AND table_schema IN (${list})
         ORDER BY table_schema, table_name, ordinal_position
         LIMIT 20000`,
      )
    ).getRows();
    const tables = new Map<string, LakeTableInfo>();
    for (const [schemaName, table, column, type] of rows) {
      const k = `${String(schemaName)}.${String(table)}`;
      if (!tables.has(k))
        tables.set(k, { schema: String(schemaName), table: String(table), columns: [] });
      tables.get(k)!.columns.push({ name: String(column), type: String(type) });
    }
    return [...tables.values()];
  } finally {
    c.closeSync();
  }
}

/** The tables the owner may read, each with its columns. */
async function lakeTables(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const schema = typeof body.schema === "string" && body.schema ? body.schema : null;
  return ok({ tables: await lakeTablesFor(s.userId, schema) });
}

async function lakeStage(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const w = writeSpec(body);
  const lake = await import("@/utils/lakehouse/sandboxLake.server");
  const parts = typeof body.parts === "number" && Number.isInteger(body.parts) ? body.parts : 1;
  return ok(
    await lake.lakeStage({
      sessionId: s.sessionId,
      manifest: writeManifest(w),
      id: "w",
      parts,
      userId: s.userId,
      sendsHeaders: body.headers === true,
    }),
  );
}

async function lakeCommit(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const w = writeSpec(body);
  const lake = await import("@/utils/lakehouse/sandboxLake.server");
  const documents = Array.isArray(body.documents)
    ? body.documents.filter(
        (d): d is string =>
          typeof d === "string" && d.length > 0 && d.length <= 255 && !d.includes("\0"),
      )
    : undefined;
  const out = await lake.lakeCommit({
    userId: s.userId,
    sessionId: s.sessionId,
    manifest: writeManifest(w),
    loads: [
      {
        id: "w",
        batch: typeof body.batch === "string" ? body.batch : "",
        parts: typeof body.parts === "number" ? body.parts : 1,
        documents,
      },
    ],
    cursors: {},
    via: `notebook:${s.sessionId}`,
  });
  return ok({ table: w.label, mode: w.mode, rows: out.loads[0]?.rows ?? 0 });
}

export type ConnectionInfo = {
  id: string;
  name: string;
  provider: string;
  active: boolean;
  owned: boolean;
};

/** The connections `userId` owns and those shared with them, without any credential. */
export async function connectionsFor(userId: string): Promise<ConnectionInfo[]> {
  const out = await connList({ sessionId: "", userId });
  if (out.status !== 200) throw new Error((out.body as { error: string }).error);
  return (out.body as { connections: ConnectionInfo[] }).connections;
}

/** The owner's connections and those shared with them, without any credential. */
async function connList(s: NotebookSession): Promise<Answer> {
  const { resolveGrantedResourceIds } = await import("@/utils/iam.server");
  const granted = [
    ...(await resolveGrantedResourceIds(supabaseAdmin, s.userId, "warehouse_connection")),
  ].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  let q = supabaseAdmin
    .from("data_warehouse_connections")
    .select("id, name, provider, is_active, user_id")
    .order("name");
  q = granted.length
    ? q.or(`user_id.eq.${s.userId},id.in.(${granted.join(",")})`)
    : q.eq("user_id", s.userId);
  const { data, error } = await q;
  if (error) return refuse(503, `Could not list connections: ${error.message}`);
  return ok({
    connections: (data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      provider: r.provider,
      active: r.is_active,
      owned: r.user_id === s.userId,
    })),
  });
}

function connRef(v: unknown): { connectionId?: string; name?: string } {
  const ref = text(v, "connection", 200).trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)
    ? { connectionId: ref }
    : { name: ref };
}

async function connQuery(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const sql = text(body.sql, "sql");
  const [{ resolveGrantedResourceIds }, { loadWarehouseConnection }, { executeWarehouseQuery }] =
    await Promise.all([
      import("@/utils/iam.server"),
      import("@/utils/warehouse/connections.server"),
      import("@/utils/warehouse/drivers.server"),
    ]);
  const grantedIds = await resolveGrantedResourceIds(
    supabaseAdmin,
    s.userId,
    "warehouse_connection",
  );
  const conn = await loadWarehouseConnection(supabaseAdmin, connRef(body.connection), s.userId, {
    grantedIds,
  });
  const maxRows =
    typeof body.max_rows === "number" && body.max_rows > 0 ? body.max_rows : undefined;
  const res = await executeWarehouseQuery(conn.config, sql, maxRows, {
    userId: s.userId,
    log: { via: "notebook", connection: conn },
  });
  auditEvent({
    userId: s.userId,
    action: "warehouse.query",
    resourceType: "warehouse_connection",
    resourceId: conn.id,
    resourceName: conn.name,
    detail: { via: `notebook:${s.sessionId}`, rows: res.row_count, truncated: res.truncated },
  });
  return ok({
    connection: conn.name,
    columns: res.columns,
    rows: res.rows,
    row_count: res.row_count,
    truncated: res.truncated,
  });
}

async function connUrl(s: NotebookSession, body: Record<string, unknown>): Promise<Answer> {
  const [{ loadWarehouseConnection }, { sqlalchemyUrlFor }, { dbFamily }] = await Promise.all([
    import("@/utils/warehouse/connections.server"),
    import("@/utils/etl/service.server"),
    import("@/utils/etl/codegen"),
  ]);
  // Owned only: no grantedIds. A connection shared with the owner can be
  // queried (nb_conn_query) but its credential never reaches their code.
  let conn;
  try {
    conn = await loadWarehouseConnection(supabaseAdmin, connRef(body.connection), s.userId, {
      into: "sandbox",
    });
  } catch (e) {
    const why = (e as Error).message;
    return refuse(
      why === "Warehouse connection not found" ? 403 : 400,
      why === "Warehouse connection not found"
        ? "Writing needs a connection you own. A connection shared with you can be queried, not written from a notebook."
        : why,
    );
  }
  const family = dbFamily(conn.provider);
  if (!family) {
    return refuse(
      400,
      `A notebook writes to Postgres, MySQL and SQL Server family connections; "${conn.name}" is ${conn.provider}. Load it with an ETL pipeline, or write to the lakehouse and query it there.`,
    );
  }
  auditEvent({
    userId: s.userId,
    action: "warehouse.credential_to_sandbox",
    resourceType: "warehouse_connection",
    resourceId: conn.id,
    resourceName: conn.name,
    detail: { via: `notebook:${s.sessionId}`, family },
  });
  return ok({
    connection: conn.name,
    family,
    url: sqlalchemyUrlFor(conn.config),
    // What the kernel installs to reach it, as ETL does.
    driver: family === "postgres" ? "psycopg2-binary" : family === "mysql" ? "pymysql" : "pymssql",
  });
}

/**
 * One nb_* call for a notebook session. Errors are the owner's to read in
 * their cell: the message says what was refused and why, never a stack.
 */
export async function notebookDataPart(
  part: string,
  body: Record<string, unknown>,
  s: NotebookSession,
): Promise<Answer> {
  try {
    switch (part) {
      case "nb_lake_query":
        return await lakeQuery(s, body);
      case "nb_lake_tables":
        return await lakeTables(s, body);
      case "nb_lake_stage":
        return await lakeStage(s, body);
      case "nb_lake_commit":
        return await lakeCommit(s, body);
      case "nb_conn_list":
        return await connList(s);
      case "nb_conn_query":
        return await connQuery(s, body);
      case "nb_conn_url":
        return await connUrl(s, body);
      default:
        return refuse(400, `Unknown part ${part}`);
    }
  } catch (e) {
    const { redactLakehouseSecrets } = await import("@/utils/lakehouse/core.server");
    return refuse(400, redactLakehouseSecrets((e as Error).message));
  }
}
