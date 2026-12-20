// Can notebooks run here? Asked by the notebook pages, answered by the server.
//
// FOUND BY TESTERS on AWS: every notebook page read "Server runtime required"
// while the preflight passed and the server would have started a kernel. The
// pages read the saved switch from the database, and the deployment turns the
// runtime on in the environment, which wins over it. One answer now: the one
// the server uses when a kernel is asked for.
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const notebookRuntimeAvailable = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ enabled: boolean }> => {
    const { getRuntimeSettings } = await import("./config.server");
    return { enabled: (await getRuntimeSettings()).enabled };
  });
