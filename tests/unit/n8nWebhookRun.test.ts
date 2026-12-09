// R673: the n8n tool starts a workflow through its Webhook trigger.
//
// FOUND IN R669, reading the n8n section of the Integrations guide against
// the tool: runN8nWorkflow POSTed to /api/v1/workflows/{id}/execute, which
// n8n's public API does not have, so every run an agent asked for came back
// as n8n's 404. The API's /run replays saved run data and takes no input; a
// caller outside n8n starts a workflow through its Webhook trigger, at
// <instance>/webhook/<path>, while the workflow is active.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/providers/integrationConfig.server", () => ({
  resolveIntegrationConfig: async () => ({
    instance_url: "https://n8n.example.com/",
    webhook_token: "api-key-673",
    auth_type: "header",
  }),
}));

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const calls: Call[] = [];
let answer: (url: string) => Response;

vi.mock("@/utils/ssrfGuard.server", async (orig) => ({
  ...(await orig<typeof import("@/utils/ssrfGuard.server")>()),
  safeFetch: async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: init.body,
    });
    return answer(url);
  },
}));

import {
  planN8nWebhookRun,
  webhookMethods,
  workflowFromApi,
  type N8nWorkflow,
} from "@/utils/n8nWebhookRun";
import { runN8nWorkflow, type AgentToolContext } from "@/utils/tools/registry.server";

const BASE = "https://n8n.example.com";
const hook = (parameters: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: "Webhook",
  type: "n8n-nodes-base.webhook",
  webhookId: "wh-1",
  parameters,
  ...extra,
});
const wf = (nodes: unknown[], extra: Partial<N8nWorkflow> = {}): N8nWorkflow => ({
  id: "w1",
  name: "Send digest",
  active: true,
  nodes: nodes as N8nWorkflow["nodes"],
  ...extra,
});

describe("which request starts a workflow", () => {
  it("POSTs the input as JSON to <instance>/webhook/<path>", () => {
    const plan = planN8nWebhookRun(
      BASE + "/",
      wf([hook({ httpMethod: "POST", path: "/digest/" })]),
      {
        to: "ops",
      },
    );
    expect(plan).toMatchObject({
      ok: true,
      method: "POST",
      url: "https://n8n.example.com/webhook/digest",
      body: '{"to":"ops"}',
      waitsForResult: false,
      nodeName: "Webhook",
      workflowName: "Send digest",
    });
  });

  it("reads n8n's defaults: GET for one method, GET and POST for several", () => {
    expect(webhookMethods({})).toEqual(["GET"]);
    expect(webhookMethods({ httpMethod: "put" })).toEqual(["PUT"]);
    expect(webhookMethods({ multipleMethods: true })).toEqual(["GET", "POST"]);
    expect(webhookMethods({ multipleMethods: true, httpMethod: ["DELETE", "PATCH"] })).toEqual([
      "DELETE",
      "PATCH",
    ]);
  });

  it("sends a GET webhook its input as query parameters", () => {
    const plan = planN8nWebhookRun(BASE, wf([hook({ path: "a b/c" })]), {
      q: "x y",
      n: 3,
      o: { k: 1 },
    });
    expect(plan).toMatchObject({
      ok: true,
      method: "GET",
      url: "https://n8n.example.com/webhook/a%20b/c?q=x+y&n=3&o=%7B%22k%22%3A1%7D",
    });
    expect((plan as { body?: string }).body).toBeUndefined();
  });

  it("prefers a trigger that takes a body, and skips a disabled one", () => {
    const plan = planN8nWebhookRun(
      BASE,
      wf([
        hook({ path: "get-one" }, { name: "Get" }),
        hook({ httpMethod: "POST", path: "off" }, { name: "Off", disabled: true }),
        hook({ multipleMethods: true, path: "both" }, { name: "Both" }),
      ]),
      {},
    );
    expect(plan).toMatchObject({ ok: true, method: "POST", nodeName: "Both" });
  });

  it("reads the published version, which is what a live webhook runs", () => {
    const plan = planN8nWebhookRun(
      BASE,
      wf([hook({ httpMethod: "POST", path: "draft" })], {
        activeVersion: {
          nodes: [hook({ httpMethod: "POST", path: "live" })] as N8nWorkflow["nodes"],
        },
      }),
      {},
    );
    expect(plan).toMatchObject({ ok: true, url: "https://n8n.example.com/webhook/live" });
  });

  it("waits for a result only when the trigger answers at the end", () => {
    const at = (responseMode?: string) =>
      (
        planN8nWebhookRun(
          BASE,
          wf([hook({ httpMethod: "POST", path: "p", responseMode })]),
          {},
        ) as {
          waitsForResult: boolean;
        }
      ).waitsForResult;
    expect(at(undefined)).toBe(false);
    expect(at("onReceived")).toBe(false);
    expect(at("lastNode")).toBe(true);
    expect(at("responseNode")).toBe(true);
  });
});

describe("why a workflow cannot be started, in words", () => {
  const why = (w: N8nWorkflow) => {
    const plan = planN8nWebhookRun(BASE, w, {});
    expect(plan.ok).toBe(false);
    return (plan as { error: string }).error;
  };

  it("an inactive workflow", () => {
    expect(why(wf([hook({ path: "p" })], { active: false }))).toMatch(
      /^Workflow 'Send digest' is not active in n8n, so its webhook is not live\. Publish/,
    );
  });

  it("no Webhook trigger", () => {
    expect(why(wf([{ name: "Cron", type: "n8n-nodes-base.scheduleTrigger" }]))).toMatch(
      /has no Webhook trigger.*Add a Webhook node as its trigger \(HTTP method POST\)/,
    );
  });

  it("a trigger that asks for credentials the connection does not hold", () => {
    expect(
      why(wf([hook({ httpMethod: "POST", path: "p", authentication: "headerAuth" })])),
    ).toMatch(
      /asks callers for Header Auth authentication, which this n8n connection cannot supply/,
    );
  });

  it("a path with route parameters, or none", () => {
    expect(why(wf([hook({ httpMethod: "POST", path: "orders/:id" })]))).toMatch(
      /route parameters in its path \(orders\/:id\)/,
    );
    expect(why(wf([hook({ httpMethod: "POST", path: "  " })]))).toMatch(/has no Path/);
  });

  it("a trigger that only listens for methods with no body or query", () => {
    expect(why(wf([hook({ httpMethod: "DELETE", path: "p" })]))).toMatch(
      /listens for DELETE only, which cannot carry the input/,
    );
  });
});

describe("the workflow as the API returns it", () => {
  it("bare or wrapped in data", () => {
    expect(workflowFromApi({ id: "1", active: true, nodes: [] })).toMatchObject({ id: "1" });
    expect(workflowFromApi({ data: { id: "2", nodes: [] } })).toMatchObject({ id: "2" });
    expect(workflowFromApi("nope")).toBeNull();
    expect(workflowFromApi({ message: "x" })).toBeNull();
  });
});

/** An n8n_integrations row for the caller, through the PostgREST-shaped builder. */
function ctx(): AgentToolContext {
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: () => Promise.resolve({ data: { config: {}, is_active: true }, error: null }),
  };
  return { userId: "u1", sb: { from: () => builder } } as unknown as AgentToolContext;
}

describe("the tool, driven", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("reads the workflow with the API key, then calls its webhook without it", async () => {
    answer = (url) =>
      url.includes("/api/v1/")
        ? Response.json({
            id: "w1",
            name: "Send digest",
            active: true,
            nodes: [hook({ httpMethod: "POST", path: "digest" })],
          })
        : Response.json({ message: "Workflow was started" });
    const out = JSON.parse(
      await runN8nWorkflow(ctx(), { workflow_id: "w1", input: { to: "ops" } }),
    );
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://n8n.example.com/api/v1/workflows/w1",
      "POST https://n8n.example.com/webhook/digest",
    ]);
    expect(calls.some((c) => c.url.endsWith("/execute"))).toBe(false);
    expect(calls[0].headers["X-N8N-API-KEY"]).toBe("api-key-673");
    expect(calls[1].headers["X-N8N-API-KEY"]).toBeUndefined();
    expect(calls[1].headers.Authorization).toBeUndefined();
    expect(calls[1].body).toBe('{"to":"ops"}');
    expect(out).toMatchObject({
      ok: true,
      workflow: "Send digest",
      started_via: 'POST to its Webhook trigger "Webhook"',
      response: { message: "Workflow was started" },
      note: "The webhook answers as soon as the workflow starts, so this is not the workflow's result.",
    });
  });

  it("says why when the workflow cannot be started, without calling a webhook", async () => {
    answer = () => Response.json({ id: "w1", name: "Send digest", active: false, nodes: [] });
    const out = JSON.parse(await runN8nWorkflow(ctx(), { workflow_id: "w1" }));
    expect(out.error).toMatch(/is not active in n8n/);
    expect(calls).toHaveLength(1);
  });

  it("explains n8n's 404 from a webhook that is not live", async () => {
    answer = (url) =>
      url.includes("/api/v1/")
        ? Response.json({
            id: "w1",
            name: "Send digest",
            active: true,
            nodes: [hook({ httpMethod: "POST", path: "d" })],
          })
        : new Response(
            '{"code":404,"message":"The requested webhook \\"POST d\\" is not registered."}',
            {
              status: 404,
            },
          );
    const out = JSON.parse(await runN8nWorkflow(ctx(), { workflow_id: "w1" }));
    expect(out.error).toMatch(/^n8n 404 from the webhook of 'Send digest': .*is not registered/);
    expect(out.error).toMatch(/check that the workflow is published/);
  });

  it("passes on a workflow that n8n does not know", async () => {
    answer = () => new Response('{"message":"Not Found"}', { status: 404 });
    const out = JSON.parse(await runN8nWorkflow(ctx(), { workflow_id: "nope" }));
    expect(out.error).toBe(`n8n 404 reading workflow 'nope': {"message":"Not Found"}`);
  });

  it("keeps an agent to its allowed ids before calling n8n at all", async () => {
    const out = JSON.parse(await runN8nWorkflow(ctx(), { workflow_id: "w9" }, ["w1"]));
    expect(out.error).toMatch(/not in this agent's allow-list/);
    expect(calls).toHaveLength(0);
  });
});

describe("the source", () => {
  it("no longer names an endpoint n8n does not have", () => {
    const src = readFileSync("src/utils/tools/registry.server.ts", "utf8");
    expect(src).not.toMatch(/\/workflows\/\$\{encodeURIComponent\(id\)\}\/execute/);
    expect(src).toContain("planN8nWebhookRun(cfg.baseUrl, wf, args.input ?? {})");
  });
});
