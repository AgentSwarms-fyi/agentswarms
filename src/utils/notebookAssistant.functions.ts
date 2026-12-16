// What a notebook's assistant knows about the data before it is asked
// (src/components/notebooks/NotebookAssistant.tsx): the lakehouse tables the
// person may read, with their columns, and their connections. Read as them,
// with the same rules as the Lakehouse editor and the workbench; nothing
// here holds a credential.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerFailure } from "@/utils/callerLookup.server";

/** At most this many tables go into the assistant's context. */
export const ESTATE_MAX_TABLES = 200;
/** And this many columns of each. */
export const ESTATE_MAX_COLUMNS = 60;

export type NotebookEstate = {
  tables: { table: string; columns: string }[];
  /** Tables left out by the cap, when there were more. */
  moreTables: number;
  connections: { name: string; provider: string; owned: boolean }[];
  /** What could not be read, in words, so the assistant is told rather than misled. */
  problems: string[];
};

export const getNotebookEstate = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<NotebookEstate> => {
    const { data: who, error } = await supabaseAdmin.auth.getUser(data.access_token);
    if (error || !who?.user) throw new Error(callerFailure(error, "Not signed in"));
    const userId = who.user.id;
    const nb = await import("@/utils/notebookRuntime/notebookData.server");
    const problems: string[] = [];
    const [tables, connections] = await Promise.all([
      nb.lakeTablesFor(userId).catch((e: Error) => {
        problems.push(`The lakehouse tables could not be read (${e.message}).`);
        return [];
      }),
      nb.connectionsFor(userId).catch((e: Error) => {
        problems.push(`The connections could not be read (${e.message}).`);
        return [];
      }),
    ]);
    return {
      tables: tables.slice(0, ESTATE_MAX_TABLES).map((t) => ({
        table: `${t.schema}.${t.table}`,
        columns:
          t.columns
            .slice(0, ESTATE_MAX_COLUMNS)
            .map((c) => `${c.name} ${c.type}`)
            .join(", ") + (t.columns.length > ESTATE_MAX_COLUMNS ? ", …" : ""),
      })),
      moreTables: Math.max(0, tables.length - ESTATE_MAX_TABLES),
      connections: connections
        .filter((c) => c.active)
        .map((c) => ({ name: c.name, provider: c.provider, owned: c.owned })),
      problems,
    };
  });
