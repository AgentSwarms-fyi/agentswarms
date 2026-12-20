// Mail through Amazon SES, signed with the app's own role: no SMTP password.
//
// The default on the AWS deployments (2026-12-20). One call of the SES v2 API,
// SendEmail with a raw message, so attachments, reply-to and headers are the
// ones every other way of sending has:
//
//   POST https://email.<region>.amazonaws.com/v2/email/outbound-emails
//   { "FromEmailAddress", "Destination": { "ToAddresses" },
//     "Content": { "Raw": { "Data": <base64 MIME> } } }        (SigV4, "ses")
//
// A new SES account is in its sandbox: it delivers only to addresses it has
// verified. That is the first thing anybody meets, so its refusal is said in
// words, with what to do about it.
import { createAwsCredentialChain, type AwsCredentialChain } from "@/utils/aws/credentials.server";
import { signAwsRequest } from "@/utils/aws/sigv4";
import { cloudRegion } from "@/utils/providers/cloudRegion";
import { providerFetch } from "@/utils/ssrfGuard.server";

type Env = Record<string, string | undefined>;
export type SesResult = { sent: true } | { sent: false; reason: string };

/** Where SES sends from: SES_REGION, else the region the app runs in. */
export function sesRegion(env: Env = process.env): string | null {
  const region = (env.SES_REGION || env.AWS_REGION || "").trim().toLowerCase();
  return region ? cloudRegion(region, "SES_REGION") : null;
}

const chains = new Map<string, AwsCredentialChain>();
const chainFor = (region: string): AwsCredentialChain => {
  const have = chains.get(region) ?? createAwsCredentialChain({ region });
  chains.set(region, have);
  return have;
};

/** What SES refused, as the administrator can act on it. */
export function sesRefusal(
  status: number,
  body: string,
  from: string,
  region: string,
  errorType = "",
): string {
  let said = "";
  let type = errorType;
  try {
    const v = JSON.parse(body) as { message?: unknown; Message?: unknown; __type?: unknown };
    said = String(v.message ?? v.Message ?? "");
    type ||= String(v.__type ?? "");
  } catch {
    // Not JSON: the status alone has to do.
  }
  if (/not verified/i.test(said)) {
    const domain = from.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
    const ours = domain ? said.toLowerCase().includes(`@${domain}`) : false;
    return ours
      ? `Amazon SES has not verified ${domain} in ${region}. Publish the DKIM records it gave you, or open the link it mailed, and send again.`
      : `Amazon SES is still in its sandbox in ${region}, where it delivers only to verified addresses. Ask AWS for production access (SES console, Account dashboard).`;
  }
  if (
    /UnrecognizedClient|InvalidClientToken|ExpiredToken|SignatureDoesNotMatch|InvalidSignature/i.test(
      type,
    )
  )
    return `AWS does not accept the app's credentials for Amazon SES: ${said.slice(0, 240)}`;
  if (status === 403 || /AccessDenied/i.test(type))
    return "The app's AWS role may not send with Amazon SES. It needs ses:SendEmail and ses:SendRawEmail, as this sender.";
  if (status === 429 || /TooMany|Throttl|LimitExceeded/i.test(type))
    return "Amazon SES is at its sending limit. Ask AWS to raise it, or send fewer at once.";
  if (/paused|suspended/i.test(`${type} ${said}`))
    return "Amazon SES has paused sending for this AWS account. See the SES console.";
  return `Amazon SES ${status}${said ? `: ${said.slice(0, 240)}` : ""}`;
}

export async function sendViaSes(
  mail: { from: string; to: string; raw: Uint8Array },
  deps: {
    env?: Env;
    credentials?: AwsCredentialChain;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<SesResult> {
  const region = sesRegion(deps.env);
  if (!region)
    return { sent: false, reason: "Amazon SES needs a region: set SES_REGION or AWS_REGION." };
  const send = deps.fetch ?? providerFetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const url = `https://email.${region}.amazonaws.com/v2/email/outbound-emails`;
  const body = JSON.stringify({
    FromEmailAddress: mail.from,
    Destination: { ToAddresses: [mail.to] },
    Content: { Raw: { Data: Buffer.from(mail.raw).toString("base64") } },
  });
  try {
    const credentials = await (deps.credentials ?? chainFor(region)).get();
    for (let attempt = 0; ; attempt++) {
      const headers = await signAwsRequest({
        service: "ses",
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
      if (res.ok) return { sent: true };
      const text = await res.text().catch(() => "");
      // Once more for what passes by itself; a refusal is not asked twice.
      if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
        await wait(1000);
        continue;
      }
      return {
        sent: false,
        reason: sesRefusal(
          res.status,
          text,
          mail.from,
          region,
          res.headers.get("x-amzn-errortype") ?? "",
        ),
      };
    }
  } catch (e) {
    return { sent: false, reason: `Amazon SES could not be reached: ${(e as Error).message}` };
  }
}
