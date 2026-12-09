// R667: Connect on an MCP server, found on 8080 right after a rebuild.
//
//  - The card looked idle for the whole probe. A server that had to start
//    took 105 s to fail the first time, with no spinner and both buttons
//    live, so a second click started a second probe.
//  - The probe gave tools/list 12 s. The second Connect failed about 35 s
//    after the click with "The operation was aborted due to timeout": the
//    server had answered initialize, and its first list took longer than
//    12 s, while a Refresh a minute later answered in under 4 s. The endpoint
//    itself waits 60 s for that answer.
//  - That message named neither the step nor the wait, and a refused
//    initialize said "HTTP 503" without the endpoint's reason, which is in
//    the body.
//  - The card's "0s ago" stayed "0s ago", and MCP Builder promised a start of
//    "around half a minute" for a server whose two extra packages install on
//    every start (that start overran the endpoint's 90 s).

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { hasExtraPackages, extraPackages } from "@/lib/mcp/requirements";
import { MCP_CONNECT_BUDGET_MS, MCP_PROBE_STEP_MS, MCP_UPSTREAM_MS } from "@/utils/mcpApps/budgets";
import { rpcBodyReason, rpcFailure, rpcHttpFailure } from "@/utils/mcpApps/sse";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");
const PROBE = flat("src/lib/mcp/probe.functions.ts");
const PANEL = flat("src/components/settings/McpServersPanel.tsx");
const ENDPOINT = flat("src/routes/api/mcp.s.$slug.ts");
const BUILDER = flat("src/routes/_authenticated/mcp-builder_.$appId.tsx");

function timeoutError(): Error {
  const e = new Error("The operation was aborted due to timeout");
  e.name = "TimeoutError";
  return e;
}

describe("how long the probe waits after initialize", () => {
  it("outlasts the endpoint's own wait for one answer", () => {
    expect(MCP_UPSTREAM_MS).toBe(60_000);
    expect(MCP_PROBE_STEP_MS).toBeGreaterThan(MCP_UPSTREAM_MS);
    expect(ENDPOINT).toContain("const UPSTREAM_TIMEOUT_MS = MCP_UPSTREAM_MS;");
  });

  it("gives tools/list that budget, and initialize its cold-start one", () => {
    const list = PROBE.slice(PROBE.indexOf('method: "tools/list"'));
    expect(list.slice(0, 200)).toMatch(/sessionId,\s*MCP_PROBE_STEP_MS,\s*\)/);
    const init = PROBE.slice(PROBE.indexOf('method: "initialize"'));
    expect(init.slice(0, 400)).toMatch(/null,\s*MCP_CONNECT_BUDGET_MS,\s*\)/);
    expect(PROBE).not.toContain("MCP_PROBE_TIMEOUT_MS");
  });
});

describe("what a failed probe says", () => {
  it("names the step and the wait when it timed out", () => {
    expect(rpcFailure("tools/list", timeoutError(), MCP_PROBE_STEP_MS)).toBe(
      "tools/list → no answer within 65s",
    );
    expect(rpcFailure("initialize", timeoutError(), MCP_CONNECT_BUDGET_MS)).toBe(
      "initialize → no answer within 105s",
    );
    expect(PROBE).toContain("message: rpcFailure(step, err, stepBudget),");
    // The step moves on before the list is asked for.
    expect(PROBE.indexOf('step = "tools/list";')).toBeLessThan(
      PROBE.indexOf('method: "tools/list"'),
    );
  });

  it("quotes the endpoint's reason for a refusal", () => {
    const body = JSON.stringify({
      error: "start_timeout",
      message:
        "The MCP server did not finish starting within 90s. It logged no error, so it was most likely just slow.",
    });
    expect(rpcHttpFailure("initialize", 503, body)).toBe(
      "initialize → HTTP 503: The MCP server did not finish starting within 90s. It logged no error, so it was most likely just slow.",
    );
    expect(PROBE).toContain('message: rpcHttpFailure("initialize", initRes.status, refusal),');
    expect(PROBE).toContain('listMsg = rpcHttpFailure("tools/list", listRes.status, refusal);');
  });

  it("reads the shapes servers use, and quotes nothing else", () => {
    expect(rpcBodyReason('{"error":{"code":-32001,"message":"Unknown or expired session"}}')).toBe(
      "Unknown or expired session",
    );
    expect(rpcBodyReason('{"error":"Not found"}')).toBe("Not found");
    expect(rpcBodyReason("<html><body>Bad gateway</body></html>")).toBeNull();
    expect(rpcBodyReason('{"error":{"code":1}}')).toBeNull();
    expect(rpcBodyReason("null")).toBeNull();
    expect(rpcHttpFailure("initialize", 401, "")).toBe("initialize → HTTP 401");
  });

  it("keeps a long reason to one line of a toast", () => {
    const reason = rpcBodyReason(JSON.stringify({ message: `a\n${"b".repeat(400)}` }));
    expect(reason).toHaveLength(240);
    expect(reason?.endsWith("…")).toBe(true);
    expect(reason).not.toContain("\n");
  });
});

describe("the server card while a probe runs", () => {
  it("turns both buttons off and says which one is working", () => {
    expect(PANEL.match(/disabled=\{Boolean\(busy\)\}/g)).toHaveLength(2);
    expect(PANEL).toContain('busy === "connect" ? "Connecting…" : "Connect"');
    expect(PANEL).toContain('{busy === "refresh" ? "Refreshing…" : "Refresh"}');
    expect(PANEL).toContain('busy === "connect" && "animate-spin"');
    expect(PANEL).toContain('busy === "refresh" && "animate-spin"');
    expect(PANEL).toContain('<p role="status"');
  });

  it("clears the busy state however the probe ends", () => {
    const fn = PANEL.slice(PANEL.indexOf("const probeServer = async"));
    const body = fn.slice(0, fn.indexOf("const toggleStatus"));
    expect(body).toMatch(/setProbing\(\(p\) => new Map\(p\)\.set\(id,/);
    expect(body).toMatch(
      /\} finally \{ setProbing\(\(p\) => \{ const next = new Map\(p\); next\.delete\(id\);/,
    );
  });

  it("marks Connect, a new server and Refresh as their own buttons", () => {
    expect(PANEL).toContain('await probeServer(server.id, { action: "connect" });');
    expect(PANEL).toContain('await probeServer(res.id, { silent: false, action: "connect" });');
    expect(PANEL).toContain('onClick={() => probeServer(server.id, { action: "refresh" })}');
  });

  it("lets the last-tried time move", () => {
    expect(PANEL).toContain("const now = useNow(15_000);");
    expect(PANEL).toContain("timeAgo(server.last_ping, now)");
    expect(PANEL).not.toMatch(/Date\.now\(\) - new Date\(iso\)/);
  });
});

// R670: found on 8080 checking R667. A cold Refresh waited 112 s and the
// endpoint answered 503; the toast that said so was gone in four seconds and
// the card said only "● Error".
describe("the server card after a failed try", () => {
  const fn = PANEL.slice(PANEL.indexOf("const probeServer = async"));
  const body = fn.slice(0, fn.indexOf("const toggleStatus"));

  it("keeps the reason, toast or no toast, and drops it on success", () => {
    // Noted before the silent check, so a background probe's reason stays too.
    expect(body.indexOf("noteFailure(id, result.ok ? null :")).toBeGreaterThan(-1);
    expect(body.indexOf("noteFailure(id, result.ok ? null :")).toBeLessThan(
      body.indexOf("if (!opts?.silent)"),
    );
    // A probe that threw says so, with the error's own words.
    expect(body).toMatch(/\} catch \(e\) \{ noteFailure\( id, `The check could not run/);
  });

  it("shows it under the status, and not while a try runs or once connected", () => {
    expect(PANEL).toContain(
      "const failure = busy || isConnected ? undefined : lastFailure.get(server.id);",
    );
    expect(PANEL).toContain("Last try: {failure}");
    expect(PANEL.indexOf("Last try: {failure}")).toBeGreaterThan(
      PANEL.indexOf("timeAgo(server.last_ping, now)"),
    );
  });

  it("is described where the guide describes the card", () => {
    const docs = flat("src/routes/docs.mcp.tsx");
    expect(docs).toContain("After a failed try, the card says why under its status");
    expect(docs).toContain("<em>Last try: …</em>");
  });
});

// R672: found on 8080 checking R670. A server just added read Active, was
// counted as connected and offered to agents before anything had checked it,
// and its button read a greyed Disconnect where the guide says Connecting….
describe("a server just added", () => {
  const SERVERS = flat("src/lib/mcp/servers.functions.ts");
  const insert = SERVERS.slice(SERVERS.indexOf('.from("mcp_servers") .insert({'));

  it("is saved unchecked, so its first check decides what it is", () => {
    expect(insert).toMatch(/status: "disconnected", tools_count: 0, last_ping: null,/);
    expect(insert).not.toMatch(/status: "connected"/);
    // The panel checks it straight after, as a Connect.
    expect(PANEL).toContain('await probeServer(res.id, { silent: false, action: "connect" });');
    // Agents are told only of connected servers, and refused a disconnected one.
    const registry = flat("src/utils/tools/registry.server.ts");
    expect(registry).toContain('.select("endpoint, name").eq("status", "connected")');
    expect(registry).toContain('if (data[0].status === "disconnected") {');
  });

  it("reads Connecting… while that check runs, as the guide says", () => {
    // Not connected, so the first button is Connect, and busy it says so.
    expect(PANEL).toContain('busy === "connect" ? "Connecting…" : "Connect"');
    const docs = flat("src/routes/docs.mcp.tsx");
    expect(docs).toContain("the new card reads <em>Disconnected</em>");
    expect(docs).toContain("Agents cannot call it while that first check runs.");
  });
});

describe("MCP Builder's start-time promise", () => {
  it("counts packages the way the sandbox installs them", () => {
    expect(extraPackages("stripe\nboto3==1.34.0")).toEqual(["stripe", "boto3==1.34.0"]);
    expect(extraPackages("stripe\r\n  # pinned below\r\n\r\nboto3==1.34.0\r\n")).toEqual([
      "stripe",
      "boto3==1.34.0",
    ]);
    expect(hasExtraPackages("")).toBe(false);
    expect(hasExtraPackages(null)).toBe(false);
    expect(hasExtraPackages("# none yet\n\n   ")).toBe(false);
    // The runner's own rule, which these mirror.
    const runner = readFileSync("docker/notebook-runtime/mcp_runner.py", "utf8");
    expect(runner).toContain('pkgs = [p for p in pkgs if p and not p.startswith("#")]');
  });

  it("says a start takes longer when packages install", () => {
    expect(BUILDER).toContain(
      '{hasExtraPackages(requirements) ? " (longer, as the extra packages below install on every start)" : ""}',
    );
  });
});
