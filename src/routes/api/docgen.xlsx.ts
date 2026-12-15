// POST /api/docgen/xlsx
// Optional server-side Excel renderer. Forwards a MATERIALIZED xlsx plan (each
// data sheet's SQL already run client-side into literal rows + live formula
// cells) to the self-hosted openpyxl doc-gen service (DOCGEN_SERVICE_URL). The
// service writes the workbook with each formula's value (computed by the app,
// src/lib/docGen/xlsxValues.ts) stored beside it, so a preview shows values,
// not blank cells. Returns { xlsx_base64, thumb: null }.
//
// When no service can be reached (e.g. Cloudflare Workers, or the container
// isn't running) this returns 501 { error: "not_configured" } and the browser
// falls back to the in-app write-excel-file generator.
//
// Auth: Bearer token (any signed-in user).
import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { resolveDocgenBaseUrl, docgenAuthHeaders } from "@/utils/docgenService.server";
import { callerFailure, callerFailureStatus } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { publicConfig } from "@/lib/publicConfig";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

export const Route = createFileRoute("/api/docgen/xlsx")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: corsHeaders }),
      POST: async ({ request }) => {
        // Probes for the service rather than trusting configuration, so the
        // right hostname for the run mode isn't something to get wrong.
        const serviceUrl = await resolveDocgenBaseUrl();
        if (!serviceUrl) return json({ error: "not_configured" }, 501);

        const auth = request.headers.get("authorization") || "";
        const token = auth.replace(/^Bearer\s+/i, "");
        if (!token) return json({ error: "Unauthorized" }, 401);
        // SERVER url first. VITE_SUPABASE_URL is the browser's copy, inlined at
        // build time, and the two differ whenever the app runs in a container
        // beside a self-hosted Supabase: the browser reaches it on localhost,
        // the container cannot. Reading the browser copy here made getUser()
        // fail with ECONNREFUSED, which this route reported as "Unauthorized".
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

        const body = (await request.json().catch(() => ({}))) as { plan?: unknown };
        if (!body.plan) return json({ error: "plan required" }, 400);

        const ctrl = new AbortController();
        // A large workbook can take a moment to write.
        const timer = setTimeout(() => ctrl.abort(), 90_000);
        try {
          const resp = await fetch(`${serviceUrl}/render/xlsx`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...docgenAuthHeaders(),
            },
            body: JSON.stringify({ plan: body.plan }),
            signal: ctrl.signal,
          });
          const text = await resp.text();
          if (!resp.ok) {
            return json({ error: "render_failed", detail: text.slice(0, 500) }, 502);
          }
          return new Response(text, {
            status: 200,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        } catch (e) {
          const msg = (e as Error).name === "AbortError" ? "timeout" : (e as Error).message;
          return json({ error: "render_failed", detail: msg }, 502);
        } finally {
          clearTimeout(timer);
        }
      },
    },
  },
});
