// Okta as the identity provider (2026-12-21): what its admin console asks for
// and what to put in it. Admin → IAM → SSO shows these as steps; docs/IAM.md and
// the IAM handbook page give the same.
//
// FOUND WITH A REAL OKTA ORG: the app gave two addresses for Okta and nothing
// else, and nobody could sign in. Okta's own default Name ID format,
// Unspecified, sends the address without saying it is one, and Auth refuses an
// assertion that has no email address. Okta sends no name either, unless the
// two attributes below are added.
import mapping from "@/lib/ssoAttributeMapping.json";

/** The attribute statements to add on the application's Sign On tab. */
export const OKTA_ATTRIBUTES: { name: string; expression: string }[] = [
  { name: "firstName", expression: "user.profile.firstName" },
  { name: "lastName", expression: "user.profile.lastName" },
];

/** Every attribute name a provider's mapping reads (a test holds the two above to it). */
export const READ_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set(
  Object.values(mapping.keys).flatMap((k) => k.names),
);

/** The console's steps, in its own words, with the two addresses this install gives. */
export function oktaSteps(acsUrl: string, audience: string): string[] {
  return [
    "In the Okta admin console: Applications → Create App Integration → SAML 2.0, and give it a name.",
    `Single sign-on URL ${acsUrl}, Audience URI (SP Entity ID) ${audience}.`,
    "Name ID format: EmailAddress. Application username: Email. With Okta's default format, Unspecified, every sign-in is refused, because no email address arrives.",
    "Next, then Finish. On the application's Sign On tab, under Attribute statements, add the two expressions below.",
    "Assignments → Assign: only the people and groups you assign can sign in.",
    "Sign On → Metadata details: copy the Metadata URL, paste it here, and name your email domains.",
  ];
}
