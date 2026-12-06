// One name, one server: an agent calls an MCP server by its name (R617).
//
// FOUND IN R617, running the MCP tutorial on 8080. A second MCP Builder server
// was created and registered under a name already in use ("Hello tools").
// Registration said "Registered — your agents can call it now." and from then
// on the agent's list_mcp_servers listed both, and every mcp_list_tools call
// answered {"error": "Unknown MCP server: Hello tools"}: the lookup was
// `.eq("name", name).maybeSingle()`, which fails on two rows and read as none.
// A working server stopped working for every agent, and nothing said why.
//
// Also found: once a registered server stopped (the idle timeout does it after
// 15 minutes), its "Your agents" switch was disabled, so it could not be taken
// away from agents — while each agent call still started it again.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  runMcpCallTool,
  runMcpListTools,
  type AgentToolContext,
} from "@/utils/tools/registry.server";

type Row = { name: string; endpoint: string; auth_type: string; user_id: string };

/** A PostgREST-shaped builder over a fixed set of rows, recording its filters. */
function ctxWith(rows: Row[], scopeUserId?: string) {
  const filters: Array<[string, unknown]> = [];
  let limit = Infinity;
  const builder = {
    select: () => builder,
    eq: (col: string, val: unknown) => {
      filters.push([col, val]);
      return builder;
    },
    limit: (n: number) => {
      limit = n;
      return builder;
    },
    maybeSingle: () => {
      // What the old lookup did: two rows are an error, which read as none.
      const hit = rows.filter((r) => filters.every(([c, v]) => (r as never)[c] === v));
      return Promise.resolve(
        hit.length > 1
          ? { data: null, error: { message: "multiple rows returned" } }
          : { data: hit[0] ?? null, error: null },
      );
    },
    then: (resolve: (v: unknown) => unknown) => {
      const hit = rows.filter((r) => filters.every(([c, v]) => (r as never)[c] === v));
      return Promise.resolve({ data: hit.slice(0, limit), error: null }).then(resolve);
    },
  };
  const ctx = {
    userId: "u1",
    scopeUserId,
    sb: { from: () => builder },
  } as unknown as AgentToolContext;
  return { ctx, filters };
}

const HELLO = (slug: string): Row => ({
  name: "Hello tools",
  endpoint: `http://localhost:8080/api/mcp/s/${slug}`,
  auth_type: "token",
  user_id: "u1",
});

afterEach(() => vi.restoreAllMocks());

describe("two connected servers of one name", () => {
  it("are refused by name, not reported as unknown", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("no server may be called when the name is ambiguous");
    });
    const { ctx } = ctxWith([HELLO("hello-tools-kur6db"), HELLO("hello-tools-e2vw0g")]);

    const listed = JSON.parse(await runMcpListTools(ctx, { server_name: "Hello tools" }));
    expect(listed.error).toMatch(
      /More than one of your connected MCP servers is named 'Hello tools'/,
    );
    expect(listed.error).not.toMatch(/Unknown MCP server/);

    const called = JSON.parse(
      await runMcpCallTool(ctx, { server_name: "Hello tools", tool_name: "greet" }),
    );
    expect(called.error).toMatch(/More than one/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still finds the one server when there is one, and says unknown when there is none", async () => {
    const one = ctxWith([{ ...HELLO("x"), endpoint: "stdio://hello" }]);
    // Past the lookup: the endpoint check is the next thing it meets.
    const r = JSON.parse(await runMcpListTools(one.ctx, { server_name: "Hello tools" }));
    expect(r.error).toMatch(/not callable from a server runtime/);

    const none = ctxWith([]);
    const u = JSON.parse(await runMcpListTools(none.ctx, { server_name: "Hello tools" }));
    expect(u.error).toBe("Unknown MCP server: Hello tools");
  });

  it("keeps a headless run to its owner's servers", async () => {
    const { ctx, filters } = ctxWith([HELLO("a")], "u1");
    await runMcpListTools(ctx, { server_name: "Hello tools" });
    expect(filters).toContainEqual(["user_id", "u1"]);
  });
});

describe("no second server is given a name in use", () => {
  const FNS = readFileSync("src/utils/mcpApps.functions.ts", "utf8");
  const SERVERS = readFileSync("src/lib/mcp/servers.functions.ts", "utf8");

  it("MCP Builder refuses to register under a taken name, before writing anything", () => {
    const register = FNS.slice(
      FNS.indexOf("export const mcpAppRegisterInternal"),
      FNS.indexOf("export const mcpAppUnregisterInternal"),
    );
    const check = register.indexOf("await sameNamedServer(");
    expect(check, "no name check").toBeGreaterThan(-1);
    // Before the internal key is reissued: a refusal leaves the server
    // already registered under that name working.
    expect(check).toBeLessThan(register.indexOf('.from("mcp_app_keys")'));
    expect(register).toMatch(/You already have a connected server named/);
    // Re-registering the same app updates its own row; that is not a clash.
    const helper = FNS.slice(FNS.indexOf("async function sameNamedServer("));
    expect(helper).toMatch(/\.neq\("id", ownServerId\)/);
    expect(helper).toMatch(/\.eq\("user_id", userId\)/);
  });

  it("the Connected servers form refuses a taken name, before inserting", () => {
    const check = SERVERS.indexOf('.eq("name", data.name)');
    expect(check, "no name check").toBeGreaterThan(-1);
    expect(check).toBeLessThan(SERVERS.indexOf(".insert("));
    expect(SERVERS).toMatch(/You already have a server named/);
  });
});

describe("a stopped server can still be taken away from your agents", () => {
  const PAGE = readFileSync("src/routes/_authenticated/mcp-builder_.$appId.tsx", "utf8");

  it("only registering needs a running server", () => {
    const at = PAGE.indexOf('aria-label="Your agents can call this server"');
    expect(at, "the switch lost its label").toBeGreaterThan(-1);
    const sw = PAGE.slice(at, PAGE.indexOf("/>", at));
    expect(sw).toContain('disabled={!app.registered_server_id && app.status !== "ready"}');
    expect(sw).not.toMatch(/disabled=\{app\.status !== "ready"\}/);
  });

  it("says that a registered server not running is started by an agent's call", () => {
    expect(PAGE).toContain("an agent's call starts it again (a cold start)");
  });
});
