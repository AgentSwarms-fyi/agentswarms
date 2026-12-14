// Server functions for procedures on the lakehouse (SQL round 5): list, save,
// run and delete. What a procedure is is in src/lib/sqlProcedures.ts; running
// one is utils/lakehouse/procedures.server.ts, reached through the statement
// path as CALL. Every save is recorded by the row-change audit (migration
// 20261228000000).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { SQL_FUNCTION_NAME_RE, type SqlFunctionParam } from "@/lib/sqlFunctions";
import {
  SQL_PROCEDURE_BODY_MAX,
  splitStatements,
  sqlProcedureShapeProblem,
} from "@/lib/sqlProcedures";
import { callerFailure } from "@/utils/callerLookup.server";

export type SqlProcedureView = {
  id: string;
  name: string;
  params: SqlFunctionParam[];
  body: string;
  description: string | null;
  updated_at: string;
};

export type SqlProcedureRun = {
  steps: { verb: string; rows: number | null }[];
  columns: string[];
  rows: (string | number | boolean | null)[][];
  duration_ms: number;
};

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? "Procedures are not in the database yet: apply migration 20261228000000."
    : message;
}

function toView(r: {
  id: string;
  name: string;
  params: unknown;
  body: string;
  description: string | null;
  updated_at: string;
}): SqlProcedureView {
  return {
    id: r.id,
    name: r.name,
    params: Array.isArray(r.params) ? (r.params as SqlFunctionParam[]) : [],
    body: r.body,
    description: r.description,
    updated_at: r.updated_at,
  };
}

export const listSqlProcedures = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<SqlProcedureView[]> => {
    const userId = await resolveCaller(data.access_token);
    const { data: rows, error } = await supabaseAdmin
      .from("lakehouse_procedures")
      .select("id, name, params, body, description, updated_at")
      .eq("user_id", userId)
      .order("name");
    if (error) throw new Error(missingMigration(error.message));
    return (rows ?? []).map(toView);
  });

export const saveSqlProcedure = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid().nullable().optional(),
        name: z.string().max(63, { message: "Name: up to 63 characters." }),
        params: z
          .array(z.object({ name: z.string().max(63), type: z.string().max(40) }))
          .max(16, { message: "A procedure takes at most 16 parameters." }),
        body: z.string().max(SQL_PROCEDURE_BODY_MAX, {
          message: `Statements: at most ${SQL_PROCEDURE_BODY_MAX.toLocaleString("en-US")} characters.`,
        }),
        description: z
          .string()
          .max(500, { message: "Description: at most 500 characters." })
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<SqlProcedureView> => {
    const userId = await resolveCaller(data.access_token);
    const def = {
      name: data.name.trim(),
      params: data.params.map((p) => ({ name: p.name.trim(), type: p.type })),
      body: data.body.trim(),
    };
    const shape = sqlProcedureShapeProblem(def);
    if (shape) throw new Error(shape);
    // Each statement must be one the Query tab runs: a read, or a write into
    // schema.table. Access is checked again, statement by statement, on every
    // call; this only refuses what could never run.
    const { classifyStatement, lakehouseConnection } =
      await import("@/utils/lakehouse/core.server");
    for (const [i, stmt] of splitStatements(def.body).entries()) {
      try {
        classifyStatement(stmt);
      } catch (e) {
        throw new Error(`Statement ${i + 1}: ${(e as Error).message}`);
      }
    }
    // A remote function is answered only by a statement's own passes, which a
    // procedure's statements do not take, so one calling it could never run.
    // Refused here, not at the first CALL (found in the SQL round 6 UI test).
    const { refuseRemoteFunctionsIn } = await import("@/utils/lakehouse/remoteFunctions.server");
    const c = await lakehouseConnection();
    try {
      await refuseRemoteFunctionsIn(
        c,
        userId,
        def.body,
        (named) =>
          `A procedure cannot call remote functions (${named}) yet: it runs each statement in a transaction of its own, where they are not answered. Call them in a statement of their own, such as CREATE OR REPLACE TABLE … AS SELECT …, and have the procedure read that table.`,
      );
    } finally {
      c.closeSync();
    }
    const row = {
      user_id: userId,
      name: def.name,
      params: def.params,
      body: def.body,
      description: data.description?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    const query = data.id
      ? supabaseAdmin
          .from("lakehouse_procedures")
          .update(row)
          .eq("user_id", userId)
          .eq("id", data.id)
      : supabaseAdmin.from("lakehouse_procedures").insert(row);
    const { data: saved, error } = await query
      .select("id, name, params, body, description, updated_at")
      .single();
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) {
        throw new Error(`You already have a procedure named ${def.name}().`);
      }
      throw new Error(missingMigration(error.message));
    }
    return toView(saved);
  });

/**
 * Run a procedure with values written as SQL (12.5, 'text', DATE '…', NULL),
 * exactly as `CALL name(…)` in the Query tab: through the statement path, so
 * it is checked, logged and limited the same way.
 */
export const runSqlProcedure = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: z.string().max(63),
        values: z.array(z.string().max(500)).max(16),
        time_zone: z.string().max(64).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<SqlProcedureRun> => {
    const userId = await resolveCaller(data.access_token);
    if (!SQL_FUNCTION_NAME_RE.test(data.name)) throw new Error("Choose one of your procedures.");
    for (const [i, v] of data.values.entries()) {
      if (!v.trim()) throw new Error(`Value ${i + 1}: write a value, like 12.5, 'text' or NULL.`);
    }
    const { runLakehouseStatement } = await import("@/utils/lakehouse/core.server");
    const res = await runLakehouseStatement(
      userId,
      `CALL ${data.name}(${data.values.map((v) => v.trim()).join(", ")})`,
      { useCache: false, timeZone: data.time_zone, auditVia: "procedure" },
    );
    return {
      steps: res.procedure?.steps ?? [],
      columns: res.columns.map((c) => c.name),
      rows: res.rows.slice(0, 50),
      duration_ms: res.duration_ms,
    };
  });

export const deleteSqlProcedure = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: gone, error } = await supabaseAdmin
      .from("lakehouse_procedures")
      .delete()
      .eq("user_id", userId)
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(missingMigration(error.message));
    if (!gone?.length) throw new Error("That procedure is not yours, or it was already deleted.");
    return { ok: true };
  });
