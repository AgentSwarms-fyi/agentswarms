// A notebook's run_swarm waits as long as the platform lets a run take (R646).
//
// FOUND IN R646. The helper gave every call 120 s, run_swarm included, while
// swarmExecute gives a run 10 minutes by default (SWARM_RUN_TIMEOUT_MS). A
// swarm that ran longer failed the cell with a bare httpx ReadTimeout and no
// run id, and kept running, and spending, on the platform. Running the cell
// again started a second run.
//
// The helper runs here for real, in Python, against a fake httpx that records
// the timeout it was given and answers as the route would.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

function pythonBin(): string | null {
  for (const bin of ["python", "python3", "py"]) {
    try {
      execFileSync(bin, ["--version"], { stdio: "pipe" });
      return bin;
    } catch {
      /* try next */
    }
  }
  return null;
}
const PY = pythonBin();
const HELPER = resolve("docker/notebook-runtime/agentswarms_helper.py");

const HARNESS = `
import asyncio, importlib.util, json, sys, types

out_file, helper_file, mode = sys.argv[1:4]
seen = {}


class TimeoutException(Exception):
    pass


class Timeout:
    def __init__(self, timeout=None, *, connect=None):
        self.timeout = timeout
        self.connect = connect


class _Resp:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        return self._body


class AsyncClient:
    def __init__(self, timeout=None, **k):
        t = timeout
        seen["timeout"] = (
            {"read": t.timeout, "connect": t.connect} if isinstance(t, Timeout) else t
        )

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def post(self, url, json=None, headers=None):
        seen["url"] = url
        seen["body"] = json
        if mode == "timeout":
            raise TimeoutException("read timed out")
        if mode == "failed":
            return _Resp(502, {"error": "Node \\"Lookup\\" failed", "runId": "run-42"})
        if mode == "chat":
            return _Resp(200, {"content": "hi"})
        return _Resp(200, {"output": "done", "runId": "run-7"})


fake = types.ModuleType("httpx")
fake.AsyncClient = AsyncClient
fake.Timeout = Timeout
fake.TimeoutException = TimeoutException
sys.modules["httpx"] = fake

spec = importlib.util.spec_from_file_location("agentswarms_helper", helper_file)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


async def main():
    try:
        if mode == "chat":
            seen["result"] = await helper.chat("hello", model="m")
        else:
            seen["result"] = await helper.run_swarm("swarm-1", "go", inputs={"region": "EU"})
    except Exception as e:
        seen["error"] = str(e)


asyncio.run(main())
json.dump(seen, open(out_file, "w", encoding="utf-8"))
`;

type Seen = {
  timeout: { read: number; connect: number } | number;
  url: string;
  body: Record<string, unknown>;
  result?: string;
  error?: string;
};

function runHelper(mode: string, env: Record<string, string | undefined>): Seen {
  const dir = mkdtempSync(join(tmpdir(), "r646-"));
  try {
    const harness = join(dir, "harness.py");
    const out = join(dir, "out.json");
    writeFileSync(harness, HARNESS);
    const childEnv: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      SYSTEMROOT: process.env.SYSTEMROOT ?? "",
      AGENTSWARMS_ORIGIN: "http://app.test",
      AGENTSWARMS_TOKEN: "session-token",
    };
    for (const [k, v] of Object.entries(env)) if (v !== undefined) childEnv[k] = v;
    execFileSync(PY!, ["-I", harness, out, HELPER, mode], { env: childEnv, stdio: "pipe" });
    return JSON.parse(readFileSync(out, "utf8")) as Seen;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!PY)("run_swarm in a notebook", () => {
  it("waits for the run budget the platform passes in, plus a minute", () => {
    const seen = runHelper("ok", { AGENTSWARMS_SWARM_RUN_TIMEOUT_S: "900" });
    expect(seen.timeout).toEqual({ read: 960, connect: 10 });
    expect(seen.result).toBe("done");
    expect(seen.url).toBe("http://app.test/api/python-agent");
    expect(seen.body).toEqual({
      action: "run_swarm",
      swarm_id: "swarm-1",
      input: "go",
      inputs: { region: "EU" },
    });
  });

  it("waits for the platform's default of 10 minutes in a kernel started before R646", () => {
    expect(runHelper("ok", {}).timeout).toEqual({ read: 660, connect: 10 });
    expect(runHelper("ok", { AGENTSWARMS_SWARM_RUN_TIMEOUT_S: "soon" }).timeout).toEqual({
      read: 660,
      connect: 10,
    });
  });

  it("says the run may still be going, and that running the cell again starts another", () => {
    const seen = runHelper("timeout", { AGENTSWARMS_SWARM_RUN_TIMEOUT_S: "600" });
    expect(seen.error).toBe(
      "run_swarm had no answer within 660 s. The run may still be going: " +
        'find it on Swarm Traces, named after the swarm with "(notebook)". ' +
        "Running this cell again starts a second run.",
    );
  });

  it("names the run when it failed", () => {
    expect(runHelper("failed", {}).error).toBe('Node "Lookup" failed (run run-42)');
  });

  it("leaves every other call at 120 s", () => {
    const seen = runHelper("chat", { AGENTSWARMS_SWARM_RUN_TIMEOUT_S: "900" });
    expect(seen.timeout).toBe(120);
    expect(seen.result).toBe("hi");
  });
});

describe("the platform side", () => {
  it("passes the whole-run budget into every kernel, from the setting swarmExecute reads", () => {
    const svc = readFileSync("src/utils/notebookRuntime/service.server.ts", "utf8");
    const env = svc.slice(svc.indexOf("function buildKernelEnv("));
    expect(env.slice(0, 3000)).toMatch(
      /AGENTSWARMS_SWARM_RUN_TIMEOUT_S: String\(\s*Math\.ceil\(envInt\("SWARM_RUN_TIMEOUT_MS", 600_000\) \/ 1000\),?\s*\)/,
    );
    const exec = readFileSync("src/utils/swarmExecute.server.ts", "utf8");
    expect(exec).toContain('Date.now() + envInt("SWARM_RUN_TIMEOUT_MS", 600_000)');
  });

  it("answers a failed run with its id, and never hands a parked run's draft over as output", () => {
    const route = readFileSync("src/routes/api/python-agent.ts", "utf8");
    const swarm = route.slice(route.indexOf('if (action === "run_swarm")'));
    expect(swarm).toContain(
      'return json(502, { error: result.error || "Swarm run failed", runId: result.runId });',
    );
    const parked = swarm.indexOf('if (result.status === "suspended")');
    expect(parked).toBeGreaterThan(-1);
    expect(parked).toBeLessThan(swarm.indexOf("return json(200, { output: result.output"));
  });
});
