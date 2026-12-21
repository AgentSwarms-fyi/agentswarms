# Access control (IAM) & SSO

> Part of the [AgentSwarms docs](../README.md#documentation).

The account whose email matches `ADMIN_EMAIL` is the instance's **bootstrap
superadmin** — sign in with it and open **Admin → IAM** (`/admin/iam`) to
manage everything else.

> **Claim it before the instance is reachable.** The bootstrap account is
> identified by an email address, and an address is a claim rather than a
> credential. Public signup is on by default, so whoever registers that address
> first becomes superadmin — and the IAM page then refuses to demote it. The
> server requires the address to be **confirmed**, so make sure Supabase is
> verifying email (Auth → Providers → Email → _Confirm email_); with
> confirmations off, every address is marked confirmed at signup and that
> defence does nothing. See
> [DEPLOYMENT.md → Bootstrap the operator](./DEPLOYMENT.md#bootstrap-the-operator).

## What it manages

It manages:

- **Users** — invite by email (Supabase sends the invitation) or create
  accounts with a temporary password; ban/unban; delete; promote additional
  superadmins. The bootstrap superadmin can never be demoted, and the last
  superadmin is protected — including against two demotions arriving at the
  same moment, which both used to pass a count taken before the delete. The
  count that decides is taken after it now, and a demotion that turns out to
  have removed the last superadmin is put back (R246). This matters more here
  than anywhere else: granting the role is itself superadmin-gated, so a
  deployment with none has nobody left who can make one.
- **Seats** — AgentSwarms is free for one user, the bootstrap superadmin
  (the root admin); a licence or trial key on Admin → Licence adds users,
  and each other user holds a seat. The Users list marks each one Root
  admin, Seat or No seat. A user added or invited here takes a seat at
  once, so at the limit **Add user** is refused with what to do; a SCIM or
  single sign-on user takes one at their first sign-in, and is refused it
  when none is free. Banning frees the seat and deleting frees it too; an
  unbanned user takes one again at their next sign-in, and **Unban** says
  so when none is free. A seat decides only who may sign in and whose API
  keys work: nobody's work is touched. Details: docs/DEPLOYMENT.md, "Seat
  licensing", and the handbook page _Licence & seats_.
- **Groups** — organize users; model rules and resource shares can target a
  whole group at once, and so can a customer key.
- **Keys** — under Settings, the credential encryption key and its re-encrypt
  sweep, and **Customer keys**: every user's stored credentials are under their
  own key, and a customer key (held by the app, or in the customer's own KMS)
  wraps the keys of the users and groups assigned to it. A user in groups
  assigned to two customer keys is refused a save until assigned directly; a
  change to a group's members, here or over SCIM, moves the users it touches.
  The documents chat generates and the copies of uploaded datasets are
  under the same user keys, and **Encrypt stored files** puts those stored
  before under them. A key in AWS KMS also has the store encrypt its members'
  lakehouse files, model artifacts and what their runs stage under it when
  the lakehouse is on S3, and **Re-encrypt lakehouse files** puts files
  written before under the right key.
  See [Customer keys and user keys](./KEY_MANAGEMENT.md#customer-keys-and-user-keys),
  [Stored files](./KEY_MANAGEMENT.md#stored-files)
  and [Lakehouse files](./KEY_MANAGEMENT.md#lakehouse-files).
- **Provisioning** — with SCIM 2.0 the identity provider creates users before
  they sign in, deactivates them when they leave, and keeps groups in step;
  see [Users and groups pushed from the IdP](#users-and-groups-pushed-from-the-idp-scim).
- **Model access** — allow rules on a user or group define what they may call
  (patterns: `*`, `openai/*`, or an exact model id; the allowed set is the
  union of all applicable rules). What **no rules** means is an instance
  policy, set under Settings → **Default model access**:
  - **Allow by default** (the default) — a user with no rules is unrestricted.
  - **Deny by default** — a user with no rules can call **no models** until a
    rule allow-lists them. Superadmins bypass deny mode, so the people who
    administer the allow-lists cannot lock themselves out. Flipping the
    toggle changes nothing for anyone who already has rules.

  Enforced server-side on every LLM call — playground, saved agents, swarm
  nodes, the API, and **public embeds**, which run their owner's stored model
  for anonymous visitors and are checked against the owner's effective rules
  on every request — and reflected in the model pickers.

- **Shares** — grant users or groups **read-only** access to any of fifteen
  resource types: knowledge base, SQL data table, secret, BI dashboard,
  semantic model, catalog source, integration, LLM key/credential,
  **database & warehouse connection**, **app source**, **AI analyst**,
  **lakehouse schema**, **ML model**, **ontology** or **schema registry**;
  recipients' agents can search/query them but never modify them. (A Sheets
  workbook is shared from the workbook itself, to view or to edit: see
  [Sheets → Sharing](./SHEETS.md#sharing).) A shared
  **connection** runs as its OWNER: the owner's credential is decrypted
  server-side and the grantee's queries run against the owner's warehouse, so
  a grantee gains the use of a connection without ever receiving its
  credential — see [Data sources](./DATA_SOURCES.md#sharing-a-connection-with-your-team).
  The one use refused is an ETL pipeline, whose code runs with every
  connection's credential in its environment (R419, VA-2026-10-25-45). A
  shared **secret** resolves only toward the hosts its owner lists under
  **Secrets → Allowed hosts**, only in a credential field, and never into code
  the grantee runs (VA-2026-10-25-30); the share dialog warns when a secret
  allows no host, since sharing it would then give nothing usable. An
  **ontology** grant gives its published version: the grantee explores, asks,
  proposes and requests actions as themselves, and its row filter
  (`Type.property`) and mask (`Customer.email`) apply in every query — see
  [Enterprise Ontology](./ENTERPRISE_ONTOLOGY.md#access-sharing-and-policy). A
  **schema registry** grant lets the grantee read its schemas and versions on
  the page and through the registry API with their own keys; registering,
  changing and deleting stay with its owner ([Schema registry](./SCHEMA_REGISTRY.md)). Dataset and dashboard grants also
  take a **row filter** (only rows whose column matches the listed values) and
  a **column mask** (named columns are removed entirely, not blanked). Both
  are enforced **inside the database** — a grantee cannot read a shared
  dataset's raw rows at all; every read goes through a security-definer
  function that applies the restriction first, so masks hold whether the data
  is reached through the SQL workbench, an agent tool, or the REST API. A
  dataset's **column list** follows the mask too: a grantee cannot read the
  dataset's own row when a mask applies, since its column list is the owner's,
  and lists it through `shared_datasets()` and `shared_dataset_columns()`,
  which leave the masked columns out (R491). So does the **grant** itself,
  whose mask is a list of column names: a grantee reads their own grant
  directly only when it masks nothing. A grant with a mask is read by
  superadmins (the IAM console) and by the server, which applies it, and the
  grantee's own session learns from `my_resource_grants()` its row filter and
  _whether_ it masks, never which columns (R492). A semantic model's or an
  ontology's masked fields are part of the definition its grantee reads, so the
  app names them there on purpose ("hidden fields: …"); the mask hides their
  values. A mask matches a column without
  regard to case or surrounding spaces. When
  several grants apply to the same person the effect is **union of access**:
  row filters combine (any allowing grant admits the row) and column masks
  intersect (a column is hidden only when _every_ grant hides it), so holding
  two grants never leaves someone with less access than one alone.

  One deliberate exception to "grants only add": knowledge-base documents
  synced from a connected service (Google Drive, Notion, SharePoint, Dropbox)
  can carry a per-source **access scope** — _Only me_, or _Match source
  permissions_ (sharing mirrored per document from the provider). That scope
  filters retrieval **inside** a granted knowledge base and belongs to the
  source's owner, not to the grant. See
  [Knowledge bases](./KNOWLEDGE_BASES.md#access-control).

  Everything above is **deny-by-default**: every resource table is owner-only
  under row-level security, grants are strictly additive read-only SELECT
  policies, and the headless execution paths (swarms, schedulers, embeds)
  re-derive the same grant set explicitly rather than trusting the caller.
  The deliberate exceptions are the public demo samples and public metadata
  (profiles, the AI model catalog).

- **Settings** — flip the instance to **invite-only**: public self-signup
  (including OAuth) is rejected at the database level, while invited,
  admin-created, SCIM-provisioned and SSO-provisioned users still get in.
  The check runs when the new account's transaction commits
  (`20270103000000_signup_policy_at_commit.sql`), because Auth writes what
  marks an account as admin-added or invited after it creates the row;
  `deploy/ci/signup-policy/run.sh` shows it on a real Auth. The sign-up page
  asks `/api/auth/signup-open` and says the instance is invite-only before
  anyone tries.
- **SSO** — connect enterprise identity providers (AWS IAM Identity Center,
  Okta, Microsoft Entra ID, Google Workspace, or any SAML 2.0 provider) so
  people sign in with their work account. The tab shows the two values to
  paste into the provider's SAML application (ACS URL and Entity ID), takes its
  metadata URL, XML or file plus the email domains it covers, and adds a
  "Continue with single sign-on" flow to the login page. Identity Center, Okta
  and Auth0 have steps of their own in the Add provider dialog, and there are
  sections below for [Okta](#okta-step-by-step), [Auth0](#auth0-step-by-step)
  and [Active Directory and LDAP](#active-directory-and-ldap). A provider can be
  edited: its domains, or new metadata when its certificate is renewed.
  Optionally **require SSO** (below).

  > SAML must be enabled for Auth first. The AWS deployments, the Helm chart on
  > EKS and `scripts/setup-selfhosted.sh` (the `tiny` size too) turn it on with
  > a key they make. Hosted Supabase → **Authentication → Sign In / Up → SSO
  > (SAML 2.0)**, a Pro-plan feature. Any other self-hosted Auth →
  > `GOTRUE_SAML_ENABLED=true` with a `GOTRUE_SAML_PRIVATE_KEY`. The SSO tab
  > says so if it is not enabled yet.

### Deleting an account, and recovering it

Deleting an account (Admin → IAM → Delete, or the person's own **Delete my
account**) holds it for the window in **Admin → IAM → Settings → Data
retention → Deleted accounts** (30 days by default):

- It is banned and its sessions end: every browser still signed in to it signs
  out within a minute, at once when its tab comes back into view, and as soon
  as the app is opened, and says "Your account was deleted".
- Nothing it owns is touched, but nothing acts as it either: its API keys,
  embeds, published dashboards, Delta Sharing tokens, workflow and ETL trigger
  tokens, Slack and Teams apps and scheduled work all stop.
- Admin → IAM lists it as **Deleted**, with when, by whom and until when.
  **Recover account** gives it back with the same email and password, and
  everything above works again. **Delete permanently now** does not wait.
  Ban, Unban and Make superadmin are refused for it, over SCIM too.
- Signing in with its address says when it was deleted and until when an
  administrator can recover it. An email tells the person the same, and
  another when it is recovered, where a mailer is configured.

When the window ends the maintenance pass deletes it for good, with
everything it owns, and it leaves the list. A window of 0 deletes at once,
with no recovery. A change to the window applies to accounts deleted from then
on. After a permanent delete the sign-in page still says the account was deleted
for the window, from a SHA-256 of the address (never the address). Migrations
`20270101000000_deleted_account_notice.sql` and
`20270102000000_account_recovery.sql` add this.

An account the **identity provider** deletes (SCIM `DELETE /Users/{id}`) is held
the same way, listed as deleted by `scim:` and the token's label, and leaves the
groups the provider keeps. To the provider it is gone: not found, not listed.
If the provider sends the person again they get the same account back, with
everything it owned. An account an **admin** deleted is another matter: the
provider sees it as inactive and cannot bring it back. Up to 2.2.0 such a delete
was permanent at once, on the ground that a provider keeps its own recycle bin.
Some keep none, and send it for everybody who loses access to the application
(`20270111010000_scim_delete_is_held.sql`). To erase somebody at once after the
provider deleted them, use **Delete permanently now**.

### Who is asking: a refusal versus a check that failed

Every server function and API route first asks whose token it was handed, through
`src/utils/callerLookup.server.ts`. The answer is one of two kinds:

| What happened                                                                                                                                                                          | What the caller gets                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **The token was refused.** It was malformed or wrongly signed, its session is gone, or its user is unknown (a 4xx from the auth server, or `AuthInvalidJwtError` from reading the JWT) | 401, with the message that route has always given ("Unauthorized", "Not signed in", "Invalid session")                    |
| **The check itself failed.** A network error, a 429, a 5xx, or a reply that would not parse                                                                                            | 503, "Could not check who you are just now. Nothing was done; try again in a moment." (the reason goes to the server log) |

Before R297 the second case was reported as the first, so a signed-in person was told they were not.
Agent Chat had the sharper version. A user it could not identify skips the IAM model rules and the
budget cap, so a failed check ran that turn ungoverned on a good token. Now it answers 503 instead.
`callerLookupFailure.test.ts` holds every `auth.getUser` and `auth.getClaims` in `src` to the helper,
or to a `// caller-lookup:` comment at the site that says why it need not.

In the browser, the signed-in user is read from the session the browser already holds
(`src/lib/sessionUser.ts`), not asked of the auth server. The server checks the token on every request
anyway. Before R298, one failed request to the auth server had three effects: the skill editor said "Not
signed in" on Save, "Duplicate to my skills" did nothing, and the SQL engine could read a dataset shared
with you as empty.

## Use cases

Every walkthrough below uses the tabs on **Admin → IAM**: _Users_, _Groups_,
_Access_, _Attributes_, _Budgets_, _SSO_ and _Settings_.

### Contractors may only use one inexpensive model

You have a group of external contractors who should build and test agents but
never run the frontier models the rest of the company pays for.

1. **Settings → Default model access → Deny by default.** From now on a user
   with no rules can call no models at all. Nobody who already has rules is
   affected, and superadmins bypass deny mode, so you cannot lock yourself out.
2. **Groups →** create _Contractors_ and add the accounts.
3. **Access →** add a model rule on the _Contractors_ group. A rule is a
   pattern: `*`, a provider prefix such as `openai/*`, or one exact model id.
   Grant the single model you are willing to pay for.

The rule is enforced on the server for every call the contractor's work
makes — the playground, saved agents, swarm nodes, the API, and a public embed
of their agent, which runs its owner's stored model and is re-checked against
the owner's rules on every anonymous request. The model pickers only show what
the rules allow, so the restriction is visible before it is enforced.

### Give the team a warehouse without giving anyone its password

A data engineer owns the production Postgres connection and the whole
analytics group needs to query it from agents and the SQL workbench.

1. The owner creates the connection once under **Integrations → Data
   sources** and tests it.
2. On **Admin → IAM → Access** the owner (or a superadmin) shares the
   connection with the _Analytics_ group, read-only.
3. Each analyst's agents can now query it. The credential never leaves the
   server: a shared connection runs **as its owner** — the owner's stored
   secret is decrypted server-side and the grantee's queries run against the
   owner's warehouse. Revoking the share stops the access; nothing needs to
   be rotated, because nothing was handed out.

### Regional analysts see only their own rows

One `sales` table, three regions, and each regional lead may see only their
region — and never the `margin` column.

1. Share the dataset with each lead (or with a per-region group) on
   **Access**, adding a **row filter** on `region` and a **column mask** that
   removes `margin`.
2. For a single grant that adapts to whoever is looking, set each viewer's
   region on the **Attributes** tab and reference the attribute in the filter:
   one grant, per-viewer rows.

Both restrictions are enforced **inside the database**: a grantee cannot read
the raw table at all, every read goes through a security-definer function that
applies the filter and mask first, so the result is the same through the SQL
workbench, an agent tool or the REST API. Nor can a lead read the mask off
their own grant: it names `margin`, so their grant is served to them without
it. When someone holds two grants, rows
combine (any allowing grant admits the row) and masks intersect (a column is
hidden only when every grant hides it) — a second grant never reduces access.

### Work accounts only

Security wants every login to go through the corporate identity provider.

1. Enable SAML on your Supabase project first (hosted: **Authentication →
   Sign In / Up → SSO (SAML 2.0)**; self-hosted GoTrue: `GOTRUE_SAML_ENABLED`
   and a private key). The **SSO** tab tells you if this is still missing.
2. On **SSO**, copy the ACS URL and Entity ID into the IdP's SAML app, and have
   it send the person's email address: as the Name ID in the `emailAddress`
   format, or as an `email` attribute. Without one every sign-in is refused.
   Then paste the IdP's metadata URL or XML and list the email domains it
   covers. The login page gains _Continue with single sign-on_.
3. Once someone has signed in through the provider successfully, turn on
   **Require SSO**. It holds on the server, not only on the login page: Auth's
   token hook refuses a token unless the session began with a SAML sign-in, so
   a password or social sign-in gets nothing, and a session begun with one ends
   at its next refresh, within the hour. The **root admin** is not held to it:
   its password, at `/login?native=1`, is the way in when the provider is down
   (`20270109010000_require_sso_and_end_sessions.sql`).

SSO-provisioned users get in even when the instance is **invite-only**
(Settings), so you can close public signup at the same time.

**One account per person.** An account that already exists on one of a
provider's domains, added by an admin or made by SCIM, signs in through the
provider into that account, with its groups, seat and work. Auth on its own
never links a single sign-on to an existing account, and made a second, empty
one; the app gives such accounts the provider's identity under their own email
when the provider is saved, and whenever an account is made or its email
changes (`20270109000000_sso_one_account.sql`). Two sign-ins are refused
instead, with the person told to ask an administrator: one with the **root
admin's** address, which never signs in by single sign-on, and one with an
address that is not on a domain the provider was given, whatever it says.

**Only when the address was proven.** With public sign-up open, anyone can type
a colleague's address into the sign-up form, and an install that sends no mail
confirms it unasked. Single sign-on therefore opens an account that already
exists only when somebody other than its holder stands behind the address it has
now (`20270110000000_sso_proven_addresses.sql`):

| The account                                                                  | A single sign-on with its address                                                               |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Added by an admin, or made by SCIM                                           | Opens it                                                                                        |
| Signed up or invited, and confirmed from the mail (a changed email: its own) | Opens it                                                                                        |
| Signed in with a social provider that verified the address                   | Opens it                                                                                        |
| Signed up and never confirmed                                                | Opens it, and removes the password it was made with                                             |
| Signed up where no mail is sent, so nothing proves it                        | Refused, until an admin links it. Its holder keeps signing in with the password in the meantime |

The last kind is listed under **Admin → IAM → SSO → Identity providers**: _N
accounts not linked → Review_. Link the ones you know belong to the person the
address names; whoever signed one up keeps its password. Delete any other in the
Users tab, then **permanently**: a deleted account holds its address while it can
be recovered, and only after that can the address's owner sign in. Review them
before turning **Require SSO** on: with it, an account that is not linked has no
way in.

**Without single sign-on nothing changes.** With no identity provider, sign-up,
sign-in, invitations, password resets and closed public sign-up work as they
always have, and with one that is not required, passwords work beside it.

### Users and groups pushed from the IdP (SCIM)

SSO lets people sign in; it does not create them before they do, deactivate
them when they leave, or keep groups in step. **SCIM 2.0 provisioning** does:
the identity provider pushes users and groups to the platform as they change
in the directory, and an offboarded person is deactivated here the same
minute.

1. On **SSO → Provisioning (SCIM)**, mint a provisioning token with a label
   (one per IdP application). The token is shown once; only its hash is kept.
   A double Enter in the label field mints one token: the key and the Mint
   token button share one in-flight guard.
2. In the IdP, enable provisioning on the SAML application and give it the
   base URL `https://<your host>/api/scim/v2` with the token as the bearer
   token. Okta: _Provisioning → Integration → SCIM connector base URL_, unique
   identifier `userName`, authentication _HTTP Header_, then the three switches
   under _To App_ ([below](#okta-step-by-step)). Microsoft Entra ID:
   _Provisioning → Admin credentials → Tenant URL + Secret token_. Both test
   the connection immediately.
3. Assign users and groups to the application. What the IdP does from then
   on and what happens here:

| The IdP sends                                   | Here                                                                                                                                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /Users`                                   | An account is created, confirmed, and passes the invite-only gate; first and last name land on the profile                                                                                                                  |
| `PUT` or `PATCH` with `active: false`           | The account is banned (the same ban the IAM page applies): its sessions end at once, its API keys stop working, and its seat is freed. Storage and Realtime honour a token already issued until it expires, within the hour |
| `PUT` or `PATCH` with `active: true`            | The ban is lifted                                                                                                                                                                                                           |
| `PUT` / `PATCH` names, `userName`, `externalId` | The profile and the sign-in email follow                                                                                                                                                                                    |
| `DELETE /Users/{id}`                            | The account is deleted, and [recoverable](#deleting-an-account-and-recovering-it) for the window. Okta never sends this; Entra does for a hard delete, authentik for everybody who loses the application                    |
| `DELETE /Groups/{id}`                           | The group is deleted, with the grants, model rules and budgets made on it. There is no recovering those                                                                                                                     |
| `POST /Groups`, `PUT` or `PATCH` members        | An IAM group is created or its members changed — grants and model rules on the group apply at once                                                                                                                          |
| `GET /Users?filter=userName eq "…"`             | The lookup IdPs do before creating, so a user who already exists is matched, not duplicated                                                                                                                                 |

Three rules hold whatever the IdP says. **A superadmin cannot be deactivated
or deleted over SCIM** — the request is refused with a 403 the IdP shows its
admin, so a misconfigured push or a leaked token cannot take the last way in;
demote the account in IAM first. Every SCIM write is an audit event under
the token's label (`scim:<label>`), so the trail says the IdP did it, not a
person. And **a read that fails is a 503, never an answer**: the IdP acts on
"no members", "no such group", "no such user", "not a user" and "invalid
token", so none of them is ever said about a read that did not happen. Okta
and Entra retry a 503. Before R248 a failed member read made a group look
empty, and a push removing someone from it removed no one and returned 200.

The endpoint supports filtering by `userName`, `externalId`, `emails.value` and
`id` with `eq`, PATCH in both the Okta (path-less) and Entra (path) dialects,
and paging with `startIndex` and `count`; a filter and a page are one query on
the accounts table, however many accounts there are
(`20270109020000_scim_user_lookup.sql`). `attributes` and
`excludedAttributes` are honoured: Entra reads groups without their members. It declares bulk, sorting and ETags
unsupported in `ServiceProviderConfig` rather than half-implementing them.
Requests with a working token are rate limited across all tokens
(`SCIM_RATE_LIMIT_PER_MIN`, default 1500, the 25 a second Entra asks for), and
one too many is told to wait with `Retry-After`; requests without a token have an
allowance of 300 of their own per address, so strangers cannot use up the
provider's. Revoke a token on the same tab; the IdP's next request gets a 401
and the attempt is audited.

### Okta, step by step

Followed on a real Okta org on 21 December 2026 (Okta 2026.50). With every
screen: [the Okta guide](https://agentswarms.fyi/docs/iam/okta), also in the app
at `/docs/iam/okta`. One Okta application does both jobs; sign-in works without
provisioning.

**Sign-in.** _Applications → Create App Integration → SAML 2.0_:

| Field in Okta               | Set it to                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| Single sign-on URL          | `https://<your address>/auth/v1/sso/saml/acs`                                 |
| Audience URI (SP Entity ID) | `https://<your address>/auth/v1/sso/saml/metadata`                            |
| Name ID format              | **EmailAddress**. Okta's default sends no email, and every sign-in is refused |
| Application username        | **Email**. Okta's default names accounts after the Okta username              |

Then, on the application's _Sign On_ tab, add two _Attribute statements_, or
people are asked for their name: `firstName` as `user.profile.firstName`, and
`lastName` as `user.profile.lastName`. Assign people or groups, copy the
_Metadata URL_ from the same tab, and give it to **Admin → IAM → SSO → Add
provider → Okta** with your email domains.

**Provisioning.** _General → App Settings → Edit → Provisioning: SCIM_ adds a
_Provisioning_ tab. Under _Integration_: the base URL and token as above, unique
identifier `userName`, authentication _HTTP Header_ (the token alone; Okta adds
`Bearer`). Then **_To App_ → Edit → Create Users, Update User Attributes and
Deactivate Users**: Okta leaves all three off, and until they are on nothing is
sent. Leave _Sync Password_ off. People assigned before that are sent with
_Assignments → Provision User_.

**Groups.** _Push Groups → Find groups by name_. Push other groups than the one
the application is assigned with: Okta does
[not support one group doing both](https://help.okta.com/oie/en-us/content/topics/users-groups-profiles/app-assignments-group-push.htm).
When someone leaves such a group, the group Okta sends still has them in it: they
are deactivated here but stay in the group, and would have its access again if
reactivated. _Push now_ on the group sends the whole list again and corrects it.

A superadmin Okta tries to deactivate stays active: Okta logs our reason
("This account is a superadmin; SCIM cannot deactivate it. Demote it in IAM
first.") and leaves a task under _Dashboard → Tasks_.

Okta calls the SCIM address from its own servers, so it must answer on the
internet over HTTPS. Sign-in goes through each person's browser and does not
need that.

### Auth0, step by step

Followed on a real Auth0 tenant on 21 December 2026. With every screen: [the
Auth0 guide](https://agentswarms.fyi/docs/iam/auth0), also in the app at
`/docs/iam/auth0`. Auth0 signs people in; it sends no SCIM to applications, so
an account is made at the first sign-in and leavers are banned here.

1. _Applications → Create Application → Regular Web Application_.
2. On its _Addons_ tab, _SAML2 Web App_. In _Settings_, _Application Callback
   URL_ is `https://<your address>/auth/v1/sso/saml/acs`, and nothing else has to
   change. Scroll down, _Enable_.
3. On the addon's _Usage_ tab, copy the link address of _Download_ beside
   _Identity Provider Metadata_, and give it to **Admin → IAM → SSO → Add
   provider → Auth0** with your email domains.
4. _Authentication → Database →_ your connection _→ Disable Sign Ups_: a new
   tenant lets anyone make themselves an account.

**Only a verified address opens an account.** Auth0 says with every sign-in
whether it has verified the address. When it says no, the sign-in is refused
(`20270111000000_sso_unverified_email.sql`); any other provider that sends
`email_verified` is held to it too, and one that says nothing is trusted, as
your own directory. Verify the person in Auth0 (_User Management → Users →_ the
person _→ Edit_ under the email _→ Set email as verified_), and for people who
reach Auth0 from Entra ID or AD FS, set _Email Verification_ on that connection.

> Up to 2.2.0 this was not read: somebody who signed up at your Auth0 with a
> colleague's address, on one of your domains, was signed in to that colleague's
> account. Look in Auth0 for unverified people on your domains. To end the
> sessions of an account they may have reached, ban it and unban it.

### Active Directory and LDAP

This app speaks SAML and SCIM, not LDAP, so an identity provider stands between
it and a directory: Entra ID, Okta or Auth0 if you have one that already reads
it, AD FS (sign-in only), or one you run yourself. With every screen: [the
directory guide](https://agentswarms.fyi/docs/iam/active-directory), also in the
app at `/docs/iam/active-directory`.

Tested on 21 December 2026 with authentik 2026.11 in front of a Samba 4 domain
controller, which speaks Active Directory's protocols, and of OpenLDAP 2.6. Not
tried: Windows Server, AD FS, a real Entra ID. For Entra, the SCIM checks
Microsoft publishes pass (`deploy/ci/sso-scim/entra.mjs`).

What decides whether it goes well:

- **Read over LDAPS**, with the domain controller's authority chosen in the
  provider: left empty, authentik believes any certificate.
- **Choose people and groups before the first sync.** By default authentik sends
  everybody and every group, down to Windows' own. Bind the application to the
  groups who may use it, and set the SCIM provider's _Group Filter_.
- **Narrowing it later deletes**: a group no longer sent is deleted here with the
  rules made on it; a person who loses the application is deleted here too, and
  recoverable.
- **Disable leavers; do not only delete them.** Disabled in the directory, they are
  deactivated here at the next sync. Deleted there, they cannot sign in again, but
  authentik sends no word of it (not with _Delete Not Found Objects_ on either), so
  the account here stays active and a session goes on until you ban it.
- **The directory is read every two hours.** A leaver's password stops at once; a
  session here ends at the next sync. When that is too long, run the sync or ban
  them here.
- **No email address, no account.** The sign-in name may differ from it.
- **Groups inside groups are not unfolded**: only direct members count.
- **A changed password**: Active Directory itself accepts the old one for up to an
  hour. To shut somebody out now, disable the account.
