import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { callerFailure } from "@/utils/callerLookup.server";
import type { Json } from "@/integrations/supabase/types";
import { turnRollup, type TurnRollup, type TurnRow } from "@/lib/traceTurn";

const TraceLogInput = z.object({
  accessToken: z.string().min(1),
  days: z.number().int().min(1).max(365),
});

const TraceDetailInput = z.object({
  accessToken: z.string().min(1),
  id: z.string().uuid(),
});

export type ExecutionTraceRow = {
  id: string;
  agent_name: string;
  llm_provider: string;
  llm_model: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  status: string;
  prompt: string | null;
  request_payload?: Json;
  response_payload?: Json;
  tool_calls?: Json;
  error_message: string | null;
  created_at: string;
  /** The decision this turn belongs to (its own id, or the swarm run's). */
  decision_id?: string | null;
  /** 'true' when the model had no known price at record time (cost_usd is 0
   *  because nothing knew the rate, not because the call was free). Projected
   *  from request_payload by the list query; the reprice sweep clears it. */
  pricing_missing?: string | null;
  /** The model that was chosen but could not run, when the call ran on the
   *  default instead (request_payload.model_fallback.from). */
  fell_back_from?: string | null;
  /** Its bodies are stored under the owner's key (R448); on a detail row. */
  body_sealed?: boolean;
  /** Recorded without its text: the owner's key could not be had at the time. */
  body_dropped?: boolean;
  /** Why its text cannot be read now. */
  body_unreadable?: string | null;
  /** The whole turn, when it made tool rounds: on a detail row (R602). */
  turn?: TurnRollup | null;
};

// pricing_missing is projected out of the jsonb payload rather than selecting
// the whole payload: the list pulls 2000 rows and request_payload carries
// prompt/response previews. A $0.0000 with this flag set is money nothing knew
// how to price — the UI must not render it as if the call were free.
const TRACE_LIST_COLUMNS =
  "id, agent_name, llm_provider, llm_model, latency_ms, tokens_in, tokens_out, cost_usd, status, prompt, error_message, created_at, parent_trace_id, decision_id, pricing_missing:request_payload->>pricing_missing, fell_back_from:request_payload->model_fallback->>from";

export const getExecutionTraces = createServerFn({ method: "POST" })
  .validator((input: unknown) => TraceLogInput.parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; traces: ExecutionTraceRow[]; total: number } | { ok: false; error: string }
    > => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

      const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(
        data.accessToken,
      );
      const userId = authData.user?.id;
      if (authError || !userId) {
        return {
          ok: false,
          error: callerFailure(authError, authError?.message ?? "Invalid session"),
        };
      }

      const since = new Date(Date.now() - data.days * 86400000).toISOString();
      // The row fetch below is silently capped by PostgREST max-rows (1,000 —
      // the .limit(2000) never mattered), so the exact count travels with the
      // page. MEASURED before this change: /traces told an account holding
      // 2,773 traces in its 90-day window "1,000 traces", as a fact.
      const [{ count, error: countError }, { data: rows, error }] = await Promise.all([
        supabaseAdmin
          .from("execution_traces")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .gte("created_at", since),
        supabaseAdmin
          .from("execution_traces")
          .select(TRACE_LIST_COLUMNS)
          .eq("user_id", userId)
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(2000),
      ]);

      if (error) return { ok: false, error: error.message };
      if (countError) return { ok: false, error: countError.message };
      const { openTracePrompts } = await import("@/utils/observability/sealedTraces.server");
      const traces = await openTracePrompts((rows ?? []) as unknown as ExecutionTraceRow[]);
      return { ok: true, traces, total: count ?? traces.length };
    },
  );

export const getExecutionTraceDetail = createServerFn({ method: "POST" })
  .validator((input: unknown) => TraceDetailInput.parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; trace: ExecutionTraceRow | null } | { ok: false; error: string }> => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

      const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(
        data.accessToken,
      );
      const userId = authData.user?.id;
      if (authError || !userId) {
        return {
          ok: false,
          error: callerFailure(authError, authError?.message ?? "Invalid session"),
        };
      }

      const { data: row, error } = await supabaseAdmin
        .from("execution_traces")
        .select("*")
        .eq("id", data.id)
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return { ok: false, error: error.message };
      if (!row) return { ok: true, trace: null };
      const { openTraceRow } = await import("@/utils/observability/sealedTraces.server");
      const opened = await openTraceRow(row);
      // The list projects pricing_missing out of the payload; the detail row
      // replaces the list row in the UI, so it must carry the same field or
      // an "unpriced" cost would flip back to $0.0000 the moment the panel
      // finishes loading.
      const payload = (
        opened as {
          request_payload?: { pricing_missing?: unknown; model_fallback?: { from?: unknown } };
        }
      ).request_payload;
      const from = payload?.model_fallback?.from;
      const pricingMissing =
        payload?.pricing_missing === true || payload?.pricing_missing === "true" ? "true" : null;
      // The turn's tool rounds, so the panel can show what the whole turn
      // used: an answer that replays its last round is $0 on its own row
      // (R602). Only the spend columns; the rounds' bodies stay sealed.
      const { data: rounds, error: roundsError } = await supabaseAdmin
        .from("execution_traces")
        .select(
          "tokens_in, tokens_out, cost_usd, pricing_missing:request_payload->>pricing_missing",
        )
        .eq("parent_trace_id", data.id)
        .eq("user_id", userId);
      if (roundsError) return { ok: false, error: roundsError.message };
      const r = row as { tokens_in: number; tokens_out: number; cost_usd: number };
      const trace = {
        ...(opened as object),
        pricing_missing: pricingMissing,
        fell_back_from: typeof from === "string" ? from : null,
        turn: turnRollup(
          {
            tokens_in: r.tokens_in,
            tokens_out: r.tokens_out,
            cost_usd: r.cost_usd,
            pricing_missing: pricingMissing,
          },
          (rounds ?? []) as TurnRow[],
        ),
      };
      return { ok: true, trace: trace as ExecutionTraceRow };
    },
  );
