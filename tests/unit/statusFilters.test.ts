// The Status filters of Traces and Swarm traces, set from the address.
//
// Found driving Monitoring → Overview on 8080: "1 AI call failed in the last
// 24 hours" opened Traces on every call of 90 days (1,000 loaded of 1,217), and
// "44 swarm runs are waiting for an approval" opened all 69 runs. Each item now
// opens its tab on the rows it counted.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { attentionItems } from "@/lib/monitoringOverview";
import {
  RUN_STATUS_LABELS,
  TRACE_STATUS_LABELS,
  runNoun,
  runSearchFrom,
  runsEmptyText,
  traceSearchFrom,
} from "@/lib/statusFilters";

describe("the address", () => {
  it("sets Traces' status and date range, and drops what it does not know", () => {
    expect(traceSearchFrom({ status: "error", range: "1d" })).toEqual({
      status: "error",
      range: "1d",
    });
    expect(traceSearchFrom({})).toEqual({});
    // An unknown value would otherwise filter to an empty list, which reads
    // as "nothing failed".
    for (const bad of ["failed", "ERROR", "", 3, null, ["error"]]) {
      expect(traceSearchFrom({ status: bad, range: bad }), String(bad)).toEqual({});
    }
  });

  it("overrides what it does not know, since the router keeps the raw address under it", () => {
    // TanStack Router's match search is { ...raw, ...validated }: a key the
    // validator leaves out keeps the raw string, and the page filtered on it.
    const raw = { status: "bogus", range: "2y" };
    const seen = { ...raw, ...traceSearchFrom(raw) };
    expect(seen.status).toBeUndefined();
    expect(seen.range).toBeUndefined();
    const runRaw = { status: "waiting" };
    expect({ ...runRaw, ...runSearchFrom(runRaw) }.status).toBeUndefined();
    expect(Object.keys(traceSearchFrom({}))).toEqual(["status", "range"]);
    expect(Object.keys(runSearchFrom({}))).toEqual(["status"]);
  });

  it("sets Swarm traces' status, the same way", () => {
    expect(runSearchFrom({ status: "suspended" })).toEqual({ status: "suspended" });
    expect(runSearchFrom({ status: "waiting" })).toEqual({});
  });

  it("names each status as the rows' badges do", () => {
    expect(TRACE_STATUS_LABELS).toEqual({
      error: "Failed",
      cancelled: "Stopped",
      success: "Succeeded",
    });
    expect(RUN_STATUS_LABELS.suspended).toBe("Waiting for an approval");
  });
});

describe("Swarm traces, filtered", () => {
  it("counts what it lists", () => {
    expect(runNoun("error")).toEqual({ one: "failed swarm run", many: "failed swarm runs" });
    expect(runNoun("suspended").many).toBe("swarm runs waiting for an approval");
  });

  it("says nothing matched, rather than to go and run a swarm", () => {
    expect(runsEmptyText("error")).toBe("No swarm run failed in the last 30 days.");
    expect(runsEmptyText(undefined)).toContain("No swarm runs yet.");
  });

  it("filters in the question, so the count holds past the 200 rows read", () => {
    const src = readFileSync("src/routes/_authenticated/analytics_.observability.tsx", "utf8");
    expect(src).toContain("validateSearch: runSearchFrom,");
    expect(src).toContain('countQuery = countQuery.eq("status", status);');
    expect(src).toContain('rowsQuery = rowsQuery.eq("status", status);');
    expect(src).toContain("}, [user, status]);");
    // A slower answer for the filter before must not overwrite this one's.
    expect(src).toContain("if (ask !== asked.current) return;");
    expect(src).toContain("{runsEmptyText(status)}");
  });
});

describe("Traces, filtered", () => {
  const src = readFileSync("src/routes/_authenticated/traces.tsx", "utf8").replace(/\s+/g, " ");

  it("reads the filters from the address and writes a choice back", () => {
    expect(src).toContain("validateSearch: traceSearchFrom,");
    expect(src).toContain("const rangeFilter: TraceRange = address.range ?? DEFAULT_TRACE_RANGE;");
    expect(src).toContain("replace: true");
  });

  it("keeps a turn whose tool call failed, rather than hiding the failure", () => {
    expect(src).toContain("!kids.some((k) => k.status === statusFilter)");
    expect(src).toContain("if (!matches(t, kids)) continue;");
  });
});

describe("what needs attention opens on what it counted", () => {
  it("links each item to its tab's filter", () => {
    const items = attentionItems({
      services: null,
      traces: { total: 17, failed: 1, cost: 0.01 },
      runs: { total: 7, failed: 2, waiting: 44 },
    });
    expect(Object.fromEntries(items.map((i) => [i.id, i.search]))).toEqual({
      "runs-failed": { status: "error" },
      "traces-failed": { status: "error", range: "1d" },
      "runs-waiting": { status: "suspended" },
    });
    // Every link is one its tab accepts.
    for (const i of items) {
      const parse = i.tab === "traces" ? traceSearchFrom : runSearchFrom;
      expect(parse({ ...i.search })).toEqual(i.search);
    }
  });
});
