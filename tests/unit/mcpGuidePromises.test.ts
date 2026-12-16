// R665: the MCP guide read against the code, and the code against what the
// page and the guide promised.
//  - Disconnect set a status nothing read: agents still called the server.
//  - A private Builder server answered a missing or bad key with 401, so it
//    could be told from no server, though the page promised a 404.
//  - A tool list that came back as a JSON-RPC error marked the server
//    connected, and showed the error in a green toast.
//  - sse:// was called as https:// by the probe and the token check, and
//    refused by agents: connected on the page, failing every call.
//  - The Idle timeout box saved on every keystroke and could not be emptied.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { mcpCallUrl } from "@/lib/mcp/callUrl";

const flat = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

describe("the address an agent calls", () => {
  it("is the https address for sse://, and none for stdio", () => {
    expect(mcpCallUrl("https://mcp.example.com/mcp")).toBe("https://mcp.example.com/mcp");
    expect(mcpCallUrl("http://10.0.0.5:8000/mcp")).toBe("http://10.0.0.5:8000/mcp");
    expect(mcpCallUrl("sse://mcp.example.com/sse")).toBe("https://mcp.example.com/sse");
    expect(mcpCallUrl("SSE://mcp.example.com/sse")).toBe("https://mcp.example.com/sse");
    expect(mcpCallUrl("stdio://my-server")).toBeNull();
  });

  it("is the one rule for the probe, offering the tools and calling", () => {
    const REG = flat("src/utils/tools/registry.server.ts");
    expect(REG).toContain('import { mcpCallUrl } from "@/lib/mcp/callUrl";');
    expect(flat("src/lib/mcp/probe.functions.ts")).toContain(
      "const probeUrl = mcpCallUrl(endpoint);",
    );
    expect(REG).toContain(
      "const httpMcps = (mcps ?? []).filter((m) => mcpCallUrl(m.endpoint) !== null);",
    );
    expect(REG.split("const url = mcpCallUrl(srv.endpoint);").length - 1).toBe(2);
    expect(REG.split("const r = await mcpRequest(url, srv.auth_type, token, {").length - 1).toBe(2);
    expect(REG).not.toContain("mcpRequest(srv.endpoint,");
  });
});

describe("a disconnected server", () => {
  const REG = flat("src/utils/tools/registry.server.ts");

  it("is refused by name, with where to switch it back on", () => {
    expect(REG).toContain('if (data[0].status === "disconnected") {');
    expect(REG).toContain(
      "is disconnected, so agents may not call it. Connect it again under ` + `Integrations → MCP Servers.",
    );
  });

  it("is not listed to agents", () => {
    expect(REG).toContain('let servers = (data ?? []).filter((s) => s.status !== "disconnected");');
  });
});

describe("a private Builder server", () => {
  const EP = flat("src/routes/api/mcp.s.$slug.ts");

  it("answers every refused key with the 404 an unknown slug gets", () => {
    expect(EP).toContain("const hidden = !app.is_public;");
    // No key or a malformed one, a bad or revoked key, an expired key, and
    // an owner the licence refuses (seat licensing, 2026-12-17).
    expect(EP.split("if (hidden) return notFound;").length - 1).toBe(4);
    expect(EP).toContain("if (hidden && !key.is_internal) return notFound;");
    // The 401s stay for a public server, after the hidden check.
    const malformed = EP.indexOf('json({ error: "Missing or malformed API key" }, 401');
    expect(malformed).toBeGreaterThan(EP.indexOf("if (hidden) return notFound;"));
  });
});

describe("the connection probe", () => {
  const PROBE = flat("src/lib/mcp/probe.functions.ts");

  it("fails unless a tool list came back", () => {
    expect(PROBE).toContain('const status = listed ? "connected" : "error";');
    expect(PROBE).toContain("ok: listed,");
    expect(PROBE).toContain('listMsg = "tools/list → the answer held no tool list";');
    expect(PROBE).not.toContain('const status = listRes.ok ? "connected" : "error";');
  });
});

describe("the Idle timeout box", () => {
  const PAGE = flat("src/routes/_authenticated/mcp-builder_.$appId.tsx");

  it("holds what is typed and saves once, on leaving it or Enter", () => {
    expect(PAGE).toContain("value={ttlDraft ?? String(app.idle_ttl_minutes)}");
    expect(PAGE).toContain("onChange={(e) => setTtlDraft(e.target.value)}");
    expect(PAGE).toContain("onBlur={commitTtl}");
    expect(PAGE).toContain('if (e.key === "Enter") commitTtl();');
    expect(PAGE).toContain(
      "if (n !== app.idle_ttl_minutes) void onPatch({ idle_ttl_minutes: n });",
    );
    expect(PAGE).not.toContain(
      "if (Number.isFinite(n) && n >= 1 && n <= 1440) void onPatch({ idle_ttl_minutes: n });",
    );
  });
});

describe("the MCP guide", () => {
  const DOC = flat("src/routes/docs.mcp.tsx");

  it("says what an empty allow-list does, as the Agent Builder does", () => {
    expect(DOC).not.toContain("An agent with no allow-list entry cannot call any server");
    expect(DOC).not.toContain("each one must be granted it explicitly");
    expect(DOC).toContain("No selection — any connected server is allowed.");
  });

  it("promises Streamable HTTP only", () => {
    expect(DOC).not.toContain("sse://mcp.example.com/sse");
    expect(DOC).not.toContain("Streamable HTTP or SSE");
    const PANEL = flat("src/components/settings/McpServersPanel.tsx");
    expect(PANEL).not.toContain("Streamable or SSE endpoint");
  });

  it("checks a key with initialize, which works without a session", () => {
    expect(DOC).toContain('"method":"initialize"');
    expect(DOC).not.toContain(`-d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`);
  });

  it("names the agent's 15-second wait and the private-network rule", () => {
    expect(DOC).toContain("An agent waits 15 seconds for a tool call to answer");
    expect(DOC).toContain("BLOCK_PRIVATE_NETWORK_FETCH");
    expect(DOC).not.toContain("Endpoints resolving to private or link-local addresses");
  });
});
