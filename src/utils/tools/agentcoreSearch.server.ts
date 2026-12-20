// Web search through Amazon Bedrock AgentCore, signed with the app's own role.
//
// The default for web_search on an AWS deployment (2026-12-20): no third
// party's key to buy or to store. It is one call, InvokeWebSearch, with nothing
// to create in the account first. Contract, from AWS's API reference:
//
//   POST https://bedrock-agentcore.<region>.amazonaws.com
//        /web-search/web-search.v1/invoke          (SigV4, "bedrock-agentcore")
//   { "searchQuery": up to 200 characters, "maxResults": 1-25 }
//   { "results": [{ "text", "url"?, "title"?, "publishedAt"? }] }   in rank order
//
// ONE SETTING TURNS IT ON, AND IT IS A REGION. AWS offers the search in a few
// regions only, so a deployment elsewhere would send its people's questions to
// another one. That is a decision for whoever deploys, never a default taken
// here: AGENTCORE_SEARCH_REGION names the region, and empty means off.
//
// AWS's terms ask that the links be shown to whoever reads the answer (the
// chat's sources do), and that results are not stored in bulk or indexed.
import { createAwsCredentialChain, type AwsCredentialChain } from "@/utils/aws/credentials.server";
import { signAwsRequest } from "@/utils/aws/sigv4";
import { providerFetch } from "@/utils/ssrfGuard.server";
import { cloudRegion } from "@/utils/providers/cloudRegion";

type Env = Record<string, string | undefined>;

/** Where AWS offers InvokeWebSearch, read from its docs on 2026-12-20. */
export const AGENTCORE_SEARCH_REGIONS = [
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "eu-west-1",
  "ap-southeast-2",
  "ap-northeast-1",
] as const;

export const AGENTCORE_QUERY_MAX = 200;
/** A result's text as the model reads it: the gist, with the link to follow. */
const TEXT_MAX = 1200;

/** The region this deployment searches in, or null where it is off. */
export function agentcoreSearchRegion(env: Env = process.env): string | null {
  const region = env.AGENTCORE_SEARCH_REGION?.trim().toLowerCase();
  return region ? cloudRegion(region, "AGENTCORE_SEARCH_REGION") : null;
}

/** A query no longer than the API takes, cut between words. */
export function searchQueryOf(q: string): string {
  const one = q.replace(/\s+/g, " ").trim();
  if (one.length <= AGENTCORE_QUERY_MAX) return one;
  const cut = one.slice(0, AGENTCORE_QUERY_MAX + 1);
  const at = cut.lastIndexOf(" ");
  return (
    at > AGENTCORE_QUERY_MAX / 2 ? cut.slice(0, at) : cut.slice(0, AGENTCORE_QUERY_MAX)
  ).trim();
}

export type AgentcoreSearch =
  | {
      ok: true;
      results: {
        title: string | null;
        url: string | null;
        snippet: string;
        published: string | null;
      }[];
    }
  | { ok: false; error: string };

/** What a refusal means here, in words the administrator can act on. */
function refusal(status: number, body: string, region: string): string {
  const said = (() => {
    try {
      const v = JSON.parse(body) as { message?: unknown; Message?: unknown };
      const m = v.message ?? v.Message;
      return typeof m === "string" ? m.slice(0, 200) : "";
    } catch {
      return "";
    }
  })();
  if (status === 403)
    return (
      "The app's AWS role may not search the web with Bedrock AgentCore. It needs " +
      `bedrock-agentcore:InvokeWebSearch on arn:aws:bedrock-agentcore:${region}:aws:tool/web-search.v1.`
    );
  if (status === 404)
    return `Bedrock AgentCore has no web search in ${region}. Set AGENTCORE_SEARCH_REGION to a region that offers it.`;
  if (status === 429) return "Bedrock AgentCore is limiting web searches. Try again in a moment.";
  if (status >= 500) return "Bedrock AgentCore web search is not answering. Try again in a moment.";
  return `Bedrock AgentCore did not accept the search${said ? `: ${said}` : ` (${status})`}.`;
}

/** How long to wait before the one retry, or null not to. */
function retryAfter(status: number, body: string): number | null {
  if (status === 429 || status === 500) return 1000;
  if (status !== 503) return null;
  try {
    const s = Number((JSON.parse(body) as { retryAfterSeconds?: unknown }).retryAfterSeconds);
    // A person is waiting: past a few seconds, saying so is the better answer.
    return Number.isFinite(s) && s >= 0 ? (s <= 4 ? s * 1000 : null) : 1000;
  } catch {
    return 1000;
  }
}

const chains = new Map<string, AwsCredentialChain>();
const chainFor = (region: string): AwsCredentialChain => {
  const have = chains.get(region) ?? createAwsCredentialChain({ region });
  chains.set(region, have);
  return have;
};

export async function agentcoreSearch(
  query: string,
  limit: number,
  region: string,
  deps: {
    credentials?: AwsCredentialChain;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<AgentcoreSearch> {
  const send = deps.fetch ?? providerFetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const url = `https://bedrock-agentcore.${region}.amazonaws.com/web-search/web-search.v1/invoke`;
  const body = JSON.stringify({
    searchQuery: searchQueryOf(query),
    maxResults: Math.max(1, Math.min(Math.floor(limit) || 5, 10)),
  });
  try {
    const credentials = await (deps.credentials ?? chainFor(region)).get();
    for (let attempt = 0; ; attempt++) {
      const headers = await signAwsRequest({
        service: "bedrock-agentcore",
        region,
        credentials,
        method: "POST",
        url,
        headers: { "content-type": "application/json" },
        body,
      });
      const res = await send(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(20_000),
      });
      const text = await res.text();
      if (!res.ok) {
        const again = attempt === 0 ? retryAfter(res.status, text) : null;
        if (again === null) return { ok: false, error: refusal(res.status, text, region) };
        await wait(again);
        continue;
      }
      const found = (JSON.parse(text) as { results?: unknown }).results;
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        ok: true,
        results: (Array.isArray(found) ? found : [])
          .map((r) => (r ?? {}) as Record<string, unknown>)
          .filter((r) => str(r.text) || str(r.url))
          .map((r) => ({
            title: str(r.title),
            url: str(r.url),
            snippet: (str(r.text) ?? "").slice(0, TEXT_MAX),
            published: str(r.publishedAt),
          })),
      };
    }
  } catch (e) {
    return {
      ok: false,
      error: `Bedrock AgentCore web search could not be reached: ${(e as Error).message}`,
    };
  }
}
