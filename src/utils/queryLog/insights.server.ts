// Plans and faster versions for logged queries (Query history): the server
// half. Loads a query from the caller's own history, asks the engine it ran
// on for a plan, has a model suggest a faster version and checks it on the
// same engine, and keeps both with the query (query_log_insights, migration
// 20261231010000), which is deleted with it.
//
// Nothing here is recorded in the query log: a plan or a check is a look at a
// query already there, not another query of the person's.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { adviseQuery } from "@/lib/queryAdvice";
import { keepPlan, planRoute, type PlanFigures, type QueryPlan } from "@/lib/queryPlan";
import { checkLocalReadOnlySql, checkWarehouseReadOnlySql } from "@/lib/sqlSafety";
import type { RewriteCheck, Suggestion } from "@/lib/queryRewrite";
import { QUERY_HISTORY_MIGRATION } from "@/lib/retention";

export type LoggedQuery = {
  id: string;
  user_id: string;
  engine: string;
  via: string;
  connection_id: string | null;
  sql: string;
  status: string;
  row_count: number | null;
  duration_ms: number | null;
  bytes_scanned: number | null;
  engine_query_id: string | null;
};

const COLUMNS =
  "id, user_id, engine, via, connection_id, sql, status, row_count, duration_ms, bytes_scanned, engine_query_id";

/** One query from the caller's own history, or a refusal that says why not. */
export async function loadOwnQuery(userId: string, id: string): Promise<LoggedQuery> {
  const { data, error } = await supabaseAdmin
    .from("query_log")
    .select(COLUMNS)
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    throw new Error(
      "That query is not in your history any more: it may have passed the history's retention.",
    );
  }
  return data as LoggedQuery;
}

/** What is kept with a query: its plan and its suggestion. */
export type StoredInsight = {
  plan: QueryPlan | null;
  suggestion: Suggestion | null;
};

export async function readInsight(queryId: string): Promise<StoredInsight> {
  const { data, error } = await supabaseAdmin
    .from("query_log_insights")
    .select("plan, plan_figures, plan_how, explained_at, suggestion")
    .eq("query_id", queryId)
    .maybeSingle();
  if (error || !data) return { plan: null, suggestion: null };
  return {
    plan:
      data.plan && data.explained_at
        ? {
            plan: data.plan,
            figures: (data.plan_figures ?? {}) as PlanFigures,
            how: data.plan_how ?? "",
            at: data.explained_at,
          }
        : null,
    suggestion: (data.suggestion ?? null) as Suggestion | null,
  };
}

/**
 * Keep a plan or a suggestion with its query. Returns whether it was kept: an
 * install without migration 20261231010000 still shows what was asked for,
 * and says it was not kept.
 */
export async function keepInsight(
  row: Pick<LoggedQuery, "id" | "user_id">,
  patch: {
    plan?: QueryPlan;
    suggestion?: Suggestion;
  },
): Promise<{ kept: boolean; why?: string }> {
  const values: Record<string, unknown> = {
    query_id: row.id,
    user_id: row.user_id,
    updated_at: new Date().toISOString(),
  };
  if (patch.plan) {
    values.plan = patch.plan.plan;
    values.plan_figures = patch.plan.figures as unknown as Json;
    values.plan_how = patch.plan.how;
    values.explained_at = patch.plan.at;
  }
  if (patch.suggestion) {
    values.suggestion = patch.suggestion as unknown as Json;
    values.suggested_at = patch.suggestion.at;
  }
  const { error } = await supabaseAdmin
    .from("query_log_insights")
    .upsert(values as never, { onConflict: "query_id" });
  if (!error) return { kept: true };
  console.warn("[query-history] insight not kept:", error.message);
  return {
    kept: false,
    why: /query_log_insights|schema cache|does not exist/i.test(error.message)
      ? `Not kept with the query: apply migration ${QUERY_HISTORY_MIGRATION} to keep plans and suggestions.`
      : "Not kept with the query.",
  };
}

const MEASURED_ON_LAKE =
  "EXPLAIN ANALYZE on the Lakehouse: the statement ran once more to be measured.";
const MEASURED_ON_SERVER =
  "EXPLAIN ANALYZE on the server's engine: the statement ran once more to be measured.";

/**
 * The plan for `sql` on the engine `row` ran on, as the person who owns the
 * query: their schema grants, their datasets, their connections. `sql` is the
 * logged statement, or a suggested rewrite of it.
 */
export async function planOn(
  userId: string,
  row: LoggedQuery,
  sql: string,
): Promise<Omit<QueryPlan, "at">> {
  if (row.engine === "lakehouse") {
    const { profileLakehouseSql } = await import("@/utils/lakehouse/profile.server");
    const p = await profileLakehouseSql(userId, sql);
    return {
      plan: keepPlan(p.plan),
      figures: {
        files_read: p.files_read,
        scan_rows: p.scan_rows,
        result_rows: p.result_rows,
        latency_ms: p.latency_ms,
      },
      how: MEASURED_ON_LAKE,
    };
  }
  if (row.engine === "local") {
    const { explainLocalSqlForUser } = await import("@/utils/bi/refresh.server");
    const { planTotalMs } = await import("@/lib/lakehouseProfile");
    const plan = await explainLocalSqlForUser(userId, sql);
    return {
      plan: keepPlan(plan),
      figures: { latency_ms: planTotalMs(plan) },
      how: MEASURED_ON_SERVER,
    };
  }
  const route = planRoute(row);
  if (route.kind === "browser") {
    throw new Error("This query ran in your browser, so its plan is read there.");
  }
  if (route.kind === "none") throw new Error(route.why);
  const { loadWarehouseConnectionForUser } = await import("@/utils/warehouse/connections.server");
  const conn = await loadWarehouseConnectionForUser(
    supabaseAdmin,
    { connectionId: row.connection_id ?? "" },
    userId,
  );
  const { explainWarehouseQuery } = await import("@/utils/warehouse/drivers.server");
  return explainWarehouseQuery(conn.config, sql, {
    userId,
    // BigQuery keeps the plan of the run itself; a rewrite has no run yet.
    engineQueryId: sql === row.sql ? row.engine_query_id : null,
  });
}

/** Whether a rewrite is a single read the engine's own guard would let run. */
export function rewriteIsRead(
  engine: string,
  sql: string,
): { ok: true } | { ok: false; why: string } {
  const local = ["lakehouse", "local", "browser", "objectstore", "spark"].includes(engine);
  // A warehouse query's engine is its provider (executeWarehouseQuery logs
  // config.provider), so the rewrite is read with that engine's quoting rules.
  const verdict = local ? checkLocalReadOnlySql(sql) : checkWarehouseReadOnlySql(sql, engine);
  if (verdict.ok) return { ok: true };
  return { ok: false, why: verdict.reason };
}

/**
 * Check a rewrite on the engine the query ran on. `before` is the original's
 * plan figures, for the comparison; for an engine that measures, the two
 * runs' row counts are compared too.
 */
export async function checkRewrite(
  userId: string,
  row: LoggedQuery,
  sql: string,
  before: PlanFigures | null,
): Promise<RewriteCheck> {
  const route = planRoute(row);
  if (route.kind === "browser") {
    return { status: "browser", how: "Checked in your browser, where the query ran." };
  }
  if (route.kind === "none") return { status: "unchecked", how: `Not checked. ${route.why}` };
  try {
    const p = await planOn(userId, row, sql);
    const measured =
      typeof before?.result_rows === "number" && typeof p.figures.result_rows === "number";
    return {
      status: "passed",
      how: route.measures
        ? `${engineName(row.engine)} ran it once to measure it, as it did the original.`
        : `${engineName(row.engine)} planned it without running it.`,
      before,
      after: p.figures,
      same_rows: measured ? before!.result_rows === p.figures.result_rows : null,
    };
  } catch (e) {
    return {
      status: "failed",
      how: `${engineName(row.engine)} refused it.`,
      error: ((e as Error)?.message ?? String(e)).slice(0, 600),
      before,
    };
  }
}

const engineName = (engine: string) =>
  engine === "lakehouse"
    ? "The Lakehouse"
    : engine === "local"
      ? "The server's engine"
      : "The engine";

/** The tips the rules give for a logged query, with what its plan says. */
export function adviceFor(row: LoggedQuery, plan: QueryPlan | null) {
  return adviseQuery({
    sql: row.sql,
    engine: row.engine,
    rowCount: row.row_count,
    durationMs: row.duration_ms,
    bytesScanned: row.bytes_scanned,
    plan: plan?.plan ?? null,
    figures: plan?.figures ?? null,
  });
}
