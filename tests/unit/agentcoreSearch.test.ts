// Web search through Bedrock AgentCore, the default on an AWS deployment, with
// Firecrawl and Tavily behind it. No AWS account here: the request is held to
// the contract in AWS's API reference (read 2026-12-20), and the answers are
// the shapes it documents.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AwsCredentialChain } from "@/utils/aws/credentials.server";

const asked: { url: string; init: RequestInit }[] = [];
let answer: (n: number) => Response = () => Response.json({ results: [] });
vi.mock("@/utils/ssrfGuard.server", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  providerFetch: vi.fn(async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return answer(asked.length);
  }),
}));
vi.mock("@/utils/providers/integrationConfig.server", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  resolveIntegrationConfig: async (_u: string, _t: string, c: Record<string, unknown>) => c,
}));

const { AGENTCORE_SEARCH_REGIONS, agentcoreSearch, agentcoreSearchRegion, searchQueryOf } =
  await import("@/utils/tools/agentcoreSearch.server");
const { runWebSearch, webSearchIsSetUp } = await import("@/utils/tools/registry.server");

const credentials = {
  get: async () => ({ accessKeyId: "AKIDEXAMPLE", secretAccessKey: "x", sessionToken: "t" }),
} as unknown as AwsCredentialChain;
const found = {
  results: [
    {
      text: "The quick summary.",
      url: "https://example.com/a",
      title: "A page",
      publishedAt: "2026-01-15T17:00:00Z",
    },
    { text: "No link with this one." },
  ],
};

beforeEach(() => {
  asked.length = 0;
  answer = () => Response.json(found);
});

describe("the call", () => {
  it("is the one AWS documents, signed for its service in the region named", async () => {
    const r = await agentcoreSearch("wheat prices", 5, "eu-west-1", { credentials });
    expect(asked[0].url).toBe(
      "https://bedrock-agentcore.eu-west-1.amazonaws.com/web-search/web-search.v1/invoke",
    );
    expect(asked[0].init.method).toBe("POST");
    expect(JSON.parse(asked[0].init.body as string)).toEqual({
      searchQuery: "wheat prices",
      maxResults: 5,
    });
    const h = asked[0].init.headers as Record<string, string>;
    const auth = h.authorization ?? h.Authorization;
    expect(auth).toMatch(
      /Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/bedrock-agentcore\/aws4_request/,
    );
    expect(h["x-amz-security-token"]).toBe("t");
    expect(r).toEqual({
      ok: true,
      results: [
        {
          title: "A page",
          url: "https://example.com/a",
          snippet: "The quick summary.",
          published: "2026-01-15T17:00:00Z",
        },
        { title: null, url: null, snippet: "No link with this one.", published: null },
      ],
    });
  });

  it("asks for no more than the API takes", async () => {
    const long = `${"word ".repeat(60)}end`;
    expect(searchQueryOf(long).length).toBeLessThanOrEqual(200);
    expect(searchQueryOf(long).endsWith("word")).toBe(true);
    expect(searchQueryOf("  two\n words ")).toBe("two words");
    await agentcoreSearch("q", 99, "us-east-1", { credentials });
    expect(JSON.parse(asked[0].init.body as string).maxResults).toBe(10);
  });

  it("waits once where AWS asks it to, and not for longer than a person would", async () => {
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    answer = (n) =>
      n === 1 ? Response.json({ retryAfterSeconds: 2 }, { status: 503 }) : Response.json(found);
    expect((await agentcoreSearch("q", 5, "us-east-1", { credentials, wait })).ok).toBe(true);
    expect(waits).toEqual([2000]);
    asked.length = 0;
    answer = () => Response.json({ retryAfterSeconds: 60 }, { status: 503 });
    expect((await agentcoreSearch("q", 5, "us-east-1", { credentials, wait })).ok).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it("says what is wrong in words an administrator can act on", async () => {
    const said = async (status: number, body: unknown = {}) => {
      answer = () => Response.json(body, { status });
      const r = await agentcoreSearch("q", 5, "us-east-1", { credentials, wait: async () => {} });
      return r.ok ? "" : r.error;
    };
    expect(await said(403)).toContain(
      "bedrock-agentcore:InvokeWebSearch on arn:aws:bedrock-agentcore:us-east-1:aws:tool/web-search.v1",
    );
    expect(await said(404)).toMatch(/no web search in us-east-1.*AGENTCORE_SEARCH_REGION/);
    expect(await said(429)).toMatch(/limiting/);
    expect(await said(400, { message: "searchQuery is too long" })).toContain(
      "searchQuery is too long",
    );
  });
});

describe("where it is on", () => {
  it("only where a region is named, and never one made up", () => {
    expect(agentcoreSearchRegion({})).toBeNull();
    expect(agentcoreSearchRegion({ AGENTCORE_SEARCH_REGION: " " })).toBeNull();
    expect(agentcoreSearchRegion({ AGENTCORE_SEARCH_REGION: "eu-west-1" })).toBe("eu-west-1");
    expect(() => agentcoreSearchRegion({ AGENTCORE_SEARCH_REGION: "evil.example/" })).toThrow();
    expect(AGENTCORE_SEARCH_REGIONS).not.toContain("eu-west-2");
  });
});

describe("the order of the app's providers", () => {
  type Saved = Partial<Record<"firecrawl" | "tavily", { api_key: string; use_first?: boolean }>>;
  const ctx = (saved: Saved) =>
    ({
      userId: "u",
      sb: {
        from: () => {
          let type = "";
          const q: Record<string, unknown> = {
            maybeSingle: async () => {
              const config = saved[type as keyof Saved];
              return { data: config ? { config, is_active: true } : null, error: null };
            },
          };
          for (const m of ["select", "eq", "limit"])
            q[m] = (c?: string, v?: string) => {
              if (c === "type") type = v ?? "";
              return q;
            };
          return q;
        },
      },
    }) as never;
  let called: string[] = [];
  const was = { ...process.env };

  beforeEach(() => {
    called = [];
    delete process.env.FIRECRAWL_API_KEY;
    process.env.AGENTCORE_SEARCH_REGION = "us-east-1";
    process.env.AWS_ACCESS_KEY_ID = "AKIDEXAMPLE";
    process.env.AWS_SECRET_ACCESS_KEY = "x";
    vi.stubGlobal("fetch", async (u: string | URL) => {
      const url = String(u);
      called.push(new URL(url).host);
      if (url.includes("firecrawl"))
        return Response.json({ data: { web: [{ url: "https://f.example", title: "F" }] } });
      if (url.includes("tavily"))
        return Response.json({ results: [{ url: "https://t.example", title: "T" }] });
      return Response.json({ AbstractText: "", RelatedTopics: [] });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...was };
  });
  const provider = async (saved: Saved) =>
    (JSON.parse(await runWebSearch(ctx(saved), { query: "q" })) as { provider: string }).provider;

  it("is AgentCore first on AWS, with nothing of anybody's asked", async () => {
    expect(await provider({ firecrawl: { api_key: "fc" }, tavily: { api_key: "tv" } })).toBe(
      "bedrock-agentcore",
    );
    expect(called).toEqual([]);
    expect(await webSearchIsSetUp(ctx({}), undefined)).toBe(true);
  });

  it("is the one a person asked to be used first", async () => {
    expect(await provider({ tavily: { api_key: "tv", use_first: true } })).toBe("tavily");
    expect(asked).toEqual([]);
  });

  it("hands over when AgentCore refuses, and says why when nothing else is set up", async () => {
    answer = () => Response.json({}, { status: 403 });
    expect(await provider({ firecrawl: { api_key: "fc" } })).toBe("firecrawl");
    const alone = await runWebSearch(ctx({}), { query: "q" });
    expect(alone).toContain("InvokeWebSearch");
    // Not an encyclopedia entry in its place.
    expect(called).not.toContain("api.duckduckgo.com");
  });

  it("off AWS is Firecrawl, then Tavily, then the built-in lookup, as before", async () => {
    delete process.env.AGENTCORE_SEARCH_REGION;
    expect(await provider({ firecrawl: { api_key: "fc" }, tavily: { api_key: "tv" } })).toBe(
      "firecrawl",
    );
    expect(await provider({ tavily: { api_key: "tv" } })).toBe("tavily");
    expect(await provider({})).toBe("duckduckgo");
    expect(await webSearchIsSetUp(ctx({ tavily: { api_key: "tv" } }), undefined)).toBe(true);
    expect(await webSearchIsSetUp(ctx({}), undefined)).toBe(false);
  });
});

describe("the AWS deployments", () => {
  const tf = (f: string) => readFileSync(`deploy/aws/terraform/${f}`, "utf8");

  it("turn it on in the regions the app knows, and nowhere else by themselves", () => {
    const mod = tf("modules/web-search/main.tf");
    const offered = [...mod.match(/offered\s*=\s*\[([^\]]+)\]/)![1].matchAll(/"([a-z0-9-]+)"/g)];
    expect(offered.map((m) => m[1])).toEqual([...AGENTCORE_SEARCH_REGIONS]);
    expect(mod).toMatch(/contains\(local\.offered, var\.region\) \? var\.region : ""/);
    for (const root of ["ecs", "vm", "eks"])
      expect(tf(`${root}/variables.tf`), root).toMatch(
        /variable "web_search_region"[\s\S]{0,700}default\s+= "auto"/,
      );
  });

  it("let the role do that one thing, in that one region", () => {
    for (const f of ["modules/app-ecs/main.tf", "modules/app-vm/main.tf", "eks/main.tf"]) {
      const src = tf(f);
      expect(src, f).toContain("bedrock-agentcore:InvokeWebSearch");
      expect(src, f).toMatch(/arn:aws:bedrock-agentcore:\$\{[a-z_.]+\}:aws:tool\/web-search\.v1/);
      expect(src, f).toContain("AGENTCORE_SEARCH_REGION");
      expect(src, f).not.toContain("bedrock-agentcore:*");
    }
  });
});

describe("Tavily under Integrations", () => {
  it("is a type the database takes, one for each person", () => {
    const sql = readFileSync("supabase/migrations/20270108000000_tavily_integration.sql", "utf8");
    const types = sql.match(/CHECK \(type IN \(([^)]+)\)/)![1];
    // Every type the last migration allowed, and this one.
    const before = readFileSync(
      "supabase/migrations/20261203000000_kubeflow_pipelines.sql",
      "utf8",
    ).match(/CHECK \(type IN \(([^)]+)\)/)![1];
    for (const t of before.match(/'[a-z0-9_]+'/g)!) expect(types).toContain(t);
    expect(types).toContain("'tavily'");
    expect(sql).toMatch(/CREATE UNIQUE INDEX[\s\S]+\(user_id\)\s+WHERE type = 'tavily'/);
  });
});
