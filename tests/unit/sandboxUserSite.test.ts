// A package a sandbox pip-installs must import in the interpreter that asked
// for it, without a restart.
//
// FOUND FROM THE UI (8080, 2026-12-14). In a notebook, `!pip install humanize`
// succeeded and `import humanize` in the same kernel then failed with
// ModuleNotFoundError. pip installs into the user site (PIP_USER=1) under
// ~/.local, which every backend mounts empty (a tmpfs on Docker, an emptyDir on
// Kubernetes, a task volume on ECS). Python puts the user site on sys.path only
// if it exists when the interpreter starts, so a kernel never saw what pip put
// there. The ETL and training preludes had worked around it with
// site.addsitedir after their own installs; the interactive kernel and the MCP
// runner had not. The image's verification script documented this very case
// (`!pip install cowsay` then `import cowsay`) as one that must pass.
//
// The fix: the entrypoint creates the user site before any interpreter starts.

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const entrypoint = readFileSync("docker/notebook-runtime/entrypoint.sh", "utf8");
const mcpRunner = readFileSync("docker/notebook-runtime/mcp_runner.py", "utf8");
const verify = readFileSync("deploy/notebooks/test/verify-runtime.sh", "utf8");

describe("the sandbox entrypoint creates the user site first", () => {
  const create = entrypoint.indexOf('mkdir -p "$user_site"');

  it("asks Python where the user site is, rather than spelling the path", () => {
    expect(entrypoint).toContain(
      `user_site="$(python -P -c 'import site; print(site.getusersitepackages())' 2>/dev/null)"`,
    );
    expect(create).toBeGreaterThan(-1);
  });

  it("does it after the ECS bootstrap and before every mode starts", () => {
    // The bootstrap may set the environment the path depends on.
    expect(create).toBeGreaterThan(entrypoint.indexOf("unset boot NB_BOOTSTRAP_NONCE"));
    for (const start of [
      "exec python /opt/agentswarms/batch_runner.py",
      "exec python /opt/agentswarms/mcp_runner.py",
      "exec python /opt/agentswarms/score_server.py",
      "exec jupyter kernelgateway",
    ]) {
      expect(entrypoint.indexOf(start), start).toBeGreaterThan(create);
    }
  });

  it("never stops the sandbox from starting", () => {
    // `set -e` is on: a mount it cannot write fails the install, not the start.
    expect(entrypoint).toMatch(/mkdir -p "\$user_site" 2>\/dev\/null \|\| true/);
  });
});

describe("the MCP runner sees the packages it installed", () => {
  it("adds the user site and refreshes the import caches after pip", () => {
    const install = mcpRunner.indexOf('"pip", "install", "--user"');
    const add = mcpRunner.indexOf("site.addsitedir(site.getusersitepackages())");
    expect(install).toBeGreaterThan(-1);
    expect(add).toBeGreaterThan(install);
    expect(mcpRunner.indexOf("importlib.invalidate_caches()")).toBeGreaterThan(add);
  });

  it("installs before it runs the server's own code", () => {
    expect(mcpRunner.indexOf('install_requirements(bundle.get("requirements")')).toBeLessThan(
      mcpRunner.indexOf("runpy.run_path(path"),
    );
  });
});

describe("the runtime check covers it", () => {
  it("imports a module written after start, with no network", () => {
    expect(verify).toContain("A package installed after start imports without a restart");
    expect(verify).toContain("site.getusersitepackages()");
  });
});

// The premise, on a real interpreter: a module that appears in the user site
// after the interpreter has already searched it imports only if the directory
// existed at start. Python's own behaviour, so any local Python will do; skipped
// loudly where there is none, or where the user site is switched off (a venv).
const PYTHON: string | null = (() => {
  for (const c of ["python3", "python", "py"]) {
    try {
      execFileSync(c, ["-c", "import site"], { stdio: "ignore" });
      return c;
    } catch {
      /* next */
    }
  }
  return null;
})();

// Search the path once (so the user site's directory listing is cached, as a
// kernel's is long before anyone runs pip), then add a module there and import
// it in the same interpreter.
const PROBE = [
  "import json, os, site, sys",
  "if not site.ENABLE_USER_SITE:",
  "    print(json.dumps({'skip': True})); sys.exit(0)",
  "p = site.getusersitepackages()",
  "on_path = p in sys.path",
  "try:",
  "    import late_add_never_there",
  "except ImportError:",
  "    pass",
  "os.makedirs(p, exist_ok=True)",
  "with open(os.path.join(p, 'late_add_probe.py'), 'w') as f:",
  "    f.write('X = 1\\n')",
  "try:",
  "    import late_add_probe",
  "    imported = late_add_probe.X == 1",
  "except ImportError:",
  "    imported = False",
  "print(json.dumps({'on_path': on_path, 'imported': imported}))",
].join("\n");

function probe(createFirst: boolean): { skip?: boolean; on_path?: boolean; imported?: boolean } {
  const base = mkdtempSync(join(tmpdir(), "usersite-"));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUSERBASE: base };
    delete env.PYTHONNOUSERSITE;
    if (createFirst) {
      // What the entrypoint does: ask the same interpreter where, then create it.
      const site = execFileSync(PYTHON!, ["-c", "import site; print(site.getusersitepackages())"], {
        env,
        encoding: "utf8",
      }).trim();
      mkdirSync(site, { recursive: true });
    }
    const out = execFileSync(PYTHON!, ["-c", PROBE], { env, encoding: "utf8" });
    return JSON.parse(out.trim().split("\n").pop() ?? "{}");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

describe.skipIf(!PYTHON)("Python's side of it (local interpreter)", () => {
  it("does not see a user site that appeared after start: the bug", () => {
    const r = probe(false);
    if (r.skip) return;
    expect(r).toEqual({ on_path: false, imported: false });
  });

  it("sees what is added to a user site that existed at start: the fix", () => {
    const r = probe(true);
    if (r.skip) return;
    expect(r).toEqual({ on_path: true, imported: true });
  });
});
