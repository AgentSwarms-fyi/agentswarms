// Execute a read-only SQL query against one of the caller's warehouse
// connections. Used by the Data & SQL page, the BI panel, and the
// warehouse agent tools.
import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { executeWarehouseQuery, MAX_WAREHOUSE_ROWS } from "@/utils/warehouse/drivers.server";
import { auditEvent } from "@/utils/audit.server";
import { extractTableRefs } from "@/lib/sqlRefs";
import { loadWarehouseConnection } from "@/utils/warehouse/connections.server";
import { callerFailure, callerFailureStatus } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { lakePinFor } from "@/utils/lakehouse/lakeMoment.server";
import { ownDashboardSource, type ForWidget } from "@/utils/bi/querySource.server";

function getServerSupabase(authToken: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${authToken}` } },
    }),
  );
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const Route = createFileRoute("/api/warehouse/query")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = request.headers.get("authorization");
        const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
        const sb = token ? getServerSupabase(token) : null;
        if (!token || !sb) return json(401, { error: "Sign in to query warehouses" });
        const { data: claims, error: claimsErr } = await sb.auth.getClaims(token);
        const userId = claims?.claims?.sub;
        if (!userId) {
          return json(callerFailureStatus(claimsErr), {
            error: callerFailure(claimsErr, "Invalid session"),
          });
        }

        let body: {
          connection_id?: string;
          sql?: string;
          max_rows?: number;
          lake_pin?: unknown;
          /** A dashboard widget the editor ran this for (its owner's only). */
          for?: ForWidget;
        };
        try {
          body = await request.json();
        } catch {
          return json(400, { error: "Invalid JSON body" });
        }
        if (!body.connection_id || !body.sql) {
          return json(400, { error: "connection_id and sql are required" });
        }

        try {
          const conn = await loadWarehouseConnection(
            sb,
            { connectionId: body.connection_id },
            userId,
          );
          const moment = await lakePinFor(body.lake_pin, conn.provider, userId);
          // A widget refreshed in its dashboard's editor is a dashboard query.
          const source = body.for ? await ownDashboardSource(userId, body.for) : null;
          const result = await executeWarehouseQuery(
            conn.config,
            body.sql,
            typeof body.max_rows === "number" ? body.max_rows : undefined,
            {
              userId,
              log: source
                ? { via: "dashboard", connection: conn, source }
                : { via: "workbench", connection: conn },
              ...(moment.asOfSnapshot ? { asOfSnapshot: moment.asOfSnapshot } : {}),
            },
          );
          auditEvent({
            userId,
            action: "warehouse.query",
            resourceType: "warehouse",
            resourceName: conn.name,
            detail: {
              provider: conn.provider,
              tables: extractTableRefs(body.sql).slice(0, 12),
              rows: result.row_count,
              duration_ms: result.duration_ms,
              sql: body.sql.slice(0, 200),
              ...(moment.asOfSnapshot ? { as_of_snapshot: moment.asOfSnapshot } : {}),
            },
          });
          return json(200, {
            ...result,
            connection: conn.name,
            provider: conn.provider,
            ...(moment.pin ? { lake_pin: moment.pin, as_of_snapshot: moment.asOfSnapshot } : {}),
          });
        } catch (e) {
          const message = e instanceof Error ? e.message : "Query failed";
          // AUDIT THE REFUSALS TOO.
          //
          // auditEvent ran only after a successful execute, so the trail
          // recorded successful reads and nothing else. Verified against this
          // instance: a SELECT was logged with its tables and row count, and a
          // `DROP TABLE` — refused by the read-only guard — left no trace at
          // all, on a page that promises "who did what, when".
          //
          // "Someone pointed a DROP at the production warehouse and was
          // stopped" is precisely the line an auditor is looking for, and it
          // is the one the log did not have. Transient failures are recorded
          // too and are worth having: a connection that started refusing at
          // 3am is the same question asked backwards.
          auditEvent({
            userId,
            action: "warehouse.query",
            resourceType: "warehouse",
            resourceName: body.connection_id,
            detail: {
              outcome: "failed",
              error: message.slice(0, 200),
              tables: extractTableRefs(body.sql).slice(0, 12),
              sql: body.sql.slice(0, 200),
            },
          });
          return json(400, { error: "query_failed", message });
        }
      },
    },
  },
});
