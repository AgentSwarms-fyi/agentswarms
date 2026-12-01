// An open dashboard picks up new data by itself (R576).
//
// Before, nothing open ever updated: the editor, a viewer, a shared link and
// an embed each showed what they loaded until someone reloaded the page,
// however often the data was refreshed behind them. Now every open view asks,
// once a minute while it is on screen, when the dashboard's data last changed
// (biDashboardDataStamp, two small reads), and fetches the rows only when
// that has moved past what it shows. Only the data changes: an editor's
// unsaved edits, filters and drill state stay as they are.
//
// Pure: timers and visibility are passed in, so the scheduling is tested
// without a browser.
import { oncePerVisit, oneAtATime } from "@/lib/liveRows";

/** How often an open view asks whether its data changed. */
export const DATA_POLL_MS = 60_000;

export type PollDeps = {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  isVisible: () => boolean;
  /** Calls back when the tab is focused or becomes visible; returns how to stop. */
  onVisible: (fn: () => void) => () => void;
  now?: () => number;
};

/**
 * Runs `check` once at the start if the page is visible, then every
 * `intervalMs` while it is, and once when it comes back into view after being
 * hidden, since a hidden page missed its checks. One check at a time. Returns
 * how to stop.
 */
export function pollWhileVisible(
  check: () => Promise<void>,
  intervalMs: number,
  deps: PollDeps,
): () => void {
  let active = true;
  const run = oneAtATime(async () => {
    if (active) await check().catch(() => {});
  });
  const timer = deps.setInterval(() => {
    if (deps.isVisible()) void run();
  }, intervalMs);
  const visit = oncePerVisit(() => void run(), deps.now);
  const stopVisible = deps.onVisible(() => {
    if (deps.isVisible()) visit();
  });
  // Found on 8080: a view opened onto a dashboard that refreshes every five
  // minutes said "No refresh schedule" until its first check a minute later.
  // The first check now comes at once, and tells it what changed since the
  // page loaded, too.
  if (deps.isVisible()) visit();
  return () => {
    active = false;
    deps.clearInterval(timer);
    stopVisible();
  };
}

const at = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
};

/** The newest refresh among the widgets a view shows, or null. */
export function newestRefresh(widgets: { refreshed_at?: string | null }[]): string | null {
  let best: string | null = null;
  for (const w of widgets) {
    if (w.refreshed_at && at(w.refreshed_at) > at(best)) best = w.refreshed_at;
  }
  return best;
}

/**
 * Whether the server holds data newer than anything shown. Times compare as
 * instants: the server writes "+00:00" and the browser "Z", and as text the
 * same moment would read as two.
 */
export function hasNewerData(
  serverDataAt: string | null | undefined,
  shown: { refreshed_at?: string | null }[],
): boolean {
  // No time at all reads as never, which nothing shown is older than.
  return at(serverDataAt) > at(newestRefresh(shown));
}

/**
 * Whether an embed's refused check means it will not be answered again, so an
 * open view stops asking and says so: 403 (the key was switched off or has
 * expired, or the viewer is refused) and 404 (the key or the dashboard is
 * gone). Anything else (429, 503, a dropped connection) is asked again next
 * minute. Asking on regardless would audit a denied embed once a minute for
 * every screen left open on it.
 */
export function refusedForGood(status: number): boolean {
  return status === 403 || status === 404;
}

export type ResultRow = {
  widget_id: string;
  columns: unknown;
  rows: unknown;
  truncated: boolean;
  refreshed_at: string;
};

/**
 * The widgets with every stored result that is newer than what each shows:
 * rows, columns, the cap flag and the refresh time, nothing else. A widget
 * with nothing newer is returned as the same object, so its chart does not
 * draw again. `changed` lists the widgets that took new data.
 */
export function mergeNewerResults<
  W extends {
    id: string;
    kind?: string;
    rows?: unknown;
    columns?: unknown;
    truncated?: boolean;
    refreshed_at?: string | null;
  },
>(widgets: W[], results: ResultRow[]): { widgets: W[]; changed: string[] } {
  const byId = new Map(results.map((r) => [r.widget_id, r]));
  const changed: string[] = [];
  const next = widgets.map((w) => {
    if (w.kind !== "chart") return w;
    const r = byId.get(w.id);
    if (!r || !Array.isArray(r.rows)) return w;
    if (at(r.refreshed_at) <= at(w.refreshed_at)) return w;
    changed.push(w.id);
    return {
      ...w,
      rows: r.rows,
      columns: Array.isArray(r.columns) ? r.columns : w.columns,
      truncated: r.truncated,
      refreshed_at: r.refreshed_at,
    };
  });
  return { widgets: changed.length ? next : widgets, changed };
}
