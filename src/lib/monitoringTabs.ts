// The Monitoring page's tabs (Observability → Monitoring).
//
// One long page held the services, the usage charts, the service logs and the
// stored data, and finding the logs meant scrolling past two screens of
// charts: each became a tab. Then traces, swarm traces and the audit log, which
// were pages of their own in the Observability group, became tabs of the same
// page too (the user's call, 2026-12-15): what is down, what it used, what it
// wrote, what ran, who did what, what is stored, all in one place.
//
// Five tabs are the /monitoring page itself, chosen by ?tab=. Overview is
// everyone's and is where the page opens; the four after it report on the
// machines and are shown to superadmins only. Three are pages at their own
// addresses, kept so every link to them still works, which everyone can open.

/** The tabs on /monitoring itself, as they are written in the address (?tab=logs). */
export const MONITORING_TABS = ["overview", "health", "usage", "logs", "storage"] as const;
export type MonitoringTab = (typeof MONITORING_TABS)[number];

export const MONITORING_TAB_LABELS: Record<MonitoringTab, string> = {
  overview: "Overview",
  health: "Health",
  usage: "Usage",
  logs: "Service logs",
  storage: "Stored data",
};

/**
 * The tab an address asks for, or the first one.
 *
 * A link written before a tab was renamed, or a typo, must open the page on
 * Overview, never on a tab that does not exist (which draws the header over
 * nothing at all).
 */
export function monitoringTabFrom(value: unknown): MonitoringTab {
  return typeof value === "string" && (MONITORING_TABS as readonly string[]).includes(value)
    ? (value as MonitoringTab)
    : MONITORING_TABS[0];
}

/** The tabs that are pages at their own addresses. */
export type MonitoringPageTab = "traces" | "swarms" | "audit";
export type MonitoringNavId = MonitoringTab | MonitoringPageTab;

export type MonitoringNavTab =
  | { id: MonitoringTab; label: string; tab: MonitoringTab; superadminOnly: boolean }
  | {
      id: MonitoringPageTab;
      label: string;
      to: "/traces" | "/analytics/observability" | "/audit";
      superadminOnly: false;
    };

/**
 * Every tab, in the order shown: everything at a glance, then what is down,
 * what it used, what it wrote, what ran (one call, then a swarm), who did
 * what, and what is stored.
 */
export const MONITORING_NAV: readonly MonitoringNavTab[] = [
  { id: "overview", label: "Overview", tab: "overview", superadminOnly: false },
  { id: "health", label: "Health", tab: "health", superadminOnly: true },
  { id: "usage", label: "Usage", tab: "usage", superadminOnly: true },
  { id: "logs", label: "Service logs", tab: "logs", superadminOnly: true },
  { id: "traces", label: "Traces", to: "/traces", superadminOnly: false },
  { id: "swarms", label: "Swarm traces", to: "/analytics/observability", superadminOnly: false },
  { id: "audit", label: "Audit log", to: "/audit", superadminOnly: false },
  { id: "storage", label: "Stored data", tab: "storage", superadminOnly: true },
];

/** Whether a /monitoring tab is one of the machine tabs, a superadmin's only. */
export function isMachineTab(tab: MonitoringTab): boolean {
  return tab !== "overview";
}

/** The tabs this person sees: the machine tabs only for a superadmin. */
export function monitoringNavFor(isSuperadmin: boolean): MonitoringNavTab[] {
  return MONITORING_NAV.filter((t) => isSuperadmin || !t.superadminOnly);
}
