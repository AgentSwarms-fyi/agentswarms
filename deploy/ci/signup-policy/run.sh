#!/usr/bin/env bash
# The sign-up policy on a real GoTrue and PostgreSQL (2026-12-19): with public
# sign-up off, a user an admin adds, SCIM provisions or someone invites gets
# in, and a stranger signing up does not. What it shows:
#
#   1. the policy as 20260887000000_scim.sql left it (BEFORE INSERT) refused
#      every admin-added, SCIM-made and invited user, because GoTrue's admin
#      API writes app_metadata and invited_at after the INSERT
#   2. with 20270103000000_signup_policy_at_commit.sql, the same three get in
#   3. a stranger is still refused, also one who sends provisioned_by in the
#      sign-up's data, and nothing of the refused sign-up is left behind
#   4. with public sign-up on, a stranger signs up
#
# SSO sign-in is not driven here (it needs an identity provider); its
# provider is in the INSERT, so it got through before and gets through now.
# PostgreSQL is set up as deploy/ci/rds-like does it, and only the table the
# policy reads, iam_settings, is made beforehand, as its migration makes it.
#
#   bash deploy/ci/signup-policy/run.sh
set -u
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../../.." || exit 1
ROOT="$(pwd -W 2>/dev/null || pwd)"
RDS="$ROOT/deploy/ci/rds-like"
PG=pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21
GOTRUE=supabase/gotrue:v2.197.0
MAIL=public.ecr.aws/supabase/mailpit:v1.22.3
NET=signup-policy-net
ALL="signup-db signup-auth signup-mail"
MASTER_PASSWORD="master-$(openssl rand -hex 12)"
SVC_PASSWORD="svc-$(openssl rand -hex 12)"
JWT_SECRET="$(openssl rand -hex 32)"
PW="Sig-$(openssl rand -hex 8)"
AUTH=http://127.0.0.1:3487
cleanup() { docker rm -f $ALL >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
trap cleanup EXIT
cleanup
docker network create $NET >/dev/null

step() { echo; echo "== $*"; }
failed=0
fail() { echo "FAIL: $*"; failed=$((failed + 1)); }
ok() { echo "  ok: $*"; }
sql() {
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" signup-db \
    psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -tAc "$1"
}
migrate() {
  docker exec -e PGPASSWORD="$MASTER_PASSWORD" signup-db psql -h 127.0.0.1 -U postgres -d postgres -q \
    -v ON_ERROR_STOP=1 -f "/migrations/$1" 2>&1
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
exists() { sql "select count(*) from auth.users where email = '$1'"; }
admin_add() { # email, provisioned_by
  call POST /admin/users "{\"email\":\"$1\",\"password\":\"$PW\",\"email_confirm\":true,\"app_metadata\":{\"provisioned_by\":\"$2\"}}" service
}
invite() { call POST /invite "{\"email\":\"$1\"}" service; }
signup() { call POST /signup "{\"email\":\"$1\",\"password\":\"$PW\"${2:+,\"data\":$2}}"; }
expect_added() { # label, response, email
  if [ "$(status "$2")" = 200 ] && [ "$(exists "$3")" = 1 ]; then ok "$1"
  else fail "$1: $(status "$2") $(body "$2" | cut -c1-200)"; fi
}
expect_refused() { # label, response, email
  local s; s=$(status "$2")
  if [ "$s" != 200 ] && [ "$(exists "$3")" = 0 ]; then
    ok "$1 ($s: $(body "$2" | grep -o -E '"(msg|message)":"[^"]*"' | head -1))"
  else fail "$1: $s $(body "$2" | cut -c1-200)"; fi
}

step "PostgreSQL, set up as rds-like does it; a mail catcher for invitations"
docker run -d --name signup-db --network $NET \
  -e POSTGRES_USER=rdsadmin -e POSTGRES_PASSWORD="$(openssl rand -hex 12)" -e POSTGRES_DB=postgres \
  -e MASTER_PASSWORD="$MASTER_PASSWORD" -e RDS_BYPASSRLS=yes \
  -v "$RDS/init:/docker-entrypoint-initdb.d:ro" \
  -v "$ROOT/deploy/aws/spec/bootstrap:/bootstrap:ro" \
  -v "$ROOT/supabase/migrations:/migrations:ro" \
  "$PG" >/dev/null
docker run -d --name signup-mail --network $NET "$MAIL" >/dev/null
wait_for 180 sql "select 1" || { echo "postgres did not start"; exit 1; }
docker exec -e PGPASSWORD="$MASTER_PASSWORD" signup-db psql -h 127.0.0.1 -U postgres -d postgres -q \
  -v ON_ERROR_STOP=1 -v authenticator_password="$SVC_PASSWORD" -v auth_admin_password="$SVC_PASSWORD" \
  -v storage_admin_password="$SVC_PASSWORD" -f /bootstrap/rds-bootstrap.sql >/dev/null || { echo "bootstrap failed"; exit 1; }

step "GoTrue"
docker run -d --name signup-auth --network $NET -p 127.0.0.1:3487:9999 \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://localhost:9999 \
  -e GOTRUE_DB_DRIVER=postgres \
  -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$SVC_PASSWORD@signup-db:5432/postgres" \
  -e GOTRUE_SITE_URL=http://localhost:3000 -e GOTRUE_JWT_SECRET="$JWT_SECRET" \
  -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_EXP=3600 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_SMTP_HOST=signup-mail -e GOTRUE_SMTP_PORT=1025 \
  -e GOTRUE_SMTP_ADMIN_EMAIL=admin@signup.test -e GOTRUE_SMTP_SENDER_NAME=AgentSwarms \
  "$GOTRUE" >/dev/null
auth_ready() { docker logs signup-auth 2>&1 | grep -q "API started"; }
wait_for 180 auth_ready || { echo "GoTrue did not start"; docker logs signup-auth 2>&1 | tail -3 | cut -c1-240; exit 1; }
ANON=$(node "$RDS/jwt.mjs" "$JWT_SECRET" anon)
SERVICE=$(node "$RDS/jwt.mjs" "$JWT_SECRET" service_role)

step "the settings table, as 20260720000000_iam.sql makes it, with public sign-up off"
sql "create table public.iam_settings (id boolean primary key default true check (id),
       allow_public_signup boolean not null default true, updated_at timestamptz not null default now());
     insert into public.iam_settings (id, allow_public_signup) values (true, false)" >/dev/null

step "1. the policy as 20260887000000_scim.sql left it: BEFORE INSERT"
sql "create or replace function public.iam_enforce_signup_policy() returns trigger
       language plpgsql security definer set search_path to '' as \$f\$
     begin
       if (select not allow_public_signup from public.iam_settings limit 1)
          and new.invited_at is null
          and coalesce(new.raw_app_meta_data->>'provisioned_by', '') not in ('admin', 'scim')
          and coalesce(new.raw_app_meta_data->>'provider', '') not like 'sso:%'
       then
         raise exception 'signups_disabled';
       end if;
       return new;
     end;
     \$f\$;
     create trigger on_auth_user_created_policy before insert on auth.users
       for each row execute function public.iam_enforce_signup_policy()" >/dev/null
expect_refused "an admin-added user: refused (the bug)" "$(admin_add old-admin@signup.test admin)" old-admin@signup.test
expect_refused "a SCIM-made user: refused (the bug)" "$(admin_add old-scim@signup.test scim)" old-scim@signup.test
expect_refused "an invited user: refused (the bug)" "$(invite old-invite@signup.test)" old-invite@signup.test

step "2. with 20270103000000_signup_policy_at_commit.sql"
out=$(migrate 20270103000000_signup_policy_at_commit.sql) || { echo "the migration failed: $out"; exit 1; }
deferred=$(sql "select tgdeferrable and tginitdeferred from pg_trigger
                 where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created_policy'")
[ "$deferred" = t ] && ok "the policy is checked at commit" || fail "the trigger: '$deferred'"
again=$(migrate 20270103000000_signup_policy_at_commit.sql) && ok "it runs twice without error" || fail "second run: $again"
expect_added "an admin-added user gets in" "$(admin_add admin@signup.test admin)" admin@signup.test
expect_added "a SCIM-made user gets in" "$(admin_add scim@signup.test scim)" scim@signup.test
r=$(invite invited@signup.test)
expect_added "an invited user gets in" "$r" invited@signup.test
[ "$(sql "select invited_at is not null from auth.users where email = 'invited@signup.test'")" = t ] \
  && ok "and is marked invited" || fail "invited_at not set"

step "3. a stranger, with public sign-up off"
r=$(signup stranger@signup.test)
expect_refused "a stranger signing up: refused" "$r" stranger@signup.test
# Refused at commit, GoTrue says only "Unexpected failure"; the sign-in page
# therefore asks /api/auth/signup-open, and does not read this wording.
echo "$(body "$r")" | grep -q "unexpected_failure" \
  && ok "GoTrue's answer is its generic failure (the page asks /api/auth/signup-open)" \
  || fail "answer: $(body "$r" | cut -c1-160)"
expect_refused "a stranger sending provisioned_by in the sign-up's data: refused" \
  "$(signup sneaky@signup.test '{"provisioned_by":"admin"}')" sneaky@signup.test
expect_refused "an admin API call that does not say who added the user: refused, as before" \
  "$(call POST /admin/users "{\"email\":\"unsaid@signup.test\",\"password\":\"$PW\",\"email_confirm\":true}" service)" \
  unsaid@signup.test
[ "$(sql "select count(*) from auth.identities i join auth.users u on u.id = i.user_id
           where u.email in ('stranger@signup.test', 'sneaky@signup.test')")" = 0 ] \
  && ok "nothing of a refused sign-up is left" || fail "a refused sign-up left an identity"

step "4. public sign-up on"
sql "update public.iam_settings set allow_public_signup = true" >/dev/null
expect_added "a stranger signs up" "$(signup open@signup.test)" open@signup.test

echo
[ "$failed" = 0 ] && echo "signup policy: all checks passed" || { echo "signup policy: $failed check(s) failed"; exit 1; }
