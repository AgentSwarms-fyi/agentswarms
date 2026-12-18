// A dashboard's Query performance panel: server functions.
//
//   suggestFasterWidgetQuery   a faster version of one widget's own SQL, from
//                              the owner's default model, checked on the
//                              widget's engine by running both and comparing
//                              every row
//
// Only the dashboard's owner may ask: the faster version is for replacing the
// widget's SQL, which only the owner can do. Everything runs as them.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { QueryPlan } from "@/lib/queryPlan";
import type { Suggestion } from "@/lib/queryRewrite";

type Fail = { ok: false; error: string };

/** Shared with Query history's faster version: one budget for both. */
const SUGGEST_PER_MINUTE = 6;

const message = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 1000);

export const suggestFasterWidgetQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        dashboardId: z.string().uuid(),
        widgetId: z.string().min(1).max(80),
        /** The widget's latest logged run, for what it measured. */
        queryId: z.string().uuid().nullish(),
      })
      .strict()
      .parse(input),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | {
          ok: true;
          suggestion: Suggestion;
          /** The widget's own plan, as measured for the comparison. */
          plan: QueryPlan | null;
          /** The SQL the suggestion is a faster version of: the widget's own. */
          widgetSql: string;
        }
      | Fail
    > => {
      const { userId } = context as { userId: string };
      const { rateLimitedGlobal } = await import("@/utils/rateLimit.server");
      if (await rateLimitedGlobal(`query-suggest:${userId}`, SUGGEST_PER_MINUTE)) {
        return {
          ok: false,
          error: `You have asked for ${SUGGEST_PER_MINUTE} faster versions this minute. Try again in a moment.`,
        };
      }
      const wq = await import("@/utils/bi/widgetQuery.server");
      const ins = await import("@/utils/queryLog/insights.server");
      try {
        const w = await wq.loadOwnWidget(userId, data.dashboardId, data.widgetId);
        // What the widget's latest run took. Its row count is the dashboard's
        // wrapped query's, not the widget SQL's, unless the two are the same.
        let measured: Awaited<ReturnType<typeof ins.loadOwnQuery>> | null = null;
        if (data.queryId) {
          try {
            measured = await ins.loadOwnQuery(userId, data.queryId);
          } catch {
            measured = null;
          }
        }
        const row = wq.widgetAsQuery(
          userId,
          w,
          measured
            ? {
                row_count: measured.sql === w.sql ? measured.row_count : null,
                duration_ms: measured.duration_ms,
                bytes_scanned: measured.bytes_scanned,
              }
            : null,
        );
        let plan: QueryPlan | null = null;
        try {
          plan = { ...(await ins.planOn(userId, row, w.sql)), at: new Date().toISOString() };
        } catch {
          // The model can still be asked from the statement alone.
          plan = null;
        }
        const before = plan?.figures ?? null;
        const { askForFasterVersion, guardRewrite } =
          await import("@/utils/queryLog/suggest.server");
        const asked = await askForFasterVersion({
          userId,
          agentName: "Dashboard query performance",
          row,
          plan,
          advice: ins.adviceFor(row, plan),
          forWidget: true,
          check: async (sql) =>
            guardRewrite(row.engine, w.sql, sql, before) ??
            wq.checkWidgetRewrite(userId, w, sql, before),
        });
        if (!asked.ok) return asked;
        const s = asked.suggestion;
        const { auditEvent } = await import("@/utils/audit.server");
        auditEvent({
          userId,
          action: "bi.widget_faster_query",
          resourceType: "bi_dashboard",
          resourceId: data.dashboardId,
          detail: {
            widget: w.id,
            engine: w.engine,
            model: s.model,
            rewritten: Boolean(s.sql),
            check: s.check?.status ?? "none",
            same_results: s.check?.same_results ?? undefined,
          },
        });
        return { ok: true, suggestion: s, plan, widgetSql: w.sql };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );
