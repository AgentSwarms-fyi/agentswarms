// R606: a data monitor says what it checks now. Found running the Data
// monitors tutorial on 8080: an incident card that showed the message it
// opened with 62 days earlier, a name made from a rule that had since changed
// ("Recovered: orders · fresh within 24 h — Newest row is 23.1 days old."),
// and a history whose freshness values were minutes with no unit.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  MONITOR_KINDS,
  MONITOR_VALUE_LABEL,
  defaultMonitorName,
  formatMonitorValue,
  incidentMessages,
  isMadeMonitorName,
  nameAfterRuleChange,
  type MonitorKind,
} from "@/utils/dataMonitors/core";

const day = { column: "ordered_on", max_age_minutes: 1440 };
const month = { column: "ordered_on", max_age_minutes: 43200 };

describe("a monitor's name after its rule changes", () => {
  it("a name the old rule made is made again from the new rule", () => {
    const currentName = defaultMonitorName("freshness", "orders", day);
    expect(currentName).toBe("orders · fresh within 24 h");
    const name = nameAfterRuleChange({
      kind: "freshness",
      table: "orders",
      currentName,
      currentConfig: day,
      nextConfig: month,
      sentName: currentName, // the edit dialog of R605 sent the name back as it was
    });
    expect(name).toBe("orders · fresh within 30.0 days");
  });

  it("does the same when no name is sent", () => {
    expect(
      nameAfterRuleChange({
        kind: "freshness",
        table: "orders",
        currentName: "orders · fresh within 24 h",
        currentConfig: day,
        nextConfig: month,
      }),
    ).toBe("orders · fresh within 30.0 days");
  });

  it("a name the person typed stays", () => {
    expect(
      nameAfterRuleChange({
        kind: "freshness",
        table: "orders",
        currentName: "Orders landed today",
        currentConfig: day,
        nextConfig: month,
        sentName: "Orders landed today",
      }),
    ).toBe("Orders landed today");
  });

  it("a name typed with the change wins, even over a made one", () => {
    expect(
      nameAfterRuleChange({
        kind: "freshness",
        table: "orders",
        currentName: "orders · fresh within 24 h",
        currentConfig: day,
        nextConfig: month,
        sentName: "  Monthly orders  ",
      }),
    ).toBe("Monthly orders");
  });

  it("follows the columns of a uniqueness check", () => {
    expect(
      nameAfterRuleChange({
        kind: "uniqueness",
        table: "orders",
        currentName: "orders · unique (id)",
        currentConfig: { columns: ["id"] },
        nextConfig: { columns: ["id", "ordered_on"] },
      }),
    ).toBe("orders · unique (id, ordered_on)");
  });

  it("an unchanged rule keeps the name", () => {
    expect(
      nameAfterRuleChange({
        kind: "freshness",
        table: "orders",
        currentName: "orders · fresh within 24 h",
        currentConfig: day,
        nextConfig: { ...day },
      }),
    ).toBe("orders · fresh within 24 h");
  });

  // Found on 8080: the tutorial's monitor had been edited to 30 days before
  // the fix, so its stored name no longer matched its rule's name and was
  // taken for a typed one, stale for good.
  it("a name an earlier rule made, already stale, follows the rule on the next save", () => {
    expect(
      nameAfterRuleChange({
        kind: "freshness",
        table: "orders",
        currentName: "orders · fresh within 24 h",
        currentConfig: month,
        nextConfig: month,
      }),
    ).toBe("orders · fresh within 30.0 days");
  });

  it("every name the rule makes is known as made, whatever the figure or columns", () => {
    const configs = [
      { column: "email", columns: ["id"], max_age_minutes: 12 },
      { column: "ordered_on", columns: ["id", "ordered_on"], max_age_minutes: 165.7 },
      { column: "region_code", columns: [], max_age_minutes: 1440 },
      { column: "x", columns: ["a", "b", "c"], max_age_minutes: 43200 },
    ];
    for (const kind of MONITOR_KINDS)
      for (const made of configs)
        for (const now of configs)
          expect(
            isMadeMonitorName(kind, "orders", defaultMonitorName(kind, "orders", made), now),
          ).toBe(true);
  });

  it("a name with anything added, or another table's, was typed", () => {
    const typed: [MonitorKind, string][] = [
      ["freshness", "Orders landed today"],
      ["freshness", "orders · fresh within 24 h, weekdays"],
      ["freshness", "orders · fresh within a day"],
      ["freshness", "customers · fresh within 24 h"],
      ["freshness", "Orders · fresh within 24 h"],
      ["nulls", "orders · nulls in email (critical)"],
      ["nulls", "orders · nulls in email(critical)"],
      ["nulls", "orders · nulls in email and phone"],
      ["uniqueness", "orders · unique (id) per day"],
      ["volume", "orders · volume check"],
      ["schema", "orders · schema drift"],
      ["custom_sql", "orders · custom check 2"],
      ["volume", "new orders · volume"],
    ];
    for (const [kind, name] of typed)
      expect(isMadeMonitorName(kind, "orders", name, day), name).toBe(false);
  });

  it("the current rule's own name is made, even with a column the shape cannot read", () => {
    const rule = { column: "first name" };
    expect(isMadeMonitorName("nulls", "people", "people · nulls in first name", rule)).toBe(true);
    expect(isMadeMonitorName("nulls", "people", "people · nulls in first name", {})).toBe(false);
  });

  it("a table name is matched as text, not as a pattern", () => {
    expect(isMadeMonitorName("volume", "a.b", "a.b · volume", {})).toBe(true);
    expect(isMadeMonitorName("volume", "a.b", "axb · volume", {})).toBe(false);
  });

  it("is applied by the update on the server, from the stored row", () => {
    const fns = readFileSync("src/utils/dataMonitors.functions.ts", "utf8");
    const update = fns.slice(fns.indexOf("export const dataMonitorUpdate"));
    expect(update).toMatch(/nameAfterRuleChange\(\{[\s\S]*?currentName: current\.name,/);
    expect(update).toContain("currentConfig: (current.config ?? {}) as MonitorConfig,");
    expect(update).toContain("sentName: data.name,");
    expect(update).toContain("if (name !== current.name) patch.name = name;");
  });

  it("the edit dialog shows a made name as the rule's own, not as typed text", () => {
    const page = readFileSync("src/routes/_authenticated/data-monitors.tsx", "utf8");
    expect(page).toMatch(
      /const made = isMadeMonitorName\(\s*editing\.kind as MonitorKind,\s*editing\.table_name,\s*editing\.name,/,
    );
    expect(page).toContain('setName(made ? "" : editing.name);');
    expect(page).toContain("placeholder={nameFromRule}");
    expect(page).not.toContain('placeholder="from the check"');
  });
});

describe("a run's value, as the check means it", () => {
  it("a freshness value is an age, not a bare number of minutes", () => {
    expect(formatMonitorValue("freshness", 33286.69)).toBe("23.1 days");
    expect(formatMonitorValue("freshness", 165.7)).toBe("2.8 h");
    expect(formatMonitorValue("freshness", 12)).toBe("12 min");
  });

  it("a null share is a percentage; counts are counts", () => {
    expect(formatMonitorValue("nulls", 2.5)).toBe("2.5%");
    expect(formatMonitorValue("uniqueness", 1)).toBe("1");
    expect(formatMonitorValue("volume", 350400)).toBe("350,400");
    expect(formatMonitorValue("schema", 10)).toBe("10");
    expect(formatMonitorValue("custom_sql", 2)).toBe("2");
  });

  it("a run without a number shows a dash", () => {
    expect(formatMonitorValue("freshness", null)).toBe("—");
    expect(formatMonitorValue("volume", Number.NaN)).toBe("—");
  });

  it("every check names its value", () => {
    for (const k of MONITOR_KINDS) expect(MONITOR_VALUE_LABEL[k]).toBeTruthy();
    expect(MONITOR_VALUE_LABEL.freshness).toBe("Age of newest row");
  });

  it("the history uses them", () => {
    const page = readFileSync("src/routes/_authenticated/data-monitors.tsx", "utf8");
    expect(page).toContain("MONITOR_VALUE_LABEL[history.monitor.kind as MonitorKind]");
    expect(page).toContain("formatMonitorValue(history.monitor.kind as MonitorKind, r.value)");
  });
});

describe("what an open incident says", () => {
  // The incident on 8080: opened under the wording before R238, then extended
  // 1,025 times by runs that said something else.
  const r238 = {
    title:
      "R238 freshness on a text column: The table has no rows, or the timestamp column is empty.",
    detail: {
      last_message:
        "The newest value in this column is not a date or time: EMEA. Freshness needs a timestamp column.",
    },
    monitorName: "R238 freshness on a text column",
  };

  it("leads with what the last run said, and keeps what it opened with", () => {
    expect(incidentMessages(r238)).toEqual({
      latest:
        "The newest value in this column is not a date or time: EMEA. Freshness needs a timestamp column.",
      first: "The table has no rows, or the timestamp column is empty.",
    });
  });

  it("says one thing when the two are the same", () => {
    expect(
      incidentMessages({
        title: "orders · unique (id): 1 duplicate row on (id).",
        detail: {
          first_message: "1 duplicate row on (id).",
          last_message: "1 duplicate row on (id).",
        },
        monitorName: "orders · unique (id)",
      }),
    ).toEqual({ latest: "1 duplicate row on (id).", first: null });
  });

  it("prefers the stored opening message over the title", () => {
    expect(
      incidentMessages({
        title: "x: cut at three hundred charac",
        detail: { first_message: "the whole first message", last_message: "now" },
        monitorName: "x",
      }),
    ).toEqual({ latest: "now", first: "the whole first message" });
  });

  it("reads the title after the monitor's name, colons and all", () => {
    expect(
      incidentMessages({
        title: "Revenue: daily: Value 2 is above the maximum of 0.",
        detail: {},
        monitorName: "Revenue: daily",
      }),
    ).toEqual({ latest: "Value 2 is above the maximum of 0.", first: null });
  });

  it("falls back to the first colon when the monitor was renamed since", () => {
    expect(
      incidentMessages({
        title: "old name: Value 5 is above the maximum of 1.",
        detail: null,
        monitorName: "new name",
      }),
    ).toEqual({ latest: "Value 5 is above the maximum of 1.", first: null });
  });

  it("a blank latest message does not hide the opening one", () => {
    expect(
      incidentMessages({
        title: "m: Value 5 is above the maximum of 1.",
        detail: { last_message: "   " },
        monitorName: "m",
      }),
    ).toEqual({ latest: "Value 5 is above the maximum of 1.", first: null });
  });

  it("new incidents keep their opening message apart from the title", () => {
    const run = readFileSync("src/utils/dataMonitors/run.server.ts", "utf8");
    const insert = run.slice(run.indexOf('.from("data_incidents")\n      .insert('));
    expect(insert.slice(0, 900)).toContain("first_message: message,");
  });

  it("the card shows both, and no longer cuts the title at its first colon", () => {
    const page = readFileSync("src/routes/_authenticated/data-monitors.tsx", "utf8");
    expect(page).toContain("const said = incidentMessages({");
    expect(page).toContain("{said.latest}");
    expect(page).toContain("Opened with: {said.first}");
    expect(page).not.toContain('i.title.replace(/^[^:]+:\\s*/, "")');
  });
});
