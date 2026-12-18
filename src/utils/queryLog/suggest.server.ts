// A faster version of one statement: asked of the person's default model and
// checked before anyone sees it. Shared by Query history (a logged query) and
// a dashboard's Query performance panel (a widget's own SQL); each brings its
// own check.
import type { Advice } from "@/lib/queryAdvice";
import type { PlanFigures, QueryPlan } from "@/lib/queryPlan";
import {
  droppedMeaningFunctions,
  parseRewriteReply,
  refusalOf,
  type RewriteCheck,
  type Suggestion,
} from "@/lib/queryRewrite";
import { rewriteIsRead, type LoggedQuery } from "@/utils/queryLog/insights.server";

/**
 * What every rewrite must pass before it runs: it keeps the functions the
 * answer depends on (a model told not to drop them still did, found on 8080),
 * and it is a single read the engine's own guard would let run. Null when it
 * passes.
 */
export function guardRewrite(
  engine: string,
  original: string,
  rewrite: string,
  before: PlanFigures | null,
): RewriteCheck | null {
  const dropped = droppedMeaningFunctions(original, rewrite);
  if (dropped.length > 0) {
    return {
      status: "failed",
      how: "Not run: it changes which rows match.",
      error: `It removes ${dropped.map((f) => `${f}()`).join(", ")} from the statement, so values stored another way (in other letter case, with spaces, or empty) would no longer be treated the same.`,
      before,
    };
  }
  const read = rewriteIsRead(engine, rewrite);
  if (!read.ok) {
    return { status: "failed", how: "Not run: it is not a single read.", error: read.why, before };
  }
  return null;
}

/**
 * Ask the model for a faster version of `row.sql` and check it with `check`.
 * A rewrite the check refuses, or that answers differently, is sent back once
 * with the reason; if the second is no better, the person sees why.
 */
export async function askForFasterVersion(args: {
  userId: string;
  /** Who is asking, as the model's usage is recorded. */
  agentName: string;
  row: LoggedQuery;
  plan: QueryPlan | null;
  advice: Advice[];
  /** The statement feeds a chart that reads its columns by name. */
  forWidget?: boolean;
  check: (sql: string) => Promise<RewriteCheck>;
}): Promise<{ ok: true; suggestion: Suggestion } | { ok: false; error: string }> {
  const { userId, row, plan } = args;
  const { chooseModel } = await import("@/utils/providers/defaultModel.server");
  const chosen = await chooseModel(userId, null);
  if (!chosen.ok) return { ok: false, error: chosen.error };
  const { internalChatText } = await import("@/utils/internalChat.server");
  const { REWRITE_SYSTEM, rewriteRequest } = await import("@/utils/queryLog/rewritePrompt.server");
  let cost: number | null = null;
  const ask = async (refusal: { sql: string; error: string } | null) => {
    const { text, cost: c } = await internalChatText({
      userId,
      agentName: args.agentName,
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
        advice: args.advice,
        refusal,
        forWidget: args.forWidget,
      }),
      temperature: 0,
      maxTokens: 3000,
      timeoutMs: 90_000,
      modelFallback: chosen.fellBack,
    });
    if (c !== null) cost = (cost ?? 0) + c;
    return parseRewriteReply(text, row.sql);
  };

  let parsed = await ask(null);
  let checked: RewriteCheck | null = parsed.sql ? await args.check(parsed.sql) : null;
  const refused = refusalOf(checked);
  if (parsed.sql && refused) {
    const again = await ask({ sql: parsed.sql, error: refused });
    if (again.sql) {
      parsed = again;
      checked = await args.check(again.sql);
    }
  }
  return {
    ok: true,
    suggestion: {
      sql: parsed.sql,
      changes: parsed.changes,
      note: parsed.note,
      model: chosen.spec,
      cost_usd: cost,
      at: new Date().toISOString(),
      check: checked,
    },
  };
}
