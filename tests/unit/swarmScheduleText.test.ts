// What the Deploy dialog's schedule list says, and what the guide says about
// when a schedule runs (found reading the Schedules tab against
// utils/swarmSchedules.server.ts, 2026-12-08).
//
// The list said "every 1440 min" for a schedule made as Daily, and coloured a
// run that parked at an approval green, the colour of a success. The guide
// named the fields but not when a run happens: a new schedule runs within a
// minute, each wait is counted from when the last run finished, and with
// Reject approvals off every interval parks another run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { INTERVAL_PRESETS, scheduleIntervalText } from "@/lib/swarmScheduleText";
import { isScheduleDue } from "@/utils/swarmSchedules.server";
import { docsFamily } from "./docsPages";

const dialog = readFileSync("src/components/swarms/SwarmDeployDialog.tsx", "utf8");
const runner = readFileSync("src/utils/swarmSchedules.server.ts", "utf8");
// Flattened, with JSX's {" "} spacers read as the spaces they are.
const docs = docsFamily("swarms")
  .replace(/\{" "\}/g, " ")
  .replace(/\s+/g, " ");

describe("the interval, as the list says it", () => {
  it("names a preset the way the Runs menu offered it", () => {
    expect(INTERVAL_PRESETS.map((p) => scheduleIntervalText(p.minutes))).toEqual([
      "every 15 minutes",
      "every hour",
      "every 6 hours",
      "daily",
      "weekly",
    ]);
  });

  it("falls back to minutes for an interval no preset makes", () => {
    expect(scheduleIntervalText(90)).toBe("every 90 min");
  });

  it("is what the list renders", () => {
    expect(dialog).toContain("{scheduleIntervalText(s.interval_minutes)}");
    expect(dialog).not.toContain("every {s.interval_minutes} min");
  });
});

describe("a schedule's last run", () => {
  it("is green only for a success, and a parked run says so", () => {
    expect(dialog).toContain('s.last_run_status === "success"');
    expect(dialog).toContain('? "parked at an approval"');
  });
});

describe("when a schedule runs, and the guide", () => {
  it("runs a new schedule at once, then waits from when the last run finished", () => {
    const now = Date.parse("2026-12-08T09:00:00Z");
    expect(isScheduleDue({ last_run_at: null, interval_minutes: 1440 }, now)).toBe(true);
    const finished = "2026-12-07T09:05:00Z";
    expect(isScheduleDue({ last_run_at: finished, interval_minutes: 1440 }, now)).toBe(false);
    expect(isScheduleDue({ last_run_at: finished, interval_minutes: 1440 }, now + 5 * 60_000)).toBe(
      true,
    );
    // Re-stamped when the run ends, which is what the guide's "creeps later" rests on.
    expect(runner).toMatch(
      /Re-stamp on COMPLETION[\s\S]*last_run_at: new Date\(\)\.toISOString\(\)/,
    );
  });

  it("says so, with every field of both forms", () => {
    expect(docs).toContain("within a minute of <strong>Add</strong>");
    expect(docs).toContain("<strong>Daily</strong> is not a time of day");
    expect(docs).toContain("A schedule does not wait for a parked run to be decided.");
    for (const field of ["Name", "Expires", "Runs", "Input", "Reject approvals"]) {
      expect(docs).toContain(`name: "${field}"`);
    }
    expect(docs).toContain('default: "Production key"');
    expect(docs).toContain('default: "Daily run"');
    expect(dialog).toContain('useState("Production key")');
    expect(dialog).toContain('useState("Daily run")');
    expect(dialog).toContain("useState(1440)");
    expect(dialog).toContain("useState(90)");
  });
});
