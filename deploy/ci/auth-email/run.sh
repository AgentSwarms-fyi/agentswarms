#!/usr/bin/env bash
# Sign-in mail through the app, on a real GoTrue (2026-12-20): GoTrue hands each
# message to the app's Send Email hook, the app writes it, and the link in it is
# opened. What it shows:
#
#   1. a sign-up's link confirms the address and signs the person in
#   2. an invitation's, a password reset's and a sign-in link's do the same
#   3. changing an address takes both links, the old address's and the new one's
#   4. a message that cannot be sent is said in the app's words, not GoTrue's
#   5. a mail server slower than GoTrue's patience gets one message, not three
#   6. a request GoTrue did not sign sends nothing
#
#   bash deploy/ci/auth-email/run.sh           (needs npm ci)
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
ROOT="$(pwd -W 2>/dev/null || pwd)"
PG=${PG_IMAGE:-pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21}
GOTRUE=supabase/gotrue:v2.197.0
NODE=${NODE_IMAGE:-node:22-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da}
NET=auth-email-net
ALL="aemail-db aemail-auth aemail-app"
DB_PW="$(openssl rand -hex 12)"
JWT_SECRET="$(openssl rand -hex 32)"
HOOK_SECRET="v1,whsec_$(openssl rand -base64 32)"
PW="Sig-$(openssl rand -hex 8)"
AUTH=http://127.0.0.1:3488
INBOX="http://127.0.0.1:3489/inbox?to="
OUT="$(mktemp -d)"
OUT_HOST="$(cd "$OUT" && (pwd -W 2>/dev/null || pwd))"
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; rm -f "$OUT/server.cjs"; rmdir "$OUT" 2>/dev/null; }
trap cleanup EXIT
docker rm -f $ALL >/dev/null 2>&1
docker network rm $NET >/dev/null 2>&1
docker network create $NET >/dev/null

step() { echo; echo "== $*"; }
failed=0
fail() { echo "FAIL: $*"; failed=$((failed + 1)); }
ok() { echo "  ok: $*"; }
wait_for() { local n=$1; shift; for _ in $(seq 1 "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
post() { # path, json [, bearer]
  curl -s -m 60 -X "${4:-POST}" "$AUTH$1" -H 'Content-Type: application/json' ${3:+-H "Authorization: Bearer $3"} -d "$2"
}
json() { node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const v=JSON.parse(s);console.log(eval("v"+process.argv[1])??"")}catch{console.log("")}})' "$1"; }
sql() { docker exec aemail-db psql -h 127.0.0.1 -U postgres -tAc "$1"; }
count() { curl -s "$INBOX$1" | json ".length"; }
# The link in the newest message to an address.
link_to() {
  curl -s "$INBOX$1" | json '.at(-1)?.text.match(/https:\S+\/verify\S+/)?.[0]'
}
# Opens a link as a browser does, at the GoTrue under test; prints where it leads.
open_link() { curl -s -m 60 -w '\n%{redirect_url}' "${1/https:\/\/app.example.com\/auth\/v1/$AUTH}" | tail -1; }
expect_in() { # what, address
  local at; at=$(open_link "$(link_to "$2")")
  case "$at" in
    https://app.example.com*access_token=*) ok "$1" ;;
    *) fail "$1: led to ${at:-nowhere}" ;;
  esac
}

step "the app's handler, PostgreSQL and GoTrue"
npx esbuild deploy/ci/auth-email/server.ts --bundle --platform=node --format=cjs \
  --define:import.meta.env='{}' --log-level=error --outfile="$OUT_HOST/server.cjs" || exit 1
# The image runs as a user of its own, and on Linux mktemp -d lets in only its owner.
chmod 0755 "$OUT" && chmod 0644 "$OUT/server.cjs"
# In memory: nothing of it is kept, and GoTrue gives up on a slow disk.
docker run -d --name aemail-db --network $NET --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD="$DB_PW" "$PG" >/dev/null
docker run -d --name aemail-app --network $NET -p 127.0.0.1:3489:8090 -v "$OUT_HOST:/h:ro" \
  -e AUTH_EMAIL_HOOK_SECRET="$HOOK_SECRET" -e AUTH_URL=https://app.example.com/auth/v1 --entrypoint node "$NODE" /h/server.cjs >/dev/null
wait_for 60 docker exec aemail-db psql -h 127.0.0.1 -U postgres -c "select 1" || { echo "postgres did not start"; exit 1; }
sql "create role supabase_auth_admin login superuser password '$DB_PW'" >/dev/null
sql "create schema auth authorization supabase_auth_admin" >/dev/null
sql "alter role supabase_auth_admin set search_path = auth" >/dev/null
for r in anon authenticated service_role; do sql "create role $r" >/dev/null; done
# GoTrue takes a plain-http hook on this name and the loopback only; a
# deployment gives it the public https address.
APP_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' aemail-app)
docker run -d --name aemail-auth --network $NET -p 127.0.0.1:3488:9999 --add-host "host.docker.internal:$APP_IP" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=https://app.example.com/auth/v1 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$DB_PW@aemail-db:5432/postgres" \
  -e GOTRUE_SITE_URL=https://app.example.com -e GOTRUE_URI_ALLOW_LIST='https://app.example.com/**' \
  -e GOTRUE_JWT_SECRET="$JWT_SECRET" -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=false \
  -e GOTRUE_SMTP_MAX_FREQUENCY=1s -e GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
  -e GOTRUE_HOOK_SEND_EMAIL_ENABLED=true -e GOTRUE_HOOK_SEND_EMAIL_URI=http://host.docker.internal:8090/api/auth/send-email \
  -e GOTRUE_HOOK_SEND_EMAIL_SECRETS="$HOOK_SECRET" "$GOTRUE" >/dev/null
wait_for 240 curl -sf -m 3 $AUTH/health || { echo "GoTrue did not start"; docker logs aemail-auth 2>&1 | tail -3 | cut -c1-240; exit 1; }
SERVICE=$(node "$ROOT/deploy/ci/rds-like/jwt.mjs" "$JWT_SECRET" service_role)

step "1. a sign-up"
post /signup "{\"email\":\"ann@example.com\",\"password\":\"$PW\"}" >/dev/null
[ "$(sql "select email_confirmed_at is null from auth.users where email='ann@example.com'")" = t ] && ok "not confirmed before the link" || fail "confirmed too early"
expect_in "the link confirms and signs in" ann@example.com
[ "$(sql "select email_confirmed_at is not null from auth.users where email='ann@example.com'")" = t ] && ok "the address is confirmed" || fail "still not confirmed"

step "2. an invitation, a reset and a sign-in link"
post /invite '{"email":"bob@example.com"}' "$SERVICE" >/dev/null
expect_in "the invitation" bob@example.com
post /admin/users "{\"email\":\"cat@example.com\",\"password\":\"$PW\",\"email_confirm\":true}" "$SERVICE" >/dev/null
post /recover '{"email":"cat@example.com"}' >/dev/null
expect_in "the password reset" cat@example.com
post /admin/users "{\"email\":\"dan@example.com\",\"password\":\"$PW\",\"email_confirm\":true}" "$SERVICE" >/dev/null
post /otp '{"email":"dan@example.com","create_user":false}' >/dev/null
expect_in "the sign-in link" dan@example.com

step "3. another address"
T=$(post "/token?grant_type=password" "{\"email\":\"ann@example.com\",\"password\":\"$PW\"}" | json ".access_token")
post /user '{"email":"ann@new.example.com"}' "$T" PUT >/dev/null
open_link "$(link_to ann@new.example.com)" >/dev/null
[ "$(sql "select count(*) from auth.users where email='ann@new.example.com'")" = 0 ] && ok "one link is not enough" || fail "changed with one link"
expect_in "the second link finishes it" ann@example.com
[ "$(sql "select count(*) from auth.users where email='ann@new.example.com'")" = 1 ] && ok "the address is the new one" || fail "the address did not change"

step "4. a message that cannot be sent"
said=$(post /signup "{\"email\":\"refuse@example.com\",\"password\":\"$PW\"}" | json ".msg")
case "$said" in *"could not be sent"*) ok "the person reads: $said" ;; *) fail "the person reads: $said" ;; esac

step "5. a slow mail server"
from=$(date +%s)
said=$(post /signup "{\"email\":\"slow@example.com\",\"password\":\"$PW\"}" | json ".email")
took=$(($(date +%s) - from))
[ "$said" = slow@example.com ] && ok "answered in ${took}s" || fail "refused after ${took}s: $said"
sleep 14 # past the slow send, and past the two more times GoTrue would ask
[ "$(count slow@example.com)" = 1 ] && ok "one message" || fail "$(count slow@example.com) messages"

step "6. a request GoTrue did not sign"
code=$(docker exec aemail-app node -e '
  const body = JSON.stringify({user:{email:"eve@example.com"},email_data:{email_action_type:"recovery",token_hash:"x"}});
  fetch("http://127.0.0.1:8090/api/auth/send-email",{method:"POST",body,headers:{"webhook-id":"1","webhook-timestamp":String(Math.floor(Date.now()/1000)),"webhook-signature":"v1,AAAA"}}).then(r=>console.log(r.status))')
[ "$code" = 401 ] && [ "$(count eve@example.com)" = 0 ] && ok "401, and nothing sent" || fail "answered $code, $(count eve@example.com) messages"

echo
[ "$failed" = 0 ] && echo "Sign-in mail works end to end." || { echo "$failed check(s) failed"; docker logs aemail-app 2>&1 | tail -5; exit 1; }
