import { useEffect, useRef, useSyncExternalStore } from "react";

import { DATA_POLL_MS, pollWhileVisible } from "@/lib/biLiveData";
import { nowStore } from "@/lib/nowClock";

/**
 * Runs `check` once a minute while the page is on screen, and when it comes
 * back into view (R576). See lib/biLiveData.
 */
export function useDataPoll(
  check: () => Promise<void>,
  enabled: boolean,
  intervalMs = DATA_POLL_MS,
): void {
  const checkRef = useRef(check);
  checkRef.current = check;
  useEffect(() => {
    if (!enabled) return;
    return pollWhileVisible(() => checkRef.current(), intervalMs, {
      setInterval: (fn, ms) => window.setInterval(fn, ms),
      clearInterval: (h) => window.clearInterval(h as number),
      isVisible: () => document.visibilityState === "visible",
      onVisible: (fn) => {
        window.addEventListener("focus", fn);
        document.addEventListener("visibilitychange", fn);
        return () => {
          window.removeEventListener("focus", fn);
          document.removeEventListener("visibilitychange", fn);
        };
      },
    });
  }, [enabled, intervalMs]);
}

/**
 * The time now, moving every `periodMs` (R576), so "Updated 2m ago" reads
 * "3m ago" a minute later instead of staying where it was first drawn. The
 * store's own functions go to React, never fresh ones (see lib/nowClock).
 */
export function useNow(periodMs = 30_000): number {
  const store = nowStore(periodMs);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
