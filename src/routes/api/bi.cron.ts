// POST/GET /api/bi/cron — run one pass of all scheduled work.
//
// Drives BI refreshes + data alerts, prep flows, catalog crawls, audit purge,
// scheduled swarm runs, and notebook-kernel reaping. Called (a) by each worker
// as it boots (server.mjs, in-process, with the per-boot token), which is what
// starts the in-process 60s scheduler without anybody having to sign in; and
// (b) by an external cron holding BI_CRON_TOKEN, the recommended path for
// autoscaled multi-instance deployments that turn the in-process tick off.
//
// R564: a signed-in user's token no longer runs a pass. The notification bell
// sent one on every full page load, so every page load ran every tenant's
// scheduled work inside that request (4.5 s measured on the 8080 stack), on
// whichever replica served it, including the web replicas the deployment
// templates turn the scheduler off on to keep this work out of the request
// path. Any signed-in user could also run it in a loop, and the answer gave
// them the fleet's counts and every failed step's error. The bell has not been
// needed since R95, when each worker began starting its own scheduler at boot.
//
// A cross-instance lease inside runCronPass() guarantees only one pass runs at
// a time across the whole fleet, so this is safe to call from every instance
// and from an external cron simultaneously — extra callers just get
// `skipped: true`.
import { createFileRoute } from "@tanstack/react-router";

import { ensureScheduler, runCronPass } from "@/utils/bi/refresh.server";
import { staticCronCaller } from "@/utils/cronCaller.server";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const CRON_CALLER_REFUSED =
  "This endpoint takes the BI_CRON_TOKEN bearer. Scheduled work runs on its own every minute; a signed-in user's token does not start a pass.";

async function handle(request: Request) {
  ensureScheduler();
  const auth = request.headers.get("Authorization") ?? "";
  const bearer = auth.replace(/^Bearer\s+/i, "").trim();
  const caller = staticCronCaller(bearer, {
    cronToken: process.env.BI_CRON_TOKEN,
    bootToken: process.env.AGENTSWARMS_BOOT_TOKEN,
  });
  if (caller === null) return json({ error: CRON_CALLER_REFUSED }, 401);
  try {
    // No origin is passed: self-call origins are resolved from configuration
    // inside the scheduler (see internalOrigin.server), never from this
    // request's Host header, which a caller controls.
    // Only the operator's external cron may force a pass. The boot call is a
    // catch-up: it runs what is due, nothing more.
    const result = await runCronPass({ force: caller === "cron" });
    // ok means the pass ran AND nothing in it failed; the counts and the
    // errors travel either way, to the operator's cron or the worker's log.
    return json({ ok: result.errors.length === 0, skipped: !result.ran, ...result });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
}

export const Route = createFileRoute("/api/bi/cron")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      GET: ({ request }) => handle(request),
    },
  },
});
