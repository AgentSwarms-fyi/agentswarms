// A tool call is badged by what its result says, not by whether it threw (R618).
//
// FOUND IN R618 (noted since R613's Logs & traces tutorial, met again running
// the MCP tutorial on 8080): `mcp_list_tools` answered
// {"error": "Unknown MCP server: Hello tools"} three times, each badged ok in
// the inspector's Tools tab; the tutorial's first `warehouse_query` returned a
// Binder Error under the same badge, and the guide had to tell readers to
// "read the result, not the badge".
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { toolResultFailed } from "@/lib/toolResultFailed";

describe("a result that says it failed", () => {
  it("is our tools' error JSON, with or without data beside it", () => {
    expect(toolResultFailed('{"error": "Unknown MCP server: Hello tools"}')).toBe(true);
    expect(
      toolResultFailed(
        '{"error": "Binder Error: Referenced column \\"customer_id\\" not found in FROM clause!"}',
      ),
    ).toBe(true);
    expect(toolResultFailed('{"provider": "brave", "error": "429 Too Many Requests"}')).toBe(true);
    expect(toolResultFailed('{"proposed": false, "error": "No such workflow"}')).toBe(true);
  });

  it("is an MCP server's JSON-RPC error, or a tool it ran that reported failure", () => {
    expect(
      toolResultFailed(
        '{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Unknown tool: shout"}}',
      ),
    ).toBe(true);
    expect(
      toolResultFailed(
        '{"jsonrpc":"2.0","id":7,"result":{"content":[{"type":"text","text":"boom"}],"isError":true}}',
      ),
    ).toBe(true);
  });
});

describe("a result that does not", () => {
  it("is data, an MCP success, an empty or null error, or not JSON at all", () => {
    expect(toolResultFailed('{"rows":[{"Region":"EMEA"}],"row_count":1}')).toBe(false);
    expect(
      toolResultFailed(
        '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Hello, Ada!"}],"isError":false}}',
      ),
    ).toBe(false);
    expect(toolResultFailed('{"error": ""}')).toBe(false);
    expect(toolResultFailed('{"error": null, "rows": []}')).toBe(false);
    expect(toolResultFailed("372")).toBe(false);
    expect(toolResultFailed("[1, 2]")).toBe(false);
    expect(toolResultFailed("Hello, Ada!")).toBe(false);
    expect(toolResultFailed("{not json")).toBe(false);
  });
});

describe("the loop badges by it", () => {
  const LOOP = readFileSync("src/utils/tools/loop.server.ts", "utf8");

  it("for the badge and for the sources, never for what the model is given", () => {
    expect(LOOP).toContain('import { toolResultFailed } from "@/lib/toolResultFailed";');
    expect(LOOP).toContain(
      'const succeeded = ok && !toolResultFailed(result) && data?.kind !== "error";',
    );
    const event = LOOP.slice(
      LOOP.indexOf("const succeeded = "),
      LOOP.indexOf("data,\n        });"),
    );
    expect(event).toContain("ok: succeeded,");
    // A failed call read nothing, so it lists nothing under the answer.
    expect(event).toMatch(/sources: succeeded\s*\?\s*extractToolSources/);
    // The transcript still carries the result: the model learns what failed.
    // (The raw result and the badge ride along for a question, which ends
    // the turn only when it passed its checks: src/lib/askUser.ts.)
    expect(LOOP).toContain(
      "result: capToolResult(frameUntrustedResult(tc.function.name, result)),",
    );
    expect(LOOP).toContain("ok: succeeded,\n          result: capToolResult(");
  });
});
