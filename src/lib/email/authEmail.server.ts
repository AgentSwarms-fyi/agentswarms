// Sign-in mail, sent the way all the app's mail is (2026-12-20).
//
// Confirmations, password resets, invitations and sign-in links used to leave
// by the sign-in service's own SMTP settings, so a deployment set its mail up
// twice, and on AWS that meant an SMTP password although the app has a role.
// GoTrue can hand each message to an HTTP hook instead ("Send Email"): it posts
// who, what kind and the one-time token, and the app writes the message from
// its templates and sends it with EMAIL_PROVIDER's provider.
//
// ANYONE CAN REACH THE ADDRESS, SO THE SIGNATURE IS THE WHOLE DOOR. Requests
// are signed by the Standard Webhooks scheme with AUTH_EMAIL_HOOK_SECRET, which
// only GoTrue and the app hold. Without the setting the route does not exist.
import { createHmac, timingSafeEqual } from "node:crypto";
import * as React from "react";
import { render } from "@react-email/components";

import { EmailChangeEmail } from "@/lib/email-templates/email-change";
import { InviteEmail } from "@/lib/email-templates/invite";
import { MagicLinkEmail } from "@/lib/email-templates/magic-link";
import { ReauthenticationEmail } from "@/lib/email-templates/reauthentication";
import { RecoveryEmail } from "@/lib/email-templates/recovery";
import { SignupEmail } from "@/lib/email-templates/signup";
import type { MailResult } from "@/lib/email/mailer.server";

const SITE = "AgentSwarms";
/** How old a signed request may be, either way: five minutes, as the scheme says. */
const FRESH_S = 300;

/** Whether `body` was signed with one of the secrets, and lately. */
export function hookSignatureOk(
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  secrets: string,
  now = Date.now(),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > FRESH_S) return false;
  const given = signature
    .split(" ")
    .filter((s) => s.startsWith("v1,"))
    .map((s) => Buffer.from(s.slice(3), "base64"));
  return secrets
    .split("|")
    .map((s) =>
      s
        .trim()
        .replace(/^v1,/, "")
        .replace(/^whsec_/, ""),
    )
    .filter(Boolean)
    .some((secret) => {
      const want = createHmac("sha256", Buffer.from(secret, "base64"))
        .update(`${id}.${timestamp}.${body}`)
        .digest();
      return given.some((g) => g.length === want.length && timingSafeEqual(g, want));
    });
}

type HookBody = {
  user: { email?: string; new_email?: string };
  email_data: {
    token?: string;
    token_hash?: string;
    redirect_to?: string;
    email_action_type?: string;
    token_new?: string;
    token_hash_new?: string;
  };
};

export type AuthMail = { to: string; subject: string; element: React.ReactElement };

/**
 * The messages one request asks for: one, or two when an address is changed and
 * both the old one and the new have to agree. Null for a kind this app does not
 * send, which is then let pass rather than failing what the person was doing.
 *
 * `authUrl` is where the sign-in service answers (https://host/auth/v1).
 */
export function authMails(body: HookBody, authUrl: string): AuthMail[] | null {
  const { user, email_data: d } = body;
  const kind = d.email_action_type ?? "";
  const to = user.email ?? "";
  // Not d.site_url: that is the sign-in service's own address, whatever it is called.
  const siteUrl = d.redirect_to || authUrl.replace(/\/auth\/v1\/?$/, "");
  const link = (hash: string | undefined, type = kind) =>
    `${authUrl.replace(/\/$/, "")}/verify?${new URLSearchParams({
      token: hash ?? "",
      type,
      redirect_to: siteUrl,
    })}`;
  const one = (subject: string, element: React.ReactElement, address = to): AuthMail[] =>
    address ? [{ to: address, subject, element }] : [];
  const site = siteUrl.match(/^https?:\/\/[^/]+/)?.[0] ?? siteUrl;

  switch (kind) {
    case "signup":
      return one(
        `Confirm your email for ${SITE}`,
        React.createElement(SignupEmail, {
          siteName: SITE,
          siteUrl: site,
          recipient: to,
          confirmationUrl: link(d.token_hash),
        }),
      );
    case "invite":
      return one(
        `You have been invited to ${SITE}`,
        React.createElement(InviteEmail, {
          siteName: SITE,
          siteUrl: site,
          confirmationUrl: link(d.token_hash),
        }),
      );
    case "magiclink":
    case "email":
      return one(
        `Your sign-in link for ${SITE}`,
        React.createElement(MagicLinkEmail, {
          siteName: SITE,
          confirmationUrl: link(d.token_hash, "magiclink"),
        }),
      );
    case "recovery":
      return one(
        `Reset your ${SITE} password`,
        React.createElement(RecoveryEmail, {
          siteName: SITE,
          confirmationUrl: link(d.token_hash),
        }),
      );
    case "reauthentication":
      return one(
        `Your ${SITE} verification code`,
        React.createElement(ReauthenticationEmail, { token: d.token ?? "" }),
      );
    case "email_change": {
      const newEmail = user.new_email ?? "";
      const message = (hash: string | undefined) =>
        React.createElement(EmailChangeEmail, {
          siteName: SITE,
          email: to,
          newEmail,
          confirmationUrl: link(hash),
        });
      const subject = `Confirm the new email address for ${SITE}`;
      // With both tokens, both addresses must agree. GoTrue's names are crossed,
      // and documented so: the address in use takes token_hash_new, the new one
      // token_hash.
      return d.token_hash_new
        ? [
            ...one(subject, message(d.token_hash_new), to),
            ...one(subject, message(d.token_hash), newEmail),
          ]
        : one(subject, message(d.token_hash), newEmail || to);
    }
    default:
      return null;
  }
}

/** Both forms of a message. */
export async function renderAuthMail(m: AuthMail): Promise<{ html: string; text: string }> {
  return {
    html: await render(m.element),
    text: await render(m.element, { plainText: true }),
  };
}

/** GoTrue waits five seconds for an answer, then asks again: up to three times. */
const ANSWER_MS = 4_000;

/**
 * A refusal GoTrue passes on to whoever is signing in. It reads the message from
 * a 200 and from nothing else; any other status becomes its own "Unexpected
 * status code returned from hook".
 */
const refuse = (code: number, message: string) =>
  Response.json({ error: { http_code: code, message } });

export async function answerAuthEmail(
  request: Request,
  deps: {
    secrets: string;
    authUrl: string;
    send: (m: { to: string; subject: string; html: string; text: string }) => Promise<MailResult>;
    answerMs?: number;
  },
): Promise<Response> {
  // Not set up: no such address, rather than one that refuses everybody.
  if (!deps.secrets) return new Response("Not found", { status: 404 });
  const body = await request.text();
  const h = (n: string) => request.headers.get(n);
  if (
    body.length > 64_000 ||
    !hookSignatureOk(
      { id: h("webhook-id"), timestamp: h("webhook-timestamp"), signature: h("webhook-signature") },
      body,
      deps.secrets,
    )
  )
    // To a stranger, not to GoTrue: a plain refusal.
    return new Response("Not signed by the sign-in service", { status: 401 });

  let mails: AuthMail[] | null;
  try {
    mails = authMails(JSON.parse(body), deps.authUrl);
  } catch {
    return refuse(400, "The sign-in service sent something this app cannot read.");
  }
  if (mails === null) {
    console.warn("[auth-email] a kind of sign-in message this app does not send was let pass");
    return Response.json({});
  }

  const sending = Promise.all(
    mails.map(async (m) => {
      const r = await deps.send({ to: m.to, subject: m.subject, ...(await renderAuthMail(m)) });
      // The reason is for the log: it can name the provider and the account.
      if (!r.sent) console.error(`[auth-email] "${m.subject}" was not sent: ${r.reason}`);
      return r.sent;
    }),
  )
    .then((all) => all.every(Boolean))
    .catch((e) => {
      console.error(`[auth-email] not sent: ${(e as Error).message}`);
      return false;
    });
  // A slow mail server goes on behind the answer. Waiting for it would have
  // GoTrue post the same message again, and the person be told it failed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<true>((ok) => {
    timer = setTimeout(() => ok(true), deps.answerMs ?? ANSWER_MS);
  });
  const sent = await Promise.race([sending, slow]);
  clearTimeout(timer);
  return sent
    ? Response.json({})
    : refuse(502, "The message could not be sent. Try again, or tell your administrator.");
}
