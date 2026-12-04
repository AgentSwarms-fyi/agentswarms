// R594: a data monitor's cron expression is checked when it is saved.
//
// FOUND WHILE DOCUMENTING DATA MONITORS. A monitor saved any cron text. One
// the scheduler cannot read, such as "0 7 * * MON", got no next run: it ran
// once if asked to and never again, listed as active (driven on 8080: the
// probe "Cron probe (weekday name)" saved with next_run_at null). Pipelines,
// SQL models and workflows already checked the expression; monitors did not.
// And the shared parser's refusal read `Invalid cron dow field: "MON"`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCron, validateCron } from "@/lib/cron";
import { monitorScheduleProblem } from "@/utils/dataMonitors/core";

const SERVER = readFileSync("src/utils/dataMonitors.functions.ts", "utf8");
const PAGE = readFileSync("src/routes/_authenticated/data-monitors.tsx", "utf8");

describe("the cron parser's refusals", () => {
  it("give the number for a weekday or month name", () => {
    expect(() => parseCron("0 7 * * MON")).toThrow(
      "The weekday field takes numbers, not names: 1 for MON",
    );
    expect(() => parseCron("0 7 * * sun")).toThrow("0 for SUN");
    expect(() => parseCron("0 7 * * MON-FRI")).toThrow(
      "The weekday field takes numbers, not names: 1 for MON, 5 for FRI",
    );
    expect(() => parseCron("0 7 1 JAN *")).toThrow(
      "The month field takes numbers, not names: 1 for JAN",
    );
    expect(() => parseCron("0 7 1 DEC *")).toThrow("12 for DEC");
  });

  it("name the field in words", () => {
    expect(() => parseCron("x * * * *")).toThrow('The minute field cannot read "x"');
    // A weekday name in another field is not offered as a number.
    expect(() => parseCron("0 7 MON * *")).toThrow('The day-of-month field cannot read "MON"');
    expect(() => parseCron("0 24 * * *")).toThrow(
      'The hour field runs 0 to 23; "24" is out of range',
    );
    expect(() => parseCron("*/0 * * * *")).toThrow("The minute step must be 1 or more");
  });

  it("still accept what they accepted", () => {
    expect(() => validateCron("0 7 * * 1-5")).not.toThrow();
    expect(() => validateCron("*/15 * * * *", "Europe/London")).not.toThrow();
  });
});

describe("monitorScheduleProblem", () => {
  it("is null for a schedule that runs", () => {
    expect(monitorScheduleProblem("hourly", null)).toBeNull();
    expect(monitorScheduleProblem("daily", "anything")).toBeNull();
    expect(monitorScheduleProblem("cron", "0 7 * * 1")).toBeNull();
    expect(monitorScheduleProblem("cron", "0 7 * * 1", "Europe/London")).toBeNull();
  });

  it("says why a cron schedule would never run", () => {
    expect(monitorScheduleProblem("cron", "")).toBe("A cron schedule needs an expression.");
    expect(monitorScheduleProblem("cron", "   ")).toBe("A cron schedule needs an expression.");
    expect(monitorScheduleProblem("cron", null)).toBe("A cron schedule needs an expression.");
    expect(monitorScheduleProblem("cron", "0 7 * * MON")).toBe(
      "The weekday field takes numbers, not names: 1 for MON",
    );
    expect(monitorScheduleProblem("cron", "every morning")).toMatch(/5 fields/);
    expect(monitorScheduleProblem("cron", "0 7 * * 1", "Mars/Olympus")).toMatch(/Unknown timezone/);
  });
});

describe("saving a monitor", () => {
  it("refuses a schedule that would never run, on create and on change", () => {
    const uses = SERVER.match(/const scheduleProblem = monitorScheduleProblem\(/g) ?? [];
    expect(uses).toHaveLength(2);
    expect(SERVER).toContain(
      "monitorScheduleProblem(data.schedule, data.cron_expr, data.timezone);",
    );
    expect(SERVER).toContain("monitorScheduleProblem(schedule, cron, tz);");
    expect(
      (
        SERVER.match(/if \(scheduleProblem\) return \{ ok: false, error: scheduleProblem \};/g) ??
        []
      ).length,
    ).toBe(2);
    // The old check only asked for some text.
    expect(SERVER).not.toContain("!data.cron_expr?.trim()");
    expect(SERVER).not.toContain("!cron?.trim()");
  });
});

describe("the page", () => {
  it("says what is wrong under the Cron box, and refuses Create", () => {
    expect(PAGE).toContain("data-cron-problem");
    expect(PAGE).toMatch(
      /const cronProblem =\s+schedule === "cron" && cron\.trim\(\) \? monitorScheduleProblem\("cron", cron, timezone\) : null;/,
    );
    expect(PAGE).toMatch(
      /const scheduleProblem = monitorScheduleProblem\(schedule, cron, timezone\);\s+if \(scheduleProblem\) return toast\.error\(scheduleProblem\);/,
    );
    expect(PAGE).toContain('Read in {timezone || "UTC"}.');
  });

  it("names an active monitor saved before this that never runs", () => {
    expect(PAGE).toContain("data-schedule-problem");
    expect(PAGE).toContain("Never runs on its own: {neverRunsReason(m)}. Edit it to fix.");
    expect(PAGE).toMatch(/if \(!m\.is_active\) return null;/);
  });
});
