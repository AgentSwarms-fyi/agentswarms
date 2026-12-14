// A DuckDB connection whose default database is a real DuckLake in a temp
// folder, the same kind of catalog lakehouse tables live in. SQL that a test
// means to run "on the lakehouse" runs here, not on plain DuckDB tables:
// DuckLake refuses things plain tables allow (a MERGE with two WHEN MATCHED
// actions, for one), and a test on plain tables passes SQL the Query tab then
// refuses (found in the SQL rounds' UI test, 2026-12-13).
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type LocalLake = { c: DuckDBConnection; close: () => void };

export async function openLocalLake(): Promise<LocalLake> {
  const dir = mkdtempSync(join(tmpdir(), "local-lake-")).replace(/\\/g, "/");
  const inst = await DuckDBInstance.create(":memory:");
  const c = await inst.connect();
  await c.run(
    `LOAD ducklake; ATTACH 'ducklake:${dir}/cat.ducklake' AS lake (DATA_PATH '${dir}/data'); USE lake;`,
  );
  await c.run("SET TimeZone = 'UTC'");
  return {
    c,
    close: () => {
      c.closeSync();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
