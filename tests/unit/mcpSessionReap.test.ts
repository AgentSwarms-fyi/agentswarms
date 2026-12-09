// R666: MCP endpoint sessions end. Rows in mcp_app_sessions were removed only
// by a client's own DELETE (few send one), though the table's migration named
// a reaper and indexed last_seen_at for it; and a session was honoured however
// old it was, or after the container holding its upstream half had stopped.

import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MCP_SESSION_IDLE_MS,
  mcpSessionIdle,
  mcpSessionIdleCutoff,
  mcpSessionOnRunningContainer,
} from "@/utils/mcpApps/sessionExpiry";

type Call = { table: string; op: "select" | "delete"; steps: unknown[][] };

const db = vi.hoisted(() => {
  const state = {
    calls: [] as Array<{ table: string; op: "select" | "delete"; steps: unknown[][] }>,
    stopped: { data: [{ id: "c1" }, { id: "c2" }] as unknown, error: null as unknown },
    counts: { idle: 2, orphaned: 1, onStopped: 3 },
  };
  const from = (table: string) => {
    const rec = { table, op: "select" as "select" | "delete", steps: [] as unknown[][] };
    state.calls.push(rec);
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "lt", "is", "not", "gte", "order", "limit", "in", "eq"]) {
      chain[m] = (...a: unknown[]) => {
        rec.steps.push([m, ...a]);
        return chain;
      };
    }
    chain.delete = (...a: unknown[]) => {
      rec.op = "delete";
      rec.steps.push(["delete", ...a]);
      return chain;
    };
    chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
      let out: unknown;
      if (table === "notebook_runtime_sessions") out = state.stopped;
      else if (rec.op === "delete") {
        const kind = rec.steps.find((s) => s[0] === "lt")
          ? "idle"
          : rec.steps.find((s) => s[0] === "is")
            ? "orphaned"
            : "onStopped";
        out = { error: null, count: state.counts[kind] };
      } else out = { data: [], error: null };
      return Promise.resolve(out).then(res, rej);
    };
    return chain;
  };
  return { state, from };
});

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: db.from } }));
vi.mock("@/utils/notebookRuntime/service.server", () => ({
  LIVE: ["queued", "starting", "ready", "running", "stopping"],
}));

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

describe("when a session is over", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");

  it("idles out after the Builder's longest Idle timeout, a day", () => {
    expect(MCP_SESSION_IDLE_MS).toBe(1440 * 60_000);
    expect(mcpSessionIdleCutoff(now)).toBe("2026-12-08T12:00:00.000Z");
    expect(mcpSessionIdle("2026-12-08T12:00:01Z", now)).toBe(false);
    expect(mcpSessionIdle("2026-12-08T11:59:59Z", now)).toBe(true);
  });

  it("counts a session nobody can date as over", () => {
    expect(mcpSessionIdle(null, now)).toBe(true);
    expect(mcpSessionIdle("not a time", now)).toBe(true);
  });

  it("is over once its container is not the one running the server", () => {
    expect(mcpSessionOnRunningContainer("c1", "c1")).toBe(true);
    expect(mcpSessionOnRunningContainer("c1", "c2")).toBe(false);
    expect(mcpSessionOnRunningContainer(null, "c2")).toBe(false);
  });
});

describe("the reaper", () => {
  beforeEach(() => {
    db.state.calls.length = 0;
    db.state.stopped = { data: [{ id: "c1" }, { id: "c2" }], error: null };
  });

  it("deletes idle, orphaned and stopped-container sessions, and counts them", async () => {
    const { reapMcpEndpointSessions } = await import("@/utils/mcpApps/sessionReap.server");
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(await reapMcpEndpointSessions(now)).toBe(2 + 1 + 3);

    const calls = db.state.calls as Call[];
    const [idle, orphaned, stopped, onStopped] = calls;
    expect(idle.table).toBe("mcp_app_sessions");
    expect(idle.op).toBe("delete");
    expect(idle.steps).toContainEqual(["lt", "last_seen_at", "2026-12-08T12:00:00.000Z"]);
    expect(orphaned.op).toBe("delete");
    expect(orphaned.steps).toContainEqual(["is", "runtime_session_id", null]);

    // Only MCP server containers, not live, stopped within the window.
    expect(stopped.table).toBe("notebook_runtime_sessions");
    expect(stopped.steps).toContainEqual(["not", "mcp_app_id", "is", null]);
    expect(stopped.steps).toContainEqual([
      "not",
      "status",
      "in",
      "(queued,starting,ready,running,stopping)",
    ]);
    expect(stopped.steps).toContainEqual(["gte", "stopped_at", "2026-12-08T12:00:00.000Z"]);
    expect(stopped.steps).toContainEqual(["limit", 200]);

    expect(onStopped.op).toBe("delete");
    expect(onStopped.steps).toContainEqual(["in", "runtime_session_id", ["c1", "c2"]]);
  });

  it("deletes nothing on a container read that failed, and says so", async () => {
    db.state.stopped = { data: null, error: { message: "timeout" } };
    const { reapMcpEndpointSessions } = await import("@/utils/mcpApps/sessionReap.server");
    await expect(reapMcpEndpointSessions()).rejects.toThrow(
      "stopped MCP servers not read: timeout",
    );
    expect((db.state.calls as Call[]).filter((c) => c.op === "delete")).toHaveLength(2);
  });

  it("makes no third delete when no server stopped", async () => {
    db.state.stopped = { data: [], error: null };
    const { reapMcpEndpointSessions } = await import("@/utils/mcpApps/sessionReap.server");
    expect(await reapMcpEndpointSessions()).toBe(3);
    expect((db.state.calls as Call[]).filter((c) => c.op === "delete")).toHaveLength(2);
  });
});

describe("the endpoint and the scheduler", () => {
  it("refuses an idle session, and one whose container is gone, before forwarding", () => {
    const EP = flat("src/routes/api/mcp.s.$slug.ts");
    expect(EP).toContain('.select("id, upstream_session_id, runtime_session_id, last_seen_at")');
    expect(EP).toContain("if (!data || mcpSessionIdle(data.last_seen_at)) return null;");
    const check = EP.indexOf(
      "if (mapping && !mcpSessionOnRunningContainer(mapping.runtime_session_id, started.session.id)) {",
    );
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(EP.indexOf("const upstream = await forward("));
  });

  it("runs the reaper every pass", () => {
    const PASS = flat("src/utils/bi/refresh.server.ts");
    expect(PASS).toContain('"mcp-session-reap",');
    expect(PASS).toContain(
      'import("@/utils/mcpApps/sessionReap.server").then((m) => m.reapMcpEndpointSessions())',
    );
    expect(PASS).toContain("mcp_sessions_reaped,");
  });

  it("is documented where the endpoint's sessions are", () => {
    const DOC = flat("src/routes/docs.mcp.tsx");
    expect(DOC).toContain('"When a session ends on its own"');
    expect(DOC).toContain("After a day unused, or once the server&apos;s container has stopped");
  });
});
