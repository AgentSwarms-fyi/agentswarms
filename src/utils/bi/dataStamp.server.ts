// When a dashboard's data last changed, and how often it refreshes (R576),
// read with the service role after the caller's access has been checked.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * When a dashboard's data last changed, and how often it refreshes on its own
 * (R576). An open view asks this every minute, which costs two small reads,
 * and fetches the rows themselves only when this moves.
 */
export type DashboardDataStamp = {
  /** The newest widget result's refresh time; null before the first refresh. */
  data_at: string | null;
  /** The document's last save, for a page that shows definitions too. */
  doc_at: string | null;
  schedule: {
    cadence: string;
    at_hour: number;
    weekday: number;
    next_run_at: string;
  } | null;
};

export async function dashboardDataStamp(
  dashboardId: string,
  docAt: string | null,
): Promise<DashboardDataStamp> {
  const [latest, sched] = await Promise.all([
    supabaseAdmin
      .from("bi_widget_results")
      .select("refreshed_at")
      .eq("dashboard_id", dashboardId)
      .order("refreshed_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("bi_schedules")
      .select("enabled, cadence, at_hour, weekday, next_run_at")
      .eq("dashboard_id", dashboardId)
      .maybeSingle(),
  ]);
  if (latest.error) throw new Error(latest.error.message);
  const s = sched.data;
  return {
    data_at: latest.data?.refreshed_at ?? null,
    doc_at: docAt,
    schedule:
      s && s.enabled
        ? {
            cadence: s.cadence,
            at_hour: s.at_hour,
            weekday: s.weekday,
            next_run_at: s.next_run_at,
          }
        : null,
  };
}
