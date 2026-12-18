// The sandbox image on this machine, for the tests that run Python in it.
//
// Since R470 Compose names it ghcr.io/agentswarms-fyi/notebook-runtime:<version>
// (":local" when built from a checkout). A machine whose stack was built
// before that still has agentswarms/notebook-runtime:latest, and
// NOTEBOOK_RUNTIME_IMAGE names any other. The first that is present wins;
// none present means the caller skips.
import { execFile, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { inject } from "vitest";

import { runtimePythonMarker } from "../setup/runtimePython";

export const RUNTIME_IMAGE_CANDIDATES = [
  process.env.NOTEBOOK_RUNTIME_IMAGE,
  "ghcr.io/agentswarms-fyi/notebook-runtime:local",
  "agentswarms/notebook-runtime:latest",
].filter((x): x is string => !!x);

export function localRuntimeImage(): string | null {
  for (const image of RUNTIME_IMAGE_CANDIDATES) {
    try {
      execFileSync("docker", ["image", "inspect", image], { stdio: "ignore" });
      return image;
    } catch {
      /* not here: the next */
    }
  }
  return null;
}

/** Where a test's Python runs: a local interpreter, or the runtime image. */
export type PythonRunner = { kind: "local"; cmd: string } | { kind: "image"; image: string };

/**
 * A local interpreter that can run `imports` (e.g. "import pandas, duckdb"),
 * else the runtime image, else null and the caller skips loudly.
 *
 * The host interpreter usually lacks pandas, and the claims these tests check
 * are about what the emitted program does where it actually runs, so the
 * runtime image is the faithful fallback rather than a second best.
 */
export function pythonRunner(imports: string): PythonRunner | null {
  for (const cmd of ["python3", "python", "py"]) {
    try {
      execFileSync(cmd, ["-c", imports], { stdio: "ignore" });
      return { kind: "local", cmd };
    } catch {
      /* next */
    }
  }
  const image = localRuntimeImage();
  return image ? { kind: "image", image } : null;
}

/**
 * How long one snippet may take once its interpreter is up.
 *
 * A local interpreter is warm, so 45 s catches a genuine hang. In the image a
 * snippet runs in the shared container, already started by prepareRunner; its
 * first `import pandas, duckdb, fsspec` was measured at 16.7 s cold and 2 to
 * 3 s after (2026-12-19, idle). The image keeps the 300 s it always had, now
 * spent on Python alone rather than on starting a container first.
 */
export function pythonTimeoutMs(runner: PythonRunner | null): number {
  return runner?.kind === "image" ? 300_000 : 45_000;
}

/**
 * The budget for prepareRunner's beforeAll: starting the shared container.
 * Measured at 46 s on an idle machine, the start alone, before any Python;
 * under the whole suite, several times that. It is the infrastructure, not
 * the code under test, so it gets a budget of its own.
 */
export const PYTHON_START_TIMEOUT_MS = 600_000;

/**
 * The container every image-path snippet in this run shares.
 *
 * FOUND 2026-12-18/19. Each snippet used to be its own `docker run --rm -i`
 * of the 3.25 GB runtime image. Alone, the three files that do this pass in
 * about 80 s each; under the full suite their containers started alongside
 * ~1,200 other files, and in three of four runs at least one snippet passed
 * 300 s before Python began, a timeout and never a wrong answer. Starting a
 * container is the expensive part, so it is done once: one long-lived
 * container, a fresh `python -` process inside it per snippet. The processes
 * share nothing but /tmp, where every snippet already writes into its own
 * mkdtemp() directory.
 *
 * The name comes from the run's global setup (tests/setup/runtimePython.ts),
 * which removes the container when the run ends. `sleep 3600` with `--rm`
 * removes it anyway an hour on if that teardown never runs, a killed run
 * included. No network: no snippet needs one.
 */
const CONTAINER_LIFETIME_SECONDS = 3600;

function docker(args: string[], stdin?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "docker",
      args,
      { maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) =>
        err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout),
    );
    if (stdin !== undefined) child.stdin?.end(stdin);
  });
}

let started: { name: string; ready: Promise<void> } | null = null;

/** Start the shared container once per worker; a second worker finds it started. */
function sharedContainer(image: string, name: string): Promise<void> {
  if (started?.name === name) return started.ready;
  const ready = (async () => {
    try {
      await docker([
        "run",
        "-d",
        "--rm",
        "--name",
        name,
        "--network",
        "none",
        "--entrypoint",
        "sleep",
        image,
        String(CONTAINER_LIFETIME_SECONDS),
      ]);
      writeFileSync(runtimePythonMarker(name), image);
    } catch (e) {
      // Another worker of this run started it first: use theirs.
      if (!/already in use|Conflict/i.test((e as Error).message)) throw e;
    }
    for (let i = 0; i < 240; i++) {
      const running = await docker(["inspect", "-f", "{{.State.Running}}", name]).catch(() => "");
      if (running.trim() === "true") return;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`The shared Python container ${name} did not start within two minutes.`);
  })();
  started = { name, ready };
  // A failed start is not cached: the next snippet tries again.
  ready.catch(() => {
    if (started?.ready === ready) started = null;
  });
  return ready;
}

/** The shared container's name, or null outside a run with the global setup. */
function sharedContainerName(): string | null {
  try {
    return inject("runtimePythonContainer") || null;
  } catch {
    return null;
  }
}

/**
 * Run a snippet on `runner`, returning its stdout.
 *
 * Asynchronously, and that is the whole point of the shape. `execFileSync`
 * blocks the worker's event loop for as long as python runs, so vitest's own
 * RPC back to the main thread goes unanswered and birpc gives up with
 * `Timeout calling "onTaskUpdate"`. Every test still passed and the run still
 * exited non-zero, which is a confusing way to fail. Spawning leaves the loop
 * free to answer while Python works.
 */
export async function runPython(runner: PythonRunner, code: string): Promise<string> {
  if (runner.kind === "local") {
    return new Promise((resolve, reject) => {
      const child = execFile(
        runner.cmd,
        ["-"],
        { maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) =>
          err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout),
      );
      child.stdin?.end(code);
    });
  }
  const name = sharedContainerName();
  if (!name) {
    // No global setup (a file run under another config): one container per
    // snippet, as before. `--entrypoint python`, not a trailing "python": the
    // image has its own entrypoint, and appending to it hangs waiting.
    return docker(["run", "--rm", "-i", "--entrypoint", "python", runner.image, "-"], code);
  }
  for (let attempt = 1; ; attempt++) {
    await sharedContainer(runner.image, name);
    try {
      return await docker(["exec", "-i", name, "python", "-"], code);
    } catch (e) {
      // Gone (its hour ran out, or someone removed it): start it again, once.
      const gone = /No such container|is not running/i.test((e as Error).message);
      if (!gone || attempt > 1) throw e;
      if (started?.name === name) started = null;
    }
  }
}

/**
 * Bring the runner up before the tests that use it: for the image, the shared
 * container. Call it from a beforeAll with PYTHON_START_TIMEOUT_MS, so a
 * snippet's own budget covers the snippet and not the container's start.
 */
export async function prepareRunner(runner: PythonRunner | null): Promise<void> {
  if (runner?.kind !== "image") return;
  const name = sharedContainerName();
  if (name) await sharedContainer(runner.image, name);
}
