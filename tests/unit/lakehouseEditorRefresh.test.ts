// R683: the Lakehouse editor refreshes its table list after a statement that
// changes it. Found on 8080 checking R679: the rename the card suggests ran,
// and the list went on naming the table R679Probe until Refresh was pressed.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { classifyStatement } from "@/utils/lakehouse/core.server";
import { onlyReads } from "@/utils/lakehouse/sqlRefs";

describe("onlyReads", () => {
  it("is true for the statements the classifier runs as a select", () => {
    for (const sql of [
      "SELECT 1",
      "select * from tutorial.orders",
      "WITH t AS (SELECT 1) SELECT * FROM t",
      "FROM tutorial.orders SELECT id",
      "DESCRIBE tutorial.orders",
      "SUMMARIZE tutorial.orders",
      "SHOW TABLES",
      "-- the latest\nSELECT 1",
      "/* note */ SELECT 1",
    ]) {
      expect(onlyReads(sql), sql).toBe(true);
      expect(classifyStatement(sql).kind, sql).toBe("select");
    }
  });

  it("is false for anything that writes or changes which tables exist", () => {
    for (const sql of [
      "CREATE TABLE tutorial.t AS SELECT 1",
      'ALTER TABLE tutorial."R679Probe" RENAME TO r679probe',
      "DROP TABLE tutorial.t",
      "INSERT INTO tutorial.t VALUES (1)",
      "DELETE FROM tutorial.t",
      "-- select\nDROP TABLE tutorial.t",
      "/* SELECT */ CREATE SCHEMA s",
    ]) {
      expect(onlyReads(sql), sql).toBe(false);
    }
  });
});

describe("the query editor", () => {
  it("reloads the page's tables after a statement that is not only a read", () => {
    const page = readFileSync("src/routes/_authenticated/lakehouse.tsx", "utf8");
    const tab = page.slice(page.indexOf("function QueryTab("));
    const run = tab.slice(
      tab.indexOf("const run = useSingleFlight("),
      tab.indexOf("const generate"),
    );
    expect(run).toContain("setResult(res);");
    expect(run).toContain("if (!onlyReads(s)) onDataChanged();");
    // Only after it succeeds: a refused statement changed nothing.
    expect(run.indexOf("onDataChanged()")).toBeLessThan(run.indexOf("} catch (e) {"));
  });
});
