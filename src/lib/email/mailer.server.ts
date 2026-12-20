// Transport-agnostic outbound mailer for the self-hosted build.
//
// NO THIRD PARTY IS REQUIRED. SMTP is built in: `nodemailer` is a dependency
// of this package, so any mail relay you already have — a corporate
// Exchange, SES, a provider's free tier, a box in the next rack — works with
// four environment variables and no account anywhere. Resend is offered
// first only because it needs no relay at all, not because it is preferred.
//
// EMAIL_PROVIDER says which: resend, ses or smtp. Empty, as installs from
// before it have, is the first one set up:
//   1. RESEND_API_KEY  — Resend's HTTPS API, for deployments with no relay
//   2. SMTP_HOST       — any SMTP server, over nodemailer
//   3. none            — no-op: the send is logged and skipped. The app must
//                        keep working without any mailer configured.
// Amazon SES is used only when named: an app on AWS has a role whether or not
// it may send mail. The AWS deployments name it (ses.server.ts).
//
// Sign-in mail goes the same way where the sign-in service is told to hand it
// over (authEmail.server.ts), so one setting covers every message.
//
// The From address comes from EMAIL_FROM, e.g. `AgentSwarms <noreply@your-domain.com>`.

export type EmailProvider = "resend" | "ses" | "smtp";

/** The way mail is sent, or null where none is set up. */
export function emailProvider(
  env: Record<string, string | undefined> = process.env,
): EmailProvider | null {
  const named = env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (named === "ses") return "ses";
  if (named === "resend") return env.RESEND_API_KEY ? "resend" : null;
  if (named === "smtp") return env.SMTP_HOST ? "smtp" : null;
  if (named && named !== "auto")
    console.error(
      `[mailer] EMAIL_PROVIDER is "${named}"; it takes resend, ses or smtp. Using the first one set up.`,
    );
  if (env.RESEND_API_KEY) return "resend";
  return env.SMTP_HOST ? "smtp" : null;
}

export interface MailArgs {
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** Extra SMTP headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
  /** Where a reply goes: a scheduled report's owner (R509). */
  replyTo?: string;
  /** Files sent with the message: a scheduled report's PDF (R509). */
  attachments?: MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  content: Uint8Array;
  contentType: string;
}

/** A header value on one line: a reply-to can carry no extra header. */
function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, " ").trim();
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export interface MailResult {
  sent: boolean;
  /** Present when the send was skipped (no transport) or failed. */
  reason?: string;
}

function fromAddress(): string {
  return process.env.EMAIL_FROM || "AgentSwarms <noreply@example.com>";
}

export function isMailerConfigured(): boolean {
  return emailProvider() !== null;
}

async function sendViaResend(args: MailArgs): Promise<MailResult> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: fromAddress(),
      to: [args.to],
      subject: args.subject,
      html: args.html,
      text: args.text,
      headers: args.headers,
      ...(args.replyTo ? { reply_to: oneLine(args.replyTo) } : {}),
      ...(args.attachments?.length
        ? {
            attachments: args.attachments.map((a) => ({
              filename: oneLine(a.filename),
              content: toBase64(a.content),
              content_type: a.contentType,
            })),
          }
        : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { sent: false, reason: `Resend ${res.status}: ${body.slice(0, 300)}` };
  }
  return { sent: true };
}

type Nodemailer = {
  createTransport: (opts: Record<string, unknown>) => {
    sendMail: (mail: Record<string, unknown>) => Promise<{ message?: unknown }>;
  };
};

async function loadNodemailer(): Promise<Nodemailer | string> {
  try {
    // @vite-ignore keeps the bundler from trying to resolve this at build time;
    // it resolves at runtime on Node when nodemailer is installed.
    const mod = (await import(/* @vite-ignore */ "nodemailer")) as unknown as {
      default?: Nodemailer;
    } & Nodemailer;
    return mod.default ?? mod;
  } catch (e) {
    // nodemailer is a dependency of this package, so reaching here means the
    // runtime could not load it rather than that the operator forgot to
    // install it. Telling them to `npm install nodemailer` sent people after
    // a problem they did not have; the real cause is a bundler or a runtime
    // that cannot do a dynamic import.
    return `nodemailer could not be loaded in this runtime: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** The message as nodemailer takes it, whichever way it then goes. */
function messageOf(args: MailArgs): Record<string, unknown> {
  return {
    from: fromAddress(),
    to: args.to,
    subject: args.subject,
    html: args.html,
    text: args.text,
    headers: args.headers,
    ...(args.replyTo ? { replyTo: oneLine(args.replyTo) } : {}),
    ...(args.attachments?.length
      ? {
          attachments: args.attachments.map((a) => ({
            filename: oneLine(a.filename),
            content: Buffer.from(a.content),
            contentType: a.contentType,
          })),
        }
      : {}),
  };
}

async function sendViaSmtp(args: MailArgs): Promise<MailResult> {
  const nodemailer = await loadNodemailer();
  if (typeof nodemailer === "string")
    return { sent: false, reason: `SMTP_HOST is set but ${nodemailer}` };
  const port = Number(process.env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  try {
    await transport.sendMail(messageOf(args));
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

async function sendThroughSes(args: MailArgs): Promise<MailResult> {
  const nodemailer = await loadNodemailer();
  if (typeof nodemailer === "string") return { sent: false, reason: nodemailer };
  // nodemailer writes the message and sends nothing: SES takes it whole.
  const built = await nodemailer
    .createTransport({ streamTransport: true, buffer: true, newline: "windows" })
    .sendMail(messageOf(args));
  const { sendViaSes } = await import("./ses.server");
  return sendViaSes({ from: fromAddress(), to: args.to, raw: built.message as Uint8Array });
}

/**
 * Send an email through whichever transport is configured.
 * Never throws — callers treat email as best-effort.
 */
export async function sendMail(args: MailArgs): Promise<MailResult> {
  try {
    const provider = emailProvider();
    if (provider === "ses") return await sendThroughSes(args);
    if (provider === "resend") return await sendViaResend(args);
    if (provider === "smtp") return await sendViaSmtp(args);
    console.log(
      `[mailer] No mailer configured (set EMAIL_PROVIDER=ses, RESEND_API_KEY or SMTP_HOST) — skipping email "${args.subject}" to ${args.to}`,
    );
    return { sent: false, reason: "no_mailer_configured" };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
