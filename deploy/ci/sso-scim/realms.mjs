// The identity providers deploy/ci/sso-scim/run.sh signs in through: two
// Keycloak realms, written as import files.
//
//   acme  sends the email as the NameID, as AWS IAM Identity Center does with
//         Subject = ${user:email} (emailAddress), and Okta and Entra by default;
//         with the email, given and family name, a display name and groups.
//   beta  sends a persistent, opaque NameID, as some providers do: nothing in
//         it says who the person is, only the email attribute does.
//
//   node realms.mjs <out dir> <the app's public URL> <password>
//
// Users are throwaway test accounts on .test domains, one password for all.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [out, publicUrl, password] = process.argv.slice(2);
if (!out || !publicUrl || !password) {
  console.error("usage: node realms.mjs <out dir> <public URL> <password>");
  process.exit(2);
}
// GoTrue is the service provider: its entity ID and its ACS, under /auth/v1.
const entityId = `${publicUrl}/auth/v1/sso/saml/metadata`;
const acs = `${publicUrl}/auth/v1/sso/saml/acs`;

const attribute = (name, property) => ({
  name,
  protocol: "saml",
  protocolMapper: "saml-user-property-mapper",
  config: {
    "user.attribute": property,
    "attribute.name": name,
    "attribute.nameformat": "Basic",
    "friendly.name": name,
  },
});

const client = (nameIdFormat) => ({
  clientId: entityId,
  name: "AgentSwarms (test)",
  protocol: "saml",
  enabled: true,
  frontchannelLogout: false,
  redirectUris: [acs],
  attributes: {
    saml_assertion_consumer_url_post: acs,
    "saml.authnstatement": "true",
    "saml.server.signature": "true",
    "saml.assertion.signature": "true",
    // GoTrue signs nothing it sends: the request is checked by its issuer.
    "saml.client.signature": "false",
    "saml.force.post.binding": "true",
    saml_force_name_id_format: "true",
    saml_name_id_format: nameIdFormat,
    "saml.signature.algorithm": "RSA_SHA256",
  },
  protocolMappers: [
    attribute("email", "email"),
    attribute("givenName", "firstName"),
    attribute("sn", "lastName"),
    // Whether this address was ever proved, as Auth0 says it with every sign-in.
    attribute("email_verified", "emailVerified"),
    {
      name: "groups",
      protocol: "saml",
      protocolMapper: "saml-group-membership-mapper",
      config: {
        "attribute.name": "groups",
        "attribute.nameformat": "Basic",
        "full.path": "false",
        single: "false",
      },
    },
  ],
});

const user = (email, firstName, lastName, groups = [], emailVerified = true) => ({
  username: email,
  email,
  firstName,
  lastName,
  enabled: true,
  emailVerified,
  groups: groups.map((g) => `/${g}`),
  credentials: [{ type: "password", value: password, temporary: false }],
});

const realm = (name, nameIdFormat, users, groups) => ({
  realm: name,
  enabled: true,
  sslRequired: "none",
  loginWithEmailAllowed: true,
  groups: groups.map((g) => ({ name: g })),
  clients: [client(nameIdFormat)],
  users,
});

mkdirSync(out, { recursive: true });
const realms = {
  acme: realm(
    "acme",
    "email",
    [
      // Made by SCIM first, then signs in: one account, not two.
      user("ana@acme.test", "Ana", "Lopez", ["Engineering"]),
      // Signs in first: an account made at sign-in.
      user("ben@acme.test", "Ben", "Okafor", ["Finance"]),
      // Added by an admin with a password before SSO was set up.
      user("cy@acme.test", "Cy", "Park"),
      // The root admin's address: SSO may not sign in as it.
      user("root@acme.test", "Root", "Admin"),
      // An address on a domain the provider was not given.
      user("eve@elsewhere.test", "Eve", "Stone"),
      // Addresses that already have an account here: Fay's confirmed itself (no
      // mail), Gus's never was, Hal's was from its mail, Ivy's account had
      // another address and moved to this one, and SCIM renamed Lou's.
      user("fay@acme.test", "Fay", "Reid"),
      user("gus@acme.test", "Gus", "Moss"),
      user("hal@acme.test", "Hal", "Voss"),
      user("ivy@acme.test", "Ivy", "Chan"),
      user("lou@acme.test", "Lou", "Webb"),
      // Invited by an admin: one opened the invitation, for the other somebody
      // signed up with the invited address first.
      user("jon@acme.test", "Jon", "Hale"),
      user("kit@acme.test", "Kit", "Lund"),
      // Signed themselves up at the provider, which never proved the address:
      // Max's is a colleague's who has an account here, Nia's is nobody's.
      user("max@acme.test", "Max", "Imposter", [], false),
      user("nia@acme.test", "Nia", "Imposter", [], false),
    ],
    ["Engineering", "Finance"],
  ),
  beta: realm("beta", "persistent", [user("dee@beta.test", "Dee", "Ito")], []),
};
for (const [name, value] of Object.entries(realms))
  writeFileSync(join(out, `${name}-realm.json`), JSON.stringify(value, null, 2));
console.log(`realms: ${Object.keys(realms).join(", ")}; service provider ${entityId}`);
