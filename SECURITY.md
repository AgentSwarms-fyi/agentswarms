# Security

How this application protects credentials and data, what it deliberately does
not do, and how to report a problem. Every mechanism below names the file that
implements it, so a claim here can be checked rather than trusted.

- [Reporting a vulnerability](#reporting-a-vulnerability)
- [Credential encryption](#credential-encryption)
- [Rotating the credential key](#rotating-the-credential-key)
- [Secret references](#secret-references)
- [Access control](#access-control)
- [Outbound request protection (SSRF)](#outbound-request-protection-ssrf)
- [Query safety](#query-safety)
- [Code execution](#code-execution)
- [Auditing](#auditing)
- [Deployment responsibilities](#deployment-responsibilities)
- [Security assessments](#security-assessments)
- [What this project does not claim](#what-this-project-does-not-claim)

---

## Reporting a vulnerability

Please **do not** open a public GitHub issue. Email **hello@agentswarms.fyi**
with a description and impact, steps to reproduce (a minimal proof of concept
helps), and a suggested fix if you have one. We will acknowledge as soon as we
can and follow up once triaged. Please allow a reasonable period before public
disclosure.

Numbered releases exist as git tags and GitHub Releases from `v1.0.0`. `main`
is the development branch and is where fixes land first; there is no separate
long-term support matrix.

---

## Credential encryption

Provider API keys, warehouse and database passwords, SaaS connector
credentials, MCP bearer tokens, Git tokens and everything stored in **Secrets**
are encrypted at rest before they reach the database, each user's under that
user's own key.

| Property       | Value                                                                                                                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Algorithm      | **AES-256-GCM** (authenticated — tampering fails, never silently)                                                                                                                                                                                             |
| Key            | `KMS_PROVIDER=env` (default): `SHA-256(PROVIDER_CREDS_SECRET)`. `KMS_PROVIDER=vault`, `aws`, `azure`, `gcp` or `oci`: a random 32-byte data key, stored wrapped by a Vault Transit, AWS KMS, Azure Key Vault, Cloud KMS or OCI Vault key that never leaves it |
| IV             | 12 random bytes, fresh per encryption                                                                                                                                                                                                                         |
| Stored shape   | `{ ciphertext, iv, kid }`, base64                                                                                                                                                                                                                             |
| Implementation | `src/utils/providers/crypto.server.ts` (the cipher), `src/utils/kms/` (the keyring and providers) — server-only, never imported client-side                                                                                                                   |

With an external provider the app holds a **permission to unwrap** the data
key, not the key: the unwrap happens once per process start, a process that
cannot unwrap refuses to start, and Vault's audit log, CloudTrail or Key
Vault's diagnostic logs record every use (AWS KMS calls carry the encryption context
`agentswarms:purpose=credential-data-key`, which a key policy can require). The stored ciphertext
is the same either way, so switching is a rotation — the env secret stays
accepted for reading until the sweep has moved every row. Setup and the
failure modes are in [KEY_MANAGEMENT.md](./docs/KEY_MANAGEMENT.md).

**User keys and customer keys.** Under that key, every user's values are
under a key of their own, and a **customer key** (held by the app, or a key in
the customer's own AWS KMS, Azure Key Vault, Cloud KMS, OCI Vault or Vault
Transit) wraps the user keys of the users and IAM groups assigned to it.
Erasing a user's key, destroying a customer key, or the customer revoking
theirs leaves what those users stored unreadable, and nobody else's, within
`DATA_KEY_CACHE_SECONDS` (300 by default) in every process. A key that cannot
be had is an error that says why; a value is never written under another key
in its place. Erasure in the app does not reach a database backup taken
before it; deleting a customer key in the customer's own KMS does. These keys
cover the credentials above, the documents chat generates, the copies of
uploaded datasets, what agents remember about each user, and chat history
with agents, swarms and AI Analyst, what model calls and swarm runs keep, and what
approval requests and notifications say (encrypted by the app), and, for a key
in a KMS the object store can use, lakehouse files, model artifacts and run
staging (encrypted by the store). Knowledge-base text and datasets' rows are not
under them yet; the design is in
[KEY_MANAGEMENT.md](./docs/KEY_MANAGEMENT.md#data-beyond-credentials-design).

**None of this needs setting up.** User keys are made automatically under the
deployment key, and an external KMS and customer keys are optional: nothing is
turned off without them. New to keys? Start with
[KEY_MANAGEMENT.md, Start here](./docs/KEY_MANAGEMENT.md#start-here).

`PROVIDER_CREDS_SECRET` has **no default**. If it is missing the code throws
rather than falling back to a built-in key, so a misconfigured deployment fails
loudly instead of encrypting everything under a value an attacker could read in
the source.

The setup scripts generate one on first run (32 bytes from a CSPRNG, hex
encoded — `scripts/setup.sh`, `scripts/setup.ps1`), which is why you may never
have typed it.

**Three consequences worth understanding:**

1. **That secret protects every stored credential.** Anyone holding both your
   `.env` and a database dump has all of them. Treat it like a password-manager
   master key.
2. **Lose it and the data is unrecoverable.** There is no escrow. A different
   secret derives a different key. Back it up.
3. **It is not a substitute for database access control.** Encryption at rest
   protects a stolen dump; it does not protect a live connection with valid
   credentials.

## Rotating the credential key

Rotation is supported and does not require downtime. Ciphertext carries a
`kid` — a **fingerprint of the writing key**, derived as
`SHA-256("agentswarms/creds-kid/v1|" + secret)`. The domain separator matters:
without it the fingerprint would be the first bytes of the AES key itself, so
publishing it in every row and in the admin UI would publish key material. It
identifies which key wrote a row and reveals nothing else.

| Variable                    | Meaning                                                                        |
| --------------------------- | ------------------------------------------------------------------------------ |
| `PROVIDER_CREDS_SECRET`     | The **current** key. Everything new is encrypted with it.                      |
| `PROVIDER_CREDS_SECRET_OLD` | Zero or more **previous** keys, comma-separated, accepted for decryption only. |

**To rotate:**

1. Put the new secret in `PROVIDER_CREDS_SECRET` and move the old one to
   `PROVIDER_CREDS_SECRET_OLD`.
2. Restart. Both keys now decrypt; everything written from here uses the new one.
3. Open **Admin → IAM → Settings → Credential encryption key**. It shows the
   current fingerprint and how many stored values are on which key.
4. Run **Re-encrypt to current key**.
5. When nothing is left on the old key, remove `PROVIDER_CREDS_SECRET_OLD`.

The sweep is **idempotent** — values already on the current key are skipped —
and **fails safe**: a value that cannot be decrypted under any configured key is
counted, reported, and left byte-identical rather than replaced. A wrong keyring
costs you an error message, not your credentials.

> [!WARNING]
> **The sweep is global and the forward direction is not reversible by
> reverting `.env`.** It re-encrypts every stored credential in the instance to
> whatever key is currently configured. If you sweep and then put the old secret
> back as `PROVIDER_CREDS_SECRET` without listing the new one in
> `PROVIDER_CREDS_SECRET_OLD`, every credential becomes unreadable. Check the
> fingerprint and the counts on the Settings card **before** running it — that
> panel is the dry run.

Implementation: `crypto.server.ts` (keyring, fingerprints, deep re-encryption),
`keyRotation.server.ts` (the table sweep), `keyRotation.functions.ts`
(superadmin gate + audit). Behaviour is pinned by `tests/unit/keyRotation.test.ts`,
including that an undecryptable value is preserved rather than destroyed.

## Secret references

Anywhere a credential is accepted you can write `{{secret:NAME}}` instead of
pasting the value. It is resolved **on the server at call time** and never sent
to the browser, so someone who can edit a swarm, a connection or an integration
still cannot read the secret.

Resolution enforces per-user access: `resolveSecretRefs` (`utils/secrets.server.ts`)
returns your own secret, or one shared with you through IAM, and **throws
naming the secret** if neither applies — it is never quietly replaced with an
empty string, which would turn a credential problem into an unauthenticated
request some APIs answer with `200`.

The fields that resolve references are listed exactly in the in-app
**Docs → Secrets** page. A reference written anywhere else is passed through as
literal text.

## Access control

- **Row Level Security** is enabled on user data. Resources — knowledge bases,
  datasets, secrets, dashboards, connections — are **owner-only plus explicit
  grants**, not readable by default.
- **IAM** (`Admin → IAM`) provides users, groups, per-resource grants with
  optional row filters and column masks, model allow-lists, and group budgets.
- **Model access** can be set to allow-by-default or **deny-by-default**, where
  a user with no rule can call no model until allow-listed. Superadmins bypass
  deny mode so you cannot lock yourself out.
- **Shared resources are read-only** and, for the resources that carry a
  credential, run **as their owner** — a grantee's query hits the owner's
  warehouse under the owner's credentials, and the credential itself is never
  exposed.
- **A shared AI analyst is the exception, deliberately.** It carries no
  credential of its own, so a grant conveys the right to USE it and nothing
  else: the grantee's questions are compiled and run **as them**, under their
  dataset grants, their warehouse access, their row filters and column masks.
  A shared analyst can therefore return different numbers to different
  readers, which the share dialog states before the grant is made. Saved
  analyses are **not** shared — a thread holds result samples fetched under
  the author's access, and exposing those to a narrower reader would leak
  precisely the rows their row filters exist to withhold.
- **Embed keys are capability tokens, not authentication.** A key lives in the
  host page's HTML, so every visitor holds the same one; what bounds it is the
  domain allow-list, per-key budget, rate limit, expiry and instant
  deactivation. A dashboard embed can additionally **require a signed viewer**:
  the host's backend mints a short-lived HMAC token naming the viewer's
  attributes, and those become row filters over the served results. The
  signature is verified before the payload is parsed and compared in constant
  time; the signing secret is shown once and stored under the credential
  envelope. Every failure — missing, malformed, expired, forged, missing a
  required attribute, or an unreadable secret — is a **403 stating the
  reason**, never a fallback to the owner's unfiltered view. Widgets whose
  stored results do not project the scope column cannot be narrowed and are
  **withheld with that reason**, since an aggregate already contains every
  customer. See `docs/BUSINESS_INTELLIGENCE.md`. A key can only name a
  resource its owner owns: the `embed_keys` policy checks it on every write
  (`20261101000000`, VA-2026-10-25-32), and every embed endpoint checks it
  again before serving.
- **An embedded AI Analyst is the most exposed embed type, deliberately
  bounded.** Unlike a dashboard embed (stored snapshots the owner already
  computed), it accepts a free-form question and runs the full reasoning loop
  server-side **as the owner**. What bounds it is the analyst's own configured
  `source` — the named local datasets, or the one warehouse connection — plus
  the owner's IAM model rules and semantic row filters/column masks, which
  still apply because the compile happens under the owner's id. Generated SQL
  and compiled semantic queries are stripped from the response server-side
  (`sanitizePublicTurn`), so visitors never receive internal table or column
  names; the governed model's name survives as trust evidence. Analyst turns
  are rate-limited harder than dashboard questions (5/min per key) and metered
  to the embed key so the per-key budget cap applies. Signed viewers do **not**
  extend here: they filter stored results, and partial enforcement over
  freshly generated SQL would vouch for less than it appears to.
- Admin server functions are gated by `requireSuperadmin` (`utils/iam.server.ts`).

## Outbound request protection (SSRF)

Several features fetch a URL supplied by a user or chosen by a model (the swarm
`http` node, the `web_browse` tool, A2A remote agents, catalog crawling). All of
them go through `assertPublicUrl` / `safeFetch` in `utils/ssrfGuard.server.ts`.

- **Always refused, and nothing can enable them:** link-local and cloud
  instance metadata (`169.254.0.0/16`, including `169.254.169.254`), the IPv6
  equivalents, `fd00:ec2::254`, `0.0.0.0/8`, multicast, and the unspecified
  address. Both spellings of IPv4-mapped IPv6 are recognised, including the
  compressed `::ffff:a9fe:a9fe`.
- **The hostname is resolved and every returned address is checked**, so a
  public name whose A record points somewhere private is refused. Verified
  against a live host: a public hostname resolving to `127.0.0.1` is blocked at
  resolution, not merely by string match.
- **Every redirect hop is re-validated**, so a public URL cannot `302` into a
  blocked range.
- **Ordinary private networks** (RFC1918, loopback, CGNAT, IPv6 ULA) are allowed
  by default because self-hosted model servers and in-cluster MCP live there.
  Set `BLOCK_PRIVATE_NETWORK_FETCH=true` to refuse those too. The A2A proxy
  always refuses them regardless, because it returns the response body to the
  browser.
- Only `http` and `https` are permitted.

## Query safety

- Warehouse queries are **read-only**: only `SELECT` / `WITH` / `SHOW` /
  `DESCRIBE` / `EXPLAIN` are accepted, enforced server-side in
  `utils/warehouse/drivers.server.ts`. A `DROP` is refused with an explicit
  message. The check reads quotes and comments the way each database does
  (`src/lib/sqlLexer.ts`). On SQL Server, where a statement needs no `;` to
  follow another, it also refuses SQL Server's statement words (`SHUTDOWN`,
  `BACKUP`, `KILL`, `DBCC`, …), pinned by `tests/unit/tsqlBatchStatements.test.ts`.
- **PostgreSQL-family queries run in a `READ ONLY` transaction that is rolled
  back.** A text check cannot see what a function does, so a `SELECT` that
  calls one which writes, or `setval()`, is refused by the database itself;
  and a setting (`set_config`) or an advisory lock a query takes does not stay
  on the pooled connection for the next person who uses it. Pinned by
  `tests/unit/warehouseReadOnlySession.test.ts`, and against a real server by
  `tests/integration/pgOneStatement.test.ts`.
- Result size and runtime are capped (`WAREHOUSE_MAX_ROWS`,
  `WAREHOUSE_ABS_MAX_ROWS`, `WAREHOUSE_QUERY_TIMEOUT_MS` — see
  `docs/SCALE_AND_LIMITS.md`). Aggregates push down into the warehouse; a
  `SELECT *` over a huge table is refused rather than materialised.
- Both successful and **refused** queries are audited, so an attempted `DROP`
  against production appears in the log.
- **The local SQL engine is sandboxed.** DuckDB's file-reading table functions
  (`read_text`, `read_csv`, `glob`) are ordinary `SELECT`s and pass any
  read-only check, so the engine that runs user- and model-authored SQL is
  started with `enable_external_access=false`, `allowed_directories` limited to
  its own Parquet cache, and `lock_configuration=true` so neither can be turned
  back on. That closes local file reads **and** outbound HTTP from inside a
  query — `read_csv('http://169.254.169.254/…')` cannot reach cloud metadata.
  Pinned by `tests/unit/duckdbSandbox.test.ts`, which drives the real engine.
  With `LOCAL_ENGINE=alasql`, AlaSQL's file and URL readers (`TXT()`,
  `CSV()`, `JSON()`, `XLSX()`, …) and writers are switched off
  (`src/utils/data/alasqlSandbox.server.ts`).
- **Object-store queries never reach the networked engine.** Reading `s3://`
  requires network access, and there is no DuckDB setting that grants it while
  denying the local filesystem. So the engine that reads a bucket runs only
  statements the platform composes; your SQL runs in the sandboxed engine over
  rows fetched for it. A query naming a file the catalog has not crawled is
  refused by name rather than attempted, which makes the file list an
  allow-list rather than a denylist of dangerous functions.
- **Bucket endpoints are checked before use.** DuckDB's `httpfs` makes its own
  HTTP calls and does not go through `safeFetch`, so the endpoint is validated
  once at configuration time: link-local and instance-metadata addresses are
  refused outright, and private ranges follow `BLOCK_PRIVATE_NETWORK_FETCH`.

## Code execution

- Swarm **Function (JS)** nodes run sandboxed with a short timeout.
- The **developer workspace** runtime executes user code in a container with a
  read-only rootfs, all capabilities dropped, `no-new-privileges`, and
  pid/memory/CPU limits (`utils/notebookRuntime/docker.server.ts`).
- Notebook runtime tokens are HMAC-signed and compared with
  `timingSafeEqual` (`utils/notebookRuntime/token.server.ts`).
- Internal headless runs authenticate with `INTERNAL_RUN_SECRET`, compared in
  constant time, with the acting user resolved server-side rather than taken
  from the request.

## Auditing

`audit_events` records who did what and when — resource access, sharing
changes, warehouse queries (successful **and** refused), IAM changes and
credential re-encryption. Trace retention is configurable in
`Admin → IAM → Settings`; audit events are governed separately and are not
deleted by that setting.

Guardrails can redact or block PII on the way to a model, and the redacted form
is what is persisted to traces — the raw value is not written to
`execution_traces.prompt`.

## Deployment responsibilities

Security here is shared between three parties: **you**, who run the
deployment; the **infrastructure provider** your servers run on; and
**AgentSwarms**, who write the software. Where one of the three leaves its part
out, the other two do not cover for it.

| Control    | You                                                                             | Your infrastructure provider                       | AgentSwarms                                                  |
| ---------- | ------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| Encryption | Hold the master key, or keep it in your own key service                         | Encrypts the disks, the database and the buckets   | Encrypts every stored credential before the database sees it |
| Identity   | Say who joins and who leaves; ask for a second factor in your identity provider | Guards the accounts and roles that run the servers | Checks each request against that person's own rights         |
| Updates    | Install them                                                                    | Patches what it manages for you                    | Publishes the fix and says what to do about it               |
| Records    | Read them, act on them, and decide how long they stay                           | Logs what happens to the infrastructure            | Writes an audit trail that shows if it was touched           |
| Recovery   | Decide how much you could lose, and practise restoring                          | Keeps the snapshots and the standby you pay for    | Ships the backup and the way back, and documents both        |

How much the provider takes on depends on what you buy. On your own servers you
are the provider. On rented machines it answers for the building, the hardware
and the virtualisation; with a managed database and containers, as the
[AWS deployments](./docs/deploy/AWS.md) build, also for patching those. Access,
keys, data, updates and recovery stay yours in every case.

**Review it on a calendar.** A deployment that was secure the day it was
installed does not stay so by itself: people join, data grows, attackers learn.
Every quarter, and after anything big, hold it against your provider's
Well-Architected Framework
([AWS](https://aws.amazon.com/architecture/well-architected/),
[Azure](https://learn.microsoft.com/azure/well-architected/),
[Google Cloud](https://cloud.google.com/architecture/framework)), its security
pillar first:

1. **Learn:** what changed in the software, in your use of it, and in the framework.
2. **Assess:** run the review, the preflight and the audit chain's check, go
   through access and keys, and restore a backup into an empty place.
3. **Improve:** the highest risk first, each with a name and a date.
4. **Continue:** record what was found and what was accepted, book the next
   review, and start again.

The app's `/security` page has the same as a checklist to copy.

These in particular are yours, not the application's:

- **`SUPABASE_SERVICE_ROLE_KEY` bypasses Row Level Security.** Never expose it
  to client code. Anything without a `VITE_` prefix stays server-side by design.
- **Back up `PROVIDER_CREDS_SECRET`.** Losing it means losing every stored
  credential.
- **Turn on email confirmations.** With them disabled, Supabase stamps
  `email_confirmed_at` at signup for everyone, which weakens the bootstrap-admin
  check — there is no server-side way to distinguish the operator from an
  attacker when both present only possession of a string.
- **Serve over TLS.** Nothing here substitutes for transport security.
- **Pool and rate limits are per process.** Behind a load balancer, multiply by
  replica count when sizing against a warehouse's `max_connections`.

See [`docs/INSTALL.md`](./docs/INSTALL.md) and
[`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).

## Dependencies

`npm audit` and Dependabot both watch `package-lock.json`. Dependabot also
watches the CI actions and `docgen-service/requirements.txt`. Advisories are
fixed by updating the dependency where a fixed version exists. Where a library
pins a vulnerable package of its own, an `overrides` entry in `package.json`
forces the fixed one; each entry is listed below with the reason it is safe.

**Dependabot's Python alerts can lag the repository.** GitHub builds the pip
part of the dependency graph with a Dependabot "graph job" per directory, and
starts one only when a push to `main` changes that directory's
`requirements.txt`. There is no schedule and no catch-up, so a push GitHub does
not act on leaves the graph, and the alerts, on the old versions until the next
push that changes the file. The 2026-10-30 push, which also changed
`.github/dependabot.yml`, started none: about 40 Pillow and CairoSVG alerts kept
naming `pillow` 12.3.0 and `cairosvg` 2.9.0 although `docgen-service` has pinned
13.0.0 and 2.9.1 since R404. Before trusting a pip alert, compare the version it
names with the file; `gh api repos/<owner>/<repo>/dependency-graph/sbom` shows
what the graph holds.

| Override                                                                 | Why it is safe                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minimatch` `^11.0.3`, under `@typescript-eslint/typescript-estree` only | ESLint's parser. Every release of it two weeks old still asks for `minimatch ^10.2.2`, inside GHSA-g3hv-75wg-m249's range. It matches this repository's own `tsconfig` patterns; `npm run lint` parses the whole repository with 11.0.3. A dev dependency: the app image does not carry it. |
| `glob` `^14.0.3`, under `react-email` only                               | `react-email` moves to `glob` 14 only in releases under two weeks old. Only its command-line tool loads `glob`, and the app never runs that tool: it renders mail through `@react-email/components`.                                                                                        |
| `image-size` `^2.0.4`                                                    | pptxgenjs lists it, but its built code never loads it.                                                                                                                                                                                                                                      |
| `katex` `^0.18.2`                                                        | mermaid asks for 0.16, which has the advisories. A diagram with math is rendered and checked in the app.                                                                                                                                                                                    |
| `argparse` `^2.0.1`, under `mammoth` only                                | Only mammoth's command-line tool uses it, and the app never runs that tool.                                                                                                                                                                                                                 |

**Code the browser runs comes from the app.** The PDF and DOCX readers used to be
imported from esm.sh and jsdelivr at upload time, at versions the lockfile did
not pin. They are now copied from the installed packages at build and served
from the app's own origin (R321), so `npm audit` covers what runs, and a test
fails if code is loaded from a public CDN again.

**Fixed in R462.** `@azure/msal-node`'s authorization-code flow
(GHSA-xcx6-jx8p-x3h5) is fixed by `@azure/identity` 4.14.1, the first release
that asks for msal-node 7 (`^7.1.0`); 7.1.2 is installed. `tedious`, which
brings it in, accepts 4.14.1, so no override is needed. The path had not been
reachable either: the app logs in to SQL Server with a username and password
(`type: "default"` in `warehouse/drivers.server.ts`) and never calls
`acquireTokenByCode`, and keys are managed with HashiCorp Vault, not Azure Key
Vault. `minimatch` (GHSA-g3hv-75wg-m249, a pattern that grows its own
expansion) and `glob` (GHSA-3g3m-2fjr-6pw4, an aborted walk keeps reading
directories) are fixed by the two overrides above: 11.0.3 and 14.0.3, released
on 2026-10-28, where 10.2.x and 13.0.6 were. minimatch 3.x and 5.x, which
ESLint and archiver still use, predate the affected code (the advisory starts
at 7.0.0). `tests/unit/dependencyFloors.test.ts` fails if any copy of either
falls back inside its affected range, or msal-node below 7.1.0.

Separately, `sprintf-js` (also via `tedious`) has a format-string DoS with no
fixed version. `npm audit` no longer flags it, but it remains in the tree; it is
used only for the driver's own debug and error text, where no value from a user
or a database reaches a format position, so it could not be triggered here
either.

`deepmerge` 4.3.1 (via `html-to-text`, via `@react-email/render`) has a low
prototype-poisoning advisory (GHSA-gcqx-w48m-w2h4) with no fixed release. It
merges `html-to-text`'s option objects, which `@react-email/render` builds
from its own constants when rendering an email's plain-text part. The app's
three callers pass `{ plainText: true }` and no `htmlToTextOptions`.
`@langchain/community` also lists `html-to-text`, but the app imports nothing
from it. No request value reaches the merge, so it is **accepted** until a fix
is published; it is the one open advisory. `tests/unit/dependencyFloors.test.ts`
keeps the transitive packages that do have a fix (`seroval`, `qs`,
`@azure/msal-node`, `minimatch`, `glob`) out of their affected releases.

The Python images are held to the same rule. The document renderer pins every
package, and the notebook kernel image ends its requirements with minimum
versions for the packages osv-scanner found advisories in; both are checked by
`tests/unit/pythonDependencyFloors.test.ts`. One advisory names no fixed
release: `nltk`'s model import and export helpers ignore its optional path
sandbox (GHSA-8mgp-746c-j5xp). The advisory database lists 3.10.3 as the last
affected version, so osv-scanner does not report the 3.10.4 the image now
installs, but the advisory's own text says it is not patched. It is accepted
either way. `llama-index` brings `nltk` into the kernel image, and no platform
code calls those helpers. Code in a kernel is already the user's own and can
read and write files directly, so the bypass gives it nothing more.

## Security assessments

The controls above are checked on a cadence by a repeatable vulnerability
assessment, and every run leaves a dated record in the repository. The process —
what is scanned (dependencies, images, secrets, code and configuration), the
tools, and how a finding moves from open to fixed or accepted — is in
[docs/security/README.md](./docs/security/README.md); the runnable scanners are
in [docs/security/scripts/scan.sh](./docs/security/scripts/scan.sh); and each
assessment's report is under `docs/security/assessments/`. "We scanned it once"
is not a posture, so the assessment is repeated and the reports accumulate next
to one another. Between assessments, `.github/workflows/image-scan.yml` scans
every image the stack runs each week and fails on a fixable critical CVE,
except those listed with a reason in `.github/grype-baseline.yaml`. The
images this repository builds start from bases pinned by digest, which
Dependabot moves forward.

## What this project does not claim

Stated plainly because you will ask:

- **No third-party certification.** Not SOC 2, ISO 27001 or HIPAA certified,
  and there is no penetration-test report to share.
- **Five external KMS providers.** HashiCorp Vault, AWS KMS, Azure Key
  Vault, Google Cloud KMS and OCI Vault are built: with `KMS_PROVIDER=vault`,
  `aws`, `azure`, `gcp` or `oci` the data key is wrapped by a key that never
  leaves Vault Transit, AWS KMS, Azure Key Vault or a Managed HSM, Cloud KMS,
  or OCI Vault. Without an external provider the master key is an environment
  variable. AWS KMS, Azure Key Vault, Cloud KMS and OCI Vault have been tested
  against emulators (the AWS signing against the published SigV4 vectors, the
  OCI signing against the OCI Go SDK's), not yet against a real cloud account.
- **Customer keys do not cover all data yet.** They cover stored
  credentials, generated documents and dataset copies, agent memory, chat
  history with agents, swarms and AI Analyst, the text of model call and swarm
  run traces, approval requests and notifications (encrypted by the app), and
  lakehouse files where the store
  can use the key. Knowledge-base documents and datasets' rows are encrypted
  only by their
  storage, under the operator's keys; the per-customer design for them is
  written, not built.
  Erasing a key in the app does not reach backups taken before it.
- **Moving between two external key providers is a re-key.** From the
  default `env` key to a provider is a rotation: everything stays readable
  while the sweep moves it. From one provider to another (Vault, AWS KMS,
  Azure Key Vault, Cloud KMS, OCI Vault), values on the old provider's data key do not decrypt
  under the new one; the settings card counts them and names the key, the
  old data key is kept so the way back works, and they are entered again.
  Moving the app to another cloud does not require it: the key can stay where
  it is, reached through workload identity federation. See
  [`docs/KEY_MANAGEMENT.md`](./docs/KEY_MANAGEMENT.md#changing-key-providers).
- **Hardware-backed keys only through a provider.** AWS KMS keeps keys in
  its HSMs, or in your CloudHSM cluster or external key manager through a
  custom key store. Azure keeps an `RSA-HSM` key in a Premium vault's HSMs,
  and any key of a Managed HSM in your own single-tenant pool. Cloud KMS
  keeps an HSM key in Cloud HSM, and an External key in your own key manager
  through Cloud EKM. OCI Vault keeps an HSM-protected key in its HSMs (a
  virtual private vault's own partition), and an External key in your key
  manager through OCI External KMS. The app does not talk to an HSM directly (PKCS#11, KMIP).
  There is no automatic re-encryption on a schedule: rotation is
  operator-initiated.
- **Encryption at rest is not end-to-end.** The server decrypts credentials in
  order to use them, so a compromised server process can read them in memory.
- **The read-only query check is not a database permission.** PostgreSQL-family
  queries run in a read-only transaction; queries to MySQL, SQL Server and the
  other warehouses rely on the text check and on what the connection's account
  may do, and nothing in the app stops a function that reaches outside its
  session (PostgreSQL's `dblink`, for one). Connect a database user that can
  only read, as [docs/DATA_SOURCES.md](./docs/DATA_SOURCES.md) asks.
