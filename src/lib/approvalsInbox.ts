// Opening the approvals inbox (the header's bell-side popover) from anywhere
// on the page. The inbox owns its open state; a page that wants it open asks.
export const OPEN_APPROVALS_EVENT = "agentswarms:open-approvals";

export function openApprovalsInbox(): void {
  window.dispatchEvent(new Event(OPEN_APPROVALS_EVENT));
}

// ── A page at a time (R563) ─────────────────────────────────────────────────
//
// The inbox read every pending approval, and the server opened each one's
// sealed text, on every page load and every change: 252 of them on the stack
// it was measured on, 0.8 s and 31 KB each time, growing with the backlog.
// Past the database API's 1,000-row cap the oldest were left out without a
// word. It now opens the newest page, and the count comes with it.

/** How many pending approvals the inbox opens at a time. */
export const APPROVALS_PAGE = 50;
/** The most one read opens: a refresh keeps what someone has paged out to, up to this. */
export const APPROVALS_MAX_READ = 200;

/** Where the next older page starts: the oldest row loaded. */
export type ApprovalsCursor = { created_at: string; id: string };

/** How many a refresh reads: what is loaded now, at least a page, at most the cap. */
export function refreshSize(loaded: number): number {
  return Math.min(Math.max(loaded, APPROVALS_PAGE), APPROVALS_MAX_READ);
}

/** The cursor after a list, newest first: its last row. */
export function cursorAfter(list: ReadonlyArray<ApprovalsCursor>): ApprovalsCursor | null {
  const last = list[list.length - 1];
  return last ? { created_at: last.created_at, id: last.id } : null;
}

/** An older page added below what is shown, without showing one twice. */
export function withOlder<T extends { id: string }>(list: T[], older: T[]): T[] {
  const have = new Set(list.map((a) => a.id));
  return [...list, ...older.filter((a) => !have.has(a.id))];
}

/**
 * Which approvals in a fresh load to announce (R468): the pending ones this
 * user has not seen, that are routed to them. Every id in the list is marked
 * seen, so each approval is announced at most once however often the inbox
 * reloads (a Realtime event, a poll, the tab coming back into view). The first
 * load only marks what was already waiting when the page opened.
 *
 * Until R468 the announcement came from the Realtime INSERT event itself, so
 * where Realtime cannot run (Amazon RDS) nobody was ever told.
 *
 * Since the inbox reads a page at a time (R563), an approval not seen before
 * is not always new: deciding one on the first page brings an older one up
 * into it. So `newest` keeps the newest time loaded so far, and only an
 * approval raised after it is announced.
 */
export function approvalsToAnnounce<T extends { id: string; status: string; created_at?: string }>(
  list: T[],
  seen: Set<string>,
  firstLoad: boolean,
  isMine: (approval: T) => boolean,
  newest: { at: number | null } = { at: null },
): T[] {
  const out: T[] = [];
  const before = newest.at;
  for (const approval of list) {
    const at = approval.created_at ? Date.parse(approval.created_at) : Number.NaN;
    if (Number.isFinite(at) && (newest.at === null || at > newest.at)) newest.at = at;
    if (seen.has(approval.id)) continue;
    seen.add(approval.id);
    // Older than what was already loaded: it was waiting, not raised now.
    const raisedSince = before === null || !Number.isFinite(at) || at > before;
    if (!firstLoad && raisedSince && approval.status === "pending" && isMine(approval)) {
      out.push(approval);
    }
  }
  return out;
}
