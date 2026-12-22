// Amazon Bedrock, called as itself: Converse requests signed with SigV4.
//
// The rest of the app speaks OpenAI Chat Completions, and so does this file
// to it: bedrockCompletions takes such a request and answers in that shape,
// streamed or whole, with tools, images and token counts
// (../bedrockConverse.ts has the translation). A Bedrock connection is then a
// provider like any other, not one that can only chat.
import {
  createAwsCredentialChain,
  type AwsCredentialChain,
} from "@/utils/aws/credentials.server";
import { signAwsRequest } from "@/utils/aws/sigv4";

import {
  adjustedRequest,
  bedrockModels,
  chunkMaker,
  fromConverseResponse,
  readFrames,
  toConverseRequest,
  type BedrockModel,
  type ConverseRequest,
} from "../bedrockConverse";
import type { BedrockConfig, BedrockCreds, RichChatMessage } from "../types";
import { providerFetch } from "@/utils/ssrfGuard.server";
import { providerOrigin } from "../privateEndpoint";
import { cloudRegion } from "../cloudRegion";
import { recordOf } from "@/lib/jsonRecord";

const SERVICE = "bedrock";

/**
 * SigV4-sign a JSON POST. `service` defaults to Bedrock's signing name.
 *
 * FOUND WITH THE TEST TEAM'S REPORT: this file had a signer of its own, which
 * signed the path as it is sent. AWS signs it encoded once more, so a model id
 * with a colon in it, as most have ("…-v1:0"), was refused with "The request
 * signature we calculated does not match". The shared signer, checked against
 * AWS's own test suite, does both.
 */
export async function signRequest(opts: {
  /** SigV4 service name, e.g. "aws-external-anthropic". */
  service?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  method: string;
  host: string;
  path: string;
  body: string;
}): Promise<Record<string, string>> {
  const { authorization, ...headers } = await signAwsRequest({
    service: opts.service ?? SERVICE,
    region: opts.region,
    credentials: {
      accessKeyId: opts.accessKeyId,
      secretAccessKey: opts.secretAccessKey,
      sessionToken: opts.sessionToken,
    },
    method: opts.method,
    url: `https://${opts.host}${opts.path}`,
    headers: { "content-type": "application/json" },
    body: opts.body,
  });
  return { ...headers, Authorization: authorization };
}

/**
 * Whether a Bedrock connection may be saved without keys and sign with the
 * app's own role (an ECS task role, EKS Pod Identity, an instance profile).
 *
 * Off unless the operator says so: the app's own identity is otherwise never
 * used for a connection somebody configures (aws/credentials.server.ts), and
 * with this on, anyone who may add one spends on the deployment's account.
 */
export function bedrockAppRoleAllowed(env: Record<string, string | undefined> = process.env) {
  return /^(1|true|yes)$/i.test(env.BEDROCK_USE_APP_ROLE?.trim() ?? "");
}

const roleChains = new Map<string, AwsCredentialChain>();

/** The connection's own keys, or the app's role where that is allowed. */
export async function bedrockSigningKeys(
  creds: BedrockCreds,
  region: string,
  chainFor: (region: string) => AwsCredentialChain = (r) => {
    const have = roleChains.get(r) ?? createAwsCredentialChain({ region: r });
    roleChains.set(r, have);
    return have;
  },
): Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }> {
  const { accessKeyId, secretAccessKey, sessionToken } = creds;
  if (accessKeyId && secretAccessKey) return { accessKeyId, secretAccessKey, sessionToken };
  // Asked at call time too: turning the setting off stops saved connections.
  if (!bedrockAppRoleAllowed())
    throw new Error(
      "This Bedrock connection has no access keys, and this deployment does not let connections use its own AWS role. Add keys under Integrations.",
    );
  const role = await chainFor(region).get();
  return {
    accessKeyId: role.accessKeyId,
    secretAccessKey: role.secretAccessKey,
    sessionToken: role.sessionToken,
  };
}

/**
 * The region the deployment's own Bedrock connection is in, or null where it
 * has none: the role is not lent (BEDROCK_USE_APP_ROLE), or nothing says which
 * region. On the AWS deploys both are set, so every account has Bedrock
 * connected from the first sign-in.
 */
export function bedrockInstanceRegion(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!bedrockAppRoleAllowed(env)) return null;
  const region = [env.BEDROCK_REGION, env.AWS_REGION, env.AWS_DEFAULT_REGION]
    .map((r) => r?.trim())
    .find(Boolean);
  if (!region) return null;
  try {
    return cloudRegion(region, "BEDROCK_REGION");
  } catch (e) {
    console.error("[bedrock]", (e as Error).message);
    return null;
  }
}

/** One Bedrock connection: whose keys, and where. */
export type BedrockConnection = { creds: BedrockCreds; config: BedrockConfig };

/** The refusal in Bedrock's answer, which is JSON with one message. */
function refusalText(raw: string): string {
  try {
    const j = recordOf(JSON.parse(raw));
    const m = j.message ?? j.Message;
    if (typeof m === "string" && m) return m;
  } catch {
    /* not JSON */
  }
  return raw.slice(0, 500);
}

async function converse(
  { creds, config }: BedrockConnection,
  model: string,
  request: ConverseRequest,
  opts: { stream: boolean; signal?: AbortSignal | null },
): Promise<Response> {
  // The region becomes part of the host; see cloudRegion().
  const region = cloudRegion(config.region || "us-east-1", "Bedrock region");
  // An endpoint override (e.g. a PrivateLink vpce name) replaces the host; the
  // request is signed for whichever host it is sent to.
  const host = new URL(providerOrigin("bedrock", { region, endpoint: config.endpoint })).host;
  const path = `/model/${encodeURIComponent(model)}/${opts.stream ? "converse-stream" : "converse"}`;
  const body = JSON.stringify(request);
  const signing = await bedrockSigningKeys(creds, region);
  const headers = await signRequest({ region, ...signing, method: "POST", host, path, body });
  return providerFetch(`https://${host}${path}`, {
    method: "POST",
    headers,
    body,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
}

/**
 * An OpenAI chat completion request, answered by a Bedrock model. The answer
 * is what an OpenAI-compatible server would send: a completion, an event
 * stream, or an error with Bedrock's own status and message.
 */
export async function bedrockCompletions(
  connection: BedrockConnection,
  body: Record<string, unknown>,
  signal?: AbortSignal | null,
): Promise<Response> {
  const model = String(body.model ?? "");
  const stream = body.stream === true;
  let request = toConverseRequest(body);
  let upstream = await converse(connection, model, request, { stream, signal });
  // Three settings a model may refuse (see adjustedRequest), each once.
  for (let i = 0; i < 3 && upstream.status === 400; i++) {
    const message = refusalText(await upstream.text());
    const next = adjustedRequest(request, message);
    if (!next) return refusal(400, message);
    request = next;
    upstream = await converse(connection, model, request, { stream, signal });
  }
  if (!upstream.ok) return refusal(upstream.status, refusalText(await upstream.text()));
  if (!stream) {
    return Response.json(fromConverseResponse(await upstream.json(), model));
  }
  if (!upstream.body) return refusal(502, "Bedrock's answer had no body");
  return new Response(openAiStream(upstream.body, model), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function refusal(status: number, message: string): Response {
  return Response.json({ error: { message, type: "bedrock_error" } }, { status });
}

/** Bedrock's frames as OpenAI's server-sent events. */
function openAiStream(
  body: ReadableStream<Uint8Array>,
  model: string,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const encoder = new TextEncoder();
  const chunks = chunkMaker(model);
  let left: Uint8Array = new Uint8Array(0);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      // Read on until there is something to say: a pull that enqueues nothing
      // is not asked again.
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
          return;
        }
        const merged = new Uint8Array(left.length + value.length);
        merged.set(left, 0);
        merged.set(value, left.length);
        const { frames, rest } = readFrames(merged);
        left = rest;
        const out = frames.flatMap(chunks);
        if (!out.length) continue;
        controller.enqueue(
          encoder.encode(out.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")),
        );
        return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

/** A chat turn streamed by a Bedrock model; a refusal is thrown. */
export async function bedrockChatStream(args: {
  creds: BedrockCreds;
  config: BedrockConfig;
  modelId: string;
  systemPrompt?: string;
  messages: RichChatMessage[];
  temperature?: number;
  maxTokens?: number;
}): Promise<Response> {
  const res = await bedrockCompletions(
    { creds: args.creds, config: args.config },
    {
      model: args.modelId,
      messages: [
        ...(args.systemPrompt ? [{ role: "system", content: args.systemPrompt }] : []),
        ...args.messages,
      ],
      temperature: args.temperature ?? 0.7,
      max_tokens: args.maxTokens ?? 8192,
      stream: true,
    },
  );
  if (res.ok) return res;
  const said = recordOf(recordOf(await res.json()).error).message;
  throw new Error(`Bedrock error [${res.status}]: ${String(said).slice(0, 300)}`);
}

// ── The models a region offers ──────────────────────────────────────────────

const LIST_KEEP_MS = 10 * 60 * 1000;
const LIST_TIMEOUT_MS = 12_000;
/** A page holds up to 1,000 profiles, so this is a bound and not a limit. */
const MAX_PROFILE_PAGES = 5;
const listed = new Map<string, { at: number; models: BedrockModel[] }>();

/** For tests: forget what was listed. */
export function forgetBedrockModels(): void {
  listed.clear();
}

async function controlPlane(
  { creds, config }: BedrockConnection,
  path: string,
): Promise<Record<string, unknown>> {
  const region = cloudRegion(config.region || "us-east-1", "Bedrock region");
  const url = `https://bedrock.${region}.amazonaws.com${path}`;
  const headers = await signAwsRequest({
    service: SERVICE,
    region,
    credentials: await bedrockSigningKeys(creds, region),
    method: "GET",
    url,
    headers: { accept: "application/json" },
  });
  const res = await providerFetch(url, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) throw new Error(`Bedrock [${res.status}]: ${refusalText(text).slice(0, 300)}`);
  return recordOf(JSON.parse(text || "{}"));
}

/**
 * The chat models the connection's region offers (bedrockModels), asked of
 * Bedrock and kept for ten minutes. It needs bedrock:ListFoundationModels and
 * bedrock:ListInferenceProfiles; without the second, the models served on
 * demand are still listed.
 */
export async function listBedrockModels(connection: BedrockConnection): Promise<BedrockModel[]> {
  const region = connection.config.region || "us-east-1";
  const key = `${region} ${connection.creds.accessKeyId ?? "app-role"}`;
  const have = listed.get(key);
  if (have && Date.now() - have.at < LIST_KEEP_MS) return have.models;

  const profiles = async () => {
    const out: unknown[] = [];
    let next = "";
    for (let page = 0; page < MAX_PROFILE_PAGES; page++) {
      const r = await controlPlane(
        connection,
        `/inference-profiles?maxResults=1000&type=SYSTEM_DEFINED${next ? `&nextToken=${encodeURIComponent(next)}` : ""}`,
      );
      if (Array.isArray(r.inferenceProfileSummaries)) out.push(...r.inferenceProfileSummaries);
      next = typeof r.nextToken === "string" ? r.nextToken : "";
      if (!next) break;
    }
    return out;
  };
  const [foundation, system] = await Promise.all([
    controlPlane(connection, "/foundation-models?byOutputModality=TEXT"),
    profiles().catch((e) => {
      console.warn("[bedrock] inference profiles not listed:", (e as Error).message);
      return [] as unknown[];
    }),
  ]);
  const models = bedrockModels(foundation, system);
  listed.set(key, { at: Date.now(), models });
  return models;
}
