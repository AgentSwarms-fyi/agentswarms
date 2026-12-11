// POST /api/lakehouse/upload — a file, as the request body, into a NEW
// lakehouse table (R690). Sheets, the Lakehouse page and the Data Catalog all
// upload here.
//
// The table, its schema and the file's name travel as query parameters, so
// nothing has to be buffered to find them. The body is written to this
// server's disk as it arrives (lakehouse/upload.server), then the engine
// reads it into DuckLake. The answer is a stream of JSON lines: "loading"
// every 10 s while the engine works, so no proxy in between sees a silent
// socket during a long load, then the result.
//
// SECURITY:
//   • A real session, checked before a byte of the body is read; the target
//     is checked too (a schema the caller owns, a table that does not exist),
//     so a refusal never costs a 1 GB upload first.
//   • The engine reads only the file this request wrote, in a directory made
//     for it and removed after. Nothing the caller sends names a path.
//   • A per-user rate limit, and a per-process cap on uploads at once: each
//     one holds up to the size limit on this server's disk.
//
// ?check=1 (with ?size=, no body) runs every check and stops there. The page
// asks it first: a refusal sent after a 1 GB body has been read is a 1 GB
// wait for "that table already exists" (found re-reading R690).
import { createFileRoute } from "@tanstack/react-router";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { lakeUploadFormat, LAKE_UPLOAD_FORMATS_TEXT } from "@/lib/lakehouseUpload";
import { encodingLabel } from "@/lib/textEncoding";
import { tableNameProblem } from "@/lib/sheets/names";
import { auditEvent } from "@/utils/audit.server";
import { callerFailure, callerFailureStatus } from "@/utils/callerLookup.server";
import { acquireSlot, envInt, rateLimitedGlobal, releaseSlot } from "@/utils/rateLimit.server";

/** Uploads one app process takes at once. */
const UPLOADS_AT_ONCE = 3;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function handle(request: Request): Promise<Response> {
  const bearer = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) return json(401, { error: "Not signed in" });
  const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
  const userId = auth.user?.id;
  if (!userId) {
    return json(callerFailureStatus(authError), {
      error: callerFailure(authError, "Not signed in"),
    });
  }
  const url = new URL(request.url);
  const checkOnly = url.searchParams.get("check") === "1";
  // A check reads no file, so it does not count as an upload.
  if (
    !checkOnly &&
    (await rateLimitedGlobal(`lake-upload:${userId}`, envInt("UPLOAD_PER_MINUTE", 10)))
  ) {
    return json(429, { error: "Too many uploads: wait a minute and try again." });
  }

  const filename = (url.searchParams.get("filename") ?? "").trim().slice(0, 255);
  const schema = (url.searchParams.get("schema") ?? "").trim();
  const table = (url.searchParams.get("table") ?? "").trim();
  const sheet = url.searchParams.get("sheet")?.trim().slice(0, 100) || undefined;
  const workbookId = url.searchParams.get("workbook_id")?.trim() || undefined;
  const sheetName = url.searchParams.get("sheet_name")?.trim() || undefined;
  // Make a new workbook holding the table as its sheet, once the load works.
  const newWorkbook = url.searchParams.get("new_workbook")?.trim().slice(0, 200) || undefined;
  const viaRaw = url.searchParams.get("via");
  const via = viaRaw === "lakehouse" || viaRaw === "catalog" ? viaRaw : "sheets";
  if (!filename) return json(400, { error: "The upload has no file name" });
  const format = lakeUploadFormat(filename);
  if (!format) {
    return json(400, {
      error: `${filename} is not a file the lakehouse can read: upload ${LAKE_UPLOAD_FORMATS_TEXT}.`,
    });
  }
  if (!schema || !table) return json(400, { error: "Name the schema and the table it lands in" });

  const { getPlatformResources } = await import("@/utils/notebookRuntime/config.server");
  const maxBytes = (await getPlatformResources()).sheetsUploadMaxMb * 1024 * 1024;
  const declared = Number(
    (checkOnly ? url.searchParams.get("size") : request.headers.get("Content-Length")) ?? "",
  );
  const { fileSizeText } = await import("@/lib/lakehouseUpload");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return json(413, {
      error: `${filename} is ${fileSizeText(declared)}; an upload can be at most ${fileSizeText(maxBytes)} here. An administrator can raise the limit under Admin → Developer runtime (LAKEHOUSE_UPLOAD_MAX_MB).`,
    });
  }

  if (format === "excel") {
    const core = await import("@/utils/lakehouse/core.server");
    (await core.lakehouseConnection()).closeSync();
    if (!core.excelExtensionAvailable()) {
      return json(503, {
        error:
          "Excel files can't be read on this server: the engine's Excel extension did not load. Save the sheet as CSV in Excel and upload that.",
      });
    }
  }

  const { importTarget, addTableTab } = await import("@/utils/sheets/shared.server");
  const problem = await importTarget(userId, schema, table);
  if (problem) return json(400, { error: problem });
  if (workbookId || newWorkbook) {
    const nameProblem = tableNameProblem(sheetName ?? "");
    if (nameProblem) return json(400, { error: nameProblem });
  }
  if (workbookId) {
    if (!/^[0-9a-f-]{36}$/i.test(workbookId)) return json(400, { error: "Unknown workbook" });
    const named = sheetName ?? "";
    const { requireAccess } = await import("@/utils/sheets/access.server");
    const own = await requireAccess(userId, workbookId, "own", { doing: "upload files into it" });
    if (!own.ok) return json(403, { error: own.error });
    const { data: tabs } = await supabaseAdmin
      .from("sheet_tabs")
      .select("name")
      .eq("workbook_id", workbookId);
    if ((tabs ?? []).some((t) => t.name.toLowerCase() === named.toLowerCase())) {
      return json(400, { error: `This workbook already has a sheet named "${named}"` });
    }
  }

  if (checkOnly) return json(200, { ok: true });
  if (!request.body) return json(400, { error: "The file is empty." });

  if (!acquireSlot("lake-upload", UPLOADS_AT_ONCE)) {
    return json(503, {
      error: "The server is busy with other uploads. Try again in a minute.",
    });
  }
  const { dropStaged, loadStaged, stageUpload, UploadError } =
    await import("@/utils/lakehouse/upload.server");
  let staged: Awaited<ReturnType<typeof stageUpload>>;
  try {
    staged = await stageUpload(request.body, { format, maxBytes });
  } catch (e) {
    releaseSlot("lake-upload");
    const status = e instanceof UploadError ? e.status : 400;
    return json(status, { error: (e as Error).message });
  }

  const started = Date.now();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (msg: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(msg)}\n`));
        } catch {
          /* the page went away; the load goes on */
        }
      };
      send({ stage: "loading", seconds: 0, bytes: staged.bytes });
      const tick = setInterval(
        () => send({ stage: "loading", seconds: Math.round((Date.now() - started) / 1000) }),
        10_000,
      );
      try {
        const loaded = await loadStaged({ schema, table, staged, format, sheet });
        const encoding = staged.convertedFrom ? encodingLabel(staged.convertedFrom) : undefined;
        auditEvent({
          userId,
          action: "lakehouse.import",
          resourceType: "lakehouse",
          resourceName: `${schema}.${table}`,
          detail: {
            via,
            source_file: filename,
            format,
            bytes: staged.bytes,
            rows: loaded.rows,
            ...(encoding ? { encoding } : {}),
            ...(sheet ? { sheet } : {}),
          },
        });
        let tab: unknown;
        let madeWorkbook: string | undefined;
        if (newWorkbook && !workbookId) {
          const { data: wb, error: wbErr } = await supabaseAdmin
            .from("sheet_workbooks")
            .insert({ user_id: userId, name: newWorkbook })
            .select("id")
            .single();
          if (wbErr || !wb) {
            send({
              ok: false,
              error: `${schema}.${table} was made (${loaded.rows.toLocaleString()} rows), but the workbook was not: ${wbErr?.message ?? "no row"}. Open the table from a workbook's + → Table sheet → Lakehouse.`,
            });
            return;
          }
          madeWorkbook = wb.id;
        }
        const into = workbookId ?? madeWorkbook;
        if (into) {
          const added = await addTableTab(userId, {
            workbook_id: into,
            name: sheetName!,
            schema,
            table,
            origin: { kind: "upload", filename },
          });
          if (!added.ok) {
            if (madeWorkbook) {
              await supabaseAdmin.from("sheet_workbooks").delete().eq("id", madeWorkbook);
            }
            send({
              ok: false,
              error: `${schema}.${table} was made (${loaded.rows.toLocaleString()} rows), but the sheet was not added: ${added.error}. Open it from + → Table sheet → Lakehouse.`,
            });
            return;
          }
          tab = added.tab;
        }
        send({
          ok: true,
          schema,
          table,
          rows: loaded.rows,
          columns: loaded.columns,
          bytes: staged.bytes,
          format,
          ...(encoding ? { encoding } : {}),
          ...(sheet ? { sheet } : {}),
          ...(tab ? { tab } : {}),
          ...(into ? { workbookId: into } : {}),
        });
      } catch (e) {
        const { engineMessage } = await import("@/utils/sheets/shared.server");
        // Whether the table was made decides the sentence: the load is one
        // statement, but what follows it can fail too.
        const { lakehouseTableExists } = await import("@/utils/lakehouse/core.server");
        const made = await lakehouseTableExists(schema, table).catch(() => false);
        send({
          ok: false,
          error: made
            ? `${schema}.${table} was made, but ${engineMessage(e)}`
            : `Nothing was saved: ${engineMessage(e)}`,
        });
      } finally {
        clearInterval(tick);
        await dropStaged(staged);
        releaseSlot("lake-upload");
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

export const Route = createFileRoute("/api/lakehouse/upload")({
  server: { handlers: { POST: ({ request }) => handle(request) } },
});
