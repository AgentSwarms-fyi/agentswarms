// Server functions for remote functions on the lakehouse (SQL round 6): list,
// save and delete. A test call is testSqlFunction's (SELECT name(values)
// through the statement path, which registers remote functions too). What a
// remote function sends and expects is in src/lib/remoteFunctions.ts. Every
// save is recorded by the row-change audit (migration 20261229000000).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  REMOTE_FUNCTION_DESCRIPTION_MAX,
  REMOTE_FUNCTION_URL_MAX,
  remoteFunctionShapeProblem,
  type RemoteFunctionDef,
} from "@/lib/remoteFunctions";
import { SQL_FUNCTION_MAX_PARAMS, type SqlFunctionParam } from "@/lib/sqlFunctions";
import { callerFailure } from "@/utils/callerLookup.server";

/** A remote function as the Remote tab lists it. */
export type RemoteFunctionView = {
  id: string;
  name: string;
  params: SqlFunctionParam[];
  returns: string;
  url: string;
  header_name: string | null;
  header_value: string | null;
  batch_size: number;
  timeout_seconds: number;
  cache_hours: number;
  description: string | null;
  updated_at: string;
};

export type RemoteFunctionList = {
  functions: RemoteFunctionView[];
  /** The hosts an admin allows; empty means the feature is off. */
  hosts: string[];
  /** Values one statement may send. */
  max_rows: number;
};

const MIGRATION = "20261229000000";
const COLUMNS =
  "id, name, params, returns, url, header_name, header_value, batch_size, timeout_seconds, cache_hours, description, updated_at";

async function resolveCaller(accessToken: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Not signed in"));
  return data.user.id;
}

function missingMigration(message: string): string {
  return /relation|does not exist|schema cache/i.test(message)
    ? `Remote functions are not in the database yet: apply migration ${MIGRATION}.`
    : message;
}

function toView(r: Record<string, unknown>): RemoteFunctionView {
  return {
    id: String(r.id),
    name: String(r.name),
    params: Array.isArray(r.params) ? (r.params as SqlFunctionParam[]) : [],
    returns: String(r.returns),
    url: String(r.url),
    header_name: (r.header_name as string | null) ?? null,
    header_value: (r.header_value as string | null) ?? null,
    batch_size: Number(r.batch_size),
    timeout_seconds: Number(r.timeout_seconds),
    cache_hours: Number(r.cache_hours),
    description: (r.description as string | null) ?? null,
    updated_at: String(r.updated_at),
  };
}

export const listRemoteFunctions = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<RemoteFunctionList> => {
    const userId = await resolveCaller(data.access_token);
    const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
    const settings = await getPlatformResources();
    const { data: rows, error } = await supabaseAdmin
      .from("lakehouse_remote_functions")
      .select(COLUMNS)
      .eq("user_id", userId)
      .order("name");
    if (error) throw new Error(missingMigration(error.message));
    return {
      functions: (rows ?? []).map((r) => toView(r as Record<string, unknown>)),
      hosts: settings.remoteFunctionHosts,
      max_rows: settings.remoteFunctionMaxRowsPerStatement,
    };
  });

const PARAM = z.object({
  name: z.string().max(63, { message: "Parameter name: up to 63 characters." }),
  type: z.string().max(40, { message: "Parameter type: choose one from the list." }),
});

/** Save a new remote function, or change one (with `id`). */
export const saveRemoteFunction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid().nullable().optional(),
        name: z.string().max(63, { message: "Name: up to 63 characters." }),
        params: z.array(PARAM).max(SQL_FUNCTION_MAX_PARAMS, {
          message: `A function takes at most ${SQL_FUNCTION_MAX_PARAMS} parameters.`,
        }),
        returns: z.string().max(40, { message: "Returns: choose a type from the list." }),
        url: z.string().max(REMOTE_FUNCTION_URL_MAX, {
          message: `URL: at most ${REMOTE_FUNCTION_URL_MAX.toLocaleString("en-US")} characters.`,
        }),
        header_name: z.string().max(64, { message: "Header: up to 64 characters." }).nullable(),
        header_value: z
          .string()
          .max(500, { message: "Header value: at most 500 characters." })
          .nullable(),
        batch_size: z.number().int({ message: "Rows per request: a whole number." }),
        timeout_seconds: z.number().int({ message: "Wait for an answer: whole seconds." }),
        cache_hours: z.number().int({ message: "Keep answers: whole hours." }),
        description: z
          .string()
          .max(REMOTE_FUNCTION_DESCRIPTION_MAX, {
            message: `Description: at most ${REMOTE_FUNCTION_DESCRIPTION_MAX} characters.`,
          })
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<RemoteFunctionView> => {
    const userId = await resolveCaller(data.access_token);
    const def: RemoteFunctionDef = {
      name: data.name.trim(),
      params: data.params.map((p) => ({ name: p.name.trim(), type: p.type })),
      returns: data.returns,
      url: data.url.trim(),
      headerName: data.header_name?.trim() || null,
      headerValue: data.header_value?.trim() || null,
      batchSize: data.batch_size,
      timeoutSeconds: data.timeout_seconds,
      cacheHours: data.cache_hours,
    };
    const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
    const settings = await getPlatformResources();
    const shape = remoteFunctionShapeProblem(def, settings.remoteFunctionHosts);
    if (shape) throw new Error(shape);

    const { lakehouseConnection } = await import("@/utils/lakehouse/core.server");
    const { builtinFunctionNames, sqlWordNames } =
      await import("@/utils/lakehouse/userFunctions.server");
    const c = await lakehouseConnection();
    try {
      // A temporary macro would hide the built-in in the owner's statements.
      if ((await builtinFunctionNames(c)).has(def.name)) {
        throw new Error(`Name: ${def.name}() is a built-in function; choose another name.`);
      }
      if ((await sqlWordNames(c)).has(def.name)) {
        throw new Error(
          `Name: ${def.name} is a word SQL keeps for itself, so it cannot be called as a function; choose another name.`,
        );
      }
    } finally {
      c.closeSync();
    }
    // One name, one function: not one of the owner's SQL functions either.
    const { data: sqlFn } = await supabaseAdmin
      .from("lakehouse_functions")
      .select("id")
      .eq("user_id", userId)
      .eq("name", def.name)
      .maybeSingle();
    if (sqlFn) throw new Error(`You already have a SQL function named ${def.name}().`);
    if (data.id) {
      const { data: old, error } = await supabaseAdmin
        .from("lakehouse_remote_functions")
        .select("id")
        .eq("user_id", userId)
        .eq("id", data.id)
        .maybeSingle();
      if (error) throw new Error(missingMigration(error.message));
      if (!old) throw new Error("That function is not yours, or it was deleted. Reload the list.");
    }
    // The header's secret must resolve now, toward this host: a missing
    // secret, or one shared with the owner for other hosts only, is said here
    // rather than on the first statement. The value itself is not kept.
    if (def.headerValue) {
      const { resolveSecretRefs } = await import("@/utils/secrets.server");
      try {
        await resolveSecretRefs(userId, def.headerValue, { sendTo: [def.url] });
      } catch (e) {
        throw new Error(`Header value: ${(e as Error).message}`);
      }
    }
    const row = {
      user_id: userId,
      name: def.name,
      params: def.params,
      returns: def.returns,
      url: def.url,
      header_name: def.headerName,
      header_value: def.headerValue,
      batch_size: def.batchSize,
      timeout_seconds: def.timeoutSeconds,
      cache_hours: def.cacheHours,
      description: data.description?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    const query = data.id
      ? supabaseAdmin
          .from("lakehouse_remote_functions")
          .update(row)
          .eq("user_id", userId)
          .eq("id", data.id)
      : supabaseAdmin.from("lakehouse_remote_functions").insert(row);
    const { data: saved, error } = await query.select(COLUMNS).single();
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) {
        throw new Error(`You already have a remote function named ${def.name}().`);
      }
      throw new Error(missingMigration(error.message));
    }
    return toView(saved as Record<string, unknown>);
  });

export const deleteRemoteFunction = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const userId = await resolveCaller(data.access_token);
    const { data: gone, error } = await supabaseAdmin
      .from("lakehouse_remote_functions")
      .delete()
      .eq("user_id", userId)
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(missingMigration(error.message));
    if (!gone?.length) throw new Error("That function is not yours, or it was already deleted.");
    return { ok: true };
  });
