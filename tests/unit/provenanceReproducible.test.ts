// R612: "reproducible" is said read by read.
//
// FOUND ON 8080. The knowledge-base tutorial's answer ("I'm on an annual plan
// and paid 20 days ago. Can I still get a refund?") read one thing, a
// knowledge-base search. Its trace sheet badged it "reproducible · snapshot
// 998" in green, with the tooltip "its queries can be re-run against it", and
// its passport said the same in writing. Replay reads on the same sheet re-ran
// nothing. The snapshot is recorded for EVERY decision while the lakehouse is
// on; it makes only lakehouse reads re-runnable as they were.
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { canRerunAsOfSnapshot, isLakehouseRead, reproducibility } from "@/utils/provenance/actions";

vi.mock("@/utils/lakehouse/core.server", () => ({ runLakehouseStatement: vi.fn() }));
vi.mock("@/utils/audit.server", () => ({ auditEvent: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const kbSearch = {
  action: "kb.search",
  detail: { via: "auto_rag", query: "refund annual plan", results: 3 },
};
const lakeQuery = {
  action: "warehouse.query",
  detail: { via: "agent_tool", provider: "lakehouse", sql: "SELECT sum(amount) FROM t.orders" },
};
const postgresQuery = {
  action: "warehouse.query",
  detail: { via: "agent_tool", provider: "postgres", sql: "SELECT 1" },
};
const datasetQuery = { action: "dataset.query", detail: { tables: ["sales"], sql: "SELECT 1" } };
const answerRow = { action: "agent.chat", detail: {} };

describe("reproducibility", () => {
  it("a knowledge-base answer is not reproducible, snapshot or not", () => {
    // The 8080 case, exactly: one search, the answer's own row, snapshot 998.
    expect(reproducibility("998", [kbSearch, answerRow])).toEqual({
      snapshot: true,
      reads: 1,
      rerunnable: 0,
      reproducible: false,
    });
  });

  it("an answer whose every read went to the lakehouse is", () => {
    expect(reproducibility("998", [lakeQuery, answerRow])).toEqual({
      snapshot: true,
      reads: 1,
      rerunnable: 1,
      reproducible: true,
    });
    const spark = { action: "lakehouse.select", detail: { sql: "SELECT 1" } };
    expect(reproducibility("998", [spark, lakeQuery]).reproducible).toBe(true);
  });

  it("an answer that also read elsewhere is only partly", () => {
    const r = reproducibility("998", [kbSearch, lakeQuery, postgresQuery]);
    expect(r).toMatchObject({ reads: 3, rerunnable: 1, reproducible: false });
  });

  it("stores that keep no history never count", () => {
    for (const e of [kbSearch, postgresQuery, datasetQuery]) {
      expect(canRerunAsOfSnapshot(e)).toBe(false);
    }
    expect(reproducibility("998", [postgresQuery, datasetQuery]).rerunnable).toBe(0);
  });

  it("a lakehouse read without its query text cannot be re-run", () => {
    const noSql = { action: "warehouse.query", detail: { provider: "lakehouse" } };
    expect(isLakehouseRead(noSql)).toBe(true);
    expect(canRerunAsOfSnapshot(noSql)).toBe(false);
    expect(reproducibility("998", [noSql]).reproducible).toBe(false);
  });

  it("no snapshot, or an unreadable one, re-runs nothing", () => {
    expect(reproducibility(null, [lakeQuery])).toMatchObject({
      snapshot: false,
      rerunnable: 0,
      reproducible: false,
    });
    expect(reproducibility("nosnap:cold", [lakeQuery]).reproducible).toBe(false);
  });

  it("an answer that read nothing is not reproducible", () => {
    // Nothing to re-run is not the same as everything re-runs.
    expect(reproducibility("998", [answerRow])).toMatchObject({ reads: 0, reproducible: false });
    expect(reproducibility("998", [])).toMatchObject({ reads: 0, reproducible: false });
  });
});

describe("Replay agrees with the badge", () => {
  it("time-travels exactly the reads the rule calls re-runnable", async () => {
    // Two places used to decide what a lakehouse read is. Now Replay and the
    // badge share isLakehouseRead, and this holds them together.
    const { replayability } = await import("@/utils/provenance/replay.server");
    const events = [
      kbSearch,
      lakeQuery,
      postgresQuery,
      datasetQuery,
      { action: "lakehouse.select", detail: { sql: "SELECT 1" } },
      { action: "warehouse.query", detail: { provider: "lakehouse" } },
    ];
    for (const e of events) {
      const r = replayability({
        id: "e",
        resource_type: null,
        resource_name: null,
        created_at: "",
        ...e,
      } as never);
      expect(r.mode === "time-travel").toBe(canRerunAsOfSnapshot(e));
    }
  });

  it("says why a knowledge-base search cannot be run again", async () => {
    // It was told "No query text was recorded … Reads made before query
    // recording shipped are permanently in this state", on a search made the
    // day before.
    const { replayability } = await import("@/utils/provenance/replay.server");
    const r = replayability({
      id: "e",
      resource_type: null,
      resource_name: null,
      created_at: "",
      ...kbSearch,
    } as never);
    expect(r.mode).toBeNull();
    expect(r.reason).toMatch(/knowledge base keeps no history/);
    expect(r.reason).toMatch(/=== SOURCES ===/);
    expect(r.reason).not.toMatch(/before query recording shipped/);
  });
});

describe("the trace sheet", () => {
  const page = readFileSync("src/routes/_authenticated/traces.tsx", "utf8");

  it("badges reproducibility with the shared rule", () => {
    expect(page).toMatch(
      /reproducibility\(chain\.decision\.lakehouse_snapshot_id, chain\.events\)/,
    );
    expect(page).not.toMatch(/chain\.reproducible \?/);
  });

  it("names all, some or none", () => {
    expect(page).toContain("reproducible · snapshot {chain.decision.lakehouse_snapshot_id}");
    expect(page).toContain("partly reproducible · {rep.rerunnable} of {rep.reads} reads");
    expect(page).toContain("recorded, not reproducible");
    expect(page).toContain(
      "None of this answer's reads went to the lakehouse, the one store here that keeps snapshot history",
    );
  });
});
