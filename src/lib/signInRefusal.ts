// What a refused sign-in says, in words (2026-12-20). Auth passes the
// database's own reason through when the sign-up policy refuses an account
// single sign-on would make (20270109000000_sso_one_account.sql), as a code.
const SENTENCES: Record<string, string> = {
  sso_account_exists:
    "An account with this email address already exists here, and nobody has confirmed that it is yours, so single sign-on does not open it. Ask your administrator to link it, in Admin → IAM → SSO.",
  sso_domain_not_allowed:
    "Your organisation's single sign-on is not set up for your email address's domain here. Ask your administrator.",
  signups_disabled:
    "This workspace is invite-only, and nobody has added you yet. Ask your administrator.",
};

/** The sentence for a refusal in the sign-in address, or the refusal as Auth gave it. */
export function signInRefusalText(raw: string): string {
  const text = raw.replace(/\+/g, " ").trim();
  const code = Object.keys(SENTENCES).find((k) => new RegExp(`\\b${k}\\b`).test(text));
  return code ? SENTENCES[code] : text;
}
