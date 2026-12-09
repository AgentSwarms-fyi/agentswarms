// R674: answers from servers a user named are read with a size.
//
// FOUND IN R671 (the A2A proxy), FIXED FOR THE REST HERE. Connectors,
// crawlers, sources, connection tests and tools read the answer of a server
// the user chose with .text() / .json() / .arrayBuffer(): until the server
// ended the body, all of it in memory. A server that never stopped sending
// could grow the process until it fell over for everyone on the instance; a
// timer, where there was one, bounded the time and not the size. The MCP
// reader's cap compared AFTER a JSON body had been read whole, and the web
// page fetcher's limit too, with its timer stopped before the read.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  capResponseBody,
  CATALOG_MAX_BODY_BYTES,
  readBytesPrefix,
  ResponseTooLargeError,
} from "@/utils/http/bodyCap";
import { CONNECTOR_MAX_BODY_BYTES, connectorFetch } from "@/utils/http/connectorFetch.server";
import { MCP_RPC_MAX_CHARS, readRpcBody } from "@/utils/mcpApps/sse";
import { safeFetch } from "@/utils/ssrfGuard.server";

const enc = new TextEncoder();

/** A body that sends `chunk` for as long as it is read, and says if it was let go. */
function endless(chunk: string) {
  const state = { pulls: 0, cancelled: false };
  const bytes = enc.encode(chunk);
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      state.pulls++;
      c.enqueue(bytes);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("capResponseBody", () => {
  it("rejects a read that passes the cap, and lets the body go", async () => {
    const { stream, state } = endless("x".repeat(1000));
    const res = capResponseBody(new Response(stream, { status: 200 }), 4500);
    await expect(res.text()).rejects.toBeInstanceOf(ResponseTooLargeError);
    expect(state.pulls).toBeLessThan(8);
    expect(state.cancelled).toBe(true);
  });

  it("says how large, in words", async () => {
    const { stream } = endless("x".repeat(64 * 1024));
    const res = capResponseBody(new Response(stream), 1024 * 1024);
    await expect(res.json()).rejects.toThrow(
      "The server's answer is larger than 1 MB, so it was not read.",
    );
  });

  it("passes an answer within the cap untouched, status and headers kept", async () => {
    const res = capResponseBody(
      new Response('{"ok":true}', { status: 201, headers: { "x-n": "1" } }),
      100,
    );
    expect(res.status).toBe(201);
    expect(res.headers.get("x-n")).toBe("1");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("fails at once on a declared length over the cap", async () => {
    const { stream, state } = endless("y");
    const res = capResponseBody(
      new Response(stream, { headers: { "content-length": "999999" } }),
      1000,
    );
    await expect(res.arrayBuffer()).rejects.toBeInstanceOf(ResponseTooLargeError);
    // Only what the stream queued before the first read, a byte apiece.
    expect(state.pulls).toBeLessThan(5);
  });

  it("leaves a body-less answer as it is", () => {
    const res = new Response(null, { status: 204 });
    expect(capResponseBody(res, 10)).toBe(res);
  });
});

describe("readBytesPrefix", () => {
  it("takes the bytes asked for from a server that ignored the Range", async () => {
    const { stream, state } = endless("abcdefghij");
    const buf = await readBytesPrefix(new Response(stream), 25);
    expect(buf.toString()).toBe("abcdefghijabcdefghijabcde");
    expect(state.cancelled).toBe(true);
  });

  it("returns a short body whole", async () => {
    expect((await readBytesPrefix(new Response("hi"), 100)).toString()).toBe("hi");
  });
});

describe("safeFetch with a size", () => {
  it("hands back a body that stops at the cap", async () => {
    const { stream, state } = endless("z".repeat(4096));
    vi.stubGlobal("fetch", async () => new Response(stream, { status: 200 }));
    // An address literal: checked without a lookup, and public.
    const res = await safeFetch("http://93.184.216.34/data", { maxBodyBytes: 10_000 });
    await expect(res.text()).rejects.toBeInstanceOf(ResponseTooLargeError);
    expect(state.cancelled).toBe(true);
  });

  it("is unchanged without one, for bodies that are streamed on", async () => {
    vi.stubGlobal("fetch", async () => new Response("model reply", { status: 200 }));
    const res = await safeFetch("http://93.184.216.34/v1/chat");
    expect(await res.text()).toBe("model reply");
  });

  it("a connector is held to its cap by default, and may set its own", async () => {
    expect(CONNECTOR_MAX_BODY_BYTES).toBe(128 * 1024 * 1024);
    const { stream } = endless("[".repeat(4096));
    vi.stubGlobal("fetch", async () => new Response(stream, { status: 200 }));
    const res = await connectorFetch(
      "http://93.184.216.34/rows",
      {},
      { retries: 0, maxBodyBytes: 8192 },
    );
    await expect(res.json()).rejects.toBeInstanceOf(ResponseTooLargeError);
    const src = readFileSync("src/utils/http/connectorFetch.server.ts", "utf8");
    expect(src).toContain("maxBodyBytes: opts.maxBodyBytes ?? CONNECTOR_MAX_BODY_BYTES,");
  });
});

describe("the MCP reader", () => {
  it("stops a JSON body at an explicit cap as it arrives", async () => {
    const { stream, state } = endless("{".repeat(4096));
    const read = await readRpcBody(
      new Response(stream, { headers: { "content-type": "application/json" } }),
      16_384,
    );
    expect(read).toEqual({ text: "", message: null, oversized: true });
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBeLessThan(8);
  });

  it("holds a caller that set no cap to its own, and says so", async () => {
    expect(MCP_RPC_MAX_CHARS).toBe(32 * 1024 * 1024);
    const { stream } = endless("{".repeat(1024 * 1024));
    await expect(
      readRpcBody(new Response(stream, { headers: { "content-type": "application/json" } })),
    ).rejects.toThrow("The MCP server's answer is larger than 32 MB, so it was not read.");
  });

  it("still reads an ordinary answer, JSON or a stream", async () => {
    const json = await readRpcBody(
      new Response('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}', {
        headers: { "content-type": "application/json" },
      }),
    );
    expect(json.message).toMatchObject({ id: 1, result: { tools: [] } });
    const sse = await readRpcBody(
      new Response('event: message\r\ndata: {"jsonrpc":"2.0","id":2,"result":{}}\r\n\r\n', {
        headers: { "content-type": "text/event-stream" },
      }),
    );
    expect(sse.message).toMatchObject({ id: 2 });
  });
});

describe("every reader of a user's server has a size", () => {
  const src = (p: string) => readFileSync(p, "utf8").replace(/\s+/g, " ");

  it.each([
    ["src/utils/integrations/testAdapters.server.ts", "maxBodyBytes: OUTBOUND_MAX_BODY_BYTES,"],
    ["src/lib/mcp/probe.functions.ts", "maxBodyBytes: 16 * 1024 * 1024,"],
    ["src/utils/catalog/crawler.server.ts", "maxBodyBytes: CATALOG_MAX_BODY_BYTES,"],
    ["src/utils/catalog/hive/glue.server.ts", "maxBodyBytes: CATALOG_MAX_BODY_BYTES,"],
    ["src/utils/catalog/objectStore.server.ts", "maxBodyBytes: CATALOG_MAX_BODY_BYTES,"],
    ["src/utils/catalog/azureBlob.server.ts", "maxBodyBytes: CATALOG_MAX_BODY_BYTES,"],
    ["src/utils/git/exporter.server.ts", "maxBodyBytes: CATALOG_MAX_BODY_BYTES,"],
    ["src/utils/kb/connectors.server.ts", "maxBodyBytes: SOURCE_MAX_BODY_BYTES,"],
    ["src/utils/nativeScrape.server.ts", "maxBodyBytes: MAX_BYTES,"],
    ["src/utils/bi/reportSchedule.server.ts", "maxBodyBytes: IMAGE_MAX_BYTES,"],
    ["src/utils/swarmNodes.server.ts", "await readTextPrefix(res, 200_000);"],
  ])("%s", (file, needle) => {
    expect(src(file)).toContain(needle);
  });

  it("the KB sources' own fetches are capped too", () => {
    const kb = src("src/utils/kb/connectors.server.ts");
    expect(
      kb.match(
        /capResponseBody\( await fetch\(url, \{ \.\.\.init, signal: AbortSignal\.timeout\(FETCH_TIMEOUT_MS\) \}\), SOURCE_MAX_BODY_BYTES, \)/g,
      ),
    ).toHaveLength(2);
  });

  it("the Integrations guide states the sizes the code uses", async () => {
    const { SOURCE_MAX_BODY_BYTES } = await import("@/utils/http/bodyCap");
    const { OUTBOUND_MAX_BODY_BYTES } = await import("@/utils/integrations/testAdapters.server");
    const mb = (n: number) => `${n / (1024 * 1024)} MB`;
    const guide = src("src/routes/docs.integrations.tsx");
    expect(guide).toContain(`${mb(CONNECTOR_MAX_BODY_BYTES)} for an app or warehouse connector`);
    expect(guide).toContain(
      `${mb(CATALOG_MAX_BODY_BYTES)} for a catalog, storage listing or Git host`,
    );
    expect(guide).toContain(`${mb(SOURCE_MAX_BODY_BYTES)} for a web page or source document`);
    expect(guide).toContain(`${mb(OUTBOUND_MAX_BODY_BYTES)} for a connection test`);
  });

  it("a sample reads only its bytes, whatever the server sends", () => {
    expect(src("src/utils/catalog/objectStore.server.ts")).toContain(
      "return readBytesPrefix(res, bytes);",
    );
    expect(src("src/utils/catalog/azureBlob.server.ts")).toContain(
      "return readBytesPrefix(res, bytes);",
    );
    expect(CATALOG_MAX_BODY_BYTES).toBe(64 * 1024 * 1024);
  });

  it("the page fetcher's timer runs until the page is read", () => {
    const s = src("src/utils/nativeScrape.server.ts");
    const read = s.indexOf("buf = await res.arrayBuffer();");
    const stop = s.indexOf("} finally { clearTimeout(timer); }", read);
    expect(read).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(read);
    expect(stop).toBeLessThan(s.indexOf("if (buf.byteLength > MAX_BYTES)"));
    // And no longer stopped straight after the fetch, before the read.
    expect(s).not.toMatch(/\} finally \{ clearTimeout\(timer\); \} if \(!res\.ok\)/);
  });
});
