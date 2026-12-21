# Installation guide

> Part of the [AgentSwarms docs](../README.md#documentation).

A complete local setup on **macOS**, **Linux**, and **Windows** — installing
dependencies, standing up your own Supabase project (database, auth,
storage), configuring environment variables, and running the app.

## 1. Prerequisites

| Requirement                                   | Version             | Why                                                                                                                                    |
| --------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js**                                   | `22.13+`            | Node 22, 24 or 26 (the supported LTS lines). Node 20 is end of life and no longer works.                                               |
| **npm** (bundled with Node) or **Bun** `1.1+` | —                   | `package-lock.json` is the one lockfile (CI, the Docker build and the audits use it). Bun converts it on its first install; see below. |
| **Git**                                       | any recent          | to clone the repo                                                                                                                      |
| **A Supabase account**                        | free tier is enough | [supabase.com](https://supabase.com) — this is your database, auth, and file storage                                                   |
| **Supabase CLI**                              | `2.x`               | _(recommended, not strictly required)_ — the fastest way to apply the project's SQL migrations (over two hundred) in one command       |

Optional, but needed for a fully working app:

| Optional                                                                  | Why                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenRouter API key** ([openrouter.ai/keys](https://openrouter.ai/keys)) | Without it, nobody can chat with an agent or embed a document until they connect their own provider under `/integrations`. With it, chat **and** Knowledge Base embeddings work zero-config for every user. |

#### macOS

```bash
# Node (via nvm — recommended over the system/Homebrew Node so you can pin versions)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.zshrc   # or ~/.bashrc / ~/.bash_profile
nvm install 22
nvm use 22

# Git (skip if `git --version` already works — ships with Xcode Command Line Tools)
xcode-select --install

# Supabase CLI
brew install supabase/tap/supabase

# Bun (optional, only if you prefer it over npm)
curl -fsSL https://bun.sh/install | bash
```

#### Linux (Ubuntu/Debian; adapt package manager for other distros)

```bash
# Node (via nvm)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
nvm use 22

# Git
sudo apt update && sudo apt install -y git

# Supabase CLI — a global `npm install -g supabase` is explicitly unsupported
# by Supabase, so use one of these instead:
#   Option A — Homebrew (works on Linux too, not just macOS):
brew install supabase/tap/supabase
#   Option B — no install needed, invoke on demand via npx:
#     npx supabase login
#     npx supabase link --project-ref <your-project-id>
#     npx supabase db push --remote
#   Option C — grab the current Linux binary from the releases page and put
#   it on your PATH: https://github.com/supabase/cli/releases (look for the
#   linux_amd64 or linux_arm64 asset matching your CPU architecture).

# Bun (optional)
curl -fsSL https://bun.sh/install | bash
```

#### Windows

**Use WSL2 (Windows Subsystem for Linux) — recommended.** Everything works
on native Windows: the build scripts go through `cross-env`, so
`npm run build` runs the same in `cmd.exe`, PowerShell and Git Bash. WSL2 is
still the smoother path for Node tooling generally — file watching, native
modules and shell scripts all behave the way the rest of the project assumes.

```powershell
# In an elevated PowerShell:
wsl --install -d Ubuntu
```

Reboot if prompted, open the **Ubuntu** app from the Start menu, create your
Linux user, then follow the **Linux** instructions above verbatim inside
that WSL shell. Clone the repo and run everything (`npm install`, `npm run
dev`, etc.) from within WSL, not from Windows PowerShell.

**If you'd rather stay on native Windows** (no WSL): install Node from
[nodejs.org](https://nodejs.org) (LTS ≥22.13) and Git from
[git-scm.com](https://git-scm.com), and install the Supabase CLI via
`scoop install supabase` ([scoop.sh](https://scoop.sh)) or by downloading
the Windows binary from the
[Supabase CLI releases page](https://github.com/supabase/cli/releases). Any
terminal will do — `cmd.exe`, PowerShell or Git Bash — because the npm
scripts set their environment through `cross-env` rather than POSIX shell
syntax.

## 2. Clone and install

```bash
git clone https://github.com/AgentSwarms-fyi/agentswarms.git
cd agentswarms
npm install     # or: bun install
```

`package-lock.json` is the only lockfile in the repository. With Bun, the first `bun install`
converts it into a local `bun.lock`, so you get the same versions; that file is git-ignored. Bun
keeps using its own `bun.lock` afterwards and does not follow later changes to
`package-lock.json`, so delete `bun.lock` after pulling a dependency change and install again.

If you plan to contribute, fork it on GitHub first and clone your fork instead
— the rest of this guide is identical either way.

## 3. Set up Supabase (the database, auth, and storage layer)

There are two ways to get a Supabase backend. **Option A** (a free hosted
project on supabase.com) is the fastest and what the rest of this section
walks through. **Option B** runs Supabase on your own machine with Docker —
no account, nothing leaves your infrastructure, and a script does every step
for you.

> **Deploying to Kubernetes instead?** There is a third path that skips this
> whole section: `bash scripts/setup-k8s.sh` installs Supabase into your
> cluster from the community Helm chart, applies the schema, creates your admin
> user and starts the app and every service alongside it. See
> [DEPLOYMENT.md § D1](./DEPLOYMENT.md#d1-fully-self-hosted-one-command).
> Add `SERVING=kserve` to serve deployed models on KServe, scaled by the
> cluster ([Warm endpoints on KServe](./DEPLOYMENT.md#warm-endpoints-on-kserve)).

### Option B — self-hosted Supabase (Docker, no account needed)

One command deploys the **entire solution**: it downloads and starts the
official Supabase Docker stack (Postgres, Auth, Storage, Realtime, the API
gateway and Studio), generates every secret and key, applies the schema,
creates your admin user, writes everything into the app's `.env`
automatically, and then installs and starts the app itself:

```bash
git clone https://github.com/AgentSwarms-fyi/agentswarms.git
cd agentswarms
bash scripts/setup-selfhosted.sh     # → app on :8080, Supabase on :8000
```

It prompts for your admin email and password, and the Supabase CLI asks you to
confirm before it applies the migrations. If nobody will be at a terminal, pass
all three up front:

```bash
ADMIN_EMAIL=you@corp.com ADMIN_PASSWORD='a-strong-one' bash scripts/setup-selfhosted.sh --yes
```

What the script does, in order — each step is the automated version of the
manual walkthrough in
[DEPLOYMENT.md § Self-hosted Supabase](./DEPLOYMENT.md#self-hosted-supabase-complete-data-residency):

| Step                 | What happens                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Download & run**   | Downloads the `docker` folder of the official Supabase repository into `supabase-docker/` (git-ignored), at a commit this script has been proved against, and starts it. First run pulls ~2 GB of images.                                                         |
| **Generate secrets** | Postgres password, `JWT_SECRET`, and the `ANON` / `SERVICE_ROLE` API keys **signed from that secret** (HS256, locally — nothing leaves your machine), plus the Studio dashboard login and vault keys.                                                             |
| **Auth settings**    | Every token passes the seat-licensing hook, changing a password needs the current one, and SAML is on with a key made once and kept in `supabase-docker/docker/.env`, so single sign-on is ready under Admin → IAM → SSO.                                         |
| **Wait properly**    | Waits for the auth service to answer **and for the storage service to finish its own boot migrations** — pushing the schema too early fails three migrations (see DEPLOYMENT.md § "Apply the schema").                                                            |
| **Extensions**       | Ensures the Postgres extensions the migrations use exist: `vector` (required) and `pg_net`, `pg_cron`, `pgmq`, `supabase_vault` (optional since R467).                                                                                                            |
| **Schema**           | Applies all migrations with a pinned Supabase CLI (`supabase db push`), pointed at your own database. The CLI asks you to confirm first; `--yes` answers for you when nobody is at a terminal.                                                                    |
| **Admin user**       | Creates your account via the auth admin API, email pre-confirmed, and sets it as `ADMIN_EMAIL` — the instance's bootstrap superadmin.                                                                                                                             |
| **Wire the app**     | Writes `SUPABASE_URL`, both keys, the `VITE_` copies, `ADMIN_EMAIL`/`VITE_ADMIN_EMAIL` and `SITE_URL` into `.env` — nothing to copy by hand.                                                                                                                      |
| **Install & start**  | Hands over to `scripts/setup.sh` (with `--dev` if you gave it; the old `--all`, `--docgen`, ... are accepted and do nothing, since every service is always installed), which installs dependencies, generates the remaining app secrets, and brings the stack up. |

Notes worth knowing before you run it:

- **Where things end up.** App: `http://localhost:8080`. Supabase API (the
  gateway): `http://localhost:8000` — that URL and the generated keys are what landed in
  your `.env`. Supabase Studio: `http://localhost:8000` (user `supabase`,
  password in `supabase-docker/docker/.env`).
- **No "organisation/project" step.** Self-hosted Supabase has no dashboard
  org/project concept — the whole stack **is** one project. Where the hosted
  flow says "create a project and copy its keys", the script generates those
  keys and wires them in.
- **Auth settings of the app's own** go in
  `supabase-docker/docker/docker-compose.agentswarms.yml`, which the script
  writes on every run and adds to `COMPOSE_FILE` (the stack's own compose file
  passes Auth a fixed list): changing a password needs the current one.
- **Re-running is safe.** An existing `supabase-docker/docker/.env` is reused,
  never regenerated — regenerating `JWT_SECRET` would invalidate every issued
  key. To start truly fresh: `cd supabase-docker/docker && docker compose down -v`,
  then delete the directory.
- **Windows:** run the script in **WSL** or **Git Bash** with Docker Desktop
  running. From a Windows folder, Postgres can't run from
  `supabase-docker/docker/volumes/db/data`: its first-time setup stalls on
  Docker Desktop's file sharing. So a new install there keeps the database in a
  Docker volume called `supabase_db-data`, and the script tells you when it has.
  **`docker compose down -v` deletes that volume, and your database with it.**
  Back up with `pg_dump`, not by copying the folder.
- **Pinned versions.** Supabase's stack and CLI both change often, so the script
  uses versions it has been proved against, not "latest". To try newer ones:
  `SUPABASE_STACK_REF=<commit> SUPABASE_CLI_VERSION=<version> bash scripts/setup-selfhosted.sh`.
  `SUPABASE_STACK_REF` applies only to a new download.
- **Sizing:** budget roughly **+2 vCPU / +4 GB RAM / +20 GB disk** for the
  Supabase stack on top of the app's own requirements.
- **Before production:** TLS in front of both origins, keep Studio and
  Postgres off the public network, and back up Postgres **and**
  `PROVIDER_CREDS_SECRET` (a restored database cannot decrypt stored
  credentials without it). The full checklist is in
  [DEPLOYMENT.md § "Before you call it production"](./DEPLOYMENT.md#self-hosted-supabase-complete-data-residency).

If you used Option B, the script has already done everything in §3.1–§3.2 and
§4's Supabase values — skip ahead to [§4](#4-configure-environment-variables)
only if you want to add optional keys (model providers, email, search), then
continue at [§5](#5-run-the-app).

### Option A — hosted Supabase project (free tier)

#### 3.1 Create a project

1. Go to [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.
2. Pick an organization, name, database password (save it — you'll need it
   when linking the CLI), and region. Wait ~2 minutes for provisioning.
3. Once it's ready, go to **Project Settings → API Keys** (older projects:
   **Settings → API**) and note down four values — you'll need them in
   step 4:
   - **Project URL** (e.g. `https://xxxxx.supabase.co`)
   - **Project ID** (the `xxxxx` part of the URL — also shown as
     "Reference ID" under Project Settings → General)
   - **Publishable key** — starts with `sb_publishable_...` (on older
     projects this is the `anon` key, a long `eyJ...` JWT). Safe to expose
     to browsers.
   - **Secret key** — either the **legacy `service_role` JWT** (a long
     `eyJ...` string under the "Legacy API keys" tab — the most reliable
     choice) or a new-style `sb_secret_...` key. Click "Reveal" and copy it
     in full. Keep it secret — it bypasses row-level security.

   > ⚠️ **Don't mix the last two up** when filling `.env` in step 4. The
   > publishable key goes in `SUPABASE_PUBLISHABLE_KEY` **and** the `VITE_`
   > copies; the secret key goes **only** in `SUPABASE_SERVICE_ROLE_KEY`.
   > Swapping them is the #1 cause of an **"Invalid API key"** error at
   > signup.

#### 3.2 Apply the database schema (migrations)

The repo ships over two hundred SQL migrations under `supabase/migrations/` that create
every table, RLS policy, Postgres function/trigger, index, and the
`avatars` storage bucket. They also enable `vector` (pgvector, for Knowledge
Base embeddings), the one extension the app requires, and, where the server
has them, `pg_cron`, `pg_net`, `pgmq` and `supabase_vault`, which nothing
needs any more (a server without them skips each). Supabase's hosted free tier
has all five, so there is no manual extension setup.

**Recommended: Supabase CLI**

```bash
npx supabase login
npx supabase link --project-ref <your-project-id>   # the Project ID from 3.1
npx supabase db push --remote                                 # applies all migrations, in order
```

`supabase link` records which remote project you're targeting (under the
git-ignored `supabase/.temp/` directory) — don't skip it, or `db push`
won't know where to push. The `project_id` in `supabase/config.toml` is
just a local name for the CLI; it ships pre-filled (`"agentswarms"`) and
you don't need to change it.

**Alternative: manual, via the SQL Editor** (works, but there are over two
hundred files) — in the Supabase Dashboard, open **SQL Editor**, and run each file
under `supabase/migrations/` **in filename order** (the leading timestamp
is the sort key — oldest first). Paste each file's contents and run it
before moving to the next.

#### 3.3 Configure Auth settings

In the Dashboard, go to **Authentication → URL Configuration**:

- **Site URL**: `http://localhost:8080` (the default `vite dev` port — check
  your terminal output in step 5, it'll tell you if a different port got
  picked because 8080 was busy)
- **Redirect URLs**: add `http://localhost:8080/**`

This makes email confirmation links and password-reset links redirect back
to your local dev server instead of failing or 404ing.

**Email delivery**: leave Supabase's **default built-in email sending**
enabled (Authentication → Emails) — it works out of the box for
confirmation and password-reset emails with no extra config, just rate-limited
for low volume, which is fine for development. If you want production-grade
delivery later, configure custom SMTP under **Authentication → Emails →
SMTP Settings**.

**Password changes**: under **Authentication → Providers → Email**, turn on
the option to **require the current password when changing a password**
(Supabase Auth's `update_password_require_current_password`). The Account
page asks for the current password and sends it, but only this setting makes
Supabase refuse a change without it, so a signed-in browser left open cannot
be used to set a new password. A password-reset link still works without it.
Every other install turns it on for you.

> **Social login.** The "Continue with Google/Apple" buttons on `/login` use
> Supabase Auth's native `signInWithOAuth`. They work as soon as you enable
> the matching provider (with its client ID/secret) in your Supabase project
> under **Authentication → Providers**; until then they return a
> "provider is not enabled" error. **Email/password signup and login work
> fully out of the box.**

## 4. Configure environment variables

Copy the example file and fill it in:

```bash
cp .env.example .env
```

Open `.env` and fill in the values you collected in step 3.1 — every field
is documented inline in the file. In short:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` —
  from step 3.1. These are read by server-side code (API routes, server
  functions).
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` — **the same two
  public values again**, just `VITE_`-prefixed. Vite only inlines
  `VITE_`-prefixed vars into the browser bundle, so the client-side Supabase
  client needs its own copy. (Never put the service role key behind a
  `VITE_` prefix — that would ship a database-bypassing secret to every
  visitor's browser.)

  > The **Project ID** from step 3.1 is not an environment variable. It is
  > passed straight to the CLI as `supabase link --project-ref <id>` in step
  > 3.2, which records it under `supabase/.temp/`. Nothing at runtime reads
  > it.

- `OPENROUTER_API_KEY` — optional but recommended; makes the app usable
  with zero per-user setup. Get one at
  [openrouter.ai/keys](https://openrouter.ai/keys).
- `OPENROUTER_BASE_URL` — optional, to route OpenRouter through a gateway.
- The **default model** is not an environment variable: after install, a
  superadmin sets it under **Admin → Developer runtime → AI services →
  Default model** (until then `openrouter/anthropic/claude-haiku-5.5` is used).
  `OPENROUTER_DEFAULT_MODEL` is no longer read.
- No separate embeddings key. Knowledge Base vector search runs on whichever
  model provider is connected — see
  [Which provider embeds](KNOWLEDGE_BASES.md#which-provider-embeds).
- `FIRECRAWL_API_KEY` — optional; powers the agent `web_search` / `web_browse`
  tools workspace-wide. See [Web search & browsing](#web-search--browsing-optional)
  below for exactly what works with and without it.
- `ADMIN_EMAIL` + `VITE_ADMIN_EMAIL` — the one account email allowed to
  access the instance admin dashboard. Set both to the address you'll sign
  up with. That account is the root admin: AgentSwarms is free for it for
  good, and a licence or trial key adds more users (Admin → Licence, or
  `AGENTSWARMS_LICENSE_KEY` below it in `.env.example`).

`.env` is git-ignored — never commit it.

**Outbound transactional email (optional).** Welcome emails, budget alerts,
BI alerts, scheduled reports, approval requests and the contact form send
through whichever transport you configure: SMTP, Resend or Amazon SES. **With
none configured, sends are skipped and logged** (see the `email_send_log`
table) — the app works fine without email, so it's safe to skip this entirely
for local dev. Sign-in emails (confirmation, password reset, invitation) are
sent by Supabase itself (step 3.3), unless you hand them to the app as well: see
_Sign-in mail through the app_ below.

`EMAIL_PROVIDER` names the transport: `smtp`, `resend` or `ses`. Left empty, the
app uses the first one set up, Resend before SMTP.

**No third-party account is required.** SMTP is built in — `nodemailer` is a
dependency of the app, not something to install — so any relay you already
have works with nothing else signed up for. Resend exists for deployments
that have no relay to point at.

#### Option A — your own SMTP relay

Four variables, no account anywhere:

```bash
SMTP_HOST="smtp.your-company.com"
SMTP_PORT="587"
SMTP_USER="apikey-or-username"
SMTP_PASS="..."
EMAIL_FROM="AgentSwarms <noreply@your-company.com>"
SITE_URL="https://your-domain.com"
```

Port **587** with STARTTLS is the usual choice and the default. Port **465**
turns on implicit TLS automatically; set `SMTP_SECURE="true"` to force it on
any other port. Leave `SMTP_USER` empty for a relay that authenticates by IP
rather than by credential, which is common for an internal Postfix or an SES
endpoint restricted to your VPC.

Anything that speaks SMTP works: a corporate Exchange or Google Workspace
relay, Amazon SES, a provider's free tier, or a mail server you run. Whatever
you pick, the sending domain still needs SPF and DKIM records or large
providers will treat the mail as spam — that requirement belongs to email,
not to any particular vendor.

#### Option B — Resend, when there is no relay to point at

`RESEND_API_KEY` on its own is **not enough**. Resend will only send from an
address on a domain you have verified, so both halves matter:

1. **Create the API key** — Resend dashboard → _API Keys_ → _Create_. Copy it
   into `RESEND_API_KEY`. It starts `re_`.
2. **Add your domain** — _Domains_ → _Add Domain_, e.g. `your-company.com`
   (a subdomain like `mail.your-company.com` is fine and keeps your main
   domain's reputation separate).
3. **Add the DNS records Resend shows you** — an MX record and TXT records for
   SPF and DKIM — at your DNS host, then press _Verify_. Propagation is usually
   minutes.
4. **Set `EMAIL_FROM` to an address on that domain**, in the form
   `AgentSwarms <noreply@your-company.com>`. The display name is optional but
   worth setting; the address must be on the verified domain.

```bash
RESEND_API_KEY="re_..."
EMAIL_FROM="AgentSwarms <noreply@your-company.com>"
SITE_URL="https://your-domain.com"
```

> [!IMPORTANT]
> **Two failure modes that look like nothing is wrong.**
>
> **Leaving `EMAIL_FROM` empty** falls back to `AgentSwarms
<noreply@example.com>`, which Resend rejects — every app email fails while the
> app carries on normally. The rejection is recorded in `email_send_log`, which
> is the first place to look when nobody is receiving mail.
>
> **Before a domain is verified**, Resend allows only `onboarding@resend.dev` as
> the sender, and delivers only to the email address that owns the Resend
> account. That is enough to smoke-test the templates and useless for real
> users — mail to anyone else is accepted by the API and never arrives.

#### Option C — Amazon SES, with the AWS role the app runs as

For an app running on AWS. It calls the SES API signed with its own role, so
there is no SMTP user or password to make, store or rotate. The AWS deployments
in [`deploy/aws`](../deploy/aws) set all of this up and use it by default; this
is for an install you put on AWS yourself.

1. **Verify a sender** — SES console → _Identities_ → _Create identity_. Choose
   _Domain_, then publish the three CNAME records it shows. Any address on a
   verified domain can send.
2. **Let the app's role send as it** — `ses:SendEmail` and `ses:SendRawEmail`.
   Limit it to your sender with the condition key `ses:FromAddress`, and leave
   the resource as every identity in the account: SES also checks a recipient's
   identity when it is one of your own.
3. **Set the two variables**, and `SES_REGION` if SES is in another region than
   the app:

```bash
EMAIL_PROVIDER="ses"
EMAIL_FROM="AgentSwarms <no-reply@your-company.com>"
```

4. **Ask for production access** — SES console → _Account dashboard_. A new
   account is in the sandbox: it delivers only to addresses verified in SES, and
   at most 200 messages a day. AWS gives a first answer within 96 hours.

When SES refuses a message the log says why in words: an unverified sender, the
sandbox, a missing permission or the sending limit.

#### Sign-in mail through the app

Supabase sends confirmations, password resets and invitations by its own
settings. It can hand them to the app instead, so one transport and one sender
cover every message:

1. In the Supabase dashboard, open **Authentication → Hooks** and add a **Send
   Email** hook of type HTTPS, with the address
   `https://your-domain/api/auth/send-email`.
2. Press _Generate secret_, and put the value (`v1,whsec_…`) in the app's
   `AUTH_EMAIL_HOOK_SECRET`. Restart the app, then save the hook.
3. Ask for a password reset on the sign-in page, to see one arrive.

Supabase must be able to reach the address, so this does not suit an app on
`localhost`. The app accepts only requests signed with that secret, at most five
minutes old. If a message cannot be sent, the person signing in is told so, and
the reason is in the app's log under `[auth-email]`.

`SITE_URL` matters more than it looks: every link in every email is built from
it. Leave it at `http://localhost:8080` in production and your users get emails
pointing at their own machine.

### Web search & browsing (optional)

Agents can be given two web tools in the agent editor (**Build → Agent Builder
→ edit → Tools**): `web_search` (search the web) and `web_browse` (fetch one page as
clean markdown). How well they work depends on whether a key is configured —
**no key is required to start**, but the free fallback is limited:

| Setup                                                                   | `web_search`                                                                                                                                                               | `web_browse`                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **No key** (default)                                                    | Works, but falls back to DuckDuckGo's free Instant Answer API — only entity summaries + a few related topics, so thin/often empty for ordinary queries                     | Works via the **built-in fetcher** — server-rendered pages only, no JavaScript |
| **`AGENTCORE_SEARCH_REGION` in `.env`** (on AWS)                        | Real web search through Amazon Bedrock AgentCore, with the app's own AWS role and no key. The [AWS deployments](deploy/AWS.md#web-search-with-no-key-to-buy) set it        | As with no key                                                                 |
| **Firecrawl or Tavily connection** (Integrations page → **Web search**) | Real web search via [Firecrawl](https://firecrawl.dev) or [Tavily](https://tavily.com) for agents running as the person who connected it; key stored encrypted, no restart | Full-page reads via Firecrawl; as with no key for Tavily                       |
| **`FIRECRAWL_API_KEY` in `.env`** (workspace-wide)                      | Same as above, set via env instead of the UI                                                                                                                               | Full-page reads via Firecrawl                                                  |
| **Per-agent key** (agent editor, no `.env` change)                      | Bring your own **Brave / SerpAPI / Tavily** key                                                                                                                            | Bring your own **ScrapingBee** or custom **Firecrawl** key                     |

#### The built-in fetcher (no key needed)

`web_browse` and **adding a URL to a knowledge base** both work without any key.
The built-in fetcher requests the page through the same SSRF guard described
below, strips navigation, headers, footers and cookie banners, and converts what
is left to markdown — including tables, which stay tables rather than being
flattened into prose.

**It does not run JavaScript.** That is the whole difference between it and
Firecrawl. A server-rendered page — documentation, a blog post, a licence, a
GitHub README, an RFC — converts cleanly. A client-rendered single-page app
returns its empty shell, because the text was never in the HTML the server sent.
When that happens the fetcher does not pretend: the result is marked `thin` and
carries a note saying the page is probably JavaScript-rendered and that Firecrawl
can read it. Knowledge-base ingestion refuses such a page outright rather than
saving a document that answers nothing.

Other limits worth knowing: 8 MiB per page, a 20-second timeout, HTML and plain
text only (a PDF or Office URL is refused rather than mangled), and no crawling
— one URL per call, no link-following.

So if web search "isn't really searching," that's the DuckDuckGo fallback — and
that is a category difference, not a quality one. The Instant Answer API returns
encyclopedia-style entries for recognised entities and has no ranked web results
at all, however a query is phrased. The agent is told that web search is not set
up, and says so.

Easiest fix: open **Integrations → Web search**, paste a Firecrawl key (from
[firecrawl.dev](https://firecrawl.dev)) and click **Validate & Save** — it takes
effect immediately, no restart. You can also set `FIRECRAWL_API_KEY` in `.env`,
or give one agent its own key in the agent editor. Resolution order for the
built-in Firecrawl path is: per-agent key → `FIRECRAWL_API_KEY` → the
Integrations connector.

Every URL fetched by `web_browse` is chosen by the model — including by the
built-in fetcher — so it's routed through
the same SSRF guard as swarm HTTP nodes and connector tests: cloud instance
metadata / link-local addresses are always refused, and you can block all
private/internal targets with `BLOCK_PRIVATE_NETWORK_FETCH=true` (recommended
for public embeds / untrusted multi-tenant installs). The clouds' own storage
names are the exception: an S3, GCS or Azure Blob name resolving privately is a
private endpoint, so a catalog source reached that way keeps working.

## 5. Run the app

```bash
npm run dev
# or: bun run dev
```

Vite will print the local URL (default `http://localhost:8080`, or the
next free port if that one's taken — match this to the Auth **Site
URL**/**Redirect URLs** you set in step 3.3 if it differs). Open it in a
browser.

## 6. Verify it's working

1. **Sign up** with an email/password at `/login`. You should either land
   straight in the app (if email confirmation is off) or see a "check your
   email" prompt — the confirmation email comes from Supabase's default
   mailer per step 3.3.
2. Go to **Agents** and create one (or pick one of the seeded sample
   agents), then open it in **Build → Agent Chat** and send a message. If
   `OPENROUTER_API_KEY` is set, this should work immediately with no further
   configuration.
3. Open **Knowledge Base**, create one, and upload a document. If any
   embedding-capable provider is connected (or `OPENROUTER_API_KEY` is set), it
   gets embedded for vector search; otherwise it still works via keyword
   search.
4. Open **Agent Swarms** and load one of the built-in templates to confirm the
   visual canvas and multi-agent execution work end-to-end.

Product documentation for every feature ships inside the app at `/docs`.

## 7. The services (all of them, on every install)

Every install starts all eleven services — there are no profiles and nothing to
opt into. The table says what each one does, so you know what a stopped
container costs you.

| Service                         | Container           | What you lose without it                                                                                                                                              |
| ------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document renderer               | `docgen`            | Deep-mode exports fall back to the in-browser builder (no native charts/tables)                                                                                       |
| JS sandbox                      | `js-sandbox`        | Function and custom-component nodes work on the canvas but fail in deployed / scheduled swarm runs                                                                    |
| Developer-workspace runtime     | `notebook-*`        | **Notebooks cannot run at all** — the editor shows a panel asking an admin to enable the runtime. ETL runs, ML training and MCP servers need it too                   |
| Lakehouse catalog               | `lakehouse-catalog` | A Postgres for the lakehouse's catalog; without one (this, or your own in `LAKEHOUSE_CATALOG_URL`) the lakehouse, SQL models and ML stay off                          |
| Object store (SeaweedFS)        | `minio`             | Where lakehouse Parquet files live; without one (this, or your own in `LAKEHOUSE_S3_*`) a table has nowhere to write                                                  |
| Spark cluster                   | `spark-connect`     | A Spark Connect endpoint for the ETL Spark engine and lakehouse queries on Spark; idle until `SPARK_CONNECT_URL` names it, ~1 GB image, jars on first use             |
| Vector store (Qdrant)           | `qdrant`            | Somewhere other than Postgres to search knowledge-base embeddings; idle until `VECTOR_STORE=qdrant` names it, and retrieval stays on pgvector until it does           |
| Online feature store            | `valkey`            | Millisecond feature lookups for serving; idle until `FEATURE_STORE_URL` names it, and every lookup reads the lakehouse until it does — correct, ~60x slower           |
| Metrics store (VictoriaMetrics) | `metrics`           | Keeps 15 days of CPU, memory and network per service for the Monitoring graphs (`METRICS_RETENTION_DAYS`); without it Monitoring shows only what is in use now        |
| Log store (VictoriaLogs)        | `logs`              | Keeps 7 days of every platform service's output for Monitoring's Logs tab (`LOGS_RETENTION_DAYS`); without it, each service's lines are only in its own container log |
| Log shipper (Fluent Bit)        | `log-shipper`       | Hands each service's output to the log store, on the host's loopback only; without it new lines stop reaching the store, and services start and run as before         |

**Start it:**

```bash
bash scripts/setup.sh
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

Or with Compose directly:

```bash
docker compose up -d --build
```

**A published release instead of a build.** Check out its tag, set
`AGENTSWARMS_VERSION="2.2.1"` in `.env`, and run the installer again: it pulls
that release's signed images (`ghcr.io/agentswarms-fyi`) and builds nothing.
Upgrading and rolling back are then a version change
([Upgrades](./DEPLOYMENT.md#upgrades)). By hand:

```bash
docker compose pull && docker compose up -d --no-build
```

Why they are opt-in rather than always on: the renderer is one more image to
pull and keep updated, and the notebook runtime mounts the Docker socket into a
least-privilege proxy so it can start kernel containers. Neither is wrong to
run — both ship hardened — but they should be a decision, not a surprise.

**Confirm what is actually running:** sign in as the admin and open
**Observability → Monitoring**. It lists every service with its status and
response time. Optional services you chose not to start appear as "Not running"
in grey rather than as failures.

## 8. Optional: the Developer-workspace server runtime

The **Developer workspace** (`/notebooks`) runs notebooks on **secure server
kernels** — real CPython that can `pip install` and run the _real_ frameworks
(LangChain, LlamaIndex, LangGraph). It's off by default; a notebook shows a
short "runtime required" panel until an admin turns it on. To enable it:

1. Start the runtime services (one command, no env editing):
   ```bash
   docker compose up -d --build
   ```
2. Sign in as the admin and open **Admin → Developer runtime** (in the sidebar).
   Flip **Enable server runtime** on — that's it. The app generates its own
   signing secret and defaults every internal URL to the compose service names.
   Optionally tune limits/egress or restrict access to specific users/groups,
   and hit **Run preflight** to confirm everything is reachable.
3. Open a notebook and run `import langchain`. Cells execute on a sandboxed
   server kernel; there is no in-browser fallback, so until step 2 is done the
   editor shows a panel asking an admin to turn the runtime on.

The first `--build` is slow (it installs the frameworks into the kernel image).
Everything is optional and off by default: instances that never run that command
are completely unaffected.

**Verify the install.** Rather than clicking around to find out whether it
works, run the end-to-end check — it validates the whole chain (socket-proxy,
kernel image, network, hardened kernel boot, Jupyter serving, the gateway
executing a real cell, and a kernel calling the platform back) and prints a
pass/fail report:

```bash
bash deploy/notebooks/test/verify-runtime.sh
```

Security model, hardening, scaling, and the full test procedure are in
[DEVELOPER_WORKSPACE_RUNTIME.md](./DEVELOPER_WORKSPACE_RUNTIME.md). The runtime
is **off by default**; instances that don't enable it are unaffected.

If any of these fail, check your terminal's `vite dev` output and the
browser console first — most first-run issues trace back to a missing/typo'd
env var or a migration that didn't apply (re-run `npx supabase db push --remote` if you
suspect the latter; it's safe to re-run, already-applied migrations are
skipped).

## Troubleshooting first-run errors

**`npm run build` runs out of memory.** The script already raises Node's heap
to 6 GB through `cross-env`, so this means the machine itself is short. Close
what you can, or raise it further:

```bash
npx cross-env NODE_OPTIONS=--max-old-space-size=8192 vite build --sourcemap false
```

Docker builds are unaffected — the image builds on Linux.

**A Docker build spends minutes "transferring context" before it starts.**
Docker sends the whole checkout to the builder first, except what
`.dockerignore` leaves out, and a folder that is not part of the source makes
every build wait for it, worst on a hard disk. `.dockerignore` already leaves out
`node_modules`, `.git`, `.claude` (agent worktrees: whole copies of the
repository), `backups`, `supabase-docker`, Terraform's files and test output.
`docker compose build --progress plain agentswarms` shows the size it sends on
its `transferring context` line; move anything else large out of the checkout,
or add it to `.dockerignore`. A build that sent the context once sends only what
changed the next time.

**The lakehouse takes minutes to open after Docker Desktop restarted.** Quitting
Docker Desktop, or `wsl --shutdown` on Windows, ends every container at once:
nothing gets its stop time. The lakehouse catalog's Postgres, ended in the
middle of writing, checks its whole data directory on the next start, and its
log reads _syncing data directory (fsync)_ then _the database system is in
recovery mode_ for as long as that takes (9 minutes and more on a slow disk);
Monitoring shows the catalog unhealthy meanwhile. Let it finish. Next time,
stop the stack first, then restart Docker:

```bash
docker compose stop
```

`docker compose up -d` afterwards starts it again. `docker compose stop` gives
each service its stop time (the catalog has 60 seconds), so it shuts down
cleanly and starts at once.

**"Invalid API key" when signing up or logging in.** The publishable and
secret keys are swapped (or one was truncated when copying) in `.env`.
`SUPABASE_PUBLISHABLE_KEY` and both `VITE_SUPABASE_*_KEY` vars must hold
the `sb_publishable_...` (or legacy `anon`) key — the secret key belongs
**only** in `SUPABASE_SERVICE_ROLE_KEY`. You can verify a key without the
app:

```bash
curl -H "apikey: YOUR_PUBLISHABLE_KEY" https://YOUR_PROJECT_ID.supabase.co/auth/v1/health
# HTTP 200 → key is valid for this project
```

Remember to restart `npm run dev` after editing `.env`.

**Server-side features fail with 401 / "Invalid API key" even though the
publishable key works.** Your `SUPABASE_SERVICE_ROLE_KEY` is bad — commonly
a truncated copy (they're easy to cut off), a key copied from a
_different_ Supabase project's dashboard, or a new-style `sb_secret_...`
key that has been rolled. The reliable fix: in **Project Settings → API
Keys → Legacy API keys**, copy the **`service_role` JWT** (a ~200+
character `eyJ...` string) and use that as `SUPABASE_SERVICE_ROLE_KEY` —
and double-check the dashboard URL contains _your_ project ref before
copying.

**`Missing required field in config: project_id` from `supabase db push`.**
`supabase/config.toml` must contain a non-empty `project_id`. It ships
pre-filled with `"agentswarms"` (the value is just a local label — your
real project is selected by `supabase link`); restore it if it got blanked.

**`Cannot find project ref. Have you run supabase link?` from `supabase db push`.**
The link is saved inside the repository, in `supabase/.temp/`, so the CLI can only
find it from there. You're probably in another folder: `cd` into the repository and
run the command again. If you're already there, this copy has never been linked, which
is normal for a new clone or worktree. Run `npx supabase link --project-ref <your-project-id>`
first.

**`failed to connect to postgres` on `127.0.0.1:54322` from `supabase db push`.**
Supabase CLI 3.0.0 pushes to a local Supabase stack unless told otherwise, and the
output says so on its first line: `Target: local stack`. Nothing was applied. Add
`--remote` to push to the linked project: `npx supabase db push --remote`. Earlier CLI
versions push to the linked project on their own and may not know that flag, so leave
it off there.

**`The token '&&' is not a valid statement separator` in PowerShell.**
Windows PowerShell 5.1 has no `&&`, and because it fails while reading the line, none
of the line ran. Run each command on its own line.

**`bash scripts/setup-selfhosted.sh` stops with `dependency failed to start`.**
The first start is slow, and Docker can give up before Postgres has finished
setting itself up. The script already waits and tries five times. If that still
fails, look at what is stuck, then give it longer:

```bash
cd supabase-docker/docker && docker compose ps && docker compose logs db
SUPABASE_WAIT_SECS=600 bash scripts/setup-selfhosted.sh
```

Run the second command from the repository root. If `docker compose ps` is itself
taking minutes, the machine is short of memory or disk: the stack needs about
4 GB of RAM free, so close what you can.

**Postgres never finishes its first start on Windows.** Its log stops at
`selecting default "shared_buffers"`, and `supabase-docker/docker/volumes/db/data`
stays almost empty. That stack was set up in a Windows folder by an older version
of this script. Delete it and run the script again, and it will use a Docker
volume. These commands delete the database, so use them only on a stack that never
finished starting:

```bash
(cd supabase-docker/docker && docker compose down -v) && rm -rf supabase-docker
bash scripts/setup-selfhosted.sh
```

**"migrations to apply and no terminal to confirm them", or
`HostedMutationConsentRequiredError`.** The Supabase CLI asks before it applies
migrations, and refuses when it can't ask: in CI, for example, or when an AI agent
runs it. Nothing has been changed. If you meant to apply them, rerun with `--yes`.

**`no tenant identifier provided` from `supabase db push`.** On a self-hosted
stack, port 5432 is the connection pooler, which needs to know which tenant you
mean. The user name has to be `postgres.<tenant>`, not `postgres`, where the tenant
is `POOLER_TENANT_ID` in `supabase-docker/docker/.env`. The script does this for
you, so you only meet this running the command by hand.

**A `docker-compose.override.yml` you added to the Supabase stack has no effect.**
The stack's own `.env` sets `COMPOSE_FILE`, which turns off Compose's automatic
pick-up of override files. Add yours to that list, separated with a colon, and set
`COMPOSE_PATH_SEPARATOR=:` so it reads the same on Windows.

**`failed to parse environment file: .env (unexpected character ...)`.**
Your editor saved `.env` with a UTF-8 BOM (byte-order mark), which the
Supabase CLI can't parse. Re-save it as plain UTF-8 **without** BOM — in
VS Code: click the encoding in the status bar → "Save with Encoding" →
"UTF-8". (On Windows, `Set-Content -Encoding utf8` in Windows PowerShell
5.x writes a BOM — use an editor or PowerShell 7+ instead.)

**"PROVIDER_CREDS_SECRET is not configured" when saving a warehouse
connection, secret, or Data Catalog source.** Stored credentials are
AES-256-GCM encrypted with a key derived from the `PROVIDER_CREDS_SECRET`
env var, and it has no default. Add any long random string to `.env`
(e.g. `openssl rand -hex 32`) and restart `npm run dev`. Rotating the
value later invalidates previously saved credentials — re-enter them.

**"Unsupported provider: lovable_ai" when messaging an agent.** Your
database schema predates the `20260719000000_fix_new_user_seed_provider`
migration (the signup trigger used to seed sample agents on a provider
that only exists on the hosted platform). Run `npx supabase db push --remote` —
it updates the trigger and repairs already-created agents.

**Changes to `.env` not taking effect.** Vite bakes `VITE_*` values into
the bundle when the dev server starts. Stop it (Ctrl+C), run
`npm run dev` again, and hard-refresh the browser (Ctrl+Shift+R).

**A BI point map shows its dots but no streets.** That is the default, not a
fault: streets come from a tile server, and each tile request tells that
server which area the viewer looks at, so none is set until you choose one.
The dashboard's owner sees _No street map: how to add one_ in the map's
corner. Name a `{z}/{x}/{y}` tile server and the credit it requires in `.env`:

```bash
PUBLIC_MAP_TILES_URL="https://tiles.example.com/{z}/{x}/{y}.png"
PUBLIC_MAP_TILES_ATTRIBUTION="© OpenStreetMap contributors"
```

Then restart the app; nothing is rebuilt. With Docker Compose run
`docker compose up -d agentswarms`. Under `npm run dev` use the
`VITE_MAP_TILES_URL` and `VITE_MAP_TILES_ATTRIBUTION` names and restart it.
The OpenStreetMap Foundation's server
(`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) suits light use with its
credit shown, and blocks heavy use without notice. With many viewers, run your
own or use a tile provider. Details: `docs/BUSINESS_INTELLIGENCE.md` and the
in-app BI docs, "Streets under a point map".
