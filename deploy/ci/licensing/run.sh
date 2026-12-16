#!/usr/bin/env bash
# Seat licensing on a real GoTrue and PostgreSQL (2026-12-16): the migration
# supabase/migrations/20261231000000_seat_licensing.sql and GoTrue's Custom
# Access Token hook, the way every deploy turns it on. What it shows:
#
#   1. a one-user install: the root admin signs in, anyone else is refused
#   2. a key with one seat: the first other user takes it at sign-in, the
#      next is refused, an admin-added user is refused at creation
#   3. deactivating frees the seat; the reactivated user is refused until
#      one is free, and nothing of theirs is gone
#   4. a SCIM-made user holds no seat until they sign in
#   5. deleting frees the seat
#   6. at the end of the key, a refresh is refused for everyone but the root
#      admin; two months' grace lets everyone in
#
# PostgreSQL is set up as deploy/ci/rds-like does it (an admin that is not a
# superuser). Only the two tables the migration reads, user_roles and
# profiles, are made beforehand, as their own migrations make them; the full
# schema is the rds-like rig's.
#
#   bash deploy/ci/licensing/run.sh
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
ROOT="$(pwd -W 2>/dev/null || pwd)"
RDS="$ROOT/deploy/ci/rds-like"
PG=pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21
GOTRUE=supabase/gotrue:v2.197.0
NET=licensing-net
ALL="licensing-db licensing-auth"
MASTER_PASSWORD="master-$(openssl rand -hex 12)"
SVC_PASSWORD="svc-$(openssl rand -hex 12)"
JWT_SECRET="$(openssl rand -hex 32)"
PW="Lic-$(openssl rand -hex 8)"
AUTH=http://127.0.0.1:3486
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
cleanup
docker network create $NET >/dev/null

step() { echo; echo "== $*"; }
failed=0
fail() { echo "FAIL: $*"; failed=$((failed + 1)); }
ok() { echo "  ok: $*"; }
sql() {
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" licensing-db \
    psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -tAc "$1"
}
wait_for() { local n=$1; shift; for _ in $(seq 1 $((n / 2))); do "$@" >/dev/null 2>&1 && return 0; sleep 2; done; return 1; }
# call METHOD PATH [JSON] [service]: prints the body, then the status on its own line
call() {
  local key=$ANON; [ "${4:-}" = service ] && key=$SERVICE
  curl -s -m 20 -w '\n%{http_code}' -H 'Content-Type: application/json' -H "apikey: $key" \
    -H "Authorization: Bearer $key" -X "$1" "$AUTH$2" ${3:+-d "$3"}
}
status() { echo "${1##*$'\n'}"; }
body() { echo "${1%$'\n'*}"; }
jfield() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(j['$1']??j.user?.['$1']??'')}catch{console.log('')}})"; }
signin() { call POST "/token?grant_type=password" "{\"email\":\"$1\",\"password\":\"$PW\"}"; }
signup() { call POST /signup "{\"email\":\"$1\",\"password\":\"$PW\"}"; }
uid() { sql "select id from auth.users where email = '$1'"; }
seats() { sql "select count(*) from public.license_seats"; }
expect_in() { # label, response, words
  local s; s=$(status "$2")
  if [ "$s" = 200 ]; then ok "$1"; else fail "$1: $s $(body "$2" | cut -c1-200)"; fi
}
expect_out() { # label, response, words that must be in the refusal
  local s b; s=$(status "$2"); b=$(body "$2")
  if [ "$s" = 403 ] && echo "$b" | grep -q "$3"; then ok "$1 (403: \"$3…\")"; else fail "$1: $s $(echo "$b" | cut -c1-200)"; fi
}

step "PostgreSQL, set up as rds-like does it"
docker run -d --name licensing-db --network $NET \
  -e POSTGRES_USER=rdsadmin -e POSTGRES_PASSWORD="$(openssl rand -hex 12)" -e POSTGRES_DB=postgres \
  -e MASTER_PASSWORD="$MASTER_PASSWORD" -e RDS_BYPASSRLS=yes \
  -v "$RDS/init:/docker-entrypoint-initdb.d:ro" \
  -v "$ROOT/deploy/aws/spec/bootstrap:/bootstrap:ro" \
  -v "$ROOT/supabase/migrations:/migrations:ro" \
  "$PG" >/dev/null
wait_for 180 sql "select 1" || { echo "postgres did not start"; exit 1; }
docker exec -e PGPASSWORD="$MASTER_PASSWORD" licensing-db psql -h 127.0.0.1 -U postgres -d postgres -q \
  -v ON_ERROR_STOP=1 -v authenticator_password="$SVC_PASSWORD" -v auth_admin_password="$SVC_PASSWORD" \
  -v storage_admin_password="$SVC_PASSWORD" -f /bootstrap/rds-bootstrap.sql >/dev/null || { echo "bootstrap failed"; exit 1; }

step "GoTrue, with the licensing hook on (as every deploy sets it)"
docker run -d --name licensing-auth --network $NET -p 127.0.0.1:3486:9999 \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://localhost:9999 \
  -e GOTRUE_DB_DRIVER=postgres \
  -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$SVC_PASSWORD@licensing-db:5432/postgres" \
  -e GOTRUE_SITE_URL=http://localhost:3000 -e GOTRUE_JWT_SECRET="$JWT_SECRET" \
  -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_EXP=3600 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED=true \
  -e GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI=pg-functions://postgres/public/license_access_token_hook \
  "$GOTRUE" >/dev/null
auth_ready() { docker logs licensing-auth 2>&1 | grep -q "API started"; }
wait_for 180 auth_ready || { echo "GoTrue did not start"; docker logs licensing-auth 2>&1 | tail -3 | cut -c1-240; exit 1; }
ANON=$(node "$RDS/jwt.mjs" "$JWT_SECRET" anon)
SERVICE=$(node "$RDS/jwt.mjs" "$JWT_SECRET" service_role)

step "the tables the migration reads, then the migration (an install with no users yet)"
sql "create table public.user_roles (id uuid primary key default gen_random_uuid(),
       user_id uuid not null references auth.users(id) on delete cascade,
       role text not null check (role = 'superadmin'), unique (user_id, role));
     create table public.profiles (user_id uuid primary key references auth.users(id) on delete cascade,
       display_name text)" >/dev/null
docker exec -e PGPASSWORD="$MASTER_PASSWORD" licensing-db psql -h 127.0.0.1 -U postgres -d postgres -q \
  -v ON_ERROR_STOP=1 -f /migrations/20261231000000_seat_licensing.sql >/dev/null || { echo "the migration failed"; exit 1; }
[ "$(sql "select grace_until is null from public.license_state")" = t ] && ok "no users when it ran: no grace" || fail "grace set on an empty install"
again=$(docker exec -e PGPASSWORD="$MASTER_PASSWORD" licensing-db psql -h 127.0.0.1 -U postgres -d postgres -q \
  -v ON_ERROR_STOP=1 -f /migrations/20261231000000_seat_licensing.sql 2>&1) && ok "it runs twice without error" || fail "second run: $again"

step "1. a one-user install"
r=$(call POST /admin/users "{\"email\":\"root@lic.test\",\"password\":\"$PW\",\"email_confirm\":true}" service)
[ "$(status "$r")" = 200 ] || fail "the deploy's admin: $(body "$r" | cut -c1-160)"
ROOT_ID=$(uid root@lic.test)
sql "insert into public.user_roles (user_id, role) values ('$ROOT_ID', 'superadmin')" >/dev/null
# The app pins the ADMIN_EMAIL account (any case) as the root admin.
pinned=$(sql "select public.license_pin_root('ROOT@lic.test')")
[ "$pinned" = "$ROOT_ID" ] && ok "the ADMIN_EMAIL account is pinned as the root admin" || fail "pinned: $pinned"
expect_in "the root admin signs in" "$(signin root@lic.test)"
expect_out "a second person signs up: refused" "$(signup ann@lic.test)" "free for one user"
[ "$(seats)" = 0 ] && ok "no seat taken" || fail "seats: $(seats)"

step "2. a key with one seat (the app writes these after checking its signature)"
sql "update public.license_state set license_key = 'rig', key_id = 'rig-1', kind = 'trial', licensee = 'Rig',
       seats = 1, issued_at = now(), expires_at = now() + interval '30 days', applied_at = now()" >/dev/null
r=$(signin ann@lic.test); expect_in "ann signs in, taking the seat" "$r"
ANN_REFRESH=$(body "$r" | jfield refresh_token)
[ "$(seats)" = 1 ] && ok "1 seat held" || fail "seats: $(seats)"
[ "$(sql "select public.license_pin_root('ann@lic.test')")" = "$ROOT_ID" ] \
  && ok "a changed ADMIN_EMAIL does not move the root admin" || fail "the root admin moved"
expect_out "ben signs up: no seat left" "$(signup ben@lic.test)" "no free seat"
r=$(call POST /admin/users "{\"email\":\"cat@lic.test\",\"password\":\"$PW\",\"email_confirm\":true,\"app_metadata\":{\"provisioned_by\":\"admin\"}}" service)
[ "$(status "$r")" != 200 ] && [ -z "$(uid cat@lic.test)" ] && ok "an admin-added user is refused at creation, and not created ($(status "$r"))" \
  || fail "admin-added past the limit: $(status "$r") $(body "$r" | cut -c1-160)"

step "3. deactivating frees the seat; nothing of theirs goes"
ANN_ID=$(uid ann@lic.test)
sql "insert into public.profiles (user_id, display_name) values ('$ANN_ID', 'Ann')" >/dev/null
r=$(call PUT "/admin/users/$ANN_ID" '{"ban_duration":"87600h"}' service)
[ "$(status "$r")" = 200 ] || fail "ban ann: $(status "$r")"
[ "$(seats)" = 0 ] && ok "ann deactivated: her seat is free" || fail "seats after the ban: $(seats)"
expect_in "ben signs in, taking it" "$(signin ben@lic.test)"
call PUT "/admin/users/$ANN_ID" '{"ban_duration":"none"}' service >/dev/null
expect_out "ann, reactivated, with no seat free: refused" "$(signin ann@lic.test)" "no free seat"
[ "$(sql "select display_name from public.profiles where user_id = '$ANN_ID'")" = Ann ] && ok "her profile is still there" || fail "ann's profile is gone"
sql "update public.license_state set seats = 2" >/dev/null
expect_in "a key with two seats: ann is back" "$(signin ann@lic.test)"

step "4. a SCIM-made user holds no seat until they sign in"
sql "update public.license_state set seats = 3" >/dev/null
r=$(call POST /admin/users "{\"email\":\"dan@lic.test\",\"password\":\"$PW\",\"email_confirm\":true,\"app_metadata\":{\"provisioned_by\":\"scim\"}}" service)
[ "$(status "$r")" = 200 ] && [ "$(seats)" = 2 ] && ok "dan created by SCIM: still 2 seats held" || fail "scim create: $(status "$r"), seats $(seats)"
expect_in "dan signs in, taking the third" "$(signin dan@lic.test)"
[ "$(seats)" = 3 ] && ok "3 seats held" || fail "seats: $(seats)"

step "5. deleting frees the seat"
r=$(call DELETE "/admin/users/$(uid dan@lic.test)" "" service)
[ "$(status "$r")" = 200 ] && [ "$(seats)" = 2 ] && ok "dan deleted: 2 seats held" || fail "delete: $(status "$r"), seats $(seats)"

step "6. the end of the key, and grace"
sql "update public.license_state set expires_at = now() - interval '1 second'" >/dev/null
r=$(call POST "/token?grant_type=refresh_token" "{\"refresh_token\":\"$ANN_REFRESH\"}")
expect_out "ann's refresh after the end: refused" "$r" "licence has ended"
expect_out "ben's sign-in after the end: refused" "$(signin ben@lic.test)" "licence has ended"
expect_in "the root admin still signs in" "$(signin root@lic.test)"
[ "$(seats)" = 2 ] && ok "the seats are kept for the renewal" || fail "seats: $(seats)"
sql "update public.license_state set license_key = null, seats = null, expires_at = null,
       grace_until = now() + interval '2 months'" >/dev/null
expect_in "in grace, with no key: ben signs in" "$(signin ben@lic.test)"
sql "update public.license_state set grace_until = now() - interval '1 second'" >/dev/null
expect_out "grace over: refused" "$(signin ben@lic.test)" "free for one user"

echo
[ "$failed" = 0 ] && echo "licensing: all checks passed" || { echo "licensing: $failed check(s) failed"; exit 1; }
