// Running a procedure (SQL round 5): `CALL name(args)` in the Query tab, a
// workflow SQL step or the Procedures dialog. What a procedure is, and how its
// arguments become values, is in src/lib/sqlProcedures.ts.
//
// ALL OR NOTHING. The statements run on one connection inside one
// transaction, each through runLakehouseStatement with `shared` set, so each
// gets every check a statement typed in the Query tab gets (schema access,
// read-only mounts, policies, what a write reads, table functions), and a
// change feed one of them reads moves with the transaction. A failure rolls
// everything back; a lost commit race retries the whole procedure, which
// re-reads the lakehouse as it is now.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  bindParams,
  literalFor,
  parseCall,
  splitStatements,
  type SqlProcedureDef,
} from "@/lib/sqlProcedures";
import type { SqlFunctionParam } from "@/lib/sqlFunctions";
import { auditEvent } from "@/utils/audit.server";
import {
  isWriteConflict,
  lakehouseConnection,
  retryDelayMs,
  runLakehouseStatement,
  WRITE_RETRIES,
  type LakehouseResult,
} from "@/utils/lakehouse/core.server";

export const SQL_PROCEDURES_MIGRATION = "20261228000000";

type RunOpts = NonNullable<Parameters<typeof runLakehouseStatement>[2]>;

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? `Procedures are not in the database yet: apply migration ${SQL_PROCEDURES_MIGRATION}.`
    : message;
}

/** One of the owner's procedures, or null. */
export async function loadProcedure(userId: string, name: string): Promise<SqlProcedureDef | null> {
  const { data, error } = await supabaseAdmin
    .from("lakehouse_procedures")
    .select("name, params, body")
    .eq("user_id", userId)
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(missingMigration(error.message));
  if (!data) return null;
  return {
    name: data.name,
    params: Array.isArray(data.params) ? (data.params as SqlFunctionParam[]) : [],
    body: data.body,
  };
}

/**
 * The arguments as values: one read that casts each to its parameter's type
 * and then to text, run through the statement path (so an argument that
 * reads a table is checked as that read). A NULL stays NULL.
 */
async function argumentValues(
  userId: string,
  proc: SqlProcedureDef,
  args: string[],
  opts: RunOpts,
): Promise<Map<string, string>> {
  const values = new Map<string, string>();
  if (!proc.params.length) return values;
  const select = proc.params
    .map((p, i) => `CAST(CAST((${args[i]}) AS ${p.type}) AS VARCHAR) AS a${i}`)
    .join(", ");
  let res: LakehouseResult;
  try {
    res = await runLakehouseStatement(userId, `SELECT ${select}`, {
      useCache: false,
      timeZone: opts.timeZone,
      timeoutMs: 30_000,
      auditVia: opts.auditVia,
      log: opts.log,
    });
  } catch (e) {
    throw new Error(`The arguments of ${proc.name}(): ${(e as Error).message}`);
  }
  const row = res.rows[0] ?? [];
  proc.params.forEach((p, i) => {
    const v = row[i];
    values.set(p.name, literalFor(v === null || v === undefined ? null : String(v), p.type));
  });
  return values;
}

export async function runProcedureCall(
  userId: string,
  sql: string,
  opts: RunOpts,
): Promise<LakehouseResult> {
  const started = Date.now();
  const call = parseCall(sql);
  if (!call) {
    throw new Error("Write a procedure call as CALL name(value, value), alone in the statement.");
  }
  const proc = await loadProcedure(userId, call.name);
  if (!proc) {
    throw new Error(
      `You have no procedure named ${call.name}(). Make one under Lakehouse → Functions → Procedures.`,
    );
  }
  if (call.args.length !== proc.params.length) {
    const want = proc.params.map((p) => `${p.name} ${p.type}`).join(", ");
    throw new Error(
      `${proc.name}() takes ${proc.params.length} ${proc.params.length === 1 ? "value" : "values"} (${want || "none"}); the call gives ${call.args.length}.`,
    );
  }
  const values = await argumentValues(userId, proc, call.args, opts);
  const statements = splitStatements(proc.body).map((s) => bindParams(s, values));
  if (!statements.length) throw new Error(`${proc.name}() has no statements.`);

  const audit = (status: string, detail: Record<string, unknown>) =>
    auditEvent({
      userId,
      action: "lakehouse.procedure",
      resourceType: "lakehouse",
      resourceName: proc.name,
      detail: {
        status,
        statements: statements.length,
        duration_ms: Date.now() - started,
        via: opts.auditVia,
        ...detail,
      },
    });

  for (let attempt = 0; ; attempt++) {
    const c = await lakehouseConnection();
    let step = 0;
    try {
      if (opts.timeZone && opts.timeZone !== "UTC") {
        // Checked by runLakehouseStatement on the first statement as well;
        // set here once, because a procedure's statements share the connection.
        const { isTimeZone } = await import("@/lib/timeZones");
        if (!isTimeZone(opts.timeZone))
          throw new Error(`"${opts.timeZone}" is not a time zone this server knows.`);
        await c.run(`SET TimeZone = '${opts.timeZone}'`);
      }
      await c.run("BEGIN TRANSACTION");
      const steps: { verb: string; rows: number | null }[] = [];
      let last: LakehouseResult | null = null;
      for (step = 0; step < statements.length; step++) {
        const res = await runLakehouseStatement(userId, statements[step]!, {
          ...opts,
          useCache: false,
          shared: { connection: c },
        });
        const verb = statements[step]!.trim().split(/\s+/)[0]!.toUpperCase();
        const count = res.kind === "select" ? res.row_count : Number(res.rows[0]?.[0] ?? NaN);
        steps.push({ verb, rows: Number.isFinite(count) ? count : null });
        last = res;
      }
      await c.run("COMMIT");
      audit("ok", { retries: attempt || undefined });
      return {
        ...last!,
        duration_ms: Date.now() - started,
        retries: attempt || undefined,
        procedure: { name: proc.name, steps },
      };
    } catch (e) {
      await c.run("ROLLBACK").catch(() => undefined);
      const message = (e as Error).message;
      if (isWriteConflict(message) && attempt < WRITE_RETRIES) {
        await new Promise((r) => setTimeout(r, retryDelayMs(attempt + 1)));
        continue;
      }
      audit("error", { failed_statement: step + 1, error: message.slice(0, 500) });
      // FOUND IN THE UI TEST: an engine message without a full stop ran into
      // the last sentence ("…2 values were supplied Nothing of …"), and one
      // ending in the engine's "LINE 1: …" excerpt put it after the caret.
      const said = message.trim() || "It failed";
      const end = said.includes("\n") ? "\n" : /[.!?]$/.test(said) ? " " : ". ";
      throw new Error(
        `${proc.name}(), statement ${step + 1} of ${statements.length}: ${said}${end}Nothing of the procedure was applied.`,
      );
    } finally {
      c.closeSync();
    }
  }
}
