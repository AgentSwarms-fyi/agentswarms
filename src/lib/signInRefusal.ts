// What a refused sign-in says, in words (2026-12-20). Auth passes the
// database's own reason through when the sign-up policy refuses an account
// single sign-on would make (20270109000000_sso_one_account.sql), as a code.
const SENTENCES: Record<string, string> = {
  sso_account_exists:
    "An account with this email address already exists here, and nobody has confirmed that it is yours, so single sign-on does not open it. Ask your administrator to link it, in Admin → IAM → SSO.",
  sso_domain_not_allowed:
    "Your organisation's single sign-on is not set up for your email address's domain here. Ask your administrator.",
  // Auth's own code. Okta's default settings do this, and the person who sees
  // it cannot change them (found with a real Okta org, 2026-12-21).
  saml_assertion_no_email:
    "Your organisation's sign-in did not send your email address, so nobody could be signed in. Ask your administrator: in the identity provider's application, the Name ID format must be EmailAddress. Admin → IAM → SSO → Add provider has the steps.",
  // The provider's own word on the address (20270111000000_sso_unverified_email.sql).
  sso_email_unverified:
    "Your sign-in provider says your email address is not verified, so you were not signed in. Open the verification email it sent you, or ask your administrator to verify the address there, then try again.",
  // Auth gives a sign-in at the provider a limited time (10 minutes on our
  // deployments, 2 where nobody set it), and says so in its own terms.
  saml_relay_state_expired:
    "Signing in took too long, so it was stopped. Try again: your provider usually remembers you, so it goes quickly.",
  saml_relay_state_not_found:
    "That sign-in was already used or has ended. Start again with Continue with single sign-on.",
  signups_disabled:
    "This workspace is invite-only, and nobody has added you yet. Ask your administrator.",
};

/**
 * The sentence for a refusal in the sign-in address, or the refusal as Auth
 * gave it. `errorCode` is the address's own error_code, where it has one.
 */
export function signInRefusalText(raw: string, errorCode?: string | null): string {
  const text = raw.replace(/\+/g, " ").trim();
  if (errorCode && Object.hasOwn(SENTENCES, errorCode)) return SENTENCES[errorCode];
  const code = Object.keys(SENTENCES).find((k) => new RegExp(`\\b${k}\\b`).test(text));
  return code ? SENTENCES[code] : text;
}
