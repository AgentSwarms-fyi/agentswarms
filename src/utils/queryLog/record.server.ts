// Writes one row of the query log (R531). Called where every query passes:
// the warehouse driver seam, the lakehouse statement runner, the server's
// local engine, the object-store reader, and the workbench's report of what
// it ran in the browser.
//
// The SERVICE ROLE writes, because the table has no client write policy: a
// record of what a query cost is not something its owner may edit. It never
// throws and never waits on the caller: a query that ran is never failed, or
// slowed, by its record failing to land.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  estimateScanCost,
  isStoppedStatus,
  queryLogRow,
  scanPricesFrom,
  withoutSource,
  type QueryRun,
} from "@/lib/queryLog";

export type { QueryRun, QuerySource } from "@/lib/queryLog";

export function recordQueryRun(run: QueryRun): void {
  // A query nobody is attached to (a catalog crawl, a connection test) is
  // housekeeping, not anyone's history.
  if (!run.userId) return;
  try {
    let row = queryLogRow(run);
    const insert = (r: typeof row) => Promise.resolve(supabaseAdmin.from("query_log").insert(r));
    void insert(row)
      .then(({ error }) => {
        // A database without migration 20261231020000 has no source columns:
        // the row lands without what it ran for, as it did before.
        if (error && "source_id" in row && missingSourceColumns(error)) {
          row = withoutSource(row);
          return insert(row);
        }
        return { error };
      })
      .then(({ error }) => {
        // 23514: a database without migration 20261221010000 knows only ok
        // and error. A stopped statement is still a record worth keeping.
        if (error?.code === "23514" && isStoppedStatus(row.status)) {
          return insert({ ...row, status: "error" });
        }
        return { error };
      })
      .then(
        ({ error }) => {
          if (error) console.warn("[query-log] not recorded:", error.message);
        },
        (e: unknown) => console.warn("[query-log] not recorded:", (e as Error)?.message ?? e),
      );
  } catch (e) {
    console.warn("[query-log] not recorded:", (e as Error)?.message ?? e);
  }
}

/**
 * Whether an insert was refused for naming the source columns: PostgREST's
 * "could not find the column" (PGRST204) or Postgres's undefined column.
 */
export function missingSourceColumns(error: { code?: string; message?: string }): boolean {
  return (
    (error.code === "PGRST204" || error.code === "42703") &&
    /source_(id|item)/.test(error.message ?? "")
  );
}

/** The cost of a query that read `bytes` on `engine`, at this server's prices. */
export function scanCostHere(engine: string, bytes: number | null | undefined) {
  return estimateScanCost(engine, bytes, scanPricesFrom(process.env));
}
