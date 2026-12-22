// A slow model reply behind a proxy that gives up first.
//
// FOUND ON A REAL AWS DEPLOYMENT. The AI Analyst answered "BI call failed
// (504)". /api/bi sent nothing until the model had finished, and a reasoning
// model plans for minutes; CloudFront, in front of an AWS install with no
// domain, answers 504 itself after 60 s without a byte. R481 had fixed this
// for /api/chat only. These run the route's own handler and the production
// server's compressor behind a real proxy that gives up the same way, with
// the times scaled down.
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  afterMs: 0,
  calls: 0,
  reply: { ok: true, result: { approach: "by region" } } as unknown,
}));

vi.mock("@supabase/supabase-js", async (original) => ({
  ...(await original<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
  },
}));
vi.mock("@/utils/bi/llmJson.server", () => ({
  llmJsonServer: () => {
    model.calls += 1;
    return new Promise((resolve, reject) =>
      setTimeout(
        () => (model.reply instanceof Error ? reject(model.reply) : resolve(model.reply)),
        model.afterMs,
      ),
    );
  },
}));

import { readFileSync } from "node:fs";

import { compressStatic } from "../../serverCompression.mjs";
import { llmJson } from "@/lib/biAgent";
import { Route } from "@/routes/api/bi";
import { EARLY_JSON_AFTER_MS, withEarlyJson } from "@/utils/http/earlyHeaders.server";

/** What CloudFront's 60 s is here. */
const PROXY_WAITS_MS = 400;

type Handler = (ctx: { request: Request }) => Promise<Response>;
const post = (Route.options as unknown as { server: { handlers: { POST: Handler } } }).server
  .handlers.POST;

const servers: Server[] = [];
const listen = (s: Server) =>
  new Promise<number>((resolve) => {
    servers.push(s);
    s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port));
  });

/** The app: the route behind the compressor server.mjs puts in front of it. */
const app = () =>
  createServer(async (req, res) => {
    const request = new Request(`http://app${req.url}`, {
      method: "POST",
      headers: req.headers as Record<string, string>,
      body: Readable.toWeb(req) as unknown as BodyInit,
      duplex: "half",
    } as RequestInit);
    const answer: Response = await compressStatic(
      async (_r: Request, next: () => Promise<Response>) => next(),
    )(request, () => post({ request }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (!answer.body) return res.end();
    res.flushHeaders();
    for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    res.end();
  });

/** CloudFront: 504 with an HTML page when the app goes quiet for too long. */
const proxy = (appPort: number) =>
  createServer((req, res) => {
    const up = httpRequest(
      { host: "127.0.0.1", port: appPort, path: req.url, method: req.method, headers: req.headers },
      (r) => {
        r.on("data", () => up.setTimeout(PROXY_WAITS_MS));
        res.writeHead(r.statusCode!, r.headers);
        r.pipe(res);
      },
    );
    up.setTimeout(PROXY_WAITS_MS, () => {
      if (!res.headersSent) {
        res.writeHead(504, { "content-type": "text/html" });
        res.end("<html><title>ERROR: The request could not be satisfied</title></html>");
      } else res.destroy();
      up.destroy();
    });
    up.on("error", () => {});
    req.pipe(up);
  });

const ask = () => llmJson<{ approach: string }>({ systemPrompt: "s", userPrompt: "q" });

beforeEach(async () => {
  vi.stubEnv("SUPABASE_URL", "http://db.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "k");
  vi.stubEnv("EARLY_HEADERS_AFTER_MS", "150");
  model.reply = { ok: true, result: { approach: "by region" } };
  model.calls = 0;
  const port = await listen(proxy(await listen(app())));
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    real(`http://127.0.0.1:${port}${url}`, init),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

describe("the AI Analyst behind CloudFront", () => {
  it("reads a reply that came in time", async () => {
    model.afterMs = 5;
    await expect(ask()).resolves.toEqual({ approach: "by region" });
  });

  it("reads a reply that took longer than the proxy waits", async () => {
    // The proxy asks for gzip on the browser's behalf, as CloudFront does: a
    // compressed answer would hold its keep-alive back until it was too late.
    model.afterMs = PROXY_WAITS_MS * 3;
    await expect(ask()).resolves.toEqual({ approach: "by region" });
    expect(model.calls).toBe(1);
  });

  it("says why a slow call failed, in the server's words", async () => {
    model.afterMs = PROXY_WAITS_MS * 2;
    model.reply = { ok: false, status: 504, error: "openai/o3 did not finish within 300s." };
    await expect(ask()).rejects.toThrow("openai/o3 did not finish within 300s.");
  });

  it("does not show a crash's own words", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    model.afterMs = PROXY_WAITS_MS * 2;
    model.reply = new Error("connect ECONNREFUSED 10.0.3.7:5432");
    await expect(ask()).rejects.toThrow("Something went wrong. Try again in a moment.");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("says the answer did not arrive when a proxy answered with its own page", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>504</html>", { status: 504 }));
    await expect(ask()).rejects.toThrow("The model's answer did not arrive (HTTP 504).");
  });
});

const later = (ms: number, res: () => Response) =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(res()), ms));

describe("a JSON answer's early headers", () => {
  it("leave an answer in time as it was, its status too", async () => {
    const res = await withEarlyJson(
      later(5, () => Response.json({ error: "slow down" }, { status: 429 })),
      { afterMs: 500 },
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("x-early-headers")).toBeNull();
    expect(await res.json()).toEqual({ error: "slow down" });
  });

  it("go before a late answer, which is still JSON with newlines in front", async () => {
    const res = await withEarlyJson(
      later(120, () => Response.json({ result: 1 })),
      { afterMs: 10, heartbeatMs: 20, headers: { "Access-Control-Allow-Origin": "*" } },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    expect(text).toMatch(/^\n{2,}\{/);
    expect(JSON.parse(text)).toEqual({ result: 1 });
  });

  it("keep a late failure's status and its other fields in the body", async () => {
    const res = await withEarlyJson(
      later(40, () => Response.json({ error: "not JSON", raw: "<p>" }, { status: 502 })),
      { afterMs: 5 },
    );
    expect(await res.json()).toEqual({ error: "not JSON", raw: "<p>", status: 502 });
  });

  it("stop when the reader leaves", async () => {
    const res = await withEarlyJson(
      later(60, () => Response.json({})),
      { afterMs: 5, heartbeatMs: 10 },
    );
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 80));
  });

  it("are sent well inside the 60 s most proxies wait", () => {
    expect(EARLY_JSON_AFTER_MS).toBeLessThanOrEqual(50_000);
  });
});

describe("the routes that wait on a model and answer with JSON", () => {
  it.each([
    "bi",
    "embed",
    "etl.generate",
    "kb/build-graph",
    "lakehouse.generate",
    "skills.generate",
  ])("/api/%s sends its headers early", (route) => {
    expect(readFileSync(`src/routes/api/${route}.ts`, "utf8")).toMatch(
      /POST: earlyJson\((corsHeaders|\{\}), async \(\{ request \}\) => \{/,
    );
  });

  // A late failure has no status to go by, so each reader looks at `error`.
  it.each([
    ["src/lib/biAgent.ts", "if (!resp.ok || !data.result) {"],
    ["src/lib/dataCatalog.ts", "if (!res.ok || j.error) throw"],
    ["src/lib/embedClient.ts", "if (!res.ok || body.error) throw"],
    ["src/routes/_authenticated/etl.tsx", "if (!res.ok || !out.code) throw"],
    ["src/routes/_authenticated/lakehouse.tsx", "if (!resp.ok || !out.sql) throw"],
    ["src/components/skills/SkillEditorDialog.tsx", "if (data.error) throw"],
    ["src/components/knowledge/KnowledgeGraphTab.tsx", "if (!res.ok || json.error) {"],
  ])("%s reads a failure that came under a 200", (file, check) => {
    expect(readFileSync(file, "utf8")).toContain(check);
  });
});
