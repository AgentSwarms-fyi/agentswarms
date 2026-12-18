// Query history's Plan and Faster version tabs: server functions.
//
//   explainLoggedQuery   the plan of one query in the caller's history, from
//                        the engine it ran on
//   keepBrowserPlan      the plan the page read in the browser, for a query
//                        that ran there, kept with the query
//   suggestFasterQuery   a model's faster version, checked on the same engine
//   keepBrowserCheck     the browser's check of a suggestion, for a query
//                        that ran there
//
// Only the query's owner may ask (query_log.user_id), and everything runs as
// them: their schema grants, their datasets, their connections, their model
// rules and budget. What is asked for is kept with the query
// (query_log_insights) and deleted with it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isReadStatement, PLAN_MAX_CHARS, planRoute, type QueryPlan } from "@/lib/queryPlan";
import {
  droppedMeaningFunctions,
  parseRewriteReply,
  type RewriteCheck,
  type Suggestion,
} from "@/lib/queryRewrite";

type Fail = { ok: false; error: string };

const figuresSchema = z
  .object({
    files_read: z.number().nonnegative().nullish(),
    scan_rows: z.number().nonnegative().nullish(),
    result_rows: z.number().nonnegative().nullish(),
    est_rows: z.number().nonnegative().nullish(),
    est_bytes: z.number().nonnegative().nullish(),
    partitions_total: z.number().nonnegative().nullish(),
    partitions_read: z.number().nonnegative().nullish(),
    latency_ms: z.number().nonnegative().nullish(),
  })
  .strict();

const EXPLAIN_PER_MINUTE = 20;
const SUGGEST_PER_MINUTE = 6;

const message = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 1000);

export const explainLoggedQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; plan: QueryPlan; kept: boolean; keptWhy?: string } | Fail> => {
      const { userId } = context as { userId: string };
      const { rateLimitedGlobal } = await import("@/utils/rateLimit.server");
      if (await rateLimitedGlobal(`query-explain:${userId}`, EXPLAIN_PER_MINUTE)) {
        return {
          ok: false,
          error: `You have asked for ${EXPLAIN_PER_MINUTE} plans this minute. Try again in a moment.`,
        };
      }
      const { loadOwnQuery, planOn, keepInsight } =
        await import("@/utils/queryLog/insights.server");
      try {
        const row = await loadOwnQuery(userId, data.id);
        const p = await planOn(userId, row, row.sql);
        const plan: QueryPlan = { ...p, at: new Date().toISOString() };
        const kept = await keepInsight(row, { plan });
        const { auditEvent } = await import("@/utils/audit.server");
        auditEvent({
          userId,
          action: "query_history.explain",
          resourceType: "query_log",
          resourceId: row.id,
          detail: { engine: row.engine, files_read: p.figures.files_read ?? undefined },
        });
        return { ok: true, plan, kept: kept.kept, keptWhy: kept.why };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

export const keepBrowserPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        plan: z
          .string()
          .min(1)
          .max(PLAN_MAX_CHARS + 100),
        figures: figuresSchema,
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; plan: QueryPlan; kept: boolean; keptWhy?: string } | Fail> => {
      const { userId } = context as { userId: string };
      const { loadOwnQuery, keepInsight } = await import("@/utils/queryLog/insights.server");
      try {
        const row = await loadOwnQuery(userId, data.id);
        // Only a query that ran in the browser has its plan read there.
        if (planRoute(row).kind !== "browser") {
          return { ok: false, error: "This query's plan is read on the server." };
        }
        const plan: QueryPlan = {
          plan: data.plan,
          figures: data.figures,
          how: "EXPLAIN ANALYZE in your browser: the statement ran once more there to be measured.",
          at: new Date().toISOString(),
        };
        const kept = await keepInsight(row, { plan });
        return { ok: true, plan, kept: kept.kept, keptWhy: kept.why };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

export const suggestFasterQuery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | {
          ok: true;
          suggestion: Suggestion;
          plan: QueryPlan | null;
          kept: boolean;
          keptWhy?: string;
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
      const ins = await import("@/utils/queryLog/insights.server");
      try {
        const row = await ins.loadOwnQuery(userId, data.id);
        if (!isReadStatement(row.sql)) {
          return {
            ok: false,
            error:
              "Faster versions are suggested for reads. This statement changes data, so it is not rewritten; the tips still apply.",
          };
        }
        const stored = await ins.readInsight(row.id);
        let plan = stored.plan;
        // Measure the original first where the engine measures, so the check
        // compares two runs of the same kind.
        if (!plan && planRoute(row).kind === "server") {
          try {
            plan = { ...(await ins.planOn(userId, row, row.sql)), at: new Date().toISOString() };
            await ins.keepInsight(row, { plan });
          } catch {
            // A suggestion can still be made from the statement alone.
            plan = null;
          }
        }
        const advice = ins.adviceFor(row, plan);

        const { chooseModel } = await import("@/utils/providers/defaultModel.server");
        const chosen = await chooseModel(userId, null);
        if (!chosen.ok) return { ok: false, error: chosen.error };
        const { internalChatText } = await import("@/utils/internalChat.server");
        const { REWRITE_SYSTEM, rewriteRequest } =
          await import("@/utils/queryLog/rewritePrompt.server");
        let cost: number | null = null;
        const ask = async (refusal: { sql: string; error: string } | null) => {
          const { text, cost: c } = await internalChatText({
            userId,
            agentName: "Query history",
            provider: chosen.provider,
            model: chosen.model,
            system: REWRITE_SYSTEM,
            user: rewriteRequest({
              engine: row.engine,
              sql: row.sql,
              plan: plan?.plan ?? null,
              figures: plan?.figures ?? null,
              measured: {
                rows: row.row_count,
                durationMs: row.duration_ms,
                bytesScanned: row.bytes_scanned,
              },
              advice,
              refusal,
            }),
            temperature: 0,
            maxTokens: 3000,
            timeoutMs: 90_000,
            modelFallback: chosen.fellBack,
          });
          if (c !== null) cost = (cost ?? 0) + c;
          return parseRewriteReply(text, row.sql);
        };

        const check = async (sql: string): Promise<RewriteCheck> => {
          // Checked before anything runs: a model told not to drop these
          // still did (found on 8080).
          const dropped = droppedMeaningFunctions(row.sql, sql);
          if (dropped.length > 0) {
            return {
              status: "failed",
              how: "Not run: it changes which rows match.",
              error: `It removes ${dropped.map((f) => `${f}()`).join(", ")} from the statement, so values stored another way (in other letter case, with spaces, or empty) would no longer be treated the same.`,
              before: plan?.figures ?? null,
            };
          }
          const read = ins.rewriteIsRead(row.engine, sql);
          if (!read.ok) {
            return {
              status: "failed",
              how: "Not run: it is not a single read.",
              error: read.why,
              before: plan?.figures ?? null,
            };
          }
          return ins.checkRewrite(userId, row, sql, plan?.figures ?? null);
        };

        let parsed = await ask(null);
        let checked: RewriteCheck | null = parsed.sql ? await check(parsed.sql) : null;
        // One more try when the engine refused it, with the engine's words.
        if (parsed.sql && checked?.status === "failed") {
          const again = await ask({ sql: parsed.sql, error: checked.error ?? "refused" });
          if (again.sql) {
            const second = await check(again.sql);
            parsed = again;
            checked = second;
          }
        }

        const suggestion: Suggestion = {
          sql: parsed.sql,
          changes: parsed.changes,
          note: parsed.note,
          model: chosen.spec,
          cost_usd: cost,
          at: new Date().toISOString(),
          check: checked,
        };
        const kept = await ins.keepInsight(row, { suggestion });
        const { auditEvent } = await import("@/utils/audit.server");
        auditEvent({
          userId,
          action: "query_history.suggest",
          resourceType: "query_log",
          resourceId: row.id,
          detail: {
            engine: row.engine,
            model: chosen.spec,
            rewritten: Boolean(parsed.sql),
            check: checked?.status ?? "none",
          },
        });
        return { ok: true, suggestion, plan, kept: kept.kept, keptWhy: kept.why };
      } catch (e) {
        return { ok: false, error: message(e) };
      }
    },
  );

export const keepBrowserCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        check: z
          .object({
            status: z.enum(["passed", "failed"]),
            how: z.string().max(300),
            error: z.string().max(600).nullish(),
            before: figuresSchema.nullish(),
            after: figuresSchema.nullish(),
            same_rows: z.boolean().nullish(),
          })
          .strict(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; suggestion: Suggestion } | Fail> => {
    const { userId } = context as { userId: string };
    const ins = await import("@/utils/queryLog/insights.server");
    try {
      const row = await ins.loadOwnQuery(userId, data.id);
      if (planRoute(row).kind !== "browser") {
        return { ok: false, error: "This query's suggestions are checked on the server." };
      }
      const stored = await ins.readInsight(row.id);
      if (!stored.suggestion?.sql) {
        return { ok: false, error: "There is no suggestion to check for this query." };
      }
      const suggestion: Suggestion = { ...stored.suggestion, check: data.check };
      await ins.keepInsight(row, { suggestion });
      return { ok: true, suggestion };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });
