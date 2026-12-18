// A dashboard widget's own query, for the dashboard's Query performance panel:
// found on its owner's dashboard, run on the engine the widget runs on, and a
// faster version of it checked by running both and comparing every row.
//
// The query log holds what RAN: for most widgets the widget's SQL inside the
// dashboard's aggregation and filters (buildDirectQuerySql). A faster version
// that is to replace the widget's SQL has to be a version of the widget's SQL,
// so it is asked for and checked here, on the SQL the widget keeps.
//
// Nothing run here goes into anyone's query history: these are checks of a
// query already there, like a plan. The suggestion itself is audited.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { paramNamesIn } from "@/lib/biParams";
import { isReadStatement, planRoute, type PlanFigures } from "@/lib/queryPlan";
import type { RewriteCheck } from "@/lib/queryRewrite";
import { compareResults, ordersItsResult, type ResultSet } from "@/lib/sameResults";
import type { LoggedQuery } from "@/utils/queryLog/insights.server";
import type { WidgetJson } from "@/utils/bi/refresh.server";

/** The most rows a check compares; a widget that returns more is not compared. */
export const CHECK_ROWS = 10_000;

export type OwnWidget = {
  id: string;
  title: string;
  sql: string;
  /** The engine it runs on: "local", or the connection's provider. */
  engine: string;
  connectionId: string | null;
};

const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Every widget on a dashboard row, on every page. */
export function widgetsOf(dash: { widgets: unknown; pages: unknown }): WidgetJson[] {
  const out: WidgetJson[] = [];
  const seen = new Set<string>();
  const take = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const w of list as WidgetJson[]) {
      if (!w || typeof w !== "object" || !w.id || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push(w);
    }
  };
  if (Array.isArray(dash.pages)) {
    for (const p of dash.pages as Array<{ widgets?: unknown }>) take(p?.widgets);
  }
  take(dash.widgets);
  return out;
}

/**
 * The widget, from a dashboard the caller OWNS, with what a faster version of
 * it needs; or a refusal that says why it cannot have one.
 */
export async function loadOwnWidget(
  userId: string,
  dashboardId: string,
  widgetId: string,
): Promise<OwnWidget> {
  if (!isUuid(dashboardId)) throw new Error("That is not a dashboard.");
  const { data: dash, error } = await supabaseAdmin
    .from("bi_dashboards")
    .select("id, user_id, widgets, pages")
    .eq("id", dashboardId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!dash) throw new Error("Only the dashboard's owner can change its widgets' queries.");
  const w = widgetsOf(dash).find((x) => x.id === widgetId);
  if (!w) throw new Error("That widget is not on the dashboard any more.");
  const title = (w.title ?? "").trim() || "This widget";
  if (w.source?.kind === "semantic") {
    throw new Error(
      "This widget's query is written by its semantic model, so it is not rewritten here. The tips apply to the model's SQL.",
    );
  }
  if (!w.sql?.trim()) throw new Error(`${title} has no SQL of its own.`);
  const params = paramNamesIn(w.sql);
  if (params.length > 0) {
    throw new Error(
      `${title}'s SQL reads the dashboard's parameters (${params.map((p) => `{{${p}}}`).join(", ")}), so a faster version could only be checked at one value of them. Its tips still apply.`,
    );
  }
  if (!isReadStatement(w.sql)) throw new Error(`${title}'s SQL is not a single read.`);
  if (w.source?.kind === "warehouse" && w.source.connection_id) {
    const { loadWarehouseConnectionForUser } = await import("@/utils/warehouse/connections.server");
    const conn = await loadWarehouseConnectionForUser(
      supabaseAdmin,
      { connectionId: w.source.connection_id },
      userId,
    );
    return {
      id: w.id!,
      title,
      sql: w.sql,
      engine: conn.config.provider,
      connectionId: w.source.connection_id,
    };
  }
  return { id: w.id!, title, sql: w.sql, engine: "local", connectionId: null };
}

/**
 * The widget as a logged query, for the plan and the prompt: the engine and
 * connection it runs on, its own SQL, and what its latest run measured.
 */
export function widgetAsQuery(
  userId: string,
  w: OwnWidget,
  measured: Pick<LoggedQuery, "row_count" | "duration_ms" | "bytes_scanned"> | null,
): LoggedQuery {
  return {
    id: "",
    user_id: userId,
    engine: w.engine,
    via: "dashboard",
    connection_id: w.connectionId,
    sql: w.sql,
    status: "ok",
    row_count: measured?.row_count ?? null,
    duration_ms: measured?.duration_ms ?? null,
    bytes_scanned: measured?.bytes_scanned ?? null,
    engine_query_id: null,
  };
}

/** Run a statement as the widget does, out of the query history. */
async function runForCheck(userId: string, w: OwnWidget, sql: string): Promise<ResultSet> {
  if (w.engine === "local") {
    const { runLocalSqlUnrecorded } = await import("@/utils/bi/refresh.server");
    return runLocalSqlUnrecorded(userId, sql);
  }
  const { loadWarehouseConnectionForUser } = await import("@/utils/warehouse/connections.server");
  const conn = await loadWarehouseConnectionForUser(
    supabaseAdmin,
    { connectionId: w.connectionId ?? "" },
    userId,
  );
  const { executeWarehouseQuery } = await import("@/utils/warehouse/drivers.server");
  const res = await executeWarehouseQuery(conn.config, sql, CHECK_ROWS, {
    userId,
    notInHistory: true,
  });
  return { columns: res.columns.map((c) => c.name), rows: res.rows };
}

const engineWords = (engine: string) =>
  engine === "lakehouse"
    ? "The Lakehouse"
    : engine === "local"
      ? "The server's engine"
      : "The engine";

/**
 * Check a rewrite of the widget's SQL: its plan on the widget's engine, then
 * both statements run and every row compared. `before` is the widget's own
 * plan figures. Only a check that says `same_results: true` lets the rewrite
 * replace the widget's SQL.
 */
export async function checkWidgetRewrite(
  userId: string,
  w: OwnWidget,
  rewrite: string,
  before: PlanFigures | null,
): Promise<RewriteCheck> {
  const { planOn } = await import("@/utils/queryLog/insights.server");
  const row = widgetAsQuery(userId, w, null);
  const engine = engineWords(w.engine);
  let after: PlanFigures | null = null;
  // An engine that gives no plan (Spark, the object store) is still compared
  // row for row; only the before-and-after figures are missing.
  if (planRoute(row).kind !== "none") {
    try {
      after = (await planOn(userId, row, rewrite)).figures;
    } catch (e) {
      return {
        status: "failed",
        how: `${engine} refused it.`,
        error: ((e as Error)?.message ?? String(e)).slice(0, 600),
        before,
      };
    }
  }
  let mine: ResultSet;
  try {
    mine = await runForCheck(userId, w, w.sql);
  } catch (e) {
    return {
      status: "failed",
      how: `The widget's own query did not run, so there is nothing to compare with.`,
      error: ((e as Error)?.message ?? String(e)).slice(0, 600),
      before,
      after,
    };
  }
  let theirs: ResultSet;
  try {
    theirs = await runForCheck(userId, w, rewrite);
  } catch (e) {
    return {
      status: "failed",
      how: `${engine} refused it.`,
      error: ((e as Error)?.message ?? String(e)).slice(0, 600),
      before,
      after,
    };
  }
  const cap = Math.min(CHECK_ROWS, await rowCeiling(w.engine));
  const cmp = compareResults(mine, theirs, { cap, ordered: ordersItsResult(w.sql) });
  return {
    status: "passed",
    how: `${engine} ran both and compared what they returned.`,
    before,
    after,
    same_rows: mine.rows.length === theirs.rows.length,
    same_results: cmp.same,
    compared_rows: cmp.same === true ? cmp.rows : null,
    results_note: cmp.same === true ? null : cmp.why,
  };
}

/** The most rows the widget's engine hands back to a check. */
async function rowCeiling(engine: string): Promise<number> {
  if (engine === "local") return CHECK_ROWS;
  const { warehouseAbsMaxRows } = await import("@/utils/warehouse/governor.server");
  return warehouseAbsMaxRows();
}
