// GET /api/account/export — "Download my data" (Settings → Account).
//
//   Authorization: Bearer <the caller's access token>
//   → agentswarms-export-YYYY-MM-DD.zip
//
// The caller's own conversations, threads, documents, memory, inbox, newest
// runs and model calls, opened with their own key, and what they have
// connected by name only (src/lib/accountExport.ts says what goes in). It is
// streamed as it is gathered, so a large account starts downloading at once
// and the server never holds the whole ZIP.
//
// Only ever the caller's own data: the user comes from the token, never from
// the request. Rate limited, and audited as account.export with the counts.
import { createFileRoute } from "@tanstack/react-router";
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from "fflate";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { EXPORT_PER_MINUTE, exportFileName, exportReadme } from "@/lib/accountExport";
import { callerFailure, callerFailureStatus } from "@/utils/callerLookup.server";
import { rateLimitedGlobal } from "@/utils/rateLimit.server";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const Route = createFileRoute("/api/account/export")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const bearer = (request.headers.get("Authorization") ?? "")
          .replace(/^Bearer\s+/i, "")
          .trim();
        if (!bearer) return json(401, { error: "Unauthorized" });
        const { data: auth, error } = await supabaseAdmin.auth.getUser(bearer);
        const userId = auth.user?.id;
        if (!userId)
          return json(callerFailureStatus(error), { error: callerFailure(error, "Unauthorized") });
        if (await rateLimitedGlobal(`account-export:${userId}`, EXPORT_PER_MINUTE)) {
          return json(429, {
            error: `You have started ${EXPORT_PER_MINUTE} exports this minute. Try again in a moment.`,
          });
        }

        const at = new Date();
        const { ExportCancelled, writeMyData } =
          await import("@/utils/account/exportMyData.server");
        const { auditEvent } = await import("@/utils/audit.server");

        // Set when the reader goes away (the tab closed, the download was
        // cancelled): the next file stops the gathering, and nothing more is
        // written to a stream that is gone.
        let cancelled = false;
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
          start(controller) {
            const zip = new Zip((err, chunk, final) => {
              if (cancelled) return;
              if (err) return controller.error(err);
              controller.enqueue(chunk);
              if (final) controller.close();
            });
            const add = (path: string, data: string | Uint8Array, opts?: { stored?: boolean }) => {
              if (cancelled) throw new ExportCancelled();
              // A document is already compressed: stored as it is.
              const file = opts?.stored
                ? new ZipPassThrough(path)
                : new ZipDeflate(path, { level: 6 });
              file.mtime = at;
              zip.add(file);
              file.push(typeof data === "string" ? strToU8(data) : data, true);
            };
            // Not awaited: start() returns at once and the ZIP is read as it grows.
            void (async () => {
              try {
                const summary = await writeMyData(userId, { add });
                if (summary.unreadable.length)
                  add("unreadable.json", JSON.stringify(summary.unreadable, null, 2) + "\n");
                add("README.txt", exportReadme(at, summary));
                zip.end();
                auditEvent({
                  userId,
                  action: "account.export",
                  resourceType: "user",
                  resourceId: userId,
                  detail: {
                    counts: Object.fromEntries(summary.counts.map((c) => [c.part, c.count])),
                    unreadable: summary.unreadable.length,
                    problems: summary.problems.length,
                    capped: summary.capped,
                  },
                });
              } catch (e) {
                zip.terminate();
                if (cancelled) return;
                console.error(`[account.export] ${(e as Error).message}`);
                controller.error(e);
              }
            })();
          },
        });

        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${exportFileName(at)}"`,
            "Cache-Control": "private, no-store",
          },
        });
      },
    },
  },
});
