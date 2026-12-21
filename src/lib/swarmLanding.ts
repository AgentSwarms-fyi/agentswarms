// What a visit to /swarms shows first, and the "last opened" bookmark behind
// Settings → Layout → "Default Swarms view".
//
// FOUND FROM THE UI. With "Last opened" chosen, a bare /swarms went straight to
// the canvas of the last swarm opened, as it should, but so did the canvas's
// own "Gallery" button: it went to a bare /swarms too, and the same rule sent
// the reader back to the canvas at once. The gallery could not be reached at
// all, and every visit to the Swarms page landed on
// /swarms?swarm=<id>&view=canvas. The bookmark was also only ever written from
// the address and never cleared, so the swarm the canvas opened in place of a
// missing or trashed one was not remembered, and a swarm moved to the trash was
// still opened, with "That swarm is not in your list", on every later visit.
//
// NOW. The gallery is asked for by name (`?view=gallery`), and that wins over
// "Last opened" the way any swarm, template or view in the address does. The
// bookmark is the swarm the canvas actually has open, and a swarm moved to the
// trash is taken out of it.

import type { DefaultSwarmView } from "@/hooks/use-layout-prefs";

/** This browser's bookmark of the swarm last open on the canvas. */
export const LAST_SWARM_ID_KEY = "agentswarms.lastSwarmId";

/**
 * The swarm a bare /swarms visit should open instead of the gallery, or null to
 * show what the address asks for.
 *
 * Only a visit that asks for nothing is redirected: a swarm, a template, the
 * canvas, the gallery or a new swarm in the address already says what to show.
 */
export function lastOpenedRedirect(args: {
  /** The address names a swarm, a template or the canvas. */
  showCanvas: boolean;
  /** The address asks for a new swarm. */
  startNew: boolean;
  /** The address asks for the gallery (`?view=gallery`). */
  gallery: boolean;
  defaultSwarmView: DefaultSwarmView;
  lastId: string | null;
}): string | null {
  if (args.showCanvas || args.startNew || args.gallery) return null;
  if (args.defaultSwarmView !== "last-opened") return null;
  return args.lastId || null;
}

/** The bookmarked swarm, or null when there is none or storage is off. */
export function readLastSwarm(): string | null {
  try {
    return window.localStorage.getItem(LAST_SWARM_ID_KEY);
  } catch {
    // Storage disabled: as if no swarm was ever opened, so the gallery shows.
    return null;
  }
}

/** Bookmark the swarm now open on the canvas. */
export function rememberLastSwarm(id: string): void {
  try {
    window.localStorage.setItem(LAST_SWARM_ID_KEY, id);
  } catch {
    // Storage disabled: "Last opened" has nothing to return to next time.
  }
}

/**
 * Take a swarm out of the bookmark, when it is the one bookmarked: it was moved
 * to the trash, so "Last opened" must not open it again.
 */
export function forgetLastSwarm(id: string): void {
  try {
    if (window.localStorage.getItem(LAST_SWARM_ID_KEY) === id) {
      window.localStorage.removeItem(LAST_SWARM_ID_KEY);
    }
  } catch {
    // Storage disabled: there is no bookmark to clear.
  }
}
