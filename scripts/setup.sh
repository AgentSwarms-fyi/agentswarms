#!/usr/bin/env bash
#
# AgentSwarms one-command setup (macOS / Linux / WSL / Git Bash).
#
#   bash scripts/setup.sh              # everything, in Docker  → :8080
#   bash scripts/setup.sh --dev        # everything, with the app on the host
#   bash scripts/setup.sh --skip-migrations
#
# EVERY SERVICE IS INSTALLED AND WIRED. There is nothing to opt into: the
# Developer-workspace Python runtime and its egress proxy, the lakehouse catalog
# and its object store, the vector store, the feature store, the Spark cluster,
# the Office renderer and the JS sandbox all start, and this script points .env
# at every one of them. The old per-service flags (--all, --docgen, --notebooks,
# --sandbox, --lakehouse, --spark, --vectors, --featurestore) are still accepted
# and now do nothing: a product whose features depend on which flag an installer
# was given is a product most installs never see.
#
# What that costs: about 5 GB of images and roughly 8 GB of RAM
# (docs/SYSTEM_REQUIREMENTS.md). --dev runs the app on the host with `npm run
# dev` and starts the same services beside it, reached on loopback.
#
# It scaffolds .env, generates the encryption secrets and the catalog password,
# applies the DB migrations, and starts the stack. It CANNOT create your Supabase
# project or know its keys — you fill those in .env once (it tells you which).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# The CLI this script was last proved against. 3.0.0 changed what a bare
# `db push` targets, so a new install takes this rather than "latest".
SUPABASE_CLI_VERSION="${SUPABASE_CLI_VERSION:-3.0.0}"
cd "$ROOT"

MODE="docker"
SKIP_MIGRATIONS=0

for arg in "$@"; do
  case "$arg" in
    --docker) MODE="docker" ;;
    --dev) MODE="dev" ;;
    # Accepted and ignored: every service installs either way. Kept so the
    # commands in older docs, scripts and muscle memory still work.
    --all|--docgen|--notebooks|--sandbox|--lakehouse|--spark|--vectors|--featurestore) ;;
    --skip-migrations) SKIP_MIGRATIONS=1 ;;
    -h|--help) sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

say()  { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*"; exit 1; }

# ── 1. prerequisites ─────────────────────────────────────────────────────────
command -v node >/dev/null 2>&1 || die "Node.js 22.13+ is required — https://nodejs.org"
if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || die "Docker is required for --docker mode (or use --dev)"
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required ('docker compose')"
fi

# ── 2. .env ──────────────────────────────────────────────────────────────────
if [ ! -f .env ]; then say "Creating .env from .env.example"; cp .env.example .env; fi

# ── 2a. egress allow-list ────────────────────────────────────────────────────
# The live pair is generated (the app rewrites it on every admin save) and so is
# not tracked; the .default files are. Seed BEFORE compose runs: the egress
# proxy reads them when it starts, and with neither there it starts on an empty
# list that refuses everything, PyPI included, until an admin saves one.
for f in allowed_domains allowed_ips; do
  if [ ! -f "deploy/notebooks/egress/$f" ]; then
    say "Creating deploy/notebooks/egress/$f from $f.default"
    cp "deploy/notebooks/egress/$f.default" "deploy/notebooks/egress/$f"
  fi
done

# A key the .env does not have reads as empty, and never fails. Under
# `set -euo pipefail`, grep's "no match" used to make `X="$(getenv X)"` end the
# script silently (measured, R470): an .env from before a key existed
# (QDRANT_API_KEY, then AGENTSWARMS_VERSION) stopped a re-run halfway.
getenv() { { grep -E "^$1=" .env || true; } | head -1 | sed -E "s/^$1=\"?([^\"]*)\"?$/\1/"; }
setenv() {
  local k="$1" v="$2" tmp
  if grep -qE "^$k=" .env; then
    tmp="$(mktemp)"; sed -E "s|^$k=.*|$k=\"$v\"|" .env > "$tmp" && mv "$tmp" .env
  else
    printf '%s="%s"\n' "$k" "$v" >> .env
  fi
}
gen_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 32
  else node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"; fi
}

# Auto-generate the at-rest encryption + internal secrets if blank.
[ -z "$(getenv PROVIDER_CREDS_SECRET)" ] && { say "Generating PROVIDER_CREDS_SECRET"; setenv PROVIDER_CREDS_SECRET "$(gen_secret)"; }
[ -z "$(getenv INTERNAL_RUN_SECRET)" ]   && setenv INTERNAL_RUN_SECRET "$(gen_secret)"
# The Spark Connect pre-shared token (VA-23). The server enforces it and the app
# sends it to every run, so a kernel cannot drive the Spark driver unauthenticated.
# A fresh install gets one; left blank, the server runs without auth.
[ -z "$(getenv SPARK_CONNECT_TOKEN)" ]   && { say "Generating SPARK_CONNECT_TOKEN"; setenv SPARK_CONNECT_TOKEN "$(gen_secret)"; }
# The online feature store and the vector store take a password (VA-41). Both
# sit on the Compose network with spark-connect, where pipelines' Python UDFs
# run. valkey reads VALKEY_PASSWORD and so does the app. Qdrant's server key and
# the key the app sends are two settings (an external Qdrant has only the
# second), so the bundled one gets the same value in both.
[ -z "$(getenv VALKEY_PASSWORD)" ]       && { say "Generating VALKEY_PASSWORD"; setenv VALKEY_PASSWORD "$(gen_secret)"; }
# The renderer's bearer token (R413), as setup-k8s.sh already generates: without
# it anything on the Compose network can make LibreOffice render a document.
[ -z "$(getenv DOCGEN_TOKEN)" ]          && { say "Generating DOCGEN_TOKEN"; setenv DOCGEN_TOKEN "$(gen_secret)"; }
# The scrape token (observability O2): the bundled metrics store reads
# /api/metrics and /api/metrics/containers with it; unset, both stay off.
[ -z "$(getenv METRICS_TOKEN)" ]         && { say "Generating METRICS_TOKEN"; setenv METRICS_TOKEN "$(gen_secret)"; }
if [ -z "$(getenv QDRANT__SERVICE__API_KEY)" ]; then
  Q_KEY="$(getenv QDRANT_API_KEY)"
  [ -z "$Q_KEY" ] && { Q_KEY="$(gen_secret)"; setenv QDRANT_API_KEY "$Q_KEY"; }
  say "Generating the vector store's API key"
  setenv QDRANT__SERVICE__API_KEY "$Q_KEY"
fi

# The lake's object-store secret (VA-44, R414). .env.example ships
# agentswarms-lake-dev, which on the bundled store is the ROOT password, open to
# anything on the Compose network. Replaced on an existing install too: the
# store (SILO since R418, MinIO before; both behave so) takes new root
# credentials at its next start and keeps its data (measured: the bucket and an
# object were still there, and the old pair was refused), and the store,
# minio-init and the app all read this one variable.
S3_SECRET="$(getenv LAKEHOUSE_S3_SECRET)"
if [ -z "$S3_SECRET" ] || [ "$S3_SECRET" = "agentswarms-lake-dev" ]; then
  say "Generating LAKEHOUSE_S3_SECRET (the lake's object-store password)"
  setenv LAKEHOUSE_S3_SECRET "$(gen_secret)"
fi

# The lakehouse catalog's password lives in TWO places that must agree: the
# container reads LAKEHOUSE_CATALOG_PASSWORD, the app reads it inside
# LAKEHOUSE_CATALOG_URL. .env.example ships "change-me" in both; replace both
# together, once, on a fresh .env. A catalog whose halves disagree authenticates
# nobody and reports it as a lakehouse outage.
#
# Only while the catalog has no data volume (R415). Postgres takes
# POSTGRES_PASSWORD when it creates its volume and never again, so a catalog
# that started on change-me keeps it, and a new value in .env alone would be
# exactly that outage. There the password is changed inside Postgres first.
# catalog_volume: 0 = the volume exists, 1 = it does not, 2 = Docker can't say.
catalog_volume() {
  command -v docker >/dev/null 2>&1 || return 2
  local project vols
  project="$(docker compose config 2>/dev/null | sed -n 's/^name: //p')"
  [ -n "$project" ] || return 2
  vols="$(docker volume ls -q --filter "label=com.docker.compose.project=$project" \
            --filter label=com.docker.compose.volume=lakehouse-catalog-data 2>/dev/null)" || return 2
  [ -n "$vols" ]
}
LH_PW="$(getenv LAKEHOUSE_CATALOG_PASSWORD)"
if [ "$LH_PW" = "change-me" ] || [ -z "$LH_PW" ]; then
  rc=0; catalog_volume || rc=$?
  if [ "$rc" -eq 1 ]; then
    say "Generating the lakehouse catalog password"
    LH_PW="$(gen_secret)"
    setenv LAKEHOUSE_CATALOG_PASSWORD "$LH_PW"
    setenv LAKEHOUSE_CATALOG_URL "postgres://lakehouse:${LH_PW}@lakehouse-catalog:5432/lakehouse_catalog"
  elif [ "$rc" -eq 0 ]; then
    warn "The lakehouse catalog runs on the published password change-me, and it already holds"
    warn "data, so .env keeps it: Postgres would not follow a new one. Change it inside the catalog:"
    echo "    docker compose exec lakehouse-catalog psql -U lakehouse -d lakehouse_catalog \\"
    echo "      -c \"ALTER USER lakehouse PASSWORD 'NEW_PASSWORD'\""
    echo "  then put it in LAKEHOUSE_CATALOG_PASSWORD and in LAKEHOUSE_CATALOG_URL, and run"
    echo "    docker compose up -d agentswarms        (docs/LAKEHOUSE.md)"
  else
    warn "The lakehouse catalog password is change-me, and Docker could not say whether the catalog"
    warn "already holds data, so .env keeps it. Start Docker and run this script again."
  fi
fi

# The vector store, wired on an install that predates the wiring (R417).
# .env.example has pointed a fresh install at the bundled Qdrant since
# 2026-09-15; an .env made before that has neither line, so the Qdrant this
# stack starts searched nothing and RAG Settings called it "not configured".
# Added only when ABSENT: a value already there, VECTOR_STORE="pgvector" or an
# empty QDRANT_URL included, is somebody's choice. Existing vectors are copied
# from Postgres by the app itself, which searches Postgres's copy until they are.
if ! grep -qE '^QDRANT_URL=' .env; then
  say "Wiring the bundled vector store into .env (QDRANT_URL)"
  setenv QDRANT_URL "http://qdrant:6333"
fi
if ! grep -qE '^VECTOR_STORE=' .env && [ -n "$(getenv QDRANT_URL)" ]; then
  say "Knowledge bases now search the bundled Qdrant (VECTOR_STORE=qdrant)"
  echo "  The app copies their vectors from Postgres on its first scheduler pass, and searches"
  echo "  Postgres until it has. To keep searching Postgres, set VECTOR_STORE=\"pgvector\" in .env."
  setenv VECTOR_STORE "qdrant"
fi

# The app runs on the HOST in --dev, where compose service names do not resolve.
# Every service publishes its port on loopback for exactly this, so dev gets the
# same product rather than a subset.
if [ "$MODE" = "dev" ]; then
  say "Pointing .env at the services on loopback (the app runs on this host)"
  setenv QDRANT_URL "http://127.0.0.1:6333"
  setenv FEATURE_STORE_URL "redis://127.0.0.1:6379"
  setenv SPARK_CONNECT_URL "sc://127.0.0.1:15002"
  setenv LAKEHOUSE_S3_ENDPOINT "127.0.0.1:9000"
  setenv JS_SANDBOX_URL "http://127.0.0.1:8091"
  # An empty password is Compose's change-me (R415: an existing catalog keeps it).
  LH_PW="$(getenv LAKEHOUSE_CATALOG_PASSWORD)"
  setenv LAKEHOUSE_CATALOG_URL "postgres://lakehouse:${LH_PW:-change-me}@127.0.0.1:55432/lakehouse_catalog"
fi

# DOCGEN_SERVICE_URL is deliberately NOT set here: the app probes both the
# in-network (`docgen:8099`) and published-loopback (`localhost:8099`) addresses,
# so the renderer is found in either run mode without a mode-specific value that
# would be wrong after switching.

# Required Supabase values must be filled by the user.
MISSING=""
for k in SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY \
         VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY ADMIN_EMAIL VITE_ADMIN_EMAIL; do
  [ -z "$(getenv "$k")" ] && MISSING="$MISSING $k"
done
if [ -n "$MISSING" ]; then
  warn "Fill these required values in .env, then re-run this script:"
  for k in $MISSING; do echo "    - $k"; done
  echo "  Get them from your Supabase project → Settings → API."
  echo "  Full walkthrough: docs/INSTALL.md"
  exit 1
fi

# ── 3. dependencies (dev mode only; Docker builds them in-image) ──────────────
if [ "$MODE" = "dev" ]; then say "Installing dependencies"; npm install; fi

# ── 4. database migrations ───────────────────────────────────────────────────
if [ "$SKIP_MIGRATIONS" -eq 0 ]; then
  say "Applying database migrations (supabase db push, CLI $SUPABASE_CLI_VERSION)"
  if ! npx --yes "supabase@$SUPABASE_CLI_VERSION" db push --remote; then
    warn "Could not push migrations — link the project first, then re-run:"
    echo "    npx supabase login"
    # The project ref is NOT an env var (nothing at runtime reads one).
    # On Supabase Cloud it is the subdomain of SUPABASE_URL.
    ref="$(getenv SUPABASE_URL | sed -E 's#^https?://([^.]+)\.supabase\.(co|in).*#\1#')"
    case "$ref" in
      http*|"") ref="<your-project-ref>" ;;
    esac
    echo "    npx supabase link --project-ref $ref"
    echo "  (or re-run with --skip-migrations if already applied)"
    exit 1
  fi
fi

# ── 4a. the vector store's volume (VA-38, R416) ──────────────────────────────
# Qdrant opens storage from the previous minor release only, and its pin moved
# from 1.12.4 to 1.20.0. Started on an older volume, the new pin would leave
# the vector store down, so the releases in between open it first. A fresh
# install, or one already a minor away, has nothing to do.
node scripts/upgrade-qdrant.mjs || die "The vector store's volume was not upgraded (see above); nothing was started."

# ── 5. run ───────────────────────────────────────────────────────────────────
# The sandbox image used to be agentswarms/notebook-runtime:latest, a Docker
# Hub name nobody here owns; an .env still holding that old default would keep
# pulling by it. Compose names it under ghcr.io/agentswarms-fyi now (R470).
if [ "$(getenv NOTEBOOK_RUNTIME_IMAGE)" = "agentswarms/notebook-runtime:latest" ]; then
  say "Clearing NOTEBOOK_RUNTIME_IMAGE: its old default is a Docker Hub name nobody here owns"
  setenv NOTEBOOK_RUNTIME_IMAGE ""
fi

# AGENTSWARMS_VERSION in .env picks a published release; empty builds this
# checkout. A release is pulled and never built: a missing or mistyped version
# stops here rather than building this checkout under the release's name.
RELEASE="$(getenv AGENTSWARMS_VERSION)"
REGISTRY="$(getenv AGENTSWARMS_REGISTRY)"
REGISTRY="${REGISTRY:-ghcr.io/agentswarms-fyi}"
if [ -n "$RELEASE" ] && [ "$RELEASE" != "local" ]; then
  say "Starting release $RELEASE: pulling its signed images from $REGISTRY (nothing is built)"
  docker compose pull \
    || die "Could not pull release $RELEASE. Check AGENTSWARMS_VERSION (and AGENTSWARMS_REGISTRY) in .env; leave it empty to build from this checkout."
  docker compose up -d --no-build || die "Release $RELEASE did not start (see above)."
else
  say "Starting every service (first run builds images and pulls ~5 GB)"
  docker compose up -d --build
fi

if [ "$MODE" = "docker" ]; then
  say "Up. Open http://localhost:8080"
else
  say "Services up. Starting the dev server (Ctrl+C to stop). Open http://localhost:8080"
fi
echo "  Verify every service: sign in as the admin and open Observability -> Monitoring."
echo "  Office renderer (PPTX/Word/Excel): set OPENROUTER_API_KEY in .env for its verify loop."
echo "  Lakehouse: the catalog and its object store (SILO) are wired in .env; the store's console is http://localhost:9001"
echo "  Developer-workspace runtime: the containers are up, but running people's code"
echo "    stays OFF until an admin turns it on in Admin -> Developer runtime ('Run preflight')."
echo "  Spark: the first pipeline run downloads the connector jars. See docs/ETL_PIPELINES.md."

# Report what the sandbox says rather than assuming the build that just started
# is healthy. It sits on an internal network with no published port, so ask the
# container itself; its image is dependency-free Node, so node is the client.
SANDBOX_PROBE="fetch('http://127.0.0.1:8091/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
if docker compose exec -T js-sandbox node -e "$SANDBOX_PROBE" >/dev/null 2>&1; then
  echo "  JS sandbox health: OK (reached in-network at js-sandbox:8091)"
else
  echo "  JS sandbox health: not answering yet - give it a few seconds, then:"
  echo "    docker compose exec -T js-sandbox \\"
  echo "      node -e \"fetch('http://127.0.0.1:8091/health').then(r=>r.text()).then(console.log)\""
fi

if [ "$MODE" = "dev" ]; then
  # The Docker socket proxy is reachable by the containerised app only (VA-40,
  # R408): whoever reaches it can start any container. An app on this host
  # needs its own proxy on loopback to start notebook kernels; that one is
  # reachable from containers on routable networks while it runs, so it is
  # the developer's choice, not this script's.
  echo "  Notebook kernels with the app on this host: start a Docker proxy on loopback"
  echo "    (development machines only; docs/DEPLOYMENT.md says what it exposes):"
  # Compose's rules (deploy/docker-proxy/rules.env). Published on loopback
  # only, so it accepts any client address: the host arrives through Docker's
  # gateway, whose address differs between machines.
  echo "    docker run -d --name agentswarms-dev-docker-proxy -p 127.0.0.1:2375:2375 \\"
  echo "      -v /var/run/docker.sock:/var/run/docker.sock:ro \\"
  echo "      --env-file deploy/docker-proxy/rules.env -e SP_ALLOWFROM=0.0.0.0/0 \\"
  echo "      --user 0:0 --cap-drop ALL --read-only --security-opt no-new-privileges:true \\"
  echo "      wollomatic/socket-proxy:1.14.0@sha256:fead157c4de4092461267092be49c993c2e6dd296a54c89ed04b8c870016b045"
  npm run dev
fi
