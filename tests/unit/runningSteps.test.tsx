// @vitest-environment jsdom
// A long step, and a sandbox still starting, say that something is happening.
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RunPanel } from "@/components/swarms/RunPanel";
import { noLogsYet } from "@/lib/etlRunLog";
import type { SwarmRunEvent } from "@/lib/swarmRuntime";

const T0 = Date.parse("2026-12-22T10:00:00Z");
beforeEach(() => vi.useFakeTimers({ now: T0 }));
afterEach(() => vi.useRealTimers());

describe("a running swarm step", () => {
  const token = (nodeId: string, text: string): SwarmRunEvent => ({
    type: "node_token",
    nodeId,
    token: text,
  });
  it("shows its name, how long it has run and what it is writing", () => {
    render(
      <RunPanel
        input="q"
        setInput={() => {}}
        isRunning
        finalOutput={null}
        onRun={() => {}}
        onStop={() => {}}
        stepNames={{ a: "Grounded answerer", b: "Judge" }}
        runningNodeIds={["a"]}
        nodeStartedAt={{ a: T0 - 60_000 }}
        events={[
          { type: "node_start", nodeId: "a" },
          token("a", "Laptops can be "),
          token("b", "not this step"),
          token("a", "returned within\n30 days."),
        ]}
      />,
    );
    const steps = () => screen.getByTestId("running-steps").textContent!;
    expect(steps()).toContain("Grounded answerer");
    expect(steps()).toContain("Laptops can be returned within 30 days.");
    expect(steps()).not.toContain("not this step");
    const before = steps();
    act(() => void vi.advanceTimersByTime(12_000));
    expect(steps()).not.toBe(before);
    expect(steps()).toMatch(/1\s*m/);
  });
});

describe("a pipeline run's log before its first line", () => {
  const run = (status: string) => ({
    status,
    started_at: new Date(T0 - 25_000).toISOString(),
    created_at: new Date(T0 - 30_000).toISOString(),
  });
  it("says what the run is waiting for", () => {
    expect(noLogsYet(run("running"), T0)).toMatch(/^Starting the sandbox… \(25 s\)/);
    expect(noLogsYet(run("queued"), T0)).toContain("Waiting for a free place");
    expect(noLogsYet(run("retrying"), T0)).toContain("Waiting to try again");
  });
  it("says there was none once the run is over", () => {
    expect(noLogsYet(run("succeeded"), T0)).toBe("(no output captured)");
    expect(noLogsYet(undefined, T0)).toBe("(no output captured)");
  });
});
