#!/bin/sh
# The lake's object store: SeaweedFS behind a TCP forwarder (see Dockerfile).
#
# SeaweedFS's master, volume, filer and S3 gateway all listen on loopback;
# nginx forwards port 9000 to the S3 API, the one thing other containers may
# reach. If either process stops, the container stops, and its restart policy
# starts both again.
#
# Credentials: AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (the lake's own keys,
# LAKEHOUSE_S3_KEY_ID / LAKEHOUSE_S3_SECRET) are the store's one admin
# identity. Short-lived credentials (STS AssumeRole with a session policy, for
# Spark) are signed with a key derived from the same secret, so there is no
# second secret to keep; changing the secret ends every session handed out.
set -eu

: "${AWS_ACCESS_KEY_ID:?the lake key (LAKEHOUSE_S3_KEY_ID) is required}"
: "${AWS_SECRET_ACCESS_KEY:?the lake secret (LAKEHOUSE_S3_SECRET) is required}"

here=/etc/agentswarms/objectstore
mkdir -p /data/store
conf=/tmp/agentswarms-iam.json
signing="$(printf 'agentswarms-sts:%s' "$AWS_SECRET_ACCESS_KEY" | sha256sum | cut -c1-64 | tr -d '\n' | base64 | tr -d '\n')"
umask 077
cat > "$conf" <<EOF
{
  "sts": {
    "tokenDuration": "1h",
    "maxSessionLength": "12h",
    "issuer": "agentswarms-object-store",
    "signingKey": "$signing"
  }
}
EOF
umask 022

weed server \
  -dir=/data/store \
  -ip=127.0.0.1 \
  -ip.bind=127.0.0.1 \
  -master.volumeSizeLimitMB=1024 \
  -volume.max=0 \
  -filer \
  -s3 \
  -s3.port=8333 \
  -s3.ip.bind=127.0.0.1 \
  -s3.iam.config="$conf" \
  -s3.port.iceberg=0 \
  -s3.port.lance=0 \
  -webdav=false \
  -mq.broker=false &
weed_pid=$!

nginx -e stderr -c "$here/nginx.conf" &
nginx_pid=$!

stop() {
  kill -TERM "$nginx_pid" "$weed_pid" 2>/dev/null || true
  wait "$weed_pid" 2>/dev/null || true
  exit 0
}
trap stop TERM INT

while kill -0 "$weed_pid" 2>/dev/null && kill -0 "$nginx_pid" 2>/dev/null; do
  sleep 2
done
echo "object store: a process stopped; stopping the container so it restarts" >&2
kill -TERM "$nginx_pid" "$weed_pid" 2>/dev/null || true
wait 2>/dev/null || true
exit 1
