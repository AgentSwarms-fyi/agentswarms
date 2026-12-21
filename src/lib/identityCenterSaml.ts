// AWS IAM Identity Center as the identity provider (2026-12-20): what its
// console asks for and what to put in it. Admin → IAM → SSO shows these as
// steps; docs/deploy/AWS.md and the AWS handbook page give the same.
//
// What AWS's documentation says, read 2026-12-20:
// - A "customer managed SAML 2.0 application" is made in the console only: its
//   API, CloudFormation and Terraform cannot make one (sso-admin
//   CreateApplication: "does not support creating SAML 2.0 customer managed
//   applications"). So a deploy gives the two addresses, and a person adds the
//   application.
// - It needs an organization instance of Identity Center.
// - Identity Center sends no SCIM to applications: SCIM goes INTO it, from an
//   external provider. People are made here at their first sign-in.
import mapping from "@/lib/ssoAttributeMapping.json";

/** The attribute mappings to set on the application in Identity Center. */
export const IDENTITY_CENTER_ATTRIBUTES: {
  attribute: string;
  value: string;
  format: string;
}[] = [
  { attribute: "Subject", value: "${user:email}", format: "emailAddress" },
  { attribute: "email", value: "${user:email}", format: "unspecified" },
  { attribute: "name", value: "${user:name}", format: "unspecified" },
  { attribute: "given_name", value: "${user:givenName}", format: "unspecified" },
  { attribute: "family_name", value: "${user:familyName}", format: "unspecified" },
];

/** Each attribute above is one the provider's mapping reads (a test holds them together). */
export const MAPPED_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set(
  Object.values(mapping.keys).flatMap((k) => k.names),
);

/** The console's steps, in its own words, with the two addresses this install gives. */
export function identityCenterSteps(acsUrl: string, audience: string): string[] {
  return [
    "Open IAM Identity Center in the AWS console (an organization instance), then Applications → Customer managed → Add application.",
    'Choose "I have an application I want to set up", then SAML 2.0.',
    `Under Application metadata choose "Manually type your metadata values": Application ACS URL ${acsUrl}, Application SAML audience ${audience}.`,
    'Download the "IAM Identity Center SAML metadata file", then Submit.',
    "Actions → Edit attribute mappings: set the five below, then Save changes.",
    "Assign users and groups: only they can sign in.",
    "Back here: upload the metadata file and name your email domains.",
  ];
}
