// Server functions behind Data engineering -> SQL Models: define models, build them,
// and read the build log.
//
// Every write goes through the service role with an explicit user_id pin, the
// same idiom the rest of the platform uses; the audit trigger on the table
// records every change under the owner's name, and a build audits its own row.
// The one exception is moving a model to the trash, which acts as the caller.
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import type { Database, Json } from "@/integrations/supabase/types";
import { trashErrorText } from "@/lib/trash";
import { auditEvent } from "@/utils/audit.server";
import {
  buildPlan,
  refNames,
  validateModelName,
  validateModelSql,
  sqlModelDefinition,
  validateTest,
  type SqlModelTest,
  keepsTable,
} from "@/lib/sqlModels";
import { fingerprintOf } from "@/lib/definitionFingerprint";
import { unversionedSave } from "@/lib/saveVersion";
import {
  buildSqlModels,
  loadModels,
  nextModelRunAt,
  type ModelResult,
  type SqlModelRow,
} from "@/utils/sqlModels/run.server";
import { callerFailure } from "@/utils/callerLookup.server";

/** One build, as the runs list returns it. */
export type SqlModelRunRow = {
  id: string;
  trigger: "manual" | "schedule" | "api";
  status: "running" | "success" | "partial" | "error";
  selected: string[];
  models: ModelResult[];
  error: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
};

type Fail = { ok: false; error: string };

/** A model as the list hands it to the editor, with its definition's fingerprint (R285). */
export type SqlModelListed = SqlModelRow & { fingerprint: string };

async function resolveCaller(accessToken: string): Promise<{ ok: true; userId: string } | Fail> {
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) return { ok: false, error: callerFailure(error, "Not signed in") };
  return { ok: true, userId: data.user.id };
}

/**
 * A client that acts as the caller. Moving a model to the trash goes through
 * it, never the service role: trash_object reads auth.uid() and moves only
 * what that person owns.
 */
function userClient(accessToken: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Server is missing Supabase configuration");
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
}

const testSchema = z.object({
  kind: z.enum(["not_null", "unique", "accepted_values", "range", "row_count_min"]),
  column: z.string().trim().max(200).nullable(),
  severity: z.enum(["error", "warn"]),
  values: z.array(z.string().max(500)).max(500).optional(),
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  count: z.number().int().min(0).optional(),
});

/** PostgREST's words for a column the database does not have yet. */
const MISSING_COLUMN = /Could not find the '[^']+' column|column "?[a-z_.]+"? .*does not exist/i;

export const sqlModelsList = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      | Fail
      | {
          ok: true;
          models: SqlModelListed[];
          schemas: { name: string; writable: boolean }[];
          /** name -> what it depends on, so the page can draw the graph. */
          deps: Record<string, string[]>;
          /** Names a ref points at that no model provides. */
          missing: Record<string, string[]>;
        }
    > => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      const models = await loadModels(caller.userId);
      const names = new Set(models.map((m) => m.name));

      const { accessibleSchemas } = await import("@/utils/lakehouse/core.server");
      const schemas = (await accessibleSchemas(caller.userId)).map((s) => ({
        name: s.name,
        // A mount is read-only, so it can be read by a model and never written.
        writable: s.user_id === caller.userId && !s.lake_source_id && !s.iceberg_catalog_id,
      }));

      const deps: Record<string, string[]> = {};
      const missing: Record<string, string[]> = {};
      for (const m of models) {
        const refs = refNames(m.sql);
        deps[m.name] = refs.filter((r) => names.has(r));
        const gone = refs.filter((r) => !names.has(r));
        if (gone.length) missing[m.name] = gone;
      }
      const listed = await Promise.all(
        models.map(async (m) => ({
          ...m,
          fingerprint: await fingerprintOf(sqlModelDefinition(m)),
        })),
      );
      return { ok: true, models: listed, schemas, deps, missing };
    },
  );

/**
 * Create or update a model.
 *
 * The graph is validated with the CANDIDATE row in place, not after saving it:
 * a model that would close a cycle is refused while the project still builds,
 * rather than saved and discovered at the next build when nothing runs.
 */
export const sqlModelSave = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid().nullable().optional(),
        name: z.string().trim().min(1).max(63),
        description: z.string().trim().max(2000).nullable().optional(),
        schema_name: z.string().trim().min(1).max(200),
        sql: z.string().min(1).max(200_000),
        materialization: z.enum(["table", "view", "incremental", "history"]),
        // SQL round 3: incremental and history models (lib/sqlModelIncremental).
        unique_key: z
          .array(
            z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/, {
              message: "Unique key: each column is a plain name (letters, digits, underscores).",
            }),
          )
          .max(8, { message: "Unique key: at most 8 columns." })
          .optional(),
        updated_column: z
          .string()
          .regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/, {
            message: "Updated-at column: a plain column name (letters, digits, underscores).",
          })
          .nullable()
          .optional(),
        lookback_hours: z
          .number()
          .int({ message: "Lookback: a whole number of hours." })
          .min(0, { message: "Lookback: at least 0 hours." })
          .max(8760, { message: "Lookback: at most 8,760 hours (a year)." })
          .optional(),
        fresh_within_minutes: z
          .number()
          .int({ message: "Check every (minutes): a whole number from 5 to 1,440." })
          .min(5, { message: "Check every (minutes): 5 to 1,440; the shortest is 5." })
          .max(1440, { message: "Check every (minutes): 5 to 1,440; the longest is a day." })
          .nullable()
          .optional(),
        tests: z.array(testSchema).max(50),
        tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
        is_active: z.boolean().optional(),
        schedule: z.enum(["manual", "hourly", "daily", "weekly", "cron", "fresh"]),
        cron_expr: z.string().trim().max(200).nullable().optional(),
        timezone: z.string().trim().max(80).optional(),
        // The fingerprint of the definition this page opened or last saved
        // (R285). "Overwrite with mine" sends `overwrite` instead; an update
        // with neither is refused (R303).
        expected_fingerprint: z.string().length(64).optional(),
        overwrite: z.literal(true).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<(Fail & { stale?: boolean }) | { ok: true; id: string; fingerprint: string }> => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      if (data.id) {
        const refused = unversionedSave("model", {
          version: data.expected_fingerprint,
          overwrite: data.overwrite,
        });
        if (refused) return { ok: false, error: refused };
      }

      const nameError = validateModelName(data.name);
      if (nameError) return { ok: false, error: nameError };
      const sqlError = validateModelSql(data.sql);
      if (sqlError) return { ok: false, error: sqlError };
      for (const t of data.tests as SqlModelTest[]) {
        const e = validateTest(t);
        if (e) return { ok: false, error: e };
      }
      if (data.schedule === "fresh" && !data.fresh_within_minutes) {
        return {
          ok: false,
          error: "Keep fresh: say how often to check, in minutes (5 to 1,440).",
        };
      }
      // A spec that cannot build is said here, not by a build that fails
      // every night; the columns are checked again at each build.
      if (data.materialization === "incremental" || data.materialization === "history") {
        const keys = data.unique_key ?? [];
        if (data.materialization === "history" && !keys.length) {
          return {
            ok: false,
            error: "A history model needs a unique key: the columns that identify a row.",
          };
        }
        if (data.materialization === "incremental" && !keys.length && !data.updated_column) {
          return {
            ok: false,
            error:
              "An incremental model needs an updated-at column, a unique key, or both: with neither, every build would add every row again.",
          };
        }
        if ((data.lookback_hours ?? 0) > 0 && (!data.updated_column || !keys.length)) {
          return {
            ok: false,
            error:
              "Lookback: it needs an updated-at column to count back from and a unique key, so rows read again replace themselves.",
          };
        }
      }
      if (data.schedule === "cron") {
        const { validateCron } = await import("@/lib/cron");
        try {
          validateCron(data.cron_expr ?? "", data.timezone ?? null);
        } catch (e) {
          return { ok: false, error: (e as Error).message };
        }
      }

      // The target schema must be one the caller owns and can write. Checked
      // here so a bad target is a sentence in the editor rather than a build
      // that fails every night.
      const { accessibleSchemas } = await import("@/utils/lakehouse/core.server");
      const schema = (await accessibleSchemas(caller.userId)).find(
        (s) => s.name === data.schema_name,
      );
      if (!schema) return { ok: false, error: `No access to schema "${data.schema_name}"` };
      if (schema.user_id !== caller.userId) {
        return { ok: false, error: "A model can only be built into a schema you own" };
      }
      if (schema.lake_source_id || schema.iceberg_catalog_id) {
        return { ok: false, error: "Data-lake mounts are read-only" };
      }

      // A materialized view already owns (schema, table) globally, and a model
      // writing the same target would fight it every sweep. Refuse the collision
      // by name instead of letting two schedules overwrite each other.
      const { data: clash, error: clashErr } = await supabaseAdmin
        .from("lakehouse_materialized_views")
        .select("id")
        .eq("schema_name", data.schema_name)
        .eq("table_name", data.name)
        .maybeSingle();
      // An unreadable answer is not "no clash".
      if (clashErr) {
        return {
          ok: false,
          error: `Could not check whether ${data.schema_name}.${data.name} is a materialized view: ${clashErr.message}`,
        };
      }
      if (clash) {
        return {
          ok: false,
          error: `${data.schema_name}.${data.name} is already a materialized view. Delete it, or give the model another name.`,
        };
      }

      const existing = await loadModels(caller.userId);
      // FOUND IN R285: the save wrote over whatever was stored, so a save from
      // another tab undid this one's. Runs write this row too, so its
      // updated_at cannot say who changed it; the definition's fingerprint can.
      const stored = data.id ? existing.find((m) => m.id === data.id) : undefined;
      if (stored && data.expected_fingerprint) {
        if ((await fingerprintOf(sqlModelDefinition(stored))) !== data.expected_fingerprint) {
          return {
            ok: false,
            stale: true,
            error: "This model was changed in another tab or session after this page read it",
          };
        }
      }
      const candidate = {
        id: data.id ?? "new",
        name: data.name,
        schema_name: data.schema_name,
        sql: data.sql,
        materialization: data.materialization,
        tests: data.tests as SqlModelTest[],
        is_active: data.is_active ?? true,
      };
      const others = existing.filter((m) => m.id !== data.id);
      if (others.some((m) => m.name === data.name)) {
        return { ok: false, error: `You already have a model called ${data.name}` };
      }

      // FOUND IN R103. A build runs DROP <the other shape> IF EXISTS on the
      // target and then CREATE OR REPLACE, and the name IS the target. A model
      // given the name of a table it never built took that table: stored as a
      // view, it dropped it outright; stored as a table, it replaced it. The
      // materialized-view clash above was checked, and an ordinary table was
      // not. A model keeping the target it already has is rebuilding its own
      // output. A new model, or one moved to a new name or schema, must find
      // the name free.
      const previous = data.id ? existing.find((m) => m.id === data.id) : undefined;
      const retargeted =
        !previous || previous.schema_name !== data.schema_name || previous.name !== data.name;
      if (retargeted) {
        let taken: boolean;
        try {
          const { lakehouseTableExists } = await import("@/utils/lakehouse/core.server");
          taken = await lakehouseTableExists(data.schema_name, data.name);
        } catch (e) {
          return {
            ok: false,
            error: `Could not check whether ${data.schema_name}.${data.name} is free: ${(e as Error).message}`,
          };
        }
        if (taken) {
          return {
            ok: false,
            error:
              `${data.schema_name}.${data.name} already exists, and this model did not build it. ` +
              `Building the model would replace it${data.materialization === "view" ? " (a view-stored model drops the table first)" : ""}. ` +
              `Give the model another name, or drop the table first if replacing it is what you mean.`,
          };
        }
      }
      try {
        buildPlan([...others, candidate]);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }

      const patch = {
        user_id: caller.userId,
        name: data.name,
        description: data.description ?? null,
        schema_name: data.schema_name,
        sql: data.sql,
        materialization: data.materialization,
        tests: data.tests as unknown as Json,
        tags: data.tags ?? [],
        is_active: data.is_active ?? true,
        schedule: data.schedule,
        cron_expr: data.schedule === "cron" ? (data.cron_expr ?? null) : null,
        timezone: data.timezone ?? "UTC",
        next_run_at: nextModelRunAt(
          data.schedule,
          new Date(),
          data.cron_expr,
          data.timezone,
          data.fresh_within_minutes,
        ),
        updated_at: new Date().toISOString(),
      };
      // The columns of SQL round 3 (migration 20261225010000). Written with
      // every save, so switching a model back to a plain table clears them.
      const kept = {
        unique_key: keepsTable(data.materialization) ? (data.unique_key ?? []) : [],
        updated_column: keepsTable(data.materialization) ? (data.updated_column ?? null) : null,
        lookback_hours: data.materialization === "incremental" ? (data.lookback_hours ?? 0) : 0,
        fresh_within_minutes:
          data.schedule === "fresh" ? (data.fresh_within_minutes ?? null) : null,
      };
      const usesKept = keepsTable(data.materialization) || data.schedule === "fresh";
      const write = (values: typeof patch | (typeof patch & typeof kept)) => {
        if (!data.id) return supabaseAdmin.from("sql_models").insert(values);
        let q = supabaseAdmin
          .from("sql_models")
          .update(values)
          .eq("id", data.id)
          .eq("user_id", caller.userId);
        // The check above read the row; this update lands only on that read, so
        // a write in between (a build finishing, another tab) is not overwritten.
        if (stored) q = q.eq("updated_at", stored.updated_at);
        return q;
      };
      let { data: row, error } = await write({ ...patch, ...kept })
        .select("id")
        .maybeSingle();
      // Before the migration those columns do not exist. A model that uses
      // none of them saves as it always did (found in the UI test: every save
      // was refused, plain tables included); one that does says what to apply.
      if (error && MISSING_COLUMN.test(error.message)) {
        if (usesKept) {
          return {
            ok: false,
            error:
              "Incremental and History models, and the keep-fresh schedule, need migration 20261225010000. Apply it, then save again.",
          };
        }
        ({ data: row, error } = await write(patch).select("id").maybeSingle());
      }
      if (error) return { ok: false, error: error.message };
      if (!row) {
        if (stored) {
          return {
            ok: false,
            error:
              "The model was written to while this save was in progress (a build, or another tab). Nothing was saved; save again.",
          };
        }
        return { ok: false, error: "Model not found" };
      }
      return {
        ok: true,
        id: row.id as string,
        fingerprint: await fingerprintOf(
          sqlModelDefinition({ ...patch, ...kept, tests: data.tests as SqlModelTest[] }),
        ),
      };
    },
  );

/**
 * Move a model's definition to the trash. The table it built is left where it is.
 *
 * Dropping it would delete data the owner may still be reading from a
 * dashboard, an agent or another tool, and a definition is not the data. The
 * Lakehouse page is where a table is dropped, deliberately.
 */
export const sqlModelDelete = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({ data }): Promise<Fail | { ok: true; dependants: string[]; trashId: string }> => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      const models = await loadModels(caller.userId);
      const target = models.find((m) => m.id === data.id);
      if (!target) return { ok: false, error: "Model not found" };
      // Say what breaks rather than refusing: the owner may be deleting exactly
      // because they are about to rewrite the dependants.
      const dependants = models
        .filter((m) => m.id !== data.id && refNames(m.sql).includes(target.name))
        .map((m) => m.name);
      const { data: trashId, error } = await userClient(data.access_token).rpc("trash_object", {
        p_kind: "sql_model",
        p_id: data.id,
      });
      if (error || typeof trashId !== "string") {
        return { ok: false, error: trashErrorText(error, "move") };
      }
      return { ok: true, dependants, trashId };
    },
  );

/** Build now: the named models with their ancestors, or everything active. */
export const sqlModelsBuild = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        selected: z.array(z.string().trim().min(1).max(63)).max(200).optional(),
        /** Incremental and history models to drop and build again in full. */
        full_refresh: z.array(z.string().trim().min(1).max(63)).max(200).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      Fail | { ok: true; runId: string; status: string; models: ModelResult[]; error?: string }
    > => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      const res = await buildSqlModels({
        userId: caller.userId,
        selected: data.selected,
        trigger: "manual",
        fullRefresh: data.full_refresh,
      });
      return { ok: true, ...res };
    },
  );

export const sqlModelRunsList = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<Fail | { ok: true; runs: SqlModelRunRow[] }> => {
    const caller = await resolveCaller(data.access_token);
    if (!caller.ok) return caller;
    const { data: runs, error } = await supabaseAdmin
      .from("sql_model_runs")
      .select("*")
      .eq("user_id", caller.userId)
      .order("started_at", { ascending: false })
      .limit(data.limit ?? 25);
    if (error) return { ok: false, error: error.message };
    return { ok: true, runs: (runs ?? []) as unknown as SqlModelRunRow[] };
  });

/**
 * Run a model's SQL without materialising it, and show the first rows.
 *
 * The refs resolve against the tables that exist NOW, so a preview of a model
 * whose upstream has never been built says so plainly instead of returning an
 * empty grid that looks like a correct answer.
 */
export const sqlModelPreview = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        sql: z.string().min(1).max(200_000),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      | Fail
      | {
          ok: true;
          columns: { name: string; type: string }[];
          rows: Json[][];
          rendered: string;
          refs: string[];
        }
    > => {
      const caller = await resolveCaller(data.access_token);
      if (!caller.ok) return caller;
      const sqlError = validateModelSql(data.sql);
      if (sqlError) return { ok: false, error: sqlError };

      const models = await loadModels(caller.userId);
      const { quotedTarget, renderSql } = await import("@/lib/sqlModels");
      const targets = new Map(models.map((m) => [m.name, quotedTarget(m)]));
      let rendered: string;
      try {
        rendered = renderSql(data.sql, (n) => targets.get(n) ?? null);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
      try {
        const { runLakehouseStatement } = await import("@/utils/lakehouse/core.server");
        const res = await runLakehouseStatement(caller.userId, rendered, {
          rowCap: data.limit ?? 50,
          auditVia: "sql-model-preview",
          useCache: false,
        });
        return {
          ok: true,
          columns: res.columns,
          rows: res.rows as unknown as Json[][],
          rendered,
          refs: refNames(data.sql),
        };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
  );

/** Pause or resume a model without editing it. */
export const sqlModelToggle = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        id: z.string().uuid(),
        is_active: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<Fail | { ok: true }> => {
    const caller = await resolveCaller(data.access_token);
    if (!caller.ok) return caller;
    const { data: row, error } = await supabaseAdmin
      .from("sql_models")
      .update({ is_active: data.is_active, updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", caller.userId)
      .select("id, name")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!row) return { ok: false, error: "Model not found" };
    auditEvent({
      userId: caller.userId,
      action: data.is_active ? "sql_model.resume" : "sql_model.pause",
      resourceType: "sql_model",
      resourceId: row.id as string,
      resourceName: row.name as string,
      detail: { is_active: data.is_active },
    });
    return { ok: true };
  });
