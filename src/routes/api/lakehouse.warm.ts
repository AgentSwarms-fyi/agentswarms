// POST /api/lakehouse/warm — start this worker's lakehouse engine now (R698).
//
// Called only by server.mjs, in-process, as each worker starts listening, with
// the per-boot token (AGENTSWARMS_BOOT_TOKEN, random per boot and known to
// nothing outside this process group). The engine used to start on a worker's
// first lakehouse request, so after every restart or deploy the first page on
// each worker waited for it. Nothing here is a user's: no user token, and not
// the operator's cron token either, is accepted.
import { createFileRoute } from "@tanstack/react-router";

import { staticCronCaller } from "@/utils/cronCaller.server";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const WARM_CALLER_REFUSED =
  "The server calls this itself as it starts. The lakehouse engine also starts on its first use.";

async function handle(request: Request) {
  const auth = request.headers.get("Authorization") ?? "";
  const bearer = auth.replace(/^Bearer\s+/i, "").trim();
  const caller = staticCronCaller(bearer, { bootToken: process.env.AGENTSWARMS_BOOT_TOKEN });
  if (caller !== "boot") return json({ error: WARM_CALLER_REFUSED }, 401);
  const { warmLakehouseEngine } = await import("@/utils/lakehouse/core.server");
  return json(await warmLakehouseEngine());
}

export const Route = createFileRoute("/api/lakehouse/warm")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
    },
  },
});
