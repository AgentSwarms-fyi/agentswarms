#!/usr/bin/env bash
# The egress proxy image (Smokescreen + aclgen), in both of its modes.
#
# Pulling its list (ECS, EKS): a listed domain and its subdomains pass, over
# HTTP and HTTPS; anything else is refused and the refusal says what to do;
# the metadata address is refused even when listed; loopback is refused, and
# so is a listed name that resolves to it (the address is checked, not the
# name); a private address passes only when listed by IP, and then only on the
# ports the old proxy allowed; a changed list is picked up without a restart.
#
# Reading mounted lists (Compose): a private address passes for a listed host,
# and a public suffix is allowed exactly, never as a wildcard.
#
# The lists are served as files (file://), which curl in the image fetches the
# same way it fetches the app's endpoint.
. "$(dirname "$0")/lib.sh"

NET="smoke-egress-net-$$"
WEB="smoke-egress-web-$$"
CLIENT="smoke-egress-client-$$"
DIRMODE="smoke-egress-dir-$$"
LISTS="$(mktemp -d)"
DIRLISTS="$(mktemp -d)"
# mktemp -d is 0700, and the proxy reads the lists as its own user: on Linux
# it could open neither (Docker Desktop's mounts do not enforce it).
chmod 0755 "$LISTS" "$DIRLISTS"
umask 022
command -v cygpath >/dev/null 2>&1 && LISTS="$(cygpath -m "$LISTS")" && DIRLISTS="$(cygpath -m "$DIRLISTS")"
# Every container off the network before the network goes: a network with a
# container still attached is not removed, and one left behind can take an
# address range the host's LAN uses (seen: 192.168.0.0/20 hid a LAN store).
cleanup_more() {
  docker rm -f "$WEB" "$CLIENT" "$DIRMODE" >/dev/null 2>&1
  cleanup
  docker network rm "$NET" >/dev/null 2>&1
  rm -rf "$LISTS" "$DIRLISTS"
}
trap cleanup_more EXIT

echo "== $IMAGE"
not_root
docker network create "$NET" >/dev/null || fail "docker network create"
# A private host to reach: busybox httpd on 9000 (an object-store port) and on
# 2222 (a port no listed address may be reached on).
docker run -d --name "$WEB" --network "$NET" busybox:1.37.0 \
  sh -c 'mkdir -p /www && echo private-ok > /www/index.html && httpd -p 2222 -h /www && httpd -f -p 9000 -h /www' >/dev/null \
  || fail "the private web server did not start"
WEB_IP="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" "$WEB")"

printf '.example.com\n.localtest.me\n' >"$LISTS/allowed_domains"
# The metadata address is listed on purpose: it must stay refused.
printf '169.254.169.254\n' >"$LISTS/allowed_ips"

start --network "$NET" -v "$LISTS:/lists:ro" \
  -e EGRESS_PULL_URL=file:///lists -e EGRESS_PULL_INTERVAL=2 "$IMAGE"

# Ask through the proxy from a client on the same network, as a sandbox would.
# One client container, asked by exec.
docker run -d --name "$CLIENT" --network "$NET" --entrypoint sleep curlimages/curl:8.17.0 600 \
  >/dev/null || fail "the client container did not start"
# The status of a request through PROXY: the origin's for a plain request, or
# the proxy's answer to CONNECT for an https one (407 when it refuses).
via() {
  local proxy=$1
  shift
  docker exec "$CLIENT" curl -s -o /dev/null -w '%{http_code}/%{http_connect}' --max-time 20 \
    -x "http://$proxy:3128" "$@" 2>/dev/null || true
}
code() { via "$NAME" "$@" | cut -d/ -f1; }
connect() { via "$NAME" "$@" | cut -d/ -f2; }
refused() {
  local c
  c="$(code "$@")"
  [ "$c" = 407 ] || [ "$(connect "$@")" = 407 ]
}

for _ in $(seq 1 20); do
  [ "$(code http://example.com/)" = "200" ] && break
  sleep 2
done
[ "$(code http://example.com/)" = "200" ] || fail "a listed domain was not let through"
ok "a listed domain is let through (HTTP)"
[ "$(code https://example.com/)" = "200" ] || fail "a listed domain was not let through over HTTPS"
ok "a listed domain is let through (HTTPS, CONNECT)"
[ "$(code http://www.example.com/)" = "200" ] || fail "a subdomain of a listed domain was refused"
ok "a subdomain of a listed domain is let through"
refused http://example.org/ || fail "an unlisted domain was not refused"
ok "an unlisted domain is refused"
refused https://example.org/ || fail "an unlisted domain was not refused over HTTPS"
ok "an unlisted domain is refused over HTTPS"
docker exec "$CLIENT" curl -s -i --max-time 20 -x "http://$NAME:3128" http://example.org/ 2>/dev/null \
  | grep -qi "egress allow-list" || fail "the refusal does not say where the allow-list is"
ok "the refusal says where the allow-list is"
refused http://169.254.169.254/latest/meta-data/ || fail "the metadata address was let through although listed"
ok "the metadata address is refused even when listed"
refused "http://127.0.0.1:3128/" || fail "loopback was let through"
ok "loopback is refused"
# localtest.me and its subdomains resolve to 127.0.0.1: listed, still refused.
refused http://localtest.me/ || fail "a listed name resolving to loopback was let through"
ok "a listed name that resolves to loopback is refused (the address is checked)"
refused "http://$WEB_IP:9000/" || fail "an unlisted private address was let through"
ok "an unlisted private address is refused"

printf '.example.com\n.example.org\n' >"$LISTS/allowed_domains"
printf '169.254.169.254\n%s\n' "$WEB_IP" >"$LISTS/allowed_ips"
for _ in $(seq 1 20); do
  [ "$(code "http://$WEB_IP:9000/")" = "200" ] && break
  sleep 2
done
[ "$(code "http://$WEB_IP:9000/")" = "200" ] || fail "a private address listed by IP was not let through after the change"
[ "$(code http://example.org/)" = "200" ] || fail "a newly listed domain was not let through"
ok "a changed list is picked up without a restart"
refused "http://$WEB_IP:2222/" || fail "a listed address was reachable on a port the old proxy refused"
ok "a listed address is reachable on the object-store and web ports only"

# ── Compose: lists mounted from the app's directory ─────────────────────────
printf 'example.net\ngithub.io\n' >"$DIRLISTS/allowed_domains"
printf '%s\n' "$WEB_IP" >"$DIRLISTS/allowed_ips"
docker run -d --name "$DIRMODE" --network "$NET" -v "$DIRLISTS:/etc/agentswarms/egress:ro" \
  -e EGRESS_LISTS_DIR=/etc/agentswarms/egress "$IMAGE" >/dev/null || fail "the lists-mode proxy did not start"
for _ in $(seq 1 20); do
  [ "$(via "$DIRMODE" http://example.net/ | cut -d/ -f1)" = "200" ] && break
  sleep 2
done
[ "$(via "$DIRMODE" http://example.net/ | cut -d/ -f1)" = "200" ] || fail "lists mode: a listed domain was refused"
ok "lists mode: a listed domain is let through"
[ "$(via "$DIRMODE" http://example.com/ | cut -d/ -f1)" = "407" ] || fail "lists mode: an unlisted domain was let through"
ok "lists mode: an unlisted domain is refused"
# github.io is a public suffix: listed exactly, so a site under it is refused.
[ "$(via "$DIRMODE" http://pages.github.io/ | cut -d/ -f1)" = "407" ] \
  || fail "lists mode: a public suffix was allowed as a wildcard"
ok "lists mode: a listed public suffix is allowed exactly, never as a wildcard"
docker logs "$DIRMODE" 2>&1 | grep -q "github.io is a public suffix" || fail "lists mode: the public suffix was not reported"
ok "lists mode: says so in its log"
# Private ranges are allowed here, and a listed address still keeps its ports.
[ "$(via "$DIRMODE" "http://$WEB_IP:9000/" | cut -d/ -f1)" = "200" ] \
  || fail "lists mode: a listed private address was refused on an object-store port"
ok "lists mode: a listed private address is reachable on 9000"
[ "$(via "$DIRMODE" "http://$WEB_IP:2222/" | cut -d/ -f1)" = "407" ] \
  || fail "lists mode: a listed private address was reachable on another port"
ok "lists mode: a listed private address is refused on other ports, inside the allowed range"
echo "PASSED"
