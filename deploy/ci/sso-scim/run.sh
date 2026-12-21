#!/usr/bin/env bash
# Organisation sign-in and SCIM, end to end (2026-12-20). An install shaped as
# the AWS deployments make it: PostgreSQL whose admin is not a superuser (as
# deploy/ci/rds-like), GoTrue v2.197.0 with SAML on, its key made by the secrets
# Lambda's own code and the token hook every deploy sets, PostgREST, and the app
# itself, behind one origin (an nginx standing in for the load balancer and the
# Supabase gateway). Keycloak is the identity provider, on an origin of its own.
#
#   1. a person who signs in through the provider gets an account, a seat and
#      their name
#   2. a person SCIM made, or an admin added, signs into THAT account by SSO,
#      not a second one; also when the provider sends a persistent NameID
#   3. SSO may not sign in as the root admin, nor as an address outside the
#      provider's domains
#   4. with "Require SSO" on, only SSO and the root admin get tokens, refreshes
#      included
#   5. SCIM as identity providers send it: discovery, users, filters, groups and
#      members, deactivation (which ends the person's sessions at once), a
#      revoked token, the root admin left alone, and strangers that cannot use
#      up the provider's rate limit
#
#   bash deploy/ci/sso-scim/run.sh            KEEP=1 leaves it running, for a browser
#   UPTO=20270108999999 bash …                 only the migrations up to that one:
#                                              how an install before these fixes behaves
#
# Needs docker, node, openssl and python3, the app image (APP_IMAGE, default the
# local build) and this checkout's dist/ (npm run build). Published on loopback
# only: the install on 127.0.0.1:3500, the identity provider on 127.0.0.1:3501.
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
ROOT="$(pwd -W 2>/dev/null || pwd)"
HERE="$ROOT/deploy/ci/sso-scim"
RDS="$ROOT/deploy/ci/rds-like"

PG=pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21
GOTRUE=supabase/gotrue:v2.197.0
REST=postgrest/postgrest:v14.18
STORAGE=supabase/storage-api:v1.89.12
NGINX=nginx:1.30.5-alpine@sha256:0985e772fb9f729e6fa0980da05fca5d9c468e870eed43071545afa9d2e27d94
IDP=quay.io/keycloak/keycloak:26.8.2-1
APP_IMAGE="${APP_IMAGE:-ghcr.io/agentswarms-fyi/agentswarms:local}"

PUB=http://localhost:3500
IDP_URL=http://localhost:3501
NET=sso-net
ALL="sso-db sso-auth sso-rest sso-storage sso-app sso-gw sso-idp"
export RDS_ADMIN=agentswarms_admin
MASTER_PASSWORD="master-$(openssl rand -hex 12)"
SVC_PASSWORD="svc-$(openssl rand -hex 12)"
JWT_SECRET="$(openssl rand -hex 32)"
PW="Sso-$(openssl rand -hex 8)"
PY=""
for p in python3 python; do "$p" -c "" >/dev/null 2>&1 && PY="$p" && break; done
TMP="$(mktemp -d)"
win() { command -v cygpath >/dev/null 2>&1 && cygpath -m "$1" || echo "$1"; }
# With path conversion off, Windows' curl cannot write to /dev/null (exit 23).
DEVNULL=/dev/null
command -v cygpath >/dev/null 2>&1 && DEVNULL=NUL
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
finish() {
  if [ "${KEEP:-}" = 1 ]; then
    echo; echo "KEEP=1: running. The app: $PUB  (root@acme.test, password in $TMP/password)"
    echo "Keycloak: $IDP_URL  (every test user has that password)"
    echo "$PW" >"$TMP/password"
    echo "Remove it with: docker rm -f $ALL; docker network rm $NET"
    return
  fi
  cleanup; rm -rf "$TMP"
}
trap finish EXIT
cleanup
docker network create $NET >/dev/null

step() { echo; echo "== $*"; }
failed=0
ok() { echo "  ok: $*"; }
bad() { echo "  FAIL: $*"; failed=$((failed + 1)); }
check() { # what, then a command that succeeds when it holds
  local what=$1; shift
  if "$@"; then ok "$what"; else bad "$what"; fi
}
die() { echo "STOPPED: $*"; exit 1; }
wait_for() { local n=$1; shift; for _ in $(seq 1 $((n / 2))); do "$@" >/dev/null 2>&1 && return 0; sleep 2; done; return 1; }
sql() { docker exec -e PGPASSWORD="$MASTER_PASSWORD" sso-db psql -h 127.0.0.1 -U "$RDS_ADMIN" -d postgres -v ON_ERROR_STOP=1 -tAc "$1"; }
json() { node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{let v;try{v=JSON.parse(s)}catch{v=undefined}const r=new Function("v","return "+process.argv[1])(v);console.log(r===undefined||r===null?"":typeof r==="object"?JSON.stringify(r):r)})' "$1"; }
# The JWT's claims, for reading a token without trusting it.
claims() { node -e 'console.log(Buffer.from(process.argv[1].split(".")[1],"base64url").toString())' "$1"; }

# The identity provider first: its first start builds for minutes, while the
# database and the migrations take theirs.
node "$HERE/realms.mjs" "$(win "$TMP/realms")" "$PUB" "$PW" || die "realms"
chmod -R a+rX "$TMP/realms"
docker run -d --name sso-idp --network $NET -p 127.0.0.1:3501:8080 --memory 1g \
  -e JAVA_OPTS_KC_HEAP="-Xms256m -Xmx640m" \
  -v "$(win "$TMP/realms"):/opt/keycloak/data/import:ro" \
  "$IDP" start-dev --import-realm --hostname="$IDP_URL" --http-port=8080 >/dev/null

step "the database, as RDS gives it: an admin that is not a superuser, TLS only"
mkdir -p "$TMP/migrations"
for f in "$ROOT"/supabase/migrations/*.sql; do
  n=$(basename "$f")
  [ -n "${UPTO:-}" ] && [[ "${n%%_*}" > "$UPTO" ]] && continue
  cp "$f" "$TMP/migrations/"
done
chmod -R a+rX "$TMP/migrations"
[ -n "${UPTO:-}" ] && echo "  migrations up to $UPTO only: $(ls "$TMP/migrations" | wc -l)"
(
  cd "$TMP" || exit 1
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=sso CA" &&
    openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=sso-db" &&
    printf 'subjectAltName=DNS:sso-db\n' >san.cnf &&
    openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san.cnf -out server.crt &&
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out saml.pem &&
    openssl pkcs8 -topk8 -nocrypt -in saml.pem -outform DER -out saml.der
) >/dev/null 2>&1 || die "making the keys"
# Containers read these as users of their own, and on Linux mktemp -d lets in
# only its owner (deploy/ci/rds-like says more).
chmod 0755 "$TMP" && chmod 0644 "$TMP"/server.key "$TMP"/server.crt "$TMP"/ca.pem
docker run -d --name sso-db --network $NET --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=rdsadmin -e POSTGRES_PASSWORD="$(openssl rand -hex 12)" -e POSTGRES_DB=postgres \
  -e MASTER_PASSWORD="$MASTER_PASSWORD" -e RDS_BYPASSRLS=yes -e RDS_ADMIN \
  -v "$(win "$TMP"):/tls:ro" -v "$RDS/init:/docker-entrypoint-initdb.d:ro" \
  -v "$ROOT/deploy/aws/spec/bootstrap:/bootstrap:ro" -v "$ROOT/docker/db-migrate:/db-migrate:ro" \
  -v "$(win "$TMP/migrations"):/migrations:ro" "$PG" >/dev/null
wait_for 120 sql "select 1" || die "PostgreSQL did not start: $(docker logs sso-db 2>&1 | tail -3)"
docker exec -e PGPASSWORD="$MASTER_PASSWORD" sso-db psql -h 127.0.0.1 -U "$RDS_ADMIN" -d postgres -q \
  -v ON_ERROR_STOP=1 -v authenticator_password="$SVC_PASSWORD" -v auth_admin_password="$SVC_PASSWORD" \
  -v storage_admin_password="$SVC_PASSWORD" -f /bootstrap/rds-bootstrap.sql >/dev/null 2>&1 || die "the bootstrap"
ok "PostgreSQL, bootstrapped"

step "GoTrue, with SAML and the token hook, as the deploys run it"
SAML_KEY="$("$PY" - "$(win "$ROOT")/deploy/aws/lambda/secrets-bootstrap" "$(win "$TMP")/saml.der" <<'PYTHON'
import sys, types
sys.modules["boto3"] = types.ModuleType("boto3")
sys.path.insert(0, sys.argv[1])
import secrets_bootstrap
class Kms:
    def generate_data_key_pair(self, KeyId, KeyPairSpec):
        return {"PrivateKeyPlaintext": open(sys.argv[2], "rb").read()}
print(secrets_bootstrap.saml_key("key", Kms()))
PYTHON
)" || die "the single sign-on key"
docker run -d --name sso-auth --network $NET \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL="$PUB/auth/v1" \
  -e GOTRUE_DB_DRIVER=postgres \
  -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$SVC_PASSWORD@sso-db:5432/postgres?sslmode=require" \
  -e GOTRUE_SITE_URL="$PUB" -e GOTRUE_URI_ALLOW_LIST="$PUB/**" \
  -e GOTRUE_JWT_SECRET="$JWT_SECRET" -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_EXP=3600 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD=true \
  -e GOTRUE_SAML_ENABLED=true -e GOTRUE_SAML_PRIVATE_KEY="$SAML_KEY" \
  -e GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED=true \
  -e GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI=pg-functions://postgres/public/license_access_token_hook \
  -e GOTRUE_RATE_LIMIT_SSO=1000 -e GOTRUE_RATE_LIMIT_TOKEN_REFRESH=1000 -e GOTRUE_RATE_LIMIT_VERIFY=1000 \
  "$GOTRUE" >/dev/null
wait_for 240 sh -c 'docker logs sso-auth 2>&1 | grep -q "API started"' \
  || die "GoTrue: $(docker logs sso-auth 2>&1 | grep -iE 'fatal|error' | tail -2 | cut -c1-240)"
ok "GoTrue $(sql "select count(*) from auth.schema_migrations") auth migrations"

step "storage-api installs storage, then every migration, then PostgREST"
ANON=$(node "$RDS/jwt.mjs" "$JWT_SECRET" anon)
SERVICE=$(node "$RDS/jwt.mjs" "$JWT_SECRET" service_role)
rest() {
  docker rm -f sso-rest >/dev/null 2>&1
  docker run -d --name sso-rest --network $NET \
    -e PGRST_DB_URI="postgres://authenticator:$SVC_PASSWORD@sso-db:5432/postgres?sslmode=require" \
    -e PGRST_DB_SCHEMAS=public,storage -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$JWT_SECRET" \
    "$@" "$REST" >/dev/null
}
rest
docker run -d --name sso-storage --network $NET \
  -e ANON_KEY="$ANON" -e SERVICE_KEY="$SERVICE" -e POSTGREST_URL=http://sso-rest:3000 \
  -e AUTH_JWT_SECRET="$JWT_SECRET" \
  -e DATABASE_URL="postgres://supabase_storage_admin:$SVC_PASSWORD@sso-db:5432/postgres?sslmode=verify-full" \
  -e NODE_EXTRA_CA_CERTS=/tls/ca.pem -v "$(win "$TMP"):/tls:ro" \
  -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/storage -e FILE_SIZE_LIMIT=52428800 \
  -e GLOBAL_S3_BUCKET=stub -e TENANT_ID=stub -e REGION=local "$STORAGE" >/dev/null
wait_for 240 docker exec sso-storage wget -q -O /dev/null http://127.0.0.1:5000/status \
  || die "storage-api: $(docker logs sso-storage 2>&1 | tail -3 | cut -c1-240)"
docker exec -e DATABASE_URL="postgres://$RDS_ADMIN:$MASTER_PASSWORD@127.0.0.1:5432/postgres" \
  sso-db bash /db-migrate/apply-migrations.sh /migrations >"$TMP/migrate.log" 2>&1 || { tail -5 "$TMP/migrate.log"; die "migrations"; }
rest -e PGRST_DB_PRE_REQUEST=public.check_request_token
ok "$(ls "$TMP/migrations" | grep -c '\.sql$') migrations"

step "the app and one origin in front of it, as on AWS"
cat >"$TMP/gateway.conf" <<'CONF'
server {
  listen 8000;
  client_max_body_size 50m;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto http;
  location /auth/v1/ { proxy_pass http://sso-auth:9999/; }
  location /rest/v1/ { proxy_pass http://sso-rest:3000/; }
  location /storage/v1/ { proxy_pass http://sso-storage:5000/; }
  location / { proxy_pass http://sso-app:8080; proxy_read_timeout 300s; }
}
CONF
chmod 0644 "$TMP/gateway.conf"
[ -d "$ROOT/dist/server" ] || die "no dist/: run npm run build first"
docker run -d --name sso-app --network $NET --memory 1536m \
  -v "$(win "$ROOT/dist"):/app/dist:ro" \
  -e NODE_ENV=production -e PORT=8080 -e WEB_CONCURRENCY=1 \
  -e SUPABASE_URL=http://sso-gw:8000 -e SUPABASE_PUBLISHABLE_KEY="$ANON" -e SUPABASE_SERVICE_ROLE_KEY="$SERVICE" \
  -e PUBLIC_SUPABASE_URL="$PUB" -e PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON" -e PUBLIC_SUPABASE_REALTIME=off \
  -e SITE_URL="$PUB" -e PUBLIC_APP_URL="$PUB" \
  -e ADMIN_EMAIL=root@acme.test -e PUBLIC_ADMIN_EMAIL=root@acme.test \
  -e PROVIDER_CREDS_SECRET="$(openssl rand -hex 32)" -e INTERNAL_RUN_SECRET="$(openssl rand -hex 32)" \
  -e SCIM_RATE_LIMIT_PER_MIN=40 \
  "$APP_IMAGE" >/dev/null
docker run -d --name sso-gw --network $NET -p 127.0.0.1:3500:8000 \
  -v "$(win "$TMP/gateway.conf"):/etc/nginx/conf.d/default.conf:ro" "$NGINX" >/dev/null
wait_for 240 sh -c "[ \"\$(curl -s -o $DEVNULL -w '%{http_code}' $PUB/api/health)\" = 200 ]" \
  || die "the app: $(docker logs sso-app 2>&1 | tail -4 | cut -c1-240)"
ok "the app answers at $PUB"

step "the identity provider (Keycloak, two realms): started first, it builds slowly"
wait_for 600 sh -c "curl -sf -o $DEVNULL $IDP_URL/realms/beta/protocol/saml/descriptor" \
  || die "Keycloak, $(docker inspect -f 'status {{.State.Status}}, exit {{.State.ExitCode}}, OOM-killed {{.State.OOMKilled}}' sso-idp 2>&1): $(docker logs sso-idp 2>&1 | tail -6 | cut -c1-200)"
ok "Keycloak serves acme and beta"

step "the root admin, a licence's grace, and one person an admin added"
admin_user() { # email, password, app_metadata JSON
  curl -s -m 30 -X POST "$PUB/auth/v1/admin/users" -H "Authorization: Bearer $SERVICE" -H "apikey: $SERVICE" \
    -H 'content-type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\",\"email_confirm\":true,\"app_metadata\":$3}" | json "v&&v.id"
}
ROOT_ID=$(admin_user root@acme.test "$PW" '{"provisioned_by":"admin"}')
[ -n "$ROOT_ID" ] || die "the root admin"
sql "insert into public.user_roles (user_id, role) values ('$ROOT_ID', 'superadmin')" >/dev/null
sql "select public.license_pin_root('root@acme.test')" >/dev/null
# Seats are licensing's subject (deploy/ci/licensing), not this one's: in a
# grace period everyone is let in and no seat is recorded.
sql "update public.license_state set grace_until = now() + interval '30 days'" >/dev/null
CY_ID=$(admin_user cy@acme.test "$PW" '{"provisioned_by":"admin"}')
ok "root@acme.test (superadmin), cy@acme.test (added with a password)"

step "the providers, as Admin → IAM → SSO adds them"
provider() { # realm, domain
  local xml; xml=$(curl -s -m 30 "$IDP_URL/realms/$1/protocol/saml/descriptor")
  node -e 'process.stdout.write(JSON.stringify({type:"saml",metadata_xml:process.argv[1],domains:[process.argv[2]],attribute_mapping:JSON.parse(process.argv[3])}))' \
    "$xml" "$2" "$(cat "$ROOT/src/lib/ssoAttributeMapping.json" 2>/dev/null || echo '{"keys":{}}')" >"$TMP/provider.json"
  curl -s -m 30 -X POST "$PUB/auth/v1/admin/sso/providers" -H "Authorization: Bearer $SERVICE" -H "apikey: $SERVICE" \
    -H 'content-type: application/json' --data-binary @"$(win "$TMP/provider.json")" | json "v&&v.id"
}
ACME=$(provider acme acme.test)
BETA=$(provider beta beta.test)
[ -n "$ACME" ] && [ -n "$BETA" ] || die "adding the providers"
# What the app does after adding one (src/utils/iam.functions.ts), where it does.
link() { sql "select public.sso_link_accounts('$1'::uuid)" >/dev/null 2>&1 || true; }
link "$ACME"; link "$BETA"
ok "acme.test and beta.test"

scim_token() {
  local t="scim_$(openssl rand -hex 16)"
  local h; h=$(printf '%s' "$t" | openssl dgst -sha256 | sed 's/^.*= //')
  sql "insert into public.iam_scim_tokens (label, token_hash, token_prefix, created_by) values ('$1', '$h', '${t:0:11}', '$ROOT_ID')" >/dev/null
  echo "$t"
}
SCIM=$(scim_token "Keycloak test")
scim() { # method, path, body
  curl -s -m 60 -X "$1" "$PUB/api/scim/v2$2" -H "Authorization: Bearer $SCIM" \
    -H 'content-type: application/scim+json' ${3:+-d "$3"} -w '\n%{http_code}'
}
body() { printf '%s' "$1" | sed '$d'; }
code() { printf '%s' "$1" | tail -1; }
users_with() { sql "select count(*) from auth.users where lower(email) = lower('$1')"; }
rest_as() { # token: what the data API answers a signed-in read
  curl -s -m 30 -o $DEVNULL -w '%{http_code}' "$PUB/rest/v1/profiles?select=user_id&limit=1" \
    -H "apikey: $ANON" -H "Authorization: Bearer $1"
}
sso() { node "$HERE/saml-login.mjs" "$PUB" "$1" "$2" "$PW"; }
password_grant() {
  curl -s -m 30 -X POST "$PUB/auth/v1/token?grant_type=password" -H "apikey: $ANON" \
    -H 'content-type: application/json' -d "{\"email\":\"$1\",\"password\":\"$PW\"}"
}

step "1. a first sign-in through the provider"
r=$(sso acme.test ben@acme.test)
BEN=$(echo "$r" | json "v.access_token")
check "Ben signs in" [ -n "$BEN" ]
[ -n "$BEN" ] && BEN_ID=$(claims "$BEN" | json "v.sub")
check "one account for him" [ "$(users_with ben@acme.test)" = 1 ]
name=$(sql "select display_name from public.profiles where user_id = '${BEN_ID:-00000000-0000-0000-0000-000000000000}'")
check "his name, from the provider: $name" [ "$name" = "Ben Okafor" ]
check "the data API takes his token" [ "$(rest_as "$BEN")" = 200 ]

step "2. SCIM makes Ana, then she signs in by SSO"
r=$(scim POST /Users '{"schemas":["urn:ietf:params:scim:schemas:core:2.0:User"],"userName":"ana@acme.test","externalId":"okta-ana","name":{"givenName":"Ana","familyName":"Lopez"},"emails":[{"value":"ana@acme.test","primary":true}],"active":true}')
check "SCIM creates her: $(code "$r")" [ "$(code "$r")" = 201 ]
ANA_ID=$(body "$r" | json "v&&v.id")
r=$(sso acme.test ana@acme.test)
ANA=$(echo "$r" | json "v.access_token")
check "she signs in: $(echo "$r" | json "v.error||'ok'")" [ -n "$ANA" ]
[ -n "$ANA" ] && signed=$(claims "$ANA" | json "v.sub")
check "into the account SCIM made" [ "${signed:-}" = "$ANA_ID" ]
check "one account for her ($(users_with ana@acme.test))" [ "$(users_with ana@acme.test)" = 1 ]

step "3. Cy, added by an admin with a password, signs in by SSO"
r=$(sso acme.test cy@acme.test)
CY=$(echo "$r" | json "v.access_token")
check "he signs in: $(echo "$r" | json "v.error||'ok'")" [ -n "$CY" ]
[ -n "$CY" ] && signed=$(claims "$CY" | json "v.sub")
check "into his own account" [ "${signed:-}" = "$CY_ID" ]
check "one account for him ($(users_with cy@acme.test))" [ "$(users_with cy@acme.test)" = 1 ]

step "4. a provider that sends a persistent NameID"
r=$(scim POST /Users '{"schemas":["urn:ietf:params:scim:schemas:core:2.0:User"],"userName":"dee@beta.test","emails":[{"value":"dee@beta.test","primary":true}],"active":true}')
DEE_ID=$(body "$r" | json "v&&v.id")
r=$(sso beta.test dee@beta.test)
DEE=$(echo "$r" | json "v.access_token")
check "Dee signs in: $(echo "$r" | json "v.error||'ok'")" [ -n "$DEE" ]
[ -n "$DEE" ] && signed=$(claims "$DEE" | json "v.sub")
check "into the account SCIM made" [ "${signed:-}" = "$DEE_ID" ]
check "one account for her ($(users_with dee@beta.test))" [ "$(users_with dee@beta.test)" = 1 ]

step "5. what SSO may not sign in as"
r=$(sso acme.test root@acme.test)
check "the root admin: refused ($(echo "$r" | json "v.error||'signed in'" | cut -c1-90))" [ -z "$(echo "$r" | json "v.access_token")" ]
check "and no second account for that address ($(users_with root@acme.test))" [ "$(users_with root@acme.test)" = 1 ]
r=$(sso acme.test eve@elsewhere.test)
check "an address outside the provider's domains: refused ($(echo "$r" | json "v.error||'signed in'" | cut -c1-90))" [ -z "$(echo "$r" | json "v.access_token")" ]
check "and no account for it ($(users_with eve@elsewhere.test))" [ "$(users_with eve@elsewhere.test)" = 0 ]

step "6. Require SSO"
CY_PW=$(password_grant cy@acme.test | json "v.refresh_token")
check "before: Cy may use his password" [ -n "$CY_PW" ]
sql "update public.iam_settings set sso_enabled = true, sso_enforced = true where id" >/dev/null
r=$(password_grant cy@acme.test)
check "after: Cy's password is refused ($(echo "$r" | json "v.msg||v.error_description||'a token'" | cut -c1-90))" [ -z "$(echo "$r" | json "v.access_token")" ]
r=$(curl -s -m 30 -X POST "$PUB/auth/v1/token?grant_type=refresh_token" -H "apikey: $ANON" -H 'content-type: application/json' -d "{\"refresh_token\":\"$CY_PW\"}")
check "and the session he signed in to with it cannot refresh ($(echo "$r" | json "v.msg||v.error_description||'a token'" | cut -c1-80))" [ -z "$(echo "$r" | json "v.access_token")" ]
check "the root admin's password still works" [ -n "$(password_grant root@acme.test | json "v.access_token")" ]
check "SSO still works" [ -n "$(sso acme.test ben@acme.test | json "v.access_token")" ]
sql "update public.iam_settings set sso_enforced = false where id" >/dev/null

step "7. SCIM as identity providers send it"
r=$(scim GET /ServiceProviderConfig)
check "discovery: $(code "$r")" [ "$(code "$r")" = 200 ]
r=$(scim GET '/Users?filter=userName%20eq%20%22ana%40acme.test%22')
check "a filter finds Ana: $(body "$r" | json "v&&v.totalResults")" [ "$(body "$r" | json "v&&v.totalResults")" = 1 ]
r=$(scim PATCH "/Users/$ANA_ID" '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"Replace","path":"name.familyName","value":"Lopez-Diaz"}]}')
check "an Entra-style PATCH: $(code "$r")" [ "$(code "$r")" = 200 ]
r=$(scim POST /Groups "{\"schemas\":[\"urn:ietf:params:scim:schemas:core:2.0:Group\"],\"displayName\":\"Engineering\",\"externalId\":\"okta-eng\",\"members\":[{\"value\":\"$ANA_ID\"}]}")
GRP=$(body "$r" | json "v&&v.id")
check "a group, with Ana in it: $(code "$r")" [ "$(code "$r")" = 201 ]
r=$(scim PATCH "/Groups/$GRP" "{\"schemas\":[\"urn:ietf:params:scim:api:messages:2.0:PatchOp\"],\"Operations\":[{\"op\":\"add\",\"path\":\"members\",\"value\":[{\"value\":\"$DEE_ID\"}]}]}")
check "Okta-style: add a member: $(code "$r")" [ "$(code "$r")" -lt 300 ]
check "two members now" [ "$(sql "select count(*) from public.iam_group_members m join public.iam_groups g on g.id = m.group_id where g.external_id = 'okta-eng'")" = 2 ]
r=$(scim PATCH "/Users/$ROOT_ID" '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":false}]}')
check "the root admin cannot be deactivated by SCIM: $(code "$r")" [ "$(code "$r")" = 403 ]

step "8. deactivation, while she is signed in"
check "Ana's token works before" [ "$(rest_as "$ANA")" = 200 ]
r=$(scim PATCH "/Users/$ANA_ID" '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":false}]}')
check "SCIM deactivates her: $(code "$r")" [ "$(code "$r")" = 200 ]
check "her token stops working at once ($(rest_as "$ANA"))" [ "$(rest_as "$ANA")" != 200 ]
check "and SSO will not sign her in" [ -z "$(sso acme.test ana@acme.test | json "v.access_token")" ]
r=$(scim PATCH "/Users/$ANA_ID" '{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"replace","path":"active","value":true}]}')
check "reactivated: $(code "$r"), and she signs in again" [ -n "$(sso acme.test ana@acme.test | json "v.access_token")" ]

step "9. tokens, and strangers"
OLD=$(scim_token "to revoke")
sql "update public.iam_scim_tokens set revoked_at = now() where label = 'to revoke'" >/dev/null
c=$(curl -s -m 30 -o $DEVNULL -w '%{http_code}' "$PUB/api/scim/v2/Users" -H "Authorization: Bearer $OLD")
check "a revoked token: $c" [ "$c" = 401 ]
for _ in $(seq 1 60); do curl -s -m 10 -o $DEVNULL "$PUB/api/scim/v2/Users" -H "Authorization: Bearer nonsense"; done
r=$(scim GET '/Users?count=1')
check "60 calls from a stranger leave the provider's own working: $(code "$r")" [ "$(code "$r")" = 200 ]

echo
if [ "$failed" = 0 ]; then echo "Organisation sign-in and SCIM work end to end."; else echo "$failed check(s) failed"; exit 1; fi
