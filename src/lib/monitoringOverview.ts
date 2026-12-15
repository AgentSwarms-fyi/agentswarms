// The Monitoring overview: one look at every tab, and what needs attention.
//
// Each figure is read the way its own tab reads it, over a window the tile
// names (the last 24 hours for what ran, the last hour for the machines), so
// a number here is one the tab it opens will not contradict. A figure that
// could not be read is null and says so; it is never shown as 0.
//
// Pure: the page reads the figures, this decides what they say.
import type { MonitoringNavId } from "@/lib/monitoringTabs";
import type { RunSearch, TraceSearch } from "@/lib/statusFilters";

export type OverviewFigures = {
  /** The service probes, for a superadmin; null before the first answer. */
  services?: { total: number; unhealthy: number; down: number } | null;
  /** AI calls in the last 24 hours. `cost` is null when not every row was read. */
  traces: { total: number; failed: number; cost: number | null } | null;
  /** Swarm runs in the last 24 hours, and runs waiting for an approval. */
  runs: { total: number; failed: number; waiting: number } | null;
};

export type AttentionItem = {
  id: string;
  text: string;
  tab: MonitoringNavId;
  /** Red: something is down or failed. Amber: something waits on a person. */
  tone: "critical" | "warn";
  /**
   * The tab's filters that list exactly what was counted: the failed calls of
   * the last day, not every call of 90 days. Read by the tab from its address.
   */
  search?: TraceSearch | RunSearch;
};

/** "1 swarm run", "3 swarm runs". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/**
 * What needs attention, most urgent first. Only what someone can act on: a
 * service down, a call or run that failed, a run waiting for a decision. The
 * volume of service logs is not here: most services write no level, and some
 * write every line to standard error, so a count of either would cry wolf.
 */
export function attentionItems(f: OverviewFigures): AttentionItem[] {
  const out: AttentionItem[] = [];
  const s = f.services;
  if (s && s.unhealthy > 0) {
    // Down (nothing answers) and degraded (answers wrongly, or too slowly)
    // are different problems, so they are said apart.
    const degraded = s.unhealthy - s.down;
    const parts: string[] = [];
    if (s.down > 0) parts.push(`${count(s.down, "service")} ${s.down === 1 ? "is" : "are"} down`);
    if (degraded > 0) {
      parts.push(`${count(degraded, "service")} ${degraded === 1 ? "answers" : "answer"} badly`);
    }
    out.push({
      id: "services",
      text: parts.join(", "),
      tab: "health",
      tone: s.down > 0 ? "critical" : "warn",
    });
  }
  if (f.runs && f.runs.failed > 0) {
    out.push({
      id: "runs-failed",
      text: `${count(f.runs.failed, "swarm run")} failed in the last 24 hours`,
      tab: "swarms",
      tone: "critical",
      // Swarm traces lists 30 days, newest first: the last day's are on top.
      search: { status: "error" },
    });
  }
  if (f.traces && f.traces.failed > 0) {
    out.push({
      id: "traces-failed",
      text: `${count(f.traces.failed, "AI call")} failed in the last 24 hours`,
      tab: "traces",
      tone: "critical",
      search: { status: "error", range: "1d" },
    });
  }
  if (f.runs && f.runs.waiting > 0) {
    out.push({
      id: "runs-waiting",
      text: `${count(f.runs.waiting, "swarm run")} ${
        f.runs.waiting === 1 ? "is" : "are"
      } waiting for an approval`,
      tab: "swarms",
      tone: "warn",
      search: { status: "suspended" },
    });
  }
  return out;
}

/** A cost in US dollars, to the cent, and "<$0.01" rather than "$0.00" for a little. */
export function usd(v: number): string {
  if (v === 0) return "$0.00";
  if (v < 0.01) return "<$0.01";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
