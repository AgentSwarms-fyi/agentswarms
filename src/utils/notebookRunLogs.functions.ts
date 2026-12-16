// A notebook run's logs, for a workflow's run view
// (src/components/workflows/NotebookRunLogs.tsx): what the cells printed and
// what display() showed, as the image's batch_runner.py posted them, already
// scrubbed there of the secrets the run was handed. Only for the person whose
// run it is.
//
// Found on 8080: a notebook step's "Logs" link went to the Developer
// workspace's front page, where no run's logs are shown; the logs were stored
// on the run's session and nothing read them.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerFailure } from "@/utils/callerLookup.server";

export type NotebookRunLogs = {
  status: string;
  logs: string;
  error: string;
  stoppedAt: string | null;
};

export const getNotebookRunLogs = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        session_id: z.string().uuid("A notebook run is named by its id, a UUID."),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<NotebookRunLogs> => {
    const { data: who, error: authError } = await supabaseAdmin.auth.getUser(data.access_token);
    if (authError || !who?.user) throw new Error(callerFailure(authError, "Not signed in"));
    const { data: row, error } = await supabaseAdmin
      .from("notebook_runtime_sessions")
      .select("status, logs, error, stopped_at")
      .eq("id", data.session_id)
      .eq("user_id", who.user.id)
      .eq("kind", "batch")
      .maybeSingle();
    if (error) throw new Error(`The run's logs could not be read: ${error.message}`);
    if (!row)
      throw new Error("That notebook run is not one of yours, or it has been cleared away.");
    return {
      status: String(row.status ?? ""),
      logs: row.logs ?? "",
      error: row.error ?? "",
      stoppedAt: row.stopped_at ?? null,
    };
  });
