// Global setup: names the one runtime-image container this run's Python
// snippets share, and removes it when the run ends.
//
// The container itself is started lazily by the first snippet that needs it
// (tests/fixtures/runtimeImage.ts), so a run that never touches Python never
// touches Docker. That worker leaves a marker; the teardown removes the
// container only when the marker says one was started.
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The one runtime-image container this run's Python snippets share. */
    runtimePythonContainer: string;
  }
}

/** The marker the teardown looks for before removing the container. */
export function runtimePythonMarker(name: string): string {
  return path.join(os.tmpdir(), `${name}.started`);
}

export default function setup(project: TestProject) {
  // Unique per run: two suites at once (two worktrees) must not share one, or
  // the first to finish would remove the other's container mid-run.
  const name = `agentswarms-test-py-${process.pid}-${Date.now().toString(36)}`;
  project.provide("runtimePythonContainer", name);
  return () => {
    const marker = runtimePythonMarker(name);
    if (!existsSync(marker)) return;
    try {
      execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" });
    } catch {
      /* already gone: its --rm and its hour see to that */
    }
    rmSync(marker, { force: true });
  };
}
