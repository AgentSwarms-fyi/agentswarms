// One clock per period for every component that shows an age ("2m ago"), so a
// dashboard of twenty cards keeps one timer, not twenty (R576).
//
// The store for a period is one object for the page's lifetime, and React
// must be handed its functions, not fresh ones: React subscribes again
// whenever `subscribe` is a new function, which with an inline arrow is after
// every render. Each fresh subscribe found the clock stopped and restarted it
// from Date.now(), a new value, so React drew again, subscribed again, and
// stopped the page as an endless update loop ("Maximum update depth
// exceeded"). Seen on the 8080 stack with R576's first build: every dashboard
// opened on "Something went wrong".

export type NowStore = {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => number;
};

const stores = new Map<number, NowStore>();

/** The shared clock that moves every `periodMs`: the same object on every call. */
export function nowStore(periodMs: number): NowStore {
  const known = stores.get(periodMs);
  if (known) return known;
  let now = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  const subs = new Set<() => void>();
  const store: NowStore = {
    subscribe(onChange) {
      subs.add(onChange);
      if (timer === undefined) {
        // A clock nobody watched stopped where it was. It catches up only
        // when a whole period has gone by, so a component that mounts again
        // at once draws the same time and settles.
        const t = Date.now();
        if (t - now >= periodMs) now = t;
        timer = setInterval(() => {
          now = Date.now();
          for (const s of subs) s();
        }, periodMs);
      }
      return () => {
        subs.delete(onChange);
        if (subs.size === 0 && timer !== undefined) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
    getSnapshot: () => now,
  };
  stores.set(periodMs, store);
  return store;
}
