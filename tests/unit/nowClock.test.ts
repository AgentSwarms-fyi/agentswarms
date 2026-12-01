// R576: the shared "time now" clock behind every "Data as of 3m ago".
//
// R576's first 8080 build opened every dashboard on "Something went wrong"
// (React #185, maximum update depth): useNow handed React a new subscribe
// function each render, React subscribed again after every render, and each
// subscribe restarted the stopped clock from Date.now(), a new value, so the
// page drew forever. These tests pin the store React is handed.
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nowStore } from "@/lib/nowClock";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

// Each test takes its own period: stores live for the module's lifetime.
let period = 1_000;
const fresh = () => (period += 1_000);

/**
 * What React does with useSyncExternalStore, reduced to what matters here:
 * after each render it subscribes again if `subscribe` is a new function
 * (unsubscribing the old one first), and draws again when the snapshot moved
 * since the render read it. Returns how many renders it took to settle, or
 * Infinity past React's limit of 50.
 */
function settle(
  getFns: () => { subscribe: (f: () => void) => () => void; getSnapshot: () => number },
) {
  let current: ReturnType<typeof getFns> | null = null;
  let stop: (() => void) | null = null;
  for (let renders = 1; renders <= 50; renders++) {
    const fns = getFns();
    const seen = fns.getSnapshot();
    vi.advanceTimersByTime(1); // the render and its commit take time
    if (!current || current.subscribe !== fns.subscribe) {
      stop?.();
      stop = fns.subscribe(() => {});
      current = fns;
    }
    if (fns.getSnapshot() === seen) {
      stop?.();
      return renders;
    }
  }
  stop?.();
  return Infinity;
}

describe("nowStore", () => {
  it("is one object per period, so React subscribes once", () => {
    const p = fresh();
    const a = nowStore(p);
    const b = nowStore(p);
    expect(b).toBe(a);
    expect(b.subscribe).toBe(a.subscribe);
    expect(b.getSnapshot).toBe(a.getSnapshot);
    expect(nowStore(fresh())).not.toBe(a);
  });

  it("settles after one render when React is handed the store's own functions", () => {
    const p = fresh();
    nowStore(p).subscribe(() => {})();
    vi.advanceTimersByTime(p * 3); // a clock nobody has watched for a while
    // One render with the stale time, one with the caught-up time, then still.
    expect(settle(() => nowStore(p))).toBe(2);
  });

  it("still settles if a caller hands React fresh functions every render", () => {
    // The shape of the R576 bug. Subscribing again within a period does not
    // move the clock, so even this stops.
    const p = fresh();
    const store = nowStore(p);
    const renders = settle(() => ({
      subscribe: (f) => store.subscribe(f),
      getSnapshot: () => store.getSnapshot(),
    }));
    expect(renders).toBeLessThanOrEqual(2);
  });

  it("a clock that restarted from Date.now() on every subscribe would never settle", () => {
    // The first build's store, kept here so the harness above is known to
    // catch the loop and not merely pass.
    let now = Date.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    const subs = new Set<() => void>();
    const renders = settle(() => ({
      subscribe: (f) => {
        subs.add(f);
        if (timer === undefined) {
          now = Date.now();
          timer = setInterval(() => {}, 60_000);
        }
        return () => {
          subs.delete(f);
          if (subs.size === 0 && timer !== undefined) {
            clearInterval(timer);
            timer = undefined;
          }
        };
      },
      getSnapshot: () => now,
    }));
    expect(renders).toBe(Infinity);
  });

  it("moves every period and tells each subscriber", () => {
    const p = fresh();
    const store = nowStore(p);
    const a = vi.fn();
    const b = vi.fn();
    const stopA = store.subscribe(a);
    const stopB = store.subscribe(b);
    const start = store.getSnapshot();
    vi.advanceTimersByTime(p - 1);
    expect(a).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(start);
    vi.advanceTimersByTime(1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe(Date.now());
    stopA();
    stopB();
  });

  it("keeps one timer for many subscribers and stops it with the last", () => {
    const p = fresh();
    const store = nowStore(p);
    const before = vi.getTimerCount();
    const stops = [store.subscribe(() => {}), store.subscribe(() => {}), store.subscribe(() => {})];
    expect(vi.getTimerCount()).toBe(before + 1);
    stops[0]();
    stops[1]();
    expect(vi.getTimerCount()).toBe(before + 1);
    stops[2]();
    expect(vi.getTimerCount()).toBe(before);
    const late = vi.fn();
    vi.advanceTimersByTime(p * 2);
    expect(late).not.toHaveBeenCalled();
  });

  it("a stopped clock catches up when watched again after a whole period", () => {
    const p = fresh();
    const store = nowStore(p);
    store.subscribe(() => {})();
    const stale = store.getSnapshot();
    vi.advanceTimersByTime(p - 1);
    const stopSoon = store.subscribe(() => {});
    expect(store.getSnapshot()).toBe(stale); // within a period: unchanged
    stopSoon();
    vi.advanceTimersByTime(1);
    const stop = store.subscribe(() => {});
    expect(store.getSnapshot()).toBe(Date.now()); // a whole period: caught up
    expect(store.getSnapshot()).toBe(stale + p);
    stop();
  });
});

describe("useNow", () => {
  it("hands React the store's own functions, never fresh ones", () => {
    const src = readFileSync(path.resolve("src/hooks/use-data-poll.ts"), "utf8");
    const body = src.slice(src.indexOf("export function useNow"));
    expect(body).toMatch(/const store = nowStore\(periodMs\);/);
    expect(body).toMatch(
      /useSyncExternalStore\(store\.subscribe, store\.getSnapshot, store\.getSnapshot\)/,
    );
    expect(body).not.toMatch(/=>/);
  });
});
