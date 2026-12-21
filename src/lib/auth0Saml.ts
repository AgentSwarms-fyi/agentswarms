// Auth0 as the identity provider (2026-12-21): what its dashboard asks for and
// what to put in it. Admin → IAM → SSO shows these as steps; docs/IAM.md and the
// Auth0 page of the handbook give the same.
//
// Followed on a real Auth0 tenant: the callback address is all it needs. It
// takes the audience from our request, and its default attributes carry the
// email address and the name. It has no SCIM of its own to send.
//
// WHAT IT ALSO SHOWED: an Auth0 database takes sign-ups from anyone by default,
// and passes on an address nobody has verified. Such a sign-in is refused here
// (20270111000000_sso_unverified_email.sql); turning sign-ups off at Auth0
// keeps strangers out of the tenant too.

/** The dashboard's steps, in its own words, with the address this install gives. */
export function auth0Steps(acsUrl: string): string[] {
  return [
    "In the Auth0 dashboard: Applications → Create Application → Regular Web Application, and give it a name.",
    `On its Addons tab, turn on SAML2 Web App. In Settings, Application Callback URL: ${acsUrl}. Leave the rest as it is, scroll down and choose Enable.`,
    "In the addon's Usage tab, copy the link address of Download beside Identity Provider Metadata. Paste it below, and name your email domains.",
    "Authentication → Database → your connection: turn on Disable Sign Ups, unless anyone may make themselves an account. Someone whose address Auth0 has not verified cannot sign in here.",
  ];
}
