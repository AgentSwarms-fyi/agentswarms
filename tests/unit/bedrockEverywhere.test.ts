// Amazon Bedrock as a provider like any other.
//
// ASKED FOR 2026-12-22, with the test team's second AWS report: on AWS the app
// has a role that may call Bedrock, so it should be connected from the first
// sign-in, and every picker should list what its region offers. Until then a
// Bedrock connection was added by hand by each person, chatted in text only,
// and was missing from every picker outside the agent form.
import { createHash, createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nobody has a connection of their own, unless a test adds one.
let credentialRows: Record<string, unknown>[] = [];
vi.mock("@/integrations/supabase/client.server", () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
    const rows = () => (table === "provider_credentials" ? credentialRows : []);
    q.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
    q.then = (ok: (v: unknown) => unknown) => ok({ data: rows(), error: null });
    return q;
  };
  return { supabaseAdmin: { from: query } };
});
vi.mock("@/utils/iam.server", () => ({
  resolveGrantedResourceIds: async () => new Set<string>(),
  getEffectiveModelRules: async () => null,
}));
vi.mock("@/utils/providers/crypto.server", () => ({
  openEnvelope: async () => ({ accessKeyId: "AKIAOWN", secretAccessKey: "own-secret" }),
}));
vi.mock("@/utils/secrets.server", () => ({
  resolveSecretRefsInObject: async (_u: string, o: unknown) => o,
}));
vi.mock("@/utils/audit.server", () => ({ auditEvent: () => {} }));
vi.mock("@/utils/aws/credentials.server", () => ({
  awsCredentialSource: () => "container",
  createAwsCredentialChain: () => ({
    source: "container",
    get: async () => ({
      accessKeyId: "ASIAROLE",
      secretAccessKey: "role-secret",
      sessionToken: "role-token",
      source: "container",
      expiresAt: null,
      identity: "the task role",
    }),
  }),
}));

import { modelReadsImages } from "@/lib/visionModels";
import { servedBy } from "@/utils/observability/recordGatewayUsage.server";
import { resolvePrice, setPriceCatalog } from "@/utils/observability/priceResolver";
import {
  bedrockInstanceRegion,
  forgetBedrockModels,
  listBedrockModels,
} from "@/utils/providers/adapters/bedrock.server";
import {
  adjustedRequest,
  bedrockModels,
  fromConverseResponse,
  toConverseRequest,
} from "@/utils/providers/bedrockConverse";
import { resolveOpenAICompatTransport } from "@/utils/providers/credentials.server";
import { modelUnavailable } from "@/utils/providers/defaultModel.server";
import { canCallModel, modelFetch } from "@/utils/providers/modelFetch.server";
import { isBiCompatProvider } from "@/utils/providers/modelChoice";

type Call = { url: string; headers: Record<string, string>; body: string; method: string };
let calls: Call[] = [];
let answers: (() => Response)[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  answers = [];
  credentialRows = [];
  forgetBedrockModels();
  vi.stubEnv("BEDROCK_USE_APP_ROLE", "true");
  vi.stubEnv("BEDROCK_REGION", "");
  vi.stubEnv("AWS_REGION", "ap-south-1");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body ?? ""),
      method: init?.method ?? "GET",
    });
    return (answers.shift() ?? (() => Response.json({})))();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

/** One AWS event-stream frame, checksums left zero: the reader does not use them. */
function frame(headers: Record<string, string>, payload: unknown): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, value] of Object.entries(headers)) {
    const n = enc.encode(name);
    const v = enc.encode(value);
    const b = new Uint8Array(1 + n.length + 3 + v.length);
    b[0] = n.length;
    b.set(n, 1);
    b[1 + n.length] = 7;
    new DataView(b.buffer).setUint16(2 + n.length, v.length, false);
    b.set(v, 4 + n.length);
    parts.push(b);
  }
  const headerBytes = parts.reduce((t, p) => t + p.length, 0);
  const body = enc.encode(JSON.stringify(payload));
  const out = new Uint8Array(12 + headerBytes + body.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  view.setUint32(4, headerBytes, false);
  let at = 12;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  out.set(body, at);
  return out;
}
const event = (type: string, payload: unknown) =>
  frame(
    { ":event-type": type, ":content-type": "application/json", ":message-type": "event" },
    payload,
  );

/** The frames as one body, cut into pieces that fall across frame edges. */
function streamed(frames: Uint8Array[], piece = 37): Response {
  const all = new Uint8Array(frames.reduce((t, f) => t + f.length, 0));
  let at = 0;
  for (const f of frames) {
    all.set(f, at);
    at += f.length;
  }
  return new Response(
    new ReadableStream({
      start(c) {
        for (let i = 0; i < all.length; i += piece) c.enqueue(all.slice(i, i + piece));
        c.close();
      },
    }),
  );
}

const events = (text: string) =>
  text
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
    .map((l) => JSON.parse(l.slice(6)));

describe("connected by the deployment", () => {
  it("is where the role is lent and a region is known, and nowhere else", () => {
    expect(bedrockInstanceRegion({ BEDROCK_USE_APP_ROLE: "true", AWS_REGION: "eu-west-1" })).toBe(
      "eu-west-1",
    );
    expect(
      bedrockInstanceRegion({
        BEDROCK_USE_APP_ROLE: "true",
        BEDROCK_REGION: "us-east-1",
        AWS_REGION: "eu-west-1",
      }),
    ).toBe("us-east-1");
    expect(bedrockInstanceRegion({ AWS_REGION: "eu-west-1" })).toBeNull();
    expect(bedrockInstanceRegion({ BEDROCK_USE_APP_ROLE: "true" })).toBeNull();
    // It goes into a host name, so it is a region or it is nothing.
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      bedrockInstanceRegion({ BEDROCK_USE_APP_ROLE: "true", BEDROCK_REGION: "x.evil.test#" }),
    ).toBeNull();
  });

  it("gives every account a connection, signed with the app's role", async () => {
    const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
    expect(canCallModel(t, "bedrock")).toBe(true);
    answers = [
      () =>
        Response.json({
          output: { message: { role: "assistant", content: [{ text: "Hello." }] } },
          stopReason: "end_turn",
          usage: { inputTokens: 11, outputTokens: 3, totalTokens: 14 },
        }),
    ];
    const res = await modelFetch(t!, {
      method: "POST",
      body: JSON.stringify({
        model: "apac.anthropic.claude-sonnet-4-5-20250929-v1:0",
        messages: [{ role: "user", content: "Hi" }],
      }),
    });
    expect(await res.json()).toMatchObject({
      choices: [{ message: { content: "Hello." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
    });
    expect(calls[0].url).toBe(
      "https://bedrock-runtime.ap-south-1.amazonaws.com/model/apac.anthropic.claude-sonnet-4-5-20250929-v1%3A0/converse",
    );
    expect(calls[0].headers.authorization).toContain("Credential=ASIAROLE/");
    expect(calls[0].headers["x-amz-security-token"]).toBe("role-token");
  });

  it("steps aside for a connection of the person's own", async () => {
    credentialRows = [
      {
        credentials: { ciphertext: "c", iv: "i" },
        config: { region: "us-west-2" },
        default_model: null,
        user_id: "u1",
      },
    ];
    const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
    await modelFetch(t!, { method: "POST", body: JSON.stringify({ model: "m", messages: [] }) });
    expect(calls[0].url).toContain("bedrock-runtime.us-west-2.");
    expect(calls[0].headers.authorization).toContain("Credential=AKIAOWN/");
  });

  it("is not there where the role is not lent", async () => {
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "");
    expect(await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" })).toBeNull();
    expect(await modelUnavailable("u1", { provider: "bedrock", model: "m" })).toMatchObject({
      reason: "not_configured",
    });
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "true");
    expect(await modelUnavailable("u1", { provider: "bedrock", model: "m" })).toBeNull();
  });

  it("counts as a provider dashboards, Sheets and the generators can use", () => {
    expect(isBiCompatProvider("bedrock")).toBe(true);
  });
});

// FOUND BY READING, before anyone met it: the adapter signed the path as it is
// sent, and AWS signs it encoded once more. Worked out here from AWS's own
// recipe with node's crypto, not with the app's signer.
it("signs a model id with a colon the way AWS checks it", async () => {
  const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
  await modelFetch(t!, {
    method: "POST",
    body: JSON.stringify({ model: "amazon.nova-lite-v1:0", messages: [] }),
  });
  const { headers, body } = calls[0];
  const date = headers["x-amz-date"];
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const mac = (k: string | Buffer, s: string) => createHmac("sha256", k).update(s).digest();
  const canonical = [
    "POST",
    "/model/amazon.nova-lite-v1%253A0/converse",
    "",
    "content-type:application/json",
    "host:bedrock-runtime.ap-south-1.amazonaws.com",
    `x-amz-date:${date}`,
    "x-amz-security-token:role-token",
    "",
    "content-type;host;x-amz-date;x-amz-security-token",
    sha(body),
  ].join("\n");
  const scope = `${date.slice(0, 8)}/ap-south-1/bedrock/aws4_request`;
  const key = ["ap-south-1", "bedrock", "aws4_request"].reduce(
    (k, part) => mac(k, part),
    mac("AWS4role-secret", date.slice(0, 8)),
  );
  const signature = mac(key, ["AWS4-HMAC-SHA256", date, scope, sha(canonical)].join("\n"));
  expect(headers.authorization).toContain(`Signature=${signature.toString("hex")}`);
});

describe("the request, in Bedrock's shape", () => {
  const tools = [
    {
      type: "function",
      function: {
        name: "kb_search",
        description: "Search",
        parameters: { type: "object", properties: { q: { type: "string" } } },
      },
    },
  ];
  const round = [
    { role: "system", content: "Be brief." },
    { role: "user", content: "Refund policy?" },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "t1",
          type: "function",
          function: { name: "kb_search", arguments: '{"q":"refund"}' },
        },
        { id: "t2", type: "function", function: { name: "kb_search", arguments: "not json" } },
      ],
    },
    { role: "tool", tool_call_id: "t1", content: "30 days" },
    { role: "tool", tool_call_id: "t2", content: "" },
  ];

  it("carries a tool round, both results in one message", () => {
    const r = toConverseRequest({ messages: round, tools, max_tokens: 500, temperature: 0.2 });
    expect(r.system).toEqual([{ text: "Be brief." }]);
    expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(r.messages[1].content).toEqual([
      { toolUse: { toolUseId: "t1", name: "kb_search", input: { q: "refund" } } },
      { toolUse: { toolUseId: "t2", name: "kb_search", input: {} } },
    ]);
    expect(r.messages[2].content).toEqual([
      { toolResult: { toolUseId: "t1", content: [{ text: "30 days" }] } },
      { toolResult: { toolUseId: "t2", content: [{ text: "(no output)" }] } },
    ]);
    expect(r.toolConfig?.tools[0].toolSpec.name).toBe("kb_search");
    expect(r.inferenceConfig).toEqual({ maxTokens: 500, temperature: 0.2 });
  });

  it("tells the round in words once no tools are offered, which Bedrock insists on", () => {
    const r = toConverseRequest({ messages: round });
    expect(r.toolConfig).toBeUndefined();
    expect(JSON.stringify(r.messages)).not.toMatch(/toolUse|toolResult/);
    expect(JSON.stringify(r.messages)).toContain("30 days");
  });

  it("sends an image's bytes, and a note for one that is a link", () => {
    const r = toConverseRequest({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What is this?" },
            { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
            { type: "image_url", image_url: { url: "https://example.com/a.png" } },
          ],
        },
      ],
    });
    expect(r.messages[0].content).toEqual([
      { text: "What is this?" },
      { image: { format: "jpeg", source: { bytes: "QUJD" } } },
      { text: "[An image was attached here; it was not sent to this model.]" },
    ]);
  });

  it("must begin with the person, and names a forced tool", () => {
    const r = toConverseRequest({
      messages: [{ role: "assistant", content: "Welcome!" }],
      tools,
      tool_choice: { type: "function", function: { name: "kb_search" } },
    });
    expect(r.messages[0].role).toBe("user");
    expect(r.toolConfig?.toolChoice).toEqual({ tool: { name: "kb_search" } });
  });
});

describe("the answer, in OpenAI's shape", () => {
  it("a tool call", () => {
    expect(
      fromConverseResponse(
        {
          output: {
            message: { content: [{ toolUse: { toolUseId: "t9", name: "calc", input: { x: 1 } } }] },
          },
          stopReason: "tool_use",
        },
        "m",
      ),
    ).toMatchObject({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: null,
            tool_calls: [{ id: "t9", function: { name: "calc", arguments: '{"x":1}' } }],
          },
        },
      ],
    });
  });

  it("a stream, cut anywhere: words, a tool call, the token count", async () => {
    answers = [
      () =>
        streamed([
          event("messageStart", { role: "assistant" }),
          event("contentBlockDelta", { contentBlockIndex: 0, delta: { text: "Prüfung: " } }),
          event("contentBlockDelta", { contentBlockIndex: 0, delta: { text: "30 days" } }),
          event("contentBlockStop", { contentBlockIndex: 0 }),
          event("contentBlockStart", {
            contentBlockIndex: 1,
            start: { toolUse: { toolUseId: "t1", name: "ask_user" } },
          }),
          event("contentBlockDelta", {
            contentBlockIndex: 1,
            delta: { toolUse: { input: '{"q":' } },
          }),
          event("contentBlockDelta", { contentBlockIndex: 1, delta: { toolUse: { input: "1}" } } }),
          event("messageStop", { stopReason: "tool_use" }),
          event("metadata", {
            usage: { inputTokens: 5, cacheReadInputTokens: 20, outputTokens: 7, totalTokens: 32 },
          }),
        ]),
    ];
    const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
    const res = await modelFetch(t!, {
      method: "POST",
      body: JSON.stringify({
        model: "m",
        stream: true,
        messages: [{ role: "user", content: "?" }],
      }),
    });
    expect(calls[0].url).toMatch(/\/converse-stream$/);
    const text = await res.text();
    const got = events(text);
    expect(got.map((e) => e.choices[0]?.delta?.content ?? "").join("")).toBe("Prüfung: 30 days");
    const calls_ = got.flatMap((e) => e.choices[0]?.delta?.tool_calls ?? []);
    expect(calls_[0]).toMatchObject({ index: 0, id: "t1", function: { name: "ask_user" } });
    expect(
      calls_.map((c: { function: { arguments: string } }) => c.function.arguments).join(""),
    ).toBe('{"q":1}');
    expect(got.at(-1).usage).toEqual({
      prompt_tokens: 25,
      completion_tokens: 7,
      total_tokens: 32,
    });
    expect(text.trim().endsWith("data: [DONE]")).toBe(true);
  });

  it("a model that fails after it began fails the read, and does not end the answer as if whole", async () => {
    answers = [
      () =>
        streamed([
          event("contentBlockDelta", { contentBlockIndex: 0, delta: { text: "Half" } }),
          frame(
            { ":exception-type": "throttlingException", ":message-type": "exception" },
            { message: "Too many tokens, please wait" },
          ),
        ]),
    ];
    const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
    const res = await modelFetch(t!, {
      method: "POST",
      body: JSON.stringify({ model: "m", stream: true, messages: [] }),
    });
    await expect(res.text()).rejects.toThrow(/Too many tokens/);
  });
});

describe("a model that refuses a setting is asked again without it", () => {
  const ask = async (body: Record<string, unknown>) => {
    const t = await resolveOpenAICompatTransport({ userId: "u1", provider: "bedrock" });
    return modelFetch(t!, { method: "POST", body: JSON.stringify({ model: "m", ...body }) });
  };
  const refuse = (message: string) => () => Response.json({ message }, { status: 400 });
  const ok = () => Response.json({ output: { message: { content: [{ text: "ok" }] } } });

  it("its own most tokens, then the temperature", async () => {
    answers = [
      refuse(
        "The maximum tokens you requested exceeds the model limit of 4096. Try again with a maximum tokens value that is lower than 4096.",
      ),
      refuse("`temperature` is deprecated for this model."),
      ok,
    ];
    const res = await ask({ messages: [{ role: "user", content: "Hi" }], temperature: 0.7 });
    expect(res.status).toBe(200);
    expect(calls.map((c) => JSON.parse(c.body).inferenceConfig)).toEqual([
      { maxTokens: 8192, temperature: 0.7 },
      { maxTokens: 4096, temperature: 0.7 },
      { maxTokens: 4096 },
    ]);
  });

  it("system text goes in front of the first message", () => {
    const next = adjustedRequest(
      toConverseRequest({
        messages: [
          { role: "system", content: "Be brief." },
          { role: "user", content: "Hi" },
        ],
      }),
      "This model doesn't support system messages. Try again without system messages.",
    );
    expect(next?.system).toBeUndefined();
    expect(next?.messages[0].content).toEqual([{ text: "Be brief." }, { text: "Hi" }]);
  });

  it("anything else comes back once, with Bedrock's own status and words", async () => {
    answers = [refuse("This model doesn't support tool use.")];
    const res = await ask({ messages: [{ role: "user", content: "Hi" }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { message: "This model doesn't support tool use.", type: "bedrock_error" },
    });
    expect(calls).toHaveLength(1);
  });
});

describe("the models a region offers", () => {
  const model = (modelId: string, over: Record<string, unknown> = {}) => ({
    modelId,
    modelName: modelId.split(".")[1],
    providerName: "Amazon",
    inputModalities: ["TEXT"],
    outputModalities: ["TEXT"],
    inferenceTypesSupported: ["ON_DEMAND"],
    modelLifecycle: { status: "ACTIVE" },
    ...over,
  });
  const foundation = {
    modelSummaries: [
      model("amazon.nova-lite-v1:0", {
        modelName: "Nova Lite",
        inputModalities: ["TEXT", "IMAGE"],
      }),
      model("anthropic.claude-sonnet-5-5", {
        modelName: "Claude Sonnet 5.5",
        providerName: "Anthropic",
        inputModalities: ["TEXT", "IMAGE"],
        inferenceTypesSupported: ["INFERENCE_PROFILE"],
      }),
      model("amazon.titan-old", { modelLifecycle: { status: "LEGACY" } }),
      model("amazon.titan-embed-text-v2:0", { outputModalities: ["EMBEDDING"] }),
      model("amazon.nova-pro-v1:0:300k", { inferenceTypesSupported: ["PROVISIONED"] }),
    ],
  };
  const profile = (id: string, base: string, name: string, status = "ACTIVE") => ({
    inferenceProfileId: id,
    inferenceProfileName: name,
    status,
    models: [{ modelArn: `arn:aws:bedrock:ap-south-1::foundation-model/${base}` }],
  });

  it("lists what can be called there, and nothing that would be refused", () => {
    const got = bedrockModels(foundation, [
      profile("apac.anthropic.claude-sonnet-5-5", "anthropic.claude-sonnet-5-5", "APAC Sonnet 5.5"),
      profile("global.anthropic.claude-sonnet-5-5", "elsewhere.only", "Global Sonnet 5.5"),
      profile("apac.gone", "amazon.titan-old", "Gone"),
    ]);
    expect(got).toEqual([
      { id: "amazon.nova-lite-v1:0", name: "Amazon Nova Lite", readsImages: true },
      { id: "apac.anthropic.claude-sonnet-5-5", name: "APAC Sonnet 5.5", readsImages: true },
      { id: "global.anthropic.claude-sonnet-5-5", name: "Global Sonnet 5.5", readsImages: true },
    ]);
  });

  it("asks the region once, every page, and still lists without the second permission", async () => {
    const conn = { creds: {}, config: { region: "ap-south-1" } };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push({ url, headers: {}, body: "", method: "GET" });
      if (url.includes("/foundation-models")) return Response.json(foundation);
      if (!url.includes("nextToken"))
        return Response.json({ inferenceProfileSummaries: [], nextToken: "p 2" });
      return Response.json({
        inferenceProfileSummaries: [
          profile("apac.anthropic.claude-sonnet-5-5", "anthropic.claude-sonnet-5-5", "APAC"),
        ],
      });
    }) as typeof fetch;
    const first = await listBedrockModels(conn);
    expect(first.map((m) => m.id)).toContain("apac.anthropic.claude-sonnet-5-5");
    expect(calls.every((c) => c.url.startsWith("https://bedrock.ap-south-1.amazonaws.com/"))).toBe(
      true,
    );
    const asked = calls.length;
    await listBedrockModels(conn);
    expect(calls).toHaveLength(asked);

    forgetBedrockModels();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes("/foundation-models")
        ? Response.json(foundation)
        : Response.json({ message: "not authorized" }, { status: 403 })) as typeof fetch;
    expect((await listBedrockModels(conn)).map((m) => m.id)).toEqual(["amazon.nova-lite-v1:0"]);
  });

  it("knows which read images by name, when the region was not asked", () => {
    expect(modelReadsImages("bedrock", "apac.anthropic.claude-sonnet-5-5")).toBe(true);
    expect(modelReadsImages("bedrock", "amazon.nova-micro-v1:0")).toBe(false);
    expect(modelReadsImages("bedrock", "meta.llama3-1-70b-instruct-v1:0")).toBeNull();
  });
});

// FOUND WHILE CONNECTING IT: a call was recorded as OpenRouter's unless the
// caller said otherwise, and most did not. OpenRouter's prices know no Bedrock
// model, so it cost nothing on paper and the monthly budget never saw it.
describe("what a call cost", () => {
  it("goes under the provider its model names", () => {
    expect(servedBy("bedrock/apac.anthropic.claude-sonnet-5-5")).toEqual({
      provider: "bedrock",
      model: "apac.anthropic.claude-sonnet-5-5",
    });
    expect(servedBy("openrouter/google/gemini-3.5-flash")).toEqual({
      provider: "openrouter",
      model: "google/gemini-3.5-flash",
    });
    // OpenRouter's own names stay whole.
    for (const m of ["openai/gpt-4o-mini", "openrouter/free", "anthropic/claude-haiku-5-5"])
      expect(servedBy(m), m).toEqual({ provider: "openrouter", model: m });
    expect(servedBy("gpt-4o", "openai")).toEqual({ provider: "openai", model: "gpt-4o" });
  });

  it("prices a profile as the model behind it, unless it has a price of its own", () => {
    const at = (model: string) => resolvePrice({ provider: "bedrock", model, kind: "text" })?.in;
    setPriceCatalog({
      "bedrock:anthropic.claude-sonnet-5-5": { in: 2, out: 10 },
      "bedrock:apac.anthropic.claude-sonnet-5-5": { in: 3, out: 15 },
    });
    try {
      expect(at("apac.anthropic.claude-sonnet-5-5")).toBe(3);
      expect(at("global.anthropic.claude-sonnet-5-5")).toBe(2);
      expect(at("global.anthropic.claude-nobody-priced")).toBeUndefined();
    } finally {
      setPriceCatalog({});
    }
  });
});
