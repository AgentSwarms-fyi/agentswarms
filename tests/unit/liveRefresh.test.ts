// R576: dashboards refresh every few minutes, and open views show new data
// without a reload.
//
// FOUND surveying how dashboards refresh (asked for by the owner, "show the
// latest data"):
// - Hourly was the most often a schedule could run.
// - Nothing open ever updated: the editor, a viewer, a shared link each kept
//   what it loaded until reloaded. Freshness labels never moved either ("just
//   now" an hour later).
// - A scheduled refresh that lost a race with an open editor's autosave was
//   reported as failed, though its rows had already been stored.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BiDataFreshness, BiStoppedUpdating } from "@/components/bi/BiDataFreshness";
import {
  DATA_POLL_MS,
  hasNewerData,
  mergeNewerResults,
  newestRefresh,
  pollWhileVisible,
} from "@/lib/biLiveData";
import {
  CADENCES,
  CADENCE_LABELS,
  cadenceMinutes,
  cadenceText,
  isCadence,
  isFrequentCadence,
  nextRunAfter,
} from "@/lib/biScheduleCadence";

const read = (p: string) => fs.readFileSync(p, "utf8");

// ── How often ───────────────────────────────────────────────────────────

describe("a schedule every few minutes", () => {
  const at = (iso: string) => new Date(iso);

  it("runs on the clock's own marks, strictly after now", () => {
    expect(nextRunAfter("5min", 0, 0, at("2026-12-01T10:02:30Z")).toISOString()).toBe(
      "2026-12-01T10:05:00.000Z",
    );
    expect(nextRunAfter("5min", 0, 0, at("2026-12-01T10:05:00Z")).toISOString()).toBe(
      "2026-12-01T10:10:00.000Z",
    );
    expect(nextRunAfter("15min", 0, 0, at("2026-12-01T10:44:59Z")).toISOString()).toBe(
      "2026-12-01T10:45:00.000Z",
    );
    expect(nextRunAfter("30min", 0, 0, at("2026-12-01T23:31:00Z")).toISOString()).toBe(
      "2026-12-02T00:00:00.000Z",
    );
  });

  it("leaves hourly, daily and weekly as they were", () => {
    const from = at("2026-08-02T14:30:00Z"); // a Sunday
    expect(nextRunAfter("hourly", 0, 0, from).toISOString()).toBe("2026-08-02T15:00:00.000Z");
    expect(nextRunAfter("daily", 6, 0, from).toISOString()).toBe("2026-08-03T06:00:00.000Z");
    expect(nextRunAfter("weekly", 6, 1, from).toISOString()).toBe("2026-08-03T06:00:00.000Z");
    expect(nextRunAfter("weekly", 16, 0, from).toISOString()).toBe("2026-08-02T16:00:00.000Z");
  });

  it("is what the server and the dialog both compute", () => {
    expect(read("src/utils/bi/refresh.server.ts")).toContain(
      "return nextRunAfter(cadence, atHour, weekday, from);",
    );
    expect(read("src/components/bi/ScheduleDialog.tsx")).toContain(
      "return nextRunAfter(cadence, atHour, weekday, new Date()).toISOString();",
    );
  });

  it("is named and offered, the minute ones first", () => {
    expect(CADENCES).toEqual(["5min", "15min", "30min", "hourly", "daily", "weekly"]);
    expect(CADENCE_LABELS["5min"]).toBe("Every 5 minutes");
    expect(cadenceMinutes("15min")).toBe(15);
    expect(cadenceMinutes("hourly")).toBeNull();
    expect(isFrequentCadence("30min")).toBe(true);
    expect(isFrequentCadence("hourly")).toBe(false);
    expect(isCadence("10min")).toBe(false);
    expect(cadenceText("5min")).toBe("every 5 min");
    expect(cadenceText("daily", 6)).toBe("daily at 06:00 UTC");
    expect(cadenceText("weekly", 9, 1)).toBe("Mondays at 09:00 UTC");
  });

  it("is allowed by the database, value for value", () => {
    const sql = read("supabase/migrations/20261216000000_bi_refresh_every_few_minutes.sql");
    const list = /CHECK \(cadence IN \(([^)]*)\)\)/.exec(sql)![1];
    expect(list.split(",").map((v) => v.trim().replace(/'/g, ""))).toEqual([...CADENCES]);
    // The old check is found by what it checks, not by a name it may not have.
    expect(sql).toContain("pg_get_constraintdef(oid) ILIKE '%cadence%'");
  });

  it("refreshes and checks alerts, without a note or an email each run", () => {
    const src = read("src/utils/bi/refresh.server.ts");
    expect(src).toContain("const frequent = isFrequentCadence(s.cadence);");
    expect(src).toContain("if (!frequent && res.changes.length > 0) {");
    expect(src).toContain("if (s.email_report && !frequent) {");
    const dialog = read("src/components/bi/ScheduleDialog.tsx");
    expect(dialog).toContain("{CADENCES.map((c) => (");
    expect(dialog).toContain("!isFrequentCadence(schedule.cadence) && (");
  });

  it("keeps an open editor's save and the refresh's rows, and calls it no failure", () => {
    const src = read("src/utils/bi/refresh.server.ts");
    expect(src).not.toContain("Dashboard changed while refreshing (concurrent edit)");
    expect(src).toContain("const documentSkipped = !written || written.length === 0;");
    // The rows are stored before the document is tried.
    expect(
      src.indexOf("await upsertWidgetResultsAdmin(dashboardId, dash.user_id, widgets);"),
    ).toBeLessThan(src.indexOf("const documentSkipped"));
  });
});

// ── Asking while open ───────────────────────────────────────────────────

function fakeTimers(visible = true) {
  let tick: (() => void) | undefined;
  let back: (() => void) | undefined;
  let t = 0;
  const state = { visible, cleared: false, stoppedVisible: false };
  return {
    state,
    tick: () => tick?.(),
    back: () => back?.(),
    advance: (ms: number) => (t += ms),
    deps: {
      setInterval: (fn: () => void) => ((tick = fn), 1),
      clearInterval: () => {
        state.cleared = true;
      },
      isVisible: () => state.visible,
      onVisible: (fn: () => void) => {
        back = fn;
        return () => {
          state.stoppedVisible = true;
        };
      },
      now: () => t,
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("an open view asking whether its data changed", () => {
  it("asks once a minute", () => {
    expect(DATA_POLL_MS).toBe(60_000);
  });

  it("asks at once, so a view knows its schedule without waiting a minute", async () => {
    const f = fakeTimers();
    const check = vi.fn(async () => {});
    pollWhileVisible(check, DATA_POLL_MS, f.deps);
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    // A focus event that comes with opening the page is the same visit.
    f.back();
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("does not ask at the start while hidden", async () => {
    const f = fakeTimers(false);
    const check = vi.fn(async () => {});
    pollWhileVisible(check, DATA_POLL_MS, f.deps);
    await settle();
    expect(check).not.toHaveBeenCalled();
  });

  it("asks on each tick while on screen, and not while hidden", async () => {
    const f = fakeTimers();
    const check = vi.fn(async () => {});
    pollWhileVisible(check, DATA_POLL_MS, f.deps);
    await settle();
    f.tick();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    f.state.visible = false;
    f.tick();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("asks once on coming back into view, however it is announced", async () => {
    const f = fakeTimers(false);
    const check = vi.fn(async () => {});
    pollWhileVisible(check, DATA_POLL_MS, f.deps);
    f.state.visible = true;
    f.back();
    f.back();
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    f.advance(5_000);
    f.back();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    // Focus that leaves the page hidden is not a return.
    f.state.visible = false;
    f.advance(5_000);
    f.back();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("asks one question at a time, and survives one that fails", async () => {
    const f = fakeTimers();
    let release!: () => void;
    const check = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
      .mockImplementationOnce(async () => {
        throw new Error("offline");
      })
      .mockImplementation(async () => {});
    // The check at the start is the one still running.
    pollWhileVisible(check, DATA_POLL_MS, f.deps);
    f.tick();
    f.tick();
    f.tick();
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    release();
    await settle();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    f.tick();
    await settle();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("stops when the view closes", async () => {
    const f = fakeTimers();
    const check = vi.fn(async () => {});
    const stop = pollWhileVisible(check, DATA_POLL_MS, f.deps);
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    stop();
    expect(f.state.cleared).toBe(true);
    expect(f.state.stoppedVisible).toBe(true);
    f.tick();
    f.advance(60_000);
    f.back();
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe("new data", () => {
  const shown = [
    { refreshed_at: "2026-12-01T10:00:00.000Z" },
    { refreshed_at: "2026-12-01T10:05:00.000Z" },
    { refreshed_at: null },
  ];

  it("is what is newer than the newest refresh shown", () => {
    expect(newestRefresh(shown)).toBe("2026-12-01T10:05:00.000Z");
    expect(hasNewerData("2026-12-01T10:10:00+00:00", shown)).toBe(true);
    expect(hasNewerData("2026-12-01T10:05:00+00:00", shown)).toBe(false);
    expect(hasNewerData("2026-12-01T10:04:00+00:00", shown)).toBe(false);
  });

  it("is compared as a moment, not as text", () => {
    // As text, "+00:00" sorts below "Z" and the same moment read as older.
    expect(hasNewerData("2026-12-01T10:05:00.000+00:00", shown)).toBe(false);
    expect("2026-12-01T10:05:00.000+00:00" < "2026-12-01T10:05:00.000Z").toBe(true);
  });

  it("is nothing before the first refresh, and anything after none shown", () => {
    expect(hasNewerData(null, shown)).toBe(false);
    expect(hasNewerData("2026-12-01T10:00:00Z", [{ refreshed_at: null }])).toBe(true);
  });
});

describe("taking the new rows", () => {
  const widgets = [
    {
      id: "a",
      kind: "chart",
      rows: [{ v: 1 }],
      columns: ["v"],
      refreshed_at: "2026-12-01T10:00:00Z",
      title: "A",
    },
    {
      id: "b",
      kind: "chart",
      rows: [{ v: 2 }],
      columns: ["v"],
      refreshed_at: "2026-12-01T10:05:00Z",
      title: "B",
    },
    { id: "t", kind: "text", refreshed_at: null, title: "Note" },
  ];
  const results = [
    {
      widget_id: "a",
      columns: ["v", "w"],
      rows: [{ v: 10, w: 1 }],
      truncated: true,
      refreshed_at: "2026-12-01T10:10:00+00:00",
    },
    {
      widget_id: "b",
      columns: ["v"],
      rows: [{ v: 99 }],
      truncated: false,
      refreshed_at: "2026-12-01T10:05:00+00:00",
    },
    {
      widget_id: "t",
      columns: [],
      rows: [{ x: 1 }],
      truncated: false,
      refreshed_at: "2026-12-01T11:00:00+00:00",
    },
  ];

  it("takes rows, columns, the cap and the time from a newer result only", () => {
    const m = mergeNewerResults(widgets, results);
    expect(m.changed).toEqual(["a"]);
    expect(m.widgets[0]).toEqual({
      id: "a",
      kind: "chart",
      rows: [{ v: 10, w: 1 }],
      columns: ["v", "w"],
      truncated: true,
      refreshed_at: "2026-12-01T10:10:00+00:00",
      title: "A",
    });
  });

  it("leaves everything else as the same objects, so nothing else redraws", () => {
    const m = mergeNewerResults(widgets, results);
    expect(m.widgets[1]).toBe(widgets[1]);
    expect(m.widgets[2]).toBe(widgets[2]);
    const none = mergeNewerResults(widgets, results.slice(1));
    expect(none.widgets).toBe(widgets);
    expect(none.changed).toEqual([]);
  });

  it("keeps a widget's columns when a result has none to give", () => {
    const m = mergeNewerResults(widgets, [{ ...results[0], columns: null }]);
    expect(m.widgets[0].columns).toEqual(["v"]);
  });

  it("ignores a result with no rows to give", () => {
    const m = mergeNewerResults(widgets, [{ ...results[0], rows: null }]);
    expect(m.changed).toEqual([]);
  });
});

// ── Where it is wired ───────────────────────────────────────────────────

describe("the dashboard editor", () => {
  const src = read("src/routes/_authenticated/bi_.$dashboardId.tsx");

  it("asks while open, and takes only the data", () => {
    expect(src).toContain("useDataPoll(pullNewData, loaded);");
    expect(src).toContain("if (!hasNewerData(res.stamp.data_at, shown)) return;");
    // A grantee's rows come filtered and masked, as when the page opened.
    expect(src).toMatch(
      /const shared = await biGetSharedWidgetResults\(\{[\s\S]*?mask = shared\.masked_columns;/,
    );
    // Its own refresh is left to finish.
    expect(src.match(/if \(refreshingRef\.current\) return;/g)).toHaveLength(2);
  });

  it("marks only the rows it took as already stored", () => {
    expect(src).toContain(".filter((w) => took.has(w.id))");
  });

  it("shows how old the data is, and refreshes one widget from its menu", () => {
    expect(src).toContain("<BiDataFreshness");
    expect(src).toContain("onClick={() => void refreshAll(w.id)}");
  });

  it("names a schedule in the toolbar as soon as it is stored", () => {
    // Found on 8080: the toolbar said "No refresh schedule" for up to a
    // minute after Schedule & alerts had stored one, until the next check.
    expect(src).toContain("onScheduleChange={setLiveSchedule}");
    const dialog = read("src/components/bi/ScheduleDialog.tsx");
    // After the write succeeds, never before: a refused write changes nothing.
    expect(dialog).toMatch(
      /\.update\(\{ \.\.\.merged, next_run_at \}\)[\s\S]*?if \(error\) return toast\.error\(error\.message\);\s*setSchedule\(\{ \.\.\.schedule, \.\.\.merged \}\);\s*onScheduleChange\?\.\(told\);/,
    );
    expect(dialog).toMatch(
      /\.insert\([\s\S]*?if \(error\) return toast\.error\(error\.message\);\s*setSchedule\(data as ScheduleRow\);\s*onScheduleChange\?\.\(told\);/,
    );
    expect(dialog).toMatch(/setSchedule\(null\);\s*onScheduleChange\?\.\(null\);/);
    // A switched-off schedule reads as none; the time told is the one stored.
    expect(dialog).toMatch(
      /const told: FreshnessSchedule = merged\.enabled\s*\?\s*\{[\s\S]*?next_run_at,\s*\}\s*:\s*null;/,
    );
  });
});

describe("a shared link", () => {
  const src = read("src/routes/share.bi.$slug.tsx");

  it("asks while open and reloads quietly, not as another view", () => {
    expect(src).toContain("useDataPoll(pullNewData, dashboard !== null && !stopped);");
    expect(src).toContain("fetchFn({ data: { slug, quiet: true } })");
    const fns = read("src/utils/bi.functions.ts");
    expect(fns).toMatch(/if \(!data\.quiet\) \{\s*void supabaseAdmin\s*\.rpc\("bi_touch_view"/);
    const stampFn = fns.slice(fns.indexOf("export const biPublicDashboardStamp"));
    expect(stampFn.slice(0, stampFn.indexOf("});\n") + 4)).not.toContain("bi_touch_view");
  });

  // Found on 8080: switched off while open, it kept saying "daily at 06:00
  // UTC" and never said it had stopped.
  it("once switched off, keeps what it shows, says so, and stops asking", () => {
    const fns = read("src/utils/bi.functions.ts");
    const start = fns.indexOf("export const biPublicDashboardStamp");
    const body = fns.slice(start, fns.indexOf("export const", start + 1));
    // Gone only when the link is: a failed read is asked again.
    expect(body).toMatch(/if \(error\) return \{ ok: false, error: error\.message \};/);
    expect(body.match(/gone: true/g)).toHaveLength(1);
    expect(body).toMatch(
      /if \(!row \|\| !row\.published\) \{\s*return \{\s*ok: false,\s*error: "[^"]+",\s*gone: true,\s*\};/,
    );
    expect(src).toMatch(
      /if \(!res\.ok\) \{\s*if \(res\.gone\) \{\s*setSchedule\(null\);\s*setStopped\(true\);\s*\}\s*return;\s*\}/,
    );
    expect(src).toMatch(/\{stopped && \(\s*<BiStoppedUpdating className="mb-3" reason="[^"]+" \/>/);
    const pull = src.slice(src.indexOf("const pullNewData"), src.indexOf("useDataPoll("));
    expect(pull).not.toMatch(/setDashboard\(null\)|setError\(/);
  });
});

describe("the note a stopped view shows", () => {
  it("says it is no longer updating, and why", () => {
    const out = renderToStaticMarkup(
      createElement(BiStoppedUpdating, { reason: "This embed key has expired." }),
    );
    expect(out).toContain('role="status"');
    expect(out).toMatch(/No longer updating\.<\/span> (<!-- -->)?This embed key has expired\./);
  });
});

describe("the age a dashboard shows", () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const html = (schedule: Parameters<typeof BiDataFreshness>[0]["schedule"]) =>
    renderToStaticMarkup(
      createElement(BiDataFreshness, {
        widgets: [{ refreshed_at: ago(3) }, { refreshed_at: ago(1) }],
        schedule,
      }),
    );

  it("is the oldest widget's, with how often it refreshes", () => {
    const next = new Date(Date.now() + 2 * 60_000).toISOString();
    const out = html({ cadence: "5min", at_hour: 0, weekday: 0, next_run_at: next });
    expect(out).toContain("Data as of 3m ago");
    // On the pill itself, not only in its tooltip.
    expect(out).toMatch(/>· (<!-- -->)?every 5 min<\/span>/);
    expect(out).toContain("Next refresh");
  });

  it("names no next refresh that is already past", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const out = html({ cadence: "5min", at_hour: 0, weekday: 0, next_run_at: past });
    expect(out).not.toContain("Next refresh");
  });

  it("says when nothing refreshes it", () => {
    const out = html(null);
    expect(out).toContain("No refresh schedule");
    expect(out).not.toContain("every");
  });

  it("moves as time passes", () => {
    expect(read("src/components/bi/BiDataFreshness.tsx")).toContain("const now = useNow(30_000);");
    expect(read("src/components/bi/BiWidgetCard.tsx")).toContain(
      "describeFreshness(widget.refreshed_at, now)",
    );
  });
});
