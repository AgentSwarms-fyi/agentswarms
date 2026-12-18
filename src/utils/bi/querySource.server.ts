// What a query the dashboard editor runs says it ran for, in the query log.
//
// The editor refreshes widgets from the browser: in the browser's own engine,
// through the warehouse query route, through the metric runner. Each may say
// which dashboard and widget it ran for, and the server keeps that only for a
// dashboard the caller OWNS: the owner is who refreshes a dashboard in its
// editor, and a row claiming someone else's dashboard is dropped to a plain
// one rather than refused (the query still ran, and its record still lands).
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { QuerySource } from "@/lib/queryLog";

export type ForWidget = { dashboard_id?: unknown; widget_id?: unknown } | null | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The source to record, or null when there is none the caller may claim. */
export async function ownDashboardSource(
  userId: string,
  forWidget: ForWidget,
): Promise<QuerySource | null> {
  const id = forWidget?.dashboard_id;
  const item = forWidget?.widget_id;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (item !== undefined && item !== null && (typeof item !== "string" || item.length > 80)) {
    return null;
  }
  try {
    const { data } = await supabaseAdmin
      .from("bi_dashboards")
      .select("id")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return null;
    return { id, item: typeof item === "string" && item.trim() ? item : null };
  } catch {
    return null;
  }
}
