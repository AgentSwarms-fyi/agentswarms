// "Check setup" on a change-data-capture source: what its database must have
// turned on, read from the database itself, with the statement that turns on
// whatever is missing. Reads only, through the connection's own query path
// (executeWarehouseQuery), and never creates, advances or consumes anything.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { cdcMethodOf, pipelineCapability, type CdcMethod } from "@/lib/etlProviders";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import { executeWarehouseQuery, listWarehouseTables } from "@/utils/warehouse/drivers.server";
import type { WarehouseConfig } from "@/utils/warehouse/types";

export type CdcCheck = {
  what: string;
  /** null: it could not be read, so it is neither met nor missing. */
  ok: boolean | null;
  found: string;
  /** How to put it right, when it is missing. */
  fix?: string;
};
export type CdcCheckResult =
  | { ok: true; method: CdcMethod; ready: boolean; checks: CdcCheck[] }
  | { ok: false; error: string };

type Row = Record<string, unknown>;
/** Runs one read and gives its rows, keys in lower case. */
export type Ask = (sql: string) => Promise<Row[]>;

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const yes = (v: unknown) => /^(1|true|t|on|yes|y|enabled)$/i.test(text(v));

/** A check whose read may fail: the failure is what it found, not the end of the list. */
async function check(
  what: string,
  read: () => Promise<{ ok: boolean | null; found: string; fix?: string }>,
): Promise<CdcCheck> {
  try {
    const r = await read();
    return { what, ok: r.ok, found: r.found, ...(!r.ok && r.fix ? { fix: r.fix } : {}) };
  } catch (e) {
    const why = (e as Error).message.split("\n")[0]!.slice(0, 200);
    return { what, ok: null, found: `could not be read: ${why}` };
  }
}

type Target = { schema: string; table: string; column?: string; deletedColumn?: string };

const PROBES: Partial<Record<CdcMethod, (ask: Ask, t: Target) => Promise<CdcCheck[]>>> = {
  wal2json: (ask, t) =>
    Promise.all([
      check("Logical decoding", async () => {
        const v = text(Object.values((await ask("SHOW wal_level"))[0] ?? {})[0]);
        return {
          ok: v === "logical",
          found: `wal_level = ${v}`,
          fix: "ALTER SYSTEM SET wal_level = 'logical'; then restart the server (on RDS, rds.logical_replication = 1 in the parameter group)",
        };
      }),
      check("The wal2json plugin is allowed", async () => {
        const rows = await ask(
          "SELECT setting FROM pg_settings WHERE name = 'output_plugin_libraries'",
        );
        if (!rows.length)
          return { ok: true, found: "this server does not limit which plugins may decode" };
        const v = text(rows[0]!.setting);
        return {
          ok: /\*|wal2json/.test(v),
          found: `output_plugin_libraries = ${v || "(empty)"}`,
          fix: "ALTER SYSTEM SET output_plugin_libraries = 'wal2json'; then restart the server",
        };
      }),
      check("The user may replicate", async () => {
        const r = (
          await ask(
            "SELECT current_user::text AS who, (SELECT rolreplication OR rolsuper FROM pg_roles WHERE rolname = current_user) AS own, " +
              "EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member " +
              "WHERE u.rolname = current_user AND g.rolname = 'rds_replication') AS rds",
          )
        )[0]!;
        const ok = yes(r.own) || yes(r.rds);
        return {
          ok,
          found: ok ? `${text(r.who)} has the right` : `${text(r.who)} does not`,
          fix: `ALTER ROLE "${text(r.who)}" REPLICATION (on RDS, GRANT rds_replication TO "${text(r.who)}")`,
        };
      }),
      check("A free replication slot", async () => {
        const r = (
          await ask(
            "SELECT (SELECT count(*) FROM pg_replication_slots) AS used, current_setting('max_replication_slots')::int AS most",
          )
        )[0]!;
        return {
          ok: Number(r.used) < Number(r.most),
          found: `${text(r.used)} of ${text(r.most)} in use`,
          fix: "Raise max_replication_slots and restart the server, or drop a slot nothing reads. A pipeline that has already run holds its own",
        };
      }),
      check("Updates and deletes name their row", async () => {
        const r = (
          await ask(
            "SELECT c.relreplident::text AS ident, EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary) AS pk " +
              `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${lit(t.schema)} AND c.relname = ${lit(t.table)}`,
          )
        )[0];
        if (!r) return { ok: false, found: "no such table" };
        const ident = text(r.ident);
        return {
          ok: ident === "f" || ident === "i" || (ident === "d" && yes(r.pk)),
          found: yes(r.pk)
            ? "it has a primary key"
            : ident === "f"
              ? "it logs whole rows"
              : "it has no primary key",
          fix: `Give ${t.schema}.${t.table} a primary key, or ALTER TABLE "${t.schema}"."${t.table}" REPLICA IDENTITY FULL`,
        };
      }),
    ]),

  binlog: async (ask, t) => {
    const vars = new Map<string, string>();
    let failed = "";
    try {
      for (const r of await ask(
        "SHOW VARIABLES WHERE Variable_name IN ('log_bin', 'binlog_format', 'binlog_row_image', 'binlog_row_metadata', 'binlog_expire_logs_seconds', 'expire_logs_days', 'binlog_transaction_compression', 'log_bin_compress', 'binlog_row_value_options')",
      ))
        vars.set(text(r.variable_name).toLowerCase(), text(r.value));
    } catch (e) {
      failed = (e as Error).message;
    }
    const setting = (name: string, want: string, fix: string) =>
      check(`${name} = ${want}`, async () => {
        if (failed) throw new Error(failed);
        const v = vars.get(name);
        return {
          ok: v?.toUpperCase() === want,
          found: v === undefined ? "this server has no such setting" : `it is ${v || "empty"}`,
          fix,
        };
      });
    const persist = (n: string, v: string) =>
      `SET PERSIST ${n} = '${v}' (on MariaDB, SET GLOBAL and the server's configuration file; on RDS, the parameter group)`;
    return Promise.all([
      setting("log_bin", "ON", "Start the server with log_bin (on RDS, turn on automated backups)"),
      setting("binlog_format", "ROW", persist("binlog_format", "ROW")),
      setting("binlog_row_image", "FULL", persist("binlog_row_image", "FULL")),
      setting("binlog_row_metadata", "FULL", persist("binlog_row_metadata", "FULL")),
      // Changes written any of these ways would be passed over, not refused.
      check("The binlog is not compressed or partial", async () => {
        if (failed) throw new Error(failed);
        const on = [
          "binlog_transaction_compression",
          "log_bin_compress",
          "binlog_row_value_options",
        ]
          .map((n) => [n, vars.get(n) ?? ""] as const)
          .filter(([, v]) => !/^(off|0|)$/i.test(v));
        return {
          ok: !on.length,
          found: on.length ? on.map(([n, v]) => `${n} is ${v}`).join("; ") : "it is neither",
          fix: on
            .map(([n]) => persist(n, n === "binlog_row_value_options" ? "" : "OFF"))
            .join("; "),
        };
      }),
      check("The user may read the binlog", async () => {
        const g = (await ask("SHOW GRANTS")).map((r) => text(Object.values(r)[0])).join("\n");
        const all = /GRANT ALL PRIVILEGES ON \*\.\*/i.test(g);
        const reads = all || /REPLICATION SLAVE(?! ADMIN)/i.test(g);
        const sees = all || /REPLICATION CLIENT|BINLOG MONITOR|\bSUPER\b/i.test(g);
        return {
          ok: reads && sees,
          found:
            reads && sees
              ? "it has both rights"
              : `it lacks ${[reads ? "" : "REPLICATION SLAVE", sees ? "" : "REPLICATION CLIENT"].filter(Boolean).join(" and ")}`,
          fix: "GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO the connection's user",
        };
      }),
      check("How long binlogs are kept", async () => {
        if (failed) throw new Error(failed);
        const secs =
          Number(vars.get("binlog_expire_logs_seconds") || 0) ||
          Number(vars.get("expire_logs_days") || 0) * 86400;
        return {
          ok: true,
          found: secs
            ? `${Math.round((secs / 86400) * 10) / 10} days: run the pipeline more often than that`
            : "until someone purges them",
        };
      }),
      check("The table", async () => {
        const n = await ask(
          `SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ${lit(t.schema)} AND table_name = ${lit(t.table)}`,
        );
        return Number(n[0]?.n) ? { ok: true, found: "found" } : { ok: false, found: "not found" };
      }),
      // InnoDB carries a cascade out below the binlog, which has no word of it.
      check("No foreign key changes its rows", async () => {
        const n = await ask(
          `SELECT COUNT(*) AS n FROM information_schema.referential_constraints WHERE constraint_schema = ${lit(t.schema)} AND table_name = ${lit(t.table)} AND (delete_rule IN ('CASCADE', 'SET NULL') OR update_rule IN ('CASCADE', 'SET NULL'))`,
        );
        const some = Number(n[0]?.n);
        return some
          ? {
              ok: false,
              found: `${some} foreign key${some === 1 ? "" : "s"} with ON DELETE or ON UPDATE CASCADE or SET NULL`,
              fix: "Rows a cascade deletes or changes are not written to the binlog, so the target keeps them as they were. Delete or change them in the application instead, or replace the whole table each run",
            }
          : { ok: true, found: "none does" };
      }),
    ]);
  },

  mssql_cdc: (ask, t) => {
    const full = `[${t.schema}].[${t.table}]`;
    return Promise.all([
      check("Change data capture on the database", async () => {
        const r = await ask(
          "SELECT CAST(is_cdc_enabled AS int) AS is_on FROM sys.databases WHERE database_id = DB_ID()",
        );
        const on = yes(r[0]?.is_on);
        return { ok: on, found: on ? "on" : "off", fix: "EXEC sys.sp_cdc_enable_db" };
      }),
      check("Change data capture on the table", async () => {
        const r = (
          await ask(
            `SELECT CAST(is_tracked_by_cdc AS int) AS is_on FROM sys.tables WHERE object_id = OBJECT_ID(${lit(full)})`,
          )
        )[0];
        if (!r) return { ok: false, found: "no such table" };
        return {
          ok: yes(r.is_on),
          found: yes(r.is_on) ? "on" : "off",
          fix: `EXEC sys.sp_cdc_enable_table @source_schema = N${lit(t.schema)}, @source_name = N${lit(t.table)}, @role_name = NULL`,
        };
      }),
      check("The user may read what was captured", async () => {
        const n = await ask(
          `SELECT COUNT(*) AS n FROM cdc.change_tables WHERE source_object_id = OBJECT_ID(${lit(full)})`,
        );
        return Number(n[0]?.n)
          ? { ok: true, found: "it can" }
          : {
              ok: false,
              found: "it sees no capture of this table",
              fix: "GRANT SELECT ON SCHEMA::cdc TO the connection's user, and add it to the capture's gating role if it has one",
            };
      }),
      check("SQL Server Agent, which runs the capture", async () => {
        const r = (
          await ask(
            "SELECT status_desc FROM sys.dm_server_services WHERE servicename LIKE 'SQL Server Agent%'",
          )
        )[0];
        if (!r) return { ok: null, found: "not listed (Azure SQL Database runs its own)" };
        return {
          ok: /running/i.test(text(r.status_desc)),
          found: text(r.status_desc),
          fix: "Start the SQL Server Agent service (in a container, MSSQL_AGENT_ENABLED=true)",
        };
      }),
    ]);
  },

  logminer: (ask, t) =>
    Promise.all([
      check("ARCHIVELOG mode", async () => {
        const v = text((await ask("SELECT log_mode FROM v$database"))[0]?.log_mode);
        return {
          ok: v === "ARCHIVELOG",
          found: v || "unknown",
          fix: "As SYSDBA: SHUTDOWN IMMEDIATE; STARTUP MOUNT; ALTER DATABASE ARCHIVELOG; ALTER DATABASE OPEN",
        };
      }),
      check("Supplemental logging on the database", async () => {
        const v = text((await ask("SELECT supplemental_log_data_min AS v FROM v$database"))[0]?.v);
        return {
          ok: v !== "" && v !== "NO",
          found: v || "unknown",
          fix: "ALTER DATABASE ADD SUPPLEMENTAL LOG DATA",
        };
      }),
      check("Every column of the table is logged", async () => {
        const n = await ask(
          `SELECT COUNT(*) AS n FROM all_log_groups WHERE owner = ${lit(t.schema)} AND table_name = ${lit(t.table)} AND log_group_type = 'ALL COLUMN LOGGING'`,
        );
        const on = Number(n[0]?.n) > 0;
        return {
          ok: on,
          found: on ? "it is" : "it is not",
          fix: `ALTER TABLE "${t.schema}"."${t.table}" ADD SUPPLEMENTAL LOG DATA (ALL) COLUMNS`,
        };
      }),
      check("The user may mine the log", async () => {
        const count = async (sql: string) => Number((await ask(sql))[0]?.n);
        const p = await count(
          "SELECT COUNT(*) AS n FROM session_privs WHERE privilege = 'LOGMINING'",
        );
        const r = await count(
          "SELECT COUNT(*) AS n FROM session_roles WHERE role = 'SELECT_CATALOG_ROLE'",
        );
        return {
          ok: p > 0 && r > 0,
          found:
            p && r
              ? "it has both rights"
              : `it lacks ${[p ? "" : "LOGMINING", r ? "" : "SELECT_CATALOG_ROLE"].filter(Boolean).join(" and ")}`,
          fix: "GRANT LOGMINING, SELECT_CATALOG_ROLE TO the connection's user, and EXECUTE ON DBMS_LOGMNR",
        };
      }),
    ]),

  snowflake_changes: async (ask, t) => {
    const name = `${t.schema}.${t.table}`;
    const read = async () =>
      (await ask(`SHOW TABLES LIKE ${lit(t.table)} IN SCHEMA ${t.schema}`)).find(
        (r) => text(r.name).toUpperCase() === t.table.toUpperCase(),
      );
    return Promise.all([
      check("Change tracking on the table", async () => {
        const r = await read();
        if (!r) return { ok: false, found: "no such table" };
        return {
          ok: yes(r.change_tracking),
          found: text(r.change_tracking) || "OFF",
          fix: `ALTER TABLE ${name} SET CHANGE_TRACKING = TRUE`,
        };
      }),
      check("How far back Time Travel reaches", async () => {
        const days = Number((await read())?.retention_time ?? 0);
        return {
          ok: days > 0,
          found: days
            ? `${days} day${days === 1 ? "" : "s"}: run the pipeline more often than that`
            : "not at all",
          fix: `ALTER TABLE ${name} SET DATA_RETENTION_TIME_IN_DAYS = 1`,
        };
      }),
    ]);
  },

  bigquery_changes: (ask, t) =>
    Promise.all([
      check("Change history on the table", async () => {
        const r = await ask(
          `SELECT option_value FROM \`${t.schema}\`.INFORMATION_SCHEMA.TABLE_OPTIONS WHERE table_name = ${lit(t.table)} AND option_name = 'enable_change_history'`,
        );
        const on = yes(r[0]?.option_value);
        return {
          ok: on,
          found: on ? "on" : "off",
          fix: `ALTER TABLE \`${t.schema}.${t.table}\` SET OPTIONS (enable_change_history = TRUE)`,
        };
      }),
    ]),

  delta_cdf: (ask, t) =>
    Promise.all([
      check("Change data feed on the table", async () => {
        const rows = await ask(
          `SHOW TBLPROPERTIES ${t.schema}.${t.table} ('delta.enableChangeDataFeed')`,
        );
        const on = rows.some((r) => /^true$/i.test(text(r.value)));
        return {
          ok: on,
          found: on ? "on" : "off",
          fix: `ALTER TABLE ${t.schema}.${t.table} SET TBLPROPERTIES (delta.enableChangeDataFeed = true)`,
        };
      }),
    ]),
};

/** The checks one method makes, over any way of asking (the tests' included). */
export async function probeCdc(method: CdcMethod, ask: Ask, t: Target): Promise<CdcCheck[]> {
  const probe = PROBES[method];
  return probe ? probe(ask, t) : [];
}

/** Types a cursor can stand on: they order, and move forward. */
const MOVES = /int|serial|number|numeric|decimal|date|time|rowversion/i;

async function columnChecks(config: WarehouseConfig, t: Target): Promise<CdcCheck[]> {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const found = (await listWarehouseTables(config)).find(
    (x) => same(x.schema, t.schema) && same(x.name, t.table),
  );
  if (!found) return [{ what: "The table", ok: false, found: "not found" }];
  const of = (name?: string) => found.columns.find((c) => !!name && same(c.name, name));
  const at = of(t.column);
  const moves = !!at && MOVES.test(at.type);
  const out: CdcCheck[] = [
    {
      what: "The column that moves forward",
      ok: moves,
      found: !t.column
        ? "none chosen"
        : at
          ? `${at.name}, ${at.type}`
          : `the table has no ${t.column}`,
      ...(at && !moves
        ? { fix: "Choose a date, a time or a number that grows on every insert and update" }
        : {}),
    },
  ];
  if (t.deletedColumn) {
    const gone = of(t.deletedColumn);
    out.push({
      what: "The column that marks a row deleted",
      ok: !!gone,
      found: gone ? `${gone.name}, ${gone.type}` : `the table has no ${t.deletedColumn}`,
    });
  }
  return out;
}

/** The lakehouse: whether this user may read the table's changes, and how far back they go. */
async function lakeChecks(userId: string, t: Target): Promise<CdcCheck[]> {
  const { accessibleSchemas, lakehouseConnection } = await import("@/utils/lakehouse/core.server");
  const { policedReadRefusal } = await import("@/utils/lakehouse/publishGuard.server");
  const { readRefusal, tableSince } = await import("@/utils/lakehouse/changeFeeds.server");
  const deps = { accessibleSchemas, policedReadRefusal };
  const allowed = await accessibleSchemas(userId);
  const why = await readRefusal(deps, allowed, userId, t.schema, t.table);
  if (why) return [{ what: "You may read the table's changes", ok: false, found: why }];
  const c = await lakehouseConnection();
  try {
    return [
      { what: "You may read the table's changes", ok: true, found: "you may" },
      await check("The table", async () => {
        const since = await tableSince(c, t.schema, t.table);
        return since === null
          ? { ok: false, found: "not found" }
          : { ok: true, found: `its changes go back to snapshot ${since}` };
      }),
    ];
  } finally {
    c.closeSync();
  }
}

export async function checkCdcSetup(
  userId: string,
  a: {
    lakehouse?: boolean;
    connection_id?: string;
    cdc_method?: string;
    schema: string;
    table: string;
    cdc_column?: string;
    cdc_deleted_column?: string;
  },
): Promise<CdcCheckResult> {
  const t: Target = {
    schema: a.schema,
    table: a.table,
    column: a.cdc_column,
    deletedColumn: a.cdc_deleted_column,
  };
  const done = (method: CdcMethod, checks: CdcCheck[]): CdcCheckResult => ({
    ok: true,
    method,
    checks,
    ready: checks.length > 0 && checks.every((c) => c.ok !== false),
  });
  try {
    if (a.lakehouse) return done("lake_changes", await lakeChecks(userId, t));
    if (!a.connection_id) return { ok: false, error: "Choose a connection first." };
    const conn = await loadWarehouseConnectionForUser(
      supabaseAdmin,
      { connectionId: a.connection_id },
      userId,
    );
    const provider = conn.config.provider;
    const method = cdcMethodOf({ type: "database", provider, cdc_method: a.cdc_method });
    if (!method) {
      return {
        ok: false,
        error: pipelineCapability(provider)?.cdcWhyNot ?? `${provider} has no change log here`,
      };
    }
    if (method === "by_column") return done(method, await columnChecks(conn.config, t));
    const ask: Ask = async (sql) =>
      (await executeWarehouseQuery(conn.config, sql, 200, { timeoutMs: 20_000 })).rows.map((r) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v])),
      );
    return done(method, await probeCdc(method, ask, t));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The setup could not be checked" };
  }
}
