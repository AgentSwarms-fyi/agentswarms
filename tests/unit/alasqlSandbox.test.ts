// AlaSQL on the server reads only the tables it is handed.
//
// THE REPORT. With LOCAL_ENGINE=alasql, BI refreshes, prep flows and the
// agents' sql_query tool run on AlaSQL behind the read-only check, and
// `SELECT * FROM TXT('x')` is a read to that check. AlaSQL's FROM functions
// read files and URLs asynchronously, and the Node build's reader threw from
// its callback ("error is not a function"): an uncaught exception that
// stopped the server process, whatever file was named. A URL had the server
// send the request first. Vitest fails a run on an uncaught exception, so
// each refusal below is also the proof that nothing was read in the
// background.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

import { checkLocalReadOnlySql } from "@/lib/sqlSafety";
import { sandboxAlasql } from "@/utils/data/alasqlSandbox.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const alasql = sandboxAlasql(createRequire(import.meta.url)("alasql")) as any;

function database() {
  const db = new alasql.Database();
  db.exec("CREATE TABLE orders");
  db.tables.orders.data = [{ amount: 2 }, { amount: 3 }];
  return db;
}

describe("a file or URL reader is refused before it reads", () => {
  for (const sql of [
    "SELECT * FROM TXT('/no/such/file')",
    "SELECT * FROM TXT('/etc/hostname')",
    "SELECT * FROM CSV('http://127.0.0.1:9/x.csv')",
    "SELECT * FROM JSON('/no/such/file')",
    "SELECT * FROM XLSX('/no/such/file.xlsx')",
    "SELECT * FROM TABLETOP('x')",
  ]) {
    it(sql, async () => {
      // The read-only check lets it through: it is a SELECT.
      expect(checkLocalReadOnlySql(sql).ok).toBe(true);
      expect(() => database().exec(sql)).toThrow(/reads a file or a URL/);
      // Long enough for a background read to have failed loudly.
      await new Promise((r) => setTimeout(r, 50));
    });
  }

  it("and so is a writer", () => {
    expect(() => database().exec("SELECT * INTO CSV('/tmp/orders.csv') FROM orders")).toThrow(
      /writes a file/,
    );
  });
});

describe("in-memory reads keep working", () => {
  it("over the tables it is handed, and the in-memory FROM functions", () => {
    const db = database();
    expect(db.exec("SELECT SUM(amount) AS sumAmount FROM orders")).toEqual([{ sumAmount: 5 }]);
    expect(db.exec("SELECT * FROM RANGE(1, 3)")).toHaveLength(3);
  });

  it("sandboxes once, however many loaders call it", () => {
    expect(sandboxAlasql(alasql)).toBe(alasql);
  });
});

describe("the wiring", () => {
  it("every server module that loads AlaSQL loads it sandboxed", () => {
    for (const file of [
      "src/utils/data/localEngine.server.ts",
      "src/utils/bi/refresh.server.ts",
      "src/utils/bi/prep.server.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(
        /alasqlModule = sandboxAlasql\((createRequire\(import\.meta\.url\)|require)\("alasql"\)\)/,
      );
    }
  });
});
