// Monitoring → Overview: what needs attention, and each tab's figure.
//
// The overview is opened first, so what it says is believed first: a number
// here must be one the tab it opens will not contradict, a figure that could
// not be read must not read as 0, and "nothing needs attention" must not be
// said over reads that failed or have not answered.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { attentionItems, count, usd } from "@/lib/monitoringOverview";

const quiet = {
  traces: { total: 40, failed: 0, cost: 0.12 },
  runs: { total: 3, failed: 0, waiting: 0 },
};

describe("what needs attention", () => {
  it("is nothing when nothing failed, nothing waits and every service answers", () => {
    expect(attentionItems({ ...quiet, services: { total: 13, unhealthy: 0, down: 0 } })).toEqual(
      [],
    );
  });

  it("says down apart from answering badly, red only for down", () => {
    const one = attentionItems({ ...quiet, services: { total: 13, unhealthy: 1, down: 1 } });
    expect(one).toEqual([
      { id: "services", text: "1 service is down", tab: "health", tone: "critical" },
    ]);
    const mixed = attentionItems({ ...quiet, services: { total: 13, unhealthy: 3, down: 1 } });
    expect(mixed[0]!.text).toBe("1 service is down, 2 services answer badly");
    const slow = attentionItems({ ...quiet, services: { total: 13, unhealthy: 2, down: 0 } });
    expect(slow[0]).toMatchObject({ text: "2 services answer badly", tone: "warn" });
  });

  it("names what failed in the last 24 hours, and what waits on a person", () => {
    const items = attentionItems({
      services: null,
      traces: { total: 900, failed: 1, cost: null },
      runs: { total: 12, failed: 2, waiting: 1 },
    });
    expect(items.map((i) => [i.text, i.tab, i.tone])).toEqual([
      ["2 swarm runs failed in the last 24 hours", "swarms", "critical"],
      ["1 AI call failed in the last 24 hours", "traces", "critical"],
      ["1 swarm run is waiting for an approval", "swarms", "warn"],
    ]);
  });

  it("leaves out what could not be read, rather than reading it as none", () => {
    expect(attentionItems({ services: null, traces: null, runs: null })).toEqual([]);
  });

  it("says counts and money as people read them", () => {
    expect(count(1, "AI call")).toBe("1 AI call");
    expect(count(1217, "trace")).toBe("1,217 traces");
    expect(usd(0)).toBe("$0.00");
    expect(usd(0.004)).toBe("<$0.01");
    expect(usd(1234.5)).toBe("$1,234.50");
  });
});

describe("the overview reads each figure as its tab does", () => {
  const src = readFileSync("src/components/monitoring/MonitoringOverview.tsx", "utf8");
  const flat = src.replace(/\s+/g, " ");

  it("counts failed calls and runs by the status their tabs show as an error", () => {
    expect(flat).toContain('base().gte("created_at", since).eq("status", "error")');
    expect(flat).toContain('base().gte("started_at", since).eq("status", "error")');
    // Waiting is waiting however long ago it began: Swarm traces' 30 days.
    expect(flat).toContain('base().gte("started_at", month).eq("status", "suspended")');
  });

  it("says a day's cost only when every row of the day was read", () => {
    expect(flat).toContain("const cost = got.length === total ?");
  });

  it("shows a figure it could not read as a dash and a reason, never 0", () => {
    expect(src).toContain('{read.state === "ok" ? figure() : "—"}');
    expect(src).toContain("`Could not be read: ${read.reason}`");
  });

  it("does not say nothing needs attention before its reads answer, or when they failed", () => {
    expect(src).toContain(
      'const stillReading = servicesPending || [traces, runs].some((r) => r.state === "loading");',
    );
    expect(src).toContain("Not everything could be read; the tiles below say which.");
  });

  it("shows the machines to a superadmin only", () => {
    for (const tab of ["health", "usage", "logs", "storage"]) {
      const at = src.indexOf(`tab="${tab}"`);
      expect(at, tab).toBeGreaterThan(-1);
      expect(src.lastIndexOf("{isSuperadmin && (", at), tab).toBeGreaterThan(
        src.lastIndexOf("</Tile>", at),
      );
    }
    expect(src).toContain("if (isSuperadmin) {");
  });

  it("asks nothing while hidden, and every minute while shown with Auto-refresh", () => {
    expect(src).toContain("const REFRESH_MS = 60_000;");
    expect(src).toContain("if (active && signedIn) void load();");
    expect(src).toContain("if (!auto || !active || !signedIn) return;");
  });
});

describe("the page opens on it, for everyone", () => {
  const page = readFileSync("src/routes/_authenticated/monitoring.tsx", "utf8");

  it("draws Overview for anyone, and the machine tabs for a superadmin", () => {
    expect(page).toContain('<section aria-label="Overview" hidden={tab !== "overview"}>');
    expect(page).toContain(
      'if (!isSuperadmin && isMachineTab(tab)) return <Navigate to="/monitoring" replace />;',
    );
    const overview = page.indexOf('<section aria-label="Overview"');
    const machines = page.indexOf("{isSuperadmin && (", overview);
    expect(machines).toBeGreaterThan(overview);
    expect(page.indexOf('<section aria-label="Health"')).toBeGreaterThan(machines);
  });
});
