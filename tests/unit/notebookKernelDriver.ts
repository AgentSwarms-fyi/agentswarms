// Runs code in a real kernel from the notebook kernel image, for tests that
// need one (NOTEBOOK_KERNEL_IMAGE names the image; without it they skip).
//
// The container starts like a sandbox: read-only root, no network, the
// writable mounts tmpfs. Interactive cells run through a kernel started the
// way Kernel Gateway starts one (the image's ipython_kernel_config.py);
// batch code runs through the image's own batch_runner.py, with NB_INPUTS, as a
// workflow step runs a notebook.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DRIVER = String.raw`
import json, os, subprocess, sys
from jupyter_client.manager import start_new_kernel

spec = json.load(open(sys.argv[1], encoding="utf-8"))
results = {"cells": [], "batch": None}
if spec.get("cells"):
    km, kc = start_new_kernel(kernel_name="python3", startup_timeout=300)
    for code in spec["cells"]:
        msg_id = kc.execute(code)
        outs = []
        while True:
            msg = kc.get_iopub_msg(timeout=600)
            if msg["parent_header"].get("msg_id") != msg_id:
                continue
            t, c = msg["msg_type"], msg["content"]
            if t == "status" and c["execution_state"] == "idle":
                break
            if t in ("display_data", "execute_result", "update_display_data"):
                outs.append({"type": t, "mimes": sorted(c["data"]), "data": c["data"]})
            elif t == "stream":
                outs.append({"type": "stream", "text": c["text"]})
            elif t == "error":
                outs.append({"type": "error", "ename": c["ename"], "evalue": c["evalue"][:2000]})
        results["cells"].append(outs)
    km.shutdown_kernel(now=True)
if spec.get("batch"):
    # The image's own batch_runner.py, with only its two network calls
    # swapped: the code comes from the spec, and what it would post back is
    # printed. Everything between (the namespace, top-level await, the
    # outputs becoming the result) is the runner's.
    run = (
        "import json, sys\n"
        "sys.path.insert(0, '/opt/agentswarms')\n"
        "import batch_runner as br\n"
        "br.fetch_source = lambda: open('/w/batch.py', encoding='utf-8').read()\n"
        "posted = {}\n"
        "br.CALLBACK = 'test'\n"
        "br.STREAM_EVERY = 3600\n"
        "br.post_result = lambda status, result=None, logs='', error=None: posted.update(status=status, result=result, logs=logs, error=error)\n"
        "try:\n"
        "    br.main()\n"
        "except SystemExit:\n"
        "    pass\n"
        "print('@@POSTED@@' + json.dumps(posted))\n"
    )
    env = dict(os.environ, NB_INPUTS=json.dumps(spec.get("inputs") or {}))
    done = subprocess.run([sys.executable, "-c", run], env=env, capture_output=True, text=True, timeout=900)
    at = done.stdout.rfind("@@POSTED@@")
    posted = json.loads(done.stdout[at + len("@@POSTED@@"):]) if at >= 0 else {}
    results["batch"] = {
        "status": posted.get("status") or "no result (exit %d): %s" % (done.returncode, done.stderr[-2000:]),
        "result": posted.get("result"),
        "logs": (posted.get("logs") or "")[-20000:],
        "error": (posted.get("error") or "")[-4000:],
    }
print("@@RESULTS@@" + json.dumps(results))
`;

export type KernelOut = {
  type: string;
  mimes?: string[];
  data?: Record<string, unknown>;
  text?: string;
  ename?: string;
  evalue?: string;
};

export type KernelRun = {
  cells: KernelOut[][];
  /** What batch_runner.py would have posted back to the platform. */
  batch: { status: string; result: unknown; logs: string; error: string } | null;
};

export function kernelImage(): string | null {
  return process.env.NOTEBOOK_KERNEL_IMAGE || null;
}

/** Run interactive cells in order, then optional batch code; null when no image is named. */
export function runInKernel(spec: {
  cells?: string[];
  batch?: string;
  inputs?: Record<string, unknown>;
}): KernelRun | null {
  const image = kernelImage();
  if (!image) return null;
  const dir = mkdtempSync(join(tmpdir(), "nb-kernel-"));
  writeFileSync(join(dir, "driver.py"), DRIVER);
  writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
  writeFileSync(join(dir, "batch.py"), spec.batch ?? "");
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--tmpfs",
      "/tmp:mode=1777",
      "--tmpfs",
      "/home/runner/.local:mode=1777",
      "--tmpfs",
      "/home/runner/work:mode=1777",
      "-e",
      "MPLCONFIGDIR=/tmp/mpl",
      "-v",
      `${dir}:/w:ro`,
      "--entrypoint",
      "python",
      image,
      "/w/driver.py",
      "/w/spec.json",
    ],
    { encoding: "utf8", timeout: 1_800_000, maxBuffer: 128 * 1024 * 1024 },
  );
  const marker = String(res.stdout).indexOf("@@RESULTS@@");
  if (res.status !== 0 || marker < 0) {
    throw new Error(`kernel run failed (${res.status}): ${String(res.stderr).slice(-3000)}`);
  }
  return JSON.parse(String(res.stdout).slice(marker + "@@RESULTS@@".length)) as KernelRun;
}
