// R468: Supabase Realtime is optional. On Amazon RDS it cannot run (it needs a
// true superuser), so PUBLIC_SUPABASE_REALTIME=off turns it off and the
// approvals inbox polls; where Realtime is on but its channel fails, the inbox
// polls until it recovers. Before R468 a new approval was announced only by
// the Realtime INSERT event itself, so on a database without Realtime nobody
// was ever told a run was waiting for them.
import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  APPROVALS_MAX_READ,
  APPROVALS_PAGE,
  approvalsToAnnounce,
  cursorAfter,
  refreshSize,
  withOlder,
} from "../../src/lib/approvalsInbox";
import {
  REALTIME_POLL_MS,
  VISIT_COALESCE_MS,
  oncePerVisit,
  oneAtATime,
  realtimeEnabled,
  realtimeFailed,
  watchRows,
  type LiveDeps,
  type LiveMode,
} from "../../src/lib/liveRows";

function harness(realtime: boolean) {
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  let visible = true;
  let visibleCb: (() => void) | undefined;
  let status: ((s: string) => void) | undefined;
  let change: (() => void) | undefined;
  let opened = 0;
  let closed = 0;
  let refreshes = 0;
  let clock = 0;
  const modes: LiveMode[] = [];
  const deps: LiveDeps = {
    realtime,
    openChannel: (_name, _table, onChange, onStatus) => {
      opened++;
      change = onChange;
      status = onStatus;
      return () => {
        closed++;
      };
    },
    setInterval: (fn) => {
      const id = nextTimer++;
      timers.set(id, fn);
      return id;
    },
    clearInterval: (id) => {
      timers.delete(id as number);
    },
    isVisible: () => visible,
    onVisible: (fn) => {
      visibleCb = fn;
      return () => {
        visibleCb = undefined;
      };
    },
    now: () => clock,
  };
  const stop = watchRows(
    { channel: "c", table: "approvals", refresh: () => refreshes++, onMode: (m) => modes.push(m) },
    deps,
  );
  return {
    stop,
    tick: () => [...timers.values()].forEach((fn) => fn()),
    timers: () => timers.size,
    setVisible: (v: boolean) => {
      visible = v;
      visibleCb?.();
    },
    // A return to the tab as a browser fires it: focus, then visibilitychange.
    comeBack: () => {
      visible = true;
      visibleCb?.();
      clock += 3;
      visibleCb?.();
    },
    advance: (ms: number) => {
      clock += ms;
    },
    status: (s: string) => status?.(s),
    change: () => change?.(),
    refreshes: () => refreshes,
    opened: () => opened,
    closed: () => closed,
    modes,
  };
}

describe("the setting", () => {
  it("is on unless it says off", () => {
    expect(realtimeEnabled(undefined)).toBe(true);
    expect(realtimeEnabled("")).toBe(true);
    expect(realtimeEnabled("on")).toBe(true);
    for (const off of ["off", "OFF", " false ", "0", "no"])
      expect(realtimeEnabled(off)).toBe(false);
  });

  it("knows which channel states mean no events are coming", () => {
    expect(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].every(realtimeFailed)).toBe(true);
    expect(realtimeFailed("SUBSCRIBED")).toBe(false);
  });
});

describe("Realtime off (Amazon RDS)", () => {
  it("opens no channel and polls, only while the tab is visible", () => {
    const h = harness(false);
    expect(h.opened()).toBe(0);
    expect(h.modes).toEqual(["polling"]);
    expect(h.timers()).toBe(1);
    h.tick();
    expect(h.refreshes()).toBe(1);
    h.setVisible(false);
    h.tick();
    expect(h.refreshes()).toBe(1);
  });

  it("refreshes when the tab comes back into view", () => {
    const h = harness(false);
    h.setVisible(false);
    h.setVisible(true);
    expect(h.refreshes()).toBe(1);
  });

  it("polls often enough that a parked run is not left waiting", () => {
    expect(REALTIME_POLL_MS).toBeLessThanOrEqual(30_000);
  });

  it("stops everything when the screen goes away", () => {
    const h = harness(false);
    h.stop();
    expect(h.timers()).toBe(0);
    h.setVisible(true);
    h.tick();
    expect(h.refreshes()).toBe(0);
  });
});

describe("Realtime on", () => {
  it("listens and does not poll while the channel is up", () => {
    const h = harness(true);
    expect(h.opened()).toBe(1);
    h.status("SUBSCRIBED");
    expect(h.timers()).toBe(0);
    h.change();
    expect(h.refreshes()).toBe(1);
    expect(h.modes).toEqual(["realtime"]);
  });

  it("polls when the channel fails, and stops polling and catches up when it is back", () => {
    const h = harness(true);
    h.status("SUBSCRIBED");
    h.status("CHANNEL_ERROR");
    expect(h.timers()).toBe(1);
    h.status("TIMED_OUT"); // a second failure does not start a second timer
    expect(h.timers()).toBe(1);
    h.tick();
    expect(h.refreshes()).toBe(1);
    h.status("SUBSCRIBED");
    expect(h.timers()).toBe(0);
    expect(h.refreshes()).toBe(2); // what changed while nobody listened
    expect(h.modes).toEqual(["realtime", "polling", "realtime"]);
  });

  it("closes the channel, and a CLOSED status after that starts nothing", () => {
    const h = harness(true);
    h.stop();
    expect(h.closed()).toBe(1);
    h.status("CLOSED");
    expect(h.timers()).toBe(0);
  });
});

describe("announcing new approvals", () => {
  type A = { id: string; status: string; mine: boolean };
  const a = (id: string, mine = true, status = "pending"): A => ({ id, status, mine });
  const isMine = (x: A) => x.mine;

  it("the first load announces nothing that was already waiting", () => {
    const seen = new Set<string>();
    expect(approvalsToAnnounce([a("1"), a("2")], seen, true, isMine)).toEqual([]);
    expect([...seen]).toEqual(["1", "2"]);
  });

  it("a later load announces each new approval of mine once, however often it reloads", () => {
    const seen = new Set<string>(["1"]);
    const list = [a("1"), a("2"), a("3", false)];
    expect(approvalsToAnnounce(list, seen, false, isMine).map((x) => x.id)).toEqual(["2"]);
    expect(approvalsToAnnounce(list, seen, false, isMine)).toEqual([]);
  });

  it("does not announce one that is no longer pending", () => {
    expect(approvalsToAnnounce([a("9", true, "approved")], new Set(), false, isMine)).toEqual([]);
  });
});

describe("the screens", () => {
  it("the approvals inbox keeps up through useLiveRows, and announces from what it loaded", () => {
    const inbox = readFileSync("src/components/ApprovalInbox.tsx", "utf8");
    expect(inbox).toMatch(/useLiveRows\(\{\s*channel: "approvals-changes",\s*table: "approvals"/);
    expect(inbox.replace(/\s+/g, "")).toContain(
      "approvalsToAnnounce(list,seenIdsRef.current,firstLoad,amIApprover,newestRef.current,)",
    );
    expect(inbox).not.toContain(".channel(");
  });

  it("the MCP panel no longer listens on a channel that never fires", () => {
    // mcp_servers left the realtime publication in 20260504100311: its rows
    // held auth_token.
    const panel = readFileSync("src/components/settings/McpServersPanel.tsx", "utf8");
    expect(panel).not.toContain(".channel(");
    expect(panel).toContain("useRefreshOnView(");
  });

  it("only the shared hook opens Realtime channels, so none ignores the setting", () => {
    const hook = readFileSync("src/hooks/use-live-rows.ts", "utf8");
    expect(hook).toContain("realtimeEnabled(publicConfig().supabaseRealtime)");
    expect(hook).toContain('.on("postgres_changes", { event: "*", schema: "public", table: tbl }');
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    const opening = walk("src").filter((f) => /\.channel\(/.test(readFileSync(f, "utf8")));
    expect(opening).toEqual(["src/hooks/use-live-rows.ts"]);
  });
});

// ── R563: the inbox a page at a time, and one read per return ──────────────

describe("a return to the tab (R563)", () => {
  it("is one refresh, though focus and visibilitychange both fire", () => {
    const h = harness(true);
    h.comeBack();
    expect(h.refreshes()).toBe(1);
  });

  it("a later return refreshes again", () => {
    const h = harness(true);
    h.comeBack();
    h.advance(VISIT_COALESCE_MS);
    h.comeBack();
    expect(h.refreshes()).toBe(2);
  });

  it("a change event is never held back by a visit", () => {
    const h = harness(true);
    h.status("SUBSCRIBED");
    h.comeBack();
    h.change();
    expect(h.refreshes()).toBe(2);
  });

  it("calls this close together are one visit, and a later one is another", () => {
    let t = 0;
    let calls = 0;
    const visit = oncePerVisit(
      () => calls++,
      () => t,
    );
    visit();
    t += 10;
    visit();
    expect(calls).toBe(1);
    t += VISIT_COALESCE_MS;
    visit();
    expect(calls).toBe(2);
  });

  it("the shared hook's refresh-on-view takes one per visit too", () => {
    const hook = readFileSync("src/hooks/use-live-rows.ts", "utf8");
    expect(hook).toContain("const visit = oncePerVisit(() => refreshRef.current());");
    expect(hook).toMatch(/if \(isVisible\(\)\) visit\(\);/);
  });
});

describe("one read at a time (R563)", () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("calls during a read make one more read after it, not one each", async () => {
    const gates = [deferred(), deferred(), deferred()];
    let runs = 0;
    const load = oneAtATime(async () => {
      await gates[runs++]!.promise;
    });
    const first = load();
    const second = load();
    const third = load();
    expect(runs).toBe(1);
    gates[0]!.resolve();
    await settle();
    expect(runs).toBe(2);
    gates[1]!.resolve();
    await Promise.all([first, second, third]);
    expect(runs).toBe(2);
  });

  it("a caller waits for the read that answers it", async () => {
    const order: string[] = [];
    const gates = [deferred(), deferred()];
    let runs = 0;
    const load = oneAtATime(async () => {
      const n = runs++;
      await gates[n]!.promise;
      order.push(`read ${n}`);
    });
    void load();
    const later = load().then(() => order.push("answered"));
    gates[0]!.resolve();
    await settle();
    gates[1]!.resolve();
    await later;
    expect(order).toEqual(["read 0", "read 1", "answered"]);
  });

  it("starts afresh after a read has finished", async () => {
    let runs = 0;
    const load = oneAtATime(async () => {
      runs++;
    });
    await load();
    await load();
    expect(runs).toBe(2);
  });

  it("the inbox reads through it", () => {
    const inbox = readFileSync("src/components/ApprovalInbox.tsx", "utf8");
    expect(inbox).toContain("loadRef.current = oneAtATime(load);");
  });
});

describe("the inbox a page at a time (R563)", () => {
  type A = { id: string; status: string; created_at: string; mine: boolean };
  const at = (min: number) => new Date(Date.UTC(2026, 10, 29, 12, min)).toISOString();
  const a = (id: string, min: number): A => ({
    id,
    status: "pending",
    created_at: at(min),
    mine: true,
  });
  const isMine = (x: A) => x.mine;

  it("a refresh reads what is shown, at least a page and at most the cap", () => {
    expect(refreshSize(0)).toBe(APPROVALS_PAGE);
    expect(refreshSize(APPROVALS_PAGE + 30)).toBe(APPROVALS_PAGE + 30);
    expect(refreshSize(10_000)).toBe(APPROVALS_MAX_READ);
    expect(APPROVALS_PAGE).toBeLessThan(APPROVALS_MAX_READ);
  });

  it("the next page starts after the oldest one shown", () => {
    expect(cursorAfter([a("2", 9), a("1", 3)])).toEqual({ id: "1", created_at: at(3) });
    expect(cursorAfter([])).toBeNull();
  });

  it("an older page goes below, and none shows twice", () => {
    const list = [a("3", 9), a("2", 5)];
    expect(withOlder(list, [a("2", 5), a("1", 1)]).map((x) => x.id)).toEqual(["3", "2", "1"]);
  });

  it("an older approval moving up into the page is not announced as new", () => {
    const seen = new Set<string>();
    const newest = { at: null as number | null };
    // The newest page: 9 and 8. 7 is older, below the page.
    approvalsToAnnounce([a("9", 9), a("8", 8)], seen, true, isMine, newest);
    // 9 is decided: the next read brings 7 up.
    expect(approvalsToAnnounce([a("8", 8), a("7", 7)], seen, false, isMine, newest)).toEqual([]);
    // One raised now is announced.
    const fresh = a("10", 10);
    expect(approvalsToAnnounce([fresh, a("8", 8), a("7", 7)], seen, false, isMine, newest)).toEqual(
      [fresh],
    );
  });

  it("with no time on a row, it is announced as before", () => {
    const seen = new Set<string>(["1"]);
    const plain = { id: "2", status: "pending", mine: true };
    expect(approvalsToAnnounce([plain], seen, false, (x) => x.mine, { at: 5 })).toEqual([plain]);
  });

  it("the badge and the title count every pending approval, not the page", () => {
    const inbox = readFileSync("src/components/ApprovalInbox.tsx", "utf8");
    expect(inbox).toContain('{total > 99 ? "99+" : total}');
    expect(inbox).toContain("`Pending approvals (${total})`");
    expect(inbox).not.toContain("approvals.length > 99");
    // A refresh keeps what someone paged out to; an older page is marked seen.
    expect(inbox).toContain("limit: refreshSize(loadedRef.current),");
    expect(inbox).toContain("for (const ap of page) seenIdsRef.current.add(ap.id);");
    // "All caught up" only when nothing waits at all.
    expect(inbox).toContain("approvals.length === 0 && total === 0 ?");
  });
});
