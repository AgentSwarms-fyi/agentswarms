// Server functions for your own SQL functions on the lakehouse (SQL round 5):
// list, save, test and delete. What a function is, and why its body may read
// nothing but its parameters, is in src/lib/sqlFunctions.ts; the engine-side
// checks are in utils/lakehouse/userFunctions.server.ts. Every save is
// recorded by the row-change audit (migration 20261227000000).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  SQL_FUNCTION_BODY_MAX,
  SQL_FUNCTION_DESCRIPTION_MAX,
  SQL_FUNCTION_MAX_PARAMS,
  SQL_FUNCTION_NAME_RE,
  type SqlFunctionDef,
  type SqlFunctionParam,
} from "@/lib/sqlFunctions";
import { callerFailure } from "@/utils/callerLookup.server";

/** A function as the Functions dialog lists it. */
export type SqlFunctionView = {
  id: string;
  name: string;
  params: SqlFunctionParam[];
  body: string;
  returns: string | null;
  description: string | null;
  updated_at: string;
};

const NAME = z.string().max(63, { message: "Name: up to 63 characters." });
const PARAM = z.object({
  name: z.string().max(63, { message: "Parameter name: up to 63 characters." }),
  type: z.string().max(40, { message: "Parameter type: choose one from the list." }),
});

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? "Your SQL functions are not in the database yet: apply migration 20261227000000."
    : message;
}

function toView(r: {
  id: string;
  name: string;
  params: unknown;
  body: string;
  returns: string | null;
  description: string | null;
  updated_at: string;
}): SqlFunctionView {
  return {
    id: r.id,
    name: r.name,
    params: Array.isArray(r.params) ? (r.params as SqlFunctionParam[]) : [],
    body: r.body,
    returns: r.returns,
    description: r.description,
    updated_at: r.updated_at,
  };
}

export const listSqlFunctions = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<SqlFunctionView[]> => {
    const userId = await resolveCaller(data.access_token);
    const { data: rows, error } = await supabaseAdmin
      .from("lakehouse_functions")
      .select("id, name, params, body, returns, description, updated_at")
      .eq("user_id", userId)
      .order("name");
    if (error) throw new Error(missingMigration(error.message));
    return (rows ?? []).map(toView);
  });

/** Save a new function, or change one (with `id`). The engine checks the body first. */
export const saveSqlFunction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid().nullable().optional(),
        name: NAME,
        params: z.array(PARAM).max(SQL_FUNCTION_MAX_PARAMS, {
          message: `A function takes at most ${SQL_FUNCTION_MAX_PARAMS} parameters.`,
        }),
        body: z.string().max(SQL_FUNCTION_BODY_MAX, {
          message: `Body: at most ${SQL_FUNCTION_BODY_MAX.toLocaleString("en-US")} characters.`,
        }),
        returns: z.string().max(40).nullable(),
        description: z
          .string()
          .max(SQL_FUNCTION_DESCRIPTION_MAX, {
            message: `Description: at most ${SQL_FUNCTION_DESCRIPTION_MAX} characters.`,
          })
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<SqlFunctionView> => {
    const userId = await resolveCaller(data.access_token);
    const def: SqlFunctionDef = {
      name: data.name.trim(),
      params: data.params.map((p) => ({ name: p.name.trim(), type: p.type })),
      body: data.body.trim(),
      returns: data.returns || null,
    };
    const { ownerFunctions, functionProblem } =
      await import("@/utils/lakehouse/userFunctions.server");
    const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
    const others = await ownerFunctions(userId);
    // Renaming: the old name is no longer one of the others.
    if (data.id) {
      const { data: old } = await supabaseAdmin
        .from("lakehouse_functions")
        .select("name")
        .eq("user_id", userId)
        .eq("id", data.id)
        .maybeSingle();
      if (!old) throw new Error("That function is not yours, or it was deleted. Reload the list.");
      others.delete(old.name);
    }
    if (others.has(def.name)) throw new Error(`You already have a function named ${def.name}().`);
    // One name, one function: not one of the owner's remote functions either
    // (SQL round 6). No table yet means there are none.
    const { data: remoteFn } = await supabaseAdmin
      .from("lakehouse_remote_functions")
      .select("id")
      .eq("user_id", userId)
      .eq("name", def.name)
      .maybeSingle();
    if (remoteFn) throw new Error(`You already have a remote function named ${def.name}().`);
    const c = await lakehouseConnection();
    try {
      // A body calling one of the owner's remote functions would otherwise be
      // told there is no such function (found in the SQL round 6 UI test).
      const { refuseRemoteFunctionsIn } = await import("@/utils/lakehouse/remoteFunctions.server");
      await refuseRemoteFunctionsIn(
        c,
        userId,
        def.body,
        (named) =>
          `Body: a function of yours cannot call remote functions (${named}) yet. Call them in the statement itself, beside this function.`,
      );
      const problem = await functionProblem(c, def, others);
      if (problem) throw new Error(problem);
    } finally {
      c.closeSync();
    }
    const row = {
      user_id: userId,
      name: def.name,
      params: def.params,
      body: def.body,
      returns: def.returns,
      description: data.description?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    const query = data.id
      ? supabaseAdmin
          .from("lakehouse_functions")
          .update(row)
          .eq("user_id", userId)
          .eq("id", data.id)
      : supabaseAdmin.from("lakehouse_functions").insert(row);
    const { data: saved, error } = await query
      .select("id, name, params, body, returns, description, updated_at")
      .single();
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) {
        throw new Error(`You already have a function named ${def.name}().`);
      }
      throw new Error(missingMigration(error.message));
    }
    return toView(saved);
  });

/**
 * Call a saved function once with sample values, the way a statement would:
 * `SELECT name(v1, v2)`. Each value is written as SQL (a number, 'text' in
 * single quotes, NULL), and the call runs through the lakehouse statement
 * path, so it is checked, logged and limited like any other.
 */
export const testSqlFunction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: NAME,
        values: z.array(z.string().max(500)).max(SQL_FUNCTION_MAX_PARAMS),
        time_zone: z.string().max(64).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ value: string | null; type: string }> => {
    const userId = await resolveCaller(data.access_token);
    if (!SQL_FUNCTION_NAME_RE.test(data.name)) throw new Error("Choose one of your functions.");
    // Each sample value must be a single literal: no statement can be built
    // out of the boxes (a value is checked to parse as one expression).
    for (const [i, v] of data.values.entries()) {
      if (!v.trim()) throw new Error(`Value ${i + 1}: write a value, like 12.5, 'text' or NULL.`);
      if (/;|--|\/\*/.test(v.replace(/'(?:[^']|'')*'/g, "''"))) {
        throw new Error(`Value ${i + 1}: one value, like 12.5, 'text' or NULL.`);
      }
    }
    const { runLakehouseStatement } = await import("@/utils/lakehouse/core.server");
    const sql = `SELECT ${data.name}(${data.values.map((v) => v.trim()).join(", ")}) AS result`;
    const res = await runLakehouseStatement(userId, sql, {
      useCache: false,
      timeoutMs: 30_000,
      timeZone: data.time_zone,
    });
    const cell = res.rows[0]?.[0];
    return {
      value: cell === null || cell === undefined ? null : String(cell),
      type: res.columns[0]?.type ?? "",
    };
  });

export const deleteSqlFunction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: gone, error } = await supabaseAdmin
      .from("lakehouse_functions")
      .delete()
      .eq("user_id", userId)
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(missingMigration(error.message));
    if (!gone?.length) throw new Error("That function is not yours, or it was already deleted.");
    return { ok: true };
  });
