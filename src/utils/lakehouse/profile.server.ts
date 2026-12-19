// EXPLAIN ANALYZE for one Lakehouse statement: the plan the engine chose plus
// what it actually cost. Shared by the Lakehouse's Explain and Query history's
// Plan tab, so both run the same checks: reads only, through the same schema
// gate as a query, with the caller's own SQL functions and never their remote
// ones.
//
// This is how a user learns that a query read every file because it did not
// filter on the partition key: the difference between "it's slow" and a fix.
import type { LakehouseProfile } from "@/lib/lakehouseProfile";

export async function profileLakehouseSql(userId: string, sql: string): Promise<LakehouseProfile> {
  const {
    accessibleSchemas,
    assertOneStatement,
    assertSchemasAllowed,
    classifyStatement,
    lakehouseConnection,
    selectReferencedSchemas,
    stripSqlComments,
  } = await import("@/utils/lakehouse/core.server");
  // Profiling a write would EXECUTE it; only reads may be analysed.
  const classified = classifyStatement(sql);
  if (classified.kind !== "select") {
    throw new Error("Only SELECT statements can be profiled — a write would have to run");
  }
  const allowed = await accessibleSchemas(userId);
  const c = await lakehouseConnection();
  try {
    assertSchemasAllowed(await selectReferencedSchemas(c, sql), allowed);
    // Your own SQL functions, as the statement itself would have them.
    const { registerFunctionsFor } = await import("@/utils/lakehouse/userFunctions.server");
    await registerFunctionsFor(c, userId, sql);
    // Remote functions (SQL round 6) are answered between a statement's
    // passes; EXPLAIN ANALYZE runs it once, where they would answer nothing.
    const { refuseRemoteFunctionsIn } = await import("@/utils/lakehouse/remoteFunctions.server");
    await refuseRemoteFunctionsIn(
      c,
      userId,
      sql,
      (named) =>
        `Explain cannot run a statement that calls remote functions (${named}): it runs the statement once, without their answers. Run the statement itself to see its rows and timing.`,
    );
    const clean = stripSqlComments(sql).replace(/;\s*$/, "");
    // `c.run` runs every statement in the text, so the engine counts them
    // first, as it does before a statement runs (runLakehouseStatement).
    await assertOneStatement(c, clean);
    const textRows = await (await c.run(`EXPLAIN ANALYZE ${clean}`)).getRows();
    const plan = textRows.map((r) => String(r[r.length - 1])).join("\n");

    const { profileFigures, planTotalMs } = await import("@/lib/lakehouseProfile");
    let figures: ReturnType<typeof profileFigures> = {
      files_read: null,
      scan_rows: null,
      result_rows: null,
    };
    try {
      await c.run("SET enable_profiling='json'");
      const jsonRows = await (await c.run(`EXPLAIN ANALYZE ${clean}`)).getRows();
      figures = profileFigures(JSON.parse(String(jsonRows[0][jsonRows[0].length - 1])));
    } catch {
      // Plan text alone is still worth showing.
    } finally {
      // Setting enable_profiling to false is a parser error ("Unrecognized
      // print format false"); it was caught and ignored, leaving profiling on
      // for the rest of this connection's life.
      await c.run("PRAGMA disable_profiling").catch(() => {});
    }
    return { plan, ...figures, latency_ms: planTotalMs(plan) };
  } finally {
    c.closeSync();
  }
}
