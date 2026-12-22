// POST /api/lakehouse/generate — NL→SQL for the lakehouse.
//
// Same contract as /api/etl/generate: authenticated, BYOK (the caller's own
// provider + model, governance through the same picker), forced tool call so
// the SQL comes back structured. The model sees ONLY the schemas the caller
// can access — the schema context is built through the same accessibility
// check the query chokepoint enforces, so the model cannot leak table names
// the user could not read anyway. The generated SQL is NOT executed here;
// the UI shows it for review and runs it through the governed query RPC,
// where every rule (single statement, schema access, no table functions)
// applies to AI SQL exactly as it does to typed SQL.
import { createFileRoute } from "@tanstack/react-router";
import { chooseModel } from "@/utils/providers/defaultModel.server";
import { providerFetch } from "@/utils/ssrfGuard.server";
import { createClient } from "@supabase/supabase-js";

import {
  resolveOpenAICompatTransport,
  getProviderDefaultModel,
} from "@/utils/providers/credentials.server";
import { isBiCompatProvider } from "@/utils/providers/modelChoice";
import { budgetRefusal } from "@/utils/budgetGuard.server";
import { extractUsage, recordGatewayCall } from "@/utils/observability/recordGatewayUsage.server";
import { providerErrorText } from "@/lib/providerErrorText";
import type { ProviderId } from "@/utils/providers/types";
import { auditEvent } from "@/utils/audit.server";
import { accessibleSchemas, lakehouseConnection } from "@/utils/lakehouse/core.server";
import { callerFailure, callerFailureStatus } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { publicConfig } from "@/lib/publicConfig";
import { earlyJson } from "@/utils/http/earlyHeaders.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const SYSTEM_PROMPT = `You are AgentSwarms' lakehouse analyst. You translate a question into ONE DuckDB SQL statement over the schemas provided.

Rules the platform will enforce on your output — break them and the query is refused:
- Exactly one statement, SELECT/WITH only (never INSERT/UPDATE/DDL unless the user explicitly asks to change data, in which case a single INSERT/UPDATE/DELETE is allowed).
- Every table reference must be schema-qualified (schema.table) and only use schemas from the provided context.
- No table functions (read_parquet, read_csv, …) — query tables only.
- DuckDB SQL dialect. Prefer explicit column lists over * for final answers; cast decimals for display only when asked.
- AI functions exist as scalar functions, for questions that need a judgement a formula cannot make (classify, extract, sentiment, summarize, translate, free-text filter): ai_complete(prompt), ai_classify(text, 'label a, label b'), ai_extract(text, 'field1, field2') (returns JSON), ai_sentiment(text), ai_summarize(text [, max_words]), ai_translate(text, 'French'), ai_filter(text, 'condition') (BOOLEAN, for WHERE). Each distinct input costs one model call, so add a LIMIT or a WHERE unless the user asked for every row. Never use them when a plain expression answers the question.

You MUST call the \`emit_sql\` tool exactly once. No text outside the tool call.`;

export const Route = createFileRoute("/api/lakehouse/generate")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: corsHeaders }),
      POST: earlyJson(corsHeaders, async ({ request }) => {
        try {
          const auth = request.headers.get("authorization") || "";
          const token = auth.replace(/^Bearer\s+/i, "");
          if (!token) return json({ error: "Unauthorized" }, 401);

          const userClient = createClient(
            (process.env.SUPABASE_URL || publicConfig().supabaseUrl)!,
            (process.env.SUPABASE_PUBLISHABLE_KEY || publicConfig().supabasePublishableKey)!,
            withNulSafeFetch({ global: { headers: { Authorization: `Bearer ${token}` } } }),
          );
          const {
            data: { user },
            error: authError,
          } = await userClient.auth.getUser();
          if (!user) {
            return json(
              { error: callerFailure(authError, "Unauthorized") },
              callerFailureStatus(authError),
            );
          }

          const body = (await request.json().catch(() => ({}))) as {
            question?: unknown;
            provider?: unknown;
            model?: unknown;
          };
          const question = typeof body.question === "string" ? body.question.trim() : "";
          if (!question) return json({ error: "question is required" }, 400);
          if (question.length > 2000) return json({ error: "question is too long" }, 400);

          // Schema context: only what this user can query anyway.
          const allowed = await accessibleSchemas(user.id);
          if (!allowed.length) {
            return json({ error: "You have no lakehouse schemas yet — create one first." }, 400);
          }
          const c = await lakehouseConnection();
          let context = "";
          try {
            const names = allowed.map((s) => `'${s.name}'`).join(", ");
            const cols = await (
              await c.run(
                `SELECT table_schema, table_name, column_name, data_type
                 FROM information_schema.columns
                 WHERE table_catalog='lake' AND table_schema IN (${names})
                 ORDER BY table_schema, table_name, ordinal_position`,
              )
            ).getRows();
            const byTable = new Map<string, string[]>();
            for (const r of cols) {
              const key = `${String(r[0])}.${String(r[1])}`;
              const list = byTable.get(key) ?? [];
              list.push(`${String(r[2])} ${String(r[3])}`);
              byTable.set(key, list);
            }
            context = [...byTable.entries()]
              .slice(0, 200)
              .map(([table, colList]) => `${table}(${colList.join(", ")})`)
              .join("\n");
          } finally {
            c.closeSync();
          }
          if (!context) {
            return json({ error: "Your schemas have no tables yet — create or import one." }, 400);
          }

          // The picker's choice when this user can use it, else the instance
          // default (providers/defaultModel.server).
          const wanted = typeof body.provider === "string" && body.provider ? body.provider : null;
          const chosen = await chooseModel(
            user.id,
            !wanted || isBiCompatProvider(wanted)
              ? { provider: wanted, model: typeof body.model === "string" ? body.model : null }
              : null,
          );
          if (!chosen.ok) return json({ error: chosen.error }, chosen.status);
          if (!isBiCompatProvider(chosen.provider)) {
            return json(
              {
                error: `${chosen.spec} can't be used here — pick another model, or change the default under Admin → Developer runtime → AI services → Default model.`,
              },
              400,
            );
          }
          const provider = chosen.provider;
          // The monthly AI budget, asked before the model is (VA-2026-10-25-17).
          const overBudget = await budgetRefusal(user.id);
          if (overBudget) return json({ error: overBudget }, 402);
          const transport = await resolveOpenAICompatTransport({
            userId: user.id,
            provider: provider as ProviderId,
          });
          if (!transport || (!transport.apiKey && provider !== "ollama")) {
            return json(
              { error: `${provider} isn't configured. Connect it under Integrations.` },
              503,
            );
          }
          const model = chosen.model;

          // FOUND FROM THE SURVEY (R97). The model is final here, fallback and
          // all, so this is where the caller's model rules are asked. The picker
          // in the page filters what it offers, but it starts unset, and an unset
          // choice fell back to a model no rule had approved.
          const { modelAccessRefusal } = await import("@/utils/iam.server");
          let refused: string | null;
          try {
            refused = await modelAccessRefusal(user.id, provider, model);
          } catch (e) {
            return json(
              { error: `Could not check your model access: ${(e as Error).message}` },
              503,
            );
          }
          if (refused) return json({ error: refused }, 403);

          const startedAt = Date.now();
          const resp = await providerFetch(transport.endpointUrl, {
            method: "POST",
            headers: {
              ...(transport.apiKey ? { Authorization: `Bearer ${transport.apiKey}` } : {}),
              "Content-Type": "application/json",
              ...(transport.organizationId
                ? { "OpenAI-Organization": transport.organizationId }
                : {}),
              ...(transport.extraHeaders ?? {}),
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: "system", content: SYSTEM_PROMPT },
                {
                  role: "user",
                  content: `Schemas you may use:\n${context}\n\nQuestion: ${question}`,
                },
              ],
              tools: [
                {
                  type: "function",
                  function: {
                    name: "emit_sql",
                    description: "Return the SQL statement answering the question",
                    parameters: {
                      type: "object",
                      properties: {
                        sql: { type: "string", description: "One DuckDB SQL statement" },
                        explanation: {
                          type: "string",
                          description: "One sentence on what the query does",
                        },
                      },
                      required: ["sql"],
                    },
                  },
                },
              ],
              tool_choice: { type: "function", function: { name: "emit_sql" } },
              temperature: 0.1,
              max_tokens: 1500,
            }),
          });
          // What this call cost goes on the caller's spend, so a budget can see
          // it (VA-2026-10-25-34).
          const spend = {
            userId: user.id,
            surface: "Lakehouse: Generate SQL",
            provider,
            model,
            promptText: question,
          };
          if (!resp.ok) {
            const detail = (await resp.text()).slice(0, 300);
            void recordGatewayCall({
              ...spend,
              latencyMs: Date.now() - startedAt,
              status: "error",
              errorMessage: `${resp.status}: ${detail}`,
            });
            return json({ error: providerErrorText(provider, model, resp.status, detail) }, 502);
          }
          const out = (await resp.json()) as {
            choices?: {
              message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] };
            }[];
          };
          const usage = extractUsage(out);
          void recordGatewayCall({
            ...spend,
            responseText: out.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments,
            tokensIn: usage?.tokensIn,
            tokensOut: usage?.tokensOut,
            providerCostUsd: usage?.costUsd,
            latencyMs: Date.now() - startedAt,
            status: "success",
          });
          const call = out.choices?.[0]?.message?.tool_calls?.find(
            (t) => t.function?.name === "emit_sql",
          );
          if (!call?.function?.arguments) {
            return json({ error: "The model returned no SQL. Try a different model." }, 502);
          }
          let draft: { sql?: unknown; explanation?: unknown };
          try {
            draft = JSON.parse(call.function.arguments);
          } catch {
            return json({ error: "The model returned malformed JSON. Try again." }, 502);
          }
          const sql = typeof draft.sql === "string" ? draft.sql.trim() : "";
          if (!sql) return json({ error: "The model returned empty SQL. Try again." }, 502);
          auditEvent({
            userId: user.id,
            action: "lakehouse.nl2sql",
            resourceType: "lakehouse",
            resourceName: model,
            detail: { question: question.slice(0, 300) },
          });
          return json({
            sql,
            explanation: typeof draft.explanation === "string" ? draft.explanation : "",
            model,
          });
        } catch (e) {
          return json({ error: (e as Error).message }, 500);
        }
      }),
    },
  },
});
