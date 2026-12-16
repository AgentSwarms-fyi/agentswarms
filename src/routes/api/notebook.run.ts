// Public notebook run endpoint — a notebook published as an API.
//
//   POST /api/notebook/run
//   Authorization: Bearer nbk_…
//   { "inputs": { … }, "async": false }
//   → 200 { "result": …, "runId": "…" }        (sync — waits for the run)
//   → 202 { "accepted": true, "runId": "…" }   (async — poll with the runId)
//
// The batch runner already executes a notebook headlessly with governance and
// the sandbox hardening intact; this reaches that same path from outside, so a
// notebook becomes callable by your own systems without being reimplemented as
// a service.
//
// Keys are matched by hash — the plaintext is never stored — and every run is
// attributed to the key that started it.
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  startSession,
  getSession,
  reconcileUserSessions,
} from "@/utils/notebookRuntime/service.server";
import {
  countLiveSessions,
  countLiveSessionsTotal,
  getRuntimeSettings,
  notebookRuntimeRefusal,
} from "@/utils/notebookRuntime/config.server";
import { sessionCapRefusal } from "@/utils/notebookRuntime/sessionCaps";
import { hashNotebookApiKey } from "@/utils/notebookApiKeys";
import { definesName, entrypointMissingMessage, notebookCode } from "@/lib/notebookEntrypoint";
import { licenseAllowsUser } from "@/utils/license.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

/** Wall-clock ceiling for a synchronous run before we hand back a runId. */
const SYNC_WAIT_MS = 110_000;
const POLL_MS = 1000;

export const Route = createFileRoute("/api/notebook/run")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      POST: async ({ request }) => {
        const auth = request.headers.get("authorization") || "";
        const raw = auth.replace(/^Bearer\s+/i, "").trim();
        if (!raw) return json({ error: "Missing API key" }, 401);

        // Resolve by hash: a stolen database row cannot be replayed as a key.
        const { data: key } = await supabaseAdmin
          .from("notebook_api_keys")
          .select(
            "id, user_id, notebook_id, entrypoint, is_active, expires_at, revoked_at, use_count",
          )
          .eq("key_hash", await hashNotebookApiKey(raw))
          .maybeSingle();

        if (!key || !key.is_active || key.revoked_at) {
          return json({ error: "Invalid or disabled API key" }, 401);
        }
        if (key.expires_at && new Date(key.expires_at).getTime() < Date.now()) {
          return json({ error: "API key has expired" }, 401);
        }
        // Seat licensing: the owner's keys follow the sign-in rules; refused, never revoked.
        const licensed = await licenseAllowsUser(key.user_id);
        if (!licensed.ok) return json({ error: "license_required", message: licensed.error }, 403);

        // FOUND FROM THE SURVEY (R96). The key proves who published this
        // notebook; it does not prove they may still run code here. The admin's
        // "Enable server runtime" and "Require an access grant" switches are
        // asked about the OWNER on every call, so turning the runtime off, or
        // revoking a grant, also stops every key that owner ever minted.
        const refused = await notebookRuntimeRefusal(key.user_id);
        if (refused) {
          return json(
            {
              error: refused.code,
              message:
                refused.code === "runtime_disabled"
                  ? "The server runtime is not enabled on this instance, so published notebooks cannot run."
                  : "This notebook's owner has not been granted access to the server runtime.",
            },
            403,
          );
        }

        // FOUND IN R644. startSession leaves the session limits to its caller,
        // and this endpoint never asked: every call through a key started
        // another sandbox, past the owner's "Max sessions / user" and the
        // instance's "Max sessions (total)". A leaked key or a retry loop
        // could start as many as it was called. Reconcile first, as the
        // workspace does, so a kernel that died out of band frees its slot.
        await reconcileUserSessions(key.user_id);
        const limits = await getRuntimeSettings();
        const capped = sessionCapRefusal(
          {
            live: await countLiveSessions(key.user_id),
            liveTotal: await countLiveSessionsTotal(),
            maxSessionsPerUser: limits.maxSessionsPerUser,
            maxSessionsTotal: limits.maxSessionsTotal,
          },
          "api",
        );
        if (capped) return json(capped, 429);

        // R675: a key naming a function the notebook does not define ran the
        // notebook and answered 200 with `result: null` (the runner finds
        // nothing by that name and returns None), so a caller could not tell
        // a missing entrypoint from one that returned nothing. Refused here,
        // before a sandbox starts, from the code the runner would be given.
        if (key.entrypoint && key.notebook_id) {
          const { data: nb } = await supabaseAdmin
            .from("user_python_notebooks")
            .select("cells")
            .eq("id", key.notebook_id)
            .eq("user_id", key.user_id)
            .maybeSingle();
          if (!nb) {
            return json(
              {
                error: "notebook_missing",
                message: "The notebook this key runs no longer exists.",
              },
              404,
            );
          }
          if (!definesName(notebookCode(nb.cells), key.entrypoint)) {
            return json(
              { error: "entrypoint_missing", message: entrypointMissingMessage(key.entrypoint) },
              422,
            );
          }
        }

        let body: { inputs?: Record<string, unknown>; async?: boolean } = {};
        try {
          body = (await request.json()) as typeof body;
        } catch {
          /* an empty body is a valid no-input run */
        }

        // Usage tracking is best-effort: it must never fail the run. The count
        // is read-modify-write, so two simultaneous calls on one key can lose an
        // increment — it is an activity indicator, not a billing meter.
        void supabaseAdmin
          .from("notebook_api_keys")
          .update({
            use_count: (key.use_count ?? 0) + 1,
            last_used_at: new Date().toISOString(),
            last_used_ip:
              request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
              request.headers.get("x-real-ip") ||
              null,
          })
          .eq("id", key.id)
          .then(() => {});

        let session;
        try {
          const started = await startSession({
            userId: key.user_id,
            notebookId: key.notebook_id,
            kind: "batch",
            entrypoint: key.entrypoint || null,
            inputs: body.inputs ?? {},
            apiKeyId: key.id,
          });
          session = started.session;
        } catch (e) {
          return json({ error: (e as Error).message || "Could not start the notebook" }, 503);
        }

        if (body.async) {
          return json({ accepted: true, runId: session.id }, 202);
        }

        // Synchronous: poll the session until the batch runner posts its result.
        const deadline = Date.now() + SYNC_WAIT_MS;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, POLL_MS));
          const row = await getSession(key.user_id, session.id);
          if (!row) break;
          if (row.status === "succeeded") {
            return json({ result: row.result ?? null, runId: session.id });
          }
          if (row.status === "error") {
            return json({ error: row.error || "Notebook run failed", runId: session.id }, 502);
          }
        }
        // Still running: hand back the id rather than holding the connection
        // open indefinitely. The caller polls /api/notebook/run/status.
        return json(
          {
            accepted: true,
            runId: session.id,
            note: "Still running — poll /api/notebook/run/status with this runId.",
          },
          202,
        );
      },
    },
  },
});
