// A statement's time zone (SQL feature gap analysis, 2026-12-13).
//
// The Query tab can run one statement in a chosen zone. Two things must hold:
// the zone reaches the engine safely (it is placed in `SET TimeZone = '…'`),
// and a TIMESTAMPTZ cell prints the way the engine itself prints it in that
// zone, since the client library's own text ignores the session zone. The
// second is checked against DuckDB, not against a hand-written expectation.
import { readFileSync } from "node:fs";

import { DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it } from "vitest";

import { formatTimestampTz, isTimeZone, timeZoneNames } from "@/lib/timeZones";

describe("which zones a statement may run in", () => {
  it("accepts IANA names the runtime knows, and UTC", () => {
    for (const z of [
      "UTC",
      "Asia/Kolkata",
      "America/New_York",
      "Europe/London",
      "Australia/Adelaide",
    ]) {
      expect(isTimeZone(z), z).toBe(true);
    }
    expect(timeZoneNames()).toContain("UTC");
    // The runtime lists canonical names, which for India may still be the
    // older Asia/Calcutta; both are accepted (above, and by the engine).
    expect(timeZoneNames().some((n) => n === "Asia/Kolkata" || n === "Asia/Calcutta")).toBe(true);
  });

  it("refuses anything else, including text that would break out of SET", () => {
    for (const z of [
      "",
      "Mars/Olympus",
      "UTC'; DROP TABLE x; --",
      "Asia/Kolkata' ",
      "../../etc/passwd",
      "a".repeat(80),
    ]) {
      expect(isTimeZone(z), z).toBe(false);
    }
  });
});

describe("a TIMESTAMPTZ prints as the engine prints it in that zone", () => {
  const VALUES = [
    "2026-01-15 00:00:00+00",
    "2026-07-01 23:59:59.5+00",
    "2026-03-29 01:30:00+00", // the hour Europe moves its clocks
    "2026-11-01 06:30:00.123456+00",
    "1969-12-31 23:59:59.25+00", // before the epoch, with a fraction
  ];
  const ZONES = ["UTC", "Asia/Kolkata", "America/New_York", "Europe/Paris", "Asia/Kathmandu"];

  it("matches DuckDB's own text for every value in every zone", async () => {
    const inst = await DuckDBInstance.create(":memory:");
    const c = await inst.connect();
    try {
      for (const zone of ZONES) {
        await c.run(`SET TimeZone = '${zone}'`);
        for (const text of VALUES) {
          const reader = await c.runAndReadAll(
            `SELECT TIMESTAMPTZ '${text}' AS v, (TIMESTAMPTZ '${text}')::VARCHAR AS engine`,
          );
          const [v, engine] = reader.getRows()[0] as [{ micros: bigint }, string];
          expect(formatTimestampTz(v.micros, zone), `${text} in ${zone}`).toBe(engine);
        }
      }
    } finally {
      c.closeSync();
    }
  });
});

describe("the statement path", () => {
  const core = readFileSync("src/utils/lakehouse/core.server.ts", "utf8");

  it("validates the zone before it is placed in SET, on the statement's own connection", () => {
    expect(core).toContain(
      'if (zone && !isTimeZone(zone)) throw new Error(`"${zone}" is not a time zone this server knows.`);',
    );
    const open = core.indexOf("c = shared ? shared.connection : await lakehouseConnection();\n");
    // A procedure's statements share its connection, which the procedure sets once.
    const set = core.indexOf("if (zone && !shared) await c.run(`SET TimeZone = '${zone}'`);");
    expect(open).toBeGreaterThan(-1);
    expect(set).toBeGreaterThan(open);
  });

  it("keeps a statement in one zone from being answered from another zone's cache", () => {
    expect(core).toContain(
      '`${policyTables.join(",")}|${zone ?? ENGINE_TIME_ZONE}|${fnUse.tag}|${effectiveSql}`',
    );
  });

  it("checks the zone where the page sends it", () => {
    const fns = readFileSync("src/utils/lakehouse.functions.ts", "utf8");
    expect(fns).toContain(
      '.refine(isTimeZone, { message: "Time zone: choose one from the list." })',
    );
  });
});
