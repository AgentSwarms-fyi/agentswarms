#!/bin/sh
# The egress proxy's entrypoint: aclgen renders the allow-list into
# Smokescreen's ACL and flags, then Smokescreen serves on 3128.
#
# Where the list comes from, one of:
#   EGRESS_LISTS_DIR      a directory holding allowed_domains and allowed_ips
#                         (Compose: the app writes them and restarts this
#                         container when an administrator saves a new list)
#   EGRESS_PULL_URL       the app's list endpoint, e.g.
#                         http://app.internal/api/notebook/runtime/egress
#                         (…/allowed_domains and …/allowed_ips are fetched
#                         under it); with EGRESS_PULL_TOKEN, the bearer token
#                         the app expects (NOTEBOOK_EGRESS_PULL_TOKEN there),
#                         and EGRESS_PULL_INTERVAL, seconds between pulls (30)
#
# EGRESS_PRIVATE_RANGES  allow: private addresses are reachable for listed
#                        hosts (Compose, where a LAN or Docker object store is
#                        the ordinary case); deny: only when listed by IP.
#                        allow with EGRESS_LISTS_DIR, deny when pulling.
#
# Fails closed: with no list, or until a first pull succeeds, every request is
# refused; a failed pull keeps the list it has.
set -eu

WORK=/tmp/egress
mkdir -p "$WORK"
log() { echo "[egress] $*" >&2; }

if [ -n "${EGRESS_LISTS_DIR:-}" ]; then
  LISTS="$EGRESS_LISTS_DIR"
  PRIVATE="${EGRESS_PRIVATE_RANGES:-allow}"
elif [ -n "${EGRESS_PULL_URL:-}" ]; then
  LISTS=/var/lib/egress
  PRIVATE="${EGRESS_PRIVATE_RANGES:-deny}"
else
  log "set EGRESS_LISTS_DIR (the allow-list's directory) or EGRESS_PULL_URL (the app's list endpoint)"
  exit 2
fi

# Shown in every refusal, so the message a sandbox sees says what to do.
DENY_HINT="Not on this install's egress allow-list: an administrator adds hosts under Admin, Developer runtime, Sandbox egress."

render() {
  aclgen -domains "$LISTS/allowed_domains" -ips "$LISTS/allowed_ips" \
    -private "$PRIVATE" -acl "$WORK/acl.yaml" -config "$WORK/config.yaml" \
    -deny-message "$DENY_HINT"
}

# exec: in `serve &` the background job IS Smokescreen, so stopping $pid
# stops it and frees the port (a child under a subshell kept it, measured).
serve() { exec smokescreen --config-file "$WORK/config.yaml"; }

if [ -z "${EGRESS_PULL_URL:-}" ]; then
  render
  # The app restarts this container on a change, so the list is read once.
  exec smokescreen --config-file "$WORK/config.yaml"
fi

# ── ECS and EKS: pull the list from the app ────────────────────────────────
INTERVAL="${EGRESS_PULL_INTERVAL:-30}"

fetch() {
  curl -fsS --max-time 15 --noproxy '*' \
    ${EGRESS_PULL_TOKEN:+-H "Authorization: Bearer $EGRESS_PULL_TOKEN"} \
    -o "$LISTS/.$1.new" "$EGRESS_PULL_URL/$1"
}

# Both lists, or neither: a domains file from this pull beside an ips file
# from the last would be a list nobody saved. 0 = changed, 1 = the same,
# 2 = a fetch failed and nothing moved.
pull() {
  for name in allowed_domains allowed_ips; do
    if ! fetch "$name"; then
      rm -f "$LISTS/.allowed_domains.new" "$LISTS/.allowed_ips.new"
      log "could not fetch $name from $EGRESS_PULL_URL; keeping the list it has"
      return 2
    fi
  done
  changed=1
  for name in allowed_domains allowed_ips; do
    if cmp -s "$LISTS/.$name.new" "$LISTS/$name"; then
      rm -f "$LISTS/.$name.new"
    else
      mv -f "$LISTS/.$name.new" "$LISTS/$name"
      changed=0
    fi
  done
  return "$changed"
}

: >"$LISTS/allowed_domains"
: >"$LISTS/allowed_ips"
# A first list before serving, if the app is there to give one: up to a
# minute, then start refusing everything and keep trying.
rc=2
for _ in $(seq 1 12); do
  set +e
  pull
  rc=$?
  set -e
  [ "$rc" -ne 2 ] && break
  sleep 5
done
[ "$rc" -eq 2 ] && log "starting with an empty list: every request is refused until a pull succeeds"

render
serve &
pid=$!
stop() {
  kill -TERM "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  exit 0
}
trap stop TERM INT

while :; do
  sleep "$INTERVAL" &
  wait $! || true
  if ! kill -0 "$pid" 2>/dev/null; then
    log "the proxy stopped; stopping the container so it restarts"
    exit 1
  fi
  set +e
  pull
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    log "list changed: $(grep -cv '^#' "$LISTS/allowed_domains" || true) domains, $(grep -cv '^#' "$LISTS/allowed_ips" || true) addresses"
    render
    # Smokescreen reads its ACL at start: start it again on the new one.
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    serve &
    pid=$!
  fi
done
