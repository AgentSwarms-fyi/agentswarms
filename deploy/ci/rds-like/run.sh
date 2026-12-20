#!/usr/bin/env bash
# The whole schema on an RDS-shaped PostgreSQL, the way a managed database's
# admin installs it (R467, Phase 2 of the AWS plan; docs/DEPLOYMENT.md,
# "Plain PostgreSQL"):
#
#   1. PostgreSQL 17 + pgvector, no Supabase init scripts, whose admin
#      (agentswarms_admin, as deploy/aws names it) can create roles and
#      databases but is not a superuser, and which answers TLS only, with a
#      certificate from an authority of its own
#   2. deploy/aws/spec/bootstrap/rds-bootstrap.sql, as that admin
#   3. GoTrue (the pinned version) installs auth, as supabase_auth_admin
#   4. storage-api (pinned) installs storage, as supabase_storage_admin
#   5. docker/db-migrate/apply-migrations.sh: every migration, as the admin
#   6. PostgREST (pinned) serves it: RLS between two users, service_role
#      (BYPASSRLS) sees both, and a grantee reads a shared dataset only
#      through its grant's column mask, and never the mask's terms off the
#      grant itself (shared-dataset-checks.mjs); the token of a session that
#      has ended is refused, and single sign-on is there to be set up
#      (session-and-sso-checks.mjs)
#   7. migrations and bootstrap again: nothing re-applies, nothing fails
#
#   bash deploy/ci/rds-like/run.sh            # the admin may grant BYPASSRLS
#   MIGRATOR_IMAGE=ghcr.io/agentswarms-fyi/db-migrate:1.7.0 bash deploy/ci/rds-like/run.sh
#                                             # steps 2, 5 and 7 from a db-migrate
#                                             # image instead of this checkout
#   RDS_BYPASSRLS=no bash deploy/ci/rds-like/run.sh
#                                             # it may not: the bootstrap must
#                                             # stop, with the server's reason
#
# Needs docker, node, openssl and python3. Throwaway containers on a throwaway
# network, removed at the end; nothing is published but PostgREST on
# 127.0.0.1:3467 and GoTrue on 127.0.0.1:3466. Exits non-zero on the first
# wrong answer.
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
ROOT="$(pwd -W 2>/dev/null || pwd)"
HERE="$ROOT/deploy/ci/rds-like"
BYPASS="${RDS_BYPASSRLS:-yes}"

# Pinned as the self-hosted stack pins them (scripts/setup-selfhosted.sh).
PG=pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21
GOTRUE=supabase/gotrue:v2.197.0
STORAGE=supabase/storage-api:v1.89.12
REST=postgrest/postgrest:v14.18

NET=rdslike-net
ALL="rdslike-db rdslike-auth rdslike-storage rdslike-rest"
MASTER_PASSWORD="master-$(openssl rand -hex 12)"
SVC_PASSWORD="svc-$(openssl rand -hex 12)"
LAKE_PASSWORD="lake-$(openssl rand -hex 12)"
JWT_SECRET="$(openssl rand -hex 32)"
export RDS_ADMIN="${RDS_ADMIN:-agentswarms_admin}"
# One that runs: on Windows python3 can be a shortcut to the Store.
PY=""
for p in python3 python; do "$p" -c "" >/dev/null 2>&1 && PY="$p" && break; done
TLS="$(mktemp -d)"
win() { command -v cygpath >/dev/null 2>&1 && cygpath -m "$1" || echo "$1"; }
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap 'cleanup; rm -rf "$TLS"' EXIT
cleanup
docker network create $NET >/dev/null

step() { echo; echo "== $*"; }
fail() { echo "FAILED: $*"; exit 1; }
sql() {
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" rdslike-db \
    psql -h 127.0.0.1 -U "$RDS_ADMIN" -d postgres -v ON_ERROR_STOP=1 -tAc "$1"
}
# MIGRATOR_IMAGE=<a built db-migrate image> runs the bootstrap and the
# migrations from that image, as a deploy's one-off task does (R469), instead
# of from this checkout.
MIGRATOR_IMAGE="${MIGRATOR_IMAGE:-}"
ADMIN_URL_IN_NET="postgres://$RDS_ADMIN:$MASTER_PASSWORD@rdslike-db:5432/postgres?sslmode=require"
bootstrap() { # authenticator, auth admin, storage admin and lakehouse catalog passwords
  if [ -n "$MIGRATOR_IMAGE" ]; then
    docker run --rm --network $NET -e DATABASE_URL="$ADMIN_URL_IN_NET" \
      -e AUTHENTICATOR_PASSWORD="$1" -e AUTH_ADMIN_PASSWORD="$2" -e STORAGE_ADMIN_PASSWORD="$3" \
      -e LAKEHOUSE_CATALOG_PASSWORD="${4:-}" \
      "$MIGRATOR_IMAGE" bootstrap 2>&1
    return
  fi
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" rdslike-db psql -h 127.0.0.1 -U "$RDS_ADMIN" -d postgres -q \
    -v ON_ERROR_STOP=1 \
    -v authenticator_password="$1" -v auth_admin_password="$2" -v storage_admin_password="$3" \
    -f /bootstrap/rds-bootstrap.sql 2>&1 || return 1
  [ -z "${4:-}" ] && return 0
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" rdslike-db psql -h 127.0.0.1 -U "$RDS_ADMIN" -d postgres -q \
    -v ON_ERROR_STOP=1 -v lakehouse_password="$4" -f /bootstrap/lakehouse-catalog.sql 2>&1
}
migrate() {
  if [ -n "$MIGRATOR_IMAGE" ]; then
    docker run --rm --network $NET -e DATABASE_URL="$ADMIN_URL_IN_NET" "$MIGRATOR_IMAGE" migrate
    return
  fi
  docker exec -e DATABASE_URL="postgres://$RDS_ADMIN:$MASTER_PASSWORD@127.0.0.1:5432/postgres" \
    rdslike-db bash /db-migrate/apply-migrations.sh /migrations
}
wait_for() { # seconds, then a command that succeeds when ready
  local n=$1; shift
  for _ in $(seq 1 $((n / 2))); do "$@" >/dev/null 2>&1 && return 0; sleep 2; done
  return 1
}

step "1. PostgreSQL 17 + pgvector; the admin is not a superuser (BYPASSRLS: $BYPASS); TLS only"
# An authority, and the database's certificate from it.
(
  cd "$TLS" || exit 1
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=rds-like CA" &&
    openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=rdslike-db" &&
    printf 'subjectAltName=DNS:rdslike-db\n' >san.cnf &&
    openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san.cnf -out server.crt
) >/dev/null 2>&1 || fail "making the certificates"
# The containers read them as users of their own: the database's start-up as
# postgres, storage-api as node. On Linux mktemp -d makes a folder only its
# owner may enter, and openssl a key only its owner may read; Docker Desktop
# on Windows enforces neither, so this passed there and failed in CI. The key
# is made for this run and goes with it.
chmod 0755 "$TLS" && chmod 0644 "$TLS"/server.key "$TLS"/ca.pem "$TLS"/server.crt
# Its data in memory: it lives as long as this run, and a slow disk made the
# migrations take longer than everything else here together.
docker run -d --name rdslike-db --network $NET --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=rdsadmin -e POSTGRES_PASSWORD="$(openssl rand -hex 12)" -e POSTGRES_DB=postgres \
  -e MASTER_PASSWORD="$MASTER_PASSWORD" -e RDS_BYPASSRLS="$BYPASS" -e RDS_ADMIN \
  -v "$(win "$TLS"):/tls:ro" \
  -v "$HERE/init:/docker-entrypoint-initdb.d:ro" \
  -v "$ROOT/deploy/aws/spec/bootstrap:/bootstrap:ro" \
  -v "$ROOT/docker/db-migrate:/db-migrate:ro" \
  -v "$ROOT/supabase/migrations:/migrations:ro" \
  "$PG" >/dev/null
wait_for 180 sql "select 1" || fail "postgres did not start: $(docker logs rdslike-db 2>&1 | tail -3)"
sql "select current_user || ': superuser=' || rolsuper || ', bypassrls=' || rolbypassrls || ', PostgreSQL ' || current_setting('server_version') from pg_roles where rolname = current_user"

step "2. rds-bootstrap.sql, and the lakehouse catalog's database, as the admin"
if ! out=$(bootstrap "$SVC_PASSWORD" "$SVC_PASSWORD" "$SVC_PASSWORD" "$LAKE_PASSWORD"); then
  echo "$out" | grep -iE "error|fatal|DETAIL|HINT" | head -6
  if [ "$BYPASS" = "no" ] && echo "$out" | grep -q "BYPASSRLS"; then
    echo "  as expected: an admin without BYPASSRLS cannot create service_role, and the bootstrap stops before installing anything"
    exit 0
  fi
  fail "bootstrap"
fi
[ "$BYPASS" = "no" ] && fail "the bootstrap succeeded although the admin may not grant BYPASSRLS"
sql "select string_agg(rolname || case when rolbypassrls then ' (bypassrls)' else '' end, ', ' order by rolname) from pg_roles where rolname in ('anon','authenticated','service_role','authenticator','supabase_auth_admin','supabase_storage_admin')"
# The catalog's own role signs in to its own database (R479).
lake_user=$(docker exec -e PGPASSWORD="$LAKE_PASSWORD" rdslike-db \
  psql -h 127.0.0.1 -U lakehouse -d lakehouse_catalog -tAc "select current_user || ' owns ' || (select pg_get_userbyid(datdba) from pg_database where datname = 'lakehouse_catalog')" 2>&1) \
  || fail "the lakehouse role cannot sign in to lakehouse_catalog: $lake_user"
echo "  $lake_user"
[ "$lake_user" = "lakehouse owns lakehouse" ] || fail "lakehouse_catalog: $lake_user"

step "3. GoTrue installs auth"
# The single sign-on key as the deploy makes it: KMS answers an RSA key in
# PKCS#8, and secrets_bootstrap.py turns it into what GoTrue reads.
(
  cd "$TLS" && openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out saml.pem &&
    openssl pkcs8 -topk8 -nocrypt -in saml.pem -outform DER -out saml.der
) 2>/dev/null
SAML_KEY="$("$PY" - "$(win "$ROOT")/deploy/aws/lambda/secrets-bootstrap" "$(win "$TLS")/saml.der" <<'PYTHON'
import sys
import types

sys.modules["boto3"] = types.ModuleType("boto3")
sys.path.insert(0, sys.argv[1])
import secrets_bootstrap

pkcs8 = open(sys.argv[2], "rb").read()


class Kms:
    def generate_data_key_pair(self, KeyId, KeyPairSpec):
        assert KeyPairSpec == "RSA_2048"
        return {"PrivateKeyPlaintext": pkcs8}


print(secrets_bootstrap.saml_key("key", Kms()))
PYTHON
)" || fail "the single sign-on key"
docker run -d --name rdslike-auth --network $NET -p 127.0.0.1:3466:9999 \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://localhost:9999 \
  -e GOTRUE_DB_DRIVER=postgres \
  -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$SVC_PASSWORD@rdslike-db:5432/postgres?sslmode=require" \
  -e GOTRUE_SAML_ENABLED=true -e GOTRUE_SAML_PRIVATE_KEY="$SAML_KEY" \
  -e GOTRUE_SITE_URL=http://localhost:3000 -e GOTRUE_JWT_SECRET="$JWT_SECRET" \
  -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_EXP=3600 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD=true \
  "$GOTRUE" >/dev/null
auth_ready() { docker logs rdslike-auth 2>&1 | grep -q "API started"; }
wait_for 180 auth_ready || fail "GoTrue: $(docker logs rdslike-auth 2>&1 | grep -E 'fatal|error' | tail -2 | cut -c1-240)"
sql "select count(*) || ' auth migrations; auth.uid() ' || (to_regprocedure('auth.uid()') is not null) || ', auth.jwt() ' || (to_regprocedure('auth.jwt()') is not null) from auth.schema_migrations"

step "4. storage-api installs storage"
ANON=$(node "$HERE/jwt.mjs" "$JWT_SECRET" anon)
SERVICE=$(node "$HERE/jwt.mjs" "$JWT_SECRET" service_role)
rest() { # more docker arguments
  docker rm -f rdslike-rest >/dev/null 2>&1
  docker run -d --name rdslike-rest --network $NET -p 127.0.0.1:3467:3000 \
    -e PGRST_DB_URI="postgres://authenticator:$SVC_PASSWORD@rdslike-db:5432/postgres?sslmode=require" \
    -e PGRST_DB_SCHEMAS=public,storage -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$JWT_SECRET" \
    "$@" "$REST" >/dev/null
}
rest
# The authority goes to the process, not to its DATABASE_SSL_ROOT_CERT: with an
# sslmode in the address that is ignored (UNABLE_TO_VERIFY_LEAF_SIGNATURE), and
# without one some of its connections are not TLS at all.
docker run -d --name rdslike-storage --network $NET \
  -e ANON_KEY="$ANON" -e SERVICE_KEY="$SERVICE" -e POSTGREST_URL=http://rdslike-rest:3000 \
  -e AUTH_JWT_SECRET="$JWT_SECRET" \
  -e DATABASE_URL="postgres://supabase_storage_admin:$SVC_PASSWORD@rdslike-db:5432/postgres?sslmode=verify-full" \
  -e NODE_EXTRA_CA_CERTS=/tls/ca.pem -v "$(win "$TLS"):/tls:ro" \
  -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/storage -e FILE_SIZE_LIMIT=52428800 \
  -e GLOBAL_S3_BUCKET=stub -e TENANT_ID=stub -e REGION=local \
  "$STORAGE" >/dev/null
# Ready means SERVING, which storage-api only does once its own migrations are
# done. A column it adds partway (buckets.public) is not enough: measured, the
# app's migrations then locked storage.buckets while storage-api was still
# altering it, and one of them died with "deadlock detected".
storage_ready() {
  docker exec rdslike-storage wget -q -O /dev/null http://127.0.0.1:5000/status
}
wait_for 180 storage_ready || fail "storage-api: $(docker logs rdslike-storage 2>&1 | tail -3 | cut -c1-240)"
sql "select count(*) || ' storage migrations' from storage.migrations"

step "5. every migration, as the admin"
migrate || fail "migrations"

step "6. PostgREST serves it"
# As the long-running service runs, once the migrations are in: an admin that is
# not a superuser may not set this in the database, so the deploys set it here.
rest -e PGRST_DB_PRE_REQUEST=public.check_request_token
rest_ready() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3467/)" = "200" ]; }
wait_for 60 rest_ready || fail "PostgREST did not answer"
node "$HERE/api-checks.mjs" http://127.0.0.1:3467 "$JWT_SECRET" || fail "API checks"
node "$HERE/shared-dataset-checks.mjs" http://127.0.0.1:3467 "$JWT_SECRET" http://127.0.0.1:3466 \
  || fail "a share's masked columns, or its mask's terms, reach its grantee"
node "$HERE/session-and-sso-checks.mjs" http://127.0.0.1:3467 http://127.0.0.1:3466 \
  || fail "ended sessions or single sign-on"
sql "select count(*) || ' public tables, ' || count(*) filter (where c.relrowsecurity) || ' with RLS' from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'"
[ "$(sql "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")" = "0" ] \
  || fail "a public table without RLS"

# What a deploy runs once (deploy/aws, Helm): the first admin, created
# through GoTrue with the address confirmed, never left to a sign-up (R479).
if [ -n "$MIGRATOR_IMAGE" ]; then
  step "6b. the first admin, confirmed, created once"
  ADMIN="admin-$(openssl rand -hex 4)@example.test"
  admin() {
    docker run --rm --network $NET -e GOTRUE_URL=http://rdslike-auth:9999 \
      -e SERVICE_ROLE_KEY="$SERVICE" -e ADMIN_EMAIL="$ADMIN" -e ADMIN_PASSWORD="pw-$1" \
      "$MIGRATOR_IMAGE" create-admin 2>&1
  }
  out=$(admin first) || fail "create-admin: $out"
  echo "  $out"
  [ "$(sql "select count(*) from auth.users where email = '$ADMIN' and email_confirmed_at is not null")" = "1" ] \
    || fail "the admin is not there, confirmed"
  out=$(admin second) || fail "create-admin, second run: $out"
  echo "  $out"
  echo "$out" | grep -q "already exists" || fail "a second create-admin did not leave the admin as it was"
fi

step "7. everything again: an existing database changes nothing"
again=$(migrate) || fail "migrations, second run"
echo "$again" | tail -1
echo "$again" | grep -q "^applied 0 migrations" || fail "a migration ran twice"
bootstrap again-1 again-2 again-3 "$LAKE_PASSWORD" >/dev/null || fail "bootstrap, second run"
echo "  bootstrap again: ok"
if [ -n "$MIGRATOR_IMAGE" ]; then
  st=$(docker run --rm --network $NET -e DATABASE_URL="$ADMIN_URL_IN_NET" "$MIGRATOR_IMAGE" status) \
    || fail "db-migrate status"
  echo "  $st" | head -1
  echo "$st" | grep -q ", 0 pending$" || fail "db-migrate status: $st"
fi
echo
echo "PASSED"
