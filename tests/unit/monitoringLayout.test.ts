// How the Monitoring page is laid out.
//
// The page is opened when something looks wrong, so its order is triage order:
// what is down, then what it used, then what it wrote, then what is stored. It
// did not start that way. "Materialised data" sat between the resource cards
// and the service list and rendered EVERY dataset in the workspace, which
// pushed service health a screen and a half down the page. Later the usage
// charts and the service logs made one page long enough that reading the logs
// meant scrolling past two screens of charts (the user's call on 8080), so
// each question became its own tab.
//
// Layout has no runtime assertion to fail, so it regresses silently. These pin
// the decisions.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MONITORING_NAV,
  MONITORING_TABS,
  MONITORING_TAB_LABELS,
  monitoringNavFor,
  monitoringTabFrom,
} from "@/lib/monitoringTabs";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const page = read("src/routes/_authenticated/monitoring.tsx");
const header = read("src/components/monitoring/MonitoringHeader.tsx");
const panel = read("src/components/data/CapacityPanel.tsx");
const usage = read("src/components/monitoring/UsageHistory.tsx");
const logs = read("src/components/monitoring/ServiceLogs.tsx");

/** The source of one of /monitoring's own tabs, from its section to the next. */
function tabBody(label: string): string {
  const start = page.indexOf(`<section aria-label="${label}"`);
  expect(start, `no section for ${label}`).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf("</section>", start));
}

describe("one tab per question, in triage order", () => {
  it("has eight tabs: the overview, the machines, what ran, who did what, what is stored", () => {
    // Traces, swarm traces and the audit log were pages of the Observability
    // group until the user asked for them as tabs here (2026-12-15).
    expect(MONITORING_NAV.map((t) => t.label)).toEqual([
      "Overview",
      "Health",
      "Usage",
      "Service logs",
      "Traces",
      "Swarm traces",
      "Audit log",
      "Stored data",
    ]);
    expect(MONITORING_TABS).toEqual(["overview", "health", "usage", "logs", "storage"]);
    expect(MONITORING_TABS.map((t) => MONITORING_TAB_LABELS[t])).toEqual([
      "Overview",
      "Health",
      "Usage",
      "Service logs",
      "Stored data",
    ]);
  });

  it("shows the machine tabs to a superadmin only; the rest to everyone", () => {
    expect(monitoringNavFor(false).map((t) => t.id)).toEqual([
      "overview",
      "traces",
      "swarms",
      "audit",
    ]);
    expect(monitoringNavFor(true)).toHaveLength(8);
    // The three are pages at their own addresses, so every link still works.
    expect(MONITORING_NAV.flatMap((t) => ("to" in t ? [t.to] : []))).toEqual([
      "/traces",
      "/analytics/observability",
      "/audit",
    ]);
  });

  it("opens an unknown or missing tab on Overview, never on nothing", () => {
    expect(monitoringTabFrom("logs")).toBe("logs");
    expect(monitoringTabFrom("storage")).toBe("storage");
    for (const bad of [undefined, null, "", "Logs", "system", "traces", 3, ["logs"]]) {
      expect(monitoringTabFrom(bad), String(bad)).toBe("overview");
    }
  });

  it("keeps the tab in the address, read through the same guard", () => {
    expect(page).toContain("validateSearch: (s: Record<string, unknown>): { tab?: MonitoringTab }");
    expect(page).toContain("const tab = monitoringTabFrom(Route.useSearch().tab);");
    // The tab bar is links: /monitoring's own tabs by ?tab=, the rest by page.
    expect(header).toContain('to="/monitoring"');
    expect(header).toContain("search={{ tab: t.tab }}");
    expect(header).toContain("to={t.to}");
    expect(header).toContain('aria-current={active ? "page" : undefined}');
  });

  it("gives every tab the same header and tab bar", () => {
    expect(page).toContain("<MonitoringHeader");
    expect(page).toContain("current={tab}");
    for (const [file, id] of [
      ["src/routes/_authenticated/traces.tsx", "traces"],
      ["src/routes/_authenticated/analytics_.observability.tsx", "swarms"],
      ["src/routes/_authenticated/audit.tsx", "audit"],
    ] as const) {
      const src = read(file);
      expect(src, file).toContain(`current="${id}"`);
      expect(src, file).not.toMatch(/<PageHeader\s/);
    }
  });

  it("puts each section on its own tab, once", () => {
    expect(tabBody("Health")).toContain('<p className="text-sm font-semibold">Services</p>');
    for (const [part, label] of [
      ["<UsageHistory", "Usage"],
      ["<ServiceLogs", "Service logs"],
      ["<CapacityPanel", "Stored data"],
    ] as const) {
      expect(page.split(part).length - 1, `${part} rendered once`).toBe(1);
      expect(tabBody(label)).toContain(part);
    }
  });

  it("counts services needing attention on the Health tab's label, from any tab", () => {
    // Health is read whichever tab is open, so a service going down shows
    // while someone reads logs; the count has words for a screen reader.
    expect(page).toContain(
      "health={isSuperadmin ? { count: unhealthy.length, anyDown } : undefined}",
    );
    expect(header).toContain('t.id === "health" && health && health.count > 0');
    expect(header).toContain('className="sr-only"');
    expect(header).toContain("health.anyDown");
  });
});

describe("a tab keeps what it showed, and asks nothing while hidden", () => {
  it("draws Usage and Logs on first opening, then keeps them mounted", () => {
    // Mounted on demand: a person who only looks at Health does not query the
    // log store. Kept once opened: the service picked and the pages of older
    // lines survive a look at another tab.
    for (const [id, label] of [
      ["usage", "Usage"],
      ["logs", "Service logs"],
    ] as const) {
      const body = tabBody(label);
      expect(body).toContain(`hidden={tab !== "${id}"}`);
      expect(body).toContain(`isOpened("${id}") && token`);
      expect(body).toContain(`active={tab === "${id}"}`);
    }
  });

  it("stops the charts' timer while hidden and reads them again on return", () => {
    expect(usage).toContain("if (active) void load();");
    expect(usage).toContain("}, [load, refreshKey, active]);");
    expect(usage).toContain("if (!auto || !active) return;");
  });

  it("stops Live while hidden; back with Live on, reads the newest page at once", () => {
    expect(logs).toContain("if (!live || !active) return;");
    expect(logs).toContain("if (active && !wasActive.current && live) void load();");
  });
});

describe("Health says this machine's figures once", () => {
  it("names the instance the figures came from", () => {
    // Behind a load balancer each refresh may be answered by a different
    // replica; unlabelled, the CPU number looks like it is jumping about. On
    // Kubernetes the hostname is the pod name.
    expect(page).toContain("Reporting from");
    expect(page).toContain("metrics.hostname");
    expect(page).toContain("metrics.workers");
  });

  it("shows one line when the metrics store answers, the four cards otherwise", () => {
    // The CPU and memory cards repeated, for one replica, what the Usage tab
    // shows for every container. The page asks the store itself (systemMetrics
    // → history), because Usage may never have been opened.
    const health = tabBody("Health");
    const choice = health.slice(health.indexOf('metrics && metrics.history !== "up" ? ('));
    expect(choice.indexOf("{/* Hardware */}")).toBeGreaterThan(-1);
    expect(choice.indexOf("{/* Hardware */}")).toBeLessThan(
      choice.indexOf("metrics && <ReplicaNow metrics={metrics} />"),
    );
    expect(health).toContain('metrics.history === "down"');
    const line = page.slice(
      page.indexOf("function ReplicaNow("),
      page.indexOf("function MonitoringPage("),
    );
    for (const shown of ['aria-label="Disk utilisation"', "metrics.process", "metrics.cpu.load"]) {
      expect(line, shown).toContain(shown);
    }
  });

  it("puts the machine above the service list", () => {
    const health = tabBody("Health");
    expect(health.indexOf("{/* Hardware */}")).toBeLessThan(
      health.indexOf('<p className="text-sm font-semibold">Services</p>'),
    );
  });
});

describe("the storage panel shows what is using something", () => {
  it("lists only datasets holding bytes until expanded", () => {
    expect(panel).toContain("const visible = expanded ? (rows ?? []) : held");
    expect(panel).toContain("const hiddenCount = (rows?.length ?? 0) - held.length");
  });

  it("still offers the per-dataset control behind a disclosure", () => {
    // Hiding the rows must not remove the ability to change a storage mode —
    // that would be fixing a layout problem by deleting a feature.
    expect(panel).toContain("setExpanded");
    expect(panel).toContain("holding nothing, to change how they are stored");
    expect(panel).toContain('<SelectItem value="direct">Direct</SelectItem>');
  });

  it("says so plainly when nothing is mirrored", () => {
    expect(panel).toContain("Nothing is mirrored");
  });
});
