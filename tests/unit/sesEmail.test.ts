// Mail through Amazon SES, and sign-in mail through the app's own mailer. No
// AWS account here: the request is held to the SES v2 API's documented shape,
// and the hook to requests GoTrue v2.197.0 really sent (2026-12-20).
import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  answerAuthEmail,
  authMails,
  hookSignatureOk,
  renderAuthMail,
} from "@/lib/email/authEmail.server";
import { emailProvider } from "@/lib/email/mailer.server";
import { sendViaSes, sesRefusal, sesRegion } from "@/lib/email/ses.server";
import type { AwsCredentialChain } from "@/utils/aws/credentials.server";

const credentials = {
  get: async () => ({ accessKeyId: "AKIDEXAMPLE", secretAccessKey: "x", sessionToken: "t" }),
} as unknown as AwsCredentialChain;

describe("which way mail goes", () => {
  it("is the one named, and SES only when it is named", () => {
    expect(emailProvider({ EMAIL_PROVIDER: "ses" })).toBe("ses");
    expect(emailProvider({ AWS_REGION: "us-east-1" })).toBeNull();
    expect(emailProvider({ EMAIL_PROVIDER: "smtp", SMTP_HOST: "h", RESEND_API_KEY: "k" })).toBe(
      "smtp",
    );
    // Named, and missing what it needs: not quietly another one.
    expect(emailProvider({ EMAIL_PROVIDER: "resend", SMTP_HOST: "h" })).toBeNull();
  });

  it("is the first one set up where none is named, as before", () => {
    expect(emailProvider({ RESEND_API_KEY: "k", SMTP_HOST: "h" })).toBe("resend");
    expect(emailProvider({ SMTP_HOST: "h" })).toBe("smtp");
    expect(emailProvider({})).toBeNull();
  });
});

describe("the SES request", () => {
  const raw = Buffer.from("Subject: Hi\r\n\r\nBody");
  const mail = { from: "AgentSwarms <no-reply@example.com>", to: "ann@example.com", raw };

  it("is the one AWS documents, signed for SES with the app's role", async () => {
    const asked: { url: string; init: RequestInit }[] = [];
    const r = await sendViaSes(mail, {
      env: { AWS_REGION: "eu-west-2" },
      credentials,
      fetch: async (url, init) => {
        asked.push({ url, init });
        return Response.json({ MessageId: "m" });
      },
    });
    expect(r).toEqual({ sent: true });
    expect(asked[0].url).toBe("https://email.eu-west-2.amazonaws.com/v2/email/outbound-emails");
    expect(JSON.parse(asked[0].init.body as string)).toEqual({
      FromEmailAddress: "AgentSwarms <no-reply@example.com>",
      Destination: { ToAddresses: ["ann@example.com"] },
      Content: { Raw: { Data: raw.toString("base64") } },
    });
    const h = asked[0].init.headers as Record<string, string>;
    expect(h.authorization ?? h.Authorization).toMatch(/\/eu-west-2\/ses\/aws4_request/);
  });

  it("sends from SES_REGION where the app's own region is another", () => {
    expect(sesRegion({ AWS_REGION: "ap-south-1", SES_REGION: "eu-west-1" })).toBe("eu-west-1");
    expect(sesRegion({})).toBeNull();
  });

  it("tries once more for a fault that passes, and never twice for a refusal", async () => {
    let n = 0;
    const go = (status: (n: number) => number, body = "{}") =>
      sendViaSes(mail, {
        env: { AWS_REGION: "us-east-1" },
        credentials,
        wait: async () => {},
        fetch: async () => new Response(body, { status: status(++n) }),
      });
    expect(await go((i) => (i === 1 ? 503 : 200))).toEqual({ sent: true });
    n = 0;
    expect((await go(() => 400)).sent).toBe(false);
    expect(n).toBe(1);
  });

  it("tells the sandbox from a sender that is not verified", () => {
    const said = (m: string, status = 400) =>
      sesRefusal(status, JSON.stringify({ message: m }), mail.from, "us-east-1");
    const list = (a: string) =>
      `Email address is not verified. The following identities failed the check in region US-EAST-1: ${a}`;
    expect(said(list("ann@elsewhere.com"))).toMatch(/still in its sandbox.*production access/);
    expect(said(list("no-reply@example.com"))).toMatch(/has not verified example\.com.*DKIM/);
    const denied = sesRefusal(403, "{}", mail.from, "us-east-1", "AccessDeniedException");
    expect(denied).toMatch(/ses:SendEmail and ses:SendRawEmail/);
    // Credentials AWS does not know are a 403 too, and not a missing permission
    // (what it really answers, 2026-12-20).
    const unknown = sesRefusal(
      403,
      '{"message":"The security token included in the request is invalid."}',
      mail.from,
      "us-east-1",
      "UnrecognizedClientException",
    );
    expect(unknown).toMatch(/does not accept the app's credentials.*token included/);
    // SES names most faults in a header, and answers 400 for nearly all of them.
    const typed = (t: string) => sesRefusal(400, "{}", mail.from, "us-east-1", t);
    expect(typed("SendingPausedException")).toMatch(/paused sending/);
    expect(typed("LimitExceededException")).toMatch(/sending limit/);
  });
});

describe("a whole message through SES", () => {
  const was = { ...process.env };
  afterEach(() => {
    process.env = { ...was };
    vi.doUnmock("@/utils/ssrfGuard.server");
    vi.resetModules();
  });
  beforeEach(() => vi.resetModules());

  it("carries the attachment, the reply-to and the headers every other way has", async () => {
    Object.assign(process.env, {
      EMAIL_PROVIDER: "ses",
      AWS_REGION: "us-east-1",
      EMAIL_FROM: "AgentSwarms <no-reply@example.com>",
      AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
      AWS_SECRET_ACCESS_KEY: "x",
    });
    let mime = "";
    vi.doMock("@/utils/ssrfGuard.server", async (real) => ({
      ...(await real<Record<string, unknown>>()),
      providerFetch: async (_u: string, init: { body: string }) => {
        mime = Buffer.from(JSON.parse(init.body).Content.Raw.Data, "base64").toString();
        return Response.json({ MessageId: "m" });
      },
    }));
    const { sendMail } = await import("@/lib/email/mailer.server");
    const r = await sendMail({
      to: "ann@example.com",
      subject: "Monthly report",
      html: "<p>Hello</p>",
      text: "Hello",
      replyTo: "owner@example.com\r\nBcc: x@example.com",
      headers: { "List-Unsubscribe": "<https://app.example.com/u>" },
      attachments: [
        { filename: "report.pdf", content: Buffer.from("%PDF"), contentType: "application/pdf" },
      ],
    });
    expect(r).toEqual({ sent: true });
    expect(mime).toMatch(/^From: AgentSwarms <no-reply@example\.com>\r$/m);
    expect(mime).toMatch(/^Subject: Monthly report\r$/m);
    expect(mime).toMatch(/List-Unsubscribe: <https:\/\/app\.example\.com\/u>/);
    expect(mime).toContain("report.pdf");
    expect(mime).not.toMatch(/^Bcc:/m);
  });
});

describe("the door the sign-in service comes in by", () => {
  const key = Buffer.from("a throwaway key for this test").toString("base64");
  const secrets = `v1,whsec_${key}`;
  const now = 1_800_000_000_000;
  const sign = (body: string, ts = now / 1000, k = key) => ({
    id: "msg_1",
    timestamp: String(ts),
    signature: `v1,${createHmac("sha256", Buffer.from(k, "base64")).update(`msg_1.${ts}.${body}`).digest("base64")}`,
  });

  it("opens to its signature and to nothing else", () => {
    expect(hookSignatureOk(sign("{}"), "{}", secrets, now)).toBe(true);
    expect(hookSignatureOk(sign("{}"), '{"a":1}', secrets, now)).toBe(false);
    expect(hookSignatureOk(sign("{}", now / 1000, "b3RoZXI="), "{}", secrets, now)).toBe(false);
    expect(hookSignatureOk({ ...sign("{}"), signature: null }, "{}", secrets, now)).toBe(false);
    expect(hookSignatureOk(sign("{}"), "{}", "", now)).toBe(false);
  });

  it("does not take an old request again", () => {
    expect(hookSignatureOk(sign("{}", now / 1000 - 301), "{}", secrets, now)).toBe(false);
    expect(hookSignatureOk(sign("{}", now / 1000 - 299), "{}", secrets, now)).toBe(true);
  });

  it("takes either key while one is being replaced", () => {
    expect(hookSignatureOk(sign("{}"), "{}", `v1,whsec_b3RoZXI=|${secrets}`, now)).toBe(true);
  });
});

describe("what it answers", () => {
  const key = Buffer.from("a throwaway key for this test").toString("base64");
  const ask = (
    body: string,
    send: (m: { to: string }) => Promise<{ sent: boolean; reason?: string }>,
    more: { secrets?: string; signed?: string; answerMs?: number } = {},
  ) => {
    const ts = Math.floor(Date.now() / 1000);
    const signature = `v1,${createHmac("sha256", Buffer.from(key, "base64"))
      .update(`m.${ts}.${more.signed ?? body}`)
      .digest("base64")}`;
    return answerAuthEmail(
      new Request("https://app.example.com/api/auth/send-email", {
        method: "POST",
        body,
        headers: {
          "webhook-id": "m",
          "webhook-timestamp": `${ts}`,
          "webhook-signature": signature,
        },
      }),
      {
        secrets: more.secrets ?? `v1,whsec_${key}`,
        authUrl: "https://app.example.com/auth/v1",
        send,
        answerMs: more.answerMs,
      },
    );
  };
  const body = JSON.stringify({
    user: { email: "ann@example.com" },
    email_data: { token_hash: "h", email_action_type: "recovery", redirect_to: "" },
  });

  it("is not there without the setting, and sends nothing for a stranger", async () => {
    const send = vi.fn(async () => ({ sent: true }));
    expect((await ask(body, send, { secrets: "" })).status).toBe(404);
    expect((await ask(body, send, { signed: "another body" })).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(await (await ask(body, send)).json()).toEqual({});
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says a failure in the one form GoTrue passes on: a 200 with an error", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await ask(body, async () => ({ sent: false, reason: "the provider's own words" }));
    expect(r.status).toBe(200);
    const { error } = (await r.json()) as { error: { http_code: number; message: string } };
    expect(error.http_code).toBe(502);
    expect(error.message).toMatch(/could not be sent/);
    // Why is for the log, not for whoever is signing in.
    expect(JSON.stringify(error)).not.toContain("own words");
    expect(said.mock.calls[0][0]).toContain("own words");
    said.mockRestore();
  });

  it("answers before GoTrue would ask again, and lets a slow server finish", async () => {
    let done = false;
    const r = await ask(
      body,
      async () => {
        await new Promise((ok) => setTimeout(ok, 60));
        done = true;
        return { sent: true };
      },
      { answerMs: 10 },
    );
    expect(await r.json()).toEqual({});
    expect(done).toBe(false);
    await vi.waitFor(() => expect(done).toBe(true));
  });
});

describe("the messages it writes", () => {
  const auth = "https://app.example.com/auth/v1";
  const ask = (
    type: string,
    more: Record<string, string> = {},
    user: Record<string, string> = {},
  ) =>
    authMails(
      {
        user: { email: "ann@example.com", ...user },
        email_data: {
          token: "123456",
          token_hash: "hash-one",
          redirect_to: "https://app.example.com/welcome",
          email_action_type: type,
          ...more,
        },
      },
      auth,
    );

  it("link to the sign-in service with the token, its kind and the way back", async () => {
    for (const [type, words] of [
      ["signup", "Confirm your email"],
      ["invite", "invited"],
      ["recovery", "Reset"],
      ["magiclink", "sign-in link"],
    ]) {
      const [m] = ask(type)!;
      expect(m.to, type).toBe("ann@example.com");
      expect(m.subject, type).toContain(words);
      const { text } = await renderAuthMail(m);
      const url = new URL(text.match(/https:\/\/app\.example\.com\/auth\/v1\/verify\S+/)![0]);
      expect(url.searchParams.get("token"), type).toBe("hash-one");
      expect(url.searchParams.get("type"), type).toBe(type);
      expect(url.searchParams.get("redirect_to"), type).toBe("https://app.example.com/welcome");
    }
  });

  it("ask both addresses when one is changed, each with its own token", async () => {
    const two = ask(
      "email_change",
      { token_hash_new: "hash-two" },
      { new_email: "ann@new.example.com" },
    )!;
    expect(two.map((m) => m.to)).toEqual(["ann@example.com", "ann@new.example.com"]);
    expect((await renderAuthMail(two[0])).text).toContain("token=hash-two");
    expect((await renderAuthMail(two[1])).text).toContain("token=hash-one");
    const one = ask("email_change", { token_hash_new: "" }, { new_email: "ann@new.example.com" })!;
    expect(one.map((m) => m.to)).toEqual(["ann@new.example.com"]);
  });

  it("give the code, not a link, for a second check", async () => {
    const { text } = await renderAuthMail(ask("reauthentication")![0]);
    expect(text).toContain("123456");
    expect(text).not.toContain("/verify");
  });

  it("let a kind this app does not know pass, rather than fail the person", () => {
    expect(ask("some_new_notification")).toBeNull();
  });
});
