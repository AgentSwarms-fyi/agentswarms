#!/usr/bin/env bash
#
# AgentSwarms on Kubernetes, fully self-hosted — Supabase included.
#
#   bash scripts/setup-k8s.sh
#
# Everything runs in your cluster and nothing phones home: Postgres, auth, the
# REST and Realtime APIs, storage, Studio, the app, the Office renderer, the JS
# sandbox and the lakehouse catalog. The Kubernetes twin of
# scripts/setup-selfhosted.sh.
#
# WHY HELM FOR SUPABASE, AND HAND-WRITTEN MANIFESTS FOR OURS.
#
# Supabase is a dozen services (Kong, Studio, Postgres, PostgREST, Realtime,
# Storage, Meta, GoTrue, Edge Functions, Logflare, Vector, Imgproxy, MinIO)
# whose wiring — bootstrap SQL, roles, per-service env — changes between
# versions. A hand-maintained copy of that is a copy that silently falls behind:
# an earlier draft of this script shipped its own manifests and needed five
# fixes before Postgres would even start, the last being the role bootstrap
# (`authenticator`, `anon`, `supabase_auth_admin` …) that a bare image does not
# create. The community chart tracks upstream; we should not.
#
# Our own components stay as plain manifests under deploy/k8s/app/ because they
# are four Deployments we control and understand.
#
# WHAT THIS DOES, in order — each step exists because skipping it breaks a later
# one:
#   1. preflight: kubectl, helm, a reachable cluster, the app image
#   2. generates every secret — including the anon and service-role keys SIGNED
#      from the JWT secret, because they are JWTs, not random strings
#   3. installs the Supabase chart and waits for Postgres and the API gateway
#   4. applies the AgentSwarms schema
#   5. creates your admin user, confirmed and ready to sign in
#   6. starts the app and EVERY service, pointed at the in-cluster Supabase —
#      the Office renderer, the JS sandbox, the lakehouse catalog and its
#      object store, the vector store, the feature store, the Developer-
#      workspace runtime and the Spark namespace. Nothing is opt-in.
#
# Re-running is safe: secrets are generated once and reused, `helm upgrade
# --install` is idempotent, and the schema applies cleanly a second time.
#
# Settings, all optional: NAMESPACE, RELEASE, SUPABASE_CHART_VERSION,
# AGENTSWARMS_VERSION, AGENTSWARMS_REGISTRY,
# AGENTSWARMS_IMAGE, DOCGEN_IMAGE, JS_SANDBOX_IMAGE, NOTEBOOK_GATEWAY_IMAGE,
# NOTEBOOK_RUNTIME_IMAGE, OBJECT_STORE_IMAGE, EGRESS_PROXY_IMAGE, ADMIN_EMAIL, ADMIN_PASSWORD, INTERNAL_RUN_SECRET,
# PROVIDER_CREDS_SECRET, SKIP_IMAGE_CHECK, PUBLIC_SUPABASE_URL, SERVING.
#
# SERVING=kserve serves deployed models' warm endpoints on KServe: it installs
# cert-manager and KServe (pinned below), applies the Helm chart's serving
# objects (a namespace, its quota, the app's role there, an account with no
# permissions for predictors, and a network policy), and tells the app. The
# cluster then scales each endpoint's pods. Without it (the default) warm
# endpoints are sandboxes the app scales itself, as before. KServe installs
# cluster-wide resources, which is why it is the one thing here that is asked
# for rather than assumed.
#
# PUBLIC_SUPABASE_URL is where a BROWSER reaches Supabase's API gateway. The
# default, http://localhost:8000, is the port-forward printed at the end; set
# it to your Ingress for Supabase when there is one. The app image is built
# without any VITE_* values (.env never enters the build), so the browser's
# settings go into the app's Secret as PUBLIC_* and the server hands them to
# the page at startup (R464). Before R464 they were nowhere, and the page had
# no Supabase URL at all.
set -euo pipefail
for arg in "$@"; do
  case "$arg" in
    -h|--help) sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d'; exit 0 ;;
    *) echo "Unknown option: $arg (this script takes no flags; see --help for its settings)"; exit 1 ;;
  esac
done

NS="${NAMESPACE:-agentswarms}"
RELEASE="${RELEASE:-supabase}"
CHART_VERSION="${SUPABASE_CHART_VERSION:-0.7.2}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# WHICH IMAGES (R470), as in docker-compose.yml:
#   AGENTSWARMS_VERSION=1.7.0 bash scripts/setup-k8s.sh
#     runs that release's published, signed images from ghcr.io/agentswarms-fyi
#     (or AGENTSWARMS_REGISTRY, your mirror). Nothing is built; any cluster can
#     pull them.
#   No version: the images are <registry>/<image>:local, built here, which only
#     a cluster on this machine can see. For any other cluster, push your own
#     builds and name them:
#       AGENTSWARMS_IMAGE=registry.example.com/agentswarms:mine \
#       DOCGEN_IMAGE=... JS_SANDBOX_IMAGE=... bash scripts/setup-k8s.sh
# Until R470 they were agentswarms/<image>:latest, Docker Hub names nobody here
# owns: a node without the image would have pulled whatever anyone published.
REGISTRY="${AGENTSWARMS_REGISTRY:-ghcr.io/agentswarms-fyi}"
RELEASE_TAG="${AGENTSWARMS_VERSION:-local}"
IMAGE="${AGENTSWARMS_IMAGE:-$REGISTRY/agentswarms:$RELEASE_TAG}"
DOCGEN_IMAGE="${DOCGEN_IMAGE:-$REGISTRY/docgen:$RELEASE_TAG}"
JS_SANDBOX_IMAGE="${JS_SANDBOX_IMAGE:-$REGISTRY/js-sandbox:$RELEASE_TAG}"
NOTEBOOK_GATEWAY_IMAGE="${NOTEBOOK_GATEWAY_IMAGE:-$REGISTRY/notebook-gateway:$RELEASE_TAG}"
NOTEBOOK_RUNTIME_IMAGE="${NOTEBOOK_RUNTIME_IMAGE:-$REGISTRY/notebook-runtime:$RELEASE_TAG}"
OBJECT_STORE_IMAGE="${OBJECT_STORE_IMAGE:-$REGISTRY/object-store:$RELEASE_TAG}"
EGRESS_PROXY_IMAGE="${EGRESS_PROXY_IMAGE:-$REGISTRY/egress-proxy:$RELEASE_TAG}"
ADMIN_EMAIL="${ADMIN_EMAIL:-}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
PUBLIC_SUPABASE_URL="${PUBLIC_SUPABASE_URL:-http://localhost:8000}"
SERVING="${SERVING:-sandbox}"
# The versions deploy/kind/kserve/run.sh and the EKS Terraform root pin too.
CERT_MANAGER_VERSION=v1.21.3
KSERVE_VERSION=v0.21.0

say() { printf '\n\033[1;36m==>\033[0m %s\n' "$1"; }
die() { printf '\n\033[1;31mERROR:\033[0m %s\n' "$1" >&2; exit 1; }

# ── 1. preflight ────────────────────────────────────────────────────────────
say "Checking prerequisites"
case "$SERVING" in sandbox | kserve) ;; *) die "SERVING must be sandbox or kserve, not \"$SERVING\"" ;; esac
command -v kubectl >/dev/null || die "kubectl is not installed."
command -v helm >/dev/null || die "helm is not installed — see https://helm.sh/docs/intro/install/"
command -v openssl >/dev/null || die "openssl is required to generate keys."
kubectl cluster-info >/dev/null 2>&1 || die "No reachable Kubernetes cluster. On Docker Desktop: Settings -> Kubernetes -> Enable Kubernetes."
echo "    cluster: $(kubectl config current-context)"

# A release is pulled by the cluster; only an image built from this checkout is
# built here.
if [ "$RELEASE_TAG" = "local" ] && [ -z "${SKIP_IMAGE_CHECK:-}" ] && command -v docker >/dev/null 2>&1; then
  docker image inspect "$IMAGE" >/dev/null 2>&1 || {
    say "Building the app image ($IMAGE)"
    ( cd "$REPO_ROOT" && docker build -t "$IMAGE" . )
  }
fi

# A cluster that is not on this machine cannot see images built on it. Say so
# HERE rather than letting three Deployments reach ImagePullBackOff twenty
# minutes in, which names the image but not the reason.
case "$(kubectl config current-context)" in
  docker-desktop | minikube | kind-* | k3d-* | rancher-desktop) ;;
  *)
    case "$IMAGE" in
      *:local)
        printf '\n\033[1;33mWARNING:\033[0m this looks like a remote cluster, but the image is "%s".\n' "$IMAGE"
        printf '         Its nodes cannot pull an image that only exists on this machine.\n'
        printf '         Run a published release (AGENTSWARMS_VERSION=<version>), or push your\n'
        printf '         builds and re-run with AGENTSWARMS_IMAGE, DOCGEN_IMAGE and\n'
        printf '         JS_SANDBOX_IMAGE set to the pushed names.\n\n'
        ;;
    esac
    ;;
esac

kubectl get namespace "$NS" >/dev/null 2>&1 || kubectl create namespace "$NS" >/dev/null

# ── 2. secrets ──────────────────────────────────────────────────────────────
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# A signed HS256 JWT for one Supabase role. The anon and service-role "keys" ARE
# tokens: every service verifies them against the JWT secret, so a random string
# here yields a stack that starts and then rejects every request.
sign_key() { # $1 = role, $2 = jwt secret
  local header payload unsigned sig
  header=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
  payload=$(printf '{"role":"%s","iss":"supabase","iat":%s,"exp":%s}' \
    "$1" "$(date +%s)" "$(( $(date +%s) + 60*60*24*365*10 ))" | b64url)
  unsigned="${header}.${payload}"
  sig=$(printf '%s' "$unsigned" | openssl dgst -binary -sha256 -hmac "$2" | b64url)
  printf '%s.%s' "$unsigned" "$sig"
}
gen() { openssl rand -hex "${1:-24}"; }

# Secrets live in a Secret of our own so a re-run reuses them. Regenerating the
# JWT secret would invalidate every key and session already issued.
if kubectl -n "$NS" get secret agentswarms-bootstrap >/dev/null 2>&1; then
  say "Reusing the existing secrets"
  get() { kubectl -n "$NS" get secret agentswarms-bootstrap -o jsonpath="{.data.$1}" | base64 -d; }
  JWT_SECRET=$(get JWT_SECRET); ANON_KEY=$(get ANON_KEY); SERVICE_KEY=$(get SERVICE_ROLE_KEY)
  PG_PW=$(get POSTGRES_PASSWORD); DASHBOARD_PW=$(get DASHBOARD_PASSWORD)
  REALTIME_BASE=$(get REALTIME_SECRET_KEY_BASE); META_KEY=$(get META_CRYPTO_KEY)
  REALTIME_ENC_KEY=$(get REALTIME_ENC_KEY)
  S3_KEY_ID=$(get S3_KEY_ID); S3_ACCESS_KEY=$(get S3_ACCESS_KEY)
  MINIO_PW=$(get MINIO_PASSWORD); LOGFLARE_PUB=$(get LOGFLARE_PUBLIC); LOGFLARE_PRIV=$(get LOGFLARE_PRIVATE)
  INTERNAL_RUN_SECRET=$(get INTERNAL_RUN_SECRET); PROVIDER_CREDS_SECRET=$(get PROVIDER_CREDS_SECRET)
  BI_CRON_TOKEN=$(get BI_CRON_TOKEN); LAKEHOUSE_PW=$(get LAKEHOUSE_CATALOG_PASSWORD)
  LAKE_S3_SECRET=$(get LAKE_S3_SECRET)
else
  say "Generating secrets"
  JWT_SECRET=$(openssl rand -hex 32)
  ANON_KEY=$(sign_key anon "$JWT_SECRET")
  SERVICE_KEY=$(sign_key service_role "$JWT_SECRET")
  PG_PW=$(gen); DASHBOARD_PW=$(gen 16)
  # Three length rules here, and they are NOT interchangeable:
  #   secretKeyBase   Phoenix, long
  #   dbEncKey        AES-128-ECB, so EXACTLY 16 bytes. Realtime crash-looped on
  #                   a 32-char key, raising from its own seeds.exs at
  #                   `:crypto.crypto_one_time(:aes_128_ecb, ...)`. The chart's
  #                   default is the 16-character "supabaserealtime", which is
  #                   the clue: it is a length, not a placeholder.
  #   meta cryptoKey  at least 32 chars
  REALTIME_BASE=$(openssl rand -hex 32)
  REALTIME_ENC_KEY=$(openssl rand -hex 8)
  META_KEY=$(openssl rand -hex 16)
  S3_KEY_ID=$(gen 16); S3_ACCESS_KEY=$(openssl rand -hex 32); MINIO_PW=$(gen)
  LOGFLARE_PUB=$(gen); LOGFLARE_PRIV=$(gen)
  INTERNAL_RUN_SECRET="${INTERNAL_RUN_SECRET:-$(openssl rand -hex 32)}"
  PROVIDER_CREDS_SECRET="${PROVIDER_CREDS_SECRET:-$(openssl rand -hex 32)}"
  BI_CRON_TOKEN="${BI_CRON_TOKEN:-$(gen)}"
  LAKEHOUSE_PW=$(gen); LAKE_S3_SECRET=$(gen)
  kubectl -n "$NS" create secret generic agentswarms-bootstrap \
    --from-literal=JWT_SECRET="$JWT_SECRET" \
    --from-literal=ANON_KEY="$ANON_KEY" \
    --from-literal=SERVICE_ROLE_KEY="$SERVICE_KEY" \
    --from-literal=POSTGRES_PASSWORD="$PG_PW" \
    --from-literal=DASHBOARD_PASSWORD="$DASHBOARD_PW" \
    --from-literal=REALTIME_SECRET_KEY_BASE="$REALTIME_BASE" \
    --from-literal=META_CRYPTO_KEY="$META_KEY" \
    --from-literal=REALTIME_ENC_KEY="$REALTIME_ENC_KEY" \
    --from-literal=S3_KEY_ID="$S3_KEY_ID" \
    --from-literal=S3_ACCESS_KEY="$S3_ACCESS_KEY" \
    --from-literal=MINIO_PASSWORD="$MINIO_PW" \
    --from-literal=LAKE_S3_SECRET="$LAKE_S3_SECRET" \
    --from-literal=LOGFLARE_PUBLIC="$LOGFLARE_PUB" \
    --from-literal=LOGFLARE_PRIVATE="$LOGFLARE_PRIV" \
    --from-literal=INTERNAL_RUN_SECRET="$INTERNAL_RUN_SECRET" \
    --from-literal=PROVIDER_CREDS_SECRET="$PROVIDER_CREDS_SECRET" \
    --from-literal=BI_CRON_TOKEN="$BI_CRON_TOKEN" \
    --from-literal=LAKEHOUSE_CATALOG_PASSWORD="$LAKEHOUSE_PW" >/dev/null
fi

# ── 3. Supabase, via the community chart ────────────────────────────────────
say "Installing Supabase (chart $CHART_VERSION)"
helm repo add supabase https://supabase-community.github.io/supabase-kubernetes >/dev/null 2>&1 || true
helm repo update supabase >/dev/null

VALUES="$(mktemp)"
trap 'rm -f "$VALUES"' EXIT
# Written to a temp file, never to the repo: it carries every secret.
cat >"$VALUES" <<EOF
secret:
  jwt:
    anonKey: "$ANON_KEY"
    serviceKey: "$SERVICE_KEY"
    secret: "$JWT_SECRET"
  db:
    password: "$PG_PW"
    database: "postgres"
  analytics:
    publicAccessToken: "$LOGFLARE_PUB"
    privateAccessToken: "$LOGFLARE_PRIV"
  dashboard:
    username: "supabase"
    password: "$DASHBOARD_PW"
  s3:
    keyId: "$S3_KEY_ID"
    accessKey: "$S3_ACCESS_KEY"
  realtime:
    secretKeyBase: "$REALTIME_BASE"
    dbEncKey: "$REALTIME_ENC_KEY"
  meta:
    cryptoKey: "$META_KEY"
  minio:
    user: "supa-storage"
    password: "$MINIO_PW"
EOF

helm upgrade --install "$RELEASE" supabase/supabase \
  --namespace "$NS" --version "$CHART_VERSION" \
  --values "$VALUES" --timeout 15m --wait=false

say "Waiting for Postgres"
DB_POD=""
for _ in $(seq 1 90); do
  DB_POD=$(kubectl -n "$NS" get pods -l app.kubernetes.io/name=supabase-db -o name 2>/dev/null | head -1)
  [ -z "$DB_POD" ] && DB_POD=$(kubectl -n "$NS" get pods -o name 2>/dev/null | grep -- '-db-' | head -1)
  if [ -n "$DB_POD" ] && kubectl -n "$NS" get "$DB_POD" -o jsonpath='{.status.containerStatuses[0].ready}' 2>/dev/null | grep -q true; then
    break
  fi
  sleep 10
done
[ -n "$DB_POD" ] || die "Could not find the Supabase database pod. 'kubectl -n $NS get pods' will show what came up."
echo "    $DB_POD"

# ── 4. schema ───────────────────────────────────────────────────────────────
# supabase_admin is the superuser the image creates; the chart's own bootstrap
# adds the rest of the roles the services log in as.
psql_db() { kubectl -n "$NS" exec -i "$DB_POD" -- env PGPASSWORD="$PG_PW" psql -U supabase_admin -d postgres "$@"; }

echo "    waiting for the storage service to finish its own migrations"
# Three AgentSwarms migrations write to storage.buckets.public, which the
# storage service's own migrations create on ITS first boot. Pushing before
# they finish fails those three and leaves uploads silently broken, or
# deadlocks with them. Storage serves only once they are done, so wait until
# it SERVES. Until R468 this waited for the buckets.public column, which
# storage adds partway through: R467 measured our migrations then locking
# storage.buckets while storage was still altering it ("deadlock detected").
storage_serving=0
for _ in $(seq 1 90); do
  STORAGE_POD=$(kubectl -n "$NS" get pods -l app.kubernetes.io/name=supabase-storage -o name 2>/dev/null | head -1)
  [ -z "$STORAGE_POD" ] && STORAGE_POD=$(kubectl -n "$NS" get pods -o name 2>/dev/null | grep -- '-storage-' | head -1)
  if [ -n "$STORAGE_POD" ] \
    && kubectl -n "$NS" exec "$STORAGE_POD" -- wget -q -O /dev/null http://127.0.0.1:5000/status >/dev/null 2>&1; then
    storage_serving=1
    break
  fi
  sleep 5
done
[ "$storage_serving" = "1" ] \
  || die "The storage service never finished starting. 'kubectl -n $NS logs ${STORAGE_POD:-<the storage pod>}' will show why."

say "Applying the AgentSwarms schema"
# RECORD WHAT HAS BEEN APPLIED, the way `supabase db push` does.
#
# The migrations are ordinary CREATE TABLE, not CREATE TABLE IF NOT EXISTS, so
# replaying them fails on the second file with `relation "profiles" already
# exists` -- which is what a re-run of this script did before this table
# existed, despite the header promising re-runs were safe. Tracking them also
# makes the script incremental: add a migration, run it again, only the new one
# is applied.
psql_db -q >/dev/null <<'EOSQL'
CREATE TABLE IF NOT EXISTS public._agentswarms_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
EOSQL

count=0
skipped=0
for f in "$REPO_ROOT"/supabase/migrations/*.sql; do
  [ -e "$f" ] || continue
  name="$(basename "$f")"
  if [ "$(psql_db -tAc "select 1 from public._agentswarms_migrations where name = '$name'" 2>/dev/null)" = "1" ]; then
    skipped=$((skipped + 1))
    continue
  fi
  psql_db -v ON_ERROR_STOP=1 -q >/dev/null <"$f" || die "Migration failed: $name"
  psql_db -q -c "insert into public._agentswarms_migrations (name) values ('$name')" >/dev/null
  count=$((count + 1))
done
echo "    applied $count migrations ($skipped already applied)"

# ── 5. admin user ───────────────────────────────────────────────────────────
KONG_SVC=$(kubectl -n "$NS" get svc -o name | grep -- '-kong' | head -1 | cut -d/ -f2)
[ -n "$KONG_SVC" ] || die "Could not find the Supabase API gateway service."
SUPABASE_URL="http://${KONG_SVC}:8000"
echo "    API gateway: $SUPABASE_URL"

if [ -n "$ADMIN_EMAIL" ] && [ -n "$ADMIN_PASSWORD" ]; then
  say "Creating the admin user"
  kubectl -n "$NS" run as-admin-setup --rm -i --restart=Never --image=curlimages/curl:8.11.1@sha256:c1fe1679c34d9784c1b0d1e5f62ac0a79fca01fb6377cdd33e90473c6f9f9a69 --command -- \
    curl -sS -X POST "${SUPABASE_URL}/auth/v1/admin/users" \
      -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" \
      -H "Content-Type: application/json" \
      -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\",\"email_confirm\":true}" \
    >/dev/null && echo "    $ADMIN_EMAIL is ready to sign in"
else
  say "No ADMIN_EMAIL / ADMIN_PASSWORD given — sign up in the app instead"
fi

# ── 6. the app and its services ─────────────────────────────────────────────
say "Configuring and starting AgentSwarms"
# On KServe the app makes InferenceServices in agentswarms-serving, and a
# predictor pod asks it for its model at NOTEBOOK_APP_INTERNAL_URL (set in
# deploy/k8s/app/agentswarms.yaml). The `+` form keeps an empty list safe
# under `set -u` on bash 3.2 (macOS).
SERVING_ENV=()
if [ "$SERVING" = kserve ]; then
  SERVING_ENV=(
    --from-literal=ML_SERVING_BACKEND=kserve
    --from-literal=KSERVE_NAMESPACE=agentswarms-serving
    --from-literal=KSERVE_SERVICE_ACCOUNT=agentswarms-predictor
    --from-literal=KSERVE_SCORER_IMAGE="$NOTEBOOK_RUNTIME_IMAGE"
  )
fi
# Both k8s backends are on. What they need beside these two values (the
# sandbox namespace, the cluster CA, the URL sandboxes call back on, and the
# ServiceAccount with its token) is in deploy/k8s/app/agentswarms.yaml, next
# to the RBAC in deploy/k8s/notebooks and deploy/k8s/spark that it must match.
kubectl -n "$NS" create secret generic agentswarms-env \
  --from-literal=SUPABASE_URL="$SUPABASE_URL" \
  --from-literal=SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY" \
  --from-literal=ADMIN_EMAIL="${ADMIN_EMAIL:-admin@example.com}" \
  --from-literal=PUBLIC_SUPABASE_URL="$PUBLIC_SUPABASE_URL" \
  --from-literal=PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
  --from-literal=PUBLIC_ADMIN_EMAIL="${ADMIN_EMAIL:-admin@example.com}" \
  --from-literal=INTERNAL_RUN_SECRET="$INTERNAL_RUN_SECRET" \
  --from-literal=PROVIDER_CREDS_SECRET="$PROVIDER_CREDS_SECRET" \
  --from-literal=BI_CRON_TOKEN="$BI_CRON_TOKEN" \
  --from-literal=DOCGEN_TOKEN="$(gen 16)" \
  --from-literal=LAKEHOUSE_CATALOG_PASSWORD="$LAKEHOUSE_PW" \
  --from-literal=LAKEHOUSE_CATALOG_URL="postgres://lakehouse:${LAKEHOUSE_PW}@lakehouse-catalog:5432/lakehouse_catalog" \
  --from-literal=LAKEHOUSE_DATA_URL="s3://lakehouse/main" \
  --from-literal=LAKEHOUSE_S3_ENDPOINT="minio:9000" \
  --from-literal=LAKEHOUSE_S3_KEY_ID="agentswarms" \
  --from-literal=LAKEHOUSE_S3_SECRET="$LAKE_S3_SECRET" \
  --from-literal=LAKEHOUSE_S3_REGION="us-east-1" \
  --from-literal=LAKEHOUSE_S3_USE_SSL="false" \
  --from-literal=LAKEHOUSE_S3_URL_STYLE="path" \
  --from-literal=VECTOR_STORE="qdrant" \
  --from-literal=QDRANT_URL="http://qdrant:6333" \
  --from-literal=FEATURE_STORE_URL="redis://valkey:6379" \
  --from-literal=NOTEBOOK_RUNTIME_BACKEND="k8s" \
  --from-literal=NOTEBOOK_RUNTIME_IMAGE="$NOTEBOOK_RUNTIME_IMAGE" \
  --from-literal=SPARK_PROVIDER="k8s" \
  ${SERVING_ENV[@]+"${SERVING_ENV[@]}"} \
  --dry-run=client -o yaml | kubectl apply -f - >/dev/null

# SUBSTITUTE THE IMAGE REFERENCES ON THE WAY IN.
#
# The manifests name ghcr.io/agentswarms-fyi/<image>:local, which is right for
# a local cluster that already has them. On any REMOTE cluster the nodes have
# never heard of those and the pods sit in ImagePullBackOff -- so the images
# chosen above (a release, or your pushed builds) have to reach the manifest,
# not just the local build check. They did not, until this: a
# registry-qualified image was built, checked, and then quietly not deployed.
with_images() {
  sed -e "s#image: ghcr.io/agentswarms-fyi/agentswarms:local#image: ${IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/docgen:local#image: ${DOCGEN_IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/js-sandbox:local#image: ${JS_SANDBOX_IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/notebook-gateway:local#image: ${NOTEBOOK_GATEWAY_IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/notebook-runtime:local#image: ${NOTEBOOK_RUNTIME_IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/object-store:local#image: ${OBJECT_STORE_IMAGE}#g" \
      -e "s#image: ghcr.io/agentswarms-fyi/egress-proxy:local#image: ${EGRESS_PROXY_IMAGE}#g" "$1"
}
with_images "$REPO_ROOT/deploy/k8s/app/agentswarms.yaml" | kubectl apply -f - >/dev/null
with_images "$REPO_ROOT/deploy/k8s/app/services.yaml" | kubectl apply -f - >/dev/null
# The Developer-workspace runtime and the Spark namespace ship with the install
# for the same reason every compose service does: a capability that needs a
# later `kubectl apply` is one most clusters never get.
with_images "$REPO_ROOT/deploy/k8s/notebooks/notebook-runtime.yaml" | kubectl apply -f - >/dev/null
kubectl apply -f "$REPO_ROOT/deploy/k8s/spark/spark-runtime.yaml" >/dev/null
kubectl -n "$NS" rollout status deployment/agentswarms-web --timeout=600s

# ── 7. warm model endpoints on KServe (SERVING=kserve) ──────────────────────
if [ "$SERVING" = kserve ]; then
  say "Installing cert-manager $CERT_MANAGER_VERSION and KServe $KSERVE_VERSION (Standard mode)"
  helm repo add jetstack https://charts.jetstack.io >/dev/null 2>&1 || true
  helm repo update jetstack >/dev/null
  helm upgrade --install cert-manager jetstack/cert-manager --version "$CERT_MANAGER_VERSION" \
    --namespace cert-manager --create-namespace --set crds.enabled=true --wait --timeout 10m >/dev/null
  helm upgrade --install kserve-crd oci://ghcr.io/kserve/charts/kserve-crd --version "$KSERVE_VERSION" \
    --namespace kserve --create-namespace --wait >/dev/null
  # No ingress: the app calls each predictor's Service in the cluster.
  helm upgrade --install kserve oci://ghcr.io/kserve/charts/kserve-resources --version "$KSERVE_VERSION" \
    --namespace kserve \
    --set kserve.controller.deploymentMode=Standard \
    --set kserve.controller.gateway.disableIngressCreation=true \
    --wait --timeout 10m >/dev/null
  # The chart's own serving objects, not a copy that could drift from them.
  helm template agentswarms "$REPO_ROOT/deploy/helm/agentswarms" --namespace "$NS" \
    --show-only templates/serving.yaml \
    --set serving.kserve.enabled=true --set serviceAccount.name=agentswarms |
    kubectl apply -f - >/dev/null
fi

cat <<EOF

  AgentSwarms is running in namespace "$NS".

  Open it (both forwards: the page talks to Supabase at $PUBLIC_SUPABASE_URL):
      kubectl -n $NS port-forward svc/agentswarms 8080:80
      kubectl -n $NS port-forward svc/${KONG_SVC} 8000:8000
      then http://localhost:8080

  Supabase Studio is on the second forward: http://localhost:8000  (user "supabase")

  For a real address, point an Ingress at the "agentswarms" Service and one at
  "${KONG_SVC}", then re-run with PUBLIC_SUPABASE_URL set to the second.

  Warm model endpoints: $( [ "$SERVING" = kserve ] && echo "on KServe, in namespace agentswarms-serving" || echo "sandboxes (SERVING=kserve serves them on KServe)")

  Keep PROVIDER_CREDS_SECRET safe — it encrypts every stored credential and is
  not recoverable:
      kubectl -n $NS get secret agentswarms-bootstrap -o jsonpath='{.data.PROVIDER_CREDS_SECRET}' | base64 -d

EOF
